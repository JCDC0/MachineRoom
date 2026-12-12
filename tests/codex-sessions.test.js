import { appendFileSync, mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CODEX_SESSION_AGENT, createCodexSessionsReader } from '../server/codex-sessions.js'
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

function tempDir(prefix = 'mr-codex-session-') {
  const dir = makeTempDir(prefix)
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

function setup() {
  const base = tempDir()
  const projectRoot = join(base, 'work', 'app')
  const home = join(base, 'home')
  const runs = join(base, 'runs')
  const dayDir = join(home, '.codex', 'sessions', '2026', '12', '12')
  mkdirSync(projectRoot, { recursive: true })
  mkdirSync(dayDir, { recursive: true })
  mkdirSync(runs, { recursive: true })
  return { base, projectRoot, home, runs, dayDir }
}

let clock = Date.UTC(2026, 11, 12, 10, 0, 0)
function stamp() {
  clock += 1000
  return new Date(clock).toISOString()
}

function rolloutPath(dayDir, threadId, timeTag = '2026-12-12T10-00-00') {
  return join(dayDir, `rollout-${timeTag}-${threadId}.jsonl`)
}

function metaLine(id, cwd, extra = {}) {
  return {
    timestamp: stamp(),
    type: 'session_meta',
    payload: { id, cwd, timestamp: stamp(), source: 'vscode', ...extra },
  }
}

function eventLine(payload) {
  return { timestamp: stamp(), type: 'event_msg', payload }
}

function responseLine(payload) {
  return { timestamp: stamp(), type: 'response_item', payload }
}

function jsonLines(items) {
  return items.map((item) => `${JSON.stringify(item)}\n`).join('')
}

function makeReader({ projectRoot, home, codexHome, env, runs, frames, now, quietMs, idleMs, idlePollMs }) {
  const reader = createCodexSessionsReader({
    projectRoot,
    home,
    codexHome,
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

describe('codex sessions reader', () => {
  it('follows a project rollout, emits tool calls for the codex parser and ends on task_complete', () => {
    const { projectRoot, home, runs, dayDir } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    const edited = join(projectRoot, 'src', 'app.js')
    const added = join(projectRoot, 'src', 'new.js')
    const subCwd = join(projectRoot, 'src')
    const threadId = 'thread-proj-1'
    const file = rolloutPath(dayDir, threadId)

    writeFileSync(file, jsonLines([
      metaLine(threadId, subCwd),
      eventLine({ type: 'task_started', turn_id: 'turn-1' }),
      responseLine({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Update app.js' }] }),
      responseLine({ type: 'custom_tool_call', call_id: 'c1', name: 'exec', input: 'run()' }),
      eventLine({
        type: 'item_completed',
        item: { type: 'CommandExecution', id: 'exec-1', command: 'npm test', cwd: projectRoot, status: 'completed', exit_code: 0 },
      }),
      responseLine({ type: 'custom_tool_call_output', call_id: 'c1', output: 'ok' }),
      responseLine({ type: 'custom_tool_call', call_id: 'c2', name: 'exec', input: 'patch()' }),
      eventLine({
        type: 'item_completed',
        item: {
          type: 'FileChange',
          id: 'fc-1',
          status: 'completed',
          changes: {
            [edited]: { type: 'update', unified_diff: '' },
            [added]: { type: 'add', content: '' },
          },
        },
      }),
      responseLine({ type: 'custom_tool_call_output', call_id: 'c2', output: 'ok' }),
      eventLine({
        type: 'item_completed',
        item: { type: 'Extension', kind: 'web.search', id: 'ws-1', query: 'node test runner' },
      }),
      eventLine({ type: 'task_complete', turn_id: 'turn-1' }),
    ]))

    reader.tick()

    expect(frames[0].type).toBe('heartbeat.run.queued')
    expect(frames[1].type).toBe('heartbeat.run.status')
    expect(frames[1].payload).toMatchObject({ status: 'running', agentId: CODEX_SESSION_AGENT.id, session: threadId })
    expect(frames.at(-1).type).toBe('heartbeat.run.status')
    expect(frames.at(-1).payload).toMatchObject({ status: 'succeeded', error: null })
    expect(reader.verifiedSessionIds().has(threadId)).toBe(true)

    const sent = chunks(frames)
    expect(sent.map((item) => item.type)).toEqual([
      'turn.started',
      'item.completed',
      'item.completed',
      'item.completed',
      'turn.completed',
    ])

    const pipeline = createPipeline({
      agents: [CODEX_SESSION_AGENT],
      tree: { rootName: 'app', rootPath: projectRoot, files: ['src/app.js'], dirs: ['src'] },
    })
    const activities = frames.flatMap((frame) => pipeline.push(frame))
    expect(activities.some((a) => a.type === 'run.start' && a.agent === 'codex-session')).toBe(true)
    expect(activities.some((a) => a.type === 'tool.start' && a.tool === 'shell' && a.label === '$ npm test')).toBe(true)
    expect(activities.some((a) => a.type === 'tool.start' && a.tool === 'write' && a.touches.some((t) => t.path === 'src/app.js'))).toBe(true)
    expect(activities.some((a) => a.type === 'tool.start' && a.tool === 'web' && a.label === 'node test runner')).toBe(true)
    expect(activities.some((a) => a.type === 'run.end' && a.ok === true)).toBe(true)
  })

  it('ignores rollouts for another folder including a sibling with matching prefix', () => {
    const { base, projectRoot, home, runs, dayDir } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    const otherFolder = join(base, 'work', 'other')
    const siblingFolder = join(base, 'work', 'app-old')
    writeFileSync(rolloutPath(dayDir, 'thread-other', '2026-12-12T10-01-00'), jsonLines([
      metaLine('thread-other', otherFolder),
      eventLine({ type: 'task_started' }),
      eventLine({ type: 'item_completed', item: { type: 'CommandExecution', id: 'e1', command: 'dir', status: 'completed', exit_code: 0 } }),
    ]))
    writeFileSync(rolloutPath(dayDir, 'thread-sibling', '2026-12-12T10-02-00'), jsonLines([
      metaLine('thread-sibling', siblingFolder),
      eventLine({ type: 'task_started' }),
      eventLine({ type: 'item_completed', item: { type: 'CommandExecution', id: 'e2', command: 'ls', status: 'completed', exit_code: 0 } }),
    ]))

    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().size).toBe(0)
  })

  it('skips rollouts whose thread id a lane run recorded in meta or log', () => {
    const { projectRoot, home, runs, dayDir } = setup()
    writeFileSync(
      join(runs, 'codex-P1-20261212-100000.meta.json'),
      `${JSON.stringify({ lane: 'codex', harness: 'codex', project: projectRoot, sessionId: 'lane-uuid-1' })}\n`
    )
    writeFileSync(
      join(runs, 'codex-P1-20261212-100000.log'),
      `${JSON.stringify({ type: 'thread.started', thread_id: 'thread-from-log' })}\n`
    )
    writeFileSync(
      join(runs, 'codex-P2-20261212-100500.meta.json'),
      `${JSON.stringify({ lane: 'codex', harness: 'codex', project: projectRoot, sessionId: 'thread-from-meta' })}\n`
    )

    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    writeFileSync(rolloutPath(dayDir, 'thread-from-log', '2026-12-12T10-00-00'), jsonLines([
      metaLine('thread-from-log', projectRoot),
      eventLine({ type: 'task_started' }),
      eventLine({ type: 'item_completed', item: { type: 'CommandExecution', id: 'e1', command: 'npm test', status: 'completed', exit_code: 0 } }),
    ]))
    writeFileSync(rolloutPath(dayDir, 'thread-from-meta', '2026-12-12T10-05-00'), jsonLines([
      metaLine('thread-from-meta', projectRoot),
      eventLine({ type: 'task_started' }),
      eventLine({ type: 'item_completed', item: { type: 'CommandExecution', id: 'e2', command: 'npm test', status: 'completed', exit_code: 0 } }),
    ]))

    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().size).toBe(0)
  })

  it('reads appended lines from the saved offset without replaying earlier history', () => {
    const { projectRoot, home, runs, dayDir } = setup()
    const threadId = 'thread-append-1'
    const file = rolloutPath(dayDir, threadId)
    writeFileSync(file, jsonLines([
      metaLine(threadId, projectRoot),
      eventLine({ type: 'task_started' }),
      eventLine({ type: 'item_completed', item: { type: 'CommandExecution', id: 'old-cmd', command: 'git status', status: 'completed', exit_code: 0 } }),
      eventLine({ type: 'task_complete' }),
    ]))

    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()
    expect(frames).toEqual([])
    expect(reader.verifiedSessionIds().has(threadId)).toBe(true)

    appendFileSync(file, jsonLines([
      eventLine({ type: 'task_started' }),
      eventLine({ type: 'item_completed', item: { type: 'CommandExecution', id: 'new-cmd', command: 'npm run build', status: 'completed', exit_code: 0 } }),
    ]))
    reader.tick()

    const sent = chunks(frames)
    expect(sent).toHaveLength(2)
    expect(sent[0]).toEqual({ type: 'turn.started' })
    expect(sent[1]).toMatchObject({ type: 'item.completed', item: { type: 'command_execution', command: 'npm run build' } })
    expect(JSON.stringify(sent)).not.toContain('old-cmd')

    appendFileSync(file, jsonLines([
      eventLine({ type: 'task_complete' }),
    ]))
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running', 'succeeded'])
  })

  it('holds a torn last line until its newline arrives', () => {
    const { projectRoot, home, runs, dayDir } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames })
    reader.tick()

    const threadId = 'thread-torn-1'
    const file = rolloutPath(dayDir, threadId)
    const first = JSON.stringify(metaLine(threadId, projectRoot))
    const second = JSON.stringify(eventLine({ type: 'task_started' }))
    const third = JSON.stringify(eventLine({
      type: 'item_completed',
      item: { type: 'CommandExecution', id: 'cmd-1', command: 'node -v', status: 'completed', exit_code: 0 },
    }))

    writeFileSync(file, `${first}\n${second}\n${third.slice(0, 28)}`)
    reader.tick()

    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running'])
    expect(chunks(frames)).toEqual([{ type: 'turn.started' }])

    appendFileSync(file, `${third.slice(28)}\n`)
    reader.tick()

    expect(chunks(frames)).toHaveLength(2)
    expect(chunks(frames)[1]).toMatchObject({ type: 'item.completed', item: { type: 'command_execution', command: 'node -v' } })
  })

  it('maps function_call and custom_tool_call lines and ends after the quiet time', () => {
    const { projectRoot, home, runs, dayDir } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames, now: () => time, quietMs: 30000 })
    reader.tick()

    const threadId = 'thread-fn-1'
    const file = rolloutPath(dayDir, threadId)
    writeFileSync(file, jsonLines([
      metaLine(threadId, projectRoot),
      responseLine({ type: 'message', role: 'user', content: 'Fix math' }),
      responseLine({ type: 'function_call', call_id: 'call-1', name: 'exec_command', arguments: JSON.stringify({ cmd: 'npm test', workdir: projectRoot }) }),
      responseLine({ type: 'function_call_output', call_id: 'call-1', output: 'ok' }),
      responseLine({ type: 'custom_tool_call', call_id: 'call-2', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/math.js\n*** End Patch' }),
      responseLine({ type: 'custom_tool_call_output', call_id: 'call-2', output: 'ok' }),
      responseLine({ type: 'function_call', call_id: 'call-3', name: 'mcp__docs__search', arguments: JSON.stringify({ query: 'frames' }) }),
      responseLine({ type: 'function_call_output', call_id: 'call-3', output: 'done' }),
    ]))
    reader.tick()

    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running'])
    expect(chunks(frames)).toHaveLength(6)
    expect(chunks(frames)[0]).toMatchObject({ type: 'item.started', item: { id: 'call-1', type: 'command_execution', command: 'npm test' } })
    expect(chunks(frames)[1]).toMatchObject({ type: 'item.completed', item: { id: 'call-1', type: 'command_execution' } })
    expect(chunks(frames)[2]).toMatchObject({ type: 'item.started', item: { id: 'call-2', type: 'file_change' } })
    expect(chunks(frames)[3]).toMatchObject({ type: 'item.completed', item: { id: 'call-2', type: 'file_change' } })
    expect(chunks(frames)[4]).toMatchObject({ type: 'item.started', item: { id: 'call-3', type: 'mcp_tool_call', server: 'docs', tool: 'search' } })
    expect(chunks(frames)[5]).toMatchObject({ type: 'item.completed', item: { id: 'call-3', type: 'mcp_tool_call' } })

    time += 29999
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running'])

    time += 1
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running', 'succeeded'])
  })

  it('keeps a run with an open call open past quietMs until thirty quiet minutes pass', () => {
    const { projectRoot, home, runs, dayDir } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, runs, frames, now: () => time, quietMs: 30000 })
    reader.tick()

    const threadId = 'thread-open-1'
    writeFileSync(rolloutPath(dayDir, threadId), jsonLines([
      metaLine(threadId, projectRoot),
      responseLine({ type: 'function_call', call_id: 'call-open', name: 'exec_command', arguments: JSON.stringify({ cmd: 'sleep 60' }) }),
    ]))
    reader.tick()

    time += 60000
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running'])

    time += 30 * 60 * 1000
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running', 'succeeded'])
  })

  it('reads from CODEX_HOME and skips symbolic links pointing outside sessions', () => {
    const { base, projectRoot, runs } = setup()
    const customCodexHome = join(base, 'custom-codex')
    const dayDir = join(customCodexHome, 'sessions', '2026', '12', '12')
    mkdirSync(dayDir, { recursive: true })
    const outsideFile = join(base, 'outside.jsonl')
    writeFileSync(outsideFile, jsonLines([
      metaLine('thread-link', projectRoot),
      eventLine({ type: 'task_started' }),
    ]))
    try {
      symlinkSync(outsideFile, rolloutPath(dayDir, 'thread-link', '2026-12-12T10-00-00'))
    } catch {
      return
    }

    const frames = []
    const reader = makeReader({ projectRoot, env: { CODEX_HOME: customCodexHome }, runs, frames })
    reader.tick()
    expect(frames).toEqual([])

    const realThread = 'thread-env-1'
    writeFileSync(rolloutPath(dayDir, realThread, '2026-12-12T10-01-00'), jsonLines([
      metaLine(realThread, projectRoot),
      eventLine({ type: 'task_started' }),
      eventLine({ type: 'task_complete' }),
    ]))
    const later = new Date(Date.now() + 60000)
    utimesSync(dayDir, later, later)
    reader.tick()
    expect(statusFrames(frames).map((frame) => frame.payload.status)).toEqual(['running', 'succeeded'])
  })
})
