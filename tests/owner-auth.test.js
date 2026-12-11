import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createBridge } from '../server/index.js'
import { createOwnerAuth, createPairingVerifier, OWNER_HEADER } from '../server/owner-auth.js'
import { makeTempDir } from './helpers/tempRoot.js'

const value = ['owner', 'pairing', 'test', 'value'].join('-')
const wrong = ['wrong', 'pairing', 'test', 'value'].join('-')
const startTime = Date.parse('2026-12-12T00:00:00.000Z')
const cleanups = []

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()()
})

function authWithClock() {
  let time = startTime
  const verifyPairing = createPairingVerifier(value)
  return {
    auth: createOwnerAuth({ verifyPairing, now: () => time }),
    advance: (ms) => { time += ms },
  }
}

function ownerRequest(credential, extra = {}) {
  return { headers: { [OWNER_HEADER.toLowerCase()]: credential, ...extra } }
}

async function startBridge({ builtViewer = true, ...options } = {}) {
  const root = makeTempDir('mr-owner-auth-')
  cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const dist = join(root, 'dist')
  mkdirSync(dist)
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Room</title>')
  const bridge = createBridge({
    port: 0,
    projectRoot: root,
    runsFolder: join(root, 'runs'),
    env: {},
    staticDir: builtViewer ? dist : undefined,
    ...options,
  })
  cleanups.push(() => bridge.stop())
  const { url } = await bridge.start()
  return { url, bridge }
}

function postPair(url, supplied, origin = url) {
  return fetch(`${url}/api/owner/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify({ value: supplied }),
  })
}

async function status(url, headers) {
  const response = await fetch(`${url}/api/owner/status`, { headers })
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  return response.json()
}

describe('owner credentials', () => {
  it('compares pairing values exactly and resolves only a valid owner header', () => {
    const { auth } = authWithClock()
    expect(auth.pair(wrong)).toEqual({ status: 401, body: { error: 'Pairing failed.' } })
    expect(auth.pair('x'.repeat(15)).status).toBe(401)
    expect(auth.pair('x'.repeat(257)).status).toBe(401)
    expect(createPairingVerifier('')).toBeUndefined()

    const answer = auth.pair(value)
    expect(answer.status).toBe(200)
    const { credential } = answer.body
    expect(auth.resolveOwner(ownerRequest(credential))).toBe('owner')
    expect(auth.resolveOwner(ownerRequest('a'.repeat(43)))).toBeUndefined()
    expect(auth.resolveOwner(ownerRequest(`${credential}, ${credential}`))).toBeUndefined()
    expect(auth.resolveOwner(ownerRequest(credential, { 'x-machineroom-lane': 'lane' }))).toBeUndefined()
    expect(auth.resolveOwner({ headers: {} })).toBeUndefined()
  })

  it('expires a credential at 12 hours on the injected clock', () => {
    const twelveHours = 12 * 60 * 60 * 1000
    const { auth, advance } = authWithClock()
    const { credential, expiresAt } = auth.pair(value).body
    expect(expiresAt).toBe(new Date(startTime + twelveHours).toISOString())
    advance(twelveHours - 1)
    expect(auth.resolveOwner(ownerRequest(credential))).toBe('owner')
    advance(1)
    expect(auth.resolveOwner(ownerRequest(credential))).toBeUndefined()
  })

  it('keeps the most recent eight credentials', () => {
    const { auth } = authWithClock()
    const credentials = Array.from({ length: 9 }, () => auth.pair(value).body.credential)
    expect(new Set(credentials).size).toBe(9)
    expect(auth.resolveOwner(ownerRequest(credentials[0]))).toBeUndefined()
    for (const credential of credentials.slice(1)) {
      expect(auth.resolveOwner(ownerRequest(credential))).toBe('owner')
    }
  })

  it('limits pairing attempts across values and opens the window on the clock', () => {
    const { auth, advance } = authWithClock()
    for (let count = 0; count < 10; count += 1) expect(auth.pair(wrong).status).toBe(401)
    advance(59999)
    expect(auth.pair(value).status).toBe(429)
    advance(1)
    expect(auth.pair(value).status).toBe(200)
  })

  it('revokes all credentials on bridge stop and isolates bridges', async () => {
    const verifyPairing = createPairingVerifier(value)
    const room = await startBridge({ verifyPairing })
    const other = await startBridge({ verifyPairing })
    const a = await (await postPair(room.url, value)).json()
    const b = await (await postPair(room.url, value)).json()
    const c = await (await postPair(other.url, value)).json()
    expect(room.bridge.resolveOwner(ownerRequest(a.credential))).toBe('owner')
    expect(room.bridge.resolveOwner(ownerRequest(b.credential))).toBe('owner')
    expect(other.bridge.resolveOwner(ownerRequest(a.credential))).toBeUndefined()
    await room.bridge.stop()
    expect(room.bridge.resolveOwner(ownerRequest(a.credential))).toBeUndefined()
    expect(room.bridge.resolveOwner(ownerRequest(b.credential))).toBeUndefined()
    expect(other.bridge.resolveOwner(ownerRequest(c.credential))).toBe('owner')
  })
})

describe('owner pairing routes', () => {
  it('serves status and the exchange without caching or leaking pairing material', async () => {
    const { url } = await startBridge({ verifyPairing: createPairingVerifier(value), heartbeatMs: 25 })
    expect(await status(url)).toEqual({ pairing: true })

    const failed = await postPair(url, wrong)
    expect(failed.status).toBe(401)
    expect(failed.headers.get('cache-control')).toBe('no-store')
    expect(await failed.json()).toEqual({ error: 'Pairing failed.' })

    const paired = await postPair(url, value)
    expect(paired.status).toBe(200)
    expect(paired.headers.get('cache-control')).toBe('no-store')
    const answer = await paired.json()
    expect(Object.keys(answer).sort()).toEqual(['credential', 'expiresAt'])
    expect(await status(url, { [OWNER_HEADER]: answer.credential })).toEqual({ pairing: true })
    expect(await status(url, { [OWNER_HEADER]: 'wrong' })).toEqual({ pairing: true })

    for (const path of ['/api/health', '/']) {
      const response = await fetch(`${url}${path}`)
      expect(response.status).toBe(200)
      const body = await response.text()
      expect(body.includes(value) || body.includes(answer.credential)).toBe(false)
    }

    const events = await fetch(`${url}/events?history=1`)
    const reader = events.body.getReader()
    try {
      const { value: chunk } = await reader.read()
      const text = new TextDecoder().decode(chunk)
      expect(text).toContain(': keepalive')
      expect(text.includes(value) || text.includes(answer.credential)).toBe(false)
    } finally {
      await reader.cancel()
    }
  })

  it('answers that pairing is off when there is no verifier or no built viewer', async () => {
    const room = await startBridge()
    const dev = await startBridge({ builtViewer: false, verifyPairing: createPairingVerifier(value) })
    for (const { url } of [room, dev]) {
      expect(await status(url)).toEqual({ pairing: false })
      const response = await postPair(url, value)
      expect(response.status).toBe(409)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.json()).toEqual({ error: 'Pairing is off for this room.' })
    }
  })

  it('requires the viewer origin and limits the CORS owner header to that origin', async () => {
    const named = 'http://127.0.0.1:4567'
    const vite = 'http://localhost:5173'
    const { url } = await startBridge({
      verifyPairing: createPairingVerifier(value),
      env: { MACHINEROOM_ORIGINS: [named, vite].join(',') },
    })
    const alias = url.replace('127.0.0.1', 'localhost')
    for (const origin of ['https://example.invalid', named, vite, alias, '']) {
      const response = await postPair(url, value, origin)
      expect(response.status).toBe(403)
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
    const refusedHost = await new Promise((resolve, reject) => {
      const req = request(`${url}/api/owner/pair`, {
        method: 'POST', headers: { Host: 'example.invalid', Origin: url },
      }, (response) => {
        response.resume()
        response.once('end', () => resolve(response))
      })
      req.once('error', reject)
      req.end()
    })
    expect(refusedHost.statusCode).toBe(403)
    expect(refusedHost.headers['cache-control']).toBe('no-store')

    for (const origin of [url, named, vite, alias]) {
      const response = await fetch(`${url}/api/owner/pair`, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': OWNER_HEADER,
        },
      })
      expect(response.status).toBe(204)
      expect(response.headers.get('access-control-allow-headers').includes(OWNER_HEADER)).toBe(origin === url)
    }
  })

  it('limits the request body and returns uncached responses when pairing is throttled', async () => {
    const { url } = await startBridge({ verifyPairing: createPairingVerifier(value), now: () => startTime })
    const oversized = await postPair(url, 'x'.repeat(4096))
    expect(oversized.status).toBe(413)
    expect(oversized.headers.get('cache-control')).toBe('no-store')
    for (let count = 0; count < 10; count += 1) {
      expect((await postPair(url, wrong)).status).toBe(401)
    }
    const response = await postPair(url, value)
    expect(response.status).toBe(429)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})
