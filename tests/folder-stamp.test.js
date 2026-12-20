import { describe, expect, it } from 'vitest'
import { RACY_STAMP_MS, isRacyStamp } from '../server/folder-stamp.js'

describe('folder stamp racy check', () => {
  it('uses a two-second racy window', () => {
    expect(RACY_STAMP_MS).toBe(2000)
  })

  it('treats nanosecond strings inside the window or in the future as racy', () => {
    const now = 1_700_000_005_000
    expect(isRacyStamp(String(BigInt(now - RACY_STAMP_MS + 1) * 1_000_000n), now)).toBe(true)
    expect(isRacyStamp(String(BigInt(now) * 1_000_000n), now)).toBe(true)
    expect(isRacyStamp(String(BigInt(now + 60_000) * 1_000_000n), now)).toBe(true)
    expect(isRacyStamp(String(BigInt(now - RACY_STAMP_MS) * 1_000_000n), now)).toBe(false)
    expect(isRacyStamp(String(BigInt(now - 60_000) * 1_000_000n), now)).toBe(false)
  })

  it('treats millisecond numbers inside the window or in the future as racy', () => {
    const now = 1_700_000_005_000
    expect(isRacyStamp(now - RACY_STAMP_MS + 1, now)).toBe(true)
    expect(isRacyStamp(now, now)).toBe(true)
    expect(isRacyStamp(now + 5_000, now)).toBe(true)
    expect(isRacyStamp(now - RACY_STAMP_MS, now)).toBe(false)
    expect(isRacyStamp(now - 60_000, now)).toBe(false)
  })

  it('treats unreadable stamps and clocks as racy', () => {
    const now = 1_700_000_005_000
    expect(isRacyStamp(null, now)).toBe(true)
    expect(isRacyStamp(undefined, now)).toBe(true)
    expect(isRacyStamp('', now)).toBe(true)
    expect(isRacyStamp('   ', now)).toBe(true)
    expect(isRacyStamp('abc', now)).toBe(true)
    expect(isRacyStamp('123.45', now)).toBe(true)
    expect(isRacyStamp('0x10', now)).toBe(true)
    expect(isRacyStamp(Number.NaN, now)).toBe(true)
    expect(isRacyStamp(Number.POSITIVE_INFINITY, now)).toBe(true)
    expect(isRacyStamp(Number.NEGATIVE_INFINITY, now)).toBe(true)
    expect(isRacyStamp({}, now)).toBe(true)
    expect(isRacyStamp(1_700_000_000_000, Number.NaN)).toBe(true)
  })

  it('defaults now to the wall clock', () => {
    expect(isRacyStamp(Date.now())).toBe(true)
    expect(isRacyStamp(Date.now() - RACY_STAMP_MS - 5_000)).toBe(false)
  })
})
