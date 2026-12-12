import { appendFileSync, mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COPILOT_SESSION_AGENT, createCopilotSessionsReader } from '../server/copilot-sessions.js'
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

function makeReader({ projectRoot, home, copilotHome, env, runs, frames, now, quietMs, idleMs, idlePollMs }) {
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

  it('reads from COPILOT_HOME, skips symbolic links outside session-state and ignores config or token files', () => {
    const { base, projectRoot, runs } = setup()
    const customCopilotHome = join(base, 'custom-copilot')
    const stateRoot = join(customCopilotHome, 'session-state')
    mkdirSync(stateRoot, { recursive: true })
    writeFileSync(join(customCopilotHome, 'config.json'), '{not-valid-json-must-not-be-read')
    writeFileSync(join(customCopilotHome, 'auth-token.json'), '{not-valid-json-must-not-be-read')

    const outsideDir = join(base, 'outside-session')
    mkdirSync(outsideDir, { recursive: true })
    writeFileSync(join(outsideDir, 'workspace.yaml'), `id: link-session\ncwd: ${projectRoot}\n`)
    writeFileSync(join(outsideDir, 'events.jsonl'), jsonLines([
      eventLine('session.start', { sessionId: 'link-session', context: { cwd: projectRoot } }),
      eventLine('user.message', { content: 'Outside' }),
    ]))
    try {
      symlinkSync(outsideDir, join(stateRoot, 'link-session'))
    } catch {
      return
    }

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
  })
})
