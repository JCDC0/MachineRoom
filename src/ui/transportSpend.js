export const COST_BOARD_SELECTOR = '.hud-lower-right #hud-dock-costs'

function cents(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

export function money(centsValue) {
  return `$${(cents(centsValue) / 100).toFixed(2)}`
}

export function spendTotals(board) {
  const rows = Array.isArray(board?.rows) ? board.rows : []
  const reported = rows.filter((row) => row && row.reported === true)
  const todayCents = reported.reduce((total, row) => total + cents(row.todayCents), 0)
  const monthCents = reported.reduce((total, row) => total + cents(row.costCents), 0)
  return { todayCents, monthCents, reported: reported.length > 0 }
}

export function spendText(board) {
  const totals = spendTotals(board)
  if (!totals.reported) return null
  return `${money(totals.todayCents)} today · ${money(totals.monthCents)} this month`
}

function reducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export function showCostBoard(doc = typeof document === 'undefined' ? null : document) {
  const find = doc && typeof doc.querySelector === 'function' ? (selector) => doc.querySelector(selector) : null
  if (!find) return false
  const board = find(COST_BOARD_SELECTOR)
  if (!board || typeof board.scrollIntoView !== 'function') return false
  board.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' })
  return true
}
