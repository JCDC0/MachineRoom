import { randomBytes } from 'node:crypto'
import { closeSync, lstatSync, openSync, readFileSync, readdirSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { pathInside } from '../src/briefs/run.js'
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

const ALLOWED_SESSION_FILES = new Set(['workspace.yaml', 'events.jsonl'])

export const COPILOT_SESSION_AGENT = {
  id: 'agent-copilot-session',
  key: 'copilot-session',
  name: 'GitHub Copilot session',
  adapterType: 'copilot_local',
  parser: 'copilot',
  role: null,
}

function iso(ms) {
  const value = Number.isFinite(ms) ? ms : Date.now()
  return new Date(value).toISOString()
}

function resolveCopilotHome(options) {
  if (typeof options.copilotHome === 'string' && options.copilotHome.trim() !== '') return resolve(options.copilotHome.trim())
  const env = options.env ?? (options.home !== undefined ? {} : process.env)
  const fromEnv = typeof env?.COPILOT_HOME === 'string' ? env.COPILOT_HOME.trim() : ''
  if (fromEnv !== '') return resolve(fromEnv)
  return join(options.home ?? homedir(), '.copilot')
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

function unquoteYaml(raw) {
  const value = String(raw ?? '').trim()
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value)
    } catch {
      return value.slice(1, -1).replace(/\\(.)/g, '$1')
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return value
}

function parseWorkspaceYaml(text) {
  const fields = {}
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
    if (!match) continue
    fields[match[1]] = unquoteYaml(match[2])
  }
  const id = typeof fields.id === 'string' ? fields.id.trim() : ''
  const cwd = typeof fields.cwd === 'string' && fields.cwd.trim()
    ? fields.cwd.trim()
    : (typeof fields.git_root === 'string' ? fields.git_root.trim() : '')
  return { id, cwd }
}

function copilotSessionIdFromLog(log) {
  for (const line of String(log ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let item
    try {
      item = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (!item || typeof item !== 'object') continue
    const candidate = item.data?.sessionId ?? item.sessionId ?? item.session_id
    const id = typeof candidate === 'string' ? candidate.trim() : ''
    if (/^[A-Za-z0-9-]+$/.test(id)) return id
  }
  return ''
}

function errorText(value) {
  if (typeof value === 'string') return value.trim().slice(0, RESULT_LIMIT)
  if (value && typeof value === 'object') {
    const message = typeof value.message === 'string' ? value.message : (typeof value.error === 'string' ? value.error : '')
    return message.trim().slice(0, RESULT_LIMIT)
  }
  return ''
}

function resultOutputText(raw) {
  if (typeof raw === 'string') return raw.slice(0, RESULT_LIMIT)
  if (raw && typeof raw === 'object') {
    const content = typeof raw.content === 'string'
      ? raw.content
      : (typeof raw.detailedContent === 'string' ? raw.detailedContent : (typeof raw.output === 'string' ? raw.output : ''))
    return content.slice(0, RESULT_LIMIT)
  }
  return ''
}

function mapToolForParser(rawName, rawArgs, data) {
  const args = parseJsonObject(rawArgs)
  const fallbackMcp = data?.mcpServerName && data?.mcpToolName ? `${data.mcpServerName}/${data.mcpToolName}` : ''
  const givenName = String(rawName || fallbackMcp || '').trim()
  const lower = givenName.toLowerCase()
  if (/^(?:bash|powershell|pwsh|cmd|shell|exec|run_in_terminal|write_powershell)$/.test(lower) || /shell|terminal|bash|command/.test(lower)) {
    const command = typeof args.command === 'string'
      ? args.command
      : (typeof args.cmd === 'string'
          ? args.cmd
          : (typeof args.script === 'string' ? args.script : (typeof args.input === 'string' ? args.input : '')))
    const toolName = /shell|terminal|bash|command/.test(lower) ? givenName : 'shell'
    const parameters = { ...args, ...(command && typeof args.command !== 'string' ? { command } : {}) }
    return { toolName, parameters, command }
  }
  if (/web_search|web_fetch|websearch|webfetch|fetch_webpage|web/.test(lower)) {
    const parameters = {
      ...args,
      ...(!args.query && typeof args.q === 'string' ? { query: args.q } : {}),
      ...(!args.url && typeof args.uri === 'string' ? { url: args.uri } : {}),
    }
    return { toolName: givenName || 'web_search', parameters, command: '' }
  }
  if (/^(?:view|read|read_file|view_file)$/.test(lower) || /read|view/.test(lower)) {
    const path = args.path ?? args.file ?? args.file_path ?? args.filePath ?? args.target_file ?? args.filename ?? ''
    const parameters = { ...args, ...(typeof path === 'string' && path && typeof args.path !== 'string' ? { path } : {}) }
    return { toolName: givenName || 'view', parameters, command: '' }
  }
  if (/^(?:create|write|write_file|create_file)$/.test(lower) || /write|create/.test(lower)) {
    const path = args.path ?? args.file ?? args.file_path ?? args.filePath ?? args.target_file ?? args.filename ?? ''
    const parameters = { ...args, ...(typeof path === 'string' && path && typeof args.path !== 'string' ? { path } : {}) }
    return { toolName: givenName || 'create', parameters, command: '' }
  }
  if (/^(?:edit|edit_file|patch|update|str_replace|str_replace_editor|replace_string_in_file|apply_patch)$/.test(lower) || /edit|patch|update/.test(lower)) {
    const path = args.path ?? args.file ?? args.file_path ?? args.filePath ?? args.target_file ?? args.filename ?? ''
    const toolName = /edit|patch|update/.test(lower) ? givenName : 'edit'
    const parameters = { ...args, ...(typeof path === 'string' && path && typeof args.path !== 'string' ? { path } : {}) }
    return { toolName, parameters, command: '' }
  }
  return { toolName: givenName || 'tool', parameters: args, command: '' }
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

export function createCopilotSessionsReader(options = {}) {
  const projectRoot = resolve(options.projectRoot ?? process.cwd())
  const copilotHome = resolveCopilotHome(options)
  const sessionsRoot = options.sessionsRoot ? resolve(String(options.sessionsRoot)) : join(copilotHome, 'session-state')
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

  function readLogSessionId(metaName, cached) {
    const logPath = join(runsFolder, metaName.replace(/\.meta\.json$/, '.log'))
    let logMtimeMs = null
    try {
      logMtimeMs = statFile(logPath).mtimeMs
    } catch {
      return { logSessionId: '', logMtimeMs: null }
    }
    if (cached && cached.logMtimeMs === logMtimeMs && cached.logSessionId !== undefined) {
      return { logSessionId: cached.logSessionId, logMtimeMs }
    }
    const logSessionId = copilotSessionIdFromLog(readHeadText(logPath, LOG_HEAD_BYTES))
    return { logSessionId, logMtimeMs }
  }

  function skippedSessions() {
    if (!runsFolder) return skippedIds
    const stamp = folderStamp(runsFolder)
    const hasPendingCopilotLog = [...metaFiles.values()].some((entry) => entry.isCopilot && !entry.logSessionId)
    if (stamp === metaFolderStamp && !hasPendingCopilotLog) return skippedIds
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
          const isCopilot = meta?.harness === 'copilot' || (!meta?.harness && typeof meta?.lane === 'string' && meta.lane.startsWith('copilot'))
          cached = { mtimeMs, sessionId, threadId, isCopilot, logSessionId: '', logMtimeMs: null }
          metaFiles.set(name, cached)
        } catch {
          metaFiles.delete(name)
          continue
        }
      }
      if (cached.isCopilot && !cached.logSessionId) {
        const logInfo = readLogSessionId(name, cached)
        cached.logSessionId = logInfo.logSessionId
        cached.logMtimeMs = logInfo.logMtimeMs
      }
      if (cached.sessionId) skipped.add(cached.sessionId)
      if (cached.threadId) skipped.add(cached.threadId)
      if (cached.logSessionId) skipped.add(cached.logSessionId)
    }
    for (const name of metaFiles.keys()) {
      if (!seen.has(name)) metaFiles.delete(name)
    }
    metaFolderStamp = stamp
    skippedIds = skipped
    return skippedIds
  }

  function confinedSessionFolder(path) {
    try {
      const root = realpathSync.native(sessionsRoot)
      const stat = lstatSync(path)
      if (stat.isSymbolicLink() || !stat.isDirectory()) return ''
      const target = realpathSync.native(path)
      const within = relative(root, target)
      if (within && within !== '..' && !within.startsWith(`..${sep}`) && !isAbsolute(within)) return target
    } catch {}
    return ''
  }

  function confinedSessionFile(path) {
    const file = basename(path)
    if (!ALLOWED_SESSION_FILES.has(file)) return ''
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

  function discoverSessionDirs() {
    let entries
    try {
      entries = listFolder(sessionsRoot)
    } catch {
      return []
    }
    const found = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (!entry.name || entry.name.startsWith('.')) continue
      const folder = join(sessionsRoot, entry.name)
      const confined = confinedSessionFolder(folder)
      if (!confined) continue
      found.push({ path: folder, name: entry.name })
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

  function readWorkspaceMeta(workspacePath) {
    const confined = confinedSessionFile(workspacePath)
    if (!confined) return null
    try {
      return parseWorkspaceYaml(readFileSync(confined, 'utf8'))
    } catch {
      return null
    }
  }

  function readEventsHeaderMeta(eventsPath) {
    const head = readHeadText(eventsPath, READ_CHUNK)
    const cut = head.lastIndexOf('\n')
    const block = cut === -1 ? head : head.slice(0, cut)
    let id = ''
    let cwd = ''
    for (const raw of block.split(/\r?\n/)) {
      if (!raw.trim()) continue
      let json
      try {
        json = JSON.parse(raw)
      } catch {
        continue
      }
      if (!json || typeof json !== 'object') continue
      const data = json.data && typeof json.data === 'object' ? json.data : json
      if (json.type === 'session.start') {
        if (!id && typeof data.sessionId === 'string' && data.sessionId) id = data.sessionId
        const startCwd = typeof data.context?.cwd === 'string'
          ? data.context.cwd
          : (typeof data.cwd === 'string' ? data.cwd : (typeof json.cwd === 'string' ? json.cwd : ''))
        if (!cwd && startCwd) cwd = startCwd
      } else if (json.type === 'hook.start' && data.input && typeof data.input === 'object') {
        if (!id && typeof data.input.sessionId === 'string' && data.input.sessionId) id = data.input.sessionId
        if (!cwd && typeof data.input.cwd === 'string' && data.input.cwd) cwd = data.input.cwd
      }
      if (id && cwd) break
    }
    if (!id && !cwd) return null
    return { id, cwd }
  }

  function basePayload(run, session) {
    return { runId: run.runId, agentId: COPILOT_SESSION_AGENT.id, issueId: run.issueId, session: session.id }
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
      pendingRequests: new Map(),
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
    run.pendingRequests.clear()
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

  function emitCopilotEvent(session, run, event, at) {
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
        harness: 'copilot',
        session: session.id,
        at,
        call: `copilot:${session.id}:${callId}:${launch.lane}:${(launch.briefs ?? []).join(',')}`,
      })
    }
  }

  function nextCallId(prefix) {
    syntheticSeq += 1
    return `${prefix}-${syntheticSeq}`
  }

  function apply(session, json) {
    const parsed = Date.parse(json.timestamp)
    const at = Number.isFinite(parsed) ? parsed : now()
    const type = String(json.type ?? '')
    const data = json.data && typeof json.data === 'object' ? json.data : json

    if (type === 'user.message' || type === 'assistant.turn_start' || (type === 'hook.start' && data.hookType === 'userPromptSubmitted')) {
      if (!session.run?.open) {
        const run = startRun(session)
        emitCopilotEvent(session, run, { type: 'session.start' }, at)
      }
      return
    }

    if (type === 'assistant.message') {
      if (Array.isArray(data.toolRequests) && data.toolRequests.length > 0) {
        const run = ensureRun(session)
        for (const req of data.toolRequests) {
          if (!req || typeof req !== 'object') continue
          const id = typeof req.toolCallId === 'string' ? req.toolCallId : (typeof req.id === 'string' ? req.id : '')
          if (!id) continue
          run.pendingRequests.set(id, {
            name: typeof req.name === 'string' ? req.name : (typeof req.toolName === 'string' ? req.toolName : ''),
            arguments: req.arguments ?? req.parameters ?? req.input,
          })
        }
      }
      return
    }

    if (type === 'tool.execution_start' || type === 'tool_call' || type === 'tool_use' || type === 'tool') {
      const run = ensureRun(session)
      const rawId = data.toolCallId ?? data.id ?? json.toolCallId ?? json.id
      const toolCallId = typeof rawId === 'string' && rawId ? rawId : nextCallId('tool')
      const req = run.pendingRequests.get(toolCallId)
      const rawName = typeof data.toolName === 'string'
        ? data.toolName
        : (typeof data.name === 'string'
            ? data.name
            : (typeof data.tool === 'string' ? data.tool : (req?.name ?? '')))
      const rawArgs = data.arguments ?? data.parameters ?? data.input ?? json.parameters ?? json.arguments ?? json.input ?? req?.arguments
      const { toolName, parameters, command } = mapToolForParser(rawName, rawArgs, data)
      run.openCalls.add(toolCallId)
      run.pendingCalls.set(toolCallId, { toolName, parameters })
      if (command) maybeOnLaneCommand(session, command, session.cwd || projectRoot, at, toolCallId)
      emitCopilotEvent(session, run, {
        type: 'tool.execution_start',
        toolCallId,
        toolName,
        parameters,
      }, at)
      return
    }

    if (type === 'tool.execution_complete' || type === 'tool_result' || type === 'tool_end') {
      const run = ensureRun(session)
      const rawId = data.toolCallId ?? data.id ?? json.toolCallId ?? json.id
      const toolCallId = typeof rawId === 'string' && rawId ? rawId : nextCallId('tool')
      run.openCalls.delete(toolCallId)
      const pending = run.pendingCalls.get(toolCallId)
      run.pendingCalls.delete(toolCallId)
      run.pendingRequests.delete(toolCallId)
      const rawName = typeof data.toolName === 'string'
        ? data.toolName
        : (typeof data.name === 'string' ? data.name : (typeof data.tool === 'string' ? data.tool : ''))
      const rawArgs = data.arguments ?? data.parameters ?? data.input ?? json.parameters ?? json.arguments ?? json.input
      const mapped = rawName ? mapToolForParser(rawName, rawArgs, data) : null
      const toolName = mapped?.toolName ?? pending?.toolName ?? ''
      const parameters = mapped?.parameters ?? pending?.parameters
      const exitCode = typeof data.exit_code === 'number' ? data.exit_code : (typeof json.exit_code === 'number' ? json.exit_code : undefined)
      const err = errorText(data.error ?? json.error)
      const statusRaw = data.status ?? json.status
      const ok = data.success !== false
        && (exitCode === undefined || exitCode === 0)
        && statusRaw !== 'failed'
        && statusRaw !== 'error'
        && !err
      const output = resultOutputText(data.result ?? data.output ?? json.output)
      emitCopilotEvent(session, run, {
        type: 'tool.execution_complete',
        toolCallId,
        ...(toolName ? { toolName } : {}),
        ...(parameters ? { parameters } : {}),
        status: ok ? 'success' : 'failed',
        ...(exitCode !== undefined ? { exit_code: exitCode } : {}),
        ...(err ? { error: err } : {}),
        ...(output ? { output } : {}),
      }, at)
      return
    }

    if (type === 'session.idle' || type === 'session.end' || type === 'session.completed' || type === 'session.task_complete' || type === 'session.shutdown' || type === 'abort') {
      const run = session.run
      if (!run?.open) return
      const err = errorText(data.error ?? json.error ?? (type === 'abort' ? data.reason : ''))
      const failed = Boolean(err) || type === 'abort'
      emitCopilotEvent(session, run, {
        type: 'session.completed',
        ...(failed ? { error: err || 'aborted' } : {}),
      }, at)
      endRun(session, failed ? 'failed' : 'succeeded', failed ? (err || 'aborted') : null)
      return
    }

    if ((type === 'hook.start' || type === 'hook.end') && data.hookType === 'sessionEnd') {
      const run = session.run
      if (!run?.open) return
      const input = data.input && typeof data.input === 'object' ? data.input : {}
      const err = errorText(input.error)
      const failed = Boolean(err) || input.reason === 'error'
      emitCopilotEvent(session, run, {
        type: 'session.completed',
        ...(failed ? { error: err || 'error' } : {}),
      }, at)
      endRun(session, failed ? 'failed' : 'succeeded', failed ? (err || 'error') : null)
    }
  }

  function resolveFromMeta(session, metaId, cwd, skipped) {
    if (metaId) session.id = metaId
    if (skipped.has(session.id)) {
      session.skipped = true
      session.held = []
      verifiedSessionIds.delete(session.id)
      if (session.run?.open) endRun(session, 'succeeded', null)
      return
    }
    if (cwd && session.decision === 'unknown') {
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
    } else if (session.decision === 'inside' && !session.skipped) {
      verifiedSessionIds.add(session.id)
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
    const data = json.data && typeof json.data === 'object' ? json.data : json
    if (json.type === 'session.start') {
      const metaId = typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : (typeof json.sessionId === 'string' ? json.sessionId : '')
      const cwd = typeof data.context?.cwd === 'string'
        ? data.context.cwd
        : (typeof data.cwd === 'string' ? data.cwd : (typeof json.cwd === 'string' ? json.cwd : ''))
      resolveFromMeta(session, metaId, cwd, skipped)
      return
    }
    if (session.decision === 'unknown' && json.type === 'hook.start' && data.input && typeof data.input === 'object') {
      const metaId = typeof data.input.sessionId === 'string' ? data.input.sessionId : ''
      const cwd = typeof data.input.cwd === 'string' ? data.input.cwd : ''
      if (metaId || cwd) {
        resolveFromMeta(session, metaId, cwd, skipped)
        if (session.decision === 'outside' || session.skipped) return
      }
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
    const path = confinedSessionFile(stream.path)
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

  function registerSession(dir, skipped) {
    const { path: dirPath, name } = dir
    if (sessions.has(dirPath) || evicted.has(dirPath)) return
    const confinedDir = confinedSessionFolder(dirPath)
    if (!confinedDir) return
    const workspacePath = join(dirPath, 'workspace.yaml')
    const eventsPath = join(dirPath, 'events.jsonl')
    const mark = forgotten.get(dirPath)
    forgotten.delete(dirPath)
    if (mark) {
      let current = 0
      const confinedEvents = confinedSessionFile(eventsPath)
      if (confinedEvents) {
        try {
          current = statFile(confinedEvents).size
        } catch {
          current = 0
        }
      }
      if (current === mark.offset) {
        forgotten.set(dirPath, mark)
        return
      }
      const offset = current < mark.offset ? 0 : mark.offset
      const id = mark.id || name
      const isSkipped = skipped.has(id)
      const entry = {
        id,
        path: dirPath,
        workspacePath,
        eventsPath,
        cwd: mark.cwd ?? '',
        decision: mark.decision ?? 'unknown',
        held: [],
        skipped: isSkipped,
        stream: isSkipped ? null : newStream(eventsPath, offset),
        offset,
        number: mark.number ?? 0,
        run: null,
        lastGrowth: now(),
      }
      if (entry.decision === 'inside' && !entry.skipped) verifiedSessionIds.add(entry.id)
      sessions.set(dirPath, entry)
      return
    }

    let id = name
    let cwd = ''
    let decision = 'unknown'
    let offset = 0
    const wsMeta = readWorkspaceMeta(workspacePath)
    if (wsMeta) {
      if (wsMeta.id) id = wsMeta.id
      if (wsMeta.cwd) {
        cwd = wsMeta.cwd
        decision = insideProject(cwd) ? 'inside' : 'outside'
      }
    }
    if (!primed) {
      const confinedEvents = confinedSessionFile(eventsPath)
      if (confinedEvents) {
        try {
          offset = statFile(confinedEvents).size
        } catch {
          offset = 0
        }
        if (decision === 'unknown') {
          const evMeta = readEventsHeaderMeta(confinedEvents)
          if (evMeta) {
            if (evMeta.id) id = evMeta.id
            if (evMeta.cwd) {
              cwd = evMeta.cwd
              decision = insideProject(cwd) ? 'inside' : 'outside'
            }
          }
        }
      }
    }

    const isSkipped = skipped.has(id)
    const entry = {
      id,
      path: dirPath,
      workspacePath,
      eventsPath,
      cwd,
      decision,
      held: [],
      skipped: isSkipped,
      stream: isSkipped ? null : newStream(eventsPath, offset),
      offset,
      number: 0,
      run: null,
      lastGrowth: now(),
    }
    if (entry.decision === 'inside' && !entry.skipped) verifiedSessionIds.add(entry.id)
    sessions.set(dirPath, entry)
  }

  function scan(skipped) {
    const found = discoverSessionDirs()
    const seen = new Set(found.map((entry) => entry.path))
    for (const dir of found) {
      registerSession(dir, skipped)
    }
    for (const dirPath of forgotten.keys()) {
      if (!seen.has(dirPath) && !sessions.has(dirPath) && !evicted.has(dirPath)) forgotten.delete(dirPath)
    }
  }

  function evictSession(dirPath, session) {
    sessions.delete(dirPath)
    evicted.delete(dirPath)
    evicted.set(dirPath, {
      id: session.id,
      path: dirPath,
      workspacePath: session.workspacePath,
      eventsPath: session.eventsPath,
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
    for (const [dirPath, entry] of evicted.entries()) {
      if (entry.skipped || entry.decision === 'outside') continue
      const confined = confinedSessionFile(entry.eventsPath)
      if (!confined) continue
      let size
      try {
        size = statFile(confined).size
      } catch {
        continue
      }
      if (size !== entry.offset) {
        evicted.delete(dirPath)
        forgotten.delete(dirPath)
        sessions.set(dirPath, {
          id: entry.id,
          path: dirPath,
          workspacePath: entry.workspacePath,
          eventsPath: entry.eventsPath,
          cwd: entry.cwd,
          decision: entry.decision,
          held: [],
          skipped: false,
          stream: newStream(entry.eventsPath, entry.offset),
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
      for (const [dirPath, session] of [...sessions.entries()]) {
        if (session.skipped || session.decision === 'outside' || !session.stream) continue
        if (session.decision === 'unknown') {
          const wsMeta = readWorkspaceMeta(session.workspacePath)
          if (wsMeta) {
            resolveFromMeta(session, wsMeta.id, wsMeta.cwd, skipped)
            if (session.decision === 'outside' || session.skipped) continue
          }
        }
        if (readStream(session.stream, (line) => handleLine(session, line, skipped))) {
          session.lastGrowth = now()
          if (session.run?.open) session.run.lastGrowth = session.lastGrowth
        }
        const run = session.run
        if (run?.open && at - run.lastGrowth >= (run.openCalls.size > 0 ? OPEN_CALL_QUIET_MS : quietMs)) {
          endRun(session, 'succeeded', null)
        }
        if (!run?.open && at - session.lastGrowth >= idleMs) {
          evictSession(dirPath, session)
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
    verifiedSessionIds.clear()
    skippedIds.clear()
    metaFolderStamp = null
  }

  return {
    agent: { ...COPILOT_SESSION_AGENT },
    agents: [{ ...COPILOT_SESSION_AGENT }],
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
