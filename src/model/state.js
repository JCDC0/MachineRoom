import { runStartText } from './log.js'
import { ancestors, dirname } from './paths.js'

const LINE_LIMIT = 80
export const CALL_LIMIT = 500
const OUTSIDE_PATH_LIMIT = 20
export const MAX_DEPTH = 3
export const MAX_DEPTH_ALLOWED = 4
export const CHILD_LIFE_MS = 7500
const OUTSIDE_KINDS = new Set(['read', 'write', 'edit'])

export function depthLimitOf(value) {
  const raw = value !== null && typeof value === 'object' ? value.depth ?? value.limit : value
  if (raw === undefined || raw === null || raw === '') return MAX_DEPTH
  const number = Number(raw)
  if (!Number.isFinite(number)) return MAX_DEPTH
  return Math.min(MAX_DEPTH_ALLOWED, Math.max(0, Math.floor(number)))
}

export function setDepthLimit(state, value) {
  if (!state || typeof state !== 'object') return MAX_DEPTH
  state.depthLimit = depthLimitOf(value)
  return state.depthLimit
}

function makeAgent(key, name, parent = null, depth = 0, runId = null, source = null) {
  return {
    key,
    name,
    id: typeof source?.id === 'string' ? source.id : null,
    harness: typeof source?.harness === 'string' ? source.harness : null,
    model: typeof source?.model === 'string' ? source.model : null,
    reportedModel: null,
    status: 'idle',
    runId,
    spawnRunId: runId,
    label: '',
    target: '',
    endedAt: 0,
    startedAt: 0,
    lastChildEnd: null,
    startedBy: null,
    sessions: null,
    error: null,
    lines: [],
    version: 0,
    runs: 0,
    calls: new Map(),
    openCalls: new Map(),
    runWrites: new Set(),
    workByRun: new Map(),
    focus: [],
    outsidePaths: [],
    outsideCount: 0,
    parent,
    depth,
  }
}

function runWorkFor(agent, runId) {
  let work = agent.workByRun.get(runId)
  if (!work) {
    work = { calls: new Map(), openCalls: new Map(), runWrites: new Set() }
    agent.workByRun.set(runId, work)
  }
  return work
}

function rememberOutsidePath(agent, activity) {
  if (activity.outside !== true) return
  const path = typeof activity.outsidePath === 'string' ? activity.outsidePath : ''
  if (path === '') return
  const kind = OUTSIDE_KINDS.has(activity.tool) ? activity.tool : null
  if (!kind) return
  if (activity.replayed !== true) agent.outsideCount += 1
  const index = agent.outsidePaths.findIndex((entry) => entry.path === path)
  if (index !== -1) agent.outsidePaths.splice(index, 1)
  agent.outsidePaths.unshift({ path, kind })
  if (agent.outsidePaths.length > OUTSIDE_PATH_LIMIT) agent.outsidePaths.length = OUTSIDE_PATH_LIMIT
}

export function createState(tree, agents) {
  const files = new Map()
  let missingFiles = 0
  for (const path of tree.files) {
    const exists = !tree.created.includes(path)
    if (!exists) missingFiles += 1
    files.set(path, { path, exists, reads: 0, writes: 0, failed: false, yellow: false })
  }
  const dirs = new Map()
  for (const path of tree.dirs) dirs.set(path, { path, opened: false })
  const roster = new Map()
  for (const agent of agents) roster.set(agent.key, makeAgent(agent.key, agent.name, null, 0, null, agent))
  return {
    files,
    dirs,
    untrackedFiles: new Set(),
    untrackedDirs: new Map(),
    untrackedPruneBlocked: false,
    agents: roster,
    now: 0,
    recent: [],
    recentAt: new Map(),
    latest: 0,
    missingFiles,
    fileVersion: 0,
    get existingFiles() {
      return this.files.size - this.missingFiles
    },
  }
}

export function addAgents(state, list) {
  if (!state?.agents || !Array.isArray(list)) return
  for (const agent of list) {
    if (!agent || typeof agent !== 'object') continue
    if (typeof agent.key !== 'string' || agent.key === '') continue
    if (!state.agents.has(agent.key)) {
      state.agents.set(agent.key, makeAgent(agent.key, agent.name, null, 0, null, agent))
    } else {
      const entry = state.agents.get(agent.key)
      for (const field of ['id', 'name', 'harness']) {
        if (typeof agent[field] === 'string') entry[field] = agent[field]
      }
      if (Object.hasOwn(agent, 'model')) {
        const model = typeof agent.model === 'string' ? agent.model : null
        if (entry.model !== model) {
          entry.model = model
          entry.reportedModel = null
        }
      }
    }
  }
}

function say(agent, text, tone = 'normal') {
  agent.lines.push({ text, tone })
  if (agent.lines.length > LINE_LIMIT) agent.lines.shift()
  agent.version += 1
}

export const SESSION_LIMIT = 200
export const UNTRACKED_FILE_LIMIT = 2000

function rememberSession(agent, session) {
  if (typeof session !== 'string' || session === '') return
  if (!(agent.sessions instanceof Set)) agent.sessions = new Set()
  agent.sessions.delete(session)
  agent.sessions.add(session)
  if (agent.sessions.size > SESSION_LIMIT) agent.sessions.delete(agent.sessions.values().next().value)
}

export const RECENT_LIMIT = 8
export const RECENT_KEEP_MS = 90000

function remember(state, paths, time) {
  for (const path of paths) {
    const index = state.recent.indexOf(path)
    if (index !== -1) state.recent.splice(index, 1)
    state.recent.push(path)
    state.recentAt.set(path, time)
  }
  if (state.recent.length > RECENT_LIMIT) state.recent.splice(0, state.recent.length - RECENT_LIMIT)
  const kept = new Set(state.recent)
  for (const path of state.recentAt.keys()) {
    if (!kept.has(path)) state.recentAt.delete(path)
  }
}

export function freshRecent(state, keepMs = RECENT_KEEP_MS) {
  const recentAt = state.recentAt ?? new Map()
  return state.recent.filter((path) => state.latest - (recentAt.get(path) ?? state.latest) <= keepMs)
}

function openCallPaths(state) {
  const held = new Set()
  for (const agent of state.agents.values()) {
    for (const call of agent.openCalls?.values() ?? []) {
      for (const touch of call?.touches ?? []) {
        if (touch?.kind === 'file' && typeof touch.path === 'string') held.add(touch.path)
      }
    }
    for (const work of agent.workByRun?.values() ?? []) {
      for (const call of work.openCalls?.values() ?? []) {
        for (const touch of call?.touches ?? []) {
          if (touch?.kind === 'file' && typeof touch.path === 'string') held.add(touch.path)
        }
      }
    }
  }
  return held
}

function dropUntrackedDirs(state, path) {
  const untrackedDirs = state.untrackedDirs
  if (!(untrackedDirs instanceof Map) || untrackedDirs.size === 0) return
  for (const dir of ancestors(path)) {
    if (dir === '') continue
    const count = untrackedDirs.get(dir)
    if (count === undefined) continue
    if (count <= 1) {
      untrackedDirs.delete(dir)
      state.dirs.delete(dir)
    } else {
      untrackedDirs.set(dir, count - 1)
    }
  }
}

function pruneUntracked(state) {
  const untracked = state.untrackedFiles
  if (!(untracked instanceof Set)) return
  if (untracked.size <= UNTRACKED_FILE_LIMIT) {
    state.untrackedPruneBlocked = false
    return
  }
  const held = openCallPaths(state)
  for (const path of untracked) {
    if (untracked.size <= UNTRACKED_FILE_LIMIT) break
    const file = state.files.get(path)
    if (!file) {
      untracked.delete(path)
      dropUntrackedDirs(state, path)
      continue
    }
    if (held.has(path)) continue
    untracked.delete(path)
    state.files.delete(path)
    if (!file.exists) state.missingFiles -= 1
    state.fileVersion = (state.fileVersion ?? 0) + 1
    dropUntrackedDirs(state, path)
  }
  state.untrackedPruneBlocked = untracked.size > UNTRACKED_FILE_LIMIT
}

function ensureFile(state, path) {
  let file = state.files.get(path)
  if (!file) {
    file = { path, exists: false, reads: 0, writes: 0, failed: false, yellow: false }
    state.files.set(path, file)
    state.missingFiles += 1
    if (state.untrackedFiles instanceof Set) {
      state.untrackedFiles.add(path)
    }
    ancestors(path).forEach((dir) => {
      if (!state.dirs.has(dir)) {
        state.dirs.set(dir, { path: dir, opened: false })
        if (dir !== '' && state.untrackedDirs instanceof Map) state.untrackedDirs.set(dir, 1)
      } else if (dir !== '' && state.untrackedDirs instanceof Map && state.untrackedDirs.has(dir)) {
        state.untrackedDirs.set(dir, state.untrackedDirs.get(dir) + 1)
      }
    })
    if (!state.untrackedPruneBlocked) pruneUntracked(state)
  } else if (state.untrackedFiles instanceof Set && state.untrackedFiles.has(path)) {
    state.untrackedFiles.delete(path)
    state.untrackedFiles.add(path)
  }
  return file
}

function applyTouch(state, agent, runWrites, touch, replayed) {
  if (touch.kind === 'dir') {
    const dir = state.dirs.get(touch.path)
    if (!dir) return
    ancestors(`${touch.path}/x`).forEach((path) => {
      const entry = state.dirs.get(path)
      if (entry) entry.opened = true
    })
    if (agent) agent.target = touch.path
    return
  }
  const file = ensureFile(state, touch.path)
  ancestors(touch.path).forEach((path) => {
    const entry = state.dirs.get(path)
    if (entry) entry.opened = true
  })
  if (agent) agent.target = dirname(touch.path)
  if (touch.mode === 'read') {
    if (!replayed) file.reads += 1
  } else {
    if (!replayed) file.writes += 1
    if (!file.exists) {
      file.exists = true
      state.missingFiles -= 1
      state.fileVersion = (state.fileVersion ?? 0) + 1
    }
    file.failed = false
    runWrites.add(touch.path)
  }
}

function descendsFromRun(state, agent, parentKey, runId) {
  let child = agent
  let matchesRun = child.runId === runId
  while (child?.parent) {
    matchesRun ||= child.spawnRunId === runId
    if (child.parent === parentKey) return matchesRun
    child = state.agents.get(child.parent)
  }
  return false
}

function finishChild(state, agent, activity) {
  agent.status = activity.ok ? 'done' : 'error'
  agent.endedAt = activity.time
  agent.calls.clear()
  agent.openCalls.clear()
  agent.workByRun.clear()
  agent.focus = []
  if (!activity.ok) agent.error = activity.error ?? 'failed'
  const parent = state.agents.get(agent.parent)
  if (parent && Number.isFinite(agent.endedAt) && agent.endedAt >= (parent.lastChildEnd?.endedAt ?? -Infinity)) {
    parent.lastChildEnd = { startedAt: agent.startedAt, endedAt: agent.endedAt }
  }
}

function pruneChildren(state) {
  const parents = new Set()
  for (const agent of state.agents.values()) if (agent.parent) parents.add(agent.parent)
  for (const [key, agent] of state.agents) {
    if (!agent.parent || parents.has(key)) continue
    if (agent.status !== 'done' && agent.status !== 'error') continue
    if (!Number.isFinite(agent.endedAt)) continue
    if (state.latest - agent.endedAt < CHILD_LIFE_MS) continue
    state.agents.delete(key)
  }
}

export function latestOpenCall(agent) {
  const open = agent?.openCalls
  if (!(open instanceof Map) || open.size === 0) return null
  let last = null
  for (const call of open.values()) last = call
  return last
}

function focusFromOpenCalls(agent) {
  const open = agent?.openCalls
  if (!(open instanceof Map) || open.size === 0) return []
  const seen = new Set()
  const out = []
  for (const call of open.values()) {
    for (const touch of call?.touches ?? []) {
      const path = touch?.path
      if (typeof path !== 'string' || seen.has(path)) continue
      seen.add(path)
      out.push(path)
    }
  }
  return out
}

function selectRun(agent, runId) {
  agent.runId = runId
  Object.assign(agent, runWorkFor(agent, runId))
  agent.focus = focusFromOpenCalls(agent)
}

export function apply(state, activity) {
  if (Number.isFinite(activity.time) && activity.time > (state.latest ?? 0)) state.latest = activity.time
  pruneChildren(state)
  const descriptor = activity.agentDescriptor
  if (descriptor) addAgents(state, [descriptor])
  const agent = state.agents.get(activity.agent)
  if (!agent) return
  if (descriptor?.key === agent.key && descriptor.visible !== false) agent.frameDescriptor ??= descriptor
  if (agent.status === 'idle' && agent.runId === null) agent.workByRun.clear()
  const runId = activity.runId === undefined ? agent.runId : activity.runId
  switch (activity.type) {
    case 'agent.spawn': {
      if (!activity.child) break
      const depth = (agent.depth ?? 0) + 1
      const limit = Number.isFinite(state.depthLimit) ? state.depthLimit : MAX_DEPTH
      if (depth > limit) break
      const existing = state.agents.get(activity.child)
      if (existing && (existing.status === 'working' || existing.parent !== agent.key || existing.depth !== depth)) break
      const child = makeAgent(activity.child, activity.name || activity.child, agent.key, depth, activity.runId ?? agent.runId)
      child.status = 'working'
      child.label = activity.label ?? ''
      child.startedAt = activity.time
      state.agents.set(child.key, child)
      break
    }
    case 'agent.end':
      finishChild(state, agent, activity)
      pruneUntracked(state)
      break
    case 'agent.model':
      if (typeof activity.model === 'string' && activity.model) agent.reportedModel = activity.model
      break
    case 'run.queued':
      selectRun(agent, runId)
      agent.status = 'queued'
      agent.label = ''
      if (activity.session) rememberSession(agent, activity.session)
      if (activity.replayed !== true) say(agent, 'queued', 'dim')
      break
    case 'run.start':
      selectRun(agent, runId)
      agent.status = 'working'
      agent.label = ''
      if (activity.replayed !== true) agent.runs += 1
      agent.startedAt = activity.time
      agent.endedAt = 0
      agent.startedBy = activity.startedBy ?? null
      if (activity.session) rememberSession(agent, activity.session)
      agent.error = null
      if (activity.replayed !== true) say(agent, runStartText(activity.runId), 'dim')
      break
    case 'run.resume':
      if (runId !== agent.runId) break
      selectRun(agent, runId)
      agent.status = 'working'
      agent.label = ''
      agent.endedAt = 0
      agent.error = null
      break
    case 'run.starter':
      if (agent.runId === activity.runId) agent.startedBy ??= activity.startedBy
      break
    case 'tool.start': {
      const touches = Array.isArray(activity.touches) ? activity.touches : []
      if (agent.runId === null) agent.runId = runId
      const selected = runId === agent.runId
      const work = runWorkFor(agent, runId)
      work.calls.delete(activity.id)
      work.calls.set(activity.id, touches)
      if (work.calls.size > CALL_LIMIT) work.calls.delete(work.calls.keys().next().value)
      if (work.openCalls.delete(activity.id)) state.untrackedPruneBlocked = false
      work.openCalls.set(activity.id, {
        tool: typeof activity.tool === 'string' ? activity.tool : '',
        label: typeof activity.label === 'string' ? activity.label : '',
        touches,
      })
      if (work.openCalls.size > CALL_LIMIT) {
        work.openCalls.delete(work.openCalls.keys().next().value)
        state.untrackedPruneBlocked = false
      }
      if (selected) {
        Object.assign(agent, work)
        if (activity.keepFinished !== true) agent.status = 'working'
        agent.label = activity.label
        agent.focus = focusFromOpenCalls(agent)
      }
      if (activity.replayed !== true) say(agent, activity.label)
      touches.forEach((touch) => applyTouch(state, selected ? agent : null, work.runWrites, touch, activity.replayed === true))
      rememberOutsidePath(agent, activity)
      if (touches.length > 0) {
        remember(state, touches.map((touch) => touch.path), activity.time)
      }
      break
    }
    case 'tool.end': {
      const selected = runId === agent.runId
      const work = agent.workByRun.get(runId)
      const ended = work?.openCalls.get(activity.id)
      work?.openCalls.delete(activity.id)
      const newest = selected ? latestOpenCall(agent) : null
      if (!activity.ok) {
        const label = activity.label ?? ended?.label ?? (selected ? agent.label : '')
        if (selected && activity.label && !newest) agent.label = activity.label
        if (selected && activity.error) agent.error = activity.error
        if (activity.replayed !== true) say(agent, label ? `failed ${label}` : 'failed', 'error')
        for (const touch of work?.calls.get(activity.id) ?? []) {
          const file = touch.kind === 'file' ? state.files.get(touch.path) : null
          if (file) file.failed = true
        }
      }
      if (selected) {
        if (newest) agent.label = newest.label
        agent.focus = focusFromOpenCalls(agent)
      }
      pruneUntracked(state)
      break
    }
    case 'error':
      agent.workByRun.get(runId)?.openCalls.clear()
      pruneUntracked(state)
      if (activity.replayed !== true) say(agent, activity.text, 'error')
      if (agent.runId !== null && runId !== agent.runId) break
      agent.status = 'error'
      agent.error = activity.text
      agent.openCalls.clear()
      agent.focus = []
      break
    case 'run.end': {
      for (const child of state.agents.values()) {
        if (child.status === 'working' && descendsFromRun(state, child, agent.key, runId)) finishChild(state, child, activity)
      }
      const work = agent.workByRun.get(runId)
      const expired = !activity.ok && activity.expired === true
      if (activity.ok) {
        for (const path of work?.runWrites ?? []) {
          const file = state.files.get(path)
          if (file) file.yellow = true
        }
      }
      if (expired) {
        work?.openCalls.clear()
      } else {
        agent.workByRun.delete(runId)
      }
      if (agent.runId !== null && runId !== agent.runId) {
        pruneUntracked(state)
        break
      }
      agent.endedAt = activity.time
      agent.calls.clear()
      agent.openCalls.clear()
      agent.focus = []
      if (activity.ok) {
        agent.status = 'done'
        agent.label = 'done'
        if (activity.replayed !== true) say(agent, 'DONE', 'done')
      } else {
        agent.status = 'error'
        agent.error = activity.error
        if (activity.replayed !== true) say(agent, `FAILED ${activity.error ?? ''}`.trim(), 'error')
      }
      if (!expired) agent.runWrites.clear()
      pruneUntracked(state)
      break
    }
    default:
      break
  }
}
