import { ownerHeadersFor, ownerPairing } from './helpers/owner.js'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { createOpencodeSessionsReader } from '../server/opencode-sessions.js'
import { familyTopOptions, resetLive } from '../src/Stage.jsx'
import { createRoom } from '../src/engine/room.js'
import { createLivePlayer } from '../src/live/livePlayer.js'
import { loadAgents } from '../src/live/source.js'
import { makeTree } from '../src/model/paths.js'
import { buildActivities, createPipeline } from '../src/model/pipeline.js'
import { createPlayer } from '../src/model/player.js'
import { apply, createState } from '../src/model/state.js'
import { getJson, readFrames, startLaneBridge } from './helpers/bridge.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'
import { createTestDom } from './helpers/uiDom.js'

vi.mock('three', async (importOriginal) => ({
  ...await importOriginal(),
  WebGLRenderer: class {
    domElement = document.createElement('canvas')
    setClearColor() {}
    setPixelRatio() {}
    setSize() {}
    render(scene) { drawnScene = scene }
    dispose() {}
    forceContextLoss() {}
  },
}))

vi.mock('three/addons/renderers/CSS3DRenderer.js', async (importOriginal) => ({
  ...await importOriginal(),
  CSS3DRenderer: class {
    domElement = document.createElement('div')
    setSize() {}
    render(scene) { drawnCssScenes.add(scene) }
  },
}))

const tree = makeTree({ root: 'demo', files: ['src/a.js'] })
let room
let drawnScene
const drawnCssScenes = new Set()

afterEach(() => {
  room?.dispose()
  room = null
  drawnScene = null
  drawnCssScenes.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function makeRoom(agents, player = null) {
  const { window, document } = createTestDom()
  const gradient = { addColorStop() {} }
  const context = {
    measureText: (value) => ({ width: String(value).length * 10 }),
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    fill() {},
    arc() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
  }
  const create = document.createElement.bind(document)
  document.createElement = (tag) => {
    const element = create(tag)
    element.dataset = {}
    element.append = (...children) => children.forEach((child) => element.appendChild(child))
    element.replaceChildren = (...children) => {
      for (const child of [...element.childNodes]) element.removeChild(child)
      element.append(...children)
    }
    element.remove = () => element.parentNode?.removeChild(element)
    element.classList = { add() {}, remove() {} }
    if (tag === 'canvas') element.getContext = () => context
    return element
  }
  Object.assign(window, { innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1 })
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', document)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  let frame
  vi.stubGlobal('requestAnimationFrame', (callback) => {
    frame = callback
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => { frame = null })
  const state = player?.state ?? createState(tree, agents)
  const sound = { play: vi.fn(() => true), voice: vi.fn(), stopVoice: vi.fn(), stopRoom: vi.fn() }
  room = createRoom({
    surface: create('div'), gl: create('div'), css: create('div'), rootName: tree.rootName,
    agents, getState: () => player?.state ?? state, sound,
  })
  let now = performance.now()
  return {
    state,
    sound,
    push(activity) {
      apply(state, activity)
      room.onActivity(activity)
    },
    tick(count) {
      for (let index = 0; index < count; index += 1) {
        now += 16
        frame(now)
      }
    },
  }
}

function makeRosterReplay() {
  const main = { id: 'main', key: 'orchestrator', name: 'Main', parser: 'claude' }
  const lane = { id: 'lane', key: 'opencode2', name: 'OpenCode 2', parser: 'opencode' }
  const hidden = { id: 'hidden', key: 'opencode3', name: 'Hidden lane', visible: false }
  const frames = [main, lane, hidden].map((agent, index) => ({
    type: 'heartbeat.run.status',
    createdAt: new Date(index * 100).toISOString(),
    payload: { agentId: agent.id, runId: agent.id, agent, status: 'running' },
  }))
  const agents = [main]
  const activities = buildActivities(frames, { agents, tree })
  const onActivity = vi.fn((activity) => room.onActivity(activity))
  const player = createPlayer({
    activities, agents, tree, onActivity, onReset: (state) => room.reset(state),
  })
  return { player, lane, hidden, onActivity, ...makeRoom(agents, player) }
}

function pickerFor(key) {
  let picker
  drawnScene.traverse((object) => {
    if (object.userData.key === key) picker = object
  })
  return picker
}

it('releases a frame lane and its scene objects when seeking before discovery', () => {
  const { player, lane, tick } = makeRosterReplay()
  player.play()
  player.tick(150)
  player.pause()
  room.focus(lane.key)
  expect(room.focused()).toBe(lane.key)
  tick(1)
  const picker = pickerFor(lane.key)
  const group = picker.parent
  const shape = Array.from(group.children[0].geometry.getAttribute('position').array)
  const label = group.children.find((object) => object.isSprite)
  const geometryDisposed = vi.spyOn(picker.geometry, 'dispose')
  const textureDisposed = vi.spyOn(label.material.map, 'dispose')
  const cssObjects = [...drawnCssScenes].flatMap((scene) =>
    scene.children.filter((object) => object.element?.dataset.agent === lane.key)
  )
  expect(cssObjects.map(({ element }) => element.className)).toEqual([
    expect.stringContaining('mr-term'), expect.stringContaining('mr-callout'),
  ])
  const elementRemovals = cssObjects.map(({ element }) => vi.spyOn(element, 'remove'))

  player.seek(50)
  expect(player.state.agents.has(lane.key)).toBe(false)
  expect(room.focused()).toBeNull()
  expect(room.focusTerminal(lane.key)).toBe(false)
  expect(group.parent).toBeNull()
  expect(geometryDisposed).toHaveBeenCalled()
  expect(textureDisposed).toHaveBeenCalled()
  for (const object of cssObjects) expect(object.parent).toBeNull()
  for (const removal of elementRemovals) expect(removal).toHaveBeenCalled()

  player.play()
  player.tick(100)
  player.pause()
  expect(room.focusTerminal(lane.key)).toBe(true)
  tick(1)
  expect(Array.from(pickerFor(lane.key).parent.children[0].geometry.getAttribute('position').array)).toEqual(shape)
})

it('creates a visible frame lane when a fresh room seeks past discovery', () => {
  const { player, lane, hidden, onActivity } = makeRosterReplay()
  expect(room.focusTerminal(lane.key)).toBe(false)

  player.seek(250)
  expect(onActivity).not.toHaveBeenCalled()
  expect(player.state.agents.get(lane.key)?.status).toBe('working')
  expect(player.state.agents.has(hidden.key)).toBe(true)
  room.focus(lane.key)
  expect(room.focused()).toBe(lane.key)
  expect(room.focusTerminal(lane.key)).toBe(true)
  expect(room.focusTerminal(hidden.key)).toBe(false)
})

it('keeps a lane removed by the roster absent after the first live reset', () => {
  const main = { id: 'main', key: 'orchestrator', name: 'Main', parser: 'claude' }
  const lane = { id: 'lane', key: 'opencode2', name: 'OpenCode 2', parser: 'opencode' }
  const agents = [main]
  const pipeline = createPipeline({ agents, tree })
  const player = createLivePlayer({ agents, tree, onActivity: (activity) => room.onActivity(activity) })
  const { state } = makeRoom(agents, player)

  player.push(pipeline.push({
    type: 'heartbeat.run.status', createdAt: new Date(1000).toISOString(),
    payload: { agentId: lane.id, agent: lane, runId: 'lane-run', status: 'running' },
  }))
  expect(room.focusTerminal(lane.key)).toBe(true)
  room.keepRoster(agents, room.rosterRevision())
  expect(room.focusTerminal(lane.key)).toBe(false)

  resetLive(pipeline, player, room)
  expect(player.state).toBe(state)
  expect(state.agents.get(lane.key)).toMatchObject({ status: 'idle', frameDescriptor: lane })
  expect(room.focusTerminal(lane.key)).toBe(false)
})

it('lands the first file touch of a configured lane before a roster refresh', () => {
  const starter = { key: 'orchestrator', name: 'Orchestrator', parser: 'claude' }
  const { state, push, tick, sound } = makeRoom([starter])
  const agentDescriptor = { id: 'agent-opencode', key: 'opencode', name: 'OpenCode', parser: 'opencode' }
  expect(state.agents.has('opencode')).toBe(false)
  const base = { agent: 'opencode', agentDescriptor, runId: 'lane-run' }
  push({ ...base, time: 1000, type: 'run.queued' })
  push({ ...base, time: 1001, type: 'run.start' })
  push({
    ...base, time: 1002, type: 'tool.start', id: 'first-read', tool: 'read', label: 'read src/a.js',
    touches: [{ kind: 'file', mode: 'read', path: 'src/a.js' }],
  })
  tick(70)
  expect(sound.play.mock.calls.map(([kind]) => kind)).toContain('read')
})

it('does not draw a hidden lane when its history replays', () => {
  const main = { id: 'agent-main', key: 'orchestrator', name: 'Main', parser: 'claude' }
  const lane = { id: 'agent-opencode2', key: 'opencode2', name: 'OpenCode 2', parser: 'opencode', discovered: true, visible: false }
  const { state, push } = makeRoom([main])
  const createdAt = '2026-11-28T12:00:00.000Z'
  const payload = { agentId: lane.id, runId: 'hidden-run' }
  const frames = [
    { type: 'heartbeat.run.queued', createdAt, payload: { ...payload, agent: lane } },
    { type: 'heartbeat.run.status', createdAt, payload: { ...payload, agent: lane, status: 'running' } },
    { type: 'heartbeat.run.status', createdAt, payload: { ...payload, status: 'succeeded' } },
  ]
  for (const activity of buildActivities(frames, { agents: [main], tree })) push(activity)
  expect(state.agents.has(lane.key)).toBe(true)
  room.focus(lane.key)
  expect(room.focused()).toBeNull()
})

it('drops a frame-made view when an unchanged roster omits it', () => {
  const main = { key: 'orchestrator', name: 'Main', parser: 'claude' }
  const lane = { id: 'agent-opencode2', key: 'opencode2', name: 'OpenCode 2', parser: 'opencode', discovered: true, visible: true }
  const { push } = makeRoom([main])
  const start = { type: 'run.start', time: 1000, agent: lane.key, agentDescriptor: lane, runId: 'first-run' }
  push(start)
  room.focus(lane.key)
  expect(room.focused()).toBe(lane.key)

  room.keepRoster?.([main])
  expect(room.focused()).toBeNull()
  push({ ...start, type: 'run.end', time: 1001, ok: true })
  room.focus(lane.key)
  expect(room.focused()).toBeNull()
  room.focus(main.key)
  expect(room.focused()).toBe(main.key)

  push({ ...start, time: 1002, agentDescriptor: { ...lane }, runId: 'next-run' })
  room.keepRoster?.([main, lane])
  room.focus(lane.key)
  expect(room.focused()).toBe(lane.key)
})

it('uses the family session IDs to seat a lane starter after bridge history trims', async () => {
  const session = { id: 'agent-opencode-session', key: 'opencode-session', name: 'OpenCode session', parser: 'opencode' }
  let emit
  const started = await startLaneBridge({
    bridge: {
      ...ownerPairing,
      sessionsSource: { readers: [(shared) => {
        emit = shared.emit
        return { agent: session, tick() {} }
      }] },
    },
  })
  const { url, projectRoot, runsDir } = started
  try {
    const sessionId = 'session-from-this-project'
    const createdAt = new Date().toISOString()
    const payload = { agentId: session.id, runId: 'ended-session', session: sessionId }
    emit({ id: 'session-start', type: 'heartbeat.run.status', createdAt, payload: { ...payload, status: 'running' } })
    emit({ id: 'session-end', type: 'heartbeat.run.status', createdAt, payload: { ...payload, status: 'succeeded' } })
    for (let seq = 0; seq < 500; seq += 1) {
      emit({ id: `history-${seq}`, type: 'heartbeat.run.event', createdAt, payload: { agentId: session.id, seq } })
    }

    const name = 'opencode-P757-20261128-120000'
    const startedBy = { harness: 'opencode', session: sessionId }
    writeFileSync(join(runsDir, `${name}.meta.json`), JSON.stringify({ project: projectRoot, startedBy }))
    started.writeLog(name, '{}\n')
    const frames = await readFrames(url, (list) => list.some((frame) => frame.payload?.status === 'running' &&
      frame.payload.runId === `run-${name}`))
    expect(frames.some((frame) => frame.payload?.session === sessionId)).toBe(false)

    async function choose(top) {
      const result = await getJson(`${url}/api/family/top`, {
        method: 'POST',
        headers: { ...await ownerHeadersFor(url), 'Content-Type': 'application/json' },
        body: JSON.stringify({ top, confirmed: true }),
      })
      expect(result.status).toBe(200)
      return (await getJson(`${url}/api/family`)).body
    }
    const pinned = await choose(session.key)
    expect(pinned.nodes.find((node) => node.id === 'opencode')?.parent).toBe(`session:${session.key}`)
    const family = await choose('')
    expect(family.pinned).toBe(false)
    expect(family.nodes[0].id).toBe(`session:${session.key}`)
    expect(family.nodes.find((node) => node.id === 'opencode')?.parent).toBe(family.nodes[0].id)
    const roster = await loadAgents(url)
    const { state, push, tick } = makeRoom(roster)
    for (const activity of buildActivities(frames, { agents: roster, tree })) push(activity)
    expect(state.agents.get(session.key).sessions).toBeNull()
    expect(state.agents.get('opencode')).toMatchObject({ startedBy, status: 'working' })
    room.setChosenTop(family.top, familyTopOptions(family))
    tick(1)
    expect(room.setChosenTop(family.top, familyTopOptions(family))).toBe(session.key)
    expect(state.agents.get(session.key).sessions).toEqual(new Set([sessionId]))
    expect(room.setChosenTop(family.top, { sessionIds: { [session.key]: [] } })).toBe('orchestrator')
    expect(state.agents.get(session.key).sessions).toEqual(new Set())
  } finally {
    await started.stop()
    removeTempDir(runsDir)
    removeTempDir(projectRoot)
  }
})

it('seats a running lane under its OpenCode starter after the bridge restarts', async () => {
  const projectRoot = makeTempDir('mr-starter-project-')
  const runsDir = makeTempDir('mr-starter-runs-')
  const dbPath = join(runsDir, 'opencode.db')
  const sessionKey = 'opencode-session'
  const sessionId = 'starter'
  const staleId = 'deleted'
  const startedBy = { harness: 'opencode', session: sessionId }
  const name = 'opencode-P768-20261129-120000'
  const laneRunning = (frame) => frame.payload?.runId === `run-${name}` && frame.payload.status === 'running'
  const db = new DatabaseSync(dbPath)
  let started
  try {
    db.exec(`
      CREATE TABLE session_v2 (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, title TEXT, time_updated INTEGER);
      CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, time_updated INTEGER, data TEXT);
    `)
    const start = () => startLaneBridge({ projectRoot, runsDir, bridge: {
      sessionsSource: { pollMs: 20, readers: [(shared) => createOpencodeSessionsReader({
        ...shared, dbPath, idleSessionPollMs: 0, sessionPollMs: 0,
      })] },
    } })
    started = await start()
    for (const id of [sessionId, staleId]) {
      db.prepare('INSERT INTO session_v2 VALUES (?, NULL, ?, ?, 1000)').run(id, projectRoot, id)
      db.prepare("INSERT INTO session_message VALUES (?, ?, 'user', 1, 1000, 1000, '{}')").run(`prompt-${id}`, id)
    }
    writeFileSync(join(runsDir, `${name}.meta.json`), JSON.stringify({ project: projectRoot, startedBy }))
    started.writeLog(name, '{}\n')
    const firstFrames = await readFrames(started.url, (list) => list.some(laneRunning) &&
      [sessionId, staleId].every((id) => list.some((frame) => frame.payload?.session === id)))
    const roster = await loadAgents(started.url)
    const connected = makeRoom(roster)
    for (const activity of buildActivities(firstFrames, { agents: roster, tree })) connected.push(activity)
    expect(room.setChosenTop('orchestrator')).toBe(sessionKey)
    expect(connected.state.agents.get(sessionKey).sessions).toEqual(new Set([sessionId, staleId]))

    await started.stop()
    started = null
    db.prepare('DELETE FROM session_v2 WHERE id = ?').run(staleId)
    started = await start()
    const restartFrames = await readFrames(started.url, (list) => list.some(laneRunning))
    expect(restartFrames.some((frame) => frame.payload?.session)).toBe(false)
    const { body: family } = await getJson(`${started.url}/api/family`)
    expect(family).toMatchObject({ pinned: false, sessionIds: { [sessionKey]: [sessionId] } })
    expect(family.nodes[0].id).toBe(`session:${sessionKey}`)
    expect(family.nodes.find((node) => node.id === 'opencode')?.parent).toBe(family.nodes[0].id)
    expect(room.setChosenTop(family.top, familyTopOptions(family))).toBe(sessionKey)
    expect(connected.state.agents.get(sessionKey).sessions).toEqual(new Set([sessionId]))

    room.dispose()
    const fresh = makeRoom(roster)
    for (const activity of buildActivities(restartFrames, { agents: roster, tree })) fresh.push(activity)
    expect(fresh.state.agents.get(sessionKey).sessions).toBeNull()
    expect(room.setChosenTop(family.top, familyTopOptions(family))).toBe(sessionKey)
  } finally {
    await started?.stop()
    db.close()
    removeTempDir(runsDir)
    removeTempDir(projectRoot)
  }
})

it('does not seat the starter of a hidden lane that finished recently', () => {
  const main = { id: 'agent-main', key: 'orchestrator', name: 'Main', parser: 'claude' }
  const session = { id: 'agent-opencode-session', key: 'opencode-session', name: 'OpenCode session', parser: 'opencode' }
  const lane = { id: 'agent-opencode2', key: 'opencode2', name: 'OpenCode 2', parser: 'opencode', discovered: true, visible: false }
  const { state, push } = makeRoom([main, session])
  const startedBy = { harness: 'opencode', session: 's1' }
  const base = { agent: lane.key, agentDescriptor: lane, runId: 'hidden-run' }
  push({ ...base, type: 'run.start', time: 1000, startedBy })
  push({ ...base, type: 'run.end', time: 2000, ok: true })
  expect(state.agents.get(lane.key)).toMatchObject({ startedBy, status: 'done' })
  room.focus(lane.key)
  expect(room.focused()).toBeNull()
  expect(room.setChosenTop('', { sessionIds: { [session.key]: ['s1'] } })).toBe('orchestrator')
})

it('keeps a frame-made view when an older roster poll answers after the frame', () => {
  const main = { key: 'orchestrator', name: 'Main', parser: 'claude' }
  const lane = { id: 'agent-opencode2', key: 'opencode2', name: 'OpenCode 2', parser: 'opencode', discovered: true, visible: true }
  const { push } = makeRoom([main])
  const asked = room.rosterRevision()
  push({ type: 'run.start', time: 1000, agent: lane.key, agentDescriptor: lane, runId: 'new-run' })
  room.keepRoster([main], asked)
  room.focus(lane.key)
  expect(room.focused()).toBe(lane.key)
  room.setRoster([{ ...main, name: 'Main 2' }], asked)
  room.focus(lane.key)
  expect(room.focused()).toBe(lane.key)

  room.keepRoster([main], room.rosterRevision())
  room.focus(lane.key)
  expect(room.focused()).toBeNull()
})

it('promotes a delegating OpenCode session over an idle Main in the family tree and the room', async () => {
  const session = { id: 'agent-opencode-session', key: 'opencode-session', name: 'OpenCode session', parser: 'opencode' }
  let emit
  const started = await startLaneBridge({
    bridge: {
      sessionsSource: { readers: [(shared) => {
        emit = shared.emit
        return { agent: session, tick() {} }
      }] },
    },
  })
  const { url, projectRoot, runsDir } = started
  try {
    const createdAt = new Date().toISOString()
    const payload = { agentId: session.id, runId: 'delegating-run', session: 'delegating' }
    const chunk = `${JSON.stringify({
      type: 'tool_use',
      part: { type: 'tool', id: 'task-1', tool: 'subagent', state: { status: 'completed', input: { description: 'look around' } } },
    })}\n`
    emit({ id: 'delegate-start', type: 'heartbeat.run.status', createdAt, payload: { ...payload, status: 'running' } })
    emit({ id: 'delegate-log', type: 'heartbeat.run.log', createdAt, payload: { ...payload, seq: 1, stream: 'stdout', chunk } })
    const frames = await readFrames(url, (list) => list.some((frame) => frame.type === 'heartbeat.run.log'))

    const family = (await getJson(`${url}/api/family`)).body
    expect(family.pinned).toBe(false)
    expect(family.nodes[0].id).toBe(`session:${session.key}`)
    const roster = await loadAgents(url)
    const { push } = makeRoom(roster)
    for (const activity of buildActivities(frames, { agents: roster, tree })) push(activity)
    expect(room.setChosenTop(family.top, familyTopOptions(family))).toBe(session.key)
  } finally {
    await started.stop()
    removeTempDir(runsDir)
    removeTempDir(projectRoot)
  }
})
