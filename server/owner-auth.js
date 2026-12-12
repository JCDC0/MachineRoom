import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const CREDENTIAL_LIFETIME_MS = 12 * 60 * 60 * 1000
const CREDENTIAL_LIMIT = 8
const PAIR_ATTEMPT_LIMIT = 10
const PAIR_WINDOW_MS = 60 * 1000
const PAIRING_OFF = { status: 409, body: { error: 'Pairing is off for this room.' } }
const PAIRING_FAILED = { status: 401, body: { error: 'Pairing failed.' } }

export const OWNER_HEADER = 'X-MachineRoom-Owner'
export const PAIRING_VALUE_MIN = 16
export const PAIRING_VALUE_MAX = 256

export function isOwnerRequest(req, resolveOwner) {
  return resolveOwner?.(req) === 'owner'
}

export function actorHeaders(req) {
  const headers = req.headers ?? {}
  const token = headers['x-machineroom-orchestrator']
  const ticket = headers['x-machineroom-lane']
  if (headers[OWNER_HEADER.toLowerCase()] !== undefined || (token !== undefined && ticket !== undefined)) return {}
  const single = (value) => typeof value === 'string' && !value.includes(',') ? value.trim() : ''
  return { token: single(token), ticket: single(ticket) }
}

export const BYPASS_PROBLEM = 'Only the owner can start a lane in Bypass.'

export function sendOwnerRequired(sendJson, req, res) {
  const error = req.pairingEnabled === false
    ? 'Owner controls are off for this room. Start it from a terminal with machineroom and enter a pairing value.'
    : 'Unlock the room to do this.'
  sendJson(req, res, 401, { error, owner: true })
  return true
}

function validPairingValue(value) {
  if (typeof value !== 'string' || value.length > PAIRING_VALUE_MAX * 2) return false
  const length = [...value].length
  return length >= PAIRING_VALUE_MIN && length <= PAIRING_VALUE_MAX
}

export function createPairingVerifier(value) {
  if (!validPairingValue(value)) return undefined
  const salt = randomBytes(32)
  const digest = (text) => createHmac('sha256', salt).update(text, 'utf16le').digest()
  const expected = digest(value)
  return (candidate) => timingSafeEqual(expected, digest(candidate))
}

function credentialDigest(credential) {
  return createHash('sha256').update(credential).digest()
}

export function createOwnerAuth({ verifyPairing, now = Date.now } = {}) {
  let attempts = []
  let credentials = []

  function pairingEnabled() {
    return typeof verifyPairing === 'function'
  }

  function pair(value) {
    if (!pairingEnabled()) return PAIRING_OFF
    const at = now()
    attempts = attempts.filter((attempt) => at - attempt < PAIR_WINDOW_MS)
    if (attempts.length >= PAIR_ATTEMPT_LIMIT) {
      return { status: 429, body: { error: 'Too many pairing attempts.' } }
    }
    attempts.push(at)
    if (!validPairingValue(value) || !verifyPairing(value)) return PAIRING_FAILED

    const credential = randomBytes(32).toString('base64url')
    const expires = at + CREDENTIAL_LIFETIME_MS
    credentials = credentials.filter((entry) => at < entry.expires)
    if (credentials.length >= CREDENTIAL_LIMIT) credentials.shift()
    credentials.push({ digest: credentialDigest(credential), expires })
    return { status: 200, body: { credential, expiresAt: new Date(expires).toISOString() } }
  }

  function resolveOwner(req) {
    const headers = req.headers
    const credential = headers[OWNER_HEADER.toLowerCase()]
    if (typeof credential !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(credential)) return undefined
    if (headers['x-machineroom-orchestrator'] !== undefined || headers['x-machineroom-lane'] !== undefined) return undefined

    const at = now()
    const digest = credentialDigest(credential)
    credentials = credentials.filter((entry) => at < entry.expires)
    let owner
    for (const entry of credentials) {
      if (timingSafeEqual(entry.digest, digest)) owner = 'owner'
    }
    return owner
  }

  function stop() {
    verifyPairing = undefined
    credentials = []
    attempts = []
  }

  return { pairingEnabled, pair, resolveOwner, stop }
}
