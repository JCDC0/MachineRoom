export const RACY_STAMP_MS = 2000

function stampMs(stamp) {
  if (typeof stamp === 'number') {
    return Number.isFinite(stamp) ? stamp : null
  }
  if (typeof stamp === 'string') {
    if (!/^-?\d+$/.test(stamp)) return null
    try {
      const value = Number(BigInt(stamp) / 1000000n)
      return Number.isFinite(value) ? value : null
    } catch {
      return null
    }
  }
  return null
}

export function isRacyStamp(stamp, now = Date.now()) {
  const ms = stampMs(stamp)
  if (ms === null || !Number.isFinite(now)) return true
  return now - ms < RACY_STAMP_MS
}
