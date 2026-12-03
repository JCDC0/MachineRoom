import { mkdirSync, readFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { decodePathPart, keyFromFile, readKeys, saveKeys, writeFileAtomic, writeKey } from './family.js'
import { readSearchChoice } from './search.js'

export const MAX_ENDPOINTS = 20
export const MAX_ENDPOINT_MODELS = 1000
const MAX_MODEL_DETAIL_TEXT = 200
export const MAX_MODEL_PINS = 200
export const MODELS_TIMEOUT_MS = 10000
const ENDPOINT_NAME_PATTERN = /^[A-Za-z0-9 _-]{1,40}$/

export const PROVIDERS = [
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { name: 'NVIDIA', baseUrl: 'https://integrate.api.nvidia.com/v1' },
  { name: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.ai/v1' },
  { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' },
  { name: 'Together', baseUrl: 'https://api.together.xyz/v1' },
  { name: 'xAI', baseUrl: 'https://api.x.ai/v1' },
  { name: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
  { name: 'Custom', baseUrl: '' },
]

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export const SAVE_ORIGIN_PROBLEM = 'A request to save an endpoint needs a page Origin.'
export const DELETE_ORIGIN_PROBLEM = 'A request to delete an endpoint needs a page Origin.'
export const SAVE_CONFIRM_PROBLEM = 'Confirm saving the endpoint first.'
export const DELETE_CONFIRM_PROBLEM = 'Confirm deleting the endpoint first.'
export const NAME_PROBLEM = 'The endpoint name must be 1 to 40 letters, digits, spaces, dashes or underscores.'
export const PROVIDER_PROBLEM = 'Choose a provider from the list.'
export const BASE_URL_PROBLEM = 'The base URL must be a full https address, or http on this computer.'
const BASE_URL_PARTS_PROBLEM = 'The base URL cannot hold a user name, a query or a fragment.'
const KEY_NAME_PROBLEM = 'The key slot name must be 1 to 40 letters, digits, spaces, dashes or underscores.'
export const KEY_REQUIRED_PROBLEM = 'A remote endpoint needs a key slot.'
const MODELS_PROBLEM = 'Models must be a list of 0 to 1000 ids.'
export const TOO_MANY_PROBLEM = 'At most 20 endpoints are allowed.'
export const ENDPOINT_NOT_FOUND_PROBLEM = 'The endpoint was not found.'
export const NO_KEY_PROBLEM = 'The key slot has no key.'
export const MODELS_FAILED_PROBLEM = 'The endpoint did not answer its model list.'
const MODELS_TIMEOUT_PROBLEM = 'The endpoint did not answer within 10 seconds.'
const MODELS_JSON_PROBLEM = 'The endpoint model list was not JSON.'
const QUICK_ORIGIN_PROBLEM = 'A request to save a Direct API key needs a page Origin.'
const QUICK_CONFIRM_PROBLEM = 'Confirm saving the Direct API key first.'
const QUICK_KEY_PROBLEM = 'The key must be 1 to 500 characters.'
const QUICK_KEY_SAVE_PROBLEM = 'The Direct API key could not be saved.'
const REPLACE_KEY_PROVIDER_PROBLEM = 'The key can only be replaced on the endpoint it belongs to.'
const REPLACE_KEY_SLOT_PROBLEM = 'This endpoint has no key slot to replace.'
const REPLACE_KEY_SHARED_PROBLEM = 'That key slot is shared with another endpoint or web search.'
export const PIN_PROBLEM = 'A pin is a model name of at most 200 characters.'
export const PIN_ORIGIN_PROBLEM = 'A change to the model pins needs a page Origin.'

function endpointsFile(runsFolder) {
  return join(runsFolder, 'endpoints.json')
}

function modelPinsFile(runsFolder) {
  return join(runsFolder, 'model-pins.json')
}

function isLocalHost(hostname) {
  return LOCAL_HOSTS.has(String(hostname ?? '').toLowerCase())
}

function parseBaseUrl(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return { problem: BASE_URL_PROBLEM }
  let url
  try {
    url = new URL(text)
  } catch {
    return { problem: BASE_URL_PROBLEM }
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return { problem: BASE_URL_PARTS_PROBLEM }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { problem: BASE_URL_PROBLEM }
  if (url.protocol === 'http:' && !isLocalHost(url.hostname)) return { problem: BASE_URL_PROBLEM }
  return { url, local: isLocalHost(url.hostname) }
}

export function endpointProblem(draft) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return NAME_PROBLEM
  const name = typeof draft.name === 'string' ? draft.name.trim() : ''
  if (!ENDPOINT_NAME_PATTERN.test(name)) return NAME_PROBLEM
  const provider = typeof draft.provider === 'string' ? draft.provider.trim() : ''
  const preset = PROVIDERS.find((item) => item.name === provider)
  if (!preset) return PROVIDER_PROBLEM
  const parsed = parseBaseUrl(draft.baseUrl)
  if (parsed.problem) return parsed.problem
  if (preset.name !== 'Custom') {
    const normalized = parsed.url.toString().replace(/\/+$/, '')
    const presetBase = preset.baseUrl.replace(/\/+$/, '')
    if (normalized !== presetBase) {
      return `The ${preset.name} preset uses its own address. Pick Custom for another one.`
    }
  }
  const keyName = typeof draft.keyName === 'string' ? draft.keyName.trim() : ''
  if (keyName !== '' && !ENDPOINT_NAME_PATTERN.test(keyName)) return KEY_NAME_PROBLEM
  if (keyName === '' && !parsed.local) return KEY_REQUIRED_PROBLEM
  if (!Array.isArray(draft.models)) return MODELS_PROBLEM
  if (draft.models.length > MAX_ENDPOINT_MODELS) return MODELS_PROBLEM
  for (const model of draft.models) {
    if (typeof model !== 'string' || model.trim() === '' || model.trim().length > 200) return MODELS_PROBLEM
  }
  return null
}

function detailText(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return text.length > MAX_MODEL_DETAIL_TEXT ? text.slice(0, MAX_MODEL_DETAIL_TEXT) : text
}

function detailNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function cleanModelDetails(value, models) {
  if (!Array.isArray(value)) return []
  const allowed = new Set(models)
  const details = []
  const seen = new Set()
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const id = detailText(entry.id)
    if (id === '' || !allowed.has(id) || seen.has(id)) continue
    seen.add(id)
    details.push({
      id,
      name: detailText(entry.name) || id,
      contextLength: detailNumber(entry.contextLength),
      promptPrice: detailNumber(entry.promptPrice),
      completionPrice: detailNumber(entry.completionPrice),
      created: detailNumber(entry.created),
    })
    if (details.length >= MAX_ENDPOINT_MODELS) break
  }
  return details
}

export function modelPinsProblem(value) {
  if (!Array.isArray(value) || value.length > MAX_MODEL_PINS) return PIN_PROBLEM
  for (const pin of value) {
    if (typeof pin !== 'string') return PIN_PROBLEM
    const text = pin.trim()
    if (text === '' || text.length > MAX_MODEL_DETAIL_TEXT) return PIN_PROBLEM
  }
  return null
}

function cleanModelPins(value) {
  const pins = []
  const seen = new Set()
  for (const pin of Array.isArray(value) ? value : []) {
    if (typeof pin !== 'string') continue
    const text = pin.trim()
    if (text === '' || text.length > MAX_MODEL_DETAIL_TEXT || seen.has(text)) continue
    seen.add(text)
    pins.push(text)
    if (pins.length >= MAX_MODEL_PINS) break
  }
  return pins
}

export function readModelPins(runsFolder) {
  if (typeof runsFolder !== 'string' || runsFolder.trim() === '') return []
  let parsed
  try {
    parsed = JSON.parse(readFileSync(modelPinsFile(runsFolder), 'utf8'))
  } catch {
    return []
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.pins) ? parsed.pins : []
  return cleanModelPins(list)
}

export function saveModelPins(runsFolder, pins, { rename = renameSync } = {}) {
  const file = modelPinsFile(runsFolder)
  mkdirSync(dirname(file), { recursive: true })
  const content = `${JSON.stringify({ pins: cleanModelPins(pins) }, null, 2)}\n`
  writeFileAtomic(file, content, { rename })
}

export function cleanEndpoint(draft) {
  const models = []
  const seen = new Set()
  for (const model of draft.models) {
    const id = model.trim()
    if (seen.has(id)) continue
    seen.add(id)
    models.push(id)
  }
  const provider = draft.provider.trim()
  const preset = PROVIDERS.find((item) => item.name === provider)
  const baseUrl = preset && preset.name !== 'Custom'
    ? preset.baseUrl
    : parseBaseUrl(draft.baseUrl).url.toString().replace(/\/+$/, '')
  return {
    name: draft.name.trim(),
    provider,
    baseUrl,
    keyName: typeof draft.keyName === 'string' ? draft.keyName.trim() : '',
    approvedOrigin: typeof draft.approvedOrigin === 'string' ? draft.approvedOrigin : new URL(baseUrl).origin,
    models,
    modelDetails: cleanModelDetails(draft.modelDetails, models),
  }
}

export function readEndpoints(runsFolder, { strict = false } = {}) {
  if (typeof runsFolder !== 'string' || runsFolder.trim() === '') return []
  let parsed
  try {
    parsed = JSON.parse(readFileSync(endpointsFile(runsFolder), 'utf8'))
  } catch (error) {
    if (strict && error.code !== 'ENOENT') throw error
    return []
  }
  if (strict && !Array.isArray(parsed) && !Array.isArray(parsed?.endpoints)) throw new Error('Invalid endpoint store')
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.endpoints) ? parsed.endpoints : []
  if (strict && list.length > MAX_ENDPOINTS) throw new Error('Invalid endpoint store')
  const endpoints = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || endpointProblem(entry) !== null) {
      if (strict) throw new Error('Invalid endpoint store')
      continue
    }
    endpoints.push(cleanEndpoint(entry))
    if (endpoints.length >= MAX_ENDPOINTS) break
  }
  return endpoints
}

export function saveEndpoints(runsFolder, endpoints, { rename = renameSync } = {}) {
  const file = endpointsFile(runsFolder)
  mkdirSync(dirname(file), { recursive: true })
  const content = `${JSON.stringify({ endpoints: endpoints.map((entry) => ({ ...entry, models: [...entry.models], modelDetails: Array.isArray(entry.modelDetails) ? entry.modelDetails.map((detail) => ({ ...detail })) : [] })) }, null, 2)}\n`
  writeFileAtomic(file, content, { rename })
}

function resolveEndpoint(runsFolder, name) {
  const wanted = typeof name === 'string' ? name.trim() : ''
  if (wanted === '') return null
  return readEndpoints(runsFolder).find((entry) => entry.name === wanted) ?? null
}

async function readEndpointKey(runsFolder, keyName) {
  const name = typeof keyName === 'string' ? keyName.trim() : ''
  if (name === '') return ''
  return keyFromFile(runsFolder, name)
}

async function writeEndpointKey(runsFolder, keyName, value) {
  const name = typeof keyName === 'string' ? keyName.trim() : ''
  if (name === '') return false
  try {
    writeKey(runsFolder, name, value)
    return true
  } catch {
    return false
  }
}

function quickEndpointName(provider) {
  const text = typeof provider === 'string' ? provider.trim() : ''
  return text.replace(/[^A-Za-z0-9 _-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)
}

const MODELS_REPLY_LIMIT = 4 * 1024 * 1024
const MODELS_TOO_LARGE_PROBLEM = 'The model list was too large.'

class ReplyTooLarge extends Error {}

async function readCappedText(reader) {
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text
    bytes += value?.length ?? 0
    if (bytes > MODELS_REPLY_LIMIT) {
      await reader.cancel().catch(() => {})
      throw new ReplyTooLarge()
    }
    text += typeof value === 'string' ? value : decoder.decode(value, { stream: true })
  }
}

async function fetchEndpointModelList(endpoint, key, { fetchImpl, timeoutMs }) {
  const headers = { accept: 'application/json' }
  if (key !== '') headers.authorization = `Bearer ${key}`
  let response
  try {
    response = await fetchImpl(`${endpoint.baseUrl}/models`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError'
    return { status: timedOut ? 504 : 502, error: timedOut ? MODELS_TIMEOUT_PROBLEM : MODELS_FAILED_PROBLEM }
  }
  if (!response.ok) return { status: 502, error: MODELS_FAILED_PROBLEM }
  let data
  try {
    data = response.body?.getReader ? JSON.parse(await readCappedText(response.body.getReader())) : await response.json()
  } catch (error) {
    if (error instanceof ReplyTooLarge) return { status: 502, error: MODELS_TOO_LARGE_PROBLEM }
    return { status: 502, error: MODELS_JSON_PROBLEM }
  }
  const list = modelListFromAnswer(data).filter((item) => key === '' || !JSON.stringify(item).includes(key))
  return { models: modelIdsFromAnswer(list), modelDetails: modelDetailsFromAnswer(list) }
}

function modelListFromAnswer(data) {
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.data)) return data.data
  if (Array.isArray(data?.models)) return data.models
  return []
}

function modelDetailFromItem(item) {
  const raw = typeof item === 'string' ? { id: item } : item && typeof item === 'object' && !Array.isArray(item) ? item : null
  if (!raw) return null
  const id = detailText(raw.id)
  if (id === '') return null
  const pricing = raw.pricing && typeof raw.pricing === 'object' && !Array.isArray(raw.pricing) ? raw.pricing : {}
  return {
    id,
    name: detailText(raw.name) || id,
    contextLength: detailNumber(raw.context_length ?? raw.contextLength),
    promptPrice: detailNumber(pricing.prompt ?? pricing.input),
    completionPrice: detailNumber(pricing.completion ?? pricing.output),
    created: detailNumber(raw.created),
  }
}

export function modelDetailsFromAnswer(data) {
  const details = []
  for (const item of modelListFromAnswer(data)) {
    const detail = modelDetailFromItem(item)
    if (!detail) continue
    details.push(detail)
    if (details.length >= MAX_ENDPOINT_MODELS) break
  }
  return details
}

export function modelIdsFromAnswer(data) {
  const ids = []
  for (const item of modelListFromAnswer(data)) {
    const id = typeof item === 'string' ? item : typeof item?.id === 'string' ? item.id : ''
    if (id.trim() !== '') ids.push(id.trim())
    if (ids.length >= MAX_ENDPOINT_MODELS) break
  }
  return ids
}

export function createEndpointsApi(options = {}) {
  const runsDir = options.runsFolder ?? ''
  const sendJson = options.sendJson
  const readJsonBody = options.readJsonBody
  const notify = options.notify
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? MODELS_TIMEOUT_MS
  const readKey = options.readKey ?? readEndpointKey
  const now = options.now ?? Date.now

  const pending = new Map()
  const failed = new Map()
  const incomplete = new Map()

  function hasWindow(details, id) {
    return details.some((detail) => detail.id === id && Number.isInteger(detail.contextLength) && detail.contextLength > 0)
  }

  function saveFetched(endpoint, fetched, preserveModels = false) {
    const current = readEndpoints(runsDir)
    const currentEndpoint = current.find((entry) => entry.name === endpoint.name)
    if (!currentEndpoint || ['provider', 'baseUrl', 'keyName'].some ( (field) => currentEndpoint[field] !== endpoint[field])) return null
    if (Array.isArray(fetched.modelDetails)) {
      const details = [...new Map(fetched.modelDetails.map((detail) => [detail.id, detail])).values()].slice(0, MAX_ENDPOINT_MODELS)
      if (preserveModels) {
        const allowed = new Set(currentEndpoint.models)
        currentEndpoint.modelDetails = [...new Map([...currentEndpoint.modelDetails, ...details.filter((detail) => allowed.has(detail.id))].map((detail) => [detail.id, detail])).values()]
      } else {
        currentEndpoint.models = details.map((detail) => detail.id)
        currentEndpoint.modelDetails = details
      }
      saveEndpoints(runsDir, current)
    }
    return currentEndpoint
  }

  function refreshMissing(model, endpointName = '') {
    const time = now()
    for (const [key, expires] of incomplete) if (expires <= time) incomplete.delete(key)
    const endpoints = readEndpoints(runsDir)
    const endpoint = endpoints.find((entry) => entry.name === endpointName) ?? endpoints.find((entry) => model.startsWith(`${entry.name}/`))
    if (!endpoint) return Promise.resolve(false)
    const id = model.startsWith(`${endpoint.name}/`) ? model.slice(endpoint.name.length + 1) : model
    const modelKey = JSON.stringify([endpoint.name, id])
    if (hasWindow(endpoint.modelDetails, id)) {
      incomplete.delete(modelKey)
      return Promise.resolve(false)
    }
    if ((incomplete.get(modelKey) ?? 0) > now()) return Promise.resolve(false)
    if ((failed.get(endpoint.name) ?? 0) > now()) return Promise.resolve(false)
    const check = (work) => work.then((success) => {
      const current = readEndpoints(runsDir).find((entry) => entry.name === endpoint.name)
      if (success && !hasWindow(current?.modelDetails ?? [], id)) incomplete.set(modelKey, now() + 600000)
      else if (hasWindow(current?.modelDetails ?? [], id)) incomplete.delete(modelKey)
      return success
    })
    if (pending.has(endpoint.name)) return check(pending.get(endpoint.name))
    const work = (async () => {
      try {
        if (endpoint.keyName && endpoint.approvedOrigin !== new URL(endpoint.baseUrl).origin) throw new Error('Unapproved origin')
        const key = endpoint.keyName ? await readKey(runsDir, endpoint.keyName) : ''
        if (endpoint.keyName && !key) throw new Error('Missing key')
        const fetched = await fetchEndpointModelList(endpoint, key, { fetchImpl, timeoutMs })
        if (fetched.error || !saveFetched(endpoint, fetched, true)) throw new Error('Fetch failed')
        if (typeof notify === 'function') { notify({ topic: 'endpoints' }); notify({ topic: 'family' }) }
        return true
      } catch {
        failed.set(endpoint.name, now() + 600000)
        return false
      } finally {
        pending.delete(endpoint.name)
      }
    })()
    pending.set(endpoint.name, work)
    return check(work)
  }

  async function handle(req, res, url) {
    const path = url.pathname
    const method = req.method ?? 'GET'
    const page = Boolean(req.headers.origin)

    if (path === '/api/providers') {
      if (method !== 'GET') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      sendJson(req, res, 200, PROVIDERS.map((entry) => ({ ...entry })))
      return true
    }

    if (path === '/api/endpoints') {
      if (method === 'GET') {
        sendJson(req, res, 200, { endpoints: readEndpoints(runsDir), max: MAX_ENDPOINTS })
        return true
      }
      if (method !== 'POST') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      if (!page) {
        sendJson(req, res, 403, { error: SAVE_ORIGIN_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: SAVE_CONFIRM_PROBLEM })
        return true
      }
      const problem = endpointProblem(body)
      if (problem !== null) {
        sendJson(req, res, 400, { error: problem })
        return true
      }
      const endpoints = readEndpoints(runsDir)
      const draftName = typeof body.name === 'string' ? body.name.trim() : ''
      const savedEndpoint = endpoints.find((entry) => entry.name === draftName)
      const draft = savedEndpoint && !Array.isArray(body.modelDetails)
        ? { ...body, modelDetails: savedEndpoint.modelDetails }
        : body
      const endpoint = cleanEndpoint({ ...draft, approvedOrigin: undefined })
      const origin = new URL(endpoint.baseUrl).origin
      if (endpoint.keyName && body.approveOrigin !== true && endpoints.some((entry) => entry.keyName === endpoint.keyName) && !endpoints.some((entry) => entry.keyName === endpoint.keyName && entry.approvedOrigin === origin)) {
        sendJson(req, res, 400, { error: 'Approve this origin for the key slot first.' })
        return true
      }
      endpoint.approvedOrigin = origin
      const index = endpoints.findIndex((entry) => entry.name === endpoint.name)
      if (index === -1 && endpoints.length >= MAX_ENDPOINTS) {
        sendJson(req, res, 400, { error: TOO_MANY_PROBLEM })
        return true
      }
      if (index === -1) endpoints.push(endpoint)
      else endpoints[index] = endpoint
      saveEndpoints(runsDir, endpoints)
      if (typeof notify === 'function') notify({ topic: 'endpoints' })
      sendJson(req, res, 200, { endpoint, endpoints })
      return true
    }

    if (path === '/api/endpoints/quick') {
      if (method !== 'POST') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      if (!page) {
        sendJson(req, res, 403, { error: QUICK_ORIGIN_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: QUICK_CONFIRM_PROBLEM })
        return true
      }
      const providerName = typeof body.provider === 'string' ? body.provider.trim() : ''
      const preset = PROVIDERS.find((entry) => entry.name === providerName)
      if (!preset) {
        sendJson(req, res, 400, { error: PROVIDER_PROBLEM })
        return true
      }
      const key = typeof body.key === 'string' ? body.key : ''
      if (key.length < 1 || key.length > 500) {
        sendJson(req, res, 400, { error: QUICK_KEY_PROBLEM })
        return true
      }
      let endpoints
      try {
        endpoints = readEndpoints(runsDir, { strict: true })
      } catch {
        sendJson(req, res, 500, { error: 'The endpoint list could not be read. No key was saved.' })
        return true
      }
      const targetName = typeof body.name === 'string' ? body.name.trim() : ''
      if (targetName !== '') {
        if (!ENDPOINT_NAME_PATTERN.test(targetName)) {
          sendJson(req, res, 400, { error: NAME_PROBLEM })
          return true
        }
        if (preset.baseUrl === '') {
          sendJson(req, res, 400, { error: REPLACE_KEY_PROVIDER_PROBLEM })
          return true
        }
        const existing = endpoints.find((entry) => entry.name === targetName)
        if (!existing) {
          sendJson(req, res, 404, { error: ENDPOINT_NOT_FOUND_PROBLEM })
          return true
        }
        if (existing.provider !== providerName) {
          sendJson(req, res, 400, { error: REPLACE_KEY_PROVIDER_PROBLEM })
          return true
        }
        const keyName = typeof body.keyName === 'string' ? body.keyName.trim() : ''
        if (keyName === '' || keyName !== existing.keyName) {
          sendJson(req, res, 400, { error: REPLACE_KEY_SLOT_PROBLEM })
          return true
        }
        if (readSearchChoice(runsDir).keyName === keyName || endpoints.some((entry) => entry.name !== existing.name && entry.keyName === keyName)) {
          sendJson(req, res, 400, { error: REPLACE_KEY_SHARED_PROBLEM })
          return true
        }
        const savedKey = await writeEndpointKey(runsDir, keyName, key)
        if (!savedKey) {
          sendJson(req, res, 500, { error: QUICK_KEY_SAVE_PROBLEM })
          return true
        }
        if (typeof notify === 'function') notify({ topic: 'family' })
        sendJson(req, res, 200, {
          endpoint: {
            name: existing.name,
            provider: existing.provider,
            baseUrl: existing.baseUrl,
            keyName,
            models: existing.models.length,
          },
        })
        return true
      }
      const name = quickEndpointName(providerName)
      if (!ENDPOINT_NAME_PATTERN.test(name)) {
        sendJson(req, res, 400, { error: NAME_PROBLEM })
        return true
      }
      const index = endpoints.findIndex((entry) => entry.name === name)
      if (index === -1 && endpoints.length >= MAX_ENDPOINTS) {
        sendJson(req, res, 400, { error: TOO_MANY_PROBLEM })
        return true
      }
      const existing = index === -1 ? null : endpoints[index]
      const changedOrigin = existing && new URL(existing.baseUrl).origin !== new URL(preset.baseUrl).origin
      const searchSlot = readSearchChoice(runsDir).keyName
      const providerSlot = name
      let keyName = providerSlot
      if (existing && typeof existing.keyName === 'string' && existing.keyName.trim() !== '') {
        const slot = existing.keyName.trim()
        const isSlotShared = searchSlot === slot || endpoints.some((entry) => entry.name !== existing.name && entry.keyName === slot)
        if (!isSlotShared && !changedOrigin) {
          keyName = slot
        }
      }
      if (changedOrigin || searchSlot === keyName || endpoints.some((entry) => entry.name !== name && entry.keyName === keyName)) {
        let keys
        try {
          keys = readKeys(runsDir, { strict: true })
        } catch {
          sendJson(req, res, 500, { error: QUICK_KEY_SAVE_PROBLEM })
          return true
        }
        if (searchSlot === keyName || endpoints.some((entry) => entry.keyName === keyName) || Object.hasOwn(keys, keyName)) {
          let suffix = 2
          do {
            const number = String(suffix++)
            keyName = `${providerSlot.slice(0, 40 - number.length)}${number}`
          } while (Object.hasOwn(keys, keyName) || searchSlot === keyName || endpoints.some((entry) => entry.keyName === keyName))
        }
      }
      const draft = {
        name,
        provider: providerName,
        baseUrl: preset.baseUrl,
        keyName,
        models: existing ? [...existing.models] : [],
        modelDetails: existing ? [...existing.modelDetails] : [],
      }
      const problem = endpointProblem(draft)
      if (problem !== null) {
        sendJson(req, res, 400, { error: problem })
        return true
      }
      let keysBefore
      try {
        keysBefore = readKeys(runsDir, { strict: true })
      } catch {
        sendJson(req, res, 500, { error: QUICK_KEY_SAVE_PROBLEM })
        return true
      }
      const createdSlot = !Object.hasOwn(keysBefore, keyName)
      const savedKey = await writeEndpointKey(runsDir, keyName, key)
      if (!savedKey) {
        sendJson(req, res, 500, { error: QUICK_KEY_SAVE_PROBLEM })
        return true
      }
      const endpoint = cleanEndpoint(draft)
      if (index === -1) endpoints.push(endpoint)
      else endpoints[index] = endpoint
      try {
        saveEndpoints(runsDir, endpoints)
      } catch (error) {
        if (createdSlot) {
          try {
            const current = readEndpoints(runsDir, { strict: true })
            let search = {}
            try {
              search = JSON.parse(readFileSync(join(runsDir, 'search.json'), 'utf8'))
              if (!search || typeof search !== 'object' || Array.isArray(search)) throw new Error('Invalid search choice')
            } catch (searchError) {
              if (searchError.code !== 'ENOENT') throw searchError
            }
            const keys = readKeys(runsDir, { strict: true })
            if (!current.some((entry) => entry.keyName === keyName) && (typeof search.keyName !== 'string' || search.keyName.trim() !== keyName) && keys[keyName] === key) {
              delete keys[keyName]
              saveKeys(runsDir, keys)
            }
          } catch {}
        }
        throw error
      }
      if (typeof notify === 'function') {
        notify({ topic: 'family' })
        notify({ topic: 'endpoints' })
      }
      const fetched = await fetchEndpointModelList(endpoint, key, { fetchImpl, timeoutMs })
      let currentEndpoint
      let saveError = ''
      try {
        currentEndpoint = saveFetched(endpoint, fetched)
      } catch {
        currentEndpoint = endpoint
        saveError = 'The endpoint was saved, but the model list was not saved.'
      }
      if (!currentEndpoint) {
        sendJson(req, res, 409, { error: 'The endpoint was deleted or its connection settings changed while models were loading. No models were saved.' })
        return true
      }
      const answer = {
        endpoint: {
          name: endpoint.name,
          provider: endpoint.provider,
          baseUrl: endpoint.baseUrl,
          keyName: endpoint.keyName,
          models: currentEndpoint.models.length,
        },
      }
      if (saveError || fetched.error) answer.error = saveError || fetched.error
      sendJson(req, res, 200, answer)
      return true
    }

    const modelsMatch = /^\/api\/endpoints\/([^/]+)\/models$/.exec(path)
    if (modelsMatch) {
      if (method !== 'GET') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      const name = decodePathPart(modelsMatch[1], req, res, sendJson)
      if (name === null) return true
      const endpoint = resolveEndpoint(runsDir, name)
      if (!endpoint) {
        sendJson(req, res, 404, { error: ENDPOINT_NOT_FOUND_PROBLEM })
        return true
      }
      let key = ''
      if (endpoint.keyName !== '') {
        if (endpoint.approvedOrigin !== new URL(endpoint.baseUrl).origin) {
          sendJson(req, res, 400, { error: 'Approve this origin for the key slot first.' })
          return true
        }
        key = await readKey(runsDir, endpoint.keyName)
        if (typeof key !== 'string' || key.trim() === '') {
          sendJson(req, res, 400, { error: NO_KEY_PROBLEM })
          return true
        }
      }
      const fetched = await fetchEndpointModelList(endpoint, key, { fetchImpl, timeoutMs })
      if (fetched.error) {
        sendJson(req, res, fetched.status, { error: fetched.error })
        return true
      }
      sendJson(req, res, 200, { models: fetched.models, modelDetails: fetched.modelDetails })
      return true
    }

    const deleteMatch = /^\/api\/endpoints\/([^/]+)\/delete$/.exec(path)
    if (deleteMatch) {
      if (method !== 'POST') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      if (!page) {
        sendJson(req, res, 403, { error: DELETE_ORIGIN_PROBLEM })
        return true
      }
      const name = decodePathPart(deleteMatch[1], req, res, sendJson)
      if (name === null) return true
      const endpoints = readEndpoints(runsDir)
      const index = endpoints.findIndex((entry) => entry.name === name)
      if (index === -1) {
        sendJson(req, res, 404, { error: ENDPOINT_NOT_FOUND_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: DELETE_CONFIRM_PROBLEM })
        return true
      }
      endpoints.splice(index, 1)
      saveEndpoints(runsDir, endpoints)
      if (typeof notify === 'function') notify({ topic: 'endpoints' })
      sendJson(req, res, 200, { ok: true, deleted: name, endpoints })
      return true
    }

    return false
  }

  return { handle, refreshMissing }
}

export function createModelPinsApi(options = {}) {
  const runsDir = options.runsFolder ?? ''
  const sendJson = options.sendJson
  const readJsonBody = options.readJsonBody

  async function handle(req, res, url) {
    if (url.pathname !== '/api/model-pins') return false
    const method = req.method ?? 'GET'

    if (method === 'GET') {
      sendJson(req, res, 200, { pins: readModelPins(runsDir) })
      return true
    }

    if (method !== 'PUT') {
      sendJson(req, res, 405, { error: 'Method not allowed.' })
      return true
    }

    if (!req.headers.origin) {
      sendJson(req, res, 403, { error: PIN_ORIGIN_PROBLEM })
      return true
    }

    const body = await readJsonBody(req, res)
    if (body === null) return true

    const problem = modelPinsProblem(body.pins)
    if (problem !== null) {
      sendJson(req, res, 400, { error: problem })
      return true
    }

    const pins = cleanModelPins(body.pins)
    saveModelPins(runsDir, pins)
    sendJson(req, res, 200, { ok: true, pins })
    return true
  }

  return { handle }
}
