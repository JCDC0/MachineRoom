import { describe, expect, it } from 'vitest'
import { createClient } from '../src/control/client.js'
import { createNoticeRelay, openBridge } from '../src/live/bridge.js'
import { act, createElement } from 'react'
import LaneConversation from '../src/ui/LaneConversation.jsx'
import { withDom } from './helpers/uiDom.js'

function page(url = 'http://bridge') {
  const sources = []
  const timers = []
  class FakeSource {
    constructor(target) {
      this.url = target
      this.readyState = 0
      this.listeners = new Map()
      this.closed = false
      sources.push(this)
    }

    addEventListener(name, handler) {
      const handlers = this.listeners.get(name) ?? []
      handlers.push(handler)
      this.listeners.set(name, handlers)
    }

    emit(name, data) {
      for (const handler of this.listeners.get(name) ?? []) handler({ data })
    }

    close() {
      this.closed = true
      this.readyState = 2
    }
  }
  const notices = createNoticeRelay()
  const link = openBridge({
    url,
    EventSourceImpl: FakeSource,
    onFrame: () => {},
    onTree: () => {},
    onStatus: () => {},
    onNotice: notices.push,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms })
      return timers.length
    },
    clearTimer: () => {},
  })
  const client = createClient({
    baseUrl: url,
    EventSourceImpl: FakeSource,
    notices,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms })
      return timers.length
    },
    clearTimer: () => {},
  })
  const seen = []
  const unsubscribe = client.subscribe((event) => seen.push(event))
  return { client, link, notices, seen, sources, timers, unsubscribe }
}

describe('one event stream a page', () => {
  it('shows a run that finished while the stream was away in the run picker', async () => {
    const room = page()
    const startedAt = '2026-11-18T11:20:16Z'
    let recent = []
    room.client.runs = async () => ({ running: [], recent })
    room.client.runConversation = async () => ({ running: false, entries: [] })
    await withDom(async ({ container, root }) => {
      await act(async () => root.render(createElement(LaneConversation, { client: room.client, lane: 'opencode', laneName: 'OpenCode' })))
      expect(container.querySelector('[aria-label="Run"]').textContent).toContain('No runs')
      room.sources[0].onopen()
      room.sources[0].readyState = 2
      room.sources[0].onerror()
      recent = [{ lane: 'opencode', startedAt, exitCode: 0 }]
      room.timers.at(-1).fn()
      await act(async () => { room.sources[1].onopen(); await Promise.resolve() })
      expect(container.querySelector('[aria-label="Run"]').querySelector('option').getAttribute('value')).toBe(startedAt)
    })
    room.unsubscribe()
    room.link.close()
  })
  it('opens exactly one EventSource for the frames and the control notices', () => {
    const room = page()
    expect(room.sources).toHaveLength(1)
    expect(room.sources[0].url).toBe('http://bridge/events?history=1&tree=folders&treeFetch=1')
    room.unsubscribe()
    room.link.close()
  })

  it('reaches the control client from a change notice on the frame stream', () => {
    const room = page()
    room.sources[0].emit('change', JSON.stringify({ topic: 'agents', id: 'agent-1' }))
    expect(room.seen).toEqual([{ topic: 'agents', id: 'agent-1' }])
    room.unsubscribe()
    room.link.close()
  })

  it('keeps notices arriving after the frame stream reconnects', () => {
    const room = page()
    room.sources[0].readyState = 2
    room.sources[0].emit('change', JSON.stringify({ topic: 'git' }))
    room.sources[0].onerror()
    expect(room.sources).toHaveLength(1)
    room.timers.at(-1).fn()
    expect(room.sources).toHaveLength(2)
    room.sources[1].emit('change', JSON.stringify({ topic: 'costs' }))
    expect(room.seen).toEqual([{ topic: 'git' }, { topic: 'costs' }])
    room.unsubscribe()
    room.link.close()
  })

  it('closes the one stream when the page closes it and stops the notices', () => {
    const room = page()
    room.unsubscribe()
    room.link.close()
    expect(room.sources).toHaveLength(1)
    expect(room.sources[0].closed).toBe(true)
    room.sources[0].emit('change', JSON.stringify({ topic: 'agents' }))
    expect(room.seen).toEqual([])
    room.sources[0].onerror()
    expect(room.timers).toEqual([])
  })
})
