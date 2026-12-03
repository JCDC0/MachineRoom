import { mkdirSync, mkdtempSync, utimesSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { keyFromFile, writeKey } from '../server/family.js'

const lockOf = (folder) => join(folder, '.credential-store.lock')

it('clears a credential lock left by a process that died mid-write', () => {
  const folder = mkdtempSync(join(tmpdir(), 'mr-lock-'))
  mkdirSync(lockOf(folder))
  const old = new Date(Date.now() - 60000)
  utimesSync(lockOf(folder), old, old)
  writeKey(folder, 'demo', ['val', 'ue'].join(''))
  expect(keyFromFile(folder, 'demo')).toBe('value')
  expect(existsSync(lockOf(folder))).toBe(false)
})

it('waits for a live credential lock, then refuses plainly', () => {
  const folder = mkdtempSync(join(tmpdir(), 'mr-lock-'))
  mkdirSync(lockOf(folder))
  const started = Date.now()
  expect(() => writeKey(folder, 'demo', 'x')).toThrow('The key store is busy. Try again.')
  expect(Date.now() - started).toBeGreaterThanOrEqual(1900)
  expect(keyFromFile(folder, 'demo')).toBe('')
})
