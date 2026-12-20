import { act, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { onPageVisible, pageHidden, pollWhileVisible } from '../src/ui/pageVisibility.js'
import { useBridgeHealth } from '../src/ui/useBridgeHealth.js'
import { ORCH_REFRESH_MS, TEAM_TAB } from '../src/ui/orchestratorChat.js'
import OrchestratorChat from '../src/ui/OrchestratorChat.jsx'
import { withDom } from './helpers/uiDom.js'

function fakeDocument({ hidden, visibilityState } = {}) {
  const listeners = new Map()
  return {
    hidden,
    visibilityState,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    emit(type) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn()
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

describe('pageVisibility', () => {
  it('answers whether a document is hidden', () => {
    expect(pageHidden(null)).toBe(false)
    expect(pageHidden(undefined)).toBe(false)
    expect(pageHidden({})).toBe(false)
    expect(pageHidden({ hidden: true })).toBe(true)
    expect(pageHidden({ hidden: false })).toBe(false)
    expect(pageHidden({ visibilityState: 'hidden' })).toBe(true)
    expect(pageHidden({ visibilityState: 'visible' })).toBe(false)
    expect(pageHidden({ hidden: false, visibilityState: 'hidden' })).toBe(false)
  })

  it('calls the callback when the page becomes visible and cleans up', () => {
    const doc = fakeDocument({ hidden: true, visibilityState: 'hidden' })
    const onVisible = vi.fn()
    const stop = onPageVisible(onVisible, doc)

    doc.emit('visibilitychange')
    expect(onVisible).not.toHaveBeenCalled()

    doc.hidden = false
    doc.visibilityState = 'visible'
    doc.emit('visibilitychange')
    expect(onVisible).toHaveBeenCalledTimes(1)

    doc.hidden = true
    doc.visibilityState = 'hidden'
    doc.emit('visibilitychange')
    expect(onVisible).toHaveBeenCalledTimes(1)

    stop()
    expect(doc.listenerCount('visibilitychange')).toBe(0)
    doc.hidden = false
    doc.visibilityState = 'visible'
    doc.emit('visibilitychange')
    expect(onVisible).toHaveBeenCalledTimes(1)
  })

  it('returns a safe cleanup when given no listener target or callback', () => {
    const stopNoDoc = onPageVisible(() => {}, null)
    const stopNoFn = onPageVisible(null, fakeDocument({ hidden: false }))
    expect(() => stopNoDoc()).not.toThrow()
    expect(() => stopNoFn()).not.toThrow()
  })
})

describe('hidden-tab pause in useBridgeHealth', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('skips health reads while hidden and reads once immediately on return', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ ok: true }),
    })

    function Probe() {
      useBridgeHealth('http://127.0.0.1:5174', { everyMs: 1000, fetchImpl })
      return null
    }

    await withDom(async ({ dom, root }) => {
      dom.document.hidden = false
      dom.document.visibilityState = 'visible'

      await act(async () => {
        root.render(createElement(Probe))
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(fetchImpl).toHaveBeenCalledTimes(1)

      dom.document.hidden = true
      dom.document.visibilityState = 'hidden'
      await act(async () => {
        dom.document.dispatchEvent({ type: 'visibilitychange' })
        await vi.advanceTimersByTimeAsync(3500)
      })
      expect(fetchImpl).toHaveBeenCalledTimes(1)

      dom.document.hidden = false
      dom.document.visibilityState = 'visible'
      await act(async () => {
        dom.document.dispatchEvent({ type: 'visibilitychange' })
        await Promise.resolve()
      })
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })
  })

  it('does not fetch on mount while hidden and fetches once on return', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ ok: true }),
    })

    function Probe() {
      useBridgeHealth('http://127.0.0.1:5174', { everyMs: 1000, fetchImpl })
      return null
    }

    await withDom(async ({ dom, root }) => {
      dom.document.hidden = true
      dom.document.visibilityState = 'hidden'

      await act(async () => {
        root.render(createElement(Probe))
        await vi.advanceTimersByTimeAsync(2500)
      })
      expect(fetchImpl).not.toHaveBeenCalled()

      dom.document.hidden = false
      dom.document.visibilityState = 'visible'
      await act(async () => {
        dom.document.dispatchEvent({ type: 'visibilitychange' })
        await Promise.resolve()
      })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    })
  })
})

describe('hidden-tab pause in OrchestratorChat', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function makeClient() {
    const subscribers = new Set()
    const calls = { list: 0, chat: 0, sub: 0 }
    const client = {
      orchestrators: vi.fn(async () => {
        calls.list += 1
        return [
          { id: 'orchestrator', name: 'Orchestrator', state: 'idle' },
          { id: 'frontend', name: 'Frontend', state: 'idle' },
        ]
      }),
      orchestrator: vi.fn(async (id) => {
        if (id === 'frontend') calls.sub += 1
        else calls.chat += 1
        return { state: 'idle', messages: [] }
      }),
      subscribe: vi.fn((fn) => {
        subscribers.add(fn)
        return () => subscribers.delete(fn)
      }),
    }
    function notify(topic) {
      for (const fn of [...subscribers]) fn({ topic })
    }
    return { client, calls, notify }
  }

  it('skips chat and list timers and notices while hidden and reads once on return', async () => {
    vi.useFakeTimers()
    const { client, calls, notify } = makeClient()

    await withDom(async ({ dom, root }) => {
      dom.document.hidden = false
      dom.document.visibilityState = 'visible'

      await act(async () => {
        root.render(createElement(OrchestratorChat, { open: true, client }))
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(calls.list).toBe(1)
      expect(calls.chat).toBe(1)

      dom.document.hidden = true
      dom.document.visibilityState = 'hidden'
      await act(async () => {
        dom.document.dispatchEvent({ type: 'visibilitychange' })
        await vi.advanceTimersByTimeAsync(ORCH_REFRESH_MS * 2)
        notify('orchestrator')
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(calls.list).toBe(1)
      expect(calls.chat).toBe(1)

      dom.document.hidden = false
      dom.document.visibilityState = 'visible'
      await act(async () => {
        dom.document.dispatchEvent({ type: 'visibilitychange' })
        await Promise.resolve()
      })
      expect(calls.list).toBe(2)
      expect(calls.chat).toBe(2)
    })
  })

  it('skips team timer and notice reads while hidden and reads once on return', async () => {
    vi.useFakeTimers()
    const { client, calls, notify } = makeClient()

    await withDom(async ({ dom, root }) => {
      dom.document.hidden = false
      dom.document.visibilityState = 'visible'

      await act(async () => {
        root.render(
          createElement(OrchestratorChat, {
            open: true,
            client,
            orchestrators: [
              { id: 'orchestrator', name: 'Orchestrator', state: 'idle' },
              { id: 'frontend', name: 'Frontend', state: 'idle' },
            ],
            initialSelected: TEAM_TAB,
          })
        )
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(calls.chat).toBe(1)
      expect(calls.sub).toBe(1)

      dom.document.hidden = true
      dom.document.visibilityState = 'hidden'
      await act(async () => {
        dom.document.dispatchEvent({ type: 'visibilitychange' })
        await vi.advanceTimersByTimeAsync(ORCH_REFRESH_MS * 2)
        notify('orchestrator')
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(calls.chat).toBe(1)
      expect(calls.sub).toBe(1)

      dom.document.hidden = false
      dom.document.visibilityState = 'visible'
      await act(async () => {
        dom.document.dispatchEvent({ type: 'visibilitychange' })
        await Promise.resolve()
      })
      expect(calls.chat).toBe(2)
      expect(calls.sub).toBe(2)
    })
  })
})

describe('pollWhileVisible', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads at once and on each tick only while visible, and once on return', () => {
    vi.useFakeTimers()
    const doc = fakeDocument({ hidden: false })
    const read = vi.fn()
    const poll = pollWhileVisible(read, 1000, doc)
    expect(read).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    expect(read).toHaveBeenCalledTimes(2)
    doc.hidden = true
    vi.advanceTimersByTime(3000)
    poll.tick()
    expect(read).toHaveBeenCalledTimes(2)
    doc.hidden = false
    doc.emit('visibilitychange')
    expect(read).toHaveBeenCalledTimes(3)
    poll.stop()
    vi.advanceTimersByTime(3000)
    doc.emit('visibilitychange')
    expect(read).toHaveBeenCalledTimes(3)
    expect(doc.listenerCount('visibilitychange')).toBe(0)
  })
})
