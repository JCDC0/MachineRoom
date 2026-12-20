import { act, createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PROVIDERS } from '../server/endpoints.js'
import { MOCK_PROVIDERS, createMockClient } from '../src/control/mock.js'
import EndpointsPanel, {
  ENDPOINT_BASE_URL_PROBLEM,
  ENDPOINT_KEY_PROBLEM,
  ENDPOINT_KEY_NAME_PROBLEM,
  ENDPOINT_MODELS_PROBLEM,
  ENDPOINT_NAME_PROBLEM,
  QUICK_KEY_PROBLEM,
  QUICK_PROVIDER_PROBLEM,
  baseUrlForProvider,
  endpointDraftProblem,
  modelsFromText,
  quickConfirmText,
  quickKeyProblem,
  quickProviders,
  quickSavedText,
} from '../src/ui/EndpointsPanel.jsx'
import { buttonWithText, click, settle, type, withDom } from './helpers/uiDom.js'

const ENDPOINTS = [
  {
    name: 'Local Ollama',
    provider: 'Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    keyName: '',
    models: ['llama3.3', 'qwen3'],
  },
  {
    name: 'OpenRouter Work',
    provider: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyName: 'openrouter',
    models: ['deepseek/deepseek-v4.1-flash-1017'],
  },
]

function renderPanel(props = {}) {
  return renderToString(
    createElement(EndpointsPanel, {
      client: createMockClient({ latencyMs: 0 }),
      initialEndpoints: ENDPOINTS,
      initialProviders: PROVIDERS,
      ...props,
    }),
  )
}

function endpointRow(container, name) {
  return [...container.querySelectorAll('.endpoints-row')].find(
    (row) => row.querySelector('.endpoints-name')?.textContent === name,
  )
}

describe('endpoint form helpers', () => {
  it('fills the base URL from the provider preset', () => {
    expect(baseUrlForProvider(PROVIDERS, 'OpenRouter')).toBe('https://openrouter.ai/api/v1')
    expect(baseUrlForProvider(PROVIDERS, 'Ollama')).toBe('http://127.0.0.1:11434/v1')
    expect(baseUrlForProvider(PROVIDERS, 'Custom')).toBe('')
  })

  it('reads one model per line and drops blank and repeated lines', () => {
    expect(modelsFromText(' alpha\n\nbeta \nalpha\n')).toEqual(['alpha', 'beta'])
    expect(modelsFromText('')).toEqual([])
  })

  it('refuses a bad name, a remote http URL, a remote endpoint with no key and too many models', () => {
    const base = {
      name: 'Work',
      provider: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      keyName: 'openrouter',
      models: ['alpha'],
    }
    expect(endpointDraftProblem({ ...base, name: 'Work/one' }, PROVIDERS)).toBe(ENDPOINT_NAME_PROBLEM)
    expect(endpointDraftProblem({ ...base, baseUrl: 'http://192.168.1.4/v1' }, PROVIDERS)).toBe(ENDPOINT_BASE_URL_PROBLEM)
    expect(endpointDraftProblem({ ...base, keyName: '' }, PROVIDERS)).toBe(ENDPOINT_KEY_PROBLEM)
    expect(endpointDraftProblem({ ...base, keyName: 'bad/slot' }, PROVIDERS)).toBe(ENDPOINT_KEY_NAME_PROBLEM)
    expect(endpointDraftProblem({ ...base, models: Array.from({ length: 1001 }, (_, index) => `m-${index}`) }, PROVIDERS)).toBe(
      ENDPOINT_MODELS_PROBLEM,
    )
    expect(endpointDraftProblem(base, PROVIDERS)).toBeNull()
  })
})

describe('the quick direct API form', () => {
  it('puts OpenRouter first and leaves out a provider with no base URL', () => {
    const providers = [
      { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
      { name: 'Custom', baseUrl: '' },
      { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
      { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
    ]
    expect(quickProviders(providers).map((entry) => entry.name)).toEqual(['OpenRouter', 'OpenAI'])
  })

  it('asks before it saves the key and counts the models it loaded', () => {
    expect(quickConfirmText('OpenRouter')).toBe('Save the OpenRouter key and load its models?')
    expect(quickSavedText({ endpoint: { models: 3 } }, 'OpenRouter')).toBe('Saved OpenRouter, 3 models.')
    expect(quickSavedText({ endpoint: { models: 1 } }, 'Brave')).toBe('Saved Brave, 1 model.')
    expect(quickSavedText({ endpoint: { models: 3 }, error: 'The endpoint did not answer its model list.' }, 'OpenRouter')).toBe(
      'The endpoint did not answer its model list.',
    )
  })

  it('checks the provider and the key', () => {
    expect(quickKeyProblem('', 'sk-test')).toBe(QUICK_PROVIDER_PROBLEM)
    expect(quickKeyProblem('OpenRouter', '')).toBe(QUICK_KEY_PROBLEM)
    expect(quickKeyProblem('OpenRouter', 'x'.repeat(501))).toBe('Keep the key to 500 characters.')
    expect(quickKeyProblem('OpenRouter', 'sk-test')).toBeNull()
  })

  it('names the endpoint in a key replacement', () => {
    expect(quickConfirmText('OpenRouter', 'Work')).toBe('Save the Work key?')
  })
})

describe('EndpointsPanel', () => {
  it('asks to approve a refused origin and saves same-origin edits without approval', async () => {
    const endpoint = { name: 'Work', provider: 'Custom', baseUrl: 'https://old.example/v1', keyName: 'shared', models: [] }
    const calls = []
    const client = {
      providers: async () => PROVIDERS,
      endpoints: async () => [endpoint],
      keys: async () => [{ name: 'shared' }],
      saveEndpoint: async (draft) => {
        calls.push(draft)
        if (new URL(draft.baseUrl).origin !== 'https://old.example' && !draft.approveOrigin) {
          throw new Error('Approve this origin for the key slot first.')
        }
      },
    }
    await withDom(async ({ container, root }) => {
      await act(async () => root.render(createElement(EndpointsPanel, { client, initialProviders: PROVIDERS, initialEndpoints: [endpoint], initialOpen: true })))
      await settle()
      await type(root, container.querySelector('#endpoints-provider'), 'Custom')
      await type(root, container.querySelector('#endpoints-name'), 'Work')
      await type(root, container.querySelector('#endpoints-key'), 'shared')
      await type(root, container.querySelector('#endpoints-base-url'), 'https://old.example/other')
      await click(root, buttonWithText(container, 'Save'))
      await click(root, buttonWithText(container, 'Save endpoint'))
      await settle()
      expect(buttonWithText(container, 'Approve')).toBeNull()
      expect(calls[0].approveOrigin).toBeUndefined()
      await click(root, buttonWithText(container, 'Custom endpoint'))
      await type(root, container.querySelector('#endpoints-provider'), 'Custom')
      await type(root, container.querySelector('#endpoints-name'), 'Work')
      await type(root, container.querySelector('#endpoints-key'), 'shared')
      await type(root, container.querySelector('#endpoints-base-url'), 'https://new.example/v1')
      await click(root, buttonWithText(container, 'Save'))
      await click(root, buttonWithText(container, 'Save endpoint'))
      await settle()
      const card = container.querySelector('.endpoints-confirm')
      expect(card.textContent).toContain('shared')
      expect(card.textContent).toContain('https://new.example')
      expect(calls[1].approveOrigin).toBeUndefined()
      await click(root, buttonWithText(card, 'Approve'))
      await settle()
      expect(calls[2]).toEqual({ ...calls[1], approveOrigin: true })
    })
  })

  it('lists the saved endpoints with their name, provider and model count', () => {
    const html = renderPanel()
    expect(html).toContain('Direct API')
    expect(html).toContain('Save key')
    expect(html).toContain('id="endpoints-quick-provider"')
    expect(html).toContain('id="endpoints-quick-key"')
    expect(html).toContain('Local Ollama')
    expect(html).toContain('Ollama')
    expect(html).toContain('2 models')
    expect(html).toContain('OpenRouter Work')
    expect(html).toContain('Refresh models')
    expect(html).toContain('Replace key')
    expect(html).toContain('Delete')
    expect(html).not.toContain('http://127.0.0.1:11434/v1')
  })

  it('keeps the custom endpoint form folded until it opens', () => {
    const folded = renderPanel()
    expect(folded).toContain('Custom endpoint')
    expect(folded).not.toContain('id="endpoints-name"')
    const open = renderPanel({ initialOpen: true, initialKeys: ['openrouter', 'local'] })
    expect(open).toContain('id="endpoints-provider"')
    expect(open).toContain('https://openrouter.ai/api/v1')
    expect(open).toContain('No key (local server)')
    expect(open).toContain('>openrouter<')
    expect(open).toContain('id="endpoints-models"')
    expect(open).toContain('>Save<')
  })

  it('does not show a saved key value', async () => {
    const client = {
      providers: async () => PROVIDERS,
      endpoints: async () => [],
      keys: async () => [{ name: 'openrouter', value: 'slot-secret' }],
    }
    await withDom(async ({ container, root }) => {
      await act(async () => {
        root.render(
          createElement(EndpointsPanel, {
            client,
            initialProviders: PROVIDERS,
            initialEndpoints: [],
            initialOpen: true,
          })
        )
      })
      await settle()

      const slots = container.querySelector('#endpoints-key').querySelectorAll('option')
      expect(slots.map((option) => option.getAttribute('value'))).toEqual(['', 'openrouter'])
      expect(container.textContent).not.toContain('slot-secret')
    })
  })

  it('replaces the key on the row it was clicked on and names that endpoint', async () => {
    const endpoints = [
      {
        name: 'Work',
        provider: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        keyName: 'Work',
        models: ['alpha'],
      },
      {
        name: 'OpenRouter',
        provider: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        keyName: 'OpenRouter',
        models: ['beta'],
      },
    ]
    const calls = []
    const client = {
      providers: async () => PROVIDERS,
      endpoints: async () => endpoints,
      keys: async () => [{ name: 'Work' }, { name: 'OpenRouter' }],
      quickEndpoint: async (payload) => {
        calls.push(payload)
        return { endpoint: { name: payload.name, models: 1 } }
      },
    }
    await withDom(async ({ container, root }) => {
      await act(async () => {
        root.render(
          createElement(EndpointsPanel, {
            client,
            initialProviders: PROVIDERS,
            initialEndpoints: endpoints,
          })
        )
      })
      await settle()

      await click(root, buttonWithText(endpointRow(container, 'Work'), 'Replace key'))
      expect(container.textContent).toContain('Replacing the key for Work.')
      await type(root, container.querySelector('#endpoints-quick-key'), 'sk-work')
      await click(root, buttonWithText(container.querySelector('.endpoints-quick'), 'Save key'))
      const card = container.querySelector('.endpoints-confirm')
      expect(card.textContent).toContain('Save the Work key?')
      await click(root, buttonWithText(card, 'Save key'))
      await settle()

      expect(calls).toEqual([
        { provider: 'OpenRouter', key: 'sk-work', confirmed: true, name: 'Work', keyName: 'Work' },
      ])
      expect(container.textContent).toContain('Saved the Work key.')
    })
  })

  it('disables Replace key on a row with no provider preset and says why', async () => {
    const custom = {
      name: 'Custom One',
      provider: 'Custom',
      baseUrl: 'https://custom.example/v1',
      keyName: 'custom',
      models: [],
    }
    const client = {
      providers: async () => PROVIDERS,
      endpoints: async () => [custom],
      keys: async () => [],
    }
    await withDom(async ({ container, root }) => {
      await act(async () => {
        root.render(
          createElement(EndpointsPanel, {
            client,
            initialProviders: PROVIDERS,
            initialEndpoints: [custom],
          })
        )
      })
      await settle()

      const row = endpointRow(container, 'Custom One')
      expect(buttonWithText(row, 'Replace key').getAttribute('disabled')).not.toBeNull()
      expect(row.textContent).toContain('This endpoint has no provider preset to replace its key.')
    })
  })

  it('opens an endpoint model list with its details and pins the model', async () => {
    const endpoint = {
      ...ENDPOINTS[1],
      modelDetails: [
        {
          id: 'deepseek/deepseek-v4.1-flash-1017',
          name: 'DeepSeek V4.1 Flash',
          contextLength: 128000,
          promptPrice: 0.00000027,
          completionPrice: 0.0000011,
          created: 1767225600,
        },
      ],
    }
    const calls = []
    const client = {
      providers: async () => PROVIDERS,
      endpoints: async () => [endpoint],
      keys: async () => [],
      modelPins: async () => [],
      saveModelPins: async (payload) => {
        calls.push(payload)
        return { ok: true, pins: payload.pins }
      },
    }
    await withDom(async ({ container, root }) => {
      await act(async () => {
        root.render(
          createElement(EndpointsPanel, {
            client,
            initialProviders: PROVIDERS,
            initialEndpoints: [endpoint],
          })
        )
      })
      const trigger = container.querySelector('button[aria-label="Models for OpenRouter Work: 1 model"]')
      expect(trigger).not.toBeNull()
      expect(trigger.textContent).toContain('1 model')
      await click(root, trigger)
      const row = container.querySelector('.mr-picker-row')
      expect(row.textContent).toContain('DeepSeek V4.1 Flash')
      expect(row.textContent).not.toContain('deepseek/deepseek-v4.1-flash-1017')
      expect(row.querySelector('.mr-picker-pick').getAttribute('title')).toBe('deepseek/deepseek-v4.1-flash-1017')
      expect(row.textContent).toContain('128K')
      expect(row.textContent).toContain('$0.27 / $1.10')
      expect(row.textContent).toContain('2026-01')
      await click(root, row.querySelector('.mr-picker-pin'))
      await settle()
      expect(calls).toEqual([{ pins: ['deepseek/deepseek-v4.1-flash-1017'] }])
    })
  })

  it('saves the model details from the same answer as a refresh', async () => {
    const endpoint = {
      ...ENDPOINTS[1],
      modelDetails: [{ id: 'old', name: 'Old', contextLength: 1, promptPrice: 1, completionPrice: 1, created: 1 }],
    }
    const fresh = [
      { id: 'alpha', name: 'Alpha', contextLength: 128000, promptPrice: 1, completionPrice: 2, created: 3 },
      { id: 'beta', name: 'Beta', contextLength: 64000, promptPrice: 4, completionPrice: 5, created: 6 },
    ]
    const saved = []
    const client = {
      providers: async () => PROVIDERS,
      endpoints: async () => [endpoint],
      keys: async () => [],
      endpointModels: async () => ({ models: ['alpha', 'beta'], modelDetails: fresh }),
      saveEndpoint: async (draft) => {
        saved.push(draft)
        return { endpoint: draft, endpoints: [endpoint] }
      },
    }
    await withDom(async ({ container, root }) => {
      await act(async () => {
        root.render(
          createElement(EndpointsPanel, {
            client,
            initialProviders: PROVIDERS,
            initialEndpoints: [endpoint],
          })
        )
      })
      await settle()
      await click(root, buttonWithText(container, 'Refresh models'))
      await settle()
      expect(saved).toEqual([{ ...endpoint, models: ['alpha', 'beta'], modelDetails: fresh, confirmed: true }])
    })
  })

  it('retries a failed endpoint read and shows endpoints once it succeeds', async () => {
    let calls = 0
    let fail = true
    const client = {
      providers: async () => PROVIDERS,
      endpoints: async () => {
        calls += 1
        if (fail) throw new Error('Could not read endpoints.')
        return ENDPOINTS
      },
      keys: async () => [],
    }
    await withDom(async ({ container, root }) => {
      await act(async () => {
        root.render(createElement(EndpointsPanel, { client }))
      })
      await settle()

      const error = container.querySelector('.endpoints-error')
      const retry = buttonWithText(container, 'Retry')
      expect(error).not.toBeNull()
      expect(error.textContent).toBe('Could not read endpoints.')
      expect(retry).not.toBeNull()
      expect(retry.parentNode).toBe(error.parentNode)

      fail = false
      await click(root, retry)
      await settle()

      expect(calls).toBe(2)
      expect(endpointRow(container, 'Local Ollama')).not.toBeNull()
      expect(endpointRow(container, 'OpenRouter Work')).not.toBeNull()
      expect(container.querySelector('.endpoints-error')).toBeNull()
      expect(buttonWithText(container, 'Retry')).toBeNull()
    })
  })

  it('keeps the error and Retry button when retrying the endpoint read fails again', async () => {
    let calls = 0
    let message = 'Could not read endpoints.'
    const client = {
      providers: async () => PROVIDERS,
      endpoints: async () => {
        calls += 1
        throw new Error(message)
      },
      keys: async () => [],
    }
    await withDom(async ({ container, root }) => {
      await act(async () => {
        root.render(createElement(EndpointsPanel, { client }))
      })
      await settle()

      expect(container.querySelector('.endpoints-error').textContent).toBe('Could not read endpoints.')
      expect(buttonWithText(container, 'Retry')).not.toBeNull()

      message = 'Still cannot read endpoints.'
      await click(root, buttonWithText(container, 'Retry'))
      await settle()

      expect(calls).toBe(2)
      expect(container.querySelector('.endpoints-error').textContent).toBe('Still cannot read endpoints.')
      const retry = buttonWithText(container, 'Retry')
      expect(retry).not.toBeNull()
      expect(retry.getAttribute('disabled')).toBeNull()
    })
  })
})

describe('endpoint mock methods', () => {
  it('keeps its provider list the same as the bridge presets', () => {
    expect(MOCK_PROVIDERS).toEqual(PROVIDERS)
  })

  it('answers providers, endpoints, save, models and delete', async () => {
    const client = createMockClient({ latencyMs: 0 })
    expect(await client.providers()).toEqual(PROVIDERS)
    expect((await client.endpoints()).map((entry) => entry.name)).toEqual(['Local Ollama', 'OpenRouter Work'])
    expect(await client.endpointModels('Local Ollama')).toEqual(['llama3.3', 'qwen3'])
    const saved = await client.saveEndpoint({
      name: 'Groq Work',
      provider: 'Groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      keyName: 'groq',
      models: ['llama-3.3-70b'],
      confirmed: true,
    })
    expect(saved.endpoint).toMatchObject({ name: 'Groq Work', models: ['llama-3.3-70b'] })
    expect((await client.endpoints()).some((entry) => entry.name === 'Groq Work')).toBe(true)
    await client.deleteEndpoint({ name: 'Groq Work', confirmed: true })
    expect((await client.endpoints()).some((entry) => entry.name === 'Groq Work')).toBe(false)
    await expect(client.saveEndpoint({ name: 'No', confirmed: false })).rejects.toThrow('Confirm saving the endpoint first.')
  })

  it('saves and reads model pins', async () => {
    const client = createMockClient({ latencyMs: 0 })
    expect(await client.modelPins()).toEqual([])
    const saved = await client.saveModelPins({ pins: ['alpha', 'beta', 'alpha'] })
    expect(saved).toEqual({ ok: true, pins: ['alpha', 'beta'] })
    expect(await client.modelPins()).toEqual(['alpha', 'beta'])
    await expect(client.saveModelPins({ pins: ['x'.repeat(201)] })).rejects.toThrow(
      'A pin is a model name of at most 200 characters.'
    )
    expect(await client.modelPins()).toEqual(['alpha', 'beta'])
  })

  it('saves the quick key, endpoint and three models without the key', async () => {
    const client = createMockClient({ latencyMs: 0 })
    await expect(client.quickEndpoint({ provider: 'OpenRouter', key: 'sk-test', confirmed: false })).rejects.toThrow(
      'Confirm saving the key first.',
    )
    await expect(client.quickEndpoint({ provider: 'Custom', key: 'sk-test', confirmed: true })).rejects.toThrow(
      'Choose a provider from the list.',
    )
    const answer = await client.quickEndpoint({ provider: 'OpenRouter', key: 'sk-test', confirmed: true })
    expect(answer.endpoint).toMatchObject({
      name: 'OpenRouter',
      provider: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      keyName: 'OpenRouter',
      models: 3,
    })
    expect(JSON.stringify(answer)).not.toContain('sk-test')
    const endpoint = (await client.endpoints()).find((entry) => entry.name === 'OpenRouter')
    expect(endpoint.models).toHaveLength(3)
    const direct = await client.harnessModels({ harness: 'machineroom' })
    expect(direct.models.some((model) => model.id === 'OpenRouter/flash')).toBe(true)
    expect(direct.models.some((model) => model.label === 'flash (OpenRouter)')).toBe(true)
  })
})
