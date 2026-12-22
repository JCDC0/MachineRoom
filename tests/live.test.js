import { describe, expect, it, vi } from 'vitest'
import { RECONNECT_TOPICS, discoverBridge, openBridge } from '../src/live/bridge.js'
import { createLivePlayer } from '../src/live/livePlayer.js'
import { diffRoster, loadAgents, parserFor, toAgents } from '../src/live/source.js'
import { makeTree } from '../src/model/paths.js'
import { laneStarterTop } from '../src/model/laneStarter.js'
import { RUN_IDLE_MS, SEEN_LIMIT, buildActivities, createPipeline } from '../src/model/pipeline.js'
import { createPlayer } from '../src/model/player.js'
import { SESSION_LIMIT, UNTRACKED_FILE_LIMIT, apply, createState } from '../src/model/state.js'
import { agentStateWord } from '../src/ui/inspector.js'
import { loadRecording } from './helpers.js'

const recording = loadRecording()

const reply = (data) => ({ ok: true, json: async () => data })

function treeBridge(options) {
  const sources = []
  class Source {
    constructor(target) {
      this.url = target
      this.readyState = 0
      this.listeners = new Map()
      sources.push(this)
    }

    addEventListener(name, handler) {
      this.listeners.set(name, handler)
    }

    receive(name, data, lastEventId) {
      return this.listeners.get(name)?.({ data: JSON.stringify(data), lastEventId })
    }

    close() {
      this.readyState = 2
    }
  }
  const link = openBridge({
    onFrame: () => {},
    onTree: () => {},
    onStatus: () => {},
    ...options,
    EventSourceImpl: Source,
  })
  return { link, sources, source: sources[0] }
}

it('applies each fetched tree with its following deltas while newer updates keep arriving', async () => {
  const url = 'http://large-tree-bridge'
  const oldStart = '1234'
  const start = '5678'
  await discoverBridge({
    url,
    fetchImpl: async (path) => reply(path.endsWith('/api/agents') ? [] : { files: ['old.js'], version: 30, start: oldStart }),
  })
  const player = createLivePlayer({ tree: makeTree({ root: 'project', files: ['old.js'] }), agents: [] })
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const secondStarted = Promise.withResolvers()
  const packed = (name, version) => ({ shape: 'folders', folders: [[0, 'src']], files: [[1, name]], start, version })
  const trees = []
  const fetchImpl = vi.fn()
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => {
      secondStarted.resolve()
      return second.promise
    })
    .mockRejectedValue(new Error('Unexpected extra tree request'))
  vi.useFakeTimers()
  const { link, sources, source } = treeBridge({
    url,
    fetchImpl,
    onTree(tree) {
      trees.push([tree.version, tree.full === true])
      if (tree.full) player.replaceFiles(tree.files)
      else player.addFiles(tree.files)
      player.removeFiles(tree.removed ?? [])
    },
  })
  try {
    expect(source.url).toContain(`&since=${oldStart}:30`)
    const loading = source.receive('tree-fetch', { start, version: 1 })
    source.receive('tree', { start, version: 2, removed: ['src/older.js'], files: ['src/newer.js'] })
    source.receive('tree-fetch', { start, version: 3 })
    expect(trees).toEqual([])
    first.resolve(reply(packed('older.js', 1)))
    await secondStarted.promise
    expect(trees).toEqual([[1, true], [2, false]])
    expect([...player.state.files.keys()]).toEqual(['src/newer.js'])

    source.receive('tree', { start, version: 4, removed: ['src/latest.js'], files: ['src/final.js'] })
    second.resolve(reply(packed('latest.js', 3)))
    await loading
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl).toHaveBeenLastCalledWith(`${url}/api/tree?at=${start}%3A3`, expect.objectContaining({
      headers: { Accept: 'application/json; shape=folders' },
    }))
    expect(trees).toEqual([[1, true], [2, false], [3, true], [4, false]])
    expect([...player.state.files.keys()]).toEqual(['src/final.js'])
    source.receive('frame', { id: 7 }, `${start}:7`)

    source.onerror()
    expect(source.readyState).toBe(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(sources[1].url).toBe(`${url}/events?after=${start}%3A7&tree=folders&treeFetch=1&since=${start}:4`)
  } finally {
    link.close()
    vi.useRealTimers()
  }
})

it('times out a stalled tree body and backs off on the live stream while frames arrive', async () => {
  const start = '1234'
  const attempts = []
  const seen = []
  const statuses = []
  const readBody = vi.fn(() => new Promise(() => {}))
  const fetchImpl = vi.fn(async (_, { signal }) => {
    attempts.push(signal)
    if (attempts.length === 1) return { ok: true, json: readBody }
    if (attempts.length === 2) return { ok: false, status: 503 }
    return reply({ start, version: 1, files: ['new.js'] })
  })
  vi.useFakeTimers()
  const { link, sources, source } = treeBridge({
    url: 'http://stalled-tree',
    fetchImpl,
    onTree: (tree) => seen.push(tree.files[0]),
    onFrame: (frame) => seen.push(frame.id),
    onStatus: (status) => statuses.push(status),
  })
  try {
    source.onopen()
    source.receive('tree-fetch', { start, version: 1 })
    source.receive('frame', { id: 1 })
    await vi.advanceTimersByTimeAsync(14999)
    expect(readBody).toHaveBeenCalledTimes(1)
    expect(attempts[0].aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(attempts[0].aborted).toBe(true)
    source.receive('frame', { id: 2 })

    await vi.advanceTimersByTimeAsync(999)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    source.receive('frame', { id: 3 })
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(seen).toEqual(['new.js', 1, 2, 3])
    expect(sources).toEqual([source])
    expect(source.readyState).not.toBe(2)
    expect(statuses).toEqual(['connecting', 'live'])
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    link.close()
    vi.useRealTimers()
  }
})

it('resolves a held basename before the later tree that HTTP discovery would return', async () => {
  const start = '1234'
  const tree = makeTree({ root: 'project', files: ['old/math.js'] })
  const agents = [{ id: 'h1', key: 'hermes', name: 'Hermes', parser: 'hermes' }]
  const pipeline = createPipeline({ agents, tree })
  const snapshot = Promise.withResolvers()
  const url = 'http://tree-before-frames'
  const activities = []
  const { link, source } = treeBridge({
    url,
    fetchImpl: async (path) => {
      await snapshot.promise
      return reply(path === `${url}/api/tree?at=${start}%3A1`
        ? { start, version: 1, files: ['a/math.js'] }
        : { start, version: 2, files: ['b/math.js'] })
    },
    onTree: (update) => {
      if (update.full) pipeline.replace(update.files)
      else pipeline.applyDelta(update.files, update.removed)
    },
    onFrame: (frame) => activities.push(...pipeline.push(frame)),
  })
  try {
    const base = { agentId: 'h1', runId: 'run-1' }
    source.receive('frame', { type: 'heartbeat.run.status', createdAt: 0, payload: { ...base, status: 'running' } })
    const loading = source.receive('tree-fetch', { start, version: 1 })
    source.receive('frame', {
      type: 'heartbeat.run.log',
      createdAt: 1000,
      payload: {
        ...base, stream: 'stdout', seq: 1,
        chunk: '  \u250a \ud83d\udcd6 read      math.js  1.2s\n',
      },
    })
    source.receive('tree', { start, version: 2, removed: ['a/math.js'], files: ['b/math.js'] })
    snapshot.resolve()
    await loading
    const call = activities.find((activity) => activity.type === 'tool.start')
    expect(call?.touches).toEqual([{ path: 'a/math.js', mode: 'read', kind: 'file' }])
  } finally {
    link.close()
  }
})

it.each([
  { cap: 'frame count', count: 2000, chunk: '' },
  { cap: 'UTF-8 bytes', count: 1, chunk: '\u00e9'.repeat(1024 * 1024) },
])('finishes the tree read before reopening when the hold passes its $cap cap', async ({ count, chunk }) => {
  const start = '1234'
  const url = 'http://tree-overflow-' + count
  const seen = []
  const snapshot = Promise.withResolvers()
  let signal
  vi.useFakeTimers()
  const { link, sources, source } = treeBridge({
    url,
    fetchImpl: (_, init) => {
      signal = init.signal
      return snapshot.promise
    },
    onFrame: (frame) => seen.push(frame.id),
  })
  try {
    const loading = source.receive('tree-fetch', { start, version: 1 })
    for (let id = 1; id <= count; id += 1) source.receive('frame', { id, chunk }, `${start}:${id}`)
    expect(source.readyState).toBe(0)
    source.receive('frame', { id: count + 1, chunk })
    expect(source.readyState).toBe(2)
    expect(signal.aborted).toBe(false)
    expect(seen).toEqual([])
    snapshot.resolve(reply({ start, version: 1, files: ['new.js'] }))
    await loading
    await vi.advanceTimersByTimeAsync(1000)
    const resumed = sources[1]
    expect(resumed.url).toBe(`${url}/events?after=${start}%3A${count}&tree=folders&treeFetch=1&since=${start}:1`)
    resumed.receive('frame', { id: count + 1 })
    expect(seen).toEqual(Array.from({ length: count + 1 }, (_, i) => i + 1))
  } finally {
    link.close()
    vi.useRealTimers()
  }
})

it('finishes a reset tree under live output near the hold cap and keeps the longer reopen delay', async () => {
  const url = 'http://tree-overflow-after-reset'
  const start = '1234'
  const seen = []
  const reads = []
  const history = 'x'.repeat(4 * 1024 * 1024 - 1024)
  vi.useFakeTimers()
  const { link, source, sources } = treeBridge({
    url,
    fetchImpl: (_, { signal }) => {
      const body = Promise.withResolvers()
      reads.push({ ...body, signal })
      return body.promise
    },
    onTree: (tree) => seen.push(tree.version),
    onFrame: (frame) => seen.push(frame.id),
    onReset: () => seen.push('reset'),
  })
  try {
    source.onopen()
    const first = source.receive('tree-fetch', { start, version: 1 })
    source.receive('frame', { id: 'skipped', chunk: history + 'x'.repeat(2048) }, `${start}:1`)
    reads[0].resolve(reply({ start, version: 1, files: [] }))
    await first
    await vi.advanceTimersByTimeAsync(1000)
    const reset = sources[1]
    reset.onopen()
    reset.receive('reset', { start })
    const loading = reset.receive('tree-fetch', { start, version: 2 })
    reset.receive('frame', { id: 'history', chunk: history }, `${start}:500`)
    for (let i = 0; i < 4; i += 1) {
      reset.receive('frame', { id: `live-${i}`, chunk: 'x'.repeat(512) }, `${start}:${501 + i}`)
    }
    expect(reset.readyState).toBe(2)
    expect(reads[1].signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(sources).toHaveLength(2)
    expect(seen).toEqual([1, 'reset'])

    reads[1].resolve(reply({ start, version: 2, files: ['reset.js'] }))
    await loading
    expect(seen).toEqual([1, 'reset', 2, 'history', 'live-0'])
    await vi.advanceTimersByTimeAsync(1999)
    expect(sources).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(sources[2].url).toBe(`${url}/events?after=${start}%3A501&tree=folders&treeFetch=1&since=${start}:2`)
  } finally {
    link.close()
    vi.useRealTimers()
  }
})

it('holds the version of a large inline update without dropping the first read', async () => {
  const start = '1234'
  const url = 'http://tree-overflow-inline'
  const first = Promise.withResolvers()
  const fetchImpl = vi.fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(reply({ start, version: 2, files: ['after.js'] }))
  const seen = []
  const { link, source } = treeBridge({
    url, fetchImpl, onTree: (tree) => seen.push(tree.version), onFrame: (frame) => seen.push(frame.id),
  })
  try {
    const loading = source.receive('tree-fetch', { start, version: 1 })
    source.receive('frame', { id: 'before', chunk: 'x'.repeat(1024) })
    source.receive('tree', { start, version: 2, files: ['x'.repeat(4 * 1024 * 1024 - 512)] })
    source.receive('frame', { id: 'after' })
    first.resolve(reply({ start, version: 1, files: ['before.js'] }))
    await loading
    expect(fetchImpl.mock.calls.map(([path]) => path)).toEqual([`${url}/api/tree?at=${start}%3A1`, `${url}/api/tree?at=${start}%3A2`])
    expect(seen).toEqual([1, 'before', 2, 'after'])
    expect(source.readyState).toBe(0)
  } finally {
    link.close()
  }
})

it('reads an earlier replay snapshot and returns to the version the page started with', async () => {
  const url = 'http://ordered-tree-replay'
  const start = '1234'
  await discoverBridge({
    url,
    fetchImpl: async (target) => reply(target.endsWith('/api/agents') ? [] : { start, version: 3, files: ['new.js'] }),
  })
  const first = Promise.withResolvers()
  const fetchImpl = vi.fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(reply({ start, version: 3, files: ['new.js'] }))
  const seen = []
  const { link, source } = treeBridge({
    url, since: 3, fetchImpl, onTree: (tree) => seen.push(tree.files[0]), onFrame: (frame) => seen.push(frame.id),
  })
  try {
    const loading = source.receive('tree-fetch', { start, version: 1 })
    source.receive('frame', { id: 'old frame' })
    source.receive('tree-fetch', { start, version: 3 })
    source.receive('frame', { id: 'new frame' })
    first.resolve(reply({ start, version: 1, files: ['old.js'] }))
    await loading
    expect(fetchImpl.mock.calls.map(([path]) => path)).toEqual([`${url}/api/tree?at=${start}%3A1`, `${url}/api/tree?at=${start}%3A3`])
    expect(seen).toEqual(['old.js', 'old frame', 'new.js', 'new frame'])
  } finally {
    link.close()
  }
})

it.each([
  { ok: false, status: 410 },
  reply({ start: '1234', version: 2, files: ['ahead.js'] }),
])('resets and drops the hold when the exact recovery snapshot is unavailable', async (answer) => {
  const start = '1234'
  const url = `http://tree-expired-${answer.ok}`
  const seen = []
  vi.useFakeTimers()
  const { link, source, sources } = treeBridge({
    url,
    fetchImpl: vi.fn()
      .mockResolvedValueOnce(answer)
      .mockResolvedValueOnce(reply({ start, version: 2, files: ['current.js'] })),
    onTree: (tree) => seen.push(tree.version),
    onFrame: (frame) => seen.push(frame.id),
    onReset: () => seen.push('reset'),
  })
  try {
    const loading = source.receive('tree-fetch', { start, version: 1 })
    source.receive('frame', { id: 'held' })
    await loading
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    const resumed = sources[1]
    expect(resumed.url).toBe(`${url}/events?after=reset&tree=folders&treeFetch=1&since=0`)
    resumed.receive('reset', { start })
    await resumed.receive('tree-fetch', { start, version: 2 })
    resumed.receive('frame', { id: 'replayed' })
    expect(seen).toEqual(['reset', 2, 'replayed'])
  } finally {
    link.close()
    vi.useRealTimers()
  }
})

describe('agent discovery', () => {
  const raw = [
    { id: 'a', name: 'agy', adapterType: 'process', adapterConfig: { cwd: 'C:\\Temp\\agent-sandbox' } },
    { id: 'b', name: 'Claude Code', adapterType: 'claude_local', adapterConfig: {} },
    { id: 'c', name: 'Some Bot', adapterType: 'http', adapterConfig: {} },
  ]

  it('picks a parser from the adapter type or the agy name', () => {
    expect(parserFor(raw[0])).toBe('agy')
    expect(parserFor(raw[1])).toBe('claude')
    expect(parserFor(raw[2])).toBeNull()
  })

  it('takes a session reader row parser that names a known harness', () => {
    expect(parserFor({ name: 'Antigravity session', adapterType: 'process', parser: 'agy' })).toBe('agy')
    expect(parserFor({ name: 'Bot', adapterType: 'http', parser: 'nothing' })).toBeNull()
  })

  it('orders known agents first and gives every agent its own key', () => {
    expect(toAgents(raw).map((agent) => agent.key)).toEqual(['claude', 'agy', 'some-bot'])
  })

  it('keeps each agent\'s model and effort for its label, and nothing that is not text', () => {
    const [codex, bad] = toAgents([
      { key: 'codex3', name: 'Codex 3', adapterType: 'codex_local', model: 'gpt-6.2-sol', effort: 'high' },
      { key: 'odd', name: 'Odd', adapterType: 'process', model: 7, effort: { level: 'high' } },
    ])
    expect(codex).toMatchObject({ model: 'gpt-6.2-sol', effort: 'high' })
    expect(bad).toMatchObject({ model: null, effort: null })
  })

  it('keeps two agents with the same parser apart', () => {
    const twins = [
      { id: '1', name: 'Orchestrator', adapterType: 'claude_local', role: 'ceo' },
      { id: '2', name: 'Claude Code', adapterType: 'claude_local', role: 'engineer' },
      { id: '3', name: 'Claude Code', adapterType: 'claude_local' },
    ]
    const agents = toAgents(twins)
    expect(new Set(agents.map((agent) => agent.key)).size).toBe(3)
    expect(Object.fromEntries(agents.map((agent) => [agent.id, agent.key]))).toEqual({
      1: 'claude',
      2: 'claude-code',
      3: 'claude-code-2',
    })
    expect(agents.every((agent) => agent.parser === 'claude')).toBe(true)
  })

  it('carries the role or null', () => {
    const withRoles = [
      { id: '1', name: 'Claude Code', adapterType: 'claude_local', role: 'engineer' },
      { id: '2', name: 'Orchestrator', adapterType: 'claude_local', role: 'ceo' },
      { id: '3', name: 'Some Bot', adapterType: 'http' },
    ]
    expect(Object.fromEntries(toAgents(withRoles).map((agent) => [agent.id, agent.role]))).toEqual({
      1: 'engineer',
      2: 'ceo',
      3: null,
    })
  })

  it('keeps the harness and model the bridge reports', () => {
    const [agent] = toAgents([
      {
        id: 'a',
        name: 'OpenCode',
        adapterType: 'opencode_local',
        harness: 'opencode',
        model: 'opencode-go/deepseek-v4.1-flash',
      },
    ])
    expect(agent).toMatchObject({ harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' })
  })

  it('keeps the key and the sub orchestrator flag the bridge sends', () => {
    const agents = toAgents([
      { id: 'lane', name: 'Claude Code', adapterType: 'claude_local', key: 'claude' },
      { id: 'sub', name: 'Frontend', adapterType: 'claude_local', key: 'sub-frontend', subOrchestrator: true },
    ])
    expect(Object.fromEntries(agents.map((agent) => [agent.id, agent.key]))).toEqual({
      lane: 'claude',
      sub: 'sub-frontend',
    })
    expect(Object.fromEntries(agents.map((agent) => [agent.id, agent.subOrchestrator]))).toEqual({
      lane: false,
      sub: true,
    })
  })

  it('marks the two session readers, and only them', () => {
    const agents = toAgents([
      { id: 'a', name: 'OpenCode', adapterType: 'opencode_local', key: 'opencode' },
      { id: 'b', name: 'Claude Code session', adapterType: 'claude_local', key: 'claude-session' },
      { id: 'c', name: 'OpenCode session', adapterType: 'opencode_local', key: 'opencode-session' },
    ])
    expect(Object.fromEntries(agents.map((agent) => [agent.key, agent.sessionReader]))).toEqual({
      'claude-session': true,
      'opencode-session': true,
      opencode: false,
    })
  })
})

describe('reading the agent list again', () => {
  it('asks the bridge for /api/agents and reads the roster', async () => {
    const calls = []
    const fetchImpl = async (url) => {
      calls.push(url)
      return {
        ok: true,
        json: async () => [
          { id: 'a', key: 'opencode', name: 'OpenCode', adapterType: 'opencode_local' },
          { id: 'b', key: 'claude-session', name: 'Claude Code session', adapterType: 'claude_local' },
        ],
      }
    }
    const agents = await loadAgents('http://127.0.0.1:3100', fetchImpl)
    expect(calls).toEqual(['http://127.0.0.1:3100/api/agents'])
    expect(agents.map((agent) => [agent.key, agent.sessionReader])).toEqual([
      ['claude-session', true],
      ['opencode', false],
    ])
  })

  it('fails when the bridge does not answer', async () => {
    await expect(loadAgents('http://127.0.0.1:3100', async () => ({ ok: false, status: 500 }))).rejects.toThrow('500')
  })
})

describe('the roster diff', () => {
  const lane = (key) => ({ key, name: key })

  it('finds a new and a gone agent and leaves the rest alone', () => {
    const diff = diffRoster([lane('opencode'), lane('claude')], [lane('opencode'), lane('hermes')])
    expect(diff.added.map((agent) => agent.key)).toEqual(['hermes'])
    expect(diff.removed.map((agent) => agent.key)).toEqual(['claude'])
    expect(diff.reordered).toBe(false)
    expect(diff.changed).toBe(true)
  })

  it('reports no change for the same roster', () => {
    const roster = [lane('opencode'), lane('claude')]
    const diff = diffRoster(roster, roster.map((agent) => ({ ...agent })))
    expect(diff.added).toEqual([])
    expect(diff.removed).toEqual([])
    expect(diff.reordered).toBe(false)
    expect(diff.changed).toBe(false)
  })

  it('detects edits to roster label fields', () => {
    const before = { key: 'codex2', name: 'Coder', harness: 'codex', model: 'old', effort: 'low' }
    for (const [field, value] of Object.entries({ name: 'New', harness: 'claude', model: 'new', effort: 'high' })) {
      expect(diffRoster([before], [{ ...before, [field]: value }]).changed).toBe(true)
    }
  })

  it('reports a reorder of the same agents, since the slots follow the roster order', () => {
    const diff = diffRoster([lane('opencode'), lane('claude')], [lane('claude'), lane('opencode')])
    expect(diff.added).toEqual([])
    expect(diff.removed).toEqual([])
    expect(diff.reordered).toBe(true)
    expect(diff.changed).toBe(true)
  })

  it('copes with a missing or empty list', () => {
    expect(diffRoster(null, [lane('opencode')])).toMatchObject({ changed: true })
    expect(diffRoster([lane('opencode')], null)).toMatchObject({ changed: true })
    expect(diffRoster([], [])).toMatchObject({ changed: false })
  })
})

describe('incremental pipeline', () => {
  it('restarts the activity clock for replacement history', () => {
    const tree = makeTree({ root: 'project', files: [] })
    const agents = [
      { id: 'session', key: 'claude-session', name: 'Session' },
      { id: 'lane', key: 'codex', name: 'Lane' },
    ]
    const recovered = createPipeline({ agents, tree })
    const fresh = createPipeline({ agents, tree })
    const noon = '2026-12-08T12:00:00Z'
    const end = '2026-12-08T11:00:00Z'
    const frame = (id, createdAt, agentId, runId, status, extra = {}) => ({
      id, type: 'heartbeat.run.status', createdAt, payload: { agentId, runId, status, ...extra },
    })
    recovered.push(frame('new', noon, 'lane', 'new', 'succeeded'))
    recovered.reset()
    const history = [
      frame('session', '2026-12-08T10:58:00Z', 'session', 's', 'running', { session: 's1' }),
      frame('start', '2026-12-08T10:59:00Z', 'lane', 'old', 'running', { startedBy: { harness: 'claude', session: 's1' } }),
      frame('end', end, 'lane', 'old', 'succeeded'),
      frame('out-of-order', '2026-12-08T10:59:30Z', 'session', 's', 'succeeded'),
    ]
    const replay = (pipeline) => {
      const player = createLivePlayer({ agents, tree })
      const activities = history.flatMap((item) => pipeline.push(item))
      player.push(activities)
      return { activities, agents: player.state.agents }
    }
    const actual = replay(recovered)
    const expected = replay(fresh)
    expect(actual.activities.map((item) => item.time)).toEqual(expected.activities.map((item) => item.time))
    expect(actual.activities.slice(-2).map((item) => item.time)).toEqual([Date.parse(end), Date.parse(end)])
    for (const [at, top] of [[Date.parse(end) + 5 * 60000, 'claude-session'], [Date.parse(noon), '']]) {
      expect(laneStarterTop({ agents: expected.agents, at })).toBe(top)
      expect(laneStarterTop({ agents: actual.agents, at })).toBe(top)
    }
  })

  it('clears the first-run child prefix on reset so a reset pipeline matches a fresh pipeline on Hermes history', () => {
    const tree = makeTree({ root: 'project', files: [] })
    const agents = [{ id: 'h1', key: 'hermes', name: 'Hermes', parser: 'hermes' }]
    const recovered = createPipeline({ agents, tree })
    const fresh = createPipeline({ agents, tree })
    const delegate = `${JSON.stringify({ hermes: 'call', id: 'd1', name: 'delegate_task', args: { tasks: [{ goal: 'inspect' }] } })}\n`
    const workerCall = `${JSON.stringify({ hermes: 'call', id: 'w1', name: 'read_file', agent: 'worker', args: { path: 'a.js' } })}\n`
    const frame = (id, ms, type, payload) => ({ id, type, createdAt: new Date(ms).toISOString(), payload })

    recovered.push(frame('old-s', 0, 'heartbeat.run.status', { agentId: 'h1', runId: 'old', status: 'running' }))
    recovered.push(frame('old-l', 10, 'heartbeat.run.log', { agentId: 'h1', runId: 'old', stream: 'stdout', seq: 1, chunk: delegate }))
    recovered.reset()

    const history = [
      frame('s', 100, 'heartbeat.run.status', { agentId: 'h1', runId: 'new', status: 'running' }),
      frame('l1', 200, 'heartbeat.run.log', { agentId: 'h1', runId: 'new', stream: 'stdout', seq: 1, chunk: delegate + workerCall }),
      frame('e', 300, 'heartbeat.run.status', { agentId: 'h1', runId: 'new', status: 'succeeded' }),
    ]
    const actual = history.flatMap((item) => recovered.push(item))
    const expected = history.flatMap((item) => fresh.push(item))
    expect(actual.filter((item) => item.type === 'agent.spawn').map((item) => item.child)).toEqual(['hermes~1'])
    expect(actual.map((item) => ({ type: item.type, agent: item.agent, child: item.child }))).toEqual(
      expected.map((item) => ({ type: item.type, agent: item.agent, child: item.child })),
    )
  })

  it('gives the same activities as the batch pipeline', () => {
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    const live = [...recording.frames.flatMap((frame) => pipeline.push(frame)), ...pipeline.flush()]
    const batch = buildActivities(recording.frames, { agents: recording.agents, tree: recording.tree })
    expect(live).toEqual(batch)
  })

  it('reads one orchestrator message frame as one agent.message activity', () => {
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    const at = '2026-10-20T00:00:00.000Z'
    const frame = {
      id: 'message-1',
      companyId: 'company-orchestrator',
      type: 'orchestrator.message',
      createdAt: at,
      payload: { from: 'orchestrator', to: 'sub-front', kind: 'order', ts: at },
    }
    const activities = pipeline.push(frame)
    expect(activities).toHaveLength(1)
    expect(activities[0]).toMatchObject({
      type: 'agent.message',
      agent: 'orchestrator',
      to: 'sub-front',
      kind: 'order',
      runId: null,
      time: Date.parse(at),
    })
    expect(Number.isInteger(activities[0].order)).toBe(true)
    expect(pipeline.push(frame)).toEqual([])
    expect(pipeline.push({ ...frame, id: 'message-2', payload: { ...frame.payload, kind: 'talk' } })).toEqual([])
  })

  it('gives a frame with a time that does not parse the time before it, so the replay keeps going', () => {
    const frames = recording.frames.map((frame) => ({ ...frame, payload: { ...frame.payload } }))
    const bad = frames.findIndex((frame, index) => index > 0 && frame.type === 'heartbeat.run.status' && frame.payload.status === 'running')
    frames[bad].createdAt = 'not a date'
    const activities = buildActivities(frames, { agents: recording.agents, tree: recording.tree })
    expect(activities.every((activity) => Number.isFinite(activity.time))).toBe(true)
    const player = createPlayer({ activities, tree: recording.tree, agents: recording.agents })
    expect(Number.isFinite(player.duration)).toBe(true)
    player.seek(player.duration)
    const clean = createPlayer({ activities: recording.activities, tree: recording.tree, agents: recording.agents })
    clean.seek(clean.duration)
    expect(player.snapshot().agents.map((agent) => agent.status)).toEqual(clean.snapshot().agents.map((agent) => agent.status))
  })

  it('opens a run again when a running status follows its end, and reads its later lines', () => {
    const line = recording.frames.find((frame, index) => {
      if (frame.type !== 'heartbeat.run.log') return false
      const probe = createPipeline({ agents: recording.agents, tree: recording.tree })
      return [...probe.push({ ...frame, payload: { ...frame.payload, runId: `probe${index}` } }), ...probe.flush()].some((activity) => activity.type.startsWith('tool.'))
    })
    const agent = recording.agents.find((item) => item.id === line.payload.agentId)
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    const status = (status, at) => ({ type: 'heartbeat.run.status', createdAt: at, payload: { agentId: agent.id, runId: 'r1', status } })
    const out = [
      ...pipeline.push(status('running', '2026-01-01T00:00:00Z')),
      ...pipeline.push(status('failed', '2026-01-01T00:10:00Z')),
      ...pipeline.push(status('running', '2026-01-01T00:11:00Z')),
      ...pipeline.push({ ...line, createdAt: '2026-01-01T00:11:01Z', payload: { ...line.payload, runId: 'r1', seq: 7, ts: '2026-01-01T00:11:01Z' } }),
      ...pipeline.push(status('succeeded', '2026-01-01T00:12:00Z')),
      ...pipeline.flush(),
    ].filter((activity) => activity.runId === 'r1')
    const types = out.map((activity) => activity.type)
    expect(types.filter((type) => type === 'run.start')).toHaveLength(2)
    expect(types.some((type) => type.startsWith('tool.'))).toBe(true)
    expect(out.filter((activity) => activity.type === 'run.end').map((activity) => activity.ok)).toEqual([false, true])
  })

  it('ignores frames from agents it does not know', () => {
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    expect(pipeline.push({ type: 'heartbeat.run.queued', createdAt: '2026-01-01T00:00:00Z', payload: { agentId: 'nobody' } })).toEqual([])
  })

  it('adds late-started agents so their frames produce activities', () => {
    const claudeSession = { id: 'session-claude', key: 'claude-session', name: 'Claude Code session', parser: 'claude' }
    const pipeline = createPipeline({ agents: [claudeSession], tree: recording.tree })
    const frame = {
      type: 'heartbeat.run.status',
      createdAt: '2026-11-20T00:00:00Z',
      payload: { agentId: 'agent-agy2', runId: 'r-late', status: 'running' },
    }
    expect(pipeline.push(frame)).toEqual([])
    pipeline.addAgents(null)
    pipeline.addAgents([null, {}, { id: '' }, { id: 'agent-agy2', key: 'agy2', name: 'agy2', parser: 'agy' }])
    pipeline.addAgents([{ id: 'agent-agy2', key: 'other', name: 'other', parser: 'claude' }])
    const activities = pipeline.push(frame)
    expect(activities).toHaveLength(1)
    expect(activities[0]).toMatchObject({ type: 'run.start', agent: 'agy2', runId: 'r-late' })
  })

  it('lets commands touch a file it has just learned', () => {
    const tree = makeTree({ root: 'agent-sandbox', files: [], created: [] })
    const pipeline = createPipeline({ agents: recording.agents, tree })
    pipeline.learn(['src/math.js'])
    expect(pipeline.context.files).toEqual(['src/math.js'])
    expect(pipeline.context.dirs).toEqual(['', 'src'])
  })

  it('learns files from earlier replay frames for subsequent shell commands', () => {
    const tree = makeTree({ root: 'demo', files: [] })
    const agent = { id: 'a', key: 'claude', parser: 'claude' }
    const log = (seq, name, input) => ({
      type: 'heartbeat.run.log',
      createdAt: new Date(seq * 1000).toISOString(),
      payload: {
        agentId: agent.id, runId: 'r1', stream: 'stdout', seq,
        chunk: `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `call-${seq}`, name, input }] } })}\n`,
      },
    })
    const frames = [
      log(1, 'Write', { file_path: 'src/new.txt' }),
      log(2, 'Read', { file_path: 'src/other.txt' }),
      log(3, 'Bash', { command: 'cat src/new.txt src/other.txt' }),
    ]
    const shell = buildActivities(frames, { agents: [agent], tree }).find((activity) => activity.tool === 'shell')
    expect(shell.touches).toEqual([
      { kind: 'file', mode: 'read', path: 'src/new.txt' },
      { kind: 'file', mode: 'read', path: 'src/other.txt' },
    ])
  })

  it('answers a Hermes read and an ls command before any index is warmed', () => {
    const tree = makeTree({ root: 'project', files: ['src/math.js', 'docs/notes.md'], created: [] })
    const agents = [{ id: 'h1', key: 'hermes', name: 'Hermes', parser: 'hermes' }]
    const pipeline = createPipeline({ agents, tree })
    const at = (n) => new Date(Date.parse('2026-10-20T00:00:00Z') + n).toISOString()
    const base = { agentId: 'h1', runId: 'run-1' }
    pipeline.push({ type: 'heartbeat.run.status', createdAt: at(0), payload: { ...base, status: 'running' } })
    const out = pipeline.push({
      type: 'heartbeat.run.log',
      createdAt: at(1000),
      payload: {
        ...base,
        stream: 'stdout',
        seq: 1,
        chunk: '  \u250a \ud83d\udcd6 read      math.js  1.2s\n  \u250a \ud83d\udcbb $         ls src  1.0s\n',
      },
    })
    const starts = out.filter((activity) => activity.type === 'tool.start')
    expect(starts.map((activity) => activity.label)).toEqual(['read src/math.js', '$ ls src'])
    expect(starts[0].touches).toEqual([{ path: 'src/math.js', mode: 'read', kind: 'file' }])
    expect(starts[1].touches).toEqual([{ path: 'src', mode: 'list', kind: 'dir' }])
  })

  it('warms both indexes and keeps learning new paths', () => {
    const tree = makeTree({ root: 'project', files: ['src/math.js'], created: [] })
    const pipeline = createPipeline({ agents: recording.agents, tree })
    expect(pipeline.context.files).toEqual(['src/math.js'])
    pipeline.warm()
    pipeline.learn(['src/new.js', 'src/new.js'])
    expect(pipeline.context.files).toEqual(['src/math.js', 'src/new.js'])
    expect(pipeline.context.dirs).toEqual(['', 'src'])
  })

  it('keeps a bounded memory of the frames it has seen over a long session', () => {
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    const agentId = recording.agents[0].id
    const at = (n) => new Date(Date.parse('2026-10-20T00:00:00Z') + n).toISOString()
    for (let run = 0; run < 300; run += 1) {
      const runId = `run-${run}`
      pipeline.push({ id: `s${run}`, type: 'heartbeat.run.status', createdAt: at(run * 100), payload: { agentId, runId, status: 'running' } })
      for (let seq = 0; seq < 100; seq += 1) {
        pipeline.push({ id: `l${run}-${seq}`, type: 'heartbeat.run.log', createdAt: at(run * 100 + seq), payload: { agentId, runId, stream: 'stdout', seq, chunk: 'thinking\n' } })
      }
      pipeline.push({ id: `e${run}`, type: 'heartbeat.run.status', createdAt: at(run * 100 + 99), payload: { agentId, runId, status: 'succeeded' } })
    }
    expect(pipeline.remembered().keys).toBeLessThanOrEqual(SEEN_LIMIT)
    expect(pipeline.remembered().runs).toBe(0)
    const late = { id: 'e299', type: 'heartbeat.run.status', createdAt: at(29999), payload: { agentId, runId: 'run-299', status: 'succeeded' } }
    expect(pipeline.push(late)).toEqual([])
  })

  it('drops a log chunk that comes after the run ended instead of opening the run again', () => {
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    const agent = recording.agents.find((entry) => entry.key === 'opencode')
    const at = (n) => new Date(Date.parse('2026-10-20T00:00:00Z') + n).toISOString()
    const read = `${JSON.stringify({ type: 'tool_use', part: { id: 'late', tool: 'read', state: { status: 'completed', input: { path: 'C:\\Temp\\agent-sandbox\\src\\math.js' }, output: 'x' } } })}\n`
    for (let run = 0; run < 50; run += 1) {
      const runId = `run-${run}`
      const base = { agentId: agent.id, runId }
      pipeline.push({ id: `q${run}`, type: 'heartbeat.run.queued', createdAt: at(run * 10), payload: base })
      pipeline.push({ id: `r${run}`, type: 'heartbeat.run.status', createdAt: at(run * 10 + 1), payload: { ...base, status: 'running' } })
      const live = pipeline.push({ id: `l${run}`, type: 'heartbeat.run.log', createdAt: at(run * 10 + 2), payload: { ...base, stream: 'stdout', seq: 1, chunk: read } })
      expect(live.map((activity) => activity.type)).toContain('tool.start')
      pipeline.push({ id: `s${run}`, type: 'heartbeat.run.status', createdAt: at(run * 10 + 3), payload: { ...base, status: 'succeeded' } })
      const late = pipeline.push({ id: `x${run}`, type: 'heartbeat.run.log', createdAt: at(run * 10 + 4), payload: { ...base, stream: 'stdout', seq: 2, chunk: read } })
      expect(late).toEqual([])
    }
    expect(pipeline.remembered()).toMatchObject({ runs: 0, parsers: 0 })
    expect(pipeline.flush()).toEqual([])
  })

  it('still reads the log of a run it joined after the start', () => {
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    const agent = recording.agents.find((entry) => entry.key === 'opencode')
    const read = `${JSON.stringify({ type: 'tool_use', part: { id: 'mid', tool: 'read', state: { status: 'completed', input: { path: 'C:\\Temp\\agent-sandbox\\src\\math.js' }, output: 'x' } } })}\n`
    const out = pipeline.push({ id: 'm1', type: 'heartbeat.run.log', createdAt: '2026-10-20T00:00:00Z', payload: { agentId: agent.id, runId: 'joined', stream: 'stdout', seq: 40, chunk: read } })
    expect(out.find((activity) => activity.type === 'tool.start').touches).toEqual([{ path: 'src/math.js', mode: 'read', kind: 'file' }])
    expect(pipeline.remembered()).toMatchObject({ runs: 1, parsers: 1 })
  })

  it('keeps open calls and split results of running sessions across idle sweeps', () => {
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    const agent = recording.agents.find((entry) => entry.key === 'claude')
    const base = Date.parse('2026-10-20T00:00:00Z')
    const at = (ms) => new Date(base + ms).toISOString()
    const read = (id) => `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: 'src/math.js' } }] } })}\n`
    const frame = (id, type, ms, payload) => ({
      id,
      type,
      createdAt: at(ms),
      payload: { agentId: agent.id, ...payload },
    })

    const result = `${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'old-call' }] } })}\n`
    pipeline.push(frame('s1', 'heartbeat.run.status', 0, { runId: 'idle-run', status: 'running' }))
    pipeline.push(frame('l1', 'heartbeat.run.log', 1000, { runId: 'idle-run', stream: 'stdout', seq: 1, ts: at(1000), chunk: read('old-call') + result.slice(0, 30) }))
    expect(pipeline.remembered()).toMatchObject({ runs: 1, parsers: 1 })

    pipeline.push(frame('s2', 'heartbeat.run.status', RUN_IDLE_MS, { runId: 'other-run', status: 'running' }))
    expect(pipeline.remembered()).toMatchObject({ runs: 2, parsers: 1 })

    pipeline.push(frame('s3', 'heartbeat.run.status', RUN_IDLE_MS + 1001, { runId: 'other-run', status: 'succeeded' }))
    expect(pipeline.remembered()).toMatchObject({ runs: 1, parsers: 1 })

    const out = pipeline.push(
      frame('l2', 'heartbeat.run.log', RUN_IDLE_MS + 2000, { runId: 'idle-run', stream: 'stdout', seq: 2, ts: at(RUN_IDLE_MS + 2000), chunk: result.slice(30) })
    )
    expect(out).toEqual([expect.objectContaining({ type: 'tool.end', id: 'old-call', ok: true })])
    pipeline.push(frame('s4', 'heartbeat.run.status', RUN_IDLE_MS + 2001, { runId: 'idle-run', status: 'succeeded' }))
    expect(pipeline.remembered()).toMatchObject({ runs: 0, parsers: 0 })
  })

  it('expires an open run only after four idle windows of quiet', () => {
    const agent = { id: 'a', key: 'claude', parser: 'claude' }
    const pipeline = createPipeline({ agents: [agent], tree: makeTree({ root: 'demo', files: [] }) })
    const at = (ms) => new Date(ms).toISOString()
    const chunk = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'read', name: 'Read', input: { file_path: 'a.txt' } }] } })}
`
    pipeline.push({ id: 's', type: 'heartbeat.run.status', createdAt: at(0), payload: { agentId: 'a', runId: 'open', status: 'running' } })
    pipeline.push({ id: 'l', type: 'heartbeat.run.log', createdAt: at(1), payload: { agentId: 'a', runId: 'open', stream: 'stdout', seq: 1, chunk } })

    expect(pipeline.push({ type: 'other', createdAt: at(RUN_IDLE_MS + 10) })).toEqual([])
    expect(pipeline.push({ type: 'other', createdAt: at(4 * RUN_IDLE_MS) })).toEqual([])
    expect(pipeline.remembered()).toMatchObject({ runs: 1, parsers: 1 })

    const expired = pipeline.push({ type: 'other', createdAt: at(4 * RUN_IDLE_MS + 2) })
    expect(expired).toEqual([expect.objectContaining({ type: 'run.end', runId: 'open', ok: false, error: 'Run expired after inactivity.' })])
    expect(pipeline.remembered()).toMatchObject({ runs: 0, parsers: 0 })
  })

  describe('open runs that go quiet', () => {
    const agent = { id: 'a', key: 'claude', parser: 'claude' }
    const at = (ms) => new Date(ms).toISOString()
    const read = (id) => `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: 'a.txt' } }] } })}
`
    const make = (agents = [agent]) => createPipeline({ agents, tree: makeTree({ root: 'demo', files: [] }) })
    const running = (pipeline, runId, ms = 0, agentId = 'a') => pipeline.push({ id: `s-${runId}`, type: 'heartbeat.run.status', createdAt: at(ms), payload: { agentId, runId, status: 'running' } })
    const log = (id, runId, ms, seq, chunk, agentId = 'a') => ({ id, type: 'heartbeat.run.log', createdAt: at(ms), payload: { agentId, runId, stream: 'stdout', seq, chunk } })
    const QUIET = 4 * RUN_IDLE_MS + 5

    it('parses a stdout log that returns after four idle windows without expiring its own run', () => {
      const pipeline = make()
      running(pipeline, 'open')
      const out = pipeline.push(log('l1', 'open', QUIET, 1, read('late')))
      expect(out.some((activity) => activity.type === 'run.end')).toBe(false)
      expect(out).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'tool.start', id: 'late' })]))
    })

    it('resumes a run that an intervening frame expired, while a real end still drops late logs', () => {
      const pipeline = make()
      running(pipeline, 'open')
      const expired = pipeline.push({ type: 'other', createdAt: at(QUIET) })
      expect(expired).toEqual([expect.objectContaining({ type: 'run.end', runId: 'open', ok: false })])
      const out = pipeline.push(log('l1', 'open', QUIET + 10, 1, read('back')))
      expect(out).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'tool.start', id: 'back' })]))
      expect(pipeline.push({ type: 'other', createdAt: at(QUIET + 20) })).toEqual([])
      pipeline.push({ id: 'e', type: 'heartbeat.run.status', createdAt: at(QUIET + 30), payload: { agentId: 'a', runId: 'open', status: 'succeeded' } })
      expect(pipeline.push(log('l2', 'open', QUIET + 40, 2, read('dropped')))).toEqual([])
    })

    it('ends a start-only open run on expiry so the live player leaves working', () => {
      const pipeline = make()
      const player = createLivePlayer({ agents: [agent], tree: makeTree({ root: 'demo', files: [] }) })
      player.push(running(pipeline, 'quiet'))
      expect(agentStateWord(player.state.agents.get('claude')).word).toBe('thinking')
      const expired = pipeline.push({ type: 'other', createdAt: at(QUIET) })
      expect(expired).toEqual([expect.objectContaining({ type: 'run.end', runId: 'quiet', ok: false, error: 'Run expired after inactivity.' })])
      player.push(expired)
      expect(agentStateWord(player.state.agents.get('claude')).word).not.toBe('thinking')
    })

    it.each([
      ['a text-only', `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } })}\n`],
      ['a tool-call', read('back')],
    ])('clears the expiry error when %s log returns after expiry', (_name, chunk) => {
      const pipeline = make()
      const player = createLivePlayer({ agents: [agent], tree: makeTree({ root: 'demo', files: [] }) })
      player.push(running(pipeline, 'quiet'))
      player.push(pipeline.push({ type: 'other', createdAt: at(QUIET) }))
      expect(player.state.agents.get('claude').error).toBe('Run expired after inactivity.')
      player.push(pipeline.push(log('l1', 'quiet', QUIET + 10, 1, chunk)))
      const state = player.state.agents.get('claude')
      expect(state.error).toBeNull()
      expect(state.status).toBe('working')
    })

    it('preserves the starter and start time when the selected run resumes after expiry', () => {
      const pipeline = make()
      const player = createLivePlayer({ agents: [agent], tree: makeTree({ root: 'demo', files: [] }) })
      const startedBy = { harness: 'agy', session: 'session-demo' }
      player.push(pipeline.push({
        type: 'heartbeat.run.status',
        createdAt: at(1),
        payload: { agentId: 'a', runId: 'open', status: 'running', startedBy },
      }))
      const lane = player.state.agents.get('claude')
      expect(lane).toMatchObject({ startedBy, startedAt: 1, runs: 1 })
      player.push(pipeline.push({ type: 'other', createdAt: at(QUIET) }))
      expect(lane).toMatchObject({ status: 'error', error: 'Run expired after inactivity.' })

      player.push(pipeline.push(log('l1', 'open', QUIET + 10, 1, read('back'))))
      expect(lane).toMatchObject({ runId: 'open', startedBy, startedAt: 1, endedAt: 0, runs: 1, status: 'working', error: null })
    })

    it('keeps a newer selected run when an older expired run sends stdout', () => {
      const pipeline = make()
      const player = createLivePlayer({ agents: [agent], tree: makeTree({ root: 'demo', files: [] }) })
      player.push(running(pipeline, 'older'))
      player.push(running(pipeline, 'newer', RUN_IDLE_MS))
      player.push(pipeline.push(log('l1', 'newer', RUN_IDLE_MS + 1, 1, read('current'))))
      const expired = pipeline.push({ type: 'other', createdAt: at(QUIET) })
      expect(expired).toEqual([expect.objectContaining({ type: 'run.end', runId: 'older', ok: false })])
      player.push(expired)

      player.push(pipeline.push(log('l2', 'older', QUIET + 1, 1, read('returning'))))
      const lane = player.state.agents.get('claude')
      expect(lane).toMatchObject({ runId: 'newer', startedAt: RUN_IDLE_MS, runs: 2, status: 'working', error: null })
      expect([...lane.openCalls.keys()]).toEqual(['current'])
      expect(lane.workByRun.get('older').openCalls.has('returning')).toBe(true)
    })

    it('keeps writes across expiry and resume until the real end and rebuilds the same state on seek', () => {
      const tree = makeTree({ root: 'demo', files: ['a.txt'] })
      const pipeline = createPipeline({ agents: [agent], tree })
      const player = createLivePlayer({ agents: [agent], tree })
      const writeChunk = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: 'a.txt' } }] } })}\n${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', is_error: false }] } })}\n`
      const activities = []
      const push = (frame) => {
        const items = pipeline.push(frame)
        activities.push(...items)
        player.push(items)
        return items
      }

      push({ id: 's-open', type: 'heartbeat.run.status', createdAt: at(0), payload: { agentId: 'a', runId: 'open', status: 'running' } })
      push(log('l0', 'open', 1, 1, writeChunk))
      const expired = push({ type: 'other', createdAt: at(QUIET) })
      expect(expired).toEqual([expect.objectContaining({ type: 'run.end', runId: 'open', ok: false, expired: true })])
      expect(player.state.files.get('a.txt').yellow).toBe(false)

      push(log('l1', 'open', QUIET + 10, 2, read('back')))
      push({ id: 'e-open', type: 'heartbeat.run.status', createdAt: at(QUIET + 20), payload: { agentId: 'a', runId: 'open', status: 'succeeded' } })
      expect(player.state.files.get('a.txt').yellow).toBe(true)

      const replay = createPlayer({ activities, tree, agents: [agent] })
      const expiryIndex = activities.findIndex((item) => item.type === 'run.end' && item.expired === true)
      replay.seek(replay.stamps[expiryIndex])
      expect(replay.state.files.get('a.txt').yellow).toBe(false)
      expect(replay.state.agents.get('claude').openCalls.size).toBe(0)
      expect(replay.state.agents.get('claude').workByRun.get('open').runWrites.has('a.txt')).toBe(true)

      replay.seek(replay.duration)
      expect(replay.state.files.get('a.txt').yellow).toBe(true)
      expect(replay.state.agents.get('claude').workByRun.has('open')).toBe(false)
    })

    it('flushes the parser on expiry so an open call ends as failed', () => {
      const copilot = { id: 'c', key: 'copilot', parser: 'copilot' }
      const pipeline = make([copilot])
      running(pipeline, 'cp', 0, 'c')
      pipeline.push(log('l1', 'cp', 1, 1, `${JSON.stringify({ type: 'tool_call', id: 'open-call', name: 'read', arguments: { path: 'a.txt' } })}
`, 'c'))
      const expired = pipeline.push({ type: 'other', createdAt: at(QUIET) })
      expect(expired).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'tool.end', id: 'open-call', ok: false }),
        expect.objectContaining({ type: 'run.end', runId: 'cp', ok: false }),
      ]))
    })

    it('caps the ended and expired sets at 1000 entries', () => {
      const pipeline = make()
      for (let n = 0; n < 1005; n += 1) {
        running(pipeline, `end-${n}`)
        pipeline.push({ id: `x-${n}`, type: 'heartbeat.run.status', createdAt: at(1), payload: { agentId: 'a', runId: `end-${n}`, status: 'succeeded' } })
      }
      expect(pipeline.push(log('old', 'end-0', 2, 1, read('r0')))).toContainEqual(expect.objectContaining({ type: 'tool.start' }))
      expect(pipeline.push(log('new', 'end-1004', 2, 1, read('r1')))).toEqual([])
      for (let n = 0; n < 1005; n += 1) running(pipeline, `exp-${n}`, 3)
      pipeline.push({ type: 'other', createdAt: at(QUIET + 3) })
      const quiet = (id, runId, ms) => pipeline.push(log(id, runId, ms, 1, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } })}
`))
      quiet('first', 'exp-0', QUIET + 4)
      quiet('last', 'exp-1004', QUIET + 5)
      const ends = pipeline.push({ type: 'other', createdAt: at(3 * QUIET) }).filter((activity) => activity.type === 'run.end').map((activity) => activity.runId)
      expect(ends).toContain('exp-1004')
      expect(ends).not.toContain('exp-0')
    })
  })

  it('closes visible calls when evicting a run inferred from logs', () => {
    const agent = { id: 'a', key: 'claude', parser: 'claude' }
    const tree = makeTree({ root: 'demo', files: [] })
    const pipeline = createPipeline({ agents: [agent], tree })
    const player = createLivePlayer({ agents: [agent], tree })
    const chunk = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'read', name: 'Read', input: { file_path: 'a.txt' } }] } })}\n`
    player.push(pipeline.push({
      type: 'heartbeat.run.log', createdAt: new Date(0).toISOString(),
      payload: { agentId: agent.id, runId: 'inferred', stream: 'stdout', chunk },
    }))
    expect(player.state.agents.get(agent.key).openCalls.size).toBe(1)

    const expired = pipeline.push({ type: 'other', createdAt: new Date(RUN_IDLE_MS + 1).toISOString() })
    expect(expired).toEqual([expect.objectContaining({ type: 'run.end', runId: 'inferred', ok: false, error: 'Run expired after inactivity.' })])
    player.push(expired)
    expect(player.state.agents.get(agent.key).openCalls.size).toBe(0)
    expect(pipeline.remembered()).toMatchObject({ runs: 0, parsers: 0 })
  })

  it('drops a half line held by a run parser that went idle', () => {
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    const agent = recording.agents.find((entry) => entry.key === 'claude')
    const base = Date.parse('2026-10-20T00:00:00Z')
    const at = (ms) => new Date(base + ms).toISOString()
    const full = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'half', name: 'Read', input: { file_path: 'src/math.js' } }] } })}\n`
    const frame = (id, ms, seq, chunk) => ({
      id,
      type: 'heartbeat.run.log',
      createdAt: at(ms),
      payload: { agentId: agent.id, runId: 'half-run', stream: 'stdout', seq, ts: at(ms), chunk },
    })

    expect(pipeline.push(frame('h1', 0, 1, full.slice(0, 30)))).toEqual([])
    pipeline.push({
      id: 'h2',
      type: 'heartbeat.run.status',
      createdAt: at(RUN_IDLE_MS + 1),
      payload: { agentId: agent.id, runId: 'other-run', status: 'running' },
    })
    expect(pipeline.remembered()).toMatchObject({ runs: 1, parsers: 0 })
    expect(pipeline.push(frame('h3', RUN_IDLE_MS + 1000, 2, full.slice(30)))).toEqual([])
    expect(pipeline.flush().filter((activity) => activity.type === 'tool.start')).toEqual([])
  })

  it('shows an error event that comes after the run ended without keeping the run open', () => {
    const pipeline = createPipeline({ agents: recording.agents, tree: recording.tree })
    const agent = recording.agents[0]
    const at = (n) => new Date(Date.parse('2026-10-20T00:00:00Z') + n).toISOString()
    for (let run = 0; run < 50; run += 1) {
      const runId = `run-${run}`
      pipeline.push({ id: `q${run}`, type: 'heartbeat.run.queued', createdAt: at(run * 10), payload: { agentId: agent.id, runId } })
      pipeline.push({ id: `f${run}`, type: 'heartbeat.run.status', createdAt: at(run * 10 + 1), payload: { agentId: agent.id, runId, status: 'failed' } })
      const late = pipeline.push({
        id: `x${run}`,
        type: 'heartbeat.run.event',
        createdAt: at(run * 10 + 2),
        payload: { agentId: agent.id, runId, seq: 1, level: 'error', message: 'spawn failed' },
      })
      expect(late).toEqual([expect.objectContaining({ type: 'error', agent: agent.key, text: 'spawn failed' })])
    }
    expect(pipeline.remembered().runs).toBe(0)
  })

  it('learns a large project again and again without slowing the page', () => {
    const files = Array.from({ length: 40000 }, (_, index) => `pkg${index % 200}/lib/file${index}.js`)
    const tree = makeTree({ root: 'big', files, created: [] })
    const pipeline = createPipeline({ agents: recording.agents, tree })
    const started = performance.now()
    for (let round = 0; round < 4; round += 1) pipeline.learn([...files, `new/file${round}.js`])
    expect(performance.now() - started).toBeLessThan(1000)
    expect(pipeline.context.files).toHaveLength(40004)
    expect(new Set(pipeline.context.files).size).toBe(40004)
    expect(pipeline.context.dirs.filter((dir) => dir === 'new')).toEqual(['new'])
  })
})

describe('live player', () => {
  const empty = makeTree({ root: 'agent-sandbox', files: [], created: [] })

  it('builds the room from a tree that starts empty', () => {
    const player = createLivePlayer({ tree: empty, agents: recording.agents })
    const pipeline = createPipeline({ agents: recording.agents, tree: empty })
    for (const frame of recording.frames) {
      player.push(pipeline.push(frame))
      pipeline.learn([...player.state.files.keys()])
    }
    for (const path of ['src/math.js', 'docs/agy-report.md', 'test/strings.test.js']) {
      expect(player.state.files.has(path)).toBe(true)
    }
    expect(player.state.dirs.get('src').opened).toBe(true)
  })

  it('reports a live snapshot with the link status', () => {
    const player = createLivePlayer({ tree: empty, agents: recording.agents })
    expect(player.snapshot()).toMatchObject({ live: true, playing: true, status: 'connecting' })
    player.setStatus('live')
    expect(player.snapshot().status).toBe('live')
  })

  it('tells the scene about every activity and the listeners about each push', () => {
    const seen = []
    let notified = 0
    const player = createLivePlayer({ tree: empty, agents: recording.agents, onActivity: (a) => seen.push(a.type) })
    player.subscribe(() => (notified += 1))
    player.push([{ type: 'run.start', agent: 'claude', runId: 'r1', time: 1 }])
    player.push([])
    expect(seen).toEqual(['run.start'])
    expect(notified).toBe(1)
    expect(player.state.agents.get('claude').status).toBe('working')
  })

  it('adds files that a bridge reports', () => {
    const player = createLivePlayer({ tree: empty, agents: recording.agents })
    player.addFiles(['a/b.js'])
    expect(player.state.files.get('a/b.js').exists).toBe(true)
    expect(player.state.dirs.has('a')).toBe(true)
  })

  it('keeps a touched file once the bridge reports it in the tree', () => {
    const player = createLivePlayer({ tree: empty, agents: recording.agents })
    player.push([{ type: 'run.start', agent: 'claude', runId: 'r1', time: 1 }])
    player.push([
      {
        type: 'tool.start',
        agent: 'claude',
        runId: 'r1',
        id: 't1',
        label: 'read a/b.js',
        touches: [{ kind: 'file', path: 'a/b.js', mode: 'read' }],
        time: 2,
      },
    ])
    expect(player.state.untrackedFiles.has('a/b.js')).toBe(true)
    expect(player.state.untrackedDirs.has('a')).toBe(true)
    expect(player.state.files.get('a/b.js').exists).toBe(false)
    expect(player.state.missingFiles).toBe(1)
    const versionBefore = player.state.fileVersion
    player.addFiles(['a/b.js'])
    expect(player.state.untrackedFiles.has('a/b.js')).toBe(false)
    expect(player.state.untrackedDirs.has('a')).toBe(false)
    expect(player.state.files.get('a/b.js').exists).toBe(true)
    expect(player.state.missingFiles).toBe(0)
    expect(player.state.fileVersion).toBe(versionBefore + 1)
  })

  it('keeps a folder when the bridge adds a tree file beside an untracked one', () => {
    const player = createLivePlayer({ tree: empty, agents: recording.agents })
    player.push([{ type: 'run.start', agent: 'claude', runId: 'r1', time: 1 }])
    player.push([
      {
        type: 'tool.start',
        agent: 'claude',
        runId: 'r1',
        id: 't1',
        label: 'read shared-dir/temp.js',
        touches: [{ kind: 'file', path: 'shared-dir/temp.js', mode: 'read' }],
        time: 2,
      },
      { type: 'tool.end', agent: 'claude', runId: 'r1', id: 't1', ok: true, time: 3 },
    ])
    player.addFiles(['shared-dir/real.js'])
    expect(player.state.untrackedDirs.has('shared-dir')).toBe(false)
    for (let i = 0; i < UNTRACKED_FILE_LIMIT + 5; i += 1) {
      player.push([
        {
          type: 'tool.start',
          agent: 'claude',
          runId: 'r1',
          id: `u${i}`,
          label: `read gen/f${i}.js`,
          touches: [{ kind: 'file', path: `gen/f${i}.js`, mode: 'read' }],
          time: 10 + i * 2,
        },
        { type: 'tool.end', agent: 'claude', runId: 'r1', id: `u${i}`, ok: true, time: 11 + i * 2 },
      ])
    }
    expect(player.state.files.has('shared-dir/temp.js')).toBe(false)
    expect(player.state.files.has('shared-dir/real.js')).toBe(true)
    expect(player.state.dirs.has('shared-dir')).toBe(true)
  })

  it('drops an emptied folder after its tree file is removed and its last untracked file is pruned', () => {
    const player = createLivePlayer({ tree: empty, agents: recording.agents })
    player.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1 },
      {
        type: 'tool.start',
        agent: 'claude',
        runId: 'r1',
        id: 't1',
        label: 'read a/sub/temp.js',
        touches: [{ kind: 'file', path: 'a/sub/temp.js', mode: 'read' }],
        time: 2,
      },
      { type: 'tool.end', agent: 'claude', runId: 'r1', id: 't1', ok: true, time: 3 },
    ])
    player.addFiles(['a/real.js'])
    expect(player.state.untrackedDirs.has('a')).toBe(false)
    player.removeFiles(['a/real.js'])
    expect(player.state.dirs.has('a')).toBe(true)
    expect(player.state.dirs.has('a/sub')).toBe(true)
    expect(player.state.untrackedDirs.get('a')).toBe(1)

    for (let i = 0; i < UNTRACKED_FILE_LIMIT; i += 1) {
      player.push([
        {
          type: 'tool.start',
          agent: 'claude',
          runId: 'r1',
          id: `u${i}`,
          label: `read gen/f${i}.js`,
          touches: [{ kind: 'file', path: `gen/f${i}.js`, mode: 'read' }],
          time: 10 + i * 2,
        },
        { type: 'tool.end', agent: 'claude', runId: 'r1', id: `u${i}`, ok: true, time: 11 + i * 2 },
      ])
    }

    expect(player.state.files.has('a/sub/temp.js')).toBe(false)
    expect(player.state.dirs.has('a/sub')).toBe(false)
    expect(player.state.dirs.has('a')).toBe(false)
    expect(player.state.untrackedDirs.has('a/sub')).toBe(false)
    expect(player.state.untrackedDirs.has('a')).toBe(false)
  })

  it('does not scan state.files while pruning untracked files (white-box)', () => {
    const player = createLivePlayer({ tree: empty, agents: recording.agents })
    player.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1 },
      {
        type: 'tool.start',
        agent: 'claude',
        runId: 'r1',
        id: 't1',
        label: 'read a/sub/temp.js',
        touches: [{ kind: 'file', path: 'a/sub/temp.js', mode: 'read' }],
        time: 2,
      },
      { type: 'tool.end', agent: 'claude', runId: 'r1', id: 't1', ok: true, time: 3 },
    ])
    player.addFiles(['a/real.js'])
    player.removeFiles(['a/real.js'])

    const fileSpies = [
      vi.spyOn(player.state.files, 'keys'),
      vi.spyOn(player.state.files, 'values'),
      vi.spyOn(player.state.files, 'entries'),
      vi.spyOn(player.state.files, 'forEach'),
      vi.spyOn(player.state.files, Symbol.iterator),
    ]
    try {
      for (let i = 0; i < UNTRACKED_FILE_LIMIT; i += 1) {
        player.push([
          {
            type: 'tool.start',
            agent: 'claude',
            runId: 'r1',
            id: `u${i}`,
            label: `read gen/f${i}.js`,
            touches: [{ kind: 'file', path: `gen/f${i}.js`, mode: 'read' }],
            time: 10 + i * 2,
          },
          { type: 'tool.end', agent: 'claude', runId: 'r1', id: `u${i}`, ok: true, time: 11 + i * 2 },
        ])
      }
      expect(fileSpies.reduce((sum, spy) => sum + spy.mock.calls.length, 0)).toBe(0)
    } finally {
      for (const spy of fileSpies) spy.mockRestore()
    }
  })

  it('tracks untracked counts when a starting tree folder loses its last tree file and keeps folders with another tree file', () => {
    const startTree = makeTree({ root: 'project', files: ['a/real.js', 'b/real.js', 'b/other/keep.js'], created: [] })
    const player = createLivePlayer({ tree: startTree, agents: recording.agents })
    player.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1 },
      {
        type: 'tool.start',
        agent: 'claude',
        runId: 'r1',
        id: 't1',
        label: 'read a and b',
        touches: [
          { kind: 'file', path: 'a/one.js', mode: 'read' },
          { kind: 'file', path: 'a/sub/two.js', mode: 'read' },
          { kind: 'file', path: 'b/sub/temp.js', mode: 'read' },
        ],
        time: 2,
      },
      { type: 'tool.end', agent: 'claude', runId: 'r1', id: 't1', ok: true, time: 3 },
    ])
    player.removeFiles(['a/real.js', 'b/real.js'])
    expect(player.state.untrackedDirs.get('a')).toBe(2)
    expect(player.state.untrackedDirs.has('b')).toBe(false)

    for (let i = 0; i < UNTRACKED_FILE_LIMIT - 2; i += 1) {
      player.push([
        {
          type: 'tool.start',
          agent: 'claude',
          runId: 'r1',
          id: `u${i}`,
          label: `read gen/f${i}.js`,
          touches: [{ kind: 'file', path: `gen/f${i}.js`, mode: 'read' }],
          time: 10 + i * 2,
        },
        { type: 'tool.end', agent: 'claude', runId: 'r1', id: `u${i}`, ok: true, time: 11 + i * 2 },
      ])
    }
    expect(player.state.files.has('a/one.js')).toBe(false)
    expect(player.state.files.has('a/sub/two.js')).toBe(true)
    expect(player.state.dirs.has('a')).toBe(true)
    expect(player.state.untrackedDirs.get('a')).toBe(1)

    player.push([
      {
        type: 'tool.start',
        agent: 'claude',
        runId: 'r1',
        id: 'last-1',
        label: 'read gen/last-1.js',
        touches: [{ kind: 'file', path: 'gen/last-1.js', mode: 'read' }],
        time: 10000,
      },
      { type: 'tool.end', agent: 'claude', runId: 'r1', id: 'last-1', ok: true, time: 10001 },
      {
        type: 'tool.start',
        agent: 'claude',
        runId: 'r1',
        id: 'last-2',
        label: 'read gen/last-2.js',
        touches: [{ kind: 'file', path: 'gen/last-2.js', mode: 'read' }],
        time: 10002,
      },
      { type: 'tool.end', agent: 'claude', runId: 'r1', id: 'last-2', ok: true, time: 10003 },
    ])
    expect(player.state.files.has('a/sub/two.js')).toBe(false)
    expect(player.state.files.has('b/sub/temp.js')).toBe(false)
    expect(player.state.dirs.has('a/sub')).toBe(false)
    expect(player.state.dirs.has('a')).toBe(false)
    expect(player.state.dirs.has('b/sub')).toBe(false)
    expect(player.state.dirs.has('b')).toBe(true)
    expect(player.state.dirs.has('b/other')).toBe(true)
  })

  it.each(['addFiles', 'removeFiles'])('clears the prune block when %s shrinks untracked files back to the limit', (method) => {
    const player = createLivePlayer({ tree: empty, agents: recording.agents })
    const held = Array.from({ length: UNTRACKED_FILE_LIMIT + 1 }, (_, i) => ({
      kind: 'file',
      path: `held/f${i}.js`,
      mode: 'read',
    }))
    player.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1 },
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 'c1', label: 'read held', touches: held, time: 2 },
      { type: 'run.start', agent: 'claude', runId: 'r2', time: 3 },
    ])
    expect(player.state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT + 1)
    expect(player.state.untrackedPruneBlocked).toBe(true)

    player[method](['held/f0.js'])
    expect(player.state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT)
    expect(player.state.untrackedPruneBlocked).toBe(false)

    player.state.files.set('unheld/old.js', { path: 'unheld/old.js', exists: false, reads: 0, writes: 0, failed: false, yellow: false })
    player.state.missingFiles += 1
    player.state.dirs.set('unheld', { path: 'unheld', opened: false })
    player.state.untrackedDirs.set('unheld', 1)
    player.state.untrackedFiles.add('unheld/old.js')
    expect(player.state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT + 1)

    player.push([
      {
        type: 'tool.start',
        agent: 'claude',
        runId: 'r2',
        id: 'after',
        label: 'read after/new.js',
        touches: [{ kind: 'file', path: 'after/new.js', mode: 'read' }],
        time: 4,
      },
    ])
    expect(player.state.files.has('unheld/old.js')).toBe(false)
    expect(player.state.untrackedFiles.has('unheld/old.js')).toBe(false)
    expect(player.state.dirs.has('unheld')).toBe(false)
    expect(player.state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT + 1)
    expect(player.state.untrackedPruneBlocked).toBe(true)
  })

  it('drops a removed file and the folder it emptied, but not the root', () => {
    const tree = makeTree({ root: 'project', files: ['src/a.js', 'src/b.js', 'top.js'], created: [] })
    const player = createLivePlayer({ tree, agents: recording.agents })
    player.removeFiles(['src/a.js'])
    expect(player.state.files.has('src/a.js')).toBe(false)
    expect(player.state.files.has('src/b.js')).toBe(true)
    expect(player.state.dirs.has('src')).toBe(true)
    player.removeFiles(['src/b.js'])
    expect(player.state.dirs.has('src')).toBe(false)
    expect(player.state.dirs.has('')).toBe(true)
    expect(player.state.files.has('top.js')).toBe(true)
  })

  it('keeps a removed file while a run touches it and drops it when the run ends', () => {
    const tree = makeTree({ root: 'project', files: ['src/a.js'], created: [] })
    const player = createLivePlayer({ tree, agents: recording.agents })
    player.push([{ type: 'run.start', agent: 'claude', runId: 'r1', time: 1 }])
    player.push([
      {
        type: 'tool.start',
        agent: 'claude',
        id: 't1',
        label: 'write src/a.js',
        touches: [{ kind: 'file', path: 'src/a.js', mode: 'write' }],
        time: 2,
      },
    ])
    player.removeFiles(['src/a.js'])
    expect(player.state.files.has('src/a.js')).toBe(true)

    player.push([{ type: 'run.end', agent: 'claude', runId: 'r1', ok: true, time: 3 }])
    expect(player.state.files.has('src/a.js')).toBe(false)
    expect(player.state.dirs.has('src')).toBe(false)
  })

  it.each(['delta', 'full'])('keeps a deferred file restored by a %s tree', (kind) => {
    const tree = makeTree({ root: 'project', files: ['src/a.js'], created: [] })
    const player = createLivePlayer({ tree, agents: recording.agents })
    player.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1 },
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 't1', label: 'read src/a.js', touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }], time: 2 },
    ])
    player.removeFiles(['src/a.js'])
    if (kind === 'delta') player.addFiles(['src/a.js'])
    else player.replaceFiles(['src/a.js'])
    player.push([{ type: 'run.end', agent: 'claude', runId: 'r1', ok: true, time: 3 }])
    expect(player.state.files.has('src/a.js')).toBe(true)
    expect(player.state.dirs.has('src')).toBe(true)
  })

  it('replaces the page list with a whole list from the bridge', () => {
    const tree = makeTree({ root: 'project', files: ['a.js', 'gone/b.js'], created: [] })
    const player = createLivePlayer({ tree, agents: recording.agents })
    player.replaceFiles(['a.js', 'new/c.js'])
    expect([...player.state.files.keys()].sort()).toEqual(['a.js', 'new/c.js'])
    expect(player.state.dirs.has('gone')).toBe(false)
    expect(player.state.dirs.has('new')).toBe(true)
  })

  it('drops a touched file removed across a full recovery', () => {
    const tree = makeTree({ root: 'project', files: ['a.js', 'dist/app.js'], created: [] })
    const player = createLivePlayer({ tree, agents: recording.agents })
    player.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1 },
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 't1', tool: 'read', label: 'dist/app.js', touches: [{ path: 'dist/app.js', mode: 'read', kind: 'file' }], time: 2 },
      { type: 'tool.end', agent: 'claude', runId: 'r1', id: 't1', ok: true, time: 3 },
      { type: 'run.end', agent: 'claude', runId: 'r1', ok: true, time: 4 },
    ])
    player.replaceFiles(['a.js'])
    expect(player.state.files.has('dist/app.js')).toBe(false)
    expect(player.state.dirs.has('dist')).toBe(false)
  })

  it('defers a full recovery removal while active work holds the file', () => {
    const tree = makeTree({ root: 'project', files: ['src/a.js'], created: [] })
    const player = createLivePlayer({ tree, agents: recording.agents })
    player.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1 },
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 't1', label: 'read src/a.js', touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }], time: 2 },
    ])
    player.replaceFiles([])
    expect(player.state.files.get('src/a.js').reads).toBe(1)
    player.push([{ type: 'run.end', agent: 'claude', runId: 'r1', ok: true, time: 3 }])
    expect(player.state.files.has('src/a.js')).toBe(false)
    expect(player.state.dirs.has('src')).toBe(false)
  })

  it('adds a file again after a full recovery removed it', () => {
    const tree = makeTree({ root: 'project', files: ['src/a.js'], created: [] })
    const player = createLivePlayer({ tree, agents: recording.agents })
    player.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1 },
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 't1', label: 'read src/a.js', touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }], time: 2 },
      { type: 'run.end', agent: 'claude', runId: 'r1', ok: true, time: 3 },
    ])
    player.replaceFiles([])
    expect(player.state.files.has('src/a.js')).toBe(false)
    player.replaceFiles(['src/a.js'])
    expect(player.state.files.get('src/a.js')).toMatchObject({ exists: true, reads: 0 })
    expect(player.state.dirs.has('src')).toBe(true)
  })

  it('matches a fresh room tree after full recovery', () => {
    const oldTree = makeTree({ root: 'project', files: ['old/a.js', 'shared/b.js'], created: [] })
    const newTree = makeTree({ root: 'project', files: ['shared/b.js', 'new/c.js'], created: [] })
    const recovered = createLivePlayer({ tree: oldTree, agents: recording.agents })
    recovered.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1 },
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 't1', label: 'read old/a.js', touches: [{ kind: 'file', path: 'old/a.js', mode: 'read' }], time: 2 },
      { type: 'run.end', agent: 'claude', runId: 'r1', ok: true, time: 3 },
    ])
    recovered.replaceFiles(newTree.files)
    const fresh = createLivePlayer({ tree: newTree, agents: recording.agents })
    expect([...recovered.state.files.keys()].sort()).toEqual([...fresh.state.files.keys()].sort())
    expect([...recovered.state.dirs.keys()].sort()).toEqual([...fresh.state.dirs.keys()].sort())
    expect(recovered.state.existingFiles).toBe(fresh.state.existingFiles)
  })

  it('adds late-started agents and applies their activities', () => {
    const claudeSession = { id: 'session-claude', key: 'claude-session', name: 'Claude Code session', parser: 'claude' }
    const player = createLivePlayer({ tree: empty, agents: [claudeSession] })
    player.push([{ type: 'run.start', agent: 'agy2', runId: 'r1', time: 1 }])
    expect(player.state.agents.has('agy2')).toBe(false)
    player.addAgents([{ id: 'agent-agy2', key: 'agy2', name: 'AGY 2', harness: 'agy', model: 'gemini-4-neon-high' }])
    player.push([{ type: 'run.start', agent: 'agy2', runId: 'r1', time: 2 }])
    expect(player.state.agents.get('agy2')).toMatchObject({ key: 'agy2', name: 'AGY 2', status: 'working', runs: 1 })
    expect(player.snapshot().agents.map((agent) => agent.key)).toEqual(['claude-session', 'agy2'])
  })

  it('ignores seek and pause', () => {
    const player = createLivePlayer({ tree: empty, agents: recording.agents })
    player.pause()
    player.seek(0)
    expect(player.playing).toBe(true)
  })

  it('tracks openCalls and tool in live snapshots across a same-second start and end, overlapping calls, and a failed sole call', () => {
    const tree = makeTree({ root: 'project', files: ['src/a.js'], created: [] })
    const player = createLivePlayer({ tree, agents: recording.agents })
    const claudeOf = (snap) => snap.agents.find((agent) => agent.key === 'claude')

    player.push([
      { type: 'run.start', agent: 'claude', runId: 'r1', time: 1000 },
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 't1', tool: 'read', label: 'read src/a.js', touches: [{ path: 'src/a.js', mode: 'read', kind: 'file' }], time: 1100 },
    ])
    const during = claudeOf(player.snapshot())
    expect(during).toMatchObject({ status: 'working', label: 'read src/a.js', openCalls: 1, tool: 'read' })
    expect(agentStateWord(during)).toEqual({ word: 'working', tool: 'read', command: 'read src/a.js' })

    player.push([{ type: 'tool.end', agent: 'claude', runId: 'r1', id: 't1', ok: true, time: 1200 }])
    const ended = claudeOf(player.snapshot())
    expect(ended).toMatchObject({ status: 'working', label: 'read src/a.js', openCalls: 0, tool: '' })
    expect(ended.openCalls).not.toBe(during.openCalls)
    expect(ended.tool).not.toBe(during.tool)
    expect(agentStateWord(ended)).toEqual({ word: 'thinking', tool: '', command: '' })

    player.push([
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 't2', tool: 'shell', label: 'npm run dev', touches: [], time: 2000 },
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 't3', tool: 'read', label: 'read src/a.js', touches: [{ path: 'src/a.js', mode: 'read', kind: 'file' }], time: 2100 },
    ])
    expect(claudeOf(player.snapshot())).toMatchObject({ openCalls: 2, tool: 'read', label: 'read src/a.js' })

    player.push([{ type: 'tool.end', agent: 'claude', runId: 'r1', id: 't3', ok: true, time: 2200 }])
    const overlap = claudeOf(player.snapshot())
    expect(overlap).toMatchObject({ status: 'working', openCalls: 1, tool: 'shell', label: 'npm run dev' })
    expect(agentStateWord(overlap)).toEqual({ word: 'working', tool: 'shell', command: 'npm run dev' })

    player.push([
      { type: 'tool.end', agent: 'claude', runId: 'r1', id: 't2', ok: true, time: 2300 },
      { type: 'tool.start', agent: 'claude', runId: 'r1', id: 't4', tool: 'write', label: 'write src/a.js', touches: [{ path: 'src/a.js', mode: 'write', kind: 'file' }], time: 2400 },
      { type: 'tool.end', agent: 'claude', runId: 'r1', id: 't4', ok: false, time: 2500 },
    ])
    const failedSole = claudeOf(player.snapshot())
    expect(failedSole).toMatchObject({ status: 'working', openCalls: 0, tool: '' })
    expect(agentStateWord(failedSole)).toEqual({ word: 'thinking', tool: '', command: '' })
  })
})

it('keeps an omitted model through roster normalization', () => {
  const [agent] = toAgents([{ id: 'a', key: 'coder', name: 'Coder', adapterType: 'codex_local' }])
  expect(agent).not.toHaveProperty('model')
  const player = createLivePlayer({ agents: [{ ...agent, model: 'stored' }], tree: recording.tree })
  player.addAgents([agent])
  expect(player.state.agents.get('coder').model).toBe('stored')
})

describe('model run and session bookkeeping limits', () => {
  const agent = { id: 'a', key: 'claude', parser: 'claude' }
  const tree = makeTree({ root: 'demo', files: [] })
  const at = (ms) => new Date(ms).toISOString()

  it('fails a queue-only run on expiry so the lane leaves queued and releases its work entry', () => {
    const pipeline = createPipeline({ agents: [agent], tree })
    const player = createLivePlayer({ agents: [agent], tree })
    player.push(pipeline.push({ id: 'q', type: 'heartbeat.run.queued', createdAt: at(0), payload: { agentId: 'a', runId: 'ghost' } }))
    expect(player.state.agents.get('claude').status).toBe('queued')
    const expired = pipeline.push({ type: 'other', createdAt: at(RUN_IDLE_MS + 10) })
    expect(expired).toEqual([expect.objectContaining({ type: 'run.end', runId: 'ghost', ok: false, error: 'Run expired after inactivity.' })])
    player.push(expired)
    const lane = player.state.agents.get('claude')
    expect(lane.status).toBe('error')
    expect(lane.workByRun.has('ghost')).toBe(false)
  })

  it('does not expire a queued run that started in time', () => {
    const pipeline = createPipeline({ agents: [agent], tree })
    pipeline.push({ id: 'q', type: 'heartbeat.run.queued', createdAt: at(0), payload: { agentId: 'a', runId: 'go' } })
    pipeline.push({ id: 's', type: 'heartbeat.run.status', createdAt: at(1), payload: { agentId: 'a', runId: 'go', status: 'running' } })
    pipeline.push({ id: 'e', type: 'heartbeat.run.status', createdAt: at(2), payload: { agentId: 'a', runId: 'go', status: 'succeeded' } })
    expect(pipeline.push({ type: 'other', createdAt: at(RUN_IDLE_MS + 10) })).toEqual([])
  })

  it('bounds an agent session set and keeps the newest ids', () => {
    const state = createState(tree, [agent])
    for (let i = 0; i < SESSION_LIMIT + 50; i += 1) apply(state, { time: i, type: 'run.queued', agent: 'claude', runId: `r${i}`, session: `s${i}` })
    const sessions = state.agents.get('claude').sessions
    expect(sessions.size).toBe(SESSION_LIMIT)
    expect(sessions.has('s0')).toBe(false)
    expect(sessions.has(`s${SESSION_LIMIT + 49}`)).toBe(true)
  })
})

it('passes each frame its event id and asks every stream topic again after a reconnect', async () => {
  vi.useFakeTimers()
  const frames = []
  const notices = []
  const { link, sources, source } = treeBridge({
    url: 'http://reconnect-topics',
    onFrame: (frame, eventId) => frames.push(eventId),
    onNotice: (notice) => notices.push(notice.topic),
  })
  try {
    source.onopen()
    source.receive('frame', { id: 'a' }, 'abc:1')
    expect(frames).toEqual(['abc:1'])
    expect(notices).toEqual([])
    source.readyState = 2
    source.onerror()
    await vi.advanceTimersByTimeAsync(1000)
    sources[1].onopen()
    expect(notices).toEqual(RECONNECT_TOPICS)
    expect(RECONNECT_TOPICS).toContain('liveRuns')
  } finally {
    link.close()
    vi.useRealTimers()
  }
})
