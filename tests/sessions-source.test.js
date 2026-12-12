import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CODEX_SESSION_AGENT, createCodexSessionsReader } from '../server/codex-sessions.js'
import { COPILOT_SESSION_AGENT, createCopilotSessionsReader } from '../server/copilot-sessions.js'
import { SESSION_HARNESSES as SERVER_SESSION_HARNESSES, harnessByKey as serverHarnessByKey } from '../server/harnesses/index.js'
import { createOpencodeSessionsReader } from '../server/opencode-sessions.js'
import { createSessionsSource } from '../server/sessions-source.js'
import { SESSION_HARNESSES as CLIENT_SESSION_HARNESSES, harnessByKey as clientHarnessByKey } from '../src/harnesses/index.js'
import { makeTempDir } from './helpers/tempRoot.js'

const cleanups = []

afterEach(() => {
  while (cleanups.length > 0) {
    try {
      cleanups.pop()()
    } catch {}
  }
})

function fakeReader(key, sessions, open) {
  return () => ({
    agent: { id: `agent-${key}`, key, name: key },
    tick: () => {},
    stop: () => {},
    sessions: () => sessions,
    ...(open ? { open: () => open } : {}),
  })
}

describe('createSessionsSource sessionWorking', () => {
  it('returns true only when a reader for that key has a live session run', () => {
    const claudeSessions = new Map([['s1', { run: null }]])
    const opencodeSessions = new Map([['o1', { run: null }]])
    const source = createSessionsSource({
      projectRoot: '.',
      readers: [fakeReader('claude-session', claudeSessions), fakeReader('opencode-session', opencodeSessions)],
    })

    expect(source.sessionWorking('claude-session')).toBe(false)
    expect(source.sessionWorking('opencode-session')).toBe(false)
    expect(source.sessionWorking('missing')).toBe(false)

    claudeSessions.set('s1', { run: { runId: 'r1', open: true } })
    expect(source.sessionWorking('claude-session')).toBe(true)
    expect(source.sessionWorking('opencode-session')).toBe(false)

    claudeSessions.set('s1', { run: { runId: 'r1', open: false } })
    expect(source.sessionWorking('claude-session')).toBe(false)

    claudeSessions.set('s2', { run: { runId: 'r2' } })
    expect(source.sessionWorking('claude-session')).toBe(true)
  })

  it('reads opencode-session working state from the reader open() map', () => {
    const open = new Map()
    const source = createSessionsSource({
      projectRoot: '.',
      readers: [fakeReader('opencode-session', new Map([['o1', {}]]), open)],
    })

    expect(source.sessionWorking('opencode-session')).toBe(false)

    open.set('o1', { runId: 'o1:run' })
    expect(source.sessionWorking('opencode-session')).toBe(true)

    open.delete('o1')
    expect(source.sessionWorking('opencode-session')).toBe(false)
  })

  it('reports opencode-session working from a real createOpencodeSessionsReader', () => {
    const dir = makeTempDir('mr-ss-oc-')
    cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
    const dbPath = join(dir, 'opencode.db')
    const db = new DatabaseSync(dbPath)
    db.exec('CREATE TABLE session_v2 (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT, title TEXT, time_updated INTEGER)')
    db.exec(
      'CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, time_updated INTEGER, data TEXT)'
    )
    db.prepare('INSERT INTO session_v2 (id, parent_id, directory, title, time_updated) VALUES (?, ?, ?, ?, ?)').run(
      'sess-1',
      null,
      dir,
      'Work',
      1000
    )
    db.close()

    let clock = 2000
    const reader = createOpencodeSessionsReader({
      projectRoot: dir,
      runsFolder: dir,
      dbPath,
      quietMs: 30000,
      idleSessionPollMs: 0,
      sessionPollMs: 0,
      now: () => clock,
    })
    cleanups.push(() => reader.stop())
    const source = createSessionsSource({ projectRoot: dir, readers: [() => reader] })

    source.tick()
    expect(source.sessionWorking('opencode-session')).toBe(false)

    clock = 3000
    const db2 = new DatabaseSync(dbPath)
    db2.prepare('UPDATE session_v2 SET time_updated = ? WHERE id = ?').run(3000, 'sess-1')
    db2
      .prepare('INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('m1', 'sess-1', 'user', 1, 3000, 3000, '{}')
    db2.close()

    source.tick()
    expect(source.sessionWorking('opencode-session')).toBe(true)

    clock = 4000
    const db3 = new DatabaseSync(dbPath)
    db3.prepare('UPDATE session_v2 SET time_updated = ? WHERE id = ?').run(4000, 'sess-1')
    db3
      .prepare('INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('m2', 'sess-1', 'idle', 2, 4000, 4000, JSON.stringify({ outcome: 'succeeded' }))
    db3.close()

    source.tick()
    expect(source.sessionWorking('opencode-session')).toBe(false)
  })

  it('registers codex and copilot beside the other session harnesses and exposes copilot-session', () => {
    expect(SERVER_SESSION_HARNESSES.map((harness) => harness.key)).toEqual(['claude', 'hermes', 'opencode', 'agy', 'codex', 'copilot'])
    expect(CLIENT_SESSION_HARNESSES.map((harness) => harness.sessionKey)).toEqual([
      'claude-session',
      'hermes-session',
      'opencode-session',
      'antigravity-session',
      'codex-session',
      'copilot-session',
    ])
    expect(serverHarnessByKey.codex.createSessionsReader).toBe(createCodexSessionsReader)
    expect(clientHarnessByKey.codex.sessionKey).toBe('codex-session')
    expect(serverHarnessByKey.copilot.createSessionsReader).toBe(createCopilotSessionsReader)
    expect(clientHarnessByKey.copilot.sessionKey).toBe('copilot-session')

    const dir = makeTempDir('mr-ss-default-')
    cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
    const source = createSessionsSource({ projectRoot: dir, runsFolder: dir, home: dir })
    cleanups.push(() => source.stop())
    expect(source.agents.map((agent) => agent.key)).toEqual([
      'claude-session',
      'hermes-session',
      'opencode-session',
      'antigravity-session',
      'codex-session',
      'copilot-session',
    ])
    expect(source.agents.at(-2)).toEqual(CODEX_SESSION_AGENT)
    expect(source.agents.at(-1)).toEqual(COPILOT_SESSION_AGENT)
    expect(source.readers).toHaveLength(6)
  })

  it('reports codex-session working from a real createCodexSessionsReader', () => {
    const dir = makeTempDir('mr-ss-codex-')
    cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
    const dayDir = join(dir, '.codex', 'sessions', '2026', '12', '12')
    mkdirSync(dayDir, { recursive: true })
    let clock = 2000
    const reader = createCodexSessionsReader({
      projectRoot: dir,
      home: dir,
      runsFolder: dir,
      quietMs: 30000,
      now: () => clock,
    })
    cleanups.push(() => reader.stop())
    const source = createSessionsSource({ projectRoot: dir, readers: [() => reader] })

    source.tick()
    expect(source.sessionWorking('codex-session')).toBe(false)

    clock = 3000
    const file = join(dayDir, 'rollout-2026-12-12T10-00-00-thread-1.jsonl')
    writeFileSync(
      file,
      `${JSON.stringify({ type: 'session_meta', payload: { id: 'thread-1', cwd: dir } })}\n${JSON.stringify({
        type: 'event_msg',
        payload: { type: 'task_started' },
      })}\n`
    )
    source.tick()
    expect(source.sessionWorking('codex-session')).toBe(true)

    clock = 4000
    writeFileSync(
      file,
      `${JSON.stringify({ type: 'session_meta', payload: { id: 'thread-1', cwd: dir } })}\n${JSON.stringify({
        type: 'event_msg',
        payload: { type: 'task_started' },
      })}\n${JSON.stringify({
        type: 'event_msg',
        payload: { type: 'task_complete' },
      })}\n`
    )
    source.tick()
    expect(source.sessionWorking('codex-session')).toBe(false)
  })

  it('lists codex-session in Waiting and familyTree top selection', async () => {
    const { createElement } = await import('react')
    const { renderToString } = await import('react-dom/server')
    const { default: Waiting } = await import('../src/ui/Waiting.jsx')
    const { familyTree } = await import('../src/ui/family.js')

    const html = renderToString(
      createElement(Waiting, {
        status: 'live',
        agents: [
          { key: 'orchestrator', name: 'Orchestrator', status: 'idle' },
          { key: 'claude-session', name: 'Claude Code session', sessionReader: true },
          { key: 'codex-session', name: 'Codex session', sessionReader: true },
        ],
      })
    )
    expect(html).toContain('Watching Claude Code and Codex sessions.')
    expect(familyTree({ top: 'codex-session', nodes: [] }).top).toBe('codex-session')
  })

  it('reports copilot-session working from a real createCopilotSessionsReader', () => {
    const dir = makeTempDir('mr-ss-copilot-')
    cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
    const sessionDir = join(dir, '.copilot', 'session-state', 'copilot-1')
    mkdirSync(sessionDir, { recursive: true })
    let clock = 2000
    const reader = createCopilotSessionsReader({
      projectRoot: dir,
      home: dir,
      runsFolder: dir,
      quietMs: 30000,
      now: () => clock,
    })
    cleanups.push(() => reader.stop())
    const source = createSessionsSource({ projectRoot: dir, readers: [() => reader] })

    source.tick()
    expect(source.sessionWorking('copilot-session')).toBe(false)

    clock = 3000
    writeFileSync(join(sessionDir, 'workspace.yaml'), `id: copilot-1\ncwd: ${dir}\n`)
    const eventsPath = join(sessionDir, 'events.jsonl')
    writeFileSync(
      eventsPath,
      `${JSON.stringify({ type: 'session.start', data: { sessionId: 'copilot-1', context: { cwd: dir } } })}\n${JSON.stringify({
        type: 'user.message',
        data: { content: 'Check' },
      })}\n`
    )
    source.tick()
    expect(source.sessionWorking('copilot-session')).toBe(true)

    clock = 4000
    writeFileSync(
      eventsPath,
      `${JSON.stringify({ type: 'session.start', data: { sessionId: 'copilot-1', context: { cwd: dir } } })}\n${JSON.stringify({
        type: 'user.message',
        data: { content: 'Check' },
      })}\n${JSON.stringify({
        type: 'session.idle',
      })}\n`
    )
    source.tick()
    expect(source.sessionWorking('copilot-session')).toBe(false)
  })

  it('lists copilot-session in Waiting and familyTree top selection', async () => {
    const { createElement } = await import('react')
    const { renderToString } = await import('react-dom/server')
    const { default: Waiting } = await import('../src/ui/Waiting.jsx')
    const { familyTree } = await import('../src/ui/family.js')

    const html = renderToString(
      createElement(Waiting, {
        status: 'live',
        agents: [
          { key: 'orchestrator', name: 'Orchestrator', status: 'idle' },
          { key: 'claude-session', name: 'Claude Code session', sessionReader: true },
          { key: 'copilot-session', name: 'GitHub Copilot session', sessionReader: true },
        ],
      })
    )
    expect(html).toContain('Watching Claude Code and GitHub Copilot sessions.')
    expect(familyTree({ top: 'copilot-session', nodes: [] }).top).toBe('copilot-session')
  })
})
