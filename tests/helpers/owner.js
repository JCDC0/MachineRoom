import { fileURLToPath } from 'node:url'
import { createPairingVerifier, OWNER_HEADER } from '../../server/owner-auth.js'

const pairingValue = ['test', 'room', 'owner', 'pairing'].join('-')
const header = OWNER_HEADER.toLowerCase()

export const ownerPairing = {
  staticDir: fileURLToPath(new URL('../../public/fixtures/', import.meta.url)),
  verifyPairing: createPairingVerifier(pairingValue),
}

export const ownerRefusal = { error: 'Unlock the room to do this.', owner: true }

export async function pairOwner(url, value = pairingValue) {
  const origin = new URL(url).origin
  const response = await fetch(`${origin}/api/owner/pair`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ value }),
  })
  if (!response.ok) throw new Error(`Test pairing failed with status ${response.status}.`)
  const { credential } = await response.json()
  return { [header]: credential }
}

export const fakeOwnerHeaders = { [header]: ['fake', 'owner', 'test'].join('-') }

export function fakeResolveOwner(req) {
  return req.headers?.[header] === fakeOwnerHeaders[header] ? 'owner' : undefined
}

export const ownerOffRefusal = {
  error: 'Owner controls are off for this room. Start it from a terminal with machineroom and enter a pairing value.',
  owner: true,
}

const paired = new Map()

export function ownerHeadersFor(url) {
  const origin = new URL(url).origin
  if (!paired.has(origin)) paired.set(origin, pairOwner(origin))
  return paired.get(origin)
}
