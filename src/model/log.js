import { shorten } from './parsers/common.js'

const LIMIT = 50
const TEXT_LIMIT = 140
const RUN_ID_STAMP = /-\d{8}-\d{6}$/
export const LIVE_LOG_LIMIT = 200
export const LABEL_LIMIT = 2000

export function runStartText(runId) {
  const full = String(runId ?? '')
  const body = full.startsWith('run-') && full.length > 4 ? full.slice(4) : full
  const label = RUN_ID_STAMP.test(body) ? body : body.slice(0, 8)
  return `run ${label} started`
}

export function appendLiveLog(previous, added, limit = LIVE_LOG_LIMIT) {
  if (added.length === 0) return previous
  return [...previous, ...added].slice(-limit)
}

export function createLogger(agents) {
  const names = new Map(agents.map((agent) => [agent.key, agent.name]))
  const labels = new Map()

  const entryFor = function entryFor(activity) {
    const agent = names.get(activity.agent) ?? activity.agent
    const call = `${activity.runId}:${activity.id}`
    switch (activity.type) {
      case 'run.queued':
        return { agent, text: 'queued', tone: 'dim' }
      case 'run.start':
        return { agent, text: runStartText(activity.runId), tone: 'dim' }
      case 'tool.start':
        labels.set(call, activity.label)
        if (labels.size > LABEL_LIMIT) labels.delete(labels.keys().next().value)
        return { agent, text: shorten(activity.label, TEXT_LIMIT), tone: 'normal' }
      case 'tool.end': {
        const label = activity.label ?? labels.get(call)
        labels.delete(call)
        return activity.ok ? null : { agent, text: shorten(`failed ${label ?? 'tool call'}`, TEXT_LIMIT), tone: 'error' }
      }
      case 'error':
        return { agent, text: shorten(activity.text, TEXT_LIMIT), tone: 'error' }
      case 'agent.message':
        return { agent, text: `${activity.agent} > ${activity.to}: ${activity.kind}`, tone: 'dim' }
      case 'run.end': {
        const prefix = activity.runId != null ? `${activity.runId}:` : ''
        for (const key of labels.keys()) {
          if (!prefix || key.startsWith(prefix)) labels.delete(key)
        }
        return activity.ok
          ? { agent, text: 'finished', tone: 'done' }
          : { agent, text: shorten(`failed ${activity.error ?? ''}`.trim(), TEXT_LIMIT), tone: 'error' }
      }
      default:
        return null
    }
  }

  entryFor.addAgents = (list) => {
    if (!Array.isArray(list)) return
    for (const agent of list) {
      if (!agent || typeof agent !== 'object') continue
      if (typeof agent.key !== 'string' || agent.key === '') continue
      if (!names.has(agent.key)) names.set(agent.key, agent.name)
    }
  }

  return entryFor
}

export function buildTimeline(activities, stamps, agents) {
  const entryFor = createLogger(agents)
  const entries = []
  const markers = []
  activities.forEach((activity, index) => {
    const at = stamps[index]
    const entry = entryFor(activity)
    if (entry) entries.push({ ...entry, at, time: at })
    if (activity.type === 'run.start') markers.push({ at, tone: 'start' })
    else if (activity.type === 'run.end') markers.push({ at, tone: activity.ok ? 'done' : 'error' })
  })
  return { entries, markers }
}

export function entriesUpTo(entries, position, limit = LIMIT) {
  let low = 0
  let high = entries.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (entries[middle].at <= position) low = middle + 1
    else high = middle
  }
  return entries.slice(Math.max(0, low - limit), low)
}
