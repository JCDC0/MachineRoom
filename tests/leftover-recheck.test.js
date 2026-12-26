import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { projectLockName, refuseRunningLane, stopLane, stopLeftovers } from '../scripts/run-lane.mjs'
import { laneStopProblem } from '../src/briefs/run.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

const created = []

afterEach(() => {
  vi.unstubAllEnvs()
  while (created.length > 0) removeTempDir(created.pop())
})

function tempRuns() {
  const dir = makeTempDir('mr-leftover-recheck-')
  created.push(dir)
  return dir
}

function snapshotStub(snapshots) {
  const waits = []
  let calls = 0
  const list = () => {
    const result = snapshots[calls] ?? []
    calls += 1
    return result
  }
  const wait = (ms) => {
    waits.push(ms)
  }
  return { list, wait, waits, calls: () => calls }
}

describe('refuseRunningLane leftover recheck', () => {
  it('does not refuse when a leftover from the first list is gone on the second list', async () => {
    const runs = tempRuns()
    const worktree = join(runs, 'opencode')
    const waits = []
    const snapshots = [
      [{ pid: 4141, ppid: 1, command: `node.exe ${join(worktree, 'worker.js')}` }],
      [],
    ]
    let calls = 0
    const list = () => {
      const result = snapshots[calls] ?? []
      calls += 1
      return result
    }
    const wait = (ms) => {
      waits.push(ms)
    }

    await expect(refuseRunningLane('opencode', worktree, runs, { list, wait })).resolves.toBeUndefined()
    expect(calls).toBe(2)
    expect(waits).toEqual([500])
  })

  it('refuses when the same pid and command line stay in both lists and names the program', async () => {
    const runs = tempRuns()
    const worktree = join(runs, 'opencode')
    const waits = []
    const row = { pid: 4141, ppid: 1, command: `node.exe ${join(worktree, 'worker.js')}` }
    let calls = 0
    const list = () => {
      calls += 1
      return [row]
    }
    const wait = (ms) => {
      waits.push(ms)
    }

    await expect(refuseRunningLane('opencode', worktree, runs, { list, wait })).rejects.toThrow(
      'The opencode lane still has leftover process 4141 (node.exe); check and close it before starting the lane.',
    )
    expect(calls).toBe(2)
    expect(waits).toEqual([500])
  })

  it('does not refuse when the same pid appears in the second list with a different command line', async () => {
    const runs = tempRuns()
    const worktree = join(runs, 'opencode')
    const waits = []
    const snapshots = [
      [{ pid: 4141, ppid: 1, command: `node.exe ${join(worktree, 'worker.js')}` }],
      [{ pid: 4141, ppid: 1, command: 'cmd.exe /c echo reused' }],
    ]
    let calls = 0
    const list = () => {
      const result = snapshots[calls] ?? []
      calls += 1
      return result
    }
    const wait = (ms) => {
      waits.push(ms)
    }

    await expect(refuseRunningLane('opencode', worktree, runs, { list, wait })).resolves.toBeUndefined()
    expect(calls).toBe(2)
    expect(waits).toEqual([500])
  })

  it('does not wait or list twice when the first list finds no leftover', async () => {
    const runs = tempRuns()
    const worktree = join(runs, 'opencode')
    const waits = []
    let calls = 0
    const list = () => {
      calls += 1
      return []
    }
    const wait = (ms) => {
      waits.push(ms)
    }

    await expect(refuseRunningLane('opencode', worktree, runs, { list, wait })).resolves.toBeUndefined()
    expect(calls).toBe(1)
    expect(waits).toEqual([])
  })

  it('masks a home folder in a quoted or full program path and skips an exited sibling', async () => {
    const runs = tempRuns()
    const worktree = join(runs, 'opencode')
    const profile = 'C:\\Users\\<name>'
    vi.stubEnv('USERPROFILE', profile)
    const quotedExe = `${profile}\\My Tools\\opencode.exe`
    const snapshots = [
      [
        { pid: 4141, ppid: 1, command: `node.exe ${join(worktree, 'gone.js')}` },
        { pid: 4142, ppid: 1, command: `"${quotedExe}" --dir ${worktree}` },
      ],
      [
        { pid: 4142, ppid: 1, command: `"${quotedExe}" --dir ${worktree}` },
      ],
    ]
    let calls = 0
    const list = () => {
      const result = snapshots[calls] ?? []
      calls += 1
      return result
    }

    await expect(refuseRunningLane('opencode', worktree, runs, { list, wait: () => {} })).rejects.toThrow(
      'The opencode lane still has leftover process 4142 (%USERPROFILE%\\My Tools\\opencode.exe); check and close it before starting the lane.',
    )
  })

  it('refuses and names the replacement pid when a leftover hands off to a worker on the same worktree', async () => {
    const runs = tempRuns()
    const probe = snapshotStub([
      [{ pid: 4141, ppid: 1, command: 'node.exe C:/review-work/parent.js' }],
      [{ pid: 4142, ppid: 1, command: 'node.exe C:/review-work/worker.js' }],
    ])

    await expect(refuseRunningLane('opencode', 'C:/review-work', runs, probe)).rejects.toThrow(
      'The opencode lane still has leftover process 4142 (node.exe); check and close it before starting the lane.',
    )
    expect(probe.calls()).toBe(2)
    expect(probe.waits).toEqual([500])
  })

  it('refuses and names the second program when the same pid changes command but still names the worktree', async () => {
    const runs = tempRuns()
    const probe = snapshotStub([
      [{ pid: 4141, ppid: 1, command: 'node.exe C:/review-work/parent.js' }],
      [{ pid: 4141, ppid: 1, command: 'python.exe C:/review-work/worker.py' }],
    ])

    await expect(refuseRunningLane('opencode', 'C:/review-work', runs, probe)).rejects.toThrow(
      'The opencode lane still has leftover process 4141 (python.exe); check and close it before starting the lane.',
    )
    expect(probe.calls()).toBe(2)
    expect(probe.waits).toEqual([500])
  })

  it('refuses a replacement leftover that names the lock folder when worktree is empty', async () => {
    const runs = tempRuns()
    writeFileSync(join(runs, 'opencode.lock'), JSON.stringify({ pid: 999999, folder: 'C:/project-work' }))
    const probe = snapshotStub([
      [{ pid: 4141, ppid: 1, command: 'node.exe C:/project-work/parent.js' }],
      [{ pid: 4142, ppid: 1, command: 'node.exe C:/project-work/worker.js' }],
    ])

    await expect(refuseRunningLane('opencode', '', runs, probe)).rejects.toThrow(
      'The opencode lane still has leftover process 4142 (node.exe); check and close it before starting the lane.',
    )
    expect(probe.calls()).toBe(2)
    expect(probe.waits).toEqual([500])
  })

  it('leaves a name-only leftover alive after a start refusal without a lock', async () => {
    const runs = tempRuns()
    const worktree = join(runs, 'project', '.worktrees', 'opencode')
    const row = { pid: 4141, ppid: 1, created: 2000, command: `node.exe ${join(worktree, 'worker.js')}` }
    const list = () => [row]
    vi.stubEnv('MACHINEROOM_RUNS', runs)
    await expect(refuseRunningLane('opencode', worktree, runs, { list, wait: () => {} })).rejects.toThrow('leftover process 4141')
    const kill = vi.fn(() => true)
    const print = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(stopLane('opencode', { list, kill })).toBe(0)
      expect(kill).not.toHaveBeenCalled()
      expect(print).toHaveBeenCalledWith('Stopped 0 leftover processes for the opencode lane. Matched no names.')
    } finally {
      print.mockRestore()
    }
  })

  it.each([
    ['removes the project lock of the run it stopped', 4141, false],
    ['keeps a project lock another run holds', 4242, true],
  ])('%s', (_, lockPid, kept) => {
    const runs = tempRuns()
    const project = join(runs, 'project')
    const projectLock = join(runs, `${projectLockName(project)}.lock`)
    writeFileSync(join(runs, 'opencode.lock'), JSON.stringify({ pid: 4141, folder: project, projectRun: true }))
    writeFileSync(projectLock, JSON.stringify({ pid: lockPid }))
    vi.stubEnv('MACHINEROOM_RUNS', runs)
    const print = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(stopLane('opencode', { platform: 'linux', list: () => [{ pid: 4141, ppid: 1 }], kill: () => true, alive: () => false })).toBe(0)
    } finally {
      print.mockRestore()
    }
    expect(existsSync(join(runs, 'opencode.lock'))).toBe(false)
    expect(existsSync(projectLock)).toBe(kept)
  })

  it('spares a live bridge turn via MACHINEROOM_BRIDGE_PID even when wrapped in a shell, and ignores invalid values', async () => {
    const runs = tempRuns()
    const worktree = join(runs, 'opencode')
    const tree = [
      { pid: 10, ppid: 1, command: 'node bridge' },
      { pid: 20, ppid: 10, command: 'cmd.exe /c node run-lane.mjs' },
      { pid: 22, ppid: 10, command: `agy.exe --print ${join(worktree, 'prompt.md')}` },
    ]
    vi.stubEnv('MACHINEROOM_BRIDGE_PID', '10')
    await expect(refuseRunningLane('opencode', worktree, runs, { list: () => tree, wait: () => {} })).resolves.toBeUndefined()
    const kill = vi.fn(() => true)
    expect(stopLeftovers({ worktree, processes: tree, kill, alive: () => true })).toEqual({ found: 0, stopped: 0, failed: 0 })
    expect(kill).not.toHaveBeenCalled()

    for (const invalid of ['1', '0', '-5', 'abc', '']) {
      vi.stubEnv('MACHINEROOM_BRIDGE_PID', invalid)
      const orphanTree = [{ pid: 12, ppid: 1, command: `agy.exe --print ${join(worktree, 'old.md')}` }]
      await expect(refuseRunningLane('opencode', worktree, runs, { list: () => orphanTree, wait: () => {} })).rejects.toThrow('leftover process 12')
    }
  })
})

describe('laneStopProblem', () => {
  it('names a masked program for a leftover and omits empty or harness programs', () => {
    const profile = 'C:\\Users\\<name>'
    vi.stubEnv('USERPROFILE', profile)
    expect(laneStopProblem({ lane: 'opencode', pid: 12, leftover: true, program: `${profile}\\bin\\node.exe` }))
      .toBe('The opencode lane still has leftover process 12 (%USERPROFILE%\\bin\\node.exe); stop it with npm run run-lane -- --stop opencode.')
    expect(laneStopProblem({ lane: 'opencode', pid: 12, leftover: true }))
      .toBe('The opencode lane still has leftover process 12; stop it with npm run run-lane -- --stop opencode.')
    expect(laneStopProblem({ lane: 'opencode', pid: 12, program: 'node.exe' }))
      .toBe('The opencode lane still has harness process 12; stop it with npm run run-lane -- --stop opencode.')
  })
})
