import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { CREDENTIAL_LOCK_ORPHAN_MS, CREDENTIAL_LOCK_STALE_MS, CREDENTIAL_LOCK_WAIT_MS, keyFromFile, withCredentialStoreLock, writeKey } from '../server/family.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, statSync: vi.fn(actual.statSync), rmdirSync: vi.fn(actual.rmdirSync) }
})

const folders = []
const lockOf = (folder) => join(folder, '.credential-store.lock')
const old = () => new Date(Date.now() - 2 * CREDENTIAL_LOCK_STALE_MS)
const deadPid = 0x7fffffff
const value = ['demo', 'value'].join('-')
const busy = expect.objectContaining({ code: 'EBUSY', message: 'The key store is busy. Try again.' })

function tempFolder() {
  const folder = makeTempDir('credential-lock-')
  folders.push(folder)
  return folder
}

function putOwner(lock, pid, startedAt = Date.now()) {
  const token = randomUUID()
  const record = join(lock, token)
  fs.mkdirSync(lock)
  fs.writeFileSync(record, JSON.stringify({ token, pid, startedAt }))
  return record
}

function reportDeadProcess(onProbe = () => {}) {
  const kill = process.kill
  vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid !== deadPid) return kill(pid, signal)
    onProbe()
    throw Object.assign(new Error('Process is gone'), { code: 'ESRCH' })
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  fs.statSync.mockReset()
  fs.rmdirSync.mockReset()
  folders.splice(0).forEach(removeTempDir)
})

it('clears an old lock without an owner record', () => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  fs.mkdirSync(lock)
  fs.utimesSync(lock, old(), old())
  writeKey(folder, 'demo', value)
  expect(keyFromFile(folder, 'demo')).toBe(value)
  expect(fs.existsSync(lock)).toBe(false)
})

it('recovers a dead owner before the stale age', () => {
  const folder = tempFolder()
  putOwner(lockOf(folder), deadPid)
  reportDeadProcess()
  writeKey(folder, 'demo', value)
  expect(keyFromFile(folder, 'demo')).toBe(value)
  expect(fs.existsSync(lockOf(folder))).toBe(false)
})

it('recovers an unreadable owner record only after the stale age', () => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  const record = putOwner(lock, process.pid)
  fs.writeFileSync(record, '{')
  expect(() => writeKey(folder, 'demo', value)).toThrow(busy)
  fs.utimesSync(record, old(), old())
  writeKey(folder, 'demo', value)
  expect(keyFromFile(folder, 'demo')).toBe(value)
  expect(fs.existsSync(lock)).toBe(false)
})

it('keeps a live owner past the stale age', () => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  const record = putOwner(lock, process.pid, +old())
  fs.utimesSync(lock, old(), old())
  fs.utimesSync(record, old(), old())
  expect(() => writeKey(folder, 'demo', value)).toThrow(busy)
  expect(fs.existsSync(record)).toBe(true)
  expect(keyFromFile(folder, 'demo')).toBe('')
})

it('recovers a lock whose owner pid was reused long after it started', () => {
  const folder = tempFolder()
  const record = putOwner(lockOf(folder), process.pid, Date.now() - CREDENTIAL_LOCK_ORPHAN_MS - 1000)
  writeKey(folder, 'demo', value)
  expect(fs.existsSync(record)).toBe(false)
  expect(keyFromFile(folder, 'demo')).toBe(value)
})

it('keeps a fresh holder when two contenders inspect the same abandoned lock', () => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  const abandoned = putOwner(lock, deadPid, +old())
  fs.utimesSync(lock, old(), old())
  let replacement
  let probes = 0
  reportDeadProcess(() => {
    if (++probes !== 1) return
    withCredentialStoreLock(folder, () => {
      expect(fs.existsSync(abandoned)).toBe(false)
    })
    replacement = putOwner(lock, process.pid)
  })

  expect(() => writeKey(folder, 'demo', value)).toThrow(busy)
  expect(probes).toBe(2)
  expect(fs.existsSync(replacement)).toBe(true)
  expect(keyFromFile(folder, 'demo')).toBe('')
})

it.each(['statSync', 'rmdirSync'])('stops retrying when %s keeps denying access to an old lock', (operation) => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  fs.mkdirSync(lock)
  fs.utimesSync(lock, old(), old())
  const actual = fs[operation].getMockImplementation()
  const started = performance.now()
  fs[operation].mockImplementation((path, ...args) => {
    if (path === lock && performance.now() - started < CREDENTIAL_LOCK_WAIT_MS + 1000) {
      throw Object.assign(new Error('Access denied'), { code: 'EACCES' })
    }
    return actual(path, ...args)
  })

  expect(() => writeKey(folder, 'demo', value)).toThrow(busy)
  const elapsed = performance.now() - started
  expect(elapsed).toBeGreaterThanOrEqual(CREDENTIAL_LOCK_WAIT_MS - 100)
  expect(elapsed).toBeLessThan(CREDENTIAL_LOCK_WAIT_MS + 1000)
  expect(fs.readdirSync(folder)).toEqual(['.credential-store.lock'])
})

it('leaves the replacement lock alone when the first owner releases', () => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  let replacement
  const result = withCredentialStoreLock(folder, () => {
    const [token] = fs.readdirSync(lock)
    const record = join(lock, token)
    const owner = JSON.parse(fs.readFileSync(record, 'utf8'))
    expect(owner).toEqual({ token, pid: process.pid, startedAt: expect.any(Number) })
    fs.unlinkSync(record)
    fs.rmdirSync(lock)
    replacement = putOwner(lock, process.pid)
    return 'saved'
  })
  expect(result).toBe('saved')
  expect(fs.existsSync(replacement)).toBe(true)
})
