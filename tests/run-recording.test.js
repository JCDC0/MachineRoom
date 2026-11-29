import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { agentsFile, framesFromRun, recordingIndex, treeFile } from '../src/briefs/recording.js'
import { prepare } from '../src/model/source.js'
import { writeRecording } from '../scripts/recording-files.mjs'
import { makeTempDir, TEMP_ROOT } from './helpers/tempRoot.js'

const lanes = JSON.parse(readFileSync(new URL('../docs/agents/lanes.json', import.meta.url), 'utf8'))
const scenarioTree = JSON.parse(readFileSync(new URL('../public/fixtures/scenario-a-tree.json', import.meta.url), 'utf8'))
const scenarioHLog = readFileSync(new URL('../public/fixtures/scenario-h-run.jsonl', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((line) => JSON.parse(line))
  .filter((frame) => frame.type === 'heartbeat.run.log')
  .map((frame) => frame.payload.chunk)
  .join('')
  .replace(/\r?\n$/, '')
const scenarioChunks = readFileSync(new URL('../public/fixtures/scenario-a-run.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line))
  .filter((frame) => frame.type === 'heartbeat.run.log')
  .map((frame) => frame.payload.chunk)
  .join('')
  .split(/\r?\n/)
  .filter((line) => {
    try {
      return JSON.parse(line).type === 'tool_use'
    } catch {
      return false
    }
  })

const opencodeLanes = { opencode: { ...lanes.opencode, worktree: 'C:\\scratch\\agent-sandbox' } }
const opencodeRecord = {
  lane: 'opencode',
  startedAt: '2026-10-17T15:03:47.863Z',
  minutes: 5,
  exitCode: 0,
  killed: false,
}

describe('framesFromRun for OpenCode', () => {
  const log = scenarioChunks.slice(0, 3).join('\n')
  const frames = framesFromRun({ harness: 'opencode', log, record: opencodeRecord })

  it('builds the queued frame, the running frame, one log frame per tool line and the end frame', () => {
    expect(frames.map((frame) => frame.type)).toEqual([
      'heartbeat.run.queued',
      'heartbeat.run.status',
      'heartbeat.run.log',
      'heartbeat.run.log',
      'heartbeat.run.log',
      'heartbeat.run.status',
    ])
    expect(frames.map((frame) => frame.id)).toEqual([1, 2, 3, 4, 5, 6])
    expect(frames[0].createdAt).toBe('2026-10-17T15:03:47.863Z')
    expect(frames[1].payload.status).toBe('running')
    expect(frames[5].payload.status).toBe('succeeded')
    expect(frames[2].payload.chunk).toBe(`${scenarioChunks[0]}\n`)
    expect(frames[2].payload.ts).toBe(frames[2].createdAt)
  })

  it('keeps the frames in time order with ISO times and made-up ids', () => {
    const times = frames.map((frame) => Date.parse(frame.createdAt))
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(frames[0].payload.runId).toMatch(/^run-opencode-/)
    expect(frames[0].companyId).toMatch(/^company-opencode-/)
    expect(frames[0].payload.issueId).toMatch(/^issue-opencode-/)
    expect(frames[0].payload.agentId).toBe('agent-opencode')
    expect(frames[2].payload.seq).toBe(1)
    expect(frames[4].payload.seq).toBe(3)
  })

  it('prepares the frames into tool starts, touches and a run end', () => {
    const agents = agentsFile('opencode', opencodeLanes)
    const tree = treeFile('C:\\scratch\\agent-sandbox', scenarioTree.files)
    const { activities } = prepare({ frames, agentsFile: agents, treeFile: tree })
    expect(activities[0].type).toBe('run.queued')
    const starts = activities.filter((activity) => activity.type === 'tool.start')
    expect(starts.map((activity) => activity.label)).toEqual([
      '$ dir /b',
      '$ Get-ChildItem -Force | Select-Object Mode, Name',
      'read src/strings.js',
    ])
    expect(starts.map((activity) => activity.touches)).toEqual([
      [{ path: '', mode: 'list', kind: 'dir' }],
      [{ path: '', mode: 'list', kind: 'dir' }],
      [{ path: 'src/strings.js', mode: 'read', kind: 'file' }],
    ])
    expect(activities.find((activity) => activity.type === 'run.end')).toMatchObject({ ok: true, error: null })
  })
})

describe('framesFromRun for Hermes', () => {
  const session = readFileSync(new URL('./fixtures/hermes-session.jsonl', import.meta.url), 'utf8')
  const hermesLanes = { hermes: { ...lanes.hermes, worktree: 'C:\\work\\MachineRoom-hermes' } }
  const record = { lane: 'hermes', startedAt: '2026-10-19T15:05:15.000Z', minutes: 4, exitCode: 0, killed: false }
  const frames = framesFromRun({ harness: 'hermes', log: '', session, record })

  it('takes the time of each tool line from the result in the session export', () => {
    expect(frames).toHaveLength(5)
    expect(frames[2].createdAt).toBe('2026-10-19T15:05:21.150Z')
    expect(frames[3].createdAt).toBe('2026-10-19T15:05:26.806Z')
    expect(frames[2].payload.chunk.startsWith('┊')).toBe(true)
    expect(frames[2].payload.chunk).toContain('src\\briefs\\run.js')
    expect(frames[4].payload.status).toBe('succeeded')
  })

  it('prepares the frames into relative reads and writes and a run end', () => {
    const agents = agentsFile('hermes', hermesLanes)
    expect(frames[0].payload.agentId).toBe(agents.agents[0].id)
    const tree = treeFile('C:\\work\\MachineRoom-hermes', ['src/briefs/run.js', 'docs/agents/CHANGELOG.md'])
    const { activities } = prepare({ frames, agentsFile: agents, treeFile: tree })
    const starts = activities.filter((activity) => activity.type === 'tool.start')
    expect(starts.map((activity) => activity.label)).toEqual([
      'read src/briefs/run.js',
      'write docs/agents/CHANGELOG.md',
    ])
    expect(starts.map((activity) => activity.touches)).toEqual([
      [{ path: 'src/briefs/run.js', mode: 'read', kind: 'file' }],
      [{ path: 'docs/agents/CHANGELOG.md', mode: 'write', kind: 'file' }],
    ])
    expect(activities.find((activity) => activity.type === 'run.end')).toMatchObject({ ok: true, error: null })
  })
})

describe('the run end follows the record', () => {
  const log = scenarioChunks.slice(0, 1).join('\n')

  it('marks a non-zero exit as failed', () => {
    const frames = framesFromRun({ harness: 'opencode', log, record: { ...opencodeRecord, exitCode: 1 } })
    expect(frames[frames.length - 1].payload).toMatchObject({ status: 'failed', error: 'exit 1' })
  })

  it('marks a killed run as failed even when the exit code is zero', () => {
    const frames = framesFromRun({ harness: 'opencode', log, record: { ...opencodeRecord, killed: true } })
    expect(frames[frames.length - 1].payload).toMatchObject({ status: 'failed', error: 'killed' })
  })

  it('marks a run with no exit code as failed', () => {
    const frames = framesFromRun({ harness: 'opencode', log, record: { ...opencodeRecord, exitCode: null } })
    expect(frames[frames.length - 1].payload).toMatchObject({ status: 'failed', error: 'no exit code' })
  })
})

describe('agentsFile and treeFile', () => {
  it('names the agent and the worktree the same way the frames do', () => {
    const agents = agentsFile('hermes', lanes)
    expect(agents).toEqual({
      projectRoot: 'MachineRoom',
      agents: [
        {
          id: 'agent-hermes',
          key: 'hermes',
          name: 'Hermes',
          adapterType: 'hermes_local',
          parser: 'hermes',
          harness: 'hermes',
        },
      ],
    })
    const frames = framesFromRun({
      harness: 'hermes',
      log: '',
      session: readFileSync(new URL('./fixtures/hermes-session.jsonl', import.meta.url), 'utf8'),
      record: { lane: 'hermes', startedAt: '2026-10-19T15:05:15.000Z', exitCode: 0 },
    })
    expect(frames[0].payload.agentId).toBe(agents.agents[0].id)
  })

  it('takes the root from the base name of the worktree', () => {
    expect(treeFile('C:\\GitHub\\MachineRoom-hermes\\', ['src/a.js'])).toEqual({
      root: 'MachineRoom-hermes',
      files: ['src/a.js'],
    })
    expect(treeFile('C:\\GitHub\\MachineRoom\\.worktrees\\hermes', ['src/a.js']).root).toBe('MachineRoom')
    expect(treeFile('/work/Other/.worktrees/opencode/', ['src/a.js']).root).toBe('Other')
  })

  it('refuses an unknown lane and an unknown harness', () => {
    expect(() => agentsFile('nobody', lanes)).toThrow(/no lane named nobody/)
    expect(() => framesFromRun({ harness: 'unknown-harness', log: '', record: { lane: 'claude', startedAt: '2026-10-19T00:00:00.000Z' } })).toThrow(/does not know/)
    expect(() => framesFromRun({ harness: 'opencode', log: '', record: {} })).toThrow(/start time/)
  })
})

const temporary = []
const templates = new Map()
let templateRoot = ''

afterAll(() => {
  if (templateRoot) rmSync(templateRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

function tempFolder() {
  const dir = makeTempDir('mr-recording-')
  temporary.push(dir)
  return dir
}

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, shell: false })
  if (result.error || result.status !== 0) throw new Error(`git ${args[0]} failed: ${String(result.stderr ?? '').trim()}`)
  return String(result.stdout ?? '').trim()
}

function templateFor(files) {
  const key = JSON.stringify(files)
  if (templates.has(key)) return templates.get(key)
  if (!templateRoot) templateRoot = makeTempDir('mr-recording-template-')
  const dir = join(templateRoot, `repo-${templates.size}`)
  mkdirSync(dir)
  git(dir, ['init', '-q', '-b', 'main'])
  for (const [name, text] of Object.entries(files)) {
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  git(dir, ['add', '-A'])
  git(dir, ['-c', 'user.email=test@example.com', '-c', 'user.name=test', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'one'])
  templates.set(key, dir)
  return dir
}

function worktreeWith(files) {
  const dir = join(tempFolder(), 'repo')
  cpSync(templateFor(files), dir, { recursive: true })
  return { dir, sha: git(dir, ['rev-parse', 'HEAD']) }
}

function sessionFor(worktree) {
  const text = readFileSync(new URL('./fixtures/hermes-session.jsonl', import.meta.url), 'utf8')
  return text.replaceAll('C:\\\\work\\\\MachineRoom-hermes', worktree.replace(/\\/g, '\\\\'))
}

function readFrames(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function recordingOnce({ root, worktree, sha, name, startedAt = '2026-10-19T15:05:15.000Z', exitCode = 0, env = {} }) {
  const logPath = join(root, `${name}.log`)
  writeFileSync(logPath, 'the report\n')
  const record = {
    lane: 'hermes',
    briefs: ['T11'],
    model: 'deepseek/deepseek-v4.1-flash-1017',
    startedAt,
    minutes: 4,
    exitCode,
    killed: false,
    log: logPath,
    branch: 'feat/t11',
    commits: [`${sha} one`],
  }
  return writeRecording({ record, lanes: { hermes: { ...lanes.hermes, worktree } }, root, env, session: sessionFor(worktree) })
}

describe('recordingIndex', () => {
  const entry = (name) => ({ name, lane: 'hermes', briefs: [], model: 'm', start: 's', minutes: 1, exitCode: 0, frames: 1, toolCalls: 1 })

  it('puts the new entry first and keeps the older ones in order', () => {
    const next = recordingIndex([entry('a'), entry('b')], entry('c'))
    expect(next.map((item) => item.name)).toEqual(['c', 'a', 'b'])
    expect(next[0].frames).toBe(1)
  })

  it('replaces an older entry with the same name', () => {
    const older = { ...entry('a'), minutes: 9 }
    const next = recordingIndex([older, entry('b')], entry('a'))
    expect(next.map((item) => item.name)).toEqual(['a', 'b'])
    expect(next[0].minutes).toBe(1)
  })

  it('cuts the list to the limit and to 50 by default', () => {
    const many = Array.from({ length: 60 }, (unused, index) => entry(`r${index}`))
    expect(recordingIndex(many, entry('new'), 3).map((item) => item.name)).toEqual(['new', 'r0', 'r1'])
    expect(recordingIndex(many, entry('new'))).toHaveLength(50)
    expect(recordingIndex(many, entry('new'))[0].name).toBe('new')
  })

  it('drops junk entries and names that are not plain', () => {
    const junk = [null, 'x', 42, [], {}, { name: 5 }, { name: '../x' }, { name: 'a/b' }, { name: '' }, { name: '.hidden' }]
    const next = recordingIndex([...junk, entry('a')], entry('b'))
    expect(next.map((item) => item.name)).toEqual(['b', 'a'])
  })

  it('drops a new entry with no plain name and keeps the older list', () => {
    expect(recordingIndex([entry('a')], { name: '../x' }).map((item) => item.name)).toEqual(['a'])
    expect(recordingIndex([entry('a')], null).map((item) => item.name)).toEqual(['a'])
    expect(recordingIndex(null, entry('a')).map((item) => item.name)).toEqual(['a'])
  })
})

describe('writeRecording', () => {
  afterEach(() => {
    for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  it('writes the three recording files for a Hermes record from the session export it is given', () => {
    const { dir, sha } = worktreeWith({ 'src/briefs/run.js': 'x\n', 'docs/agents/CHANGELOG.md': 'y\n' })
    const root = tempFolder()
    const logPath = join(root, 'hermes-T10-20261020-101010.log')
    writeFileSync(logPath, 'the report\n')
    const record = {
      lane: 'hermes',
      startedAt: '2026-10-19T15:05:15.000Z',
      minutes: 4,
      exitCode: 0,
      killed: false,
      log: logPath,
      branch: 'feat/t10',
      commits: [`${sha} one`],
    }
    const written = writeRecording({ record, lanes: { hermes: { ...lanes.hermes, worktree: dir } }, root, env: {}, session: sessionFor(dir) })

    expect(written.name).toBe('hermes-T10-20261020-101010')
    expect(written.runPath).toBe(join(root, 'public', 'recordings', 'hermes-T10-20261020-101010-run.jsonl'))
    expect(written.agentsPath).toBe(join(root, 'public', 'recordings', 'hermes-T10-20261020-101010-agents.json'))
    expect(written.treePath).toBe(join(root, 'public', 'recordings', 'hermes-T10-20261020-101010-tree.json'))
    expect(written.frames).toBe(5)
    expect(written.toolCalls).toBe(2)

    const frames = readFrames(written.runPath)
    expect(frames).toHaveLength(5)
    expect(frames[frames.length - 1].payload).toMatchObject({ status: 'succeeded', error: null })
    const agents = JSON.parse(readFileSync(written.agentsPath, 'utf8'))
    expect(agents.agents[0]).toMatchObject({ key: 'hermes', parser: 'hermes' })
    const tree = JSON.parse(readFileSync(written.treePath, 'utf8'))
    expect([...tree.files].sort()).toEqual(['docs/agents/CHANGELOG.md', 'src/briefs/run.js'])
  })

  it('starts every test with the recordings and runs folders under the test temp root', () => {
    const under = (folder) => {
      const path = relative(TEMP_ROOT, folder ?? '')
      return path !== '' && !path.startsWith('..') && !isAbsolute(path)
    }
    expect(under(process.env.MACHINEROOM_RECORDINGS)).toBe(true)
    expect(under(process.env.MACHINEROOM_RUNS)).toBe(true)
    expect(process.env.MACHINEROOM_SAMPLE_MS).toBe('0')
  })

  it('writes into MACHINEROOM_RECORDINGS when it is set and keeps the index there', () => {
    const { dir, sha } = worktreeWith({ 'README.md': 'x\n' })
    const root = tempFolder()
    const elsewhere = tempFolder()
    const written = recordingOnce({ root, worktree: dir, sha, name: 'hermes-T11-20261020-101010', env: { MACHINEROOM_RECORDINGS: elsewhere } })
    expect(written.runPath).toBe(join(elsewhere, 'hermes-T11-20261020-101010-run.jsonl'))
    expect(existsSync(join(elsewhere, 'index.json'))).toBe(true)
    expect(existsSync(join(root, 'public', 'recordings'))).toBe(false)
  })

  it('writes the three recording files for an OpenCode record and marks a failed run', () => {
    const { dir, sha } = worktreeWith({ 'README.md': 'x\n' })
    const root = tempFolder()
    const logPath = join(root, 'opencode-T10-20261020-101010.log')
    writeFileSync(logPath, readFileSync(new URL('./fixtures/opencode-run-json.jsonl', import.meta.url), 'utf8'))
    const record = {
      lane: 'opencode',
      startedAt: '2026-10-20T10:10:10.000Z',
      minutes: 3,
      exitCode: 1,
      killed: false,
      log: logPath,
      branch: 'feat/t10',
      commits: [`${sha} one`],
    }
    const written = writeRecording({ record, lanes: { opencode: { ...lanes.opencode, worktree: dir } }, root, env: {} })

    expect(written.name).toBe('opencode-T10-20261020-101010')
    expect(written.frames).toBe(5)
    expect(written.toolCalls).toBe(2)
    const frames = readFrames(written.runPath)
    expect(frames[frames.length - 1].payload).toMatchObject({ status: 'failed', error: 'exit 1' })
    const tree = JSON.parse(readFileSync(written.treePath, 'utf8'))
    expect(tree.files).toEqual(['README.md'])
  })

  it('records a no-change run from its base commit', () => {
    const { dir, sha } = worktreeWith({ 'README.md': 'x\n' })
    const root = tempFolder()
    const logPath = join(root, 'opencode-T20-20261113-101010.log')
    writeFileSync(logPath, 'done\n')
    const record = {
      lane: 'opencode',
      startedAt: '2026-11-13T10:10:10.000Z',
      minutes: 1,
      exitCode: 0,
      killed: false,
      log: logPath,
      branch: '',
      commits: [],
      base: sha,
    }
    const written = writeRecording({ record, lanes: { opencode: { ...lanes.opencode, worktree: dir } }, root, env: {} })
    expect(written.name).toBe('opencode-T20-20261113-101010')
    const tree = JSON.parse(readFileSync(written.treePath, 'utf8'))
    expect(tree.files).toEqual(['README.md'])
  })

  it('records a no-change run at HEAD when it names no base', () => {
    const { dir } = worktreeWith({ 'README.md': 'x\n' })
    const root = tempFolder()
    const logPath = join(root, 'opencode-T20-20261113-101011.log')
    writeFileSync(logPath, 'done\n')
    const record = {
      lane: 'opencode',
      startedAt: '2026-11-13T10:10:11.000Z',
      minutes: 1,
      exitCode: 0,
      killed: false,
      log: logPath,
      branch: '',
      commits: [],
    }
    const written = writeRecording({ record, lanes: { opencode: { ...lanes.opencode, worktree: dir } }, root, env: {} })
    expect(written.name).toBe('opencode-T20-20261113-101011')
    const tree = JSON.parse(readFileSync(written.treePath, 'utf8'))
    expect(tree.files).toEqual(['README.md'])
  })

  it('refuses a record whose log is gone and writes nothing', () => {
    const { dir, sha } = worktreeWith({ 'README.md': 'x\n' })
    const root = tempFolder()
    const record = { lane: 'opencode', log: join(root, 'gone.log'), branch: 'main', commits: [`${sha} one`] }
    expect(() => writeRecording({ record, lanes: { opencode: { ...lanes.opencode, worktree: dir } }, root, env: {} })).toThrow('The log for that run is gone.')
    expect(existsSync(join(root, 'public'))).toBe(false)
  })

  it('refuses an unknown lane, an unknown harness and a lane with no command line', () => {
    const root = tempFolder()
    expect(() => writeRecording({ record: { lane: 'nobody' }, lanes, root, env: {} })).toThrow(/no lane named nobody/)
    const noCli = { ...lanes, agy: { ...lanes.agy, cli: undefined } }
    expect(() => writeRecording({ record: { lane: 'agy' }, lanes: noCli, root, env: {} })).toThrow(/no command line/)
    const unknown = { ...lanes, mystery: { name: 'Mystery', cli: { harness: 'mystery' } } }
    expect(() => writeRecording({ record: { lane: 'mystery' }, lanes: unknown, root, env: {} })).toThrow(
      'The lane mystery has no command line, so its run cannot be recorded.'
    )
  })

  it('writes the three recording files for an AGY record', () => {
    const { dir, sha } = worktreeWith({ 'src/strings.js': 'x\n' })
    const root = tempFolder()
    const logPath = join(root, 'agy-S6b-20261024-101010.log')
    writeFileSync(logPath, [
      JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'c1', step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { parameters: { Path: 'src/strings.js' } } } }),
      JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'c1', step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'read_file', tool_info: { parameters: { Path: 'src/strings.js' }, output: 'ok' } } }),
    ].join('\n'))
    const record = {
      lane: 'agy',
      startedAt: '2026-10-24T10:10:10.000Z',
      minutes: 2,
      exitCode: 0,
      killed: false,
      log: logPath,
      branch: 'feat/s6b',
      commits: [`${sha} one`],
    }
    const written = writeRecording({ record, lanes: { agy: { ...lanes.agy, worktree: dir } }, root, env: {} })

    expect(written.name).toBe('agy-S6b-20261024-101010')
    expect(written.frames).toBe(5)
    expect(written.toolCalls).toBe(1)
    const frames = readFrames(written.runPath)
    expect(frames[frames.length - 1].payload).toMatchObject({ status: 'succeeded', error: null })
    const agents = JSON.parse(readFileSync(written.agentsPath, 'utf8'))
    expect(agents.agents[0]).toMatchObject({ key: 'agy', adapterType: 'process', parser: 'agy' })
    const tree = JSON.parse(readFileSync(written.treePath, 'utf8'))
    expect(tree.files).toEqual(['src/strings.js'])
  })

  it('writes the three recording files for a Codex record', () => {
    const { dir, sha } = worktreeWith({ 'src/math.js': 'x\n' })
    const root = tempFolder()
    const logPath = join(root, 'codex-T3-20261112-101010.log')
    writeFileSync(logPath, [
      JSON.stringify({ type: 'thread.started', thread_id: 'thread-1' }),
      JSON.stringify({ type: 'item.started', item: { id: 'item_cmd_1', type: 'command_execution', command: 'git status', status: 'in_progress' } }),
      JSON.stringify({ type: 'item.completed', item: { id: 'item_cmd_1', type: 'command_execution', command: 'git status', status: 'completed', exit_code: 0 } }),
      JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } }),
    ].join('\n') + '\n')
    const record = {
      lane: 'codex',
      startedAt: '2026-11-12T10:10:10.000Z',
      minutes: 2,
      exitCode: 0,
      killed: false,
      log: logPath,
      branch: 'feat/p74',
      commits: [`${sha} one`],
    }
    const written = writeRecording({ record, lanes: { codex: { ...lanes.codex, worktree: dir } }, root, env: {} })

    expect(written.name).toBe('codex-T3-20261112-101010')
    expect(written.frames).toBe(5)
    expect(written.toolCalls).toBe(1)
    const frames = readFrames(written.runPath)
    expect(frames.map((frame) => frame.type)).toEqual([
      'heartbeat.run.queued',
      'heartbeat.run.status',
      'heartbeat.run.log',
      'heartbeat.run.log',
      'heartbeat.run.status',
    ])
    expect(frames[2].payload.chunk).toContain('git status')
    expect(frames[4].payload).toMatchObject({ status: 'succeeded', error: null })
    const agents = JSON.parse(readFileSync(written.agentsPath, 'utf8'))
    expect(agents.agents[0]).toMatchObject({ key: 'codex', adapterType: 'codex_local', parser: 'codex' })
    const tree = JSON.parse(readFileSync(written.treePath, 'utf8'))
    expect(tree.files).toEqual(['src/math.js'])
  })

  it('writes the three recording files for a MachineRoom native record', () => {
    const { dir, sha } = worktreeWith({ 'src/math.js': 'x\n' })
    const root = tempFolder()
    const logPath = join(root, 'native-T1-20261112-101010.log')
    writeFileSync(logPath, [
      JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'call_1', name: 'Read', input: { file_path: 'src/math.js' } }] } }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'ok', is_error: false }] } }),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', total_cost_usd: 0.001 }),
    ].join('\n') + '\n')
    const record = {
      lane: 'native',
      startedAt: '2026-11-12T10:10:10.000Z',
      minutes: 2,
      exitCode: 0,
      killed: false,
      log: logPath,
      branch: 'feat/p88',
      commits: [`${sha} one`],
    }
    const written = writeRecording({ record, lanes: { native: { ...lanes.native, worktree: dir } }, root, env: {} })

    expect(written.name).toBe('native-T1-20261112-101010')
    expect(written.frames).toBe(5)
    expect(written.toolCalls).toBe(1)
    const frames = readFrames(written.runPath)
    expect(frames.map((frame) => frame.type)).toEqual([
      'heartbeat.run.queued',
      'heartbeat.run.status',
      'heartbeat.run.log',
      'heartbeat.run.log',
      'heartbeat.run.status',
    ])
    expect(frames[2].payload.chunk).toContain('tool_use')
    expect(frames[4].payload).toMatchObject({ status: 'succeeded', error: null })
    const agents = JSON.parse(readFileSync(written.agentsPath, 'utf8'))
    expect(agents.agents[0]).toMatchObject({ key: 'native', adapterType: 'machineroom_local', parser: 'machineroom' })
    const tree = JSON.parse(readFileSync(written.treePath, 'utf8'))
    expect(tree.files).toEqual(['src/math.js'])
  })

  it('writes the three recording files for a Claude record from scenario-h', () => {
    const tree = JSON.parse(readFileSync(new URL('../public/fixtures/scenario-h-tree.json', import.meta.url), 'utf8'))
    const { dir, sha } = worktreeWith(Object.fromEntries(tree.files.map((name) => [name, 'x\n'])))
    const root = tempFolder()
    const logPath = join(root, 'claude-T10-20261024-101010.log')
    writeFileSync(logPath, `${scenarioHLog}\n`)
    const record = {
      lane: 'claude',
      startedAt: '2026-10-24T09:11:59.000Z',
      minutes: 3,
      exitCode: 0,
      killed: false,
      log: logPath,
      branch: 'feat/s6g',
      commits: [`${sha} one`],
    }
    const written = writeRecording({ record, lanes: { claude: { ...lanes.claude, worktree: dir } }, root, env: {} })

    expect(written.name).toBe('claude-T10-20261024-101010')
    expect(written.frames).toBe(31)
    expect(written.toolCalls).toBe(14)
    const frames = readFrames(written.runPath)
    expect(frames[frames.length - 1].payload).toMatchObject({ status: 'succeeded', error: null })
    const agents = JSON.parse(readFileSync(written.agentsPath, 'utf8'))
    expect(agents.agents[0]).toMatchObject({ key: 'claude', adapterType: 'claude_local', parser: 'claude' })
    const writtenTree = JSON.parse(readFileSync(written.treePath, 'utf8'))
    expect([...writtenTree.files].sort()).toEqual([...tree.files].sort())
  })

  it('masks a key in the log before it writes the recording', () => {
    const { dir, sha } = worktreeWith({ 'README.md': 'x\n' })
    const root = tempFolder()
    const logPath = join(root, 'opencode-T10-key.log')
    const key = `sk-${'b'.repeat(32)}`
    writeFileSync(logPath, `${JSON.stringify({
      type: 'tool_use',
      timestamp: Date.parse('2026-10-20T10:10:10.000Z'),
      part: {
        type: 'tool',
        id: 'key-call',
        tool: 'bash',
        state: { status: 'completed', input: { command: `echo OPENROUTER_API_KEY=${key}` }, output: '' },
      },
    })}\n`)
    const record = {
      lane: 'opencode',
      startedAt: '2026-10-20T10:10:10.000Z',
      minutes: 1,
      exitCode: 0,
      killed: false,
      log: logPath,
      branch: 'feat/t10',
      commits: [`${sha} one`],
    }
    const written = writeRecording({ record, lanes: { opencode: { ...lanes.opencode, worktree: dir } }, root, env: {} })

    expect(written.toolCalls).toBe(1)
    const text = readFileSync(written.runPath, 'utf8')
    expect(text).not.toContain(key)
    expect(text).toContain('OPENROUTER_API_KEY=[key]')
  })

  it('writes an index with the new entry and no index error', () => {
    const { dir, sha } = worktreeWith({ 'src/briefs/run.js': 'x\n', 'docs/agents/CHANGELOG.md': 'y\n' })
    const root = tempFolder()
    const written = recordingOnce({ root, worktree: dir, sha, name: 'hermes-T11-20261020-101010' })

    expect(written.indexError).toBeNull()
    const index = JSON.parse(readFileSync(join(root, 'public', 'recordings', 'index.json'), 'utf8'))
    expect(index).toEqual([
      {
        name: 'hermes-T11-20261020-101010',
        lane: 'hermes',
        briefs: ['T11'],
        model: 'deepseek/deepseek-v4.1-flash-1017',
        start: '2026-10-19T15:05:15.000Z',
        minutes: 4,
        exitCode: 0,
        frames: 5,
        toolCalls: 2,
      },
    ])
  })

  it('puts a second recording first in the index', () => {
    const { dir, sha } = worktreeWith({ 'src/briefs/run.js': 'x\n', 'docs/agents/CHANGELOG.md': 'y\n' })
    const root = tempFolder()
    recordingOnce({ root, worktree: dir, sha, name: 'hermes-T11-20261020-101010' })
    recordingOnce({ root, worktree: dir, sha, name: 'hermes-T11-20261020-111111', startedAt: '2026-10-19T16:05:15.000Z' })

    const index = JSON.parse(readFileSync(join(root, 'public', 'recordings', 'index.json'), 'utf8'))
    expect(index.map((item) => item.name)).toEqual(['hermes-T11-20261020-111111', 'hermes-T11-20261020-101010'])
    expect(index[0].start).toBe('2026-10-19T16:05:15.000Z')
  })

  it('drops an entry whose run file is gone', () => {
    const { dir, sha } = worktreeWith({ 'src/briefs/run.js': 'x\n', 'docs/agents/CHANGELOG.md': 'y\n' })
    const root = tempFolder()
    const first = recordingOnce({ root, worktree: dir, sha, name: 'hermes-T11-20261020-101010' })
    rmSync(first.runPath)
    recordingOnce({ root, worktree: dir, sha, name: 'hermes-T11-20261020-111111', startedAt: '2026-10-19T16:05:15.000Z' })

    const index = JSON.parse(readFileSync(join(root, 'public', 'recordings', 'index.json'), 'utf8'))
    expect(index.map((item) => item.name)).toEqual(['hermes-T11-20261020-111111'])
  })

  it('replaces an index it cannot read', () => {
    const { dir, sha } = worktreeWith({ 'src/briefs/run.js': 'x\n', 'docs/agents/CHANGELOG.md': 'y\n' })
    const root = tempFolder()
    const folder = join(root, 'public', 'recordings')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'index.json'), 'not json at all\n')
    const written = recordingOnce({ root, worktree: dir, sha, name: 'hermes-T11-20261020-101010' })

    expect(written.indexError).toBeNull()
    const index = JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8'))
    expect(index.map((item) => item.name)).toEqual(['hermes-T11-20261020-101010'])
  })

  it('keeps the recording and returns an index error when the index cannot be written', () => {
    const { dir, sha } = worktreeWith({ 'src/briefs/run.js': 'x\n', 'docs/agents/CHANGELOG.md': 'y\n' })
    const root = tempFolder()
    const folder = join(root, 'public', 'recordings')
    mkdirSync(join(folder, 'index.json'), { recursive: true })
    const written = recordingOnce({ root, worktree: dir, sha, name: 'hermes-T11-20261020-101010' })

    expect(written.name).toBe('hermes-T11-20261020-101010')
    expect(existsSync(written.runPath)).toBe(true)
    expect(existsSync(written.treePath)).toBe(true)
    expect(written.indexError).toMatch(/^The index of the recordings could not be written: /)
  })

  it('writes each recording file through a temporary file and renames it atomically', () => {
    const { dir, sha } = worktreeWith({ 'src/briefs/run.js': 'x\n', 'docs/agents/CHANGELOG.md': 'y\n' })
    const root = tempFolder()
    const folder = join(root, 'public', 'recordings')
    const logPath = join(root, 'hermes-T11-atomic.log')
    writeFileSync(logPath, 'the report\n')
    const renames = []
    const written = writeRecording({
      record: {
        lane: 'hermes',
        startedAt: '2026-10-20T10:10:10.000Z',
        minutes: 1,
        exitCode: 0,
        killed: false,
        log: logPath,
        branch: 'feat/atomic',
        commits: [`${sha} one`],
      },
      lanes: { hermes: { ...lanes.hermes, worktree: dir } },
      root,
      env: {},
      session: sessionFor(dir),
      rename: (from, to) => {
        renames.push({ from, to })
        renameSync(from, to)
      },
    })
    expect(existsSync(written.runPath)).toBe(true)
    expect(existsSync(written.agentsPath)).toBe(true)
    expect(existsSync(written.treePath)).toBe(true)
    expect(renames).toHaveLength(4)
    for (const item of renames) {
      expect(basename(item.from)).toMatch(/^\./)
      expect(basename(item.from)).toMatch(/\.tmp$/)
    }
    const remainingTempFiles = readdirSync(folder).filter((file) => file.endsWith('.tmp'))
    expect(remainingTempFiles).toHaveLength(0)
  })

  it('removes the temporary file when writing a recording file fails', () => {
    const { dir, sha } = worktreeWith({ 'src/briefs/run.js': 'x\n', 'docs/agents/CHANGELOG.md': 'y\n' })
    const root = tempFolder()
    const logPath = join(root, 'hermes-T11-atomic-fail.log')
    writeFileSync(logPath, 'the report\n')
    let failedTemp = null
    expect(() =>
      writeRecording({
        record: {
          lane: 'hermes',
          startedAt: '2026-10-20T10:10:10.000Z',
          minutes: 1,
          exitCode: 0,
          killed: false,
          log: logPath,
          branch: 'feat/atomic',
          commits: [`${sha} one`],
        },
        lanes: { hermes: { ...lanes.hermes, worktree: dir } },
        root,
        env: {},
        session: sessionFor(dir),
        rename: (from) => {
          failedTemp = from
          throw new Error('disk full')
        },
      })
    ).toThrow(/The recording could not be written/)
    expect(failedTemp).toBeTruthy()
    expect(existsSync(failedTemp)).toBe(false)
  })
})
