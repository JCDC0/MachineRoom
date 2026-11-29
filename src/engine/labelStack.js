export function labelStack(blocks) {
  const placed = []
  const lifts = new Map()
  const ordered = [...blocks].sort((a, b) => a.distance - b.distance || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  for (const block of ordered) {
    let lift = 0
    for (;;) {
      let next = lift
      for (const other of placed) {
        if (block.left < other.right && block.right > other.left &&
            block.top - lift < other.bottom && block.bottom - lift > other.top) {
          next = Math.max(next, block.bottom - other.top + 8)
        }
      }
      if (next === lift) break
      lift = next
    }
    lifts.set(block.key, lift)
    placed.push({ ...block, top: block.top - lift, bottom: block.bottom - lift })
  }
  return lifts
}
