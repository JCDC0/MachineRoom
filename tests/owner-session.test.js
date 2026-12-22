import { describe, expect, it, vi } from 'vitest'
import { createOwnerSession } from '../src/control/ownerSession.js'

const base = 'http://localhost:1234'
const value = ['pairing', 'value', 'for', 'testing'].join('-')
const credential = ['fake', 'owner', 'credential'].join('-')
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function setup() {
  let clock = 1000
  const session = createOwnerSession({ now: () => clock, setTimer: () => 1, clearTimer: () => {} })
  const fetcher = vi.fn(async (url) => url.endsWith('/pair')
    ? answer({ credential, expiresAt: new Date(2000).toISOString() })
    : answer({ pairing: true }))
  session.select(base)
  return { session, fetcher, advance: () => { clock = 2000 } }
}

describe('owner session', () => {
  it('pairs in memory and sends the header only to the paired address', async () => {
    const { session, fetcher } = setup()
    const storage = { setItem: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    try {
      await session.pair(base, value, fetcher)
      expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ value })
      await session.request(base, '/api/test', {}, fetcher)
      await session.request('http://localhost:1235', '/api/test', {}, fetcher)
      expect(fetcher.mock.calls[1][1].headers['X-MachineRoom-Owner']).toBe(credential)
      expect(fetcher.mock.calls[2][1].headers['X-MachineRoom-Owner']).toBeUndefined()
      expect(fetcher.mock.calls[1][1].redirect).toBe('manual')
      expect(storage.setItem).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('locks and notifies on expiry and a base change', async () => {
    const { session, fetcher, advance } = setup()
    const listener = vi.fn()
    session.subscribe(listener)
    await session.pair(base, value, fetcher)
    advance()
    expect(session.unlocked()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
    const next = setup()
    await next.session.pair(base, value, next.fetcher)
    next.session.select('http://localhost:1235')
    expect(next.session.unlocked()).toBe(false)
  })

  it('locks on an owner 401 and on a redirect', async () => {
    const { session, fetcher } = setup()
    await session.pair(base, value, fetcher)
    await session.request(base, '/api/test', {}, async () => answer({ owner: true }, 401))
    expect(session.unlocked()).toBe(false)
    expect(session.ownerRequired()).toBe(true)
    await session.pair(base, value, fetcher)
    await expect(session.request(base, '/api/test', {}, async () => new Response(null, { status: 302 }))).rejects.toThrow('redirected')
    expect(session.unlocked()).toBe(false)
  })

  it('reads pairing status', async () => {
    const { session, fetcher } = setup()
    expect(await session.status(base, fetcher)).toEqual({ pairing: true })
  })
})

it('forgets a refusal when another bridge is selected', async () => {
  const session = createOwnerSession({ setTimer: () => 1, clearTimer: () => {} })
  const refuse = async () => answer({ owner: true }, 401)
  session.select('http://bridge-one')
  await session.request('http://bridge-one', '/api/mcp/servers', {}, refuse)
  expect(session.ownerRequired()).toBe(true)
  session.select('http://bridge-one')
  expect(session.ownerRequired()).toBe(true)
  session.select('http://bridge-two')
  expect(session.ownerRequired()).toBe(false)
})
