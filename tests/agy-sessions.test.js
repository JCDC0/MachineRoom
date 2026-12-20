import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { ANTIGRAVITY_SESSION_AGENT, createAgySessionsReader } from '../server/agy-sessions.js'
import { laneAgents } from '../server/lanes-source.js'
import { laneStarterTop } from '../src/model/laneStarter.js'
import { makeTree } from '../src/model/paths.js'
import { buildActivities, createPipeline } from '../src/model/pipeline.js'
import { apply, createState } from '../src/model/state.js'
import { readFrames, startLaneBridge } from './helpers/bridge.js'

const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    try {
      await cleanups.pop()()
    } catch {}
  }
})

function tempDir() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'machineroom-tests', 'mr-agy-sessions-')))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

function setup() {
  const base = tempDir()
  const projectRoot = join(base, 'project')
  const home = join(base, 'home')
  mkdirSync(projectRoot, { recursive: true })
  mkdirSync(join(home, '.gemini', 'antigravity'), { recursive: true })
  const dbPath = join(home, '.gemini', 'antigravity', 'conversation_summaries.db')
  const db = new DatabaseSync(dbPath)
  db.exec(
    'CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, step_count INTEGER, last_modified_time datetime, workspace_uris TEXT, status TEXT, source TEXT, project_id TEXT, agent_name TEXT, parent_conversation_id TEXT, nesting_depth INTEGER, not_fully_idle numeric)'
  )
  db.close()
  return { base, projectRoot, home, dbPath }
}

function withDb(dbPath, fn) {
  const db = new DatabaseSync(dbPath)
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

let clock = Date.UTC(2026, 10, 24, 12, 0, 0)
function stamp() {
  clock += 1000
  const date = new Date(clock)
  const pad = (value, size = 2) => String(value).padStart(size, '0')
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.` +
    `${pad(date.getUTCMilliseconds())}0000+00:00`
  )
}

function insertConversation(db, { id, parent = '', agent = '', status = 'CASCADE_RUN_STATUS_RUNNING', depth = 0 }) {
  const at = stamp()
  db.prepare(
    'INSERT OR REPLACE INTO conversation_summaries (conversation_id, parent_conversation_id, agent_name, status, nesting_depth, not_fully_idle, last_modified_time) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, parent, agent, status, depth, 0, at)
  return at
}

function addConversation(dbPath, row) {
  return withDb(dbPath, (db) => insertConversation(db, row))
}

function setStatus(dbPath, id, status) {
  const at = stamp()
  withDb(dbPath, (db) => {
    db.prepare('UPDATE conversation_summaries SET status = ?, last_modified_time = ? WHERE conversation_id = ?').run(status, at, id)
  })
  return at
}

function transcript(home, id) {
  return join(home, '.gemini', 'antigravity', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')
}

function writeTranscript(home, id, items) {
  const path = transcript(home, id)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, items.map((item) => `${JSON.stringify(item)}\n`).join(''))
  return path
}

function appendTranscript(home, id, items) {
  const path = transcript(home, id)
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, items.map((item) => `${JSON.stringify(item)}\n`).join(''))
  return path
}

function userInput(stepIndex, content = 'Go.') {
  return { step_index: stepIndex, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: stamp(), content }
}

function planner(stepIndex, calls) {
  return {
    step_index: stepIndex,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    created_at: stamp(),
    model: 'gemini-4-carbon-medium',
    tool_calls: calls,
  }
}

function generic(stepIndex, content) {
  return { step_index: stepIndex, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: stamp(), content }
}

function readCall(path) {
  return { name: 'read_file', args: { Path: JSON.stringify(path), StartLine: '1', EndLine: '10' } }
}

function projectRead(path) {
  const call = readCall(path)
  call.args.AbsolutePath = JSON.stringify(dirname(path))
  return call
}

function makeReader({ projectRoot, home, dbPath, brainRoot, cliHome, cliDbPath, cliBrainRoot, runsFolder, frames, now, quietMs, listFolder, statFile }) {
  const reader = createAgySessionsReader({
    projectRoot,
    home,
    dbPath,
    brainRoot,
    cliHome,
    cliDbPath,
    cliBrainRoot,
    runsFolder,
    now,
    quietMs,
    listFolder,
    statFile,
    emit: (frame) => frames.push(frame),
  })
  cleanups.push(() => reader.stop())
  return reader
}

describe('the Antigravity session reader, reading the summaries and the transcripts', () => {
  it('reads a conversation row and keeps its transcript by byte offset', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00000' })
    writeTranscript(home, 'a6c00000', [userInput(0), planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'words')])
    reader.tick()

    const entry = reader.sessions().get('a6c00000')
    expect(entry).toMatchObject({ id: 'a6c00000', parentId: '', status: 'CASCADE_RUN_STATUS_RUNNING', depth: 0, lines: 3 })
    expect(entry.stream.offset).toBeGreaterThan(0)

    appendTranscript(home, 'a6c00000', [generic(4, 'more words')])
    reader.tick()
    expect(reader.sessions().get('a6c00000').lines).toBe(4)
  })

  it('reads a transcript that exists when it starts from its end', () => {
    const { projectRoot, home, dbPath } = setup()
    addConversation(dbPath, { id: 'a6c00001' })
    writeTranscript(home, 'a6c00001', [userInput(0), planner(1, [projectRead(join(projectRoot, 'src', 'old.js'))]), generic(2, 'old')])

    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()
    expect(reader.sessions().get('a6c00001').lines).toBe(0)

    appendTranscript(home, 'a6c00001', [planner(3, [projectRead(join(projectRoot, 'src', 'new.js'))]), generic(4, 'new')])
    reader.tick()
    expect(reader.sessions().get('a6c00001').lines).toBe(2)
    expect(reader.sessions().get('a6c00001').decision).toBe('inside')
  })

  it('reads a conversation first seen after the first tick from its first byte', () => {
    const { projectRoot, home, dbPath } = setup()
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00002' })
    writeTranscript(home, 'a6c00002', [userInput(0), planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))])])
    reader.tick()

    expect(reader.sessions().get('a6c00002').lines).toBe(2)
  })

  it('decides a running top from its existing transcript and shows it from its next line', () => {
    const { projectRoot, home, dbPath } = setup()
    addConversation(dbPath, { id: 'a6c00003' })
    writeTranscript(home, 'a6c00003', [userInput(0), planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'old words')])

    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    expect(reader.sessions().get('a6c00003').decision).toBe('inside')
    expect(reader.sessions().get('a6c00003').lines).toBe(0)
    expect(frames).toEqual([])

    appendTranscript(home, 'a6c00003', [planner(3, [projectRead(join(projectRoot, 'src', 'app.js'))]), generic(4, 'new words')])
    reader.tick()

    expect(reader.sessions().get('a6c00003').lines).toBe(2)
    expect(stepsOf(frames).map((step) => step.step_index)).toEqual(['3.0', '3.0'])
  })

  it('reads the last 512 KB of an existing transcript only', () => {
    const { projectRoot, home, dbPath } = setup()
    addConversation(dbPath, { id: 'a6c00004' })
    const path = transcript(home, 'a6c00004')
    mkdirSync(dirname(path), { recursive: true })
    const pad = `${JSON.stringify(generic(1, 'x'.repeat(2000)))}\n`
    let text = ''
    while (text.length < 600 * 1024) text += pad
    writeFileSync(path, `${JSON.stringify(planner(0, [projectRead(join(projectRoot, 'src', 'old.js'))]))}\n${text}`)

    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    expect(reader.sessions().get('a6c00004').decision).toBe('unknown')
  })

  it('shows a running top from one of its five most recently modified workers on first sight', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const top = 'a6c01000'
    const outside = join(base, 'other')
    addConversation(dbPath, { id: top })
    for (let i = 1; i <= 6; i += 1) {
      const id = `a6c0100${i}`
      addConversation(dbPath, { id, parent: top, status: 'CASCADE_RUN_STATUS_IDLE' })
      const items = i === 1
        ? [planner(1, [readCall(join(outside, 'a.js')), readCall(join(outside, 'b.js'))])]
        : i === 2 ? [planner(1, [readCall(join(projectRoot, 'a.js')), readCall(join(projectRoot, 'b.js'))])] : [userInput(0)]
      writeTranscript(home, id, items)
    }
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    expect(reader.sessions().get(top).decision).toBe('inside')
    expect(reader.open().has(top)).toBe(true)
    expect(stepsOf(frames).some((step) => step.tool_name === 'read_file')).toBe(false)
  })

  it('holds a partial last line until the rest arrives', () => {
    const { projectRoot, home, dbPath } = setup()
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00005' })
    const first = JSON.stringify(planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]))
    const second = `${JSON.stringify(generic(2, 'split words'))}\n`
    const path = transcript(home, 'a6c00005')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${first}\n${second.slice(0, 20)}`)
    reader.tick()
    expect(reader.sessions().get('a6c00005').lines).toBe(1)

    appendFileSync(path, second.slice(20))
    reader.tick()
    expect(reader.sessions().get('a6c00005').lines).toBe(2)
  })

  it('asks only for the rows changed since the last read, and reads them all once a minute', () => {
    const { projectRoot, home, dbPath } = setup()
    let time = 1000000
    const reader = makeReader({ projectRoot, home, dbPath, frames: [], now: () => time })
    addConversation(dbPath, { id: 'a6c00006' })
    reader.tick()
    expect(reader.sessions().has('a6c00006')).toBe(true)

    setStatus(dbPath, 'a6c00006', 'CASCADE_RUN_STATUS_IDLE')
    time += 500
    reader.tick()
    expect(reader.sessions().get('a6c00006').status).toBe('CASCADE_RUN_STATUS_IDLE')

    time += 60 * 1000
    reader.tick()
    expect(reader.sessions().get('a6c00006').status).toBe('CASCADE_RUN_STATUS_IDLE')
  })

  it('skips a missing database quietly until it appears', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath: join(home, 'missing.db'), frames })
    expect(() => reader.tick()).not.toThrow()
    expect(reader.sessions().size).toBe(0)
    expect(frames).toEqual([])

    rmSync(dbPath)
    expect(() => reader.tick()).not.toThrow()
    expect(reader.sessions().size).toBe(0)
  })

  it('stats no transcript of 300 idle conversations on a tick', () => {
    const { projectRoot, home, dbPath } = setup()
    addConversation(dbPath, { id: 'a6c00007', status: 'CASCADE_RUN_STATUS_RUNNING' })
    writeTranscript(home, 'a6c00007', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))])])
    let stats = 0
    const reader = makeReader({
      projectRoot,
      home,
      dbPath,
      frames: [],
      statFile: (path) => {
        stats += 1
        return statSync(path)
      },
    })
    reader.tick()
    withDb(dbPath, (db) => {
      db.exec('BEGIN')
      for (let i = 0; i < 300; i += 1) insertConversation(db, { id: `1d1e-${i.toString(16).padStart(4, '0')}`, status: 'CASCADE_RUN_STATUS_IDLE' })
      db.exec('COMMIT')
    })
    setStatus(dbPath, 'a6c00007', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()
    reader.tick()
    expect(reader.sessions().size).toBe(301)
    expect(reader.sessions().get('1d1e-0096').decision).toBe('unknown')
    expect(reader.open().size).toBe(0)

    stats = 0
    reader.tick()
    expect(stats).toBe(0)
  })

  it('stats no unchanged idle child transcript while its top has an open run', () => {
    const { projectRoot, home, dbPath } = setup()
    const top = 'a6c01020'
    const files = []
    const reader = makeReader({
      projectRoot, home, dbPath, frames: [],
      statFile: (path) => {
        files.push(path)
        return statSync(path)
      },
    })
    reader.tick()

    addConversation(dbPath, { id: top, status: 'CASCADE_RUN_STATUS_IDLE' })
    writeTranscript(home, top, [planner(1, [projectRead(join(projectRoot, 'math.js'))])])
    withDb(dbPath, (db) => {
      db.exec('BEGIN')
      for (let i = 0; i < 100; i += 1) {
        const id = `a6c02${i.toString(16).padStart(3, '0')}`
        insertConversation(db, { id, parent: top, status: 'CASCADE_RUN_STATUS_IDLE' })
        writeTranscript(home, id, [userInput(0)])
      }
      db.exec('COMMIT')
    })
    reader.tick()
    expect(reader.open().has(top)).toBe(true)
    expect(files).toHaveLength(101)
    files.length = 0

    reader.tick()
    expect(reader.open().has(top)).toBe(true)
    expect(files).toEqual([])

    setStatus(dbPath, 'a6c02000', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()
    expect(files).toEqual([transcript(home, 'a6c02000')])
  })

  it('finds a new child at once even when its modified time is still zero', () => {
    const { projectRoot, home, dbPath } = setup()
    let time = 1000000
    const reader = makeReader({ projectRoot, home, dbPath, frames: [], now: () => time })
    addConversation(dbPath, { id: 'a6c00008' })
    reader.tick()

    withDb(dbPath, (db) => {
      db.prepare(
        'INSERT OR REPLACE INTO conversation_summaries (conversation_id, parent_conversation_id, agent_name, status, nesting_depth, not_fully_idle, last_modified_time) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run('a6c00009', 'a6c00008', 'ui-worker', 'CASCADE_RUN_STATUS_RUNNING', 1, 0, '0001-01-01 00:00:00')
    })
    time += 500
    reader.tick()
    expect(reader.sessions().has('a6c00009')).toBe(true)
    expect(reader.sessions().get('a6c00009').status).toBe('CASCADE_RUN_STATUS_RUNNING')
  })

  it('keeps one entry per conversation across ticks', () => {
    const { projectRoot, home, dbPath } = setup()
    addConversation(dbPath, { id: 'a6c00006' })
    addConversation(dbPath, { id: 'a6c0000a', parent: 'a6c00006', agent: 'ui-worker', depth: 1 })
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()
    reader.tick()

    expect([...reader.sessions().keys()].sort()).toEqual(['a6c00006', 'a6c0000a'])
    expect(reader.sessions().get('a6c0000a')).toMatchObject({ parentId: 'a6c00006', depth: 1 })
  })

  it('ignores a conversation id with a path part even when it points inside the brain', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c03000/../a6c03001' })
    writeTranscript(home, 'a6c03001', [planner(1, [projectRead(join(projectRoot, 'math.js'))])])
    reader.tick()

    expect(reader.sessions().size).toBe(0)
    expect(frames).toEqual([])
  })

  it('reads through a brain folder that is itself a link, since that is where Antigravity keeps it', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const id = 'a6c03003'
    const moved = join(base, 'moved')
    writeTranscript(moved, id, [userInput(0), planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))])])
    symlinkSync(join(moved, '.gemini', 'antigravity', 'brain'), join(home, '.gemini', 'antigravity', 'brain'), 'junction')
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    addConversation(dbPath, { id })
    reader.tick()

    expect(reader.sessions().get(id).lines).toBe(2)
  })

  it('does not read a conversation folder linked outside the brain', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const id = 'a6c03002'
    const brain = join(home, '.gemini', 'antigravity', 'brain')
    const outside = join(base, 'outside')
    const linked = join(outside, '.gemini', 'antigravity', 'brain', id)
    const items = [planner(1, [projectRead(join(projectRoot, 'math.js'))])]
    writeTranscript(outside, id, items)
    mkdirSync(brain, { recursive: true })
    symlinkSync(linked, join(brain, id), 'junction')
    addConversation(dbPath, { id })

    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()
    appendTranscript(outside, id, items)
    reader.tick()

    expect(reader.sessions().get(id).stream.offset).toBe(0)
    expect(frames).toEqual([])
  })

  it('lists the runs folder and stats its meta files only when the folder changes', () => {
    const { projectRoot, home, dbPath, base } = setup()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const metaPath = join(runs, 'agy-a.meta.json')
    writeFileSync(metaPath, `${JSON.stringify({ sessionId: 'a6c00006' })}\n`)
    const settled = new Date(Date.now() - 10000)
    utimesSync(metaPath, settled, settled)
    utimesSync(runs, settled, settled)
    let lists = 0
    const stats = []
    const reader = makeReader({
      projectRoot,
      home,
      dbPath,
      frames: [],
      runsFolder: runs,
      listFolder: (dir) => {
        lists += 1
        return readdirSync(dir, { withFileTypes: true })
      },
      statFile: (path) => {
        stats.push(path)
        return statSync(path)
      },
    })
    reader.tick()
    expect(lists).toBe(1)
    reader.tick()
    reader.tick()
    expect(stats).toEqual([join(runs, 'agy-a.meta.json')])
    expect(lists).toBe(1)
    expect(reader.metaFiles().get('agy-a.meta.json')).toMatchObject({ sessionId: 'a6c00006' })
  })
})

describe('the Antigravity session reader around the project', () => {
  it('keeps a conversation once two tool paths resolve inside the project', () => {
    const { projectRoot, home, dbPath } = setup()
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00000' })
    writeTranscript(home, 'a6c00000', [userInput(0), planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'inside words')])
    reader.tick()

    expect(reader.sessions().get('a6c00000').decision).toBe('inside')
    expect(reader.sessions().get('a6c00000').lines).toBe(3)
  })

  it('passes over the screenshots Antigravity keeps in its own brain folder when it picks the project', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const outside = join(base, 'other')
    mkdirSync(outside, { recursive: true })
    const own = (name) => join(home, '.gemini', 'antigravity', 'brain', 'a6c0000b', '.system_generated', 'browser_evidence', name)
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    addConversation(dbPath, { id: 'a6c0000b' })
    writeTranscript(home, 'a6c0000b', [
      planner(1, [readCall(own('final_step_14.png'))]),
      planner(2, [projectRead(join(projectRoot, 'src', 'math.js'))]),
      generic(3, 'ok'),
    ])
    addConversation(dbPath, { id: 'a6c0000c' })
    writeTranscript(home, 'a6c0000c', [planner(1, [readCall(own('page.png'))]), planner(2, [readCall(join(outside, 'x.js'))])])
    reader.tick()

    expect(reader.sessions().get('a6c0000b').decision).toBe('inside')
    expect(reader.sessions().get('a6c0000b').lines).toBe(3)
    expect(reader.sessions().get('a6c0000c').decision).toBe('unknown')
    expect(reader.sessions().get('a6c0000c').lines).toBe(0)
  })

  it('reads a subfolder of the project as inside', () => {
    const { projectRoot, home, dbPath } = setup()
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    addConversation(dbPath, { id: 'a6c0000d' })
    writeTranscript(home, 'a6c0000d', [
      planner(1, ['page.ts', 'route.ts'].map((name) => ({
        name: 'write_to_file', args: { TargetFile: JSON.stringify(join(projectRoot, 'packages', 'web', name)) },
      }))),
    ])
    reader.tick()

    expect(reader.sessions().get('a6c0000d').decision).toBe('inside')
  })

  it('joins a conversation only after its project paths outnumber its other paths', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const outside = join(base, 'other')
    mkdirSync(outside, { recursive: true })
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c0000e' })
    writeTranscript(home, 'a6c0000e', [userInput(0), planner(1, [readCall(join(outside, 'a.js')), readCall(join(outside, 'b.js'))]), generic(2, { note: 'outside words' })])
    reader.tick()

    expect(reader.sessions().get('a6c0000e').decision).toBe('unknown')
    expect(reader.sessions().get('a6c0000e').lines).toBe(0)
    expect(frames).toEqual([])

    appendTranscript(home, 'a6c0000e', [planner(3, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(4, 'inside words')])
    reader.tick()

    expect(reader.sessions().get('a6c0000e').decision).toBe('unknown')
    expect(frames).toEqual([])

    appendTranscript(home, 'a6c0000e', [planner(5, [readCall(join(projectRoot, 'src', 'more.js'))])])
    reader.tick()

    expect(reader.sessions().get('a6c0000e').decision).toBe('inside')
    expect(reader.sessions().get('a6c0000e').lines).toBe(6)
    expect(frames.length).toBeGreaterThan(0)
  })

  it('keeps a tree outside the room when its worker reads one project reference', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const outside = join(base, 'other')
    const top = 'a6c01010'
    const worker = 'a6c01011'
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: top })
    addConversation(dbPath, { id: worker, parent: top })
    writeTranscript(home, top, [planner(1, [readCall(join(outside, 'a.js')), readCall(join(outside, 'b.js'))])])
    writeTranscript(home, worker, [planner(1, [readCall(join(projectRoot, 'reference.js'))])])
    reader.tick()

    expect(reader.sessions().get(top).decision).toBe('unknown')
    expect(frames).toEqual([])
  })

  it('holds the lines of a conversation with no path yet, up to 200', () => {
    const { projectRoot, home, dbPath } = setup()
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    addConversation(dbPath, { id: 'a6c0000f' })
    const items = []
    for (let i = 0; i < 260; i += 1) items.push(userInput(i))
    items.push(planner(260, [projectRead(join(projectRoot, 'src', 'math.js'))]))
    writeTranscript(home, 'a6c0000f', items)
    reader.tick()

    const entry = reader.sessions().get('a6c0000f')
    expect(entry.decision).toBe('inside')
    expect(entry.lines).toBe(200)
    expect(entry.held).toEqual([])
  })

  it('cuts tool output before holding it for an undecided conversation', () => {
    const { projectRoot, home, dbPath } = setup()
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    const id = 'a6c01012'
    addConversation(dbPath, { id })
    const content = 'x'.repeat(2000)
    writeTranscript(home, id, [generic(1, `${content}extra`), generic(2, { text: `${content}extra` })])
    reader.tick()

    const entry = reader.sessions().get(id)
    expect(entry.decision).toBe('unknown')
    expect(entry.held.map((line) => line.content)).toEqual([content, undefined])
  })

  it('clears the whole tree at twenty paths without a project majority', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const top = 'a6c01013'
    const worker = 'a6c01014'
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: top })
    addConversation(dbPath, { id: worker, parent: top, depth: 1 })
    const reads = (folder, count) => Array.from({ length: count }, (_, i) => readCall(join(folder, `file-${i}.js`)))
    writeTranscript(home, top, [userInput(0), planner(1, reads(join(base, 'other'), 10))])
    writeTranscript(home, worker, [planner(1, reads(projectRoot, 9))])
    reader.tick()

    const root = reader.sessions().get(top)
    const child = reader.sessions().get(worker)
    expect(root.pathCount).toBe(19)
    expect(root.decision).toBe('unknown')
    expect(root.held).toHaveLength(2)
    expect(child.held).toHaveLength(1)

    appendTranscript(home, worker, [planner(2, reads(projectRoot, 1)), planner(3, reads(projectRoot, 2))])
    reader.tick()
    reader.tick()

    expect(root.pathCount).toBe(20)
    expect(root.decision).toBe('outside')
    expect(root.held).toEqual([])
    expect(child.held).toEqual([])
    expect(frames).toEqual([])
  })

  it('keeps a running root outside when its startup lookback has twenty outside paths', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    const id = 'a6c01015'
    addConversation(dbPath, { id })
    const outside = Array.from({ length: 20 }, (_, i) => readCall(join(base, 'other', `file-${i}.js`)))
    writeTranscript(home, id, [planner(1, outside)])
    reader.tick()

    expect(reader.sessions().get(id).decision).toBe('outside')
    expect(reader.sessions().get(id).held).toEqual([])
    expect(frames).toEqual([])
  })

  it('lets a child conversation decide for the top', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00010' })
    addConversation(dbPath, { id: 'a6c00009', parent: 'a6c00010', agent: 'ui-worker', depth: 1 })
    appendTranscript(home, 'a6c00010', [
      userInput(0),
      planner(1, [swarmAdd('ui-worker')]),
      planner(2, [swarmAdd('reviewer')]),
    ])
    writeTranscript(home, 'a6c00009', [planner(1, [projectRead(join(projectRoot, 'src', 'child.js'))]), generic(2, 'child words')])
    reader.tick()
    reader.tick()

    expect(reader.sessions().get('a6c00009').decision).toBe('unknown')
    expect(reader.sessions().get('a6c00010').decision).toBe('inside')
    expect(reader.sessions().get('a6c00010').lines).toBe(3)
    expect(reader.sessions().get('a6c00009').lines).toBe(2)
    expect(stepsOf(frames).some((step) => step.conversation_id === 'a6c00009')).toBe(true)
  })

  it('joins a tree whose child names enough project paths after its parent named another repository', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const outside = join(base, 'other')
    mkdirSync(outside, { recursive: true })
    const reader = makeReader({ projectRoot, home, dbPath, frames: [] })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00011' })
    addConversation(dbPath, { id: 'a6c00012', parent: 'a6c00011', agent: 'ui-worker', depth: 1 })
    writeTranscript(home, 'a6c00011', [planner(1, [readCall(join(outside, 'x.js'))])])
    writeTranscript(home, 'a6c00012', [planner(1, [projectRead(join(projectRoot, 'src', 'child.js'))])])
    reader.tick()
    reader.tick()

    expect(reader.sessions().get('a6c00011').decision).toBe('inside')
    expect(reader.sessions().get('a6c00012').lines).toBe(1)
  })

  it('skips a conversation that run-lane wrote, named in the runs folder meta', () => {
    const { projectRoot, home, dbPath, base } = setup()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    writeFileSync(join(runs, 'agy-test.meta.json'), `${JSON.stringify({ lane: 'agy', project: projectRoot, sessionId: 'a6c00013' })}\n`)
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, runsFolder: runs, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00013' })
    writeTranscript(home, 'a6c00013', [userInput(0), planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'lane words')])
    reader.tick()
    reader.tick()

    expect(reader.sessions().get('a6c00013').skipped).toBe(true)
    expect(reader.sessions().get('a6c00013').lines).toBe(0)
    expect(frames).toEqual([])
  })

  it('notices a lane meta file written after the conversation was registered', () => {
    const { projectRoot, home, dbPath, base } = setup()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const reader = makeReader({ projectRoot, home, dbPath, runsFolder: runs, frames: [] })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00014' })
    writeTranscript(home, 'a6c00014', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'first')])
    reader.tick()
    expect(reader.sessions().get('a6c00014').lines).toBe(2)

    writeFileSync(join(runs, 'agy-lane.meta.json'), `${JSON.stringify({ lane: 'agy', project: projectRoot, sessionId: 'a6c00014' })}\n`)
    const later = new Date(Date.now() + 60000)
    utimesSync(runs, later, later)
    appendTranscript(home, 'a6c00014', [planner(3, [projectRead(join(projectRoot, 'src', 'app.js'))]), generic(4, 'second')])
    reader.tick()

    expect(reader.sessions().get('a6c00014').skipped).toBe(true)
    expect(reader.sessions().get('a6c00014').lines).toBe(2)
  })

  it('forgets a removed meta file', () => {
    const { projectRoot, home, dbPath, base } = setup()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const meta = join(runs, 'agy-gone.meta.json')
    writeFileSync(meta, `${JSON.stringify({ sessionId: 'a6c00006' })}\n`)
    const reader = makeReader({ projectRoot, home, dbPath, runsFolder: runs, frames: [] })
    reader.tick()
    expect(reader.metaFiles().has('agy-gone.meta.json')).toBe(true)

    rmSync(meta)
    const later = new Date(Date.now() + 60000)
    utimesSync(runs, later, later)
    reader.tick()
    expect(reader.metaFiles().has('agy-gone.meta.json')).toBe(false)
  })
})

function stepsOf(frames) {
  return frames
    .filter((frame) => frame.type === 'heartbeat.run.log')
    .map((frame) => JSON.parse(frame.payload.chunk).step_update)
}

function invokeCall(role, prompt = 'Read it.') {
  return {
    name: 'invoke_subagent',
    args: {
      Model: JSON.stringify('flash'),
      Role: JSON.stringify(role),
      TypeName: JSON.stringify(role),
      Prompt: JSON.stringify(prompt),
    },
  }
}

function swarmAdd(name) {
  return { name: 'swarm', args: { action: JSON.stringify('add'), name: JSON.stringify(name) } }
}

describe('the Antigravity session reader turning lines into steps', () => {
  it('sends an ACTIVE step per call and its result as the DONE step, with the quotes parsed', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00015' })
    writeTranscript(home, 'a6c00015', [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', 'math.js')), { name: 'run_command', args: { CommandLine: JSON.stringify('node -v') } }]),
      generic(2, 'file words'),
      generic(3, 'v24'),
    ])
    reader.tick()

    const sent = stepsOf(frames)
    expect(sent.map((step) => [step.state, step.step_index])).toEqual([
      ['ACTIVE', '1.0'],
      ['ACTIVE', '1.1'],
      ['DONE', '1.0'],
      ['DONE', '1.1'],
    ])
    expect(sent[0].conversation_id).toBe('a6c00015')
    expect(sent[0].step_type).toBe('tool')
    expect(sent[0].tool_info.parameters).toEqual({ Path: join(projectRoot, 'src', 'math.js'), StartLine: 1, EndLine: 10, AbsolutePath: join(projectRoot, 'src') })
    expect(sent[1].tool_info.parameters).toEqual({ CommandLine: 'node -v' })
    expect(sent[2].tool_info.output).toBe('file words')
    expect(sent[3].tool_info.output).toBe('v24')
  })

  it('marks an ERROR result as an error step with its text', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00016' })
    writeTranscript(home, 'a6c00016', [
      planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]),
      { ...generic(2, 'Encountered error in step execution: file does not exist'), status: 'ERROR', error: 'file does not exist' },
    ])
    reader.tick()

    const done = stepsOf(frames).find((step) => step.state !== 'ACTIVE')
    expect(done.state).toBe('ERROR')
    expect(done.tool_info.error).toBe('file does not exist')
    expect(done.tool_info.output).toContain('file does not exist')
  })

  it('cuts a result to its first 2000 characters', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00017' })
    writeTranscript(home, 'a6c00017', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'x'.repeat(2500))])
    reader.tick()

    expect(stepsOf(frames)[1].tool_info.output).toHaveLength(2000)
  })
})

describe('the Antigravity session reader through the room pipeline', () => {
  it.each([false, true])('seats the shell starter after a directory change when Antigravity verifies it late=%s', async (late) => {
    const { base, projectRoot, home, dbPath } = setup()
    const runsDir = join(base, 'runs')
    const lanes = { codex: { name: 'Codex', cli: { harness: 'codex' } } }
    const session = 'a6c00099'
    const callAt = Date.now()
    let time = callAt
    const now = () => time
    let reader
    const bridge = await startLaneBridge({
      projectRoot, runsDir, lanes, lanesSource: { now },
      bridge: {
        now,
        sessionsSource: {
          now, runsFolder: runsDir, pollMs: 60000,
          readers: [(options) => (reader = createAgySessionsReader({ ...options, home, dbPath }))],
        },
      },
    })
    cleanups.push(() => bridge.stop())

    addConversation(dbPath, { id: session })
    const path = join(projectRoot, 'src', 'math.js')
    const calls = [
      late ? readCall(path) : projectRead(path),
      { name: 'run_command', args: { CommandLine: JSON.stringify('cd ./project && node ../tools/run-lane.mjs codex P1'), Cwd: JSON.stringify(base) } },
    ]
    writeTranscript(home, session, [{ ...planner(1, calls), created_at: new Date(callAt).toISOString() }])
    time = callAt + 10000
    const name = 'codex-P1-20261126-120000'
    writeFileSync(join(runsDir, `${name}.meta.json`), JSON.stringify({ briefs: ['P1'] }))
    bridge.writeLog(name, '{"type":"item.completed","item":{"id":"one","type":"command_execution","command":"node -v","exit_code":0}}\n')

    const isLane = (frame) => frame.payload?.runId === `run-${name}`
    const first = await readFrames(bridge.url, (list) => list.some((frame) => isLane(frame) && frame.type === 'heartbeat.run.log'))
    const starter = { harness: 'agy', session }
    for (const frame of first.filter(isLane)) expect(frame.payload.startedBy).toEqual(late ? undefined : starter)

    let frames = first
    if (late) {
      time += 1000
      appendTranscript(home, session, [planner(2, [readCall(join(projectRoot, 'src', 'other.js'))])])
      reader.tick()
      frames = await readFrames(bridge.url, (list) => stepsOf(list.filter((frame) => !isLane(frame))).length === 3)
    }

    const agents = [ANTIGRAVITY_SESSION_AGENT, ...laneAgents(lanes)]
    const tree = makeTree({ root: 'project', files: [] })
    const state = createState(tree, agents)
    const pipeline = createPipeline({ agents, tree })
    for (const frame of frames) for (const activity of pipeline.push(frame)) apply(state, activity)
    const codex = state.agents.get('codex')
    expect(codex.startedBy).toEqual(starter)
    expect(codex.runs).toBe(1)
    if (late) {
      expect(frames.filter((frame) => isLane(frame) && frame.type === 'heartbeat.run.starter').at(-1)?.payload.startedBy).toEqual(starter)
      expect(codex.startedAt).toBe(callAt + 10000)
    }
    expect(state.agents.get('antigravity-session').sessions).toEqual(new Set([session]))
    expect(laneStarterTop({ agents: state.agents, at: time })).toBe('antigravity-session')
  })

  it('shows three child agents under the parent, each with its own calls, none twice', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    const inside = join(projectRoot, 'src', 'math.js')
    addConversation(dbPath, { id: 'a6c00010' })
    appendTranscript(home, 'a6c00010', [userInput(0), planner(1, [projectRead(inside)]), generic(2, 'ok')])
    reader.tick()

    appendTranscript(home, 'a6c00010', [
      planner(3, [invokeCall('reviewer'), swarmAdd('ui-designer'), swarmAdd('stage-closeup')]),
      generic(4, 'child one'),
      generic(5, 'child two'),
      generic(6, 'child three'),
    ])
    addConversation(dbPath, { id: 'a6c00018', parent: 'a6c00010', agent: 'reviewer', depth: 1 })
    addConversation(dbPath, { id: 'a6c00019', parent: 'a6c00010', agent: 'ui-designer', depth: 1 })
    addConversation(dbPath, { id: 'a6c0001a', parent: 'a6c00010', agent: 'stage-closeup', depth: 1 })
    appendTranscript(home, 'a6c00018', [planner(1, [projectRead(join(projectRoot, 'docs', 'a.md'))]), generic(2, 'reviewer words')])
    appendTranscript(home, 'a6c00019', [planner(1, [projectRead(join(projectRoot, 'src', 'ui.js'))]), generic(2, 'ui words')])
    appendTranscript(home, 'a6c0001a', [planner(1, [projectRead(join(projectRoot, 'src', 'stage.js'))]), generic(2, 'stage words')])
    reader.tick()

    setStatus(dbPath, 'a6c00018', 'CASCADE_RUN_STATUS_IDLE')
    setStatus(dbPath, 'a6c00019', 'CASCADE_RUN_STATUS_IDLE')
    setStatus(dbPath, 'a6c0001a', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()

    const tree = { rootName: 'project', rootPath: projectRoot, files: ['src/math.js', 'docs/a.md', 'src/ui.js', 'src/stage.js'], dirs: ['src', 'docs'] }
    const pipeline = createPipeline({ agents: [ANTIGRAVITY_SESSION_AGENT], tree })
    const activities = []
    for (const frame of frames) activities.push(...pipeline.push(frame))
    activities.push(...pipeline.flush())

    const spawns = activities.filter((activity) => activity.type === 'agent.spawn')
    expect(spawns.map((activity) => activity.name).sort()).toEqual(['reviewer', 'stage-closeup', 'ui-designer'])
    expect(new Set(spawns.map((activity) => activity.child)).size).toBe(3)

    const childStarts = activities.filter((activity) => activity.type === 'tool.start' && activity.agent !== 'antigravity-session')
    expect(childStarts.map((activity) => activity.touches[0].path).sort()).toEqual(['docs/a.md', 'src/stage.js', 'src/ui.js'])
    expect(childStarts.every((activity) => activity.tool === 'read')).toBe(true)

    const ends = activities.filter((activity) => activity.type === 'agent.end')
    expect(ends.map((activity) => activity.agent).sort()).toEqual(spawns.map((activity) => activity.child).sort())
    expect(ends.every((activity) => activity.ok)).toBe(true)
  })

  it('names each child and keeps the top for a page that joins after the link steps', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    const inside = join(projectRoot, 'src', 'math.js')
    addConversation(dbPath, { id: 'a6c00010' })
    appendTranscript(home, 'a6c00010', [userInput(0), planner(1, [projectRead(inside)]), generic(2, 'ok')])
    reader.tick()
    addConversation(dbPath, { id: 'a6c00019', parent: 'a6c00010', agent: 'ui-designer', depth: 1 })
    reader.tick()
    appendTranscript(home, 'a6c00019', [planner(1, [projectRead(join(projectRoot, 'src', 'ui.js'))]), generic(2, 'ui words')])
    reader.tick()
    appendTranscript(home, 'a6c00010', [planner(3, [projectRead(join(projectRoot, 'docs', 'a.md'))]), generic(4, 'parent words')])
    reader.tick()

    const isChildStep = (frame) => frame.type === 'heartbeat.run.log' && JSON.parse(frame.payload.chunk).step_update.conversation_id === 'a6c00019'
    const late = frames.slice(frames.findIndex(isChildStep))
    const childSteps = late.filter(isChildStep).map((frame) => JSON.parse(frame.payload.chunk).step_update)
    expect(childSteps.every((step) => step.name === 'ui-designer' && step.root_conversation_id === 'a6c00010')).toBe(true)

    const tree = { rootName: 'project', rootPath: projectRoot, files: ['src/math.js', 'src/ui.js', 'docs/a.md'], dirs: ['src', 'docs'] }
    const pipeline = createPipeline({ agents: [ANTIGRAVITY_SESSION_AGENT], tree })
    const activities = []
    for (const frame of late) activities.push(...pipeline.push(frame))
    const spawns = activities.filter((activity) => activity.type === 'agent.spawn')
    expect(spawns.map((activity) => activity.name)).toEqual(['ui-designer'])
    const parentRead = activities.find((activity) => activity.type === 'tool.start' && activity.touches?.[0]?.path === 'docs/a.md')
    expect(parentRead.agent).toBe('antigravity-session')
  })
})

describe('the Antigravity session reader and its subagents', () => {
  function roomFrom(frames) {
    const agents = [ANTIGRAVITY_SESSION_AGENT]
    const tree = makeTree({ root: 'project', files: [] })
    const state = createState(tree, agents)
    for (const activity of buildActivities(frames, { agents, tree })) apply(state, activity)
    return state
  }

  it('makes every child from the summaries and ends it when it goes idle', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    const inside = join(projectRoot, 'src', 'math.js')
    addConversation(dbPath, { id: 'a6c00010' })
    appendTranscript(home, 'a6c00010', [userInput(0), planner(1, [projectRead(inside)]), generic(2, 'ok')])
    reader.tick()

    appendTranscript(home, 'a6c00010', [
      planner(3, [invokeCall('reviewer'), swarmAdd('ui-designer'), swarmAdd('stage-closeup')]),
      generic(4, 'child one'),
      generic(5, 'child two'),
      generic(6, 'child three'),
    ])
    addConversation(dbPath, { id: 'a6c00018', parent: 'a6c00010', agent: 'reviewer', depth: 1 })
    addConversation(dbPath, { id: 'a6c00019', parent: 'a6c00010', agent: 'ui-designer', depth: 1 })
    addConversation(dbPath, { id: 'a6c0001a', parent: 'a6c00010', agent: 'stage-closeup', depth: 1 })
    appendTranscript(home, 'a6c00018', [planner(1, [projectRead(inside)]), generic(2, 'reviewer words')])
    appendTranscript(home, 'a6c00019', [planner(1, [projectRead(inside)]), generic(2, 'ui words')])
    appendTranscript(home, 'a6c0001a', [planner(1, [projectRead(inside)]), generic(2, 'stage words')])
    reader.tick()

    const sent = stepsOf(frames)
    const links = sent.filter((step) => step.step_index.startsWith('link.'))
    expect(links).toHaveLength(6)
    expect(links.filter((step) => step.state === 'DONE').map((step) => step.subagent_info.subagents[0]).sort((a, b) => (a.role < b.role ? -1 : 1))).toEqual([
      { role: 'reviewer', conversation_id: 'a6c00018' },
      { role: 'stage-closeup', conversation_id: 'a6c0001a' },
      { role: 'ui-designer', conversation_id: 'a6c00019' },
    ])
    expect(links.every((step) => step.step_type === 'subagent' && step.tool_name === 'invoke_subagent')).toBe(true)
    expect(links.every((step) => step.conversation_id === 'a6c00010')).toBe(true)

    const own = sent.filter((step) => !step.step_index.startsWith('link.') && !step.step_index.startsWith('end.'))
    expect(own.filter((step) => step.tool_name === 'subagent_call')).toHaveLength(2)
    expect(own.filter((step) => step.tool_name === 'swarm')).toHaveLength(4)
    expect(own.filter((step) => step.state === 'DONE').map((step) => step.tool_info.output).sort()).toEqual([
      'child one',
      'child three',
      'child two',
      'ok',
      'reviewer words',
      'stage words',
      'ui words',
    ])
    expect(own.some((step) => step.tool_name === 'invoke_subagent')).toBe(false)

    appendTranscript(home, 'a6c00010', [planner(7, [{ name: 'read_board', args: {} }]), generic(8, 'board')])
    reader.tick()
    expect(stepsOf(frames).some((step) => step.tool_name === 'read_board')).toBe(true)
    const worker = [...roomFrom(frames).agents.values()].find((agent) => agent.name === 'ui-designer')
    expect(worker).toMatchObject({ parent: 'antigravity-session', status: 'working' })

    const before = frames.length
    setStatus(dbPath, 'a6c00019', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()
    const ended = stepsOf(frames.slice(before)).filter((step) => step.tool_name === 'manage_subagents')
    expect(ended).toHaveLength(1)
    expect(ended[0].conversation_id).toBe('a6c00010')
    expect(JSON.parse(ended[0].tool_info.output)).toEqual([{ conversationId: 'a6c00019', state: 'idle' }])
    expect(roomFrom(frames).agents.get(worker.key)).toMatchObject({ status: 'done' })

    reader.tick()
    expect(stepsOf(frames.slice(before)).filter((step) => step.tool_name === 'manage_subagents')).toHaveLength(1)
  })

  it('does not link the same child twice across ticks', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00010' })
    addConversation(dbPath, { id: 'a6c00009', parent: 'a6c00010', agent: 'ui-worker', depth: 1 })
    appendTranscript(home, 'a6c00010', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'ok')])
    appendTranscript(home, 'a6c00009', [planner(1, [projectRead(join(projectRoot, 'src', 'child.js'))]), generic(2, 'child words')])
    reader.tick()
    reader.tick()
    reader.tick()

    expect(stepsOf(frames).filter((step) => step.step_index.startsWith('link.'))).toHaveLength(2)
  })

  it('links a deeper child to its own parent', () => {
    const { projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00008' })
    addConversation(dbPath, { id: 'a6c0001b', parent: 'a6c00008', agent: 'coordinator', depth: 1 })
    addConversation(dbPath, { id: 'a6c0001c', parent: 'a6c0001b', agent: 'browser', depth: 2 })
    appendTranscript(home, 'a6c00008', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'ok')])
    reader.tick()

    const links = stepsOf(frames).filter((step) => step.step_index.startsWith('link.'))
    expect(links.filter((step) => step.state === 'DONE').map((step) => [step.conversation_id, step.subagent_info.subagents[0].role])).toEqual([
      ['a6c00008', 'coordinator'],
      ['a6c0001b', 'browser'],
    ])
    const entries = [...roomFrom(frames).agents.values()]
    const parent = entries.find((agent) => agent.name === 'coordinator')
    const grandchild = entries.find((agent) => agent.name === 'browser')
    expect(parent).toMatchObject({ parent: 'antigravity-session', depth: 1 })
    expect(grandchild).toMatchObject({ parent: parent.key, depth: 2 })

    setStatus(dbPath, 'a6c0001b', 'CASCADE_RUN_STATUS_IDLE')
    setStatus(dbPath, 'a6c0001c', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()
    const ended = roomFrom(frames).agents
    expect(ended.get(parent.key).status).toBe('done')
    expect(ended.get(grandchild.key).status).toBe('done')
  })
})

describe('the Antigravity session reader and its runs', () => {
  it('opens one run per top conversation with the queued frame, running, the logs and the end', () => {
    const { projectRoot, home, dbPath } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames, now: () => time, quietMs: 60000 })
    reader.tick()

    addConversation(dbPath, { id: 'a6c0001d' })
    appendTranscript(home, 'a6c0001d', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'ok')])
    reader.tick()

    expect(frames.map((frame) => frame.type)).toEqual([
      'heartbeat.run.queued',
      'heartbeat.run.status',
      'heartbeat.run.log',
      'heartbeat.run.log',
    ])
    const run = frames[0].payload
    expect(frames[0].payload.runId).toMatch(/^a6c0001d:[0-9a-f]{8}:1$/)
    expect(frames[1].payload.status).toBe('running')
    expect(frames[1].payload.runId).toBe(run.runId)
    for (const frame of frames) {
      expect(frame.payload.agentId).toBe(ANTIGRAVITY_SESSION_AGENT.id)
      expect(frame.payload.runId).toBe(run.runId)
    }
    expect(frames.slice(2).map((frame) => frame.payload.seq)).toEqual([1, 2])
    expect(frames.slice(2).every((frame) => frame.payload.stream === 'stdout')).toBe(true)
    expect(frames[2].payload.chunk.endsWith(`${String.fromCharCode(10)}`)).toBe(true)

    time += 500
    setStatus(dbPath, 'a6c0001d', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()

    const statuses = frames.filter((frame) => frame.type === 'heartbeat.run.status').map((frame) => frame.payload.status)
    expect(statuses).toEqual(['running', 'succeeded'])
    expect(frames.filter((frame) => frame.type === 'heartbeat.run.status')[1].payload.runId).toBe(run.runId)
  })

  it('ends a running run that stops growing after thirty minutes', () => {
    const { projectRoot, home, dbPath } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames, now: () => time, quietMs: 1000 })
    reader.tick()

    addConversation(dbPath, { id: 'a6c0001e' })
    appendTranscript(home, 'a6c0001e', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'ok')])
    reader.tick()
    expect(frames.filter((frame) => frame.type === 'heartbeat.run.status').map((frame) => frame.payload.status)).toEqual(['running'])

    time += 1000
    reader.tick()
    expect(frames.filter((frame) => frame.type === 'heartbeat.run.status').map((frame) => frame.payload.status)).toEqual(['running'])

    time += 30 * 60 * 1000
    reader.tick()
    expect(frames.filter((frame) => frame.type === 'heartbeat.run.status').map((frame) => frame.payload.status)).toEqual([
      'running',
      'succeeded',
    ])
  })

  it('ends a run that stops growing after the quiet time once its tree is idle', () => {
    const { projectRoot, home, dbPath } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames, now: () => time, quietMs: 1000 })
    reader.tick()

    addConversation(dbPath, { id: 'a6c0001e' })
    appendTranscript(home, 'a6c0001e', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))])])
    reader.tick()
    setStatus(dbPath, 'a6c0001e', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()

    time += 1000
    reader.tick()
    expect(frames.filter((frame) => frame.type === 'heartbeat.run.status').map((frame) => frame.payload.status)).toEqual([
      'running',
      'succeeded',
    ])
  })

  it('keeps a run open while a child of its tree is still running', () => {
    const { projectRoot, home, dbPath } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames, now: () => time, quietMs: 1000 })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00008' })
    appendTranscript(home, 'a6c00008', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))])])
    reader.tick()
    addConversation(dbPath, { id: 'a6c0001f', parent: 'a6c00008', agent: 'ui-worker', depth: 1 })
    appendTranscript(home, 'a6c0001f', [planner(1, [projectRead(join(projectRoot, 'src', 'ui.js'))])])
    reader.tick()
    setStatus(dbPath, 'a6c00008', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()

    time += 5 * 60 * 1000
    reader.tick()
    expect(reader.open().has('a6c00008')).toBe(true)

    setStatus(dbPath, 'a6c0001f', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()
    time += 1000
    reader.tick()
    expect(reader.open().has('a6c00008')).toBe(false)
  })

  it('does not end a run while a call is still open', () => {
    const { projectRoot, home, dbPath } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames, now: () => time, quietMs: 60000 })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00020' })
    appendTranscript(home, 'a6c00020', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))])])
    reader.tick()
    setStatus(dbPath, 'a6c00020', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()

    expect(frames.filter((frame) => frame.type === 'heartbeat.run.status').map((frame) => frame.payload.status)).toEqual(['running'])
    expect(reader.open().has('a6c00020')).toBe(true)
  })

  it('opens a second run when a user input line starts another turn', () => {
    const { projectRoot, home, dbPath } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames, now: () => time, quietMs: 1000 })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00021' })
    appendTranscript(home, 'a6c00021', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'ok')])
    reader.tick()

    setStatus(dbPath, 'a6c00021', 'CASCADE_RUN_STATUS_IDLE')
    time += 60000
    reader.tick()
    expect(frames.filter((frame) => frame.type === 'heartbeat.run.status').map((frame) => frame.payload.status)).toEqual([
      'running',
      'succeeded',
    ])

    appendTranscript(home, 'a6c00021', [userInput(3, 'One more thing.')])
    setStatus(dbPath, 'a6c00021', 'CASCADE_RUN_STATUS_RUNNING')
    reader.tick()
    const runs = frames.filter((frame) => frame.type === 'heartbeat.run.queued')
    expect(runs).toHaveLength(2)
    expect(runs[1].payload.runId).toBe('a6c00021:' + runs[0].payload.runId.split(':')[1] + ':2')
  })

  it('gives two reader lifetimes over one database different run ids', () => {
    const { projectRoot, home, dbPath } = setup()
    addConversation(dbPath, { id: 'a6c00022' })
    writeTranscript(home, 'a6c00022', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'ok')])

    const first = []
    const firstReader = makeReader({ projectRoot, home, dbPath, frames: first })
    firstReader.tick()
    appendTranscript(home, 'a6c00022', [planner(3, [projectRead(join(projectRoot, 'src', 'app.js'))]), generic(4, 'ok')])
    firstReader.tick()
    firstReader.stop()

    const second = []
    const secondReader = makeReader({ projectRoot, home, dbPath, frames: second })
    secondReader.tick()
    appendTranscript(home, 'a6c00022', [planner(5, [projectRead(join(projectRoot, 'src', 'more.js'))]), generic(6, 'ok')])
    secondReader.tick()

    expect(first[0].payload.runId).toMatch(/^a6c00022:[0-9a-f]{8}:1$/)
    expect(second[0].payload.runId).toMatch(/^a6c00022:[0-9a-f]{8}:1$/)
    expect(first[0].payload.runId).not.toBe(second[0].payload.runId)
  })

  it('sends no frame for a conversation outside the project and none for a lane run', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const outside = join(base, 'other')
    const runs = join(base, 'runs')
    mkdirSync(outside, { recursive: true })
    mkdirSync(runs, { recursive: true })
    writeFileSync(join(runs, 'agy-lane.meta.json'), `${JSON.stringify({ sessionId: 'a6c00013' })}
`)

    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, runsFolder: runs, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c0000e' })
    appendTranscript(home, 'a6c0000e', [planner(1, [readCall(join(outside, 'x.js'))]), generic(2, 'outside words')])
    addConversation(dbPath, { id: 'a6c00013' })
    appendTranscript(home, 'a6c00013', [planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]), generic(2, 'lane words')])
    reader.tick()

    expect(frames).toEqual([])
    expect(reader.open().size).toBe(0)
  })

  it('clears held lines when an undecided conversation is marked skipped', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, runsFolder: runs, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00023' })
    writeTranscript(home, 'a6c00023', [userInput(0), planner(1, [readCall(join(projectRoot, 'src', 'one.js'))])])
    reader.tick()

    const entry = reader.sessions().get('a6c00023')
    expect(entry.decision).toBe('unknown')
    expect(entry.held).toHaveLength(2)

    writeFileSync(join(runs, 'agy-held.meta.json'), `${JSON.stringify({ lane: 'agy', project: projectRoot, sessionId: 'a6c00023' })}\n`)
    const later = new Date(Date.now() + 60000)
    utimesSync(runs, later, later)
    appendTranscript(home, 'a6c00023', [planner(2, [projectRead(join(projectRoot, 'src', 'two.js'))])])
    reader.tick()

    expect(entry.skipped).toBe(true)
    expect(entry.held).toEqual([])
    expect(frames).toEqual([])
  })

  it('adjusts the root open calls when a child conversation is marked skipped', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, runsFolder: runs, frames, quietMs: 60000 })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00024' })
    writeTranscript(home, 'a6c00024', [planner(1, [projectRead(join(projectRoot, 'src', 'root.js'))]), generic(2, 'ok')])
    addConversation(dbPath, { id: 'a6c00025', parent: 'a6c00024', agent: 'child-lane', depth: 1 })
    writeTranscript(home, 'a6c00025', [planner(1, [projectRead(join(projectRoot, 'src', 'child.js'))])])
    reader.tick()

    const root = reader.sessions().get('a6c00024')
    const child = reader.sessions().get('a6c00025')
    expect(reader.open().has('a6c00024')).toBe(true)
    expect(root.run.openCalls).toBe(1)
    expect(child.openCalls).toBe(1)
    expect(reader.pending().has('a6c00025')).toBe(true)

    writeFileSync(join(runs, 'agy-child.meta.json'), `${JSON.stringify({ lane: 'agy', project: projectRoot, sessionId: 'a6c00025' })}\n`)
    const later = new Date(Date.now() + 60000)
    utimesSync(runs, later, later)
    setStatus(dbPath, 'a6c00024', 'CASCADE_RUN_STATUS_IDLE')
    reader.tick()

    expect(child.skipped).toBe(true)
    expect(child.openCalls).toBe(0)
    expect(root.run.openCalls).toBe(0)
    expect(reader.pending().has('a6c00025')).toBe(false)
    expect(reader.open().has('a6c00024')).toBe(false)
    expect(frames.filter((frame) => frame.type === 'heartbeat.run.status').map((frame) => frame.payload.status)).toEqual([
      'running',
      'succeeded',
    ])
  })

  it('clears the pending map when a tree ends with unanswered calls', () => {
    const { projectRoot, home, dbPath } = setup()
    let time = 1000000
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames, now: () => time, quietMs: 1000 })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00026' })
    writeTranscript(home, 'a6c00026', [planner(1, [projectRead(join(projectRoot, 'src', 'root.js'))])])
    addConversation(dbPath, { id: 'a6c00027', parent: 'a6c00026', agent: 'worker', depth: 1 })
    writeTranscript(home, 'a6c00027', [planner(1, [projectRead(join(projectRoot, 'src', 'worker.js'))])])
    reader.tick()

    expect(reader.open().has('a6c00026')).toBe(true)
    expect(reader.pending().has('a6c00026')).toBe(true)
    expect(reader.pending().has('a6c00027')).toBe(true)

    time += 30 * 60 * 1000
    reader.tick()

    expect(reader.open().has('a6c00026')).toBe(false)
    expect(reader.pending().size).toBe(0)

    const beforeTurnTwo = frames.length
    appendTranscript(home, 'a6c00026', [userInput(2, 'Next.'), generic(3, 'late answer')])
    reader.tick()

    expect(stepsOf(frames.slice(beforeTurnTwo))).toEqual([])
  })
})

function setupHomeDb(dir) {
  mkdirSync(dir, { recursive: true })
  const dbPath = join(dir, 'conversation_summaries.db')
  const db = new DatabaseSync(dbPath)
  db.exec(
    'CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, step_count INTEGER, last_modified_time datetime, workspace_uris TEXT, status TEXT, source TEXT, project_id TEXT, agent_name TEXT, parent_conversation_id TEXT, nesting_depth INTEGER, not_fully_idle numeric)'
  )
  db.close()
  return dbPath
}

function writeHomeTranscript(dir, id, items) {
  const path = join(dir, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, items.map((item) => `${JSON.stringify(item)}\n`).join(''))
  return path
}

function appendHomeTranscript(dir, id, items) {
  const path = join(dir, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, items.map((item) => `${JSON.stringify(item)}\n`).join(''))
  return path
}

describe('the Antigravity session reader across app and CLI homes', () => {
  it('reads a CLI-home conversation on the project from home/.gemini/antigravity-cli', () => {
    const { projectRoot, home, dbPath } = setup()
    const cliDir = join(home, '.gemini', 'antigravity-cli')
    const cliDbPath = setupHomeDb(cliDir)
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    const ownEvidence = join(cliDir, 'brain', 'a6c00050', '.system_generated', 'browser_evidence', 'view.png')
    addConversation(cliDbPath, { id: 'a6c00050' })
    writeHomeTranscript(cliDir, 'a6c00050', [
      userInput(0),
      planner(1, [readCall(ownEvidence)]),
      planner(2, [projectRead(join(projectRoot, 'src', 'cli.js'))]),
      generic(3, 'evidence'),
      generic(4, 'cli words'),
    ])
    reader.tick()

    const entry = reader.sessions().get('cli:a6c00050')
    expect(entry).toMatchObject({ id: 'cli:a6c00050', rawId: 'a6c00050', decision: 'inside', lines: 5 })
    expect(frames.some((frame) => frame.type === 'heartbeat.run.queued' && frame.payload.session === 'cli:a6c00050')).toBe(true)
    expect(stepsOf(frames).map((step) => step.conversation_id)).toEqual(['cli:a6c00050', 'cli:a6c00050', 'cli:a6c00050', 'cli:a6c00050'])
  })

  it('keeps conversations with the same id in both homes under different ids, including with cliHome seam', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const cliHome = join(base, 'custom-cli')
    const cliDbPath = setupHomeDb(cliHome)
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, cliHome, frames })
    reader.tick()

    const sharedId = 'a6c00051'
    addConversation(dbPath, { id: sharedId })
    addConversation(cliDbPath, { id: sharedId })
    writeTranscript(home, sharedId, [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', 'app.js'))]),
      generic(2, 'from app'),
    ])
    writeHomeTranscript(cliHome, sharedId, [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', 'cli.js'))]),
      generic(2, 'from cli'),
    ])
    reader.tick()

    expect([...reader.sessions().keys()].sort()).toEqual([sharedId, `cli:${sharedId}`])
    expect(reader.sessions().get(sharedId)).toMatchObject({ id: sharedId, decision: 'inside', lines: 3 })
    expect(reader.sessions().get(`cli:${sharedId}`)).toMatchObject({ id: `cli:${sharedId}`, decision: 'inside', lines: 3 })
    const queued = frames.filter((frame) => frame.type === 'heartbeat.run.queued')
    expect(queued.map((frame) => frame.payload.session).sort()).toEqual([sharedId, `cli:${sharedId}`])
    expect(new Set(queued.map((frame) => frame.payload.runId)).size).toBe(2)
    expect(stepsOf(frames).filter((step) => step.state === 'DONE').map((step) => step.tool_info.output).sort()).toEqual([
      'from app',
      'from cli',
    ])
  })

  it('skips a CLI-home conversation recorded by run-lane', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const cliDir = join(home, '.gemini', 'antigravity-cli')
    const cliDbPath = setupHomeDb(cliDir)
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    writeFileSync(join(runs, 'agy-lane.meta.json'), `${JSON.stringify({ lane: 'agy', project: projectRoot, sessionId: 'a6c00052' })}\n`)

    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, runsFolder: runs, frames })
    reader.tick()

    addConversation(cliDbPath, { id: 'a6c00052' })
    writeHomeTranscript(cliDir, 'a6c00052', [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', 'lane.js'))]),
      generic(2, 'lane words'),
    ])
    reader.tick()

    expect(reader.sessions().get('cli:a6c00052').skipped).toBe(true)
    expect(reader.sessions().get('cli:a6c00052').lines).toBe(0)
    expect(frames).toEqual([])
  })

  it('changes nothing when the second home is missing, and reads the CLI home when the app home is missing', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    addConversation(dbPath, { id: 'a6c00053' })
    writeTranscript(home, 'a6c00053', [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', 'math.js'))]),
      generic(2, 'app only'),
    ])
    reader.tick()

    expect([...reader.sessions().keys()]).toEqual(['a6c00053'])
    expect(stepsOf(frames).find((step) => step.state === 'DONE').tool_info.output).toBe('app only')

    const cliOnlyHome = join(base, 'cli-only')
    const cliDir = join(cliOnlyHome, '.gemini', 'antigravity-cli')
    const cliDbPath = setupHomeDb(cliDir)
    const cliFrames = []
    const cliReader = makeReader({ projectRoot, home: cliOnlyHome, frames: cliFrames })
    cliReader.tick()

    addConversation(cliDbPath, { id: 'a6c00054' })
    writeHomeTranscript(cliDir, 'a6c00054', [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', 'cli.js'))]),
      generic(2, 'cli only'),
    ])
    cliReader.tick()

    expect([...cliReader.sessions().keys()]).toEqual(['cli:a6c00054'])
    expect(stepsOf(cliFrames).find((step) => step.state === 'DONE').tool_info.output).toBe('cli only')
  })

  it('supports cliDbPath and cliBrainRoot seams and keeps a CLI child tree separated from app home', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const cliDbDir = join(base, 'cli-db-dir')
    const cliBrainRoot = join(base, 'cli-brain-dir')
    const cliDbPath = setupHomeDb(cliDbDir)
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, cliDbPath, cliBrainRoot, frames })
    reader.tick()

    addConversation(cliDbPath, { id: 'a6c00055' })
    addConversation(cliDbPath, { id: 'a6c00056', parent: 'a6c00055', agent: 'cli-worker', depth: 1 })
    const topPath = join(cliBrainRoot, 'a6c00055', '.system_generated', 'logs', 'transcript.jsonl')
    const childPath = join(cliBrainRoot, 'a6c00056', '.system_generated', 'logs', 'transcript.jsonl')
    mkdirSync(dirname(topPath), { recursive: true })
    mkdirSync(dirname(childPath), { recursive: true })
    writeFileSync(topPath, `${JSON.stringify(userInput(0))}\n${JSON.stringify(planner(1, [projectRead(join(projectRoot, 'src', 'top.js'))]))}\n`)
    writeFileSync(childPath, `${JSON.stringify(planner(1, [projectRead(join(projectRoot, 'src', 'child.js'))]))}\n${JSON.stringify(generic(2, 'child ok'))}\n`)
    reader.tick()

    expect(reader.sessions().get('cli:a6c00055')).toMatchObject({ id: 'cli:a6c00055', decision: 'inside', lines: 2 })
    expect(reader.sessions().get('cli:a6c00056')).toMatchObject({ id: 'cli:a6c00056', parentId: 'cli:a6c00055', lines: 2 })
    const childDone = stepsOf(frames).find((step) => step.conversation_id === 'cli:a6c00056' && step.state === 'DONE')
    expect(childDone.root_conversation_id).toBe('cli:a6c00055')
    expect(childDone.name).toBe('cli-worker')
    expect(childDone.tool_info.output).toBe('child ok')
  })

  it('reads a replaced transcript of the same byte size from its start', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    const id = 'a6c04001'
    addConversation(dbPath, { id })
    const build = (fileName, padLen) => [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', fileName))]),
      generic(2, 'p'.repeat(padLen)),
    ].map((item) => `${JSON.stringify(item)}\n`).join('')

    let first = build('old-same.js', 20)
    let second = build('new-same.js', 20)
    const diff = Buffer.byteLength(first) - Buffer.byteLength(second)
    if (diff > 0) second = build('new-same.js', 20 + diff)
    else if (diff < 0) first = build('old-same.js', 20 - diff)
    expect(Buffer.byteLength(first)).toBe(Buffer.byteLength(second))

    const target = transcript(home, id)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, first)
    reader.tick()
    expect(stepsOf(frames).some((step) => step.tool_info?.parameters?.Path?.endsWith('old-same.js'))).toBe(true)

    const replacement = join(base, 'agy-same.jsonl')
    writeFileSync(replacement, second)
    renameSync(replacement, target)
    reader.tick()

    expect(stepsOf(frames).some((step) => step.tool_info?.parameters?.Path?.endsWith('new-same.js'))).toBe(true)
  })

  it('reads a larger replaced transcript from its start', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()

    const id = 'a6c04002'
    addConversation(dbPath, { id })
    const first = [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', 'old-big.js'))]),
      generic(2, 'ok'),
    ].map((item) => `${JSON.stringify(item)}\n`).join('')
    const second = [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', 'new-big.js'))]),
      generic(2, 'z'.repeat(500)),
    ].map((item) => `${JSON.stringify(item)}\n`).join('')
    expect(Buffer.byteLength(second)).toBeGreaterThan(Buffer.byteLength(first))

    const target = transcript(home, id)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, first)
    reader.tick()
    expect(stepsOf(frames).some((step) => step.tool_info?.parameters?.Path?.endsWith('old-big.js'))).toBe(true)

    const replacement = join(base, 'agy-big.jsonl')
    writeFileSync(replacement, second)
    renameSync(replacement, target)
    reader.tick()

    expect(stepsOf(frames).some((step) => step.tool_info?.parameters?.Path?.endsWith('new-big.js'))).toBe(true)
  })

  it('reads an existing transcript replaced with the same size after startup from its start', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const id = 'a6c04003'
    addConversation(dbPath, { id })
    const build = (fileName, padLen) => [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', fileName))]),
      generic(2, 'p'.repeat(padLen)),
    ].map((item) => `${JSON.stringify(item)}\n`).join('')

    let first = build('pre-same.js', 20)
    let second = build('post-same.js', 20)
    const diff = Buffer.byteLength(first) - Buffer.byteLength(second)
    if (diff > 0) second = build('post-same.js', 20 + diff)
    else if (diff < 0) first = build('pre-same.js', 20 - diff)
    expect(Buffer.byteLength(first)).toBe(Buffer.byteLength(second))

    const target = transcript(home, id)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, first)

    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, frames })
    reader.tick()
    expect(reader.sessions().get(id).lines).toBe(0)

    const replacement = join(base, 'agy-primed-same.jsonl')
    writeFileSync(replacement, second)
    renameSync(replacement, target)
    reader.tick()

    expect(stepsOf(frames).some((step) => step.tool_info?.parameters?.Path?.endsWith('post-same.js'))).toBe(true)
  })

  it('closes an open run and emits nothing more when a CLI-home conversation is marked skipped after priming', () => {
    const { base, projectRoot, home, dbPath } = setup()
    const cliDir = join(home, '.gemini', 'antigravity-cli')
    const cliDbPath = setupHomeDb(cliDir)
    const runs = join(base, 'runs')
    mkdirSync(runs, { recursive: true })
    const frames = []
    const reader = makeReader({ projectRoot, home, dbPath, runsFolder: runs, frames })
    reader.tick()

    addConversation(cliDbPath, { id: 'a6c00057' })
    writeHomeTranscript(cliDir, 'a6c00057', [
      userInput(0),
      planner(1, [projectRead(join(projectRoot, 'src', 'cli.js'))]),
    ])
    reader.tick()

    const entry = reader.sessions().get('cli:a6c00057')
    expect(reader.open().has('cli:a6c00057')).toBe(true)
    expect(reader.pending().has('cli:a6c00057')).toBe(true)
    const beforeSkip = frames.length

    writeFileSync(join(runs, 'agy-cli-late.meta.json'), `${JSON.stringify({ lane: 'agy', project: projectRoot, sessionId: 'a6c00057' })}\n`)
    const later = new Date(Date.now() + 60000)
    utimesSync(runs, later, later)
    appendHomeTranscript(cliDir, 'a6c00057', [
      generic(2, 'late result'),
      planner(3, [projectRead(join(projectRoot, 'src', 'more.js'))]),
    ])
    reader.tick()

    expect(entry.skipped).toBe(true)
    expect(entry.held).toEqual([])
    expect(reader.open().size).toBe(0)
    expect(reader.pending().size).toBe(0)
    expect(frames.slice(beforeSkip).map((frame) => [frame.type, frame.payload.status])).toEqual([
      ['heartbeat.run.status', 'succeeded'],
    ])
    const afterSkip = frames.length

    appendHomeTranscript(cliDir, 'a6c00057', [
      generic(4, 'even later'),
      planner(5, [projectRead(join(projectRoot, 'src', 'final.js'))]),
    ])
    reader.tick()

    expect(frames).toHaveLength(afterSkip)
    expect(entry.lines).toBe(2)
  })
})
