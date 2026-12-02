export const LABEL_GAP = 8
export const LABEL_KEEP = 0.95

function meets(a, b, pad) {
  return a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad
}

function clashes(agent, others, pad) {
  for (const other of others) {
    for (const a of agent.rects) {
      for (const b of other.rects) {
        if (meets(a, b, pad)) return true
      }
    }
  }
  return false
}

function under(agent, below, wanted, rank, pad) {
  for (const other of below) {
    const ahead = wanted.has(other.key) || other.distance < rank(agent) || (other.distance === rank(agent) && other.key < agent.key)
    if (other.key === agent.key || !ahead) continue
    for (const a of agent.rects) {
      for (const b of other.rects) {
        if (meets(a, b, pad)) return true
      }
    }
  }
  return false
}

export function shownLabels(agents, { favoured = [], shown = null, below = [] } = {}) {
  const wanted = new Set(favoured.filter((key) => typeof key === 'string' && key !== ''))
  const before = shown instanceof Set ? shown : new Set()
  const rank = (agent) => (wanted.has(agent.key) ? -1 : agent.distance * (before.has(agent.key) ? LABEL_KEEP : 1))
  const ordered = [...agents].sort((a, b) => rank(a) - rank(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const kept = []
  const result = new Set()
  for (const agent of ordered) {
    const pad = before.has(agent.key) ? LABEL_GAP / 2 : LABEL_GAP * 1.5
    if (!wanted.has(agent.key) && (clashes(agent, kept, pad) || under(agent, below, wanted, rank, pad))) continue
    kept.push(agent)
    result.add(agent.key)
  }
  return result
}
