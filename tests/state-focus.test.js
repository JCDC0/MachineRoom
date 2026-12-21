import { describe, expect, it, vi } from 'vitest'
import { makeTree } from '../src/model/paths.js'
import { CALL_LIMIT, RECENT_KEEP_MS, RECENT_LIMIT, UNTRACKED_FILE_LIMIT, apply, createState, freshRecent } from '../src/model/state.js'

const tree = makeTree({ root: 'demo', files: ['src/a.js', 'src/b.js', 'docs/notes.md'] })
const agents = [{ key: 'hermes', name: 'Hermes' }, { key: 'agy', name: 'agy' }]
const call = (agent, id, touches, time = 1, runId = 'r1') => ({ type: 'tool.start', agent, runId, time, order: time, id, tool: 'read', label: 'read', touches })
const touch = (path, kind = 'file', mode = 'read') => ({ path, kind, mode })

describe('agent focus and recent paths', () => {
  it('rebuilds focus from the touches of open calls and clears it as calls end', () => {
    const state = createState(tree, agents)
    apply(state, { type: 'run.start', agent: 'hermes', runId: 'r1', time: 0, order: 0 })
    apply(state, call('hermes', 'c1', [touch('src/a.js')]))
    apply(state, call('hermes', 'c2', [touch('docs/notes.md'), touch('src', 'dir', 'list')], 2))
    expect(state.agents.get('hermes').focus).toEqual(['src/a.js', 'docs/notes.md', 'src'])
    expect(state.agents.get('agy').focus).toEqual([])

    apply(state, { type: 'tool.end', agent: 'hermes', runId: 'r1', time: 3, order: 3, id: 'c1', ok: true })
    expect(state.agents.get('hermes').focus).toEqual(['docs/notes.md', 'src'])

    apply(state, { type: 'tool.end', agent: 'hermes', runId: 'r1', time: 4, order: 4, id: 'c2', ok: true })
    expect(state.agents.get('hermes').focus).toEqual([])
  })

  it('keeps an open call focus during a concurrent call with no touches, and leaves focus empty after a file call ends', () => {
    const state = createState(tree, agents)
    apply(state, call('hermes', 'c1', [touch('src/a.js')]))
    apply(state, call('hermes', 'c2', [], 2))
    expect(state.agents.get('hermes').focus).toEqual(['src/a.js'])

    apply(state, { type: 'tool.end', agent: 'hermes', runId: 'r1', time: 3, order: 3, id: 'c1', ok: true })
    expect(state.agents.get('hermes').openCalls.size).toBe(1)
    expect(state.agents.get('hermes').focus).toEqual([])

    apply(state, call('hermes', 'c3', [touch('src/b.js')], 4))
    expect(state.agents.get('hermes').focus).toEqual(['src/b.js'])
    apply(state, { type: 'run.end', agent: 'hermes', runId: 'r1', time: 5, order: 5, ok: true })
    expect(state.agents.get('hermes').focus).toEqual([])
  })

  it('clears focus after tool.end so a later non-file tool stays unfocused, restores older overlaps, and clears on run.start and error', () => {
    const state = createState(tree, agents)
    const hermes = state.agents.get('hermes')
    apply(state, { type: 'run.start', agent: 'hermes', runId: 'r1', time: 0, order: 0 })
    apply(state, call('hermes', 'c1', [touch('src/a.js')], 1))
    apply(state, { type: 'tool.end', agent: 'hermes', runId: 'r1', time: 2, order: 2, id: 'c1', ok: true })
    expect(hermes.openCalls.size).toBe(0)
    expect(hermes.focus).toEqual([])

    apply(state, { type: 'tool.start', agent: 'hermes', runId: 'r1', time: 3, order: 3, id: 'sh1', tool: 'shell', label: 'npm test', touches: [] })
    expect(hermes.openCalls.size).toBe(1)
    expect(hermes.focus).toEqual([])
    apply(state, { type: 'tool.end', agent: 'hermes', runId: 'r1', time: 4, order: 4, id: 'sh1', ok: true })

    apply(state, call('hermes', 'o1', [touch('src/a.js')], 5))
    apply(state, call('hermes', 'o2', [touch('docs/notes.md')], 6))
    expect(hermes.focus).toEqual(['src/a.js', 'docs/notes.md'])
    apply(state, { type: 'tool.end', agent: 'hermes', runId: 'r1', time: 7, order: 7, id: 'o2', ok: true })
    expect(hermes.focus).toEqual(['src/a.js'])

    apply(state, { type: 'run.start', agent: 'hermes', runId: 'r2', time: 8, order: 8 })
    expect(hermes.openCalls.size).toBe(0)
    expect(hermes.focus).toEqual([])

    apply(state, call('hermes', 'e1', [touch('src/a.js')], 9, 'r2'))
    expect(hermes.openCalls.size).toBe(1)
    expect(hermes.focus).toEqual(['src/a.js'])
    apply(state, { type: 'error', agent: 'hermes', runId: 'r2', time: 10, order: 10, text: 'boom' })
    expect(hermes.status).toBe('error')
    expect(hermes.openCalls.size).toBe(0)
    expect(hermes.focus).toEqual([])
  })

  it('remembers the last touched paths across agents, newest last, without repeats', () => {
    const state = createState(tree, agents)
    apply(state, call('hermes', 'c1', [touch('src/a.js')]))
    apply(state, call('agy', 'c2', [touch('docs/notes.md')], 2))
    apply(state, call('hermes', 'c3', [touch('src/a.js')], 3))
    expect(state.recent).toEqual(['docs/notes.md', 'src/a.js'])
    for (let i = 0; i < RECENT_LIMIT + 3; i++) apply(state, call('agy', `x${i}`, [touch(`gen/f${i}.js`)], 10 + i))
    expect(state.recent).toHaveLength(RECENT_LIMIT)
    expect(state.recent.at(-1)).toBe(`gen/f${RECENT_LIMIT + 2}.js`)
  })
})

describe('fresh recent paths', () => {
  const later = (state, time) => apply(state, { type: 'run.end', agent: 'hermes', runId: 'r1', time, order: time, ok: true })

  it('starts a new state with latest 0 and an empty map', () => {
    const state = createState(tree, agents)
    expect(state.latest).toBe(0)
    expect(state.recentAt.size).toBe(0)
    expect(freshRecent(state)).toEqual([])
  })

  it('drops an old touch once a later activity moves latest past the window', () => {
    const state = createState(tree, agents)
    apply(state, call('hermes', 'c1', [touch('src/a.js')], 1000))
    later(state, 1000 + RECENT_KEEP_MS + 1)
    expect(state.latest).toBe(1000 + RECENT_KEEP_MS + 1)
    expect(state.recent).toEqual(['src/a.js'])
    expect(freshRecent(state)).toEqual([])
  })

  it('keeps a touch exactly at the edge of the window', () => {
    const state = createState(tree, agents)
    apply(state, call('hermes', 'c1', [touch('src/a.js')], 1000))
    later(state, 1000 + RECENT_KEEP_MS)
    expect(freshRecent(state)).toEqual(['src/a.js'])
  })

  it('refreshes the time of a repeated touch', () => {
    const state = createState(tree, agents)
    apply(state, call('hermes', 'c1', [touch('src/a.js')], 1000))
    apply(state, call('agy', 'c2', [touch('src/a.js')], 5000))
    later(state, 5000 + RECENT_KEEP_MS)
    expect(state.recentAt.get('src/a.js')).toBe(5000)
    expect(freshRecent(state)).toEqual(['src/a.js'])
  })

  it('holds exactly the paths of recent in the map', () => {
    const state = createState(tree, agents)
    for (let i = 0; i < RECENT_LIMIT + 3; i++) apply(state, call('agy', `x${i}`, [touch(`gen/f${i}.js`)], 10 + i))
    expect(state.recentAt.size).toBe(RECENT_LIMIT)
    expect([...state.recentAt.keys()].sort()).toEqual([...state.recent].sort())
  })

  it('keeps only the touches at latest when keepMs is 0', () => {
    const state = createState(tree, agents)
    apply(state, call('hermes', 'c1', [touch('src/a.js')], 1000))
    apply(state, call('hermes', 'c2', [touch('src/b.js'), touch('docs/notes.md')], 2000))
    expect(freshRecent(state, 0)).toEqual(['src/b.js', 'docs/notes.md'])
  })
})

describe('tool calls in a long run', () => {
  it('keeps only the newest calls, so a failure of a recent call still marks its file', () => {
    const state = createState(tree, agents)
    apply(state, { type: 'run.start', agent: 'hermes', runId: 'r1', time: 0, order: 0 })
    for (let index = 0; index < 5000; index += 1) apply(state, call('hermes', `c${index}`, [touch('src/a.js')], index + 1))
    apply(state, call('hermes', 'last', [touch('src/b.js')], 6000))
    const calls = state.agents.get('hermes').calls
    expect(calls.size).toBe(CALL_LIMIT)
    expect(calls.has('c0')).toBe(false)
    apply(state, { type: 'tool.end', agent: 'hermes', runId: 'r1', time: 6001, order: 6001, id: 'last', ok: false })
    expect(state.files.get('src/b.js').failed).toBe(true)
  })
})

describe('untracked touched files', () => {
  const endCall = (agent, id, time, runId = 'r1') => ({ type: 'tool.end', agent, runId, time, order: time, id, ok: true })

  it('caps untracked entries oldest first, keeps tree files, and drops empty untracked folders', () => {
    const withCreated = makeTree({ root: 'demo', files: ['src/a.js', 'src/later.js'], created: ['src/later.js'] })
    const state = createState(withCreated, agents)
    const initialTreeCount = state.files.size
    expect(UNTRACKED_FILE_LIMIT).toBe(2000)
    expect(state.missingFiles).toBe(1)

    apply(state, { type: 'run.start', agent: 'hermes', runId: 'r1', time: 0, order: 0 })
    apply(state, call('hermes', 'tree-read', [touch('src/a.js')], 1))
    apply(state, endCall('hermes', 'tree-read', 2))

    apply(state, call('hermes', 'touch-old', [touch('gone-dir/sub/old.js')], 3))
    apply(state, endCall('hermes', 'touch-old', 4))
    apply(state, call('hermes', 'touch-src', [touch('src/missing-in-tree.js')], 5))
    apply(state, endCall('hermes', 'touch-src', 6))
    apply(state, call('hermes', 'touch-live-dir', [touch('shared-dir/temp.js')], 7))
    apply(state, endCall('hermes', 'touch-live-dir', 8))
    state.files.set('shared-dir/real.js', { path: 'shared-dir/real.js', exists: true, reads: 0, writes: 0, failed: false, yellow: false })
    state.untrackedDirs.delete('shared-dir')

    for (let i = 0; i < UNTRACKED_FILE_LIMIT + 5; i += 1) {
      const time = 10 + i * 2
      const id = `u${i}`
      apply(state, call('hermes', id, [touch(`gen/f${i}.js`)], time))
      apply(state, endCall('hermes', id, time + 1))
    }

    expect(state.files.has('src/a.js')).toBe(true)
    expect(state.files.has('src/later.js')).toBe(true)
    expect(state.files.has('shared-dir/real.js')).toBe(true)
    expect(state.files.has('gone-dir/sub/old.js')).toBe(false)
    expect(state.files.has('src/missing-in-tree.js')).toBe(false)
    expect(state.files.has('shared-dir/temp.js')).toBe(false)
    expect(state.files.has('gen/f0.js')).toBe(false)
    expect(state.files.has('gen/f4.js')).toBe(false)
    expect(state.files.has('gen/f5.js')).toBe(true)
    expect(state.files.has(`gen/f${UNTRACKED_FILE_LIMIT + 4}.js`)).toBe(true)
    expect(state.files.size).toBe(initialTreeCount + 1 + UNTRACKED_FILE_LIMIT)
    expect(state.missingFiles).toBe(1 + UNTRACKED_FILE_LIMIT)
    expect(state.existingFiles).toBe(2)

    expect(state.dirs.has('')).toBe(true)
    expect(state.dirs.has('src')).toBe(true)
    expect(state.dirs.has('gen')).toBe(true)
    expect(state.dirs.has('shared-dir')).toBe(true)
    expect(state.dirs.has('gone-dir')).toBe(false)
    expect(state.dirs.has('gone-dir/sub')).toBe(false)
  })

  it('never drops an untracked file held by an open call and prunes it once released', () => {
    const state = createState(tree, agents)
    apply(state, { type: 'run.start', agent: 'hermes', runId: 'r1', time: 0, order: 0 })
    apply(state, call('hermes', 'held-unselected', [touch('held-dir/one.js')], 1, 'r1'))
    apply(state, { type: 'run.start', agent: 'hermes', runId: 'r2', time: 2, order: 2 })
    apply(state, call('hermes', 'held-selected', [touch('held-dir/two.js')], 3, 'r2'))

    for (let i = 0; i < UNTRACKED_FILE_LIMIT + 10; i += 1) {
      const time = 10 + i * 2
      const id = `u${i}`
      apply(state, call('hermes', id, [touch(`gen/f${i}.js`)], time, 'r2'))
      apply(state, endCall('hermes', id, time + 1, 'r2'))
    }

    expect(state.files.has('held-dir/one.js')).toBe(true)
    expect(state.files.has('held-dir/two.js')).toBe(true)
    expect(state.dirs.has('held-dir')).toBe(true)
    expect(state.files.has('gen/f0.js')).toBe(false)
    expect(state.files.has('gen/f11.js')).toBe(false)
    expect(state.files.has('gen/f12.js')).toBe(true)
    expect(state.files.size).toBe(tree.files.length + UNTRACKED_FILE_LIMIT)

    apply(state, call('hermes', 'extra', [touch('gen/extra.js')], 10000, 'r2'))
    apply(state, endCall('hermes', 'extra', 10001, 'r2'))
    expect(state.files.has('held-dir/one.js')).toBe(true)
    expect(state.files.has('held-dir/two.js')).toBe(true)

    apply(state, endCall('hermes', 'held-unselected', 10002, 'r1'))
    expect(state.files.has('held-dir/one.js')).toBe(true)
    apply(state, call('hermes', 'after', [touch('gen/after.js')], 10003, 'r2'))
    apply(state, endCall('hermes', 'after', 10004, 'r2'))
    expect(state.files.has('held-dir/one.js')).toBe(false)
    expect(state.files.has('held-dir/two.js')).toBe(true)
    expect(state.dirs.has('held-dir')).toBe(true)
  })

  const spyOnAllIteration = (target) => [
    vi.spyOn(target, 'keys'),
    vi.spyOn(target, 'values'),
    vi.spyOn(target, 'entries'),
    vi.spyOn(target, 'forEach'),
    vi.spyOn(target, Symbol.iterator),
  ]
  const scanCount = (spies) => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0)

  it('drops empty untracked folders by count without scanning state.files and keeps nested and tree folders (white-box)', () => {
    const state = createState(tree, agents)
    const fileSpies = spyOnAllIteration(state.files)
    try {
      apply(state, { type: 'run.start', agent: 'hermes', runId: 'r1', time: 0, order: 0 })

      apply(state, call('hermes', 'n1', [touch('nest/a/one.js')], 1))
      apply(state, endCall('hermes', 'n1', 2))
      apply(state, call('hermes', 'n2', [touch('nest/b/two.js')], 3))
      apply(state, endCall('hermes', 'n2', 4))
      apply(state, call('hermes', 't1', [touch('src/extra.js')], 5))
      apply(state, endCall('hermes', 't1', 6))

      for (let i = 0; i < UNTRACKED_FILE_LIMIT + 3; i += 1) {
        const time = 10 + i * 2
        apply(state, call('hermes', `f${i}`, [touch(`only-${i}/item.js`)], time))
        apply(state, endCall('hermes', `f${i}`, time + 1))
      }

      expect(state.files.has('nest/a/one.js')).toBe(false)
      expect(state.dirs.has('nest/a')).toBe(false)
      expect(state.files.has('nest/b/two.js')).toBe(false)
      expect(state.dirs.has('nest/b')).toBe(false)
      expect(state.dirs.has('nest')).toBe(false)
      expect(state.files.has('src/extra.js')).toBe(false)
      expect(state.files.has('src/a.js')).toBe(true)
      expect(state.dirs.has('src')).toBe(true)
      expect(state.dirs.has('only-0')).toBe(false)
      expect(state.dirs.has('only-1')).toBe(false)
      expect(state.dirs.has('only-2')).toBe(false)
      expect(state.dirs.has('only-3')).toBe(true)
      expect(state.dirs.has(`only-${UNTRACKED_FILE_LIMIT + 2}`)).toBe(true)
      expect(scanCount(fileSpies)).toBe(0)
    } finally {
      for (const spy of fileSpies) spy.mockRestore()
    }
  })

  it('skips rescanning untracked files on each touch while held files exceed the cap until a call ends (white-box)', () => {
    const state = createState(tree, agents)
    const untrackedSpies = spyOnAllIteration(state.untrackedFiles)
    const fileSpies = spyOnAllIteration(state.files)
    try {
      apply(state, { type: 'run.start', agent: 'hermes', runId: 'r1', time: 0, order: 0 })

      const baseTouches = Array.from({ length: UNTRACKED_FILE_LIMIT }, (_, i) => touch(`held/f${i}.js`))
      apply(state, call('hermes', 'base', baseTouches, 1))
      expect(state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT)
      expect(scanCount(untrackedSpies)).toBe(0)

      apply(state, call('hermes', 'overflow-0', [touch('held-extra/f0.js')], 2))
      expect(state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT + 1)
      expect(scanCount(untrackedSpies)).toBe(1)

      for (let i = 1; i <= 50; i += 1) {
        apply(state, call('hermes', `burst-${i}`, [touch(`burst-${i}/item.js`)], 10 + i))
      }
      expect(state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT + 51)
      expect(scanCount(untrackedSpies)).toBe(1)

      apply(state, endCall('hermes', 'burst-1', 100))
      expect(scanCount(untrackedSpies)).toBe(2)
      expect(state.files.has('burst-1/item.js')).toBe(false)
      expect(state.dirs.has('burst-1')).toBe(false)
      expect(state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT + 50)

      apply(state, call('hermes', 'after-end', [touch('after-end/item.js')], 101))
      expect(scanCount(untrackedSpies)).toBe(2)

      apply(state, { type: 'run.end', agent: 'hermes', runId: 'r1', time: 102, order: 102, ok: true })
      expect(state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT)
      expect(scanCount(fileSpies)).toBe(0)
    } finally {
      for (const spy of untrackedSpies) spy.mockRestore()
      for (const spy of fileSpies) spy.mockRestore()
    }
  })

  it('clears the prune block when tool.start reuses an open call id', () => {
    const state = createState(tree, agents)
    apply(state, { type: 'run.start', agent: 'hermes', runId: 'r1', time: 0, order: 0 })

    const held = Array.from({ length: UNTRACKED_FILE_LIMIT + 1 }, (_, i) => touch(`held/f${i}.js`))
    apply(state, call('hermes', 'c1', held, 1))
    expect(state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT + 1)
    expect(state.untrackedPruneBlocked).toBe(true)

    apply(state, call('hermes', 'c1', [touch('reused/new.js')], 2))
    expect(state.untrackedPruneBlocked).toBe(false)
    expect(state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT)
    expect(state.files.has('held/f0.js')).toBe(false)
    expect(state.files.has('held/f1.js')).toBe(false)
    expect(state.files.has('reused/new.js')).toBe(true)

    apply(state, call('hermes', 'c1', held, 3))
    expect(state.untrackedPruneBlocked).toBe(true)
    apply(state, call('hermes', 'c1', [], 4))
    expect(state.untrackedPruneBlocked).toBe(false)
    apply(state, call('hermes', 'c2', [touch('after-empty/new.js')], 5))
    expect(state.untrackedFiles.size).toBe(UNTRACKED_FILE_LIMIT)
    expect(state.files.has('after-empty/new.js')).toBe(true)
  })
})
