import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from 'node:path'
import { laneLockLog, laneLockPids, pathInside } from '../src/briefs/run.js'
import { processAlive } from '../scripts/lane-lock.mjs'
import { looksFailed } from '../src/model/parsers/common.js'
import { laneCommandsFromShell, runsFolder as defaultRunsFolder } from './lanes-source.js'
import { isRacyStamp } from './folder-stamp.js'

const DEFAULT_QUIET_MS = 30000
const OPEN_CALL_QUIET_MS = 30 * 60 * 1000
const DEFAULT_RETENTION_MS = 60 * 60 * 1000
const MAX_RETIRED = 200
const READ_LIMIT = 200
const SESSION_COLUMNS = 'id, source, model, parent_session_id, started_at, ended_at, cwd, git_repo_root, last_activity_at, title'
const MESSAGE_COLUMNS = 'id, session_id, role, content, tool_calls, tool_call_id, tool_name, timestamp'

export const HERMES_SESSION_AGENT = {
  id: 'agent-hermes-session',
  key: 'hermes-session',
  name: 'Hermes session',
  adapterType: 'hermes_local',
  parser: 'hermes',
  role: null,
}

export function hermesHome({ home, env = process.env, platform = process.platform } = {}) {
  const paths = platform === 'win32' ? win32 : posix
  const joinFor = paths.join
  const given = String(env?.HERMES_HOME ?? '').trim()
  if (given !== '') return paths.resolve(given)
  const local = platform === 'win32' ? String(env?.LOCALAPPDATA ?? '').trim() : ''
  if (local !== '') return joinFor(local, 'hermes')
  return joinFor(home ?? homedir(), '.hermes')
}

function iso(ms) {
  const value = Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? ms : Date.now()
  return new Date(value).toISOString()
}

function timeMs(value) {
  if (value === null || value === undefined || value === '') return 0
  if (typeof value === 'number' && Number.isFinite(value)) return Math.abs(value) < 1e11 ? value * 1000 : value
  const text = String(value).trim()
  if (text === '') return 0
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const number = Number(text)
    return number < 1e11 ? number * 1000 : number
  }
  const parsed = Date.parse(text)
  return Number.isFinite(parsed) ? parsed : 0
}

function textOf(value) {
  if (value === null || value === undefined) return ''
  return typeof value === 'string' ? value : String(value)
}

const SERVER_TOKEN = /^[A-Za-z0-9_-]+$/
const NON_TOOL_LIST_RESULTS = new Set(['read_file', 'write_file', 'patch', 'terminal', 'search_files', 'web_search', 'search_web', 'web_fetch', 'fetch_url', 'delegate_task'])

function addServerName(servers, value) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (name !== '' && SERVER_TOKEN.test(name)) servers.add(name)
}

function collectServersFromList(servers, list, asServers = false) {
  if (!Array.isArray(list)) return
  for (const item of list) {
    if (typeof item === 'string') {
      if (item.startsWith('mcp__')) addServerName(servers, item.split('__')[1] ?? '')
      else if (asServers) addServerName(servers, item)
      continue
    }
    if (!item || typeof item !== 'object') continue
    addServerName(servers, item.server ?? item.ServerName ?? item.server_name ?? (asServers ? item.name : ''))
    if (!asServers && typeof item.name === 'string' && item.name.startsWith('mcp__')) {
      addServerName(servers, item.name.split('__')[1] ?? '')
    }
  }
}

function collectServersFromMap(servers, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  for (const key of Object.keys(value)) addServerName(servers, key)
}

function collectServersFromValue(servers, value, allowSingleServer, depth = 0) {
  if (depth > 3 || value === null || value === undefined) return
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return
    try {
      collectServersFromValue(servers, JSON.parse(trimmed), allowSingleServer, depth + 1)
    } catch {}
    return
  }
  if (Array.isArray(value)) {
    collectServersFromList(servers, value, false)
    for (const item of value) {
      if (item && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string') {
        collectServersFromValue(servers, item.text, allowSingleServer, depth + 1)
      }
    }
    return
  }
  if (typeof value !== 'object') return
  for (const key of ['servers', 'mcpServers', 'mcp_servers']) {
    const entry = value[key]
    if (Array.isArray(entry)) collectServersFromList(servers, entry, true)
    else collectServersFromMap(servers, entry)
  }
  let hasToolList = false
  for (const key of ['tools', 'mcpTools', 'mcp_tools']) {
    if (Array.isArray(value[key])) hasToolList = true
    collectServersFromList(servers, value[key], false)
  }
  if (hasToolList || allowSingleServer || typeof value.ServerName === 'string') {
    addServerName(servers, value.server ?? value.ServerName ?? value.server_name)
  }
  for (const key of ['result', 'data', 'content']) {
    if (value[key] !== undefined) collectServersFromValue(servers, value[key], allowSingleServer, depth + 1)
  }
}

function mcpServersFromResult(toolName, content) {
  const name = textOf(toolName).trim()
  if (name !== '' && NON_TOOL_LIST_RESULTS.has(name)) return []
  const servers = new Set()
  const allowSingleServer = name === 'mcp_list_tools' || name === 'list_tools' || name === 'list_mcp_tools' || name === 'mcp_servers'
  collectServersFromValue(servers, content, allowSingleServer)
  return [...servers]
}

function callList(raw) {
  let list = raw
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []
  const out = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const fn = item.function && typeof item.function === 'object' ? item.function : item
    const name = typeof fn.name === 'string' ? fn.name : ''
    if (name === '') continue
    let args = fn.arguments ?? {}
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args)
      } catch {
        args = {}
      }
    }
    out.push({ id: typeof item.id === 'string' ? item.id : '', name, args })
  }
  return out
}

export function createHermesSessionsReader(options = {}) {
  const projectRoot = resolve(options.projectRoot ?? process.cwd())
  const runsFolder = resolve(String(options.runsFolder || defaultRunsFolder()))
  const token = randomBytes(4).toString('hex')
  const home = options.home ?? homedir()
  const dbPath = options.dbPath
    ? resolve(String(options.dbPath))
    : resolve(hermesHome({ home, env: options.env ?? process.env, platform: options.platform ?? process.platform }), 'state.db')
  const stateHome = dirname(dbPath)
  const now = typeof options.now === 'function' ? options.now : Date.now
  const quietMs = Number.isFinite(Number(options.quietMs)) ? Number(options.quietMs) : DEFAULT_QUIET_MS
  const rawRetention = Number(options.retentionMs)
  const retentionMs = Number.isFinite(rawRetention) && rawRetention >= 0 ? rawRetention : DEFAULT_RETENTION_MS
  const emit = typeof options.emit === 'function' ? options.emit : () => {}
  const listFolder = typeof options.listFolder === 'function' ? options.listFolder : (dir) => readdirSync(dir, { withFileTypes: true })
  const statFile = options.statFile ?? statSync
  const startupAt = now()
  const sessions = new Map()
  const retired = new Map()
  let retiredFloorId = -1
  let retiredFloorTime = -1
  const metaFiles = new Map()
  const confirmedIds = new Set()
  const tentativeLocks = new Map()
  const lockVerdicts = new Map()
  let metaFolderStamp = null
  let metaFolderRacy = true
  let hasRacyMeta = false
  let db = null
  let sessionStmt = null
  let startupId = null
  let rowStmt = null
  let stopped = false
  let lastError = ''

  function safeEmit(frame) {
    try {
      emit(frame)
    } catch {}
  }

  function openDatabase() {
    if (db) return db
    if (!dbPath || !existsSync(dbPath)) return null
    try {
      const root = realpathSync.native(stateHome)
      const target = realpathSync.native(dbPath)
      const within = relative(root, target)
      if (!within || within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) {
        lastError = 'The Hermes sessions database is outside the Hermes home.'
        return null
      }
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
      db = new DatabaseSync(target, { readOnly: true })
    } catch {
      lastError = 'The Hermes sessions database could not be opened for reading.'
      db = null
    }
    return db
  }

  function prepare() {
    if (!db || rowStmt) return
    if (startupId === null) startupId = db.prepare('SELECT max(id) AS top FROM messages').get()?.top ?? 0
    sessionStmt = db.prepare(`SELECT ${SESSION_COLUMNS} FROM sessions`)
    rowStmt = db.prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE session_id = ? AND id > ? ORDER BY id ASC LIMIT ${READ_LIMIT}`)
  }

  function runsFolderStamp() {
    try {
      const stat = statSync(runsFolder, { bigint: true })
      return String(stat.mtimeNs ?? stat.mtimeMs)
    } catch {
      return null
    }
  }

  function listMetaNames() {
    let entries
    try {
      entries = listFolder(runsFolder)
    } catch {
      return []
    }
    const names = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.meta.json')) continue
      names.push(entry.name)
    }
    return names
  }

  function skippedSessions() {
    const stamp = runsFolderStamp()
    const relist = stamp === null || stamp !== metaFolderStamp || metaFolderRacy
    if (relist || hasRacyMeta) {
      const metaNames = relist ? listMetaNames() : [...metaFiles.keys()]
      const seen = new Set(metaNames)
      let racyMeta = false
      for (const name of metaNames) {
        const path = join(runsFolder, name)
        let mtimeMs
        try {
          mtimeMs = statFile(path).mtimeMs
        } catch {
          metaFiles.delete(name)
          continue
        }
        let cached = metaFiles.get(name)
        if (!cached || cached.mtimeMs !== mtimeMs || cached.racy) {
          try {
            const meta = JSON.parse(readFileSync(path, 'utf8'))
            const sessionId = typeof meta?.sessionId === 'string' && meta.sessionId !== '' ? meta.sessionId : null
            const tentativeSessionId = typeof meta?.tentativeSessionId === 'string' && meta.tentativeSessionId !== '' ? meta.tentativeSessionId : null
            const lane = typeof meta?.lane === 'string' && /^[A-Za-z0-9_-]+$/.test(meta.lane) ? meta.lane : ''
            const racy = isRacyStamp(mtimeMs)
            if (cached && cached.mtimeMs === mtimeMs && cached.sessionId === sessionId && cached.tentativeSessionId === tentativeSessionId && cached.lane === lane) {
              cached.racy = racy
            } else {
              cached = { mtimeMs, sessionId, tentativeSessionId, lane, racy }
              metaFiles.set(name, cached)
            }
          } catch {
            metaFiles.delete(name)
            continue
          }
        }
        if (cached.racy) racyMeta = true
      }
      for (const name of metaFiles.keys()) {
        if (!seen.has(name)) metaFiles.delete(name)
      }
      confirmedIds.clear()
      tentativeLocks.clear()
      for (const [name, meta] of metaFiles) {
        if (meta.sessionId) confirmedIds.add(meta.sessionId)
        if (!meta.tentativeSessionId || !meta.lane) continue
        const path = join(runsFolder, `${meta.lane}.lock`)
        if (!tentativeLocks.has(path)) tentativeLocks.set(path, new Map())
        tentativeLocks.get(path).set(name.replace(/\.meta\.json$/, '.log'), meta)
      }
      for (const path of lockVerdicts.keys()) {
        if (!tentativeLocks.has(path)) lockVerdicts.delete(path)
      }
      if (relist) {
        metaFolderStamp = stamp
        metaFolderRacy = isRacyStamp(stamp)
      }
      hasRacyMeta = racyMeta
    }
    let skipped = confirmedIds
    for (const [path, candidates] of tentativeLocks) {
      let mtimeMs = null
      try {
        mtimeMs = statFile(path, { throwIfNoEntry: false })?.mtimeMs ?? null
      } catch {}
      let verdict = lockVerdicts.get(path)
      if (!verdict || verdict.mtimeMs !== mtimeMs) {
        verdict = { mtimeMs, log: '', pid: null, candidate: null, alive: false }
        if (mtimeMs !== null) {
          try {
            const text = readFileSync(path, 'utf8')
            verdict.log = laneLockLog(text)
            verdict.pid = laneLockPids(text).pid
          } catch {}
        }
        lockVerdicts.set(path, verdict)
      }
      const candidate = candidates.get(verdict.log) ?? null
      if (verdict.candidate !== candidate || verdict.alive) {
        verdict.candidate = candidate
        verdict.alive = candidate !== null && processAlive(verdict.pid)
      }
      if (verdict.alive) {
        if (skipped === confirmedIds) skipped = new Set(confirmedIds)
        skipped.add(candidate.tentativeSessionId)
      }
    }
    return skipped
  }

  function insideProject(folder) {
    if (typeof folder !== 'string' || folder.trim() === '') return false
    let resolved
    try {
      resolved = resolve(folder)
    } catch {
      return false
    }
    return pathInside(resolved, projectRoot)
  }

  function qualifies(row) {
    if (!row || typeof row.id !== 'string' || row.id === '') return false
    if (textOf(row.parent_session_id) !== '') return false
    if (!insideProject(row.cwd) && !insideProject(row.git_repo_root)) return false
    return (timeMs(row.last_activity_at) || timeMs(row.started_at)) > startupAt
  }

  function basePayload(run) {
    return { runId: run.runId, agentId: HERMES_SESSION_AGENT.id, issueId: `issue-${run.runId}`, session: run.rootId }
  }

  function startRun(root) {
    if (root.run?.open) endRun(root, 'succeeded')
    root.number += 1
    const at = now()
    const run = { runId: `${root.id}:${token}:${root.number}`, rootId: root.id, seq: 0, startedAt: at, lastGrowth: at, open: true }
    root.run = run
    safeEmit({ type: 'heartbeat.run.queued', companyId: `company-${root.id}`, createdAt: iso(at), payload: basePayload(run) })
    safeEmit({
      type: 'heartbeat.run.status',
      companyId: `company-${root.id}`,
      createdAt: iso(at),
      payload: { ...basePayload(run), status: 'running', error: null, errorCode: null, startedAt: iso(at), finishedAt: null },
    })
    if (root.knownServers.size > 0) {
      sendLine(root, { hermes: 'tools', servers: [...root.knownServers] }, at)
    }
    return run
  }

  function ensureRun(root) {
    return root.run?.open ? root.run : startRun(root)
  }

  function endRun(root, status) {
    const run = root.run
    if (!run?.open) return
    run.open = false
    const at = now()
    safeEmit({
      type: 'heartbeat.run.status',
      companyId: `company-${root.id}`,
      createdAt: iso(at),
      payload: { ...basePayload(run), status, error: null, errorCode: null, startedAt: iso(run.startedAt), finishedAt: iso(at) },
    })
  }

  function sendLine(root, line, at) {
    const run = root.run
    if (!run?.open) return
    run.seq += 1
    const stamp = now()
    run.lastGrowth = stamp
    safeEmit({
      type: 'heartbeat.run.log',
      companyId: `company-${root.id}`,
      createdAt: iso(stamp),
      payload: { ...basePayload(run), ts: iso(at), seq: run.seq, stream: 'stdout', chunk: `${JSON.stringify(line)}\n`, truncated: false },
    })
  }

  function childName(row) {
    const title = textOf(row?.title).trim()
    if (title !== '') return title
    const source = textOf(row?.source).trim()
    return source === 'subagent' || source === '' ? 'subagent' : source
  }

  function rowStamp(row) {
    return Math.max(timeMs(row?.last_activity_at), timeMs(row?.started_at), timeMs(row?.ended_at))
  }

  function rowChangedSinceRetired(row, entry) {
    return rowStamp(row) > entry.rowTime || timeMs(row?.ended_at) !== entry.endedAt
  }

  function rememberRetired(info) {
    retired.delete(info.id)
    retired.set(info.id, {
      lastId: info.lastId,
      rowTime: rowStamp(info.row),
      endedAt: timeMs(info.row?.ended_at),
    })
    while (retired.size > MAX_RETIRED) {
      const oldest = retired.keys().next().value
      const dropped = retired.get(oldest)
      retired.delete(oldest)
      if (Number.isFinite(dropped?.lastId)) retiredFloorId = Math.max(retiredFloorId, dropped.lastId)
      if (Number.isFinite(dropped?.rowTime)) retiredFloorTime = Math.max(retiredFloorTime, dropped.rowTime)
    }
  }

  function initialLastId() {
    return retiredFloorId >= 0 ? Math.max(startupId, retiredFloorId) : startupId
  }

  function addSession(row, parent, lastId = initialLastId()) {
    const info = {
      id: row.id,
      parentId: parent ? parent.id : '',
      name: childName(row),
      lastId,
      endedAt: timeMs(row.ended_at),
      lastGrowth: null,
      lastSeen: now(),
      open: new Set(),
      knownServers: new Set(),
      root: null,
      number: 0,
      run: null,
      row,
    }
    info.root = parent ? parent.root : info
    sessions.set(info.id, info)
    return info
  }

  function dropSession(info) {
    const root = info.root
    if (root !== info) {
      sessions.delete(info.id)
      return
    }
    if (root?.run?.open) endRun(root, 'succeeded')
    for (const child of [...sessions.values()]) {
      if (child !== info && child.root === info) dropSession(child)
    }
    sessions.delete(info.id)
  }

  function follow(rows, skipped) {
    const present = new Map()
    for (const row of rows) {
      if (!row || typeof row.id !== 'string' || row.id === '') continue
      present.set(row.id, row)
    }
    for (const id of [...retired.keys()]) {
      if (!present.has(id)) retired.delete(id)
    }
    for (const info of [...sessions.values()]) {
      const row = present.get(info.id)
      if (!row || skipped.has(info.id)) {
        dropSession(info)
        continue
      }
      info.endedAt = timeMs(row.ended_at)
      info.name = info.parentId === '' ? info.name : childName(row)
      info.row = row
    }
    for (const row of present.values()) {
      if (skipped.has(row.id) || sessions.has(row.id)) continue
      if (!qualifies(row)) continue
      const retiredEntry = retired.get(row.id)
      if (retiredEntry) {
        if (!rowChangedSinceRetired(row, retiredEntry)) continue
        retired.delete(row.id)
        addSession(row, null, retiredEntry.lastId)
        continue
      }
      if (retiredFloorTime >= 0 && rowStamp(row) <= retiredFloorTime) continue
      addSession(row, null)
    }
    let added = true
    while (added) {
      added = false
      for (const row of present.values()) {
        if (skipped.has(row.id) || sessions.has(row.id)) continue
        const parent = sessions.get(textOf(row.parent_session_id))
        if (!parent) continue
        const retiredEntry = retired.get(row.id)
        if (retiredEntry) {
          if (!rowChangedSinceRetired(row, retiredEntry)) continue
          retired.delete(row.id)
          addSession(row, parent, retiredEntry.lastId)
          added = true
          continue
        }
        addSession(row, parent)
        added = true
      }
    }
  }

  function handleRow(info, row) {
    const root = info.root
    const calledAt = timeMs(row.timestamp)
    const at = calledAt || now()
    if (row.role === 'user') {
      if (info === root) {
        root.open.clear()
        startRun(root)
      } else ensureRun(root)
      return
    }
    if (row.role === 'assistant') {
      const calls = callList(row.tool_calls)
      if (calls.length === 0) return
      ensureRun(root)
      calls.forEach((call, index) => {
        const id = call.id || `${info.id}:${row.id}:${index}`
        if (typeof options.onLaneCommand === 'function' && call.name === 'terminal' && calledAt) {
          const cwd = typeof call.args?.workdir === 'string' ? resolve(projectRoot, call.args.workdir) : projectRoot
          for (const launch of laneCommandsFromShell(call.args?.command, cwd)) {
            options.onLaneCommand({
              ...launch, harness: 'hermes', session: root.id, at: calledAt,
              call: `hermes:${info.id}:${row.id}:${id}:${launch.lane}:${(launch.briefs ?? []).join(',')}`,
            })
          }
        }
        sendLine(root, {
          hermes: 'call',
          id,
          name: call.name,
          args: call.args,
          ...(info.parentId === '' ? {} : { agent: info.id, agentName: info.name }),
        }, at)
        info.open.add(id)
      })
      return
    }
    if (row.role !== 'tool') return
    const servers = mcpServersFromResult(row.tool_name, row.content)
    if (servers.length > 0) {
      for (const server of servers) root.knownServers.add(server)
      sendLine(root, { hermes: 'tools', servers }, at)
    }
    const id = textOf(row.tool_call_id)
    if (id === '') return
    const failed = textOf(row.tool_name) === 'terminal' && looksFailed(row.content)
    sendLine(root, { hermes: 'result', id, ok: !failed }, at)
    info.open.delete(id)
  }

  function readSession(info) {
    for (;;) {
      const rows = rowStmt.all(info.id, info.lastId)
      for (const row of rows) {
        if (Number.isFinite(row.id)) info.lastId = row.id
        info.lastGrowth = now()
        info.lastSeen = info.lastGrowth
        if (info.root) info.root.lastSeen = info.lastGrowth
        if (info.root.run?.open) info.root.run.lastGrowth = info.lastGrowth
        handleRow(info, row)
      }
      if (rows.length < READ_LIMIT) break
    }
  }

  function endRuns() {
    const at = now()
    const activeChildRoots = new Set()
    for (const info of sessions.values()) {
      if (info === info.root) continue
      if (info.open.size || (info.lastGrowth !== null && at - info.lastGrowth < quietMs)) activeChildRoots.add(info.root)
    }
    for (const info of sessions.values()) {
      if (info.parentId !== '') continue
      const run = info.run
      if (!run?.open || activeChildRoots.has(info)) continue
      if (info.endedAt > 0 && info.open.size === 0) {
        endRun(info, 'succeeded')
        continue
      }
      if (at - run.lastGrowth >= (info.open.size > 0 ? OPEN_CALL_QUIET_MS : quietMs)) endRun(info, 'succeeded')
    }
  }

  function retireIdle() {
    const at = now()
    const trees = new Map()
    for (const info of sessions.values()) {
      let group = trees.get(info.root)
      if (!group) {
        group = []
        trees.set(info.root, group)
      }
      group.push(info)
    }
    for (const [root, group] of trees) {
      if (!root.run?.open && !group.some((info) => info.open.size > 0 || at - info.lastSeen < retentionMs)) {
        for (const info of group) {
          rememberRetired(info)
          sessions.delete(info.id)
        }
        continue
      }
      const activeIds = new Set()
      for (const info of group) {
        if (info.open.size === 0 && at - info.lastSeen >= retentionMs) continue
        let current = info
        while (current) {
          activeIds.add(current.id)
          current = current.parentId ? sessions.get(current.parentId) : null
        }
      }
      for (const info of group) {
        if (info === root || activeIds.has(info.id)) continue
        rememberRetired(info)
        sessions.delete(info.id)
      }
    }
  }

  function tick() {
    if (stopped) return
    if (!openDatabase()) return
    try {
      prepare()
      if (!sessionStmt) return
      const skipped = skippedSessions()
      follow(sessionStmt.all(), skipped)
      const ordered = [...sessions.values()].sort((one, two) => (one.id < two.id ? -1 : one.id > two.id ? 1 : 0))
      for (const info of ordered) readSession(info)
      endRuns()
      retireIdle()
      lastError = ''
    } catch {
      lastError = 'The Hermes sessions tables could not be read.'
    }
  }

  function stop() {
    stopped = true
    sessions.clear()
    retired.clear()
    retiredFloorId = -1
    retiredFloorTime = -1
    metaFiles.clear()
    confirmedIds.clear()
    tentativeLocks.clear()
    lockVerdicts.clear()
    metaFolderStamp = null
    metaFolderRacy = true
    hasRacyMeta = false
    if (db) {
      try {
        db.close()
      } catch {}
      db = null
    }
    sessionStmt = null
    rowStmt = null
  }

  if (!existsSync(dbPath)) startupId = 0
  if (openDatabase()) {
    try {
      prepare()
    } catch {
      lastError = 'The Hermes sessions tables could not be read.'
    }
  }

  return {
    agent: { ...HERMES_SESSION_AGENT },
    agents: [{ ...HERMES_SESSION_AGENT }],
    tick,
    stop,
    projectRoot,
    dbPath,
    sessions: () => sessions,
    retired: () => retired,
    metaFiles: () => metaFiles,
    open: () => new Map([...sessions.values()].filter((info) => info.root?.run?.open).map((info) => [info.root.id, info.root.run])),
    problem: () => lastError,
  }
}
