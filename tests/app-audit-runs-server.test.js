import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createBridge } from '../server/index.js'
import { laneTaskIssues } from '../server/lane-tasks.js'
import { createOrchestrator } from '../server/orchestrator.js'
import { createRunsApi } from '../server/runs.js'
import { ownerHeadersFor, ownerPairing } from './helpers/owner.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn()
  }
})

function tempDir(prefix = 'mr-audit-runs-') {
  const dir = makeTempDir(prefix)
  cleanups.push(() => removeTempDir(dir))
  return dir
}

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    shell: false,
    windowsHide: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function initRepo(dir, branch = 'trunk') {
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', branch])
  git(dir, ['config', 'user.email', 'test@example.invalid'])
  git(dir, ['config', 'user.name', 'Test'])
  git(dir, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(join(dir, 'base.txt'), 'base\n')
  git(dir, ['add', 'base.txt'])
  git(dir, ['commit', '-m', 'base'])
}

function writeLanes(dir, lanes) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'lanes.json')
  writeFileSync(file, JSON.stringify(lanes))
  return file
}

function makeRoomBriefs() {
  const room = tempDir('mr-audit-room-')
  initRepo(room, 'main')
  return join(room, 'docs', 'agents')
}

describe('app audit 1 server regressions', () => {
  it('answers a run with no log and a record note using the masked note', async () => {
    const project = tempDir('mr-audit-note-proj-')
    const runs = tempDir('mr-audit-note-runs-')
    const briefsDir = tempDir('mr-audit-note-briefs-')
    const user = userInfo().username
    const fakeKey = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz012345'].join('-')
    const homePath = `C:\\Users\\${user}\\secret\\project`
    const startedAt = '2026-12-22T16:50:55.896Z'
    const missingStartedAt = '2026-12-22T16:55:00.000Z'

    const lanesFile = writeLanes(briefsDir, { fake: { cli: { harness: 'opencode' } } })
    writeFileSync(
      join(runs, 'runs.jsonl'),
      [
        {
          lane: 'fake',
          project,
          startedAt,
          exitCode: 1,
          log: null,
          note: `Refused ${homePath} with ${fakeKey}`,
        },
        {
          lane: 'fake',
          project,
          startedAt: missingStartedAt,
          exitCode: 1,
          log: null,
        },
      ].map((entry) => JSON.stringify(entry)).join('\n') + '\n'
    )

    const bridge = createBridge({ projectRoot: project, runsFolder: runs, briefsDir, lanesFile, port: 0, env: {} })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()

    const withNote = await fetch(`${url}/api/control/runs/conversation?lane=fake&startedAt=${encodeURIComponent(startedAt)}`)
    expect(withNote.status).toBe(200)
    const body = await withNote.json()
    expect(body.running).toBe(false)
    expect(body.entries).toHaveLength(1)
    expect(body.entries[0].text).toContain('Refused')
    expect(body.entries[0].text).not.toContain(user)
    expect(body.entries[0].text).not.toContain(fakeKey)

    const withoutNote = await fetch(`${url}/api/control/runs/conversation?lane=fake&startedAt=${encodeURIComponent(missingStartedAt)}`)
    expect(withoutNote.status).toBe(404)
    expect(await withoutNote.json()).toEqual({ error: "The run's log is missing." })
  })

  it('describes the run that produced the branch head and skips later refused runs on the merge card', async () => {
    const project = tempDir('mr-audit-review-proj-')
    const runs = tempDir('mr-audit-review-runs-')
    const briefsDir = makeRoomBriefs()
    initRepo(project, 'trunk')
    const worktree = join(project, '.worktrees', 'opencode')
    git(project, ['worktree', 'add', '-b', 'machineroom/queue-1', worktree, 'HEAD'])
    writeFileSync(join(worktree, 'done.txt'), 'done\n')
    git(worktree, ['add', 'done.txt'])
    git(worktree, ['commit', '-m', 'Add done.txt'])
    const laneHead = git(worktree, ['rev-parse', 'HEAD']).trim()
    const goodLog = join(runs, 'opencode-project-20261222-160000.log')
    writeFileSync(goodLog, JSON.stringify({ type: 'text', part: { text: 'Finished the change.' } }) + '\n')

    const lanesFile = writeLanes(briefsDir, { opencode: { name: 'OpenCode', cli: { harness: 'opencode' } } })
    writeFileSync(
      join(runs, 'runs.jsonl'),
      [
        {
          lane: 'opencode',
          model: 'm1',
          project: worktree,
          branch: 'machineroom/queue-1',
          head: laneHead,
          commits: [`${laneHead.slice(0, 7)} Add done.txt`],
          startedAt: '2026-12-22T16:00:00.000Z',
          minutes: 0.9,
          exitCode: 0,
          costUsd: 0.01,
          log: goodLog,
        },
        {
          lane: 'opencode',
          model: 'm1',
          project: worktree,
          branch: 'machineroom/queue-1',
          head: laneHead,
          commits: [],
          startedAt: '2026-12-22T16:05:00.000Z',
          minutes: 0,
          exitCode: 1,
          costUsd: null,
          log: null,
          note: 'Refused unmerged branch.',
        },
      ].map((entry) => JSON.stringify(entry)).join('\n') + '\n'
    )

    const bridge = createBridge({ projectRoot: project, runsFolder: runs, briefsDir, lanesFile, port: 0, env: {} })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()

    const res = await fetch(`${url}/api/control/reviews`)
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.lanes, JSON.stringify(data)).toHaveLength(1)
    const row = data.lanes.find((entry) => entry.lane === 'opencode')
    expect(row.lastRun).toMatchObject({ minutes: 0.9, costUsd: 0.01, exitCode: 0 })
    expect(row.claims).toBe('Finished the change.')
    expect(row.runs).toHaveLength(1)
    expect(row.runTotals.costUsd).toBe(0.01)
  }, 40000)

  it('omits the later commit promise from wake text for failed or stopped queue runs', () => {
    const runs = tempDir('mr-audit-wake-runs-')
    const project = tempDir('mr-audit-wake-proj-')
    const orch = createOrchestrator({
      projectRoot: project,
      runsFolder: runs,
      lanes: {},
      bridgeUrl: () => 'http://127.0.0.1:0',
      spawn: () => { throw new Error('should not spawn') },
    })
    cleanups.push(() => orch.stop?.())

    const frame = {
      type: 'heartbeat.run.status',
      payload: { runId: 'run-fake-project-20261222-160000', agentId: 'agent-fake', status: 'failed' },
    }
    const base = {
      lane: 'fake',
      project,
      queue: 'machineroom/queue-1',
      queueIndex: 1,
      branch: 'machineroom/queue-1',
      commits: [],
      costUsd: 0.01,
      startedBy: 'orchestrator',
    }

    orch.onFrame(
      { ...frame, payload: { ...frame.payload, runId: 'run-fake-project-20261222-160000' } },
      { ...base, exitCode: 1, killed: true }
    )
    orch.onFrame(
      { ...frame, payload: { ...frame.payload, runId: 'run-fake-project-20261222-160100' } },
      { ...base, exitCode: 1, killed: false }
    )
    orch.onFrame(
      { ...frame, payload: { ...frame.payload, runId: 'run-fake-project-20261222-160200', status: 'succeeded' } },
      { ...base, exitCode: 0, killed: false }
    )

    const wakes = orch.answer().messages.filter((entry) => entry.text.includes('ended:'))
    expect(wakes).toHaveLength(3)
    expect(wakes[0].text).not.toContain('commits it on')
    expect(wakes[1].text).not.toContain('commits it on')
    expect(wakes[2].text).toContain('commits it on machineroom/queue-1')
  })

  it('counts a room merge on a non-MachineRoom project and leaves orchestrator turns out of outcomes', async () => {
    const project = tempDir('mr-audit-merge-proj-')
    const runs = tempDir('mr-audit-merge-runs-')
    const briefsDir = makeRoomBriefs()
    initRepo(project, 'trunk')
    const baseHead = git(project, ['rev-parse', 'HEAD']).trim()
    const worktree = join(project, '.worktrees', 'opencode')
    git(project, ['worktree', 'add', '-b', 'machineroom/queue-1', worktree, 'HEAD'])
    writeFileSync(join(worktree, 'feature.txt'), 'feature\n')
    git(worktree, ['add', 'feature.txt'])
    git(worktree, ['commit', '-m', 'Add feature'])
    const laneHead = git(worktree, ['rev-parse', 'HEAD']).trim()

    const lanesFile = writeLanes(briefsDir, { opencode: { name: 'OpenCode', cli: { harness: 'opencode' } } })
    writeFileSync(
      join(runs, 'runs.jsonl'),
      [
        {
          lane: 'opencode',
          model: 'm1',
          project: worktree,
          branch: 'machineroom/queue-1',
          head: laneHead,
          commits: [`${laneHead.slice(0, 7)} Add feature`],
          startedAt: '2026-12-22T16:00:00.000Z',
          minutes: 1,
          exitCode: 0,
          costUsd: 0.01,
        },
        {
          lane: 'orchestrator',
          model: 'model unknown',
          startedAt: '2026-12-22T16:01:00.000Z',
          exitCode: 1,
          log: 'orchestrator-chat-20261222-160100.log',
        },
        {
          lane: 'sub-team',
          model: 'model unknown',
          startedAt: '2026-12-22T16:02:00.000Z',
          exitCode: 1,
          log: 'sub-team-chat-20261222-160200.log',
        },
      ].map((entry) => JSON.stringify(entry)).join('\n') + '\n'
    )

    const bridge = createBridge({ ...ownerPairing, projectRoot: project, runsFolder: runs, briefsDir, lanesFile, port: 0, env: {} })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()
    const headers = await ownerHeadersFor(url)

    const mergeRes = await fetch(`${url}/api/control/reviews/opencode/merge`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ confirmed: true, head: laneHead, base: 'trunk', baseHead }),
    })
    expect(mergeRes.status, await mergeRes.clone().text()).toBe(200)

    const outcomesRes = await fetch(`${url}/api/control/runs/outcomes`)
    expect(outcomesRes.status).toBe(200)
    const { rows } = await outcomesRes.json()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      lane: 'opencode',
      model: 'm1',
      runs: 1,
      merged: 1,
      rejected: 0,
      pending: 0,
      costPerMerge: 0.01,
    })
  }, 40000)

  it('uses the task first line as identifier for project runs', () => {
    const issues = laneTaskIssues({
      openRuns: [{ name: 'fake-project-20261222-160000', lane: 'fake', startedAt: '2026-12-22T16:00:00.000Z', project: 'C:\\proj', task: 'Fix login bug\nMore details' }],
      records: [
        { lane: 'fake', project: 'C:\\proj', task: 'Add export\nWith CSV', log: 'fake-project-20261222-150000.log', startedAt: '2026-12-22T15:00:00.000Z', exitCode: 0 },
        { lane: 'fake', project: 'C:\\proj', log: 'fake-project-20261222-140000.log', startedAt: '2026-12-22T14:00:00.000Z', exitCode: 0 },
      ],
    })
    expect(issues.map((issue) => issue.identifier)).toEqual(['Fix login bug', 'Add export', 'project'])
  })

  it('formats the stop notification time as local time instead of raw UTC', async () => {
    const runs = tempDir('mr-audit-stop-runs-')
    const project = tempDir('mr-audit-stop-proj-')
    const notes = []
    const startedAt = '2026-12-22T16:50:55.896Z'
    const api = createRunsApi({
      projectRoot: project,
      runsFolder: runs,
      briefsDir: tempDir('mr-audit-stop-briefs-'),
      sendJson: () => {},
      readJsonBody: async () => ({}),
      resolveOwner: () => ({ ok: true }),
      orchestrators: () => ({
        find: () => ({ addNote: (note) => notes.push(note) }),
      }),
      lanesSource: {
        openRuns: () => [{ lane: 'fake', name: 'fake-project-20261222-165055', startedAt }],
      },
      runnerCommand: {
        file: process.execPath,
        args: ['-e', `console.log('lane stop result: ' + JSON.stringify({ log: 'fake-project-20261222-165055.log' }))`, '--'],
      },
    })
    appendFileSync(join(runs, 'runs.jsonl'), '')
    const stopped = await api.stopRun({ lane: 'fake', startedAt, confirmed: true })
    expect(stopped.status, JSON.stringify(stopped)).toBe(200)
    expect(notes).toHaveLength(1)
    expect(notes[0]).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
    expect(notes[0]).toMatch(/^The owner stopped fake's run on .+ at .+\.$/)
  })
})
