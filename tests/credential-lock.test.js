import { fakeOwnerHeaders, fakeResolveOwner } from './helpers/owner.js'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createEndpointsApi, readEndpoints, saveEndpoints } from '../server/endpoints.js'
import { CREDENTIAL_LOCK_ORPHAN_MS, CREDENTIAL_LOCK_STALE_MS, CREDENTIAL_LOCK_WAIT_MS, keyFromFile, withCredentialStoreLock, writeKey } from '../server/family.js'
import { readSearchChoice, writeSearchChoice } from '../server/search.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    mkdirSync: vi.fn(actual.mkdirSync),
    readFileSync: vi.fn(actual.readFileSync),
    readdirSync: vi.fn(actual.readdirSync),
    renameSync: vi.fn(actual.renameSync),
    statSync: vi.fn(actual.statSync),
    rmdirSync: vi.fn(actual.rmdirSync),
    writeFileSync: vi.fn(actual.writeFileSync),
  }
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

function putOwner(lock, pid, startedAt = Date.now(), token = randomUUID()) {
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

function afterOwnerAged(update) {
  const time = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + CREDENTIAL_LOCK_ORPHAN_MS + 1000)
  try {
    update()
  } finally {
    time.mockRestore()
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  fs.mkdirSync.mockReset()
  fs.readFileSync.mockReset()
  fs.readdirSync.mockReset()
  fs.renameSync.mockReset()
  fs.statSync.mockReset()
  fs.rmdirSync.mockReset()
  fs.writeFileSync.mockReset()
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

it('recovers two dead owner records', () => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  const first = putOwner(lock, deadPid)
  const token = randomUUID()
  const second = join(lock, token)
  fs.writeFileSync(second, JSON.stringify({ token, pid: deadPid, startedAt: Date.now() }))
  reportDeadProcess()
  writeKey(folder, 'demo', value)
  expect(keyFromFile(folder, 'demo')).toBe(value)
  expect(fs.existsSync(first)).toBe(false)
  expect(fs.existsSync(second)).toBe(false)
})

it('keeps both records when one owner is live', () => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  const first = putOwner(lock, deadPid)
  const token = randomUUID()
  const second = join(lock, token)
  fs.writeFileSync(second, JSON.stringify({ token, pid: process.pid, startedAt: Date.now() }))
  reportDeadProcess()
  expect(() => writeKey(folder, 'demo', value)).toThrow(busy)
  expect(process.kill).toHaveBeenCalledWith(process.pid, 0)
  expect(fs.existsSync(first)).toBe(true)
  expect(fs.existsSync(second)).toBe(true)
})

it('releases its own record when another owner appears during publication', () => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  const write = fs.writeFileSync.getMockImplementation()
  let other
  fs.writeFileSync.mockImplementation((path, ...args) => {
    write(path, ...args)
    if (dirname(path) === lock && !other) {
      const token = randomUUID()
      other = join(lock, token)
      write(other, JSON.stringify({ token, pid: process.pid, startedAt: Date.now() }))
    }
  })
  expect(() => writeKey(folder, 'demo', value)).toThrow(busy)
  expect(fs.readdirSync(lock)).toEqual([other.slice(lock.length + 1)])
})

it('sweeps the runs folder once across many saves', async () => {
  vi.resetModules()
  const { writeKey: freshWriteKey } = await import('../server/family.js')
  const folder = tempFolder()
  for (let i = 0; i < 4; i++) freshWriteKey(folder, 'demo', value)
  expect(fs.readdirSync.mock.calls.filter(([path]) => path === folder)).toHaveLength(1)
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

it('refuses to save a key after another writer takes over the aged lock', () => {
  const folder = tempFolder()
  const file = join(folder, 'keys.json')
  const replacement = ['replacement', 'value'].join('-')
  writeKey(folder, 'demo', value)
  const read = fs.readFileSync.getMockImplementation()
  fs.readFileSync.mockImplementation((path, ...args) => {
    const saved = read(path, ...args)
    if (path === file) {
      fs.readFileSync.mockReset()
      afterOwnerAged(() => writeKey(folder, 'demo', replacement))
    }
    return saved
  })

  expect(() => writeKey(folder, 'demo', ['displaced', 'value'].join('-'))).toThrow(busy)
  expect(keyFromFile(folder, 'demo')).toBe(replacement)
  expect(fs.readdirSync(folder).sort()).toEqual(['.keys-marks.json', 'keys.json'])
})

it('checks ownership again between writing key marks and keys', () => {
  const folder = tempFolder()
  const marks = join(folder, '.keys-marks.json')
  const replacement = ['replacement', 'value'].join('-')
  const rename = fs.renameSync.getMockImplementation()
  fs.renameSync.mockImplementation((from, to) => {
    rename(from, to)
    if (to === marks) {
      fs.renameSync.mockReset()
      afterOwnerAged(() => writeKey(folder, 'demo', replacement))
    }
  })

  expect(() => writeKey(folder, 'demo', value)).toThrow(busy)
  expect(keyFromFile(folder, 'demo')).toBe(replacement)
})

it('refuses to publish an endpoint when the lock changes after staging the write', async () => {
  const folder = tempFolder()
  const endpoint = { name: 'Demo', provider: 'Custom', baseUrl: 'https://example.com/v1', keyName: 'demo', models: [] }
  const replacement = { ...endpoint, baseUrl: 'https://example.org/v1', approvedOrigin: 'https://example.org' }
  const sendJson = vi.fn()
  const api = createEndpointsApi({
    resolveOwner: fakeResolveOwner,
    runsFolder: folder,
    sendJson,
    readJsonBody: async () => ({ ...endpoint, confirmed: true }),
  })
  const filePrefix = `${join(folder, 'endpoints.json')}.`
  const write = fs.writeFileSync.getMockImplementation()
  fs.writeFileSync.mockImplementation((path, ...args) => {
    write(path, ...args)
    if (path.startsWith(filePrefix)) {
      fs.writeFileSync.mockReset()
      afterOwnerAged(() => withCredentialStoreLock(folder, (assertHeld) => saveEndpoints(folder, [replacement], { assertHeld })))
    }
  })

  const req = { method: 'POST', headers: fakeOwnerHeaders }
  const res = {}
  await api.handle(req, res, { pathname: '/api/endpoints' })
  expect(sendJson).toHaveBeenCalledExactlyOnceWith(req, res, 503, { error: 'The key store is busy. Try again.' })
  expect(readEndpoints(folder)).toEqual([expect.objectContaining(replacement)])
  expect(fs.readdirSync(folder)).toEqual(['endpoints.json'])
})

it('keeps the empty lock a legacy bridge creates during acquisition', () => {
  const folder = tempFolder()
  const lock = lockOf(folder)
  const mkdir = fs.mkdirSync.getMockImplementation()
  const rename = fs.renameSync.getMockImplementation()
  let legacyStarted = false
  function startLegacy() {
    if (legacyStarted) return
    mkdir(lock)
    legacyStarted = true
  }
  fs.mkdirSync.mockImplementation((path, ...args) => {
    if (path === lock) startLegacy()
    return mkdir(path, ...args)
  })
  fs.renameSync.mockImplementation((from, to) => {
    if (to === lock) {
      startLegacy()
      /* Model POSIX rename replacing an empty directory on Windows too. */
      fs.rmdirSync(lock)
    }
    return rename(from, to)
  })

  expect(() => writeKey(folder, 'demo', value)).toThrow(busy)
  expect(legacyStarted).toBe(true)
  expect(fs.readdirSync(lock)).toEqual([])
  expect(keyFromFile(folder, 'demo')).toBe('')
})

it.each(['dead', 'old', 'empty'])('removes %s staging left by an older writer', async (kind) => {
  vi.resetModules()
  const { writeKey: freshWriteKey } = await import('../server/family.js')
  const folder = tempFolder()
  const token = randomUUID()
  const staging = `${lockOf(folder)}.${token}`
  if (kind === 'empty') {
    fs.mkdirSync(staging)
    fs.utimesSync(staging, old(), old())
  } else {
    putOwner(staging, kind === 'dead' ? deadPid : process.pid, kind === 'dead' ? Date.now() : +old(), token)
  }
  reportDeadProcess()
  const liveToken = randomUUID()
  const live = putOwner(`${lockOf(folder)}.${liveToken}`, process.pid, Date.now(), liveToken)

  freshWriteKey(folder, 'demo', value)
  expect(fs.existsSync(staging)).toBe(false)
  expect(fs.existsSync(live)).toBe(true)
})

it('refuses the search write fallback after another writer takes over', () => {
  const folder = tempFolder()
  const replacement = { provider: 'duckduckgo', url: '', keyName: '' }
  const displaced = { provider: 'tavily', url: '', keyName: 'demo' }
  expect(() => writeSearchChoice(folder, displaced, {
    rename() {
      afterOwnerAged(() => writeSearchChoice(folder, replacement))
      throw Object.assign(new Error('Access denied'), { code: 'EPERM' })
    },
  })).toThrow(busy)
  expect(readSearchChoice(folder)).toEqual(replacement)
  expect(fs.readdirSync(folder)).toEqual(['search.json'])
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
  fs[operation].mockImplementation((path, ...args) => {
    if (path === lock) {
      throw Object.assign(new Error('Access denied'), { code: 'EACCES' })
    }
    return actual(path, ...args)
  })

  let now = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now++)
  const wait = vi.spyOn(Atomics, 'wait').mockImplementation((_array, _index, _value, ms) => {
    now += ms
    return 'timed-out'
  })
  try {
    expect(() => writeKey(folder, 'demo', value)).toThrow(busy)
    expect(now).toBeGreaterThanOrEqual(CREDENTIAL_LOCK_WAIT_MS)
    expect(wait).toHaveBeenCalled()
    expect(new Set(wait.mock.calls.map((args) => args[3]))).toEqual(new Set([25]))
  } finally {
    clock.mockRestore()
    wait.mockRestore()
  }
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
