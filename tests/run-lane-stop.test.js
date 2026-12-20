import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { descendantProcesses, killTree, leftoverProcesses, listProcesses, sampleProcesses } from '../server/processTree.js'
import { readLaneLock, releaseLaneLock, takeLaneLock, processAlive } from '../scripts/lane-lock.mjs'
import { isResultLine, startLane, stopLane, stopLeftovers } from '../scripts/run-lane.mjs'
import { laneLockLog, laneLockStartedAt, laneLockText, maskProfilePaths } from '../src/briefs/run.js'
import { makeTempDir } from './helpers/tempRoot.js'

vi.mock('../server/processTree.js', { spy: true })

const RUN_LANE_SCRIPT = fileURLToPath(new URL('../scripts/run-lane.mjs', import.meta.url))
const DEAD_PID = 2147483647
const HARNESS_LATE_WRITE_MS = 30000
const cleanups = []

afterEach(() => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    fn()
  }
})

function tempDir(prefix) {
  const folder = makeTempDir(prefix)
  cleanups.push(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return folder
}

async function waitUntil(fn, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (fn()) return true
    await new Promise((settle) => setTimeout(settle, 50))
  }
  return false
}

function readStartedPid(path) {
  try {
    const pid = Number(readFileSync(path, 'utf8').trim())
    return Number.isInteger(pid) && pid > 0 ? pid : 0
  } catch {
    return 0
  }
}

function runLane(args, env) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [RUN_LANE_SCRIPT, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
      windowsHide: true,
    })
    cleanups.push(() => killTree(child))
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      killTree(child)
      fail(new Error(`run-lane did not exit. stderr: ${stderr}`))
    }, 30000)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      fail(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      done({ code, stdout, stderr })
    })
  })
}

function fakeLane(project, worktree) {
  return {
    name: 'Fake',
    harness: 'OpenCode',
    model: 'fake',
    reasoning: 'max',
    cli: { harness: 'opencode', bin: process.execPath, model: 'fake/model' },
    worktree,
  }
}

function writeFakeHarness(project, mark, started, { stay = true } = {}) {
  const late = join(project, 'late.cjs')
  writeFileSync(late, [
    "const { writeFileSync } = require('node:fs')",
    `writeFileSync(${JSON.stringify(started)}, String(process.pid))`,
    `setTimeout(() => { try { writeFileSync(${JSON.stringify(mark)}, 'late') } catch {} }, ${HARNESS_LATE_WRITE_MS})`,
    '',
  ].join('\n'))
  const script = join(project, 'run')
  writeFileSync(script, [
    "const { spawn } = require('node:child_process')",
    `const grandchild = spawn(process.execPath, [${JSON.stringify(late)}, ${JSON.stringify(project)}], { detached: true, stdio: 'ignore', windowsHide: true })`,
    'grandchild.unref()',
    stay ? 'setTimeout(() => {}, 60000)' : '',
    "console.log('{\"type\":\"text\",\"part\":{\"type\":\"text\",\"text\":\"fake harness\"}}')",
    '',
  ].join('\n'))
}

function writeFakeHarnessHoldingStdout(project, mark, started, { holdMs = 8000 } = {}) {
  const late = join(project, 'late.cjs')
  writeFileSync(late, [
    "const { writeFileSync } = require('node:fs')",
    `writeFileSync(${JSON.stringify(started)}, String(process.pid))`,
    `setTimeout(() => { try { writeFileSync(${JSON.stringify(mark)}, 'late') } catch {} }, ${holdMs})`,
    '',
  ].join('\n'))
  const script = join(project, 'run')
  writeFileSync(script, [
    "const { spawn } = require('node:child_process')",
    `const grandchild = spawn(process.execPath, [${JSON.stringify(late)}, ${JSON.stringify(project)}], { detached: true, stdio: [0, 1, 2], windowsHide: true })`,
    'grandchild.unref()',
    "console.log('{\"type\":\"text\",\"part\":{\"type\":\"text\",\"text\":\"fake harness\"}}')",
    'process.exit(0)',
  ].join('\n'))
}

function writeFakeHangingResultHarness(project, started, { holdMs = 8000, result = '{"event":"result","result":{"status":"SUCCESS"}}' } = {}) {
  const late = join(project, 'late.cjs')
  writeFileSync(late, [
    "const { writeFileSync } = require('node:fs')",
    `writeFileSync(${JSON.stringify(started)}, String(process.pid))`,
    `setTimeout(() => {}, ${holdMs})`,
    '',
  ].join('\n'))
  const script = join(project, 'run')
  writeFileSync(script, [
    "const { spawn } = require('node:child_process')",
    `const grandchild = spawn(process.execPath, [${JSON.stringify(late)}, ${JSON.stringify(project)}], { detached: true, stdio: [0, 1, 2], windowsHide: true })`,
    'grandchild.unref()',
    `console.log(${JSON.stringify(result)})`,
    `setTimeout(() => {}, ${holdMs})`,
  ].join('\n'))
}

function startIdleProcess() {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
    stdio: 'ignore',
    windowsHide: true,
  })
  cleanups.push(() => killTree(child))
  return child
}

function setup(prefix, laneKey = 'fake') {
  const base = tempDir(prefix)
  const project = join(base, 'lane')
  const worktree = join(base, 'worktree')
  const runs = join(base, 'runs')
  mkdirSync(project, { recursive: true })
  mkdirSync(worktree, { recursive: true })
  mkdirSync(runs, { recursive: true })
  const lane = fakeLane(project, worktree)
  const lanesFile = join(base, 'lanes.json')
  writeFileSync(lanesFile, `${JSON.stringify({ [laneKey]: lane })}\n`)
  const env = { MACHINEROOM_LANES_FILE: lanesFile, MACHINEROOM_RUNS: runs, TEMP: base }
  return { base, project, worktree, runs, lane, lanesFile, env }
}

async function runFakeLane(prefix, options, write = (project, mark, started) => writeFakeHarness(project, mark, started)) {
  const { project, runs, lane } = setup(prefix)
  write(project, join(project, 'late.txt'), join(project, 'started.txt'))
  const previous = process.env.MACHINEROOM_RUNS
  process.env.MACHINEROOM_RUNS = runs
  const lock = takeLaneLock(runs, 'fake', { worktree: project })
  try {
    const run = await startLane({
      options: { lane: 'fake', ...options },
      lane,
      lanes: { fake: lane },
      wanted: [],
      prompt: 'Do it.',
      logPath: join(runs, 'fake-exit.log'),
      usageFile: join(runs, 'fake-exit.usage.json'),
      name: 'fake-exit',
      project,
      task: 'Do it.',
      lockPath: lock,
    })
    return { run, runs, child: readLaneLock(lock).child ?? 0, grandchild: readStartedPid(join(project, 'started.txt')) }
  } finally {
    releaseLaneLock(lock)
    if (previous === undefined) delete process.env.MACHINEROOM_RUNS
    else process.env.MACHINEROOM_RUNS = previous
  }
}

describe('the runner reports how a harness really ended', () => {
  it('returns a nonzero code for a run killed at the time limit', async () => {
    const { run } = await runFakeLane('mr-run-limit-code-', { minutes: 0.02 })
    expect(run.killed).toBe(true)
    expect(run.code).not.toBe(0)
  }, 40000)

  it('returns a nonzero code when the harness hangs after a failed result line', async () => {
    const result = '{"event":"result","is_error":true}'
    const { run } = await runFakeLane('mr-run-failed-result-', { minutes: 1, closeTimeoutMs: 400 }, (project, mark, started) => writeFakeHangingResultHarness(project, started, { result }))
    expect(run.code).not.toBe(0)
  }, 40000)

  it('gives up on a harness whose kill does not take hold and keeps its processes tracked', async () => {
    vi.mocked(killTree).mockImplementation(() => {})
    vi.mocked(listProcesses).mockImplementation(() => [])
    let leaked = []
    try {
      const outcome = await Promise.race([
        runFakeLane('mr-run-stuck-kill-', { minutes: 0.01, cleanupTimeoutMs: 300 }),
        new Promise((settle) => setTimeout(() => settle('hung'), 20000)),
      ])
      expect(outcome).not.toBe('hung')
      leaked = [outcome.child, outcome.grandchild]
      expect(outcome.run.code).not.toBe(0)
      expect(outcome.run.killed).toBe(true)
    } finally {
      vi.mocked(killTree).mockRestore()
      vi.mocked(listProcesses).mockRestore()
      for (const pid of leaked.filter((value) => value > 0)) {
        try { process.kill(pid, 'SIGKILL') } catch {}
      }
      await new Promise((settle) => setTimeout(settle, 500))
    }
  }, 40000)
})

describe('a stopped lane stays stopped', () => {
  it('--stop kills the run, the harness and the grandchild before it writes', async () => {
    const { project, runs, env } = setup('mr-run-stop-')
    const mark = join(project, 'late.txt')
    const started = join(project, 'started.txt')
    writeFakeHarness(project, mark, started)
    const run = runLane(['fake', '--project', project, '--task', 'Do it.'], {
      ...env,
      MACHINEROOM_SAMPLE_MS: '250',
    })
    const lockPath = join(runs, 'fake.lock')
    let lock
    let grandchildPid = 0
    const ready = await waitUntil(() => {
      lock = readLaneLock(lockPath)
      if (!Number.isInteger(lock.child) || lock.child <= 0) return false
      grandchildPid = readStartedPid(started)
      if (grandchildPid <= 0 || !processAlive(grandchildPid)) return false
      try {
        const { recorded } = JSON.parse(readFileSync(`${lockPath}.processes`, 'utf8'))
        return recorded.some(([pid, created]) => pid === grandchildPid && Number.isFinite(created))
      } catch {
        return false
      }
    })
    expect(ready, 'the sampler did not record the grandchild').toBe(true)
    expect(lock.pid).toBeGreaterThan(0)
    expect(lock.child).toBeGreaterThan(0)
    expect(lock.folder).toBe(project)
    expect(lock.projectRun).toBe(true)
    const lockFile = readFileSync(lockPath, 'utf8')
    const lockStart = laneLockStartedAt(lockFile)
    expect(lockStart).not.toBe('')
    expect(laneLockLog(lockFile)).toMatch(/^fake-project-\d{8}-\d{6}\.log$/)
    expect(processAlive(grandchildPid)).toBe(true)

    const stopped = await runLane(['--stop', 'fake'], env)
    if (stopped.code !== 0) {
      console.log(`stop exited ${stopped.code}. stdout:\n${stopped.stdout}\nstderr:\n${stopped.stderr}`)
    }
    expect(stopped.code).toBe(0)
    expect(stopped.stdout).toContain(`stopped: ${lock.child} (the harness)`)
    expect(stopped.stdout).toContain('leftover: stopped')
    expect(existsSync(lockPath)).toBe(false)
    expect(await waitUntil(() => !processAlive(lock.pid), 5000), `the run ${lock.pid} is still alive`).toBe(true)
    expect(await waitUntil(() => !processAlive(grandchildPid), 5000), `the grandchild ${grandchildPid} is still alive`).toBe(true)
    const finished = await run
    expect(finished.code === null || Number.isInteger(finished.code)).toBe(true)
    expect(existsSync(mark)).toBe(false)
  }, 40000)

  it('the time limit kills the harness and the grandchild before it writes', async () => {
    const { project, runs, lane } = setup('mr-run-limit-')
    const mark = join(project, 'late.txt')
    const started = join(project, 'started.txt')
    writeFakeHarness(project, mark, started)
    const previous = process.env.MACHINEROOM_RUNS
    process.env.MACHINEROOM_RUNS = runs
    const lock = takeLaneLock(runs, 'fake', { worktree: project })
    try {
      const run = await startLane({
        options: { lane: 'fake', minutes: 0.02 },
        lane,
        lanes: { fake: lane },
        wanted: [],
        prompt: 'Do it.',
        logPath: join(runs, 'fake-limit.log'),
        usageFile: join(runs, 'fake-limit.usage.json'),
        name: 'fake-limit',
        project,
        task: 'Do it.',
        lockPath: lock,
      })
      expect(run.killed).toBe(true)
      const grandchildPid = readStartedPid(started)
      if (grandchildPid > 0) {
        expect(await waitUntil(() => !processAlive(grandchildPid), 5000), `the grandchild ${grandchildPid} is still alive`).toBe(true)
      } else {
        const harnessPid = readLaneLock(lock).child
        expect(await waitUntil(() => descendantProcesses(listProcesses(), { rootPid: harnessPid, ownPid: process.pid }).length === 0, 5000), 'the harness still has a child').toBe(true)
      }
      expect(existsSync(mark)).toBe(false)
      const record = JSON.parse(readFileSync(join(runs, 'runs.jsonl'), 'utf8').trim())
      expect(record.lane).toBe('fake')
      expect(record.killed).toBe(true)
      expect(record.startedAt).toBe(laneLockStartedAt(readFileSync(lock, 'utf8')))
    } finally {
      releaseLaneLock(lock)
      if (previous === undefined) delete process.env.MACHINEROOM_RUNS
      else process.env.MACHINEROOM_RUNS = previous
    }
  }, 40000)

  it.runIf(process.platform === 'win32')('stops a detached grandchild when the harness exits on its own', async () => {
    const { project, runs, env } = setup('mr-run-final-')
    const mark = join(project, 'late.txt')
    const started = join(project, 'started.txt')
    const late = join(project, 'late.cjs')
    writeFileSync(late, [
      "const { writeFileSync } = require('node:fs')",
      `writeFileSync(${JSON.stringify(started)}, String(process.pid))`,
      `setTimeout(() => { try { writeFileSync(${JSON.stringify(mark)}, 'late') } catch {} }, ${HARNESS_LATE_WRITE_MS})`,
      '',
    ].join('\n'))
    writeFileSync(join(project, 'run'), [
      "const { spawn } = require('node:child_process')",
      "const { existsSync } = require('node:fs')",
      `spawn(process.execPath, [${JSON.stringify(late)}, ${JSON.stringify(project)}], { detached: true, stdio: 'ignore', windowsHide: true }).unref()`,
      `const wait = setInterval(() => { if (!existsSync(${JSON.stringify(started)})) return; clearInterval(wait); console.log('{"type":"step_finish","part":{"cost":0}}'); process.exit(0) }, 50)`,
      '',
    ].join('\n'))
    const run = await runLane(['fake', '--project', project, '--task', 'Do it.'], { ...env, MACHINEROOM_SAMPLE_MS: '0' })
    const grandchildPid = readStartedPid(started)
    cleanups.push(() => {
      try {
        process.kill(grandchildPid)
      } catch {}
    })
    expect(run.code).toBe(0)
    expect(grandchildPid).toBeGreaterThan(0)
    expect(await waitUntil(() => !processAlive(grandchildPid), 5000), `the grandchild ${grandchildPid} is still alive`).toBe(true)
    expect(existsSync(join(runs, 'fake.lock'))).toBe(false)
    expect(existsSync(mark)).toBe(false)
  }, 40000)

  it('starts the sampler with the child, saves what it reads and stops it when the run ends', async () => {
    const { project, runs, lane } = setup('mr-run-sampler-')
    writeFileSync(join(project, 'run'), "setTimeout(() => { console.log('{\"type\":\"step_finish\",\"part\":{\"cost\":0}}') }, 2500)\n")
    const stop = vi.fn()
    let sample = null
    vi.mocked(sampleProcesses).mockImplementationOnce((onSample) => {
      sample = onSample
      return stop
    })
    const previous = process.env.MACHINEROOM_RUNS
    process.env.MACHINEROOM_RUNS = runs
    const lock = takeLaneLock(runs, 'fake', { worktree: project })
    try {
      const running = startLane({
        options: { lane: 'fake', minutes: 1 },
        lane, lanes: { fake: lane }, wanted: [], prompt: 'Do it.',
        logPath: join(runs, 'fake-sampler.log'), usageFile: join(runs, 'fake-sampler.usage.json'), name: 'fake-sampler',
        project, task: 'Do it.', lockPath: lock,
      })
      expect(await waitUntil(() => sample !== null && Number.isInteger(readLaneLock(lock).child), 10000), 'the sampler was not started with a child').toBe(true)
      expect(stop).not.toHaveBeenCalled()
      const childPid = readLaneLock(lock).child
      sample([
        { pid: childPid, ppid: process.pid, command: '', created: 1234 },
        { pid: 424242, ppid: childPid, command: '', created: 5678 },
      ])
      const saved = JSON.parse(readFileSync(`${lock}.processes`, 'utf8'))
      expect(saved.recorded).toEqual([[childPid, 1234], [424242, 5678]])
      await running
      expect(stop).toHaveBeenCalledTimes(1)
    } finally {
      releaseLaneLock(lock)
      if (previous === undefined) delete process.env.MACHINEROOM_RUNS
      else process.env.MACHINEROOM_RUNS = previous
    }
  }, 40000)

  it('refuses a new run while the lock names a live harness child', async () => {
    const { project, runs, env } = setup('mr-run-child-')
    writeFileSync(join(runs, 'fake.lock'), laneLockText({ pid: DEAD_PID, child: process.pid, folder: project }))
    const result = await runLane(['fake', '--project', project, '--task', 'Do it.'], env)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`The fake lane still has harness process ${process.pid}; stop it with npm run run-lane -- --stop fake.`)
    expect(result.stdout).not.toContain('exit code:')
  }, 30000)

  it('refuses a new run while a process still names the worktree the lock recorded', async () => {
    const { project, runs, env } = setup('mr-run-leftover-')
    writeFileSync(join(runs, 'fake.lock'), laneLockText({ pid: DEAD_PID, folder: project }))
    const began = join(project, 'leftover-started.txt')
    const leftoverScript = `require('node:fs').writeFileSync(${JSON.stringify(began)}, String(process.pid)); setTimeout(() => {}, 60000)`
    // An orphan, as a real leftover is: its parent exits, so it is not a live sibling of the runner.
    const parentScript = `const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(leftoverScript)}, ${JSON.stringify(project)}], { detached: true, stdio: 'ignore', windowsHide: true }); c.unref()`
    const parent = spawn(process.execPath, ['-e', parentScript], { stdio: 'ignore', windowsHide: true })
    await new Promise((done) => parent.on('close', done))
    await waitUntil(() => existsSync(began))
    const leftover = { pid: Number(readFileSync(began, 'utf8')) }
    cleanups.push(() => { try { process.kill(leftover.pid) } catch {} })
    const leftoverReady = await waitUntil(() => leftoverProcesses(listProcesses(), { worktree: project, ownPid: process.pid }).some((item) => item.pid === leftover.pid))
    expect(leftoverReady, 'the leftover process was not in the process list').toBe(true)
    const result = await runLane(['fake', '--project', project, '--task', 'Do it.'], env)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`The fake lane still has leftover process ${leftover.pid} (${maskProfilePaths(process.execPath)}); check and close it before starting the lane.`)
    expect(result.stdout).not.toContain('exit code:')
  }, 30000)

  it('does not take a process that names a project run without its own worktree', async () => {
    const { project, runs, env } = setup('mr-run-editor-')
    writeFileSync(join(runs, 'fake.lock'), laneLockText({ pid: DEAD_PID }))
    const began = join(project, 'editor-started.txt')
    const editorScript = `require('node:fs').writeFileSync(${JSON.stringify(began)}, String(process.pid)); setTimeout(() => {}, 60000)`
    const editor = spawn(process.execPath, ['-e', editorScript, project], {
      stdio: 'ignore',
      windowsHide: true,
    })
    cleanups.push(() => killTree(editor))
    const editorReady = await waitUntil(() => existsSync(began) && leftoverProcesses(listProcesses(), { worktree: project, ownPid: process.pid }).some((item) => item.pid === editor.pid))
    expect(editorReady, 'the editor process was not in the process list').toBe(true)
    const result = await runLane(['fake', '--project', project, '--task', 'Do it.'], env)
    expect(result.stderr).not.toContain('leftover process')
    expect(result.stdout).not.toContain(`leftover: stopped ${editor.pid}`)
    expect(editor.exitCode).toBe(null)
  }, 30000)

  it('finishes with exit code 0 when the harness exits but a child holds stdout', async () => {
    const { project, runs, env } = setup('mr-run-stdout-')
    const mark = join(project, 'late.txt')
    const started = join(project, 'started.txt')
    writeFakeHarnessHoldingStdout(project, mark, started, { holdMs: 8000 })
    const run = await runLane(['fake', '--project', project, '--task', 'Do it.'], {
      ...env,
      MACHINEROOM_CLOSE_TIMEOUT_MS: '400',
    })
    expect(run.code).toBe(0)
    expect(run.stdout).toContain('exit code: 0 (leftovers were stopped)')
    expect(existsSync(join(runs, 'fake.lock'))).toBe(false)
    const record = JSON.parse(readFileSync(join(runs, 'runs.jsonl'), 'utf8').trim())
    expect(record.lane).toBe('fake')
    expect(record.exitCode).toBe(0)
    expect(record.killed).toBe(false)
    expect(record.note).toBe('leftovers were stopped')
    // Linux gives an orphan to init, so its parent chain no longer reaches the harness.
    if (process.platform === 'win32') expect(record.stoppedLeftovers).toBeGreaterThan(0)
    const grandchildPid = readStartedPid(started)
    if (grandchildPid > 0 && process.platform === 'win32') {
      expect(await waitUntil(() => !processAlive(grandchildPid), 5000), `the grandchild ${grandchildPid} is still alive`).toBe(true)
    } else if (grandchildPid > 0) {
      try {
        process.kill(grandchildPid)
      } catch {}
    }
    expect(existsSync(mark)).toBe(false)
  }, 30000)

  it('finishes with exit code 0 when the harness hangs after printing its result line', async () => {
    const { project, runs, env } = setup('mr-run-hang-')
    const started = join(project, 'started.txt')
    writeFakeHangingResultHarness(project, started, { holdMs: 8000 })
    const run = runLane(['fake', '--project', project, '--task', 'Do it.'], {
      ...env,
      MACHINEROOM_CLOSE_TIMEOUT_MS: '400',
    })
    const aliveBeforeStop = await waitUntil(() => {
      const pid = readStartedPid(started)
      return pid > 0 && processAlive(pid)
    }, 5000)
    expect(aliveBeforeStop, 'the harness grandchild was not alive before the stop').toBe(true)
    const grandchildPid = readStartedPid(started)
    const result = await run
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('exit code: 0 (leftovers were stopped)')
    expect(existsSync(join(runs, 'fake.lock'))).toBe(false)
    const record = JSON.parse(readFileSync(join(runs, 'runs.jsonl'), 'utf8').trim())
    expect(record.lane).toBe('fake')
    expect(record.exitCode).toBe(0)
    expect(record.killed).toBe(false)
    expect(record.note).toBe('leftovers were stopped')
    if (process.platform === 'win32') expect(record.stoppedLeftovers).toBeGreaterThan(0)
    if (process.platform === 'win32') expect(await waitUntil(() => !processAlive(grandchildPid), 5000), `the grandchild ${grandchildPid} is still alive`).toBe(true)
    else
      try {
        process.kill(grandchildPid)
      } catch {}
  }, 30000)

  it('refuses a stop that names an older start time and leaves the newer run alive', async () => {
    const { worktree, runs, env } = setup('mr-run-older-')
    const live = startIdleProcess()
    expect(await waitUntil(() => processAlive(live.pid), 5000), 'the run did not start').toBe(true)
    const current = new Date().toISOString()
    const older = new Date(Date.now() - 60000).toISOString()
    writeFileSync(join(runs, 'fake.lock'), laneLockText({ pid: live.pid, folder: worktree, startedAt: current }))

    const refused = await runLane(['--stop', 'fake', '--started-at', older], env)
    expect(refused.code).toBe(1)
    expect(refused.stdout).toContain('The fake lane is running a different run now, so nothing was stopped.')
    expect(processAlive(live.pid)).toBe(true)
    expect(existsSync(join(runs, 'fake.lock'))).toBe(true)
  }, 30000)

  it('stops the run a stop names by its start time', async () => {
    const { worktree, runs, env } = setup('mr-run-current-')
    const live = startIdleProcess()
    expect(await waitUntil(() => processAlive(live.pid), 5000), 'the run did not start').toBe(true)
    const current = new Date().toISOString()
    writeFileSync(join(runs, 'fake.lock'), laneLockText({ pid: live.pid, folder: worktree, startedAt: current }))

    const stopped = await runLane(['--stop', 'fake', '--started-at', current], env)
    if (stopped.code !== 0) {
      console.log(`stop exited ${stopped.code}. stdout:\n${stopped.stdout}\nstderr:\n${stopped.stderr}`)
    }
    expect(stopped.code).toBe(0)
    expect(await waitUntil(() => !processAlive(live.pid), 5000), `the run ${live.pid} is still alive`).toBe(true)
    expect(existsSync(join(runs, 'fake.lock'))).toBe(false)
  }, 30000)
})

describe('isResultLine helper', () => {
  it('detects AGY result event', () => {
    expect(isResultLine('{"event":"result","result":{"status":"SUCCESS"}}')).toBe(true)
  })

  it('detects Claude and MachineRoom result type', () => {
    expect(isResultLine('{"type":"result","result":"done"}')).toBe(true)
  })

  it('ignores subagent result lines with parent_tool_use_id', () => {
    expect(isResultLine('{"type":"result","result":"sub","parent_tool_use_id":"123"}')).toBe(false)
  })

  it('ignores non-result and non-json lines', () => {
    expect(isResultLine('{"type":"text","part":{"text":"hello"}}')).toBe(false)
    expect(isResultLine('plain text')).toBe(false)
    expect(isResultLine('')).toBe(false)
  })
})

describe('stopLane creation time rules', () => {
  function withEnv(env, fn) {
    const prior = { ...process.env }
    Object.assign(process.env, env)
    try {
      return fn()
    } finally {
      for (const key of Object.keys(env)) {
        if (prior[key] === undefined) delete process.env[key]
        else process.env[key] = prior[key]
      }
    }
  }

  function fakeAlive(processes, killed = []) {
    return (pid) => {
      if (killed.includes(pid)) return false
      const rows = typeof processes === 'function' ? processes() : processes
      return rows.some((item) => item.pid === pid)
    }
  }

  it('stops a recorded tree and leaves an unrecorded process naming the worktree alive without a lock', async () => {
    const { runs, env } = setup('mr-stop-orphan-')
    const state = join(runs, 'fake.lock.processes')
    writeFileSync(state, JSON.stringify({ log: 'prior.log', worktree: 'C:/lane', recorded: [[300, 9600], [301, 9605]] }))
    const owner = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', 'C:/lane'], { stdio: 'ignore', windowsHide: true })
    await new Promise((done, reject) => { owner.once('spawn', done); owner.once('error', reject) })
    const processes = [
      { pid: 300, ppid: 1, created: 9600, command: 'bash /tmp/worker.sh' },
      { pid: 301, ppid: 1, created: 9705, command: 'node C:/lane/worker.js' },
      { pid: 302, ppid: 300, created: 9800 },
      { pid: 303, ppid: 301, created: 9805 },
      { pid: owner.pid, ppid: process.pid, created: 9900, command: 'node C:/lane' },
    ]
    const killed = []
    const lines = []
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      const code = withEnv(env, () => stopLane('fake', {
        platform: 'win32',
        list: () => processes,
        kill: ({ pid }) => {
          killed.push(pid)
          if (pid === owner.pid) return owner.kill()
          return true
        },
      }))
      expect(code).toBe(0)
      expect(killed).toEqual([300, 302])
      expect(processAlive(owner.pid)).toBe(true)
      expect(lines).toContain('Stopped 2 leftover processes for the fake lane. Matched no names.')
      expect(existsSync(state)).toBe(false)
    } finally {
      console.log = log
      owner.kill()
    }
  })

  it('stops a process created no later than the lock file last change plus 2 seconds', () => {
    const { runs, env } = setup('mr-stop-rules-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200 }))
    const lockMtime = 10000
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 11500 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: lockMtime }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100])
      expect(lines).toContain('stopped: 200 (the harness)')
      expect(lines).toContain('stopped: 100 (the run)')
    } finally {
      console.log = log
    }
  })

  it('prints stale when created after the lock file last change plus 2 seconds', () => {
    const { runs, env } = setup('mr-stop-stale-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200 }))
    const lockMtime = 10000
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 12500 },
      { pid: 200, ppid: 100, created: 13000 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: lockMtime }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([])
      expect(lines).toContain('stale: 200 was not this run')
      expect(lines).toContain('stale: 100 was not this run')
    } finally {
      console.log = log
    }
  })

  it('treats a process missing from the list as gone', () => {
    const { runs, env } = setup('mr-stop-missing-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200 }))
    const lockMtime = 10000
    const killed = []
    const lines = []
    const processes = [{ pid: 999, ppid: 1, created: 5000 }]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: lockMtime }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([])
      expect(lines).not.toContain('stale: 200 was not this run')
      expect(lines).not.toContain('stale: 100 was not this run')
    } finally {
      console.log = log
    }
  })

  it('keeps the lock when a non-empty snapshot misses the live run', async () => {
    const { worktree, runs, env } = setup('mr-stop-unseen-')
    const run = startIdleProcess()
    const harness = startIdleProcess()
    expect(await waitUntil(() => processAlive(run.pid) && processAlive(harness.pid), 5000), 'the run did not start').toBe(true)
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: run.pid, child: harness.pid, folder: worktree }))
    const killed = []
    const lines = []
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => [{ pid: 999, ppid: 1, created: 5000 }],
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
        })
        expect(code).toBe(1)
      })
      expect(killed).toEqual([])
      expect(processAlive(run.pid)).toBe(true)
      expect(processAlive(harness.pid)).toBe(true)
      expect(lines).toContain('could not see the fake run in the process list, so the lock stays')
      expect(existsSync(lockPath)).toBe(true)
      expect(readFileSync(lockPath, 'utf8')).toContain(`"pid":${run.pid}`)
    } finally {
      console.log = log
    }
  }, 30000)

  it('keeps what the code does when a row has no created', () => {
    const { runs, env } = setup('mr-stop-nocreated-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200 }))
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1 },
      { pid: 200, ppid: 100 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100])
      expect(lines).toContain('stopped: 200 (the harness)')
      expect(lines).toContain('stopped: 100 (the run)')
    } finally {
      console.log = log
    }
  })

  it('keeps what the code does when the process list fails', () => {
    const { runs, env } = setup('mr-stop-fail-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200 }))
    const killed = []
    const lines = []
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => [],
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive([{ pid: 100 }, { pid: 200 }], killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100])
      expect(lines).toContain('stopped: 200 (the harness)')
      expect(lines).toContain('stopped: 100 (the run)')
    } finally {
      console.log = log
    }
  })

  it('stops nothing by worktree and says so when the process list is missing', () => {
    const { runs, env } = setup('mr-stop-no-snapshot-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, folder: 'C:\\fake\\worktree' }))
    const killed = []
    const lines = []
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => [],
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive([{ pid: 100 }, { pid: 200 }], killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100])
      expect(lines).toContain('leftover: no process snapshot, so nothing was stopped by worktree')
      expect(existsSync(lockPath)).toBe(false)
    } finally {
      console.log = log
    }
  })

  it('keeps what the code does away from Windows', () => {
    const { runs, env } = setup('mr-stop-linux-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200 }))
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1 },
      { pid: 200, ppid: 100 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'linux',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100])
      expect(lines).toContain('stopped: 200 (the harness)')
      expect(lines).toContain('stopped: 100 (the run)')
    } finally {
      console.log = log
    }
  })

  it('passes injected list and kill down to stopDescendants and stopLeftovers', () => {
    const { runs, env } = setup('mr-stop-descendants-')
    const lockPath = join(runs, 'fake.lock')
    const worktreePath = 'C:\\fake\\worktree'
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, folder: worktreePath }))
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
      { pid: 300, ppid: 200, created: 9600 },
      { pid: 400, ppid: 1, created: 9700, command: 'node C:\\fake\\worktree\\worker.js' },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100, 300, 400])
      expect(lines).toContain('stopped: 200 (the harness)')
      expect(lines).toContain('stopped: 100 (the run)')
      expect(lines).toContain('leftover: stopped 300')
      expect(lines).toContain('leftover: stopped 400')
    } finally {
      console.log = log
    }
  })

  it('keeps the lock when a process could not be stopped', () => {
    const { runs, env } = setup('mr-stop-failed-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200 }))
    const lines = []
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => [
            { pid: 100, ppid: 1, created: 9000 },
            { pid: 200, ppid: 100, created: 9500 },
          ],
          kill: () => false,
          alive: () => true,
        })
        expect(code).toBe(1)
      })
      expect(readFileSync(lockPath, 'utf8')).toContain('"pid":100')
      expect(lines).toContain('could not stop: 200 (the harness)')
      expect(lines).toContain('kept the fake lock: 2 processes could not be stopped, so the lane stays busy')
    } finally {
      console.log = log
    }
  })

  it('reports an ended run when the harness and runner exit before either kill lands', () => {
    const { runs, env } = setup('mr-stop-gone-')
    const lockPath = join(runs, 'fake.lock')
    const worktreePath = 'C:\\fake\\worktree'
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, folder: worktreePath, log: 'run.log' }))
    const killed = []
    const lines = []
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          report: true,
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => [
            { pid: 100, ppid: 1, created: 9000 },
            { pid: 200, ppid: 100, created: 9500 },
            { pid: 300, ppid: 200, created: 9600 },
            { pid: 400, ppid: 1, created: 9700, command: 'node C:\\fake\\worktree\\worker.js' },
          ],
          kill: ({ pid }) => {
            killed.push(pid)
            if (pid === 200) rmSync(lockPath, { force: true })
            return false
          },
          alive: () => false,
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100, 300, 400])
      expect(lines).toContain('already ended: 200 (the harness)')
      expect(lines).toContain('already ended: 100 (the run)')
      expect(lines).toContain('Nothing was running for the fake lane.')
      expect(lines.filter((line) => line.startsWith('lane stop result: '))).toEqual(['lane stop result: {"ended":true}'])
      expect(lines).toContain('leftover: stopped 300')
      expect(lines).toContain('leftover: stopped 400')
      expect(existsSync(lockPath)).toBe(false)
    } finally {
      console.log = log
    }
  })

  it('still reports the killed attempt when the same runner takes a newer lock after the harness kill', () => {
    const { runs, env } = setup('mr-stop-same-runner-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, log: 'first.log' }))
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv({ ...env, MACHINEROOM_STOP_REPORT: '' }, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          report: true,
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            if (pid === 200) writeFileSync(lockPath, laneLockText({ pid: 100, child: 400, log: 'second.log' }))
            return true
          },
          alive: fakeAlive(processes),
        })
        expect(code).toBe(0)
      })
      const attempt = lines.find((line) => line.startsWith('lane stop result: {"log"'))
      expect(attempt).toContain('first.log')
      expect(lines).toContain('kept the fake lock: a newer run took it while the stop ran')
    } finally {
      console.log = log
    }
  })

  it('keeps a newer lock that a run took while the stop ran', () => {
    const { runs, env } = setup('mr-stop-newer-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200 }))
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: () => {
            writeFileSync(lockPath, laneLockText({ pid: 300, child: 400 }))
            return true
          },
          alive: fakeAlive(processes),
        })
        expect(code).toBe(0)
      })
      expect(readFileSync(lockPath, 'utf8')).toContain('"pid":300')
      expect(lines).toContain('kept the fake lock: a newer run took it while the stop ran')
    } finally {
      console.log = log
    }
  })

  it.each([['with', '2026-12-06T08:00:00.000Z'], ['without', '']])('treats a lock deleted during the process list as an ended run %s a start time', (_label, startedAt) => {
    const { runs, env } = setup('mr-stop-deleted-lock-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, startedAt: '2026-12-06T08:00:00.000Z', log: 'run.log' }))
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv({ ...env, MACHINEROOM_STOP_REPORT: '' }, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          startedAt,
          report: true,
          stat: () => ({ mtimeMs: 10000 }),
          list: () => {
            rmSync(lockPath, { force: true })
            return processes
          },
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([])
      expect(lines).toContain('Nothing was running for the fake lane.')
      expect(lines).toContain('lane stop result: null')
      expect(lines.join('\n')).not.toMatch(/different run|newer run took it/)
    } finally {
      console.log = log
    }
  })

  it('leaves the runner alone when its readiness retry writes a new lock while the stop runs', () => {
    const { runs, env } = setup('mr-stop-retry-lock-')
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, log: 'first.log' }))
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            if (pid === 200) writeFileSync(lockPath, laneLockText({ pid: 100, child: 500, log: 'retry.log' }))
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200])
      expect(lines).toContain('kept the fake lock: a newer run took it while the stop ran')
      expect(readFileSync(lockPath, 'utf8')).toContain('retry.log')
    } finally {
      console.log = log
    }
  })

  it('leaves a process in the worktree alone when a newer run takes the lock before the leftover search', () => {
    const { runs, env } = setup('mr-stop-newer-leftover-')
    const lockPath = join(runs, 'fake.lock')
    const worktreePath = 'C:\\fake\\worktree'
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, folder: worktreePath }))
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
      { pid: 400, ppid: 1, created: 9900, command: 'node C:\\fake\\worktree\\worker.js' },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            if (pid === 200) writeFileSync(lockPath, laneLockText({ pid: 300, child: 400, folder: worktreePath }))
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100])
      expect(lines).not.toContain('leftover: stopped 400')
      expect(lines).toContain('kept the fake lock: a newer run took it while the stop ran')
      expect(readFileSync(lockPath, 'utf8')).toContain('"pid":300')
    } finally {
      console.log = log
    }
  })

  it('leaves a newer run alive and keeps its lock when it appears inside the leftover list', () => {
    const { runs, env } = setup('mr-stop-snapshot-race-')
    const lockPath = join(runs, 'fake.lock')
    const worktreePath = 'C:\\fake\\worktree'
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, folder: worktreePath }))
    const killed = []
    const lines = []
    const firstList = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
      { pid: 500, ppid: 1, created: 9700, command: 'node C:\\fake\\worktree\\worker.js' },
    ]
    const secondList = [
      { pid: 300, ppid: 1, created: 9900, command: 'node C:\\fake\\worktree\\runner.mjs' },
      { pid: 400, ppid: 300, created: 9950, command: 'node C:\\fake\\worktree\\harness.mjs' },
      { pid: 500, ppid: 1, created: 9700, command: 'node C:\\fake\\worktree\\worker.js' },
    ]
    let listCalls = 0
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => {
            listCalls += 1
            if (listCalls === 1) return firstList
            writeFileSync(lockPath, laneLockText({ pid: 300, child: 400, folder: worktreePath }))
            return secondList
          },
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive(() => (listCalls <= 1 ? firstList : secondList), killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100, 500])
      expect(killed).not.toContain(400)
      expect(listCalls).toBe(2)
      expect(lines).toContain('leftover: stopped 500')
      expect(lines).toContain('kept the fake lock: a newer run took it while the stop ran')
      expect(readFileSync(lockPath, 'utf8')).toContain('"pid":300')
    } finally {
      console.log = log
    }
  })

  it('stops a project run by its descendants and leaves a process that only names the project', () => {
    const { runs, env } = setup('mr-stop-project-')
    const lockPath = join(runs, 'fake.lock')
    const projectPath = 'C:\\fake\\project'
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, folder: projectPath, projectRun: true }))
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
      { pid: 300, ppid: 200, created: 9600 },
      { pid: 400, ppid: 1, created: 9700, command: 'code C:\\fake\\project' },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      expect(killed).toEqual([200, 100, 300])
      expect(lines).not.toContain('leftover: stopped 400')
    } finally {
      console.log = log
    }
  })

  function runStopWithLists({ prefix, lockFields, lists, aliveAfterListFailure }) {
    const { runs, env } = setup(prefix)
    const lockPath = join(runs, 'fake.lock')
    writeFileSync(lockPath, laneLockText(lockFields))
    const killed = []
    const lines = []
    let listCalls = 0
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      const code = withEnv(env, () =>
        stopLane('fake', {
          platform: 'win32',
          report: true,
          stat: () => ({ mtimeMs: 10000 }),
          list: () => {
            const index = Math.min(listCalls, lists.length - 1)
            listCalls += 1
            return lists[index]
          },
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: aliveAfterListFailure ?? fakeAlive(() => lists[Math.min(Math.max(listCalls - 1, 0), lists.length - 1)], killed),
        }),
      )
      return { code, killed, lines, listCalls, lockPath }
    } finally {
      console.log = log
    }
  }

  it('reports the first kill before a failed second list leaves a descendant unverified', () => {
    const startedAt = '2026-12-06T08:00:00.000Z'
    const { code, killed, lines, listCalls, lockPath } = runStopWithLists({
      prefix: 'mr-stop-failed-list-',
      lockFields: { pid: 100, child: 200, log: 'run.log', startedAt },
      lists: [
        [
          { pid: 100, ppid: 1, created: 9000 },
          { pid: 200, ppid: 100, created: 9500 },
          { pid: 300, ppid: 200, created: 9600 },
        ],
        [],
      ],
      aliveAfterListFailure: (pid) => pid === 300,
    })
    expect(code).toBe(1)
    expect(killed).toEqual([200, 100])
    expect(listCalls).toBe(2)
    expect(lines).toEqual([
      `lane stop result: ${JSON.stringify({ log: 'run.log', startedAt })}`,
      'stopped: 200 (the harness)',
      'stopped: 100 (the run)',
      'leftover: could not verify 300',
      'kept the fake lock: 1 process could not be stopped, so the lane stays busy',
    ])
    expect(existsSync(lockPath)).toBe(true)
  })

  it('prints no stop report and exits 1 when the harness kill works and the runner kill fails', () => {
    const { runs, env } = setup('mr-stop-runner-kill-fail-')
    const lockPath = join(runs, 'fake.lock')
    const startedAt = '2026-12-06T08:00:00.000Z'
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, log: 'run.log', startedAt }))
    const killed = []
    const lines = []
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          report: true,
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            return pid === 200
          },
          alive: (pid) => pid === 100,
        })
        expect(code).toBe(1)
      })
      expect(killed).toEqual([200, 100])
      expect(lines.filter((line) => line.startsWith('lane stop result: '))).toEqual([])
      expect(lines).toContain('stopped: 200 (the harness)')
      expect(lines).toContain('could not stop: 100 (the run)')
      expect(existsSync(lockPath)).toBe(true)
    } finally {
      console.log = log
    }
  })

  it('prints no stop report and exits 1 when the harness kill works and the runner is unseen', () => {
    const { runs, env } = setup('mr-stop-runner-unseen-')
    const lockPath = join(runs, 'fake.lock')
    const startedAt = '2026-12-06T08:00:00.000Z'
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, log: 'run.log', startedAt }))
    const killed = []
    const lines = []
    const processes = [
      { pid: 200, ppid: 100, created: 9500 },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          report: true,
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            killed.push(pid)
            return true
          },
          alive: (pid) => pid === 100,
        })
        expect(code).toBe(1)
      })
      expect(killed).toEqual([200])
      expect(lines.filter((line) => line.startsWith('lane stop result: '))).toEqual([])
      expect(lines).toContain('stopped: 200 (the harness)')
      expect(lines).toContain('could not see the fake run in the process list, so the lock stays')
      expect(existsSync(lockPath)).toBe(true)
    } finally {
      console.log = log
    }
  })

  it('prints the stop report once after both kills work and before any leftover output', () => {
    const { runs, env } = setup('mr-stop-report-after-both-')
    const lockPath = join(runs, 'fake.lock')
    const startedAt = '2026-12-06T08:00:00.000Z'
    writeFileSync(lockPath, laneLockText({ pid: 100, child: 200, log: 'run.log', startedAt, folder: 'C:\\fake\\worktree' }))
    const killed = []
    const lines = []
    let sawReportDuringRunnerKill = null
    const processes = [
      { pid: 100, ppid: 1, created: 9000 },
      { pid: 200, ppid: 100, created: 9500 },
      { pid: 300, ppid: 200, created: 9600 },
      { pid: 400, ppid: 1, created: 9700, command: 'node C:\\fake\\worktree\\worker.js' },
    ]
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      withEnv(env, () => {
        const code = stopLane('fake', {
          platform: 'win32',
          report: true,
          stat: () => ({ mtimeMs: 10000 }),
          list: () => processes,
          kill: ({ pid }) => {
            if (pid === 100) {
              sawReportDuringRunnerKill = lines.some((line) => line.startsWith('lane stop result: '))
            }
            killed.push(pid)
            return true
          },
          alive: fakeAlive(processes, killed),
        })
        expect(code).toBe(0)
      })
      const reportLine = `lane stop result: ${JSON.stringify({ log: 'run.log', startedAt })}`
      expect(killed).toEqual([200, 100, 300, 400])
      expect(sawReportDuringRunnerKill).toBe(false)
      expect(lines.filter((line) => line.startsWith('lane stop result: '))).toEqual([reportLine])
      const reportIndex = lines.indexOf(reportLine)
      const leftoverIndex = lines.findIndex((line) => line.startsWith('leftover:'))
      expect(reportIndex).toBeGreaterThanOrEqual(0)
      expect(leftoverIndex).toBeGreaterThan(reportIndex)
    } finally {
      console.log = log
    }
  })

  it('does not kill a descendant whose pid is reused by a newer process and removes the lock', () => {
    const { code, killed, lines, listCalls, lockPath } = runStopWithLists({
      prefix: 'mr-stop-reused-desc-',
      lockFields: { pid: 100, child: 200 },
      lists: [
        [
          { pid: 100, ppid: 1, created: 9000 },
          { pid: 200, ppid: 100, created: 9500 },
          { pid: 300, ppid: 200, created: 9600 },
        ],
        [
          { pid: 300, ppid: 1, created: 9900 },
        ],
      ],
    })
    expect(code).toBe(0)
    expect(killed).toEqual([200, 100])
    expect(lines).toContain('stale: 300 was not this run')
    expect(existsSync(lockPath)).toBe(false)
    expect(listCalls).toBe(2)
  })

  it('kills a descendant that is still the same process', () => {
    const { code, killed, lines, listCalls, lockPath } = runStopWithLists({
      prefix: 'mr-stop-same-desc-',
      lockFields: { pid: 100, child: 200 },
      lists: [
        [
          { pid: 100, ppid: 1, created: 9000 },
          { pid: 200, ppid: 100, created: 9500 },
          { pid: 300, ppid: 200, created: 9600 },
        ],
        [
          { pid: 300, ppid: 200, created: 9600 },
        ],
      ],
    })
    expect(code).toBe(0)
    expect(killed).toEqual([200, 100, 300])
    expect(lines).toContain('leftover: stopped 300')
    expect(existsSync(lockPath)).toBe(false)
    expect(listCalls).toBe(2)
  })

  it('checks multiple descendants from one list read and skips gone and reused pids', () => {
    const { code, killed, lines, listCalls, lockPath } = runStopWithLists({
      prefix: 'mr-stop-multi-desc-',
      lockFields: { pid: 100, child: 200, folder: 'C:\\fake\\worktree' },
      lists: [
        [
          { pid: 100, ppid: 1, created: 9000 },
          { pid: 200, ppid: 100, created: 9500 },
          { pid: 300, ppid: 200, created: 9600 },
          { pid: 301, ppid: 200, created: 9601 },
          { pid: 302, ppid: 200, created: 9602 },
        ],
        [
          { pid: 301, ppid: 1, created: 9901 },
          { pid: 302, ppid: 200, created: 9602 },
          { pid: 999, ppid: 1, created: 5000 },
        ],
        [
          { pid: 999, ppid: 1, created: 5000 },
        ],
      ],
    })
    expect(code).toBe(0)
    expect(killed).toEqual([200, 100, 302])
    expect(lines).toContain('leftover: stopped 300')
    expect(lines).toContain('stale: 301 was not this run')
    expect(lines).toContain('leftover: stopped 302')
    expect(existsSync(lockPath)).toBe(false)
    expect(listCalls).toBe(2)
  })

  it('takes leftover targets from the snapshot and skips a reused pid', () => {
    const { code, killed, lines, listCalls, lockPath } = runStopWithLists({
      prefix: 'mr-stop-snapshot-leftover-',
      lockFields: { pid: 100, child: 200, folder: 'C:\\fake\\worktree' },
      lists: [
        [
          { pid: 100, ppid: 1, created: 9000 },
          { pid: 200, ppid: 100, created: 9500 },
          { pid: 300, ppid: 200, created: 9600 },
          { pid: 400, ppid: 1, created: 9700, command: 'node C:\\fake\\worktree\\worker.js' },
          { pid: 500, ppid: 1, created: 9800, command: 'node C:\\fake\\worktree\\helper.js' },
        ],
        [
          { pid: 300, ppid: 1, created: 9900 },
          { pid: 400, ppid: 1, created: 9700, command: 'node C:\\fake\\worktree\\worker.js' },
          { pid: 500, ppid: 1, created: 9950, command: 'node C:\\fake\\worktree\\helper.js' },
          { pid: 600, ppid: 1, created: 9960, command: 'node C:\\fake\\worktree\\new.js' },
        ],
      ],
    })
    expect(code).toBe(0)
    expect(killed).toEqual([200, 100, 400])
    expect(lines).toContain('stale: 300 was not this run')
    expect(lines).toContain('leftover: stopped 400')
    expect(lines).toContain('stale: 500 was not this run')
    expect(lines).not.toContain('leftover: stopped 600')
    expect(existsSync(lockPath)).toBe(false)
    expect(listCalls).toBe(2)
  })
})

describe('stopLeftovers counts only what it stopped', () => {
  function captureLines(fn) {
    const lines = []
    const log = console.log
    console.log = (msg) => lines.push(msg)
    try {
      return { result: fn(), lines }
    } finally {
      console.log = log
    }
  }

  it('limits the sweep by name to known creation times after the run began', () => {
    const command = 'node C:/lane/worker.js'
    const killed = []
    const { result } = captureLines(() => stopLeftovers({
      worktree: 'C:/lane',
      namedAfter: 2000,
      recorded: new Map([[402, 1000]]),
      processes: [
        { pid: 400, ppid: 1, created: 1999, command },
        { pid: 401, ppid: 1, created: 2000, command },
        { pid: 402, ppid: 1, created: 1000 },
        { pid: 403, ppid: 1, created: 2001, command },
        { pid: 404, ppid: 1, command },
      ],
      kill: ({ pid }) => {
        killed.push(pid)
        return true
      },
    }))
    expect(killed).toEqual([402, 403])
    expect(result.stopped).toBe(2)
  })

  it('prints a gone leftover as already ended and does not count it stopped', () => {
    const killed = []
    const { result, lines } = captureLines(() =>
      stopLeftovers({
        worktree: 'C:\\fake\\worktree',
        processes: [{ pid: 400, ppid: 1, created: 9700, command: 'node C:\\fake\\worktree\\worker.js' }],
        current: [{ pid: 999, ppid: 1, created: 5000 }],
        snapshotOnly: true,
        alive: () => false,
        kill: ({ pid }) => {
          killed.push(pid)
          return true
        },
      }),
    )
    expect(result.found).toBe(1)
    expect(result.stopped).toBe(0)
    expect(killed).toEqual([])
    expect(lines).toContain('leftover: 400 had already ended')
    expect(lines).not.toContain('leftover: stopped 400')
  })

  it('prints a reused pid as stale and does not count it stopped', () => {
    const killed = []
    const { result, lines } = captureLines(() =>
      stopLeftovers({
        worktree: 'C:\\fake\\worktree',
        processes: [{ pid: 500, ppid: 1, created: 9800, command: 'node C:\\fake\\worktree\\helper.js' }],
        current: [{ pid: 500, ppid: 1, created: 9950, command: 'node C:\\fake\\worktree\\helper.js' }],
        snapshotOnly: true,
        kill: ({ pid }) => {
          killed.push(pid)
          return true
        },
      }),
    )
    expect(result.found).toBe(1)
    expect(result.stopped).toBe(0)
    expect(killed).toEqual([])
    expect(lines).toContain('stale: 500 was not this run')
    expect(lines).not.toContain('leftover: stopped 500')
  })
})
