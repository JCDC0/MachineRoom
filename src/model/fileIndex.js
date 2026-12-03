const indexes = new WeakMap()

function baseName(text) {
  let end = text.length
  while (end > 0 && (text[end - 1] === '/' || text[end - 1] === '\\')) end -= 1
  if (end === 0) return ''
  let start = end
  while (start > 0 && text[start - 1] !== '/' && text[start - 1] !== '\\') start -= 1
  return text.slice(start, end)
}

function createEntry() {
  const bases = new Map()
  const ranks = new Map()
  const paths = new Set()
  const lengths = new Map()
  const entry = {
    size: 0,
    longest: 0,
    get paths() {
      return [...paths]
    },
    has(path) {
      return ranks.has(path)
    },
    rankOf(path) {
      return ranks.get(String(path)) ?? -1
    },
    pathsWithBase(base) {
      return [...(bases.get(base) ?? [])]
    },
  }
  return { entry, bases, ranks, paths, lengths, nextRank: 0 }
}

function learn(held, path, at) {
  const text = String(path)
  if (held.ranks.has(text)) return
  held.lengths.set(text.length, (held.lengths.get(text.length) ?? 0) + 1)
  if (text.length > held.entry.longest) held.entry.longest = text.length
  const base = baseName(text)
  const matches = held.bases.get(base)
  if (matches) matches.add(path)
  else held.bases.set(base, new Set([path]))
  held.ranks.set(text, at)
  held.paths.add(path)
}

export class IndexedPaths extends Set {
  constructor(paths) {
    super()
    indexes.set(this, createEntry())
    if (paths != null) {
      for (const path of paths) this.add(path)
    }
  }

  add(path) {
    if (this.has(path)) return this
    super.add(path)
    const held = indexes.get(this)
    if (held) {
      learn(held, path, held.nextRank++)
      held.entry.size = this.size
    }
    return this
  }

  delete(path) {
    if (!super.delete(path)) return false
    const held = indexes.get(this)
    if (!held) return true
    const base = baseName(path)
    const matches = held.bases.get(base)
    matches.delete(path)
    if (matches.size === 0) held.bases.delete(base)
    held.ranks.delete(path)
    held.paths.delete(path)
    const count = held.lengths.get(path.length) - 1
    if (count > 0) held.lengths.set(path.length, count)
    else held.lengths.delete(path.length)
    while (held.entry.longest > 0 && !held.lengths.has(held.entry.longest)) held.entry.longest -= 1
    held.entry.size = this.size
    return true
  }

  clear() {
    super.clear()
    indexes.delete(this)
  }
}

export function indexFor(list) {
  if (list instanceof IndexedPaths) {
    let held = indexes.get(list)
    if (!held) {
      held = createEntry()
      for (const path of list) learn(held, path, held.nextRank++)
      held.entry.size = list.size
      indexes.set(list, held)
    }
    return held.entry
  }
  const items = Array.isArray(list) ? list : []
  const size = items.length
  let held = indexes.get(items)
  if (!held || size < held.entry.size) held = createEntry()
  for (let at = held.entry.size; at < size; at += 1) learn(held, items[at], at)
  held.entry.size = size
  indexes.set(items, held)
  return held.entry
}
