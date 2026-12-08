import { AGENT_ORDER } from '../harnesses/index.js'
import { IndexedPaths } from './fileIndex.js'
import { cleanStartedBy } from './laneStarter.js'
import { createParser } from './parsers/index.js'
import { shorten } from './parsers/common.js'
import { ancestors, makeTree } from './paths.js'

export { AGENT_ORDER }

export function orderAgents(agents) {
  const rank = (agent) => {
    const index = AGENT_ORDER.indexOf(agent.key)
    return index === -1 ? AGENT_ORDER.length : index
  }
  return [...agents].sort((a, b) => rank(a) - rank(b))
}

function makeContext(tree) {
  const worktrees = Array.isArray(tree.worktrees) ? tree.worktrees.filter((item) => typeof item === 'string' && item !== '') : []
  return {
    rootName: tree.rootName,
    rootPath: tree.rootPath,
    ...(worktrees.length > 0 ? { worktrees } : {}),
  }
}

const RUN_END = new Set(['succeeded', 'failed', 'cancelled', 'timed_out'])
const MESSAGE_KINDS = new Set(['order', 'report', 'dispatch', 'wake'])

function textOf(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export const SEEN_LIMIT = 20000
const ENDED_LIMIT = 1000
const LEARNED_PATH_LIMIT = 2000
export const RUN_IDLE_MS = 30 * 60000
const OPEN_RUN_EXPIRE_MS = 4 * RUN_IDLE_MS

export function createPipeline({ agents, tree }) {
  const ctx = makeContext(tree)
  let snapshot = { files: [...tree.files], dirs: [...(tree.dirs ?? [])] }
  let paths
  const learned = new Set()
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const parsers = new Map()
  const lastRunTime = new Map()
  const openRuns = new Map()
  const queuedRuns = new Map()
  const expiredOpenRuns = new Set()
  const seen = new Set()
  const ended = new Set()
  const firstRunByAgent = new Map()
  let order = 0
  let lastTime = 0
  let feedTime = 0

  function emitFor(out, entry, activity) {
    out.push({ ...activity, ...entry.agentDescriptor, agent: activity.agent ?? entry.agent.key, runId: entry.runId, order: (order += 1) })
  }

  function capAdd(set, runId) {
    set.add(runId)
    if (set.size > ENDED_LIMIT) set.delete(set.values().next().value)
  }

  function sweep(time, out, keepRunId) {
    if (!Number.isFinite(time)) return
    if (time > feedTime) feedTime = time
    const from = feedTime - RUN_IDLE_MS
    for (const [runId, last] of lastRunTime) {
      if (last >= from || runId === keepRunId) continue
      const openOrigin = openRuns.get(runId)
      if (openOrigin && last >= feedTime - OPEN_RUN_EXPIRE_MS) continue
      const entry = parsers.get(runId)
      if (entry) entry.parser.flush(time, 'timed_out').forEach((activity) => emitFor(out, entry, activity))
      const queuedOrigin = queuedRuns.get(runId)
      if (openOrigin || entry?.hasWork || queuedOrigin) {
        emitFor(out, entry ?? openOrigin ?? queuedOrigin, {
          time,
          type: 'run.end',
          ok: false,
          error: 'Run expired after inactivity.',
          ...(openOrigin ? { expired: true } : {}),
        })
      }
      queuedRuns.delete(runId)
      lastRunTime.delete(runId)
      parsers.delete(runId)
      if (openOrigin) {
        openRuns.delete(runId)
        capAdd(expiredOpenRuns, runId)
      }
    }
  }

  function once(key) {
    if (seen.has(key)) return false
    seen.add(key)
    if (seen.size > SEEN_LIMIT) seen.delete(seen.values().next().value)
    return true
  }

  function finalise(items) {
    for (const item of items) if (!Number.isFinite(item.time)) item.time = lastTime
    items.sort((a, b) => a.time - b.time || a.order - b.order)
    for (const item of items) {
      if (item.time < lastTime) item.time = lastTime
      lastTime = item.time
    }
    return items
  }

  function push(frame) {
    if (!frame || typeof frame !== 'object') return []
    if (frame.id !== undefined && frame.id !== null) {
      if (!once(`frame:${frame.id}`)) return []
    }
    const payload = frame.payload
    const time = Date.parse(frame.createdAt)
    const runId = payload?.runId ?? null
    const out = []
    const status = frame.type === 'heartbeat.run.status' ? payload?.status : null
    const knownAgent = byId.has(payload?.agentId) || (payload?.agent?.id === payload?.agentId &&
      typeof payload?.agent?.key === 'string' && payload.agent.key !== '' && typeof payload?.agent?.name === 'string')
    const freshLog = frame.type === 'heartbeat.run.log' && payload?.stream === 'stdout' && runId !== null &&
      !ended.has(runId) && knownAgent &&
      !(payload.seq !== undefined && payload.seq !== null && seen.has(`${runId}:log:${payload.seq}`))
    sweep(time, out, status === 'running' || RUN_END.has(status) || freshLog ? runId : undefined)

    if (frame.type === 'orchestrator.message') {
      const from = typeof payload?.from === 'string' ? payload.from.trim() : ''
      const to = typeof payload?.to === 'string' ? payload.to.trim() : ''
      const kind = typeof payload?.kind === 'string' ? payload.kind.trim() : ''
      if (!from || !to || !MESSAGE_KINDS.has(kind)) return finalise(out)
      const parsed = typeof payload.ts === 'string' ? Date.parse(payload.ts) : payload.ts
      const ts = typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : Date.parse(frame.createdAt)
      out.push({ time: ts, type: 'agent.message', agent: from, runId: null, to, kind, order: (order += 1) })
      return finalise(out)
    }
    let agent = byId.get(payload?.agentId)
    const descriptor = payload?.agent
    const validDescriptor = descriptor && descriptor.id === payload.agentId &&
      typeof descriptor.key === 'string' && descriptor.key !== '' && typeof descriptor.name === 'string'
    if (validDescriptor && (!agent || descriptor.key === agent.key)) {
      addAgents([descriptor])
      agent = byId.get(payload.agentId)
    }
    if (!agent) return finalise(out)
    const source = validDescriptor && descriptor.key === agent.key ? descriptor : null
    const agentDescriptor = source || agent.discovered ? { agentDescriptor: source ?? agent } : null
    const origin = { agent, agentDescriptor, runId }
    const emit = (activity) => emitFor(out, origin, activity)

    if (frame.type === 'heartbeat.run.queued') {
      lastRunTime.set(runId, time)
      queuedRuns.set(runId, origin)
      const startedBy = cleanStartedBy(payload.startedBy)
      const session = textOf(payload.session)
      emit({ time, type: 'run.queued', ...(startedBy ? { startedBy } : {}), ...(session ? { session } : {}) })
    } else if (frame.type === 'heartbeat.run.starter') {
      const startedBy = cleanStartedBy(payload.startedBy)
      if (startedBy && once(`${runId}:starter`)) emit({ time, type: 'run.starter', startedBy })
    } else if (frame.type === 'heartbeat.run.status') {
      const running = payload.status === 'running'
      const startedBy = running ? cleanStartedBy(payload.startedBy) : null
      if (running && ended.has(runId)) {
        // The lane source reopens a run it ended for quiet when its log grows again.
        ended.delete(runId)
        seen.delete(`${runId}:running`)
        seen.delete(`${runId}:starter`)
        for (const status of RUN_END) seen.delete(`${runId}:${status}`)
      }
      if (!once(`${runId}:${payload.status}`)) {
        if (startedBy && once(`${runId}:starter`)) emit({ time, type: 'run.starter', startedBy })
        return finalise(out)
      }
      lastRunTime.set(runId, time)
      queuedRuns.delete(runId)
      expiredOpenRuns.delete(runId)
      if (running) {
        openRuns.set(runId, origin)
        if (startedBy) once(`${runId}:starter`)
        const session = textOf(payload.session)
        emit({ time, type: 'run.start', ...(startedBy ? { startedBy } : {}), ...(session ? { session } : {}) })
      } else if (RUN_END.has(payload.status)) {
        const entry = parsers.get(runId)
        if (entry) {
          entry.parser.flush(time, payload.status).forEach(emit)
          parsers.delete(runId)
        }
        lastRunTime.delete(runId)
        openRuns.delete(runId)
        queuedRuns.delete(runId)
        capAdd(ended, runId)
        const ok = payload.status === 'succeeded'
        emit({ time, type: 'run.end', ok, error: ok ? null : shorten(payload.error ?? payload.errorCode ?? payload.status, 120) })
      }
    } else if (frame.type === 'heartbeat.run.log' && payload.stream === 'stdout') {
      if (payload.seq !== undefined && payload.seq !== null) {
        if (!once(`${runId}:log:${payload.seq}`)) return finalise(out)
      }
      if (ended.has(runId)) return finalise(out)
      const chunkTime = Date.parse(payload.ts ?? frame.createdAt)
      if (expiredOpenRuns.delete(runId)) {
        openRuns.set(runId, origin)
        emit({ time: Number.isFinite(chunkTime) ? chunkTime : time, type: 'run.resume' })
      }
      let entry = parsers.get(runId)
      if (!entry) {
        const worktree = textOf(agent.worktree)
        if (!firstRunByAgent.has(agent.key)) firstRunByAgent.set(agent.key, runId)
        const runToken = firstRunByAgent.get(agent.key) === runId ? '' : `r:${runId}`
        entry = {
          parser: createParser({ ...agent, parser: textOf(payload.parser) || agent.parser }, {
            ...ctx,
            get files() { return pathSets().files },
            get dirs() { return pathSets().dirs },
            agentKey: agent.key,
            runToken,
            outerRunLifecycle: true,
            ...(worktree ? { worktree } : {}),
          }),
          ...origin,
          hasWork: false,
        }
        parsers.set(runId, entry)
      }
      lastRunTime.set(runId, Number.isFinite(chunkTime) ? chunkTime : (lastRunTime.get(runId) ?? feedTime))
      for (const activity of entry.parser.push(payload.chunk, chunkTime)) {
        if (activity.type === 'tool.start' || activity.type === 'agent.spawn') entry.hasWork = true
        emit(activity)
      }
    } else if (frame.type === 'heartbeat.run.event' && payload.level === 'error') {
      if (!once(`${runId}:error:${payload.seq}`)) return finalise(out)
      if (lastRunTime.has(runId)) lastRunTime.set(runId, time)
      emit({ time, type: 'error', text: shorten(payload.message ?? 'error', 120) })
    }

    return finalise(out)
  }

  function flush() {
    const out = []
    for (const [runId, entry] of parsers) {
      const time = lastRunTime.get(runId) ?? lastTime
      entry.parser.flush(time).forEach((activity) => emitFor(out, entry, activity))
    }
    parsers.clear()
    return finalise(out)
  }

  function reset() {
    seen.clear()
    ended.clear()
    expiredOpenRuns.clear()
    parsers.clear()
    lastRunTime.clear()
    openRuns.clear()
    queuedRuns.clear()
    firstRunByAgent.clear()
    lastTime = 0
    feedTime = 0
    for (const path of learned) removePath(path)
  }

  function pathSets() {
    if (paths) return paths
    const files = new IndexedPaths()
    const dirs = new IndexedPaths()
    const uses = new Map()
    const count = (path) => {
      const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')))
      uses.set(parent, (uses.get(parent) ?? 0) + 1)
    }
    for (const dir of snapshot.dirs) {
      if (dirs.has(dir)) continue
      dirs.add(dir)
      if (dir) count(dir)
    }
    for (const file of snapshot.files) {
      if (files.has(file)) continue
      files.add(file)
      count(file)
    }
    const emptyDirs = new Set([...dirs].filter((dir) => !uses.has(dir)))
    emptyDirs.add('')
    paths = { files, dirs, uses, emptyDirs }
    snapshot = null
    return paths
  }

  function addPath(path) {
    const { files, dirs, uses } = pathSets()
    if (files.has(path)) return false
    files.add(path)
    const parents = ancestors(path)
    for (let i = 1; i < parents.length; i += 1) {
      if (!dirs.has(parents[i])) {
        dirs.add(parents[i])
        const parent = parents[i - 1]
        uses.set(parent, (uses.get(parent) ?? 0) + 1)
      }
    }
    const parent = parents.at(-1)
    uses.set(parent, (uses.get(parent) ?? 0) + 1)
    return true
  }

  function removePath(path) {
    learned.delete(path)
    const { files, dirs, uses, emptyDirs } = pathSets()
    if (!files.delete(path)) return
    const parents = ancestors(path)
    for (let i = parents.length - 1; i >= 0; i -= 1) {
      const dir = parents[i]
      const count = uses.get(dir) - 1
      if (count > 0) {
        uses.set(dir, count)
        break
      }
      uses.delete(dir)
      if (emptyDirs.has(dir)) break
      dirs.delete(dir)
    }
  }

  function learn(touched) {
    for (const path of touched) if (addPath(path)) learned.add(path)
    while (learned.size > LEARNED_PATH_LIMIT) {
      removePath(learned.values().next().value)
    }
  }

  function applyDelta(added, removed = []) {
    for (const path of added) {
      if (!learned.delete(path)) addPath(path)
    }
    for (const path of removed) removePath(path)
  }

  function replace(files) {
    const tree = makeTree({ files })
    snapshot = tree
    paths = undefined
    learned.clear()
  }

  function warm() {
    pathSets()
  }

  function addAgents(list) {
    if (!Array.isArray(list)) return
    for (const agent of list) {
      if (!agent || typeof agent !== 'object') continue
      if (agent.id === undefined || agent.id === null || agent.id === '') continue
      const previous = byId.get(agent.id)
      if (!previous || previous.key === agent.key) byId.set(agent.id, { ...previous, ...agent })
    }
  }

  const context = {
    ...ctx,
    get files() { return [...pathSets().files] },
    get dirs() { return [...pathSets().dirs] },
  }
  return { push, flush, reset, learn, applyDelta, replace, warm, addAgents, context, remembered: () => ({ keys: seen.size, runs: lastRunTime.size, parsers: parsers.size }) }
}

export function buildActivities(frames, { agents, tree }) {
  const pipeline = createPipeline({ agents, tree })
  const out = []
  for (const frame of frames) {
    const items = pipeline.push(frame)
    for (const item of items) {
      if (item.type !== 'tool.start' || !Array.isArray(item.touches)) continue
      pipeline.learn(item.touches.filter((touch) => touch?.kind === 'file' && typeof touch.path === 'string').map((touch) => touch.path))
    }
    out.push(...items)
  }
  out.push(...pipeline.flush())
  return out
}
