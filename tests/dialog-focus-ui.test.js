import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement, useRef } from 'react'
import { describe, expect, it } from 'vitest'
import Launcher from '../src/ui/Launcher.jsx'
import SetupCard from '../src/ui/SetupCard.jsx'
import Sidebar from '../src/ui/Sidebar.jsx'
import ControlDrawer from '../src/ui/panels/ControlDrawer.jsx'
import { useDialogFocus } from '../src/ui/dialogFocus.js'
import { createMockClient } from '../src/control/mock.js'
import { click, settle, withDom } from './helpers/uiDom.js'

function TestDialog({ open, children, openerSelector }) {
  const ref = useRef(null)
  useDialogFocus(open, { containerRef: ref, openerSelector })
  return createElement('section', { ref }, children)
}

const LANES = [
  { key: 'opencode', name: 'OpenCode', harness: 'opencode', model: 'model-a', active: true },
  { key: 'claude', name: 'Claude', harness: 'claude', model: 'model-b', active: true },
]

const ANSWER = { lanes: LANES, max: 2, chosen: false }

async function press(window, key, shiftKey = false) {
  const event = { type: 'keydown', key, shiftKey, bubbles: true, cancelable: true }
  await act(async () => {
    window.dispatchEvent(event)
  })
  return event
}

function openerFor(dom) {
  const opener = dom.document.createElement('button')
  opener.textContent = 'opener'
  dom.body.appendChild(opener)
  opener.focus()
  return opener
}

describe('dialog focus', () => {
  it('uses plain ids for every opener selector in source', () => {
    const files = readdirSync('src', { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.[jt]sx?$/.test(entry.name))
    const selectors = files.flatMap((entry) => {
      const source = readFileSync(join(entry.parentPath, entry.name), 'utf8')
      return [...source.matchAll(/\bopenerSelector\s*:\s*([^,}\n]+)/g)].map((match) => match[1].trim())
    })
    expect(selectors.length).toBeGreaterThan(0)
    for (const selector of selectors) expect(selector).toMatch(/^['"][A-Za-z][\w-]*['"]$/)
  })

  it('focuses the card and restores the active opener when lookup throws', async () => {
    await withDom(async ({ container, root, dom }) => {
      const opener = openerFor(dom)
      const querySelector = dom.document.querySelector
      dom.document.querySelector = () => { throw new Error('Invalid selector') }
      try {
        await act(async () => {
          root.render(createElement(TestDialog, { open: true, openerSelector: 'bad-id' }, createElement('button', null, 'Inside')))
        })
        expect(dom.document.activeElement).toBe(container.querySelector('button'))
        await act(async () => {
          root.render(createElement(TestDialog, { open: false, openerSelector: 'bad-id' }))
        })
        expect(dom.document.activeElement).toBe(opener)
      } finally {
        dom.document.querySelector = querySelector
      }
    })
  })

  it('keeps Tab inside a dialog with no focusable child', async () => {
    await withDom(async ({ container, root, dom, window }) => {
      const outside = openerFor(dom)
      await act(async () => {
        root.render(createElement(TestDialog, { open: true }, createElement('p', null, 'Waiting')))
      })
      const dialog = container.querySelector('section')
      expect(dialog.getAttribute('tabindex')).toBe('-1')
      expect(dom.document.activeElement).toBe(dialog)

      outside.focus()
      expect(dom.document.activeElement).toBe(outside)
      await press(window, 'Tab')
      expect(dom.document.activeElement).toBe(dialog)
    })
  })

  it('brings Tab back into the dialog when focus starts outside', async () => {
    await withDom(async ({ container, root, dom, window }) => {
      const outside = openerFor(dom)
      await act(async () => {
        root.render(createElement(TestDialog, { open: true }, createElement('button', null, 'Inside')))
      })
      const inside = container.querySelector('button')
      expect(dom.document.activeElement).toBe(inside)

      outside.focus()
      await press(window, 'Tab')
      expect(dom.document.activeElement).toBe(inside)

      outside.focus()
      await press(window, 'Tab', true)
      expect(dom.document.activeElement).toBe(inside)
    })
  })

  it('moves into the setup card, holds Tab and gives focus back', async () => {
    await withDom(async ({ container, root, dom, window }) => {
      const opener = openerFor(dom)
      await act(async () => {
        root.render(createElement(SetupCard, { answer: ANSWER }))
      })
      const card = container.querySelector('.mr-setup')
      const controls = card.querySelectorAll('button')
      const enabled = controls.filter((button) => button.getAttribute('disabled') == null)
      expect(dom.document.activeElement).toBe(enabled[0])

      enabled[enabled.length - 1].focus()
      await press(window, 'Tab')
      expect(dom.document.activeElement).toBe(enabled[0])

      enabled[0].focus()
      await press(window, 'Tab', true)
      expect(dom.document.activeElement).toBe(enabled[enabled.length - 1])

      const later = controls.find((button) => button.textContent.trim() === 'Later')
      await click(root, later)
      expect(container.querySelector('.mr-setup')).toBeNull()
      expect(dom.document.activeElement).toBe(opener)
    })
  })

  it('lets only the topmost dialog trap Tab until it closes', async () => {
    await withDom(async ({ container, root, dom, window }) => {
      const renderDialogs = async (innerOpen) => {
        await act(async () => {
          root.render(createElement('div', null,
            createElement(TestDialog, { open: true }, createElement('button', null, 'Outer')),
            innerOpen && createElement(TestDialog, { open: true },
              createElement('button', null, 'Inner first'),
              createElement('button', null, 'Inner last')
            )
          ))
        })
      }
      await renderDialogs(false)
      const outer = container.querySelector('button')
      await renderDialogs(true)
      const [, first, last] = container.querySelectorAll('button')
      expect(dom.document.activeElement).toBe(first)
      expect((await press(window, 'Tab')).defaultPrevented).toBe(false)

      last.focus()
      expect((await press(window, 'Tab')).defaultPrevented).toBe(true)
      expect(dom.document.activeElement).toBe(first)

      await renderDialogs(false)
      expect(dom.document.activeElement).toBe(outer)
      expect((await press(window, 'Tab')).defaultPrevented).toBe(true)
    })
  })

  it('keeps a modal trapping Tab while a non-trapping dialog is open inside it', async () => {
    function Inline({ children }) {
      const ref = useRef(null)
      useDialogFocus(true, { containerRef: ref, trap: false })
      return createElement('div', { ref }, children)
    }
    await withDom(async ({ container, root, dom, window }) => {
      const render = async (inline) => {
        await act(async () => {
          root.render(createElement(TestDialog, { open: true },
            createElement('button', null, 'First'),
            inline && createElement(Inline, null, createElement('button', null, 'Last'))
          ))
        })
      }
      await render(false)
      await render(true)
      const [first, last] = container.querySelectorAll('button')
      last.focus()
      expect((await press(window, 'Tab')).defaultPrevented).toBe(true)
      expect(dom.document.activeElement).toBe(first)
    })
  })

  it('moves into the folder picker, holds Tab and gives focus back', async () => {
    const client = {
      projects: async () => ({ current: { path: 'C:\\work\\demo', git: false }, folders: [] }),
    }
    await withDom(async ({ container, root, dom, window }) => {
      const opener = openerFor(dom)
      await act(async () => {
        root.render(createElement(Launcher, { client, live: true }))
      })
      await settle()

      const panel = container.querySelector('.mr-launcher')
      expect(panel).not.toBeNull()
      const current = panel.querySelector('.mr-launcher-row.is-current')
      expect(dom.document.activeElement).toBe(current)

      const controls = panel.querySelectorAll('button')
      controls[controls.length - 1].focus()
      await press(window, 'Tab')
      expect(dom.document.activeElement).toBe(controls[0])

      const close = controls.find((button) => button.textContent.trim() === 'Close')
      await click(root, close)
      expect(container.querySelector('.mr-launcher')).toBeNull()
      expect(dom.document.activeElement).toBe(opener)
    })
  })

  it('moves into the sidebar confirm and gives focus back', async () => {
    const client = {
      projects: async () => ({ current: { path: 'C:\\project' }, recent: [] }),
      orchestratorSessions: async () => ({
        current: { title: 'Current', startedAt: Date.now() },
        sessions: [],
      }),
      newOrchestratorSession: async () => ({ ok: true }),
    }
    await withDom(async ({ container, root, dom, window }) => {
      await act(async () => {
        root.render(createElement(Sidebar, { client, live: true, project: 'demo' }))
      })
      await settle()

      const opener = container
        .querySelectorAll('button')
        .find((button) => button.textContent.includes('New conversation'))
      expect(opener).not.toBeNull()
      opener.focus()
      await click(root, opener)

      const card = container.querySelector('.mr-side-confirm')
      expect(card).not.toBeNull()
      const controls = card.querySelectorAll('button')
      expect(dom.document.activeElement).toBe(controls[0])

      controls[controls.length - 1].focus()
      await press(window, 'Tab')
      expect(dom.document.activeElement).toBe(controls[0])

      const cancel = controls.find((button) => button.textContent.trim() === 'Cancel')
      await click(root, cancel)
      expect(container.querySelector('.mr-side-confirm')).toBeNull()
      expect(dom.document.activeElement).toBe(opener)
    })
  })

  it('moves focus into the control drawer and gives it back when it closes', async () => {
    const client = createMockClient({ latencyMs: 0 })
    await withDom(async ({ container, root, dom }) => {
      const opener = dom.document.createElement('button')
      opener.setAttribute('aria-controls', 'hud-control-drawer')
      dom.body.appendChild(opener)
      opener.focus()

      await act(async () => {
        root.render(createElement(ControlDrawer, { client, open: true, activeTab: 'reviews', onClose: () => {} }))
      })
      const tab = container.querySelector('#tab-reviews')
      expect(tab).not.toBeNull()
      expect(dom.document.activeElement).toBe(tab)

      await act(async () => {
        root.render(createElement(ControlDrawer, { client, open: false, activeTab: 'reviews', onClose: () => {} }))
      })
      expect(dom.document.activeElement).toBe(opener)
    })
  })
})
