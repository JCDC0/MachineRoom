import { randomBytes } from 'node:crypto'
import { closeSync, lstatSync, openSync, readFileSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { pathInside } from '../src/briefs/run.js'
import { codexThreadId } from './codex-rollout.js'
import { laneCommandsFromShell } from './lanes-source.js'

const READ_CHUNK = 64 * 1024
const LOG_HEAD_BYTES = 32 * 1024
const MAX_PARTIAL = 1024 * 1024
const RESULT_LIMIT = 2000
const HELD_LIMIT = 200
const MAX_EVICTED = 200
const DEFAULT_QUIET_MS = 30000
const OPEN_CALL_QUIET_MS = 30 * 60 * 1000
const DEFAULT_IDLE_MS = 30 * 60 * 1000
const DEFAULT_IDLE_POLL_MS = 30 * 1000

export const CODEX_SESSION_AGENT = {
  id: 'agent-codex-session',
  key: 'codex-session',
  name: 'Codex session',
  adapterType: 'codex_local',
  parser: 'codex',
  role: null,
}

function iso(ms) {
  const value = Number.isFinite(ms) ? ms : Date.now()
  return new Date(value).toISOString()
}

function resolveCodexHome(options) {
  if (typeof options.codexHome === 'string' && options.codexHome.trim() !== '') return resolve(options.codexHome.trim())
  const env = options.env ?? (options.home !== undefined ? {} : process.env)
  const fromEnv = typeof env?.CODEX_HOME === 'string' ? env.CODEX_HOME.trim() : ''
  if (fromEnv !== '') return resolve(fromEnv)
  return join(options.home ?? homedir(), '.codex')
}

function threadIdFromName(name) {
  const match = String(name ?? '').match(/^rollout-\d{4}-\d{2}-\d{2}T[\d-]+-(.+)\.jsonl$/)
  if (match && /^[A-Za-z0-9-]+$/.test(match[1])) return match[1]
  const stem = String(name ?? '').replace(/^rollout-/, '').replace(/\.jsonl$/, '')
  return /^[A-Za-z0-9-]+$/.test(stem) ? stem : ''
}

function parseJsonObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function commandStringFromArgs(args) {
  if (typeof args === 'string') return args
  if (!args || typeof args !== 'object') return ''
  if (typeof args.cmd === 'string') return args.cmd
  if (typeof args.command === 'string') return args.command
  if (Array.isArray(args.command)) return args.command.map((part) => String(part ?? '')).join(' ')
  return ''
}

function normalizeFileChanges(raw) {
  const out = []
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue
      const path = entry.path ?? entry.file
      if (typeof path !== 'string' || !path.trim()) continue
      const kind = typeof entry.kind === 'string'
        ? entry.kind
        : (typeof entry.kind?.type === 'string' ? entry.kind.type : (typeof entry.type === 'string' ? entry.type : 'update'))
      out.push({ path, kind })
    }
    return out
  }
  if (raw && typeof raw === 'object') {
    for (const [path, detail] of Object.entries(raw)) {
      if (!path || !detail || typeof detail !== 'object') continue
      const kind = typeof detail.type === 'string' ? detail.type : (typeof detail.kind === 'string' ? detail.kind : 'update')
      out.push({ path, kind })
    }
  }
  return out
}

function parseApplyPatch(text) {
  const changes = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = line.match(/^\*\*\*\s+(Add|Update|Delete)\s+File:\s+(.+)$/i)
    if (!match) continue
    const action = match[1].toLowerCase()
    const path = match[2].trim()
    if (!path) continue
    changes.push({ path, kind: action === 'add' ? 'add' : action === 'delete' ? 'delete' : 'update' })
  }
  return changes
}

function parseMcpToolName(name, args) {
  if (name === 'mcp_tool_call') {
    return {
      server: typeof args.server === 'string' ? args.server : '',
      tool: typeof args.tool === 'string' ? args.tool : '',
    }
  }
  const rest = name.slice(5)
  const cut = rest.indexOf('__')
  if (cut === -1) return { server: rest, tool: '' }
  return { server: rest.slice(0, cut), tool: rest.slice(cut + 2) }
}

function errorText(value) {
  if (typeof value === 'string') return value.trim().slice(0, RESULT_LIMIT)
  if (value && typeof value === 'object') {
    const message = typeof value.message === 'string' ? value.message : (typeof value.error === 'string' ? value.error : '')
    return message.trim().slice(0, RESULT_LIMIT)
  }
  return ''
}

function outputFailed(output, metadata) {
  if (metadata && typeof metadata === 'object' && typeof metadata.exit_code === 'number' && metadata.exit_code !== 0) return true
  if (typeof output === 'string') {
    const trimmed = output.trim()
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (parsed?.status === 'error' || parsed?.status === 'failed' || parsed?.error) return true
        if (typeof parsed?.metadata?.exit_code === 'number' && parsed.metadata.exit_code !== 0) return true
      } catch {}
    }
  }
  return false
}

function newStream(path, offset) {
  return { path, offset, buffer: '', decoder: new StringDecoder('utf8'), skipLine: false }
}

function readHeadText(path, limit) {
  let fd
  try {
    fd = openSync(path, 'r')
  } catch {
    return ''
  }
  try {
    const buffer = Buffer.alloc(limit)
    const read = readSync(fd, buffer, 0, limit, 0)
    return read > 0 ? buffer.subarray(0, read).toString('utf8') : ''
  } catch {
    return ''
  } finally {
    try {
      closeSync(fd)
    } catch {}
  }
}

export function createCodexSessionsReader(options = {}) {
  const projectRoot = resolve(options.projectRoot ?? process.cwd())
  const codexHome = resolveCodexHome(options)
  const sessionsRoot = options.sessionsRoot ? resolve(String(options.sessionsRoot)) : join(codexHome, 'sessions')
  const runsFolder = options.runsFolder ? resolve(String(options.runsFolder)) : ''
  const token = randomBytes(4).toString('hex')
  const now = typeof options.now === 'function' ? options.now : Date.now
  const quietMs = Number.isFinite(Number(options.quietMs)) ? Number(options.quietMs) : DEFAULT_QUIET_MS
  const idleMs = Number.isFinite(Number(options.idleMs)) ? Number(options.idleMs) : DEFAULT_IDLE_MS
  const idlePollMs = Number.isFinite(Number(options.idlePollMs)) ? Number(options.idlePollMs) : Math.min(idleMs, DEFAULT_IDLE_POLL_MS)
  const emit = typeof options.emit === 'function' ? options.emit : () => {}
  const listFolder = typeof options.listFolder === 'function' ? options.listFolder : (dir) => readdirSync(dir, { withFileTypes: true })
  const statFile = typeof options.statFile === 'function' ? options.statFile : (path) => statSync(path)
  const sessions = new Map()
  const evicted = new Map()
  const forgotten = new Map()
  const metaFiles = new Map()
  const dirCache = new Map()
  let verifiedSessionIds = new Set()
  let skippedIds = new Set()
  let metaFolderStamp = null
  let primed = false
  let stopped = false
  let ticking = false
  let syntheticSeq = 0

  function safeEmit(frame) {
    try {
      emit(frame)
    } catch {}
  }

  function folderStamp(dir) {
    try {
      const stat = statSync(dir, { bigint: true })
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

  function readLogThreadId(metaName, cached) {
    const logPath = join(runsFolder, metaName.replace(/\.meta\.json$/, '.log'))
    let logMtimeMs = null
    try {
      logMtimeMs = statFile(logPath).mtimeMs
    } catch {
      return { logThreadId: '', logMtimeMs: null }
    }
    if (cached && cached.logMtimeMs === logMtimeMs && cached.logThreadId) {
      return { logThreadId: cached.logThreadId, logMtimeMs }
    }
    if (cached && cached.logMtimeMs === logMtimeMs && cached.logThreadId !== undefined) {
      return { logThreadId: cached.logThreadId, logMtimeMs }
    }
    const threadId = codexThreadId(readHeadText(logPath, LOG_HEAD_BYTES))
    return { logThreadId: threadId, logMtimeMs }
  }

  function skippedSessions() {
    if (!runsFolder) return skippedIds
    const stamp = folderStamp(runsFolder)
    const hasPendingCodexLog = [...metaFiles.values()].some((entry) => entry.isCodex && !entry.logThreadId)
    if (stamp === metaFolderStamp && !hasPendingCodexLog) return skippedIds
    const metaNames = stamp === metaFolderStamp ? [...metaFiles.keys()] : listMetaNames()
    const skipped = new Set()
    const seen = new Set(metaNames)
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
      if (!cached || cached.mtimeMs !== mtimeMs) {
        try {
          const meta = JSON.parse(readFileSync(path, 'utf8'))
          const sessionId = typeof meta?.sessionId === 'string' && meta.sessionId !== '' ? meta.sessionId : null
          const threadId = typeof meta?.threadId === 'string' && meta.threadId !== '' ? meta.threadId : null
          const isCodex = meta?.harness === 'codex' || (!meta?.harness && typeof meta?.lane === 'string' && meta.lane.startsWith('codex'))
          cached = { mtimeMs, sessionId, threadId, isCodex, logThreadId: '', logMtimeMs: null }
          metaFiles.set(name, cached)
        } catch {
          metaFiles.delete(name)
          continue
        }
      }
      if (cached.isCodex && !cached.logThreadId) {
        const logInfo = readLogThreadId(name, cached)
        cached.logThreadId = logInfo.logThreadId
        cached.logMtimeMs = logInfo.logMtimeMs
      }
      if (cached.sessionId) skipped.add(cached.sessionId)
      if (cached.threadId) skipped.add(cached.threadId)
      if (cached.logThreadId) skipped.add(cached.logThreadId)
    }
    for (const name of metaFiles.keys()) {
      if (!seen.has(name)) metaFiles.delete(name)
    }
    metaFolderStamp = stamp
    skippedIds = skipped
    return skippedIds
  }

  function cachedEntries(dir) {
    const stamp = folderStamp(dir)
    if (stamp === null) {
      dirCache.delete(dir)
      return []
    }
    const cached = dirCache.get(dir)
    if (cached && cached.stamp === stamp) return cached.entries
    let entries
    try {
      entries = listFolder(dir)
    } catch {
      dirCache.delete(dir)
      return []
    }
    dirCache.set(dir, { stamp, entries })
    return entries
  }

  function confinedRollout(path) {
    try {
      const root = realpathSync.native(sessionsRoot)
      const stat = lstatSync(path)
      if (stat.isSymbolicLink() || !stat.isFile()) return ''
      const target = realpathSync.native(path)
      const within = relative(root, target)
      if (within && within !== '..' && !within.startsWith(`..${sep}`) && !isAbsolute(within)) return target
    } catch {}
    return ''
  }

  function discoverRollouts() {
    const found = []
    for (const year of cachedEntries(sessionsRoot)) {
      if (!year.isDirectory() || !/^\d{4}$/.test(year.name)) continue
      const yearDir = join(sessionsRoot, year.name)
      for (const month of cachedEntries(yearDir)) {
        if (!month.isDirectory() || !/^\d{2}$/.test(month.name)) continue
        const monthDir = join(yearDir, month.name)
        for (const day of cachedEntries(monthDir)) {
          if (!day.isDirectory() || !/^\d{2}$/.test(day.name)) continue
          const dayDir = join(monthDir, day.name)
          for (const entry of cachedEntries(dayDir)) {
            if (!entry.isFile()) continue
            if (!entry.name.startsWith('rollout-') || !entry.name.endsWith('.jsonl')) continue
            found.push({ path: join(dayDir, entry.name), name: entry.name })
          }
        }
      }
    }
    return found
  }

  function insideProject(cwd) {
    if (typeof cwd !== 'string' || cwd.trim() === '') return false
    let folder
    try {
      folder = resolve(cwd)
    } catch {
      return false
    }
    return pathInside(folder, projectRoot)
  }

  function readHeaderMeta(path) {
    const head = readHeadText(path, READ_CHUNK)
    const cut = head.indexOf('\n')
    if (cut === -1) return null
    for (const raw of head.slice(0, cut).split(/\r?\n/)) {
      if (!raw.trim()) continue
      try {
        const json = JSON.parse(raw)
        if (json?.type !== 'session_meta' || !json.payload || typeof json.payload !== 'object') return null
        const id = typeof json.payload.id === 'string' && json.payload.id ? json.payload.id : (typeof json.payload.session_id === 'string' ? json.payload.session_id : '')
        const cwd = typeof json.payload.cwd === 'string' ? json.payload.cwd : ''
        return { id, cwd }
      } catch {
        return null
      }
    }
    return null
  }

  function basePayload(run, session) {
    return { runId: run.runId, agentId: CODEX_SESSION_AGENT.id, issueId: run.issueId, session: session.id }
  }

  function send(type, session, payload) {
    safeEmit({ type, companyId: `company-${session.id}`, createdAt: iso(now()), payload })
  }

  function startRun(session) {
    if (session.run?.open) endRun(session, 'succeeded', null)
    const at = now()
    session.number += 1
    const runId = `${session.id}:${token}:${session.number}`
    const run = {
      runId,
      issueId: `issue-${runId}`,
      seq: 0,
      startedAt: at,
      lastGrowth: at,
      open: true,
      openCalls: new Set(),
      pendingCalls: new Map(),
    }
    session.run = run
    send('heartbeat.run.queued', session, basePayload(run, session))
    send('heartbeat.run.status', session, {
      ...basePayload(run, session),
      status: 'running',
      error: null,
      errorCode: null,
      startedAt: iso(at),
      finishedAt: null,
    })
    return run
  }

  function ensureRun(session) {
    return session.run?.open ? session.run : startRun(session)
  }

  function endRun(session, status, error = null) {
    const run = session.run
    if (!run?.open) return
    run.open = false
    run.openCalls.clear()
    run.pendingCalls.clear()
    const at = now()
    send('heartbeat.run.status', session, {
      ...basePayload(run, session),
      status,
      error,
      errorCode: null,
      startedAt: iso(run.startedAt),
      finishedAt: iso(at),
    })
  }

  function emitCodexEvent(session, run, event, at) {
    run.seq += 1
    const stamp = now()
    run.lastGrowth = stamp
    safeEmit({
      type: 'heartbeat.run.log',
      companyId: `company-${session.id}`,
      createdAt: iso(stamp),
      payload: {
        ...basePayload(run, session),
        ts: iso(at),
        seq: run.seq,
        stream: 'stdout',
        chunk: `${JSON.stringify(event)}\n`,
        truncated: false,
      },
    })
  }

  function maybeOnLaneCommand(session, command, cwd, at, callId) {
    if (typeof options.onLaneCommand !== 'function' || !command || !Number.isFinite(at)) return
    const resolvedCwd = typeof cwd === 'string' && cwd.trim() ? resolve(projectRoot, cwd) : projectRoot
    for (const launch of laneCommandsFromShell(command, resolvedCwd)) {
      options.onLaneCommand({
        ...launch,
        harness: 'codex',
        session: session.id,
        at,
        call: `codex:${session.id}:${callId}:${launch.lane}:${(launch.briefs ?? []).join(',')}`,
      })
    }
  }

  function nextCallId(prefix) {
    syntheticSeq += 1
    return `${prefix}-${syntheticSeq}`
  }

  function findPendingByKind(run, kind) {
    let found = null
    for (const entry of run.pendingCalls.values()) {
      if (entry.kind === kind && !entry.completed) found = entry
    }
    return found
  }

  function completeCommandItem(session, run, item, isStart, isFailed, at) {
    const command = typeof item.command === 'string' ? item.command : ''
    const cwd = typeof item.cwd === 'string' && item.cwd ? item.cwd : (session.cwd || projectRoot)
    const exitCode = typeof item.exit_code === 'number' ? item.exit_code : undefined
    const failed = isFailed || item.status === 'failed' || item.status === 'error' || (exitCode !== undefined && exitCode !== 0)
    const output = typeof item.aggregated_output === 'string'
      ? item.aggregated_output.slice(0, RESULT_LIMIT)
      : (typeof item.output === 'string' ? item.output.slice(0, RESULT_LIMIT) : '')
    const pending = !isStart ? findPendingByKind(run, 'command') : null
    const id = pending ? pending.id : (typeof item.id === 'string' && item.id ? item.id : nextCallId('cmd'))
    if (pending) {
      pending.completed = true
      run.openCalls.delete(pending.id)
    } else if (isStart) {
      run.openCalls.add(id)
    } else {
      run.openCalls.delete(id)
    }
    if (!pending) maybeOnLaneCommand(session, command, cwd, at, id)
    emitCodexEvent(session, run, {
      type: isStart ? 'item.started' : (failed ? 'item.failed' : 'item.completed'),
      item: {
        id,
        type: 'command_execution',
        command: command || pending?.command || '',
        ...(exitCode !== undefined ? { exit_code: exitCode } : {}),
        ...(typeof item.status === 'string' ? { status: item.status } : {}),
        ...(output ? { output } : {}),
      },
    }, at)
  }

  function completeFileChangeItem(session, run, item, isStart, isFailed, at) {
    const changes = normalizeFileChanges(
      item.changes ?? (item.path || item.file ? [{ path: item.path || item.file, kind: item.kind ?? 'update' }] : [])
    )
    const pending = !isStart ? findPendingByKind(run, 'file_change') : null
    const finalChanges = changes.length > 0 ? changes : (pending?.changes ?? [])
    if (finalChanges.length === 0) return
    const failed = isFailed || item.status === 'failed' || item.status === 'error'
    const id = pending ? pending.id : (typeof item.id === 'string' && item.id ? item.id : nextCallId('file'))
    if (pending) {
      pending.completed = true
      run.openCalls.delete(pending.id)
    } else if (isStart) {
      run.openCalls.add(id)
    } else {
      run.openCalls.delete(id)
    }
    emitCodexEvent(session, run, {
      type: isStart ? 'item.started' : (failed ? 'item.failed' : 'item.completed'),
      item: {
        id,
        type: 'file_change',
        changes: finalChanges,
        ...(typeof item.status === 'string' ? { status: item.status } : {}),
      },
    }, at)
  }

  function completeWebSearchItem(session, run, item, isStart, isFailed, at) {
    const query = typeof item.query === 'string' ? item.query : (typeof item.action?.query === 'string' ? item.action.query : '')
    const pending = !isStart ? findPendingByKind(run, 'web_search') : null
    const id = pending ? pending.id : (typeof item.id === 'string' && item.id ? item.id : nextCallId('web'))
    if (pending) {
      pending.completed = true
      run.openCalls.delete(pending.id)
    } else if (isStart) {
      run.openCalls.add(id)
    } else {
      run.openCalls.delete(id)
    }
    emitCodexEvent(session, run, {
      type: isStart ? 'item.started' : (isFailed ? 'item.failed' : 'item.completed'),
      item: { id, type: 'web_search', query: query || pending?.query || '' },
    }, at)
  }

  function completeMcpItem(session, run, item, isStart, isFailed, at) {
    const server = typeof item.server === 'string' ? item.server : ''
    const tool = typeof item.tool === 'string' ? item.tool : ''
    const pending = !isStart ? findPendingByKind(run, 'mcp_tool_call') : null
    const id = pending ? pending.id : (typeof item.id === 'string' && item.id ? item.id : nextCallId('mcp'))
    if (pending) {
      pending.completed = true
      run.openCalls.delete(pending.id)
    } else if (isStart) {
      run.openCalls.add(id)
    } else {
      run.openCalls.delete(id)
    }
    emitCodexEvent(session, run, {
      type: isStart ? 'item.started' : (isFailed ? 'item.failed' : 'item.completed'),
      item: {
        id,
        type: 'mcp_tool_call',
        server: server || pending?.server || '',
        tool: tool || pending?.tool || '',
        ...(typeof item.status === 'string' ? { status: item.status } : {}),
      },
    }, at)
  }

  function handleEventMsg(session, payload, at) {
    if (!payload || typeof payload !== 'object') return
    const type = payload.type
    if (type === 'task_started' || type === 'turn_started') {
      const run = startRun(session)
      emitCodexEvent(session, run, { type: 'turn.started' }, at)
      return
    }
    if (type === 'task_complete' || type === 'turn_complete') {
      const run = session.run
      if (!run?.open) return
      const err = errorText(payload.error)
      if (err) {
        emitCodexEvent(session, run, { type: 'turn.failed', error: { message: err } }, at)
        endRun(session, 'failed', err)
      } else {
        emitCodexEvent(session, run, { type: 'turn.completed' }, at)
        endRun(session, 'succeeded', null)
      }
      return
    }
    if (type === 'turn_aborted') {
      const run = session.run
      if (!run?.open) return
      const reason = typeof payload.reason === 'string' && payload.reason.trim() ? payload.reason.trim() : 'aborted'
      emitCodexEvent(session, run, { type: 'turn.failed', error: { message: reason } }, at)
      endRun(session, 'failed', reason)
      return
    }
    if (type === 'error' || type === 'stream_error') {
      const run = session.run
      if (!run?.open) return
      emitCodexEvent(session, run, { type: 'error', message: errorText(payload.error ?? payload.message) || 'error' }, at)
      return
    }
    if (type !== 'item_started' && type !== 'item_completed' && type !== 'item_failed') return
    const item = payload.item
    if (!item || typeof item !== 'object') return
    const isStart = type === 'item_started'
    const isFailed = type === 'item_failed'
    if (item.type === 'CommandExecution' || item.type === 'command_execution') {
      completeCommandItem(session, ensureRun(session), item, isStart, isFailed, at)
    } else if (item.type === 'FileChange' || item.type === 'file_change') {
      completeFileChangeItem(session, ensureRun(session), item, isStart, isFailed, at)
    } else if ((item.type === 'Extension' && item.kind === 'web.search') || item.type === 'web_search') {
      completeWebSearchItem(session, ensureRun(session), item, isStart, isFailed, at)
    } else if (item.type === 'McpToolCall' || item.type === 'mcp_tool_call') {
      completeMcpItem(session, ensureRun(session), item, isStart, isFailed, at)
    } else if (item.type === 'UserMessage' && !session.run?.open) {
      startRun(session)
    }
  }

  function handleResponseItem(session, payload, at) {
    if (!payload || typeof payload !== 'object') return
    const type = payload.type
    if (type === 'message' && payload.role === 'user') {
      if (!session.run?.open) startRun(session)
      return
    }
    if (type === 'function_call') {
      const callId = typeof payload.call_id === 'string' && payload.call_id ? payload.call_id : (typeof payload.id === 'string' && payload.id ? payload.id : nextCallId('fn'))
      const name = typeof payload.name === 'string' ? payload.name : ''
      const args = parseJsonObject(payload.arguments)
      if (name === 'exec_command' || name === 'shell_command' || name === 'shell' || name === 'bash') {
        const command = commandStringFromArgs(args)
        const cwd = typeof args.workdir === 'string' ? args.workdir : (typeof args.cwd === 'string' ? args.cwd : (session.cwd || projectRoot))
        const run = ensureRun(session)
        run.openCalls.add(callId)
        run.pendingCalls.set(callId, { id: callId, kind: 'command', command, cwd, completed: false })
        maybeOnLaneCommand(session, command, cwd, at, callId)
        emitCodexEvent(session, run, { type: 'item.started', item: { id: callId, type: 'command_execution', command } }, at)
      } else if (name === 'apply_patch') {
        const changes = parseApplyPatch(args.patch ?? args.input ?? '')
        const run = ensureRun(session)
        run.openCalls.add(callId)
        run.pendingCalls.set(callId, { id: callId, kind: 'file_change', changes, completed: false })
        if (changes.length > 0) {
          emitCodexEvent(session, run, { type: 'item.started', item: { id: callId, type: 'file_change', changes } }, at)
        }
      } else if (name === 'web_search') {
        const query = typeof args.query === 'string' ? args.query : (typeof args.q === 'string' ? args.q : '')
        const run = ensureRun(session)
        run.openCalls.add(callId)
        run.pendingCalls.set(callId, { id: callId, kind: 'web_search', query, completed: false })
        emitCodexEvent(session, run, { type: 'item.started', item: { id: callId, type: 'web_search', query } }, at)
      } else if (name.startsWith('mcp__') || name === 'mcp_tool_call') {
        const { server, tool } = parseMcpToolName(name, args)
        const run = ensureRun(session)
        run.openCalls.add(callId)
        run.pendingCalls.set(callId, { id: callId, kind: 'mcp_tool_call', server, tool, completed: false })
        emitCodexEvent(session, run, { type: 'item.started', item: { id: callId, type: 'mcp_tool_call', server, tool } }, at)
      }
      return
    }
    if (type === 'custom_tool_call') {
      const callId = typeof payload.call_id === 'string' && payload.call_id ? payload.call_id : (typeof payload.id === 'string' && payload.id ? payload.id : nextCallId('ctc'))
      const name = typeof payload.name === 'string' ? payload.name : ''
      if (name === 'apply_patch') {
        const changes = parseApplyPatch(typeof payload.input === 'string' ? payload.input : '')
        const run = ensureRun(session)
        run.openCalls.add(callId)
        run.pendingCalls.set(callId, { id: callId, kind: 'file_change', changes, completed: false })
        if (changes.length > 0) {
          emitCodexEvent(session, run, { type: 'item.started', item: { id: callId, type: 'file_change', changes } }, at)
        }
      } else if (name === 'exec') {
        const run = ensureRun(session)
        run.openCalls.add(callId)
      }
      return
    }
    if (type === 'local_shell_call') {
      const callId = typeof payload.call_id === 'string' && payload.call_id ? payload.call_id : (typeof payload.id === 'string' && payload.id ? payload.id : nextCallId('sh'))
      const command = commandStringFromArgs(payload.action ?? payload)
      const run = ensureRun(session)
      run.openCalls.add(callId)
      run.pendingCalls.set(callId, { id: callId, kind: 'command', command, cwd: session.cwd || projectRoot, completed: false })
      maybeOnLaneCommand(session, command, session.cwd || projectRoot, at, callId)
      emitCodexEvent(session, run, { type: 'item.started', item: { id: callId, type: 'command_execution', command } }, at)
      return
    }
    if (type === 'web_search_call') {
      const callId = typeof payload.call_id === 'string' && payload.call_id ? payload.call_id : (typeof payload.id === 'string' && payload.id ? payload.id : nextCallId('ws'))
      const query = typeof payload.action?.query === 'string' ? payload.action.query : (typeof payload.query === 'string' ? payload.query : '')
      const run = ensureRun(session)
      const done = payload.status === 'completed' || payload.status === 'failed'
      if (done) {
        emitCodexEvent(session, run, { type: payload.status === 'failed' ? 'item.failed' : 'item.completed', item: { id: callId, type: 'web_search', query } }, at)
      } else {
        run.openCalls.add(callId)
        run.pendingCalls.set(callId, { id: callId, kind: 'web_search', query, completed: false })
        emitCodexEvent(session, run, { type: 'item.started', item: { id: callId, type: 'web_search', query } }, at)
      }
      return
    }
    if (type === 'function_call_output' || type === 'custom_tool_call_output') {
      const run = session.run
      const callId = typeof payload.call_id === 'string' && payload.call_id ? payload.call_id : ''
      if (!run?.open || !callId) return
      run.openCalls.delete(callId)
      const pending = run.pendingCalls.get(callId)
      if (!pending) return
      run.pendingCalls.delete(callId)
      if (pending.completed) return
      const failed = outputFailed(payload.output, payload.metadata)
      const eventType = failed ? 'item.failed' : 'item.completed'
      if (pending.kind === 'command') {
        const output = typeof payload.output === 'string' ? payload.output.slice(0, RESULT_LIMIT) : ''
        emitCodexEvent(session, run, {
          type: eventType,
          item: { id: pending.id, type: 'command_execution', command: pending.command, status: failed ? 'failed' : 'completed', ...(output ? { output } : {}) },
        }, at)
      } else if (pending.kind === 'file_change' && pending.changes.length > 0) {
        emitCodexEvent(session, run, {
          type: eventType,
          item: { id: pending.id, type: 'file_change', changes: pending.changes, status: failed ? 'failed' : 'completed' },
        }, at)
      } else if (pending.kind === 'web_search') {
        emitCodexEvent(session, run, {
          type: eventType,
          item: { id: pending.id, type: 'web_search', query: pending.query },
        }, at)
      } else if (pending.kind === 'mcp_tool_call') {
        emitCodexEvent(session, run, {
          type: eventType,
          item: { id: pending.id, type: 'mcp_tool_call', server: pending.server, tool: pending.tool, status: failed ? 'failed' : 'completed' },
        }, at)
      }
    }
  }

  function apply(session, json) {
    const parsed = Date.parse(json.timestamp)
    const at = Number.isFinite(parsed) ? parsed : now()
    if (json.type === 'turn_context') {
      if (typeof json.payload?.cwd === 'string' && json.payload.cwd.trim()) session.cwd = json.payload.cwd
      return
    }
    if (json.type === 'event_msg') {
      handleEventMsg(session, json.payload, at)
      return
    }
    if (json.type === 'response_item') {
      handleResponseItem(session, json.payload, at)
      return
    }
    if (json.type === 'turn.started') {
      const run = startRun(session)
      emitCodexEvent(session, run, json, at)
    } else if (json.type === 'turn.completed' || json.type === 'turn.failed') {
      if (!session.run?.open) return
      emitCodexEvent(session, session.run, json, at)
      endRun(session, json.type === 'turn.failed' ? 'failed' : 'succeeded', json.type === 'turn.failed' ? errorText(json.error) || 'failed' : null)
    } else if (json.type === 'item.started' || json.type === 'item.completed' || json.type === 'item.failed') {
      const run = ensureRun(session)
      if (json.item?.id) {
        if (json.type === 'item.started') run.openCalls.add(String(json.item.id))
        else run.openCalls.delete(String(json.item.id))
      }
      emitCodexEvent(session, run, json, at)
    }
  }

  function handleLine(session, line, skipped) {
    if (session.decision === 'outside' || session.skipped) return
    let json
    try {
      json = JSON.parse(line)
    } catch {
      return
    }
    if (!json || typeof json !== 'object') return
    if (json.type === 'session_meta') {
      const payload = json.payload
      const metaId = typeof payload?.id === 'string' && payload.id ? payload.id : (typeof payload?.session_id === 'string' ? payload.session_id : '')
      if (metaId) session.id = metaId
      if (skipped.has(session.id)) {
        session.skipped = true
        session.held = []
        if (session.run?.open) endRun(session, 'succeeded', null)
        return
      }
      const cwd = typeof payload?.cwd === 'string' ? payload.cwd : ''
      session.cwd = cwd
      session.decision = insideProject(cwd) ? 'inside' : 'outside'
      if (session.decision === 'outside') {
        session.held = []
        return
      }
      verifiedSessionIds.add(session.id)
      const queued = session.held
      session.held = []
      for (const item of queued) apply(session, item)
      return
    }
    if (session.decision === 'unknown') {
      if (session.held.length >= HELD_LIMIT) session.held.shift()
      session.held.push(json)
      return
    }
    apply(session, json)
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

  function readStream(stream, onLine) {
    const path = confinedRollout(stream.path)
    if (!path) return false
    let size
    try {
      size = statFile(path).size
    } catch {
      return false
    }
    if (size < stream.offset) {
      stream.offset = 0
      stream.buffer = ''
      stream.skipLine = false
      stream.decoder = new StringDecoder('utf8')
    }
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
      try {
        closeSync(fd)
      } catch {}
    }
    readLines(stream, onLine)
    return true
  }

  function registerSession(file, skipped) {
    const { path, name } = file
    if (sessions.has(path) || evicted.has(path)) return
    const confined = confinedRollout(path)
    if (!confined) return
    const fallbackId = threadIdFromName(name) || basename(name, '.jsonl')
    const mark = forgotten.get(path)
    forgotten.delete(path)
    if (mark) {
      let current = 0
      try {
        current = statFile(confined).size
      } catch {
        current = 0
      }
      if (current === mark.offset) {
        forgotten.set(path, mark)
        return
      }
      const offset = current < mark.offset ? 0 : mark.offset
      const id = mark.id || fallbackId
      const isSkipped = skipped.has(id)
      const entry = {
        id,
        path,
        cwd: mark.cwd ?? '',
        decision: mark.decision ?? 'unknown',
        held: [],
        skipped: isSkipped,
        stream: isSkipped ? null : newStream(path, offset),
        offset,
        number: mark.number ?? 0,
        run: null,
        lastGrowth: now(),
      }
      if (entry.decision === 'inside' && !entry.skipped) verifiedSessionIds.add(entry.id)
      sessions.set(path, entry)
      return
    }
    let id = fallbackId
    let cwd = ''
    let decision = 'unknown'
    let offset = 0
    if (!primed) {
      try {
        offset = statFile(confined).size
      } catch {
        offset = 0
      }
      const meta = readHeaderMeta(confined)
      if (meta) {
        if (meta.id) id = meta.id
        cwd = meta.cwd
        decision = insideProject(cwd) ? 'inside' : 'outside'
      }
    }
    const isSkipped = skipped.has(id)
    const entry = {
      id,
      path,
      cwd,
      decision,
      held: [],
      skipped: isSkipped,
      stream: isSkipped ? null : newStream(path, offset),
      offset,
      number: 0,
      run: null,
      lastGrowth: now(),
    }
    if (entry.decision === 'inside' && !entry.skipped) verifiedSessionIds.add(entry.id)
    sessions.set(path, entry)
  }

  function scan(skipped) {
    const found = discoverRollouts()
    const seen = new Set(found.map((entry) => entry.path))
    for (const file of found) {
      registerSession(file, skipped)
    }
    for (const path of forgotten.keys()) {
      if (!seen.has(path) && !sessions.has(path) && !evicted.has(path)) forgotten.delete(path)
    }
  }

  function evictSession(path, session) {
    sessions.delete(path)
    evicted.delete(path)
    evicted.set(path, {
      id: session.id,
      path,
      cwd: session.cwd,
      decision: session.decision,
      offset: session.stream ? session.stream.offset : session.offset ?? 0,
      number: session.number ?? 0,
      skipped: Boolean(session.skipped),
    })
    while (evicted.size > MAX_EVICTED) {
      const oldest = evicted.keys().next().value
      const dropped = evicted.get(oldest)
      evicted.delete(oldest)
      forgotten.set(oldest, dropped)
    }
  }

  let lastEvictedCheck = 0

  function scanEvicted() {
    if (evicted.size === 0) return
    const at = now()
    if (at - lastEvictedCheck < idlePollMs) return
    lastEvictedCheck = at
    for (const [path, entry] of evicted.entries()) {
      if (entry.skipped || entry.decision === 'outside') continue
      const confined = confinedRollout(path)
      if (!confined) continue
      let size
      try {
        size = statFile(confined).size
      } catch {
        continue
      }
      if (size !== entry.offset) {
        evicted.delete(path)
        forgotten.delete(path)
        sessions.set(path, {
          id: entry.id,
          path,
          cwd: entry.cwd,
          decision: entry.decision,
          held: [],
          skipped: false,
          stream: newStream(path, entry.offset),
          offset: entry.offset,
          number: entry.number ?? 0,
          run: null,
          lastGrowth: at,
        })
      }
    }
  }

  function tick() {
    if (stopped || ticking) return
    ticking = true
    try {
      const skipped = skippedSessions()
      for (const session of sessions.values()) {
        if (!session.skipped && skipped.has(session.id)) {
          session.skipped = true
          session.held = []
          verifiedSessionIds.delete(session.id)
          if (session.run?.open) endRun(session, 'succeeded', null)
        }
      }
      for (const entry of evicted.values()) {
        if (!entry.skipped && skipped.has(entry.id)) entry.skipped = true
      }
      scan(skipped)
      scanEvicted()
      primed = true
      const at = now()
      for (const [path, session] of [...sessions.entries()]) {
        if (session.skipped || session.decision === 'outside' || !session.stream) continue
        if (readStream(session.stream, (line) => handleLine(session, line, skipped))) {
          session.lastGrowth = now()
          if (session.run?.open) session.run.lastGrowth = session.lastGrowth
        }
        const run = session.run
        if (run?.open && at - run.lastGrowth >= (run.openCalls.size > 0 ? OPEN_CALL_QUIET_MS : quietMs)) {
          endRun(session, 'succeeded', null)
        }
        if (!run?.open && at - session.lastGrowth >= idleMs) {
          evictSession(path, session)
        }
      }
    } catch {
    } finally {
      ticking = false
    }
  }

  function stop() {
    stopped = true
    sessions.clear()
    evicted.clear()
    forgotten.clear()
    metaFiles.clear()
    dirCache.clear()
    verifiedSessionIds.clear()
    skippedIds.clear()
    metaFolderStamp = null
  }

  return {
    agent: { ...CODEX_SESSION_AGENT },
    agents: [{ ...CODEX_SESSION_AGENT }],
    tick,
    stop,
    projectRoot,
    sessions: () => sessions,
    evicted: () => evicted,
    metaFiles: () => metaFiles,
    verifiedSessionIds: () => verifiedSessionIds,
    open: () => new Map([...sessions.values()].filter((entry) => entry.run?.open).map((entry) => [entry.id, entry.run])),
  }
}
