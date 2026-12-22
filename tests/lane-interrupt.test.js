import { ownerHeadersFor, ownerPairing } from './helpers/owner.js'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBridge } from '../server/index.js'
import { activeLanesFileFor, writeActiveLanes } from '../server/active-lanes.js'
import { saveHarnessSettings } from '../server/harness-settings.js'
import { chatFileFor } from '../server/orchestrator.js'
import { gitPath } from '../server/programPath.js'
import { KILL_TIMEOUT_MS, LIST_TIMEOUT_MS } from '../server/processTree.js'
import { clearRunsCache, createRunsApi } from '../server/runs.js'
import { processAlive, writeRunLock } from '../scripts/lane-lock.mjs'
import { projectLockName, startLane, stopLane, takeProjectLock } from '../scripts/run-lane.mjs'
import { KEY_MASK, maskKeys } from '../src/briefs/audit.js'
import { branchFor } from '../src/briefs/briefs.js'
import { parseQueueArgs } from '../src/briefs/queue.js'
import { INTERRUPT_PARAGRAPH, parseRunArgs } from '../src/briefs/run.js'
import { getJson, waitFor } from './helpers/bridge.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'
import { slowMs } from './helpers/timeout.js'

const fsHooks = vi.hoisted(() => ({
  onReadRunsFile: null,
  onReadLock: null,
  onWriteLock: null,
  hideOpenRuns: false,
  rolloutFile: null,
  onOpenRuns: null,
  spawnRunner: null,
  source: null,
  rolloutLookups: 0,
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    spawn: (file, args, options) => fsHooks.spawnRunner && args?.[0] === 'scripts/run-lane.mjs'
      ? fsHooks.spawnRunner(args.slice(1), options)
      : actual.spawn(file, args, options),
  }
})

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: (...args) => {
      if (typeof fsHooks.onReadLock === 'function' && typeof args[0] === 'string' && args[0].endsWith('opencode.lock')) {
        return fsHooks.onReadLock(() => actual.readFileSync(...args))
      }
      const result = actual.readFileSync(...args)
      if (typeof fsHooks.onReadRunsFile === 'function' && typeof args[0] === 'string' && args[0].endsWith('runs.jsonl')) {
        fsHooks.onReadRunsFile(args[0], actual.appendFileSync)
      }
      return result
    },
    writeFileSync: (...args) => {
      if (typeof fsHooks.onWriteLock === 'function' && typeof args[0] === 'string' && args[0].includes('opencode.lock')) {
        fsHooks.onWriteLock(args[0], args[1], actual.readFileSync)
      }
      return actual.writeFileSync(...args)
    },
  }
})

vi.mock('../server/codex-rollout.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    findCodexRollout: (...args) => {
      if (!fsHooks.rolloutFile) return actual.findCodexRollout(...args)
      fsHooks.rolloutLookups += 1
      return fsHooks.rolloutFile
    },
  }
})

vi.mock('../server/lanes-source.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createLanesSource: (...args) => {
      const source = actual.createLanesSource(...args)
      fsHooks.source = source
      const openRuns = source.openRuns
      source.openRuns = () => {
        const runs = openRuns()
        fsHooks.onOpenRuns?.(runs)
        return fsHooks.hideOpenRuns ? [] : runs
      }
      return source
    },
  }
})

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const RECORDINGS = join(REPO_ROOT, 'public', 'recordings')
const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: 'MachineRoom Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'MachineRoom Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
}
const BRIEF = { id: 'P438X', title: 'Interrupt test brief', text: 'Do it.\n\nFiles: note.txt\n' }

const cleanups = []

afterEach(async () => {
  fsHooks.onReadRunsFile = null
  fsHooks.onReadLock = null
  fsHooks.onWriteLock = null
  fsHooks.hideOpenRuns = false
  fsHooks.rolloutFile = null
  fsHooks.onOpenRuns = null
  fsHooks.spawnRunner = null
  fsHooks.source = null
  fsHooks.rolloutLookups = 0
  vi.restoreAllMocks()
  clearRunsCache()
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn()
  }
})

function tempDir(prefix) {
  const dir = makeTempDir(prefix)
  cleanups.push(() => removeTempDir(dir))
  return dir
}

function gitIn(folder, args) {
  const result = spawnSync(gitPath(), ['-c', 'commit.gpgsign=false', ...args], {
    cwd: folder,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, ...GIT_IDENTITY },
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${folder}: ${String(result.stderr ?? '').trim()}`)
  return String(result.stdout ?? '').trim()
}

function makeRepo(folder, script = '') {
  mkdirSync(folder, { recursive: true })
  gitIn(folder, ['init', '-q', '-b', 'main'])
  gitIn(folder, ['config', 'user.name', GIT_IDENTITY.GIT_AUTHOR_NAME])
  gitIn(folder, ['config', 'user.email', GIT_IDENTITY.GIT_AUTHOR_EMAIL])
  writeFileSync(join(folder, 'readme.txt'), 'start\n')
  if (script !== '') writeFileSync(join(folder, 'run'), script)
  gitIn(folder, ['add', '-A'])
  gitIn(folder, ['commit', '-q', '-m', 'Start the repository'])
}

function runContinuationCli(args, { runs, lanesFile, nodeArgs = [] }) {
  const result = spawnSync(process.execPath, [...nodeArgs, join(REPO_ROOT, 'scripts', 'run-lane.mjs'), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: slowMs(30000),
    windowsHide: true,
    env: { ...process.env, ...GIT_IDENTITY, MACHINEROOM_RUNS: runs, MACHINEROOM_LANES_FILE: lanesFile, MACHINEROOM_RECORDINGS: join(runs, 'recordings') },
  })
  if (result.error) throw result.error
  expect(result.status, result.stdout + result.stderr).toBe(0)
}

function runBriefContinuationCli(args, { base, briefsFile, runs, lanesFile }) {
  const preload = `
    import fs from 'node:fs'
    import childProcess from 'node:child_process'
    import { syncBuiltinESMExports } from 'node:module'
    const { readFileSync } = fs
    const { spawnSync } = childProcess
    fs.readFileSync = (file, ...args) => readFileSync(
      file === ${JSON.stringify(join(REPO_ROOT, 'docs', 'agents', 'TASKS.md'))}
        ? ${JSON.stringify(briefsFile)} : file, ...args)
    childProcess.spawnSync = (file, args, options) =>
      args?.[0] === 'rev-parse' && args[1] === '--git-common-dir' && options?.cwd === ${JSON.stringify(REPO_ROOT)}
        ? spawnSync(file, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { ...options, cwd: ${JSON.stringify(base)} })
        : spawnSync(file, args, options)
    syncBuiltinESMExports()
  `
  gitIn(base, ['init', '-q', '-b', 'main'])
  runContinuationCli(args, {
    runs, lanesFile, nodeArgs: ['--import', `data:text/javascript,${encodeURIComponent(preload)}`],
  })
}

function readLines(file) {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
}

function readRecords(runs) {
  return readLines(join(runs, 'runs.jsonl'))
}

function interruptFiles(runs) {
  if (!existsSync(runs)) return []
  return readdirSync(runs).filter((name) => name.endsWith('.interrupt.txt'))
}

function runNameOf(record) {
  return typeof record?.log === 'string' && record.log !== '' ? basename(record.log).replace(/\.log$/i, '') : ''
}

async function interruptTimeoutDetails({ rig, replyIds = [], tickets = [] }) {
  const mask = (text) => {
    let out = maskKeys(String(text ?? '')).text
    for (const ticket of tickets) {
      if (ticket) out = out.split(ticket).join(KEY_MASK)
    }
    return out
  }
  const locks = {}
  if (existsSync(rig.runs)) {
    for (const name of readdirSync(rig.runs).filter((entry) => entry.endsWith('.lock')).sort()) {
      try {
        locks[name] = mask(readFileSync(join(rig.runs, name), 'utf8'))
      } catch (error) {
        locks[name] = `unreadable: ${error?.code ?? String(error)}`
      }
    }
  }
  const recordsPath = join(rig.runs, 'runs.jsonl')
  const records = existsSync(recordsPath)
    ? mask(readFileSync(recordsPath, 'utf8'))
    : '(missing)'
  let runningList = '(unreadable)'
  try {
    const res = await getJson(`${rig.url}/api/control/runs`)
    runningList = mask(JSON.stringify(res.body?.running ?? res.body))
  } catch (error) {
    runningList = `error: ${mask(error?.message ?? error)}`
  }
  const replies = []
  let headers = {}
  try {
    headers = await ownerHeadersFor(rig.url)
  } catch {}
  for (const id of replyIds) {
    if (!id) continue
    try {
      const res = await getJson(`${rig.url}/api/orchestrator/messages/status?id=${encodeURIComponent(id)}`, { headers })
      replies.push({ id, status: res.status, body: JSON.parse(mask(JSON.stringify(res.body))) })
    } catch (error) {
      replies.push({ id, error: mask(error?.message ?? error) })
    }
  }
  let newestLog = '(none)'
  if (existsSync(rig.runs)) {
    const logs = readdirSync(rig.runs)
      .filter((entry) => entry.endsWith('.log'))
      .map((entry) => {
        const path = join(rig.runs, entry)
        try {
          return { entry, path, mtimeMs: statSync(path).mtimeMs }
        } catch {
          return null
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
    if (logs.length > 0) {
      const rawLines = readFileSync(logs[0].path, 'utf8').split(/\r?\n/)
      newestLog = `${logs[0].entry}\n${mask(rawLines.slice(-20).join('\n'))}`
    }
  }
  return [
    `locks: ${JSON.stringify(locks)}`,
    `records:\n${records}`,
    `running: ${runningList}`,
    `replies: ${JSON.stringify(replies)}`,
    `newest log:\n${newestLog}`,
  ].join('\n')
}

async function waitOrDiagnose(check, options, diagOptions) {
  try {
    return await waitFor(check, options)
  } catch (error) {
    const details = await interruptTimeoutDetails(diagOptions())
    throw new Error(`${error?.message ?? error}\n${details}`, { cause: error })
  }
}

function tokenPost(url, path, body, token) {
  return getJson(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-MachineRoom-Orchestrator': token },
    body: JSON.stringify(body),
  })
}

async function pagePost(url, path, body) {
  return getJson(url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
    body: JSON.stringify(body),
  })
}

function fakeCliScript({ callsFile, releaseFile, stopAtCall = 0, writeWipOnFirst = false, checkInboxAndSend = false, holdUntilSeenText = '' }) {
  return [
    "const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs')",
    "const { spawnSync } = require('node:child_process')",
    "const { join } = require('node:path')",
    `const callsFile = ${JSON.stringify(callsFile)}`,
    `const releaseFile = ${JSON.stringify(releaseFile)}`,
    `const git = ${JSON.stringify(gitPath() || 'git')}`,
    `const writeWipOnFirst = ${JSON.stringify(writeWipOnFirst)}`,
    `const checkInboxAndSend = ${JSON.stringify(checkInboxAndSend)}`,
    `const holdUntilSeenText = ${JSON.stringify(holdUntilSeenText)}`,
    `const stopAtCall = ${JSON.stringify(stopAtCall)}`,
    "const args = process.argv.slice(2)",
    "const titleIndex = args.indexOf('--title')",
    "const title = titleIndex !== -1 ? args[titleIndex + 1] : ''",
    "const prompt = args[args.length - 1] ?? ''",
    "const branchRes = spawnSync(git, ['branch', '--show-current'], { cwd: process.cwd(), encoding: 'utf8', windowsHide: true })",
    "const branch = String(branchRes.stdout || '').trim()",
    "const prior = existsSync(callsFile) ? readFileSync(callsFile, 'utf8').split(/\\r?\\n/).filter(Boolean).length : 0",
    "const callNumber = prior + 1",
    "if (writeWipOnFirst && callNumber === 1) {",
    "  writeFileSync(join(process.cwd(), 'wip.txt'), 'partial work\\n')",
    "  writeFileSync(join(process.cwd(), 'readme.txt'), 'edited\\n')",
    "}",
    "const wipText = existsSync(join(process.cwd(), 'wip.txt')) ? readFileSync(join(process.cwd(), 'wip.txt'), 'utf8') : null",
    "const readmeText = existsSync(join(process.cwd(), 'readme.txt')) ? readFileSync(join(process.cwd(), 'readme.txt'), 'utf8') : null",
    "async function run() {",
    "  const ticket = process.env.MACHINEROOM_LANE_TICKET ?? ''",
    "  const bridge = process.env.MACHINEROOM_BRIDGE ?? ''",
    "  let inbox = []",
    "  const postStatuses = []",
    "  if (checkInboxAndSend && bridge && ticket) {",
    "    if (callNumber === 1) {",
    "      for (let i = 1; i <= 2; i += 1) {",
    "        const r = await fetch(`${bridge}/api/orchestrator/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-MachineRoom-Lane': ticket }, body: JSON.stringify({ text: `From run 1 #${i}` }) })",
    "        postStatuses.push(r.status)",
    "      }",
    "    } else {",
    "      const g = await fetch(`${bridge}/api/orchestrator/messages`, { headers: { 'X-MachineRoom-Lane': ticket } })",
    "      inbox = (await g.json()).messages ?? []",
    "      for (let i = 1; i <= 3; i += 1) {",
    "        const r = await fetch(`${bridge}/api/orchestrator/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-MachineRoom-Lane': ticket }, body: JSON.stringify({ text: `From run 2 #${i}` }) })",
    "        postStatuses.push(r.status)",
    "      }",
    "    }",
    "  }",
    "  appendFileSync(callsFile, JSON.stringify({ callNumber, pid: process.pid, title, prompt, cwd: process.cwd(), branch, ticket, wipText, readmeText, inbox, postStatuses }) + '\\n')",
    "  if (holdUntilSeenText && bridge && ticket) {",
    "    while (true) {",
    "      const g = await fetch(`${bridge}/api/orchestrator/messages`, { headers: { 'X-MachineRoom-Lane': ticket } })",
    "      const data = await g.json()",
    "      const msgs = data.messages ?? []",
    "      if (msgs.some((m) => String(m.text).includes(holdUntilSeenText))) {",
    "        appendFileSync(callsFile, JSON.stringify({ seenInInbox: msgs, callNumber }) + '\\n')",
    "        break",
    "      }",
    "      if (existsSync(releaseFile)) break",
    "      await new Promise((done) => setTimeout(done, 25))",
    "    }",
    "  } else if (stopAtCall === 0 || callNumber < stopAtCall) {",
    "    while (!existsSync(releaseFile)) await new Promise((done) => setTimeout(done, 25))",
    "  }",
    "  console.log('{\"type\":\"step_finish\",\"part\":{\"cost\":0,\"tokens\":{\"input\":1,\"output\":1}}}')",
    "}",
    "run().catch((err) => { console.error(err); process.exit(1) })",
    '',
  ].join('\n')
}

async function makeBridgeRig({ laneReplies = 'next-turn', script = '', harness = 'opencode', laneKey = 'opencode', extraLanes = {}, ladder = null, orchestratorSpawn = null, orchestratorHarnessAvailable = null } = {}) {
  const base = tempDir('mr-lane-interrupt-')
  const runs = join(base, 'runs')
  const project = join(base, 'project')
  mkdirSync(runs, { recursive: true })
  saveHarnessSettings(runs, { programs: {}, off: [], laneReplies })
  makeRepo(project, script)

  const promptFile = join(base, 'orchestrator-agent.md')
  writeFileSync(promptFile, 'project={{PROJECT}}\nruns={{RUNS}}\nbridge={{BRIDGE}}\n')
  writeFileSync(
    chatFileFor(project, runs, 'orchestrator'),
    `${JSON.stringify({ project, sessionId: null, state: 'idle', messages: [], pending: [], ...(ladder ? { ladder } : {}) })}\n`
  )
  const lanes = {
    orchestrator: { name: 'Orchestrator', harness: 'Claude Code', cli: { harness: 'claude', bin: 'claude', model: 'opus' } },
    [laneKey]: {
      name: 'Fake CLI Lane',
      harness: harness === 'machineroom' ? 'MachineRoom' : 'OpenCode',
      cli: { harness, bin: process.execPath, model: 'fake/model' },
    },
    ...extraLanes,
  }
  const lanesFile = join(base, 'lanes.json')
  writeFileSync(lanesFile, `${JSON.stringify(lanes, null, 2)}\n`)
  writeActiveLanes(activeLanesFileFor(project, runs), [laneKey, ...Object.keys(extraLanes)])

  const bridge = createBridge({
    ...ownerPairing,
    projectRoot: project,
    port: 0,
    env: {},
    briefsDir: join(REPO_ROOT, 'docs', 'agents'),
    lanesFile,
    runsFolder: runs,
    orchestratorPrompt: promptFile,
    lanesSource: { folder: runs, lanes, repoRoot: project, pollMs: 20, quietMs: 60000 },
    ...(typeof orchestratorSpawn === 'function' ? { orchestratorSpawn } : {}),
    ...(typeof orchestratorHarnessAvailable === 'function' ? { orchestratorHarnessAvailable } : {}),
  })
  cleanups.push(() => bridge.stop())
  const { url } = await bridge.start()
  return {
    base,
    runs,
    project,
    url,
    bridge,
    token: (id = 'orchestrator') => bridge.orchestrators().token(id),
  }
}

async function makeRetryRig({ stopOptions, writeAttempt: writeInitialAttempt = true, starter = '', ladder = null, orchestratorSpawn = null, orchestratorHarnessAvailable = null, extraLanes = {}, queue = false } = {}) {
  const rig = await makeBridgeRig({ laneReplies: 'interrupt', ladder, orchestratorSpawn, orchestratorHarnessAvailable, extraLanes })
  const lock = join(rig.runs, 'opencode.lock')
  const records = join(rig.runs, 'runs.jsonl')
  const launches = []
  const stops = []
  let stopCount = 0
  let beforeStop
  function writeAttempt(run, suffix, startedAt) {
    const name = `${run.name}${suffix}`
    const log = join(rig.runs, `${name}.log`)
    const bridge = suffix ? { bridgeStartedAt: run.startedAt } : {}
    writeFileSync(join(rig.runs, `${name}.meta.json`), JSON.stringify({ lane: run.lane, project: rig.project, startedAt, ...bridge }))
    writeFileSync(log, JSON.stringify({
      type: 'tool_use',
      part: { type: 'tool', id: name, tool: 'write', state: { status: 'completed', input: { filePath: suffix ? 'retry.txt' : 'first.txt' }, output: '' } },
    }) + '\n')
    writeFileSync(join(rig.runs, `${run.lane}.lock`), JSON.stringify({ pid: run.pid, projectRun: true, startedAt, log: basename(log), ...bridge }))
    return { name, log, startedAt }
  }
  fsHooks.spawnRunner = (args, options) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
    if (args[0] !== '--stop') {
      const startedAt = args[args.indexOf('--started-at') + 1]
      const run = {
        args, child, startedAt, lane: args[0], name: `${args[0]}-project-test-${launches.length + 1}`,
        ticket: options.env.MACHINEROOM_LANE_TICKET,
        pid: 100001 + launches.length,
      }
      launches.push(run)
      if (writeInitialAttempt) run.first = writeAttempt(run, '', startedAt)
      return child
    }
    queueMicrotask(() => {
      beforeStop?.()
      stopCount += 1
      const run = launches.at(-1)
      const env = process.env.MACHINEROOM_RUNS
      process.env.MACHINEROOM_RUNS = rig.runs
      const log = vi.spyOn(console, 'log').mockImplementation((line) => child.stdout.write(`${line}\n`))
      let code
      try {
        const extra = typeof stopOptions === 'function' ? stopOptions({ attempt: stopCount, run, lock, child, args }) : null
        if (typeof extra?.exitCode === 'number') {
          if (extra.stderr) child.stderr.write(extra.stderr)
          if (extra.stdout) child.stdout.write(extra.stdout)
          code = extra.exitCode
        } else {
          code = stopLane(args[1], {
            platform: 'linux',
            startedAt: args[args.indexOf('--started-at') + 1],
            list: () => [{ pid: run.pid, ppid: 0 }],
            kill: () => {
              stops.push(JSON.parse(readFileSync(lock, 'utf8')).log)
              run.child.emit('close', null)
              return true
            },
            report: options.env.MACHINEROOM_STOP_REPORT === '1',
            ...extra,
          })
        }
      } catch (error) {
        child.stderr.write(String(error))
        code = 1
      } finally {
        log.mockRestore()
        if (env === undefined) delete process.env.MACHINEROOM_RUNS
        else process.env.MACHINEROOM_RUNS = env
      }
      child.emit('close', code)
    })
    return child
  }
  const dispatch = (task) => {
    const body = { lane: 'opencode', confirmed: true, ...(queue ? { tasks: [task, 'Run the next task.'] } : { task }) }
    return starter
      ? tokenPost(rig.url, '/api/control/runs', body, rig.token(starter))
      : pagePost(rig.url, '/api/control/runs', body)
  }
  const oldClock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 120000)
  try {
    expect((await dispatch('Run the first attempt.')).status).toBe(202)
  } finally {
    oldClock.mockRestore()
  }
  const [run] = launches
  const retryStart = new Date(Date.parse(run.startedAt) + 90000).toISOString()
  const saveFirst = () => appendFileSync(records, `${JSON.stringify({
    lane: 'opencode', project: rig.project, log: run.first.log, startedAt: run.startedAt,
    finishedAt: new Date(Date.parse(run.startedAt) + 1000).toISOString(), exitCode: 1, retried: true,
  })}\n`)
  return {
    ...rig, run, dispatch, launches, stops,
    stopCount: () => stopCount,
    saveFirst,
    publishRetry: () => writeAttempt(run, '-retry', retryStart),
    onStop: (callback) => { beforeStop = callback },
  }
}

const FAILOVER_LANES = {
  opencode: { name: 'Primary', fallback: 'backup', cli: { harness: 'opencode', bin: process.execPath, model: 'fake/model' } },
  backup: { name: 'Backup', cli: { harness: 'opencode', bin: process.execPath, model: 'fake/backup' } },
}

async function publishBackup(rig, { starter = '', logReady = true } = {}) {
  const name = 'backup-project-20261206-120000'
  const log = join(rig.runs, `${name}.log`)
  const lock = join(rig.runs, 'backup.lock')
  const startedAt = new Date(Date.parse(rig.run.startedAt) + 30000).toISOString()
  const meta = {
    lane: 'backup', briefs: [], project: rig.project, startedAt, startedBy: starter,
    branch: 'work-on-backup', model: 'fake/backup', failoverFrom: { lane: 'opencode', startedAt: rig.run.startedAt },
  }
  if (logReady) {
    gitIn(rig.project, ['switch', '-c', 'work-on-backup'])
    writeFileSync(join(rig.runs, `${name}.meta.json`), JSON.stringify(meta))
    writeFileSync(log, '{"type":"text","part":{"type":"text","text":"Backup is working."}}\n')
  }
  writeFileSync(lock, JSON.stringify({ pid: rig.run.pid, projectRun: true, startedAt, ...(logReady ? { log: basename(log) } : {}) }))
  expect((await getJson(`${rig.url}/api/orchestrator/failover`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-MachineRoom-Lane': rig.run.ticket },
    body: JSON.stringify({ lane: 'backup', startedAt }),
  })).status).toBe(200)
  return { log, lock, name, startedAt, meta }
}

describe('interrupting a working CLI lane run', { timeout: slowMs(180000) }, () => {
  const CLI_WAIT_MS = slowMs(30000)
  const CONTINUATION_WAIT_MS = slowMs(45000)
  const THREE_CONTINUATION_WAIT_MS = slowMs(LIST_TIMEOUT_MS + KILL_TIMEOUT_MS + 30000)
  const FOURTH_FINISH_WAIT_MS = slowMs(LIST_TIMEOUT_MS + 30000)
  const THREE_INTERRUPTS_TIMEOUT_MS = 3 * CLI_WAIT_MS + 3 * THREE_CONTINUATION_WAIT_MS + CLI_WAIT_MS + FOURTH_FINISH_WAIT_MS + slowMs(30000)

  it.each(['owner stop', 'interrupt'])('records a live backup once during an %s and wakes its sub', async (action) => {
    const rig = await makeRetryRig({
      extraLanes: FAILOVER_LANES,
      starter: 'frontend',
      ladder: { subs: [{ id: 'frontend', name: 'Frontend', harness: 'claude', model: 'sonnet', lanes: ['opencode', 'backup'], scope: ['src/**'], setBy: 'owner' }] },
      orchestratorHarnessAvailable: () => true,
      orchestratorSpawn: () => {
        const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
        queueMicrotask(() => {
          child.emit('spawn')
          child.stdout.end(`${JSON.stringify({ type: 'result', subtype: 'success', result: 'NO_REPORT' })}\n`)
          child.emit('close', 0)
        })
        return child
      },
      stopOptions: ({ run, args }) => ({
        kill: () => {
          expect(args[1]).toBe('backup')
          rmSync(join(rig.runs, 'opencode.lock'), { force: true })
          run.child.emit('close', null)
          return true
        },
      }),
    })
    rig.saveFirst()
    const backup = await publishBackup(rig, { starter: 'frontend' })
    await waitFor(() => fsHooks.source.openRuns().some((run) => run.name === backup.name), { what: 'the live backup' })

    const selected = { lane: 'backup', startedAt: backup.startedAt }
    if (action === 'owner stop') {
      expect((await pagePost(rig.url, '/api/control/runs/stop', { ...selected, confirmed: true })).status).toBe(200)
    } else {
      expect((await pagePost(rig.url, '/api/orchestrator/messages', {
        to: 'lane:backup', text: 'Keep working on the backup.', startedAt: selected.startedAt,
      })).status).toBe(202)
      const continuation = await waitFor(() => rig.launches[1], { what: 'the backup continuation' })
      expect(continuation.args[0]).toBe('backup')
      expect(continuation.args[continuation.args.indexOf('--continue-from') + 1]).toBe(backup.name)
      expect((await pagePost(rig.url, '/api/orchestrator/messages', {
        to: 'lane:backup', text: 'For the continuation.', startedAt: continuation.startedAt, interrupt: false,
      })).status).toBe(202)
    }
    const records = readRecords(rig.runs).filter((record) => record.lane === 'backup')
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      ...backup.meta, log: backup.log, killed: true, exitCode: 1,
      note: action === 'interrupt' ? 'interrupted' : 'stopped by the owner',
    })
    const sub = rig.bridge.orchestrators().find('frontend')
    const completion = `Run ${backup.name} on lane backup ended: failed.`
    await waitFor(() => sub.answer().messages.some((message) => message.text.startsWith(completion)), { what: 'the sub completion wake' })
  })

  it.each(['before stop', 'during stop'])('records a shared backup once when a primary stop sees it %s', async (timing) => {
    const backupName = 'backup-project-20261206-120000'
    let rig
    let backupMeta = null
    let backupLog = ''
    const writeLateBackup = () => {
      const startedAt = new Date(Date.parse(rig.run.startedAt) + 30000).toISOString()
      backupLog = join(rig.runs, `${backupName}.log`)
      backupMeta = {
        lane: 'backup', briefs: [], project: rig.project, startedAt, startedBy: 'frontend',
        branch: 'work-on-backup', model: 'fake/backup', failoverFrom: { lane: 'opencode', startedAt: rig.run.startedAt },
      }
      gitIn(rig.project, ['switch', '-c', 'work-on-backup'])
      writeFileSync(join(rig.runs, `${backupName}.meta.json`), JSON.stringify(backupMeta))
      writeFileSync(backupLog, '{"type":"text","part":{"type":"text","text":"Backup is working."}}\n')
      writeFileSync(join(rig.runs, 'backup.lock'), JSON.stringify({
        pid: rig.run.pid, projectRun: true, startedAt, log: basename(backupLog),
      }))
    }
    rig = await makeRetryRig({
      extraLanes: FAILOVER_LANES,
      starter: 'frontend',
      ladder: { subs: [{ id: 'frontend', name: 'Frontend', harness: 'claude', model: 'sonnet', lanes: ['opencode', 'backup'], scope: ['src/**'], setBy: 'owner' }] },
      orchestratorHarnessAvailable: () => true,
      orchestratorSpawn: () => {
        const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
        queueMicrotask(() => {
          child.emit('spawn')
          child.stdout.end(`${JSON.stringify({ type: 'result', subtype: 'success', result: 'NO_REPORT' })}\n`)
          child.emit('close', 0)
        })
        return child
      },
    })
    rig.saveFirst()
    if (timing === 'before stop') {
      const backup = await publishBackup(rig, { starter: 'frontend' })
      backupMeta = backup.meta
      backupLog = backup.log
      await waitFor(() => fsHooks.source.openRuns().some((run) => run.name === backup.name), { what: 'the live backup' })
    } else {
      rig.onStop(writeLateBackup)
    }

    const stopped = await pagePost(rig.url, '/api/control/runs/stop', {
      lane: 'opencode', startedAt: rig.run.startedAt, confirmed: true,
    })
    expect(stopped.status, stopped.body.error).toBe(200)
    const records = readRecords(rig.runs).filter((record) => record.lane === 'backup')
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      ...backupMeta, log: backupLog, killed: true, exitCode: 1, note: 'stopped by the owner',
    })
    const sub = rig.bridge.orchestrators().find('frontend')
    const completion = `Run ${backupName} on lane backup ended: failed.`
    await waitFor(() => sub.answer().messages.some((message) => message.text.startsWith(completion)), { what: 'the sub completion wake' })
  })

  it.each(['before stop', 'during stop'])('refuses to continue a primary interrupt when a shared backup starts %s', async (timing) => {
    const backupName = 'backup-project-20261206-120000'
    let rig
    let backupMeta = null
    let backupLog = ''
    const writeUnclaimedBackup = () => {
      const startedAt = new Date(Date.parse(rig.run.startedAt) + 30000).toISOString()
      backupLog = join(rig.runs, `${backupName}.log`)
      backupMeta = {
        lane: 'backup', briefs: [], project: rig.project, startedAt, startedBy: 'frontend',
        branch: 'work-on-backup', model: 'fake/backup', failoverFrom: { lane: 'opencode', startedAt: rig.run.startedAt },
      }
      gitIn(rig.project, ['switch', '-c', 'work-on-backup'])
      writeFileSync(join(rig.runs, `${backupName}.meta.json`), JSON.stringify(backupMeta))
      writeFileSync(backupLog, '{"type":"text","part":{"type":"text","text":"Backup is working."}}\n')
      writeFileSync(join(rig.runs, 'backup.lock'), JSON.stringify({
        pid: rig.run.pid, projectRun: true, startedAt, log: basename(backupLog),
      }))
    }
    rig = await makeRetryRig({
      extraLanes: FAILOVER_LANES,
      starter: 'frontend',
      ladder: { subs: [{ id: 'frontend', name: 'Frontend', harness: 'claude', model: 'sonnet', lanes: ['opencode', 'backup'], scope: ['src/**'], setBy: 'owner' }] },
      orchestratorHarnessAvailable: () => true,
      orchestratorSpawn: () => {
        const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
        queueMicrotask(() => {
          child.emit('spawn')
          child.stdout.end(`${JSON.stringify({ type: 'result', subtype: 'success', result: 'NO_REPORT' })}\n`)
          child.emit('close', 0)
        })
        return child
      },
    })
    rig.saveFirst()
    if (timing === 'before stop') writeUnclaimedBackup()
    else rig.onStop(writeUnclaimedBackup)

    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'Continue on the primary.', startedAt: rig.run.startedAt,
    })
    expect(sent.status).toBe(202)
    await waitFor(() => rig.stopCount() === 1 && readRecords(rig.runs).some((record) => record.lane === 'backup'), { what: 'the stopped backup record' })
    const sub = rig.bridge.orchestrators().find('frontend')
    const completion = `Run ${backupName} on lane backup ended: failed.`
    const refusal = 'opencode had handed its run to its backup lane backup. Both runs were stopped and no continuation was started. Start a new run to act on the reply.'
    await waitFor(() => {
      const messages = sub.answer().messages
      return messages.some((message) => message.text.startsWith(completion)) &&
        messages.some((message) => message.from === 'room' && message.text.includes(refusal))
    }, { what: 'the refusal note and sub completion wake' })

    const records = readRecords(rig.runs).filter((record) => record.lane === 'backup')
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      ...backupMeta, log: backupLog, killed: true, exitCode: 1, note: 'stopped by the owner',
    })
    expect(rig.launches).toHaveLength(1)
    expect(interruptFiles(rig.runs)).toEqual([])
    expect(gitIn(rig.project, ['branch', '--show-current'])).toBe('work-on-backup')
  })

  it('records a refused primary on its own branch without the interrupted note when it has no record yet', async () => {
    const backupName = 'backup-project-20261206-120100'
    let rig
    let backupMeta = null
    let backupLog = ''
    const writeUnclaimedBackup = () => {
      const startedAt = new Date(Date.parse(rig.run.startedAt) + 30000).toISOString()
      backupLog = join(rig.runs, `${backupName}.log`)
      backupMeta = {
        lane: 'backup', briefs: [], project: rig.project, startedAt, startedBy: 'frontend',
        branch: 'work-on-backup', model: 'fake/backup', failoverFrom: { lane: 'opencode', startedAt: rig.run.startedAt },
      }
      gitIn(rig.project, ['switch', '-c', 'work-on-backup'])
      writeFileSync(join(rig.runs, `${backupName}.meta.json`), JSON.stringify(backupMeta))
      writeFileSync(backupLog, '{"type":"text","part":{"type":"text","text":"Backup is working."}}\n')
      writeFileSync(join(rig.runs, 'backup.lock'), JSON.stringify({
        pid: rig.run.pid, projectRun: true, startedAt, log: basename(backupLog),
      }))
    }
    rig = await makeRetryRig({
      extraLanes: FAILOVER_LANES,
      starter: 'frontend',
      ladder: { subs: [{ id: 'frontend', name: 'Frontend', harness: 'claude', model: 'sonnet', lanes: ['opencode', 'backup'], scope: ['src/**'], setBy: 'owner' }] },
      orchestratorHarnessAvailable: () => true,
      orchestratorSpawn: () => {
        const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
        queueMicrotask(() => {
          child.emit('spawn')
          child.stdout.end(`${JSON.stringify({ type: 'result', subtype: 'success', result: 'NO_REPORT' })}\n`)
          child.emit('close', 0)
        })
        return child
      },
    })
    writeUnclaimedBackup()

    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'Continue on the primary.', startedAt: rig.run.startedAt,
    })
    expect(sent.status).toBe(202)
    await waitFor(() => {
      const records = readRecords(rig.runs)
      return rig.stopCount() === 1 && records.some((record) => record.lane === 'backup') && records.some((record) => record.lane === 'opencode')
    }, { what: 'the stopped primary and backup records' })

    const records = readRecords(rig.runs)
    const primaryRecords = records.filter((record) => record.lane === 'opencode')
    const backupRecords = records.filter((record) => record.lane === 'backup')
    expect(primaryRecords).toHaveLength(1)
    expect(primaryRecords[0].note).toBe('stopped after it moved to its backup lane backup')
    expect(primaryRecords[0].branch).toBe('work')
    expect(backupRecords).toHaveLength(1)
    expect(backupRecords[0]).toMatchObject({
      ...backupMeta, log: backupLog, killed: true, exitCode: 1, note: 'stopped by the owner',
    })
    const sub = rig.bridge.orchestrators().find('frontend')
    const refusal = 'opencode had handed its run to its backup lane backup. Both runs were stopped and no continuation was started. Start a new run to act on the reply.'
    await waitFor(() => sub.answer().messages.some((message) => message.from === 'room' && message.text.includes(refusal)),
      { what: 'the refusal note' })
    expect(rig.launches).toHaveLength(1)
    expect(interruptFiles(rig.runs)).toEqual([])
  })

  it('routes a reply to the primary into the live backup without stopping the primary', async () => {
    const rig = await makeRetryRig({ extraLanes: FAILOVER_LANES })
    rig.saveFirst()
    const backup = await publishBackup(rig)
    for (const startedAt of [rig.run.startedAt, undefined]) {
      const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
        to: 'lane:opencode', text: `For the primary ${startedAt ? 'by start' : 'by name'}.`, startedAt, interrupt: false,
      })
      expect(sent.status).toBe(202)
    }
    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:backup', text: 'For the live backup.', startedAt: backup.startedAt, interrupt: false,
    })
    expect(sent.status).toBe(202)
    const inbox = await getJson(`${rig.url}/api/orchestrator/messages`, { headers: { 'X-MachineRoom-Lane': rig.run.ticket } })
    expect(inbox.body.messages.map((message) => message.text)).toEqual(['For the primary by start.', 'For the primary by name.', 'For the live backup.'])
    expect(rig.stopCount()).toBe(0)
  })

  it('does not run a deferred primary interrupt after a backup takes over', async () => {
    const rig = await makeRetryRig({ extraLanes: FAILOVER_LANES })
    const registry = rig.bridge.orchestrators()
    let pending
    const defer = vi.spyOn(globalThis, 'setImmediate').mockImplementationOnce((callback) => { pending = callback })
    try {
      const sent = await registry.message({ to: 'lane:opencode', text: 'For the primary.', startedAt: rig.run.startedAt }, true)
      expect(sent.status).toBe(202)
    } finally {
      defer.mockRestore()
    }
    rig.saveFirst()
    await publishBackup(rig)
    pending()
    await new Promise((done) => setImmediate(done))
    expect(rig.stopCount()).toBe(0)
  })

  it('refuses a stale backup message and interrupts the next primary queue task', async () => {
    const rig = await makeRetryRig({ extraLanes: FAILOVER_LANES, queue: true })
    rig.saveFirst()
    const backup = await publishBackup(rig, { logReady: false })
    fsHooks.hideOpenRuns = true
    let waiting = false
    fsHooks.onOpenRuns = () => { waiting = true }
    const message = (lane, text) => pagePost(rig.url, '/api/orchestrator/messages', { to: `lane:${lane}`, text })
    expect((await message('backup', 'For the live backup.')).status).toBe(202)
    await waitFor(() => waiting, { what: 'the backup interrupt to wait for its log' })

    rmSync(backup.lock)
    const primary = rig.publishRetry()
    expect((await message('backup', 'The backup is finished.')).status).toBe(409)
    expect((await message('opencode', 'For the next task.')).status).toBe(202)
    const continuation = await waitFor(() => rig.launches[1], { timeoutMs: 3000, what: 'the primary continuation' })
    expect(continuation.args[0]).toBe('opencode')
    expect(continuation.args[continuation.args.indexOf('--continue-from') + 1]).toBe(primary.name)
    expect(rig.stops).toEqual([basename(primary.log)])
    const prompt = readFileSync(join(rig.runs, `${primary.name}.interrupt.txt`), 'utf8')
    expect(prompt).toContain('For the next task.')
    expect(prompt).not.toContain('The backup is finished.')
  })
  it('keeps a deferred message in its ended dispatch when a newer dispatch is running', async () => {
    const rig = await makeRetryRig()
    const registry = rig.bridge.orchestrators()
    let pending
    const defer = vi.spyOn(globalThis, 'setImmediate').mockImplementationOnce((callback) => { pending = callback })
    let sent
    try {
      sent = registry.message({ to: 'lane:opencode', text: 'For the old run.', startedAt: rig.run.startedAt }, true)
    } finally {
      defer.mockRestore()
    }
    const { status, body } = await sent
    expect(status).toBe(202)
    expect(pending).toBeTypeOf('function')
    rig.run.child.emit('close', 0)
    expect((await rig.dispatch('Run the next task.')).status).toBe(202)
    const newLock = readFileSync(join(rig.runs, 'opencode.lock'), 'utf8')
    const readLock = vi.fn(() => newLock)
    fsHooks.onReadLock = readLock
    pending()
    expect(readLock).not.toHaveBeenCalled()
    fsHooks.onReadLock = null
    expect(rig.stops).toEqual([])
    expect(interruptFiles(rig.runs)).toEqual([])
    const delivery = await getJson(rig.url + `/api/orchestrator/messages/status?id=${body.id}`, {
      headers: await ownerHeadersFor(rig.url),
    })
    expect(delivery.body.status).toBe('queued')
    expect((await getJson(rig.url + '/api/control/runs')).body.running).toMatchObject([{ startedAt: rig.launches[1].startedAt }])
  })

  it('continues from the retry that took the lock while the interrupt stop was starting', async () => {
    const rig = await makeRetryRig()
    rig.saveFirst()
    let retry
    rig.onStop(() => { retry = rig.publishRetry() })
    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'Continue from the stopped attempt.', startedAt: rig.run.startedAt,
    })
    expect(sent.status).toBe(202)
    const continuation = await waitFor(() => rig.launches[1], { what: 'the continuation launch' })
    expect(rig.stops).toEqual([basename(retry.log)])
    expect(continuation.args[continuation.args.indexOf('--continue-from') + 1]).toBe(retry.name)
    expect(interruptFiles(rig.runs)).toEqual([`${retry.name}.interrupt.txt`])
    expect(readFileSync(join(rig.runs, `${retry.name}.interrupt.txt`), 'utf8')).toContain('Continue from the stopped attempt.')
  })

  it.each(['attempt', 'bridge'])('keeps both records when the owner stops a retry by its %s start', async (kind) => {
    const rig = await makeRetryRig()
    rig.saveFirst()
    const retry = rig.publishRetry()
    const startedAt = kind === 'attempt' ? retry.startedAt : rig.run.startedAt
    const stopped = await pagePost(rig.url, '/api/control/runs/stop', { lane: 'opencode', startedAt, confirmed: true })
    expect(stopped.status, stopped.body.error).toBe(200)
    expect(rig.stops).toEqual([basename(retry.log)])
    const rows = readRecords(rig.runs)
    expect(rows).toMatchObject([
      { log: rig.run.first.log, startedAt: rig.run.startedAt, retried: true },
      { log: retry.log, startedAt: retry.startedAt, killed: true, note: 'stopped by the owner' },
    ])
    const minutes = Math.round((Date.parse(rows[1].finishedAt) - Date.parse(retry.startedAt)) / 6000) / 10
    expect(rows[1].minutes).toBeCloseTo(minutes, 1)
  })

  it('stops a bridge run before its lock exists and leaves one owner-stop record', async () => {
    const rig = await makeRetryRig()
    rmSync(join(rig.runs, 'opencode.lock'), { force: true })
    rmSync(rig.run.first.log, { force: true })
    rmSync(join(rig.runs, `${rig.run.first.name}.meta.json`), { force: true })

    const stopped = await pagePost(rig.url, '/api/control/runs/stop', {
      lane: 'opencode', startedAt: rig.run.startedAt, confirmed: true,
    })
    expect(stopped.status, stopped.body.error).toBe(200)
    expect(stopped.body).toMatchObject({ ok: true, lane: 'opencode', startedAt: rig.run.startedAt })
    expect((await getJson(rig.url + '/api/control/runs')).body.running).toEqual([])
    const rows = readRecords(rig.runs)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      lane: 'opencode', startedAt: rig.run.startedAt, exitCode: 1, killed: true, note: 'stopped by the owner',
    })
  })

  it('writes no record and answers that the bridge stopped when shutdown happens during the close wait', async () => {
    let rig
    let stopClosed = false
    let bridgeStopPromise = null
    rig = await makeRetryRig({
      stopOptions: ({ child }) => ({
        kill: () => {
          child.once('close', () => {
            stopClosed = true
          })
          return true
        },
      }),
    })
    fsHooks.onReadLock = (readReal) => {
      if (stopClosed && !bridgeStopPromise) {
        bridgeStopPromise = Promise.resolve().then(() => rig.bridge.stop())
      }
      return readReal()
    }
    try {
      const stopped = await pagePost(rig.url, '/api/control/runs/stop', {
        lane: 'opencode', startedAt: rig.run.startedAt, confirmed: true,
      })
      expect(bridgeStopPromise).not.toBeNull()
      await bridgeStopPromise
      expect(stopped.status).toBe(500)
      expect(stopped.body).toEqual({ error: 'The bridge stopped.' })
      expect(readRecords(rig.runs)).toEqual([])
    } finally {
      fsHooks.onReadLock = null
      await bridgeStopPromise
    }
  })

  it('answers 409 and keeps a failed run own failure record when the child closes before stop finishes', async () => {
    const rig = await makeRetryRig()
    rig.onStop(() => {
      rig.run.child.stdout.write('Runner refused dirty tree\n')
      rig.run.child.emit('close', 3)
      rmSync(join(rig.runs, 'opencode.lock'), { force: true })
    })

    const stopped = await pagePost(rig.url, '/api/control/runs/stop', {
      lane: 'opencode', startedAt: rig.run.startedAt, confirmed: true,
    })
    expect(stopped.status).toBe(409)
    expect(stopped.body).toEqual({ error: 'No run is running on opencode.' })
    const rows = readRecords(rig.runs)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      lane: 'opencode', exitCode: 3, killed: false, note: 'Runner refused dirty tree',
    })
    expect(rows[0].note).not.toBe('stopped by the owner')
    expect(rows[0].note).not.toBe('interrupted')
  })

  it('keeps a failed run own failure record when the child closes before an interrupt stop finishes', async () => {
    const rig = await makeRetryRig()
    rig.onStop(() => {
      rig.run.child.stdout.write('Harness failed on its own\n')
      rig.run.child.emit('close', 2)
      rmSync(join(rig.runs, 'opencode.lock'), { force: true })
    })

    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'Interrupt it.', startedAt: rig.run.startedAt,
    })
    expect(sent.status).toBe(202)
    await waitFor(() => rig.stopCount() === 1 && readRecords(rig.runs).length === 1, { what: 'the failed record' })
    const rows = readRecords(rig.runs)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      lane: 'opencode', exitCode: 2, killed: false, note: 'Harness failed on its own',
    })
    expect(rows[0].note).not.toBe('interrupted')
    expect(rows[0].note).not.toBe('stopped by the owner')
    expect(rig.launches).toHaveLength(1)
  })

  it.each(['owner stop', 'interrupt'])('keeps the completed run when it exits during an %s', async (action) => {
    const killed = []
    let saved
    const rig = await makeRetryRig({
      stopOptions: ({ run, lock }) => {
        const harness = run.pid + 100
        writeFileSync(lock, JSON.stringify({ ...JSON.parse(readFileSync(lock, 'utf8')), child: harness }))
        return {
          list: () => [{ pid: run.pid, ppid: 0 }, { pid: harness, ppid: run.pid }],
          kill: ({ pid }) => {
            killed.push(pid)
            if (pid === harness) {
              saved = { lane: 'opencode', log: run.first.log, startedAt: run.startedAt, exitCode: 0, killed: false }
              appendFileSync(join(dirname(lock), 'runs.jsonl'), `${JSON.stringify(saved)}\n`)
              rmSync(lock)
            } else if (action === 'interrupt') {
              run.child.emit('close', 0)
            }
            return false
          },
          alive: () => false,
        }
      },
    })
    if (action === 'owner stop') {
      const stopped = await pagePost(rig.url, '/api/control/runs/stop', {
        lane: 'opencode', startedAt: rig.run.startedAt, confirmed: true,
      })
      expect(stopped).toMatchObject({ status: 409, body: { error: 'No run is running on opencode.' } })
      rig.run.child.emit('close', 0)
    } else {
      const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
        to: 'lane:opencode', text: 'Leave this queued.', startedAt: rig.run.startedAt,
      })
      expect(sent.status).toBe(202)
      await waitFor(() => killed.length === 2, { what: 'both kill calls' })
    }
    expect(killed).toEqual([rig.run.pid + 100, rig.run.pid])
    expect(readRecords(rig.runs)).toEqual([saved])
    expect(rig.launches).toHaveLength(1)
    expect(interruptFiles(rig.runs)).toEqual([])
  })

  it.each([
    ['owner stop', 'list failure'],
    ['interrupt', 'list failure'],
    ['interrupt', 'deadline'],
  ])('keeps the %s after a cleanup %s', async (action, cleanup) => {
    let expireStop
    if (cleanup === 'deadline') {
      const schedule = globalThis.setTimeout
      vi.spyOn(globalThis, 'setTimeout').mockImplementation((callback, delay, ...args) => {
        if (delay === 15000) expireStop = callback
        return schedule(callback, delay, ...args)
      })
    }
    const killed = []
    let lists = 0
    const rig = await makeRetryRig({
      stopOptions: ({ run, lock }) => {
        const harness = run.pid + 100
        const descendant = harness + 1
        writeFileSync(lock, JSON.stringify({ ...JSON.parse(readFileSync(lock, 'utf8')), child: harness }))
        return {
          list: () => {
            lists += 1
            if (lists === 1) return [
              { pid: run.pid, ppid: 0 },
              { pid: harness, ppid: run.pid },
              { pid: descendant, ppid: harness },
            ]
            if (cleanup === 'deadline') expireStop()
            return []
          },
          kill: ({ pid }) => {
            killed.push(pid)
            if (pid === run.pid) run.child.emit('close', null)
            return true
          },
          alive: (pid) => pid === descendant,
        }
      },
    })
    if (action === 'owner stop') {
      const stopped = await pagePost(rig.url, '/api/control/runs/stop', {
        lane: 'opencode', startedAt: rig.run.startedAt, confirmed: true,
      })
      expect(stopped.status).toBe(200)
      expect(stopped.body.output).toContain(`leftover: could not verify ${rig.run.pid + 101}`)
      expect(stopped.body.output).not.toContain('lane stop result:')
    } else {
      const message = 'Continue after cleanup stalls.'
      const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
        to: 'lane:opencode', text: message, startedAt: rig.run.startedAt,
      })
      expect(sent.status).toBe(202)
      const continuation = await waitFor(() => rig.launches[1], { what: 'the continuation after cleanup' })
      expect(continuation.args[continuation.args.indexOf('--continue-from') + 1]).toBe(rig.run.first.name)
      expect(readFileSync(join(rig.runs, `${rig.run.first.name}.interrupt.txt`), 'utf8')).toContain(message)
    }
    expect(lists).toBe(2)
    expect(rig.stopCount()).toBe(1)
    expect(killed).toEqual([rig.run.pid + 100, rig.run.pid])
    expect(readRecords(rig.runs)).toMatchObject([
      { log: rig.run.first.log, startedAt: rig.run.startedAt, killed: true, note: action === 'interrupt' ? 'interrupted' : 'stopped by the owner' },
    ])
  })

  async function makeRefusalWakeRig() {
    const orchestratorCalls = []
    const rig = await makeRetryRig({
      writeAttempt: false,
      starter: 'frontend',
      ladder: {
        subs: [{
          id: 'frontend',
          name: 'Frontend',
          harness: 'claude',
          model: 'sonnet',
          lanes: ['opencode'],
          scope: ['src/ui/**'],
          restricted: true,
          setBy: 'owner',
        }],
      },
      orchestratorHarnessAvailable: (key) => key === 'claude' || key === 'opencode',
      orchestratorSpawn: (file, args, options) => {
        orchestratorCalls.push({ file, args, cwd: options?.cwd })
        const child = Object.assign(new EventEmitter(), {
          pid: 200000 + orchestratorCalls.length,
          stdin: Object.assign(new PassThrough(), { end: () => {} }),
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          kill: () => true,
        })
        queueMicrotask(() => {
          child.emit('spawn')
          child.stdout.write(`${JSON.stringify({ type: 'system', subtype: 'init', session_id: 'fake' })}\n`)
          child.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', result: 'NO_REPORT', total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } })}\n`)
          child.stdout.end()
          child.emit('close', 0)
        })
        return child
      },
    })
    return { ...rig, orchestratorCalls }
  }

  async function expectSingleRefusalWake(rig) {
    const registry = rig.bridge.orchestrators()
    await waitFor(
      () => {
        const sub = registry.find('frontend')?.answer()
        return sub?.state === 'idle' && sub.messages.some((m) => m.from === 'room' && m.text.includes('was refused before it started'))
      },
      { what: 'starter orchestrator refusal wake' }
    )
    await waitFor(() => rig.orchestratorCalls.length >= 1, { what: 'the starter orchestrator turn' })
    await new Promise((done) => setTimeout(done, 150))

    const rows = readRecords(rig.runs).filter((row) => row.lane === 'opencode')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      lane: 'opencode', exitCode: 3, killed: false, log: null, note: 'Runner refused dirty tree', startedBy: 'frontend',
    })
    const subRooms = registry.find('frontend').answer().messages.filter((m) => m.from === 'room')
    expect(subRooms).toHaveLength(1)
    expect(subRooms[0].text).toBe('Run on lane opencode was refused before it started: Runner refused dirty tree')
    expect(registry.find('orchestrator').answer().messages.filter((m) => m.from === 'room')).toHaveLength(0)
    expect(rig.orchestratorCalls).toHaveLength(1)
    expect(rig.launches).toHaveLength(1)
  }

  it('wakes the starter orchestrator once with the refusal when the runner refuses before a log during an owner stop', async () => {
    const rig = await makeRefusalWakeRig()
    rig.onStop(() => {
      rig.run.child.stdout.write('Runner refused dirty tree\n')
      rig.run.child.emit('close', 3)
    })

    const stopped = await pagePost(rig.url, '/api/control/runs/stop', {
      lane: 'opencode', startedAt: rig.run.startedAt, confirmed: true,
    })
    expect(stopped.status).toBe(409)
    expect(stopped.body).toEqual({ error: 'No run is running on opencode.' })
    await expectSingleRefusalWake(rig)
  })

  it('wakes the starter orchestrator once with the refusal when the runner refuses before a log during an interrupt stop', async () => {
    const rig = await makeRefusalWakeRig()
    writeFileSync(join(rig.runs, 'opencode.lock'), JSON.stringify({
      pid: rig.run.pid, projectRun: true, startedAt: rig.run.startedAt, log: `${rig.run.name}.log`,
    }))
    rig.onStop(() => {
      rig.run.child.stdout.write('Runner refused dirty tree\n')
      rig.run.child.emit('close', 3)
      rmSync(join(rig.runs, 'opencode.lock'), { force: true })
    })

    const sent = await tokenPost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'Interrupt it.', startedAt: rig.run.startedAt,
    }, rig.token('frontend'))
    expect(sent.status).toBe(202)
    await waitFor(() => rig.stopCount() === 1, { what: 'interrupt stop command' })
    await expectSingleRefusalWake(rig)
  })

  it('does not report a deleted lock at the end of a stop as a newer run', () => {
    const runs = tempDir('mr-stop-deleted-lock-')
    const lockPath = join(runs, 'opencode.lock')
    const startedAt = '2026-12-06T00:00:00.000Z'
    writeFileSync(lockPath, JSON.stringify({ pid: 100, projectRun: true, startedAt, log: 'opencode-run-1.log' }))
    const prior = process.env.MACHINEROOM_RUNS
    process.env.MACHINEROOM_RUNS = runs
    const lines = []
    const logSpy = vi.spyOn(console, 'log').mockImplementation((msg) => lines.push(String(msg)))
    try {
      const code = stopLane('opencode', {
        platform: 'win32',
        stat: () => ({ mtimeMs: 10000 }),
        list: () => [{ pid: 999, ppid: 1, created: 5000 }],
        alive: () => {
          rmSync(lockPath, { force: true })
          return false
        },
        startedAt,
        report: true,
      })
      expect(code).toBe(0)
    } finally {
      logSpy.mockRestore()
      if (prior === undefined) delete process.env.MACHINEROOM_RUNS
      else process.env.MACHINEROOM_RUNS = prior
    }
    expect(lines).not.toContain('kept the opencode lock: a newer run took it while the stop ran')
    expect(lines).toContain('lane stop result: null')
  })

  it('answers 409 with STOP_MISMATCH_PROBLEM when the lock names a different run during stop', async () => {
    const rig = await makeRetryRig()
    const newerStart = new Date(Date.parse(rig.run.startedAt) + 60000).toISOString()
    writeFileSync(join(rig.runs, 'opencode.lock'), JSON.stringify({
      pid: rig.run.pid, projectRun: true, startedAt: newerStart, log: 'opencode-newer.log',
    }))

    const stopped = await pagePost(rig.url, '/api/control/runs/stop', {
      lane: 'opencode', startedAt: rig.run.startedAt, confirmed: true,
    })
    expect(stopped.status).toBe(409)
    expect(stopped.body.error).toBe('That start time does not match the running run.')
  })

  it('reads only the retry writes from its matching lock when open runs are hidden', async () => {
    const rig = await makeRetryRig()
    rig.saveFirst()
    rig.publishRetry()
    fsHooks.hideOpenRuns = true
    const { body } = await getJson(rig.url + '/api/control/runs')
    expect(body.running).toMatchObject([{ startedAt: rig.run.startedAt, touched: ['retry.txt'] }])
  })

  it('records a failed retry by its matching lock when the runner left no row', async () => {
    const rig = await makeRetryRig()
    rig.saveFirst()
    const retry = rig.publishRetry()
    rig.run.child.emit('close', 1)
    expect(readRecords(rig.runs)).toMatchObject([
      { log: rig.run.first.log, retried: true },
      { log: retry.log, startedAt: retry.startedAt, exitCode: 1 },
    ])
  })

  it('retries an interrupt stop that fails once like a slow process list and continues the run once', async () => {
    const rig = await makeRetryRig({
      stopOptions: ({ attempt, run }) => ({
        platform: 'win32',
        stat: () => ({ mtimeMs: 10000 }),
        alive: () => true,
        list: () => attempt === 1 ? [] : [{ pid: run.pid, ppid: 0, created: 9000 }],
      }),
    })
    writeFileSync(
      join(rig.runs, 'opencode.lock.processes'),
      JSON.stringify({ log: basename(rig.run.first.log), worktree: '', recorded: [[rig.run.pid, 9000]] })
    )
    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'Retry after slow process list.', startedAt: rig.run.startedAt,
    })
    expect(sent.status).toBe(202)
    const continuation = await waitFor(() => rig.launches[1], { what: 'the retried continuation launch' })
    expect(rig.stopCount()).toBe(2)
    expect(rig.stops).toEqual([basename(rig.run.first.log)])
    expect(rig.launches).toHaveLength(2)
    expect(continuation.args[continuation.args.indexOf('--continue-from') + 1]).toBe(rig.run.first.name)
    expect(interruptFiles(rig.runs)).toEqual([`${rig.run.first.name}.interrupt.txt`])
    expect(readFileSync(join(rig.runs, `${rig.run.first.name}.interrupt.txt`), 'utf8')).toContain('Retry after slow process list.')
  })

  it('leaves the message queued after bounded retries when the process list keeps failing', async () => {
    const rig = await makeRetryRig({
      stopOptions: () => ({
        platform: 'win32',
        stat: () => ({ mtimeMs: 10000 }),
        alive: () => true,
        list: () => [],
      }),
    })
    writeFileSync(
      join(rig.runs, 'opencode.lock.processes'),
      JSON.stringify({ log: basename(rig.run.first.log), worktree: '', recorded: [[rig.run.pid, 9000]] })
    )
    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'Wait for next turn.', startedAt: rig.run.startedAt,
    })
    expect(sent.status).toBe(202)
    await waitFor(() => rig.stopCount() === 4, { what: 'bounded interrupt retries' })
    await new Promise((done) => setTimeout(done, 150))
    expect(rig.stopCount()).toBe(4)
    expect(rig.stops).toEqual([])
    expect(rig.launches).toHaveLength(1)
    expect(interruptFiles(rig.runs)).toEqual([])
    const delivery = await getJson(rig.url + `/api/orchestrator/messages/status?id=${sent.body.id}`, {
      headers: await ownerHeadersFor(rig.url),
    })
    expect(delivery.body.status).toBe('queued')
  })

  it.each([
    ['different run', 'The opencode lane is running a different run now, so nothing was stopped.\n'],
    ['refusal', 'Refused to stop the lane.\n'],
  ])('does not retry an interrupt stop that fails for a %s', async (_kind, stdout) => {
    const rig = await makeRetryRig({
      stopOptions: () => ({ exitCode: 1, stdout }),
    })
    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'Do not retry refusal.', startedAt: rig.run.startedAt,
    })
    expect(sent.status).toBe(202)
    await waitFor(() => rig.stopCount() === 1, { what: 'the single stop attempt' })
    await new Promise((done) => setTimeout(done, 350))
    expect(rig.stopCount()).toBe(1)
    expect(rig.launches).toHaveLength(1)
    expect(interruptFiles(rig.runs)).toEqual([])
    const delivery = await getJson(rig.url + `/api/orchestrator/messages/status?id=${sent.body.id}`, {
      headers: await ownerHeadersFor(rig.url),
    })
    expect(delivery.body.status).toBe('queued')
  })

  it('does not stop a newer run if the accepted run ends during interrupt backoff', async () => {
    const rig = await makeRetryRig({
      stopOptions: ({ attempt, run }) => ({
        platform: 'win32',
        stat: () => ({ mtimeMs: 10000 }),
        alive: () => true,
        list: () => attempt === 1 ? [] : [{ pid: run.pid, ppid: 0, created: 9000 }],
      }),
    })
    writeFileSync(
      join(rig.runs, 'opencode.lock.processes'),
      JSON.stringify({ log: basename(rig.run.first.log), worktree: '', recorded: [[rig.run.pid, 9000]] })
    )
    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'For the first run only.', startedAt: rig.run.startedAt,
    })
    expect(sent.status).toBe(202)
    await waitFor(() => rig.stopCount() === 1, { what: 'the first failed stop' })
    await new Promise((done) => setTimeout(done, 50))
    rig.run.child.emit('close', 0)
    expect((await rig.dispatch('Run a newer task.')).status).toBe(202)
    await new Promise((done) => setTimeout(done, 350))
    expect(rig.stopCount()).toBe(1)
    expect(rig.stops).toEqual([])
    expect(rig.launches).toHaveLength(2)
    expect(interruptFiles(rig.runs)).toEqual([])
    const delivery = await getJson(rig.url + `/api/orchestrator/messages/status?id=${sent.body.id}`, {
      headers: await ownerHeadersFor(rig.url),
    })
    expect(delivery.body.status).toBe('queued')
    expect((await getJson(rig.url + '/api/control/runs')).body.running).toMatchObject([{ startedAt: rig.launches[1].startedAt }])
  })

  it('never stops a run when laneReplies is next-turn', async () => {
    const tmp = tempDir('mr-interrupt-next-turn-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    const rig = await makeBridgeRig({
      laneReplies: 'next-turn',
      script: fakeCliScript({ callsFile, releaseFile, holdUntilSeenText: 'Wait for next turn.' }),
    })

    const started = await pagePost(rig.url, '/api/control/runs', {
      lane: 'opencode',
      task: 'Do the work.',
      worktree: true,
      confirmed: true,
    })
    expect(started.status).toBe(202)

    const call = await waitFor(() => readLines(callsFile).find((line) => line.callNumber === 1), {
      timeoutMs: CLI_WAIT_MS,
      what: 'first CLI invocation',
    })

    const sent = await tokenPost(
      rig.url,
      '/api/orchestrator/messages',
      { to: 'lane:opencode', text: 'Wait for next turn.' },
      rig.token('orchestrator')
    )
    expect(sent.status).toBe(202)

    const seen = await waitFor(() => readLines(callsFile).find((line) => Array.isArray(line.seenInInbox)), {
      timeoutMs: CLI_WAIT_MS,
      what: 'running lane to read message from inbox',
    })
    expect(seen.seenInInbox.map((m) => m.text)).toEqual(['Wait for next turn.'])

    await waitFor(
      async () => (await getJson(`${rig.url}/api/control/runs`)).body.running.length === 0,
      { timeoutMs: CLI_WAIT_MS, what: 'run to finish' }
    )

    const invocations = readLines(callsFile).filter((line) => line.callNumber && !line.seenInInbox)
    expect(invocations).toHaveLength(1)
    expect(invocations[0].pid).toBe(call.pid)
    expect(interruptFiles(rig.runs)).toEqual([])
    const records = readRecords(rig.runs)
    expect(records).toHaveLength(1)
    expect(records[0].exitCode).toBe(0)
    expect(Object.hasOwn(records[0], 'continues')).toBe(false)
    expect(Object.hasOwn(records[0], 'interruptedBy')).toBe(false)
  })

  it('stops the run, keeps uncommitted work and branch, passes prompt and ticket, and records continues and interruptedBy', async () => {
    const tmp = tempDir('mr-interrupt-continue-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    const rig = await makeBridgeRig({
      laneReplies: 'interrupt',
      script: fakeCliScript({ callsFile, releaseFile, stopAtCall: 2, writeWipOnFirst: true, checkInboxAndSend: true }),
    })

    const started = await pagePost(rig.url, '/api/control/runs', {
      lane: 'opencode',
      task: 'Build the widget.',
      worktree: true,
      confirmed: true,
    })
    expect(started.status).toBe(202)

    const firstCall = await waitFor(() => readLines(callsFile).find((line) => line.callNumber === 1), {
      timeoutMs: CLI_WAIT_MS,
      what: 'first CLI invocation',
    })
    expect(firstCall.postStatuses).toEqual([202, 202])

    const sent = await tokenPost(
      rig.url,
      '/api/orchestrator/messages',
      { to: 'lane:opencode', text: 'Use the shared helper.' },
      rig.token('orchestrator')
    )
    expect(sent.status).toBe(202)

    const secondCall = await waitFor(() => readLines(callsFile).find((line) => line.callNumber === 2), {
      timeoutMs: CONTINUATION_WAIT_MS,
      what: 'continuation CLI invocation',
    })

    await waitFor(
      async () => (await getJson(`${rig.url}/api/control/runs`)).body.running.length === 0,
      { timeoutMs: CLI_WAIT_MS, what: 'continuation run to finish' }
    )

    expect(processAlive(firstCall.pid)).toBe(false)
    expect(secondCall.cwd).toBe(firstCall.cwd)
    expect(secondCall.branch).toBe(firstCall.branch)
    expect(secondCall.branch).toMatch(/^machineroom\/queue-opencode-/)
    expect(secondCall.wipText).toBe('partial work\n')
    expect(secondCall.readmeText).toBe('edited\n')
    expect(secondCall.prompt).toContain('Build the widget.')
    expect(secondCall.prompt).toContain(INTERRUPT_PARAGRAPH)
    expect(secondCall.prompt).toContain('orchestrator: Use the shared helper.')
    expect(secondCall.ticket).toBe(firstCall.ticket)
    expect(secondCall.inbox).toEqual([])
    expect(secondCall.postStatuses).toEqual([202, 202, 429])

    const files = interruptFiles(rig.runs)
    expect(files).toHaveLength(1)
    const interruptContent = readFileSync(join(rig.runs, files[0]), 'utf8')
    expect(interruptContent).toContain(INTERRUPT_PARAGRAPH)
    expect(interruptContent).toContain('orchestrator: Use the shared helper.')

    const records = readRecords(rig.runs)
    expect(records).toHaveLength(2)
    const firstName = runNameOf(records[0])
    expect(firstName).not.toBe('')
    expect(records[0].killed).toBe(true)
    expect(Object.hasOwn(records[0], 'interruptedBy')).toBe(false)
    expect(records[1].continues).toBe(firstName)
    expect(records[1].interruptedBy).toBe('orchestrator')
    expect(records[1].exitCode).toBe(0)
    expect(records[1].branch).toBe(firstCall.branch)
    expect(gitIn(secondCall.cwd, ['status', '--porcelain'])).toBe('')
    expect(readFileSync(join(secondCall.cwd, 'wip.txt'), 'utf8')).toBe('partial work\n')
  })

  it('keeps an interrupt until the starting run names its log', async () => {
    const tmp = tempDir('mr-interrupt-starting-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    const rig = await makeBridgeRig({ laneReplies: 'interrupt', script: fakeCliScript({ callsFile, releaseFile }) })
    const started = await pagePost(rig.url, '/api/control/runs', {
      lane: 'opencode', task: 'Starting task.', worktree: true, confirmed: true,
    })
    expect(started.status).toBe(202)
    await waitFor(() => readLines(callsFile).find((line) => line.callNumber === 1), { timeoutMs: CLI_WAIT_MS })

    const realNow = Date.now.bind(Date)
    let offset = 0
    let reads = 0
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset)
    fsHooks.hideOpenRuns = true
    fsHooks.onReadLock = () => {
      reads += 1
      offset = 6000
      return ''
    }
    const sent = await tokenPost(rig.url, '/api/orchestrator/messages',
      { to: 'lane:opencode', text: 'Wait for the log.' }, rig.token('orchestrator'))
    expect(sent.status).toBe(202)
    await waitFor(() => reads >= 2, { timeoutMs: CLI_WAIT_MS, what: 'the bridge to retry the lock read' })
    fsHooks.onReadLock = null
    fsHooks.hideOpenRuns = false
    offset = 0
    const continuation = await waitFor(() => readLines(callsFile).find((line) => line.callNumber === 2), {
      timeoutMs: CONTINUATION_WAIT_MS, what: 'the delayed continuation',
    })
    expect(continuation.prompt).toContain('Wait for the log.')
    writeFileSync(releaseFile, '')
    await waitFor(async () => (await getJson(rig.url + '/api/control/runs')).body.running.length === 0,
      { timeoutMs: CLI_WAIT_MS, what: 'the continuation to finish' })
  })

  it.each(['lock', 'open runs'])('interrupts a readiness retry after the first log closes using %s', async (path) => {
    const tmp = tempDir('mr-interrupt-retry-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    const script = [
      "const { appendFileSync, existsSync, readFileSync } = require('node:fs')",
      `const callsFile = ${JSON.stringify(callsFile)}`,
      `const releaseFile = ${JSON.stringify(releaseFile)}`,
      "const calls = existsSync(callsFile) ? readFileSync(callsFile, 'utf8').trim().split(/\\r?\\n/).length : 0",
      "appendFileSync(callsFile, JSON.stringify({ callNumber: calls + 1, prompt: process.argv.at(-1) }) + '\\n')",
      "if (calls === 0) { console.log('Standalone server exited before reporting readiness'); process.exit(1) }",
      "if (calls === 1) console.log(JSON.stringify({ type: 'text', part: { text: 'The retry is running.' } }))",
      "const timer = setInterval(() => { if (existsSync(releaseFile)) clearInterval(timer) }, 25)",
    ].join('\n')
    const rig = await makeBridgeRig({ laneReplies: 'interrupt', script })
    cleanups.push(() => writeFileSync(releaseFile, ''))
    const started = await pagePost(rig.url, '/api/control/runs', {
      lane: 'opencode', task: 'Retry this task.', confirmed: true,
    })
    expect(started.status).toBe(202)
    await waitFor(() => readLines(callsFile).length === 2, { timeoutMs: CLI_WAIT_MS, what: 'the retry' })
    const lockPath = join(rig.runs, 'opencode.lock')
    const lock = await waitFor(() => {
      if (!existsSync(lockPath)) return null
      const value = JSON.parse(readFileSync(lockPath, 'utf8'))
      return value.log?.endsWith('-retry.log') ? value : null
    }, { timeoutMs: CLI_WAIT_MS, what: 'the retry lock' })
    const first = await waitFor(() => readRecords(rig.runs).find((record) => record.retried), { timeoutMs: CLI_WAIT_MS })
    const firstName = runNameOf(first)
    const retryName = basename(lock.log, '.log')
    await waitFor(() => {
      const open = fsHooks.source.openRuns()
      return open.some((run) => run.name === retryName) && !open.some((run) => run.name === firstName)
    },
      { timeoutMs: CLI_WAIT_MS, what: 'the first log to close' })
    expect(lock.bridgeStartedAt).toBe(first.startedAt)
    expect(Date.parse(lock.startedAt)).toBeGreaterThan(Date.parse(first.startedAt))
    const conversationAt = (startedAt) => getJson(
      rig.url + `/api/control/runs/conversation?lane=opencode&startedAt=${encodeURIComponent(startedAt)}`
    )
    for (const startedAt of [first.startedAt, lock.startedAt]) {
      await waitFor(async () => {
        const { body } = await conversationAt(startedAt)
        return body.entries?.some((entry) => entry.text === 'The retry is running.') ? body : null
      }, { timeoutMs: CLI_WAIT_MS, what: 'the retry conversation' })
      expect((await conversationAt(startedAt)).body).toMatchObject({ startedAt: lock.startedAt, running: true })
    }
    if (path === 'open runs') fsHooks.onReadLock = () => ''
    else fsHooks.hideOpenRuns = true
    const sent = await tokenPost(rig.url, '/api/orchestrator/messages',
      { to: 'lane:opencode', text: 'Continue the retry.', startedAt: first.startedAt }, rig.token('orchestrator'))
    expect(sent.status).toBe(202)
    const continuation = await waitFor(() => readLines(callsFile).find((line) => line.callNumber === 3),
      { timeoutMs: CONTINUATION_WAIT_MS, what: 'the retry continuation' })
    expect(continuation.prompt.split('Continue the retry.')).toHaveLength(2)
    fsHooks.onReadLock = null
    fsHooks.hideOpenRuns = false
    writeFileSync(releaseFile, '')
    await waitFor(async () => (await getJson(rig.url + '/api/control/runs')).body.running.length === 0,
      { timeoutMs: CLI_WAIT_MS, what: 'the continuation to finish' })
    const records = readRecords(rig.runs)
    const retry = records.find((record) => runNameOf(record) === retryName)
    expect(retry.startedAt).toBe(lock.startedAt)
    expect((await conversationAt(first.startedAt)).body).toMatchObject({ startedAt: first.startedAt, running: false })
    expect(records.filter((record) => record.continues === runNameOf(retry))).toHaveLength(1)
    expect(readLines(callsFile)).toHaveLength(3)
  })

  it.each(['lock', 'fallback'])('checks the %s path with a controlled open-runs clock', async (path) => {
    const tmp = tempDir('mr-interrupt-clock-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    const rig = await makeBridgeRig({ laneReplies: 'interrupt', script: fakeCliScript({ callsFile, releaseFile }) })
    const started = await pagePost(rig.url, '/api/control/runs', {
      lane: 'opencode', task: 'Clock task.', confirmed: true,
    })
    expect(started.status).toBe(202)
    await waitFor(() => readLines(callsFile).some((line) => line.callNumber === 1), { timeoutMs: CLI_WAIT_MS })
    const lockText = readFileSync(join(rig.runs, 'opencode.lock'), 'utf8')
    let clock = 10000
    let reads = 0
    let views = 0
    let viewsAtLock = 0
    const controlledNow = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    fsHooks.onReadLock = () => {
      reads += 1
      if (path === 'lock' && views >= 1) {
        if (!viewsAtLock) viewsAtLock = views
        return lockText
      }
      return ''
    }
    fsHooks.hideOpenRuns = true
    fsHooks.onOpenRuns = () => { views += 1 }
    const sent = await tokenPost(rig.url, '/api/orchestrator/messages',
      { to: 'lane:opencode', text: 'Clock message.' }, rig.token('orchestrator'))
    expect(sent.status).toBe(202)
    if (path === 'fallback') {
      await waitFor(() => reads >= 2 && views >= 1, { timeoutMs: CLI_WAIT_MS })
      const firstViews = views
      clock += 999
      const previousReads = reads
      await waitFor(() => reads > previousReads, { timeoutMs: CLI_WAIT_MS })
      expect(views).toBe(firstViews)
      fsHooks.hideOpenRuns = false
      clock += 1
      await waitFor(() => views > firstViews, { timeoutMs: CLI_WAIT_MS, what: 'the fallback gate to reopen' })
    } else {
      await waitFor(() => viewsAtLock === 1, { timeoutMs: CLI_WAIT_MS, what: 'the lock while the fallback gate is closed' })
    }
    controlledNow.mockRestore()
    const continuation = await waitFor(() => readLines(callsFile).find((line) => line.callNumber === 2),
      { timeoutMs: CONTINUATION_WAIT_MS, what: 'the clock continuation' })
    expect(continuation.prompt).toContain('Clock message.')
    fsHooks.onReadLock = null
    fsHooks.hideOpenRuns = false
    fsHooks.onOpenRuns = null
    writeFileSync(releaseFile, '')
    await waitFor(async () => (await getJson(rig.url + '/api/control/runs')).body.running.length === 0,
      { timeoutMs: CLI_WAIT_MS, what: 'the continuation to finish' })
  })

  it('keeps a delayed interrupt cheap beside an open Codex rollout', async () => {
    const tmp = tempDir('mr-interrupt-rollout-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    fsHooks.rolloutFile = join(tmp, 'rollout.jsonl')
    writeFileSync(fsHooks.rolloutFile, '{}\n')
    const rig = await makeBridgeRig({
      laneReplies: 'interrupt',
      script: fakeCliScript({ callsFile, releaseFile }),
      extraLanes: { codex: { name: 'Codex', cli: { harness: 'codex', bin: 'codex', model: 'fake' } } },
    })
    writeFileSync(join(rig.runs, 'codex-P1-20261024-150000.log'), `${JSON.stringify({ type: 'thread.started', thread_id: 'abc-123' })}\n`)
    await waitFor(() => fsHooks.source.openRuns().some((run) => run.lane === 'codex') && fsHooks.rolloutLookups > 0,
      { timeoutMs: CLI_WAIT_MS, what: 'the unrelated Codex run' })
    const started = await pagePost(rig.url, '/api/control/runs', {
      lane: 'opencode', task: 'Starting task.', worktree: true, confirmed: true,
    })
    expect(started.status).toBe(202)
    await waitFor(() => readLines(callsFile).some((line) => line.callNumber === 1), { timeoutMs: CLI_WAIT_MS })
    let lockReads = 0
    const openTimes = []
    fsHooks.onReadLock = () => { lockReads += 1; return '' }
    fsHooks.hideOpenRuns = true
    fsHooks.onOpenRuns = (runs) => {
      if (runs.some((run) => run.lane === 'codex')) openTimes.push(performance.now())
    }
    const sent = await tokenPost(rig.url, '/api/orchestrator/messages',
      { to: 'lane:opencode', text: 'Wait beside Codex.' }, rig.token('orchestrator'))
    expect(sent.status).toBe(202)
    await waitFor(() => lockReads >= 15, { timeoutMs: CLI_WAIT_MS, what: 'the lock retries' })
    expect(openTimes.length).toBeGreaterThan(0)
    expect(openTimes.every((time, i) => i === 0 || time - openTimes[i - 1] >= 1000)).toBe(true)
    fsHooks.onReadLock = null
    fsHooks.hideOpenRuns = false
    fsHooks.onOpenRuns = null
    const continuation = await waitFor(() => readLines(callsFile).find((line) => line.callNumber === 2),
      { timeoutMs: CONTINUATION_WAIT_MS, what: 'the delayed continuation' })
    expect(continuation.prompt).toContain('Wait beside Codex.')
    writeFileSync(releaseFile, '')
    await waitFor(async () => (await getJson(rig.url + '/api/control/runs')).body.running.length === 0,
      { timeoutMs: CLI_WAIT_MS, what: 'the continuation to finish' })
    expect(readLines(callsFile).filter((line) => line.callNumber > 1)).toHaveLength(1)
  })

  it('allows at most three interrupts per first run and lets the fourth wait for the next turn', { timeout: THREE_INTERRUPTS_TIMEOUT_MS }, async () => {
    const tmp = tempDir('mr-interrupt-cap-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    const script = [
      "const { appendFileSync, existsSync, readFileSync } = require('node:fs')",
      `const callsFile = ${JSON.stringify(callsFile)}`,
      `const releaseFile = ${JSON.stringify(releaseFile)}`,
      "const args = process.argv.slice(2)",
      "const prompt = args[args.length - 1] ?? ''",
      "const prior = existsSync(callsFile) ? readFileSync(callsFile, 'utf8').split(/\\r?\\n/).filter(Boolean).filter((l) => JSON.parse(l).callNumber).length : 0",
      "const callNumber = prior + 1",
      "appendFileSync(callsFile, JSON.stringify({ callNumber, pid: process.pid, ticket: process.env.MACHINEROOM_LANE_TICKET ?? '', prompt, cwd: process.cwd() }) + '\\n')",
      "async function run() {",
      "  const ticket = process.env.MACHINEROOM_LANE_TICKET ?? ''",
      "  const bridge = process.env.MACHINEROOM_BRIDGE ?? ''",
      "  if (callNumber === 4 && bridge && ticket) {",
      "    while (true) {",
      "      const g = await fetch(`${bridge}/api/orchestrator/messages`, { headers: { 'X-MachineRoom-Lane': ticket } })",
      "      const msgs = (await g.json()).messages ?? []",
      "      if (msgs.some((m) => String(m.text).includes('Message 4 waits.'))) {",
      "        appendFileSync(callsFile, JSON.stringify({ fourthSaw: msgs.map((m) => m.text) }) + '\\n')",
      "        break",
      "      }",
      "      if (existsSync(releaseFile)) break",
      "      await new Promise((done) => setTimeout(done, 25))",
      "    }",
      "  } else {",
      "    while (!existsSync(releaseFile)) await new Promise((done) => setTimeout(done, 25))",
      "  }",
      "  console.log('{\"type\":\"step_finish\",\"part\":{\"cost\":0,\"tokens\":{\"input\":1,\"output\":1}}}')",
      "}",
      "run().catch((err) => { console.error(err); process.exit(1) })",
      '',
    ].join('\n')

    const rig = await makeBridgeRig({
      laneReplies: 'interrupt',
      script,
    })

    const started = await pagePost(rig.url, '/api/control/runs', {
      lane: 'opencode',
      task: 'Chained task.',
      worktree: true,
      confirmed: true,
    })
    expect(started.status).toBe(202)

    const replyIds = []
    const diag = () => ({
      rig,
      replyIds,
      tickets: readLines(callsFile).map((line) => line.ticket).filter(Boolean),
    })

    for (let step = 1; step <= 3; step += 1) {
      await waitOrDiagnose(() => readLines(callsFile).find((line) => line.callNumber === step), {
        timeoutMs: CLI_WAIT_MS,
        what: `CLI invocation ${step}`,
      }, diag)
      const sent = await tokenPost(
        rig.url,
        '/api/orchestrator/messages',
        { to: 'lane:opencode', text: `Interrupt ${step}.` },
        rig.token('orchestrator')
      )
      expect(sent.status).toBe(202)
      replyIds.push(sent.body.id)
      await waitOrDiagnose(() => readLines(callsFile).find((line) => line.callNumber === step + 1), {
        timeoutMs: THREE_CONTINUATION_WAIT_MS,
        what: `continuation CLI invocation ${step + 1}`,
      }, diag)
    }

    const call4 = readLines(callsFile).find((line) => line.callNumber === 4)
    expect(call4).toBeDefined()

    const fourth = await tokenPost(
      rig.url,
      '/api/orchestrator/messages',
      { to: 'lane:opencode', text: 'Message 4 waits.' },
      rig.token('orchestrator')
    )
    expect(fourth.status).toBe(202)
    replyIds.push(fourth.body.id)

    const fourthSeen = await waitOrDiagnose(() => readLines(callsFile).find((line) => Array.isArray(line.fourthSaw)), {
      timeoutMs: CLI_WAIT_MS,
      what: 'fourth run to read fourth message from inbox',
    }, diag)
    expect(fourthSeen.fourthSaw).toContain('Message 4 waits.')

    await waitOrDiagnose(
      async () => (await getJson(`${rig.url}/api/control/runs`)).body.running.length === 0,
      { timeoutMs: FOURTH_FINISH_WAIT_MS, what: 'fourth run to finish' },
      diag
    )

    const calls = readLines(callsFile).filter((line) => line.callNumber)
    expect(calls).toHaveLength(4)
    expect(interruptFiles(rig.runs)).toHaveLength(3)

    const records = readRecords(rig.runs)
    expect(records).toHaveLength(4)
    expect(Object.hasOwn(records[0], 'interruptedBy')).toBe(false)
    expect(records[1].continues).toBe(runNameOf(records[0]))
    expect(records[1].interruptedBy).toBe('orchestrator')
    expect(records[2].continues).toBe(runNameOf(records[1]))
    expect(records[2].interruptedBy).toBe('orchestrator')
    expect(records[3].continues).toBe(runNameOf(records[2]))
    expect(records[3].interruptedBy).toBe('orchestrator')
    expect(records[3].exitCode).toBe(0)
  })

  it('continues a brief run on the same branch with uncommitted work via startLane', async () => {
    const base = tempDir('mr-interrupt-brief-')
    const worktree = join(base, '.worktrees', 'opencode')
    const runs = join(base, 'runs')
    const promptOut = join(base, 'continued-prompt.txt')
    const wipOut = join(base, 'seen-wip.txt')
    const script = [
      "const { readFileSync, writeFileSync } = require('node:fs')",
      `writeFileSync(${JSON.stringify(promptOut)}, process.argv[process.argv.length - 1])`,
      `writeFileSync(${JSON.stringify(wipOut)}, readFileSync('wip.txt', 'utf8'))`,
      "writeFileSync('note.txt', 'done\\n')",
      "console.log('{\"type\":\"step_finish\",\"part\":{\"cost\":0,\"tokens\":{\"input\":1,\"output\":1}}}')",
      '',
    ].join('\n')
    const firstBranch = branchFor(BRIEF)
    makeRepo(worktree, script)
    mkdirSync(runs, { recursive: true })
    gitIn(worktree, ['switch', '-c', firstBranch])
    writeFileSync(join(worktree, 'committed.txt'), 'first\n')
    gitIn(worktree, ['add', '-A'])
    gitIn(worktree, ['commit', '-q', '-m', 'First commit on brief branch'])
    writeFileSync(join(worktree, 'wip.txt'), 'uncommitted brief work\n')

    const firstName = 'opencode-P438X-20261116-120000'
    const firstLog = join(runs, `${firstName}.log`)
    writeFileSync(firstLog, '')
    const runsPath = join(runs, 'runs.jsonl')
    writeFileSync(
      runsPath,
      `${JSON.stringify({
        lane: 'opencode',
        briefs: ['P438X'],
        model: 'fake/model',
        startedAt: '2026-11-16T12:00:00.000Z',
        minutes: 0.1,
        exitCode: 1,
        killed: true,
        log: firstLog,
        branch: firstBranch,
        commits: [],
      })}\n`
    )
    const beforeRaw = readFileSync(runsPath, 'utf8')
    writeFileSync(
      join(runs, `${firstName}.interrupt.txt`),
      `${INTERRUPT_PARAGRAPH}\n\nsub:backend: Keep the existing branch.\n`
    )

    const lanes = {
      opencode: {
        name: 'OpenCode',
        worktree,
        cli: { harness: 'opencode', bin: process.execPath, model: 'fake/model', commits: 'runner' },
      },
    }
    const indexPath = join(RECORDINGS, 'index.json')
    const recordingsExisted = existsSync(RECORDINGS)
    const indexBefore = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : null
    const saved = process.env.MACHINEROOM_RUNS
    process.env.MACHINEROOM_RUNS = runs
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const check = { mainCheckout: dirname(runs), lanes, home: join(dirname(runs), 'home'), temp: join(dirname(runs), 'temp'), runs }
      const result = await startLane({
        options: { lane: 'opencode', minutes: 1, continueFrom: firstName, folderCheck: check },
        lane: lanes.opencode,
        lanes,
        wanted: [BRIEF],
        prompt: 'Original brief prompt.',
        logPath: join(runs, 'opencode-P438X-20261116-120001.log'),
        usageFile: join(runs, 'opencode-P438X-20261116-120001.usage.json'),
        name: 'opencode-P438X-20261116-120001',
      })
      expect(result.code).toBe(0)
    } finally {
      spy.mockRestore()
      if (saved === undefined) delete process.env.MACHINEROOM_RUNS
      else process.env.MACHINEROOM_RUNS = saved
      for (const name of [firstName, 'opencode-P438X-20261116-120001']) {
        for (const suffix of ['run.jsonl', 'agents.json', 'tree.json']) {
          rmSync(join(RECORDINGS, `${name}-${suffix}`), { force: true })
        }
      }
      if (!recordingsExisted) rmSync(RECORDINGS, { recursive: true, force: true })
      else if (indexBefore !== null) writeFileSync(indexPath, indexBefore)
      else rmSync(indexPath, { force: true })
    }

    expect(gitIn(worktree, ['branch', '--show-current'])).toBe(firstBranch)
    expect(readFileSync(wipOut, 'utf8')).toBe('uncommitted brief work\n')
    const continuedPrompt = readFileSync(promptOut, 'utf8')
    expect(continuedPrompt).toContain('Original brief prompt.')
    expect(continuedPrompt).toContain(INTERRUPT_PARAGRAPH)
    expect(continuedPrompt).toContain('sub:backend: Keep the existing branch.')

    const afterRaw = readFileSync(runsPath, 'utf8')
    expect(afterRaw.startsWith(beforeRaw)).toBe(true)
    const records = readRecords(runs)
    expect(records).toHaveLength(2)
    expect(Object.hasOwn(records[0], 'interruptedBy')).toBe(false)
    expect(records[1].continues).toBe(firstName)
    expect(records[1].interruptedBy).toBe('sub:backend')
    expect(records[1].branch).toBe(firstBranch)
  })

  it('continues an interrupted queue backup on the branch it switched to and keeps queue metadata', async () => {
    const tmp = tempDir('mr-interrupt-queue-backup-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    const script = [
      "const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs')",
      "const { spawnSync } = require('node:child_process')",
      "const { join } = require('node:path')",
      `const callsFile = ${JSON.stringify(callsFile)}`,
      `const releaseFile = ${JSON.stringify(releaseFile)}`,
      `const git = ${JSON.stringify(gitPath() || 'git')}`,
      `const gitEnv = { ...process.env, ...${JSON.stringify(GIT_IDENTITY)} }`,
      "const args = process.argv.slice(2)",
      "const titleIndex = args.indexOf('--title')",
      "const title = titleIndex !== -1 ? args[titleIndex + 1] : ''",
      "const prompt = args[args.length - 1] ?? ''",
      "const readBranch = () => String(spawnSync(git, ['branch', '--show-current'], { cwd: process.cwd(), encoding: 'utf8', windowsHide: true, env: gitEnv }).stdout || '').trim()",
      "async function run() {",
      "  if (title.startsWith('opencode-')) {",
      "    appendFileSync(callsFile, JSON.stringify({ lane: 'opencode', branch: readBranch(), prompt }) + '\\n')",
      "    console.log(JSON.stringify({ type: 'error', error: { type: 'provider.rate_limit', message: '429 Too Many Requests' } }))",
      "    process.exit(1)",
      "  }",
      "  const priorBackup = existsSync(callsFile) ? readFileSync(callsFile, 'utf8').split(/\\r?\\n/).filter(Boolean).map(JSON.parse).filter((c) => c.lane === 'backup').length : 0",
      "  const callNumber = priorBackup + 1",
      "  if (callNumber === 1) {",
      "    const switched = `${readBranch()}-topic`",
      "    const sw = spawnSync(git, ['switch', '-c', switched], { cwd: process.cwd(), encoding: 'utf8', windowsHide: true, env: gitEnv })",
      "    if (sw.status !== 0) throw new Error(String(sw.stderr || 'switch failed'))",
      "    writeFileSync(join(process.cwd(), 'wip.txt'), 'backup partial work\\n')",
      "    appendFileSync(callsFile, JSON.stringify({ lane: 'backup', callNumber, pid: process.pid, cwd: process.cwd(), branch: readBranch(), prompt }) + '\\n')",
      "    while (!existsSync(releaseFile)) await new Promise((done) => setTimeout(done, 25))",
      "  } else {",
      "    const wipText = existsSync(join(process.cwd(), 'wip.txt')) ? readFileSync(join(process.cwd(), 'wip.txt'), 'utf8') : null",
      "    writeFileSync(join(process.cwd(), `task-${callNumber}.txt`), 'done\\n')",
      "    appendFileSync(callsFile, JSON.stringify({ lane: 'backup', callNumber, pid: process.pid, cwd: process.cwd(), branch: readBranch(), wipText, prompt }) + '\\n')",
      "  }",
      "  console.log('{\"type\":\"step_finish\",\"part\":{\"cost\":0,\"tokens\":{\"input\":1,\"output\":1}}}')",
      "}",
      "run().catch((err) => { console.error(err); process.exit(1) })",
      '',
    ].join('\n')

    const rig = await makeBridgeRig({
      laneReplies: 'interrupt',
      script,
      extraLanes: {
        opencode: {
          name: 'Primary CLI Lane',
          harness: 'OpenCode',
          fallback: 'backup',
          cli: { harness: 'opencode', bin: process.execPath, model: 'fake/model' },
        },
        backup: {
          name: 'Backup CLI Lane',
          harness: 'OpenCode',
          cli: { harness: 'opencode', bin: process.execPath, model: 'fake/backup' },
        },
      },
    })
    cleanups.push(() => writeFileSync(releaseFile, 'go\n'))

    const started = await pagePost(rig.url, '/api/control/runs', {
      lane: 'opencode',
      tasks: ['First queue task.', 'Second queue task.'],
      worktree: true,
      confirmed: true,
    })
    expect(started.status).toBe(202)

    const firstBackupCall = await waitFor(
      () => readLines(callsFile).find((line) => line.lane === 'backup' && line.callNumber === 1),
      { timeoutMs: CLI_WAIT_MS, what: 'queue backup call 1' }
    )
    expect(firstBackupCall.branch).toMatch(/^machineroom\/queue-opencode-.*-on-backup-topic$/)
    await waitFor(
      () => fsHooks.source.openRuns().some((run) => run.lane === 'backup'),
      { timeoutMs: CLI_WAIT_MS, what: 'live queue backup run' }
    )

    const sent = await tokenPost(
      rig.url,
      '/api/orchestrator/messages',
      { to: 'lane:backup', text: 'Continue on the backup branch.' },
      rig.token('orchestrator')
    )
    expect(sent.status).toBe(202)

    const secondBackupCall = await waitFor(
      () => readLines(callsFile).find((line) => line.lane === 'backup' && line.callNumber === 2),
      { timeoutMs: CONTINUATION_WAIT_MS, what: 'queue backup continuation call' }
    )
    await waitFor(
      async () => (await getJson(`${rig.url}/api/control/runs`)).body.running.length === 0,
      { timeoutMs: CLI_WAIT_MS, what: 'queue backup continuation to finish' }
    )

    expect(secondBackupCall.cwd).toBe(firstBackupCall.cwd)
    expect(secondBackupCall.branch).toBe(firstBackupCall.branch)
    expect(secondBackupCall.wipText).toBe('backup partial work\n')
    expect(secondBackupCall.prompt).toContain('First queue task.')
    expect(secondBackupCall.prompt).toContain(INTERRUPT_PARAGRAPH)
    expect(secondBackupCall.prompt).toContain('orchestrator: Continue on the backup branch.')

    const backupRecords = readRecords(rig.runs).filter((record) => record.lane === 'backup')
    expect(backupRecords).toHaveLength(3)
    expect(backupRecords[0].branch).toBe(firstBackupCall.branch)
    expect(backupRecords[0].queue).toMatch(/^machineroom\/queue-opencode-/)
    expect(backupRecords[0].queue).not.toBe(firstBackupCall.branch)
    expect(backupRecords[0].queueIndex).toBe(1)
    expect(backupRecords[0].killed).toBe(true)
    expect(backupRecords[0].note).toBe('interrupted')
    expect(backupRecords[1].continues).toBe(runNameOf(backupRecords[0]))
    expect(backupRecords[1].branch).toBe(firstBackupCall.branch)
    expect(backupRecords[1].exitCode).toBe(0)
    expect(backupRecords[2].queueIndex).toBe(2)
    expect(backupRecords[2].branch).toBe(firstBackupCall.branch)
    expect(backupRecords[2].exitCode).toBe(0)
  })

  it('continues a later primary queue task on the branch left by the backup', async () => {
    const tmp = tempDir('mr-interrupt-primary-queue-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    const firstTask = 'Finish the first queue task.'
    const secondTask = 'Finish the second queue task.'
    const reply = 'Continue the second task on this branch.'
    const script = [
      "const { appendFileSync, existsSync } = require('node:fs')",
      "const { spawnSync } = require('node:child_process')",
      "const args = process.argv.slice(2)",
      "const lane = args[args.indexOf('--title') + 1].split('-')[0]",
      "const prompt = args.at(-1)",
      `const branch = spawnSync(${JSON.stringify(gitPath())}, ['branch', '--show-current'], { encoding: 'utf8' }).stdout.trim()`,
      `appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ lane, prompt, branch, cwd: process.cwd() }) + '\\n')`,
      `if (lane === 'opencode' && prompt.includes(${JSON.stringify(firstTask)})) {`,
      "  console.log(JSON.stringify({ type: 'error', error: { type: 'provider.rate_limit', message: '429 Too Many Requests' } }))",
      "  process.exitCode = 1",
      `} else if (lane === 'opencode' && !prompt.includes(${JSON.stringify(reply)})) {`,
      `  const timer = setInterval(() => { if (existsSync(${JSON.stringify(releaseFile)})) clearInterval(timer) }, 25)`,
      "}",
    ].join('\n')
    const rig = await makeBridgeRig({ laneReplies: 'interrupt', script, extraLanes: FAILOVER_LANES })
    cleanups.push(() => writeFileSync(releaseFile, 'go\n'))

    const { spawn } = await vi.importActual('node:child_process')
    const lock = join(rig.runs, 'opencode.lock')
    let runner
    fsHooks.spawnRunner = (args, options) => {
      if (args[0] !== '--stop') {
        runner = spawn(process.execPath, ['scripts/run-lane.mjs', ...args], options)
        return runner
      }
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
      const { log, startedAt } = JSON.parse(readFileSync(lock, 'utf8'))
      runner.once('close', () => {
        rmSync(lock, { force: true })
        child.stdout.end(`lane stop result: ${JSON.stringify({ log, startedAt })}\n`)
        child.emit('close', 0)
      })
      runner.kill('SIGKILL')
      writeFileSync(releaseFile, 'go\n')
      return child
    }

    expect((await pagePost(rig.url, '/api/control/runs', {
      lane: 'opencode', tasks: [firstTask, secondTask], worktree: true, confirmed: true,
    })).status).toBe(202)
    const primary = await waitFor(() => readLines(callsFile)[2], { timeoutMs: CLI_WAIT_MS, what: 'the next primary task' })
    const backup = readRecords(rig.runs).find((record) => record.lane === 'backup' && record.queueIndex === 1)
    expect(backup).toMatchObject({
      exitCode: 0, branch: primary.branch, project: primary.cwd, failoverFrom: { lane: 'opencode' },
    })
    expect(primary).toMatchObject({ lane: 'opencode', branch: `${backup.queue}-on-backup` })
    expect(primary.prompt).toContain(secondTask)

    expect((await pagePost(rig.url, '/api/orchestrator/messages', { to: 'lane:opencode', text: reply })).status).toBe(202)
    const stopped = await waitFor(() => readRecords(rig.runs).find((record) => record.note === 'interrupted'), {
      timeoutMs: CLI_WAIT_MS, what: 'the interrupted primary queue record',
    })
    await waitFor(async () => (await getJson(`${rig.url}/api/control/runs`)).body.running.length === 0, {
      timeoutMs: CONTINUATION_WAIT_MS, what: 'the queue continuation to finish',
    })
    expect(stopped).toMatchObject({
      lane: 'opencode', task: secondTask, killed: true,
      branch: primary.branch, queue: backup.queue, queueIndex: 2,
    })
    expect(readRecords(rig.runs).at(-1)).toMatchObject({ continues: runNameOf(stopped), exitCode: 0, queueIndex: 2 })
    const calls = readLines(callsFile)
    expect(calls).toHaveLength(4)
    expect(calls[3]).toMatchObject({ lane: 'opencode', cwd: primary.cwd, branch: primary.branch })
    expect(calls[3].prompt).toContain(secondTask)
    expect(calls[3].prompt).not.toContain(firstTask)
    expect(calls[3].prompt.split(reply)).toHaveLength(2)
  })

  it('records continues and interruptedBy only on the continued queue task when stopped', async () => {
    async function stopContinuedQueueTask({ index, continued }) {
      const rig = await makeRetryRig({ queue: true })
      const firstReply = await pagePost(rig.url, '/api/orchestrator/messages', {
        to: 'lane:opencode', text: `Continue task 1 for ${index}.`,
      })
      expect(firstReply.status).toBe(202)
      const continuation = await waitFor(() => rig.launches[1], { what: 'the queue continuation' })
      const taskStart = new Date(Date.parse(continuation.startedAt) + 1000).toISOString()
      const taskName = `opencode-queue-task-${index}`
      const taskLog = join(rig.runs, `${taskName}.log`)
      writeFileSync(taskLog, '{"type":"text","part":{"type":"text","text":"Working."}}\n')
      writeFileSync(
        join(rig.runs, `${taskName}.meta.json`),
        JSON.stringify({
          lane: 'opencode',
          briefs: [],
          project: rig.project,
          queue: 'queue-branch',
          index,
          startedAt: taskStart,
          bridgeStartedAt: continuation.startedAt,
          ...(continued ? { continues: rig.run.first.name } : {}),
        })
      )
      writeFileSync(
        join(rig.runs, 'opencode.lock'),
        JSON.stringify({
          pid: continuation.pid,
          projectRun: true,
          startedAt: taskStart,
          bridgeStartedAt: continuation.startedAt,
          log: basename(taskLog),
        })
      )
      const stop = await pagePost(rig.url, '/api/control/runs/stop', {
        lane: 'opencode', startedAt: continuation.startedAt, confirmed: true,
      })
      expect(stop.status).toBe(200)
      const record = readRecords(rig.runs).find((entry) => entry.log === taskLog)
      return { record, firstName: rig.run.first.name }
    }

    const taskOne = await stopContinuedQueueTask({ index: 1, continued: true })
    expect(taskOne.record).toMatchObject({
      lane: 'opencode',
      killed: true,
      queue: 'queue-branch',
      queueIndex: 1,
      continues: taskOne.firstName,
      interruptedBy: 'owner',
    })

    const taskTwo = await stopContinuedQueueTask({ index: 2, continued: false })
    expect(taskTwo.record).toMatchObject({
      lane: 'opencode',
      killed: true,
      queue: 'queue-branch',
      queueIndex: 2,
    })
    expect(Object.hasOwn(taskTwo.record, 'continues')).toBe(false)
    expect(Object.hasOwn(taskTwo.record, 'interruptedBy')).toBe(false)
  })

  it.each(['attached', 'detached'])('resumes an owned brief through the CLI and commits on the %s backup branch', async (checkout) => {
    const brief = { ...BRIEF, id: 'P438x' }
    const base = tempDir('mr-interrupt-brief-backup-')
    const runs = join(base, 'runs')
    const project = join(base, 'project')
    const primaryWorktree = join(base, '.worktrees', 'claude')
    const backupWorktree = join(base, '.worktrees', 'backup')
    const callsFile = join(base, 'calls.jsonl')
    mkdirSync(runs, { recursive: true })
    saveHarnessSettings(runs, { programs: {}, off: [], laneReplies: 'interrupt' })
    makeRepo(project)
    makeRepo(primaryWorktree)
    const briefBranch = `${branchFor(brief)}-on-backup`
    const backupScript = [
      "const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs')",
      "const { spawnSync } = require('node:child_process')",
      "const { join } = require('node:path')",
      `const callsFile = ${JSON.stringify(callsFile)}`,
      `const git = ${JSON.stringify(gitPath() || 'git')}`,
      "const branch = String(spawnSync(git, ['branch', '--show-current'], { cwd: process.cwd(), encoding: 'utf8', windowsHide: true }).stdout || '').trim()",
      "const wipText = existsSync(join(process.cwd(), 'wip.txt')) ? readFileSync(join(process.cwd(), 'wip.txt'), 'utf8') : null",
      "appendFileSync(callsFile, JSON.stringify({ branch, wipText, prompt: process.argv.at(-1) ?? '' }) + '\\n')",
      "writeFileSync(join(process.cwd(), 'note.txt'), 'done\\n')",
      "console.log('{\"type\":\"step_finish\",\"part\":{\"cost\":0,\"tokens\":{\"input\":1,\"output\":1}}}')",
      '',
    ].join('\n')
    makeRepo(backupWorktree, backupScript)

    const promptFile = join(base, 'orchestrator-agent.md')
    writeFileSync(promptFile, 'project={{PROJECT}}\nruns={{RUNS}}\nbridge={{BRIDGE}}\n')
    writeFileSync(
      chatFileFor(project, runs, 'orchestrator'),
      `${JSON.stringify({ project, sessionId: null, state: 'idle', messages: [], pending: [] })}\n`
    )
    const lanes = {
      orchestrator: { name: 'Orchestrator', harness: 'Claude Code', cli: { harness: 'claude', bin: 'claude', model: 'opus' } },
      claude: {
        name: 'Primary',
        harness: 'Claude Code',
        worktree: primaryWorktree,
        fallback: 'backup',
        cli: { harness: 'claude', bin: process.execPath, model: 'fake/model' },
      },
      backup: {
        name: 'Backup',
        harness: 'OpenCode',
        worktree: backupWorktree,
        forbidden: ['wip.txt'],
        cli: { harness: 'opencode', bin: process.execPath, model: 'fake/backup', commits: 'runner' },
      },
    }
    const lanesFile = join(base, 'lanes.json')
    writeFileSync(lanesFile, `${JSON.stringify(lanes, null, 2)}\n`)
    writeActiveLanes(activeLanesFileFor(project, runs), ['claude', 'backup'])

    const launches = []
    fsHooks.spawnRunner = (args, options) => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
      if (args[0] !== '--stop') {
        const startedAt = args[args.indexOf('--started-at') + 1]
        const run = {
          args, child, startedAt, lane: args[0],
          ticket: options.env.MACHINEROOM_LANE_TICKET,
          pid: 100500 + launches.length,
        }
        launches.push(run)
        if (launches.length === 1) {
          const primaryName = `claude-${brief.id}-20261206-120000`
          writeFileSync(join(runs, `${primaryName}.meta.json`), JSON.stringify({ lane: 'claude', briefs: [brief.id], startedAt }))
          writeFileSync(join(runs, `${primaryName}.log`), '{"type":"text","part":{"type":"text","text":"Primary started."}}\n')
          writeFileSync(join(runs, 'claude.lock'), JSON.stringify({ pid: run.pid, startedAt, log: `${primaryName}.log` }))
        }
        return child
      }
      queueMicrotask(() => {
        const run = launches[0]
        const env = process.env.MACHINEROOM_RUNS
        process.env.MACHINEROOM_RUNS = runs
        const log = vi.spyOn(console, 'log').mockImplementation((line) => child.stdout.write(`${line}\n`))
        let code = 1
        try {
          code = stopLane(args[1], {
            platform: 'linux',
            startedAt: args[args.indexOf('--started-at') + 1],
            list: () => [{ pid: run.pid, ppid: 0 }],
            kill: () => {
              rmSync(join(runs, 'claude.lock'), { force: true })
              run.child.emit('close', null)
              return true
            },
            report: options.env.MACHINEROOM_STOP_REPORT === '1',
          })
        } finally {
          log.mockRestore()
          if (env === undefined) delete process.env.MACHINEROOM_RUNS
          else process.env.MACHINEROOM_RUNS = env
        }
        child.emit('close', code)
      })
      return child
    }

    const briefsDir = join(base, 'briefs')
    mkdirSync(briefsDir, { recursive: true })
    writeFileSync(join(briefsDir, 'TASKS.md'), `# Task briefs\n\n**${brief.id}. ${brief.title} (Claude Code).** ${brief.text}\n`)

    const api = createRunsApi({
      projectRoot: project,
      briefsDir,
      lanesFile,
      runsFolder: runs,
      runnerCommand: { file: process.execPath, args: ['scripts/run-lane.mjs'] },
    })
    cleanups.push(() => api.stopAll())

    const primary = api.startRun('claude', [brief.id])
    const primaryLaunch = launches[0]
    const primaryStart = primary.startedAt
    appendFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({
      lane: 'claude', briefs: [brief.id], startedAt: primaryStart,
      finishedAt: new Date(Date.parse(primaryStart) + 1000).toISOString(), exitCode: 1, failover: { kind: 'quota', to: 'backup' },
    })}\n`)

    const backupName = `backup-${brief.id}-20261206-120100`
    const backupLog = join(runs, `${backupName}.log`)
    const backupStartedAt = new Date(Date.parse(primaryStart) + 30000).toISOString()
    writeFileSync(join(runs, `${backupName}.meta.json`), JSON.stringify({
      lane: 'backup', briefs: [brief.id], startedAt: backupStartedAt, branch: '',
      model: 'fake/backup', failoverFrom: { lane: 'claude', startedAt: primaryStart },
    }))
    writeFileSync(backupLog, '{"type":"text","part":{"type":"text","text":"Backup brief started."}}\n')
    writeFileSync(join(runs, 'backup.lock'), JSON.stringify({ pid: primaryLaunch.pid, startedAt: backupStartedAt, log: `${backupName}.log` }))

    const stoppedBranch = checkout === 'attached' ? briefBranch : ''
    gitIn(backupWorktree, stoppedBranch ? ['switch', '-c', stoppedBranch] : ['switch', '--detach', 'HEAD'])
    writeFileSync(join(backupWorktree, 'wip.txt'), 'uncommitted brief backup work\n')

    const unseen = [{ from: 'orchestrator', text: 'Keep the brief backup branch.' }]
    const interrupted = await api.interruptLane({
      lane: 'backup',
      held: { lane: 'claude', bridgeStartedAt: primaryStart, startedAt: backupStartedAt },
      startedAt: backupStartedAt,
      takeUnseen: () => unseen.splice(0),
      markSeen: () => {},
    })
    expect(interrupted).toBe(true)
    const continuation = await waitFor(() => launches[1], { what: 'the brief backup continuation launch' })
    expect(continuation.args[0]).toBe('backup')
    const continueFrom = continuation.args[continuation.args.indexOf('--continue-from') + 1]
    expect(continueFrom).toBe(backupName)

    const stoppedRecords = readRecords(runs).filter((record) => record.lane === 'backup')
    expect(stoppedRecords).toHaveLength(1)
    expect(stoppedRecords[0]).toMatchObject({
      lane: 'backup',
      briefs: [brief.id],
      branch: stoppedBranch,
      killed: true,
      note: 'interrupted',
      failoverFrom: { lane: 'claude', startedAt: primaryStart },
    })

    runBriefContinuationCli(continuation.args, { base, briefsFile: join(briefsDir, 'TASKS.md'), runs, lanesFile })

    const calls = readLines(callsFile)
    expect(calls).toHaveLength(1)
    expect(calls[0].branch).toBe(stoppedBranch)
    expect(calls[0].wipText).toBe('uncommitted brief backup work\n')
    expect(calls[0].prompt).toContain(`Task ${brief.id}: ${brief.title}`)
    const branchInstruction = stoppedBranch
      ? `Stay on branch ${briefBranch}.`
      : `Run: git switch -c ${briefBranch} refs/heads/main`
    expect.soft(calls[0].prompt.includes(branchInstruction)).toBe(true)
    expect(calls[0].prompt).toContain('Do not touch these paths: wip.txt.')
    expect(calls[0].prompt).toContain(INTERRUPT_PARAGRAPH)
    expect(calls[0].prompt).toContain('Keep the brief backup branch.')

    const records = readRecords(runs).filter((record) => record.lane === 'backup')
    expect(records).toHaveLength(2)
    expect(records[1].continues).toBe(backupName)
    expect(records[1].branch).toBe(briefBranch)
    expect(records[1].exitCode).toBe(0)
    expect(records[1].commits).toHaveLength(1)
    expect(gitIn(backupWorktree, ['branch', '--show-current'])).toBe(briefBranch)
    expect(gitIn(backupWorktree, ['show', `${briefBranch}:note.txt`])).toBe('done')
    expect(gitIn(backupWorktree, ['status', '--short'])).toBe('?? wip.txt')
  })

  it('recovers a lost brief backup on its suffixed branch through an earlier continuation', () => {
    const brief = { ...BRIEF, id: 'P438x' }
    const base = tempDir('mr-interrupt-brief-backup-lost-')
    const runs = join(base, 'runs')
    const worktree = join(base, '.worktrees', 'backup')
    const lanesFile = join(base, 'lanes.json')
    const briefsFile = join(base, 'TASKS.md')
    const callsFile = join(base, 'calls.jsonl')
    const stopped = `backup-${brief.id}-20261206-120000`
    const lost = `backup-${brief.id}-20261206-120100`
    const branch = `${branchFor(brief)}-on-backup`
    mkdirSync(runs, { recursive: true })
    makeRepo(worktree, fakeCliScript({ callsFile, stopAtCall: 1 }))
    const startHead = gitIn(worktree, ['rev-parse', 'HEAD'])
    gitIn(worktree, ['switch', '-c', branch])
    gitIn(worktree, ['commit', '--allow-empty', '-m', 'Keep the backup work'])
    writeFileSync(lanesFile, JSON.stringify({
      backup: {
        name: 'Backup', harness: 'OpenCode', worktree, forbidden: [],
        cli: { harness: 'opencode', bin: process.execPath, model: 'fake/backup' },
      },
    }))
    writeFileSync(briefsFile, `# Task briefs\n\n**${brief.id}. ${brief.title} (Claude Code).** ${brief.text}\n`)
    const run = { lane: 'backup', briefs: [brief.id], branch: '', base: startHead }
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({
      ...run, killed: true, log: join(runs, `${stopped}.log`), failoverFrom: { lane: 'claude' },
    })}\n`)
    writeFileSync(join(runs, `${lost}.meta.json`), JSON.stringify({ ...run, continues: stopped }))
    writeFileSync(join(runs, `${lost}.log`), '')

    runBriefContinuationCli(['backup', brief.id, '--continue-from', lost], { base, briefsFile, runs, lanesFile })

    const calls = readLines(callsFile)
    expect(calls).toHaveLength(1)
    expect(calls[0].branch).toBe(branch)
    expect(calls[0].prompt).toContain(`Stay on branch ${branch}.`)
    const records = readRecords(runs)
    expect(records).toHaveLength(3)
    expect(records[1]).toMatchObject({ stopReason: 'lost', branch: '', continues: stopped })
    expect(records[2]).toMatchObject({ branch, continues: lost, exitCode: 0 })
  })

  it('gives only the resumed queue task the interrupt reply and continuation record', () => {
    const base = tempDir('mr-interrupt-queue-reply-')
    const runs = join(base, 'runs')
    const project = join(base, 'project')
    const lanesFile = join(base, 'lanes.json')
    const queue = join(base, 'queue.txt')
    const callsFile = join(base, 'calls.jsonl')
    const stopped = 'backup-queue-20261206-120000-001-1'
    const branch = 'machineroom/queue-opencode-test-on-backup'
    const reply = 'Keep the first task on track.'
    mkdirSync(runs, { recursive: true })
    makeRepo(project, fakeCliScript({ callsFile, stopAtCall: 1 }))
    gitIn(project, ['switch', '-c', branch])
    writeFileSync(lanesFile, JSON.stringify({ backup: { cli: { harness: 'opencode', bin: process.execPath } } }))
    writeFileSync(queue, 'First queue task.\n---\nSecond queue task.\n')
    writeFileSync(join(runs, `${stopped}.interrupt.txt`), `${INTERRUPT_PARAGRAPH}\n\norchestrator: ${reply}\n`)
    writeFileSync(join(runs, 'runs.jsonl'), `${JSON.stringify({
      lane: 'backup', project, branch, queue: branch, queueIndex: 1, briefs: [],
      killed: true, log: join(runs, `${stopped}.log`), failoverFrom: { lane: 'opencode' },
    })}\n`)

    runContinuationCli(['backup', '--project', project, '--queue', queue, '--continue-from', stopped], { runs, lanesFile })

    const calls = readLines(callsFile)
    expect(calls).toHaveLength(2)
    expect(calls[0].prompt).toContain('First queue task.')
    expect(calls[0].prompt.split(reply)).toHaveLength(2)
    expect(calls[1].prompt).toContain('Second queue task.')
    expect(calls[1].prompt).not.toContain(reply)
    expect(calls[1].prompt).not.toContain(INTERRUPT_PARAGRAPH)
    const records = readRecords(runs)
    expect(records).toHaveLength(3)
    expect(records[1]).toMatchObject({ queueIndex: 1, exitCode: 0, continues: stopped })
    expect(records[2]).toMatchObject({ queueIndex: 2, exitCode: 0 })
    expect(records[2]).not.toHaveProperty('continues')
  })

  it('leaves every earlier line of runs.jsonl byte for byte as it was and keeps a record appended during the interrupt', async () => {
    const base = tempDir('mr-interrupt-append-')
    const worktree = join(base, '.worktrees', 'opencode')
    const runs = join(base, 'runs')
    const script = [
      "const { writeFileSync } = require('node:fs')",
      "writeFileSync('note.txt', 'done\\n')",
      "console.log('{\"type\":\"step_finish\",\"part\":{\"cost\":0,\"tokens\":{\"input\":1,\"output\":1}}}')",
      '',
    ].join('\n')
    const firstBranch = branchFor(BRIEF)
    makeRepo(worktree, script)
    mkdirSync(runs, { recursive: true })
    gitIn(worktree, ['switch', '-c', firstBranch])

    const firstName = 'opencode-P438X-20261116-120500'
    const firstLog = join(runs, `${firstName}.log`)
    writeFileSync(firstLog, '')
    const runsPath = join(runs, 'runs.jsonl')
    const earlierLine = '{"lane": "agy", "briefs": ["P100"], "startedAt": "2026-11-16T11:00:00.000Z", "exitCode": 0}\n'
    const firstLine = `{"lane": "opencode", "briefs": ["P438X"], "model": "fake/model", "startedAt": "2026-11-16T12:05:00.000Z", "minutes": 0.1, "exitCode": 1, "killed": true, "log": ${JSON.stringify(firstLog)}, "branch": ${JSON.stringify(firstBranch)}, "commits": []}\n`
    writeFileSync(runsPath, `${earlierLine}${firstLine}`)
    const beforeRaw = readFileSync(runsPath, 'utf8')
    writeFileSync(
      join(runs, `${firstName}.interrupt.txt`),
      `${INTERRUPT_PARAGRAPH}\n\nsub:backend: Keep concurrent records.\n`
    )

    let concurrentSeq = 0
    fsHooks.onReadRunsFile = (filePath, append) => {
      if (resolve(filePath) !== resolve(runsPath)) return
      concurrentSeq += 1
      append(
        filePath,
        `${JSON.stringify({
          lane: 'agy2',
          briefs: ['P999'],
          startedAt: `2026-11-16T12:05:0${concurrentSeq}.000Z`,
          exitCode: 0,
          marker: `concurrent-${concurrentSeq}`,
        })}\n`
      )
    }

    const lanes = {
      opencode: {
        name: 'OpenCode',
        worktree,
        cli: { harness: 'opencode', bin: process.execPath, model: 'fake/model', commits: 'runner' },
      },
    }
    const indexPath = join(RECORDINGS, 'index.json')
    const recordingsExisted = existsSync(RECORDINGS)
    const indexBefore = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : null
    const saved = process.env.MACHINEROOM_RUNS
    process.env.MACHINEROOM_RUNS = runs
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const check = { mainCheckout: dirname(runs), lanes, home: join(dirname(runs), 'home'), temp: join(dirname(runs), 'temp'), runs }
      const result = await startLane({
        options: { lane: 'opencode', minutes: 1, continueFrom: firstName, folderCheck: check },
        lane: lanes.opencode,
        lanes,
        wanted: [BRIEF],
        prompt: 'Original brief prompt.',
        logPath: join(runs, 'opencode-P438X-20261116-120501.log'),
        usageFile: join(runs, 'opencode-P438X-20261116-120501.usage.json'),
        name: 'opencode-P438X-20261116-120501',
      })
      expect(result.code).toBe(0)
    } finally {
      fsHooks.onReadRunsFile = null
      spy.mockRestore()
      if (saved === undefined) delete process.env.MACHINEROOM_RUNS
      else process.env.MACHINEROOM_RUNS = saved
      for (const name of [firstName, 'opencode-P438X-20261116-120501']) {
        for (const suffix of ['run.jsonl', 'agents.json', 'tree.json']) {
          rmSync(join(RECORDINGS, `${name}-${suffix}`), { force: true })
        }
      }
      if (!recordingsExisted) rmSync(RECORDINGS, { recursive: true, force: true })
      else if (indexBefore !== null) writeFileSync(indexPath, indexBefore)
      else rmSync(indexPath, { force: true })
    }

    const afterRaw = readFileSync(runsPath, 'utf8')
    expect(afterRaw.startsWith(beforeRaw)).toBe(true)
    const records = readRecords(runs)
    expect(concurrentSeq).toBeGreaterThan(0)
    for (let i = 1; i <= concurrentSeq; i += 1) {
      expect(records.some((record) => record.marker === `concurrent-${i}`)).toBe(true)
    }
    const continuation = records.find((record) => record.continues === firstName)
    expect(continuation).toBeDefined()
    expect(continuation.interruptedBy).toBe('sub:backend')
    expect(Object.hasOwn(records[1], 'interruptedBy')).toBe(false)
  })

  it('keeps each interrupt sender on its own continuation record across multiple senders', async () => {
    const tmp = tempDir('mr-interrupt-senders-')
    const releaseFile = join(tmp, 'release')
    const callPath = (lane, number) => join(tmp, `${lane}-${number}.json`)
    const readCall = (lane, number) => {
      const path = callPath(lane, number)
      return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
    }
    const activeCall = (lane, number) => {
      const call = readCall(lane, number)
      if (!call) return null
      try {
        const lock = JSON.parse(readFileSync(join(rig.runs, `${lane}.lock`), 'utf8'))
        return lock.child === call.pid && lock.startedAt && lock.log ? call : null
      } catch (error) {
        if (error?.code === 'ENOENT' || error instanceof SyntaxError) return null
        throw error
      }
    }
    const script = [
      "const { existsSync, renameSync, writeFileSync } = require('node:fs')",
      "const { join } = require('node:path')",
      `const tmp = ${JSON.stringify(tmp)}`,
      `const releaseFile = ${JSON.stringify(releaseFile)}`,
      "const args = process.argv.slice(2)",
      "const titleIndex = args.indexOf('--title')",
      "const title = titleIndex !== -1 ? args[titleIndex + 1] : ''",
      "const lane = title.startsWith('helper-') ? 'helper' : 'opencode'",
      'const callPath = (number) => join(tmp, `${lane}-${number}.json`)',
      'let callNumber = 1',
      'while (existsSync(callPath(callNumber))) callNumber += 1',
      'const staging = `${callPath(callNumber)}.tmp`',
      "writeFileSync(staging, JSON.stringify({ pid: process.pid, ticket: process.env.MACHINEROOM_LANE_TICKET ?? '' }))",
      'renameSync(staging, callPath(callNumber))',
      "async function run() {",
      "  if (!(lane === 'opencode' && callNumber === 3)) {",
      "    while (!existsSync(releaseFile)) await new Promise((done) => setTimeout(done, 25))",
      "  }",
      "  console.log('{\"type\":\"step_finish\",\"part\":{\"cost\":0,\"tokens\":{\"input\":1,\"output\":1}}}')",
      "}",
      "run().catch((err) => { console.error(err); process.exit(1) })",
      '',
    ].join('\n')

    const rig = await makeBridgeRig({
      laneReplies: 'interrupt',
      script,
      extraLanes: {
        helper: {
          name: 'Helper CLI Lane',
          harness: 'OpenCode',
          cli: { harness: 'opencode', bin: process.execPath, model: 'fake/model' },
        },
      },
    })

    const replyIds = []
    const diag = () => ({
      rig,
      replyIds,
      tickets: [
        readCall('opencode', 1)?.ticket,
        readCall('opencode', 2)?.ticket,
        readCall('opencode', 3)?.ticket,
        readCall('helper', 1)?.ticket,
      ].filter(Boolean),
    })

    try {
      expect((await pagePost(rig.url, '/api/control/runs', { lane: 'opencode', task: 'Main task.', worktree: true, confirmed: true })).status).toBe(202)
      await waitOrDiagnose(() => activeCall('opencode', 1), {
        timeoutMs: CLI_WAIT_MS,
        what: 'the runner to register opencode call 1',
      }, diag)
      expect((await pagePost(rig.url, '/api/control/runs', { lane: 'helper', task: 'Helper task.', worktree: true, confirmed: true })).status).toBe(202)
      const helperCall = await waitOrDiagnose(() => activeCall('helper', 1), {
        timeoutMs: CLI_WAIT_MS,
        what: 'the runner to register helper call 1',
      }, diag)

      const fromOrchestrator = await tokenPost(
        rig.url,
        '/api/orchestrator/messages',
        { to: 'lane:opencode', text: 'First from orchestrator.' },
        rig.token('orchestrator')
      )
      expect(fromOrchestrator.status).toBe(202)
      replyIds.push(fromOrchestrator.body.id)

      await waitOrDiagnose(() => activeCall('opencode', 2), {
        timeoutMs: CONTINUATION_WAIT_MS,
        what: 'the runner to register opencode call 2',
      }, diag)

      const firstRecordRaw = await waitOrDiagnose(
        () => {
          const runsPath = join(rig.runs, 'runs.jsonl')
          if (!existsSync(runsPath)) return null
          const lines = readFileSync(runsPath, 'utf8').split(/\r?\n/).filter(Boolean)
          return lines.find((line) => JSON.parse(line).lane === 'opencode') ?? null
        },
        { timeoutMs: CLI_WAIT_MS, what: 'first opencode record in runs.jsonl' },
        diag
      )
      expect(Object.hasOwn(JSON.parse(firstRecordRaw), 'interruptedBy')).toBe(false)

      const fromHelper = await getJson(`${rig.url}/api/orchestrator/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-MachineRoom-Lane': helperCall.ticket },
        body: JSON.stringify({ to: 'lane:opencode', text: 'Second from helper.' }),
      })
      expect(fromHelper.status).toBe(202)
      replyIds.push(fromHelper.body.id)

      await waitOrDiagnose(() => readCall('opencode', 3), {
        timeoutMs: CONTINUATION_WAIT_MS,
        what: 'opencode call 3',
      }, diag)

      writeFileSync(releaseFile, 'go\n')
      await waitOrDiagnose(
        async () => (await getJson(`${rig.url}/api/control/runs`)).body.running.length === 0,
        { timeoutMs: CLI_WAIT_MS, what: 'all runs to finish' },
        diag
      )

      const rawLines = readFileSync(join(rig.runs, 'runs.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean)
      const opencodeRawLines = rawLines.filter((line) => JSON.parse(line).lane === 'opencode')
      expect(opencodeRawLines[0]).toBe(firstRecordRaw)

      const records = readRecords(rig.runs)
      const opencodeRecords = records.filter((record) => record.lane === 'opencode')
      const helperRecords = records.filter((record) => record.lane === 'helper')
      expect(opencodeRecords).toHaveLength(3)
      expect(helperRecords).toHaveLength(1)
      expect(Object.hasOwn(opencodeRecords[0], 'continues')).toBe(false)
      expect(Object.hasOwn(opencodeRecords[0], 'interruptedBy')).toBe(false)
      expect(opencodeRecords[1].continues).toBe(runNameOf(opencodeRecords[0]))
      expect(opencodeRecords[1].interruptedBy).toBe('orchestrator')
      expect(opencodeRecords[2].continues).toBe(runNameOf(opencodeRecords[1]))
      expect(opencodeRecords[2].interruptedBy).toBe('lane:helper')
      expect(helperRecords[0].exitCode).toBe(0)
    } finally {
      writeFileSync(releaseFile, 'go\n')
    }
  })

  it('parses and validates --continue-from for run and queue arguments', () => {
    expect(parseRunArgs(['opencode', 'P438b', '--continue-from', 'opencode-P438b-20261116-120000'])).toMatchObject({
      lane: 'opencode',
      briefs: ['P438b'],
      continueFrom: 'opencode-P438b-20261116-120000',
    })
    expect(parseQueueArgs(['opencode', '--project', 'proj', '--queue', 'q.txt', '--continue-from=run-1'])).toMatchObject({
      lane: 'opencode',
      project: 'proj',
      queue: 'q.txt',
      continueFrom: 'run-1',
    })
    expect(() => parseRunArgs(['opencode', 'P438b', '--continue-from', '../bad'])).toThrow('--continue-from needs a run name.')
    expect(() => parseQueueArgs(['opencode', '--project', 'proj', '--queue', 'q.txt', '--continue-from', ''])).toThrow('--continue-from needs a run name.')
  })

  it('does not stop a machineroom lane when laneReplies is interrupt', async () => {
    const tmp = tempDir('mr-interrupt-native-')
    const callsFile = join(tmp, 'calls.jsonl')
    const releaseFile = join(tmp, 'release')
    const base = tempDir('mr-interrupt-native-rig-')
    const runs = join(base, 'runs')
    const project = join(base, 'project')
    mkdirSync(runs, { recursive: true })
    saveHarnessSettings(runs, { programs: {}, off: [], laneReplies: 'interrupt' })
    makeRepo(project)
    const promptFile = join(base, 'orchestrator-agent.md')
    writeFileSync(promptFile, 'project={{PROJECT}}\nruns={{RUNS}}\nbridge={{BRIDGE}}\n')
    writeFileSync(
      chatFileFor(project, runs, 'orchestrator'),
      `${JSON.stringify({ project, sessionId: null, state: 'idle', messages: [], pending: [] })}\n`
    )
    const runner = join(base, 'native-runner.mjs')
    writeFileSync(
      runner,
      [
        "import { appendFileSync, existsSync } from 'node:fs'",
        `appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ ticket: process.env.MACHINEROOM_LANE_TICKET ?? '' }) + '\\n')`,
        `while (!existsSync(${JSON.stringify(releaseFile)})) await new Promise((done) => setTimeout(done, 25))`,
      ].join('\n')
    )
    const lanes = {
      orchestrator: { name: 'Orchestrator', harness: 'Claude Code', cli: { harness: 'claude', bin: 'claude', model: 'opus' } },
      native: { name: 'Direct API', harness: 'MachineRoom', cli: { harness: 'machineroom', model: 'test/model' } },
    }
    const lanesFile = join(base, 'lanes.json')
    writeFileSync(lanesFile, `${JSON.stringify(lanes, null, 2)}\n`)
    writeActiveLanes(activeLanesFileFor(project, runs), ['native'])

    const bridge = createBridge({
      ...ownerPairing,
      projectRoot: project,
      port: 0,
      env: {},
      briefsDir: join(REPO_ROOT, 'docs', 'agents'),
      lanesFile,
      runsFolder: runs,
      orchestratorPrompt: promptFile,
      lanesSource: { folder: runs, lanes, repoRoot: project, pollMs: 20, quietMs: 60000 },
      runnerCommand: { file: process.execPath, args: [runner] },
    })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()

    const started = await pagePost(url, '/api/control/runs', {
      lane: 'native',
      task: 'Run native.',
      confirmed: true,
    })
    expect(started.status).toBe(202)
    const call = await waitFor(() => readLines(callsFile)[0], { timeoutMs: CLI_WAIT_MS, what: 'native runner' })

    const sent = await tokenPost(
      url,
      '/api/orchestrator/messages',
      { to: 'lane:native', text: 'Handle internally.' },
      bridge.orchestrators().token('orchestrator')
    )
    expect(sent.status).toBe(202)
    await new Promise((done) => setTimeout(done, 150))

    expect(interruptFiles(runs)).toEqual([])
    expect(readLines(callsFile)).toHaveLength(1)
    const inbox = await getJson(`${url}/api/orchestrator/messages`, {
      headers: { 'X-MachineRoom-Lane': call.ticket },
    })
    expect(inbox.body.messages.map((m) => m.text)).toEqual(['Handle internally.'])

    writeFileSync(releaseFile, 'go\n')
    await waitFor(
      async () => (await getJson(`${url}/api/control/runs`)).body.running.length === 0,
      { timeoutMs: CLI_WAIT_MS, what: 'native runner to finish' }
    )
  })

  it('writes the run lock atomically so readers never see a torn file', () => {
    const folder = tempDir('mr-lock-atomic-')
    const lockPath = join(folder, 'opencode.lock')
    const startedAt = new Date().toISOString()
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt, log: 'first.log' }) + '\n')
    const writes = []
    fsHooks.onWriteLock = (path, _data, rawRead) => {
      writes.push({ path, liveText: rawRead(lockPath, 'utf8') })
    }
    const ok = writeRunLock(lockPath, { child: 12345, startedAt, log: 'second.log' })
    expect(ok).toBe(true)
    expect(writes).toHaveLength(1)
    expect(writes[0].path).not.toBe(lockPath)
    expect(JSON.parse(writes[0].liveText)).toMatchObject({ pid: process.pid, log: 'first.log' })
    expect(JSON.parse(readFileSync(lockPath, 'utf8'))).toMatchObject({ pid: process.pid, child: 12345, log: 'second.log' })
    expect(readdirSync(folder)).toEqual(['opencode.lock'])
  })

  it('retries an interrupt stop that fails once with could not stop while the run stays alive', async () => {
    const killed = []
    const rig = await makeRetryRig({
      stopOptions: ({ attempt, run }) => ({
        platform: 'linux',
        alive: () => true,
        list: () => [{ pid: run.pid, ppid: 0 }],
        kill: () => {
          if (attempt === 1) return false
          killed.push(run.first.name)
          run.child.emit('close', null)
          return true
        },
      }),
    })
    const sent = await pagePost(rig.url, '/api/orchestrator/messages', {
      to: 'lane:opencode', text: 'Retry after transient kill failure.', startedAt: rig.run.startedAt,
    })
    expect(sent.status).toBe(202)
    const continuation = await waitFor(() => rig.launches[1], { what: 'the continuation after transient could not stop' })
    expect(rig.stopCount()).toBe(2)
    expect(killed).toEqual([rig.run.first.name])
    expect(continuation.args[continuation.args.indexOf('--continue-from') + 1]).toBe(rig.run.first.name)
  })

  it('does not continue when stopLane kills the runner after the harness could not be stopped', async () => {
    const dir = tempDir('mr-interrupt-child-stuck-')
    const project = join(dir, 'project')
    const runs = join(dir, 'runs')
    mkdirSync(runs, { recursive: true })
    makeRepo(project)
    const harnessPid = 200001
    let runChild
    let stopCount = 0
    let stopOutput = ''
    let stopCode = null
    fsHooks.spawnRunner = (args) => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: 0 })
      if (args[0] !== '--stop') {
        runChild = child
        const startedAt = args[args.indexOf('--started-at') + 1]
        const logPath = join(runs, 'opencode-project-stuck.log')
        writeFileSync(join(runs, 'opencode-project-stuck.meta.json'), JSON.stringify({ lane: 'opencode', project, startedAt }))
        writeFileSync(logPath, '')
        writeFileSync(join(runs, 'opencode.lock'), JSON.stringify({ pid: 100001, child: harnessPid, projectRun: true, startedAt, log: basename(logPath) }))
        return child
      }
      queueMicrotask(() => {
        stopCount += 1
        const prior = process.env.MACHINEROOM_RUNS
        process.env.MACHINEROOM_RUNS = runs
        const lines = []
        const log = vi.spyOn(console, 'log').mockImplementation((line) => {
          lines.push(String(line))
          child.stdout.write(`${line}\n`)
        })
        try {
          stopCode = stopLane('opencode', {
            platform: 'linux',
            startedAt: args[args.indexOf('--started-at') + 1],
            list: () => [{ pid: harnessPid, ppid: 100001 }, { pid: 100001, ppid: 0 }],
            alive: () => true,
            kill: ({ pid }) => {
              if (pid === harnessPid) return false
              runChild.emit('close', null)
              return true
            },
            report: true,
          })
          stopOutput = lines.join('\n')
        } finally {
          log.mockRestore()
          if (prior === undefined) delete process.env.MACHINEROOM_RUNS
          else process.env.MACHINEROOM_RUNS = prior
        }
        child.emit('close', stopCode)
      })
      return child
    }
    const api = createRunsApi({
      projectRoot: project,
      runsFolder: runs,
      sendJson: () => {},
      readJsonBody: async () => null,
      resolveOwner: () => ({ ok: true }),
    })
    const entry = api.startRun('opencode', [], { project, task: 'Stuck harness.', worktree: true })
    const held = api.laneTicketsFor('opencode')[0]
    const inbox = [{ id: 'm1', from: 'lane:helper', text: 'Second.', status: 'queued' }]
    held.inbox.push(...inbox)
    const ok = await api.interruptLane({
      lane: 'opencode',
      held,
      startedAt: entry.startedAt,
      takeUnseen: () => held.inbox.filter((item) => item.status === 'queued'),
      markSeen: (items) => { for (const item of items) item.status = 'prompted' },
    })
    expect(ok).toBe(false)
    expect(stopCount).toBe(1)
    expect(stopCode).toBe(1)
    expect(stopOutput).toContain(`could not stop: ${harnessPid} (the harness)`)
    expect(stopOutput).not.toContain('lane stop result:')
    expect(api.isRunning('opencode')).toBe(false)
    expect(interruptFiles(runs)).toEqual([])
    expect(inbox[0].status).toBe('queued')
  })

  it('does not retry when stopLane reads a torn partial lock JSON', async () => {
    const dir = tempDir('mr-interrupt-torn-lock-')
    const project = join(dir, 'project')
    const runs = join(dir, 'runs')
    mkdirSync(runs, { recursive: true })
    makeRepo(project)
    let stopCount = 0
    let stopOutput = ''
    let stopCode = null
    fsHooks.spawnRunner = (args) => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: 0 })
      if (args[0] !== '--stop') {
        const startedAt = args[args.indexOf('--started-at') + 1]
        const logPath = join(runs, 'opencode-project-torn.log')
        writeFileSync(join(runs, 'opencode-project-torn.meta.json'), JSON.stringify({ lane: 'opencode', project, startedAt }))
        writeFileSync(logPath, '')
        writeFileSync(join(runs, 'opencode.lock'), JSON.stringify({ pid: 100001, child: 200002, projectRun: true, startedAt, log: basename(logPath) }))
        return child
      }
      queueMicrotask(() => {
        stopCount += 1
        const prior = process.env.MACHINEROOM_RUNS
        process.env.MACHINEROOM_RUNS = runs
        const lines = []
        const log = vi.spyOn(console, 'log').mockImplementation((line) => {
          lines.push(String(line))
          child.stdout.write(`${line}\n`)
        })
        fsHooks.onReadLock = () => '{"pid":'
        try {
          stopCode = stopLane('opencode', {
            platform: 'linux',
            startedAt: args[args.indexOf('--started-at') + 1],
            list: () => [],
            alive: () => false,
            kill: () => false,
            report: true,
          })
          stopOutput = lines.join('\n')
        } finally {
          fsHooks.onReadLock = null
          log.mockRestore()
          if (prior === undefined) delete process.env.MACHINEROOM_RUNS
          else process.env.MACHINEROOM_RUNS = prior
        }
        child.emit('close', stopCode)
      })
      return child
    }
    const api = createRunsApi({
      projectRoot: project,
      runsFolder: runs,
      sendJson: () => {},
      readJsonBody: async () => null,
      resolveOwner: () => ({ ok: true }),
    })
    const entry = api.startRun('opencode', [], { project, task: 'Torn lock.', worktree: true })
    const held = api.laneTicketsFor('opencode')[0]
    held.inbox.push({ id: 'm1', from: 'lane:helper', text: 'Second.', status: 'queued' })
    const ok = await api.interruptLane({
      lane: 'opencode',
      held,
      startedAt: entry.startedAt,
      takeUnseen: () => held.inbox.filter((item) => item.status === 'queued'),
      markSeen: (items) => { for (const item of items) item.status = 'prompted' },
    })
    expect(ok).toBe(false)
    expect(stopCount).toBe(1)
    expect(stopCode).toBe(1)
    expect(stopOutput).toContain('is running a different run now')
    expect(api.isRunning('opencode')).toBe(true)
    expect(interruptFiles(runs)).toEqual([])
  })

  it('falls back to closing the child when stopRunningItem gets attempt null while the run stays alive', async () => {
    const dir = tempDir('mr-interrupt-null-attempt-')
    const project = join(dir, 'project')
    const runs = join(dir, 'runs')
    mkdirSync(runs, { recursive: true })
    makeRepo(project)
    let stopCount = 0
    let launches = 0
    fsHooks.spawnRunner = (args) => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: 0 })
      if (args[0] !== '--stop') {
        launches += 1
        const startedAt = args[args.indexOf('--started-at') + 1]
        const logPath = join(runs, 'opencode-project-null.log')
        writeFileSync(join(runs, 'opencode-project-null.meta.json'), JSON.stringify({ lane: 'opencode', project, startedAt }))
        writeFileSync(logPath, '')
        writeFileSync(join(runs, 'opencode.lock'), JSON.stringify({ pid: 100001, projectRun: true, startedAt, log: basename(logPath) }))
        return child
      }
      queueMicrotask(() => {
        stopCount += 1
        child.stdout.write('lane stop result: null\n')
        child.emit('close', 0)
      })
      return child
    }
    const api = createRunsApi({
      projectRoot: project,
      runsFolder: runs,
      sendJson: () => {},
      readJsonBody: async () => null,
      resolveOwner: () => ({ ok: true }),
    })
    const entry = api.startRun('opencode', [], { project, task: 'Null attempt.', worktree: true })
    const held = api.laneTicketsFor('opencode')[0]
    held.inbox.push({ id: 'm1', from: 'lane:helper', text: 'Second.', status: 'queued' })
    let reads = 0
    fsHooks.onReadLock = (read) => {
      reads += 1
      return reads === 1 ? read() : ''
    }
    const ok = await api.interruptLane({
      lane: 'opencode',
      held,
      startedAt: entry.startedAt,
      takeUnseen: () => held.inbox.filter((item) => item.status === 'queued'),
      markSeen: (items) => { for (const item of items) item.status = 'prompted' },
    })
    expect(ok).toBe(true)
    expect(stopCount).toBe(1)
    expect(launches).toBe(2)
    expect(interruptFiles(runs)).toEqual(['opencode-project-null.interrupt.txt'])
  })

  it('keeps waitForRunName polling with no deadline while lock and open runs are missing', async () => {
    const dir = tempDir('mr-interrupt-wait-forever-')
    const project = join(dir, 'project')
    const runs = join(dir, 'runs')
    mkdirSync(runs, { recursive: true })
    makeRepo(project)
    let runChild
    let stopCount = 0
    fsHooks.spawnRunner = (args) => {
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: 0 })
      if (args[0] !== '--stop') {
        runChild = child
        return child
      }
      stopCount += 1
      queueMicrotask(() => child.emit('close', 0))
      return child
    }
    let clock = 1000
    let views = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    const api = createRunsApi({
      projectRoot: project,
      runsFolder: runs,
      sendJson: () => {},
      readJsonBody: async () => null,
      resolveOwner: () => ({ ok: true }),
      lanesSource: () => ({
        openRuns: () => {
          views += 1
          return []
        },
      }),
    })
    const entry = api.startRun('opencode', [], { project, task: 'No log ever.', worktree: true })
    const held = api.laneTicketsFor('opencode')[0]
    held.inbox.push({ id: 'm1', from: 'lane:helper', text: 'Waiting.', status: 'queued' })
    let settled = false
    const pending = api.interruptLane({
      lane: 'opencode',
      held,
      startedAt: entry.startedAt,
      takeUnseen: () => held.inbox.filter((item) => item.status === 'queued'),
      markSeen: (items) => { for (const item of items) item.status = 'prompted' },
    }).then((value) => {
      settled = true
      return value
    })
    await waitFor(() => views >= 1, { what: 'first open runs poll' })
    clock += 10 * 60 * 1000
    await waitFor(() => views >= 2, { what: 'poll after ten minutes on controlled clock' })
    expect(settled).toBe(false)
    expect(stopCount).toBe(0)
    runChild.emit('close', 1)
    expect(await pending).toBe(false)
    expect(stopCount).toBe(0)
    expect(held.inbox[0].status).toBe('queued')
  })

  it('refuses a continuation when takeProjectLock sees the killed run pid still alive', () => {
    const dir = tempDir('mr-project-lock-held-')
    const project = join(dir, 'project')
    const runs = join(dir, 'runs')
    mkdirSync(runs, { recursive: true })
    makeRepo(project)
    const lockName = projectLockName(project)
    const lockPath = join(runs, `${lockName}.lock`)
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid }) + '\n')
    expect(() => takeProjectLock(runs, project)).toThrow(/already going on/)
  })

  it('masks the ticket and includes lock, records, running list, replies and newest log on timeout diagnostics', async () => {
    const secretTicket = 'tok-secret-ticket-value-99'
    const rig = await makeBridgeRig({ laneReplies: 'interrupt' })
    writeFileSync(join(rig.runs, 'opencode.lock'), JSON.stringify({ pid: 42, ticket: secretTicket, log: 'newest.log' }))
    writeFileSync(join(rig.runs, 'runs.jsonl'), JSON.stringify({ lane: 'opencode', note: `seen ${secretTicket}` }) + '\n')
    writeFileSync(join(rig.runs, 'newest.log'), `line one\nline two ${secretTicket}\n`)
    const details = await interruptTimeoutDetails({
      rig,
      replyIds: ['missing-reply'],
      tickets: [secretTicket],
    })
    expect(details).toContain('locks:')
    expect(details).toContain('opencode.lock')
    expect(details).toContain('records:')
    expect(details).toContain('running:')
    expect(details).toContain('replies:')
    expect(details).toContain('missing-reply')
    expect(details).toContain('newest log:')
    expect(details).toContain('newest.log')
    expect(details).toContain(KEY_MASK)
    expect(details).not.toContain(secretTicket)
  })
})
