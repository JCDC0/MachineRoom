import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, createElement } from 'react'
import { parse } from 'postcss'
import { describe, expect, it, vi } from 'vitest'
import { createOwnerSession } from '../src/control/ownerSession.js'
import EndpointsPanel from '../src/ui/EndpointsPanel.jsx'
import Hud from '../src/ui/Hud.jsx'
import Inspector from '../src/ui/Inspector.jsx'
import McpSettings from '../src/ui/McpSettings.jsx'
import { OWNER_LOCKED_TEXT, OWNER_VIEW_ONLY_TEXT, useHarnessModels } from '../src/ui/ModelRefresh.jsx'
import SetupCard from '../src/ui/SetupCard.jsx'
import { lensStatus } from '../src/ui/lens.js'
import { sessionAge, sessionRows } from '../src/ui/sidebar.js'
import { buttonWithText, click, settle, type, withDom } from './helpers/uiDom.js'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const CSS = readFileSync(join(ROOT, 'src', 'styles.css'), 'utf8')
const SNAPSHOT = { agents: [], log: [], position: 0, duration: 60 }
const UNCHOSEN_LANES = {
  chosen: false,
  max: 2,
  lanes: [
    { key: 'alpha', name: 'Alpha', active: false },
    { key: 'beta', name: 'Beta', active: false },
  ],
}
const ENDPOINT = { name: 'Local', provider: 'Custom', baseUrl: 'http://localhost:1234', keyName: '', models: [] }

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeRoomClient({ base, pairing, failStatus = false }) {
  const session = createOwnerSession({ setTimer: () => 1, clearTimer: () => {} })
  session.select(base)
  const counts = {
    ownerStatus: 0,
    lanes: 0,
    teams: 0,
    projects: 0,
    setActiveLanes: 0,
    harnessModels: 0,
    endpoints: 0,
    endpointModels: 0,
    mcpServers: 0,
    mcpTools: 0,
    fileInfo: 0,
  }
  const fakeFetch = vi.fn(async (url) => {
    const target = String(url)
    if (target.endsWith('/api/owner/status')) {
      counts.ownerStatus += 1
      if (failStatus) return jsonResponse({ error: 'offline' }, 500)
      return jsonResponse({ pairing })
    }
    if (target.endsWith('/api/owner/pair')) {
      return jsonResponse({
        credential: ['audit', 'owner', 'cred'].join('-'),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      })
    }
    if (session.unlocked()) return jsonResponse({ ok: true })
    if (pairing === false) {
      return jsonResponse({ error: OWNER_VIEW_ONLY_TEXT, owner: true }, 401)
    }
    return jsonResponse({ error: 'Unlock the room to do this.', owner: true }, 401)
  })
  async function ownerRequest(path, options) {
    const res = await session.request(base, path, options, fakeFetch)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.error || 'Request failed.')
    }
    return res.json()
  }
  const client = {
    ownerSession: session,
    ownerStatus: () => session.status(base, fakeFetch),
    pairOwner: (value) => session.pair(base, value, fakeFetch),
    lanes: vi.fn(async () => {
      counts.lanes += 1
      return UNCHOSEN_LANES
    }),
    teams: vi.fn(async () => {
      counts.teams += 1
      return { teams: [] }
    }),
    projects: vi.fn(async () => {
      counts.projects += 1
      return { current: { path: '/work/proj', name: 'proj', git: true }, recent: [], folders: [] }
    }),
    setActiveLanes: vi.fn(async (payload) => {
      counts.setActiveLanes += 1
      return ownerRequest('/api/lanes/active', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    }),
    harnessModels: vi.fn(async (harness) => {
      counts.harnessModels += 1
      await ownerRequest(`/api/harnesses/${harness}/models`)
      return { models: [{ id: 'm1', name: 'Model 1' }] }
    }),
    endpoints: vi.fn(async () => {
      counts.endpoints += 1
      await ownerRequest('/api/endpoints')
      return [ENDPOINT]
    }),
    endpointModels: vi.fn(async () => {
      counts.endpointModels += 1
      await ownerRequest('/api/endpoints/Local/models')
      return { models: [] }
    }),
    mcpServers: vi.fn(async () => {
      counts.mcpServers += 1
      await ownerRequest('/api/mcp/servers')
      return { servers: [] }
    }),
    mcpTools: vi.fn(async () => {
      counts.mcpTools += 1
      await ownerRequest('/api/mcp/tools')
      return { tools: [] }
    }),
    fileInfo: vi.fn(async () => {
      counts.fileInfo += 1
      await ownerRequest('/api/file?path=src/example.js')
      return { text: 'preview', size: 7 }
    }),
  }
  return { client, counts, session }
}

function Harness({ client }) {
  const models = useHarnessModels({ client, harness: 'codex' })
  return createElement('p', { className: 'model-error' }, models.error)
}

function renderHud(root, window, client) {
  window.innerWidth = 1280
  globalThis.document.getElementById = () => null
  return act(async () => {
    root.render(createElement(Hud, {
      client,
      mode: 'live',
      snapshot: SNAPSHOT,
      speeds: [1],
    }))
  })
}

describe('P1058 SetupCard in locked and view-only rooms', () => {
  it('holds OwnerUnlock inside SetupCard in a locked room and lets Start work right after unlock', async () => {
    const { client, counts } = makeRoomClient({ base: 'http://bridge-audit-2', pairing: true })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, client)
      await settle(6)
      const setup = container.querySelector('.mr-setup')
      expect(setup).not.toBeNull()
      const unlock = setup.querySelector('.owner-unlock')
      expect(unlock).not.toBeNull()
      expect(unlock.querySelector('form')).not.toBeNull()
      expect(counts.ownerStatus).toBe(1)
      expect(counts.lanes).toBe(2)
      expect(counts.teams).toBe(1)
      expect(counts.projects).toBe(3)

      const start = buttonWithText(setup, 'Start fresh with 2 agents')
      await click(root, start)
      await settle(6)
      expect(counts.setActiveLanes).toBe(1)
      expect(setup.textContent).toContain('Unlock the room to do this.')
      expect(container.querySelector('.hud-settings')).toBeNull()

      const input = unlock.querySelector('input')
      await type(root, input, ['pairing', 'value', 'for', 'audit'].join('-'))
      await act(async () => {
        unlock.querySelector('form').dispatchEvent({ type: 'submit', preventDefault() {} })
      })
      await settle(6)
      expect(setup.textContent).toContain('Unlocked')
      expect(setup.textContent).not.toContain('Unlock the room to do this.')

      await click(root, buttonWithText(setup, 'Start fresh with 2 agents'))
      await settle(6)
      expect(counts.setActiveLanes).toBe(2)
      expect(container.querySelector('.mr-setup')).toBeNull()
      expect(counts.ownerStatus).toBe(1)
    })
  })

  it('skips SetupCard in a view-only room and calls onCheck without reading lanes', async () => {
    const { client, counts } = makeRoomClient({ base: 'http://bridge-audit-3', pairing: false })
    const onCheck = vi.fn()
    await withDom(async ({ container, root }) => {
      await act(async () => root.render(createElement(SetupCard, { client, onCheck })))
      await settle(6)
      expect(container.querySelector('.mr-setup')).toBeNull()
      expect(onCheck).toHaveBeenCalledTimes(1)
      expect(counts.ownerStatus).toBe(1)
      expect(counts.lanes).toBe(0)
      expect(counts.teams).toBe(0)
      expect(counts.projects).toBe(0)
      expect(counts.setActiveLanes).toBe(0)
    })
  })

  it('keeps showing SetupCard when the owner status read fails', async () => {
    const { client, counts } = makeRoomClient({ base: 'http://bridge-audit-3-fail', pairing: false, failStatus: true })
    await withDom(async ({ container, root, window }) => {
      await renderHud(root, window, client)
      await settle(6)
      expect(container.querySelector('.mr-setup')).not.toBeNull()
      expect(counts.lanes).toBe(2)
    })
  })
})

describe('P1058 shared view-only owner message', () => {
  const panels = [
    { name: 'model picker', method: 'harnessModels', maxStatus: 2, render: (client) => createElement(Harness, { client }) },
    {
      name: 'Direct API',
      method: 'endpoints',
      maxStatus: 4,
      render: (client) => createElement(EndpointsPanel, {
        client,
        initialEndpoints: [ENDPOINT],
        initialProviders: [],
      }),
    },
    { name: 'MCP tools', method: 'mcpServers', maxStatus: 2, render: (client) => createElement(McpSettings, { client }) },
    {
      name: 'Inspector',
      method: 'fileInfo',
      maxStatus: 2,
      render: (client) => createElement(Inspector, {
        client,
        bridge: true,
        target: { kind: 'file', id: 'src/example.js' },
      }),
    },
  ]

  for (const panel of panels) {
    it(`shows the pairing start line in ${panel.name} for a view-only room without looping`, async () => {
      const { client, counts } = makeRoomClient({ base: `http://bridge-vo-${panel.method}`, pairing: false })
      await withDom(async ({ container, root }) => {
        await act(async () => root.render(panel.render(client)))
        await settle(8)
        expect(container.textContent).toContain(OWNER_VIEW_ONLY_TEXT)
        expect(container.textContent).not.toContain(OWNER_LOCKED_TEXT)
        const afterStatus = counts.ownerStatus
        expect(afterStatus).toBeLessThanOrEqual(panel.maxStatus)
        expect(counts[panel.method]).toBe(1)
        await settle(4)
        expect(counts.ownerStatus).toBe(afterStatus)
        expect(counts[panel.method]).toBe(1)
      })
    })

    it(`keeps the unlock line in ${panel.name} for a locked room without reading`, async () => {
      const { client, counts } = makeRoomClient({ base: `http://bridge-lk-${panel.method}`, pairing: true })
      await withDom(async ({ container, root }) => {
        await act(async () => root.render(panel.render(client)))
        await settle(6)
        expect(container.textContent).toContain(OWNER_LOCKED_TEXT)
        expect(container.textContent).not.toContain(OWNER_VIEW_ONLY_TEXT)
        expect(counts.ownerStatus).toBeLessThanOrEqual(panel.maxStatus)
        expect(counts.endpointModels).toBe(0)
        if (panel.method !== 'endpoints') expect(counts[panel.method]).toBe(0)
      })
    })
  }
})

describe('P1058 CSS layout guards for replay ticks and folder picker focus', () => {
  it('clears the bottom lens bow above replay view buttons at 900px and wider', () => {
    const root = parse(CSS)
    const values = []
    root.walkAtRules('media', (atRule) => {
      if (atRule.params !== '(min-width: 900px)') return
      atRule.walkRules((rule) => {
        if (rule.selector.split(',').map((item) => item.trim()).includes('.transport:not(.is-live) > .transport-view')) {
          rule.walkDecls('margin-top', (decl) => values.push(decl.value))
        }
      })
    })
    expect(values).toContain('var(--lens-bow, 28px)')
  })

  it('keeps a gap between the folder picker focus line and the git hint', () => {
    const root = parse(CSS)
    const values = []
    root.walkRules((rule) => {
      if (rule.selector.split(',').map((item) => item.trim()).includes('.mr-launcher .mr-no-git-hint')) {
        rule.walkDecls('margin-top', (decl) => values.push(decl.value))
      }
    })
    expect(values.length).toBeGreaterThan(0)
    expect(values.at(-1)).toBe('var(--space)')
  })
})

describe('P1058 session age, working count and activity line', () => {
  it('returns no age for a conversation with no time', () => {
    const now = Date.UTC(2026, 11, 23)
    expect(sessionAge({ at: 0 }, now)).toBe('')
    expect(sessionAge({ at: '0' }, now)).toBe('')
    expect(sessionAge({ startedAt: 0, endedAt: 0 }, now)).toBe('')
    expect(sessionAge({ startedAt: null, endedAt: null, at: 0 }, now)).toBe('')
    const rows = sessionRows({ current: { id: 'current', title: 'Untitled conversation', startedAt: null } })
    expect(sessionAge(rows.current, now)).toBe('')
    expect(sessionAge({ endedAt: now - 5 * 3600000 }, now)).toBe('5h')
  })

  it('counts only top-level agents that the room shows', () => {
    const idleRoom = [
      { key: 'orchestrator', status: 'idle', runs: 0, depth: 0 },
      { key: 'claude-session', status: 'idle', runs: 0, depth: 0 },
      { key: 'opencode-session', status: 'idle', runs: 0, depth: 0 },
      { key: 'agy-session', status: 'idle', runs: 0, depth: 0 },
      { key: 'codex-session', status: 'idle', runs: 0, depth: 0 },
      { key: 'copilot-session', status: 'idle', runs: 0, depth: 0 },
      { key: 'hermes-session', status: 'idle', runs: 0, depth: 0 },
    ]
    expect(lensStatus(idleRoom, [])).toMatchObject({ working: 0, total: 1, share: 0 })

    const activeRoom = [
      ...idleRoom.slice(0, 2).map((agent, index) => (index === 1 ? { ...agent, status: 'working', runs: 1 } : agent)),
      { key: 'hidden-lane', status: 'idle', runs: 0, depth: 0, visible: false },
    ]
    expect(lensStatus(activeRoom, [])).toMatchObject({ working: 1, total: 2, share: 0.5 })
  })

  it('names the agent once in the activity line', () => {
    expect(lensStatus([], [{ agent: 'Orchestrator', text: 'Orchestrator > fake: dispatch' }]).activity)
      .toBe('Orchestrator > fake: dispatch')
    expect(lensStatus([], [{ agent: 'claude', text: 'claude: read a.js' }]).activity)
      .toBe('claude: read a.js')
    expect(lensStatus([], [{ agent: 'agy', text: 'agy2 read a.js' }]).activity)
      .toBe('agy agy2 read a.js')
    expect(lensStatus([], [{ agent: 'claude', text: 'claude-2 read a.js' }]).activity)
      .toBe('claude claude-2 read a.js')
  })
})
