import { randomBytes } from 'node:crypto'
import { closeSync, openSync, readFileSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { pathInside } from '../src/briefs/run.js'
import { laneCommandsFromShell } from './lanes-source.js'
import { isRacyStamp } from './folder-stamp.js'

const READ_CHUNK = 64 * 1024
const MAX_PARTIAL = 1024 * 1024
const LOOKBACK_BYTES = 512 * 1024
const LOOKBACK_CHILDREN = 5
const RESULT_LIMIT = 2000
const HELD_LIMIT = 200
const PATH_DECISION_LIMIT = 20
const FULL_READ_MS = 60 * 1000
const DEFAULT_QUIET_MS = 30000
const RUNNING_QUIET_MS = 30 * 60 * 1000
const IDLE_STATUS = 'CASCADE_RUN_STATUS_IDLE'
const CONVERSATION_ID = /^[0-9a-f-]{8,64}$/i
const PATH_KEYS = ['Path', 'AbsolutePath', 'TargetFile']
const TRANSCRIPT = join('.system_generated', 'logs', 'transcript.jsonl')
const COLUMNS = 'conversation_id, parent_conversation_id, agent_name, status, nesting_depth, last_modified_time'
const LINE_TYPES = new Set(['USER_INPUT', 'PLANNER_RESPONSE', 'GENERIC'])

export const ANTIGRAVITY_SESSION_AGENT = {
  id: 'agent-antigravity-session',
  key: 'antigravity-session',
  name: 'Antigravity session',
  adapterType: 'process',
  parser: 'agy',
  role: null,
}

function iso(ms) {
  const value = Number.isFinite(ms) ? ms : Date.now()
  return new Date(value).toISOString()
}

function absolutePath(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  if (!/^[a-zA-Z]:[\\/]/.test(text) && !text.startsWith('/')) return ''
  try {
    return resolve(text)
  } catch {
    return ''
  }
}

function parseArgs(args) {
  if (!args || typeof args !== 'object') return {}
  const out = {}
  for (const [key, raw] of Object.entries(args)) {
    if (typeof raw !== 'string') {
      out[key] = raw
      continue
    }
    try {
      out[key] = JSON.parse(raw)
    } catch {
      out[key] = raw.replace(/^"|"$/g, '')
    }
  }
  return out
}

function usableId(value, positive = false) {
  if (typeof value === 'bigint') return positive ? value > 0n : value >= 0n
  return typeof value === 'number' && Number.isFinite(value) && (positive ? value > 0 : value >= 0)
}

function fileIdentity(stat) {
  if (!stat || typeof stat !== 'object') return null
  const hasFileId = usableId(stat.dev) && usableId(stat.ino, true)
  const birth = usableId(stat.birthtimeNs, true) ? stat.birthtimeNs : usableId(stat.birthtimeMs, true) ? stat.birthtimeMs : null
  if (!hasFileId && birth === null) return null
  return {
    dev: hasFileId ? stat.dev : null,
    ino: hasFileId ? stat.ino : null,
    birth,
  }
}

function fileReplaced(previous, current) {
  if (!previous || !current) return false
  if (previous.dev !== null && current.dev !== null && typeof previous.dev === typeof current.dev && previous.dev !== current.dev) return true
  if (previous.ino !== null && current.ino !== null && typeof previous.ino === typeof current.ino && previous.ino !== current.ino) return true
  if (previous.birth !== null && current.birth !== null && typeof previous.birth === typeof current.birth && previous.birth !== current.birth) return true
  return false
}

function statOf(stat, path) {
  try {
    return stat(path)
  } catch {
    return null
  }
}

function newStream(path, offset, identity = null) {
  return { path, offset, identity, buffer: '', decoder: new StringDecoder('utf8'), skipLine: false }
}

function makeHome(prefix, dbPath, brainRoot) {
  return {
    prefix,
    dbPath,
    brainRoot,
    db: null,
    allStmt: null,
    sinceStmt: null,
    highWater: null,
    lastFullReadAt: null,
  }
}

function scopedId(home, id) {
  return home.prefix ? `${home.prefix}:${id}` : id
}

export function createAgySessionsReader(options = {}) {
  const projectRoot = resolve(options.projectRoot ?? process.cwd())
  const home = options.home !== undefined ? resolve(String(options.home)) : homedir()
  const runsFolder = options.runsFolder ? resolve(options.runsFolder) : ''
  const dbPath = options.dbPath ? resolve(String(options.dbPath)) : join(home, '.gemini', 'antigravity', 'conversation_summaries.db')
  const brainRoot = options.brainRoot ? resolve(String(options.brainRoot)) : join(home, '.gemini', 'antigravity', 'brain')
  const hasCliOverride = Boolean(options.cliHome || options.cliDbPath || options.cliBrainRoot)
  const useDefaultCli = options.home !== undefined || (!options.dbPath && !options.brainRoot && !hasCliOverride)
  const cliHome = options.cliHome
    ? resolve(String(options.cliHome))
    : useDefaultCli
      ? join(home, '.gemini', 'antigravity-cli')
      : ''
  const cliDbPath = options.cliDbPath
    ? resolve(String(options.cliDbPath))
    : cliHome
      ? join(cliHome, 'conversation_summaries.db')
      : ''
  const cliBrainRoot = options.cliBrainRoot
    ? resolve(String(options.cliBrainRoot))
    : cliHome
      ? join(cliHome, 'brain')
      : options.cliDbPath
        ? join(dirname(cliDbPath), 'brain')
        : ''
  const homes = [
    makeHome('', dbPath, brainRoot),
    ...(cliDbPath || cliBrainRoot ? [makeHome('cli', cliDbPath, cliBrainRoot)] : []),
  ]
  const token = randomBytes(4).toString('hex')
  const now = options.now ?? Date.now
  const quietMs = Number.isFinite(Number(options.quietMs)) ? Number(options.quietMs) : DEFAULT_QUIET_MS
  const emit = typeof options.emit === 'function' ? options.emit : () => {}
  const listFolder = typeof options.listFolder === 'function' ? options.listFolder : (dir) => readdirSync(dir, { withFileTypes: true })
  const statFile = typeof options.statFile === 'function' ? options.statFile : (path) => statSync(path)
  const statStream = typeof options.statFile === 'function' ? options.statFile : (path) => statSync(path, { bigint: true })
  const conversations = new Map()
  const pending = new Map()
  const metaFiles = new Map()
  let skippedIds = new Set()
  let metaFolderStamp = null
  let metaFolderRacy = true
  let hasRacyMeta = false
  let endNumber = 0
  let primed = false
  let stopped = false
  let ticking = false

  function safeEmit(frame) {
    try {
      emit(frame)
    } catch {}
  }

  function openDatabase(source) {
    if (source.db) return source.db
    if (!source.dbPath) return null
    try {
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
      source.db = new DatabaseSync(source.dbPath, { readOnly: true })
    } catch {
      source.db = null
    }
    return source.db
  }

  function prepare(source) {
    if (!source.db || source.allStmt) return
    source.allStmt = source.db.prepare(`SELECT ${COLUMNS} FROM conversation_summaries`)
    source.sinceStmt = source.db.prepare(
      `SELECT ${COLUMNS} FROM conversation_summaries WHERE last_modified_time > ? OR status != '${IDLE_STATUS}'`
    )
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
    if (!runsFolder) return skippedIds
    const stamp = runsFolderStamp()
    const relist = stamp === null || stamp !== metaFolderStamp || metaFolderRacy
    if (!relist && !hasRacyMeta) return skippedIds
    const metaNames = relist ? listMetaNames() : [...metaFiles.keys()]
    const skipped = new Set()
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
      const cached = metaFiles.get(name)
      if (cached && cached.mtimeMs === mtimeMs && !cached.racy) {
        if (cached.sessionId) skipped.add(cached.sessionId)
        continue
      }
      try {
        const meta = JSON.parse(readFileSync(path, 'utf8'))
        const sessionId = typeof meta?.sessionId === 'string' && meta.sessionId !== '' ? meta.sessionId : null
        const racy = isRacyStamp(mtimeMs)
        if (racy) racyMeta = true
        metaFiles.set(name, { mtimeMs, sessionId, racy })
        if (sessionId) skipped.add(sessionId)
      } catch {
        metaFiles.delete(name)
      }
    }
    for (const name of metaFiles.keys()) {
      if (!seen.has(name)) metaFiles.delete(name)
    }
    if (relist) {
      metaFolderStamp = stamp
      metaFolderRacy = isRacyStamp(stamp)
    }
    hasRacyMeta = racyMeta
    skippedIds = skipped
    return skippedIds
  }

  function readRows(source) {
    if (!openDatabase(source)) return []
    try {
      prepare(source)
    } catch {
      try {
        source.db?.close()
      } catch {}
      source.db = null
      source.allStmt = null
      source.sinceStmt = null
      return []
    }
    if (!source.allStmt) return []
    try {
      const at = now()
      const full = source.highWater === null || source.lastFullReadAt === null || at - source.lastFullReadAt >= FULL_READ_MS
      const rows = full ? source.allStmt.all() : source.sinceStmt.all(source.highWater)
      let highest = source.highWater ?? ''
      for (const row of rows) {
        const stamp = typeof row?.last_modified_time === 'string' ? row.last_modified_time : ''
        if (stamp > highest) highest = stamp
      }
      source.highWater = highest
      if (full) source.lastFullReadAt = at
      return rows
    } catch {
      return []
    }
  }

  function transcriptPath(sourceBrainRoot, id) {
    return sourceBrainRoot ? join(sourceBrainRoot, id, TRANSCRIPT) : ''
  }

  function confinedTranscript(path, sourceBrainRoot) {
    if (!path || !sourceBrainRoot) return ''
    try {
      const root = realpathSync.native(sourceBrainRoot)
      const target = realpathSync.native(path)
      const within = relative(root, target)
      if (within && within !== '..' && !within.startsWith(`..${sep}`) && !isAbsolute(within)) return target
    } catch {}
    return ''
  }

  function takeRows(source, rows, skipped) {
    for (const row of rows) {
      const rawId = typeof row?.conversation_id === 'string' ? row.conversation_id : ''
      if (!CONVERSATION_ID.test(rawId)) continue
      const rawParentId = typeof row.parent_conversation_id === 'string' ? row.parent_conversation_id : ''
      if (rawParentId && !CONVERSATION_ID.test(rawParentId)) continue
      const id = scopedId(source, rawId)
      const parentId = rawParentId ? scopedId(source, rawParentId) : ''
      const agentName = typeof row.agent_name === 'string' ? row.agent_name : ''
      const status = typeof row.status === 'string' ? row.status : ''
      const stamp = typeof row.last_modified_time === 'string' ? row.last_modified_time : ''
      const depth = Number.isFinite(row.nesting_depth) ? row.nesting_depth : parentId ? 1 : 0
      let entry = conversations.get(id)
      if (!entry) {
        const path = transcriptPath(source.brainRoot, rawId)
        const existing = primed || skipped.has(rawId) ? '' : confinedTranscript(path, source.brainRoot)
        const initial = existing ? statOf(statStream, existing) : null
        const offset = initial ? Number(initial.size) : 0
        const identity = initial ? fileIdentity(initial) : null
        entry = {
          id,
          rawId,
          brainRoot: source.brainRoot,
          parentId,
          agentName,
          depth,
          status,
          path,
          stream: newStream(path, offset, identity),
          held: [],
          linked: false,
          ended: false,
          decision: 'unknown',
          pathCount: 0,
          projectPaths: 0,
          lines: 0,
          openCalls: 0,
          run: null,
          number: 0,
          skipped: skipped.has(rawId),
          lastModified: stamp,
          changed: true,
        }
        conversations.set(id, entry)
      } else {
        if (parentId) entry.parentId = parentId
        if (agentName) entry.agentName = agentName
        if (status !== entry.status) {
          entry.status = status
          if (status !== IDLE_STATUS) entry.ended = false
        }
        if (depth !== entry.depth) entry.depth = depth
        if (stamp !== '' && stamp !== entry.lastModified) {
          entry.lastModified = stamp
          entry.changed = true
        }
      }
    }
  }

  function rootOf(entry) {
    let current = entry
    const seen = new Set()
    while (current) {
      if (!current.parentId) return current
      if (seen.has(current.id)) return null
      seen.add(current.id)
      current = conversations.get(current.parentId)
    }
    return null
  }

  function byDepth(a, b) {
    const one = a.parentId ? a.depth : 0
    const two = b.parentId ? b.depth : 0
    if (one !== two) return one - two
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  }

  function treeOf(root) {
    const rest = []
    for (const entry of conversations.values()) {
      if (entry === root) continue
      if (rootOf(entry) === root) rest.push(entry)
    }
    rest.sort(byDepth)
    return [root].concat(rest)
  }

  function basePayload(run) {
    return { runId: run.runId, agentId: ANTIGRAVITY_SESSION_AGENT.id, issueId: run.issueId, session: run.rootId }
  }

  function startRun(root) {
    if (root.run?.open) endRun(root, 'succeeded')
    root.number += 1
    const at = now()
    const run = {
      runId: `${root.id}:${token}:${root.number}`,
      rootId: root.id,
      seq: 0,
      startedAt: at,
      lastGrowth: at,
      openCalls: 0,
      open: true,
    }
    root.run = run
    safeEmit({ type: 'heartbeat.run.queued', companyId: `company-${root.id}`, createdAt: iso(at), payload: basePayload(run) })
    safeEmit({
      type: 'heartbeat.run.status',
      companyId: `company-${root.id}`,
      createdAt: iso(at),
      payload: { ...basePayload(run), status: 'running', error: null, errorCode: null, startedAt: iso(at), finishedAt: null },
    })
    return run
  }

  function ensureRun(root) {
    return root.run?.open ? root.run : startRun(root)
  }

  function clearTreePending(root) {
    for (const member of treeOf(root)) {
      pending.delete(member.id)
      member.openCalls = 0
    }
  }

  function markSkipped(entry) {
    if (entry.skipped) return
    entry.skipped = true
    entry.held = []
    pending.delete(entry.id)
    if (entry.parentId) {
      if (entry.openCalls > 0) {
        const root = rootOf(entry)
        if (root?.run?.open) root.run.openCalls = Math.max(0, root.run.openCalls - entry.openCalls)
      }
      entry.openCalls = 0
    } else {
      for (const member of treeOf(entry)) {
        member.held = []
        pending.delete(member.id)
        member.openCalls = 0
      }
    }
    if (entry.run?.open) endRun(entry, 'succeeded')
  }

  function endRun(root, status) {
    const run = root.run
    if (!run?.open) return
    run.open = false
    clearTreePending(root)
    const at = now()
    safeEmit({
      type: 'heartbeat.run.status',
      companyId: `company-${root.id}`,
      createdAt: iso(at),
      payload: { ...basePayload(run), status, error: null, errorCode: null, startedAt: iso(run.startedAt), finishedAt: iso(at) },
    })
  }

  function sendStep(run, step) {
    const own = conversations.get(step.conversation_id)
    step.root_conversation_id = run.rootId
    if (own?.parentId && own.agentName) step.name = own.agentName
    run.seq += 1
    const at = now()
    safeEmit({
      type: 'heartbeat.run.log',
      companyId: `company-${run.rootId}`,
      createdAt: iso(at),
      payload: {
        ...basePayload(run),
        ts: iso(at),
        seq: run.seq,
        stream: 'stdout',
        chunk: `${JSON.stringify({ event: 'step_update', step_update: step })}\n`,
        truncated: false,
      },
    })
  }

  function pendingOf(id) {
    let list = pending.get(id)
    if (!list) {
      list = []
      pending.set(id, list)
    }
    return list
  }

  function countPaths(root, json) {
    if (json.type !== 'PLANNER_RESPONSE') return
    const calls = Array.isArray(json.tool_calls) ? json.tool_calls : []
    for (const call of calls) {
      const parameters = parseArgs(call?.args)
      for (const key of PATH_KEYS) {
        const path = absolutePath(parameters[key])
        if (!path) continue
        if (root.brainRoot && pathInside(path, root.brainRoot)) continue
        root.pathCount += 1
        if (pathInside(path, projectRoot)) root.projectPaths += 1
      }
    }
  }

  function projectDecision(root) {
    if (root.projectPaths >= 2 && root.projectPaths * 2 > root.pathCount) return 'inside'
    return root.pathCount >= PATH_DECISION_LIMIT ? 'outside' : 'unknown'
  }

  function countTailPaths(root, stream) {
    const size = stream.offset
    if (size <= 0) return
    const path = confinedTranscript(stream.path, root.brainRoot)
    if (!path) return
    const start = Math.max(0, size - LOOKBACK_BYTES)
    let fd
    try {
      fd = openSync(path, 'r')
    } catch {
      return
    }
    let text = ''
    try {
      const buffer = Buffer.alloc(size - start)
      const read = readSync(fd, buffer, 0, buffer.length, start)
      if (read > 0) text = buffer.subarray(0, read).toString('utf8')
    } catch {
      text = ''
    } finally {
      closeSync(fd)
    }
    if (!text) return
    const lines = text.split(/\r?\n/)
    if (start > 0) lines.shift()
    for (const line of lines) {
      if (!line.trim()) continue
      let json
      try {
        json = JSON.parse(line)
      } catch {
        continue
      }
      if (!json || typeof json !== 'object') continue
      countPaths(root, json)
    }
  }

  function lookBack(entries) {
    const byRoot = new Map()
    for (const entry of entries) {
      if (entry.skipped) continue
      const root = rootOf(entry)
      if (!root || root.skipped) continue
      if (!byRoot.has(root)) byRoot.set(root, [])
      if (entry !== root && entry.stream.offset > 0) byRoot.get(root).push(entry)
    }
    for (const [root, children] of byRoot) {
      if (root.status !== IDLE_STATUS) {
        countTailPaths(root, root.stream)
        children.sort((a, b) => b.lastModified.localeCompare(a.lastModified))
        for (const child of children.slice(0, LOOKBACK_CHILDREN)) countTailPaths(root, child.stream)
      } else {
        for (const child of children) {
          if (child.status !== IDLE_STATUS) countTailPaths(root, child.stream)
        }
      }
      root.decision = projectDecision(root)
    }
  }

  function hold(entry, json) {
    if (typeof json.content !== 'string') {
      delete json.content
    } else if (json.content.length > RESULT_LIMIT) {
      /*
       * Copy the slice so it does not keep the full result in memory.
       */
      json.content = Buffer.from(json.content.slice(0, RESULT_LIMIT), 'utf16le').toString('utf16le')
    }
    if (entry.held.length >= HELD_LIMIT) entry.held.shift()
    entry.held.push(json)
  }

  function flushTree(root) {
    for (const entry of treeOf(root)) {
      if (entry.held.length === 0) continue
      if (entry !== root && (!entry.parentId || !entry.linked)) continue
      const queued = entry.held
      entry.held = []
      for (const json of queued) apply(entry, root, json)
    }
  }

  function handleLine(entry, root, line) {
    if (root.decision === 'outside') return
    let json
    try {
      json = JSON.parse(line)
    } catch {
      return
    }
    if (!json || typeof json !== 'object') return
    if (!LINE_TYPES.has(json.type)) return
    if (root.decision === 'unknown') {
      countPaths(root, json)
      root.decision = projectDecision(root)
      if (root.decision === 'outside') {
        for (const member of treeOf(root)) member.held = []
        return
      }
      hold(entry, json)
      if (root.decision === 'inside') flushTree(root)
      return
    }
    if (entry.parentId && !entry.linked) {
      hold(entry, json)
      return
    }
    apply(entry, root, json)
  }

  function apply(entry, root, json) {
    entry.lines += 1
    if (json.type === 'USER_INPUT') {
      ensureRun(root)
      return
    }
    if (json.type === 'PLANNER_RESPONSE') {
      const calls = Array.isArray(json.tool_calls) ? json.tool_calls : []
      if (calls.length === 0) return
      const run = ensureRun(root)
      const base = Number.isFinite(json.step_index) ? json.step_index : 0
      const at = Date.parse(json.created_at)
      calls.forEach((call, index) => {
        const name = typeof call?.name === 'string' && call.name !== '' ? call.name : 'other'
        const parameters = parseArgs(call?.args)
        if (typeof options.onLaneCommand === 'function' && name === 'run_command' && Number.isFinite(at)) {
          const cwd = typeof parameters.Cwd === 'string' ? resolve(projectRoot, parameters.Cwd) : projectRoot
          for (const launch of laneCommandsFromShell(parameters.CommandLine, cwd)) {
            options.onLaneCommand({
              ...launch, harness: 'agy', session: root.id, at,
              call: `agy:${entry.id}:${base}.${index}:${launch.lane}:${(launch.briefs ?? []).join(',')}`,
            })
          }
        }
        const toolName = name === 'invoke_subagent' ? 'subagent_call' : name
        const stepIndex = `${base}.${index}`
        sendStep(run, {
          conversation_id: entry.id,
          step_index: stepIndex,
          state: 'ACTIVE',
          step_type: 'tool',
          tool_name: toolName,
          tool_info: { name: toolName, parameters },
        })
        entry.openCalls += 1
        run.openCalls += 1
        pendingOf(entry.id).push({ stepIndex, toolName, parameters })
      })
      return
    }
    if (json.type !== 'GENERIC') return
    const list = pending.get(entry.id)
    const call = list?.shift()
    if (list && list.length === 0) pending.delete(entry.id)
    if (!call) return
    const run = root.run
    if (!run?.open) return
    const state = json.status === 'ERROR' ? 'ERROR' : 'DONE'
    const output = typeof json.content === 'string' ? json.content.slice(0, RESULT_LIMIT) : ''
    const error = typeof json.error === 'string' && json.error.trim() !== '' ? json.error.trim() : ''
    sendStep(run, {
      conversation_id: entry.id,
      step_index: call.stepIndex,
      state,
      step_type: 'tool',
      tool_name: call.toolName,
      tool_info: { name: call.toolName, parameters: call.parameters, output, ...(error ? { error } : {}) },
    })
    entry.openCalls = Math.max(0, entry.openCalls - 1)
    run.openCalls = Math.max(0, run.openCalls - 1)
  }

  function linkChildren() {
    const children = [...conversations.values()].filter((entry) => entry.parentId).sort(byDepth)
    for (const entry of children) {
      if (entry.linked || entry.skipped) continue
      const parent = conversations.get(entry.parentId)
      if (!parent || parent.skipped) continue
      const root = rootOf(entry)
      if (!root || root.skipped || root.decision !== 'inside') continue
      const run = ensureRun(root)
      entry.linked = true
      const name = entry.agentName || 'subagent'
      const parameters = { Role: name, TypeName: name }
      const stepIndex = `link.${entry.id}`
      sendStep(run, {
        conversation_id: parent.id,
        step_index: stepIndex,
        state: 'ACTIVE',
        step_type: 'subagent',
        tool_name: 'invoke_subagent',
        tool_info: { name: 'invoke_subagent', parameters },
      })
      sendStep(run, {
        conversation_id: parent.id,
        step_index: stepIndex,
        state: 'DONE',
        step_type: 'subagent',
        tool_name: 'invoke_subagent',
        tool_info: { name: 'invoke_subagent', parameters },
        subagent_info: { subagents: [{ role: name, conversation_id: entry.id }] },
      })
    }
  }

  function endIdleChildren() {
    for (const entry of conversations.values()) {
      if (!entry.parentId || entry.skipped || !entry.linked || entry.ended) continue
      if (entry.status !== IDLE_STATUS) continue
      if (entry.openCalls > 0) continue
      const root = rootOf(entry)
      if (!root || !root.run?.open) continue
      const parent = conversations.get(entry.parentId)
      if (!parent) continue
      entry.ended = true
      endNumber += 1
      sendStep(root.run, {
        conversation_id: parent.id,
        step_index: `end.${endNumber}`,
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'manage_subagents',
        tool_info: {
          name: 'manage_subagents',
          parameters: { Action: 'list' },
          output: JSON.stringify([{ conversationId: entry.id, state: 'idle' }]),
        },
      })
    }
  }

  function readStream(stream, sourceBrainRoot, onLine) {
    const path = confinedTranscript(stream.path, sourceBrainRoot)
    if (!path) return false
    let stat
    try {
      stat = statStream(path)
    } catch {
      return false
    }
    const size = Number(stat.size)
    const currentId = fileIdentity(stat)
    if (fileReplaced(stream.identity, currentId) || size < stream.offset) {
      stream.offset = 0
      stream.buffer = ''
      stream.skipLine = false
      stream.decoder = new StringDecoder('utf8')
    }
    if (currentId !== null) stream.identity = currentId
    if (size === stream.offset) return false
    let fd
    try {
      fd = openSync(path, 'r')
    } catch {
      return false
    }
    try {
      const buffer = Buffer.alloc(READ_CHUNK)
      while (stream.offset < size) {
        const wanted = Math.min(READ_CHUNK, size - stream.offset)
        const read = readSync(fd, buffer, 0, wanted, stream.offset)
        if (read <= 0) break
        stream.offset += read
        stream.buffer += stream.decoder.write(buffer.subarray(0, read))
        if (stream.buffer.length > MAX_PARTIAL) readLines(stream, onLine)
      }
    } finally {
      closeSync(fd)
    }
    readLines(stream, onLine)
    return true
  }

  function readLines(stream, onLine) {
    if (stream.skipLine) {
      const cut = stream.buffer.indexOf('\n')
      if (cut === -1) {
        stream.buffer = ''
        return
      }
      stream.buffer = stream.buffer.slice(cut + 1)
      stream.skipLine = false
    }
    const parts = stream.buffer.split(/\r?\n/)
    stream.buffer = parts.pop() ?? ''
    for (const line of parts) {
      if (line.trim()) onLine(line)
    }
    if (stream.buffer.length > MAX_PARTIAL) {
      stream.buffer = ''
      stream.skipLine = true
    }
  }

  function drainHeld() {
    for (const entry of [...conversations.values()].sort(byDepth)) {
      if (entry.held.length === 0) continue
      if (entry.parentId && !entry.linked) continue
      const root = rootOf(entry)
      if (!root || root.skipped || root.decision !== 'inside') continue
      const queued = entry.held
      entry.held = []
      for (const json of queued) apply(entry, root, json)
    }
  }

  function treeIdle(root) {
    for (const entry of treeOf(root)) {
      if (entry.skipped) continue
      if (entry.status !== IDLE_STATUS) return false
    }
    return true
  }

  function endRuns() {
    for (const entry of conversations.values()) {
      if (entry.parentId) continue
      const run = entry.run
      if (!run?.open) continue
      const idle = treeIdle(entry)
      if (run.openCalls === 0 && entry.decision === 'inside' && idle) {
        endRun(entry, 'succeeded')
        continue
      }
      if (now() - run.lastGrowth >= (idle ? quietMs : RUNNING_QUIET_MS)) endRun(entry, 'succeeded')
    }
  }

  function tick() {
    if (stopped || ticking) return
    ticking = true
    try {
      const skipped = skippedSessions()
      for (const source of homes) takeRows(source, readRows(source), skipped)
      for (const entry of conversations.values()) {
        if (!entry.skipped && skipped.has(entry.rawId)) markSkipped(entry)
      }
      const entries = [...conversations.values()].sort(byDepth)
      if (!primed) lookBack(entries)
      for (const entry of entries) {
        if (entry.skipped) continue
        const root = rootOf(entry)
        if (!root || root.skipped || root.decision === 'outside') continue
        if (!entry.changed && entry.status === IDLE_STATUS) continue
        if (readStream(entry.stream, entry.brainRoot, (line) => handleLine(entry, root, line))) {
          if (root.run?.open) root.run.lastGrowth = now()
        }
      }
      for (const entry of conversations.values()) entry.changed = false
      linkChildren()
      drainHeld()
      endIdleChildren()
      endRuns()
      primed = true
    } catch {
    } finally {
      ticking = false
    }
  }

  function stop() {
    stopped = true
    conversations.clear()
    pending.clear()
    metaFiles.clear()
    skippedIds.clear()
    metaFolderStamp = null
    metaFolderRacy = true
    hasRacyMeta = false
    for (const source of homes) {
      source.highWater = null
      source.lastFullReadAt = null
      if (source.db) {
        try {
          source.db.close()
        } catch {}
        source.db = null
      }
      source.allStmt = null
      source.sinceStmt = null
    }
  }

  return {
    agent: { ...ANTIGRAVITY_SESSION_AGENT },
    agents: [{ ...ANTIGRAVITY_SESSION_AGENT }],
    tick,
    stop,
    projectRoot,
    sessions: () => conversations,
    metaFiles: () => metaFiles,
    pending: () => pending,
    open: () => new Map([...conversations.values()].filter((entry) => entry.run?.open).map((entry) => [entry.id, entry.run])),
    emit,
  }
}
