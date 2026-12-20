import childProcess from 'node:child_process'
import fs, { mkdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHermesSessionsReader, HERMES_SESSION_AGENT, hermesHome } from '../server/hermes-sessions.js'
import { laneAgents } from '../server/lanes-source.js'
import { laneStarterTop } from '../src/model/laneStarter.js'
import { callPlace } from '../src/model/online.js'
import { createHermesParser } from '../src/model/parsers/hermes.js'
import { makeTree } from '../src/model/paths.js'
import { createPipeline } from '../src/model/pipeline.js'
import { apply, createState } from '../src/model/state.js'
import { readFrames, startLaneBridge } from './helpers/bridge.js'
import { makeTempDir } from './helpers/tempRoot.js'

const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    try {
      await cleanups.pop()()
    } catch {}
  }
})

function tempDir(prefix = 'mr-hermes-sessions-') {
  const dir = makeTempDir(prefix)
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

function withDb(path, fn) {
  const db = new DatabaseSync(path)
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

function setup() {
  const dir = tempDir()
  const projectRoot = join(dir, 'project')
  const home = join(dir, 'home')
  const runsFolder = join(dir, 'runs')
  mkdirSync(projectRoot, { recursive: true })
  mkdirSync(home, { recursive: true })
  mkdirSync(runsFolder, { recursive: true })
  const dbPath = join(home, 'state.db')
  withDb(dbPath, (db) => {
    db.exec(
      'CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, model TEXT, parent_session_id TEXT, started_at TEXT, ended_at TEXT, cwd TEXT, git_repo_root TEXT, last_activity_at TEXT, title TEXT)'
    )
    db.exec(
      'CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, tool_call_id TEXT, tool_name TEXT, timestamp INTEGER)'
    )
  })
  return { dir, projectRoot, home, runsFolder, dbPath }
}

function addSession(dbPath, { id, cwd = '', parent = null, source = 'cli', startedAt = 6000, endedAt = null, lastActivity = null, title = '' }) {
  withDb(dbPath, (db) => {
    db.prepare(
      'INSERT INTO sessions (id, source, model, parent_session_id, started_at, ended_at, cwd, git_repo_root, last_activity_at, title) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      source,
      'deepseek-v4.1-flash',
      parent,
      new Date(startedAt).toISOString(),
      endedAt === null ? null : new Date(endedAt).toISOString(),
      cwd,
      '',
      lastActivity === null ? null : new Date(lastActivity).toISOString(),
      title
    )
  })
}

function addMessage(dbPath, { sessionId, role, content = '', calls = null, toolCallId = null, toolName = null, timestamp = 6000 }) {
  withDb(dbPath, (db) => {
    db.prepare(
      'INSERT INTO messages (session_id, role, content, tool_calls, tool_call_id, tool_name, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(sessionId, role, content, calls === null ? null : JSON.stringify(calls), toolCallId, toolName, timestamp)
  })
}

function call(name, args, id) {
  return { id, function: { name, arguments: JSON.stringify(args) } }
}

function touchSession(dbPath, id, at, endedAt = null) {
  withDb(dbPath, (db) => {
    db.prepare('UPDATE sessions SET last_activity_at = ?, ended_at = ? WHERE id = ?').run(
      new Date(at).toISOString(),
      endedAt === null ? null : new Date(endedAt).toISOString(),
      id
    )
  })
}

function startReader({ dbPath, projectRoot, runsFolder, clock = { value: 5000 }, quietMs = 30000, retentionMs, statFile }) {
  const frames = []
  const reader = createHermesSessionsReader({
    projectRoot,
    runsFolder,
    dbPath,
    quietMs,
    retentionMs,
    statFile,
    now: () => clock.value,
    emit: (frame) => frames.push(frame),
  })
  cleanups.push(() => reader.stop())
  return { reader, frames, clock }
}

function logFrames(frames) {
  return frames.filter((frame) => frame.type === 'heartbeat.run.log')
}

function lines(frames) {
  return logFrames(frames).map((frame) => JSON.parse(frame.payload.chunk))
}

function statusFrames(frames) {
  return frames.filter((frame) => frame.type === 'heartbeat.run.status')
}

function endFrame(frames) {
  return statusFrames(frames).find((frame) => frame.payload.status === 'succeeded' || frame.payload.status === 'failed')
}

describe('the Hermes session reader', () => {
  it.each([
    { brief: 'P2', elsewhere: false, matches: true },
    { brief: 'P1', elsewhere: false, matches: false },
    { brief: 'P2', elsewhere: true, matches: false },
    { brief: 'P1', elsewhere: true, matches: false },
  ])('matches a shell starter to brief $brief with elsewhere=$elsewhere', async ({ brief, elsewhere, matches }) => {
    const { dir, projectRoot, runsFolder, dbPath } = setup()
    const lanes = { codex: { name: 'Codex', cli: { harness: 'codex' } } }
    const session = 'hermes-starter'
    const callAt = Date.now()
    let time = callAt - 1000
    const now = () => time
    const bridge = await startLaneBridge({
      projectRoot, runsDir: runsFolder, lanes, lanesSource: { now },
      bridge: {
        now,
        sessionsSource: {
          now, runsFolder, pollMs: 60000,
          readers: [(options) => createHermesSessionsReader({ ...options, dbPath })],
        },
      },
    })
    cleanups.push(() => bridge.stop())

    addSession(dbPath, { id: session, cwd: projectRoot, startedAt: callAt })
    addMessage(dbPath, {
      sessionId: session, role: 'assistant', timestamp: callAt / 1000,
      calls: [call('terminal', {
        command: `npm run run-lane -- codex ${brief}`,
        workdir: elsewhere ? join(dir, 'other-project') : projectRoot,
      }, 'call-1')],
    })
    time = callAt + 10000
    const name = 'codex-P2-20261126-120000'
    writeFileSync(join(runsFolder, `${name}.meta.json`), JSON.stringify({ lane: 'codex', briefs: ['P2'] }))
    bridge.writeLog(name, '{"type":"item.completed","item":{"id":"one","type":"command_execution","command":"node -v","exit_code":0}}\n')

    const isLane = (frame) => frame.payload?.runId === `run-${name}`
    const frames = await readFrames(bridge.url, (list) => list.some((frame) => isLane(frame) && frame.type === 'heartbeat.run.log'))
    const expected = matches ? { harness: 'hermes', session } : undefined
    for (const frame of frames.filter(isLane)) expect(frame.payload.startedBy).toEqual(expected)

    const agents = [HERMES_SESSION_AGENT, ...laneAgents(lanes)]
    const tree = makeTree({ root: 'project', files: [] })
    const state = createState(tree, agents)
    const pipeline = createPipeline({ agents, tree })
    for (const frame of frames) for (const activity of pipeline.push(frame)) apply(state, activity)
    expect(state.agents.get('hermes-session').sessions).toEqual(new Set([session]))
    expect(state.agents.get('codex').startedBy).toEqual(expected ?? null)
    if (matches) expect(laneStarterTop({ agents: state.agents, at: time })).toBe('hermes-session')
  })

  it('follows a session in the project and sends its calls and results', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    addSession(dbPath, { id: 'ses-1', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'user', content: 'Go.', timestamp: 6000 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'c1')], timestamp: 6001 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'tool', content: 'export const x = 1', toolCallId: 'c1', toolName: 'read_file', timestamp: 6002 })
    reader.tick()

    const sent = lines(frames)
    expect(sent).toEqual([
      { hermes: 'call', id: 'c1', name: 'read_file', args: { path: 'src/math.js' } },
      { hermes: 'result', id: 'c1', ok: true },
    ])
    expect(statusFrames(frames)[0].payload.status).toBe('running')
    expect(statusFrames(frames)[0].payload.runId).toMatch(/^ses-1:[0-9a-f]{8}:1$/)
  })

  it('keys a lane launch by session, row and call id so a repeated call id keeps both launches', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const launches = []
    const reader = createHermesSessionsReader({
      projectRoot, runsFolder, dbPath, quietMs: 30000, now: () => 5000, emit: () => {},
      onLaneCommand: (launch) => launches.push(launch),
    })
    cleanups.push(() => reader.stop())
    reader.tick()
    addSession(dbPath, { id: 'ses-k', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-k', role: 'user', content: 'Go.', timestamp: 6000 })
    for (const timestamp of [6001, 6002]) {
      addMessage(dbPath, { sessionId: 'ses-k', role: 'assistant', calls: [call('terminal', { command: 'npm run run-lane -- codex P7' }, 'call_0')], timestamp })
    }
    reader.tick()
    expect(launches).toHaveLength(2)
    expect(new Set(launches.map((launch) => launch.call)).size).toBe(2)
    expect(launches[0].call).toMatch(/^hermes:ses-k:\d+:call_0:codex:P7$/)
  })

  it('reads only the rows above the last one seen', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    addSession(dbPath, { id: 'ses-1', cwd: projectRoot, startedAt: 4000, lastActivity: 7000 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'old.js' }, 'old')], timestamp: 4000 })
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()
    expect(lines(frames)).toEqual([])

    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'new.js' }, 'new')], timestamp: 7100 })
    reader.tick()
    expect(lines(frames)).toEqual([{ hermes: 'call', id: 'new', name: 'read_file', args: { path: 'new.js' } }])
  })

  it('keeps the first completed tool of a resumed session before its first qualifying tick', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    addSession(dbPath, { id: 'ses-resumed', cwd: projectRoot, startedAt: 4000, lastActivity: 4500 })
    addMessage(dbPath, { sessionId: 'ses-resumed', role: 'assistant', calls: [call('read_file', { path: 'old.js' }, 'old')], timestamp: 4500 })
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })

    touchSession(dbPath, 'ses-resumed', 6002)
    addMessage(dbPath, { sessionId: 'ses-resumed', role: 'user', content: 'Go.', timestamp: 6000 })
    addMessage(dbPath, { sessionId: 'ses-resumed', role: 'assistant', calls: [call('read_file', { path: 'new.js' }, 'new')], timestamp: 6001 })
    addMessage(dbPath, { sessionId: 'ses-resumed', role: 'tool', content: 'ok', toolCallId: 'new', toolName: 'read_file', timestamp: 6002 })
    reader.tick()

    expect(lines(frames)).toEqual([
      { hermes: 'call', id: 'new', name: 'read_file', args: { path: 'new.js' } },
      { hermes: 'result', id: 'new', ok: true },
    ])
  })

  it('shows nothing for a session outside the project', () => {
    const { dir, projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    addSession(dbPath, { id: 'ses-other', cwd: join(dir, 'elsewhere') })
    addMessage(dbPath, { sessionId: 'ses-other', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'c1')], timestamp: 6001 })
    reader.tick()

    expect(frames).toEqual([])
    expect(reader.sessions().size).toBe(0)
  })

  it('follows a session whose git repo root is inside the project', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    withDb(dbPath, (db) => {
      db.prepare(
        'INSERT INTO sessions (id, source, model, parent_session_id, started_at, ended_at, cwd, git_repo_root, last_activity_at, title) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run('ses-git', 'cli', 'm', null, new Date(6000).toISOString(), null, '', join(projectRoot, 'src'), null, '')
    })
    addMessage(dbPath, { sessionId: 'ses-git', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'c1')], timestamp: 6001 })
    reader.tick()

    expect(lines(frames)).toEqual([{ hermes: 'call', id: 'c1', name: 'read_file', args: { path: 'src/math.js' } }])
  })

  it('skips a session a runs folder meta file names without restatting the file', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const metaPath = join(runsFolder, 'lane-1.meta.json')
    writeFileSync(metaPath, JSON.stringify({ sessionId: 'ses-lane' }))
    const settled = new Date(Date.now() - 10000)
    utimesSync(metaPath, settled, settled)
    utimesSync(runsFolder, settled, settled)
    const stats = []
    const { reader, frames } = startReader({
      dbPath, projectRoot, runsFolder,
      statFile: (path) => {
        stats.push(path)
        return statSync(path)
      },
    })
    reader.tick()

    addSession(dbPath, { id: 'ses-lane', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-lane', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'c1')], timestamp: 6001 })
    reader.tick()

    expect(frames).toEqual([])
    expect(stats).toEqual([metaPath])
    expect(reader.metaFiles().get('lane-1.meta.json').sessionId).toBe('ses-lane')
  })

  it('hides a tentative lane session until its metadata drops the candidate', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    const metaPath = join(runsFolder, 'lane-1.meta.json')
    const tempPath = `${metaPath}.tmp`
    reader.tick()
    writeFileSync(join(runsFolder, 'lane.lock'), JSON.stringify({ pid: process.pid, log: 'lane-1.log' }))
    writeFileSync(tempPath, JSON.stringify({ lane: 'lane', tentativeSessionId: 'ses-candidate' }))
    renameSync(tempPath, metaPath)

    for (const id of ['ses-candidate', 'ses-owner']) {
      addSession(dbPath, { id, cwd: projectRoot })
      addMessage(dbPath, { sessionId: id, role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, id)] })
    }
    reader.tick()
    expect([...new Set(frames.map((frame) => frame.payload.session))]).toEqual(['ses-owner'])

    writeFileSync(tempPath, JSON.stringify({ sessionId: 'ses-reported' }))
    renameSync(tempPath, metaPath)
    reader.tick()
    expect(logFrames(frames).map((frame) => frame.payload.session)).toEqual(['ses-owner', 'ses-candidate'])
  })

  it('releases a tentative session after its runner ends, including after a reader restart', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const metaPath = join(runsFolder, 'lane-1.meta.json')
    const lockPath = join(runsFolder, 'lane.lock')
    writeFileSync(metaPath, JSON.stringify({ lane: 'lane', tentativeSessionId: 'ses-owner' }))
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, log: 'lane-1.log' }))
    const first = startReader({ dbPath, projectRoot, runsFolder })
    first.reader.tick()
    addSession(dbPath, { id: 'ses-owner', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-owner', role: 'assistant', calls: [call('read_file', { path: 'src/a.js' }, 'a')] })
    first.reader.tick()
    expect(first.frames).toEqual([])
    writeFileSync(lockPath, JSON.stringify({ pid: 0x7fffffff, log: 'lane-1.log' }))
    first.reader.tick()
    expect(logFrames(first.frames).map((frame) => frame.payload.session)).toContain('ses-owner')
    const restarted = startReader({ dbPath, projectRoot, runsFolder })
    restarted.reader.tick()
    touchSession(dbPath, 'ses-owner', 7000)
    addMessage(dbPath, { sessionId: 'ses-owner', role: 'assistant', calls: [call('read_file', { path: 'src/b.js' }, 'b')] })
    restarted.reader.tick()
    expect(logFrames(restarted.frames).map((frame) => frame.payload.session)).toContain('ses-owner')
  })

  it('does not list processes for a live tentative holder on repeated ticks', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    writeFileSync(join(runsFolder, 'lane-1.meta.json'), JSON.stringify({ lane: 'lane', tentativeSessionId: 'ses-owner' }))
    writeFileSync(join(runsFolder, 'lane.lock'), JSON.stringify({ pid: process.pid, log: 'lane-1.log' }))
    addSession(dbPath, { id: 'ses-owner', cwd: projectRoot })
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const list = vi.spyOn(childProcess, 'spawnSync').mockReturnValue({ status: 0, stdout: '[]' })
    syncBuiltinESMExports()
    try {
      const { reader } = startReader({ dbPath, projectRoot, runsFolder })
      reader.tick()
      reader.tick()
      reader.tick()
      expect(reader.sessions().has('ses-owner')).toBe(false)
      expect(list).not.toHaveBeenCalled()
    } finally {
      list.mockRestore()
      syncBuiltinESMExports()
      Object.defineProperty(process, 'platform', platform)
    }
  })

  it('reuses the lock verdict for 100 stale tentative sidecars until the lock changes', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader } = startReader({ dbPath, projectRoot, runsFolder })
    const lockPath = join(runsFolder, 'lane.lock')
    const ownerId = 'ses-0'
    for (let i = 0; i < 100; i += 1) {
      writeFileSync(join(runsFolder, `lane-${i}.meta.json`), JSON.stringify({ lane: 'lane', tentativeSessionId: `ses-${i}` }))
    }
    addSession(dbPath, { id: ownerId, cwd: projectRoot })
    const reads = vi.spyOn(fs, 'readFileSync')
    const lockReads = () => reads.mock.calls.filter(([path]) => path === lockPath)
    syncBuiltinESMExports()
    try {
      reader.tick()
      reads.mockClear()
      reader.tick()
      expect(lockReads()).toHaveLength(0)
      expect(reader.sessions().has(ownerId)).toBe(true)

      writeFileSync(lockPath, JSON.stringify({ pid: process.pid, log: 'newer-run.log' }))
      reader.tick()
      expect(lockReads()).toHaveLength(1)
      reads.mockClear()
      reader.tick()
      expect(lockReads()).toHaveLength(0)
      expect(reader.sessions().has(ownerId)).toBe(true)

      const earlier = new Date(statSync(lockPath).mtimeMs - 2000)
      writeFileSync(lockPath, JSON.stringify({ pid: process.pid, log: 'lane-0.log' }))
      utimesSync(lockPath, earlier, earlier)
      reader.tick()
      expect(lockReads()).toHaveLength(1)
      expect(reader.sessions().has(ownerId)).toBe(false)

      const holder = vi.spyOn(process, 'kill').mockImplementation(() => {
        throw Object.assign(new Error('No process'), { code: 'ESRCH' })
      })
      try {
        reads.mockClear()
        reader.tick()
        reader.tick()
        expect(holder).toHaveBeenCalledExactlyOnceWith(process.pid, 0)
        expect(lockReads()).toHaveLength(0)
        expect(reader.sessions().has(ownerId)).toBe(true)
      } finally {
        holder.mockRestore()
      }
    } finally {
      reads.mockRestore()
      syncBuiltinESMExports()
    }
  })

  it('ignores a session whose last activity is before the bridge start', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder, clock: { value: 9000 } })

    addSession(dbPath, { id: 'ses-old', cwd: projectRoot, startedAt: 6000, lastActivity: 7000 })
    addMessage(dbPath, { sessionId: 'ses-old', role: 'user', content: 'old work', timestamp: 7000 })
    reader.tick()

    expect(frames).toEqual([])
    expect(reader.sessions().size).toBe(0)
  })

  it('puts a child session calls under the parent run as a child agent', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    addSession(dbPath, { id: 'ses-parent', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-parent', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'p1')], timestamp: 6001 })
    reader.tick()

    addSession(dbPath, { id: 'sub-1', cwd: join(projectRoot, 'src'), parent: 'ses-parent', source: 'subagent', title: 'worker' })
    addMessage(dbPath, { sessionId: 'sub-1', role: 'assistant', calls: [call('write_file', { path: 'src/ui.js' }, 'w1')], timestamp: 6100 })
    reader.tick()

    const child = lines(frames).filter((line) => line.hermes === 'call' && line.agent === 'sub-1')
    expect(child).toEqual([{ hermes: 'call', id: 'w1', name: 'write_file', args: { path: 'src/ui.js' }, agent: 'sub-1', agentName: 'worker' }])
    expect(logFrames(frames).every((frame) => frame.payload.runId === statusFrames(frames)[0].payload.runId)).toBe(true)
  })

  it('marks a terminal call failed when its content looks failed', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    addSession(dbPath, { id: 'ses-1', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('terminal', { command: 'npm test' }, 't1')], timestamp: 6001 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'tool', content: '\u2716 add sums two numbers', toolCallId: 't1', toolName: 'terminal', timestamp: 6002 })
    reader.tick()

    expect(lines(frames)).toEqual([
      { hermes: 'call', id: 't1', name: 'terminal', args: { command: 'npm test' } },
      { hermes: 'result', id: 't1', ok: false },
    ])
  })

  it('ends the run when the session has ended with no call open', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    addSession(dbPath, { id: 'ses-1', cwd: projectRoot, endedAt: 6100 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'c1')], timestamp: 6001 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'tool', content: 'ok', toolCallId: 'c1', toolName: 'read_file', timestamp: 6002 })
    reader.tick()

    expect(endFrame(frames).payload.runId).toBe(statusFrames(frames)[0].payload.runId)
  })

  it('ends the run after the quiet time with no new rows and no open call', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const clock = { value: 5000 }
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder, clock, quietMs: 30000 })
    reader.tick()

    addSession(dbPath, { id: 'ses-1', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'c1')], timestamp: 6001 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'tool', content: 'ok', toolCallId: 'c1', toolName: 'read_file', timestamp: 6002 })
    reader.tick()
    expect(endFrame(frames)).toBeUndefined()

    clock.value += 30000
    reader.tick()
    expect(endFrame(frames).payload.status).toBe('succeeded')
  })

  it('keeps the run open through a long open call and ends it after 30 minutes of nothing', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const clock = { value: 5000 }
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder, clock, quietMs: 30000 })
    reader.tick()

    addSession(dbPath, { id: 'ses-1', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('terminal', { command: 'npm test' }, 'c1')], timestamp: 6001 })
    reader.tick()

    clock.value += 5 * 60 * 1000
    reader.tick()
    expect(endFrame(frames)).toBeUndefined()

    clock.value += 25 * 60 * 1000
    reader.tick()
    expect(endFrame(frames).payload.status).toBe('succeeded')
  })

  it('keeps an ended top open for a descendant call and until the descendant goes quiet', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const clock = { value: 5000 }
    const quietMs = 30000
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder, clock, quietMs })
    addSession(dbPath, { id: 'ses-top', cwd: projectRoot, endedAt: 6100 })
    addSession(dbPath, { id: 'ses-worker', parent: 'ses-top' })
    addSession(dbPath, { id: 'ses-descendant', parent: 'ses-worker' })
    addMessage(dbPath, { sessionId: 'ses-descendant', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'c1')] })
    reader.tick()
    const runId = statusFrames(frames)[0].payload.runId
    expect(reader.open().get('ses-top').runId).toBe(runId)

    clock.value += 31 * 60 * 1000
    reader.tick()
    expect(reader.open().get('ses-top').runId).toBe(runId)

    addMessage(dbPath, { sessionId: 'ses-descendant', role: 'tool', content: 'ok', toolCallId: 'c1', toolName: 'read_file' })
    reader.tick()
    expect(reader.open().get('ses-top').runId).toBe(runId)

    clock.value += quietMs - 1
    addMessage(dbPath, { sessionId: 'ses-descendant', role: 'assistant', content: 'Thinking.' })
    reader.tick()
    clock.value += quietMs - 1
    reader.tick()
    expect(reader.open().get('ses-top').runId).toBe(runId)

    clock.value += 1
    reader.tick()
    expect(endFrame(frames).payload.runId).toBe(runId)
  })

  it('opens a run at a user row with no call', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    addSession(dbPath, { id: 'ses-1', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'user', content: 'Plan the change.', timestamp: 6001 })
    reader.tick()

    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running'])
    expect(reader.open().size).toBe(1)
  })

  it('reads no key file and stays quiet when state.db is missing', () => {
    const { dir, projectRoot, runsFolder } = setup()
    const { reader, frames } = startReader({ dbPath: join(dir, 'home', 'missing.db'), projectRoot, runsFolder })
    expect(() => reader.tick()).not.toThrow()
    expect(frames).toEqual([])
    expect(reader.problem()).toBe('')
  })

  it('follows a Hermes home that is itself a link, since the owner named that home', () => {
    const { dir, home, projectRoot, runsFolder, dbPath } = setup()
    const linkedHome = join(dir, 'linked')
    symlinkSync(home, linkedHome, 'junction')
    const { reader, frames } = startReader({ dbPath: join(linkedHome, 'state.db'), projectRoot, runsFolder })
    addSession(dbPath, { id: 'ses-1', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'c1')] })
    reader.tick()

    expect(lines(frames)).toEqual([{ hermes: 'call', id: 'c1', name: 'read_file', args: { path: 'src/math.js' } }])
    expect(reader.problem()).toBe('')
  })

  it('does not open a state.db that links to a file outside the Hermes home', (context) => {
    const { dir, projectRoot, runsFolder, dbPath } = setup()
    const otherHome = join(dir, 'other')
    mkdirSync(otherHome, { recursive: true })
    const linkedDb = join(otherHome, 'state.db')
    try {
      symlinkSync(dbPath, linkedDb, 'file')
    } catch {
      context.skip()
    }
    const { reader, frames } = startReader({ dbPath: linkedDb, projectRoot, runsFolder })
    addSession(dbPath, { id: 'ses-1', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'src/math.js' }, 'c1')] })
    reader.tick()

    expect(frames).toEqual([])
    expect(reader.problem()).toBe('The Hermes sessions database is outside the Hermes home.')
  })

  it('names the Hermes home from HERMES_HOME, then LOCALAPPDATA, then the home folder', () => {
    expect(hermesHome({ home: 'C:\\Users\\<name>', env: { HERMES_HOME: 'D:\\hermes' }, platform: 'win32' })).toBe('D:\\hermes')
    expect(hermesHome({ home: 'C:\\Users\\<name>', env: { LOCALAPPDATA: 'C:\\Users\\<name>\\AppData\\Local' }, platform: 'win32' })).toBe(
      'C:\\Users\\<name>\\AppData\\Local\\hermes'
    )
    expect(hermesHome({ home: '/home/user', env: {}, platform: 'linux' })).toBe('/home/user/.hermes')
  })

  it('sends frames the Hermes parser reads as calls with their files', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    addSession(dbPath, { id: 'ses-1', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('patch', { path: 'src/math.js' }, 'c1')], timestamp: 6001 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'tool', content: 'ok', toolCallId: 'c1', toolName: 'patch', timestamp: 6002 })
    reader.tick()

    const parser = createHermesParser({ rootName: 'project', rootPath: projectRoot, files: ['src/math.js'], dirs: ['src'], agentKey: 'hermes-session' })
    const activities = []
    for (const frame of frames) activities.push(...parser.push(frame.payload.chunk, Date.parse(frame.payload.ts)))
    activities.push(...parser.flush(20000))
    expect(activities.filter((activity) => activity.type === 'tool.start')[0]).toMatchObject({
      tool: 'edit',
      label: 'edit src/math.js',
      touches: [{ path: 'src/math.js', mode: 'write', kind: 'file' }],
    })
    expect(activities.filter((activity) => activity.type === 'tool.end')).toEqual([{ time: Date.parse(frames[frames.length - 1].payload.ts), type: 'tool.end', id: 'c1', ok: true }])
  })

  it('gives two reader lifetimes over one database different run ids', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const clock = { value: 5000 }
    addSession(dbPath, { id: 'ses-1', cwd: projectRoot, startedAt: 4000, lastActivity: 5500 })

    const first = startReader({ dbPath, projectRoot, runsFolder, clock })
    first.reader.tick()
    addMessage(dbPath, { sessionId: 'ses-1', role: 'user', content: 'Go.', timestamp: 5500 })
    first.reader.tick()
    const firstRun = statusFrames(first.frames)[0].payload.runId

    clock.value += 1000
    touchSession(dbPath, 'ses-1', 6500)
    const second = startReader({ dbPath, projectRoot, runsFolder, clock })
    second.reader.tick()
    addMessage(dbPath, { sessionId: 'ses-1', role: 'user', content: 'Go again.', timestamp: 6500 })
    second.reader.tick()
    const secondRun = statusFrames(second.frames)[0].payload.runId

    expect(firstRun).toMatch(/^ses-1:[0-9a-f]{8}:1$/)
    expect(secondRun).toMatch(/^ses-1:[0-9a-f]{8}:1$/)
    expect(firstRun).not.toBe(secondRun)
  })

  it('names the agent row the room shows', () => {
    expect(HERMES_SESSION_AGENT).toEqual({
      id: 'agent-hermes-session',
      key: 'hermes-session',
      name: 'Hermes session',
      adapterType: 'hermes_local',
      parser: 'hermes',
      role: null,
    })
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader } = startReader({ dbPath, projectRoot, runsFolder })
    expect(reader.agents).toEqual([HERMES_SESSION_AGENT])
  })

  it('registers the reader as the Hermes harness half', async () => {
    const { harnessByKey } = await import('../server/harnesses/index.js')
    expect(harnessByKey.hermes.createSessionsReader).toBe(createHermesSessionsReader)
    const { SESSION_HARNESSES } = await import('../server/harnesses/index.js')
    expect(SESSION_HARNESSES.some((harness) => harness.key === 'hermes')).toBe(true)
  })

  it('forwards MCP server names from structured tool results so underscore servers stay intact', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    addSession(dbPath, { id: 'ses-mcp', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-mcp', role: 'assistant', calls: [call('mcp_list_tools', {}, 'c1')], timestamp: 6001 })
    addMessage(dbPath, {
      sessionId: 'ses-mcp',
      role: 'tool',
      content: JSON.stringify({ tools: [{ server: 'node_repl', name: 'js' }] }),
      toolCallId: 'c1',
      toolName: 'mcp_list_tools',
      timestamp: 6002,
    })
    addMessage(dbPath, { sessionId: 'ses-mcp', role: 'assistant', calls: [call('mcp_node_repl_js', { code: '1 + 1' }, 'c2')], timestamp: 6003 })
    addMessage(dbPath, { sessionId: 'ses-mcp', role: 'tool', content: '2', toolCallId: 'c2', toolName: 'mcp_node_repl_js', timestamp: 6004 })
    addMessage(dbPath, { sessionId: 'ses-mcp', role: 'assistant', calls: [call('read_file', { path: 'mcp.json' }, 'c3')], timestamp: 6005 })
    addMessage(dbPath, {
      sessionId: 'ses-mcp',
      role: 'tool',
      content: JSON.stringify({ servers: ['ignored_file_server'] }),
      toolCallId: 'c3',
      toolName: 'read_file',
      timestamp: 6006,
    })
    reader.tick()

    const sent = lines(frames)
    expect(sent).toContainEqual({ hermes: 'tools', servers: ['node_repl'] })
    expect(sent.filter((entry) => entry.hermes === 'tools')).toEqual([{ hermes: 'tools', servers: ['node_repl'] }])

    const parser = createHermesParser({ rootName: 'project', rootPath: projectRoot, files: ['mcp.json'], dirs: [], agentKey: 'hermes-session' })
    const activities = []
    for (const frame of logFrames(frames)) activities.push(...parser.push(frame.payload.chunk, Date.parse(frame.payload.ts)))
    const nodeCall = activities.find((activity) => activity.type === 'tool.start' && activity.id === 'c2')
    expect(nodeCall).toMatchObject({ tool: 'mcp', label: 'mcp node_repl js' })
    expect(callPlace(nodeCall)).toEqual({ kind: 'mcp', server: 'node_repl' })

    addMessage(dbPath, { sessionId: 'ses-mcp', role: 'user', content: 'Run again.', timestamp: 6010 })
    addMessage(dbPath, { sessionId: 'ses-mcp', role: 'assistant', calls: [call('mcp_node_repl_js', { code: '2 + 2' }, 'c4')], timestamp: 6011 })
    reader.tick()

    const secondRunId = statusFrames(frames).filter((frame) => frame.payload.status === 'running')[1].payload.runId
    const secondRunFrames = logFrames(frames).filter((frame) => frame.payload.runId === secondRunId)
    const secondParser = createHermesParser({ rootName: 'project', rootPath: projectRoot, files: [], dirs: [], agentKey: 'hermes-session' })
    const secondActivities = []
    for (const frame of secondRunFrames) secondActivities.push(...secondParser.push(frame.payload.chunk, Date.parse(frame.payload.ts)))
    const secondCall = secondActivities.find((activity) => activity.type === 'tool.start' && activity.id === 'c4')
    expect(secondCall).toMatchObject({ tool: 'mcp', label: 'mcp node_repl js' })
    expect(callPlace(secondCall)).toEqual({ kind: 'mcp', server: 'node_repl' })
  })

  it('reads mcp__SERVER__TOOL prefixes from tool objects when server is omitted', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder })
    reader.tick()

    addSession(dbPath, { id: 'ses-mcp-prefix', cwd: projectRoot })
    addMessage(dbPath, { sessionId: 'ses-mcp-prefix', role: 'assistant', calls: [call('mcp_list_tools', {}, 'c1')], timestamp: 7001 })
    addMessage(dbPath, {
      sessionId: 'ses-mcp-prefix',
      role: 'tool',
      content: JSON.stringify({ tools: [{ name: 'mcp__node_repl__js' }] }),
      toolCallId: 'c1',
      toolName: 'mcp_list_tools',
      timestamp: 7002,
    })
    addMessage(dbPath, { sessionId: 'ses-mcp-prefix', role: 'assistant', calls: [call('mcp_node_repl_js', { code: '1 + 1' }, 'c2')], timestamp: 7003 })
    reader.tick()

    expect(lines(frames)).toContainEqual({ hermes: 'tools', servers: ['node_repl'] })
    const parser = createHermesParser({ rootName: 'project', rootPath: projectRoot, files: [], dirs: [], agentKey: 'hermes-session' })
    const activities = []
    for (const frame of logFrames(frames)) activities.push(...parser.push(frame.payload.chunk, Date.parse(frame.payload.ts)))
    const nodeCall = activities.find((activity) => activity.type === 'tool.start' && activity.id === 'c2')
    expect(nodeCall).toMatchObject({ tool: 'mcp', label: 'mcp node_repl js' })
    expect(callPlace(nodeCall)).toEqual({ kind: 'mcp', server: 'node_repl' })
  })

  it('retires an idle session past retention and resumes from its last message id without replay', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const clock = { value: 5000 }
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder, clock })
    reader.tick()

    addSession(dbPath, { id: 'ses-1', cwd: projectRoot, startedAt: 6000, endedAt: 6100 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'old.js' }, 'c1')], timestamp: 6001 })
    addMessage(dbPath, { sessionId: 'ses-1', role: 'tool', content: 'ok', toolCallId: 'c1', toolName: 'read_file', timestamp: 6002 })
    reader.tick()
    expect(reader.sessions().has('ses-1')).toBe(true)
    const before = lines(frames).length
    expect(before).toBe(2)

    clock.value += 60 * 60 * 1000
    reader.tick()
    expect(reader.sessions().has('ses-1')).toBe(false)
    expect(reader.retired().has('ses-1')).toBe(true)

    reader.tick()
    expect(reader.sessions().has('ses-1')).toBe(false)
    expect(lines(frames)).toHaveLength(before)

    const resumedAt = clock.value + 1000
    touchSession(dbPath, 'ses-1', resumedAt, null)
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'new.js' }, 'c2')], timestamp: resumedAt })
    reader.tick()

    expect(reader.sessions().has('ses-1')).toBe(true)
    expect(reader.retired().has('ses-1')).toBe(false)
    expect(lines(frames).slice(before)).toEqual([
      { hermes: 'call', id: 'c2', name: 'read_file', args: { path: 'new.js' } },
    ])
  })

  it('caps retired sessions at 200 and does not replay an evicted session when it stays idle or resumes', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const clock = { value: 5000 }
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder, clock, retentionMs: 10000 })
    reader.tick()

    withDb(dbPath, (db) => {
      const addSess = db.prepare(
        'INSERT INTO sessions (id, source, model, parent_session_id, started_at, ended_at, cwd, git_repo_root, last_activity_at, title) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      const addMsg = db.prepare(
        'INSERT INTO messages (session_id, role, content, tool_calls, tool_call_id, tool_name, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      db.exec('BEGIN')
      for (let i = 1; i <= 205; i += 1) {
        const id = `ses-${i}`
        const stamp = new Date(6000 + i).toISOString()
        addSess.run(id, 'cli', 'm', null, stamp, stamp, projectRoot, '', stamp, '')
        addMsg.run(id, 'assistant', '', JSON.stringify([call('read_file', { path: `f${i}.js` }, `c-${i}`)]), null, null, 6000 + i)
        addMsg.run(id, 'tool', 'ok', null, `c-${i}`, 'read_file', 6000 + i)
      }
      db.exec('COMMIT')
    })
    reader.tick()
    expect(reader.sessions().size).toBe(205)
    const before = lines(frames).length
    expect(before).toBe(410)

    clock.value += 10000
    reader.tick()
    expect(reader.sessions().size).toBe(0)
    expect(reader.retired().size).toBe(200)
    expect(reader.retired().has('ses-1')).toBe(false)
    expect(reader.retired().has('ses-205')).toBe(true)

    reader.tick()
    expect(reader.sessions().size).toBe(0)
    expect(lines(frames)).toHaveLength(before)

    const resumedAt = clock.value + 1000
    touchSession(dbPath, 'ses-1', resumedAt, null)
    addMessage(dbPath, { sessionId: 'ses-1', role: 'assistant', calls: [call('read_file', { path: 'resumed.js' }, 'c-resumed')], timestamp: resumedAt })
    reader.tick()

    expect(reader.sessions().has('ses-1')).toBe(true)
    expect(lines(frames).slice(before)).toEqual([
      { hermes: 'call', id: 'c-resumed', name: 'read_file', args: { path: 'resumed.js' } },
    ])
  })

  it('retires idle child sessions while their root stays open and resumes them without replay', () => {
    const { projectRoot, runsFolder, dbPath } = setup()
    const clock = { value: 5000 }
    const { reader, frames } = startReader({ dbPath, projectRoot, runsFolder, clock, retentionMs: 10000 })
    reader.tick()

    addSession(dbPath, { id: 'ses-root', cwd: projectRoot, startedAt: 6000 })
    addSession(dbPath, { id: 'sub-old', parent: 'ses-root', source: 'subagent', title: 'worker-old', startedAt: 6000 })
    addMessage(dbPath, { sessionId: 'sub-old', role: 'assistant', calls: [call('read_file', { path: 'a.js' }, 'old-call')], timestamp: 6001 })
    addMessage(dbPath, { sessionId: 'sub-old', role: 'tool', content: 'ok', toolCallId: 'old-call', toolName: 'read_file', timestamp: 6002 })
    reader.tick()
    expect(reader.sessions().has('sub-old')).toBe(true)

    clock.value += 5000
    addMessage(dbPath, { sessionId: 'ses-root', role: 'assistant', calls: [call('read_file', { path: 'r1.js' }, 'root-1')], timestamp: clock.value })
    reader.tick()

    clock.value += 5000
    reader.tick()
    expect(reader.sessions().has('ses-root')).toBe(true)
    expect(reader.sessions().has('sub-old')).toBe(false)
    expect(reader.retired().has('sub-old')).toBe(true)

    const before = lines(frames).length
    const resumedAt = clock.value + 1000
    touchSession(dbPath, 'sub-old', resumedAt, null)
    addMessage(dbPath, { sessionId: 'sub-old', role: 'assistant', calls: [call('read_file', { path: 'b.js' }, 'new-call')], timestamp: resumedAt })
    reader.tick()

    expect(reader.sessions().has('sub-old')).toBe(true)
    expect(lines(frames).slice(before)).toEqual([
      { hermes: 'call', id: 'new-call', name: 'read_file', args: { path: 'b.js' }, agent: 'sub-old', agentName: 'worker-old' },
    ])
  })
})
