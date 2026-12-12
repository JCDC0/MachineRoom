import { describe, expect, it } from 'vitest'
import { ownerSession } from '../src/control/ownerSession.js'
import { REOPEN_LIMIT, REOPEN_START, discoverBridge, openBridge, probeLive } from '../src/live/bridge.js'
import { rememberTreeVersion } from '../src/live/tree.js'

class FakeSource {
  constructor(url) {
    this.url = url
    this.readyState = 0
    this.listeners = new Map()
    this.closed = false
    FakeSource.last = this
  }

  addEventListener(name, handler) {
    this.listeners.set(name, handler)
  }

  emit(name, data, lastEventId = '') {
    this.listeners.get(name)({ data, lastEventId })
  }

  close() {
    this.closed = true
    this.readyState = 2
  }
}

function reply(body, ok = true) {
  return async () => ({ ok, status: ok ? 200 : 502, json: async () => body })
}

describe('openBridge', () => {
  function harness() {
    const seen = { frames: [], trees: [], statuses: [] }
    const link = openBridge({
      url: 'http://bridge',
      EventSourceImpl: FakeSource,
      onFrame: (frame) => seen.frames.push(frame),
      onTree: (tree) => seen.trees.push(tree),
      onStatus: (status) => seen.statuses.push(status),
    })
    return { seen, link, source: FakeSource.last }
  }

  it('opens the event stream of the bridge', () => {
    const { source, seen } = harness()
    expect(source.url).toBe('http://bridge/events?history=1&tree=folders&treeFetch=1')
    expect(seen.statuses).toEqual(['connecting'])
  })

  it('opens the stream with the version the page read', async () => {
    const url = 'http://bridge-since'
    const fetchImpl = async (asked) => {
      if (asked.endsWith('/api/agents')) return reply([])()
      return reply({ root: 'p', files: ['a.js'], version: 12, start: '0123456789abcdef' })()
    }
    const found = await discoverBridge({ url, fetchImpl })
    expect(found.version).toBe(12)
    const link = openBridge({
      url,
      EventSourceImpl: FakeSource,
      onFrame: () => {},
      onTree: () => {},
      onStatus: () => {},
    })
    expect(FakeSource.last.url).toBe(`${url}/events?history=1&tree=folders&treeFetch=1&since=0123456789abcdef:12`)
    link.close()
  })

  it('asks for the newest version the page holds when it reconnects', async () => {
    const url = 'http://bridge-reconnect-version'
    const fetchImpl = async (asked) => {
      if (asked.endsWith('/api/agents')) return reply([])()
      return reply({ root: 'p', files: ['a.js'], version: 12, start: '0123456789abcdef' })()
    }
    await discoverBridge({ url, fetchImpl })
    const timers = []
    const sources = []
    class Counting extends FakeSource {
      constructor(target) {
        super(target)
        sources.push(this)
      }
    }
    const link = openBridge({
      url,
      EventSourceImpl: Counting,
      onFrame: () => {},
      onTree: () => {},
      onStatus: () => {},
      setTimer: (fn, ms) => {
        timers.push({ fn, ms })
        return timers.length
      },
      clearTimer: () => {},
    })
    expect(sources.at(-1).url).toBe(`${url}/events?history=1&tree=folders&treeFetch=1&since=0123456789abcdef:12`)
    rememberTreeVersion(url, 13)
    sources.at(-1).readyState = 2
    sources.at(-1).onerror()
    timers.at(-1).fn()
    expect(sources.at(-1).url).toBe(`${url}/events?history=1&tree=folders&treeFetch=1&since=0123456789abcdef:13`)
    link.close()
  })

  it('reconnects with the version of the tree event it applied', () => {
    const timers = []
    const sources = []
    class Counting extends FakeSource {
      constructor(url) {
        super(url)
        sources.push(this)
      }
    }
    const link = openBridge({
      url: 'http://bridge-event-version',
      EventSourceImpl: Counting,
      onFrame: () => {},
      onTree: () => {},
      onStatus: () => {},
      setTimer: (fn, ms) => {
        timers.push({ fn, ms })
        return timers.length
      },
      clearTimer: () => {},
    })
    expect(sources.at(-1).url).toBe('http://bridge-event-version/events?history=1&tree=folders&treeFetch=1')
    sources.at(-1).emit('tree', JSON.stringify({ root: 'p', files: ['a.js'], removed: [], version: 21, start: 'aaaabbbbccccdddd' }))
    sources.at(-1).readyState = 2
    sources.at(-1).onerror()
    timers.at(-1).fn()
    expect(sources.at(-1).url).toBe('http://bridge-event-version/events?history=1&tree=folders&treeFetch=1&since=aaaabbbbccccdddd:21')
    link.close()
  })

  it('takes the version of a full list even when it is lower, as after a bridge restart', () => {
    const timers = []
    const sources = []
    class Counting extends FakeSource {
      constructor(url) {
        super(url)
        sources.push(this)
      }
    }
    const link = openBridge({
      url: 'http://bridge-restart-version',
      EventSourceImpl: Counting,
      onFrame: () => {},
      onTree: () => {},
      onStatus: () => {},
      setTimer: (fn, ms) => {
        timers.push({ fn, ms })
        return timers.length
      },
      clearTimer: () => {},
    })
    sources.at(-1).emit('tree', JSON.stringify({ root: 'p', files: ['a.js'], removed: [], version: 40, start: 'aaaabbbbccccdddd' }))
    sources.at(-1).emit('tree', JSON.stringify({ root: 'p', files: ['a.js'], full: true, version: 3, start: 'bbbbccccddddeeee' }))
    sources.at(-1).readyState = 2
    sources.at(-1).onerror()
    timers.at(-1).fn()
    expect(sources.at(-1).url).toBe('http://bridge-restart-version/events?history=1&tree=folders&treeFetch=1&since=bbbbccccddddeeee:3')
    link.close()
  })

  it('keeps the version it had when a tree event carries none', async () => {
    const url = 'http://bridge-old-event'
    const fetchImpl = async (asked) => {
      if (asked.endsWith('/api/agents')) return reply([])()
      return reply({ root: 'p', files: ['a.js'], version: 12, start: '0123456789abcdef' })()
    }
    await discoverBridge({ url, fetchImpl })
    const timers = []
    const sources = []
    class Counting extends FakeSource {
      constructor(target) {
        super(target)
        sources.push(this)
      }
    }
    const link = openBridge({
      url,
      EventSourceImpl: Counting,
      onFrame: () => {},
      onTree: () => {},
      onStatus: () => {},
      setTimer: (fn, ms) => {
        timers.push({ fn, ms })
        return timers.length
      },
      clearTimer: () => {},
    })
    sources.at(-1).emit('tree', JSON.stringify({ root: 'p', files: ['b.js'] }))
    sources.at(-1).readyState = 2
    sources.at(-1).onerror()
    timers.at(-1).fn()
    expect(sources.at(-1).url).toBe(`${url}/events?history=1&tree=folders&treeFetch=1&since=0123456789abcdef:12`)
    link.close()
  })

  it('reports live once open and reconnecting after a drop', () => {
    const { source, seen } = harness()
    source.onopen()
    source.onerror()
    expect(seen.statuses).toEqual(['connecting', 'live', 'reconnecting'])
  })

  it('reports disconnected when the browser gives up', () => {
    const { source, seen } = harness()
    source.readyState = 2
    source.onerror()
    expect(seen.statuses.at(-1)).toBe('disconnected')
  })

  it('opens the stream again after the browser gives up, waiting longer each time', () => {
    const timers = []
    const sources = []
    class Counting extends FakeSource {
      constructor(url) {
        super(url)
        sources.push(this)
      }
    }
    const statuses = []
    const link = openBridge({
      url: 'http://bridge',
      EventSourceImpl: Counting,
      onFrame: () => {},
      onTree: () => {},
      onStatus: (status) => statuses.push(status),
      setTimer: (fn, ms) => {
        timers.push({ fn, ms })
        return timers.length
      },
      clearTimer: () => {},
    })
    const giveUp = () => {
      const source = sources.at(-1)
      source.readyState = 2
      source.onerror()
    }
    giveUp()
    giveUp()
    expect(timers.map((timer) => timer.ms)).toEqual([REOPEN_START])
    for (let round = 0; round < 6; round += 1) {
      timers.at(-1).fn()
      giveUp()
    }
    expect(sources).toHaveLength(7)
    expect(sources.at(-1).url).toBe('http://bridge/events?history=1&tree=folders&treeFetch=1')
    expect(timers.map((timer) => timer.ms)).toEqual([1000, 2000, 4000, 8000, REOPEN_LIMIT, REOPEN_LIMIT, REOPEN_LIMIT])
    timers.at(-1).fn()
    sources.at(-1).onopen()
    giveUp()
    expect(timers.at(-1).ms).toBe(REOPEN_START)
    expect(statuses.slice(-3)).toEqual(['connecting', 'live', 'disconnected'])
    link.close()
    expect(sources.at(-1).closed).toBe(true)
  })

  it('reopens after the last frame it saw instead of the whole history', () => {
    const timers = []
    const sources = []
    class Counting extends FakeSource {
      constructor(url) {
        super(url)
        sources.push(this)
      }
    }
    const link = openBridge({
      url: 'http://bridge',
      EventSourceImpl: Counting,
      onFrame: () => {},
      onTree: () => {},
      onStatus: () => {},
      setTimer: (fn, ms) => {
        timers.push({ fn, ms })
        return timers.length
      },
      clearTimer: () => {},
    })
    sources.at(-1).emit('frame', JSON.stringify({ id: 7, type: 'heartbeat.run.log' }), 'aaaabbbbccccdddd:7')
    sources.at(-1).readyState = 2
    sources.at(-1).onerror()
    timers.at(-1).fn()
    expect(sources.at(-1).url).toBe('http://bridge/events?after=aaaabbbbccccdddd%3A7&tree=folders&treeFetch=1')
    link.close()
  })

  it('takes a reset from the bridge, clears the page and asks after the new start', () => {
    const timers = []
    const sources = []
    const resets = []
    class Counting extends FakeSource {
      constructor(url) {
        super(url)
        sources.push(this)
      }
    }
    const link = openBridge({
      url: 'http://bridge-reset',
      EventSourceImpl: Counting,
      onFrame: () => {},
      onTree: () => {},
      onStatus: () => {},
      onReset: (event) => resets.push(event),
      setTimer: (fn, ms) => {
        timers.push({ fn, ms })
        return timers.length
      },
      clearTimer: () => {},
    })
    sources.at(-1).emit('frame', JSON.stringify({ id: 4, type: 'heartbeat.run.status' }), 'aaaabbbbccccdddd:4')
    sources.at(-1).emit('reset', JSON.stringify({ start: 'bbbbccccddddeeee' }))
    expect(resets).toEqual([{ start: 'bbbbccccddddeeee' }])
    sources.at(-1).readyState = 2
    sources.at(-1).onerror()
    timers.at(-1).fn()
    expect(sources.at(-1).url).toBe('http://bridge-reset/events?after=bbbbccccddddeeee%3A0&tree=folders&treeFetch=1')
    link.close()
  })

  it('locks the owner session on a new start and leaves it unlocked on a same-start reset', async () => {
    const url = 'http://bridge-owner-lock'
    const pairingValue = ['pairing', 'value', 'for', 'bridge'].join('-')
    const pairReply = async () => ({
      ok: true,
      status: 200,
      type: 'basic',
      redirected: false,
      json: async () => ({
        credential: ['fake', 'cred', 'value'].join('-'),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      }),
    })
    const discoverReply = async (asked) => {
      if (asked.endsWith('/api/agents')) return reply([])()
      return reply({ root: 'p', files: ['a.js'], version: 1, start: 'aaaa1111bbbb2222' })()
    }
    try {
      await discoverBridge({ url, fetchImpl: discoverReply })
      await ownerSession.pair(url, pairingValue, pairReply)
      expect(ownerSession.unlocked()).toBe(true)

      const link = openBridge({
        url,
        EventSourceImpl: FakeSource,
        onFrame: () => {},
        onTree: () => {},
        onStatus: () => {},
      })
      FakeSource.last.emit('reset', JSON.stringify({ start: 'aaaa1111bbbb2222' }))
      expect(ownerSession.unlocked()).toBe(true)

      FakeSource.last.emit('reset', JSON.stringify({ start: 'cccc3333dddd4444' }))
      expect(ownerSession.unlocked()).toBe(false)
      link.close()

      const treeUrl = 'http://bridge-owner-tree-lock'
      await discoverBridge({
        url: treeUrl,
        fetchImpl: async (asked) => asked.endsWith('/api/agents')
          ? reply([])()
          : reply({ root: 'p', files: ['a.js'], version: 1, start: 'eeee5555ffff6666' })(),
      })
      await ownerSession.pair(treeUrl, pairingValue, pairReply)
      expect(ownerSession.unlocked()).toBe(true)
      const treeLink = openBridge({
        url: treeUrl,
        EventSourceImpl: FakeSource,
        onFrame: () => {},
        onTree: () => {},
        onStatus: () => {},
      })
      FakeSource.last.emit('tree', JSON.stringify({ root: 'p', files: ['a.js'], full: true, version: 1, start: '0000777788889999' }))
      expect(ownerSession.unlocked()).toBe(false)
      treeLink.close()
    } finally {
      ownerSession.lock()
    }
  })

  it('does not open the stream again once closed', () => {
    const timers = []
    const link = openBridge({
      url: 'http://bridge',
      EventSourceImpl: FakeSource,
      onFrame: () => {},
      onTree: () => {},
      onStatus: () => {},
      setTimer: (fn, ms) => timers.push({ fn, ms }),
      clearTimer: () => {},
    })
    link.close()
    FakeSource.last.onerror()
    expect(timers).toEqual([])
  })

  it('passes frames and tree changes on as objects', () => {
    const { source, seen } = harness()
    source.emit('frame', JSON.stringify({ id: 1, type: 'heartbeat.run.queued' }))
    source.emit('tree', JSON.stringify({ root: 'p', files: ['a.js'] }))
    expect(seen.frames).toEqual([{ id: 1, type: 'heartbeat.run.queued' }])
    expect(seen.trees).toEqual([{ root: 'p', files: ['a.js'] }])
  })

  it('skips a message that is not JSON', () => {
    const { source, seen } = harness()
    source.emit('frame', 'not json')
    expect(seen.frames).toEqual([])
  })

  it('closes the stream', () => {
    const { source, link } = harness()
    link.close()
    expect(source.closed).toBe(true)
  })
})

describe('discoverBridge', () => {
  const answers = {
    'http://bridge/api/agents': [
      { id: 'a1', key: 'claude', name: 'Claude Code', adapterType: 'claude_local', parser: 'claude' },
      { id: 'a2', key: 'agy', name: 'agy', adapterType: 'process', parser: 'agy' },
    ],
    'http://bridge/api/tree': { root: 'agent-sandbox', rootPath: 'C:\\work\\agent-sandbox', files: ['src/math.js'], created: [] },
  }
  const fetchImpl = async (url) => reply(answers[url])()

  it('returns the agents, the file list and the root name', async () => {
    const found = await discoverBridge({ url: 'http://bridge', fetchImpl })
    expect(found.rootName).toBe('agent-sandbox')
    expect(found.rootPath).toBe('C:\\work\\agent-sandbox')
    expect(found.files).toEqual(['src/math.js'])
    expect(found.agents.map((agent) => agent.parser)).toEqual(['claude', 'agy'])
  })

  it('answers no root path when the tree does not carry one', async () => {
    const plain = async (url) =>
      reply(url === 'http://bridge/api/tree' ? { root: 'agent-sandbox', files: ['src/math.js'], created: [] } : answers[url])()
    const found = await discoverBridge({ url: 'http://bridge', fetchImpl: plain })
    expect(found.rootPath).toBeNull()
  })

  it('lets the caller override the root name', async () => {
    const found = await discoverBridge({ url: 'http://bridge', root: 'other', fetchImpl })
    expect(found.rootName).toBe('other')
  })

  it('fails when the bridge answers with an error', async () => {
    await expect(discoverBridge({ url: 'http://bridge', fetchImpl: reply({}, false) })).rejects.toThrow(/502/)
  })
})

describe('probeLive', () => {
  it('asks the bridge health route when a bridge is set', async () => {
    const asked = []
    const fetchImpl = async (url) => {
      asked.push(url)
      return reply({ ok: true })()
    }
    expect(await probeLive({ bridge: 'http://bridge', fetchImpl })).toBe(true)
    expect(asked).toEqual(['http://bridge/api/health'])
  })

  it('says no without a bridge and asks nothing', async () => {
    let asked = false
    const fetchImpl = async () => {
      asked = true
      throw new Error('refused')
    }
    expect(await probeLive({ base: '/paperclip', fetchImpl })).toBe(false)
    expect(asked).toBe(false)
  })

  it('says no when nothing answers', async () => {
    const fetchImpl = async () => {
      throw new Error('refused')
    }
    expect(await probeLive({ bridge: 'http://bridge', fetchImpl })).toBe(false)
  })
})
