import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createOwnerSession } from '../src/control/ownerSession.js'
import EndpointsPanel from '../src/ui/EndpointsPanel.jsx'
import Hud from '../src/ui/Hud.jsx'
import Inspector from '../src/ui/Inspector.jsx'
import McpSettings from '../src/ui/McpSettings.jsx'
import { useHarnessModels } from '../src/ui/ModelRefresh.jsx'
import OwnerUnlock from '../src/ui/OwnerUnlock.jsx'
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

describe('Owner status recovery', () => {
  it('shows the unlock form and holds reads after a rejected status read followed by an owner 401', async () => {
    const base = 'http://bridge-recover'
    const session = createOwnerSession({ setTimer: () => 1, clearTimer: () => {} })
    session.select(base)
    let failInitial = true
    const retryResolvers = []
    let resolveUnauthorized
    const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    const client = {
      ownerSession: session,
      ownerStatus: vi.fn(() => {
        if (failInitial) return Promise.reject(new Error('offline'))
        return new Promise((resolve) => { retryResolvers.push(resolve) })
      }),
      pairOwner: (value) => session.pair(base, value, async () => jsonResponse({
        credential: ['fake', 'owner', 'cred'].join('-'),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      })),
      harnessModels: vi.fn(async (harness) => {
        const res = await session.request(base, `/api/harnesses/${harness}/models`, {}, () => {
          if (session.unlocked()) return Promise.resolve(jsonResponse({ models: [{ id: 'm1', name: 'Model 1' }] }))
          return new Promise((resolve) => { resolveUnauthorized = () => resolve(jsonResponse({ error: 'Unlock the room to do this.', owner: true }, 401)) })
        })
        if (!res.ok) throw new Error('Unlock the room to do this.')
        return res.json()
      }),
    }

    await withDom(async ({ container, root }) => {
      await act(async () => root.render(<><OwnerUnlock client={client} /><Harness client={client} /></>))
      await settle()
      expect(container.querySelector('.owner-unlock')).toBeNull()
      expect(client.ownerStatus).toHaveBeenCalledTimes(2)
      expect(client.harnessModels).toHaveBeenCalledTimes(1)

      failInitial = false
      await act(async () => resolveUnauthorized())
      await settle()
      expect(client.ownerStatus).toHaveBeenCalledTimes(4)
      expect(container.querySelector('.owner-unlock')?.querySelector('form')).not.toBeNull()
      expect(container.textContent).toContain(message)
      expect(client.harnessModels).toHaveBeenCalledTimes(1)

      await act(async () => {
        for (const resolve of retryResolvers.splice(0)) resolve({ pairing: true })
      })
      await settle()
      expect(container.querySelector('.owner-unlock')?.querySelector('form')).not.toBeNull()
      expect(container.textContent).toContain(message)
      expect(client.harnessModels).toHaveBeenCalledTimes(1)

      await act(async () => { await client.pairOwner(['pairing', 'value', 'for', 'recovery'].join('-')) })
      await settle()
      expect(container.querySelector('.owner-unlock')?.querySelector('form')).toBeNull()
      expect(container.textContent).toContain('Unlocked')
      expect(container.textContent).not.toContain(message)
      expect(client.harnessModels).toHaveBeenCalledTimes(2)
    })
  })
})

