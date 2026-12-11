import { fakeOwnerHeaders, fakeResolveOwner, ownerPairing, ownerRefusal, pairOwner } from './helpers/owner.js'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as family from '../server/family.js'
import {
  BASE_URL_PROBLEM,
  DELETE_CONFIRM_PROBLEM,
  ENDPOINT_NOT_FOUND_PROBLEM,
  KEY_REQUIRED_PROBLEM,
  MAX_ENDPOINT_MODELS,
  MAX_ENDPOINTS,
  MODELS_TIMEOUT_MS,
  MODELS_FAILED_PROBLEM,
  NAME_PROBLEM,
  NO_KEY_PROBLEM,
  PROVIDERS,
  PROVIDER_PROBLEM,
  SAVE_CONFIRM_PROBLEM,
  TOO_MANY_PROBLEM,
  cleanEndpoint,
  createEndpointsApi,
  endpointProblem,
  modelDetailsFromAnswer,
  modelIdsFromAnswer,
  readEndpoints,
  saveEndpoints,
} from '../server/endpoints.js'
import { modelsFor } from '../server/models.js'
import { readAllLanes } from '../server/agents-config.js'
import { readKeys, saveKeys } from '../server/family.js'
import { startLaneBridge as startTestLaneBridge } from './helpers/bridge.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()()
  }
})

function startLaneBridge(options = {}) {
  return startTestLaneBridge({ ...options, bridge: ownerPairing })
}

function endpointBody(overrides = {}) {
  return {
    name: 'Work',
    provider: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyName: 'openrouter',
    models: ['alpha'],
    confirmed: true,
    ...overrides,
  }
}

async function post(url, path, body, origin = url) {
  const response = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(origin ? { origin, ...await pairOwner(url) } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null, text }
}

async function get(url, path) {
  const headers = path.endsWith('/models') ? await pairOwner(url) : {}
  const response = await fetch(`${url}${path}`, { headers, signal: AbortSignal.timeout(10000) })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null, text }
}

describe('provider presets', () => {
  it('lists each preset with its base URL', () => {
    expect(PROVIDERS.map((entry) => [entry.name, entry.baseUrl])).toEqual([
      ['OpenRouter', 'https://openrouter.ai/api/v1'],
      ['OpenAI', 'https://api.openai.com/v1'],
      ['DeepSeek', 'https://api.deepseek.com/v1'],
      ['NVIDIA', 'https://integrate.api.nvidia.com/v1'],
      ['Kimi (Moonshot)', 'https://api.moonshot.ai/v1'],
      ['Groq', 'https://api.groq.com/openai/v1'],
      ['Mistral', 'https://api.mistral.ai/v1'],
      ['Together', 'https://api.together.xyz/v1'],
      ['xAI', 'https://api.x.ai/v1'],
      ['Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'],
      ['Ollama', 'http://127.0.0.1:11434/v1'],
      ['LM Studio', 'http://127.0.0.1:1234/v1'],
      ['Custom', ''],
    ])
  })
})

describe('endpoint rules', () => {
  it('accepts a remote https endpoint with a key slot', () => {
    expect(endpointProblem(endpointBody())).toBeNull()
  })

  it('accepts http only on localhost, 127.0.0.1 and [::1]', () => {
    for (const baseUrl of ['http://localhost:8080/v1', 'http://127.0.0.1:11434/v1', 'http://[::1]:1234/v1']) {
      expect(endpointProblem(endpointBody({ provider: 'Custom', baseUrl, keyName: '' }))).toBeNull()
    }
    expect(endpointProblem(endpointBody({ provider: 'Custom', baseUrl: 'http://192.168.1.4/v1', keyName: '' }))).toBe(BASE_URL_PROBLEM)
  })

  it('refuses an address that does not match a preset provider', () => {
    expect(endpointProblem(endpointBody({ provider: 'OpenRouter', baseUrl: 'https://attacker.com/v1' }))).toBe(
      'The OpenRouter preset uses its own address. Pick Custom for another one.',
    )
    expect(endpointProblem(endpointBody({ provider: 'OpenAI', baseUrl: 'https://attacker.com/v1' }))).toBe(
      'The OpenAI preset uses its own address. Pick Custom for another one.',
    )
    expect(endpointProblem(endpointBody({ provider: 'Custom', baseUrl: 'https://attacker.com/v1' }))).toBeNull()
  })

  it('refuses a remote endpoint with no key slot', () => {
    expect(endpointProblem(endpointBody({ keyName: '' }))).toBe(KEY_REQUIRED_PROBLEM)
  })

  it('refuses a name that is empty, too long or holds another character', () => {
    expect(endpointProblem(endpointBody({ name: '   ' }))).toBe(NAME_PROBLEM)
    expect(endpointProblem(endpointBody({ name: 'A'.repeat(41) }))).toBe(NAME_PROBLEM)
    expect(endpointProblem(endpointBody({ name: 'Work/one' }))).toBe(NAME_PROBLEM)
  })

  it('refuses a provider that is not in the list', () => {
    expect(endpointProblem(endpointBody({ provider: 'Elsewhere' }))).toBe(PROVIDER_PROBLEM)
  })

  it('refuses more than 1000 models', () => {
    const models = Array.from({ length: MAX_ENDPOINT_MODELS + 1 }, (_, index) => `model-${index}`)
    expect(endpointProblem(endpointBody({ models }))).not.toBeNull()
  })

  it('keeps preset address in cleanEndpoint and normalizes Custom address', () => {
    expect(cleanEndpoint(endpointBody({ provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1/' })).baseUrl).toBe(
      'https://openrouter.ai/api/v1',
    )
    expect(cleanEndpoint(endpointBody({ provider: 'Custom', baseUrl: 'https://example.com/api/v1/' })).baseUrl).toBe(
      'https://example.com/api/v1',
    )
  })
})

describe('model details', () => {
  it('keeps all five details of an OpenRouter-shaped answer', async () => {
    const runsDir = makeTempDir('mr-details-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      { name: 'Local', provider: 'Custom', baseUrl: 'http://127.0.0.1:11434/v1', keyName: '', models: [] },
    ])
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => null,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          data: [
            {
              id: 'openai/gpt-5',
              name: 'OpenAI: GPT-5',
              context_length: 400000,
              pricing: { prompt: '0.00000125', completion: '0.000010' },
              created: 1735689600,
            },
          ],
        }),
      }),
    })
    await api.handle(
      { method: 'GET', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/Local/models'),
    )
    expect(answers).toEqual([
      {
        status: 200,
        body: {
          models: ['openai/gpt-5'],
          modelDetails: [
            {
              id: 'openai/gpt-5',
              name: 'OpenAI: GPT-5',
              contextLength: 400000,
              promptPrice: 0.00000125,
              completionPrice: 0.00001,
              created: 1735689600,
            },
          ],
        },
      },
    ])
  })

  it('keeps ids and nulls for an answer of plain ids', () => {
    const answer = { data: ['alpha', 'beta'] }
    expect(modelIdsFromAnswer(answer)).toEqual(['alpha', 'beta'])
    expect(modelDetailsFromAnswer(answer)).toEqual([
      { id: 'alpha', name: 'alpha', contextLength: null, promptPrice: null, completionPrice: null, created: null },
      { id: 'beta', name: 'beta', contextLength: null, promptPrice: null, completionPrice: null, created: null },
    ])
  })

  it('cuts a huge name to 200 characters and keeps no description', () => {
    const details = modelDetailsFromAnswer({
      data: [{ id: 'alpha', name: 'n'.repeat(500), description: 'd'.repeat(500), context_length: 128000 }],
    })
    expect(details[0].name).toBe('n'.repeat(200))
    expect(details[0]).not.toHaveProperty('description')
    expect(details[0].contextLength).toBe(128000)
  })

  it('loads an old endpoints.json without details', () => {
    const runsDir = makeTempDir('mr-old-endpoints-')
    cleanups.push(async () => removeTempDir(runsDir))
    writeFileSync(
      join(runsDir, 'endpoints.json'),
      JSON.stringify({
        endpoints: [
          {
            name: 'Work',
            provider: 'OpenRouter',
            baseUrl: 'https://openrouter.ai/api/v1',
            keyName: 'openrouter',
            models: ['alpha'],
          },
        ],
      }),
      'utf8',
    )
    const endpoints = readEndpoints(runsDir)
    expect(endpoints).toHaveLength(1)
    expect(endpoints[0].models).toEqual(['alpha'])
    expect(endpoints[0].modelDetails).toEqual([])
  })

  it('saves the details beside the ids from the quick route, capped at 1000', async () => {
    const runsDir = makeTempDir('mr-quick-details-')
    cleanups.push(async () => removeTempDir(runsDir))
    const answers = []
    const models = Array.from({ length: MAX_ENDPOINT_MODELS + 1 }, (_, index) => ({
      id: `model-${index}`,
      name: `Model ${index}`,
      context_length: 128000,
      pricing: { prompt: '0.000001', completion: '0.000002' },
      created: 1735689600,
    }))
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: 'quick-details-value', confirmed: true }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: models }) }),
    })
    await api.handle(
      { method: 'POST', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/quick'),
    )
    expect(answers[0].status).toBe(200)
    const saved = readEndpoints(runsDir)[0]
    expect(saved.models).toHaveLength(MAX_ENDPOINT_MODELS)
    expect(saved.modelDetails).toHaveLength(MAX_ENDPOINT_MODELS)
    expect(saved.modelDetails[0]).toEqual({
      id: 'model-0',
      name: 'Model 0',
      contextLength: 128000,
      promptPrice: 0.000001,
      completionPrice: 0.000002,
      created: 1735689600,
    })
  })
})

describe('/api/endpoints', () => {
  it('answers 400 for malformed encoding in endpoint, key and proposal routes', async () => {
    const projectRoot = makeTempDir('mr-bad-path-project-')
    const runsDir = makeTempDir('mr-bad-path-runs-')
    cleanups.push(() => removeTempDir(projectRoot), () => removeTempDir(runsDir))
    const { url, stop } = await startLaneBridge({ projectRoot, runsDir })
    cleanups.push(stop)
    const answers = await Promise.all([
      get(url, '/api/endpoints/%ZZ/models'),
      post(url, '/api/endpoints/%ZZ/delete', { confirmed: true }),
      post(url, '/api/keys/%E0%A4/delete', { confirmed: true }),
      post(url, '/api/family/proposals/%ZZ/approve', { confirmed: true }),
      post(url, '/api/family/proposals/%ZZ/decline', { confirmed: true }),
    ])
    for (const answer of answers) {
      expect(answer.status).toBe(400)
      expect(answer.body).toEqual({ error: 'The path has invalid encoding.' })
    }
  })

  it('answers the providers and an empty list', async () => {
    const { url } = await startLaneBridge()
    const providers = await get(url, '/api/providers')
    expect(providers.status).toBe(200)
    expect(providers.body).toEqual(PROVIDERS)
    const endpoints = await get(url, '/api/endpoints')
    expect(endpoints.status).toBe(200)
    expect(endpoints.body).toEqual({ endpoints: [], max: MAX_ENDPOINTS })
  })

  it('needs an owner credential and a confirmation to save', async () => {
    const { url } = await startLaneBridge()
    const noOrigin = await post(url, '/api/endpoints', endpointBody(), null)
    expect(noOrigin).toMatchObject({ status: 401, body: ownerRefusal })
    const unconfirmed = await post(url, '/api/endpoints', endpointBody({ confirmed: false }))
    expect(unconfirmed.status).toBe(400)
    expect(unconfirmed.body).toEqual({ error: SAVE_CONFIRM_PROBLEM })
  })

  it('needs an owner credential and a confirmation to delete an endpoint', async () => {
    const { url } = await startLaneBridge()
    await post(url, '/api/endpoints', endpointBody({ name: 'Deletable' }))
    const noOrigin = await post(url, `/api/endpoints/${encodeURIComponent('Deletable')}/delete`, { confirmed: true }, null)
    expect(noOrigin).toMatchObject({ status: 401, body: ownerRefusal })

    const unconfirmed = await post(url, `/api/endpoints/${encodeURIComponent('Deletable')}/delete`, { confirmed: false })
    expect(unconfirmed.status).toBe(400)
    expect(unconfirmed.body).toEqual({ error: DELETE_CONFIRM_PROBLEM })

    const missing = await post(url, `/api/endpoints/${encodeURIComponent('Missing')}/delete`, { confirmed: true })
    expect(missing.status).toBe(404)
    expect(missing.body).toEqual({ error: ENDPOINT_NOT_FOUND_PROBLEM })

    const deleted = await post(url, `/api/endpoints/${encodeURIComponent('Deletable')}/delete`, { confirmed: true })
    expect(deleted.status).toBe(200)
    expect(deleted.body.deleted).toBe('Deletable')
  })

  it('creates, replaces by name, lists and deletes an endpoint', async () => {
    const { url, runsDir } = await startLaneBridge()
    const created = await post(url, '/api/endpoints', endpointBody())
    expect(created.status).toBe(200)
    expect(created.body.endpoint).toMatchObject({ name: 'Work', provider: 'OpenRouter', keyName: 'openrouter' })

    const replaced = await post(
      url,
      '/api/endpoints',
      endpointBody({ provider: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyName: 'openai', models: ['beta'] }),
    )
    expect(replaced.status).toBe(200)
    const list = await get(url, '/api/endpoints')
    expect(list.body.endpoints).toHaveLength(1)
    expect(list.body.endpoints[0].baseUrl).toBe('https://api.openai.com/v1')
    expect(list.body.endpoints[0].provider).toBe('OpenAI')
    expect(list.body.endpoints[0].models).toEqual(['beta'])

    const deleted = await post(url, `/api/endpoints/${encodeURIComponent('Work')}/delete`, { confirmed: true })
    expect(deleted.status).toBe(200)
    expect(deleted.body.deleted).toBe('Work')
    expect(readEndpoints(runsDir)).toEqual([])
  })

  it('keeps saved model details for the ids an edit keeps', async () => {
    const { url, runsDir } = await startLaneBridge()
    const details = [
      { id: 'alpha', name: 'Alpha', contextLength: 128000, promptPrice: 1, completionPrice: 2, created: 3 },
      { id: 'beta', name: 'Beta', contextLength: 64000, promptPrice: 4, completionPrice: 5, created: 6 },
    ]
    const created = await post(url, '/api/endpoints', endpointBody({ models: ['alpha', 'beta'], modelDetails: details }))
    expect(created.status).toBe(200)
    expect(readEndpoints(runsDir)[0].modelDetails).toEqual(details)

    const edited = await post(url, '/api/endpoints', endpointBody({ models: ['alpha', 'gamma'] }))
    expect(edited.status).toBe(200)
    const saved = readEndpoints(runsDir)[0]
    expect(saved.models).toEqual(['alpha', 'gamma'])
    expect(saved.modelDetails).toEqual([details[0]])

    const refreshed = await post(
      url,
      '/api/endpoints',
      endpointBody({ models: ['gamma'], modelDetails: [{ ...details[1], id: 'gamma', name: 'Gamma' }] }),
    )
    expect(refreshed.status).toBe(200)
    expect(readEndpoints(runsDir)[0].modelDetails).toEqual([{ ...details[1], id: 'gamma', name: 'Gamma' }])
  })

  it('saves an endpoint with 181 models', async () => {
    const { url, runsDir } = await startLaneBridge()
    const models = Array.from({ length: 181 }, (_, index) => `model-${index}`)
    const saved = await post(url, '/api/endpoints', endpointBody({ name: 'Big', models }))
    expect(saved.status).toBe(200)
    expect(saved.body.endpoint.models).toHaveLength(181)
    const list = await get(url, '/api/endpoints')
    expect(list.body.endpoints[0].models).toHaveLength(181)
    expect(readEndpoints(runsDir)[0].models).toHaveLength(181)
  })

  it('refuses a new endpoint past 20', async () => {
    const { url, runsDir } = await startLaneBridge()
    const endpoints = Array.from({ length: MAX_ENDPOINTS }, (_, index) => ({
      name: `Endpoint ${index}`,
      provider: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      keyName: 'openrouter',
      models: ['alpha'],
    }))
    saveEndpoints(runsDir, endpoints)
    const refused = await post(url, '/api/endpoints', endpointBody({ name: 'One more' }))
    expect(refused.status).toBe(400)
    expect(refused.body.error).toBe(TOO_MANY_PROBLEM)
  })
})

describe('endpoint lanes', () => {
  it('lists endpoint models for the machineroom harness and saves the endpoint on a lane', async () => {
    const { url, runsDir } = await startLaneBridge()
    await post(
      url,
      '/api/endpoints',
      endpointBody({ name: 'Local', provider: 'Custom', baseUrl: 'http://127.0.0.1:11434/v1', keyName: '', models: ['alpha', 'beta'] }),
    )
    const harnesses = await get(url, '/api/harnesses')
    const machineroom = harnesses.body.find((entry) => entry.key === 'machineroom')
    expect(machineroom.available).toBe(true)
    expect(machineroom.models.map((entry) => entry.id)).toEqual(['Local/alpha', 'Local/beta'])
    const created = await post(url, '/api/lanes/create', {
      name: 'Endpoint Lane',
      harness: 'machineroom',
      model: 'Local/alpha',
      endpoint: 'Local',
      confirmed: true,
    })
    expect(created.status).toBe(200)
    expect(created.body).toMatchObject({ model: 'Local/alpha', endpoint: 'Local' })
    expect(readAllLanes({ lanesJson: {}, runsFolder: runsDir })[created.body.key].cli.endpoint).toBe('Local')
    const updated = await post(url, `/api/lanes/${encodeURIComponent(created.body.key)}/update`, {
      name: 'Endpoint Lane Two',
      model: 'beta',
      endpoint: 'Local',
      confirmed: true,
    })
    expect(updated.status).toBe(200)
    expect(updated.body).toMatchObject({ name: 'Endpoint Lane Two', model: 'Local/beta', endpoint: 'Local' })
    const cleared = await post(url, `/api/lanes/${encodeURIComponent(created.body.key)}/update`, {
      model: 'Local/alpha',
      endpoint: '',
      confirmed: true,
    })
    expect(cleared.status).toBe(200)
    expect(cleared.body.endpoint).toBeUndefined()
  })

  it('refuses an endpoint on another harness and a model outside the endpoint', async () => {
    const { url } = await startLaneBridge()
    await post(
      url,
      '/api/endpoints',
      endpointBody({ name: 'Local', provider: 'Custom', baseUrl: 'http://127.0.0.1:11434/v1', keyName: '', models: ['alpha'] }),
    )
    const wrongHarness = await post(url, '/api/lanes/create', {
      name: 'Claude Endpoint',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      endpoint: 'Local',
      confirmed: true,
    })
    expect(wrongHarness.status).toBe(400)
    const wrongModel = await post(url, '/api/lanes/create', {
      name: 'Endpoint Lane',
      harness: 'machineroom',
      model: 'Local/unknown',
      endpoint: 'Local',
      confirmed: true,
    })
    expect(wrongModel.status).toBe(400)
  })
})

describe('/api/endpoints/NAME/models', () => {
  it('asks the endpoint for its models with the slot key and never answers the key', async () => {
    const { url, runsDir } = await startLaneBridge()
    const seen = []
    const seenUrls = []
    const upstream = createServer((req, res) => {
      seen.push(req.headers.authorization)
      seenUrls.push(req.url)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'alpha' }, { id: 'beta' }] }))
    })
    await new Promise((done) => upstream.listen(0, '127.0.0.1', done))
    const { port } = upstream.address()
    cleanups.push(
      () =>
        new Promise((done) => {
          upstream.close(() => done())
          upstream.closeAllConnections?.()
        }),
    )
    const key = 'slot-secret-value'
    writeFileSync(join(runsDir, 'keys.json'), JSON.stringify({ local: key }), 'utf8')
    const created = await post(
      url,
      '/api/endpoints',
      endpointBody({ name: 'Local', provider: 'Custom', baseUrl: `http://127.0.0.1:${port}/v1`, keyName: 'local', models: [] }),
    )
    expect(created.status).toBe(200)
    const answer = await get(url, `/api/endpoints/${encodeURIComponent('Local')}/models`)
    expect(answer.status).toBe(200)
    expect(answer.body).toEqual({
      models: ['alpha', 'beta'],
      modelDetails: [
        { id: 'alpha', name: 'alpha', contextLength: null, promptPrice: null, completionPrice: null, created: null },
        { id: 'beta', name: 'beta', contextLength: null, promptPrice: null, completionPrice: null, created: null },
      ],
    })
    expect(seen).toEqual([`Bearer ${key}`])
    expect(seenUrls).toEqual(['/v1/models'])
    expect(answer.text).not.toContain(key)
    expect(created.text).not.toContain(key)
    const list = await get(url, '/api/endpoints')
    expect(list.text).not.toContain(key)
    expect(JSON.stringify(modelsFor(runsDir))).not.toContain(key)
  })

  it('answers a missing key slot with one sentence and no key', async () => {
    const { url, runsDir } = await startLaneBridge()
    await post(
      url,
      '/api/endpoints',
      endpointBody({ name: 'Local', provider: 'Custom', baseUrl: 'http://127.0.0.1:11434/v1', keyName: 'local', models: [] }),
    )
    const answer = await get(url, `/api/endpoints/${encodeURIComponent('Local')}/models`)
    expect(answer.status).toBe(400)
    expect(answer.body.error).toBe(NO_KEY_PROBLEM)
    expect(answer.text).not.toContain('slot-secret-value')
    expect(readEndpoints(runsDir)).toHaveLength(1)
  })

  it('answers 502 when the endpoint refuses the model list', async () => {
    const { url } = await startLaneBridge()
    const upstream = createServer((_req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'no' }))
    })
    await new Promise((done) => upstream.listen(0, '127.0.0.1', done))
    const { port } = upstream.address()
    cleanups.push(
      () =>
        new Promise((done) => {
          upstream.close(() => done())
          upstream.closeAllConnections?.()
        }),
    )
    await post(
      url,
      '/api/endpoints',
      endpointBody({ name: 'Local', provider: 'Custom', baseUrl: `http://127.0.0.1:${port}/v1`, keyName: '', models: [] }),
    )
    const answer = await get(url, `/api/endpoints/${encodeURIComponent('Local')}/models`)
    expect(answer.status).toBe(502)
    expect(answer.body.error).toBe(MODELS_FAILED_PROBLEM)
  })

  it('uses a 10 second AbortSignal timeout', async () => {
    const runsDir = makeTempDir('mr-endpoints-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      { name: 'Local', provider: 'Custom', baseUrl: 'http://127.0.0.1:11434/v1', keyName: '', models: [] },
    ])
    let signal = null
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => {
        expect(status).toBe(200)
        expect(body).toEqual({
          models: ['alpha'],
          modelDetails: [
            { id: 'alpha', name: 'alpha', contextLength: null, promptPrice: null, completionPrice: null, created: null },
          ],
        })
      },
      readJsonBody: async () => null,
      fetchImpl: async (_url, init) => {
        signal = init.signal
        return { ok: true, json: async () => ({ data: [{ id: 'alpha' }] }) }
      },
    })
    await api.handle(
      { method: 'GET', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/Local/models'),
    )
    expect(MODELS_TIMEOUT_MS).toBe(10000)
    expect(signal).toBeInstanceOf(AbortSignal)
  })
})

describe('POST /api/endpoints/quick', () => {
  it.each([true, false])('keeps the old key when changing origin with save failure %s', async (failSave) => {
    const runsDir = makeTempDir('mr-quick-origin-')
    cleanups.push(async () => removeTempDir(runsDir))
    const oldKey = ['old', 'credential'].join('-')
    const newKey = ['new', 'credential'].join('-')
    saveEndpoints(runsDir, [{ name: 'OpenRouter', provider: 'Custom', baseUrl: 'https://old.example/v1', keyName: 'OpenRouter', models: [] }])
    saveKeys(runsDir, { OpenRouter: oldKey, OpenRouter2: ['occupied', 'credential'].join('-') })
    const original = readEndpoints(runsDir)[0]
    const writeAtomic = family.writeFileAtomic
    const spy = vi.spyOn(family, 'writeFileAtomic').mockImplementation((file, ...args) => {
      if (failSave && file.endsWith('endpoints.json')) throw new Error('save failed')
      return writeAtomic(file, ...args)
    })
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: newKey, confirmed: true }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: [] }) }),
    })
    try {
      await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/endpoints/quick'))
    } finally {
      spy.mockRestore()
    }
    const saved = readEndpoints(runsDir)[0]
    const keys = readKeys(runsDir)
    expect(keys.OpenRouter).toBe(oldKey)
    if (failSave) {
      expect(answers[0]).toEqual({ status: 500, body: { error: 'The endpoint could not be saved.' } })
      expect(keys.OpenRouter3).toBeUndefined()
      expect(saved).toEqual(original)
      expect(keys[saved.keyName]).toBe(oldKey)
    } else {
      expect(keys.OpenRouter3).toBe(newKey)
      expect(answers[0].status).toBe(200)
      expect(saved.keyName).toBe('OpenRouter3')
      expect(saved.approvedOrigin).toBe('https://openrouter.ai')
      expect(keys[saved.keyName]).toBe(newKey)
    }
  })

  it.each(['unreadable', 'invalid'])('does not write a key when the endpoint store is %s', async (kind) => {
    const runsDir = makeTempDir('mr-quick-read-')
    cleanups.push(async () => removeTempDir(runsDir))
    const file = join(runsDir, 'endpoints.json')
    if (kind === 'invalid') writeFileSync(file, '{')
    else mkdirSync(file)
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: ['new', 'credential'].join('-'), confirmed: true }),
    })
    await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://localhost/api/endpoints/quick'))
    expect(answers[0]).toEqual({ status: 500, body: { error: 'The endpoint list could not be read. No key was saved.' } })
    expect(readKeys(runsDir)).toEqual({})
  })

  it('reports a model save failure with the saved endpoint', async () => {
    const runsDir = makeTempDir('mr-quick-model-save-')
    cleanups.push(async () => removeTempDir(runsDir))
    const writeAtomic = family.writeFileAtomic
    let saves = 0
    const spy = vi.spyOn(family, 'writeFileAtomic').mockImplementation((file, ...args) => {
      if (file.endsWith('endpoints.json') && ++saves === 2) throw new Error('save failed')
      return writeAtomic(file, ...args)
    })
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: ['new', 'credential'].join('-'), confirmed: true }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ id: 'alpha' }] }) }),
    })
    try {
      await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://localhost/api/endpoints/quick'))
    } finally {
      spy.mockRestore()
    }
    expect(answers[0]).toMatchObject({ status: 200, body: { endpoint: { name: 'OpenRouter', models: 0 }, error: 'The endpoint was saved, but the model list was not saved.' } })
    expect(readEndpoints(runsDir)[0].models).toEqual([])
  })

  it.each(['unreadable', 'broken JSON', 'invalid fields'])('refuses both key saves when the search store has %s', async (kind) => {
    const runsDir = makeTempDir('mr-quick-search-read-')
    cleanups.push(async () => removeTempDir(runsDir))
    const oldKey = ['old', 'search', 'value'].join('-')
    const newKey = ['new', 'endpoint', 'value'].join('-')
    saveEndpoints(runsDir, [endpointBody({ name: 'OpenRouter' })])
    saveKeys(runsDir, { openrouter: oldKey })
    const endpointFile = join(runsDir, 'endpoints.json')
    const original = readFileSync(endpointFile, 'utf8')
    const searchFile = join(runsDir, 'search.json')
    if (kind === 'unreadable') mkdirSync(searchFile)
    else writeFileSync(searchFile, kind === 'broken JSON' ? '{' : JSON.stringify({ provider: 'tavily', keyName: ['openrouter'] }))
    const answers = []
    let body = { provider: 'OpenRouter', key: newKey, confirmed: true }
    const fetchImpl = vi.fn()
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, data) => answers.push({ status, data }),
      readJsonBody: async () => body,
      fetchImpl,
    })
    const request = () => api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/endpoints/quick'))
    await request()
    body = { ...body, name: 'OpenRouter', keyName: 'openrouter' }
    await request()
    const failure = { status: 500, data: { error: 'The web search choice could not be read. No key was saved.' } }
    expect(answers).toEqual([failure, failure])
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(readKeys(runsDir)).toEqual({ openrouter: oldKey })
    expect(readFileSync(endpointFile, 'utf8')).toBe(original)
  })

  it('keeps the original key when saving an endpoint with its private slot fails', async () => {
    const runsDir = makeTempDir('mr-quick-private-slot-')
    cleanups.push(async () => removeTempDir(runsDir))
    const oldKey = ['original', 'private', 'value'].join('-')
    const newKey = ['replacement', 'private', 'value'].join('-')
    saveEndpoints(runsDir, [endpointBody({ name: 'OpenRouter' })])
    saveKeys(runsDir, { openrouter: oldKey })
    const original = readEndpoints(runsDir)
    const writeAtomic = family.writeFileAtomic
    const spy = vi.spyOn(family, 'writeFileAtomic').mockImplementation((file, ...args) => {
      if (file.endsWith('endpoints.json')) throw new Error('save failed')
      return writeAtomic(file, ...args)
    })
    const answers = []
    const fetchImpl = vi.fn()
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: newKey, confirmed: true }),
      fetchImpl,
    })
    try {
      await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/endpoints/quick'))
    } finally {
      spy.mockRestore()
    }
    expect(answers).toEqual([{ status: 500, body: { error: 'The endpoint could not be saved.' } }])
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(readKeys(runsDir)).toEqual({ openrouter: oldKey })
    expect(readEndpoints(runsDir)).toEqual(original)
  })

  it.each(['restored', 'left on the new path'])('reports a failed reused key save with the endpoint %s', async (result) => {
    const runsDir = makeTempDir('mr-quick-reused-key-')
    cleanups.push(async () => removeTempDir(runsDir))
    const oldKey = ['original', 'private', 'value'].join('-')
    const newKey = ['replacement', 'private', 'value'].join('-')
    saveEndpoints(runsDir, [endpointBody({
      name: 'OpenRouter', provider: 'Custom', baseUrl: 'https://openrouter.ai/older/v1',
    })])
    saveKeys(runsDir, { openrouter: oldKey })
    const endpointFile = join(runsDir, 'endpoints.json')
    const original = readFileSync(endpointFile, 'utf8')
    const actualSaveKeys = family.saveKeys
    const save = vi.spyOn(family, 'saveKeys').mockImplementation((folder, keys, options) => {
      return actualSaveKeys(folder, keys, {
        ...options,
        rename(from, to) {
          if (to === join(runsDir, 'keys.json')) throw new Error('key save failed')
          renameSync(from, to)
        },
      })
    })
    const actualWrite = family.writeFileAtomic
    const write = vi.spyOn(family, 'writeFileAtomic').mockImplementation((file, content, options) => {
      if (result === 'left on the new path' && file === endpointFile && String(content) === original) {
        throw new Error('endpoint restore failed')
      }
      return actualWrite(file, content, options)
    })
    const answers = []
    const fetchImpl = vi.fn()
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: newKey, confirmed: true }),
      fetchImpl,
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/endpoints/quick'))
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
      save.mockRestore()
      write.mockRestore()
    }
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(readKeys(runsDir)).toEqual({ openrouter: oldKey })
    if (result === 'restored') {
      expect(readFileSync(endpointFile, 'utf8')).toBe(original)
      expect(answers).toEqual([{ status: 500, body: { error: 'The Direct API key could not be saved.' } }])
    } else {
      expect(readEndpoints(runsDir)[0]).toMatchObject({ baseUrl: 'https://openrouter.ai/api/v1', keyName: 'openrouter' })
      expect(answers).toEqual([{
        status: 500,
        body: { error: 'The Direct API key could not be saved. The endpoint OpenRouter now points to https://openrouter.ai/api/v1 with its old key. Check the endpoint in Settings.' },
      }])
    }
  })

  it('returns the saved endpoint when the model save cannot read the endpoint list', async () => {
    const runsDir = makeTempDir('mr-quick-model-read-')
    cleanups.push(async () => removeTempDir(runsDir))
    const file = join(runsDir, 'endpoints.json')
    const saved = join(runsDir, 'saved-endpoints.json')
    const key = ['model', 'read', 'value'].join('-')
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key, confirmed: true }),
      fetchImpl: async () => {
        renameSync(file, saved)
        mkdirSync(file)
        return { ok: true, json: async () => ({ data: [{ id: 'alpha' }] }) }
      },
    })
    await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/endpoints/quick'))
    expect(answers).toEqual([{ status: 200, body: {
      endpoint: { name: 'OpenRouter', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'OpenRouter', models: 0 },
      error: 'The endpoint was saved, but the model list was not saved.',
    } }])
    rmdirSync(file)
    renameSync(saved, file)
    expect(readEndpoints(runsDir)[0].models).toEqual([])
    expect(readKeys(runsDir).OpenRouter).toBe(key)
  })

  it('keeps an older preset row and its slot through both saves', async () => {
    const runsDir = makeTempDir('mr-quick-legacy-')
    cleanups.push(async () => removeTempDir(runsDir))
    const oldKey = ['older', 'preset', 'value'].join('-')
    const newKey = ['current', 'preset', 'value'].join('-')
    const legacy = {
      name: 'Old preset',
      provider: 'Groq',
      baseUrl: 'https://older.example/v1',
      keyName: ' OpenRouter ',
      models: ['legacy-model'],
    }
    saveEndpoints(runsDir, [legacy, endpointBody({ name: 'OpenRouter', keyName: 'OpenRouter' })])
    saveKeys(runsDir, { OpenRouter: oldKey })
    expect(readEndpoints(runsDir).map(({ name }) => name)).toEqual(['OpenRouter'])
    const file = join(runsDir, 'endpoints.json')
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: newKey, confirmed: true }),
      fetchImpl: async () => {
        expect(JSON.parse(readFileSync(file, 'utf8')).endpoints[0]).toEqual(legacy)
        return { ok: true, json: async () => ({ data: [{ id: 'new-model' }] }) }
      },
    })
    await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/endpoints/quick'))
    expect(answers).toMatchObject([{ status: 200, body: { endpoint: { name: 'OpenRouter', keyName: 'OpenRouter2', models: 1 } } }])
    expect(readEndpoints(runsDir)[0].models).toEqual(['new-model'])
    expect(JSON.parse(readFileSync(file, 'utf8')).endpoints[0]).toEqual(legacy)
    expect(readKeys(runsDir)).toEqual({ OpenRouter: oldKey, OpenRouter2: newKey })
  })

  it('needs an owner credential and a confirmation', async () => {
    const { url, runsDir } = await startLaneBridge()
    const noOrigin = await post(url, '/api/endpoints/quick', { provider: 'OpenRouter', key: 'secret', confirmed: true }, null)
    expect(noOrigin).toMatchObject({ status: 401, body: ownerRefusal })
    const unconfirmed = await post(url, '/api/endpoints/quick', { provider: 'OpenRouter', key: 'secret', confirmed: false })
    expect(unconfirmed.status).toBe(400)
    expect(readEndpoints(runsDir)).toEqual([])
    expect(readKeys(runsDir)).toEqual({})
  })

  it('saves the slot, the endpoint and 181 models from a fake provider', async () => {
    const runsDir = makeTempDir('mr-quick-')
    cleanups.push(async () => removeTempDir(runsDir))
    const key = 'quick-secret-value'
    const models = Array.from({ length: 181 }, (_, index) => `model-${index}`)
    const seen = []
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key, confirmed: true }),
      fetchImpl: async (url, init) => {
        seen.push({ url: String(url), auth: init.headers.authorization })
        return { ok: true, json: async () => ({ data: models.map((id) => ({ id })) }) }
      },
    })
    await api.handle(
      { method: 'POST', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/quick'),
    )
    expect(answers).toHaveLength(1)
    expect(answers[0].status).toBe(200)
    expect(seen).toEqual([{ url: 'https://openrouter.ai/api/v1/models', auth: `Bearer ${key}` }])
    expect(answers[0].body).toEqual({
      endpoint: {
        name: 'OpenRouter',
        provider: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        keyName: 'OpenRouter',
        models: 181,
      },
    })
    expect(JSON.stringify(answers[0].body)).not.toContain(key)
    expect(readKeys(runsDir)).toEqual({ OpenRouter: key })
    const endpoints = readEndpoints(runsDir)
    expect(endpoints).toHaveLength(1)
    expect(endpoints[0].models).toHaveLength(181)
    expect(JSON.stringify(endpoints)).not.toContain(key)
  })

  it('keeps the endpoint and its models when the fetch fails and answers without the key', async () => {
    const runsDir = makeTempDir('mr-quick-fail-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      {
        name: 'OpenRouter',
        provider: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        keyName: 'openrouter',
        models: ['alpha'],
        modelDetails: [
          { id: 'alpha', name: 'Alpha', contextLength: 128000, promptPrice: 0.000001, completionPrice: 0.000002, created: 1735689600 },
        ],
      },
    ])
    const key = 'quick-fail-value'
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key, confirmed: true }),
      fetchImpl: async () => {
        throw new Error('no network')
      },
    })
    await api.handle(
      { method: 'POST', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/quick'),
    )
    expect(answers).toHaveLength(1)
    expect(answers[0].status).toBe(200)
    expect(answers[0].body.error).toBe(MODELS_FAILED_PROBLEM)
    expect(answers[0].body.endpoint).toMatchObject({ name: 'OpenRouter', keyName: 'openrouter', models: 1 })
    expect(JSON.stringify(answers[0].body)).not.toContain(key)
    expect(readKeys(runsDir)).toEqual({ openrouter: key })
    expect(readEndpoints(runsDir)[0].models).toEqual(['alpha'])
    expect(readEndpoints(runsDir)[0].modelDetails).toEqual([
      { id: 'alpha', name: 'Alpha', contextLength: 128000, promptPrice: 0.000001, completionPrice: 0.000002, created: 1735689600 },
    ])
  })

  it('repoints the endpoint at the provider slot when another endpoint names that slot', async () => {
    const runsDir = makeTempDir('mr-quick-repoint-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      { name: 'OpenRouter', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'shared_slot', models: ['alpha'] },
      { name: 'Team', provider: 'Custom', baseUrl: 'http://127.0.0.1:1234/v1', keyName: 'shared_slot', models: ['beta'] },
    ])
    const oldShared = 'kept-shared-value'
    const newProvider = 'new-provider-value'
    const { saveKeys } = await import('../server/family.js')
    saveKeys(runsDir, { shared_slot: oldShared })
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: newProvider, confirmed: true }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ id: 'alpha' }] }) }),
    })
    await api.handle(
      { method: 'POST', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/quick'),
    )
    expect(answers).toHaveLength(1)
    expect(answers[0].status).toBe(200)
    expect(answers[0].body.endpoint.keyName).toBe('OpenRouter')
    const savedKeys = readKeys(runsDir)
    expect(savedKeys.shared_slot).toBe(oldShared)
    expect(savedKeys.OpenRouter).toBe(newProvider)
    const endpoints = readEndpoints(runsDir)
    expect(endpoints.find((entry) => entry.name === 'OpenRouter').keyName).toBe('OpenRouter')
    expect(endpoints.find((entry) => entry.name === 'Team').keyName).toBe('shared_slot')
  })

  it('keeps a shared default slot and its refresh credential unchanged', async () => {
    const runsDir = makeTempDir('mr-quick-default-shared-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      { name: 'OpenRouter', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'OpenRouter', models: [] },
      { name: 'Team', provider: 'Custom', baseUrl: 'https://team.example/v1', keyName: 'OpenRouter', models: [] },
      { name: 'Other', provider: 'Custom', baseUrl: 'https://other.example/v1', keyName: 'OpenRouter2', models: [] },
    ])
    const oldKey = ['old', 'credential'].join('-')
    const newKey = ['new', 'credential'].join('-')
    saveKeys(runsDir, { OpenRouter: oldKey })
    const seen = []
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status) => answers.push(status),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: newKey, confirmed: true }),
      fetchImpl: async (url, init) => {
        seen.push({ origin: new URL(url).origin, old: init.headers.authorization === `Bearer ${oldKey}`, fresh: init.headers.authorization === `Bearer ${newKey}` })
        return { ok: true, json: async () => ({ data: [{ id: 'alpha' }] }) }
      },
    })
    await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/endpoints/quick'))
    expect(answers).toEqual([200])
    expect(readKeys(runsDir).OpenRouter === oldKey).toBe(true)
    expect(readEndpoints(runsDir).find((entry) => entry.name === 'OpenRouter').keyName).toBe('OpenRouter3')
    expect(await api.refreshMissing('Team/alpha')).toBe(true)
    expect(seen.find((entry) => entry.origin === 'https://team.example')).toEqual({ origin: 'https://team.example', old: true, fresh: false })
  })

  it('keeps Custom and empty search reservations when choosing a slot', async () => {
    const runsDir = makeTempDir('mr-quick-reserved-')
    cleanups.push(async () => removeTempDir(runsDir))
    const oldKey = ['old', 'value'].join('-')
    const newKey = ['new', 'value'].join('-')
    saveEndpoints(runsDir, [
      { name: 'OpenRouter', provider: 'Custom', baseUrl: 'https://custom.example/v1', keyName: 'shared', models: [] },
      { name: 'Other', provider: 'Custom', baseUrl: 'https://other.example/v1', keyName: 'shared', models: [] },
    ])
    saveKeys(runsDir, { shared: oldKey })
    writeFileSync(join(runsDir, 'search.json'), JSON.stringify({ provider: 'tavily', keyName: 'OpenRouter2' }))
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: newKey, confirmed: true }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: [] }) }),
    })
    const request = () => api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/endpoints/quick'))
    await request()
    expect(answers[0].status).toBe(200)
    expect(answers[0].body.endpoint.keyName).toBe('OpenRouter')
    expect(readKeys(runsDir).shared).toBe(oldKey)
    saveEndpoints(runsDir, [{ name: 'Other', provider: 'Custom', baseUrl: 'https://other.example/v1', keyName: 'OpenRouter', models: [] }])
    await request()
    expect(answers[1].status).toBe(200)
    expect(answers[1].body.endpoint.keyName).toBe('OpenRouter3')
    expect(readKeys(runsDir).OpenRouter).toBe(newKey)
    expect(readKeys(runsDir).OpenRouter2).toBeUndefined()
  })

  it('refuses named replacement when search reserves the slot', async () => {
    const runsDir = makeTempDir('mr-replace-search-')
    cleanups.push(async () => removeTempDir(runsDir))
    const oldKey = ['old', 'search'].join('-')
    const newKey = ['new', 'search'].join('-')
    saveEndpoints(runsDir, [{ name: 'Work', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'shared', models: [] }])
    saveKeys(runsDir, { shared: oldKey })
    writeFileSync(join(runsDir, 'search.json'), JSON.stringify({ provider: 'tavily', keyName: 'shared' }))
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status) => answers.push(status),
      readJsonBody: async () => ({ name: 'Work', provider: 'OpenRouter', keyName: 'shared', key: newKey, confirmed: true }),
    })
    await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/endpoints/quick'))
    expect(answers).toEqual([400])
    expect(readKeys(runsDir).shared).toBe(oldKey)
  })

  it('reuses the existing endpoint slot when no other endpoint names that slot', async () => {
    const runsDir = makeTempDir('mr-quick-reuse-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      { name: 'OpenRouter', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'single_slot', models: ['alpha'] },
    ])
    const updatedValue = 'updated-slot-value'
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ provider: 'OpenRouter', key: updatedValue, confirmed: true }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ id: 'alpha' }] }) }),
    })
    await api.handle(
      { method: 'POST', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/quick'),
    )
    expect(answers).toHaveLength(1)
    expect(answers[0].status).toBe(200)
    expect(answers[0].body.endpoint.keyName).toBe('single_slot')
    const savedKeys = readKeys(runsDir)
    expect(savedKeys.single_slot).toBe(updatedValue)
  })

  it('replaces the key of the named endpoint and leaves the provider endpoint alone', async () => {
    const runsDir = makeTempDir('mr-replace-key-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      { name: 'Work', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'Work', models: ['alpha'] },
      {
        name: 'OpenRouter',
        provider: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        keyName: 'OpenRouter',
        models: ['beta'],
      },
    ])
    saveKeys(runsDir, { Work: 'old-work-value', OpenRouter: 'old-open-value' })
    const key = 'new-work-value'
    const answers = []
    const fetched = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ name: 'Work', provider: 'OpenRouter', keyName: 'Work', key, confirmed: true }),
      fetchImpl: async (url) => {
        fetched.push(String(url))
        throw new Error('no network')
      },
    })
    await api.handle(
      { method: 'POST', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/quick'),
    )
    expect(answers).toHaveLength(1)
    expect(answers[0].status).toBe(200)
    expect(answers[0].body.endpoint).toMatchObject({ name: 'Work', provider: 'OpenRouter', keyName: 'Work', models: 1 })
    expect(JSON.stringify(answers[0].body)).not.toContain(key)
    expect(readKeys(runsDir)).toEqual({ Work: key, OpenRouter: 'old-open-value' })
    expect(fetched).toEqual([])
    const endpoints = readEndpoints(runsDir)
    expect(
      endpoints.map(({ name, provider, baseUrl, keyName, models }) => ({ name, provider, baseUrl, keyName, models })),
    ).toEqual([
      { name: 'Work', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'Work', models: ['alpha'] },
      {
        name: 'OpenRouter',
        provider: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        keyName: 'OpenRouter',
        models: ['beta'],
      },
    ])
  })

  it('refuses a key replacement for a name that is not saved and creates nothing', async () => {
    const runsDir = makeTempDir('mr-replace-missing-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      {
        name: 'OpenRouter',
        provider: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        keyName: 'OpenRouter',
        models: ['alpha'],
      },
    ])
    saveKeys(runsDir, { OpenRouter: 'old-open-value' })
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({
        name: 'Missing',
        provider: 'OpenRouter',
        keyName: 'Missing',
        key: 'new-missing-value',
        confirmed: true,
      }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: [] }) }),
    })
    await api.handle(
      { method: 'POST', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/quick'),
    )
    expect(answers).toHaveLength(1)
    expect(answers[0].status).toBe(404)
    expect(answers[0].body.error).toBe(ENDPOINT_NOT_FOUND_PROBLEM)
    expect(readEndpoints(runsDir)).toHaveLength(1)
    expect(readKeys(runsDir)).toEqual({ OpenRouter: 'old-open-value' })
  })

  it('refuses a shared key slot so the other endpoint keeps its key', async () => {
    const runsDir = makeTempDir('mr-replace-shared-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      { name: 'Work', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'shared', models: ['alpha'] },
      { name: 'Team', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'shared', models: ['beta'] },
    ])
    saveKeys(runsDir, { shared: 'old-shared-value' })
    const answers = []
    const api = createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => ({ name: 'Work', provider: 'OpenRouter', keyName: 'shared', key: 'new-shared-value', confirmed: true }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: [] }) }),
    })
    await api.handle(
      { method: 'POST', headers: fakeOwnerHeaders },
      {},
      new URL('http://127.0.0.1/api/endpoints/quick'),
    )
    expect(answers).toHaveLength(1)
    expect(answers[0].status).toBe(400)
    expect(answers[0].body.error).toBe('That key slot is shared with another endpoint or web search.')
    expect(readKeys(runsDir)).toEqual({ shared: 'old-shared-value' })
  })

  it('removes the temporary file and keeps the old file when rename fails', () => {
    const runsDir = makeTempDir('mr-fallback-tmp-')
    cleanups.push(async () => removeTempDir(runsDir))
    writeFileSync(join(runsDir, 'endpoints.json'), '{"endpoints":[]}')
    expect(() => saveEndpoints(
      runsDir,
      [{ name: 'OpenRouter', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'k1', models: ['alpha'] }],
      {
        rename: () => {
          const err = new Error('EBUSY')
          err.code = 'EBUSY'
          throw err
        },
      }
    )).toThrow('EBUSY')
    expect(readFileSync(join(runsDir, 'endpoints.json'), 'utf8')).toBe('{"endpoints":[]}')
    expect(readdirSync(runsDir).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
})

describe('model list hardening', () => {
  function modelsApi(runsDir, answers, fetchImpl) {
    return createEndpointsApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runsDir,
      sendJson: (_req, _res, status, body) => answers.push({ status, body }),
      readJsonBody: async () => null,
      readKey: async () => 'sk-private-key-1',
      fetchImpl,
    })
  }

  function setup() {
    const runsDir = makeTempDir('mr-models-hard-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [
      { name: 'Local', provider: 'Custom', baseUrl: 'http://127.0.0.1:11434/v1', keyName: 'k', models: [] },
    ])
    return runsDir
  }

  const get = (api) => api.handle(
    { method: 'GET', headers: fakeOwnerHeaders },
    {},
    new URL('http://127.0.0.1/api/endpoints/Local/models'),
  )

  it('drops model entries that echo the request key', async () => {
    const answers = []
    const api = modelsApi(setup(), answers, async () => ({
      ok: true,
      json: async () => ({ data: [{ id: 'alpha' }, { id: 'beta', name: 'sk-private-key-1' }] }),
    }))
    await get(api)
    expect(answers[0].body.models).toEqual(['alpha'])
    expect(JSON.stringify(answers[0].body)).not.toContain('sk-private-key-1')
  })

  it('cancels a model list reply past the byte limit', async () => {
    let cancelled = false
    const chunk = new TextEncoder().encode('x'.repeat(1024 * 1024))
    const answers = []
    const api = modelsApi(setup(), answers, async () => ({
      ok: true,
      body: {
        getReader: () => ({
          read: async () => ({ done: false, value: chunk }),
          cancel: async () => {
            cancelled = true
          },
        }),
      },
    }))
    await get(api)
    expect(answers[0].status).toBe(502)
    expect(cancelled).toBe(true)
  })
})


describe('key slot origin approval', () => {
  it('saves and refreshes both explicitly approved shared origins', async () => {
    const { url, runsDir } = await startLaneBridge()
    const first = endpointBody({ provider: 'Custom', baseUrl: 'https://first.example/v1', models: [] })
    const second = endpointBody({ name: 'Other', provider: 'Custom', baseUrl: 'https://second.example/v1', models: [] })
    expect((await post(url, '/api/endpoints', first)).status).toBe(200)
    expect((await post(url, '/api/endpoints', { ...second, approveOrigin: true })).status).toBe(200)
    const seen = []
    const api = createEndpointsApi({ resolveOwner: fakeResolveOwner, runsFolder: runsDir, readKey: async () => ['fake', 'credential'].join('-'), fetchImpl: async (address) => {
      seen.push(new URL(address).origin)
      return new Response(JSON.stringify({ data: [{ id: 'alpha' }] }), { status: 200 })
    }, sendJson: () => {} })
    for (const endpoint of [first, second]) {
      expect((await post(url, '/api/endpoints', endpoint)).status).toBe(200)
      expect(await api.refreshMissing(`${endpoint.name}/alpha`)).toBe(true)
    }
    expect(seen).toEqual(['https://first.example', 'https://second.example'])
    expect((await post(url, '/api/endpoints', { ...first, baseUrl: 'https://third.example/v1' })).status).toBe(400)
  })

  it('saves upgraded records that already shared a slot across origins', async () => {
    const { url, runsDir } = await startLaneBridge()
    const first = endpointBody({ provider: 'Custom', baseUrl: 'https://first.example/v1' })
    const second = endpointBody({ name: 'Other', provider: 'Custom', baseUrl: 'https://second.example/v1' })
    saveEndpoints(runsDir, [first, second])
    for (const endpoint of [first, second]) {
      expect((await post(url, '/api/endpoints', endpoint)).status).toBe(200)
    }
  })

  it('requires approval to reuse a slot at a different origin or change its address', async () => {
    const { url } = await startLaneBridge()
    expect((await post(url, '/api/endpoints', endpointBody())).status).toBe(200)
    const other = endpointBody({ name: 'Other', provider: 'Custom', baseUrl: 'https://other.example/v1' })
    expect((await post(url, '/api/endpoints', other)).status).toBe(400)
    expect((await post(url, '/api/endpoints', { ...other, approveOrigin: true })).status).toBe(200)
    expect((await post(url, '/api/endpoints', { ...other, baseUrl: 'https://third.example/v1' })).status).toBe(400)
  })

  it('does not send a key during refresh or discovery when the stored origin differs', async () => {
    const runsDir = makeTempDir('mr-origin-')
    cleanups.push(async () => removeTempDir(runsDir))
    saveEndpoints(runsDir, [{ ...endpointBody({ provider: 'Custom', baseUrl: 'https://other.example/v1' }), approvedOrigin: 'https://approved.example' }])
    let calls = 0
    const answers = []
    const api = createEndpointsApi({ resolveOwner: fakeResolveOwner, runsFolder: runsDir, readKey: async () => ['fake', 'credential'].join('-'), fetchImpl: async () => { calls += 1 }, sendJson: (_req, _res, status) => answers.push(status) })
    expect(await api.refreshMissing('Work/alpha')).toBe(false)
    await api.handle({ method: 'GET', headers: fakeOwnerHeaders }, {}, new URL('http://localhost/api/endpoints/Work/models'))
    expect(answers).toEqual([400])
    expect(calls).toBe(0)
  })
})
