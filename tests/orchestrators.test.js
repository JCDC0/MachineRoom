import { fakeOwnerHeaders, fakeResolveOwner, ownerHeadersFor, ownerPairing, ownerRefusal } from './helpers/owner.js'
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createBridge } from '../server/index.js'
import { activeLanesFileFor, projectLanesFileFor, writeActiveLanes, writeHiddenLanes } from '../server/active-lanes.js'
import { createLanesSource, createRecordsCache, subOrchestratorAgent } from '../server/lanes-source.js'
import { chatFileFor, BRANCH_INDEX_PROBLEM, COMPACT_RUNNING_PROBLEM, COMPACTED_MESSAGE, CONFIRM_AUTOCOMPACT_PROBLEM, CONFIRM_HARNESS_PROBLEM, CONFIRM_MODE_PROBLEM, HARNESS_MODE_CHANGED_PROBLEM, MODE_PROBLEM, NO_NEW_REPORT, NO_REPORT, RESTART_MESSAGE } from '../server/orchestrator.js'
import {
  availableHarnesses,
  branchChanges,
  CONFIRM_LADDER_PROBLEM,
  createOrchestrators,
  LANE_ENDED_PROBLEM,
  LANE_LIMIT_PROBLEM,
  MAIN_MESSAGE_PROBLEM,
  NO_ORCHESTRATOR_PROBLEM,
  NO_TOKEN_PROBLEM,
  PAGE_LADDER_PROBLEM,
  PAGE_MESSAGE_PROBLEM,
  SCOPE_UNREAD_PROBLEM,
} from '../server/orchestrators.js'
import { saveEndpoints } from '../server/endpoints.js'
import { gitPath } from '../server/programPath.js'
import { parseRunArgs, runRecord } from '../src/briefs/run.js'
import { getJson, postJson, readFrames } from './helpers/bridge.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'
import { isHarnessAvailable } from '../server/agents-config.js'
import { saveAgentDepth } from '../server/agent-depth.js'
import { seatsFileFor, writeSeats } from '../server/seats.js'
const assumeInstalled = (key, options) => key === 'claude' || key === 'opencode' || isHarnessAvailable(key, options)

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PROMPT = 'project={{PROJECT}}\nmachineroom={{MACHINEROOM}}\nruns={{RUNS}}\nbridge={{BRIDGE}}'
const LANES = {
  orchestrator: { name: 'Orchestrator', harness: 'Claude Code', cli: { harness: 'claude', bin: 'claude', model: 'opus', contextWindow: 200000 } },
  opencode: { name: 'OpenCode', harness: 'OpenCode', cli: { harness: 'opencode', bin: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' } },
  opencode2: { name: 'OpenCode 2', harness: 'OpenCode', cli: { harness: 'opencode', bin: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' } },
  claude: { name: 'Claude Code', harness: 'Claude Code', cli: { harness: 'claude', bin: 'claude', model: 'sonnet' } },
}
const FRONTEND = {
  id: 'frontend',
  name: 'Frontend',
  harness: 'claude',
  model: 'sonnet',
  lanes: ['opencode'],
  scope: ['src/ui/**'],
  restricted: true,
  setBy: 'owner',
}

const FAKE_AGENT = [
  "import { appendFileSync, existsSync } from 'node:fs'",
  'const args = process.argv.slice(2)',
  "const calls = String(process.env.MR_CALLS ?? '')",
  "if (calls) appendFileSync(calls, JSON.stringify({ pid: process.pid, args, cwd: process.cwd() }) + '\\n')",
  "const mode = String(process.env.MR_MODE ?? 'reply')",
  "const claude = args.includes('-p')",
  "const prompt = claude ? String(args[args.indexOf('-p') + 1] ?? '') : String(args.at(-1) ?? '')",
  'const hold = async () => {',
  "  while (!existsSync(String(process.env.MR_RELEASE ?? ''))) {",
  '    await new Promise((done) => setTimeout(done, 20))',
  '  }',
  '}',
  'if (claude) {',
  "  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'fake' }))",
  "  const extraAssistant = String(process.env.MR_ASSISTANT_LINES ?? '')",
  "  if (extraAssistant) {",
  "    for (const line of JSON.parse(extraAssistant)) console.log(JSON.stringify(line))",
  "  }",
  "  console.log(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Working.' }] } }))",
  "  if (mode === 'hold') await hold()",
  "  const keyReply = 'I read OPENROUTER_API_KEY=' + 'sk-or-v1-' + 'q'.repeat(24) + ' in the file.'",
  "  const reply = mode === 'empty' ? '' : mode === 'no_report' ? 'NO_REPORT' : mode === 'key' ? keyReply : 'Reply: ' + prompt.split('\\n').join(' / ').slice(0, 200)",
  "  const input = Number(process.env.MR_INPUT ?? 12)",
  "  console.log(JSON.stringify({ type: 'result', subtype: 'success', result: reply, total_cost_usd: 0.125, usage: { input_tokens: input, output_tokens: 3 } }))",
  '} else {',
  "  const at = args.indexOf('--session')",
  "  const sessionId = at === -1 ? (String(process.env.MR_SESSION_ID || '') || 'ses_fake_first') : String(args[at + 1] ?? '')",
  "  console.log(JSON.stringify({ type: 'step_start', timestamp: 1, sessionID: sessionId, part: { type: 'step-start' } }))",
  "  console.log(JSON.stringify({ type: 'tool_use', timestamp: 2, sessionID: sessionId, part: { id: 'prt_1', type: 'tool', tool: 'read', state: { status: 'completed', input: { filePath: 'src/math.js' } } } }))",
  "  if (mode === 'hold') await hold()",
  "  console.log(JSON.stringify({ type: 'text', timestamp: 3, sessionID: sessionId, part: { type: 'text', text: 'Working.' } }))",
  "  const reply = mode === 'no_report' ? 'NO_REPORT' : 'Reply: ' + prompt.split('\\n').join(' / ').slice(0, 200)",
  "  console.log(JSON.stringify({ type: 'text', timestamp: 4, sessionID: sessionId, part: { type: 'text', text: reply } }))",
  "  const input = Number(process.env.MR_INPUT ?? 12)",
  "  console.log(JSON.stringify({ type: 'step_finish', timestamp: 5, sessionID: sessionId, part: { type: 'step-finish', cost: 0.25, tokens: { input, output: 3 } } }))",
  '}',
].join('\n')

const RUNNER = [
  "import { appendFileSync } from 'node:fs'",
  'const args = process.argv.slice(2)',
  "const target = String(args.shift() ?? '')",
  "appendFileSync(target, JSON.stringify(args) + '\\n')",
  "console.log('args ' + args.join(' '))",
].join('\n')

const LANE_RUNNER = [
  "import { appendFileSync, existsSync } from 'node:fs'",
  'const args = process.argv.slice(2)',
  "const calls = String(args[0] ?? '')",
  "const release = String(args[1] ?? '')",
  "appendFileSync(calls, JSON.stringify({ args: args.slice(2), ticket: process.env.MACHINEROOM_LANE_TICKET ?? '', bridge: process.env.MACHINEROOM_BRIDGE ?? '' }) + '\\n')",
  "while (release && !existsSync(release)) await new Promise((done) => setTimeout(done, 20))",
].join('\n')

const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn()
  }
})

function sleep(ms) {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms))
}

async function waitFor(check, timeoutMs = 15000, what = 'the condition') {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`)
    await sleep(15)
  }
}

function readLines(file) {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    })
    .filter(Boolean)
}

function git(folder, args) {
  const result = spawnSync(gitPath(), args, { cwd: folder, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${String(result.stderr ?? '').trim()}`)
  return String(result.stdout ?? '').trim()
}

function makeWorktree(project, base) {
  const folder = join(base, 'worktree')
  git(project, ['worktree', 'add', '-b', 'feat/k2', folder])
  mkdirSync(join(folder, 'Src', 'ui'), { recursive: true })
  mkdirSync(join(folder, 'server'), { recursive: true })
  writeFileSync(join(folder, 'Src', 'ui', 'a.jsx'), 'two\n')
  writeFileSync(join(folder, 'server', 'x.js'), 'outside\n')
  git(folder, ['add', '.'])
  git(folder, ['commit', '-m', 'change'])
  return folder
}

function makeBase({ ladder = null, branch = '' } = {}) {
  const base = makeTempDir('mr-orchestrators-')
  const runs = join(base, 'runs')
  const projectRoot = join(base, 'project')
  mkdirSync(runs, { recursive: true })
  mkdirSync(projectRoot, { recursive: true })
  if (branch) {
    mkdirSync(join(projectRoot, 'Src', 'ui'), { recursive: true })
    writeFileSync(join(projectRoot, 'Src', 'ui', 'a.jsx'), 'one\n')
    git(projectRoot, ['init', '-b', branch])
    git(projectRoot, ['config', 'user.email', 'test@example.com'])
    git(projectRoot, ['config', 'user.name', 'Test'])
    git(projectRoot, ['add', '.'])
    git(projectRoot, ['commit', '-m', 'base'])
  }
  const script = join(base, 'fake-agent.mjs')
  writeFileSync(script, FAKE_AGENT)
  const promptFile = join(base, 'orchestrator-agent.md')
  writeFileSync(promptFile, PROMPT)
  const callsFile = join(base, 'calls.jsonl')
  const releaseFile = join(base, 'release')
  const behaviour = { mode: 'reply' }
  const spawnFake = (file, args, options) => {
    const env = {
      ...(options.env ?? process.env),
      MR_CALLS: callsFile,
      MR_MODE: behaviour.mode,
      MR_RELEASE: releaseFile,
      MR_INPUT: String(behaviour.input ?? 12),
      MR_SESSION_ID: String(behaviour.sessionId ?? ''),
      MR_ASSISTANT_LINES: behaviour.assistantLines ? JSON.stringify(behaviour.assistantLines) : '',
    }
    return spawn(process.execPath, [script, ...args], { ...options, env })
  }
  if (ladder) {
    writeFileSync(
      chatFileFor(projectRoot, runs, 'orchestrator'),
      `${JSON.stringify({ project: projectRoot, sessionId: null, state: 'idle', messages: [], pending: [], ladder })}\n`
    )
  }
  const files = {
    base,
    runs,
    projectRoot,
    script,
    promptFile,
    callsFile,
    releaseFile,
    behaviour,
    spawnFake,
    calls: () => readLines(callsFile),
    chat: (id = 'orchestrator') => {
      try {
        return JSON.parse(readFileSync(chatFileFor(projectRoot, runs, id), 'utf8'))
      } catch {
        return null
      }
    },
  }
  cleanups.push(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return files
}

function makeRig(files, extra = {}) {
  const activeFile = activeLanesFileFor(files.projectRoot, files.runs)
  if (!existsSync(activeFile) && extra.active !== false) {
    writeActiveLanes(activeFile, Object.keys(LANES).filter((k) => k !== 'orchestrator'))
  }
  const { active: _active, ...rest } = extra
  const registry = createOrchestrators({
    resolveOwner: fakeResolveOwner,
    projectRoot: files.projectRoot,
    runsFolder: files.runs,
    lanes: LANES,
    spawn: files.spawnFake,
    promptFile: files.promptFile,
    bridgeUrl: () => 'http://127.0.0.1:5999',
    onNotice: () => {},
    harnessAvailable: assumeInstalled,
    ...rest,
  })
  cleanups.push(() => registry.close())
  return { ...files, registry }
}

it('includes fresh seat counts on each OpenCode turn', async () => {
  const rig = makeRig(makeBase({ ladder: { subs: [{ ...FRONTEND, harness: 'opencode', model: '' }] } }))
  const file = seatsFileFor(rig.projectRoot, rig.runs)
  writeSeats(file, { rings: [4, 3], grants: { frontend: { lanes: 2, subs: 1 } } })
  const frontend = rig.registry.find('frontend')
  frontend.send({ text: 'First question', confirmed: true })
  await waitIdle(rig.registry, 'frontend', 1)
  expect(rig.calls()[0].args.at(-1)).toContain('Seat grant: 2 lanes and 0 subs. Free seats: ring 1, 1.')
  writeSeats(file, { rings: [4, 2], grants: { frontend: { lanes: 1, subs: 0 } } })
  frontend.send({ text: 'Next question', confirmed: true })
  await waitIdle(rig.registry, 'frontend', 2)
  const resumed = rig.calls()[1].args
  expect(resumed).toContain('--session')
  expect(resumed.at(-1)).toBe('Next question\n\nSeat grant: 1 lane and 0 subs. Free seats: ring 1, 0.')
})

function bridgeOptions(files, extra = {}) {
  return {
    ...ownerPairing,
    projectRoot: files.projectRoot,
    port: 0,
    env: {},
    briefsDir: join(REPO_ROOT, 'docs', 'agents'),
    lanesFile: join(REPO_ROOT, 'docs', 'agents', 'lanes.json'),
    orchestratorPrompt: files.promptFile,
    lanesSource: { folder: files.runs, lanes: LANES, pollMs: 20, quietMs: 60000 },
    orchestratorSpawn: files.spawnFake,
    orchestratorHarnessAvailable: assumeInstalled,
    ...extra,
  }
}

async function makeBridge(files, extra = {}) {
  writeActiveLanes(activeLanesFileFor(files.projectRoot, files.runs), Object.keys(LANES).filter((k) => k !== 'orchestrator'))
  const bridge = createBridge(bridgeOptions(files, extra))
  cleanups.push(() => bridge.stop())
  const { url } = await bridge.start()
  return { ...files, bridge, url }
}

function messagesOf(registry, id = 'orchestrator') {
  const instance = registry.find(id)
  return instance ? instance.answer().messages : []
}

function turnMessages(registry, id = 'orchestrator') {
  return messagesOf(registry, id).filter((message) => message.from === 'orchestrator')
}

function frame(runName, status = 'succeeded', lane = 'opencode') {
  return { type: 'heartbeat.run.status', payload: { runId: `run-${runName}`, agentId: `agent-${lane}`, status } }
}

function appendRecord(files, { logName, lane = 'opencode', startedBy, project = '' }) {
  const log = join(files.runs, `${logName}.log`)
  writeFileSync(log, 'a log\n')
  const record = {
    lane,
    briefs: ['K1'],
    model: 'm',
    startedAt: '2026-10-25T12:00:00.000Z',
    minutes: 2,
    exitCode: 0,
    killed: false,
    costUsd: 0.5,
    log,
    branch: 'feat/k1-work',
    commits: ['abc1234 Work'],
    ...(startedBy ? { startedBy } : {}),
    ...(project ? { project } : {}),
  }
  appendFileSync(join(files.runs, 'runs.jsonl'), `${JSON.stringify(record)}\n`)
  return record
}

async function waitIdle(registry, id, turns) {
  await waitFor(
    () => registry.find(id)?.answer().state === 'idle' && turnMessages(registry, id).length === turns,
    15000,
    `${id} turn ${turns} to end`
  )
}

async function pagePost(url, body) {
  return getJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
    body: JSON.stringify(body),
  })
}

function tokenPost(url, body, token = '') {
  return getJson(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { 'X-MachineRoom-Orchestrator': token } : {}),
    },
    body: JSON.stringify(body),
  })
}

function lanePost(url, ticket, body) {
  return getJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-MachineRoom-Lane': ticket },
    body: JSON.stringify(body),
  })
}

function holdLaneRunner(files) {
  const runner = join(files.base, 'lane-runner.mjs')
  const calls = join(files.base, 'lane-runner.jsonl')
  const release = join(files.base, 'lane-release')
  writeFileSync(runner, LANE_RUNNER)
  return { runnerCommand: { file: process.execPath, args: [runner, calls, release] }, calls, release }
}

describe('branchChanges', () => {
  it('diffs against the project branch, not main', () => {
    const base = makeTempDir('mr-branch-')
    cleanups.push(() => removeTempDir(base))
    const project = join(base, 'project')
    mkdirSync(join(project, 'src', 'ui'), { recursive: true })
    writeFileSync(join(project, 'src', 'ui', 'a.jsx'), 'one\n')
    git(project, ['init', '-b', 'trunk'])
    git(project, ['config', 'user.email', 'test@example.com'])
    git(project, ['config', 'user.name', 'Test'])
    git(project, ['add', '.'])
    git(project, ['commit', '-m', 'base'])

    const worktree = join(base, 'worktree')
    git(project, ['worktree', 'add', '-b', 'feat/k2', worktree])
    mkdirSync(join(worktree, 'server'), { recursive: true })
    writeFileSync(join(worktree, 'src', 'ui', 'a.jsx'), 'two\n')
    writeFileSync(join(worktree, 'server', 'x.js'), 'outside\n')
    git(worktree, ['add', '.'])
    git(worktree, ['commit', '-m', 'change'])

    expect(branchChanges({ project: worktree }, {}, { project })).toEqual(['server/x.js', 'src/ui/a.jsx'])
  })

  it('does not run a repository fsmonitor hook while reading changes', () => {
    const base = makeTempDir('mr-branch-')
    cleanups.push(() => removeTempDir(base))
    const project = join(base, 'project')
    mkdirSync(project, { recursive: true })
    writeFileSync(join(project, 'a.txt'), 'one\n')
    git(project, ['init', '-b', 'trunk'])
    git(project, ['config', 'user.email', 'test@example.com'])
    git(project, ['config', 'user.name', 'Test'])
    git(project, ['add', '.'])
    git(project, ['commit', '-m', 'base'])
    const marker = join(base, 'fsmonitor-ran')
    const hook = join(base, 'fsmonitor-hook')
    const slashed = (path) => path.split('\\').join('/')
    writeFileSync(hook, `#!/bin/sh\necho ran > "${slashed(marker)}"\nexit 1\n`, { mode: 0o777 })
    git(project, ['config', 'core.fsmonitor', slashed(hook)])
    branchChanges({ project }, {}, { project })
    expect(existsSync(marker)).toBe(false)
  })

  it('reads only a lane own changes from the base commit its newest record names', () => {
    const base = makeTempDir('mr-branch-')
    cleanups.push(() => removeTempDir(base))
    const project = join(base, 'project')
    mkdirSync(join(project, 'src'), { recursive: true })
    writeFileSync(join(project, 'src', 'a.js'), 'one\n')
    git(project, ['init', '-b', 'main'])
    git(project, ['config', 'user.email', 'test@example.com'])
    git(project, ['config', 'user.name', 'Test'])
    git(project, ['add', '.'])
    git(project, ['commit', '-m', 'base'])
    const fork = git(project, ['rev-parse', 'HEAD'])

    git(project, ['switch', '-c', 'feat/other'])
    mkdirSync(join(project, 'server'), { recursive: true })
    writeFileSync(join(project, 'server', 'other.js'), 'other\n')
    git(project, ['add', '.'])
    git(project, ['commit', '-m', 'other'])
    const laneBase = git(project, ['rev-parse', 'HEAD'])

    git(project, ['switch', 'main'])
    writeFileSync(join(project, 'README.md'), 'the project moved on\n')
    git(project, ['add', '.'])
    git(project, ['commit', '-m', 'later'])

    const worktree = join(base, 'worktree')
    git(project, ['worktree', 'add', '-b', 'feat/lane', worktree, laneBase])
    writeFileSync(join(worktree, 'src', 'a.js'), 'two\n')
    git(worktree, ['add', '.'])
    git(worktree, ['commit', '-m', 'lane change'])

    expect(branchChanges({ project: worktree, lane: 'opencode' }, {}, { project })).toEqual(['server/other.js', 'src/a.js'])
    expect(branchChanges({ project: worktree, lane: 'opencode' }, {}, {
      project,
      records: [{ lane: 'opencode', base: fork }, { lane: 'opencode', base: laneBase }],
    })).toEqual(['src/a.js'])
    expect(branchChanges({ project: worktree, lane: 'opencode' }, {}, {
      project,
      records: [{ lane: 'opencode', base: laneBase }, { lane: 'opencode' }],
    })).toEqual(['server/other.js', 'src/a.js'])
  })

  it('lists paths relative to a project that sits below the repository root', () => {
    const base = makeTempDir('mr-branch-')
    cleanups.push(() => removeTempDir(base))
    const repo = join(base, 'repo')
    const project = join(repo, 'packages', 'app')
    mkdirSync(join(project, 'src'), { recursive: true })
    writeFileSync(join(project, 'src', 'a.js'), 'one\n')
    git(repo, ['init', '-b', 'main'])
    git(repo, ['config', 'user.email', 'test@example.com'])
    git(repo, ['config', 'user.name', 'Test'])
    git(repo, ['add', '.'])
    git(repo, ['commit', '-m', 'base'])

    const worktree = join(base, 'worktree')
    git(repo, ['worktree', 'add', '-b', 'feat/k2', worktree])
    mkdirSync(join(worktree, 'packages', 'app', 'server'), { recursive: true })
    writeFileSync(join(worktree, 'packages', 'app', 'src', 'a.js'), 'two\n')
    writeFileSync(join(worktree, 'packages', 'app', 'server', 'y.js'), 'outside\n')
    git(worktree, ['add', '.'])
    git(worktree, ['commit', '-m', 'change'])

    expect(branchChanges({ project: worktree }, {}, { project })).toEqual(['server/y.js', 'src/a.js'])
  })

  it('lists uncommitted paths beside the committed ones', () => {
    const base = makeTempDir('mr-branch-')
    cleanups.push(() => removeTempDir(base))
    const project = join(base, 'project')
    mkdirSync(join(project, 'src'), { recursive: true })
    mkdirSync(join(project, 'server'), { recursive: true })
    writeFileSync(join(project, 'src', 'old.js'), 'old\n')
    writeFileSync(join(project, 'server', 'edited.js'), 'one\n')
    git(project, ['init', '-b', 'main'])
    git(project, ['config', 'user.email', 'test@example.com'])
    git(project, ['config', 'user.name', 'Test'])
    git(project, ['add', '.'])
    git(project, ['commit', '-m', 'base'])

    const worktree = join(base, 'worktree')
    git(project, ['worktree', 'add', '-b', 'feat/k3', worktree])
    writeFileSync(join(worktree, 'server', 'committed.js'), 'committed\n')
    git(worktree, ['add', '.'])
    git(worktree, ['commit', '-m', 'change'])
    writeFileSync(join(worktree, 'server', 'committed.js'), 'committed again\n')
    writeFileSync(join(worktree, 'server', 'edited.js'), 'two\n')
    writeFileSync(join(worktree, 'secret.txt'), 'secret\n')
    mkdirSync(join(worktree, 'secret'), { recursive: true })
    git(worktree, ['mv', 'src/old.js', 'secret/moved.js'])

    const changes = branchChanges({ project: worktree }, {}, { project })
    expect(Array.isArray(changes), `branchChanges returned ${JSON.stringify(changes)}`).toBe(true)
    expect(changes.sort()).toEqual(
      ['secret/moved.js', 'secret.txt', 'server/committed.js', 'server/edited.js', 'src/old.js'].sort()
    )
  })

  it('lists an untracked file in the project folder', () => {
    const base = makeTempDir('mr-branch-')
    cleanups.push(() => removeTempDir(base))
    const project = join(base, 'project')
    mkdirSync(join(project, 'src'), { recursive: true })
    writeFileSync(join(project, 'src', 'a.js'), 'one\n')
    git(project, ['init', '-b', 'main'])
    git(project, ['config', 'user.email', 'test@example.com'])
    git(project, ['config', 'user.name', 'Test'])
    git(project, ['add', '.'])
    git(project, ['commit', '-m', 'base'])
    writeFileSync(join(project, 'secret.txt'), 'secret\n')

    expect(branchChanges({ project })).toEqual(['secret.txt'])
  })

  it('lists only the committed changes when the tree is clean', () => {
    const base = makeTempDir('mr-branch-')
    cleanups.push(() => removeTempDir(base))
    const project = join(base, 'project')
    mkdirSync(join(project, 'src'), { recursive: true })
    writeFileSync(join(project, 'src', 'a.js'), 'one\n')
    git(project, ['init', '-b', 'main'])
    git(project, ['config', 'user.email', 'test@example.com'])
    git(project, ['config', 'user.name', 'Test'])
    git(project, ['add', '.'])
    git(project, ['commit', '-m', 'base'])

    const worktree = join(base, 'worktree')
    git(project, ['worktree', 'add', '-b', 'feat/k3', worktree])
    writeFileSync(join(worktree, 'src', 'a.js'), 'two\n')
    mkdirSync(join(worktree, 'server'), { recursive: true })
    writeFileSync(join(worktree, 'server', 'b.js'), 'outside\n')
    git(worktree, ['add', '.'])
    git(worktree, ['commit', '-m', 'change'])

    expect(branchChanges({ project: worktree }, {}, { project }).sort()).toEqual(['server/b.js', 'src/a.js'])
  })

  it('reads a lane worktree only from the lane file own keys', () => {
    const lanes = Object.create({ opencode: { worktree: join(REPO_ROOT, 'no-such-lane-worktree') } })
    expect(branchChanges({ lane: 'opencode' }, lanes)).toEqual([])
  })
})

describe('the orchestrator registry', () => {
  it('sends the agents and family notices when the ladder changes', async () => {
    const notices = []
    let answer = null
    const rig = makeRig(makeBase(), {
      onNotice: (event) => notices.push(event.topic),
      readJsonBody: async () => ({ ladder: { subs: [FRONTEND] }, by: 'owner', confirmed: true }),
      sendJson: (req, res, status, body) => {
        answer = { status, body }
      },
    })
    const req = { method: 'POST', headers: fakeOwnerHeaders }
    await rig.registry.handle(req, {}, new URL('http://127.0.0.1/api/orchestrator/ladder'))
    expect(answer.status).toBe(200)
    expect(notices).toEqual(expect.arrayContaining(['agents', 'family']))
  })

  it('keeps the main orchestrator alone and unchanged when there is no ladder', async () => {
    const rig = makeRig(makeBase())
    const list = rig.registry.list()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      id: 'orchestrator',
      name: 'Orchestrator',
      harness: 'claude',
      model: 'claude-opus-5-6',
      state: 'idle',
      scope: [],
      restricted: false,
      setBy: 'owner',
    })
    expect([...list[0].lanes].sort()).toEqual(['claude', 'opencode', 'opencode2'])
    expect(rig.registry.find('frontend')).toBeNull()
    expect(rig.chat()).toBeTruthy()
    expect(Object.hasOwn(rig.chat(), 'ladder')).toBe(false)

    rig.registry.main.send({ text: 'Hello', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    const record = readLines(join(rig.runs, 'runs.jsonl')).at(-1)
    expect(record.lane).toBe('orchestrator')
    expect(basename(record.log)).toMatch(/^orchestrator-chat-/)
    expect(rig.calls()[0].args).toContain('-p')

    appendRecord(rig, { logName: 'opencode-K1-20261025-120000', startedBy: 'orchestrator' })
    rig.registry.onFrame(frame('opencode-K1-20261025-120000'))
    await waitIdle(rig.registry, 'orchestrator', 2)
    expect(rig.calls()[1].args[1]).toContain('Run opencode-K1-20261025-120000 on lane opencode ended: succeeded.')
  })

  it('leaves out a retired lane from the main orchestrator lanes', () => {
    const files = makeBase()
    const lanesWithRetired = {
      ...LANES,
      hermes: { name: 'Hermes', retired: true, cli: { harness: 'hermes', bin: 'hermes', model: 'hermes-3' } },
    }
    const activeFile = activeLanesFileFor(files.projectRoot, files.runs)
    writeActiveLanes(activeFile, ['opencode', 'hermes', 'claude'])
    const rig = makeRig(files, { lanes: lanesWithRetired })
    const mainEntry = rig.registry.list()[0]
    expect(mainEntry.lanes).toContain('opencode')
    expect(mainEntry.lanes).toContain('claude')
    expect(mainEntry.lanes).not.toContain('hermes')
    expect(rig.registry.sector('orchestrator').lanes).toEqual(mainEntry.lanes)
  })

  it('leaves out an inactive lane when an active choice has been made', () => {
    const files = makeBase()
    const activeFile = activeLanesFileFor(files.projectRoot, files.runs)
    writeActiveLanes(activeFile, ['opencode'])
    const rig = makeRig(files)
    const mainEntry = rig.registry.list()[0]
    expect(mainEntry.lanes).toEqual(['opencode'])
    expect(rig.registry.sector('orchestrator').lanes).toEqual(['opencode'])
  })

  it('leaves out a lane that a sub orchestrator claims', () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const activeFile = activeLanesFileFor(files.projectRoot, files.runs)
    writeActiveLanes(activeFile, ['opencode', 'opencode2', 'claude'])
    const rig = makeRig(files)
    const list = rig.registry.list()
    expect(list[0].lanes).toEqual(['opencode2', 'claude'])
    expect(list[1].lanes).toEqual(['opencode'])
    expect(rig.registry.sector('orchestrator').lanes).toEqual(['opencode2', 'claude'])
  })

  it('lists no lanes when no active lanes choice has been made', () => {
    const files = makeBase()
    const rig = makeRig(files, { active: false })
    const mainEntry = rig.registry.list()[0]
    expect(mainEntry.lanes).toEqual([])
    expect(rig.registry.sector('orchestrator').lanes).toEqual([])
  })

  it('reads and sets autocompact per orchestrator', async () => {
    const rig = await makeBridge(makeBase())
    const chat = await getJson(`${rig.url}/api/orchestrator`)
    expect(chat.status).toBe(200)
    expect(chat.body).toMatchObject({
      contextTokens: null,
      contextWindow: 200000,
      autocompact: true,
      autocompactMode: 'percent',
      autocompactValue: 80,
      compactRules: '',
      autocompactPercent: 80,
    })
    expect((await getJson(`${rig.url}/api/orchestrators`)).body[0]).toMatchObject({
      contextTokens: null,
      contextWindow: 200000,
      autocompact: true,
      autocompactMode: 'percent',
      autocompactValue: 80,
      compactRules: '',
      autocompactPercent: 80,
    })

    const noOwner = await postJson(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', on: false, confirmed: true })
    expect(noOwner.status).toBe(401)
    expect(noOwner.body).toEqual(ownerRefusal)

    expect((await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', on: false })).body).toEqual({
      error: CONFIRM_AUTOCOMPACT_PROBLEM,
    })
    expect((await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', on: 'yes', confirmed: true })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', percent: 0, confirmed: true })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', percent: 101, confirmed: true })).status).toBe(400)
    expect(
      (await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', mode: 'tokens', value: 999, confirmed: true })).status
    ).toBe(400)
    expect(
      (await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', mode: 'tokens', value: 10000001, confirmed: true })).status
    ).toBe(400)
    expect(
      (await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', mode: 'invalid', confirmed: true })).status
    ).toBe(400)
    expect(
      (await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', rules: 'a'.repeat(2001), confirmed: true })).status
    ).toBe(400)

    const off = await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', on: false, percent: 75, confirmed: true })
    expect(off.status).toBe(200)
    expect(off.body).toEqual({
      id: 'orchestrator',
      autocompact: false,
      autocompactMode: 'percent',
      autocompactValue: 75,
      compactRules: '',
      autocompactPercent: 75,
    })
    expect((await getJson(`${rig.url}/api/orchestrator`)).body.autocompact).toBe(false)
    expect((await getJson(`${rig.url}/api/orchestrator`)).body.autocompactPercent).toBe(75)
    expect(rig.chat().autocompact).toBe(false)
    expect(rig.chat().autocompactPercent).toBe(75)

    const tokensRes = await pagePost(`${rig.url}/api/orchestrator/autocompact`, {
      id: 'orchestrator',
      mode: 'tokens',
      value: 60000,
      rules: 'Keep all decisions.',
      confirmed: true,
    })
    expect(tokensRes.status).toBe(200)
    expect(tokensRes.body).toMatchObject({
      id: 'orchestrator',
      autocompact: false,
      autocompactMode: 'tokens',
      autocompactValue: 60000,
      compactRules: 'Keep all decisions.',
    })
    expect((await getJson(`${rig.url}/api/orchestrator`)).body).toMatchObject({
      autocompactMode: 'tokens',
      autocompactValue: 60000,
      compactRules: 'Keep all decisions.',
    })

    const page = await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'orchestrator', on: true, confirmed: true })
    expect(page.status).toBe(200)
    expect((await getJson(`${rig.url}/api/orchestrator`)).body.autocompact).toBe(true)
    expect((await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'missing', on: true, confirmed: true })).status).toBe(404)

    await pagePost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [FRONTEND] }, by: 'owner', confirmed: true })
    expect((await getJson(`${rig.url}/api/orchestrators`)).body[1]).toMatchObject({
      contextTokens: null,
      contextWindow: 200000,
      autocompact: true,
      autocompactMode: 'percent',
      autocompactValue: 80,
      compactRules: '',
      autocompactPercent: 80,
    })
    expect((await pagePost(`${rig.url}/api/orchestrator/autocompact`, { id: 'frontend', on: false, percent: 60, confirmed: true })).status).toBe(200)
    expect(rig.chat('frontend').autocompact).toBe(false)
    expect(rig.chat('frontend').autocompactPercent).toBe(60)
  })

  it('compacts a sub orchestrator on claude and on opencode on its own at 500,000 tokens and does not touch parent chat', async () => {
    const BACKEND = {
      id: 'backend',
      name: 'Backend',
      harness: 'opencode',
      model: 'opencode/deepseek-v4.1-flash-free',
      lanes: ['opencode2'],
      scope: ['server/**'],
      restricted: false,
      setBy: 'owner',
    }
    const files = makeBase({ ladder: { subs: [FRONTEND, BACKEND] } })
    const rig = makeRig(files)

    rig.registry.main.send({ text: 'Main standing rules', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    const mainMessagesBefore = messagesOf(rig.registry, 'orchestrator').length

    const frontend = rig.registry.find('frontend')
    expect(
      frontend.setAutocompact({ on: true, mode: 'tokens', value: 500000, confirmed: true })
    ).toEqual({
      status: 200,
      body: { id: 'frontend', autocompact: true, autocompactMode: 'tokens', autocompactValue: 500000, compactRules: '', autocompactPercent: 250 },
    })

    files.behaviour.mode = 'no_report'
    files.behaviour.input = 500000
    frontend.send({ text: 'Frontend Claude turn reaching 500,000 tokens', confirmed: true })
    await waitFor(
      () => files.chat('frontend').messages.some((m) => m.from === 'room' && m.text.startsWith(COMPACTED_MESSAGE)),
      15000,
      'frontend compact message'
    )
    await waitIdle(rig.registry, 'frontend', 2)

    expect(files.chat('frontend').messages.some((m) => m.from === 'room' && m.text.startsWith(COMPACTED_MESSAGE))).toBe(true)
    expect(files.chat('frontend').sessionId).toBeNull()
    expect(files.chat('frontend').summary).toBeTruthy()

    expect(messagesOf(rig.registry, 'orchestrator')).toHaveLength(mainMessagesBefore)
    expect(messagesOf(rig.registry, 'orchestrator').some((m) => m.text === COMPACTED_MESSAGE)).toBe(false)
    expect(messagesOf(rig.registry, 'orchestrator').some((m) => m.from === 'sub:frontend')).toBe(false)

    const backend = rig.registry.find('backend')
    expect(
      backend.setAutocompact({ on: true, mode: 'tokens', value: 500000, confirmed: true })
    ).toEqual({
      status: 200,
      body: { id: 'backend', autocompact: true, autocompactMode: 'tokens', autocompactValue: 500000, compactRules: '', autocompactPercent: null },
    })

    files.behaviour.input = 500000
    backend.send({ text: 'Backend OpenCode turn reaching 500,000 tokens', confirmed: true })
    await waitFor(
      () => files.chat('backend').messages.some((m) => m.from === 'room' && m.text.startsWith(COMPACTED_MESSAGE)),
      15000,
      'backend compact message'
    )
    await waitIdle(rig.registry, 'backend', 2)

    expect(files.chat('backend').messages.some((m) => m.from === 'room' && m.text.startsWith(COMPACTED_MESSAGE))).toBe(true)
    expect(files.chat('backend').sessionId).toBeNull()
    expect(files.chat('backend').summary).toBeTruthy()

    expect(messagesOf(rig.registry, 'orchestrator')).toHaveLength(mainMessagesBefore)
    expect(messagesOf(rig.registry, 'orchestrator').some((m) => m.from === 'sub:backend')).toBe(false)
  })

  it('reports a sub orchestrator context from its last model call rather than the turn total', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const rig = makeRig(files)
    const frontend = rig.registry.find('frontend')
    files.behaviour.assistantLines = [
      { type: 'assistant', message: { role: 'assistant', content: [], usage: { input_tokens: 5000 } } },
      { type: 'assistant', message: { role: 'assistant', content: [], usage: { input_tokens: 67491 } } },
    ]
    files.behaviour.input = 725456
    files.behaviour.mode = 'no_report'

    frontend.send({ text: 'Sub turn with multiple calls.', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)

    expect(frontend.answer().contextTokens).toBe(67491)
    const listEntry = rig.registry.list().find((entry) => entry.id === 'frontend')
    expect(listEntry.contextTokens).toBe(67491)

    const runsLines = readFileSync(join(files.runs, 'runs.jsonl'), 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    expect(runsLines.at(-1)?.inputTokens).toBe(725456)
  })

  it('never starts a compact turn for a lane run from run-lane', async () => {
    let answer = null
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const rig = makeRig(files, {
      readJsonBody: async () => ({ id: 'opencode', confirmed: true }),
      sendJson: (req, res, status, body) => {
        answer = { status, body }
      },
    })

    rig.registry.main.send({ text: 'Main task', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)

    appendRecord(rig, { logName: 'opencode-K1-20261025-120000', startedBy: 'orchestrator', inputTokens: 600000, costUsd: 1.5 })
    rig.registry.onFrame(frame('opencode-K1-20261025-120000'))
    await waitIdle(rig.registry, 'orchestrator', 2)

    const wake = messagesOf(rig.registry, 'orchestrator').find((m) => m.from === 'room' && m.text.includes('opencode-K1-20261025-120000'))
    expect(wake).toBeTruthy()

    const laneCalls = files.calls().filter((call) => call.args.includes('run-lane') || call.args.includes('--compact'))
    expect(laneCalls).toHaveLength(0)

    expect(rig.registry.find('opencode')).toBeNull()

    const req = { method: 'POST', headers: fakeOwnerHeaders }
    await rig.registry.handle(req, {}, new URL('http://127.0.0.1/api/orchestrator/compact'))
    expect(answer.status).toBe(404)
    expect(answer.body).toEqual({ error: NO_ORCHESTRATOR_PROBLEM })
  })

  it('compacts now and sets the model for an orchestrator', async () => {
    const rig = await makeBridge(makeBase())
    const noOwnerCompact = await postJson(`${rig.url}/api/orchestrator/compact`, { confirmed: true })
    expect(noOwnerCompact.status).toBe(401)
    expect(noOwnerCompact.body).toEqual(ownerRefusal)

    const noOwnerModel = await postJson(`${rig.url}/api/orchestrator/model`, { model: 'claude-sonnet-5-6', confirmed: true })
    expect(noOwnerModel.status).toBe(401)
    expect(noOwnerModel.body).toEqual(ownerRefusal)

    expect((await pagePost(`${rig.url}/api/orchestrator/compact`, {})).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/compact`, { confirmed: true })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/compact`, { confirmed: true, keep: 'a'.repeat(2001) })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/compact`, { id: 'missing', confirmed: true })).status).toBe(404)

    expect((await pagePost(`${rig.url}/api/orchestrator/model`, { confirmed: false })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/model`, { model: 'unlisted-model', confirmed: true })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/model`, { model: 'opencode/deepseek-v4.1-flash-free', confirmed: true })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/model`, { id: 'missing', model: 'claude-haiku-5-5', confirmed: true })).status).toBe(404)

    const modelSet = await pagePost(`${rig.url}/api/orchestrator/model`, { model: 'claude-haiku-5-5', confirmed: true })
    expect(modelSet.status).toBe(200)
    expect(modelSet.body).toEqual({ id: 'orchestrator', model: 'claude-haiku-5-5' })
    expect((await getJson(`${rig.url}/api/orchestrator`)).body.model).toBe('claude-haiku-5-5')
    expect((await getJson(`${rig.url}/api/orchestrators`)).body[0].model).toBe('claude-haiku-5-5')
  })

  it('sets the harness and model for an orchestrator over the bridge route', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const lanes = {
      ...LANES,
      orchestrator: { ...LANES.orchestrator, cli: { harness: 'claude', bin: process.execPath, model: 'opus' } },
      claude: { name: 'Claude Code', harness: 'Claude Code', cli: { harness: 'claude', bin: process.execPath, model: 'sonnet' } },
      opencode: { name: 'OpenCode', harness: 'OpenCode', cli: { harness: 'opencode', bin: process.execPath, model: 'opencode-go/deepseek-v4.1-flash' } },
      acp: { name: 'ACP', harness: 'ACP', cli: { harness: 'acp', bin: join(files.base, 'does-not-exist.exe'), model: 'm' } },
    }
    const rig = await makeBridge(files, { lanesSource: { folder: files.runs, lanes, pollMs: 20, quietMs: 60000 } })

    const noOwnerHarness = await postJson(`${rig.url}/api/orchestrator/harness`, { harness: 'claude', model: 'claude-haiku-5-5', confirmed: true })
    expect(noOwnerHarness.status).toBe(401)
    expect(noOwnerHarness.body).toEqual(ownerRefusal)

    expect((await pagePost(`${rig.url}/api/orchestrator/harness`, { harness: 'claude', model: 'claude-haiku-5-5' })).body).toEqual({
      error: CONFIRM_HARNESS_PROBLEM,
    })

    const unavailableHarness = await pagePost(`${rig.url}/api/orchestrator/harness`, { harness: 'acp', model: 'some-model', confirmed: true })
    expect(unavailableHarness.status).toBe(400)
    expect(unavailableHarness.body).toEqual({ error: 'The harness acp is not available on this computer.' })

    const unavailableModel = await pagePost(`${rig.url}/api/orchestrator/harness`, { harness: 'claude', model: 'opencode/deepseek-v4.1-flash-free', confirmed: true })
    expect(unavailableModel.status).toBe(400)
    expect(unavailableModel.body).toEqual({ error: 'The model opencode/deepseek-v4.1-flash-free is not available for claude.' })

    expect((await pagePost(`${rig.url}/api/orchestrator/harness`, { id: 'missing', harness: 'claude', model: 'claude-haiku-5-5', confirmed: true })).status).toBe(404)

    const mainChanged = await pagePost(`${rig.url}/api/orchestrator/harness`, { harness: 'claude', model: 'claude-sonnet-5-6', confirmed: true })
    expect(mainChanged.status).toBe(200)
    expect(mainChanged.body).toMatchObject({
      id: 'orchestrator',
      harness: 'claude',
      model: 'claude-sonnet-5-6',
      contextWindow: null,
    })
    expect(rig.chat('orchestrator')).toMatchObject({
      harness: 'claude',
      model: 'claude-sonnet-5-6',
      contextWindow: null,
      sessionId: null,
    })

    const subChanged = await pagePost(`${rig.url}/api/orchestrator/harness`, { id: 'frontend', harness: 'opencode', model: 'opencode/deepseek-v4.1-flash-free', confirmed: true })
    expect(subChanged.status).toBe(200)
    expect(subChanged.body).toMatchObject({
      id: 'frontend',
      harness: 'opencode',
      model: 'opencode/deepseek-v4.1-flash-free',
      contextWindow: null,
    })
    expect(rig.chat('frontend')).toMatchObject({
      harness: 'opencode',
      model: 'opencode/deepseek-v4.1-flash-free',
      sessionId: null,
    })
    expect(rig.chat('orchestrator').ladder.subs[0]).toMatchObject({
      id: 'frontend',
      harness: 'opencode',
      model: 'opencode/deepseek-v4.1-flash-free',
    })

    const list = (await getJson(`${rig.url}/api/orchestrators`)).body
    expect(list[0].harnesses).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ harness: 'claude' }),
        expect.objectContaining({ harness: 'opencode' }),
      ])
    )
    const claudeEntry = list[0].harnesses.find((item) => item.harness === 'claude')
    expect(claudeEntry.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'claude-sonnet-5-6' }),
      ])
    )

    files.behaviour.mode = 'hold'
    await pagePost(`${rig.url}/api/orchestrator/messages`, { id: 'orchestrator', text: 'Work on something', confirmed: true })
    await waitFor(() => rig.chat('orchestrator')?.state === 'working')
    const runningConflict = await pagePost(`${rig.url}/api/orchestrator/harness`, { harness: 'claude', model: 'claude-haiku-5-5', confirmed: true })
    expect(runningConflict.status).toBe(409)
    expect(runningConflict.body).toEqual({ error: COMPACT_RUNNING_PROBLEM })
    writeFileSync(files.releaseFile, 'go')
    await waitFor(() => rig.chat('orchestrator')?.state === 'idle')
  })

  it('sets a permission mode over the bridge route', async () => {
    const files = makeBase()
    const rig = await makeBridge(files)

    const initial = await getJson(`${rig.url}/api/orchestrator`)
    expect(initial.body.mode).toBe('auto')
    expect(initial.body.modes.map((mode) => mode.id)).toEqual(['plan', 'ask', 'edits', 'auto', 'bypass'])
    expect((await getJson(`${rig.url}/api/orchestrators`)).body[0]).toMatchObject({
      mode: 'auto',
      modes: initial.body.modes,
    })

    const noOwner = await postJson(`${rig.url}/api/orchestrator/mode`, { mode: 'plan', confirmed: true })
    expect(noOwner.status).toBe(401)
    expect(noOwner.body).toEqual(ownerRefusal)

    expect((await pagePost(`${rig.url}/api/orchestrator/mode`, { mode: 'plan' })).body).toEqual({ error: CONFIRM_MODE_PROBLEM })
    expect((await pagePost(`${rig.url}/api/orchestrator/mode`, { mode: 'manual', confirmed: true })).body).toEqual({ error: MODE_PROBLEM })
    expect((await pagePost(`${rig.url}/api/orchestrator/mode`, { mode: 'bogus', confirmed: true })).body).toEqual({ error: MODE_PROBLEM })
    expect((await pagePost(`${rig.url}/api/orchestrator/mode`, { id: 'missing', mode: 'plan', confirmed: true })).status).toBe(404)

    const saved = await pagePost(`${rig.url}/api/orchestrator/mode`, { mode: 'plan', confirmed: true })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ id: 'orchestrator', mode: 'plan' })
    expect((await getJson(`${rig.url}/api/orchestrator`)).body.mode).toBe('plan')
    expect((await getJson(`${rig.url}/api/orchestrators`)).body[0].mode).toBe('plan')
    expect(files.chat('orchestrator').mode).toBe('plan')

    files.behaviour.mode = 'hold'
    await pagePost(`${rig.url}/api/orchestrator/messages`, { text: 'Work on something', confirmed: true })
    await waitFor(() => rig.chat('orchestrator')?.state === 'working')
    const conflict = await pagePost(`${rig.url}/api/orchestrator/mode`, { mode: 'edits', confirmed: true })
    expect(conflict.status).toBe(409)
    expect(conflict.body).toEqual({ error: COMPACT_RUNNING_PROBLEM })
    writeFileSync(files.releaseFile, 'go')
    await waitFor(() => rig.chat('orchestrator')?.state === 'idle')
  })

  it('starts a new chat at the default mode and keeps an old chat on the legacy mode', async () => {
    const fresh = await makeBridge(makeBase())
    expect((await getJson(`${fresh.url}/api/orchestrator`)).body.mode).toBe('auto')

    const older = makeBase({ ladder: { subs: [] } })
    const oldRig = await makeBridge(older)
    expect((await getJson(`${oldRig.url}/api/orchestrator`)).body.mode).toBe('bypass')
    expect(older.chat('orchestrator').mode).toBeUndefined()
  })

  it('answers 400 for malformed encoding in approval and session routes', async () => {
    const rig = await makeBridge(makeBase())
    const answers = await Promise.all([
      pagePost(`${rig.url}/api/orchestrator/approvals/%ZZ`, { allow: true, confirmed: true }),
      pagePost(`${rig.url}/api/orchestrator/sessions/%ZZ/open`, { confirmed: true }),
      pagePost(`${rig.url}/api/orchestrator/sessions/%ZZ/delete`, { confirmed: true }),
      getJson(`${rig.url}/api/orchestrator/sessions/%ZZ`),
    ])
    for (const answer of answers) {
      expect(answer.status).toBe(400)
      expect(answer.body).toEqual({ error: 'The path has invalid encoding.' })
    }
  })

  it('keeps a mode the new harness lists and otherwise sets its default', async () => {
    const files = makeBase()
    const lanes = {
      ...LANES,
      orchestrator: { ...LANES.orchestrator, cli: { ...LANES.orchestrator.cli, bin: process.execPath } },
      claude: { ...LANES.claude, cli: { ...LANES.claude.cli, bin: process.execPath } },
      opencode: { ...LANES.opencode, cli: { ...LANES.opencode.cli, bin: process.execPath } },
    }
    const rig = await makeBridge(files, { lanesSource: { folder: files.runs, lanes, pollMs: 20, quietMs: 60000 } })

    expect((await pagePost(`${rig.url}/api/orchestrator/mode`, { mode: 'bypass', confirmed: true })).status).toBe(200)
    const toOpencode = await pagePost(`${rig.url}/api/orchestrator/harness`, {
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      confirmed: true,
    })
    expect(toOpencode.status).toBe(200)
    expect(toOpencode.body.mode).toBe('auto')

    expect((await pagePost(`${rig.url}/api/orchestrator/mode`, { mode: 'plan', confirmed: true })).status).toBe(200)
    const toClaude = await pagePost(`${rig.url}/api/orchestrator/harness`, {
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })
    expect(toClaude.status).toBe(200)
    expect(toClaude.body.mode).toBe('plan')
    expect(files.chat('orchestrator').mode).toBe('plan')
  })

  it('refuses a stale mode on a harness change and accepts a matching one', async () => {
    const files = makeBase({ ladder: { subs: [{ id: 'frontend', name: 'Frontend', harness: 'claude', model: 'claude-sonnet-5-6', lanes: ['opencode'] }] } })
    const lanes = {
      ...LANES,
      orchestrator: { ...LANES.orchestrator, cli: { ...LANES.orchestrator.cli, bin: process.execPath } },
      claude: { ...LANES.claude, cli: { ...LANES.claude.cli, bin: process.execPath } },
      opencode: { ...LANES.opencode, cli: { ...LANES.opencode.cli, bin: process.execPath } },
    }
    const rig = await makeBridge(files, { lanesSource: { folder: files.runs, lanes, pollMs: 20, quietMs: 60000 } })

    expect((await pagePost(`${rig.url}/api/orchestrator/mode`, { id: 'frontend', mode: 'edits', confirmed: true })).status).toBe(200)

    const stale = await pagePost(`${rig.url}/api/orchestrator/harness`, {
      id: 'frontend',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      mode: 'plan',
      confirmed: true,
    })
    expect(stale.status).toBe(409)
    expect(stale.body).toEqual({ error: HARNESS_MODE_CHANGED_PROBLEM })
    expect(rig.chat('frontend')).toMatchObject({ harness: 'claude', model: 'claude-sonnet-5-6', mode: 'edits' })

    const matching = await pagePost(`${rig.url}/api/orchestrator/harness`, {
      id: 'frontend',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      mode: 'edits',
      confirmed: true,
    })
    expect(matching.status).toBe(200)
    expect(matching.body).toMatchObject({ id: 'frontend', harness: 'opencode', mode: 'edits' })

    expect((await pagePost(`${rig.url}/api/orchestrator/harness`, {
      id: 'frontend',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })).status).toBe(200)
    expect((await pagePost(`${rig.url}/api/orchestrator/mode`, { id: 'frontend', mode: 'bypass', confirmed: true })).status).toBe(200)

    const wrongFallback = await pagePost(`${rig.url}/api/orchestrator/harness`, {
      id: 'frontend',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      mode: 'bypass',
      confirmed: true,
    })
    expect(wrongFallback.status).toBe(409)
    expect(wrongFallback.body).toEqual({ error: HARNESS_MODE_CHANGED_PROBLEM })
    expect(rig.chat('frontend')).toMatchObject({ harness: 'claude', mode: 'bypass' })

    const rightFallback = await pagePost(`${rig.url}/api/orchestrator/harness`, {
      id: 'frontend',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      mode: 'auto',
      confirmed: true,
    })
    expect(rightFallback.status).toBe(200)
    expect(rightFallback.body).toMatchObject({ id: 'frontend', harness: 'opencode', mode: 'auto' })
  })

  it('offers and sets the machineroom harness when an endpoint is saved', async () => {
    const files = makeBase()
    saveEndpoints(files.runs, [
      {
        name: 'Work',
        provider: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        keyName: 'openrouter',
        models: ['alpha'],
      },
    ])
    const rig = await makeBridge(files)

    const list = (await getJson(`${rig.url}/api/orchestrators`)).body
    const machineroom = list[0].harnesses.find((entry) => entry.harness === 'machineroom')
    expect(machineroom).toBeDefined()

    const changed = await pagePost(`${rig.url}/api/orchestrator/harness`, {
      harness: 'machineroom',
      model: 'Work/alpha',
      confirmed: true,
    })
    expect(changed.status).toBe(200)
    expect(changed.body).toMatchObject({ id: 'orchestrator', harness: 'machineroom', model: 'Work/alpha' })
  })

  it('sets reasoning effort and manages sessions over the bridge routes', async () => {
    const rig = await makeBridge(makeBase())

    const noOwnerEffort = await postJson(`${rig.url}/api/orchestrator/effort`, { effort: 'high', confirmed: true })
    expect(noOwnerEffort.status).toBe(401)
    expect(noOwnerEffort.body).toEqual(ownerRefusal)

    expect((await pagePost(`${rig.url}/api/orchestrator/effort`, { effort: 'high' })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/effort`, { effort: 'invalid', confirmed: true })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/effort`, { id: 'missing', effort: 'high', confirmed: true })).status).toBe(404)

    const setHigh = await pagePost(`${rig.url}/api/orchestrator/effort`, { effort: 'high', confirmed: true })
    expect(setHigh.status).toBe(200)
    expect(setHigh.body).toEqual({ id: 'orchestrator', effort: 'high' })
    expect((await getJson(`${rig.url}/api/orchestrator`)).body.effort).toBe('high')
    expect((await getJson(`${rig.url}/api/orchestrators`)).body[0].effort).toBe('high')

    const clearEffort = await pagePost(`${rig.url}/api/orchestrator/effort`, { effort: null, confirmed: true })
    expect(clearEffort.status).toBe(200)
    expect((await getJson(`${rig.url}/api/orchestrator`)).body.effort).toBeNull()

    const initialSessions = await getJson(`${rig.url}/api/orchestrator/sessions`)
    expect(initialSessions.status).toBe(200)
    expect(initialSessions.body).toEqual({
      current: {
        id: 'current',
        sessionId: expect.any(String),
        title: null,
        startedAt: null,
        count: 0,
        pinned: false,
        starred: false,
        unread: false,
      },
      sessions: [],
    })
    expect(initialSessions.body.current.sessionId.length).toBeGreaterThan(0)

    const noOwnerNew = await postJson(`${rig.url}/api/orchestrator/sessions/new`, { confirmed: true })
    expect(noOwnerNew.status).toBe(401)
    expect(noOwnerNew.body).toEqual(ownerRefusal)

    const unconfirmedNew = await pagePost(`${rig.url}/api/orchestrator/sessions/new`, {})
    expect(unconfirmedNew.status).toBe(400)

    const sent1 = await pagePost(`${rig.url}/api/orchestrator/messages`, { text: 'Create initial database schema', confirmed: true })
    expect(sent1.status).toBe(202)
    await waitFor(() => rig.chat()?.messages.some((m) => m.from === 'orchestrator'))

    const currentAfterSend = await getJson(`${rig.url}/api/orchestrator/sessions`)
    expect(currentAfterSend.body.current.title).toBe('Create initial database schema')
    expect(currentAfterSend.body.current.count).toBe(2)
    expect(currentAfterSend.body.current.sessionId).toBe(initialSessions.body.current.sessionId)

    const newArchived = await pagePost(`${rig.url}/api/orchestrator/sessions/new`, { confirmed: true })
    expect(newArchived.status).toBe(200)

    const sessionsAfterNew = await getJson(`${rig.url}/api/orchestrator/sessions`)
    expect(sessionsAfterNew.body.current.count).toBe(0)
    expect(sessionsAfterNew.body.current.sessionId).toEqual(expect.any(String))
    expect(sessionsAfterNew.body.current.sessionId.length).toBeGreaterThan(0)
    expect(sessionsAfterNew.body.current.sessionId).not.toBe(initialSessions.body.current.sessionId)
    expect(sessionsAfterNew.body.sessions).toHaveLength(1)
    const session1 = sessionsAfterNew.body.sessions[0]
    expect(session1.title).toBe('Create initial database schema')
    expect(session1.pinned).toBe(false)
    expect(session1.count).toBe(2)

    const sent2 = await pagePost(`${rig.url}/api/orchestrator/messages`, { text: 'Add authentication routes for users', confirmed: true })
    expect(sent2.status).toBe(202)
    await waitFor(() => rig.chat()?.messages.some((m) => m.from === 'orchestrator') && rig.chat()?.state === 'idle')

    const new2 = await pagePost(`${rig.url}/api/orchestrator/sessions/new`, { confirmed: true })
    expect(new2.status).toBe(200)
    const sessionsAfterSecond = await getJson(`${rig.url}/api/orchestrator/sessions`)
    expect(sessionsAfterSecond.body.sessions).toHaveLength(2)
    expect(sessionsAfterSecond.body.current.sessionId).not.toBe(sessionsAfterNew.body.current.sessionId)

    const singleSession = await getJson(`${rig.url}/api/orchestrator/sessions/${session1.id}`)
    expect(singleSession.status).toBe(200)
    expect(singleSession.body.id).toBe(session1.id)
    expect(singleSession.body.messages).toHaveLength(2)

    expect((await getJson(`${rig.url}/api/orchestrator/sessions/missing-id`)).status).toBe(404)

    const noOwnerUpdate = await postJson(`${rig.url}/api/orchestrator/sessions/${session1.id}`, { pinned: true, confirmed: true })
    expect(noOwnerUpdate.status).toBe(401)
    expect((await pagePost(`${rig.url}/api/orchestrator/sessions/${session1.id}`, { pinned: true })).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/sessions/missing-id`, { pinned: true, confirmed: true })).status).toBe(404)

    const updated = await pagePost(`${rig.url}/api/orchestrator/sessions/${session1.id}`, {
      pinned: true,
      title: 'Database Schema v1',
      confirmed: true,
    })
    expect(updated.status).toBe(200)
    expect(updated.body).toMatchObject({ id: session1.id, pinned: true, title: 'Database Schema v1' })

    const sessionsPinned = (await getJson(`${rig.url}/api/orchestrator/sessions`)).body.sessions
    expect(sessionsPinned[0].id).toBe(session1.id)
    expect(sessionsPinned[0].pinned).toBe(true)
    expect(sessionsPinned[0].title).toBe('Database Schema v1')

    const noOwnerOpen = await postJson(`${rig.url}/api/orchestrator/sessions/${session1.id}/open`, { confirmed: true })
    expect(noOwnerOpen.status).toBe(401)
    expect((await pagePost(`${rig.url}/api/orchestrator/sessions/${session1.id}/open`, {})).status).toBe(400)
    expect((await pagePost(`${rig.url}/api/orchestrator/sessions/missing-id/open`, { confirmed: true })).status).toBe(404)

    const opened = await pagePost(`${rig.url}/api/orchestrator/sessions/${session1.id}/open`, { confirmed: true })
    expect(opened.status).toBe(200)
    expect((await getJson(`${rig.url}/api/orchestrator`)).body.messages).toHaveLength(2)
    const sessionsAfterOpen = (await getJson(`${rig.url}/api/orchestrator/sessions`)).body
    expect(sessionsAfterOpen.current.sessionId).toEqual(expect.any(String))
    expect(sessionsAfterOpen.current.sessionId).not.toBe(sessionsAfterSecond.body.current.sessionId)

    const noOwnerDelete = await postJson(`${rig.url}/api/orchestrator/sessions/${sessionsPinned[1].id}/delete`, { confirmed: true })
    expect(noOwnerDelete.status).toBe(401)
    expect((await pagePost(`${rig.url}/api/orchestrator/sessions/missing-id/delete`, { confirmed: true })).status).toBe(404)

    const deleted = await pagePost(`${rig.url}/api/orchestrator/sessions/${sessionsPinned[1].id}/delete`, { confirmed: true })
    expect(deleted.status).toBe(200)

    const remainingSessions = (await getJson(`${rig.url}/api/orchestrator/sessions`)).body.sessions
    expect(remainingSessions).toHaveLength(1)
    expect(remainingSessions[0].id).toBe(session1.id)
  })

  it('branches a conversation over the bridge and keeps the old one in the sessions list', async () => {
    const files = makeBase()
    const messages = [
      { id: 'm1', from: 'owner', text: 'First message', at: '2026-10-30T10:00:00.000Z' },
      { id: 'm2', from: 'orchestrator', text: 'First reply', at: '2026-10-30T10:00:01.000Z' },
      { id: 'm3', from: 'owner', text: 'Second message', at: '2026-10-30T10:00:02.000Z' },
      { id: 'm4', from: 'orchestrator', text: 'Second reply', at: '2026-10-30T10:00:03.000Z' },
      { id: 'm5', from: 'owner', text: 'Third message', at: '2026-10-30T10:00:04.000Z' },
      { id: 'm6', from: 'orchestrator', text: 'Third reply', at: '2026-10-30T10:00:05.000Z' },
    ]
    writeFileSync(
      chatFileFor(files.projectRoot, files.runs),
      `${JSON.stringify({ project: files.projectRoot, sessionId: null, state: 'idle', messages, pending: [] })}\n`
    )
    const rig = await makeBridge(files)
    const beforeBranch = (await getJson(`${rig.url}/api/orchestrator/sessions`)).body

    const noOwner = await postJson(`${rig.url}/api/orchestrator/sessions/branch`, { index: 3, confirmed: true })
    expect(noOwner.status).toBe(401)
    expect(noOwner.body).toEqual(ownerRefusal)
    expect((await pagePost(`${rig.url}/api/orchestrator/sessions/branch`, { index: 3 })).status).toBe(400)
    const badIndex = await pagePost(`${rig.url}/api/orchestrator/sessions/branch`, { index: 9, confirmed: true })
    expect(badIndex.status).toBe(400)
    expect(badIndex.body).toEqual({ error: BRANCH_INDEX_PROBLEM })

    const branched = await pagePost(`${rig.url}/api/orchestrator/sessions/branch`, { index: 3, confirmed: true })
    expect(branched.status).toBe(200)
    expect(branched.body).toMatchObject({ ok: true, title: 'First message (branch)', count: 3 })

    const sessions = (await getJson(`${rig.url}/api/orchestrator/sessions`)).body
    expect(sessions.current.sessionId).toEqual(expect.any(String))
    expect(sessions.current.sessionId.length).toBeGreaterThan(0)
    expect(sessions.current.sessionId).not.toBe(beforeBranch.current.sessionId)
    expect(sessions.current.title).toBe('First message (branch)')
    expect(sessions.current.count).toBe(3)
    expect(sessions.sessions).toHaveLength(1)
    expect(sessions.sessions[0].title).toBe('First message')
    expect(sessions.sessions[0].count).toBe(6)
    const oldSession = await getJson(`${rig.url}/api/orchestrator/sessions/${sessions.sessions[0].id}`)
    expect(oldSession.body.messages).toHaveLength(6)
    expect(rig.chat().messages).toHaveLength(3)
  })

  it('attaches a sub from the owner ladder, answers its chat by id and removes it', async () => {
    const rig = await makeBridge(makeBase())
    expect((await getJson(`${rig.url}/api/orchestrators`)).body).toHaveLength(1)

    const attached = await pagePost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [FRONTEND] },
      by: 'owner',
      confirmed: true,
    })
    expect(attached.status).toBe(200)
    expect(attached.body.ladder.subs).toHaveLength(1)

    const list = (await getJson(`${rig.url}/api/orchestrators`)).body
    expect(list).toHaveLength(2)
    expect(list[1]).toMatchObject({
      id: 'frontend',
      name: 'Frontend',
      harness: 'claude',
      model: 'claude-sonnet-5-6',
      state: 'idle',
      lanes: ['opencode'],
      scope: ['src/ui/**'],
      restricted: true,
      setBy: 'owner',
    })

    const chat = await getJson(`${rig.url}/api/orchestrator?id=frontend`)
    expect(chat.status).toBe(200)
    expect(chat.body).toMatchObject({ id: 'frontend', name: 'Frontend', parent: 'orchestrator', model: 'claude-sonnet-5-6' })
    expect(chat.body.messages).toEqual([])
    expect((await getJson(`${rig.url}/api/orchestrator?id=missing`)).status).toBe(404)

    const sent = await pagePost(`${rig.url}/api/orchestrator/messages`, { id: 'frontend', text: 'Build the header', confirmed: true })
    expect(sent.status).toBe(202)
    await waitFor(() => rig.chat('frontend')?.messages.some((message) => message.from === 'orchestrator'))
    const call = rig.calls().find((item) => item.args.includes('--append-system-prompt'))
    const instruction = call.args[call.args.indexOf('--append-system-prompt') + 1]
    expect(instruction).toContain(`project=${rig.projectRoot}`)
    expect(instruction).toContain('Your id is `frontend`')
    expect(instruction).toContain('Your parent is `orchestrator`')
    expect(instruction).toContain('Your scope: `src/ui/**`')

    expect((await pagePost(`${rig.url}/api/orchestrator/stop`, { id: 'frontend', confirmed: true })).body).toEqual({ ok: true })
    expect((await getJson(`${rig.url}/api/orchestrator?id=frontend`)).body.state).toBe('paused')

    const removed = await pagePost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [] }, by: 'owner', confirmed: true })
    expect(removed.status).toBe(200)
    expect((await getJson(`${rig.url}/api/orchestrator?id=frontend`)).status).toBe(404)
    expect((await getJson(`${rig.url}/api/orchestrators`)).body).toHaveLength(1)
  })

  it('carries the saved subagent depth in the main and sub instructions', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    writeFileSync(join(files.runs, 'agent-depth.json'), `${JSON.stringify({ limit: 4, unlocked: true })}\n`)
    const rig = makeRig(files)

    rig.registry.find('orchestrator').send({ text: 'Plan the work', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    rig.registry.find('frontend').send({ text: 'Plan your sector', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)

    const instructions = files
      .calls()
      .filter((call) => call.args.includes('--append-system-prompt'))
      .map((call) => call.args[call.args.indexOf('--append-system-prompt') + 1])
    const line = 'Spawn subagents at most 4 levels deep. A subagent at depth 4 spawns none.'
    expect(instructions.some((text) => text.includes(line))).toBe(true)
    expect(instructions.some((text) => text.includes('Your id is `frontend`') && text.includes(line))).toBe(true)
  })

  it('stops a removed sub, saves it idle and restores it without a restart message', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const rig = makeRig(files)
    files.behaviour.mode = 'hold'
    rig.registry.find('frontend').send({ text: 'Work', confirmed: true })
    await waitFor(() => files.calls().length === 1, 15000, 'the sub turn')
    const pid = files.calls()[0].pid

    const removed = rig.registry.ladderChange({ ladder: { subs: [] }, by: 'owner', confirmed: true }, true)
    expect(removed.status).toBe(200)
    await waitFor(() => {
      try {
        process.kill(pid, 0)
        return false
      } catch {
        return true
      }
    })
    expect(files.chat('frontend').state).toBe('idle')

    const added = rig.registry.ladderChange({ ladder: { subs: [FRONTEND] }, by: 'owner', confirmed: true }, true)
    expect(added.status).toBe(200)
    const restored = rig.registry.find('frontend')
    expect(restored.answer().state).toBe('idle')
    expect(restored.answer().messages.some((message) => message.text === RESTART_MESSAGE)).toBe(false)
  })

  it('keeps a sub with a new sibling running and updates its instructions to name the sibling', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const rig = makeRig(files)
    const backend = {
      id: 'backend',
      name: 'Backend',
      harness: 'claude',
      model: 'sonnet',
      lanes: ['opencode2'],
      scope: ['server/**'],
      restricted: true,
      setBy: 'owner',
    }
    const added = rig.registry.ladderChange({ ladder: { subs: [FRONTEND, backend] }, by: 'owner', confirmed: true }, true)
    expect(added.status).toBe(200)

    rig.registry.find('frontend').send({ text: 'Check your siblings', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)
    const call = files.calls().find((item) => item.args.some((arg) => typeof arg === 'string' && arg.includes('Your id is `frontend`')))
    const instruction = call.args[call.args.indexOf('--append-system-prompt') + 1]
    expect(instruction).toContain('Your siblings: `backend` (Backend).')
  })

  it('does not restart a running sub or kill its turn when a sibling is added or removed', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    files.behaviour.mode = 'hold'
    const rig = makeRig(files)
    const frontend = rig.registry.find('frontend')
    frontend.send({ text: 'Keep working', confirmed: true })
    await waitFor(() => files.calls().length === 1, 5000, 'the frontend turn to start')
    expect(frontend.answer().state).toBe('working')

    const backend = {
      id: 'backend',
      name: 'Backend',
      harness: 'claude',
      model: 'sonnet',
      lanes: ['opencode2'],
      scope: ['server/**'],
      restricted: true,
      setBy: 'owner',
    }
    const added = rig.registry.ladderChange({ ladder: { subs: [FRONTEND, backend] }, by: 'owner', confirmed: true }, true)
    expect(added.status).toBe(200)
    expect(frontend.answer().state).toBe('working')
    expect(frontend.getSiblings()).toEqual(['backend'])

    writeFileSync(files.releaseFile, 'go')
    await waitIdle(rig.registry, 'frontend', 1)
    expect(frontend.answer().state).toBe('idle')
    const last = frontend.answer().messages.at(-1)
    expect(last.from).toBe('orchestrator')
    expect(last.text).not.toContain('stopped')
  })

  it('refuses a second room on the same project', async () => {
    const files = makeBase()
    const first = await makeBridge(files)
    expect((await getJson(`${first.url}/api/orchestrator`)).status).toBe(200)
    expect(() => createBridge(bridgeOptions(files))).toThrow(/Another room is already running on this project/)
    await first.bridge.stop()
    const second = await makeBridge(files)
    expect((await getJson(`${second.url}/api/orchestrator`)).status).toBe(200)
  })

  it('refuses a new sub on a harness turned off in Settings and keeps an existing one', () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    writeFileSync(join(files.runs, 'harnesses.json'), `${JSON.stringify({ programs: {}, off: ['claude'] })}\n`)
    const rig = makeRig(files)

    const kept = rig.registry.ladderChange({ ladder: { subs: [{ ...FRONTEND, name: 'Frontend kept' }] }, by: 'owner', confirmed: true }, true)
    expect(kept.status).toBe(200)
    expect(rig.chat('orchestrator').ladder.subs[0].name).toBe('Frontend kept')

    const added = rig.registry.ladderChange({
      ladder: { subs: [{ ...FRONTEND, name: 'Frontend kept' }, { ...FRONTEND, id: 'newsub', name: 'New Sub', lanes: ['opencode2'] }] },
      by: 'owner',
      confirmed: true,
    }, true)
    expect(added.status).toBe(400)
    expect(added.body.error).toBe('That harness is turned off in Settings.')
    expect(rig.chat('orchestrator').ladder.subs).toHaveLength(1)
  })

  it('refuses a ladder that does not read and a write without a confirmation', async () => {
    const rig = await makeBridge(makeBase())
    const mainToken = rig.bridge.orchestrators().token('orchestrator')
    const unconfirmed = await tokenPost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [] }, by: 'orchestrator' }, mainToken)
    expect(unconfirmed.body).toEqual({ error: CONFIRM_LADDER_PROBLEM })

    const missing = await pagePost(`${rig.url}/api/orchestrator/ladder`, { by: 'owner', confirmed: true })
    expect(missing.status).toBe(400)
    expect(missing.body.problems).toEqual(['The ladder is not an object.'])

    const bad = await pagePost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [{ ...FRONTEND, id: 'Frontend' }] },
      by: 'owner',
      confirmed: true,
    })
    expect(bad.status).toBe(400)
    expect(bad.body.problems).toContain('The sub id "Frontend" must be 1 to 24 lower case letters, digits or dashes.')

    const wrongLane = await pagePost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [{ ...FRONTEND, lanes: ['nope'] }] },
      by: 'owner',
      confirmed: true,
    })
    expect(wrongLane.status).toBe(400)
    expect(wrongLane.body.problems).toContain('Sub "frontend" names the lane "nope", which is not a lane key.')
    expect((await getJson(`${rig.url}/api/orchestrators`)).body).toHaveLength(1)
  })

  it('refuses an owner ladder that puts a sub past the subagent depth and saves nothing', () => {
    const rig = makeRig(makeBase())
    const out = rig.registry.ladderChange(
      {
        by: 'owner',
        confirmed: true,
        ladder: {
          subs: [
            { id: 'a', name: 'A', harness: 'claude', model: 'opus', scope: ['**'], lanes: [] },
            { id: 'b', name: 'B', parent: 'a', harness: 'claude', model: 'opus', scope: ['**'], lanes: [] },
          ],
        },
      },
      true
    )
    expect(out).toEqual({ status: 409, body: { error: 'Ring 2 is past the subagent depth of 2.' } })
    expect(rig.registry.getLadder()).toEqual({ subs: [] })
    expect(rig.chat('orchestrator')?.ladder ?? { subs: [] }).toEqual({ subs: [] })
  })

  it('keeps a hidden lane across a ladder save from the filtered list and restores it when unhidden', () => {
    const files = makeBase({ ladder: { subs: [{ ...FRONTEND, lanes: ['opencode', 'opencode2'] }] } })
    const hiddenFile = projectLanesFileFor(files.projectRoot, files.runs)
    writeHiddenLanes(hiddenFile, ['opencode2'])
    const rig = makeRig(files)

    const initial = rig.registry.list().find((entry) => entry.id === 'frontend')
    expect(initial.lanes).toEqual(['opencode'])

    const filteredSubs = [{ ...FRONTEND, lanes: ['opencode'] }]
    const saveRes = rig.registry.ladderChange({ ladder: { subs: filteredSubs }, by: 'owner', confirmed: true }, true)
    expect(saveRes.status).toBe(200)

    const savedSubs = rig.chat('orchestrator').ladder.subs
    expect(savedSubs[0].lanes).toEqual(['opencode', 'opencode2'])

    writeHiddenLanes(hiddenFile, [])
    const restored = rig.registry.list().find((entry) => entry.id === 'frontend')
    expect(restored.lanes).toEqual(['opencode', 'opencode2'])
  })

  it('saves a sub whose lanes are all hidden when sent with no lanes', () => {
    const files = makeBase({ ladder: { subs: [{ ...FRONTEND, lanes: ['opencode2'] }] } })
    const hiddenFile = projectLanesFileFor(files.projectRoot, files.runs)
    writeHiddenLanes(hiddenFile, ['opencode2'])
    const rig = makeRig(files)

    const saveRes = rig.registry.ladderChange(
      { ladder: { subs: [{ ...FRONTEND, lanes: [] }] }, by: 'owner', confirmed: true },
      true
    )
    expect(saveRes.status).toBe(200)
    expect(rig.chat('orchestrator').ladder.subs[0].lanes).toEqual(['opencode2'])
  })

  it('leaves hidden lanes out of a sub prompt and sibling lines', async () => {
    const files = makeBase({
      ladder: {
        subs: [
          { ...FRONTEND, lanes: ['opencode', 'opencode2'] },
          { id: 'backend', name: 'Backend', harness: 'claude', model: 'sonnet', lanes: ['claude'], scope: ['src/**'], restricted: true, setBy: 'owner' },
        ],
      },
    })
    const hiddenFile = projectLanesFileFor(files.projectRoot, files.runs)
    writeHiddenLanes(hiddenFile, ['opencode2'])
    const rig = makeRig(files)

    rig.registry.find('frontend').send({ text: 'Check your lanes', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)

    const call = files.calls().find((item) => item.args.some((arg) => typeof arg === 'string' && arg.includes('Your id is `frontend`')))
    const instruction = call.args[call.args.indexOf('--append-system-prompt') + 1]
    expect(instruction).toContain('Your lanes: `opencode`.')
    expect(instruction).not.toContain('`opencode2`')
  })

  it('lets only the owner change a scope the owner set', async () => {
    const rig = await makeBridge(makeBase())
    const mainToken = rig.bridge.orchestrators().token('orchestrator')
    expect((await pagePost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [FRONTEND] }, by: 'owner', confirmed: true })).status).toBe(200)

    const changedScope = await tokenPost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [{ ...FRONTEND, scope: ['src/ui/**', 'src/engine/**'] }] },
      by: 'orchestrator',
      confirmed: true,
    }, mainToken)
    expect(changedScope.status).toBe(403)
    expect(changedScope.body.problems[0]).toContain('Sub "frontend" was set by the owner')

    const changedRestriction = await tokenPost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [{ ...FRONTEND, restricted: false }] },
      by: 'orchestrator',
      confirmed: true,
    }, mainToken)
    expect(changedRestriction.status).toBe(403)

    const same = await tokenPost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [FRONTEND] },
      by: 'orchestrator',
      confirmed: true,
    }, mainToken)
    expect(same.status).toBe(200)

    const removal = await tokenPost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [] }, by: 'orchestrator', confirmed: true }, mainToken)
    expect(removal.status).toBe(403)
    expect(removal.body.problems[0]).toContain('only the owner can remove it')

    const page = await pagePost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [FRONTEND] }, by: 'orchestrator', confirmed: true })
    expect(page.status).toBe(403)
    expect(page.body).toEqual({ error: PAGE_LADDER_PROBLEM })

    const owner = await pagePost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [{ ...FRONTEND, scope: ['src/ui/**', 'src/engine/**'] }] },
      by: 'owner',
      confirmed: true,
    })
    expect(owner.status).toBe(200)
    expect((await getJson(`${rig.url}/api/orchestrators`)).body[1].scope).toEqual(['src/ui/**', 'src/engine/**'])
  })

  it('reads the actor from the request, not the body', async () => {
    const rig = await makeBridge(makeBase())
    const mainToken = rig.bridge.orchestrators().token('orchestrator')
    expect((await pagePost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [FRONTEND] }, by: 'owner', confirmed: true })).status).toBe(200)

    const ownerLadder = await tokenPost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [{ ...FRONTEND, scope: ['src/engine/**'] }] },
      by: 'owner',
      confirmed: true,
    }, mainToken)
    expect(ownerLadder.status).toBe(401)
    expect(ownerLadder.body).toEqual(ownerRefusal)
    expect((await getJson(`${rig.url}/api/orchestrators`)).body[1].scope).toEqual(['src/ui/**'])

    const pageLadder = await pagePost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [{ ...FRONTEND, scope: ['src/engine/**'] }] },
      by: 'owner',
      confirmed: true,
    })
    expect(pageLadder.status).toBe(200)
    expect((await getJson(`${rig.url}/api/orchestrators`)).body[1].scope).toEqual(['src/engine/**'])

    const pageDefault = await pagePost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [{ ...FRONTEND, scope: ['src/engine/**'] }] },
      confirmed: true,
    })
    expect(pageDefault.status).toBe(200)

    const ownerMessage = await tokenPost(`${rig.url}/api/orchestrator/messages`, {
      id: 'frontend',
      text: 'Do the goal',
      from: 'owner',
      confirmed: true,
    }, mainToken)
    expect(ownerMessage.status).toBe(401)
    expect(ownerMessage.body).toEqual(ownerRefusal)
    expect(rig.chat('frontend').messages.some((message) => message.from === 'owner')).toBe(false)

    const orchestratorMessage = await tokenPost(`${rig.url}/api/orchestrator/messages`, {
      id: 'frontend',
      text: 'Report back',
      confirmed: true,
    }, mainToken)
    expect(orchestratorMessage.status).toBe(202)
    expect(rig.chat('frontend').messages.some((message) => message.from === 'orchestrator' && message.text === 'Report back')).toBe(true)

    const pageMessage = await pagePost(`${rig.url}/api/orchestrator/messages`, {
      id: 'frontend',
      text: 'Do the goal',
      from: 'owner',
      confirmed: true,
    })
    expect(pageMessage.status).toBe(202)
    expect(rig.chat('frontend').messages.some((message) => message.from === 'owner' && message.text === 'Do the goal')).toBe(true)
  })

  it('sends a message from the main orchestrator to a sub only with its token', async () => {
    const rig = await makeBridge(makeBase())
    const mainToken = rig.bridge.orchestrators().token('orchestrator')
    await pagePost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [FRONTEND] }, by: 'owner', confirmed: true })

    const page = await pagePost(`${rig.url}/api/orchestrator/messages`, {
      id: 'frontend',
      text: 'Do the goal',
      from: 'orchestrator',
      confirmed: true,
    })
    expect(page.status).toBe(403)
    expect(page.body).toEqual({ error: PAGE_MESSAGE_PROBLEM })

    const unconfirmed = await tokenPost(`${rig.url}/api/orchestrator/messages`, {
      id: 'frontend',
      text: 'Do the goal',
      from: 'orchestrator',
    }, mainToken)
    expect(unconfirmed.status).toBe(400)

    const toMain = await tokenPost(`${rig.url}/api/orchestrator/messages`, {
      text: 'Do the goal',
      from: 'orchestrator',
      confirmed: true,
    }, mainToken)
    expect(toMain.status).toBe(400)

    const sent = await tokenPost(`${rig.url}/api/orchestrator/messages`, {
      id: 'frontend',
      text: 'Do the goal',
      from: 'orchestrator',
      confirmed: true,
    }, mainToken)
    expect(sent.status).toBe(202)
    expect(rig.chat('frontend').messages.some((message) => message.from === 'orchestrator' && message.text === 'Do the goal')).toBe(true)
  })

  it('clears pause and starts a turn when the main orchestrator messages a paused sub', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const rig = makeRig(files)
    const frontend = rig.registry.find('frontend')
    frontend.stop({ confirmed: true })
    expect(frontend.answer().state).toBe('paused')

    frontend.deliver('orchestrator', 'Resume work')
    await waitIdle(rig.registry, 'frontend', 2)
    expect(frontend.answer().state).toBe('idle')
    expect(frontend.answer().messages.some((m) => m.from === 'orchestrator' && m.text === 'Resume work')).toBe(true)
  })

  it('requires a valid token or owner credential for orchestrator stop', async () => {
    const rig = await makeBridge(makeBase())
    const mainToken = rig.bridge.orchestrators().token('orchestrator')

    const noCredentials = await tokenPost(`${rig.url}/api/orchestrator/stop`, { confirmed: true }, '')
    expect(noCredentials.status).toBe(401)
    expect(noCredentials.body).toEqual(ownerRefusal)

    const badToken = await tokenPost(`${rig.url}/api/orchestrator/stop`, { confirmed: true }, 'bad-token')
    expect(badToken.status).toBe(403)
    expect(badToken.body.error).toBe(NO_TOKEN_PROBLEM)

    const validToken = await tokenPost(`${rig.url}/api/orchestrator/stop`, { confirmed: true }, mainToken)
    expect(validToken.status).toBe(200)
    expect(validToken.body).toEqual({ ok: true })

    const pageCall = await pagePost(`${rig.url}/api/orchestrator/stop`, { confirmed: true })
    expect(pageCall.status).toBe(200)
    expect(pageCall.body).toEqual({ ok: true })
  })

  it('records a main message to a sub in the chat and sends one report frame for its reply', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    writeFileSync(
      chatFileFor(files.projectRoot, files.runs, 'frontend'),
      `${JSON.stringify({ project: files.projectRoot, sessionId: 'sub-session', state: 'idle', messages: [] })}\n`
    )
    const rig = await makeBridge(files)
    const mainToken = rig.bridge.orchestrators().token('orchestrator')
    const sent = await tokenPost(`${rig.url}/api/orchestrator/messages`, {
      id: 'frontend',
      text: 'Do the goal',
      from: 'orchestrator',
      confirmed: true,
    }, mainToken)
    expect(sent.status).toBe(202)
    await waitFor(
      async () => (await getJson(`${rig.url}/api/orchestrator`)).body.messages.some((message) => message.from === 'sub:frontend'),
      15000,
      'the sub report'
    )

    const chatMessages = (await getJson(`${rig.url}/api/orchestrator`)).body.messages
    expect(
      chatMessages.some(
        (message) =>
          message.from === 'agent' &&
          message.agent?.from === 'orchestrator' &&
          message.agent?.to === 'sub-frontend' &&
          message.agent?.kind === 'message' &&
          message.agent?.text === 'Do the goal'
      )
    ).toBe(true)

    const frames = (
      await readFrames(
        rig.url,
        (list) => list.some((frame) => frame.payload?.kind === 'report')
      )
    ).filter((frame) => frame.type === 'orchestrator.message')
    const reports = frames.filter((frame) => frame.payload.kind === 'report')
    expect(reports).toHaveLength(1)
    expect(reports[0].payload).toEqual({ from: 'sub-frontend', to: 'orchestrator', kind: 'report', ts: expect.any(String) })
    for (const frame of frames) {
      expect(frame.companyId).toBe('company-orchestrator')
      expect(Number.isFinite(Date.parse(frame.createdAt))).toBe(true)
    }
  })

  it('lets a sub token send a message to another sub and to the main orchestrator', async () => {
    const BACKEND = {
      id: 'backend',
      name: 'Backend',
      harness: 'claude',
      model: 'sonnet',
      lanes: ['opencode2'],
      scope: ['server/**'],
      restricted: true,
      setBy: 'owner',
    }
    const files = makeBase({ ladder: { subs: [FRONTEND, BACKEND] } })
    writeFileSync(
      chatFileFor(files.projectRoot, files.runs, 'orchestrator'),
      `${JSON.stringify({ project: files.projectRoot, sessionId: 'main-session', state: 'idle', messages: [], pending: [], ladder: { subs: [FRONTEND, BACKEND] } })}\n`
    )
    writeFileSync(
      chatFileFor(files.projectRoot, files.runs, 'backend'),
      `${JSON.stringify({ project: files.projectRoot, sessionId: 'backend-session', state: 'idle', messages: [], pending: [] })}\n`
    )
    const rig = await makeBridge(files)
    const frontendToken = rig.bridge.orchestrators().token('frontend')

    const toSibling = await tokenPost(
      `${rig.url}/api/orchestrator/messages`,
      { to: 'backend', text: 'Need the new endpoint shape.' },
      frontendToken
    )
    expect(toSibling.status).toBe(202)
    await waitFor(
      () => rig.chat('backend')?.messages.some((m) => m.from === 'sub:frontend' && m.text === 'Need the new endpoint shape.'),
      15000,
      'backend to receive sub:frontend message'
    )
    await waitFor(
      () => rig.chat('backend')?.messages.some((m) => m.from === 'orchestrator'),
      15000,
      'backend turn to complete'
    )

    const toMain = await tokenPost(
      `${rig.url}/api/orchestrator/messages`,
      { to: 'orchestrator', text: 'Waiting on backend.' },
      frontendToken
    )
    expect(toMain.status).toBe(202)
    await waitFor(
      () => rig.chat('orchestrator')?.messages.some((m) => m.from === 'sub:frontend' && m.text === 'Waiting on backend.'),
      15000,
      'main to receive sub:frontend message'
    )

    const teamRecorded = rig.chat('orchestrator').messages.filter((m) => m.from === 'agent' && m.agent?.kind === 'message')
    expect(teamRecorded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          agent: expect.objectContaining({
            from: 'sub-frontend',
            to: 'sub-backend',
            kind: 'message',
            text: 'Need the new endpoint shape.',
          }),
        }),
        expect.objectContaining({
          agent: expect.objectContaining({
            from: 'sub-frontend',
            to: 'orchestrator',
            kind: 'message',
            text: 'Waiting on backend.',
          }),
        }),
      ])
    )
  })

  it('refuses a sub messaging itself with 400 and refuses a message with no token or owner credential', async () => {
    const rig = await makeBridge(makeBase({ ladder: { subs: [FRONTEND] } }))
    const frontendToken = rig.bridge.orchestrators().token('frontend')

    const selfByTo = await tokenPost(
      `${rig.url}/api/orchestrator/messages`,
      { to: 'frontend', text: 'Talk to myself' },
      frontendToken
    )
    expect(selfByTo.status).toBe(400)

    const selfById = await tokenPost(
      `${rig.url}/api/orchestrator/messages`,
      { id: 'frontend', text: 'Talk to myself', from: 'orchestrator', confirmed: true },
      frontendToken
    )
    expect(selfById.status).toBe(400)

    const noCredentials = await postJson(`${rig.url}/api/orchestrator/messages`, {
      to: 'frontend',
      text: 'No token here',
    })
    expect(noCredentials.status).toBe(401)
    expect(noCredentials.body).toEqual(ownerRefusal)
  })

  it('allows at most 6 messages from one orchestrator in 10 minutes and answers 429 on the seventh', async () => {
    const BACKEND = {
      id: 'backend',
      name: 'Backend',
      harness: 'claude',
      model: 'sonnet',
      lanes: ['opencode2'],
      scope: ['server/**'],
      restricted: true,
      setBy: 'owner',
    }
    let clock = 1_000_000
    const files = makeBase({ ladder: { subs: [FRONTEND, BACKEND] } })
    const rig = makeRig(files, { now: () => clock })
    const frontendToken = rig.registry.token('frontend')
    const backendToken = rig.registry.token('backend')

    for (let i = 1; i <= 6; i += 1) {
      clock += 1000
      const res = await rig.registry.message({ to: 'backend', text: `Ping ${i}` }, false, frontendToken)
      expect(res.status).toBe(202)
    }

    clock += 1000
    const seventh = await rig.registry.message({ to: 'backend', text: 'Ping 7' }, false, frontendToken)
    expect(seventh.status).toBe(429)
    expect(seventh.body).toEqual({
      error: 'Too many messages from this orchestrator. Wait, or ask the owner.',
    })

    const otherSender = await rig.registry.message({ to: 'frontend', text: 'Reply from backend' }, false, backendToken)
    expect(otherSender.status).toBe(202)

    const ownerMessage = await rig.registry.message({ to: 'backend', text: 'Owner note', confirmed: true }, true)
    expect(ownerMessage.status).toBe(202)

    clock += 10 * 60 * 1000 + 1
    const afterWindow = await rig.registry.message({ to: 'backend', text: 'After ten minutes' }, false, frontendToken)
    expect(afterWindow.status).toBe(202)
  })
})

describe('starting lanes from a sub orchestrator', () => {
  it('refuses a lane outside the sector and passes --started-by for one inside it', async () => {
    const files = makeBase()
    const runner = join(files.base, 'runner.mjs')
    writeFileSync(runner, RUNNER)
    const runnerCalls = join(files.base, 'runner-calls.jsonl')
    const rig = await makeBridge(files, { runnerCommand: { file: process.execPath, args: [runner, runnerCalls] } })
    await pagePost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [FRONTEND] }, by: 'owner', confirmed: true })
    const mainToken = rig.bridge.orchestrators().token('orchestrator')
    const subToken = rig.bridge.orchestrators().token('frontend')

    const outside = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode2',
      task: 'Fix it.',
      confirmed: true,
    }, subToken)
    expect(outside.status).toBe(403)
    expect(outside.body.error).toContain('Frontend')
    expect(outside.body.error).toContain('opencode2')

    const mismatch = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      startedBy: 'missing',
      confirmed: true,
    }, subToken)
    expect(mismatch.status).toBe(403)
    expect(mismatch.body).toEqual({ error: 'The startedBy orchestrator must match the token.' })

    const subNamingMain = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      startedBy: 'orchestrator',
      confirmed: true,
    }, subToken)
    expect(subNamingMain.status).toBe(403)
    expect(subNamingMain.body).toEqual({ error: 'The startedBy orchestrator must match the token.' })

    const noToken = await postJson(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      confirmed: true,
    })
    expect(noToken.status).toBe(401)
    expect(noToken.body).toEqual(ownerRefusal)

    const wrongToken = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      confirmed: true,
    }, 'wrong-token')
    expect(wrongToken.status).toBe(403)
    expect(wrongToken.body).toEqual({ error: NO_TOKEN_PROBLEM })

    const inside = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      confirmed: true,
    }, subToken)
    expect(inside.status).toBe(202)
    await waitFor(() => readLines(runnerCalls).length === 1)
    expect(readLines(runnerCalls)[0].slice(-4, -2)).toEqual(['--started-by', 'frontend'])

    const main = await tokenPost(`${rig.url}/api/control/runs`, { lane: 'opencode2', task: 'Fix it.', confirmed: true }, mainToken)
    expect(main.status).toBe(202)
    await waitFor(() => readLines(runnerCalls).length === 2)
    expect(readLines(runnerCalls)[1].slice(-4, -2)).toEqual(['--started-by', 'orchestrator'])
  })

  it('sends one dispatch frame from the starter to the lane it starts', async () => {
    const files = makeBase()
    const runner = join(files.base, 'runner.mjs')
    writeFileSync(runner, RUNNER)
    const runnerCalls = join(files.base, 'runner-calls.jsonl')
    const rig = await makeBridge(files, { runnerCommand: { file: process.execPath, args: [runner, runnerCalls] } })
    await pagePost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [FRONTEND] }, by: 'owner', confirmed: true })

    const inside = await pagePost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      startedBy: 'frontend',
      confirmed: true,
    })
    expect(inside.status).toBe(202)

    const frames = (
      await readFrames(rig.url, (list) => list.some((frame) => frame.payload?.kind === 'dispatch'))
    ).filter((frame) => frame.type === 'orchestrator.message' && frame.payload.kind === 'dispatch')
    expect(frames).toHaveLength(1)
    expect(frames[0].payload).toEqual({ from: 'sub-frontend', to: 'opencode', kind: 'dispatch', ts: expect.any(String) })
    await waitFor(() => readLines(runnerCalls).length === 1)
  })

  it('sends one wake frame from the lane to the orchestrator it wakes', async () => {
    const seen = []
    const rig = makeRig(makeBase({ ladder: { subs: [FRONTEND] } }), { onMessage: (message) => seen.push(message) })
    rig.registry.main.send({ text: 'Hello', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    rig.registry.find('frontend').send({ text: 'Do the work', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)
    await waitIdle(rig.registry, 'orchestrator', 2)
    seen.length = 0

    appendRecord(rig, { logName: 'opencode-K9-20261025-150000', startedBy: 'frontend' })
    rig.registry.onFrame(frame('opencode-K9-20261025-150000'))
    await waitFor(() => messagesOf(rig.registry, 'frontend').some((message) => message.from === 'room' && message.text.includes('opencode-K9-20261025-150000')))
    expect(seen.filter((message) => message.kind === 'wake')).toEqual([{ from: 'opencode', to: 'sub-frontend', kind: 'wake' }])

    appendRecord(rig, { logName: 'opencode-K9-20261025-150500' })
    rig.registry.onFrame(frame('opencode-K9-20261025-150500'))
    await waitFor(() =>
      messagesOf(rig.registry, 'orchestrator').some((message) => message.from === 'room' && message.text.includes('opencode-K9-20261025-150500'))
    )
    expect(seen.filter((message) => message.kind === 'wake')).toEqual([
      { from: 'opencode', to: 'sub-frontend', kind: 'wake' },
    ])
  })

  it('refuses requests without credentials and lets the owner start runs', async () => {
    const files = makeBase()
    const runner = join(files.base, 'runner.mjs')
    writeFileSync(runner, RUNNER)
    const runnerCalls = join(files.base, 'runner-calls.jsonl')
    const rig = await makeBridge(files, { runnerCommand: { file: process.execPath, args: [runner, runnerCalls] } })
    await pagePost(`${rig.url}/api/orchestrator/ladder`, { ladder: { subs: [FRONTEND] }, by: 'owner', confirmed: true })
    const mainToken = rig.bridge.orchestrators().token('orchestrator')
    const subToken = rig.bridge.orchestrators().token('frontend')

    const claimedNoToken = await postJson(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      startedBy: 'orchestrator',
      confirmed: true,
    })
    expect(claimedNoToken.status).toBe(401)
    expect(claimedNoToken.body).toEqual(ownerRefusal)
    expect(readLines(runnerCalls)).toHaveLength(0)

    const subLadder = await tokenPost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [FRONTEND, { ...FRONTEND, id: 'nested', lanes: [] }] },
      by: 'orchestrator',
      confirmed: true,
    }, subToken)
    expect(subLadder.status).toBe(409)
    expect(subLadder.body).toEqual({ error: 'Ring 2 is past the subagent depth of 2.' })

    const noTokenLadder = await postJson(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [FRONTEND] },
      by: 'orchestrator',
      confirmed: true,
    })
    expect(noTokenLadder.status).toBe(401)
    expect(noTokenLadder.body).toEqual(ownerRefusal)

    const wrongTokenLadder = await tokenPost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: { subs: [FRONTEND] },
      by: 'orchestrator',
      confirmed: true,
    }, 'wrong-token')
    expect(wrongTokenLadder.status).toBe(403)
    expect(wrongTokenLadder.body).toEqual({ error: NO_TOKEN_PROBLEM })

    const subMessage = await tokenPost(`${rig.url}/api/orchestrator/messages`, {
      id: 'frontend',
      text: 'Do the goal',
      from: 'orchestrator',
      confirmed: true,
    }, subToken)
    expect(subMessage.status).toBe(400)

    const noTokenMessage = await postJson(`${rig.url}/api/orchestrator/messages`, {
      id: 'frontend',
      text: 'Do the goal',
      from: 'orchestrator',
      confirmed: true,
    })
    expect(noTokenMessage.status).toBe(401)
    expect(noTokenMessage.body).toEqual(ownerRefusal)

    const page = await pagePost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      startedBy: 'orchestrator',
      confirmed: true,
    })
    expect(page.status).toBe(202)
    await waitFor(() => readLines(runnerCalls).length === 1)
    expect(readLines(runnerCalls)[0].slice(-4, -2)).toEqual(['--started-by', 'orchestrator'])

    const unknownPage = await pagePost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      startedBy: 'missing',
      confirmed: true,
    })
    expect(unknownPage.status).toBe(400)
    expect(unknownPage.body).toEqual({ error: NO_ORCHESTRATOR_PROBLEM })
  })

  it('makes new tokens when the bridge restarts', async () => {
    const files = makeBase()
    const first = await makeBridge(files)
    const firstToken = first.bridge.orchestrators().token('orchestrator')
    expect(firstToken).toBeTruthy()
    await first.bridge.stop()
    const second = await makeBridge(files)
    const secondToken = second.bridge.orchestrators().token('orchestrator')
    expect(secondToken).toBeTruthy()
    expect(secondToken).not.toBe(firstToken)
  })

  it('parses --started-by and writes it into the run record', () => {
    expect(parseRunArgs(['opencode', 'K1', '--started-by', 'frontend'])).toMatchObject({ startedBy: 'frontend' })
    expect(parseRunArgs(['opencode', 'K1', '--started-by=orchestrator'])).toMatchObject({ startedBy: 'orchestrator' })
    expect(() => parseRunArgs(['opencode', 'K1', '--started-by', 'Front End'])).toThrow('--started-by needs an orchestrator id.')
    expect(parseRunArgs(['opencode', 'K1']).startedBy).toBeUndefined()
    expect(runRecord({ lane: 'opencode', startedBy: 'frontend' }).startedBy).toBe('frontend')
    expect(Object.hasOwn(runRecord({ lane: 'opencode' }), 'startedBy')).toBe(false)
  })

  it('wakes only the starter when a lane run ends', async () => {
    const rig = makeRig(makeBase({ ladder: { subs: [FRONTEND] } }))
    rig.registry.main.send({ text: 'Hello', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    rig.registry.find('frontend').send({ text: 'Do the work', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)
    await waitIdle(rig.registry, 'orchestrator', 2)

    appendRecord(rig, { logName: 'opencode-K1-20261025-120000', startedBy: 'frontend' })
    rig.registry.onFrame(frame('opencode-K1-20261025-120000'))
    await waitFor(() => messagesOf(rig.registry, 'frontend').some((message) => message.from === 'room' && message.text.includes('Run opencode-K1-20261025-120000')))
    await waitIdle(rig.registry, 'frontend', 2)
    expect(messagesOf(rig.registry, 'orchestrator').filter((message) => message.from === 'room')).toHaveLength(0)
    await waitFor(() => messagesOf(rig.registry, 'orchestrator').some((message) => message.from === 'sub:frontend'))

    appendRecord(rig, { logName: 'opencode-K1-20261025-120500' })
    rig.registry.onFrame(frame('opencode-K1-20261025-120500'))
    await waitFor(() =>
      messagesOf(rig.registry, 'orchestrator').some((message) => message.from === 'room' && message.text.includes('Run opencode-K1-20261025-120500'))
    )
    expect(messagesOf(rig.registry, 'frontend').filter((message) => message.from === 'room')).toHaveLength(1)
  })

  it('wakes the main orchestrator when startedBy names a sub that no longer exists', async () => {
    const rig = makeRig(makeBase({ ladder: { subs: [FRONTEND] } }))
    rig.registry.main.send({ text: 'Hello', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)

    const removed = rig.registry.ladderChange({ ladder: { subs: [] }, by: 'owner', confirmed: true }, true)
    expect(removed.status).toBe(200)

    appendRecord(rig, { logName: 'opencode-K1-20261030-140000', startedBy: 'frontend' })
    rig.registry.onFrame(frame('opencode-K1-20261030-140000'))
    await waitFor(() =>
      messagesOf(rig.registry, 'orchestrator').some((message) => message.from === 'room' && message.text.includes('Run opencode-K1-20261030-140000'))
    )
    expect(messagesOf(rig.registry, 'orchestrator').some((m) => m.from === 'room' && m.text.includes('started by removed sub frontend'))).toBe(true)
    await waitIdle(rig.registry, 'orchestrator', 2)
  })

  it('warns a restricted sub and the main about files outside the scope', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] }, branch: 'trunk' })
    const worktree = makeWorktree(files.projectRoot, files.base)
    const rig = makeRig(files)
    rig.registry.main.send({ text: 'Hello', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    rig.registry.find('frontend').send({ text: 'Do the work', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)
    await waitIdle(rig.registry, 'orchestrator', 2)

    appendRecord(rig, { logName: 'opencode-K2-20261025-130000', startedBy: 'frontend', project: worktree })
    rig.registry.onFrame(frame('opencode-K2-20261025-130000'))
    const warning = await waitFor(() => messagesOf(rig.registry, 'frontend').find((message) => message.from === 'room' && message.text.startsWith('Outside the scope, do not merge:')))
    expect(warning.text).toContain('- server/x.js')
    if (process.platform === 'win32') expect(warning.text).not.toContain('Src/ui/a.jsx')
    else expect(warning.text).toContain('- Src/ui/a.jsx')
    expect(warning.text).toContain('Run opencode-K2-20261025-130000 on lane opencode ended: succeeded.')
    await waitFor(() => messagesOf(rig.registry, 'orchestrator').some((message) => message.from === 'room' && message.text === warning.text))

    const prompt = await waitFor(() => rig.calls().map((call) => call.args[call.args.indexOf('-p') + 1]).find((text) => typeof text === 'string' && text.includes('Outside the scope')))
    expect(prompt.startsWith('Room: Outside the scope, do not merge:')).toBe(true)
  })

  it('tells the parent when the scope could not be read', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const rig = makeRig(files)
    rig.registry.main.send({ text: 'Hello', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    rig.registry.find('frontend').send({ text: 'Do the work', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)
    await waitIdle(rig.registry, 'orchestrator', 2)

    appendRecord(rig, { logName: 'opencode-K2-20261025-140000', startedBy: 'frontend', project: rig.projectRoot })
    rig.registry.onFrame(frame('opencode-K2-20261025-140000'))
    const told = await waitFor(() => messagesOf(rig.registry, 'orchestrator').find((message) => message.from === 'room' && message.text === SCOPE_UNREAD_PROBLEM))
    expect(told).toBeTruthy()
    expect(told.text).toBe(SCOPE_UNREAD_PROBLEM)
  })
})

describe('a run the main starts on a sub lane', () => {
  const BACKEND = {
    id: 'backend',
    name: 'Backend',
    harness: 'claude',
    model: 'sonnet',
    lanes: ['opencode2'],
    scope: ['server/**'],
    restricted: true,
    setBy: 'owner',
  }

  async function laneRig() {
    const files = makeBase({ ladder: { subs: [FRONTEND, BACKEND] } })
    const runner = join(files.base, 'runner.mjs')
    writeFileSync(runner, RUNNER)
    const runnerCalls = join(files.base, 'runner-calls.jsonl')
    const rig = await makeBridge(files, { runnerCommand: { file: process.execPath, args: [runner, runnerCalls] } })
    return { ...rig, runnerCalls }
  }

  it('records the sub the main names and the sub that holds the lane', async () => {
    const rig = await laneRig()
    const mainToken = rig.bridge.orchestrators().token('orchestrator')

    const named = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      startedBy: 'frontend',
      confirmed: true,
    }, mainToken)
    expect(named.status).toBe(202)
    await waitFor(() => readLines(rig.runnerCalls).length === 1)
    expect(readLines(rig.runnerCalls)[0].slice(-4, -2)).toEqual(['--started-by', 'frontend'])

    const unnamed = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode2',
      task: 'Fix it.',
      confirmed: true,
    }, mainToken)
    expect(unnamed.status).toBe(202)
    await waitFor(() => readLines(rig.runnerCalls).length === 2)
    expect(readLines(rig.runnerCalls)[1].slice(-4, -2)).toEqual(['--started-by', 'backend'])
    await waitFor(async () => {
      const state = await fetch(`${rig.url}/api/control/runs`).then((reply) => reply.json())
      return !state.running.some((run) => run.lane === 'opencode')
    })

    const pageRun = await fetch(`${rig.url}/api/control/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(rig.url) },
      body: JSON.stringify({
        lane: 'opencode',
        task: 'Fix it.',
        confirmed: true,
      }),
    })
    expect(pageRun.status).toBe(202)
    await waitFor(() => readLines(rig.runnerCalls).length === 3)
    expect(readLines(rig.runnerCalls)[2].slice(-4, -2)).toEqual(['--started-by', 'frontend'])
  })

  it('refuses a no-Origin request whose token names an orchestrator with no sector', async () => {
    const rig = await laneRig()
    const subToken = rig.bridge.orchestrators().token('frontend')
    const origSector = rig.bridge.orchestrators().sector
    rig.bridge.orchestrators().sector = (id) => (id === 'frontend' ? null : origSector(id))

    const res = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      confirmed: true,
    }, subToken)
    expect(res.status).toBe(403)
    expect(res.body).toEqual({ error: 'The frontend sector does not hold the lane opencode.' })
    expect(readLines(rig.runnerCalls)).toHaveLength(0)
  })

  it('credits a run the page starts with no startedBy to the sub whose sector holds the lane', async () => {
    const rig = await laneRig()
    const res = await pagePost(`${rig.url}/api/control/runs`, { lane: 'opencode', task: 'Fix it.', confirmed: true })
    expect(res.status).toBe(202)
    await waitFor(() => readLines(rig.runnerCalls).length === 1)
    expect(readLines(rig.runnerCalls)[0].slice(-4, -2)).toEqual(['--started-by', 'frontend'])
  })

  it('routes a run with no lane only among the lanes of the sub the token names', async () => {
    const rig = await laneRig()
    const frontendToken = rig.bridge.orchestrators().token('frontend')
    const backendToken = rig.bridge.orchestrators().token('backend')
    const task = 'Fix it. Files: `a.js`, `b.js`, `c.js`, `tests/a.test.js`.'

    const frontend = await tokenPost(`${rig.url}/api/control/runs`, { task, confirmed: true }, frontendToken)
    expect(frontend.status).toBe(202)
    expect(frontend.body.lane).toBe('opencode')
    expect(frontend.body.routed.tier).toBe('medium')
    expect(frontend.body.routed.reason).toContain('The medium tier runs opencode')

    const backend = await tokenPost(`${rig.url}/api/control/runs`, { task, confirmed: true }, backendToken)
    expect(backend.status).toBe(202)
    expect(backend.body.lane).toBe('opencode2')
    expect(backend.body.routed.reason).toBe('No lane of the medium tier is free, so the first free lane was taken.')

    await waitFor(() => readLines(rig.runnerCalls).length === 2)
    expect(readLines(rig.runnerCalls).map((call) => call[0]).sort()).toEqual(['opencode', 'opencode2'])
  })


  it('refuses a sub that does not hold the lane and a sub that names another id', async () => {
    const rig = await laneRig()
    const mainToken = rig.bridge.orchestrators().token('orchestrator')
    const subToken = rig.bridge.orchestrators().token('frontend')

    const outside = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode2',
      task: 'Fix it.',
      startedBy: 'frontend',
      confirmed: true,
    }, mainToken)
    expect(outside.status).toBe(403)
    expect(outside.body).toEqual({ error: 'The Frontend sector does not hold the lane opencode2.' })
    expect(readLines(rig.runnerCalls)).toHaveLength(0)

    const sibling = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      startedBy: 'backend',
      confirmed: true,
    }, subToken)
    expect(sibling.status).toBe(403)
    expect(sibling.body).toEqual({ error: 'The startedBy orchestrator must match the token.' })

    const main = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix it.',
      startedBy: 'orchestrator',
      confirmed: true,
    }, subToken)
    expect(main.status).toBe(403)
    expect(main.body).toEqual({ error: 'The startedBy orchestrator must match the token.' })
    expect(readLines(rig.runnerCalls)).toHaveLength(0)
  })
})

describe('a sub orchestrator report', () => {
  it('lands in the parent chat as sub:<id> and wakes the parent', async () => {
    const rig = makeRig(makeBase({ ladder: { subs: [FRONTEND] } }))
    rig.registry.main.send({ text: 'Hello', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    rig.registry.find('frontend').send({ text: 'Write the header', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)
    await waitIdle(rig.registry, 'orchestrator', 2)

    const report = messagesOf(rig.registry, 'orchestrator').find((message) => message.from === 'sub:frontend')
    expect(report).toBeTruthy()
    expect(report.text).toContain('Reply:')
    expect(report.text).toContain('Write the header')
    const prompt = rig.calls()[rig.calls().length - 1].args[1]
    expect(prompt.startsWith('Sub frontend:')).toBe(true)
  })

  it('masks a key in a sub reply before it is stored or sent to the parent', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    files.behaviour.mode = 'key'
    const rig = makeRig(files)
    const secret = 'sk-or-v1-' + 'q'.repeat(24)
    rig.registry.main.send({ text: 'Hello', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    rig.registry.find('frontend').send({ text: 'Read the file', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)
    await waitIdle(rig.registry, 'orchestrator', 2)

    const subReply = messagesOf(rig.registry, 'frontend').find((message) => message.from === 'orchestrator')
    expect(subReply.text).toContain('[key]')
    expect(subReply.text).not.toContain(secret)
    const report = messagesOf(rig.registry, 'orchestrator').find((message) => message.from === 'sub:frontend')
    expect(report.text).toContain('[key]')
    expect(report.text).not.toContain(secret)
    expect(rig.chat('frontend').messages.some((message) => message.text.includes(secret))).toBe(false)
    expect(rig.chat('orchestrator').messages.some((message) => message.text.includes(secret))).toBe(false)
  })

  it('posts nothing to the parent and starts no parent turn when a sub replies NO_REPORT', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    files.behaviour.mode = 'no_report'
    const rig = makeRig(files)
    rig.registry.main.send({ text: 'Hello', confirmed: true })
    await waitIdle(rig.registry, 'orchestrator', 1)
    rig.registry.find('frontend').send({ text: 'Check the lanes', confirmed: true })
    await waitIdle(rig.registry, 'frontend', 1)

    const subReply = messagesOf(rig.registry, 'frontend').find((message) => message.from === 'orchestrator')
    expect(subReply).toBeTruthy()
    expect(subReply.text).toBe(NO_NEW_REPORT)
    expect(rig.chat('frontend').messages.some((message) => message.from === 'orchestrator' && message.text === NO_NEW_REPORT)).toBe(true)

    const report = messagesOf(rig.registry, 'orchestrator').find((message) => message.from === 'sub:frontend')
    expect(report).toBeUndefined()
    expect(rig.chat('orchestrator').messages.filter((message) => message.from === 'orchestrator')).toHaveLength(1)
  })
})

describe('sub orchestrator agents', () => {
  it('lists each sub as an agent and reads its chat log as that agent', async () => {
    const rig = await makeBridge(makeBase({ ladder: { subs: [{ ...FRONTEND, harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' }] } }))
    const agents = (await getJson(`${rig.url}/api/agents`)).body
    expect(agents.find((agent) => agent.key === 'sub-frontend')).toMatchObject({
      id: 'agent-sub-frontend',
      name: 'Frontend',
      parser: 'opencode',
      subOrchestrator: true,
    })

    const frames = []
    const source = createLanesSource({
      folder: rig.runs,
      projectRoot: rig.projectRoot,
      repoRoot: rig.projectRoot,
      lanes: LANES,
      subOrchestrators: () => [{ id: 'frontend', name: 'Frontend', harness: 'opencode' }],
      pollMs: 20,
      quietMs: 60000,
      onFrame: (item) => frames.push(item),
    })
    cleanups.push(() => source.stop())
    expect(source.agents.find((agent) => agent.key === 'sub-frontend')).toMatchObject({ parser: 'opencode', subOrchestrator: true })
    source.start()
    writeFileSync(
      join(rig.runs, 'sub-frontend-chat-20261025-120000-000.log'),
      `${JSON.stringify({
        type: 'tool_use',
        timestamp: 2,
        sessionID: 'ses_sub',
        part: { id: 'prt_1', type: 'tool', tool: 'read', state: { status: 'completed', input: { filePath: 'src/math.js' } } },
      })}\n`
    )
    const line = await waitFor(
      () => frames.find((item) => item.type === 'heartbeat.run.log' && item.payload.agentId === 'agent-sub-frontend'),
      15000,
      'the sub chat log line'
    )
    expect(line.payload.chunk).toContain('tool_use')
  })

  it('shows a sub with its own model, not the first lane model of its harness', () => {
    const own = { ...FRONTEND, harness: 'opencode', model: 'opencode-go/other' }
    const rig = makeRig(makeBase({ ladder: { subs: [own] } }))
    const [sub] = rig.registry.subs()
    expect(sub).toEqual({ id: 'frontend', name: 'Frontend', harness: 'opencode', model: 'opencode-go/other' })
    expect(subOrchestratorAgent(sub, LANES)).toMatchObject({
      key: 'sub-frontend',
      harness: 'opencode',
      model: 'opencode-go/other',
      subOrchestrator: true,
    })
  })

  it('reads runs.jsonl once across all orchestrators on a run end and tails from last read (S37)', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    let readCalls = 0
    const realCache = createRecordsCache(join(files.runs, 'runs.jsonl'), files.runs)
    const trackedCache = {
      read: () => {
        readCalls += 1
        return realCache.read()
      },
      get reads() {
        return realCache.reads
      },
    }
    const rig = makeRig(files, { recordsCache: trackedCache })
    expect(rig.registry.subs().length).toBe(1)

    appendRecord(rig, { logName: 'opencode-run-1' })
    readCalls = 0
    rig.registry.onFrame(frame('opencode-run-1', 'succeeded'))

    expect(readCalls).toBe(1)
    expect(trackedCache.reads).toBe(1)

    appendRecord(rig, { logName: 'opencode-run-2' })
    readCalls = 0
    rig.registry.onFrame(frame('opencode-run-2', 'succeeded'))

    expect(readCalls).toBe(1)
    expect(trackedCache.reads).toBe(2)
  })
})

describe('availableHarnesses with a Direct API endpoint', () => {
  it('lists the endpoint models for the Direct API and not the built-in ones', () => {
    const list = availableHarnesses({}, {}, process.platform, [{ name: 'OpenRouter', models: ['a/one', 'b/two'] }])
    const direct = list.find((entry) => entry.key === 'machineroom')
    expect(direct.models).toEqual([
      { id: 'OpenRouter/a/one', label: 'OpenRouter/a/one' },
      { id: 'OpenRouter/b/two', label: 'OpenRouter/b/two' },
    ])
  })
})

describe('talking to a lane and agent announcements', () => {
  it('starts a lane task when a message is sent to a lane and returns 202', async () => {
    const files = makeBase()
    const started = []
    const rig = makeRig(files, {
      isWorking: () => false,
      startLaneTask: async (lane, text) => {
        started.push({ lane, text })
        return { status: 202, body: { ok: true, id: 'run-test-1' } }
      },
    })

    const result = await rig.registry.message({ to: 'opencode', text: 'Implement feature' }, true)
    expect(result.status).toBe(202)
    expect(result.body.started).toBe(true)
    expect(started).toEqual([{ lane: 'opencode', text: 'Implement feature' }])

    const messages = rig.registry.find('orchestrator').answer().messages
    expect(messages.some((m) => m.from === 'owner' && m.text === 'Implement feature')).toBe(true)
  })

  it('refuses sending to a busy lane with 409', async () => {
    const files = makeBase()
    const rig = makeRig(files, {
      isWorking: (lane) => lane === 'opencode',
      startLaneTask: async () => ({ status: 202, body: { ok: true } }),
    })

    const result = await rig.registry.message({ to: 'opencode', text: 'Implement feature' }, true)
    expect(result.status).toBe(409)
    expect(result.body.error).toBe('That lane is working. Wait for it, or stop it.')
  })

  it('refuses a chat task on a dirty project with the runner text and starts nothing', async () => {
    const files = makeBase({ branch: 'main' })
    writeFileSync(join(files.projectRoot, 'notes.txt'), 'uncommitted\n')
    const runner = join(files.base, 'runner.mjs')
    writeFileSync(runner, RUNNER)
    const runnerCalls = join(files.base, 'runner-calls.jsonl')
    const rig = await makeBridge(files, { runnerCommand: { file: process.execPath, args: [runner, runnerCalls] } })

    const result = await pagePost(`${rig.url}/api/orchestrator/messages`, { to: 'opencode', text: 'Fix it.' })
    expect(result.status).toBe(400)
    expect(result.body).toEqual({
      error: `The project folder ${files.projectRoot} has uncommitted changes. Commit or discard them, or pass --allow-dirty.`,
    })
    expect(readLines(runnerCalls)).toHaveLength(0)
    const messages = messagesOf(rig.bridge.orchestrators(), 'orchestrator')
    expect(messages.some((message) => message.from === 'owner' && message.text === 'Fix it.')).toBe(false)
  })

  it('refuses a chat task naming a lane that is not active', async () => {
    const files = makeBase()
    const runner = join(files.base, 'runner.mjs')
    writeFileSync(runner, RUNNER)
    const runnerCalls = join(files.base, 'runner-calls.jsonl')
    const rig = await makeBridge(files, { runnerCommand: { file: process.execPath, args: [runner, runnerCalls] } })
    writeActiveLanes(activeLanesFileFor(files.projectRoot, files.runs), ['opencode2'])

    const result = await pagePost(`${rig.url}/api/orchestrator/messages`, { to: 'opencode', text: 'Fix it.' })
    expect(result.status).toBe(400)
    expect(result.body).toEqual({ error: 'The lane opencode is not active. Add it in Agents first.' })
    expect(readLines(runnerCalls)).toHaveLength(0)
  })

  it('starts one run and shows one dispatch line for a good chat task', async () => {
    const files = makeBase()
    const runner = join(files.base, 'runner.mjs')
    writeFileSync(runner, RUNNER)
    const runnerCalls = join(files.base, 'runner-calls.jsonl')
    const rig = await makeBridge(files, { runnerCommand: { file: process.execPath, args: [runner, runnerCalls] } })

    const result = await pagePost(`${rig.url}/api/orchestrator/messages`, { to: 'opencode', text: 'Fix the typo.' })
    expect(result.status).toBe(202)
    expect(result.body).toEqual({ ok: true, started: true })
    await waitFor(() => readLines(runnerCalls).length === 1)
    expect(readLines(runnerCalls)).toHaveLength(1)
    const args = readLines(runnerCalls)[0]
    expect(args.slice(0, 5)).toEqual(['opencode', '--project', files.projectRoot, '--task', 'Fix the typo.'])

    const messages = messagesOf(rig.bridge.orchestrators(), 'orchestrator')
    expect(messages.some((message) => message.from === 'owner' && message.text === 'Fix the typo.')).toBe(true)
    const dispatches = messages.filter((message) => message.from === 'agent' && message.agent?.kind === 'dispatch')
    expect(dispatches).toHaveLength(1)
    expect(dispatches[0].text).toContain('Fix the typo.')
  })

  it('records announced order, report, wake, and dispatch messages in chat', () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const rig = makeRig(files)

    rig.registry.recordAgentMessage({
      from: 'orchestrator',
      to: 'frontend',
      kind: 'order',
      text: 'Design header',
    })

    rig.registry.recordAgentMessage({
      from: 'frontend',
      to: 'orchestrator',
      kind: 'report',
      text: 'Header complete',
    })

    rig.registry.recordAgentMessage({
      from: 'orchestrator',
      to: 'opencode',
      kind: 'dispatch',
      text: 'Run build',
    })

    rig.registry.recordAgentMessage({
      from: 'opencode',
      to: 'orchestrator',
      kind: 'wake',
    })

    const messages = rig.registry.find('orchestrator').answer().messages
    const agentMessages = messages.filter((m) => m.from === 'agent')
    expect(agentMessages).toHaveLength(4)
    expect(agentMessages[0].text).toContain('order: Design header')
    expect(agentMessages[1].text).toContain('report: Header complete')
    expect(agentMessages[2].text).toContain('dispatch: Run build')
    expect(agentMessages[3].text).toBe('OpenCode to Orchestrator, wake')
  })

  it('records lane reply in chat when a direct lane run finishes', async () => {
    const files = makeBase()
    const rig = makeRig(files, {
      isWorking: () => false,
      startLaneTask: async () => ({ status: 202, body: { ok: true, id: 'run-direct-1' } }),
    })

    await rig.registry.message({ to: 'opencode', text: 'Run the tests' }, true)
    const logFile = join(files.runs, 'opencode-direct-1.log')
    writeFileSync(logFile, 'Building...\nTests all passing.\n')

    appendRecord(rig, { logName: 'opencode-direct-1', lane: 'opencode' })
    rig.registry.onFrame(frame('opencode-direct-1', 'succeeded', 'opencode'))

    const messages = rig.registry.find('orchestrator').answer().messages
    const laneMsg = messages.find((m) => m.from === 'opencode')
    expect(laneMsg).toBeDefined()
    expect(laneMsg.text).toContain('Run opencode-direct-1 on lane opencode ended: succeeded.')
  })
})


describe('ladder save harness availability', () => {
  it('refuses a sub whose harness has no program on this machine with 400 and allows an available codex sub', async () => {
    const files = makeBase()
    const lanes = {
      orchestrator: { name: 'Orchestrator', harness: 'Claude Code', cli: { harness: 'claude', bin: process.execPath, model: 'opus' } },
      claude: { name: 'Claude Code', harness: 'Claude Code', cli: { harness: 'claude', bin: process.execPath, model: 'sonnet' } },
      codex: { name: 'Codex', harness: 'Codex', cli: { harness: 'codex', bin: process.execPath, model: 'gpt-5-codex' } },
      acp: { name: 'ACP', harness: 'ACP', cli: { harness: 'acp', bin: join(files.base, 'does-not-exist.exe'), model: 'm' } },
    }
    const rig = await makeBridge(files, { lanesSource: { folder: files.runs, lanes, pollMs: 20, quietMs: 60000 } })

    const unavailable = await pagePost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: {
        subs: [{ id: 'broken', name: 'Broken', harness: 'acp', lanes: ['claude'], scope: ['src/**'], restricted: true, setBy: 'owner' }],
      },
      by: 'owner',
      confirmed: true,
    })
    expect(unavailable.status).toBe(400)
    expect(unavailable.body.error).toBe('The harness acp is not available on this computer.')

    const saved = await pagePost(`${rig.url}/api/orchestrator/ladder`, {
      ladder: {
        subs: [{ id: 'backend', name: 'Backend', harness: 'codex', model: 'gpt-6-luna', lanes: ['codex'], scope: ['server/**'], restricted: true, setBy: 'owner' }],
      },
      by: 'owner',
      confirmed: true,
    })
    expect(saved.status).toBe(200)
    expect(saved.body.ladder.subs[0]).toMatchObject({ id: 'backend', harness: 'codex', model: 'gpt-6-luna' })
  })
})

describe('a lane message mid-run', () => {
  it('reaches the orchestrator that started the run from lane:KEY', async () => {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    const { runnerCommand, calls, release } = holdLaneRunner(files)
    const rig = await makeBridge(files, { runnerCommand })
    const started = await pagePost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix the typo.',
      startedBy: 'frontend',
      confirmed: true,
    })
    expect(started.status).toBe(202)
    const call = await waitFor(() => readLines(calls)[0], 15000, 'the lane runner')
    expect(call.ticket).toMatch(/^[0-9a-f]{32}$/)
    expect(call.bridge).toBe(rig.url)

    const sent = await lanePost(`${rig.url}/api/orchestrator/messages`, call.ticket, {
      text: 'Which header should I use?',
    })
    expect(sent.status).toBe(202)
    await waitFor(
      () => rig.chat('frontend')?.messages.some((message) => message.from === 'lane:opencode' && message.text === 'Which header should I use?'),
      15000,
      'frontend to receive the lane message'
    )
    const team = rig.chat('orchestrator').messages.filter((message) => message.from === 'agent' && message.agent?.from === 'lane:opencode')
    expect(team).toEqual([
      expect.objectContaining({
        agent: expect.objectContaining({
          to: 'sub-frontend',
          kind: 'message',
          text: 'Which header should I use?',
        }),
      }),
    ])
    writeFileSync(release, 'go\n')
  })

  it('reaches another orchestrator named by to', async () => {
    const BACKEND = {
      id: 'backend',
      name: 'Backend',
      harness: 'claude',
      model: 'sonnet',
      lanes: ['opencode2'],
      scope: ['server/**'],
      restricted: true,
      setBy: 'owner',
    }
    const files = makeBase({ ladder: { subs: [FRONTEND, BACKEND] } })
    const { runnerCommand, calls, release } = holdLaneRunner(files)
    const rig = await makeBridge(files, { runnerCommand })
    const started = await pagePost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix the typo.',
      startedBy: 'frontend',
      confirmed: true,
    })
    expect(started.status).toBe(202)
    const call = await waitFor(() => readLines(calls)[0], 15000, 'the lane runner')

    const sent = await lanePost(`${rig.url}/api/orchestrator/messages`, call.ticket, {
      to: 'backend',
      text: 'The endpoint needs a new field.',
    })
    expect(sent.status).toBe(202)
    await waitFor(
      () => rig.chat('backend')?.messages.some((message) => message.from === 'lane:opencode' && message.text === 'The endpoint needs a new field.'),
      15000,
      'backend to receive the lane message'
    )
    writeFileSync(release, 'go\n')
  })

  it('refuses a ticket once the run ends', async () => {
    const files = makeBase()
    const { runnerCommand, calls, release } = holdLaneRunner(files)
    const rig = await makeBridge(files, { runnerCommand })
    const started = await pagePost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix the typo.',
      confirmed: true,
    })
    expect(started.status).toBe(202)
    const call = await waitFor(() => readLines(calls)[0], 15000, 'the lane runner')

    writeFileSync(release, 'go\n')
    await waitFor(
      async () => (await getJson(`${rig.url}/api/control/runs`)).body.running.length === 0,
      15000,
      'the run to end'
    )

    const after = await lanePost(`${rig.url}/api/orchestrator/messages`, call.ticket, { text: 'Still working.' })
    expect(after.status).toBe(403)
    expect(after.body).toEqual({ error: LANE_ENDED_PROBLEM })
  })

  it('allows four messages from one ticket and refuses the fifth', async () => {
    const files = makeBase()
    const { runnerCommand, calls, release } = holdLaneRunner(files)
    const rig = await makeBridge(files, { runnerCommand })
    const started = await pagePost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Fix the typo.',
      confirmed: true,
    })
    expect(started.status).toBe(202)
    const call = await waitFor(() => readLines(calls)[0], 15000, 'the lane runner')

    for (let index = 1; index <= 4; index += 1) {
      const sent = await lanePost(`${rig.url}/api/orchestrator/messages`, call.ticket, { text: `Ping ${index}` })
      expect(sent.status, String(index)).toBe(202)
    }
    const fifth = await lanePost(`${rig.url}/api/orchestrator/messages`, call.ticket, { text: 'Ping 5' })
    expect(fifth.status).toBe(429)
    expect(fifth.body).toEqual({ error: LANE_LIMIT_PROBLEM })
    writeFileSync(release, 'go\n')
  })

  it('forgets a lane message ten minutes after its run ends', async () => {
    const files = makeBase()
    const { runnerCommand, calls, release } = holdLaneRunner(files)
    let shift = 0
    const rig = await makeBridge(files, { runnerCommand, now: () => Date.now() + shift })
    const started = await pagePost(`${rig.url}/api/control/runs`, { lane: 'opencode', task: 'Fix the typo.', confirmed: true })
    expect(started.status).toBe(202)
    await waitFor(() => readLines(calls)[0], 15000, 'the lane runner')

    const sent = await pagePost(`${rig.url}/api/orchestrator/messages`, { to: 'lane:opencode', text: 'Wait.', interrupt: false })
    expect(sent.status).toBe(202)
    const statusUrl = `${rig.url}/api/orchestrator/messages/status?id=${sent.body.id}`
    const page = { headers: await ownerHeadersFor(rig.url) }
    expect((await getJson(statusUrl, page)).status).toBe(200)

    writeFileSync(release, 'go\n')
    await waitFor(
      async () => (await getJson(`${rig.url}/api/control/runs`)).body.running.length === 0,
      15000,
      'the run to end'
    )
    expect((await getJson(statusUrl, page)).status).toBe(200)
    shift = 10 * 60 * 1000
    expect((await getJson(statusUrl, page)).status).toBe(404)
  })
})

describe('seat action lines on POST /api/orchestrator/ladder', () => {
  it('adds one chat-only line to the acting orchestrator conversation on addSub, and none for owner or refusals', async () => {
    const files = makeBase()
    saveAgentDepth(files.runs, { limit: 3, unlocked: true })
    const rig = await makeBridge(files)
    writeSeats(seatsFileFor(rig.projectRoot, rig.runs), {
      rings: [4, 2, 1],
      grants: {
        orchestrator: { lanes: 0, subs: 2 },
        backend: { lanes: 0, subs: 1 },
      },
    })

    const mainToken = rig.bridge.orchestrators().token('orchestrator')
    const mainAdd = await getJson(`${rig.url}/api/orchestrator/ladder`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-machineroom-orchestrator': mainToken },
      body: JSON.stringify({
        confirmed: true,
        ladder: {
          subs: [{ id: 'backend', name: 'Backend', harness: 'claude', model: 'sonnet', lanes: [], scope: ['server/**'], restricted: false }],
        },
      }),
    })
    expect(mainAdd.status).toBe(200)

    const mainMessages = rig.bridge.orchestrators().find('orchestrator').answer().messages
    expect(mainMessages).toHaveLength(1)
    expect(mainMessages[0]).toMatchObject({
      from: 'room',
      chatOnly: true,
      text: 'Added sub Backend (backend) on ring 1: 1 of 2 seats taken.',
    })
    expect(rig.calls()).toHaveLength(0)

    const subToken = rig.bridge.orchestrators().token('backend')
    const subAdd = await getJson(`${rig.url}/api/orchestrator/ladder`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-machineroom-orchestrator': subToken },
      body: JSON.stringify({
        confirmed: true,
        ladder: {
          subs: [{ id: 'leaf', name: 'Leaf', harness: 'claude', model: 'sonnet', lanes: [], scope: ['server/**'], restricted: false }],
        },
      }),
    })
    expect(subAdd.status).toBe(200)

    const subMessages = rig.bridge.orchestrators().find('backend').answer().messages
    expect(subMessages).toHaveLength(1)
    expect(subMessages[0]).toMatchObject({
      from: 'room',
      chatOnly: true,
      text: 'Added sub Leaf (leaf) on ring 2: 1 of 1 seats taken.',
    })
    expect(rig.bridge.orchestrators().find('orchestrator').answer().messages).toHaveLength(1)

    const refused = await getJson(`${rig.url}/api/orchestrator/ladder`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-machineroom-orchestrator': subToken },
      body: JSON.stringify({
        confirmed: true,
        ladder: {
          subs: [{ id: 'extra', name: 'Extra', harness: 'claude', model: 'sonnet', lanes: [], scope: ['server/**'], restricted: false }],
        },
      }),
    })
    expect(refused.status).toBe(409)
    expect(rig.bridge.orchestrators().find('backend').answer().messages).toHaveLength(1)

    const ownerAdd = await pagePost(`${rig.url}/api/orchestrator/ladder`, {
      confirmed: true,
      by: 'owner',
      ladder: {
        subs: [
          { id: 'backend', name: 'Backend', harness: 'claude', model: 'sonnet', lanes: [], scope: ['server/**'], restricted: false, setBy: 'owner' },
          { id: 'leaf', name: 'Leaf', harness: 'claude', model: 'sonnet', parent: 'backend', lanes: [], scope: ['server/**'], restricted: false, setBy: 'owner' },
          { id: 'owner-sub', name: 'Owner Sub', harness: 'claude', model: 'sonnet', lanes: [], scope: ['server/**'], restricted: false, setBy: 'owner' },
        ],
      },
    })
    expect(ownerAdd.status).toBe(200)
    expect(rig.bridge.orchestrators().find('orchestrator').answer().messages).toHaveLength(1)
    expect(rig.bridge.orchestrators().find('backend').answer().messages).toHaveLength(1)
  })
})

describe('refused run wake', () => {
  const REFUSAL_RUNNER = [
    "import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'",
    "import { join } from 'node:path'",
    'const args = process.argv.slice(2)',
    "const cfg = JSON.parse(readFileSync(args[0], 'utf8'))",
    "const lane = args[1]",
    "const startedAtIndex = args.indexOf('--started-at')",
    "const startedAt = startedAtIndex !== -1 ? args[startedAtIndex + 1] : new Date().toISOString()",
    "const runsDir = process.env.MACHINEROOM_RUNS",
    "const mode = cfg.mode",
    "if (mode === 'refuse-with-note' || mode === 'refuse-no-note') {",
    "  const record = { lane, briefs: [], model: 'm', startedAt, minutes: 0, exitCode: 1, killed: false, log: null, ...(mode === 'refuse-with-note' ? { note: cfg.note } : {}) }",
    "  appendFileSync(join(runsDir, 'runs.jsonl'), JSON.stringify(record) + '\\n')",
    '  process.exit(1)',
    '}',
    "if (mode === 'exit-zero') {",
    '  process.exit(0)',
    '}',
    "if (mode === 'fail-with-log') {",
    "  const log = join(runsDir, `${lane}-project-20261121-120000.log`)",
    "  writeFileSync(log.replace(/\\.log$/, '.meta.json'), JSON.stringify({ project: cfg.project, lane, startedBy: cfg.startedBy || '' }))",
    "  writeFileSync(log, 'failed\\n')",
    "  const record = { lane, briefs: [], model: 'm', startedAt, minutes: 0, exitCode: 1, killed: false, log, ...(cfg.startedBy ? { startedBy: cfg.startedBy } : {}), note: 'logged failure' }",
    "  appendFileSync(join(runsDir, 'runs.jsonl'), JSON.stringify(record) + '\\n')",
    '  process.exit(1)',
    '}',
  ].join('\n')

  async function refusalRig(config) {
    const files = makeBase({ ladder: { subs: [FRONTEND] } })
    files.behaviour.mode = 'no_report'
    const runner = join(files.base, 'refusal-runner.mjs')
    writeFileSync(runner, REFUSAL_RUNNER)
    const configPath = join(files.base, 'runner-config.json')
    writeFileSync(configPath, JSON.stringify({ ...config, project: files.projectRoot }))
    const rig = await makeBridge(files, {
      runsFolder: files.runs,
      runnerCommand: { file: process.execPath, args: [runner, configPath] },
    })
    return { ...rig, configPath }
  }

  it('wakes only the sub that started a refused run and not the main orchestrator', async () => {
    const note = 'Brief P679 lists src/engine/hub.js, which lanes.json forbids for opencode.'
    const rig = await refusalRig({ mode: 'refuse-with-note', note })
    const registry = rig.bridge.orchestrators()
    const subToken = registry.token('frontend')

    const res = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Run task.',
      confirmed: true,
    }, subToken)
    expect(res.status).toBe(202)
    expect(res.body).toMatchObject({ lane: 'opencode', briefs: [], lastLines: [] })
    expect(typeof res.body.startedAt).toBe('string')

    await waitFor(
      () => messagesOf(registry, 'frontend').some((m) => m.from === 'room' && m.text.includes('was refused before it started')),
      15000,
      'frontend to receive the refusal message'
    )
    await waitIdle(registry, 'frontend', 1)

    const subRooms = messagesOf(registry, 'frontend').filter((m) => m.from === 'room')
    expect(subRooms).toHaveLength(1)
    expect(subRooms[0].text).toBe(`Run on lane opencode was refused before it started: ${note}`)
    expect(messagesOf(registry, 'orchestrator').filter((m) => m.from === 'room')).toHaveLength(0)
    expect(rig.calls()).toHaveLength(1)
  })

  it('wakes the main orchestrator when startedBy is empty', async () => {
    const note = 'The lane could not start.'
    const rig = await refusalRig({ mode: 'refuse-with-note', note })
    const registry = rig.bridge.orchestrators()

    const res = await pagePost(`${rig.url}/api/control/runs`, {
      lane: 'claude',
      task: 'Run task.',
      confirmed: true,
    })
    expect(res.status).toBe(202)
    expect(res.body).toMatchObject({ lane: 'claude', briefs: [], lastLines: [] })

    await waitFor(
      () => messagesOf(registry, 'orchestrator').some((m) => m.from === 'room' && m.text.includes('was refused before it started')),
      15000,
      'main orchestrator to receive the refusal message'
    )
    await waitIdle(registry, 'orchestrator', 1)

    const mainRooms = messagesOf(registry, 'orchestrator').filter((m) => m.from === 'room')
    expect(mainRooms).toHaveLength(1)
    expect(mainRooms[0].text).toBe(`Run on lane claude was refused before it started: ${note}`)
    expect(messagesOf(registry, 'frontend').filter((m) => m.from === 'room')).toHaveLength(0)
  })

  it('adds no refusal message when the runner exits 0 or writes a log', async () => {
    const rig = await refusalRig({ mode: 'exit-zero' })
    const registry = rig.bridge.orchestrators()
    const subToken = registry.token('frontend')

    const okStart = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Run task.',
      confirmed: true,
    }, subToken)
    expect(okStart.status).toBe(202)
    await waitFor(async () => (await getJson(`${rig.url}/api/control/runs`)).body.running.length === 0, 45000, 'exit-0 run to finish')
    await sleep(150)
    expect(messagesOf(registry, 'frontend').filter((m) => m.from === 'room')).toHaveLength(0)
    expect(messagesOf(registry, 'orchestrator').filter((m) => m.from === 'room')).toHaveLength(0)

    writeFileSync(rig.configPath, JSON.stringify({ mode: 'fail-with-log', startedBy: 'frontend', project: rig.projectRoot }))
    const logStart = await tokenPost(`${rig.url}/api/control/runs`, {
      lane: 'opencode',
      task: 'Run task.',
      confirmed: true,
    }, subToken)
    expect(logStart.status).toBe(202)
    await waitFor(
      () => messagesOf(registry, 'frontend').some((m) => m.from === 'room' && m.text.includes('ended: failed.')),
      45000,
      'normal failed run-end message'
    )
    await waitIdle(registry, 'frontend', 1)
    const subRooms = messagesOf(registry, 'frontend').filter((m) => m.from === 'room')
    expect(subRooms).toHaveLength(1)
    expect(subRooms.some((m) => m.text.includes('was refused before it started'))).toBe(false)
  }, 120000)
})
