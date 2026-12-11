import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import EndpointsPanel from '../src/ui/EndpointsPanel.jsx'
import Hud from '../src/ui/Hud.jsx'
import Inspector from '../src/ui/Inspector.jsx'
import McpSettings from '../src/ui/McpSettings.jsx'
import { useHarnessModels } from '../src/ui/ModelRefresh.jsx'
import { buttonWithText, click, settle, withDom } from './helpers/uiDom.js'

const message = 'Unlock owner controls to see this.'
const endpoint = { name: 'Local', provider: 'Custom', baseUrl: 'http://localhost:1234', keyName: '', models: [] }

function fakeClient(status) {
  let unlocked = false
  const listeners = new Set()
  const client = {
    ownerStatus: vi.fn(() => status === 'error' ? Promise.reject(new Error('offline')) : Promise.resolve({ pairing: status })),
    ownerSession: {
      unlocked: () => unlocked,
      ownerRequired: () => false,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    },
    harnessModels: vi.fn(async () => ({ models: [] })),
    endpointModels: vi.fn(async () => ({ models: [] })),
    endpoints: vi.fn(async () => [endpoint]),
    saveEndpoint: vi.fn(async () => ({})),
    mcpServers: vi.fn(async () => ({ servers: [] })),
    mcpTools: vi.fn(async () => ({ tools: [] })),
    fileInfo: vi.fn(async () => ({ text: 'preview', size: 7 })),
  }
  return { client, unlock: () => { unlocked = true; listeners.forEach((listener) => listener()) } }
}

function Harness({ client }) {
  const models = useHarnessModels({ client, harness: 'codex' })
  return <p>{models.error}</p>
}

const cases = [
  { name: 'harness models', method: 'harnessModels', render: (client) => <Harness client={client} /> },
  { name: 'endpoint models', method: 'endpointModels', render: (client) => <EndpointsPanel client={client} initialEndpoints={[endpoint]} initialProviders={[]} />, button: 'Refresh models' },
  { name: 'MCP servers', method: 'mcpServers', render: (client) => <McpSettings client={client} /> },
  { name: 'MCP tools', method: 'mcpTools', render: (client) => <McpSettings client={client} />, button: 'Refresh tools' },
  { name: 'file preview', method: 'fileInfo', render: (client) => <Inspector client={client} bridge target={{ kind: 'file', id: 'src/example.js' }} /> },
]

for (const item of cases) {
  describe(item.name, () => {
    it('holds the read while locked and permits it after unlock', async () => {
      const { client, unlock } = fakeClient(true)
      await withDom(async ({ container, root }) => {
        await act(async () => root.render(item.render(client)))
        await settle()
        expect(container.textContent).toContain(message)
        if (item.button) {
          const button = buttonWithText(container, item.button)
          if (button) expect(button.getAttribute('disabled')).not.toBeNull()
        }
        expect(client[item.method]).not.toHaveBeenCalled()
        await act(async () => unlock())
        await settle()
        expect(container.textContent).not.toContain(message)
        if (item.button) await click(root, buttonWithText(container, item.button))
        await settle()
        expect(client[item.method]).toHaveBeenCalled()
      })
    })

    for (const [label, status] of [['pairing is off', false], ['status fails', 'error']]) {
      it(`reads when ${label}`, async () => {
        const { client } = fakeClient(status)
        await withDom(async ({ container, root }) => {
          await act(async () => root.render(item.render(client)))
          await settle()
          expect(container.textContent).not.toContain(message)
          if (item.button) await click(root, buttonWithText(container, item.button))
          await settle()
          expect(client[item.method]).toHaveBeenCalled()
        })
      })
    }
  })
}

describe('Settings owner control', () => {
  for (const width of [600, 1280]) {
    it(`places the unlock control below the header at ${width}px`, async () => {
      const { client } = fakeClient(true)
      await withDom(async ({ container, root, window }) => {
        window.localStorage.setItem('machineroom.guide', '1')
        window.innerWidth = width
        globalThis.document.getElementById = () => null
        await act(async () => root.render(<Hud client={client} mode="replay" snapshot={{ agents: [], log: [], position: 0, duration: 60 }} speeds={[1]} />))
        await act(async () => window.dispatchEvent(new window.CustomEvent('machineroom:open-settings')))
        await settle()
        const panel = container.querySelector('.hud-settings')
        const header = panel.querySelector('.hud-settings-header')
        const unlock = panel.querySelector('.owner-unlock')
        expect(header).not.toBeNull()
        expect(unlock).not.toBeNull()
        expect(panel.children.indexOf(unlock)).toBeGreaterThan(panel.children.indexOf(header))
      })
    })
  }
})

