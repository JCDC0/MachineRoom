import { appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { Duplex } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildActivities, createPipeline } from '../src/model/pipeline.js'
import { apply, createState } from '../src/model/state.js'
import { openBridge } from '../src/live/bridge.js'
import { FOLDER_SHAPE_ACCEPT, readFileList } from '../src/live/tree.js'
import { resetRunState } from '../src/Stage.jsx'
import { getJson, readFrames, startLaneBridge, waitFor } from './helpers/bridge.js'
import { makeTempDir } from './helpers/tempRoot.js'
import { LANE_START_TOP_MS } from '../src/model/laneStarter.js'
import { eventResetNeeded, createSseWriter, packTree, SSE_PENDING_LIMIT, trimHistory } from '../server/index.js'

const KEY = 'sk-or-v1-' + '0123456789abcdef'.repeat(4)
const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop()
    try {
      await cleanup()
    } catch {}
  }
})

function tempDir(prefix = 'mr-bridge-stream-') {
  const dir = makeTempDir(prefix)
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

function toolLine(path, { id = 'call-1', output = '' } = {}) {
  return JSON.stringify({
    type: 'tool_use',
    timestamp: Date.now(),
    part: { type: 'tool', id, tool: 'read', state: { status: 'completed', input: { path }, output } },
  })
}

function runRecord(lane, log, exitCode = 0) {
  return {
    lane,
    briefs: ['Y1c'],
    model: null,
    reasoning: null,
    startedAt: new Date(Date.now() - 30000).toISOString(),
    minutes: 0.5,
    exitCode,
    killed: false,
    costUsd: null,
    log,
    branch: '',
    commits: [],
  }
}

function writeRun(runsDir, name, lines, { exitCode = 0, lane = 'opencode', newline = true } = {}) {
  const log = join(runsDir, `${name}.log`)
  writeFileSync(log, lines.map((line) => `${line}${newline ? '\n' : ''}`).join(''))
  writeFileSync(join(runsDir, 'runs.jsonl'), `${JSON.stringify(runRecord(lane, log, exitCode))}\n`)
  return log
}

async function laneBridge(options = {}) {
  const started = await startLaneBridge({ ...options, lanesSource: { quietMs: 250, pollMs: 20, ...options.lanesSource } })
  cleanups.push(() => started.stop())
  return started
}

function parseSseBlock(block) {
  const out = { id: null, event: 'message', data: '' }
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue
    if (line.startsWith('id:')) out.id = line.slice(3).trim()
    else if (line.startsWith('event:')) out.event = line.slice(6).trim()
    else if (line.startsWith('data:')) out.data += line.slice(5).trim()
  }
  return out
}

function openSse(url, headers = {}, query = '', onEvent = null) {
  const events = []
  const waiters = []
  const blockChunks = []
  let trailingNewline = ''
  let req = null

  function pushEvent(evt) {
    if (onEvent) {
      onEvent(evt)
      return
    }
    const waiter = waiters.shift()
    if (waiter && waiter.predicate(evt)) {
      clearTimeout(waiter.timer)
      waiter.resolve(evt)
    } else {
      if (waiter) waiters.unshift(waiter)
      events.push(evt)
    }
  }

  return new Promise((resolveOpen, rejectOpen) => {
    req = httpRequest(`${url}/events${query}`, { headers }, (res) => {
      let ended = false
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        const blocks = (trailingNewline + chunk).split('\n\n')
        const remainder = blocks.pop()
        for (const block of blocks) {
          blockChunks.push(block)
          const trimmed = blockChunks.join('').trim()
          blockChunks.length = 0
          if (!trimmed || trimmed.startsWith(':')) continue
          pushEvent(parseSseBlock(trimmed))
        }
        trailingNewline = remainder.endsWith('\n') ? '\n' : ''
        blockChunks.push(trailingNewline ? remainder.slice(0, -1) : remainder)
      })
      res.on('end', () => {
        ended = true
      })
      res.on('close', () => {
        ended = true
      })
      resolveOpen({
        events,
        get ended() {
          return ended
        },
        next(predicate = () => true, timeoutMs = 10000) {
          const existingIndex = events.findIndex(predicate)
          if (existingIndex !== -1) {
            const [found] = events.splice(existingIndex, 1)
            return Promise.resolve(found)
          }
          return new Promise((resolveWait, rejectWait) => {
            const timer = setTimeout(() => {
              const idx = waiters.indexOf(entry)
              if (idx !== -1) waiters.splice(idx, 1)
              rejectWait(new Error('timed out waiting for SSE event'))
            }, timeoutMs)
            const entry = { predicate, resolve: resolveWait, timer }
            waiters.push(entry)
          })
        },
        close() {
          req.destroy()
        },
      })
    })
    req.on('error', rejectOpen)
    req.end()
  })
}

class HttpEventSource {
  readyState = 0
  listeners = new Map()

  constructor(target) {
    const { origin, search } = new URL(target)
    this.stream = openSse(origin, {}, search, (event) => {
      if (this.readyState !== 2) {
        this.listeners.get(event.event)?.({ data: event.data, lastEventId: event.id })
      }
    })
    this.stream.then((stream) => {
      if (this.readyState === 2) stream.close()
      else {
        this.readyState = 1
        this.onopen?.()
      }
    }, () => {
      this.readyState = 2
      this.onerror?.()
    })
  }

  addEventListener(name, handler) {
    this.listeners.set(name, handler)
  }

  close() {
    this.readyState = 2
    this.stream.then((stream) => stream.close(), () => {})
  }
}

async function sleep(ms) {
  await new Promise((resolveWait) => setTimeout(resolveWait, ms))
}

const frameOf = (event) => JSON.parse(event.data)
const seqOf = (id) => Number(String(id).split(':').pop())

const SESSION_AGENT = { id: 'agent-session', key: 'session', name: 'Session', adapterType: 'claude_local', parser: 'claude' }
const OPENCODE_SESSION = { id: 'agent-session', key: 'session', name: 'Session', adapterType: 'opencode_local', parser: 'opencode' }

function frameSource(agent = SESSION_AGENT) {
  const state = { emit: () => {} }
  const reader = { agents: [agent], tick() {}, stop() {} }
  const make = ({ emit }) => {
    state.emit = emit
    return reader
  }
  return { state, make }
}

let nextFrameId = 1

function sessionFrame(type, payload) {
  return { id: nextFrameId++, companyId: 'company-session', type, createdAt: new Date().toISOString(), payload: { agentId: SESSION_AGENT.id, ...payload } }
}

function sessionLog(runId, seq, chunk) {
  return sessionFrame('heartbeat.run.log', { runId, seq, stream: 'stdout', chunk, truncated: false })
}

async function sourceBridge(agent = SESSION_AGENT, bridge = {}) {
  const source = frameSource(agent)
  const started = await laneBridge({
    projectRoot: tempDir(),
    runsDir: tempDir(),
    bridge: { ...bridge, sessionsSource: { readers: [source.make], pollMs: 20 } },
  })
  return { ...started, send: (frame) => source.state.emit(frame) }
}

async function changingTreeBridge(initialTree, agent = SESSION_AGENT) {
  let tree = initialTree
  let changed
  const started = await sourceBridge(agent, {
    initialTree,
    readTree: async () => tree,
    watchProject: (_path, _options, listener) => {
      changed = listener
      return { on() {}, close() {} }
    },
    pollMs: 10,
    treeBudgetMs: 10,
  })
  return {
    ...started,
    changeTree(files) {
      tree = { ...tree, files }
      changed('rename')
    },
  }
}

describe('frames over SSE', () => {
  it.each(['configured', 'discovered'])('applies the first frames of a %s lane before the roster refresh', async (kind) => {
    const projectRoot = tempDir()
    const runsDir = tempDir()
    const key = 'opencode2'
    const name = 'opencode2-project-20261127-120000'
    const label = 'OpenCode (opencode2)'
    const model = 'example-model'
    const startedBy = { harness: 'agy', session: 'starter-session' }
    const lanes = kind === 'configured' ? { [key]: { name: label, cli: { harness: 'opencode', model } } } : {}
    const started = await laneBridge({ projectRoot, runsDir, lanes })
    const { body: agents } = await getJson(`${started.url}/api/agents`)
    const tree = { files: ['src/a.js'], dirs: ['src'], created: [] }
    const pipeline = createPipeline({ agents, tree })
    const state = createState(tree, agents)
    expect(state.agents.has(key)).toBe(false)

    const frames = await readFrames(started.url, (list) => list.some((frame) => frame.type === 'heartbeat.run.log'), {
      history: false,
      onOpen() {
        writeFileSync(join(runsDir, `${name}.meta.json`), JSON.stringify({
          lane: key, project: projectRoot, harness: 'opencode', model, startedBy,
        }))
        started.writeLog(name, `${toolLine('src/a.js')}\n`)
      },
    })
    expect(frames.map((frame) => frame.payload.agent?.key)).toEqual([key, key, undefined])
    const activities = frames.flatMap((frame) => pipeline.push(frame))
    expect(activities.map((activity) => activity.type)).toEqual(['run.queued', 'run.start', 'tool.start', 'tool.end'])
    for (const activity of activities) apply(state, activity)
    expect(state.agents.get(key)).toMatchObject({
      name: label, model, startedBy, status: 'working', runs: 1, runId: `run-${name}`,
    })
    expect(state.files.get('src/a.js').reads).toBe(1)
  })

  it('streams frames over SSE and replays missed frames after Last-Event-ID', async () => {
    const runs = tempDir()
    const name = 'opencode-Y1c-20261024-130000'
    const { url } = await laneBridge({ runsDir: runs })
    const sse = await openSse(url)
    cleanups.push(() => sse.close())
    const log = join(runs, `${name}.log`)

    writeFileSync(log, `${toolLine('docs/a.md', { id: 'call-1' })}\n`)
    const first = await sse.next((event) => event.event === 'frame' && frameOf(event).type === 'heartbeat.run.log')
    expect(frameOf(first).payload.chunk).toContain('docs/a.md')
    sse.close()

    appendFileSync(log, `${toolLine('docs/b.md', { id: 'call-2' })}\n`)
    appendFileSync(log, `${toolLine('docs/c.md', { id: 'call-3' })}\n`)

    const replayed = await openSse(url, { 'Last-Event-ID': first.id })
    cleanups.push(() => replayed.close())
    const second = await replayed.next((event) => event.event === 'frame')
    const third = await replayed.next((event) => event.event === 'frame')
    expect(seqOf(second.id)).toBeGreaterThan(seqOf(first.id))
    expect(frameOf(second).payload.chunk).toContain('docs/b.md')
    expect(frameOf(third).payload.chunk).toContain('docs/c.md')
  })

  it('sends the kept history to a late join that asks with history=1', async () => {
    const runs = tempDir()
    const name = 'opencode-Y1c-20261024-130100'
    writeRun(runs, name, [toolLine('docs/a.md', { id: 'call-1' }), toolLine('docs/b.js', { id: 'call-2' })])
    const { url } = await laneBridge({ runsDir: runs })

    const late = await openSse(url, {}, '?history=1')
    cleanups.push(() => late.close())
    const history = []
    for (;;) {
      const event = await late.next((item) => item.event === 'frame')
      history.push(event)
      if (frameOf(event).payload?.status === 'succeeded') break
    }
    const logs = history.filter((event) => frameOf(event).type === 'heartbeat.run.log')
    expect(logs).toHaveLength(2)
    expect(frameOf(logs[0]).payload.chunk).toContain('docs/a.md')
    expect(frameOf(logs[1]).payload.chunk).toContain('docs/b.js')
  })

  it('keeps a late lane starter in history and sends the run change notices', async () => {
    const runsDir = tempDir()
    const projectRoot = tempDir()
    const source = frameSource({ ...OPENCODE_SESSION, key: 'opencode-session' })
    let rememberLaneCommand
    const { url, writeLog } = await laneBridge({
      runsDir, projectRoot, lanesSource: { quietMs: 60000 },
      bridge: {
        sessionsSource: { readers: [(shared) => {
          rememberLaneCommand = shared.onLaneCommand
          return source.make(shared)
        }] },
      },
    })
    const startedBy = { harness: 'opencode', session: 'starter-session' }
    const sessionRun = { runId: 'session-run', session: startedBy.session }
    source.state.emit(sessionFrame('heartbeat.run.status', { ...sessionRun, status: 'running' }))
    source.state.emit(sessionFrame('heartbeat.run.status', { ...sessionRun, status: 'succeeded' }))
    const live = await openSse(url)
    cleanups.push(() => live.close())

    const at = Date.now()
    const name = 'opencode-project-20261127-120000'
    const runId = `run-${name}`
    writeFileSync(join(runsDir, `${name}.meta.json`), JSON.stringify({ project: projectRoot }))
    writeLog(name, '{}\n')
    const running = await live.next((event) => event.event === 'frame' && frameOf(event).payload.status === 'running')
    expect(frameOf(running).payload.runId).toBe(runId)

    rememberLaneCommand({ ...startedBy, lane: 'opencode', project: projectRoot, at })
    let event
    do {
      event = await live.next()
    } while (event.event !== 'frame' || seqOf(event.id) <= seqOf(running.id))
    const starter = frameOf(event)
    expect(starter).toMatchObject({ type: 'heartbeat.run.starter', payload: { runId, startedBy } })
    for (const topic of ['agents', 'issues', 'liveRuns', 'runs']) {
      expect(frameOf(await live.next())).toEqual({ topic })
    }
    live.close()

    const { body: family } = await getJson(`${url}/api/family`)
    expect(family.nodes.find(({ id }) => id === 'opencode')?.parent).toBe('session:opencode-session')

    for (let seq = 1; seq <= 510; seq += 1) source.state.emit(sessionLog('filler', seq, ''))
    const replayed = await readFrames(url, (frames) => frames.some((frame) => frame.payload.runId === 'filler' && frame.payload.seq === 510))
    const laneFrames = replayed.filter((frame) => frame.payload.runId === runId)
    expect(laneFrames.map(({ type }) => type)).toEqual(['heartbeat.run.queued', 'heartbeat.run.status', 'heartbeat.run.starter'])
    expect(laneFrames[2]).toEqual(starter)
  })

  it('sends no history to a client that does not ask', async () => {
    const runs = tempDir()
    const name = 'opencode-Y1c-20261024-130200'
    writeRun(runs, name, [toolLine('docs/a.md', { id: 'call-1' })])
    const { url } = await laneBridge({ runsDir: runs })
    await readFrames(url, (frames) => frames.some((frame) => frame.payload?.status === 'succeeded'))

    const late = await openSse(url)
    cleanups.push(() => late.close())
    await expect(late.next((event) => event.event === 'frame', 300)).rejects.toThrow('timed out waiting for SSE event')
  })

  it('resumes after Last-Event-ID on a reconnect and does not repeat the history', async () => {
    const runs = tempDir()
    const name = 'opencode-Y1c-20261024-130300'
    writeRun(runs, name, [toolLine('docs/a.md', { id: 'call-1' }), toolLine('docs/b.js', { id: 'call-2' })])
    const { url } = await laneBridge({ runsDir: runs })
    const history = []
    const stream = await openSse(url, {}, '?history=1')
    cleanups.push(() => stream.close())
    for (;;) {
      const event = await stream.next((item) => item.event === 'frame')
      history.push(event)
      if (frameOf(event).payload?.status === 'succeeded') break
    }
    const logs = history.filter((event) => frameOf(event).type === 'heartbeat.run.log')
    expect(logs.length).toBeGreaterThanOrEqual(2)

    const again = await openSse(url, { 'Last-Event-ID': logs[0].id }, '?history=1')
    cleanups.push(() => again.close())
    const first = await again.next((item) => item.event === 'reset' || item.event === 'frame')
    expect(first.event).toBe('frame')
    expect(first.id).toBe(logs[1].id)
    expect(frameOf(first)).toEqual(frameOf(logs[1]))
  })

  it('sends a reset, then the queued and running frames in order, and the run ends running', async () => {
    const { url, send } = await sourceBridge()
    const first = await openSse(url)
    cleanups.push(() => first.close())
    send(sessionFrame('heartbeat.run.queued', { runId: 'r1' }))
    const queued = await first.next((event) => event.event === 'frame' && frameOf(event).type === 'heartbeat.run.queued')
    send(sessionFrame('heartbeat.run.status', { runId: 'r1', status: 'running' }))
    const running = await first.next((event) => event.event === 'frame' && frameOf(event).payload?.status === 'running')
    first.close()

    const agents = [{ id: SESSION_AGENT.id, key: SESSION_AGENT.key, name: SESSION_AGENT.name, parser: 'claude' }]
    const pipeline = createPipeline({ agents, tree: { rootName: 'p', files: [], dirs: [] } })
    const state = createState({ files: [], dirs: [], created: [] }, agents)
    for (const event of [queued, running]) {
      for (const activity of pipeline.push(frameOf(event))) apply(state, activity)
    }
    expect(state.agents.get(SESSION_AGENT.key).status).toBe('working')

    const again = await openSse(url, { 'Last-Event-ID': 'ffffffffffffffff:1' })
    cleanups.push(() => again.close())
    const reset = await again.next((event) => event.event === 'reset' || event.event === 'frame')
    expect(reset.event).toBe('reset')
    const data = JSON.parse(reset.data)
    expect(data.start).toMatch(/^[0-9a-f]{16}$/)
    expect(data.start).not.toBe('ffffffffffffffff')
    pipeline.reset()
    resetRunState(state)

    const replayed = []
    for (;;) {
      let event
      try {
        event = await again.next((item) => item.event === 'frame', 300)
      } catch {
        break
      }
      replayed.push(frameOf(event))
      for (const activity of pipeline.push(frameOf(event))) apply(state, activity)
    }
    expect(replayed.map((frame) => frame.type)).toEqual(['heartbeat.run.queued', 'heartbeat.run.status'])
    expect(replayed[1].payload).toMatchObject({ runId: 'r1', status: 'running' })
    expect(state.agents.get(SESSION_AGENT.key).status).toBe('working')
  })

  it('resets a reconnect when the run finish fell out of the kept frames', async () => {
    const { url, send } = await sourceBridge()
    const first = await openSse(url)
    cleanups.push(() => first.close())
    send(sessionFrame('heartbeat.run.queued', { runId: 'r1' }))
    const queued = await first.next((event) => event.event === 'frame' && frameOf(event).type === 'heartbeat.run.queued')
    send(sessionFrame('heartbeat.run.status', { runId: 'r1', status: 'running' }))
    const running = await first.next((event) => event.event === 'frame' && frameOf(event).payload?.status === 'running')
    first.close()

    const agents = [{ id: SESSION_AGENT.id, key: SESSION_AGENT.key, name: SESSION_AGENT.name, parser: 'claude' }]
    const pipeline = createPipeline({ agents, tree: { rootName: 'p', files: [], dirs: [] } })
    const state = createState({ files: [], dirs: [], created: [] }, agents)
    for (const event of [queued, running]) {
      for (const activity of pipeline.push(frameOf(event))) apply(state, activity)
    }
    expect(state.agents.get(SESSION_AGENT.key).status).toBe('working')

    send(sessionFrame('heartbeat.run.status', { runId: 'r1', status: 'succeeded' }))
    for (let seq = 1; seq <= 510; seq += 1) send(sessionLog('filler', seq, ''))

    const again = await openSse(url, { 'Last-Event-ID': running.id })
    cleanups.push(() => again.close())
    const reset = await again.next((event) => event.event === 'reset' || event.event === 'frame')
    expect(reset.event).toBe('reset')
    pipeline.reset()
    resetRunState(state)
    expect(state.agents.get(SESSION_AGENT.key).status).toBe('idle')

    let replayed = 0
    for (let index = 0; index < 600; index += 1) {
      const event = await again.next((item) => item.event === 'frame')
      const frame = frameOf(event)
      replayed += 1
      for (const activity of pipeline.push(frame)) apply(state, activity)
      if (frame.payload?.runId === 'filler' && frame.payload?.seq === 510) break
    }
    expect(replayed).toBeGreaterThan(0)
    expect(state.agents.get(SESSION_AGENT.key).status).not.toBe('working')
  })

  it('leaves no timer behind after stop', async () => {
    let reads = 0
    const projectRoot = tempDir()
    const runs = tempDir()
    const { bridge } = await laneBridge({
      projectRoot,
      runsDir: runs,
      bridge: {
        readTree: async () => {
          reads += 1
          return { root: 'project', files: ['a.js'], created: [] }
        },
      },
    })
    await waitFor(() => reads > 0, { what: 'the first tree read' })
    await bridge.stop()
    await sleep(200)
    const count = reads
    await sleep(150)
    expect(reads).toBe(count)
  })
})

describe('masked keys', () => {
  it('masks a key before it reaches the stream, the history and a Last-Event-ID replay', async () => {
    const runs = tempDir()
    const name = 'opencode-Y1c-20261024-131000'
    const { url } = await laneBridge({ runsDir: runs })
    const health = () => getJson(`${url}/api/health`).then((answer) => answer.body)
    const before = await health()
    expect(before.masked.total).toBe(0)
    expect(Number.isNaN(Date.parse(before.masked.since))).toBe(false)

    const sse = await openSse(url)
    cleanups.push(() => sse.close())
    const log = join(runs, `${name}.log`)
    writeFileSync(log, `${toolLine('docs/notes.md', { id: 'call-1', output: `read with ${KEY}` })}\n`)

    const queued = await sse.next((event) => event.event === 'frame' && frameOf(event).type === 'heartbeat.run.queued')
    const live = await sse.next((event) => event.event === 'frame' && frameOf(event).type === 'heartbeat.run.log')
    const masked = frameOf(live)
    expect(masked.payload.chunk).toContain('[key]')
    expect(masked.payload.chunk).not.toContain(KEY)

    const agents = (await getJson(`${url}/api/agents`)).body
    const activities = buildActivities([masked], { agents, tree: { rootName: 'agent-sandbox', files: [], dirs: [] } })
    const start = activities.find((activity) => activity.type === 'tool.start')
    expect(start).toMatchObject({ tool: 'read' })
    expect(start.touches).toEqual([{ path: 'docs/notes.md', mode: 'read', kind: 'file' }])

    await waitFor(async () => (await health()).masked.total === 1, { what: 'the masked count' })
    expect((await health()).masked).toMatchObject({ total: 1 })

    const history = await openSse(url, {}, '?history=1')
    cleanups.push(() => history.close())
    const fromHistory = await history.next((event) => event.event === 'frame' && event.id === live.id)
    expect(fromHistory.data).toBe(live.data)

    const replay = await openSse(url, { 'Last-Event-ID': queued.id })
    cleanups.push(() => replay.close())
    const fromReplay = await replay.next((event) => event.event === 'frame' && event.id === live.id)
    expect(fromReplay.data).toBe(live.data)
  })

  it('masks a key in an error message and a run error', async () => {
    const { url, send } = await sourceBridge()
    const health = () => getJson(`${url}/api/health`).then((answer) => answer.body)
    const sse = await openSse(url)
    cleanups.push(() => sse.close())

    send(sessionFrame('heartbeat.run.event', { runId: 'r1', seq: 1, level: 'error', message: `failed ${KEY}` }))
    const messageEvent = frameOf(await sse.next((event) => event.event === 'frame' && frameOf(event).type === 'heartbeat.run.event'))
    expect(messageEvent.payload.message).toBe('failed [key]')

    send(sessionFrame('heartbeat.run.status', { runId: 'r1', status: 'failed', error: `boom ${KEY}` }))
    const statusEvent = frameOf(
      await sse.next(
        (event) => event.event === 'frame' && frameOf(event).type === 'heartbeat.run.status' && frameOf(event).payload.status === 'failed'
      )
    )
    expect(statusEvent.payload.error).toBe('boom [key]')

    await waitFor(async () => (await health()).masked.total === 2, { what: 'the masked count' })
    expect((await health()).masked.total).toBe(2)
  })

  it('masks a key that the source splits across two chunks on the stream and in the history', async () => {
    const { url, send } = await sourceBridge()
    const sse = await openSse(url)
    cleanups.push(() => sse.close())

    send(sessionLog('r1', 1, `reading ${KEY.slice(0, 12)}`))
    send(sessionLog('r1', 2, `${KEY.slice(12)} done\n`))
    const first = frameOf(await sse.next((event) => event.event === 'frame' && frameOf(event).type === 'heartbeat.run.log'))
    const second = frameOf(await sse.next((event) => event.event === 'frame' && frameOf(event).type === 'heartbeat.run.log'))
    expect(first.payload).toMatchObject({ seq: 1, chunk: 'reading [key]' })
    expect(second.payload).toMatchObject({ seq: 2, chunk: ' done\n' })
    await waitFor(async () => (await getJson(`${url}/api/health`)).body.masked.total === 1, { what: 'the masked count' })

    const history = await openSse(url, {}, '?history=1')
    cleanups.push(() => history.close())
    const seen = []
    for (const seq of [1, 2]) {
      const event = await history.next((item) => item.event === 'frame' && frameOf(item).payload?.seq === seq)
      seen.push(frameOf(event).payload.chunk)
    }
    expect(seen.join('')).toContain('[key]')
    expect(seen.join('')).not.toContain(KEY)
  })

  it('releases a held tail unchanged within a second when no chunk follows', async () => {
    const { url, send } = await sourceBridge()
    const sse = await openSse(url)
    cleanups.push(() => sse.close())

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      send(sessionLog('r1', 1, 'export sk-ab'))
      send(sessionFrame('heartbeat.run.status', { runId: 'r1', status: 'running' }))
      expect(vi.getTimerCount()).toBe(1)
      vi.advanceTimersByTime(999)
      expect(vi.getTimerCount()).toBe(1)
      vi.advanceTimersByTime(1)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
    const frames = await waitFor(() => {
      const found = sse.events.filter((event) => event.event === 'frame')
      return found.length >= 2 ? found.map(frameOf) : null
    }, { timeoutMs: 10000, what: 'the held tail and following frame' })
    const [held, after] = frames
    expect(held.type).toBe('heartbeat.run.log')
    expect(held.payload.chunk).toBe('export sk-ab')
    expect(after.type).toBe('heartbeat.run.status')
    expect(after.payload.status).toBe('running')
  })
})

function flaggedClaudeLine(id = 'call-1') {
  return JSON.stringify({
    type: 'assistant',
    'acpx.tool_call': true,
    message: {
      content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: 'docs/notes.md' } }],
    },
  })
}

const ZERO = { claude: 0, hermes: 0, opencode: 0, agy: 0 }
const OPENCODE_BROKEN = '{"type":"tool_use","part":{"id":"p13","tool":"shell","state":{"input":{"command":"cat docs/notes.md"'

describe('the unreadable counter', () => {
  const healthOf = (url) => getJson(`${url}/api/health`).then((answer) => answer.body)

  it('starts at zero with a since time and counts a broken OpenCode line split over two frames once', async () => {
    const { url, send } = await sourceBridge(OPENCODE_SESSION)
    const first = (await healthOf(url)).unparsed
    expect(first.total).toBe(0)
    expect(first.byParser).toEqual(ZERO)
    expect(Number.isNaN(Date.parse(first.since))).toBe(false)

    const half = Math.floor(OPENCODE_BROKEN.length / 2)
    send(sessionLog('r1', 1, OPENCODE_BROKEN.slice(0, half)))
    send(sessionLog('r1', 2, `${OPENCODE_BROKEN.slice(half)}\n`))

    await waitFor(async () => (await healthOf(url)).unparsed.total === 1, { what: 'the unreadable count' })
    expect((await healthOf(url)).unparsed).toMatchObject({ total: 1, byParser: { ...ZERO, opencode: 1 } })
  })

  it('counts a broken line that a lane frame carries once', async () => {
    const runs = tempDir()
    const { url } = await laneBridge({ runsDir: runs })
    writeRun(runs, 'claude-Y1c-20261024-132000', [flaggedClaudeLine()], { lane: 'claude' })
    await waitFor(async () => (await healthOf(url)).unparsed.total === 1, { what: 'the unreadable count' })
    expect((await healthOf(url)).unparsed).toMatchObject({ total: 1, byParser: { ...ZERO, claude: 1 } })
  })

  it('counts a well formed OpenCode line as nothing', async () => {
    const runs = tempDir()
    const { url } = await laneBridge({ runsDir: runs })
    writeRun(runs, 'opencode-Y1c-20261024-132100', [toolLine('docs/notes.md')])
    await readFrames(url, (frames) => frames.some((frame) => frame.payload?.status === 'succeeded'))
    expect((await healthOf(url)).unparsed).toMatchObject({ total: 0, byParser: ZERO })
  })

  it('counts a Hermes preparing line as nothing', async () => {
    const runs = tempDir()
    const { url } = await laneBridge({ runsDir: runs })
    writeRun(runs, 'hermes-Y1c-20261024-132200', ['  \u250a \ud83d\udcbb preparing terminal\u2026'], { lane: 'hermes' })
    writeRun(runs, 'claude-Y1c-20261024-132201', [flaggedClaudeLine()], { lane: 'claude' })
    await waitFor(async () => (await healthOf(url)).unparsed.total === 1, { what: 'the unreadable count' })
    expect((await healthOf(url)).unparsed.byParser).toMatchObject({ ...ZERO, hermes: 0, claude: 1 })
  })

  it('counts nothing for a lane that is not in the agent list', async () => {
    const runs = tempDir()
    const { url } = await laneBridge({ runsDir: runs, lanes: { opencode: { name: 'OpenCode', cli: { harness: 'opencode' }, worktree: 'C:\\work\\opencode' } } })
    writeRun(runs, 'hermes-Y1c-20261024-132300', [flaggedClaudeLine()], { lane: 'hermes' })
    await sleep(200)
    expect((await healthOf(url)).unparsed).toMatchObject({ total: 0, byParser: ZERO })
  })

  it('drops agents that left the roster from the parser index (S37)', async () => {
    let currentLanes = {
      opencode: { name: 'OpenCode', cli: { harness: 'opencode' }, worktree: 'C:\\work\\opencode' },
      claude: { name: 'Claude', cli: { harness: 'claude' }, worktree: 'C:\\work\\claude' },
    }
    const runs = tempDir()
    const { url } = await laneBridge({ runsDir: runs, lanes: () => currentLanes })
    await fetch(`${url}/api/agents`)

    currentLanes = {
      opencode: { name: 'OpenCode', cli: { harness: 'opencode' }, worktree: 'C:\\work\\opencode' },
    }
    await fetch(`${url}/api/agents`)

    writeRun(runs, 'claude-left-20261024-132300', [flaggedClaudeLine()], { lane: 'claude' })
    await sleep(200)
    expect((await healthOf(url)).unparsed.total).toBe(0)
  })

  it('counts nothing from a stderr frame', async () => {
    const { url, send } = await sourceBridge()
    send(sessionFrame('heartbeat.run.log', { runId: 'r1', seq: 1, stream: 'stderr', chunk: `${flaggedClaudeLine()}\n`, truncated: false }))
    send(sessionLog('r1', 2, `${flaggedClaudeLine('call-2')}\n`))
    await waitFor(async () => (await healthOf(url)).unparsed.total === 1, { what: 'the unreadable count' })
    expect((await healthOf(url)).unparsed).toMatchObject({ total: 1, byParser: { ...ZERO, claude: 1 } })
  })

  it('counts a broken tail when the run ends', async () => {
    const { url, send } = await sourceBridge(OPENCODE_SESSION)
    send(sessionLog('r1', 1, OPENCODE_BROKEN))
    send(sessionFrame('heartbeat.run.status', { runId: 'r1', status: 'succeeded' }))
    await waitFor(async () => (await healthOf(url)).unparsed.total === 1, { what: 'the unreadable count' })
    expect((await healthOf(url)).unparsed).toMatchObject({ total: 1, byParser: { ...ZERO, opencode: 1 } })
  })

  it('counts a line at the end of a lane log with no trailing newline', async () => {
    const runs = tempDir()
    const name = 'claude-Y1c-20261024-132400'
    writeRun(runs, name, [flaggedClaudeLine()], { lane: 'claude', newline: false })
    const { url } = await laneBridge({ runsDir: runs })
    await readFrames(url, (frames) => frames.some((frame) => frame.payload?.status === 'succeeded'))
    await waitFor(async () => (await healthOf(url)).unparsed.total === 1, { what: 'the unreadable count' })
    expect((await healthOf(url)).unparsed).toMatchObject({ total: 1, byParser: { ...ZERO, claude: 1 } })
  })
})

describe('eventResetNeeded', () => {
  const start = 'abc123'
  it('resets when every frame after the cursor was trimmed', () => {
    expect(eventResetNeeded([], `${start}:5`, start, 9)).toBe(true)
  })
  it('resets when the next kept frame skips ahead', () => {
    expect(eventResetNeeded([{ seq: 8 }, { seq: 9 }], `${start}:5`, start, 9)).toBe(true)
  })
  it('resets when a pinned start is consecutive but a later frame is missing', () => {
    const history = [{ seq: 2, pinned: true }, ...Array.from({ length: 6 }, (_, index) => ({ seq: 15 + index }))]
    expect(eventResetNeeded(history, `${start}:1`, start, 20)).toBe(true)
  })
  it('does not reset when the cursor is current or every frame after it was kept', () => {
    expect(eventResetNeeded([], `${start}:9`, start, 9)).toBe(false)
    expect(eventResetNeeded([{ seq: 6 }, { seq: 7 }], `${start}:5`, start, 7)).toBe(false)
    expect(eventResetNeeded([{ seq: 6 }, { seq: 7 }, { seq: 8 }], `${start}:5`, start, 8)).toBe(false)
  })
  it('resets for a cursor from another bridge', () => {
    expect(eventResetNeeded([{ seq: 1 }], 'other:1', start, 1)).toBe(true)
  })
})

function fakeSseClient({ drain = true } = {}) {
  const res = {
    writableLength: 0,
    ended: false,
    destroyed: false,
    writes: [],
    write(text) {
      res.writes.push(text)
      if (drain) res.writableLength = 0
      else res.writableLength += text.length
      return drain
    },
    end(text) {
      res.endText = text
      res.ended = true
    },
    destroy() {
      res.destroyed = true
    },
  }
  return res
}

function stalledServerResponse() {
  const socket = new Duplex({ read() {}, write() {} })
  const res = new ServerResponse({ method: 'GET', httpVersionMajor: 1, httpVersionMinor: 1, headers: {} })
  res.assignSocket(socket)
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
  res.flushHeaders()
  return { res, socket }
}

describe('the SSE pending limit', () => {
  it('destroys the stalled response and its socket at the drain deadline', () => {
    const dropped = []
    const writer = createSseWriter({ onDrop: (res) => dropped.push(res) })
    const { res, socket } = stalledServerResponse()
    const chunk = 'x'.repeat(1024 * 1024)

    vi.useFakeTimers()
    try {
      let writes = 0
      while (!writer.isDropped(res) && writes < 20) {
        writer.write(res, chunk)
        writes += 1
      }

      expect(writer.isDropped(res)).toBe(true)
      expect(dropped).toEqual([res])
      expect(res.writableEnded).toBe(true)
      vi.advanceTimersByTime(1999)
      expect(socket.destroyed).toBe(false)
      vi.advanceTimersByTime(1)
      expect(socket.destroyed).toBe(true)
    } finally {
      socket.destroy()
      vi.useRealTimers()
    }
  })

  it('cancels the destroy timer when a dropped response closes', () => {
    const writer = createSseWriter({ limit: 1 })
    const { res, socket } = stalledServerResponse()
    vi.useFakeTimers()
    try {
      writer.write(res, 'too large')
      expect(vi.getTimerCount()).toBe(1)
      res.emit('close')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      socket.destroy()
      vi.useRealTimers()
    }
  })

  it('destroys a response whose write returns false and never drains once its pending bytes pass the cap', () => {
    const dropped = []
    const writer = createSseWriter({ onDrop: (res) => dropped.push(res) })
    const stuck = fakeSseClient({ drain: false })
    const chunk = 'x'.repeat(1024 * 1024)
    const under = Math.floor(SSE_PENDING_LIMIT / chunk.length)

    for (let index = 0; index < under; index += 1) {
      expect(writer.write(stuck, chunk)).toBe(false)
      expect(stuck.destroyed).toBe(false)
    }
    expect(writer.write(stuck, chunk)).toBe(false)
    expect(stuck.ended).toBe(true)
    expect(dropped).toEqual([stuck])

    expect(writer.write(stuck, chunk)).toBe(false)
    expect(stuck.writes).toHaveLength(1)
  })

  it('drops a fresh client whose one write is larger than the cap', () => {
    const writer = createSseWriter()
    const fresh = fakeSseClient({ drain: false })
    writer.write(fresh, 'x'.repeat(SSE_PENDING_LIMIT + 1024))
    expect(fresh.ended).toBe(true)
  })

  it('does not drop a client that drains what it writes', () => {
    const writer = createSseWriter()
    const normal = fakeSseClient()

    for (let index = 0; index < 20; index += 1) {
      expect(writer.write(normal, 'x'.repeat(1024 * 1024))).toBe(true)
    }
    expect(normal.destroyed).toBe(false)
    expect(normal.writes).toHaveLength(20)
  })

  it('paces connect replay through drain and ends the response when queued bytes exceed the cap', () => {
    const writer = createSseWriter({ limit: 10 })
    const res = fakeSseClient({ drain: false })
    let drain
    res.on = (event, fn) => { if (event === 'drain') drain = fn }
    writer.write(res, '1234', { connect: true })
    writer.write(res, '5678', { connect: true })
    expect(res.writes).toEqual(['1234'])
    res.writableLength = 0
    drain()
    expect(res.writes).toEqual(['1234', '5678'])
    writer.write(res, 'abc', { connect: true })
    writer.write(res, 'defg', { connect: true })
    expect(res.ended).toBe(true)
    expect(res.endText).toBeUndefined()
  })

  it('keeps an open call when a dropped client resumes from its last frame', async () => {
    const { url, send } = await sourceBridge()
    let response
    const flushHeaders = ServerResponse.prototype.flushHeaders
    const spy = vi.spyOn(ServerResponse.prototype, 'flushHeaders').mockImplementation(function () {
      if (this.req.url === '/events?stalled=1') response = this
      return flushHeaders.call(this)
    })
    let first
    try {
      first = await openSse(url, {}, '?stalled=1')
    } finally {
      spy.mockRestore()
    }
    cleanups.push(() => first.close())
    const agents = [SESSION_AGENT]
    const tree = { rootName: 'project', files: ['src/a.js'], dirs: ['src'], created: [] }
    const pipeline = createPipeline({ agents, tree })
    const state = createState(tree, agents)
    const agent = state.agents.get(SESSION_AGENT.key)
    function receive(event) {
      if (event.event === 'reset') {
        pipeline.reset()
        resetRunState(state)
      } else if (event.event === 'frame') {
        for (const activity of pipeline.push(frameOf(event))) apply(state, activity)
      }
    }
    send(sessionFrame('heartbeat.run.status', { runId: 'resume', status: 'running' }))
    receive(await first.next((event) => event.event === 'frame'))
    const toolUse = { type: 'tool_use', id: 'read-a', name: 'Read', input: { file_path: 'src/a.js' } }
    send(sessionLog('resume', 1, JSON.stringify({ type: 'assistant', message: { content: [toolUse] } }) + '\n'))
    const openCall = await first.next((event) => event.event === 'frame')
    receive(openCall)
    expect(agent.openCalls.has('read-a')).toBe(true)

    Object.defineProperty(response, 'writableLength', { value: SSE_PENDING_LIMIT })
    send(sessionLog('resume', 2, '{}\n'))
    await waitFor(() => first.ended, { timeoutMs: 3000, what: 'the stalled stream to close' })
    for (const event of first.events) receive(event)
    const resumed = await openSse(url, { 'Last-Event-ID': openCall.id })
    cleanups.push(() => resumed.close())
    const tail = await resumed.next((event) => event.event === 'reset' || event.event === 'frame')
    expect(tail.event).toBe('frame')
    expect(frameOf(tail).payload.seq).toBe(2)
    receive(tail)
    expect(agent.openCalls.has('read-a')).toBe(true)

    const toolResult = { type: 'tool_result', tool_use_id: 'read-a' }
    send(sessionLog('resume', 3, JSON.stringify({ type: 'user', message: { content: [toolResult] } }) + '\n'))
    receive(await resumed.next((event) => event.event === 'frame'))
    expect(agent.openCalls.size).toBe(0)
  })

  it('keeps the normal queue cap while an oversized legacy tree drains', () => {
    const writer = createSseWriter({ limit: 10 })
    const res = fakeSseClient({ drain: false })
    let close
    res.once = (_, handler) => { close = handler }
    const largeTree = 't'.repeat(30)
    try {
      writer.write(res, largeTree, { allowLarge: true })
      expect(res.writes).toEqual([largeTree])
      res.writableLength = 4
      writer.write(res, '0123456789')
      expect(res.ended).toBe(false)
      writer.write(res, 'x')
      expect(res.ended).toBe(true)
      expect(res.writes).toEqual([largeTree])
    } finally {
      close?.()
    }
  })

  it('serves a folder snapshot over the SSE cap through the tree route and keeps streaming', async () => {
    const files = Array.from({ length: 40000 }, (_, i) => `src/${String(i).padStart(5, '0')}-${'é'.repeat(110)}.js`)
    const tree = { root: 'project', files, created: [] }
    expect(Buffer.byteLength(JSON.stringify(packTree(tree)))).toBeGreaterThan(SSE_PENDING_LIMIT)
    const { url, send } = await sourceBridge(SESSION_AGENT, { initialTree: tree, readTree: async () => tree })
    send(sessionLog('large-tree', 1, '{}\n'))
    const stringify = JSON.stringify
    const serializeTree = vi.fn()
    const spy = vi.spyOn(JSON, 'stringify').mockImplementation((value, ...args) => {
      if (value?.root === tree.root && value.full === true) serializeTree()
      return stringify(value, ...args)
    })
    let first, notice
    try {
      first = await openSse(url, {}, '?history=1&tree=folders&treeFetch=1&since=abcdef:30')
      cleanups.push(() => first.close())
      const event = await first.next(() => true, 2000)
      expect(event.event).toBe('tree-fetch')
      notice = JSON.parse(event.data)
      expect(serializeTree).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
    const { status, body } = await getJson(`${url}/api/tree?at=${notice.start}:${notice.version}`, { headers: { Accept: FOLDER_SHAPE_ACCEPT } })
    expect(status).toBe(200)
    expect(body).toMatchObject(notice)
    expect(readFileList(body).files).toEqual(files)
    const frame = await first.next((event) => event.event === 'frame', 2000)
    expect(first.ended).toBe(false)

    const resumed = await openSse(url, { 'Last-Event-ID': frame.id }, `?tree=folders&treeFetch=1&since=${body.start}:${body.version}`)
    cleanups.push(() => resumed.close())
    send(sessionLog('large-tree', 2, '{}\n'))
    const next = await resumed.next(() => true, 2000)
    expect(next.event).toBe('frame')
    expect(frameOf(next).payload.seq).toBe(2)
    expect(resumed.ended).toBe(false)
  })

  it('resolves missed basename reads across tree changes after the page hold fills', async () => {
    const agent = { ...SESSION_AGENT, parser: 'hermes' }
    const files = Array.from({ length: 40000 }, (_, i) => `src/${String(i).padStart(5, '0')}-${'\u00e9'.repeat(110)}.js`)
    const initialTree = { root: 'project', files: ['a/math.js', ...files], created: [] }
    expect(Buffer.byteLength(JSON.stringify(packTree(initialTree)))).toBeGreaterThan(SSE_PENDING_LIMIT)
    const { url, send, changeTree } = await changingTreeBridge(initialTree, agent)
    const watch = await openSse(url, {}, '?tree=folders')
    cleanups.push(() => watch.close())
    const pipeline = createPipeline({ agents: [agent], tree: { rootName: 'project', files: [], dirs: [], created: [] } })
    const loading = Promise.withResolvers()
    const release = Promise.withResolvers()
    const statuses = []
    const versions = []
    const reads = []
    const onReset = vi.fn()
    let done = false
    const link = openBridge({
      url, since: 0, EventSourceImpl: HttpEventSource, onReset,
      async fetchImpl(target, options) {
        loading.resolve()
        await release.promise
        return fetch(target, options)
      },
      onStatus: (status) => statuses.push(status),
      onTree(tree) {
        versions.push(tree.version)
        if (tree.full) pipeline.replace(tree.files)
        else pipeline.applyDelta(tree.files, tree.removed)
      },
      onFrame(frame) {
        for (const activity of pipeline.push(frame)) {
          if (activity.type === 'tool.start') reads.push(...activity.touches)
        }
        if (frame.type === 'test.done') done = true
      },
    })
    cleanups.push(() => {
      link.close()
      release.resolve()
    })
    await loading.promise
    send(sessionFrame('heartbeat.run.status', { runId: 'held', status: 'running' }))
    send(sessionFrame('test.filler', { text: 'x'.repeat(3 * 1024 * 1024) }))
    send(sessionFrame('test.filler', { text: 'x'.repeat(2 * 1024 * 1024) }))
    await waitFor(() => statuses.includes('reconnecting'), { what: 'the page to pause' })
    expect(versions).toEqual([])

    const read = '  \u250a \ud83d\udcd6 read      math.js  1.2s\n'
    send(sessionLog('held', 1, read))
    changeTree(['b/math.js', ...files])
    await watch.next((event) => event.event === 'tree')
    send(sessionLog('held', 2, read))
    changeTree(['c/math.js', ...files])
    await watch.next((event) => event.event === 'tree')
    send(sessionFrame('test.done', {}))
    release.resolve()
    await waitFor(() => done, { what: 'the resumed frames' })
    expect(onReset).not.toHaveBeenCalled()
    expect(reads).toEqual([
      { path: 'a/math.js', mode: 'read', kind: 'file' },
      { path: 'b/math.js', mode: 'read', kind: 'file' },
    ])
    expect(versions).toEqual([1, 2, 3])
  })

  it('shares one build and gzip across tabs asking for a retained tree version', async () => {
    const { url, changeTree } = await changingTreeBridge({ root: 'project', files: ['a/math.js'], created: [] })
    const page = await openSse(url, {}, '?tree=folders&since=0')
    cleanups.push(() => page.close())
    const initial = frameOf(await page.next())
    changeTree(['b/math.js'])
    const latest = frameOf(await page.next())
    expect(latest.version).toBe(initial.version + 1)
    const at = `${url}/api/tree?at=${initial.start}:${initial.version}`
    const options = { headers: { Accept: FOLDER_SHAPE_ACCEPT, 'Accept-Encoding': 'gzip' } }
    const stringify = JSON.stringify
    let builds = 0
    const serialize = vi.spyOn(JSON, 'stringify').mockImplementation((value, ...args) => {
      if (value?.shape === 'folders' && value?.start === initial.start && value.version === initial.version) builds += 1
      return stringify(value, ...args)
    })
    try {
      const tabs = await Promise.all([getJson(at, options), getJson(at, options)])
      tabs.push(await getJson(at, options))
      for (const { status, body } of tabs) {
        expect(status).toBe(200)
        expect(body.version).toBe(initial.version)
        expect(readFileList(body).files).toEqual(['a/math.js'])
      }
      expect(builds).toBe(1)
    } finally {
      serialize.mockRestore()
    }
  })

  it('keeps requested older tree answers within 16 MiB on a 200,000-path tree', async () => {
    const files = Array.from({ length: 199999 }, (_, i) => `src/component-${String(i).padStart(6, '0')}.generated.js`)
    const filesAt = (version) => [`marker-${version}.js`, ...files]
    const { url, changeTree } = await changingTreeBridge({ root: 'project', files: filesAt(1), created: [] })
    const watch = await openSse(url, {}, '?tree=folders&since=0')
    cleanups.push(() => watch.close())
    const { start } = frameOf(await watch.next())
    for (const version of [2, 3, 4, 5]) {
      changeTree(filesAt(version))
      expect(frameOf(await watch.next()).version).toBe(version)
    }
    watch.close()

    async function readAnswer(version, encoding) {
      const response = await fetch(`${url}/api/tree?at=${start}:${version}`, {
        headers: { Accept: FOLDER_SHAPE_ACCEPT, 'Accept-Encoding': encoding },
      })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.version).toBe(version)
      expect(body.files[0]).toEqual([0, `marker-${version}.js`])
      return Number(response.headers.get('content-length'))
    }

    const stringify = JSON.stringify
    let builds = 0
    const serialize = vi.spyOn(JSON, 'stringify').mockImplementation((value, ...args) => {
      if (value?.start === start && value?.rootPath) builds += 1
      return stringify(value, ...args)
    })
    try {
      const sizes = new Map()
      for (const version of [1, 2, 3, 4]) {
        const raw = await readAnswer(version, 'identity')
        const gzip = await readAnswer(version, 'gzip')
        sizes.set(version, raw + gzip)
      }
      const cap = 16 * 1024 * 1024
      expect([...sizes.values()].reduce((total, bytes) => total + bytes, 0)).toBeGreaterThan(cap)
      let retained = 0
      for (const [version, bytes] of [...sizes].reverse()) {
        const before = builds
        await readAnswer(version, 'gzip')
        if (before === builds) retained += bytes
      }
      expect(retained).toBeGreaterThan(0)
      expect(retained).toBeLessThanOrEqual(cap)
    } finally {
      serialize.mockRestore()
    }
  })

  it('resets a contiguous resume when a missed frame needs an expired tree', async () => {
    const { url, send, changeTree } = await changingTreeBridge({ root: 'project', files: ['a/math.js'], created: [] })
    const page = await openSse(url, {}, '?tree=folders&treeFetch=1&since=0')
    cleanups.push(() => page.close())
    const initial = JSON.parse((await page.next()).data)
    send(sessionFrame('test.cursor', {}))
    const cursor = await page.next((event) => event.event === 'frame')
    send(sessionFrame('test.missed', {}))
    const missed = await page.next((event) => event.event === 'frame')
    const options = { headers: { Accept: FOLDER_SHAPE_ACCEPT } }
    const at = `${url}/api/tree?at=${initial.start}:${initial.version}`
    for (const dir of ['b', 'c', 'd', 'e', 'f']) {
      changeTree([`${dir}/math.js`])
      await page.next((item) => item.event === 'tree', 2000)
      if (dir === 'e') {
        const latest = await getJson(`${url}/api/tree`, options)
        expect(readFileList(latest.body).files).toEqual(['e/math.js'])
        const snapshot = await getJson(at, options)
        expect(snapshot.status).toBe(200)
        expect(snapshot.body).toMatchObject({ version: initial.version, start: initial.start })
        expect(readFileList(snapshot.body).files).toEqual(['a/math.js'])
      }
    }
    expect((await getJson(at, options)).status).toBe(410)
    expect((await getJson(`${url}/api/tree?at=abcdef:${initial.version + 5}`, options)).status).toBe(410)
    const resumed = await openSse(url, { 'Last-Event-ID': cursor.id }, `?tree=folders&treeFetch=1&since=${initial.start}:${initial.version}`)
    cleanups.push(() => resumed.close())
    expect((await resumed.next()).event).toBe('reset')
    const snapshot = await resumed.next()
    expect(snapshot.event).toBe('tree')
    expect(frameOf(snapshot)).toMatchObject({ full: true, version: initial.version + 5 })
    expect(readFileList(frameOf(snapshot)).files).toEqual(['f/math.js'])
    expect((await resumed.next()).id).toBe(cursor.id)
    expect((await resumed.next()).id).toBe(missed.id)
  })

  it.each([
    { historyMiB: 2, pendingMiB: 0 },
    { historyMiB: 1, pendingMiB: 1 },
  ])('keeps a slow reconnect with a large tree, $historyMiB MiB of replay and $pendingMiB MiB queued', async ({ historyMiB, pendingMiB }) => {
    const mib = 1024 * 1024
    const files = Array.from({ length: 30000 }, (_, i) => `src/${String(i).padStart(5, '0')}-${'\u00e9'.repeat(115)}.js`)
    const tree = { root: 'project', files, created: [] }
    const size = Buffer.byteLength(JSON.stringify(packTree(tree)))
    expect(size + mib + 1024).toBeLessThan(SSE_PENDING_LIMIT)
    expect(size + (historyMiB + pendingMiB) * mib).toBeGreaterThan(SSE_PENDING_LIMIT)
    const { url, send } = await sourceBridge(SESSION_AGENT, { initialTree: tree, readTree: async () => tree })
    const first = await openSse(url)
    cleanups.push(() => first.close())
    send(sessionLog('slow-tree', 1, 'first\n'))
    const cursor = await first.next((item) => item.event === 'frame')
    const history = 'x'.repeat(historyMiB * mib) + '\n'
    send(sessionLog('slow-tree', 2, history))
    await first.next((item) => item.event === 'frame')
    first.close()
    const query = '?tree=folders&treeFetch=1&since=0'
    const flushHeaders = ServerResponse.prototype.flushHeaders
    const spy = vi.spyOn(ServerResponse.prototype, 'flushHeaders').mockImplementation(function () {
      flushHeaders.call(this)
      if (this.req.url !== `/events${query}`) return
      let bytes = pendingMiB * mib
      const write = this.write.bind(this)
      const pretendPending = () => Object.defineProperty(this, 'writableLength', { configurable: true, value: bytes })
      pretendPending()
      this.write = (chunk, ...args) => {
        delete this.writableLength
        try {
          return write(chunk, ...args)
        } finally {
          bytes += Buffer.byteLength(chunk)
          pretendPending()
        }
      }
      queueMicrotask(() => {
        delete this.writableLength
        delete this.write
      })
    })
    let resumed
    try {
      resumed = await openSse(url, { 'Last-Event-ID': cursor.id }, query)
      cleanups.push(() => resumed.close())
    } finally {
      spy.mockRestore()
    }
    const next = (what, predicate) => resumed.next(predicate, 2000).catch((error) => {
      throw new Error(`Waiting for ${what} on the reconnect.`, { cause: error })
    })
    expect((await next('the tree notice', () => true)).event).toBe('tree-fetch')
    const replayed = frameOf(await next('history', (item) => item.event === 'frame'))
    expect(replayed.payload.seq).toBe(2)
    expect(replayed.payload.chunk).toHaveLength(history.length)
    send(sessionLog('slow-tree', 3, 'live\n'))
    expect(frameOf(await next('live output', (item) => item.event === 'frame')).payload.seq).toBe(3)
    expect(resumed.ended).toBe(false)
  })

  it('sends an oversized full tree and subsequent frames to a page without tree-fetch support', async () => {
    const files = Array.from({ length: 40000 }, (_, i) => `src/${String(i).padStart(5, '0')}-${'\u00e9'.repeat(110)}.js`)
    const tree = { root: 'project', files, created: [] }
    expect(Buffer.byteLength(JSON.stringify(packTree(tree)))).toBeGreaterThan(SSE_PENDING_LIMIT)
    const { url, send } = await sourceBridge(SESSION_AGENT, { initialTree: tree, readTree: async () => tree })
    const page = await openSse(url, {}, '?tree=folders&since=0')
    cleanups.push(() => page.close())
    send(sessionLog('legacy-tree', 1, '{}\n'))
    const event = await page.next()
    expect(event.event).toBe('tree')
    const snapshot = readFileList(JSON.parse(event.data))
    expect(snapshot.full).toBe(true)
    expect(snapshot.files).toEqual(files)
    expect(frameOf(await page.next((entry) => entry.event === 'frame')).payload.seq).toBe(1)
    expect(page.ended).toBe(false)
  })

  it('keeps a legacy reconnect open across two oversized tree changes', async () => {
    const names = Array.from({ length: 40000 }, (_, i) => `${String(i).padStart(5, '0')}-${'\u00e9'.repeat(110)}.js`)
    const filesAt = (dir) => names.map((name) => `${dir}/${name}`)
    const tree = { root: 'project', files: filesAt('a'), created: [] }
    expect(Buffer.byteLength(JSON.stringify(packTree(tree)))).toBeGreaterThan(SSE_PENDING_LIMIT)
    const { url, send, changeTree } = await changingTreeBridge(tree)
    const watch = await openSse(url, {}, '?tree=folders&treeFetch=1&since=0')
    cleanups.push(() => watch.close())
    const { start, version } = frameOf(await watch.next((event) => event.event === 'tree-fetch'))
    const nextFrame = (stream) => stream.next((event) => event.event === 'frame', 2000)
    send(sessionFrame('test.cursor', {}))
    const cursor = await nextFrame(watch)
    const missed = []
    for (const dir of ['b', 'c']) {
      send(sessionFrame('test.missed', {}))
      missed.push(await nextFrame(watch))
      changeTree(filesAt(dir))
      await watch.next((event) => event.event === 'tree-fetch', 2000)
    }
    send(sessionFrame('test.missed', {}))
    missed.push(await nextFrame(watch))
    watch.close()

    const page = await openSse(url, { 'Last-Event-ID': cursor.id }, `?tree=folders&since=${start}:${version}`)
    cleanups.push(() => page.close())
    for (const frame of missed) expect((await nextFrame(page)).id).toBe(frame.id)
    const update = await page.next(() => true, 2000)
    expect(update.event).toBe('tree')
    expect(frameOf(update)).toMatchObject({ version: version + 2 })
    send(sessionFrame('test.live', {}))
    expect(frameOf(await nextFrame(page)).type).toBe('test.live')
    expect(page.events).toEqual([])
    expect(page.ended).toBe(false)
  })

  it.each(['resume', 'reset'])('sends the latest tree after a legacy %s without a tree cursor', async (mode) => {
    const { url, send, changeTree } = await changingTreeBridge({ root: 'project', files: ['old.js'], created: [] })
    const watch = await openSse(url, {}, '?tree=1&since=0')
    cleanups.push(() => watch.close())
    await watch.next()
    send(sessionFrame('test.cursor', {}))
    const cursor = await watch.next()
    changeTree(['latest.js'])
    await watch.next((event) => event.event === 'tree')
    send(sessionFrame('test.missed', {}))
    const missed = await watch.next((event) => event.event === 'frame')
    watch.close()

    const lastId = mode === 'resume' ? cursor.id : 'ffffffffffffffff:1'
    const page = await openSse(url, { 'Last-Event-ID': lastId }, '?tree=1')
    cleanups.push(() => page.close())
    if (mode === 'reset') {
      expect((await page.next()).event).toBe('reset')
      expect((await page.next()).id).toBe(cursor.id)
    }
    expect((await page.next()).id).toBe(missed.id)
    const tree = await page.next(() => true, 1000)
    expect(tree.event).toBe('tree')
    expect(frameOf(tree)).toMatchObject({ full: true, files: ['latest.js'] })
    send(sessionFrame('test.live', {}))
    expect(frameOf(await page.next()).type).toBe('test.live')
    expect(page.events).toEqual([])
  })

  it('replaces a legacy tree after a reset but skips it on a matching same-start resume', async () => {
    const first = await sourceBridge(SESSION_AGENT, { initialTree: { root: 'project', files: ['old.js'], created: [] } })
    const second = await sourceBridge(SESSION_AGENT, { initialTree: { root: 'project', files: ['new.js'], created: [] } })
    const oldPage = await openSse(first.url, {}, '?tree=1&since=0')
    const watch = await openSse(second.url, {}, '?tree=1&since=0')
    cleanups.push(() => oldPage.close(), () => watch.close())
    expect(frameOf(await oldPage.next())).toMatchObject({ version: 1, files: ['old.js'] })
    expect(frameOf(await watch.next())).toMatchObject({ version: 1, files: ['new.js'] })
    first.send(sessionFrame('test.old', {}))
    const oldCursor = await oldPage.next()
    second.send(sessionFrame('test.cursor', {}))
    const cursor = await watch.next()
    second.send(sessionFrame('test.missed', {}))
    const missed = await watch.next()

    const resumed = await openSse(second.url, { 'Last-Event-ID': cursor.id }, '?tree=1&since=1')
    cleanups.push(() => resumed.close())
    expect((await resumed.next()).id).toBe(missed.id)
    second.send(sessionFrame('test.live', {}))
    const live = await watch.next()
    expect((await resumed.next()).id).toBe(live.id)
    expect(resumed.events).toEqual([])

    const reset = await openSse(second.url, { 'Last-Event-ID': oldCursor.id }, '?tree=1&since=1')
    cleanups.push(() => reset.close())
    expect((await reset.next()).event).toBe('reset')
    expect((await reset.next()).id).toBe(cursor.id)
    expect((await reset.next()).id).toBe(missed.id)
    expect((await reset.next()).id).toBe(live.id)
    const tree = await reset.next(() => true, 1000)
    expect(tree.event).toBe('tree')
    expect(frameOf(tree)).toMatchObject({ full: true, version: 1, files: ['new.js'] })
    second.send(sessionFrame('test.after-reset', {}))
    expect(frameOf(await reset.next()).type).toBe('test.after-reset')
    expect(reset.events).toEqual([])
  })

  it('replaces a bare tree cursor on a tree-fetch reset from another bridge', async () => {
    const first = await sourceBridge(SESSION_AGENT, { initialTree: { root: 'project', files: ['old.js'], created: [] } })
    const second = await sourceBridge(SESSION_AGENT, { initialTree: { root: 'project', files: ['new.js'], created: [] } })
    const oldPage = await openSse(first.url, {}, '?tree=1&since=0')
    cleanups.push(() => oldPage.close())
    expect(frameOf(await oldPage.next())).toMatchObject({ version: 1, files: ['old.js'] })
    first.send(sessionFrame('test.old', {}))
    const cursor = await oldPage.next()
    const page = await openSse(second.url, { 'Last-Event-ID': cursor.id }, '?tree=1&treeFetch=1&since=1')
    cleanups.push(() => page.close())
    expect((await page.next()).event).toBe('reset')
    const tree = await page.next(() => true, 1000)
    expect(tree.event).toBe('tree')
    expect(frameOf(tree)).toMatchObject({ full: true, version: 1, files: ['new.js'] })
  })

  it('serializes and encodes each tree shape once across clients on the same version', async () => {
    const tree = { root: 'project', files: ['src/a.js'], created: [] }
    const { url } = await sourceBridge(SESSION_AGENT, { initialTree: tree, readTree: async () => tree })
    const stringify = JSON.stringify
    const write = ServerResponse.prototype.write
    const shapes = []
    const chunks = []
    const serialize = vi.spyOn(JSON, 'stringify').mockImplementation((value, ...args) => {
      if (value?.root === tree.root && value.full === true) shapes.push(value.shape ?? 'flat')
      return stringify(value, ...args)
    })
    const send = vi.spyOn(ServerResponse.prototype, 'write').mockImplementation(function (chunk, ...args) {
      const prefix = 'event: tree\n'
      const head = Buffer.isBuffer(chunk) ? chunk.toString('utf8', 0, prefix.length) : chunk.slice(0, prefix.length)
      if (head === prefix) chunks.push(chunk)
      return write.call(this, chunk, ...args)
    })
    try {
      for (const shape of ['folders', 'folders', '1', '1']) {
        const page = await openSse(url, {}, `?tree=${shape}&since=0`)
        cleanups.push(() => page.close())
        const event = await page.next()
        expect(event.event).toBe('tree')
        expect(readFileList(JSON.parse(event.data)).files).toEqual(tree.files)
      }
    } finally {
      send.mockRestore()
      serialize.mockRestore()
    }
    expect(shapes).toEqual(['folders', 'flat'])
    expect(chunks).toHaveLength(4)
    expect(Buffer.isBuffer(chunks[0])).toBe(true)
    expect(chunks[1]).toBe(chunks[0])
    expect(chunks[3]).toBe(chunks[2])
  })

  it('keeps sending frames to the other clients when one is dropped', () => {
    const clients = new Set()
    const writer = createSseWriter({
      onDrop: (res) => {
        clients.delete(res)
      },
    })
    const stuck = fakeSseClient({ drain: false })
    const first = fakeSseClient()
    const second = fakeSseClient()
    for (const client of [stuck, first, second]) clients.add(client)
    const frame = (seq) => `id: abc123:${seq}\nevent: frame\ndata: ${'x'.repeat(1024 * 1024)}\n\n`

    for (let seq = 1; seq <= 9; seq += 1) {
      for (const client of clients) writer.write(client, frame(seq))
    }

    expect(stuck.ended).toBe(true)
    expect(clients.has(stuck)).toBe(false)
    expect(first.destroyed).toBe(false)
    expect(first.writes).toHaveLength(9)
    expect(second.writes).toHaveLength(9)
  })

  it('keeps a client that drains the frames the bridge sends', async () => {
    const { url, send } = await sourceBridge()
    const sse = await openSse(url)
    cleanups.push(() => sse.close())
    const chunk = 'x'.repeat(1024 * 1024)
    const count = Math.ceil((SSE_PENDING_LIMIT + chunk.length) / chunk.length)

    for (let seq = 1; seq <= count; seq += 1) {
      send(sessionLog('big', seq, chunk))
      await sleep(20)
    }

    let last = null
    for (let seq = 1; seq <= count; seq += 1) {
      last = await sse.next((event) => event.event === 'frame' && frameOf(event).payload?.seq === seq)
    }
    expect(last).not.toBeNull()
    expect(frameOf(last).payload.chunk).toHaveLength(chunk.length)
  })

  it('sends every kept one-MiB frame to a late joiner that reads, and does not cut it', async () => {
    const { url, send } = await sourceBridge()
    const chunk = 'x'.repeat(1024 * 1024)
    for (let seq = 1; seq <= 12; seq += 1) send(sessionLog('late', seq, chunk))

    const late = await openSse(url, {}, '?history=1')
    cleanups.push(() => late.close())
    const seen = []
    for (let seq = 10; seq <= 12; seq += 1) {
      const event = await late.next((item) => item.event === 'frame' && frameOf(item).payload?.seq === seq, 15000)
      expect(frameOf(event).payload.chunk).toHaveLength(chunk.length)
      seen.push(frameOf(event).payload.seq)
    }
    expect(seen).toEqual([10, 11, 12])
    expect(late.ended).toBe(false)

    send(sessionLog('late', 13, 'small'))
    const live = await late.next((item) => item.event === 'frame' && frameOf(item).payload?.seq === 13)
    expect(frameOf(live).payload.chunk).toBe('small')
    expect(late.ended).toBe(false)
  })
})

describe('stopped Codex run flush', () => {
  it('ends open Codex calls with ok false when the run stops before a turn outcome', () => {
    const agent = { id: 'agent-codex', key: 'codex', name: 'Codex', adapterType: 'codex_local', parser: 'codex' }
    const tree = { rootName: 'project', files: ['src/a.js'], dirs: ['src'], created: [] }
    const makeFrames = (runId, status) => [
      {
        id: `${runId}:1`,
        type: 'heartbeat.run.status',
        createdAt: '2026-11-28T10:00:00.000Z',
        payload: { agentId: agent.id, runId, status: 'running' },
      },
      {
        id: `${runId}:2`,
        type: 'heartbeat.run.log',
        createdAt: '2026-11-28T10:00:01.000Z',
        payload: {
          agentId: agent.id,
          runId,
          seq: 1,
          stream: 'stdout',
          ts: '2026-11-28T10:00:01.000Z',
          chunk: [
            JSON.stringify({ type: 'turn.started' }),
            JSON.stringify({ type: 'item.started', item: { id: 'cmd-1', type: 'command_execution', command: 'cat src/a.js', status: 'in_progress' } }),
          ].join('\n') + '\n',
        },
      },
      {
        id: `${runId}:3`,
        type: 'heartbeat.run.status',
        createdAt: '2026-11-28T10:00:02.000Z',
        payload: { agentId: agent.id, runId, status, error: status === 'succeeded' ? null : 'stopped' },
      },
    ]

    for (const status of ['failed', 'cancelled', 'timed_out']) {
      const pipeline = createPipeline({ agents: [agent], tree })
      const state = createState(tree, [agent])
      const activities = makeFrames(`run-${status}`, status).flatMap((frame) => pipeline.push(frame))
      expect(activities.find((activity) => activity.type === 'tool.end'), status).toMatchObject({ id: 'cmd-1', ok: false })
      for (const activity of activities) apply(state, activity)
      expect(state.files.get('src/a.js').failed, status).toBe(true)
    }

    const okPipeline = createPipeline({ agents: [agent], tree })
    const okActivities = makeFrames('run-succeeded', 'succeeded').flatMap((frame) => okPipeline.push(frame))
    expect(okActivities.find((activity) => activity.type === 'tool.end')).toMatchObject({ id: 'cmd-1', ok: true })
  })
})

it('uses edited roster and descriptor parsers for new runs', () => {
  const tree = { rootName: 'demo', rootPath: '', files: ['src/a.js'], dirs: ['src'] }
  const old = { id: 'a', key: 'coder', name: 'Coder', parser: 'codex', harness: 'codex' }
  const updated = { ...old, parser: 'opencode', harness: 'opencode' }
  for (const viaDescriptor of [false, true]) {
    const pipeline = createPipeline({ agents: [old], tree })
    const frame = (id, runId, type, payload) => ({ id, type, createdAt: '2026-11-20T00:00:00Z', payload: { agentId: 'a', runId, ...payload } })
    pipeline.push(frame('one', 'r1', 'heartbeat.run.log', { stream: 'stdout', seq: 1, chunk: '{}\n' }))
    pipeline.push(frame('end', 'r1', 'heartbeat.run.status', { status: 'succeeded' }))
    if (!viaDescriptor) pipeline.addAgents([updated])
    pipeline.push(frame('start', 'r2', 'heartbeat.run.status', { status: 'running', ...(viaDescriptor ? { agent: updated } : {}) }))
    const out = pipeline.push(frame('log', 'r2', 'heartbeat.run.log', { stream: 'stdout', seq: 1, chunk: toolLine('src/a.js') + '\n' }))
    expect(out.some((item) => item.type === 'tool.start' && item.tool === 'read')).toBe(true)
  }
})

it('keeps a descriptor on the first retained frame of a finished run', () => {
  const agent = { id: 'a', key: 'coder', name: 'Coder', parser: 'codex', visible: true }
  const frame = (seq, payload) => ({ id: String(seq), type: 'heartbeat.run.log', createdAt: '2026-11-20T00:00:00Z', payload: { agentId: 'a', runId: 'r', stream: 'stdout', seq, chunk: JSON.stringify({ type: 'item.started', item: { id: String(seq), type: 'command_execution', command: 'ls' } }) + '\n', ...payload } })
  const history = Array.from({ length: 503 }, (_, i) => ({ runId: 'r', pinned: false, at: 1, data: JSON.stringify(frame(i, i === 0 ? { agent } : {})) }))
  trimHistory(history, 1)
  history.push({ runId: 'r', pinned: false, at: 1, data: JSON.stringify({ ...frame(503, {}), type: 'heartbeat.run.status', payload: { agentId: 'a', runId: 'r', status: 'succeeded' } }) })
  trimHistory(history, 1)
  expect(JSON.parse(history[0].data).payload.agent).toEqual(agent)
  expect(history[0].visibleLane).toBe('coder')
  const pipeline = createPipeline({ agents: [], tree: { rootName: 'project', files: [], dirs: [] } })
  expect(pipeline.push(JSON.parse(history[0].data))).toEqual(expect.arrayContaining([expect.objectContaining({ agent: 'coder', type: 'tool.start' })]))
})

it('caps history bytes even when all entries are pinned', () => {
  const data = JSON.stringify({ payload: { chunk: 'é'.repeat(512 * 1024) } })
  const history = Array.from({ length: 5 }, () => ({ pinned: true, data }))
  trimHistory(history, 1)
  expect(history.length).toBe(3)
  expect(history.reduce((sum, item) => sum + Buffer.byteLength(item.data), 0)).toBeLessThanOrEqual(4 * 1024 * 1024)
})

it('trims again when moving a descriptor pushes the history over the byte cap', () => {
  const agent = { id: 'a', key: 'coder', name: 'É'.repeat(30), parser: 'codex', visible: true }
  const start = JSON.stringify({ payload: { agentId: agent.id, agent } })
  const log = JSON.stringify({ payload: { agentId: agent.id } })
  const limit = 4 * 1024 * 1024
  const padding = 'x'.repeat(limit - Buffer.byteLength(log) - 1)
  const history = [
    { runId: 'r', data: start, bytes: Buffer.byteLength(start) },
    { runId: 'r', data: log, bytes: Buffer.byteLength(log), pinned: true },
    { data: padding, bytes: padding.length },
  ]
  const before = history.reduce((total, item) => total + item.bytes, 0)
  const after = trimHistory(history, 1, before)
  expect(history).toHaveLength(1)
  expect(JSON.parse(history[0].data).payload.agent).toEqual(agent)
  expect(history[0].visibleLane).toBe('coder')
  expect(after).toBe(Buffer.byteLength(history[0].data))
})

it('carries an unknown lane descriptor through parser flush', () => {
  const agent = { id: 'a', key: 'coder', name: 'Coder', parser: 'codex' }
  const tree = { rootName: 'project', files: [], dirs: [] }
  const pipeline = createPipeline({ agents: [], tree })
  const state = createState(tree, [])
  const chunk = JSON.stringify({ type: 'item.started', item: { id: 'call', type: 'command_execution', command: 'ls' } })
  expect(pipeline.push({ type: 'heartbeat.run.log', createdAt: '2026-11-20T00:00:00Z', payload: { agentId: 'a', agent, runId: 'r', stream: 'stdout', chunk } })).toEqual([])
  const activity = pipeline.flush().find((item) => item.type === 'tool.start')
  expect(activity.agentDescriptor).toEqual(agent)
  apply(state, activity)
  expect(state.agents.get('coder').calls.has('call')).toBe(true)
})

it('refreshes project session membership after a later reader tick', async () => {
  const projectRoot = tempDir()
  const runsDir = tempDir()
  let verified = false
  const agent = { ...OPENCODE_SESSION, key: 'opencode-session' }
  const reader = { agent, tick() {}, stop() {}, verifiedSessionIds: () => new Set(verified ? ['starter-session'] : []) }
  const { url, writeLog } = await laneBridge({ projectRoot, runsDir, lanesSource: { quietMs: 60000 }, bridge: { sessionsSource: { readers: [reader], pollMs: 20 } } })
  const name = 'opencode-project-20261127-120000'
  writeFileSync(join(runsDir, `${name}.meta.json`), JSON.stringify({ lane: 'opencode', project: projectRoot, harness: 'opencode', startedBy: { harness: 'opencode', session: 'starter-session' } }))
  writeLog(name, '{}\n')
  await waitFor(async () => (await getJson(`${url}/api/family`)).body.nodes.some((node) => node.id === 'opencode' && node.working))
  expect((await getJson(`${url}/api/family`)).body.nodes.find((node) => node.id === 'opencode').parent).toBe('orchestrator')
  verified = true
  const family = (await getJson(`${url}/api/family`)).body
  expect(family.nodes.find((node) => node.id === 'opencode').parent).toBe('session:opencode-session')
})

describe('delegation family notices', () => {
  const CLAUDE_SESSION = { id: 'claude-agent', key: 'claude-session', name: 'Claude session', adapterType: 'claude_local', parser: 'claude' }
  const clock = { t: Date.parse('2026-12-01T00:00:00Z') }
  const claudeLine = (item) => JSON.stringify(item) + '\n'
  const taskUse = (id) => claudeLine({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Task', input: { description: 'Read notes', subagent_type: 'Explore' } }] } })
  const taskEnd = (id) => claudeLine({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: '' }] } })
  const readUse = (id) => claudeLine({ type: 'assistant', parent_tool_use_id: null, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: 'a.js' } }] } })
  const frame = (type, payload) => ({ id: nextFrameId++, companyId: 'c', type, createdAt: new Date(clock.t).toISOString(), payload: { agentId: CLAUDE_SESSION.id, ...payload } })
  const log = (runId, seq, chunk) => frame('heartbeat.run.log', { runId, seq, stream: 'stdout', chunk })
  const isFamily = (event) => event.event === 'change' && frameOf(event).topic === 'family'
  const isFrame = (seq) => (event) => event.event === 'frame' && frameOf(event).payload.seq === seq

  async function delegationBridge() {
    const source = frameSource(CLAUDE_SESSION)
    const started = await laneBridge({ bridge: { now: () => clock.t, sessionsSource: { readers: [source.make], pollMs: 20 } } })
    const live = await openSse(started.url)
    cleanups.push(() => live.close())
    return { ...started, live, emit: source.state.emit }
  }

  it('notifies once when the delegation top changes and again when the window lapses', async () => {
    const timers = []
    const real = globalThis.setTimeout
    globalThis.setTimeout = (fn, ms, ...rest) => {
      const timer = real(fn, ms, ...rest)
      if (ms >= LANE_START_TOP_MS - 120000 && ms <= LANE_START_TOP_MS + 1) timers.push({ fn, ms })
      return timer
    }
    cleanups.push(() => { globalThis.setTimeout = real })
    const { live, emit } = await delegationBridge()
    emit(frame('heartbeat.run.status', { runId: 'r1', status: 'running' }))
    emit(log('r1', 1, taskUse('t1')))
    await live.next(isFamily)
    emit(log('r1', 2, readUse('x1')))
    await live.next(isFrame(2))
    expect(await live.next(isFamily, 150).catch(() => 'none')).toBe('none')
    expect(timers).toHaveLength(0)
    emit(log('r1', 3, taskEnd('t1')))
    await live.next(isFrame(3))
    expect(timers.at(-1)?.ms).toBe(LANE_START_TOP_MS + 1)
    clock.t += 60000
    emit(log('r1', 4, readUse('x2')))
    await live.next(isFrame(4))
    expect(timers.at(-1)?.ms).toBe(LANE_START_TOP_MS + 1 - 60000)
    clock.t += LANE_START_TOP_MS + 5000
    timers.at(-1).fn()
    await live.next(isFamily)
  })

  it('keeps tracking delegation after a run ends', async () => {
    const { live, emit } = await delegationBridge()
    emit(frame('heartbeat.run.status', { runId: 'r1', status: 'running' }))
    emit(log('r1', 1, taskUse('t1')))
    emit(log('r1', 2, taskEnd('t1')))
    emit(frame('heartbeat.run.status', { runId: 'r1', status: 'succeeded' }))
    clock.t += LANE_START_TOP_MS + 5000
    emit(frame('heartbeat.run.status', { runId: 'r2', status: 'running' }))
    await live.next(isFamily)
    emit(log('r2', 1, taskUse('t2')))
    await live.next(isFamily)
  })
})

it('keeps a descriptor when another agent frame comes first in a run', () => {
  const agent = { id: 'a', key: 'coder', name: 'Coder', parser: 'codex', visible: true }
  const frame = (seq, payload) => ({ id: String(seq), type: 'heartbeat.run.log', createdAt: '2026-11-20T00:00:00Z', payload: { agentId: 'a', runId: 'r', stream: 'stdout', seq, chunk: '{}\n', ...payload } })
  const history = Array.from({ length: 503 }, (_, i) => ({ runId: 'r', pinned: false, at: 1, data: JSON.stringify(frame(i, i === 0 ? { agent } : i === 3 ? { agentId: 'b' } : {})) }))
  trimHistory(history, 1)
  expect(JSON.parse(history[0].data).payload.agent).toBeUndefined()
  expect(JSON.parse(history[1].data).payload.agent).toEqual(agent)
})
