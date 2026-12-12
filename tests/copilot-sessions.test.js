import { appendFileSync, mkdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COPILOT_SESSION_AGENT, createCopilotSessionsReader } from '../server/copilot-sessions.js'
import { laneLockText } from '../src/briefs/run.js'
import { createPipeline } from '../src/model/pipeline.js'
import { makeTempDir } from './helpers/tempRoot.js'

const cleanups = []

afterEach(() => {
  while (cleanups.length > 0) {
    try {
      cleanups.pop()()
    } catch {}
  }
})

function tempDir(prefix = 'mr-copilot-session-') {
  const dir = makeTempDir(prefix)
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

function setup() {
  const base = tempDir()
  const projectRoot = join(base, 'work', 'app')
  const home = join(base, 'home')
  const runs = join(base, 'runs')
  const stateRoot = join(home, '.copilot', 'session-state')
  mkdirSync(projectRoot, { recursive: true })
  mkdirSync(stateRoot, { recursive: true })
  mkdirSync(runs, { recursive: true })
  return { base, projectRoot, home, runs, stateRoot }
}

let clock = Date.UTC(2026, 11, 12, 12, 0, 0)
function stamp() {
  clock += 1000
  return new Date(clock).toISOString()
}

function makeSessionFolder(stateRoot, sessionId, { cwd, omitWorkspace = false } = {}) {
  const folder = join(stateRoot, sessionId)
  mkdirSync(folder, { recursive: true })
  if (!omitWorkspace) {
    const lines = [`id: ${sessionId}`]
    if (cwd !== undefined) lines.push(`cwd: ${cwd}`)
    lines.push(`created_at: ${stamp()}`, `updated_at: ${stamp()}`)
    writeFileSync(join(folder, 'workspace.yaml'), `${lines.join('\n')}\n`)
  }
  return { folder, eventsPath: join(folder, 'events.jsonl') }
}

function eventLine(type, data = {}) {
  return {
    type,
    id: `evt-${clock}`,
    timestamp: stamp(),
    parentId: null,
    data,
  }
}

function jsonLines(items) {
  return items.map((item) => `${JSON.stringify(item)}\n`).join('')
}

function makeReader({ projectRoot, home, copilotHome, env, runs, frames, now, quietMs, idleMs, idlePollMs, laneHoldMs, statFile }) {
  const reader = createCopilotSessionsReader({
    projectRoot,
    home,
    copilotHome,
    env,
    runsFolder: runs,
    now,
    quietMs,
    idleMs,
    idlePollMs,
    laneHoldMs,
    statFile,
    emit: (frame) => frames.push(frame),
  })
  cleanups.push(() => reader.stop())
  return reader
}

function logFrames(frames) {
  return frames.filter((frame) => frame.type === 'heartbeat.run.log')
}

function chunks(frames) {
  return logFrames(frames).map((frame) => JSON.parse(frame.payload.chunk))
}

function statusFrames(frames) {
  return frames.filter((frame) => frame.type === 'heartbeat.run.status')
}

describe('copilot sessions reader', () => {
  it('follows a project session, emits tool calls for the copilot parser and ends on session.idle', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    const sessionId = 'copilot-proj-1'
    const subCwd = join(projectRoot, 'src')
    const { eventsPath } = makeSessionFolder(stateRoot, sessionId, { cwd: subCwd })
    const readFile = join(projectRoot, 'src', 'app.js')
    const editedFile = join(projectRoot, 'src', 'app.js')
    const createdFile = join(projectRoot, 'src', 'new.js')

    writeFileSync(eventsPath, jsonLines([
      eventLine('session.start', { sessionId, context: { cwd: subCwd } }),
      eventLine('user.message', { content: 'Update app.js' }),
      eventLine('assistant.turn_start', { turnId: '0' }),
      eventLine('tool.execution_start', {
        toolCallId: 'call-1',
        toolName: 'powershell',
        arguments: { command: 'npm test' },
      }),
      eventLine('tool.execution_complete', {
        toolCallId: 'call-1',
        success: true,
        result: { content: 'ok' },
      }),
      eventLine('tool.execution_start', {
        toolCallId: 'call-2',
        toolName: 'view',
        arguments: { path: readFile },
      }),
      eventLine('tool.execution_complete', {
        toolCallId: 'call-2',
        success: true,
      }),
      eventLine('tool.execution_start', {
        toolCallId: 'call-3',
        toolName: 'str_replace',
        arguments: { path: editedFile },
      }),
      eventLine('tool.execution_complete', {
        toolCallId: 'call-3',
        success: true,
      }),
      eventLine('tool.execution_start', {
        toolCallId: 'call-4',
        toolName: 'create',
        arguments: { path: createdFile },
      }),
      eventLine('tool.execution_complete', {
        toolCallId: 'call-4',
        success: true,
      }),
      eventLine('tool.execution_start', {
        toolCallId: 'call-5',
        toolName: 'web_search',
        arguments: { query: 'node test runner' },
      }),
      eventLine('tool.execution_complete', {
        toolCallId: 'call-5',
        success: true,
      }),
      eventLine('assistant.turn_end', { turnId: '0' }),
      eventLine('session.idle'),
    ]))

    reader.tick()

    expect(frames[0].type).toBe('heartbeat.run.queued')
    expect(frames[1].type).toBe('heartbeat.run.status')
    expect(frames[1].payload).toMatchObject({ status: 'running', agentId: COPILOT_SESSION_AGENT.id, session: sessionId })
    expect(frames.at(-1).type).toBe('heartbeat.run.status')
    expect(frames.at(-1).payload).toMatchObject({ status: 'succeeded', error: null })
    expect(reader.verifiedSessionIds().has(sessionId)).toBe(true)

    const sent = chunks(frames)
    expect(sent[0]).toEqual({ type: 'session.start' })
    expect(sent.at(-1)).toEqual({ type: 'session.completed' })

    const pipeline = createPipeline({
      agents: [COPILOT_SESSION_AGENT],
      tree: { rootName: 'app', rootPath: projectRoot, files: ['src/app.js'], dirs: ['src'] },
    })
    const activities = frames.flatMap((frame) => pipeline.push(frame))
    expect(activities.some((a) => a.type === 'run.start' && a.agent === 'copilot-session')).toBe(true)
    expect(activities.some((a) => a.type === 'tool.start' && a.tool === 'shell' && a.label === '$ npm test')).toBe(true)
    expect(activities.some((a) => a.type === 'tool.start' && a.tool === 'read' && a.touches.some((t) => t.path === 'src/app.js'))).toBe(true)
    expect(activities.some((a) => a.type === 'tool.start' && a.tool === 'edit' && a.touches.some((t) => t.path === 'src/app.js'))).toBe(true)
    expect(activities.some((a) => a.type === 'tool.start' && a.tool === 'write' && a.touches.some((t) => t.path === 'src/new.js'))).toBe(true)
    expect(activities.some((a) => a.type === 'tool.start' && a.tool === 'web' && a.label === 'node test runner')).toBe(true)
    expect(activities.some((a) => a.type === 'run.end' && a.ok === true)).toBe(true)
  })

  it('ignores sessions for another folder including a sibling with matching prefix', () => {
    const { base, projectRoot, home, runs, stateRoot } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    const otherFolder = join(base, 'work', 'other')
    const siblingFolder = join(base, 'work', 'app-old')

    const s1 = makeSessionFolder(stateRoot, 'copilot-other-1', { cwd: otherFolder })
    writeFileSync(s1.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: 'copilot-other-1', context: { cwd: otherFolder } }),
      eventLine('user.message', { content: 'Check files' }),
      eventLine('tool.execution_start', { toolCallId: 'c1', toolName: 'bash', arguments: { command: 'ls' } }),
      eventLine('tool.execution_complete', { toolCallId: 'c1', success: true }),
    ]))

    const s2 = makeSessionFolder(stateRoot, 'copilot-sibling-1', { omitWorkspace: true })
    writeFileSync(s2.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: 'copilot-sibling-1', context: { cwd: siblingFolder } }),
      eventLine('user.message', { content: 'Check sibling' }),
      eventLine('tool.execution_start', { toolCallId: 'c2', toolName: 'bash', arguments: { command: 'dir' } }),
      eventLine('tool.execution_complete', { toolCallId: 'c2', success: true }),
    ]))

    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().size).toBe(0)
  })

  it('skips sessions whose id a lane run recorded in meta or log', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    writeFileSync(
      join(runs, 'copilot-P1-20261212-120000.meta.json'),
      `${JSON.stringify({ lane: 'copilot', harness: 'copilot', project: projectRoot, sessionId: 'lane-uuid-1' })}\n`
    )
    writeFileSync(
      join(runs, 'copilot-P1-20261212-120000.log'),
      `${JSON.stringify({ type: 'session.start', data: { sessionId: 'copilot-from-log' } })}\n`
    )
    writeFileSync(
      join(runs, 'copilot-P2-20261212-120500.meta.json'),
      `${JSON.stringify({ lane: 'copilot', harness: 'copilot', project: projectRoot, sessionId: 'copilot-from-meta' })}\n`
    )

    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    const s1 = makeSessionFolder(stateRoot, 'copilot-from-log', { cwd: projectRoot })
    writeFileSync(s1.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: 'copilot-from-log', context: { cwd: projectRoot } }),
      eventLine('user.message', { content: 'Run tests' }),
      eventLine('tool.execution_start', { toolCallId: 'c1', toolName: 'bash', arguments: { command: 'npm test' } }),
    ]))

    const s2 = makeSessionFolder(stateRoot, 'copilot-from-meta', { cwd: projectRoot })
    writeFileSync(s2.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: 'copilot-from-meta', context: { cwd: projectRoot } }),
      eventLine('user.message', { content: 'Run build' }),
      eventLine('tool.execution_start', { toolCallId: 'c2', toolName: 'bash', arguments: { command: 'npm run build' } }),
    ]))

    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().size).toBe(0)
  })

  it('reads appended lines from the saved offset without replaying earlier history', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    const sessionId = 'copilot-append-1'
    const { eventsPath } = makeSessionFolder(stateRoot, sessionId, { cwd: projectRoot })
    writeFileSync(eventsPath, jsonLines([
      eventLine('session.start', { sessionId, context: { cwd: projectRoot } }),
      eventLine('user.message', { content: 'Old turn' }),
      eventLine('tool.execution_start', { toolCallId: 'old-cmd', toolName: 'bash', arguments: { command: 'git status' } }),
      eventLine('tool.execution_complete', { toolCallId: 'old-cmd', success: true }),
      eventLine('session.idle'),
    ]))

    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().has(sessionId)).toBe(true)

    appendFileSync(eventsPath, jsonLines([
      eventLine('user.message', { content: 'New turn' }),
      eventLine('tool.execution_start', { toolCallId: 'new-cmd', toolName: 'bash', arguments: { command: 'npm run build' } }),
    ]))
    reader.tick()

    const sent = chunks(frames)
    expect(sent).toHaveLength(2)
    expect(sent[0]).toEqual({ type: 'session.start' })
    expect(sent[1]).toMatchObject({ type: 'tool.execution_start', toolCallId: 'new-cmd', toolName: 'bash', parameters: { command: 'npm run build' } })
    expect(JSON.stringify(sent)).not.toContain('old-cmd')

    appendFileSync(eventsPath, jsonLines([
      eventLine('tool.execution_complete', { toolCallId: 'new-cmd', success: true }),
      eventLine('session.idle'),
    ]))
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running', 'succeeded'])
  })

  it('holds a torn last line until its newline arrives', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    const sessionId = 'copilot-torn-1'
    const { eventsPath } = makeSessionFolder(stateRoot, sessionId, { cwd: projectRoot })
    const first = JSON.stringify(eventLine('session.start', { sessionId, context: { cwd: projectRoot } }))
    const second = JSON.stringify(eventLine('user.message', { content: 'Check node' }))
    const third = JSON.stringify(eventLine('tool.execution_start', {
      toolCallId: 'cmd-1',
      toolName: 'bash',
      arguments: { command: 'node -v' },
    }))

    writeFileSync(eventsPath, `${first}\n${second}\n${third.slice(0, 28)}`)
    reader.tick()

    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running'])
    expect(chunks(frames)).toEqual([{ type: 'session.start' }])

    appendFileSync(eventsPath, `${third.slice(28)}\n`)
    reader.tick()

    expect(chunks(frames)).toHaveLength(2)
    expect(chunks(frames)[1]).toMatchObject({
      type: 'tool.execution_start',
      toolCallId: 'cmd-1',
      toolName: 'bash',
      parameters: { command: 'node -v' },
    })
  })

  it('ends after the shared quiet time and holds an open call until thirty quiet minutes pass', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames, now: () => time, quietMs: 30000 })
    reader.tick()

    const sessionId = 'copilot-quiet-1'
    const { eventsPath } = makeSessionFolder(stateRoot, sessionId, { cwd: projectRoot })
    writeFileSync(eventsPath, jsonLines([
      eventLine('session.start', { sessionId, context: { cwd: projectRoot } }),
      eventLine('user.message', { content: 'Run test' }),
      eventLine('tool.execution_start', { toolCallId: 'call-open', toolName: 'bash', arguments: { command: 'npm test' } }),
    ]))
    reader.tick()

    time += 60000
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running'])

    appendFileSync(eventsPath, jsonLines([
      eventLine('tool.execution_complete', { toolCallId: 'call-open', success: true }),
    ]))
    reader.tick()

    time += 29999
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running'])

    time += 1
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running', 'succeeded'])

    const secondId = 'copilot-open-timeout'
    const second = makeSessionFolder(stateRoot, secondId, { cwd: projectRoot })
    writeFileSync(second.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: secondId, context: { cwd: projectRoot } }),
      eventLine('tool.execution_start', { toolCallId: 'call-stuck', toolName: 'bash', arguments: { command: 'sleep 60' } }),
    ]))
    reader.tick()

    time += 30 * 60 * 1000
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running', 'succeeded', 'running', 'succeeded'])
  })

  it('reads from COPILOT_HOME and ignores config or token files without returning early', () => {
    const { base, projectRoot, runs } = setup()
    const customCopilotHome = join(base, 'custom-copilot')
    const stateRoot = join(customCopilotHome, 'session-state')
    mkdirSync(stateRoot, { recursive: true })
    writeFileSync(join(customCopilotHome, 'config.json'), '{not-valid-json-must-not-be-read')
    writeFileSync(join(customCopilotHome, 'auth-token.json'), '{not-valid-json-must-not-be-read')

    const frames = []
    const reader = makeReader({ projectRoot, env: { COPILOT_HOME: customCopilotHome }, runs, frames })
    reader.tick()
    expect(frames).toEqual([])

    const realSession = makeSessionFolder(stateRoot, 'copilot-env-1', { cwd: projectRoot })
    writeFileSync(join(realSession.folder, 'config.json'), '{not-valid-json')
    writeFileSync(join(realSession.folder, 'credential.json'), '{not-valid-json')
    writeFileSync(realSession.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: 'copilot-env-1', context: { cwd: projectRoot } }),
      eventLine('user.message', { content: 'Real' }),
      eventLine('session.idle'),
    ]))
    const later = new Date(Date.now() + 60000)
    utimesSync(stateRoot, later, later)
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running', 'succeeded'])
    expect(reader.verifiedSessionIds().has('copilot-env-1')).toBe(true)
  })

  it('skips symbolic links pointing outside session-state', () => {
    const { base, projectRoot, home, runs, stateRoot } = setup()
    const outsideDir = join(base, 'outside-session')
    mkdirSync(outsideDir, { recursive: true })
    writeFileSync(join(outsideDir, 'workspace.yaml'), `id: link-session\ncwd: ${projectRoot}\n`)
    writeFileSync(join(outsideDir, 'events.jsonl'), jsonLines([
      eventLine('session.start', { sessionId: 'link-session', context: { cwd: projectRoot } }),
      eventLine('user.message', { content: 'Outside' }),
    ]))
    symlinkSync(outsideDir, join(stateRoot, 'link-session'), process.platform === 'win32' ? 'junction' : 'dir')

    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().size).toBe(0)
  })

  it('re-probes a same-mtime log, inspects the log tail, and stops polling ended runs', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    const log1 = join(runs, 'copilot-P1-20261212-120000.log')
    const meta1 = join(runs, 'copilot-P1-20261212-120000.meta.json')
    writeFileSync(meta1, `${JSON.stringify({ lane: 'copilot', harness: 'copilot', project: projectRoot })}\n`)
    writeFileSync(log1, '')

    const log2 = join(runs, 'copilot-P2-20261212-120100.log')
    const meta2 = join(runs, 'copilot-P2-20261212-120100.meta.json')
    writeFileSync(meta2, `${JSON.stringify({ lane: 'copilot', harness: 'copilot', project: projectRoot })}\n`)
    const filler = `${JSON.stringify({ type: 'assistant.message', data: { content: 'x'.repeat(2000) } })}\n`.repeat(22)
    writeFileSync(log2, `${filler}${JSON.stringify({ type: 'result', sessionId: 'copilot-tail-id' })}\n`)

    const log3 = join(runs, 'copilot-P3-20261212-120200.log')
    const meta3 = join(runs, 'copilot-P3-20261212-120200.meta.json')
    writeFileSync(meta3, `${JSON.stringify({ lane: 'copilot', harness: 'copilot', project: projectRoot })}\n`)
    writeFileSync(log3, 'exited early\n')
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({ lane: 'copilot', log: log3, exitCode: 1 })}\n`)

    const logStats = new Map()
    const frames = []
    const reader = makeReader({
      projectRoot,
      home,
      runs,
      frames,
      statFile: (target) => {
        const real = statSync(target)
        if (target === log1 || target === log2 || target === log3) {
          logStats.set(target, (logStats.get(target) ?? 0) + 1)
          return { ...real, mtimeMs: 5000 }
        }
        return real
      },
    })
    reader.tick()

    logStats.clear()
    writeFileSync(log1, `${JSON.stringify({ type: 'session.start', data: { sessionId: 'copilot-same-tick' } })}\n`)
    for (const id of ['copilot-same-tick', 'copilot-tail-id']) {
      const folder = makeSessionFolder(stateRoot, id, { cwd: projectRoot })
      writeFileSync(folder.eventsPath, jsonLines([
        eventLine('session.start', { sessionId: id, context: { cwd: projectRoot } }),
        eventLine('user.message', { content: 'Run check' }),
      ]))
    }
    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().size).toBe(0)
    expect(logStats.get(log3) ?? 0).toBe(0)

    reader.tick()
    reader.tick()
    expect(logStats.get(log3) ?? 0).toBe(0)
  })

  it('holds a new session while an active project copilot lane lacks an id and releases when resolved or expired', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    let time = 1000
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames, now: () => time, laneHoldMs: 5000 })
    reader.tick()

    const logName = 'copilot-P1-20261212-120000.log'
    const metaPath = join(runs, 'copilot-P1-20261212-120000.meta.json')
    writeFileSync(join(runs, 'copilot.lock'), laneLockText({ pid: process.pid, folder: join(projectRoot, '.worktrees', 'copilot'), log: logName }))
    writeFileSync(metaPath, `${JSON.stringify({ lane: 'copilot', harness: 'copilot' })}\n`)

    const laneId = 'copilot-lane-live'
    const s1 = makeSessionFolder(stateRoot, laneId, { cwd: join(projectRoot, '.worktrees', 'copilot') })
    writeFileSync(s1.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: laneId, context: { cwd: join(projectRoot, '.worktrees', 'copilot') } }),
      eventLine('user.message', { content: 'Run test' }),
      eventLine('tool.execution_start', { toolCallId: 'c1', toolName: 'bash', arguments: { command: 'npm test' } }),
    ]))
    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().size).toBe(0)

    writeFileSync(metaPath, `${JSON.stringify({ lane: 'copilot', harness: 'copilot', sessionId: laneId })}\n`)
    time += 1000
    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().size).toBe(0)

    const log2 = 'copilot-P2-20261212-120200.log'
    writeFileSync(join(runs, 'copilot.lock'), laneLockText({ pid: process.pid, folder: projectRoot, log: log2 }))
    writeFileSync(join(runs, 'copilot-P2-20261212-120200.meta.json'), `${JSON.stringify({ lane: 'copilot', harness: 'copilot', project: projectRoot })}\n`)

    const ownerId = 'copilot-owner-held'
    const s2 = makeSessionFolder(stateRoot, ownerId, { cwd: projectRoot })
    writeFileSync(s2.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: ownerId, context: { cwd: projectRoot } }),
      eventLine('user.message', { content: 'Check status' }),
      eventLine('tool.execution_start', { toolCallId: 'c2', toolName: 'bash', arguments: { command: 'git status' } }),
    ]))
    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().has(ownerId)).toBe(false)

    time += 5000
    reader.tick()
    expect(reader.verifiedSessionIds().has(ownerId)).toBe(true)
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running'])
    expect(chunks(frames).some((item) => item.type === 'tool.execution_start' && item.parameters?.command === 'git status')).toBe(true)
  })

  it('evicts outside and skipped sessions after idleMs and drops their verified ids', () => {
    const { base, projectRoot, home, runs, stateRoot } = setup()
    writeFileSync(join(runs, 'copilot-skip.meta.json'), `${JSON.stringify({ lane: 'copilot', harness: 'copilot', sessionId: 'copilot-skip-1' })}\n`)
    let time = 1000
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames, now: () => time, idleMs: 5000 })

    const sOut = makeSessionFolder(stateRoot, 'copilot-outside-1', { cwd: join(base, 'other') })
    writeFileSync(sOut.eventsPath, jsonLines([eventLine('session.start', { sessionId: 'copilot-outside-1', context: { cwd: join(base, 'other') } })]))
    const sSkip = makeSessionFolder(stateRoot, 'copilot-skip-1', { cwd: projectRoot })
    writeFileSync(sSkip.eventsPath, jsonLines([eventLine('session.start', { sessionId: 'copilot-skip-1', context: { cwd: projectRoot } })]))
    const sIn = makeSessionFolder(stateRoot, 'copilot-inside-1', { cwd: projectRoot })
    writeFileSync(sIn.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: 'copilot-inside-1', context: { cwd: projectRoot } }),
      eventLine('user.message', { content: 'Done' }),
      eventLine('session.idle'),
    ]))

    reader.tick()
    expect(reader.sessions().size).toBe(3)
    expect(reader.verifiedSessionIds().has('copilot-inside-1')).toBe(true)

    time += 5000
    reader.tick()
    expect(reader.sessions().size).toBe(0)
    expect(reader.evicted().size).toBe(3)
    expect(reader.verifiedSessionIds().size).toBe(0)
  })

  it('caps forgotten at 200 entries and registers dropped untouched folders at EOF', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    const oldTime = new Date(Date.UTC(2026, 11, 12, 9, 0, 0))
    for (let i = 1; i <= 401; i += 1) {
      const id = `copilot-bulk-${String(i).padStart(3, '0')}`
      const { eventsPath } = makeSessionFolder(stateRoot, id, { cwd: projectRoot })
      writeFileSync(eventsPath, jsonLines([
        eventLine('session.start', { sessionId: id, context: { cwd: projectRoot } }),
        eventLine('user.message', { content: 'Old' }),
        eventLine('tool.execution_start', { toolCallId: `cmd-${i}`, toolName: 'bash', arguments: { command: 'echo ok' } }),
        eventLine('session.idle'),
      ]))
      utimesSync(eventsPath, oldTime, oldTime)
    }

    let time = 1000
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames, now: () => time, idleMs: 5000 })
    reader.tick()
    expect(reader.sessions().size).toBe(401)
    expect(frames).toEqual([])

    time += 5000
    reader.tick()
    expect(reader.evicted().size).toBe(200)
    expect(reader.forgotten().size).toBe(200)

    time += 1000
    reader.tick()
    expect(reader.forgotten().size).toBe(200)
    expect(frames).toEqual([])
  })

  it('clips large strings buffered in held before session meta resolves', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    const sessionId = 'copilot-clip-1'
    const { folder, eventsPath } = makeSessionFolder(stateRoot, sessionId, { omitWorkspace: true })
    const huge = 'x'.repeat(25000)
    writeFileSync(eventsPath, jsonLines([
      eventLine('tool.execution_start', { toolCallId: 'c1', toolName: 'bash', arguments: JSON.stringify({ command: 'npm test', pad: huge }) }),
      eventLine('tool.execution_complete', { toolCallId: 'c1', success: true, result: { content: huge } }),
    ]))
    reader.tick()

    const session = reader.sessions().get(folder)
    expect(session.held).toHaveLength(2)
    expect(session.held[0].data.arguments.pad.length).toBeLessThanOrEqual(2000)
    expect(session.held[1].data.result.content.length).toBeLessThanOrEqual(2000)

    appendFileSync(eventsPath, jsonLines([eventLine('session.start', { sessionId, context: { cwd: projectRoot } })]))
    reader.tick()
    expect(chunks(frames).some((item) => item.type === 'tool.execution_start' && item.parameters?.command === 'npm test')).toBe(true)
  })

  it('drops superseded folder-name ids and deleted sessions from verifiedSessionIds, and rejects relative cwd', () => {
    const { projectRoot, home, runs, stateRoot } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    const folderId = 'folder-temp-id'
    const realId = 'real-copilot-id'
    const { folder, eventsPath } = makeSessionFolder(stateRoot, folderId, { omitWorkspace: true })
    writeFileSync(join(folder, 'workspace.yaml'), `cwd: ${projectRoot}\n`)
    writeFileSync(eventsPath, jsonLines([
      eventLine('user.message', { content: 'Before start' }),
    ]))
    reader.tick()
    expect(reader.verifiedSessionIds().has(folderId)).toBe(true)

    appendFileSync(eventsPath, jsonLines([
      eventLine('session.start', { sessionId: realId, context: { cwd: projectRoot } }),
    ]))
    reader.tick()
    expect(reader.verifiedSessionIds().has(folderId)).toBe(false)
    expect(reader.verifiedSessionIds().has(realId)).toBe(true)

    rmSync(folder, { recursive: true, force: true })
    const later = new Date(Date.now() + 60000)
    utimesSync(stateRoot, later, later)
    reader.tick()
    expect(reader.verifiedSessionIds().has(realId)).toBe(false)

    const cwdReader = makeReader({ projectRoot: process.cwd(), home, runs, frames: [] })
    cwdReader.tick()
    const relSession = makeSessionFolder(stateRoot, 'copilot-relative-cwd', { cwd: '.' })
    writeFileSync(relSession.eventsPath, jsonLines([
      eventLine('session.start', { sessionId: 'copilot-relative-cwd', context: { cwd: '.' } }),
      eventLine('user.message', { content: 'Relative' }),
    ]))
    utimesSync(stateRoot, new Date(Date.now() + 120000), new Date(Date.now() + 120000))
    cwdReader.tick()
    expect(cwdReader.sessions().get(relSession.folder)?.decision).toBe('outside')
    expect(cwdReader.verifiedSessionIds().has('copilot-relative-cwd')).toBe(false)
  })
})
