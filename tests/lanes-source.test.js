import { ownerPairing, pairOwner } from './helpers/owner.js'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBridge } from '../server/index.js'
import { activeLanesFileFor, ROOM_LANE_LINGER_MS, writeActiveLanes } from '../server/active-lanes.js'
import { createLanesSource, createRecordsCache, laneAgents, laneCommandsFromShell, mainCheckoutOf, readAllLanes, readLanes, runsFolder, subOrchestratorAgent } from '../server/lanes-source.js'
import { findCodexRollout } from '../server/codex-rollout.js'
import { gitPath } from '../server/programPath.js'
import { buildActivities, createPipeline } from '../src/model/pipeline.js'
import { makeTree } from '../src/model/paths.js'
import { apply, createState } from '../src/model/state.js'
import { readFrames, startLaneBridge, waitFor } from './helpers/bridge.js'
import { testGitEnv } from './helpers/gitEnv.js'
import { makeTempDir } from './helpers/tempRoot.js'

const fsSpy = vi.hoisted(() => ({ onRead: null }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: (...args) => {
      if (typeof fsSpy.onRead === 'function') fsSpy.onRead(args[0])
      return actual.readFileSync(...args)
    },
  }
})

vi.mock('../server/codex-rollout.js', async (importOriginal) => ({
  ...(await importOriginal()),
  findCodexRollout: vi.fn(() => 'rollout-missing.jsonl'),
}))

const realLanes =JSON.parse(readFileSync(new URL('../docs/agents/lanes.json', import.meta.url), 'utf8'))

const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn()
  }
})

function tempDir(prefix = 'mr-lanes-') {
  const dir = makeTempDir(prefix)
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

function lanesFor(worktrees) {
  const lanes = { ...realLanes, agy: { ...realLanes.agy, retired: false } }
  for (const [lane, worktree] of Object.entries(worktrees)) lanes[lane] = { ...realLanes[lane], worktree }
  return lanes
}

function toolLine(path, { at = Date.now(), id = 'call-1', tool = 'read' } = {}) {
  return JSON.stringify({
    type: 'tool_use',
    timestamp: at,
    part: { type: 'tool', id, tool, state: { status: 'completed', input: { path }, output: '' } },
  })
}

function startSource({ runs, projectRoot = '', lanes, quietMs = 60000, pollMs = 20, scanMs, repoRoot = projectRoot, now, isHidden }) {
  const frames = []
  const source = createLanesSource({
    folder: runs,
    projectRoot,
    repoRoot,
    lanes,
    quietMs,
    pollMs,
    isHidden,
    ...(scanMs ? { scanMs } : {}),
    ...(now ? { now } : {}),
    onFrame: (frame) => frames.push(frame),
  })
  cleanups.push(() => source.stop())
  source.start()
  return { source, frames }
}

function logFrames(frames) {
  return frames.filter((frame) => frame.type === 'heartbeat.run.log')
}

function endFrame(frames) {
  return frames.find(
    (frame) => frame.type === 'heartbeat.run.status' && ['succeeded', 'failed'].includes(frame.payload.status)
  )
}

function sleep(ms) {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms))
}

function git(cwd, args) {
  return execFileSync(gitPath(), ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
    env: testGitEnv(),
  }).trim()
}

describe('lane agents', () => {
  it('keeps current Claude assistant usage ahead of cumulative results', async () => {
    const runs = tempDir()
    const lanes = { claude: { name: 'Claude', cli: { harness: 'claude', model: 'alias' } } }
    const { source } = startSource({ runs, lanes })
    const log = join(runs, 'claude-P1-20261112-220000.log')
    const line = (item) => `${JSON.stringify(item)}\n`
    writeFileSync(log, line({ type: 'result', usage: { input_tokens: 200 } }))
    await waitFor(() => source.openRuns()[0]?.contextTokens === 200, { what: 'result fallback' })
    appendFileSync(log, line({ type: 'system', subtype: 'init', model: 'second' }) + line({ type: 'assistant', message: { usage: { input_tokens: 67491 } } }) + line({ type: 'result', usage: { input_tokens: 725456 }, modelUsage: { first: { contextWindow: 32000 }, second: { contextWindow: 1000000 } } }))
    source.tick()
    expect(source.openRuns()[0]).toMatchObject({ contextTokens: 67491, contextWindow: 1000000 })
    appendFileSync(log, line({ type: 'assistant', message: { usage: { input_tokens: 123 } } }))
    await waitFor(() => source.openRuns()[0]?.contextTokens === 123, { what: 'new assistant usage' })
  })

  it('reads a Claude result as context before any assistant line', async () => {
    const runs = tempDir()
    const lanes = { claude: { name: 'Claude', cli: { harness: 'claude' } } }
    const { source } = startSource({ runs, lanes })
    writeFileSync(join(runs, 'claude-P1-20261112-220000.log'), `${JSON.stringify({ type: 'result', usage: { input_tokens: 500 } })}
`)
    await waitFor(() => source.openRuns()[0]?.contextTokens === 500, { what: 'result before assistant' })
  })

  it('keeps result iteration usage ahead of later totals when no assistant usage exists', async () => {
    const runs = tempDir()
    const lanes = { claude: { name: 'Claude', cli: { harness: 'claude' } } }
    const { source } = startSource({ runs, lanes })
    const log = join(runs, 'claude-P1-20261112-220000.log')
    writeFileSync(log, `${JSON.stringify({ type: 'result', usage: { iterations: [{ input_tokens: 300 }] } })}\n${JSON.stringify({ type: 'result', usage: { input_tokens: 400 } })}\n`)
    await waitFor(() => source.openRuns().length === 1, { what: 'open run' })
    expect(source.openRuns()[0].contextTokens).toBe(300)
  })

  it('lists one agent per lane with a command line and leaves retired lanes out', () => {
    const agents = laneAgents(realLanes)
    expect(agents.map((agent) => agent.key)).toEqual(['orchestrator', 'opencode', 'opencode2', 'opencode3', 'opencode4', 'opencode5', 'opencode6', 'opencode7', 'agy', 'agy2', 'agy3', 'agyopus', 'claude', 'claude2', 'claude3', 'codex', 'native', 'native2', 'native3', 'native4', 'codex2', 'codex3'])
    expect(agents.filter((agent) => !agent.key.startsWith('agy') && !agent.key.startsWith('claude') && !agent.key.startsWith('codex') && !agent.key.startsWith('native') && agent.key !== 'orchestrator').every((agent) => agent.parser === 'opencode' && agent.adapterType === 'opencode_local')).toBe(true)
    expect(agents.find((agent) => agent.key === 'codex')).toMatchObject({ name: 'Codex', parser: 'codex', adapterType: 'codex_local' })
    expect(agents.find((agent) => agent.key === 'native')).toMatchObject({ name: 'MachineRoom native', adapterType: 'machineroom_local' })
    expect(agents.find((agent) => agent.key === 'opencode2').name).toBe('OpenCode 2')
    expect(agents.find((agent) => agent.key === 'claude')).toMatchObject({ name: 'Claude Code', parser: 'claude', adapterType: 'claude_local' })
    expect(agents.find((agent) => agent.key === 'orchestrator')).toMatchObject({ harness: 'claude', model: 'claude-opus-5-5' })
    expect(agents.find((agent) => agent.key === 'opencode')).toMatchObject({
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
    })
    expect(agents.some((agent) => agent.key === 'hermes')).toBe(false)
    expect(agents.find((agent) => agent.key === 'opencode6')).toMatchObject({ harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' })
    expect(agents.some((agent) => agent.key === 'opencode8' || agent.key === 'opencode10')).toBe(false)
    expect(agents.find((agent) => agent.key === 'agy3')).toMatchObject({ parser: 'agy', adapterType: 'process' })
  })

  it('names each agent its harness and model from a lane file', () => {
    const folder = tempDir('mr-lane-file-')
    writeFileSync(
      join(folder, 'lanes.json'),
      JSON.stringify({
        orchestrator: { name: 'Orchestrator', cli: { harness: 'claude', model: 'opus' } },
        opencode: { name: 'OpenCode', cli: { harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' } },
      })
    )

    const agents = laneAgents(readLanes(folder))
    expect(agents).toEqual([
      expect.objectContaining({ key: 'orchestrator', harness: 'claude', model: 'opus' }),
      expect.objectContaining({ key: 'opencode', harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' }),
    ])
  })

  it('carries the effort of each lane from its command line or its entry, for the model label', () => {
    const folder = tempDir('mr-lane-effort-')
    writeFileSync(
      join(folder, 'lanes.json'),
      JSON.stringify({
        codex3: { name: 'Codex 3', cli: { harness: 'codex', model: 'gpt-6.2-sol', effort: 'high' } },
        native: { name: 'Native', effort: 'xhigh', cli: { harness: 'machineroom', model: 'OpenRouter/deepseek/deepseek-v4.1-flash-1017' } },
        agy: { name: 'AGY', cli: { harness: 'agy', model: 'gemini-4-hydrogen-xhigh' } },
      })
    )
    const agents = laneAgents(readLanes(folder))
    expect(agents.find((agent) => agent.key === 'codex3')).toMatchObject({ model: 'gpt-6.2-sol', effort: 'high' })
    expect(agents.find((agent) => agent.key === 'native')).toMatchObject({ effort: 'xhigh' })
    expect(agents.find((agent) => agent.key === 'agy').effort).toBeUndefined()
  })

  it('lists AGY once its lane has a command line, with the process adapter', () => {
    expect(laneAgents({ ...realLanes, agy: { ...realLanes.agy, retired: false } }).find((agent) => agent.key === 'agy')).toMatchObject({
      id: 'agent-agy',
      key: 'agy',
      name: 'agy',
      adapterType: 'process',
      parser: 'agy',
    })
  })

  it('gives a sub orchestrator agent its harness and the model of its harness', () => {
    const lanes = {
      orchestrator: { name: 'Orchestrator', cli: { harness: 'claude', model: 'opus' } },
      opencode: { name: 'OpenCode', cli: { harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' } },
    }
    expect(subOrchestratorAgent({ id: 'frontend', name: 'Frontend', harness: 'claude' }, lanes)).toMatchObject({
      id: 'agent-sub-frontend',
      key: 'sub-frontend',
      harness: 'claude',
      model: 'opus',
      subOrchestrator: true,
    })
    expect(subOrchestratorAgent({ id: 'backend', name: 'Backend', harness: 'opencode' }, lanes)).toMatchObject({
      key: 'sub-backend',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
    })
    expect(subOrchestratorAgent({ id: 'ui', name: 'UI', harness: 'opencode', model: 'opencode-go/other' }, lanes)).toMatchObject({
      key: 'sub-ui',
      harness: 'opencode',
      model: 'opencode-go/other',
    })
  })
})

describe('the live lane source', () => {
  it('lists a sub orchestrator agent with its harness and model', () => {
    const runs = tempDir()
    const lanes = {
      orchestrator: { name: 'Orchestrator', cli: { harness: 'claude', model: 'opus' } },
      opencode: { name: 'OpenCode', cli: { harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' } },
    }
    const source = createLanesSource({
      folder: runs,
      lanes,
      subOrchestrators: () => [{ id: 'frontend', name: 'Frontend', harness: 'claude' }],
      quietMs: 60000,
      pollMs: 20,
    })
    cleanups.push(() => source.stop())
    expect(source.agents.find((agent) => agent.key === 'sub-frontend')).toMatchObject({
      harness: 'claude',
      model: 'opus',
      subOrchestrator: true,
    })
  })

  it('lists a lane with an open run on a project with no lane choice', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const projectRoot = join(base, 'MachineRoom')
    mkdirSync(projectRoot, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const bridge = createBridge({
      projectRoot,
      port: 0,
      env: {},
      lanesSource: { folder: runs, lanes, repoRoot: projectRoot, quietMs: 60000, pollMs: 20 },
    })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()

    const logPath = join(runs, 'opencode-S6a-20261024-120000.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\briefs\\recording.js`, { at: Date.now(), id: 'call-1' })}\n`)
    await readFrames(url, (list) => list.some((frame) => frame.payload?.status === 'running'))

    const agents = await fetch(`${url}/api/agents`).then((response) => response.json())
    expect(agents.map((agent) => agent.key)).toEqual(['orchestrator', 'opencode'])
  })

  it('sends a growing log to /events in order, under the lane key, and ends on its record', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const projectRoot = join(base, 'MachineRoom')
    mkdirSync(projectRoot, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const bridge = createBridge({
      projectRoot,
      port: 0,
      env: {},
      lanesSource: { folder: runs, lanes, repoRoot: projectRoot, quietMs: 60000, pollMs: 20 },
    })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()

    const logPath = join(runs, 'opencode-S6a-20261024-120000.log')
    const first = toolLine(`${worktree}\\src\\briefs\\recording.js`, { at: Date.now(), id: 'call-1' })
    const second = toolLine(`${worktree}\\src\\model\\pipeline.js`, { at: Date.now() + 1000, id: 'call-2' })
    writeFileSync(logPath, `${first}\n${second}\n`)
    appendFileSync(
      join(runs, 'runs.jsonl'),
      `${JSON.stringify({ lane: 'opencode', briefs: ['S6a'], log: logPath, exitCode: 0, killed: false })}\n`
    )

    const frames = await readFrames(url, (list) => Boolean(endFrame(list)))
    expect(frames.map((frame) => frame.type)).toEqual([
      'heartbeat.run.queued',
      'heartbeat.run.status',
      'heartbeat.run.log',
      'heartbeat.run.log',
      'heartbeat.run.status',
    ])
    expect(frames[1].payload.status).toBe('running')
    expect(frames[0].payload.agentId).toBe('agent-opencode')
    expect(frames.map((frame) => frame.payload.agent?.key)).toEqual(['opencode', 'opencode', undefined, undefined, undefined])
    expect(logFrames(frames).map((frame) => frame.payload.seq)).toEqual([1, 2])
    const chunks = logFrames(frames).map((frame) => JSON.parse(frame.payload.chunk).part.state.input.path.replace(/\\/g, '/'))
    expect(chunks).toEqual([
      `${projectRoot.replace(/\\/g, '/')}/src/briefs/recording.js`,
      `${projectRoot.replace(/\\/g, '/')}/src/model/pipeline.js`,
    ])
    expect(endFrame(frames).payload).toMatchObject({ status: 'succeeded', error: null })

    const agents = await fetch(`${url}/api/agents`).then((response) => response.json())
    expect(agents.map((agent) => agent.key)).toEqual(['orchestrator', 'opencode'])

    const tree = makeTree({ root: basename(projectRoot), files: [] })
    const activities = buildActivities(frames, { agents: laneAgents(lanes), tree })
    const starts = activities.filter((activity) => activity.type === 'tool.start')
    expect(starts.map((activity) => activity.agent)).toEqual(['opencode', 'opencode'])
    expect(starts.map((activity) => activity.touches)).toEqual([
      [{ path: 'src/briefs/recording.js', mode: 'read', kind: 'file' }],
      [{ path: 'src/model/pipeline.js', mode: 'read', kind: 'file' }],
    ])
  })

  it('keeps an ended lane for the linger window and then lets it go', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode3') })
    let clock = Date.now()
    const { source, frames } = startSource({ runs, lanes, now: () => clock })
    const logPath = join(runs, 'opencode-S6a-20261024-122500.log')
    writeFileSync(logPath, `${toolLine(`${join(base, 'MachineRoom-opencode3')}\\src\\a.js`)}\n`)

    await waitFor(() => logFrames(frames).length === 1, { what: 'the log line' })
    clock += 4000
    const end = clock
    appendFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode', log: logPath, exitCode: 0, killed: false })}\n`)
    await waitFor(() => endFrame(frames), { what: 'the run end' })

    expect(source.openRuns()).toEqual([])
    expect([...source.recentLanes(ROOM_LANE_LINGER_MS, end + ROOM_LANE_LINGER_MS - 1)]).toEqual(['opencode'])
    expect([...source.recentLanes(ROOM_LANE_LINGER_MS, end + ROOM_LANE_LINGER_MS + 1)]).toEqual([])
  })

  it.each(['hidden', 'expired'])('sends invisible starts when it adopts a %s lane log', (reason) => {
    const runs = tempDir()
    const log = join(runs, 'opencode-S6a-20261128-120000.log')
    const clock = Date.now()
    const finishedAt = new Date(reason === 'expired' ? clock - ROOM_LANE_LINGER_MS - 1 : clock).toISOString()
    writeFileSync(log, '{}\n')
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ log, finishedAt, exitCode: 0 })}\n`)
    const { frames } = startSource({
      runs, lanes: lanesFor({}), now: () => clock, isHidden: (key) => reason === 'hidden' && key === 'opencode',
    })
    expect(frames.slice(0, 2).map((frame) => frame.payload.agent?.visible)).toEqual([false, false])
  })

  it('shows a discovered lane from a worktree in the room repo and sends its frames', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const projectRoot = join(base, 'Game')
    const worktree = join(projectRoot, '.worktrees', 'claude2')
    const otherRepo = join(base, 'Elsewhere')
    for (const dir of [runs, projectRoot, otherRepo]) mkdirSync(dir)
    git(projectRoot, ['init'])
    git(projectRoot, ['commit', '--allow-empty', '-m', 'base'])
    git(projectRoot, ['worktree', 'add', '--detach', worktree])
    git(otherRepo, ['init'])

    const model = 'local/example-model'
    const name = 'claude2-project-20261126-010000'
    const log = join(runs, `${name}.log`)
    writeFileSync(join(runs, `${name}.meta.json`), JSON.stringify({ lane: 'claude2', project: worktree, harness: 'opencode', model }))
    writeFileSync(log, `${toolLine(join(worktree, 'src', 'a.js'))}\n`)
    const foreign = 'opencode2-project-20261126-010001'
    writeFileSync(join(runs, `${foreign}.meta.json`), JSON.stringify({ lane: 'opencode2', project: otherRepo, harness: 'opencode' }))
    writeFileSync(join(runs, `${foreign}.log`), `${toolLine(join(otherRepo, 'src', 'b.js'))}\n`)

    let clock = Date.now()
    const bridge = createBridge({
      projectRoot,
      runsFolder: runs,
      port: 0,
      env: {},
      lanesSource: { folder: runs, lanes: {}, now: () => clock },
    })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()
    const readAgents = () => fetch(`${url}/api/agents`).then((response) => response.json())
    const readRuns = () => fetch(`${url}/api/control/runs`).then((response) => response.json())

    expect(await readAgents()).toEqual([{
      id: 'agent-claude2', key: 'claude2', name: 'OpenCode (claude2)', adapterType: 'opencode_local',
      parser: 'opencode', harness: 'opencode', model, role: null, discovered: true,
    }])
    const live = await fetch(`${url}/api/control/live-runs`).then((response) => response.json())
    expect(live.runs).toMatchObject([{ runId: `run-${name}`, agentId: 'agent-claude2', status: 'running' }])
    const running = (await readRuns()).running
    expect(running).toMatchObject([{ lane: 'claude2', startedAt: new Date(clock).toISOString() }])
    const frames = await readFrames(url, (list) => logFrames(list).length > 0)
    expect(frames.every((frame) => frame.payload?.agentId === 'agent-claude2')).toBe(true)
    const [frame] = logFrames(frames)
    expect(JSON.parse(frame.payload.chunk).part.state.input.path.replace(/\\/g, '/')).toBe(
      `${projectRoot.replace(/\\/g, '/')}/src/a.js`
    )

    appendFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'claude2', log, project: worktree, startedAt: new Date(clock).toISOString(), exitCode: 0 })}\n`)
    await readFrames(url, (list) => Boolean(endFrame(list)))
    expect((await readRuns()).running).toEqual([])
    expect((await readRuns()).recent).toMatchObject([{ lane: 'claude2' }])
    expect(await readAgents()).toMatchObject([{ key: 'claude2', discovered: true }])
    clock += ROOM_LANE_LINGER_MS + 1
    expect(await readAgents()).toEqual([])
  })

  it('infers the harness for an older lane sidecar and keeps the configured agent for a known lane', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const projectRoot = join(base, 'Game')
    mkdirSync(runs)
    mkdirSync(projectRoot)
    const lanes = { claude: { name: 'Configured', cli: { harness: 'opencode', model: 'configured-model' } } }
    for (const lane of ['claude', 'claude2', 'orchestrator', 'sub-ghost', 'codex-session', 'bad.key']) {
      const file = join(runs, `${lane}-project-20261126-010000`)
      writeFileSync(`${file}.meta.json`, JSON.stringify({
        lane, project: projectRoot, model: 'sidecar-model', ...(lane === 'claude2' ? {} : { harness: 'claude' }),
      }))
      writeFileSync(`${file}.log`, `${toolLine('src/a.js')}\n`)
    }
    const { source, frames } = startSource({ runs, projectRoot, lanes })
    expect(source.agents).toMatchObject([
      { key: 'claude', name: 'Configured', harness: 'opencode', model: 'configured-model' },
      { key: 'claude2', name: 'Claude Code (claude2)', harness: 'claude', parser: 'claude', model: 'sidecar-model', discovered: true },
    ])
    expect(source.allAgents).toEqual(source.agents)
    expect(source.agents[0]).not.toHaveProperty('discovered')
    expect(new Set(frames.map((frame) => frame.payload.agentId))).toEqual(new Set(['agent-claude', 'agent-claude2']))
  })

  it('tails a fresh log that was already there when it started', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode3') })
    const logPath = join(runs, 'opencode-S6a-20261024-120500.log')
    const line = toolLine(`${join(base, 'MachineRoom-opencode3')}\\src\\a.js`)
    writeFileSync(logPath, `${line}\n`)

    const { frames } = startSource({ runs, lanes })
    await waitFor(() => logFrames(frames).length === 1, { what: 'the fresh log' })
    expect(logFrames(frames)[0].payload.chunk).toContain('src')
  })

  it('holds a partial last line until its newline', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode3') })
    const { frames, source } = startSource({ runs, lanes })
    const logPath = join(runs, 'opencode-S6a-20261024-121000.log')
    const first = toolLine(`${join(base, 'MachineRoom-opencode3')}\\src\\a.js`, { id: 'call-1' })
    const second = toolLine(`${join(base, 'MachineRoom-opencode3')}\\src\\b.js`, { id: 'call-2' })

    writeFileSync(logPath, `${first}\n${second}`)
    await waitFor(() => logFrames(frames).length === 1, { what: 'the first complete line' })
    for (let step = 0; step < 5; step += 1) source.tick()
    expect(logFrames(frames)).toHaveLength(1)

    appendFileSync(logPath, '\n')
    await waitFor(() => logFrames(frames).length === 2, { what: 'the held line' })
    expect(logFrames(frames)[1].payload.chunk).toBe(`${second}\n`)
  })

  it('ends a run when its record appears, with the record status', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode3') })
    const { frames } = startSource({ runs, lanes })
    const logPath = join(runs, 'opencode-S6a-20261024-122000.log')
    writeFileSync(logPath, `${toolLine(`${join(base, 'MachineRoom-opencode3')}\\src\\a.js`)}\n`)

    await waitFor(() => logFrames(frames).length === 1, { what: 'the log line' })
    appendFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode', log: logPath, exitCode: 1, killed: false })}\n`)
    const ended = await waitFor(() => endFrame(frames), { what: 'the failed end' })
    expect(ended.payload).toMatchObject({ status: 'failed', error: 'exit 1' })

    const unreadRuns = join(base, 'runs-plain')
    const unread = startSource({ runs: unreadRuns, lanes })
    const unreadLog = join(unreadRuns, 'opencode-S6a-20261024-123000.log')
    const plainError = 'Error: harness died unexpectedly\n    at init (cli.js:10:5)\n    at run (cli.js:20:1)'
    writeFileSync(unreadLog, `${plainError}\n`)
    appendFileSync(join(unreadRuns, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode', log: unreadLog, exitCode: 1, killed: false })}\n`)
    await waitFor(() => endFrame(unread.frames), { what: 'the failed plain run' })
    const event = unread.frames.find((frame) => frame.type === 'heartbeat.run.event')
    expect(event).toBeDefined()
    expect(event.payload).toMatchObject({ level: 'error', message: plainError })

    const otherRuns = join(base, 'runs-killed')
    const other = startSource({ runs: otherRuns, lanes })
    const otherLog = join(otherRuns, 'opencode2-S6b-20261024-122000.log')
    writeFileSync(otherLog, `${toolLine(`${join(base, 'MachineRoom-opencode3')}\\src\\b.js`)}\n`)
    await waitFor(() => logFrames(other.frames).length === 1, { what: 'the killed log line' })
    appendFileSync(join(otherRuns, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode2', log: otherLog, exitCode: 0, killed: true })}\n`)
    const killed = await waitFor(() => endFrame(other.frames), { what: 'the killed end' })
    expect(killed.payload).toMatchObject({ status: 'failed', error: 'killed' })
  })

  it('ends a log with no record after the quiet limit', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode3') })
    const { frames } = startSource({ runs, lanes, quietMs: 150 })
    const logPath = join(runs, 'opencode-S6a-20261024-123000.log')
    writeFileSync(logPath, `${toolLine(`${join(base, 'MachineRoom-opencode3')}\\src\\a.js`)}\n`)

    const ended = await waitFor(() => endFrame(frames), { what: 'the quiet end' })
    expect(ended.payload).toMatchObject({ status: 'failed', error: 'no record' })
  })

  it('leaves out a lane worktree run when the room is on another project', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode') })
    const { source, frames } = startSource({ runs, lanes, projectRoot: join(base, 'Other'), repoRoot: join(base, 'MachineRoom') })
    writeFileSync(join(runs, 'opencode-S6a-20261024-123000.log'), `${toolLine(`${join(base, 'MachineRoom-opencode')}\\src\\a.js`)}\n`)
    source.tick()
    expect(frames).toEqual([])
  })

  it('keeps two lanes apart with their own runId and seq', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const lanes = lanesFor({
      opencode: join(base, 'MachineRoom-opencode3'),
      opencode2: join(base, 'MachineRoom-opencode4'),
    })
    const { frames } = startSource({ runs, lanes })
    const one = join(runs, 'opencode-S6a-20261024-124000.log')
    const two = join(runs, 'opencode2-S6b-20261024-124000.log')
    writeFileSync(one, `${toolLine(`${join(base, 'MachineRoom-opencode3')}\\src\\one.js`, { id: 'one-1' })}\n${toolLine(`${join(base, 'MachineRoom-opencode3')}\\src\\one.js`, { id: 'one-2' })}\n`)
    writeFileSync(two, `${toolLine(`${join(base, 'MachineRoom-opencode4')}\\src\\two.js`, { id: 'two-1' })}\n${toolLine(`${join(base, 'MachineRoom-opencode4')}\\src\\two.js`, { id: 'two-2' })}\n`)
    appendFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode', log: one, exitCode: 0, killed: false })}\n`)
    appendFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode2', log: two, exitCode: 0, killed: false })}\n`)

    await waitFor(() => frames.filter((frame) => endFrame([frame])).length === 2, { what: 'both ends' })
    const logs = logFrames(frames)
    const oneFrames = logs.filter((frame) => frame.payload.agentId === 'agent-opencode')
    const twoFrames = logs.filter((frame) => frame.payload.agentId === 'agent-opencode2')
    expect(oneFrames.map((frame) => frame.payload.seq)).toEqual([1, 2])
    expect(twoFrames.map((frame) => frame.payload.seq)).toEqual([1, 2])
    expect(oneFrames[0].payload.runId).not.toBe(twoFrames[0].payload.runId)
  })

  it('lands a path inside the lane worktree on the room tree', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const projectRoot = join(base, 'MachineRoom')
    const worktree = join(base, 'MachineRoom-opencode3')
    mkdirSync(projectRoot, { recursive: true })
    const lanes = lanesFor({ opencode: worktree })
    const { frames } = startSource({ runs, projectRoot, lanes })
    const logPath = join(runs, 'opencode-S6a-20261024-125000.log')
    const backslash = toolLine(`${worktree}\\src\\briefs\\run.js`, { id: 'backslash' })
    const forward = toolLine(`${worktree.replace(/\\/g, '/')}/src/model/paths.js`, { id: 'forward' })
    writeFileSync(logPath, `${backslash}\n${forward}\n`)

    await waitFor(() => logFrames(frames).length === 2, { what: 'both path lines' })
    const agents = laneAgents(lanes).filter((agent) => agent.key === 'opencode')
    const tree = makeTree({ root: basename(projectRoot), files: [] })
    const activities = buildActivities(frames, { agents, tree })
    const starts = activities.filter((activity) => activity.type === 'tool.start')
    expect(starts.map((activity) => activity.touches)).toEqual([
      [{ path: 'src/briefs/run.js', mode: 'read', kind: 'file' }],
      [{ path: 'src/model/paths.js', mode: 'read', kind: 'file' }],
    ])
  })

  it('adds no lane agent when the option is off', async () => {
    const projectRoot = tempDir()
    const bridge = createBridge({
      projectRoot,
      port: 0,
      env: {},
    })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()

    const response = await fetch(`${url}/api/agents`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([])
  })
})

describe('the V5 audit fixes in the lane source', () => {
  it('adopts a log skipped at start for its age once the log grows (X3)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const logPath = join(runs, 'opencode-S6a-20261024-130000.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\old.js`, { id: 'old' })}\n`)
    const past = new Date(Date.now() - 120000)
    utimesSync(logPath, past, past)

    const { frames } = startSource({ runs, lanes })
    await sleep(150)
    expect(frames).toEqual([])

    appendFileSync(logPath, `${toolLine(`${worktree}\\src\\new.js`, { id: 'new' })}\n`)
    await waitFor(() => logFrames(frames).length === 2, { what: 'the log adopted after growth' })
    const paths = logFrames(frames).map((frame) =>
      JSON.parse(frame.payload.chunk).part.state.input.path.replace(/\\/g, '/')
    )
    expect(paths).toEqual([`${worktree.replace(/\\/g, '/')}/src/old.js`, `${worktree.replace(/\\/g, '/')}/src/new.js`])
  })

  it('checks a lagging log only when named or after the interval, and reopens when adopted (S37)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const logPath = join(runs, 'opencode-S6a-20261024-130000.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\old.js`, { id: 'old' })}\n`)
    const past = new Date(Date.now() - 120000)
    utimesSync(logPath, past, past)

    let currentTime = Date.now()
    const frames = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 120,
      pollMs: 20,
      laggingPollMs: 10000,
      now: () => currentTime,
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()
    await sleep(60)
    expect(frames).toEqual([])

    currentTime += 10000
    appendFileSync(logPath, `${toolLine(`${worktree}\\src\\new.js`, { id: 'new' })}\n`)
    source.tick()
    await waitFor(() => logFrames(frames).length === 2, { what: 'adopted after interval' })

    currentTime += 200
    source.tick()
    const ended = await waitFor(() => endFrame(frames), { what: 'the quiet end of adopted log' })
    expect(ended.payload).toMatchObject({ status: 'failed', error: 'no record' })

    appendFileSync(logPath, `${toolLine(`${worktree}\\src\\reopen.js`, { id: 'reopen' })}\n`)
    currentTime += 10
    source.tick()
    const reopened = await waitFor(
      () =>
        frames
          .filter((frame) => frame.type === 'heartbeat.run.status' && frame.payload.status === 'running')
          .slice(1)[0],
      { what: 'the reopened running status of adopted run' }
    )
    expect(reopened.payload.runId).toBe(ended.payload.runId)
  })

  it('reopens a run ended for quiet when its log grows again, with the same runId (X4)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const { frames } = startSource({ runs, lanes, quietMs: 120 })
    const logPath = join(runs, 'opencode-S6a-20261024-130500.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\one.js`, { id: 'one' })}\n`)

    const ended = await waitFor(() => endFrame(frames), { what: 'the quiet end' })
    expect(ended.payload).toMatchObject({ status: 'failed', error: 'no record' })

    const second = toolLine(`${worktree}\\src\\two.js`, { id: 'two' })
    const third = toolLine(`${worktree}\\src\\three.js`, { id: 'three' })
    appendFileSync(logPath, `${second}\n${third}\n`)
    const reopened = await waitFor(
      () =>
        frames
          .filter((frame) => frame.type === 'heartbeat.run.status' && frame.payload.status === 'running')
          .slice(1)[0],
      { what: 'the reopened running status' }
    )
    expect(reopened.payload.runId).toBe(ended.payload.runId)
    await waitFor(() => logFrames(frames).length === 3, { what: 'the later lines' })
    const logs = logFrames(frames)
    expect(logs.map((frame) => frame.payload.seq)).toEqual([1, 2, 3])
    expect(logs.map((frame) => frame.payload.agent?.key)).toEqual([undefined, 'opencode', undefined])
  })

  it('waits for the lane lock before a quiet end (X4)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    let shift = 0
    const { frames } = startSource({ runs, lanes, quietMs: 120, now: () => Date.now() + shift })
    writeFileSync(join(runs, 'opencode.lock'), String(process.pid))
    writeFileSync(join(runs, 'opencode-S6a-20261024-131000.log'), `${toolLine(`${worktree}\\src\\a.js`)}\n`)

    await sleep(400)
    expect(endFrame(frames)).toBeUndefined()

    rmSync(join(runs, 'opencode.lock'), { force: true })
    shift = 31000
    const ended = await waitFor(() => endFrame(frames), { what: 'the quiet end after the lock' })
    expect(ended.payload).toMatchObject({ status: 'failed', error: 'no record' })
  })

  it('emits the held last line before the run ends (X5)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const { frames } = startSource({ runs, lanes })
    const logPath = join(runs, 'opencode-S6a-20261024-131500.log')
    const first = toolLine(`${worktree}\\src\\a.js`, { id: 'first' })
    const second = toolLine(`${worktree}\\src\\b.js`, { id: 'second' })
    writeFileSync(logPath, `${first}\n${second}`)

    await waitFor(() => logFrames(frames).length === 1, { what: 'the first line' })
    appendFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ log: logPath, exitCode: 0, killed: false })}\n`)
    const ended = await waitFor(() => endFrame(frames), { what: 'the end' })
    expect(ended.payload.status).toBe('succeeded')
    const logs = logFrames(frames)
    expect(logs).toHaveLength(2)
    expect(logs[1].payload.chunk).toBe(`${second}\n`)
  })

  it('sends a log frame only for a line the reader marks read (X6)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const { frames } = startSource({ runs, lanes })
    const logPath = join(runs, 'opencode-S6a-20261024-132000.log')
    writeFileSync(logPath, `{"type":"text","part":{"text":"thinking"}}\n${toolLine(`${worktree}\\src\\a.js`)}\n`)

    await waitFor(() => logFrames(frames).length === 1, { what: 'the tool line' })
    await sleep(100)
    expect(logFrames(frames)).toHaveLength(1)
    expect(logFrames(frames)[0].payload.seq).toBe(1)
  })

  it('keeps an open run queued and running frames in the bridge history (X6)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const projectRoot = join(base, 'MachineRoom')
    mkdirSync(projectRoot, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const bridge = createBridge({
      projectRoot,
      port: 0,
      env: {},
      lanesSource: { folder: runs, lanes, repoRoot: projectRoot, quietMs: 60000, pollMs: 20 },
    })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()
    const lines = []
    for (let index = 0; index < 505; index += 1) {
      lines.push(toolLine(`${worktree}\\src\\f${index}.js`, { id: `call-${index}` }))
    }
    writeFileSync(join(runs, 'opencode-S6a-20261024-132500.log'), `${lines.join('\n')}\n`)

    await readFrames(
      url,
      (list) => list.some((frame) => frame.type === 'heartbeat.run.log' && frame.payload?.seq === lines.length),
      { timeoutMs: 20000 }
    )
    const frames = await readFrames(url, (list) => list.length >= 500, { timeoutMs: 20000 })
    expect(frames).toHaveLength(500)
    expect(frames[0].type).toBe('heartbeat.run.queued')
    expect(frames[1].type).toBe('heartbeat.run.status')
    expect(frames[1].payload).toMatchObject({ status: 'running' })
    const keptLogs = frames.filter((frame) => frame.type === 'heartbeat.run.log')
    expect(keptLogs).toHaveLength(498)
    expect(frames.slice(2)).toEqual(keptLogs)
    const firstKept = lines.length - keptLogs.length
    expect(keptLogs.map((frame) => frame.payload?.seq)).toEqual(
      Array.from({ length: keptLogs.length }, (_, index) => firstKept + index + 1)
    )
    expect(keptLogs.map((frame) => JSON.parse(frame.payload.chunk).part.id)).toEqual(
      Array.from({ length: keptLogs.length }, (_, index) => `call-${firstKept + index}`)
    )
  }, 40000)

  it('reads the run records again only after the file changed, and only the appended bytes (X13)', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const file = join(runs, 'runs.jsonl')
    const firstLog = join(runs, 'a.log')
    const secondLog = join(runs, 'b.log')
    writeFileSync(file, `${JSON.stringify({ log: firstLog, exitCode: 0 })}\n`)
    const cache = createRecordsCache(file)
    const first = cache.read()
    expect([...first.values()].map((record) => record.exitCode)).toEqual([0])
    expect(cache.reads).toBe(1)
    expect(cache.read()).toBe(first)
    expect(cache.reads).toBe(1)

    appendFileSync(file, `${JSON.stringify({ log: secondLog, exitCode: 1 })}\n`)
    const second = cache.read()
    expect(cache.reads).toBe(2)
    expect([...second.values()].map((record) => record.exitCode).sort((left, right) => left - right)).toEqual([0, 1])

    const thirdRecord = JSON.stringify({ log: firstLog, exitCode: 2 })
    appendFileSync(file, thirdRecord.slice(0, 10))
    const partial = cache.read()
    expect(cache.reads).toBe(3)
    expect(partial.size).toBe(2)
    appendFileSync(file, `${thirdRecord.slice(10)}\n`)
    const third = cache.read()
    expect(cache.reads).toBe(4)
    expect([...third.values()].map((record) => record.exitCode).sort((left, right) => left - right)).toEqual([1, 2])

    const before = statSync(file)
    writeFileSync(file, readFileSync(file, 'utf8').replace('"exitCode":2', '"exitCode":3'))
    utimesSync(file, before.atime, new Date(before.mtimeMs + 2000))
    const rewritten = cache.read()
    expect([...rewritten.values()].map((record) => record.exitCode).sort((left, right) => left - right)).toEqual([1, 3])

    appendFileSync(file, `${JSON.stringify({ log: join(runs, 'c.log'), exitCode: 4 })}\n`)
    const appended = cache.read()
    expect(appended.size).toBe(3)
    expect([...appended.values()].map((record) => record.exitCode).sort((left, right) => left - right)).toEqual([1, 3, 4])
  })

  it('drops a held partial line past 8 MB and reads on from the next newline (X14)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const { frames } = startSource({ runs, lanes })
    const logPath = join(runs, 'opencode-S6a-20261024-133000.log')
    writeFileSync(logPath, 'x'.repeat(8 * 1024 * 1024 + 2048))

    await sleep(200)
    expect(logFrames(frames)).toHaveLength(0)

    const line = toolLine(`${worktree}\\src\\a.js`)
    appendFileSync(logPath, `\n${line}\n`)
    await waitFor(() => logFrames(frames).length === 1, { what: 'the line after the huge one' })
    expect(logFrames(frames)[0].payload.chunk).toBe(`${line}\n`)
  })

  it('reads a tool line over 1 MB (S29)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const { frames } = startSource({ runs, lanes })
    const logPath = join(runs, 'opencode-S6a-20261024-133500.log')
    const line = toolLine(`${worktree}\\src\\a.js`)
    const parsed = JSON.parse(line)
    parsed.part.state.output = 'x'.repeat(1500000)
    const largeLine = JSON.stringify(parsed)
    writeFileSync(logPath, `${largeLine}\n`)
    await waitFor(() => logFrames(frames).length === 1, { what: 'the large line' })
    expect(logFrames(frames)[0].payload.chunk).toBe(`${largeLine}\n`)
  })

  it('shows a worktree run when the room root is the repository main checkout (X15)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'MachineRoom')
    mkdirSync(main, { recursive: true })
    git(main, ['init'])
    git(main, ['commit', '--allow-empty', '-m', 'base'])
    const worktree = join(base, 'MachineRoom-opencode3')
    git(main, ['worktree', 'add', '--detach', worktree])
    expect(resolve(mainCheckoutOf(worktree)).toLowerCase()).toBe(resolve(main).toLowerCase())

    const lanes = lanesFor({ opencode: worktree })
    const { frames } = startSource({ runs, projectRoot: main, repoRoot: worktree, lanes })
    writeFileSync(join(runs, 'opencode-S6a-20261024-133500.log'), `${toolLine(`${worktree}\\src\\a.js`)}\n`)
    await waitFor(() => logFrames(frames).length === 1, { what: 'the worktree run' })
    expect(JSON.parse(logFrames(frames)[0].payload.chunk).part.state.input.path.replace(/\\/g, '/')).toBe(
      `${main.replace(/\\/g, '/')}/src/a.js`
    )
  })

  it('shows a project run in another worktree of the room root repository, on the root paths (S9)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'Game')
    mkdirSync(main, { recursive: true })
    git(main, ['init'])
    git(main, ['commit', '--allow-empty', '-m', 'base'])
    const worktree = join(base, 'Game-opencode')
    git(main, ['worktree', 'add', '--detach', worktree])
    const other = join(base, 'Elsewhere')
    mkdirSync(other, { recursive: true })
    git(other, ['init'])

    const { frames } = startSource({ runs, projectRoot: main, repoRoot: join(base, 'MachineRoom'), scanMs: 50, lanes: lanesFor({ opencode: join(base, 'MachineRoom-opencode') }) })
    writeFileSync(join(runs, 'opencode-elsewhere-20261024-140000.meta.json'), JSON.stringify({ project: other }))
    writeFileSync(join(runs, 'opencode-elsewhere-20261024-140000.log'), `${toolLine(`${other}\\src\\b.js`)}\n`)
    writeFileSync(join(runs, 'opencode-queue-20261024-140001.meta.json'), JSON.stringify({ project: worktree }))
    writeFileSync(join(runs, 'opencode-queue-20261024-140001.log'), `${toolLine(`${worktree}\\src\\a.js`)}\n`)
    await waitFor(() => logFrames(frames).length === 1, { what: 'the worktree project run' })
    expect(JSON.parse(logFrames(frames)[0].payload.chunk).part.state.input.path.replace(/\\/g, '/')).toBe(
      `${main.replace(/\\/g, '/')}/src/a.js`
    )
    expect(frames.some((frame) => frame.payload?.runId === 'run-opencode-elsewhere-20261024-140000')).toBe(false)
  }, 60000)

  it('evicts old checkout results and looks them up again', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'project')
    mkdirSync(runs, { recursive: true })
    const projects = Array.from({ length: 1025 }, (_, index) => join(base, 'checkout-' + index))
    for (let index = 0; index < projects.length; index += 1) {
      const log = 'opencode-cap-' + String(index).padStart(4, '0') + '-20261024-140001'
      writeFileSync(join(runs, log + '.meta.json'), JSON.stringify({ project: projects[index] }))
      writeFileSync(join(runs, log + '.log'), '')
    }
    const calls = []
    const source = createLanesSource({
      folder: runs, projectRoot: main, repoRoot: main,
      lanes: lanesFor({ opencode: main }), scanMs: 20,
      mainCheckoutOf: (folder) => { calls.push(folder); return folder === main ? main : join(base, 'other') },
      watchFolder: () => ({ on() {}, close() {} }),
    })
    cleanups.push(() => source.stop())
    source.start()
    expect(calls.filter((folder) => folder === projects[0])).toHaveLength(1)
    const log = 'opencode-again-20261024-140002'
    writeFileSync(join(runs, log + '.meta.json'), JSON.stringify({ project: projects[0] }))
    writeFileSync(join(runs, log + '.log'), '')
    await waitFor(() => calls.filter((folder) => folder === projects[0]).length === 2, { what: 'evicted checkout recheck' })
    expect(calls.filter((folder) => folder === projects[0])).toHaveLength(2)
  }, 60000)

  it('retries a failed checkout lookup on the next scan', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'project')
    const worktree = join(base, 'worktree')
    mkdirSync(runs, { recursive: true })
    const log = 'opencode-retry-20261024-140001'
    writeFileSync(join(runs, `${log}.meta.json`), JSON.stringify({ project: worktree }))
    writeFileSync(join(runs, `${log}.log`), `${toolLine(`${worktree}/src/a.js`)}\n`)
    const frames = []
    let attempts = 0
    let shift = 0
    const source = createLanesSource({
      folder: runs, projectRoot: main, repoRoot: main,
      lanes: lanesFor({ opencode: worktree }), scanMs: 50,
      now: () => Date.now() + shift,
      mainCheckoutOf: (folder) => folder === worktree && ++attempts === 1 ? null : main,
      watchFolder: () => ({ on() {}, close() {} }),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()
    expect(logFrames(frames)).toHaveLength(0)
    shift = 61000
    await waitFor(() => logFrames(frames).length === 1, { what: 'the retried project run' })
    expect(attempts).toBe(2)
    expect(logFrames(frames)).toHaveLength(1)
  })

  it('answers false, not null, for a folder that is gone', () => {
    expect(mainCheckoutOf(join(tempDir(), 'gone'))).toBe(false)
  })

  it.each([
    { miss: 'a non-git folder', answer: false, retries: false },
    { miss: 'a timed-out check', answer: null, retries: true },
  ])('checks $miss again only as often as it should', async ({ answer, retries }) => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'project')
    const worktree = join(base, 'worktree')
    mkdirSync(runs, { recursive: true })
    const log = 'opencode-gone-20261024-140001'
    const metaPath = join(runs, `${log}.meta.json`)
    writeFileSync(metaPath, JSON.stringify({ project: worktree }))
    writeFileSync(join(runs, `${log}.log`), `${toolLine(`${worktree}/src/a.js`)}\n`)
    const frames = []
    let shift = 0
    let calls = 0
    let metaReads = 0
    fsSpy.onRead = (target) => {
      if (resolve(String(target)).toLowerCase() === resolve(metaPath).toLowerCase()) metaReads += 1
    }
    cleanups.push(() => { fsSpy.onRead = null })
    const source = createLanesSource({
      folder: runs, projectRoot: main, repoRoot: main,
      lanes: lanesFor({ opencode: worktree }), scanMs: 10, pollMs: 10,
      now: () => Date.now() + shift,
      mainCheckoutOf: (folder) => folder === worktree ? (calls += 1, answer) : main,
      watchFolder: () => ({ on() {}, close() {} }),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()
    await waitFor(() => calls >= 1, { what: 'the first check' })
    expect(metaReads).toBe(1)
    await new Promise((done) => setTimeout(done, 200))
    expect(calls).toBe(1)
    shift = 60001
    if (retries) {
      await waitFor(() => calls === 2, { what: 'the check a minute later' })
      expect(metaReads).toBeGreaterThan(1)
    } else {
      await new Promise((done) => setTimeout(done, 100))
      expect(calls).toBe(1)
      expect(metaReads).toBe(1)
      expect(frames).toHaveLength(0)
    }
  })

  it('forgets a waiting log that left the folder in a full scan (P795)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'project')
    const worktree = join(base, 'worktree')
    mkdirSync(runs, { recursive: true })
    const log = 'opencode-gone-20261024-140001'
    writeFileSync(join(runs, `${log}.meta.json`), JSON.stringify({ project: worktree }))
    writeFileSync(join(runs, `${log}.log`), `${toolLine(`${worktree}/src/a.js`)}\n`)
    let shift = 0
    let calls = 0
    let stamp = 1
    let gone = false
    const source = createLanesSource({
      folder: runs, projectRoot: main, repoRoot: main,
      lanes: lanesFor({ opencode: worktree }), scanMs: 10, pollMs: 10,
      now: () => Date.now() + shift,
      mainCheckoutOf: (folder) => folder === worktree ? (calls += 1, null) : main,
      statFolder: () => ({ mtimeMs: stamp }),
      listFolder: (dir) => gone ? [] : readdirSync(dir, { withFileTypes: true }),
      watchFolder: () => ({ on() {}, close() {} }),
    })
    cleanups.push(() => source.stop())
    source.start()
    await waitFor(() => calls >= 1, { what: 'the first check' })
    gone = true
    stamp += 1
    await sleep(100)
    shift = 61000
    await sleep(100)
    expect(calls).toBe(1)
  })

  it('looks up a codex rollout once per run (P795)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const lanes = lanesFor({ codex: join(base, 'MachineRoom-codex') })
    const { source } = startSource({ runs, lanes })
    writeFileSync(join(runs, 'codex-P1-20261024-150000.log'), `${JSON.stringify({ type: 'thread.started', thread_id: 'abc-123' })}\n`)
    await waitFor(() => (source.openRuns(), findCodexRollout.mock.calls.length >= 1), { what: 'the rollout lookup' })
    const before = findCodexRollout.mock.calls.length
    source.openRuns()
    source.openRuns()
    expect(findCodexRollout.mock.calls.length).toBe(before)
  })

  it('registers the lane parsers and agents when a lane is activated (X16)', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const projectRoot = join(base, 'MachineRoom')
    mkdirSync(projectRoot, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const bridge = createBridge({
      ...ownerPairing,
      projectRoot,
      port: 0,
      env: {},
      lanesSource: { folder: runs, lanes, repoRoot: projectRoot, quietMs: 60000, pollMs: 20 },
    })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()

    const beforeAgents = await fetch(`${url}/api/agents`).then((response) => response.json())
    expect(beforeAgents.some((agent) => agent.key === 'opencode')).toBe(false)

    await fetch(`${url}/api/lanes/active`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await pairOwner(url) },
      body: JSON.stringify({ lanes: ['opencode'], confirmed: true }),
    })

    const agents = await fetch(`${url}/api/agents`).then((response) => response.json())
    expect(agents.some((agent) => agent.key === 'opencode')).toBe(false)

    writeFileSync(join(runs, 'opencode-S6a-20261024-134000.log'), `${toolLine(`${worktree}\\src\\a.js`)}\n`)
    const frames = await readFrames(url, (list) => list.some((frame) => frame.type === 'heartbeat.run.log'))
    expect(frames).toHaveLength(3)
  })
})

describe('the lanes folder', () => {
  it('reads the room lanes by default and the fleet from the dir', () => {
    const lanes = readLanes()
    expect(Object.keys(lanes)).toEqual(['orchestrator'])

    const previous = process.env.MACHINEROOM_LANES_DIR
    try {
      process.env.MACHINEROOM_LANES_DIR = fileURLToPath(new URL('../docs/agents', import.meta.url))
      const fleet = readLanes()
      expect(Object.keys(fleet)).toContain('opencode')
      expect(Object.keys(fleet)).toContain('orchestrator')
    } finally {
      if (previous === undefined) delete process.env.MACHINEROOM_LANES_DIR
      else process.env.MACHINEROOM_LANES_DIR = previous
    }
  })

  it('lists only the orchestrator and the owner-made lanes without the dir', () => {
    const base = tempDir('mr-room-lanes-')
    const runs = join(base, 'runs')
    mkdirSync(join(base, 'docs', 'agents'), { recursive: true })
    mkdirSync(runs, { recursive: true })
    writeFileSync(
      join(base, 'docs', 'agents', 'lanes.json'),
      JSON.stringify({ orchestrator: { name: 'Orchestrator' }, opencode: { name: 'OpenCode', cli: { harness: 'opencode', bin: 'opencode', model: 'model' } } })
    )
    writeFileSync(
      join(runs, 'agents.json'),
      JSON.stringify({ agents: [{ key: 'opencode-1', name: 'Owner lane', harness: 'opencode', model: 'model' }] })
    )
    writeActiveLanes(activeLanesFileFor(base, runs), ['opencode-1'])

    const source = createLanesSource({ folder: runs, projectRoot: base, repoRoot: base, pollMs: 20 })
    cleanups.push(() => source.stop())
    expect(source.agents.map((agent) => agent.key)).toEqual(['orchestrator', 'opencode-1'])
  })
})

describe('the idle lane source', () => {
  function quietWatch(register) {
    return (_folder, callback) => {
      register(callback)
      return {
        on() {
          return this
        },
        close() {},
      }
    }
  }

  it('lists an unchanged runs folder only after the safety net, and relists after the folder changes', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const past = new Date(Date.now() - 10000)
    utimesSync(runs, past, past)
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    let lists = 0
    let current = 1_000_000
    let fire = null
    const frames = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 600000,
      pollMs: 20,
      scanMs: 2000,
      now: () => current,
      listFolder: (dir) => {
        lists += 1
        return readdirSync(dir, { withFileTypes: true })
      },
      watchFolder: quietWatch((callback) => {
        fire = callback
      }),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()
    expect(lists).toBe(1)

    for (let index = 0; index < 10; index += 1) {
      current += 2000
      source.tick()
    }
    fire(null, null)
    expect(lists).toBe(1)

    writeFileSync(join(runs, 'opencode-S6a-20261024-145500.log'), `${toolLine(`${worktree}\\src\\a.js`)}\n`)
    fire('change', null)
    expect(lists).toBe(2)
    expect(logFrames(frames)).toHaveLength(1)

    for (let index = 0; index < 29; index += 1) {
      current += 2000
      source.tick()
    }
    expect(lists).toBe(2)

    current += 2000
    source.tick()
    expect(lists).toBe(3)
  })

  it('shows a log made with no watcher event within the fallback', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const past = new Date(Date.now() - 10000)
    utimesSync(runs, past, past)
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    let current = 1_000_000
    const frames = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 600000,
      pollMs: 20,
      scanMs: 2000,
      now: () => current,
      watchFolder: quietWatch(() => {}),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()

    writeFileSync(join(runs, 'opencode-S6a-20261024-150000.log'), `${toolLine(`${worktree}\\src\\a.js`)}\n`)
    current += 1990
    source.tick()
    expect(logFrames(frames)).toHaveLength(0)

    current += 10
    source.tick()
    expect(logFrames(frames)).toHaveLength(1)
  })

  it('reads an open log new line on the next tick without listing again', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const past = new Date(Date.now() - 10000)
    utimesSync(runs, past, past)
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    let lists = 0
    let current = 1_000_000
    let fire = null
    const frames = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 600000,
      pollMs: 20,
      scanMs: 2000,
      now: () => current,
      listFolder: (dir) => {
        lists += 1
        return readdirSync(dir, { withFileTypes: true })
      },
      watchFolder: quietWatch((callback) => {
        fire = callback
      }),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()

    const logPath = join(runs, 'opencode-S6a-20261024-150500.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\a.js`, { id: 'first' })}\n`)
    current += 2000
    source.tick()
    expect(logFrames(frames)).toHaveLength(1)
    const listed = lists

    appendFileSync(logPath, `${toolLine(`${worktree}\\src\\b.js`, { id: 'second' })}\n`)
    fire('change', basename(logPath))
    current += 200
    source.tick()
    expect(logFrames(frames)).toHaveLength(2)
    expect(lists).toBe(listed)
  })

  it('makes no stat call on a quiet log at rest and checks it on the two second scan', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    let current = 1_000_000
    const stats = []
    const frames = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 100,
      pollMs: 20,
      scanMs: 2000,
      now: () => current,
      statFile: (path) => {
        stats.push(path)
        return statSync(path)
      },
      watchFolder: quietWatch(() => {}),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    writeFileSync(join(runs, 'opencode-S6a-20261024-160000.log'), `${toolLine(`${worktree}\\src\\a.js`)}\n`)
    source.start()

    current += 200
    source.tick()
    expect(endFrame(frames).payload).toMatchObject({ status: 'failed', error: 'no record' })
    expect(stats).toEqual([])

    for (let index = 0; index < 5; index += 1) {
      current += 200
      source.tick()
    }
    expect(stats).toEqual([])

    current += 800
    source.tick()
    expect(stats).toHaveLength(1)
  })

  it('reopens a quiet log that grew on the two second scan', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    let current = 1_000_000
    const frames = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 100,
      pollMs: 20,
      scanMs: 2000,
      now: () => current,
      watchFolder: quietWatch(() => {}),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    const logPath = join(runs, 'opencode-S6a-20261024-160500.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\one.js`, { id: 'one' })}\n`)
    source.start()

    current += 200
    source.tick()
    const ended = endFrame(frames)
    expect(ended.payload).toMatchObject({ status: 'failed', error: 'no record' })
    expect(logFrames(frames)).toHaveLength(1)

    appendFileSync(logPath, `${toolLine(`${worktree}\\src\\two.js`, { id: 'two' })}\n`)
    current += 200
    source.tick()
    const running = () =>
      frames.filter((frame) => frame.type === 'heartbeat.run.status' && frame.payload.status === 'running')
    expect(running()).toHaveLength(1)

    current += 1800
    source.tick()
    expect(running()).toHaveLength(2)
    expect(running()[1].payload.runId).toBe(ended.payload.runId)
    expect(logFrames(frames)).toHaveLength(2)
    expect(logFrames(frames)[1].payload.seq).toBe(2)
  })

  it('parses the lanes once across 100 ticks and again after the file changes', () => {
    const base = tempDir('mr-lanes-cache-')
    const runs = join(base, 'runs')
    mkdirSync(join(base, 'config'), { recursive: true })
    mkdirSync(runs, { recursive: true })
    const previousLanesDir = process.env.MACHINEROOM_LANES_DIR
    process.env.MACHINEROOM_LANES_DIR = join(base, 'config')
    cleanups.push(() => {
      if (previousLanesDir === undefined) delete process.env.MACHINEROOM_LANES_DIR
      else process.env.MACHINEROOM_LANES_DIR = previousLanesDir
    })
    const lanesFile = join(base, 'config', 'lanes.json')
    const lanesText = JSON.stringify({
      opencode: { name: 'OpenCode', cli: { harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' } },
    })
    writeFileSync(lanesFile, lanesText)
    writeActiveLanes(activeLanesFileFor(base, runs), ['opencode', 'opencode2'])
    let reads = 0
    let current = 1_000_000
    const source = createLanesSource({
      folder: runs,
      repoRoot: base,
      projectRoot: base,
      quietMs: 600000,
      pollMs: 20,
      now: () => current,
      readAllLanes: (options) => {
        reads += 1
        return readAllLanes(options)
      },
      watchFolder: quietWatch(() => {}),
    })
    cleanups.push(() => source.stop())
    source.start()

    for (let index = 0; index < 100; index += 1) {
      current += 5
      source.tick()
      source.agents
    }
    expect(reads).toBe(1)

    writeFileSync(
      lanesFile,
      JSON.stringify({
        opencode: { name: 'OpenCode', cli: { harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' } },
        opencode2: { name: 'OpenCode 2', cli: { harness: 'opencode', model: 'opencode-go/other' } },
      })
    )
    expect(source.agents.map((agent) => agent.key)).toContain('opencode2')
    expect(reads).toBe(2)
  })

  it('drops an old finished log from the watched set after an hour without growth and picks it up when it grows', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const logPath = join(runs, 'opencode-S6a-20261024-170000.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\old.js`, { id: 'old' })}\n`)
    let current = Date.now()
    const past = new Date(current - 120000)
    utimesSync(logPath, past, past)
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode', log: logPath, exitCode: 0, killed: false })}\n`)

    const stats = []
    const frames = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 600000,
      pollMs: 20,
      scanMs: 2000,
      laggingPollMs: 10000,
      now: () => current,
      statFile: (path) => {
        stats.push(path)
        return statSync(path)
      },
      watchFolder: quietWatch(() => {}),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()

    current += 10000
    source.tick()
    expect(stats).toEqual([logPath])
    expect(frames).toEqual([])

    current += 60 * 60 * 1000
    source.tick()
    stats.length = 0

    for (let index = 0; index < 5; index += 1) {
      current += 10000
      source.tick()
    }
    expect(stats).toEqual([])

    appendFileSync(logPath, `${toolLine(`${worktree}\\src\\new.js`, { id: 'new' })}\n`)
    current += 5000
    source.tick()
    expect(frames).toEqual([])

    current += 5000
    source.tick()
    expect(logFrames(frames)).toHaveLength(2)
    expect(endFrame(frames).payload).toMatchObject({ status: 'succeeded', error: null })
  })

  it('keeps an old startup log without a record in the watched set past an hour until a record arrives', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const logPath = join(runs, 'opencode-S6a-20261024-170500.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\old.js`, { id: 'old' })}\n`)
    let current = Date.now()
    const past = new Date(current - 2 * 60 * 60 * 1000)
    utimesSync(logPath, past, past)

    const stats = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 600000,
      pollMs: 20,
      scanMs: 2000,
      laggingPollMs: 10000,
      now: () => current,
      statFile: (path) => {
        stats.push(path)
        return statSync(path)
      },
      watchFolder: quietWatch(() => {}),
    })
    cleanups.push(() => source.stop())
    source.start()

    current += 10000
    source.tick()
    current += 10000
    source.tick()
    expect(stats).toEqual([logPath, logPath])

    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode', log: logPath, exitCode: 0, killed: false })}\n`)
    current += 10000
    source.tick()
    stats.length = 0

    for (let index = 0; index < 3; index += 1) {
      current += 10000
      source.tick()
    }
    expect(stats).toEqual([])
  })

  it('drops an hour-old finished log at startup and picks it up on the next folder-change list when it grows', () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const logPath = join(runs, 'opencode-S6a-20261024-171000.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\old.js`, { id: 'old' })}\n`)
    let current = Date.now()
    const oldLogTime = new Date(current - 2 * 60 * 60 * 1000)
    utimesSync(logPath, oldLogTime, oldLogTime)
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode', log: logPath, exitCode: 0, killed: false })}\n`)
    const oldFolderTime = new Date(current - 10000)
    utimesSync(runs, oldFolderTime, oldFolderTime)

    const stats = []
    const frames = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 600000,
      pollMs: 20,
      scanMs: 2000,
      laggingPollMs: 10000,
      now: () => current,
      statFile: (path) => {
        stats.push(path)
        return statSync(path)
      },
      watchFolder: quietWatch(() => {}),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()

    for (let index = 0; index < 3; index += 1) {
      current += 10000
      source.tick()
    }
    expect(stats).toEqual([])
    expect(frames).toEqual([])

    appendFileSync(logPath, `${toolLine(`${worktree}\\src\\reborn.js`, { id: 'reborn' })}\n`)
    writeFileSync(join(runs, 'note.tmp'), '')
    current += 2000
    source.tick()
    expect(logFrames(frames)).toHaveLength(2)
    expect(endFrame(frames).payload).toMatchObject({ status: 'succeeded', error: null })
  })
})

describe('the runs folder', () => {
  it('follows MACHINEROOM_RUNS the way run-lane writes it', async () => {
    const base = tempDir('mr-lanes-env-')
    const runs = join(base, 'named-runs')
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const previous = process.env.MACHINEROOM_RUNS
    const frames = []
    let source = null
    process.env.MACHINEROOM_RUNS = runs
    try {
      expect(runsFolder({ MACHINEROOM_RUNS: runs, TEMP: join(base, 'temp') })).toBe(resolve(runs))
      expect(runsFolder({ TEMP: join(base, 'temp') })).toBe(join(base, 'temp', 'machineroom-runs'))
      source = createLanesSource({
        lanes,
        repoRoot: base,
        quietMs: 60000,
        pollMs: 20,
        onFrame: (frame) => frames.push(frame),
      })
      cleanups.push(() => source.stop())
      source.start()
      writeFileSync(join(runs, 'opencode-S6a-20261028-120000.log'), `${toolLine(`${worktree}\\src\\a.js`)}\n`)
      await waitFor(() => logFrames(frames).length === 1, { what: 'the log in the named runs folder' })
    } finally {
      if (previous === undefined) delete process.env.MACHINEROOM_RUNS
      else process.env.MACHINEROOM_RUNS = previous
    }
    expect(frames[0].type).toBe('heartbeat.run.queued')
  })
})

describe('the lane source carries the session that started a run', () => {
  it.each(['--list', '--stats', '--outcomes', '--stop', '--dry-run'])('ignores a shell call with %s', (flag) => {
    expect(laneCommandsFromShell(`node scripts/run-lane.mjs codex P1 ${flag}`, resolve('.'))).toEqual([])
    expect(laneCommandsFromShell(`npm run run-lane -- ${flag} codex`, resolve('.'))).toEqual([])
  })

  it('reads shell invocations and skips text that only mentions the script', () => {
    const project = resolve('.')
    expect(laneCommandsFromShell('echo "node scripts/run-lane.mjs fake P1"; node "scripts/run-lane.mjs" codex P1 && npm run run-lane -- hermes --minutes 3 P2 P3', project))
      .toEqual([{ lane: 'codex', briefs: ['P1'], project }, { lane: 'hermes', briefs: ['P2', 'P3'], project }])
    expect(laneCommandsFromShell('node scripts/run-lane.mjs codex --project="../another project" --task "Run tests"', project))
      .toEqual([{ lane: 'codex', briefs: [], project: resolve(project, '../another project') }])
    expect(laneCommandsFromShell('node scripts/run-lane.mjs codex --project . --queue queue.txt --worktree', project))
      .toEqual([{ lane: 'codex', briefs: [], project: join(project, '.worktrees', 'codex') }])
  })

  it.each(['cd', 'pushd', 'Set-Location -LiteralPath'])('credits the folder named by %s before the launch', (change) => {
    const cwd = resolve('project-a')
    const project = resolve(cwd, '../project b')
    expect(laneCommandsFromShell(`${change} "../project b" && node ../tools/run-lane.mjs codex --project . --task "Read files"`, cwd))
      .toEqual([{ lane: 'codex', briefs: [], project }])
  })

  it('follows successive literal directory changes for worktree launches', () => {
    const cwd = resolve('project-a')
    expect(laneCommandsFromShell('cd ../project-b && Set-Location ./nested\nnpm run run-lane -- codex --project . --queue queue.txt --worktree', cwd))
      .toEqual([
        { lane: 'codex', briefs: [], project: resolve(cwd, '../project-b/nested/.worktrees/codex') },
        { lane: 'codex', briefs: [], project: resolve(cwd, '../project-b/.worktrees/codex') },
      ])
  })

  it.each(['', '$target', '%target%', '(Get-Location)', '"$target"', '~/project', '-', '"-"', 'work*'])('skips a launch after a directory change with %j', (folder) => {
    const cwd = resolve('project-a')
    expect(laneCommandsFromShell(`cd ${folder} && cd ./nested && node run-lane.mjs codex --project . --task "Read files"`, cwd))
      .toEqual([])
  })

  it('credits a directory change only when the next part runs after it succeeded', () => {
    const cwd = resolve('project-a')
    const launch = { lane: 'codex', briefs: ['P7'], project: resolve(cwd, 'dir') }
    expect(laneCommandsFromShell('cd missing; npm run run-lane -- codex P7', cwd)).toEqual([
      { ...launch, project: resolve(cwd, 'missing') },
      { ...launch, project: cwd },
    ])
    expect(laneCommandsFromShell('cd missing || npm run run-lane -- codex P7', cwd)).toEqual([])
    expect(laneCommandsFromShell('cd dir && npm run run-lane -- codex P7', cwd)).toEqual([launch])
    expect(laneCommandsFromShell('cd dir\r\nnpm run run-lane -- codex P7', cwd)).toEqual([launch, { ...launch, project: cwd }])
    expect(laneCommandsFromShell('cd missing\nnpm run run-lane -- codex P7', cwd)).toEqual([
      { ...launch, project: resolve(cwd, 'missing') },
      { ...launch, project: cwd },
    ])
    expect(laneCommandsFromShell('cd dir; npm run run-lane -- codex P7', cwd)).toEqual([launch, { ...launch, project: cwd }])
    expect(laneCommandsFromShell('cd .; npm run run-lane -- codex P7', cwd)).toEqual([{ ...launch, project: cwd }])
  })

  it('skips a launch after a pushd stack rotation', () => {
    expect(laneCommandsFromShell('pushd +1 && node run-lane.mjs codex P1', resolve('project-a'))).toEqual([])
  })

  it.each([
    { reason: 'the command is 90 seconds old', start: 90000 },
    { reason: 'the command names another lane', commandLane: 'hermes' },
    { reason: 'the run has an explicit starter', explicit: 'orchestrator' },
    { reason: 'the verified command expired before the file was read', observed: 60001 },
  ])('leaves the starter alone when $reason', async ({ start = 10000, commandLane = 'codex', explicit, observed = start }) => {
    const projectRoot = tempDir()
    const runsDir = tempDir()
    const at = Date.now()
    let time = at
    const now = () => time
    const bridge = await startLaneBridge({
      projectRoot, runsDir, lanes: { codex: realLanes.codex }, lanesSource: { now },
      bridge: {
        now,
        sessionsSource: {
          readers: [({ onLaneCommand }) => {
            let first = true
            return { tick: () => {
              if (!first) return
              first = false
              onLaneCommand?.({ harness: 'agy', session: 'session-a', lane: commandLane, at })
            } }
          }],
        },
      },
    })
    cleanups.push(() => bridge.stop())
    time = at + observed
    const name = 'codex-P1-20261126-120000'
    writeFileSync(join(runsDir, 'codex.lock'), JSON.stringify({ startedAt: new Date(at + start).toISOString(), log: `${name}.log` }))
    writeFileSync(join(runsDir, `${name}.meta.json`), JSON.stringify({ project: projectRoot, startedBy: explicit }))
    bridge.writeLog(name, '{}\n')
    const isStart = (frame) => frame.payload?.runId === `run-${name}` && frame.payload.status === 'running'
    const frames = await readFrames(bridge.url, (list) => list.some(isStart))
    expect(frames.find(isStart).payload.startedBy).toBe(explicit)
  })

  it.each(['before', 'during', 'after'])('discards refused and unmatched launches verified %s an explicit run', async (when) => {
    const runs = tempDir()
    const projectRoot = tempDir()
    const now = Date.now()
    const { source, frames } = startSource({ runs, projectRoot, lanes: { opencode: realLanes.opencode }, now: () => now })
    const explicit = { harness: 'hermes', session: 'explicit' }
    const command = { ...explicit, lane: 'opencode', briefs: ['P2'], at: now - 1000 }
    const remember = () => {
      source.rememberLaneCommand({ ...command, session: 'refused' })
      source.rememberLaneCommand({ ...command, session: 'other-brief', briefs: ['P3'] })
      source.rememberLaneCommand(command)
    }

    if (when === 'before') remember()
    const first = 'opencode-P2-20261126-120000'
    const log = join(runs, `${first}.log`)
    writeFileSync(join(runs, `${first}.meta.json`), JSON.stringify({ briefs: ['P2'], startedBy: explicit }))
    writeFileSync(log, '{}\n')
    await waitFor(() => source.openRuns()[0], { what: 'the explicit run' })
    if (when === 'during') remember()
    expect(source.starterFor('opencode')).toEqual(explicit)

    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ log, exitCode: 0 })}\n`)
    await waitFor(() => endFrame(frames), { what: 'the explicit run to end' })
    if (when === 'after') remember()
    for (const brief of ['P2', 'P3']) {
      const manual = `opencode-${brief}-20261126-120001`
      writeFileSync(join(runs, `${manual}.meta.json`), JSON.stringify({ briefs: [brief] }))
      writeFileSync(join(runs, `${manual}.log`), '{}\n')
      const next = await waitFor(() => source.openRuns().find((run) => run.name === manual), { what: 'the manual run' })
      expect(next.startedBy).toBeUndefined()
    }
  })

  it('drops a launch refused while the lane was busy so it does not claim a later manual run', async () => {
    const runs = tempDir()
    const projectRoot = tempDir()
    let time = Date.now()
    const { source, frames } = startSource({ runs, projectRoot, lanes: { opencode: realLanes.opencode }, now: () => time })
    const busy = 'opencode-P7-20261126-120000'
    const log = join(runs, `${busy}.log`)
    writeFileSync(join(runs, `${busy}.meta.json`), JSON.stringify({ briefs: ['P7'] }))
    writeFileSync(log, '{}\n')
    await waitFor(() => source.openRuns()[0], { what: 'the busy run' })
    time += 1000
    source.rememberLaneCommand({ harness: 'hermes', session: 'refused', lane: 'opencode', briefs: ['P7'], at: time })
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ log, exitCode: 0 })}\n`)
    await waitFor(() => endFrame(frames), { what: 'the busy run to end' })

    time += 1000
    const manual = 'opencode-P7-20261126-120002'
    writeFileSync(join(runs, `${manual}.meta.json`), JSON.stringify({ briefs: ['P7'] }))
    writeFileSync(join(runs, `${manual}.log`), '{}\n')
    const next = await waitFor(() => source.openRuns().find((run) => run.name === manual), { what: 'the manual run' })
    expect(next.startedBy).toBeUndefined()
  })

  it('keeps a shell launch after an earlier run went quiet so it claims the next run', async () => {
    const runs = tempDir()
    const projectRoot = tempDir()
    let time = Date.now()
    const { source, frames } = startSource({ runs, projectRoot, lanes: { opencode: realLanes.opencode }, quietMs: 50, now: () => time })
    const first = 'opencode-P7-20261126-120000'
    writeFileSync(join(runs, `${first}.meta.json`), JSON.stringify({ briefs: ['P7'] }))
    writeFileSync(join(runs, `${first}.log`), '{}\n')
    await waitFor(() => source.openRuns()[0], { what: 'the first run' })
    time += 100
    await waitFor(() => endFrame(frames), { what: 'the first run to go quiet' })

    time += 1000
    const startedBy = { harness: 'hermes', session: 'after-quiet' }
    source.rememberLaneCommand({ ...startedBy, lane: 'opencode', briefs: ['P8'], at: time })
    time += 500
    const second = 'opencode-P8-20261126-120002'
    writeFileSync(join(runs, `${second}.meta.json`), JSON.stringify({ briefs: ['P8'] }))
    writeFileSync(join(runs, `${second}.log`), '{}\n')
    const next = await waitFor(() => source.openRuns().find((run) => run.name === second), { what: 'the next run' })
    expect(next.startedBy).toEqual(startedBy)
  })

  it('emits, applies and saves a late starter for a run that went quiet', async () => {
    const runs = tempDir()
    const projectRoot = tempDir()
    const lanes = { opencode: realLanes.opencode }
    const startedBy = { harness: 'agy', session: 'session-a' }
    const at = Date.now()
    const { source, frames } = startSource({ runs, projectRoot, lanes, quietMs: 50 })
    const name = 'opencode-project-20261126-120000'
    const metaPath = join(runs, `${name}.meta.json`)
    writeFileSync(metaPath, JSON.stringify({ project: projectRoot }))
    writeFileSync(join(runs, `${name}.log`), `${toolLine('src/a.js')}\n`)
    await waitFor(() => endFrame(frames), { what: 'the run to go quiet' })

    const offset = frames.length
    source.rememberLaneCommand({ ...startedBy, lane: 'opencode', project: projectRoot, at: at - 1000 })
    const late = frames.slice(offset)
    expect(late.map(({ type }) => type)).toEqual(['heartbeat.run.starter'])
    expect(late[0].payload).toMatchObject({ runId: `run-${name}`, startedBy })
    expect(JSON.parse(readFileSync(metaPath, 'utf8'))).toEqual({ project: projectRoot, startedBy })

    const tree = makeTree({ root: basename(projectRoot), files: ['src/a.js'] })
    const pipeline = createPipeline({ agents: source.agents, tree })
    const state = createState(tree, source.agents)
    for (const frame of frames) for (const activity of pipeline.push(frame)) apply(state, activity)
    expect(state.agents.get('opencode')).toMatchObject({ runId: `run-${name}`, startedBy })
    expect(state.agents.get('opencode').endedAt).toBeGreaterThan(0)
  })

  it('parses a Codex log with the Codex reader after its lane was edited to OpenCode', async () => {
    const runs = tempDir()
    const projectRoot = tempDir()
    const { frames } = startSource({ runs, projectRoot, lanes: { codex: realLanes.opencode } })
    const name = 'codex-project-20261126-120000'
    writeFileSync(join(runs, `${name}.meta.json`), JSON.stringify({ project: projectRoot, lane: 'codex', harness: 'codex' }))
    writeFileSync(join(runs, `${name}.log`), '{"type":"item.completed","item":{"id":"one","type":"command_execution","command":"node -v","exit_code":0}}\n')
    const log = await waitFor(() => logFrames(frames)[0], { what: 'the Codex log line' })
    expect(log.payload.chunk).toContain('command_execution')
    expect(log.payload.agentId).toBe('agent-codex')
  })

  it('lets the browser parse a reopened Codex log with Codex after its lane was edited to OpenCode', async () => {
    const runs = tempDir()
    const projectRoot = tempDir()
    const { source, frames } = startSource({ runs, projectRoot, lanes: { codex: realLanes.opencode } })
    const name = 'codex-project-20261201-120000'
    writeFileSync(join(runs, `${name}.meta.json`), JSON.stringify({ project: projectRoot, lane: 'codex', harness: 'codex' }))
    writeFileSync(join(runs, `${name}.log`), '{"type":"item.completed","item":{"id":"one","type":"command_execution","command":"node -v","exit_code":0}}\n')
    await waitFor(() => logFrames(frames)[0], { what: 'the Codex log line' })
    const agent = source.agents.find(({ key }) => key === 'codex')
    expect(agent.parser).toBe('opencode')

    const tree = makeTree({ root: basename(projectRoot), files: ['src/a.js'] })
    const pipeline = createPipeline({ agents: source.agents, tree })
    const activities = frames.flatMap((frame) => pipeline.push(frame))
    expect(activities.find(({ type }) => type === 'tool.start')?.label).toContain('node -v')
    expect(agent.parser).toBe('opencode')
  })

  it('takes the newest matching command and drops older entries at the first start', async () => {
    const projectRoot = tempDir()
    const runsDir = tempDir()
    const at = Date.now()
    let time = at + 2000
    const now = () => time
    const commands = [
      { session: 'newest', at: at + 1000 },
      { session: 'future', at: at + 61001 },
      { session: 'older', at: at + 500 },
    ]
    const bridge = await startLaneBridge({
      projectRoot, runsDir, lanes: { codex: realLanes.codex }, lanesSource: { now },
      bridge: {
        now,
        sessionsSource: {
          readers: [({ onLaneCommand }) => ({ tick: () => {
            for (const command of commands.splice(0)) onLaneCommand?.({ ...command, harness: 'hermes', lane: 'codex' })
          } })],
        },
      },
    })
    cleanups.push(() => bridge.stop())
    time = at + 62000
    for (const [index, session] of ['newest', undefined, 'future'].entries()) {
      const name = `codex-P${index + 1}-20261126-120000`
      const startedAt = new Date(at + [60000, 60500, 62000][index]).toISOString()
      writeFileSync(join(runsDir, 'codex.lock'), JSON.stringify({ startedAt, log: `${name}.log` }))
      writeFileSync(join(runsDir, `${name}.meta.json`), JSON.stringify({ project: projectRoot }))
      bridge.writeLog(name, '{}\n')
      const isStart = (frame) => frame.payload?.runId === `run-${name}` && frame.payload.status === 'running'
      const frames = await readFrames(bridge.url, (list) => list.some(isStart))
      expect(frames.find(isStart).payload.startedBy).toEqual(session ? { harness: 'hermes', session } : undefined)
    }
  })

  it('applies a late starter after 10,001 logs without restarting the run or clearing open calls', async () => {
    const runs = tempDir()
    const projectRoot = tempDir()
    const time = Date.now()
    const lanes = { claude: realLanes.claude }
    const { source, frames } = startSource({ runs, projectRoot, lanes, now: () => time })
    const name = 'claude-project-20261126-120000'
    const startedBy = { harness: 'agy', session: 'session-a' }
    const line = {
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 'reading', name: 'Read', input: { file_path: 'src/a.js' } }] },
    }
    writeFileSync(join(runs, `${name}.meta.json`), JSON.stringify({ project: projectRoot }))
    writeFileSync(join(runs, `${name}.log`), `${JSON.stringify(line)}\n`)
    const log = await waitFor(() => logFrames(frames)[0], { what: 'the open tool call' })

    const tree = makeTree({ root: basename(projectRoot), files: ['src/a.js'] })
    const agents = source.agents
    const pipeline = createPipeline({ agents, tree })
    const state = createState(tree, agents)
    function push(frame) {
      const activities = pipeline.push(frame)
      for (const activity of activities) apply(state, activity)
      return activities.map(({ type }) => type)
    }
    frames.forEach(push)
    for (let seq = 2; seq <= 10001; seq += 1) {
      push({ ...log, id: seq, payload: { ...log.payload, seq, chunk: '' } })
    }
    const agent = state.agents.get('claude')
    expect(agent.openCalls.has('reading')).toBe(true)

    const offset = frames.length
    source.rememberLaneCommand({ ...startedBy, lane: 'claude', project: projectRoot, at: time - 1000 })
    const late = frames.slice(offset)
    const activities = late.flatMap(push)
    expect.soft(agent.runs).toBe(1)
    expect.soft(agent.openCalls.has('reading')).toBe(true)
    expect(late.map(({ type }) => type)).toEqual(['heartbeat.run.starter'])
    expect(activities).toEqual(['run.starter'])
    expect(agent.startedBy).toEqual(startedBy)
  })

  it('keeps a matched starter on an open run and through the recent window', async () => {
    const runs = tempDir()
    const projectRoot = tempDir()
    const lanes = { opencode: realLanes.opencode }
    const startedBy = { harness: 'agy', session: 'session-a' }
    let time = Date.now()
    const { source, frames } = startSource({ runs, projectRoot, lanes, now: () => time })
    source.rememberLaneCommand({ ...startedBy, lane: 'opencode', project: projectRoot, at: time - 1000 })
    const name = 'opencode-P1-20261126-120000'
    const log = join(runs, `${name}.log`)
    writeFileSync(join(runs, `${name}.meta.json`), JSON.stringify({ project: projectRoot }))
    writeFileSync(log, `${toolLine('src/a.js')}\n`)
    await waitFor(() => source.openRuns().length === 1, { what: 'the open run' })
    expect(source.openRuns()[0].startedBy).toEqual(startedBy)
    expect(source.starterFor('opencode')).toEqual(startedBy)

    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ log, exitCode: 0 })}\n`)
    await waitFor(() => endFrame(frames), { what: 'the run end' })
    expect(source.openRuns()).toHaveLength(0)
    expect(endFrame(frames).payload.startedBy).toEqual(startedBy)
    expect(source.starterFor('opencode')).toEqual(startedBy)
    time += ROOM_LANE_LINGER_MS + 1
    expect(source.starterFor('opencode')).toBeNull()
  })

  describe.each(['claimed by a live run', 'queued before any run'])('a two folder launch %s', (order) => {
    it.each([false, true])('gives the sibling folder no starter (explicit starter: %s)', async (hasExplicitStarter) => {
      const runs = tempDir()
      const folderA = tempDir()
      git(folderA, ['init'])
      const folderB = join(folderA, 'sub')
      mkdirSync(folderB)
      const startedBy = { harness: 'agy', session: 'session-a' }
      const explicit = hasExplicitStarter ? { harness: 'hermes', session: 'explicit' } : undefined
      let time = Date.now()
      const { source } = startSource({ runs, projectRoot: folderA, lanes: { opencode: realLanes.opencode }, now: () => time })
      const remember = () => {
        for (const project of [folderA, folderB]) {
          source.rememberLaneCommand({ ...startedBy, call: 'agy:c1:0.0:opencode:', lane: 'opencode', project, at: time - 1000 })
        }
      }
      const start = (name, project, startedBy) => {
        writeFileSync(join(runs, `${name}.meta.json`), JSON.stringify({ project, startedBy }))
        writeFileSync(join(runs, `${name}.log`), `${toolLine('src/a.js')}\n`)
      }
      const nameA = 'opencode-a-20261126-120000'
      const nameB = 'opencode-b-20261126-120001'
      if (order === 'queued before any run') remember()
      start(nameA, folderA, explicit)
      await waitFor(() => source.openRuns().find((run) => run.name === nameA), { what: 'the first run' })
      if (order === 'claimed by a live run') remember()
      expect(source.openRuns().find((run) => run.name === nameA).startedBy).toEqual(explicit ?? startedBy)
      writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ log: join(runs, `${nameA}.log`), exitCode: 0 })}
`)
      await waitFor(() => source.openRuns().length === 0, { what: 'the first run to end' })
      time += 1000
      start(nameB, folderB)
      const second = await waitFor(() => source.openRuns().find((run) => run.name === nameB), { what: 'the second run' })
      expect(second.startedBy).toBeUndefined()
    })
  })

  it('keeps a current shell starter for the live run when a fresh ended log is already on disk', async () => {
    const runs = tempDir()
    const lanes = { opencode: realLanes.opencode }
    const now = Date.now()
    const startedAt = new Date(now - 30000).toISOString()
    const finishedAt = new Date(now - 20000).toISOString()
    const oldName = 'opencode-P1-20261127-120000'
    const oldLog = join(runs, `${oldName}.log`)
    writeFileSync(oldLog, `${toolLine('src/old.js', { at: now - 25000 })}\n`)
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ log: oldLog, startedAt, finishedAt, exitCode: 0 })}\n`)

    const starter = { harness: 'hermes', session: 'current-shell' }
    const { source, frames } = startSource({ runs, lanes, repoRoot: runs, now: () => now })
    source.rememberLaneCommand({ ...starter, lane: 'opencode', briefs: ['P2'], at: now - 1000 })
    const newName = 'opencode-P2-20261127-120100'
    writeFileSync(join(runs, `${newName}.meta.json`), JSON.stringify({ briefs: ['P2'] }))
    writeFileSync(join(runs, `${newName}.log`), `${toolLine('src/new.js', { at: now })}\n`)
    await waitFor(() => source.openRuns().some((run) => run.name === newName), { what: 'the live run' })

    expect(source.openRuns()).toMatchObject([{ name: newName, startedBy: starter }])
    const old = frames.filter((frame) => frame.payload.runId === `run-${oldName}`)
    expect(old.every((frame) => frame.payload.startedBy === undefined)).toBe(true)
    expect(old[0]).toMatchObject({ type: 'heartbeat.run.queued', createdAt: startedAt })
    expect(old[1]).toMatchObject({ createdAt: startedAt, payload: { status: 'running', startedAt } })
    expect(endFrame(old)).toMatchObject({ createdAt: finishedAt, payload: { status: 'succeeded', startedAt, finishedAt } })
  })

  it('reads startedBy from a brief run meta and sends it on the first frame', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'MachineRoom')
    mkdirSync(runs, { recursive: true })
    mkdirSync(main, { recursive: true })
    git(main, ['init'])
    git(main, ['commit', '--allow-empty', '-m', 'base'])
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode') })
    const { source, frames } = startSource({ runs, projectRoot: main, repoRoot: main, lanes })
    const startedBy = { harness: 'claude', session: 'session-a' }
    writeFileSync(join(runs, 'opencode-P85-20261112-220000.meta.json'), JSON.stringify({ lane: 'opencode', sessionId: 'lane-run', startedBy }))
    writeFileSync(join(runs, 'opencode-P85-20261112-220000.log'), `${toolLine('src/a.js')}\n`)
    await waitFor(() => frames.some((frame) => frame.type === 'heartbeat.run.queued'), { what: 'the queued frame' })
    const queued = frames.find((frame) => frame.type === 'heartbeat.run.queued')
    expect(queued.payload.startedBy).toEqual(startedBy)
    expect(source.openRuns()[0].startedBy).toEqual(startedBy)
  })

  it('takes a run start time from its lane lock, so a stop can name that run', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'MachineRoom')
    mkdirSync(runs, { recursive: true })
    mkdirSync(main, { recursive: true })
    git(main, ['init'])
    git(main, ['commit', '--allow-empty', '-m', 'base'])
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode') })
    const { source } = startSource({ runs, projectRoot: main, repoRoot: main, lanes })
    const lockedAt = new Date(Date.now() - 60000).toISOString()
    writeFileSync(join(runs, 'opencode.lock'), JSON.stringify({ pid: process.pid, startedAt: lockedAt, log: 'opencode-P85-20261112-220000.log' }))
    writeFileSync(join(runs, 'opencode-P85-20261112-220000.log'), `${toolLine('src/a.js')}
`)
    await waitFor(() => source.openRuns().length === 1, { what: 'the open run' })
    expect(source.openRuns()[0].startedAt).toBe(lockedAt)
  })

  it('uses the retry metadata for both start times when the lane lock names another log', async () => {
    const runs = tempDir()
    const lanes = { opencode: realLanes.opencode }
    const now = Date.now()
    const bridgeStartedAt = new Date(now - 30000).toISOString()
    const startedAt = new Date(now - 15000).toISOString()
    const name = 'opencode-P85-20261112-220000-retry'
    writeFileSync(join(runs, 'opencode.lock'), JSON.stringify({
      pid: process.pid, startedAt: bridgeStartedAt, log: 'opencode-P85-20261112-220000.log',
    }))
    writeFileSync(join(runs, `${name}.meta.json`), JSON.stringify({ lane: 'opencode', briefs: ['P85'], startedAt, bridgeStartedAt }))
    writeFileSync(join(runs, `${name}.log`), `${toolLine('src/retry.js', { at: now })}\n`)
    const { source, frames } = startSource({ runs, lanes, repoRoot: runs, now: () => now })
    await waitFor(() => source.openRuns().some((run) => run.name === name), { what: 'the retry without its lock' })
    expect(source.openRuns()).toMatchObject([{ name, startedAt: bridgeStartedAt, attemptStartedAt: startedAt }])
    expect(frames.find((frame) => frame.type === 'heartbeat.run.status')).toMatchObject({
      payload: { status: 'running', startedAt },
    })
  })

  it('gives an old log now when a newer run took the lane lock', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'MachineRoom')
    mkdirSync(runs, { recursive: true })
    mkdirSync(main, { recursive: true })
    git(main, ['init'])
    git(main, ['commit', '--allow-empty', '-m', 'base'])
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode') })
    const current = Date.now()
    const { source } = startSource({ runs, projectRoot: main, repoRoot: main, lanes, now: () => current })
    const lockedAt = new Date(current - 60000).toISOString()
    const newer = 'opencode-P302-20261114-120000.log'
    const older = 'opencode-P301-20261114-110000.log'
    writeFileSync(join(runs, 'opencode.lock'), JSON.stringify({ pid: process.pid, startedAt: lockedAt, log: newer }))
    writeFileSync(join(runs, newer), `${toolLine('src/a.js')}
`)
    await waitFor(() => source.openRuns().length === 1, { what: 'the newer run' })
    expect(source.openRuns()[0]).toMatchObject({ name: newer.slice(0, -4), startedAt: lockedAt })

    writeFileSync(join(runs, older), `${toolLine('src/b.js')}
`)
    await waitFor(() => source.openRuns().length === 2, { what: 'the older run' })
    const byName = new Map(source.openRuns().map((run) => [run.name, run]))
    expect(byName.get(newer.slice(0, -4)).startedAt).toBe(lockedAt)
    expect(byName.get(older.slice(0, -4)).startedAt).toBe(new Date(current).toISOString())
  })

  it('gives a log now when the lane lock names no log', async () => {
    const base = tempDir()
    const runs = join(base, 'runs')
    const main = join(base, 'MachineRoom')
    mkdirSync(runs, { recursive: true })
    mkdirSync(main, { recursive: true })
    git(main, ['init'])
    git(main, ['commit', '--allow-empty', '-m', 'base'])
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode') })
    const current = Date.now()
    const { source } = startSource({ runs, projectRoot: main, repoRoot: main, lanes, now: () => current })
    const lockedAt = new Date(current - 60000).toISOString()
    writeFileSync(join(runs, 'opencode.lock'), JSON.stringify({ pid: process.pid, startedAt: lockedAt }))
    writeFileSync(join(runs, 'opencode-P85-20261112-220000.log'), `${toolLine('src/a.js')}
`)
    await waitFor(() => source.openRuns().length === 1, { what: 'the open run' })
    expect(source.openRuns()[0].startedAt).toBe(new Date(current).toISOString())
  })

  it('waits up to 10 seconds for a missing meta file on an external project and adopts the log once meta appears', () => {
    const base = tempDir('mr-lanes-meta-grace-')
    const runs = join(base, 'runs')
    const main = join(base, 'external-project')
    mkdirSync(runs, { recursive: true })
    mkdirSync(main, { recursive: true })
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode') })
    let current = Date.now()
    const frames = []
    const source = createLanesSource({
      folder: runs,
      projectRoot: main,
      repoRoot: join(base, 'room-repo'),
      lanes,
      quietMs: 60000,
      pollMs: 20,
      scanMs: 2000,
      now: () => current,
      watchFolder: () => ({ on() {}, close() {} }),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()

    const logPath = join(runs, 'opencode-P688-20261122-010000.log')
    const metaPath = join(runs, 'opencode-P688-20261122-010000.meta.json')
    writeFileSync(logPath, `${toolLine('src/a.js')}\n`)
    utimesSync(logPath, new Date(current), new Date(current))

    current += 2000
    source.tick()
    expect(source.openRuns()).toEqual([])
    expect(frames).toEqual([])

    writeFileSync(metaPath, JSON.stringify({ project: main }))
    current += 2000
    source.tick()
    expect(source.openRuns()).toHaveLength(1)
    expect(frames.some((frame) => frame.type === 'heartbeat.run.queued')).toBe(true)
  })

  it('still skips a log with no meta older than 10 seconds on an external project', () => {
    const base = tempDir('mr-lanes-meta-old-')
    const runs = join(base, 'runs')
    const main = join(base, 'external-project')
    mkdirSync(runs, { recursive: true })
    mkdirSync(main, { recursive: true })
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode'), claude: join(base, 'MachineRoom-claude') })
    let current = Date.now()
    const frames = []
    const source = createLanesSource({
      folder: runs,
      projectRoot: main,
      repoRoot: join(base, 'room-repo'),
      lanes,
      quietMs: 60000,
      pollMs: 20,
      scanMs: 2000,
      now: () => current,
      watchFolder: () => ({ on() {}, close() {} }),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()

    const oldLog = join(runs, 'opencode-P688-20261122-010100.log')
    const oldMeta = join(runs, 'opencode-P688-20261122-010100.meta.json')
    writeFileSync(oldLog, `${toolLine('src/a.js')}\n`)
    const oldTime = new Date(current - 11000)
    utimesSync(oldLog, oldTime, oldTime)

    current += 2000
    source.tick()
    expect(source.openRuns()).toEqual([])

    writeFileSync(oldMeta, JSON.stringify({ project: main }))
    current += 2000
    source.tick()
    expect(source.openRuns()).toEqual([])
    expect(frames).toEqual([])

    const expiredLog = join(runs, 'opencode-P688-20261122-010200.log')
    const expiredMeta = join(runs, 'opencode-P688-20261122-010200.meta.json')
    const twinLog = join(runs, 'claude-P688-20261122-010201.log')
    const twinMeta = join(runs, 'claude-P688-20261122-010201.meta.json')
    writeFileSync(expiredLog, `${toolLine('src/b.js')}\n`)
    writeFileSync(twinLog, `${toolLine('src/c.js')}\n`)
    utimesSync(expiredLog, new Date(current), new Date(current))
    utimesSync(twinLog, new Date(current), new Date(current))
    utimesSync(runs, new Date(current), new Date(current))

    current += 2000
    source.tick()
    expect(source.openRuns()).toEqual([])

    writeFileSync(twinMeta, JSON.stringify({ project: main }))
    current += 7000
    source.tick()
    expect(source.openRuns().map((run) => run.name)).toEqual(['claude-P688-20261122-010201'])

    current += 2000
    source.tick()
    expect(source.openRuns().map((run) => run.name)).toEqual(['claude-P688-20261122-010201'])

    writeFileSync(expiredMeta, JSON.stringify({ project: main }))
    current += 2000
    source.tick()
    expect(source.openRuns().map((run) => run.name)).toEqual(['claude-P688-20261122-010201'])
    expect(frames.some((frame) => frame.payload?.runId === 'run-opencode-P688-20261122-010200')).toBe(false)
  })

  it('skips a log that keeps growing with no meta 10 seconds after it was first seen', () => {
    const base = tempDir('mr-lanes-meta-growing-')
    const runs = join(base, 'runs')
    const main = join(base, 'external-project')
    mkdirSync(runs, { recursive: true })
    mkdirSync(main, { recursive: true })
    const lanes = lanesFor({ opencode: join(base, 'MachineRoom-opencode') })
    let current = Date.now()
    const frames = []
    const source = createLanesSource({
      folder: runs,
      projectRoot: main,
      repoRoot: join(base, 'room-repo'),
      lanes,
      quietMs: 60000,
      pollMs: 20,
      scanMs: 2000,
      now: () => current,
      watchFolder: () => ({ on() {}, close() {} }),
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()

    const logPath = join(runs, 'opencode-P691-20261122-010300.log')
    const metaPath = join(runs, 'opencode-P691-20261122-010300.meta.json')
    writeFileSync(logPath, `${toolLine('src/a.js')}\n`)
    utimesSync(logPath, new Date(current), new Date(current))
    utimesSync(runs, new Date(current), new Date(current))

    current += 2000
    source.tick()
    expect(source.openRuns()).toEqual([])

    for (const stepMs of [3000, 4000]) {
      current += stepMs
      appendFileSync(logPath, `${toolLine('src/b.js')}\n`)
      utimesSync(logPath, new Date(current), new Date(current))
      utimesSync(runs, new Date(current), new Date(current))
      source.tick()
      expect(source.openRuns()).toEqual([])
    }

    current += 2000
    appendFileSync(logPath, `${toolLine('src/c.js')}\n`)
    utimesSync(logPath, new Date(current), new Date(current))
    utimesSync(runs, new Date(current), new Date(current))
    source.tick()
    expect(source.openRuns()).toEqual([])

    writeFileSync(metaPath, JSON.stringify({ project: main }))
    current += 2000
    source.tick()
    expect(source.openRuns()).toEqual([])
    expect(frames).toEqual([])
  })
})

describe('lane lock stale checks in the lane source', () => {
  const DEAD_PID = 2147483647

  function noWatch() {
    return {
      on() {
        return this
      },
      close() {},
    }
  }

  function startLockedSource({ lock, platform = 'win32', stat, list }) {
    const base = tempDir('mr-lanes-lock-')
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const lockPath = join(runs, 'opencode.lock')
    writeFileSync(lockPath, JSON.stringify(lock))
    writeFileSync(join(runs, 'opencode-P138-20261113-120000.log'), `${toolLine(`${worktree}\\src\\a.js`)}\n`)

    let current = 1_000_000
    const frames = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 100,
      pollMs: 20,
      now: () => current,
      platform,
      stat,
      list,
      watchFolder: noWatch,
      onFrame: (frame) => frames.push(frame),
    })
    cleanups.push(() => source.stop())
    source.start()
    return {
      runs,
      lockPath,
      frames,
      source,
      advance(ms) {
        current += ms
        source.tick()
      },
    }
  }

  it('closes an orphan run on Windows when the lock pid and child pid were reused', () => {
    const childPid = process.ppid > 0 && process.ppid !== process.pid ? process.ppid : DEAD_PID
    let listCalls = 0
    const rig = startLockedSource({
      lock: { pid: process.pid, child: childPid },
      stat: () => ({ mtimeMs: 10000 }),
      list: () => {
        listCalls += 1
        return [
          { pid: process.pid, created: 13000 },
          { pid: childPid, created: 14000 },
        ]
      },
    })

    expect(rig.source.openRuns()).toHaveLength(1)
    expect(endFrame(rig.frames)).toBeUndefined()

    rig.advance(150)
    expect(endFrame(rig.frames)?.payload).toMatchObject({ status: 'failed', error: 'no record' })
    expect(rig.source.openRuns()).toEqual([])
    expect(listCalls).toBe(1)
  })

  it('keeps an orphan run open when the runner pid died or was reused on Windows while the child is live', () => {
    const hasDistinctParent = process.ppid > 0 && process.ppid !== process.pid
    const childPid = hasDistinctParent ? process.ppid : process.pid
    const rig = startLockedSource({
      lock: { pid: hasDistinctParent ? process.pid : DEAD_PID, child: childPid },
      stat: () => ({ mtimeMs: 10000 }),
      list: () => [
        { pid: process.pid, created: hasDistinctParent ? 13000 : 9000 },
        ...(hasDistinctParent ? [{ pid: childPid, created: 9000 }] : []),
      ],
    })

    rig.advance(150)
    expect(endFrame(rig.frames)).toBeUndefined()
    expect(rig.source.openRuns()).toHaveLength(1)

    writeFileSync(rig.lockPath, JSON.stringify({ pid: DEAD_PID, child: childPid }))
    rig.advance(31000)
    expect(endFrame(rig.frames)).toBeUndefined()
    expect(rig.source.openRuns()).toHaveLength(1)

    rmSync(rig.lockPath, { force: true })
    rig.advance(31000)
    expect(endFrame(rig.frames)?.payload).toMatchObject({ status: 'failed', error: 'no record' })
    expect(rig.source.openRuns()).toEqual([])
  })

  it('checks a quiet run lock at most every 30 seconds and counts a live lock as growth (P795)', () => {
    let listCalls = 0
    const rig = startLockedSource({
      lock: { pid: process.pid },
      stat: () => ({ mtimeMs: 10000 }),
      list: () => {
        listCalls += 1
        return [{ pid: process.pid, created: 9000 }]
      },
    })

    rig.advance(150)
    expect(listCalls).toBe(1)
    rig.advance(150)
    expect(listCalls).toBe(1)
    rig.advance(31000)
    expect(listCalls).toBe(2)
    expect(endFrame(rig.frames)).toBeUndefined()
  })
})


describe('sub orchestrator agent for any harness', () => {
  it('names a codex, agy and machineroom sub with its own harness, adapterType, parser and model', () => {
    expect(subOrchestratorAgent({ id: 'backend', name: 'Backend', harness: 'codex', model: 'gpt-5-codex' })).toMatchObject({
      key: 'sub-backend',
      name: 'Backend',
      harness: 'codex',
      adapterType: 'codex_local',
      parser: 'codex',
      model: 'gpt-5-codex',
      subOrchestrator: true,
    })
    expect(subOrchestratorAgent({ id: 'design', name: 'Design', harness: 'agy', model: 'gemini-4-hydrogen' })).toMatchObject({
      key: 'sub-design',
      name: 'Design',
      harness: 'agy',
      adapterType: 'process',
      parser: 'agy',
      model: 'gemini-4-hydrogen',
      subOrchestrator: true,
    })
    expect(subOrchestratorAgent({ id: 'direct', name: 'Direct', harness: 'machineroom', model: 'Work/alpha' })).toMatchObject({
      key: 'sub-direct',
      name: 'Direct',
      harness: 'machineroom',
      adapterType: 'machineroom_local',
      parser: 'machineroom',
      model: 'Work/alpha',
      subOrchestrator: true,
    })
  })

  it('lists a codex sub orchestrator in the live source roster as codex', () => {
    const dir = makeTempDir('mr-lanes-codex-sub-')
    const source = createLanesSource({
      projectRoot: dir,
      lanes: { codex: { name: 'Codex', cli: { harness: 'codex', bin: 'codex', model: 'gpt-5-codex' } } },
      subOrchestrators: () => [{ id: 'backend', name: 'Backend', harness: 'codex' }],
      recordsCache: createRecordsCache(join(dir, 'runs.jsonl'), join(dir, 'runs')),
      now: () => 1000,
    })
    expect(source.agents.find((agent) => agent.key === 'sub-backend')).toMatchObject({
      key: 'sub-backend',
      name: 'Backend',
      harness: 'codex',
      adapterType: 'codex_local',
      parser: 'codex',
      model: 'gpt-5-codex',
      subOrchestrator: true,
    })
  })
})

describe('linger expiry notice', () => {
  it('notifies agents once after lingerMs + 1000 when a run finishes', () => {
    vi.useFakeTimers()
    cleanups.push(() => vi.useRealTimers())
    const base = tempDir('mr-lanes-linger-')
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const logPath = join(runs, 'opencode-P669-20261121-120000.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\a.js`)}\n`)
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode', log: logPath, exitCode: 0, killed: false })}\n`)

    const notices = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 60000,
      pollMs: 60000,
      scanMs: 60000,
      lingerMs: 5000,
      watchFolder: () => ({ on() {}, close() {} }),
      onNotice: (event) => notices.push(event),
    })
    cleanups.push(() => source.stop())
    source.start()
    source.tick()

    expect(notices).toEqual([])
    vi.advanceTimersByTime(5999)
    expect(notices).toEqual([])
    vi.advanceTimersByTime(1)
    expect(notices).toEqual([{ topic: 'agents' }])
    vi.advanceTimersByTime(10000)
    expect(notices).toEqual([{ topic: 'agents' }])
  })

  it('clears the linger timer when stopped before it fires', () => {
    vi.useFakeTimers()
    cleanups.push(() => vi.useRealTimers())
    const base = tempDir('mr-lanes-linger-stop-')
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const worktree = join(base, 'MachineRoom-opencode3')
    const lanes = lanesFor({ opencode: worktree })
    const logPath = join(runs, 'opencode-P669-20261121-120100.log')
    writeFileSync(logPath, `${toolLine(`${worktree}\\src\\a.js`)}\n`)
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'opencode', log: logPath, exitCode: 0, killed: false })}\n`)

    const notices = []
    const source = createLanesSource({
      folder: runs,
      lanes,
      quietMs: 60000,
      pollMs: 60000,
      scanMs: 60000,
      lingerMs: 5000,
      watchFolder: () => ({ on() {}, close() {} }),
      onNotice: (event) => notices.push(event),
    })
    cleanups.push(() => source.stop())
    source.start()
    source.tick()

    vi.advanceTimersByTime(5500)
    expect(notices).toEqual([])
    source.stop()
    vi.advanceTimersByTime(5000)
    expect(notices).toEqual([])
  })
})
