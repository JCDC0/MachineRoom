import { act, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBridge } from '../server/index.js'
import Launcher from '../src/ui/Launcher.jsx'
import { LAUNCHER_TIMEOUT_TEXT, POLL_INTERVAL_MS, POLL_TIMEOUT_MS, pollProject } from '../src/ui/launcher.js'
import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings, saveSettings } from '../src/ui/settings.js'
import { makeTempDir } from './helpers/tempRoot.js'
import { settle, withDom } from './helpers/uiDom.js'

const bridges = []

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    },
  }
}

function stubLocation(origin) {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window')
  const prevWindow = globalThis.window
  globalThis.window = { location: { origin } }
  return () => {
    if (hadWindow) globalThis.window = prevWindow
    else delete globalThis.window
  }
}

afterEach(async () => {
  vi.useRealTimers()
  while (bridges.length > 0) {
    await bridges.pop().stop()
  }
})

describe('P1058 project switch failure reporting', () => {
  it('exposes projectSwitchError in /api/health without marking the room dead', async () => {
    const root = makeTempDir('mr-health-switch-')
    const error = { path: '/work/b', message: 'Another room is already running on this project (process 42).', at: 1000 }
    const bridge = createBridge({ projectRoot: root, port: 0, projectSwitchError: error })
    bridges.push(bridge)
    const { url } = await bridge.start()
    const body = await fetch(`${url}/api/health`).then((res) => res.json())
    expect(body.ok).toBe(true)
    expect(body.projectSwitchError).toEqual(error)
  })

  it('omits projectSwitchError in /api/health when none occurred', async () => {
    const root = makeTempDir('mr-health-clean-')
    const bridge = createBridge({ projectRoot: root, port: 0 })
    bridges.push(bridge)
    const { url } = await bridge.start()
    const body = await fetch(`${url}/api/health`).then((res) => res.json())
    expect(body.ok).toBe(true)
    expect(body).not.toHaveProperty('projectSwitchError')
  })

  it('returns refused immediately from pollProject when probe reports switchError', async () => {
    vi.useFakeTimers()
    const probe = vi.fn(async () => ({ switchError: 'Another room is already running on this project (process 7).' }))
    const promise = pollProject({ probe, path: '/work/b' })
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
    await expect(promise).resolves.toEqual({
      ok: false,
      reason: 'refused',
      error: 'Another room is already running on this project (process 7).',
    })
    expect(probe).toHaveBeenCalledTimes(1)
  })

  it('shows the real reason and restores the room list when a project switch is refused', async () => {
    const reason = 'Another room is already running on this project (process 99).'
    const current = { path: 'C:\\work\\alpha', name: 'alpha', git: false }
    const target = { path: 'C:\\work\\beta', name: 'beta', git: true }
    const client = {
      projects: vi.fn(async () => ({ current, folders: [target] })),
      openProject: vi.fn(async () => ({ ok: true, restarting: true, path: target.path })),
      health: vi.fn(async () => ({
        ok: true,
        projectSwitchError: { path: target.path, message: reason, at: Date.now() },
      })),
    }
    await withDom(async ({ container, root }) => {
      await act(async () => root.render(createElement(Launcher, { live: true, client })))
      await settle(4)
      const row = container.querySelectorAll('.mr-launcher-row').find((item) => !String(item.className).includes('is-current'))
      await act(async () => row.click())
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS + 100))
      })
      await settle(4)
      expect(container.textContent).toContain(reason)
      expect(container.textContent).not.toContain(LAUNCHER_TIMEOUT_TEXT)
      expect(container.textContent).not.toContain('Opening beta...')
      expect(container.querySelectorAll('.mr-launcher-row').length).toBeGreaterThanOrEqual(2)
      expect(client.projects.mock.calls.length).toBeGreaterThanOrEqual(2)
    })
  })

  it('keeps the timeout message when the room genuinely does not come back', async () => {
    vi.useFakeTimers()
    const probe = vi.fn(async () => {
      throw new Error('offline')
    })
    const promise = pollProject({ probe, path: '/work/b' })
    await vi.advanceTimersByTimeAsync(POLL_TIMEOUT_MS)
    await expect(promise).resolves.toEqual({ ok: false, reason: 'timeout' })
  })
})

describe('P1058 served bridge address in settings', () => {
  it('uses the served origin after saving another preference', () => {
    const restore = stubLocation('http://127.0.0.1:5183')
    try {
      const storage = makeStorage()
      saveSettings(storage, { sidebarTab: 'projects' })
      expect(JSON.parse(storage.getItem(SETTINGS_KEY))).not.toHaveProperty('bridge')
      expect(loadSettings(storage).bridge).toBe('http://127.0.0.1:5183')
    } finally {
      restore()
    }
  })

  it('ignores an old saved default bridge on a served page', () => {
    const restore = stubLocation('http://127.0.0.1:5183')
    try {
      const storage = makeStorage({
        [SETTINGS_KEY]: JSON.stringify({
          source: 'bridge',
          bridge: DEFAULT_SETTINGS.bridge,
          sidebarTab: 'agents',
        }),
      })
      expect(loadSettings(storage).bridge).toBe('http://127.0.0.1:5183')
      saveSettings(storage, { sidebarTab: 'projects' })
      expect(JSON.parse(storage.getItem(SETTINGS_KEY))).not.toHaveProperty('bridge')
      expect(loadSettings(storage).bridge).toBe('http://127.0.0.1:5183')
    } finally {
      restore()
    }
  })

  it('keeps a bridge the owner explicitly saved even on another origin', () => {
    const restore = stubLocation('http://127.0.0.1:5183')
    try {
      const storage = makeStorage()
      saveSettings(storage, { source: 'bridge', bridge: 'http://127.0.0.1:5199' })
      expect(loadSettings(storage).bridge).toBe('http://127.0.0.1:5199')

      const chosenDefault = makeStorage()
      saveSettings(chosenDefault, { source: 'bridge', bridge: DEFAULT_SETTINGS.bridge })
      expect(loadSettings(chosenDefault).bridge).toBe(DEFAULT_SETTINGS.bridge)
    } finally {
      restore()
    }
  })

  it('keeps the fallback default on the Vite dev port', () => {
    const restore = stubLocation('http://localhost:5173')
    try {
      const storage = makeStorage()
      expect(loadSettings(storage).bridge).toBe(DEFAULT_SETTINGS.bridge)
    } finally {
      restore()
    }
  })
})
