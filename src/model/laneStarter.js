import { SESSION_HARNESSES } from '../harnesses/index.js'

export const LANE_START_TOP_MS = 10 * 60 * 1000

const SESSION_KEYS = new Map(SESSION_HARNESSES.map((harness) => [harness.key, harness.sessionKey]))
const SESSION_TOP_KEYS = new Set(SESSION_KEYS.values())

export function cleanStartedBy(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const harness = typeof value.harness === 'string' ? value.harness.trim() : ''
  const session = typeof value.session === 'string' ? value.session.trim() : ''
  if (!harness || !session) return null
  return { harness, session }
}

export function sessionKeyFor(startedBy) {
  const value = cleanStartedBy(startedBy)
  return value ? SESSION_KEYS.get(value.harness) ?? '' : ''
}

export function sessionSawStart(key, sessions, startedBy) {
  const value = cleanStartedBy(startedBy)
  return Boolean(value && sessionKeyFor(value) === key && sessions instanceof Set && sessions.has(value.session))
}

export function isSessionTopKey(key) {
  return SESSION_TOP_KEYS.has(key)
}

export function topKeyFor({ chosenTop = '', pinned = false, mainBusy = false, laneTop = '', delegatingTop = '', latestTop = '', viewKeys = null } = {}) {
  const drawn = (key) => viewKeys instanceof Set ? viewKeys.has(key) : Array.isArray(viewKeys) && viewKeys.includes(key)
  if (drawn(chosenTop) && (isSessionTopKey(chosenTop) || (pinned && chosenTop === 'orchestrator'))) return chosenTop
  if (mainBusy) return 'orchestrator'
  return [laneTop, delegatingTop, latestTop].find((key) => isSessionTopKey(key) && drawn(key)) ?? 'orchestrator'
}

export function latestSessionTop(agents, views) {
  let best = ''
  let bestAt = -Infinity
  for (const [key, agent] of agents) {
    if (!isSessionTopKey(key) || agent.parent || !views.has(key)) continue
    if (agent.status === 'idle' && !agent.runs && !agent.lines?.length) continue
    const at = Math.max(agent.startedAt || 0, agent.endedAt || 0)
    if (at <= bestAt) continue
    best = key
    bestAt = at
  }
  return best
}

function childStart(child) {
  if (Number.isFinite(child?.startedAt) && child.startedAt > 0) return child.startedAt
  return Number.isFinite(child?.endedAt) ? child.endedAt : 0
}

export function delegatingSessionTop({ agents, at, windowMs = LANE_START_TOP_MS } = {}) {
  if (!agents || typeof agents.get !== 'function' || typeof agents.values !== 'function') return ''
  const now = Number.isFinite(at) ? at : 0
  const span = Number.isFinite(windowMs) ? windowMs : LANE_START_TOP_MS
  const fresh = (endedAt) => Number.isFinite(endedAt) && now >= endedAt && now - endedAt <= span
  let best = ''
  let bestOpen = false
  let bestAt = -Infinity
  for (const session of agents.values()) {
    const key = session?.key
    if (!isSessionTopKey(key) || session.parent) continue
    let openAt = -Infinity
    let recentAt = fresh(session.lastChildEnd?.endedAt) ? childStart(session.lastChildEnd) : -Infinity
    for (const child of agents.values()) {
      if (child?.parent !== key) continue
      const running = child.status === 'working' || child.status === 'queued'
      if (running) openAt = Math.max(openAt, childStart(child))
      else if ((child.status === 'done' || child.status === 'error') && fresh(child.endedAt)) {
        recentAt = Math.max(recentAt, childStart(child))
      }
    }
    const open = openAt !== -Infinity
    const when = open ? openAt : recentAt
    if (when === -Infinity) continue
    if (best === '' || (open && !bestOpen) || (open === bestOpen && when > bestAt)) {
      best = key
      bestOpen = open
      bestAt = when
    }
  }
  return best
}

function openRun(agent) {
  return agent?.status === 'working' || agent?.status === 'queued'
}

export function laneStarterSession(agent, agents, at, windowMs = LANE_START_TOP_MS) {
  const startedBy = cleanStartedBy(agent?.startedBy)
  const key = sessionKeyFor(startedBy)
  if (!key || key === agent.key) return ''
  const endedAt = agent.endedAt
  const recent = Number.isFinite(endedAt) && endedAt > 0 && at >= endedAt && at - endedAt <= windowMs
  if (!openRun(agent) && !recent) return ''
  return sessionSawStart(key, agents.get(key)?.sessions, startedBy) ? key : ''
}

export function laneStarterTop({ agents, at, orchestratorKey = 'orchestrator', windowMs = LANE_START_TOP_MS, visible = null } = {}) {
  if (!agents || typeof agents.get !== 'function') return ''
  if (openRun(agents.get(orchestratorKey))) return ''
  const now = Number.isFinite(at) ? at : 0
  let best = ''
  let bestOpen = false
  let bestAt = -Infinity
  for (const [key, agent] of agents) {
    if (typeof visible === 'function' && !visible(key)) continue
    const sessionKey = laneStarterSession(agent, agents, now, windowMs)
    if (!sessionKey) continue
    const open = openRun(agent)
    const endedAt = Number.isFinite(agent.endedAt) ? agent.endedAt : 0
    const beganAt = Number.isFinite(agent.startedAt) ? agent.startedAt : endedAt
    const when = open ? beganAt || endedAt : endedAt
    const newer = when > bestAt || (when === bestAt && sessionKey < best)
    if (best === '' || (open && !bestOpen) || (open === bestOpen && newer)) {
      best = sessionKey
      bestOpen = open
      bestAt = when
    }
  }
  return best
}
