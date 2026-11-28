import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { branchFor, buildPrompt } from '../src/briefs/briefs.js'
import { unattendedPrompt } from '../src/briefs/run.js'
import { machineroomHarness } from '../src/harnesses/machineroom.js'
import { gitPath } from '../server/programPath.js'
import { startLane } from '../scripts/run-lane.mjs'
import { makeTempDir } from './helpers/tempRoot.js'

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
const RECORDINGS = join(REPO_ROOT, 'public', 'recordings')
const BRIEF = { id: 'P349X', title: 'A failover run', text: 'Do it.\n\nFiles: note.txt\n' }
const TICKET_VALUE = '9f8e7d6c5b4a39281706f5e4d3c2b1a0'
const BRIDGE_VALUE = 'http://127.0.0.1:5999'
const MESSAGE_START = 'You may send your coordinator a short message'
const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: 'MachineRoom Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'MachineRoom Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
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

function makeRepo(folder, scriptName = '', script = '') {
  mkdirSync(folder, { recursive: true })
  gitIn(folder, ['init', '-q', '-b', 'main'])
  writeFileSync(join(folder, 'readme.txt'), 'start\n')
  if (scriptName !== '') writeFileSync(join(folder, scriptName), script)
  gitIn(folder, ['add', '-A'])
  gitIn(folder, ['commit', '-q', '-m', 'Start the repository'])
}

function opencodeFailScript(counter, envFile) {
  return [
    "const { appendFileSync, writeFileSync } = require('node:fs')",
    `appendFileSync(${JSON.stringify(counter)}, 'x')`,
    `writeFileSync(${JSON.stringify(envFile)}, JSON.stringify({ ticket: process.env.MACHINEROOM_LANE_TICKET ?? null, bridge: process.env.MACHINEROOM_BRIDGE ?? null }))`,
    "console.log(JSON.stringify({ type: 'error', error: { type: 'provider.rate_limit', message: '429 Too Many Requests' } }))",
    'process.exit(1)',
    '',
  ].join('\n')
}

function okEnvScript(counter, envFile, promptFile) {
  return [
    "const { appendFileSync, writeFileSync } = require('node:fs')",
    `appendFileSync(${JSON.stringify(counter)}, 'x')`,
    `writeFileSync(${JSON.stringify(envFile)}, JSON.stringify({ ticket: process.env.MACHINEROOM_LANE_TICKET ?? null, bridge: process.env.MACHINEROOM_BRIDGE ?? null }))`,
    `writeFileSync(${JSON.stringify(promptFile)}, process.argv[process.argv.length - 1] ?? '')`,
    "writeFileSync('note.txt', 'done\\n')",
    "console.log('{\"type\":\"step_finish\",\"part\":{\"cost\":0,\"tokens\":{\"input\":1,\"output\":1}}}')",
    '',
  ].join('\n')
}

function count(file) {
  try {
    return readFileSync(file, 'utf8').length
  } catch {
    return 0
  }
}

function readRecords(runs) {
  const path = join(runs, 'runs.jsonl')
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
}

function recordingNames(runs) {
  const names = new Set()
  for (const record of readRecords(runs)) {
    if (typeof record.log !== 'string' || record.log === '') continue
    names.add(basename(record.log).replace(/\.log$/i, ''))
  }
  return [...names]
}

function removeRecordings(names, indexBefore, existed) {
  for (const name of names) {
    for (const suffix of ['run.jsonl', 'agents.json', 'tree.json']) {
      rmSync(join(RECORDINGS, `${name}-${suffix}`), { force: true })
    }
  }
  if (existed !== true) {
    rmSync(RECORDINGS, { recursive: true, force: true })
    return
  }
  if (indexBefore !== null) writeFileSync(join(RECORDINGS, 'index.json'), indexBefore)
  else rmSync(join(RECORDINGS, 'index.json'), { force: true })
}

async function runFailover({ laneKey, lane, lanes, runs, prompt = 'Do it.', promptFor = null, name = 'failover' }) {
  const saved = process.env.MACHINEROOM_RUNS
  process.env.MACHINEROOM_RUNS = runs
  const indexPath = join(RECORDINGS, 'index.json')
  const recordingsExisted = existsSync(RECORDINGS)
  const indexBefore = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : null
  const logs = []
  const check = { mainCheckout: dirname(runs), lanes, home: join(dirname(runs), 'home'), temp: join(dirname(runs), 'temp'), runs }
  const spy = vi.spyOn(console, 'log').mockImplementation((line) => logs.push(String(line)))
  try {
    const result = await startLane({
      options: { lane: laneKey, minutes: 1, folderCheck: check },
      lane,
      lanes,
      wanted: [BRIEF],
      prompt,
      promptFor,
      logPath: join(runs, `${name}.log`),
      usageFile: join(runs, `${name}.usage.json`),
      name,
    })
    return { result, logs }
  } finally {
    spy.mockRestore()
    if (saved === undefined) delete process.env.MACHINEROOM_RUNS
    else process.env.MACHINEROOM_RUNS = saved
    removeRecordings(recordingNames(runs), indexBefore, recordingsExisted)
  }
}

describe('failover messaging', { timeout: 60000 }, () => {
  it.each(['ticket', 'prompt', 'no ticket'])('handles %s', async (scenario) => {
    const base = makeTempDir('machine-room-failover-message-')
    const savedTicket = process.env.MACHINEROOM_LANE_TICKET
    const savedBridge = process.env.MACHINEROOM_BRIDGE
    try {
      const first = join(base, '.worktrees', 'first')
      const backup = join(base, '.worktrees', 'backup')
      const runs = join(base, 'runs')
      const failCount = join(base, 'fail-count.txt')
      const primaryEnv = join(base, 'primary-env.json')
      const okCount = join(base, 'ok-count.txt')
      const backupEnv = join(base, 'backup-env.json')
      const promptFile = join(base, 'backup-prompt.txt')
      makeRepo(first, 'run', opencodeFailScript(failCount, primaryEnv))
      makeRepo(backup, 'run', okEnvScript(okCount, backupEnv, promptFile))
      mkdirSync(runs, { recursive: true })
      const lanes = {
        opencode: { name: 'Primary lane', worktree: first, fallback: 'agy', forbidden: [], cli: { harness: 'opencode', bin: process.execPath, model: 'fake/fail' } },
        agy: { name: 'Backup lane', worktree: backup, forbidden: [], cli: { harness: 'opencode', bin: process.execPath, model: 'fake/ok' } },
      }
      if (scenario === 'no ticket') {
        delete process.env.MACHINEROOM_LANE_TICKET
        delete process.env.MACHINEROOM_BRIDGE
      } else {
        process.env.MACHINEROOM_LANE_TICKET = TICKET_VALUE
        process.env.MACHINEROOM_BRIDGE = BRIDGE_VALUE
      }
      const promptFor = (laneKey, branchSuffix = '') =>
        unattendedPrompt(buildPrompt({ briefs: [BRIEF], laneKey, lanes, rules: { about: '', rules: [] }, version: '0.1.1', branchSuffix }), process.env)
      const { result, logs } = await runFailover({
        laneKey: 'opencode',
        lane: lanes.opencode,
        lanes,
        runs,
        prompt: promptFor('opencode'),
        promptFor,
        name: 'message',
      })
      expect(result.code, logs.join('\n')).toBe(0)
      const expected = scenario === 'no ticket' ? { ticket: null, bridge: null } : { ticket: TICKET_VALUE, bridge: BRIDGE_VALUE }
      expect(JSON.parse(readFileSync(primaryEnv, 'utf8'))).toEqual(expected)
      if (scenario !== 'prompt') expect(JSON.parse(readFileSync(backupEnv, 'utf8'))).toEqual(expected)
      const prompt = readFileSync(promptFile, 'utf8')
      expect(prompt).toContain(`Your worktree is ${backup}.`)
      expect(prompt).toContain(`${branchFor(BRIEF)}-on-agy`)
      if (scenario === 'prompt') {
        const paragraph = unattendedPrompt('', process.env).split('\n\n').find((part) => part.startsWith(MESSAGE_START))
        expect(prompt).toContain(paragraph)
      }
      if (scenario === 'no ticket') expect(prompt).not.toContain(MESSAGE_START)
      expect(count(okCount)).toBe(1)
    } finally {
      if (savedTicket === undefined) delete process.env.MACHINEROOM_LANE_TICKET
      else process.env.MACHINEROOM_LANE_TICKET = savedTicket
      if (savedBridge === undefined) delete process.env.MACHINEROOM_BRIDGE
      else process.env.MACHINEROOM_BRIDGE = savedBridge
      rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })

  it('does not trigger quota failover when a held native inbox reply mentions quota', async () => {
    const base = makeTempDir('machine-room-failover-quota-reply-')
    const saved = {
      MACHINEROOM_LANE_TICKET: process.env.MACHINEROOM_LANE_TICKET,
      MACHINEROOM_BRIDGE: process.env.MACHINEROOM_BRIDGE,
      MACHINEROOM_API_URL: process.env.MACHINEROOM_API_URL,
      MACHINEROOM_API_KEY: process.env.MACHINEROOM_API_KEY,
    }
    let delivered
    const inboxRead = new Promise((resolve) => {
      delivered = resolve
    })
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk
      })
      req.on('end', async () => {
        if (req.url === '/api/orchestrator/messages') {
          delivered()
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            messages: [{ from: 'lane:main', text: 'Check the quota docs next.', at: '2026-11-28T10:00:00.000Z', interrupt: false }],
          }))
          return
        }
        await inboxRead
        await new Promise((done) => setTimeout(done, 100))
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ choices: [{ index: 0, error: { message: 'Upstream exploded.' }, finish_reason: 'error' }] }))
      })
    })
    await new Promise((done) => server.listen(0, '127.0.0.1', done))
    const url = `http://127.0.0.1:${server.address().port}`
    try {
      const first = join(base, '.worktrees', 'first')
      const backup = join(base, '.worktrees', 'backup')
      const runs = join(base, 'runs')
      const okCount = join(base, 'ok-count.txt')
      const backupEnv = join(base, 'backup-env.json')
      const promptFile = join(base, 'backup-prompt.txt')
      makeRepo(first)
      makeRepo(backup, 'run', okEnvScript(okCount, backupEnv, promptFile))
      mkdirSync(runs, { recursive: true })
      const lanes = {
        native: { name: 'Native lane', worktree: first, fallback: 'agy', forbidden: [], cli: { harness: 'machineroom', model: 'test/model' } },
        agy: { name: 'Backup lane', worktree: backup, forbidden: [], cli: { harness: 'opencode', bin: process.execPath, model: 'fake/ok' } },
      }
      process.env.MACHINEROOM_LANE_TICKET = TICKET_VALUE
      process.env.MACHINEROOM_BRIDGE = url
      process.env.MACHINEROOM_API_URL = `${url}/v1`
      process.env.MACHINEROOM_API_KEY = 'test-key'

      const { result, logs } = await runFailover({
        laneKey: 'native',
        lane: lanes.native,
        lanes,
        runs,
        prompt: 'Do it.',
        name: 'quota-reply',
      })
      expect(result.code, logs.join('\n')).toBe(1)
      expect(count(okCount)).toBe(0)
      const logText = readFileSync(join(runs, 'quota-reply.log'), 'utf8')
      expect(machineroomHarness.limited(logText)).toBe('')
      expect(machineroomHarness.reply(logText)).toBe('Upstream exploded.\nPending inbox messages:\nlane:main: Check the quota docs next.')
      const resultEvent = logText.split(/\r?\n/).filter((line) => line.trim().startsWith('{')).map((line) => JSON.parse(line)).find((entry) => entry.type === 'result')
      expect(resultEvent?.result).toBe('Upstream exploded.')
      expect(resultEvent?.pendingReplies).toEqual(['lane:main: Check the quota docs next.'])
      expect(readRecords(runs)[0]?.failover).toBeUndefined()
    } finally {
      server.close()
      server.closeAllConnections?.()
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
})
