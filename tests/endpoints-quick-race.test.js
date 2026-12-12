import { fakeOwnerHeaders, fakeResolveOwner } from './helpers/owner.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEndpointsApi, readEndpoints, saveEndpoints } from '../server/endpoints.js'
import * as family from '../server/family.js'
import { readSearchChoice, writeSearchChoice } from '../server/search.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

const folders = []
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  folders.splice(0).forEach(removeTempDir)
})

const request = { method: 'POST', headers: fakeOwnerHeaders }
const quickUrl = new URL('http://localhost/api/endpoints/quick')
const endpointUrl = new URL('http://localhost/api/endpoints')
const busyAnswer = { status: 503, body: { error: 'The key store is busy. Try again.' } }

async function failQuickSave({ beforeFailure = () => {} } = {}) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const runsFolder = makeTempDir('quick-rollback-retry-')
  folders.push(runsFolder)
  const key = ['failed', 'setup', 'value'].join('-')
  saveEndpoints(runsFolder, [])
  const file = join(runsFolder, 'endpoints.json')
  const original = join(runsFolder, 'saved-endpoints.json')
  const actualWrite = family.writeFileAtomic
  const spy = vi.spyOn(family, 'writeFileAtomic').mockImplementation((path, ...args) => {
    if (path === file) {
      renameSync(file, original)
      mkdirSync(file)
      beforeFailure(runsFolder, key)
      throw new Error('save failed')
    }
    return actualWrite(path, ...args)
  })
  const answers = []
  const api = createEndpointsApi({
    resolveOwner: fakeResolveOwner,
    runsFolder,
    sendJson: (_req, _res, status, body) => answers.push({ status, body }),
    readJsonBody: async () => ({ provider: 'OpenRouter', key, confirmed: true }),
  })
  try {
    await api.handle(request, {}, quickUrl)
  } finally {
    spy.mockRestore()
  }
  return {
    runsFolder, key, answers,
    restoreEndpoints() {
      rmdirSync(file)
      renameSync(original, file)
    },
  }
}

describe('quick connect during endpoint edits', () => {
  it.each(['added', 'changed', 'deleted'])('keeps an endpoint %s while models load', async (change) => {
    const runsFolder = makeTempDir('quick-race-')
    folders.push(runsFolder)
    let release
    let started
    const fetching = new Promise((resolve) => { started = resolve })
    const response = new Promise((resolve) => { release = resolve })
    const answers = []
    let body = { provider: 'OpenRouter', key: 'canary', confirmed: true }
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder,
      readJsonBody: async () => body,
      sendJson: (_req, _res, status, data) => answers.push({ status, data }),
      fetchImpl: () => { started(); return response },
    })
    const request = { method: 'POST', headers: fakeOwnerHeaders }
    const quick = api.handle(request, {}, new URL('http://localhost/api/endpoints/quick'))
    await fetching
    const original = readEndpoints(runsFolder)[0]
    if (change === 'added') {
      body = { name: 'Second', provider: 'Custom', baseUrl: 'http://localhost:1234/v1', keyName: '', models: [], confirmed: true }
      await api.handle(request, {}, new URL('http://localhost/api/endpoints'))
    } else if (change === 'changed') {
      saveEndpoints(runsFolder, [{ ...original, provider: 'Custom', baseUrl: 'http://localhost:1234/v1' }])
    } else {
      saveEndpoints(runsFolder, [])
    }
    release({ ok: true, json: async () => ({ data: [{ id: 'new-model' }] }) })
    await quick
    const saved = readEndpoints(runsFolder)
    if (change === 'added') {
      expect(saved.map((entry) => entry.name)).toEqual(['OpenRouter', 'Second'])
      expect(saved[0].models).toEqual(['new-model'])
      expect(answers.at(-1).status).toBe(200)
    } else {
      expect(saved).toEqual(change === 'changed' ? [{ ...original, provider: 'Custom', baseUrl: 'http://localhost:1234/v1' }] : [])
      expect(answers.at(-1)).toEqual({ status: 409, data: { error: 'The endpoint was deleted or its connection settings changed while models were loading. No models were saved.' } })
    }
  })
})

describe('Quick setup rollback with another writer', () => {
  it('holds the runs-folder lock through the rollback check and write', async () => {
    const runsFolder = makeTempDir('quick-rollback-lock-')
    folders.push(runsFolder)
    const key = ['failed', 'setup', 'value'].join('-')
    const actualWrite = family.writeFileAtomic
    vi.spyOn(family, 'writeFileAtomic').mockImplementation((file, ...args) => {
      if (file.endsWith('endpoints.json')) throw new Error('save failed')
      return actualWrite(file, ...args)
    })
    const actualSave = family.saveKeys
    let child
    vi.spyOn(family, 'saveKeys').mockImplementation((folder, keys, options) => {
      if (!Object.hasOwn(keys, 'OpenRouter')) {
        child = spawnSync(process.execPath, ['--input-type=module', '-e', `
          import { createEndpointsApi } from './server/endpoints.js'
          import { writeKey } from './server/family.js'
          import { createSearchApi } from './server/search.js'
          import { fakeOwnerHeaders, fakeResolveOwner } from './tests/helpers/owner.js'
          const runsFolder = process.argv[1]
          const request = { method: 'POST', headers: fakeOwnerHeaders }
          const answers = []
          const sendJson = (_req, _res, status, body) => answers.push({ status, body })
          const endpoints = createEndpointsApi({ resolveOwner: fakeResolveOwner, runsFolder, sendJson, readJsonBody: async () => ({
            name: 'Other', provider: 'Custom', baseUrl: 'https://other.example/v1', keyName: 'OpenRouter', models: [], confirmed: true,
          }) })
          const search = createSearchApi({ resolveOwner: fakeResolveOwner, runsFolder, sendJson, readJsonBody: async () => ({
            provider: 'tavily', keyName: 'OpenRouter', confirmed: true,
          }) })
          await endpoints.handle(request, {}, new URL('http://localhost/api/endpoints'))
          await search.handle(request, {}, new URL('http://localhost/api/search-provider'))
          try {
            writeKey(runsFolder, 'OpenRouter', ['other', 'writer', 'value'].join('-'))
            answers.push('written')
          } catch (error) {
            answers.push(error.code)
          }
          process.stdout.write(JSON.stringify(answers))
        `, runsFolder], { encoding: 'utf8', timeout: 15000 })
      }
      return actualSave(folder, keys, options)
    })
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key, confirmed: true }),
    })
    await api.handle(request, {}, quickUrl)
    expect(child?.status).toBe(0)
    expect(JSON.parse(child.stdout)).toEqual([busyAnswer, busyAnswer, 'EBUSY'])
    expect(answers).toEqual([{ status: 500, body: { error: 'The endpoint could not be saved.' } }])
    expect(readEndpoints(runsFolder)).toEqual([])
    expect(readSearchChoice(runsFolder).provider).toBe('')
    expect(family.readKeys(runsFolder)).toEqual({})
    family.writeKey(runsFolder, 'OpenRouter', key)
    expect(family.readKeys(runsFolder).OpenRouter).toBe(key)
  }, 20000)

  it.each(['endpoint', 'model list'])('reports what saved when the store is busy during the %s write', async (phase) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const runsFolder = makeTempDir('quick-save-busy-')
    folders.push(runsFolder)
    const key = ['quick', 'value'].join('-')
    const answers = []
    const actualLock = family.withCredentialStoreLock
    let busy = phase === 'endpoint'
    vi.spyOn(family, 'withCredentialStoreLock').mockImplementation((...args) => {
      if (busy) throw Object.assign(new Error('Busy'), { code: 'EBUSY' })
      return actualLock(...args)
    })
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key, confirmed: true }),
      fetchImpl: async () => {
        busy = true
        return { ok: true, json: async () => ({ data: [{ id: 'new-model' }] }) }
      },
    })

    await api.handle(request, {}, quickUrl)
    if (phase === 'endpoint') {
      expect(answers).toEqual([busyAnswer])
      expect(readEndpoints(runsFolder)).toEqual([])
      expect(family.readKeys(runsFolder)).toEqual({})
    } else {
      const [saved] = readEndpoints(runsFolder)
      expect(saved.models).toEqual([])
      expect(family.readKeys(runsFolder)[saved.keyName]).toBe(key)
      expect(answers).toEqual([{
        status: 200,
        body: {
          endpoint: { name: saved.name, provider: saved.provider, baseUrl: saved.baseUrl, keyName: saved.keyName, models: 0 },
          error: 'The endpoint was saved, but the model list was not saved.',
        },
      }])
    }
  })

  it.each(['unused', 'endpoint', 'search', 'rewritten by writeKey', 'rewritten by saveKeys', 'value changed'])('rechecks a deferred slot after it was left %s', async (use) => {
    const { runsFolder, key, answers, restoreEndpoints } = await failQuickSave()
    expect(answers).toEqual([{ status: 500, body: { error: 'The endpoint could not be saved. The new key slot was left in place for a cleanup retry.' } }])
    expect(family.readKeys(runsFolder).OpenRouter).toBe(key)
    await vi.advanceTimersByTimeAsync(250)
    expect(family.readKeys(runsFolder).OpenRouter).toBe(key)
    restoreEndpoints()
    const otherKey = ['other', 'slot', 'value'].join('-')
    family.writeKey(runsFolder, 'Other', otherKey)
    if (use === 'endpoint') {
      const second = createEndpointsApi({
        resolveOwner: fakeResolveOwner,
        runsFolder,
        sendJson: (_req, _res, status) => expect(status).toBe(200),
        readJsonBody: async () => ({
          name: 'Other', provider: 'Custom', baseUrl: 'https://other.example/v1', keyName: 'OpenRouter', models: [], confirmed: true,
        }),
      })
      await second.handle(request, {}, endpointUrl)
    }
    if (use === 'search') writeSearchChoice(runsFolder, { provider: 'tavily', keyName: 'OpenRouter' })
    if (use === 'rewritten by writeKey') family.writeKey(runsFolder, 'OpenRouter', key)
    if (use === 'rewritten by saveKeys') family.saveKeys(runsFolder, family.readKeys(runsFolder))
    if (use === 'value changed') {
      const file = join(runsFolder, 'keys.json')
      const keys = JSON.parse(readFileSync(file, 'utf8'))
      keys.OpenRouter = otherKey
      writeFileSync(file, JSON.stringify(keys))
    }
    await vi.advanceTimersByTimeAsync(500)
    const keys = family.readKeys(runsFolder)
    expect(keys.Other).toBe(otherKey)
    expect(keys.OpenRouter).toBe(use === 'unused' ? undefined : use === 'value changed' ? otherKey : key)
    expect(vi.getTimerCount()).toBe(0)
    expect(existsSync(join(runsFolder, '.credential-store.lock'))).toBe(false)
  })

  it('keeps a deferred slot rewritten with the same value by an older bridge', async () => {
    const { runsFolder, key, restoreEndpoints } = await failQuickSave()
    expect(vi.getTimerCount()).toBe(1)
    restoreEndpoints()
    const file = join(runsFolder, 'keys.json')
    family.withCredentialStoreLock(runsFolder, (assertHeld) => {
      family.writeFileAtomic(file, readFileSync(file), { assertHeld })
    })

    await vi.advanceTimersToNextTimerAsync()
    expect(family.readKeys(runsFolder).OpenRouter).toBe(key)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['unreadable', 'missing'])('checks a deferred slot when the marks file is %s', async (state) => {
    const { runsFolder, key, restoreEndpoints } = await failQuickSave()
    expect(vi.getTimerCount()).toBe(1)
    restoreEndpoints()
    const marks = join(runsFolder, '.keys-marks.json')
    const backup = join(runsFolder, 'saved-marks.json')
    renameSync(marks, backup)
    if (state === 'unreadable') mkdirSync(marks)

    await vi.advanceTimersToNextTimerAsync()
    expect(family.readKeys(runsFolder).OpenRouter).toBe(key)
    expect(vi.getTimerCount()).toBe(state === 'unreadable' ? 1 : 0)

    if (state === 'unreadable') {
      rmdirSync(marks)
      renameSync(backup, marks)
      await vi.advanceTimersToNextTimerAsync()
      expect(family.readKeys(runsFolder).OpenRouter).toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
    }
  })

  it('stops deferred cleanup after at most ten retries when the endpoint store stays unreadable', async () => {
    const { runsFolder, key, answers } = await failQuickSave()
    expect(answers[0].body.error).toContain('cleanup retry')
    const lock = vi.spyOn(family, 'withCredentialStoreLock')
    expect(vi.getTimerCount()).toBe(1)
    for (let attempt = 0; attempt < 10 && vi.getTimerCount(); attempt++) {
      await vi.advanceTimersToNextTimerAsync()
    }
    expect(lock.mock.calls.length).toBeGreaterThan(0)
    expect(lock.mock.calls.length).toBeLessThanOrEqual(10)
    expect(vi.getTimerCount()).toBe(0)
    expect(family.readKeys(runsFolder).OpenRouter).toBe(key)
  })

  it('does not schedule cleanup when the slot has lost its write mark', async () => {
    const { runsFolder, key, answers } = await failQuickSave({
      beforeFailure(folder) {
        writeFileSync(join(folder, '.keys-marks.json'), '{}')
      },
    })
    expect(answers).toEqual([{ status: 500, body: { error: 'The endpoint could not be saved. The new key slot was left in place.' } }])
    expect(vi.getTimerCount()).toBe(0)
    expect(family.readKeys(runsFolder).OpenRouter).toBe(key)
  })

  it('keeps keys.json a plain name to value map and holds no value in the marks', () => {
    const runsFolder = makeTempDir('quick-marks-format-')
    folders.push(runsFolder)
    const key = ['plain', 'format', 'value'].join('-')
    family.writeKey(runsFolder, 'OpenRouter', key)
    expect(JSON.parse(readFileSync(join(runsFolder, 'keys.json'), 'utf8'))).toEqual({ OpenRouter: key })
    const marks = readFileSync(join(runsFolder, '.keys-marks.json'), 'utf8')
    expect(Object.keys(JSON.parse(marks))).toEqual(['OpenRouter'])
    expect(marks).not.toContain(key)
  })

  it('does not overwrite a default slot the key writer already filled', async () => {
    const runsFolder = makeTempDir('quick-slot-occupied-')
    folders.push(runsFolder)
    const key = ['quick', 'setup', 'value'].join('-')
    const otherKey = ['other', 'writer', 'value'].join('-')
    family.writeKey(runsFolder, 'OpenRouter', otherKey)
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key, confirmed: true }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: [] }) }),
    })
    await api.handle(request, {}, quickUrl)
    expect(answers).toMatchObject([{ status: 200, body: { endpoint: { keyName: 'OpenRouter2' } } }])
    expect(family.readKeys(runsFolder)).toEqual({ OpenRouter: otherKey, OpenRouter2: key })
  })
})
