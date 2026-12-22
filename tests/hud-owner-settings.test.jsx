import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createOwnerSession } from '../src/control/ownerSession.js'
import Hud from '../src/ui/Hud.jsx'
import { settle, withDom } from './helpers/uiDom.js'

const SNAPSHOT = { agents: [], log: [], position: 0, duration: 60 }

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeClient({ base, statusHandler, hasOwnerStatus = true }) {
  const session = createOwnerSession({ setTimer: () => 1, clearTimer: () => {} })
  session.select(base)
  let statusCalls = 0
  const fakeFetch = vi.fn(async (url) => {
    const target = String(url)
    if (target.endsWith('/api/owner/status')) {
      statusCalls += 1
      return statusHandler(statusCalls)
    }
    if (target.endsWith('/api/owner/pair')) {
      return jsonResponse({
        credential: ['fake', 'owner', 'cred'].join('-'),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      })
    }
    return jsonResponse({ error: 'Unlock the room to do this.', owner: true }, 401)
  })
  const client = {
    ownerSession: session,
    pairOwner: (value) => session.pair(base, value, fakeFetch),
    refuse: () => session.request(base, '/api/mcp/servers', {}, fakeFetch),
  }
  if (hasOwnerStatus) client.ownerStatus = () => session.status(base, fakeFetch)
  return { client, session, statusCalls: () => statusCalls }
}

async function renderHud(root, window, client) {
  window.localStorage.setItem('machineroom.guide', '1')
  window.innerWidth = 1280
  globalThis.document.getElementById = () => null
  await act(async () => {
    root.render(<Hud client={client} mode="replay" snapshot={SNAPSHOT} speeds={[1]} />)
  })
  await settle()
}

describe('HUD owner refusal Settings opening', () => {
  it('leaves Settings closed on a view-only refusal', async () => {
    const { client, statusCalls } = makeClient({
      base: 'http://bridge-view-only-hud',
      statusHandler: () => jsonResponse({ pairing: false }),
    })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, client)
      await act(async () => { await client.refuse() })
      await settle(4)
      expect(statusCalls()).toBe(1)
      expect(container.querySelector('.hud-settings')).toBeNull()
    })
  })

  it('opens Settings in a locked paired room and opens it again after closing', async () => {
    const first = deferred()
    let second = null
    const { client, statusCalls } = makeClient({
      base: 'http://bridge-paired-hud',
      statusHandler: (call) => {
        if (call === 1) return first.promise
        if (second) {
          const pending = second
          second = null
          return pending.promise
        }
        return jsonResponse({ pairing: true })
      },
    })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, client)
      await act(async () => { await client.refuse() })
      await settle()
      expect(statusCalls()).toBe(1)
      expect(container.querySelector('.hud-settings')).toBeNull()
      await act(async () => { first.resolve(jsonResponse({ pairing: true })) })
      await settle(4)
      expect(container.querySelector('.hud-settings')).not.toBeNull()
      await act(async () => {
        window.dispatchEvent({ type: 'keydown', key: 'Escape' })
      })
      await settle()
      expect(container.querySelector('.hud-settings')).toBeNull()
      const callsBeforeSecond = statusCalls()
      second = deferred()
      const pendingSecond = second
      await act(async () => { await client.refuse() })
      await settle()
      expect(statusCalls()).toBe(callsBeforeSecond + 1)
      expect(container.querySelector('.hud-settings')).toBeNull()
      await act(async () => { pendingSecond.resolve(jsonResponse({ pairing: true })) })
      await settle(4)
      expect(container.querySelector('.hud-settings')).not.toBeNull()
    })
  })

  it('opens Settings when the status read fails', async () => {
    const pending = deferred()
    const { client, statusCalls } = makeClient({
      base: 'http://bridge-status-fail-hud',
      statusHandler: (call) => (call === 1 ? pending.promise : jsonResponse({ error: 'offline' }, 500)),
    })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, client)
      await act(async () => { await client.refuse() })
      await settle()
      expect(statusCalls()).toBe(1)
      expect(container.querySelector('.hud-settings')).toBeNull()
      await act(async () => { pending.resolve(jsonResponse({ error: 'offline' }, 500)) })
      await settle(4)
      expect(container.querySelector('.hud-settings')).not.toBeNull()
    })
  })

  it('opens Settings when the client has no ownerStatus function', async () => {
    const { client } = makeClient({
      base: 'http://bridge-no-status-hud',
      statusHandler: () => jsonResponse({ pairing: false }),
      hasOwnerStatus: false,
    })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, client)
      await act(async () => { await client.refuse() })
      await settle(4)
      expect(container.querySelector('.hud-settings')).not.toBeNull()
    })
  })

  it('makes one status read for two refusals at once', async () => {
    const pending = deferred()
    const { client, statusCalls } = makeClient({
      base: 'http://bridge-dedupe-hud',
      statusHandler: (call) => (call === 1 ? pending.promise : jsonResponse({ pairing: true })),
    })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, client)
      await act(async () => {
        await Promise.all([client.refuse(), client.refuse()])
      })
      await settle()
      expect(statusCalls()).toBe(1)
      expect(container.querySelector('.hud-settings')).toBeNull()
      await act(async () => { pending.resolve(jsonResponse({ pairing: false })) })
      await settle(4)
      expect(statusCalls()).toBe(1)
      expect(container.querySelector('.hud-settings')).toBeNull()
    })
  })

  it('opens nothing when the client changes before the status read settles', async () => {
    const pending = deferred()
    const first = makeClient({
      base: 'http://bridge-old-client-hud',
      statusHandler: () => pending.promise,
    })
    const second = makeClient({
      base: 'http://bridge-new-client-hud',
      statusHandler: () => jsonResponse({ pairing: false }),
    })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, first.client)
      await act(async () => { await first.client.refuse() })
      await settle()
      expect(first.statusCalls()).toBe(1)
      await renderHud(root, window, second.client)
      await act(async () => { pending.resolve(jsonResponse({ pairing: true })) })
      await settle(4)
      expect(container.querySelector('.hud-settings')).toBeNull()
    })
  })

  it('does not open Settings when unlocked while the status read is out', async () => {
    const pending = deferred()
    const { client, statusCalls } = makeClient({
      base: 'http://bridge-unlock-race-hud',
      statusHandler: () => pending.promise,
    })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, client)
      await act(async () => { await client.refuse() })
      await settle()
      expect(statusCalls()).toBe(1)
      await act(async () => { await client.pairOwner(['pairing', 'value', 'for', 'unlock'].join('-')) })
      await act(async () => { pending.resolve(jsonResponse({ pairing: true })) })
      await settle(4)
      expect(container.querySelector('.hud-settings')).toBeNull()
    })
  })

  it('does nothing when unmounted before the status read settles', async () => {
    const pending = deferred()
    const { client, statusCalls } = makeClient({
      base: 'http://bridge-unmount-hud',
      statusHandler: () => pending.promise,
    })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, client)
      await act(async () => { await client.refuse() })
      await settle()
      expect(statusCalls()).toBe(1)
      await act(async () => { root.unmount() })
      await act(async () => { pending.resolve(jsonResponse({ pairing: true })) })
      await settle(4)
      expect(container.querySelector('.hud-settings')).toBeNull()
    })
  })
})
