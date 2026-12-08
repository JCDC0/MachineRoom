import { describe, expect, it } from 'vitest'
import { resetRunState } from '../src/Stage.jsx'
import { makeTree } from '../src/model/paths.js'
import { createPlayer } from '../src/model/player.js'
import { addAgents, apply, createState, latestOpenCall } from '../src/model/state.js'

const tree = makeTree({ root: 'demo', files: ['src/a.js'] })
const agents = [{ key: 'opencode', name: 'OpenCode' }]

const queued = (runId, time) => ({ type: 'run.queued', agent: 'opencode', runId, time, order: time })

const start = (runId, time) => ({ type: 'run.start', agent: 'opencode', runId, time, order: time })

const tool = (runId, time, path) => ({
  type: 'tool.start',
  agent: 'opencode',
  runId,
  id: `t-${time}`,
  tool: 'read',
  label: `read ${path}`,
  touches: [{ path, mode: 'read', kind: 'file' }],
  time,
  order: time,
})

const spawn = (runId, child, time) => ({
  type: 'agent.spawn',
  agent: 'opencode',
  child,
  name: child,
  label: '',
  runId,
  time,
  order: time,
})

const runEnd = (runId, ok, time) => ({ type: 'run.end', agent: 'opencode', runId, ok, error: ok ? null : 'failed', time, order: time })

describe('two runs of one agent', () => {
  it('keeps totals on reset and replay while rebuilding the active run', () => {
    const state = createState(tree, agents)
    const outside = { ...tool('r1', 2, 'unused'), touches: [], outside: true, outsidePath: '/outside/file' }
    const activities = [start('r1', 1), outside]
    activities.forEach((activity) => apply(state, activity))
    const agent = state.agents.get('opencode')
    expect(agent).toMatchObject({ runs: 1, outsideCount: 1 })
    resetRunState(state)
    activities.forEach((activity) => apply(state, { ...activity, replayed: true }))
    expect(agent).toMatchObject({ runs: 1, outsideCount: 1, status: 'working', runId: 'r1', label: outside.label })
    expect(agent.openCalls.has(outside.id)).toBe(true)
    expect(agent.outsidePaths).toEqual([{ path: '/outside/file', kind: 'read' }])
    activities.forEach((activity) => apply(state, activity))
    expect(agent).toMatchObject({ runs: 2, outsideCount: 2 })
  })

  it('resets the state clock so replayed history keeps its own times', () => {
    const state = createState(tree, agents)
    apply(state, start('r1', 1_000_000))
    expect(state.latest).toBe(1_000_000)
    resetRunState(state)
    expect(state.latest).toBe(0)
    apply(state, { ...start('r1', 1_000), replayed: true })
    expect(state.latest).toBe(1_000)
  })

  it('rebuilds run state from replay without counting file touches twice', () => {
    const state = createState(tree, agents)
    const read = tool('r1', 2, 'src/a.js')
    const write = { ...tool('r1', 3, 'src/a.js'), tool: 'write', label: 'write src/a.js', touches: [{ path: 'src/a.js', mode: 'write', kind: 'file' }] }
    const activities = [start('r1', 1), read, write]
    activities.forEach((activity) => apply(state, activity))
    const agent = state.agents.get('opencode')
    const first = { status: agent.status, target: agent.target, runId: agent.runId, label: agent.label, focus: [...agent.focus] }
    apply(state, runEnd('r1', true, 4))
    state.dirs.get('src').opened = false

    activities.forEach((activity) => apply(state, { ...activity, replayed: true }))

    expect(state.files.get('src/a.js')).toMatchObject({ reads: 1, writes: 1 })
    expect(agent).toMatchObject(first)
    expect([...agent.calls.keys()]).toEqual(['t-2', 't-3'])
    expect([...agent.openCalls.keys()]).toEqual(['t-2', 't-3'])
    expect([...agent.runWrites]).toEqual(['src/a.js'])
    expect(state.dirs.get('src').opened).toBe(true)
  })

  it('creates a missing file on a replayed write only once', () => {
    const state = createState(tree, agents)
    const write = { ...tool('r1', 2, 'new/file.js'), tool: 'write', touches: [{ path: 'new/file.js', mode: 'write', kind: 'file' }], replayed: true }
    apply(state, start('r1', 1))
    apply(state, write)
    apply(state, write)

    expect(state.files.get('new/file.js')).toMatchObject({ exists: true, writes: 0 })
    expect(state.missingFiles).toBe(0)
    expect(state.fileVersion).toBe(1)
    expect(state.agents.get('opencode').runWrites.has('new/file.js')).toBe(true)
    expect(state.dirs.get('new').opened).toBe(true)
  })

  it('colors only the writes of the run that finishes successfully', () => {
    const state = createState(tree, agents)
    const write = (runId, time, path) => ({
      ...tool(runId, time, path), tool: 'write', label: `write ${path}`, touches: [{ path, mode: 'write', kind: 'file' }],
    })
    apply(state, start('r1', 1))
    apply(state, write('r1', 2, 'first.js'))
    apply(state, start('r2', 3))
    apply(state, write('r1', 4, 'second.js'))
    apply(state, write('r2', 5, 'third.js'))
    apply(state, runEnd('r2', true, 6))
    const colors = () => ['first.js', 'second.js', 'third.js'].map((path) => state.files.get(path).yellow)
    expect(colors()).toEqual([false, false, true])

    apply(state, runEnd('r1', true, 7))
    expect(colors()).toEqual([true, true, true])
    expect(state.agents.get('opencode')).toMatchObject({ runId: 'r2', status: 'done', endedAt: 6 })
  })

  it('ends the matching call when concurrent runs reuse a tool id', () => {
    const state = createState(tree, agents)
    const agent = state.agents.get('opencode')
    const id = 'call'
    apply(state, start('r1', 1))
    apply(state, { ...tool('r1', 2, 'first.js'), id })
    apply(state, start('r2', 3))
    apply(state, { ...tool('r2', 4, 'second.js'), id })
    apply(state, { type: 'tool.end', agent: agent.key, runId: 'r1', id, ok: false, error: 'old error', time: 5 })

    expect(agent).toMatchObject({ label: 'read second.js', focus: ['second.js'], error: null })
    expect(agent.openCalls.has(id)).toBe(true)
    expect(state.files.get('first.js').failed).toBe(true)
    expect(state.files.get('second.js').failed).toBe(false)
  })

  it('ignores the end of an older run and still ends the children of that run', () => {
    const state = createState(tree, agents)
    apply(state, start('r1', 1))
    apply(state, spawn('r1', 'opencode~1', 2))
    apply(state, start('r2', 3))
    apply(state, spawn('r2', 'opencode~2', 4))
    apply(state, tool('r2', 5, 'src/a.js'))
    apply(state, runEnd('r1', true, 6))

    const agent = state.agents.get('opencode')
    expect(agent).toMatchObject({ status: 'working', runId: 'r2', endedAt: 0 })
    expect(agent.calls.size).toBe(1)
    expect(agent.focus).toEqual(['src/a.js'])
    expect(agent.runWrites.size).toBe(0)
    expect(state.agents.get('opencode~1')).toMatchObject({ status: 'done', endedAt: 6 })
    expect(state.agents.get('opencode~2')).toMatchObject({ status: 'working', endedAt: 0 })
  })

  it('keeps the older run failed without marking the agent', () => {
    const state = createState(tree, agents)
    apply(state, start('r1', 1))
    apply(state, start('r2', 2))
    apply(state, runEnd('r1', false, 3))

    expect(state.agents.get('opencode')).toMatchObject({ status: 'working', runId: 'r2', error: null })
  })

  it('ends the agent and its children when the run ids match', () => {
    const state = createState(tree, agents)
    apply(state, start('r2', 1))
    apply(state, spawn('r2', 'opencode~2', 2))
    apply(state, runEnd('r2', true, 3))

    expect(state.agents.get('opencode')).toMatchObject({ status: 'done', endedAt: 3 })
    expect(state.agents.get('opencode~2')).toMatchObject({ status: 'done', endedAt: 3 })
  })

  it('applies a late starter to the current run after it ended, and not to an older run', () => {
    const state = createState(tree, agents)
    const startedBy = { harness: 'agy', session: 's1' }
    apply(state, start('r1', 1))
    apply(state, runEnd('r1', true, 2))
    apply(state, { type: 'run.starter', agent: 'opencode', runId: 'r0', startedBy: { harness: 'codex', session: 's0' }, time: 3, order: 3 })
    apply(state, { type: 'run.starter', agent: 'opencode', runId: 'r1', startedBy, time: 4, order: 4 })

    expect(state.agents.get('opencode')).toMatchObject({ status: 'done', runId: 'r1', startedBy })
  })

  it('still ends a run that never started on the agent', () => {
    const state = createState(tree, [{ key: 'opencode', name: 'OpenCode' }])
    apply(state, runEnd('r9', false, 4))

    expect(state.agents.get('opencode')).toMatchObject({ status: 'error', endedAt: 4, error: 'failed' })
  })

  it('keeps the end label and error of a failed tool call on the agent', () => {
    const state = createState(tree, agents)
    apply(state, start('r1', 1))
    apply(state, tool('r1', 2, 'src/a.js'))
    apply(state, {
      type: 'tool.end',
      agent: 'opencode',
      runId: 'r1',
      id: 't-2',
      ok: false,
      label: 'read src/a.js: permission denied',
      error: 'permission denied',
      time: 3,
      order: 3,
    })

    const agent = state.agents.get('opencode')
    expect(agent).toMatchObject({
      status: 'working',
      label: 'read src/a.js: permission denied',
      error: 'permission denied',
    })
    expect(agent.lines[agent.lines.length - 1]).toEqual({
      text: 'failed read src/a.js: permission denied',
      tone: 'error',
    })
  })

  it('clears the last label on run.queued and run.start', () => {
    const state = createState(tree, agents)
    apply(state, start('r1', 1))
    apply(state, tool('r1', 2, 'src/a.js'))
    apply(state, runEnd('r1', true, 3))
    expect(state.agents.get('opencode')).toMatchObject({ status: 'done', label: 'done' })

    apply(state, queued('r2', 4))
    expect(state.agents.get('opencode')).toMatchObject({ status: 'queued', label: '' })

    apply(state, start('r2', 5))
    expect(state.agents.get('opencode')).toMatchObject({ status: 'working', label: '' })

    apply(state, tool('r2', 6, 'src/a.js'))
    apply(state, runEnd('r2', false, 7))
    expect(state.agents.get('opencode')).toMatchObject({ status: 'error', label: 'read src/a.js' })

    apply(state, start('r3', 8))
    expect(state.agents.get('opencode')).toMatchObject({ status: 'working', label: '' })
  })

  it('tracks openCalls across tool.start, tool.end, run.start, run.end and child finish while keeping calls', () => {
    const state = createState(tree, agents)
    const agent = state.agents.get('opencode')
    expect(agent.openCalls).toBeInstanceOf(Map)
    expect([...agent.openCalls.keys()]).toEqual([])

    apply(state, start('r1', 1))
    apply(state, tool('r1', 2, 'src/a.js'))
    expect([...agent.openCalls.keys()]).toEqual(['t-2'])
    expect(agent.openCalls.get('t-2')).toEqual({
      tool: 'read',
      label: 'read src/a.js',
      touches: [{ path: 'src/a.js', mode: 'read', kind: 'file' }],
    })
    expect(agent.calls.size).toBe(1)

    apply(state, { type: 'tool.end', agent: 'opencode', runId: 'r1', id: 't-2', ok: true, time: 3, order: 3 })
    expect([...agent.openCalls.keys()]).toEqual([])
    expect(agent.calls.size).toBe(1)

    apply(state, tool('r1', 4, 'src/a.js'))
    apply(state, spawn('r1', 'opencode~1', 5))
    apply(state, {
      type: 'tool.start',
      agent: 'opencode~1',
      runId: 'r1',
      id: 'child-t1',
      tool: 'read',
      label: 'read src/a.js',
      touches: [{ path: 'src/a.js', mode: 'read', kind: 'file' }],
      time: 6,
      order: 6,
    })
    expect([...agent.openCalls.keys()]).toEqual(['t-4'])
    expect([...state.agents.get('opencode~1').openCalls.keys()]).toEqual(['child-t1'])

    apply(state, runEnd('r1', true, 7))
    expect([...agent.openCalls.keys()]).toEqual([])
    expect([...state.agents.get('opencode~1').openCalls.keys()]).toEqual([])

    apply(state, start('r2', 8))
    apply(state, tool('r2', 9, 'src/a.js'))
    expect([...agent.openCalls.keys()]).toEqual(['t-9'])
    apply(state, start('r3', 10))
    expect([...agent.openCalls.keys()]).toEqual([])
  })

  it('restores agent.label to the newest remaining open call on tool.end and leaves it when none is open', () => {
    const state = createState(tree, agents)
    const agent = state.agents.get('opencode')
    const touchA = { path: 'src/a.js', mode: 'read', kind: 'file' }

    apply(state, start('r1', 1))
    apply(state, { type: 'tool.start', agent: 'opencode', runId: 'r1', id: 't1', tool: 'shell', label: 'npm run dev', touches: [], time: 2, order: 2 })
    apply(state, { type: 'tool.start', agent: 'opencode', runId: 'r1', id: 't2', tool: 'read', label: 'read src/a.js', touches: [touchA], time: 3, order: 3 })
    expect(agent.openCalls.size).toBe(2)
    expect(agent.label).toBe('read src/a.js')
    expect(latestOpenCall(agent)).toEqual({ tool: 'read', label: 'read src/a.js', touches: [touchA] })

    apply(state, { type: 'tool.end', agent: 'opencode', runId: 'r1', id: 't2', ok: true, time: 4, order: 4 })
    expect([...agent.openCalls.keys()]).toEqual(['t1'])
    expect(agent.label).toBe('npm run dev')
    expect(latestOpenCall(agent)).toEqual({ tool: 'shell', label: 'npm run dev', touches: [] })

    apply(state, { type: 'tool.end', agent: 'opencode', runId: 'r1', id: 't1', ok: true, time: 5, order: 5 })
    expect(agent.openCalls.size).toBe(0)
    expect(latestOpenCall(agent)).toBeNull()
    expect(agent.label).toBe('npm run dev')

    apply(state, { type: 'tool.start', agent: 'opencode', runId: 'r1', id: 't3', tool: 'shell', label: 'npm run dev', touches: [], time: 6, order: 6 })
    apply(state, { type: 'tool.start', agent: 'opencode', runId: 'r1', id: 't4', tool: 'read', label: 'read src/a.js', touches: [touchA], time: 7, order: 7 })
    apply(state, { type: 'tool.end', agent: 'opencode', runId: 'r1', id: 't3', ok: false, time: 8, order: 8 })
    expect([...agent.openCalls.keys()]).toEqual(['t4'])
    expect(agent.label).toBe('read src/a.js')
    expect(agent.lines.at(-1)).toEqual({ text: 'failed npm run dev', tone: 'error' })

    apply(state, { type: 'tool.end', agent: 'opencode', runId: 'r1', id: 't4', ok: false, time: 9, order: 9 })
    expect(agent.openCalls.size).toBe(0)
    expect(latestOpenCall(agent)).toBeNull()
    expect(agent.status).toBe('working')
    expect(agent.label).toBe('read src/a.js')
    expect(state.files.get('src/a.js').failed).toBe(true)
    expect(agent.lines.at(-1)).toEqual({ text: 'failed read src/a.js', tone: 'error' })
  })

  it('keeps written files across an expiry and resume until the real end while clearing open calls', () => {
    const state = createState(tree, agents)
    const write = {
      ...tool('r1', 2, 'src/a.js'),
      id: 'w1',
      tool: 'write',
      label: 'write src/a.js',
      touches: [{ path: 'src/a.js', mode: 'write', kind: 'file' }],
    }
    const open = { ...tool('r1', 3, 'src/a.js'), id: 'r1-open' }
    const expired = { type: 'run.end', agent: 'opencode', runId: 'r1', ok: false, error: 'Run expired after inactivity.', expired: true, time: 4, order: 4 }
    const resumed = { type: 'run.resume', agent: 'opencode', runId: 'r1', time: 5, order: 5 }
    const done = runEnd('r1', true, 6)
    const activities = [start('r1', 1), write, open, expired, resumed, done]

    apply(state, activities[0])
    apply(state, activities[1])
    apply(state, activities[2])
    apply(state, activities[3])
    const agent = state.agents.get('opencode')
    expect(agent).toMatchObject({ status: 'error', error: 'Run expired after inactivity.' })
    expect(agent.openCalls.size).toBe(0)
    expect(agent.focus).toEqual([])
    expect(state.files.get('src/a.js').yellow).toBe(false)
    expect(agent.workByRun.get('r1').runWrites.has('src/a.js')).toBe(true)

    apply(state, activities[4])
    expect(agent).toMatchObject({ status: 'working', error: null })
    expect(agent.runWrites.has('src/a.js')).toBe(true)

    apply(state, activities[5])
    expect(agent).toMatchObject({ status: 'done', endedAt: 6 })
    expect(state.files.get('src/a.js').yellow).toBe(true)
    expect(agent.workByRun.has('r1')).toBe(false)
    expect(agent.runWrites.size).toBe(0)

    const player = createPlayer({ activities, tree, agents })
    player.seek(player.stamps[3])
    expect(player.state.files.get('src/a.js').yellow).toBe(false)
    expect(player.state.agents.get('opencode').openCalls.size).toBe(0)
    expect(player.state.agents.get('opencode').workByRun.get('r1').runWrites.has('src/a.js')).toBe(true)
    player.seek(player.duration)
    expect(player.state.files.get('src/a.js').yellow).toBe(true)
    expect(player.state.agents.get('opencode').workByRun.has('r1')).toBe(false)
  })

  it('clears open calls and keeps writes when an unselected run expires, resumes and succeeds', () => {
    const state = createState(tree, agents)
    const writeFirst = {
      ...tool('r1', 2, 'first.js'),
      id: 'w1',
      tool: 'write',
      label: 'write first.js',
      touches: [{ path: 'first.js', mode: 'write', kind: 'file' }],
    }
    apply(state, start('r1', 1))
    apply(state, writeFirst)
    apply(state, start('r2', 3))
    apply(state, { type: 'run.end', agent: 'opencode', runId: 'r1', ok: false, error: 'Run expired after inactivity.', expired: true, time: 4, order: 4 })
    const agent = state.agents.get('opencode')
    expect(agent).toMatchObject({ status: 'working', runId: 'r2' })
    expect(agent.workByRun.get('r1').openCalls.size).toBe(0)
    expect(agent.workByRun.get('r1').runWrites.has('first.js')).toBe(true)

    apply(state, { type: 'run.resume', agent: 'opencode', runId: 'r1', time: 5, order: 5 })
    apply(state, runEnd('r1', true, 6))
    expect(state.files.get('first.js').yellow).toBe(true)
    expect(agent.workByRun.has('r1')).toBe(false)
  })
})

describe('addAgents', () => {
  it('updates metadata without replacing run state', () => {
    const state = createState(tree, agents)
    apply(state, start('r1', 1))
    const existing = state.agents.get('opencode')

    addAgents(state, null)
    addAgents(state, [
      null,
      {},
      { key: '', name: 'Empty' },
      { id: 'agent-opencode-new', key: 'opencode', name: 'Renamed' },
      { id: 'agent-agy2', key: 'agy2', name: 'AGY 2', harness: 'agy', model: 'gemini-4-neon-high' },
    ])

    expect(state.agents.get('opencode')).toBe(existing)
    expect(state.agents.get('opencode')).toMatchObject({ name: 'Renamed', status: 'working', runs: 1 })
    const added = state.agents.get('agy2')
    expect(added).toMatchObject({
      key: 'agy2',
      name: 'AGY 2',
      id: 'agent-agy2',
      harness: 'agy',
      model: 'gemini-4-neon-high',
      status: 'idle',
      parent: null,
      depth: 0,
    })
    addAgents(state, [{ id: 'agent-agy2-again', key: 'agy2', name: 'Changed' }])
    expect(state.agents.get('agy2')).toBe(added)
    expect(state.agents.get('agy2').name).toBe('Changed')
  })
})

it('refreshes descriptor metadata and preserves an omitted model', () => {
  const state = createState(tree, [{ id: 'a', key: 'opencode', name: 'Old', harness: 'codex', model: 'old' }])
  apply(state, { ...start('r1', 1), agentDescriptor: { id: 'a', key: 'opencode', name: 'New', harness: 'opencode' } })
  expect(state.agents.get('opencode')).toMatchObject({ name: 'New', harness: 'opencode', model: 'old', runs: 1 })
})
