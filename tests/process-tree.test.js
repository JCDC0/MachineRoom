import { spawn, spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { KILL_TIMEOUT_MS, WINDOWS_LIST_COMMAND, descendantProcesses, isCreatedAfterLock, isLockHolderStale, isRunnerCommand, killTree, leftoverProcesses, listProcesses, listProcessesAsync, parseProcessList, processListCommand, sampleProcesses, treeSpawnOptions } from '../server/processTree.js'
import { makeTempDir } from './helpers/tempRoot.js'
import { slowMs } from './helpers/timeout.js'

vi.mock('node:child_process', { spy: true })

const PARENT = [
  "const { spawn } = require('node:child_process')",
  "const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })",
  "console.log('grandchild ' + child.pid)",
  'setTimeout(() => {}, 60000)',
].join('\n')

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

async function waitUntil(fn, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (fn()) return
    await new Promise((settle) => setTimeout(settle, 25))
  }
  throw new Error('condition not met in time')
}

describe('the process list', () => {
  it('asks Windows for one CIM listing through an argument list', () => {
    const command = processListCommand('win32')
    expect(command.file).toBe('powershell')
    expect(command.args.slice(0, 2)).toEqual(['-NoProfile', '-Command'])
    expect(command.args[2]).toBe(WINDOWS_LIST_COMMAND)
    expect(processListCommand('linux')).toEqual({ file: 'ps', args: ['-eo', 'pid,ppid,args'] })
  })

  it('reads one object or an array from the Windows listing', () => {
    const one = JSON.stringify({ ProcessId: 10, ParentProcessId: 4, CommandLine: 'node a.js' })
    expect(parseProcessList(one, { platform: 'win32' })).toEqual([{ pid: 10, ppid: 4, command: 'node a.js' }])
    const withDate = JSON.stringify({
      ProcessId: 10,
      ParentProcessId: 4,
      CommandLine: 'node a.js',
      CreationDate: '/Date(1793351410153)/',
    })
    expect(parseProcessList(withDate, { platform: 'win32' })).toEqual([
      { pid: 10, ppid: 4, command: 'node a.js', created: 1793351410153 },
    ])
    const many = JSON.stringify([
      { ProcessId: 10, ParentProcessId: 4, CommandLine: 'node a.js' },
      { ProcessId: 11, ParentProcessId: 10, CommandLine: null },
    ])
    expect(parseProcessList(many, { platform: 'win32' })).toEqual([
      { pid: 10, ppid: 4, command: 'node a.js' },
      { pid: 11, ppid: 10, command: '' },
    ])
    expect(parseProcessList('', { platform: 'win32' })).toEqual([])
    expect(parseProcessList('not json', { platform: 'win32' })).toEqual([])
  })

  it('reads the ps columns elsewhere', () => {
    const text = ['  PID  PPID COMMAND', '   10     4 node a.js', '   11    10 node b.js --flag', 'bad line'].join('\n')
    expect(parseProcessList(text, { platform: 'linux' })).toEqual([
      { pid: 10, ppid: 4, command: 'node a.js' },
      { pid: 11, ppid: 10, command: 'node b.js --flag' },
    ])
  })
})

describe('leftoverProcesses', () => {
  const rows = [
    { pid: 1, ppid: 0, command: 'init' },
    { pid: 2, ppid: 1, command: 'node harness' },
    { pid: 3, ppid: 2, command: 'node helper' },
    { pid: 4, ppid: 1, command: 'node other C:\\work\\lane\\run.js' },
    { pid: 5, ppid: 4, command: 'node child' },
  ]

  it('takes the descendants of the child and the processes that name the worktree', () => {
    const found = leftoverProcesses(rows, { childPid: 2, worktree: 'C:\\work\\lane', platform: 'win32' })
    expect(found.map((item) => item.pid)).toEqual([3, 4])
  })

  it('leaves out the child, its parents and the process asking', () => {
    expect(leftoverProcesses(rows, { childPid: 2, worktree: '', ownPid: 3 }).map((item) => item.pid)).toEqual([])
    expect(leftoverProcesses(rows, { childPid: 2, worktree: 'C:\\work\\lane', ownPid: 5 }).map((item) => item.pid)).toEqual([3])
    expect(leftoverProcesses(rows, { childPid: 1, worktree: '' }).map((item) => item.pid)).toEqual([2, 3, 4, 5])
  })

  it('spares a live sibling that only names the worktree, and still takes an orphan and a run descendant', () => {
    const tree = [
      { pid: 10, ppid: 0, command: 'node bridge' },
      { pid: 11, ppid: 10, command: 'node scripts/run-lane.mjs agy-4' },
      { pid: 12, ppid: 10, command: 'agy.exe --print "see file:///C:/work/lane/a.md"' },
      { pid: 13, ppid: 99, command: 'agy.exe --print "old run in C:\\work\\lane"' },
      { pid: 14, ppid: 10, command: 'node old harness' },
      { pid: 15, ppid: 14, command: 'agy.exe C:\\work\\lane' },
    ]
    const recorded = new Map([[14, undefined]])
    const ask = (spareAncestor) => leftoverProcesses(tree, { worktree: 'C:\\work\\lane', ownPid: 11, spareAncestor, platform: 'win32' }).map((item) => item.pid)
    expect(ask(0)).toEqual([12, 13, 15])
    expect(ask(10)).toEqual([13])
    const withRun = leftoverProcesses(tree, { childPid: 14, worktree: 'C:\\work\\lane', ownPid: 11, spareAncestor: 10, recorded, platform: 'win32' }).map((item) => item.pid)
    expect(withRun).toEqual([13, 15])
  })

  it('ignores spareAncestor of 1 or less so a POSIX orphan under pid 1 is still caught', () => {
    const tree = [
      { pid: 1, ppid: 0, command: 'init' },
      { pid: 12, ppid: 1, command: 'agy --print "old run in /work/lane"' },
      { pid: 13, ppid: 10, command: 'agy --print "live sibling in /work/lane"' },
    ]
    expect(leftoverProcesses(tree, { worktree: '/work/lane', spareAncestor: 1, platform: 'linux' }).map((item) => item.pid)).toEqual([12, 13])
    expect(leftoverProcesses(tree, { worktree: '/work/lane', spareAncestor: 0, platform: 'linux' }).map((item) => item.pid)).toEqual([12, 13])
    expect(leftoverProcesses(tree, { worktree: '/work/lane', spareAncestor: -1, platform: 'linux' }).map((item) => item.pid)).toEqual([12, 13])
    expect(leftoverProcesses(tree, { worktree: '/work/lane', spareAncestor: 10, platform: 'linux' }).map((item) => item.pid)).toEqual([12])
  })

  it('does not spare a live child whose parent chain to spareAncestor passes through run-lane.mjs', () => {
    const tree = [
      { pid: 100, ppid: 1, command: 'node bridge' },
      { pid: 200, ppid: 100, command: 'node scripts/run-lane.mjs agy-4' },
      { pid: 201, ppid: 200, command: 'agy.exe --print "see C:\\work\\lane"' },
      { pid: 301, ppid: 100, command: 'agy.exe --print "see C:\\work\\lane"' },
    ]
    const found = leftoverProcesses(tree, { worktree: 'C:\\work\\lane', spareAncestor: 100, platform: 'win32' })
    expect(found.map((item) => item.pid)).toEqual([201])
  })

  it('spares a child of an orchestrator turn whose prompt mentions scripts/run-lane.mjs', () => {
    const tree = [
      { pid: 100, ppid: 1, command: 'node bridge' },
      { pid: 300, ppid: 100, command: 'claude.exe -p "check scripts/run-lane.mjs"' },
      { pid: 301, ppid: 300, command: 'node C:\\work\\lane\\check.js' },
      { pid: 302, ppid: 100, command: 'node /usr/bin/claude -p "check scripts/run-lane.mjs"' },
      { pid: 303, ppid: 302, command: 'node C:\\work\\lane\\other.js' },
    ]
    const found = leftoverProcesses(tree, { worktree: 'C:\\work\\lane', spareAncestor: 100, platform: 'win32' })
    expect(found).toEqual([])
  })

  it('matches only node or node.exe running run-lane.mjs as its script', () => {
    expect(isRunnerCommand('"C:\\Program Files\\nodejs\\node.exe" scripts/run-lane.mjs agy-4 --brief P688', 'win32')).toBe(true)
    expect(isRunnerCommand('"C:\\Program Files\\nodejs\\node.exe" --no-warnings scripts\\run-lane.mjs agy-4', 'win32')).toBe(true)
    expect(isRunnerCommand('node /x/scripts/run-lane.mjs agy-4', 'linux')).toBe(true)
    expect(isRunnerCommand('claude -p "read scripts/run-lane.mjs"', 'win32')).toBe(false)
    expect(isRunnerCommand('node /usr/bin/claude -p "read scripts/run-lane.mjs"', 'linux')).toBe(false)
    expect(isRunnerCommand('node scripts/not-run-lane.mjs', 'linux')).toBe(false)

    const tree = [
      { pid: 100, ppid: 1, command: 'node bridge' },
      { pid: 200, ppid: 100, command: '"C:\\Program Files\\nodejs\\node.exe" scripts/run-lane.mjs agy-4 --brief P688' },
      { pid: 201, ppid: 200, command: 'agy.exe --print "see C:\\work\\lane"' },
      { pid: 400, ppid: 100, command: 'node /x/scripts/run-lane.mjs agy-4' },
      { pid: 401, ppid: 400, command: 'agy --print "see /posix/lane"' },
    ]
    expect(leftoverProcesses(tree, { worktree: 'C:\\work\\lane', spareAncestor: 100, platform: 'win32' }).map((item) => item.pid)).toEqual([201])
    expect(leftoverProcesses(tree, { worktree: '/posix/lane', spareAncestor: 100, platform: 'linux' }).map((item) => item.pid)).toEqual([401])
  })

  it('skips node value flags, rejects eval flags, handles escaped quotes and stops on non-node programs', () => {
    const valueFlags = [
      ['-r', 'dotenv/config'],
      ['--require', 'dotenv/config'],
      ['--import', './register.mjs'],
      ['--loader', './loader.mjs'],
      ['--experimental-loader', './loader.mjs'],
      ['--env-file', '.env'],
      ['-C', 'development'],
      ['--conditions', 'development'],
      ['--input-type', 'module'],
    ]
    for (const [flag, value] of valueFlags) {
      expect(isRunnerCommand(`node ${flag} ${value} scripts/run-lane.mjs agy-4`, 'linux')).toBe(true)
      if (flag.startsWith('--')) {
        expect(isRunnerCommand(`node ${flag}=${value} scripts/run-lane.mjs agy-4`, 'linux')).toBe(true)
      }
    }
    expect(isRunnerCommand('node -r', 'linux')).toBe(false)
    expect(isRunnerCommand('node -e "console.log(\'scripts/run-lane.mjs\')"', 'linux')).toBe(false)
    expect(isRunnerCommand('node -e scripts/run-lane.mjs', 'linux')).toBe(false)
    expect(isRunnerCommand('node --eval "scripts/run-lane.mjs"', 'linux')).toBe(false)
    expect(isRunnerCommand('node --eval=scripts/run-lane.mjs', 'linux')).toBe(false)
    expect(isRunnerCommand('node -p scripts/run-lane.mjs', 'linux')).toBe(false)
    expect(isRunnerCommand('node --print scripts/run-lane.mjs', 'linux')).toBe(false)
    expect(isRunnerCommand('node --print=scripts/run-lane.mjs', 'linux')).toBe(false)
    expect(isRunnerCommand('node --title="a \\"b\\" c" scripts/run-lane.mjs agy-4', 'linux')).toBe(true)
    expect(isRunnerCommand('node --title="a \\" scripts/run-lane.mjs \\" b" other.js', 'linux')).toBe(false)
    expect(isRunnerCommand("node --title=don't scripts/run-lane.mjs agy-4", 'linux')).toBe(true)
    const prompt = 'x'.repeat(30000)
    expect(isRunnerCommand(`claude -p "${prompt} scripts/run-lane.mjs"`, 'linux')).toBe(false)
    expect(isRunnerCommand(`node scripts/run-lane.mjs "${prompt}"`, 'linux')).toBe(true)
  })

  it('compares the folder without case on Windows and with case elsewhere', () => {
    expect(leftoverProcesses(rows, { worktree: 'c:/WORK/lane', platform: 'win32' }).map((item) => item.pid)).toEqual([4])
    expect(leftoverProcesses(rows, { worktree: 'c:/WORK/lane', platform: 'linux' }).map((item) => item.pid)).toEqual([])
  })

  it('handles junk rows and a missing folder', () => {
    expect(leftoverProcesses(null, { childPid: 2 })).toEqual([])
    expect(leftoverProcesses([null, {}, { pid: 0, ppid: 0, command: 'x' }], { childPid: 2 })).toEqual([])
    expect(leftoverProcesses(rows, {})).toEqual([])
  })

  it('does not take a sibling worktree whose name starts with the lane folder', () => {
    const lanes = [
      { pid: 10, ppid: 1, command: 'node C:\\repo\\.worktrees\\opencode2\\node_modules\\vitest.mjs' },
      { pid: 11, ppid: 1, command: 'node C:\\repo\\.worktrees\\opencode10' },
      { pid: 12, ppid: 1, command: 'node "C:\\repo\\.worktrees\\opencode"' },
      { pid: 13, ppid: 1, command: 'node C:\\repo\\.worktrees\\opencode\\x.js' },
      { pid: 14, ppid: 1, command: 'node C:\\repo\\.worktrees\\opencode' },
    ]
    expect(leftoverProcesses(lanes, { worktree: 'C:\\repo\\.worktrees\\opencode', platform: 'win32' }).map((item) => item.pid)).toEqual([12, 13, 14])
  })

  it('leaves out the pids the caller stops itself', () => {
    expect(leftoverProcesses(rows, { worktree: 'C:\\work\\lane', platform: 'win32', excludePids: [4] }).map((item) => item.pid)).toEqual([])
    expect(leftoverProcesses(rows, { worktree: '', childPid: 2, excludePids: [3] }).map((item) => item.pid)).toEqual([])
  })

  it('does not count a process as a child of a parent created after it', () => {
    const list = [
      { pid: 1, ppid: 0, command: 'init', created: 1000 },
      { pid: 2, ppid: 1, command: 'node harness', created: 2000 },
      { pid: 3, ppid: 2, command: 'node helper', created: 3000 },
      { pid: 4, ppid: 2, command: 'node stranger', created: 1500 },
      { pid: 5, ppid: 2, command: 'node nocreation' },
    ]
    expect(leftoverProcesses(list, { childPid: 2, platform: 'win32' }).map((item) => item.pid)).toEqual([3, 5])
  })

  it('follows a sampled worker after its parent exits and skips a reused pid', () => {
    const initial = [
      { pid: 2, ppid: 1, created: 2000 },
      { pid: 3, ppid: 2, created: 3000 },
      { pid: 4, ppid: 3, created: 4000 },
      { pid: 5, ppid: 3, created: 5000 },
    ]
    const recorded = new Map(leftoverProcesses(initial, { childPid: 2 }).map(({ pid, created }) => [pid, created]))
    const current = [
      { ...initial[2], ppid: 1, command: 'bash /tmp/worker.sh' },
      { ...initial[3], ppid: 1, created: 6000, command: 'node /lane/worker.js' },
      { pid: 6, ppid: 4, created: 7000 },
      { pid: 7, ppid: 5, created: 8000 },
    ]
    expect(leftoverProcesses(current, { recorded, worktree: '/lane' }).map((item) => item.pid)).toEqual([4, 6])
  })
})

describe('descendantProcesses', () => {
  const rows = [
    { pid: 1, ppid: 0, command: 'init' },
    { pid: 2, ppid: 1, command: 'node harness' },
    { pid: 3, ppid: 2, command: 'node helper' },
    { pid: 4, ppid: 3, command: 'node late' },
    { pid: 5, ppid: 1, command: 'node other' },
  ]

  it('takes every descendant of the root and leaves the root out', () => {
    expect(descendantProcesses(rows, { rootPid: 2 }).map((item) => item.pid)).toEqual([3, 4])
    expect(descendantProcesses(rows, { rootPid: 1 }).map((item) => item.pid)).toEqual([2, 3, 4, 5])
    expect(descendantProcesses(rows, { rootPid: 3 }).map((item) => item.pid)).toEqual([4])
  })

  it('leaves out the process asking and the pids it excludes', () => {
    expect(descendantProcesses(rows, { rootPid: 1, ownPid: 5 }).map((item) => item.pid)).toEqual([2, 3, 4])
    expect(descendantProcesses(rows, { rootPid: 2, excludePids: [3] }).map((item) => item.pid)).toEqual([4])
  })

  it('handles junk rows and a missing root', () => {
    expect(descendantProcesses(null, { rootPid: 2 })).toEqual([])
    expect(descendantProcesses(rows, {})).toEqual([])
    expect(descendantProcesses([null, {}, { pid: 0, ppid: 0, command: 'x' }], { rootPid: 2 })).toEqual([])
  })

  it('does not count a process as a child of a parent created after it', () => {
    const list = [
      { pid: 1, ppid: 0, command: 'init', created: 1000 },
      { pid: 2, ppid: 1, command: 'node harness', created: 2000 },
      { pid: 3, ppid: 2, command: 'node helper', created: 3000 },
      { pid: 4, ppid: 2, command: 'node stranger', created: 1500 },
      { pid: 5, ppid: 2, command: 'node nocreation' },
    ]
    expect(descendantProcesses(list, { rootPid: 2 }).map((item) => item.pid)).toEqual([3, 5])
  })
})

describe('listProcesses', () => {
  it('lists this machine and finds a real process by the folder in its command line', async () => {
    const folder = makeTempDir('mr-process-list-')
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', folder], {
      stdio: 'ignore',
      windowsHide: true,
    })
    try {
      const deadline = Date.now() + 10000
      let found = []
      while (Date.now() < deadline) {
        found = leftoverProcesses(listProcesses(), { worktree: folder, ownPid: process.pid })
        if (found.some((item) => item.pid === child.pid)) break
        await new Promise((settle) => setTimeout(settle, 100))
      }
      expect(found.some((item) => item.pid === child.pid)).toBe(true)
    } finally {
      killTree(child)
    }
  }, 30000)

  it('lists the same rows without blocking and passes its timeout to the query', async () => {
    const stdout = JSON.stringify([{ ProcessId: 7, ParentProcessId: 1, CommandLine: 'node a.js', CreationDate: 5 }])
    const calls = []
    const run = (file, args, options, done) => {
      calls.push({ file, args, timeout: options.timeout })
      setTimeout(() => done(null, stdout), 0)
    }
    const syncRun = () => ({ status: 0, stdout })
    expect(await listProcessesAsync({ platform: 'win32', run, timeout: 1234 })).toEqual(listProcesses({ platform: 'win32', run: syncRun }))
    expect(calls).toEqual([{ ...processListCommand('win32'), timeout: 1234 }])
    expect(await listProcessesAsync({ platform: 'win32', run: (file, args, options, done) => done(new Error('timed out'), stdout) })).toEqual([])
  })

  it.runIf(process.platform === 'linux')('reads the short Linux snapshot with a creation time for a known child', async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
    try {
      let row
      await waitUntil(() => {
        row = listProcesses({ commands: false }).find((item) => item.pid === child.pid)
        return row !== undefined
      })
      expect(row).toMatchObject({ pid: child.pid, ppid: process.pid, command: '' })
      expect(Number.isFinite(row.created)).toBe(true)
    } finally {
      killTree(child)
    }
  }, 30000)
})

describe('sampleProcesses', () => {
  it.runIf(process.platform === 'win32')('keeps the Windows sampler running after a query error', () => {
    const sampler = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      kill: vi.fn(),
    })
    vi.mocked(spawn).mockImplementationOnce(() => sampler)
    vi.stubEnv('MACHINEROOM_SAMPLE_MS', '250')
    const stop = sampleProcesses(() => {}, 'win32')
    try {
      const [file, args] = vi.mocked(spawn).mock.lastCall
      const query = `$queries = 0
        function Get-CimInstance {
          $script:queries++
          if ($script:queries -eq 1) { throw 'transient failure' }
          [pscustomobject]@{ ProcessId = 7; ParentProcessId = 2; CreationDate = 1000 }
        }
      `
      const result = spawnSync(file, [...args.slice(0, -1), query + args.at(-1)], {
        input: '\n\n', encoding: 'utf8', windowsHide: true, timeout: slowMs(5000),
      })
      expect(result.status, result.error?.message ?? result.stderr).toBe(0)
      expect(result.stdout.trim().split(/\r?\n/).map(JSON.parse)).toEqual([
        [],
        [{ ProcessId: 7, ParentProcessId: 2, CreationDate: 1000 }],
      ])
    } finally {
      stop()
      vi.unstubAllEnvs()
    }
  }, slowMs(10000))

  it('uses the default or a valid interval and turns off at zero', () => {
    const cases = [[undefined, 2000], ['250', 250], ['60000', 60000], ['249', 2000], ['60001', 2000], ['250.5', 2000], ['0x100', 2000], ['0', 0]]
    vi.useFakeTimers()
    try {
      for (const [value, interval] of cases) {
        vi.stubEnv('MACHINEROOM_SAMPLE_MS', value)
        const onSample = vi.fn()
        const stop = sampleProcesses(onSample, 'linux')
        vi.advanceTimersByTime(interval ? interval - 1 : 60000)
        expect(onSample).not.toHaveBeenCalled()
        if (interval) {
          vi.advanceTimersByTime(1)
          expect(onSample).toHaveBeenCalledTimes(1)
        }
        stop()
        expect(vi.getTimerCount()).toBe(0)
      }
    } finally {
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })

  it('skips Windows ticks until a full sample has been read and stops pending work', () => {
    const sampler = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      kill: vi.fn(),
    })
    const write = vi.spyOn(sampler.stdin, 'write')
    vi.mocked(spawn).mockImplementationOnce(() => sampler)
    vi.stubEnv('MACHINEROOM_SAMPLE_MS', '250')
    vi.useFakeTimers()
    const onSample = vi.fn()
    const stop = sampleProcesses(onSample, 'win32')
    try {
      expect(spawn).toHaveBeenLastCalledWith('powershell', ['-NoProfile', '-Command', expect.any(String)], {
        windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      })
      sampler.stdout.write('[{"ProcessId":7,"ParentProcessId":2,"CreationDate":1000}]')
      vi.advanceTimersByTime(750)
      expect(write).toHaveBeenCalledTimes(1)
      expect(onSample).not.toHaveBeenCalled()
      sampler.stdout.write('\r\n')
      expect(onSample).toHaveBeenCalledExactlyOnceWith([{ pid: 7, ppid: 2, command: '', created: 1000 }])
      vi.advanceTimersByTime(250)
      expect(write).toHaveBeenCalledTimes(2)
      stop()
      sampler.stdout.write('[]\r\n')
      vi.advanceTimersByTime(750)
      expect(write).toHaveBeenCalledTimes(2)
      expect(onSample).toHaveBeenCalledTimes(1)
      expect(sampler.kill).toHaveBeenCalledTimes(1)
    } finally {
      stop()
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })
})

describe('descendantProcesses with a dead root', () => {
  it('still finds a child whose root has left the list', () => {
    const list = [{ pid: 300, ppid: 200, command: '', created: 5000 }, { pid: 999, ppid: 1, command: '', created: 1000 }]
    expect(descendantProcesses(list, { rootPid: 200 }).map((item) => item.pid)).toEqual([300])
  })
})

describe('killTree', () => {
  it('asks taskkill for the whole tree with force on Windows', () => {
    const calls = []
    const run = (file, args, options) => {
      calls.push({ file, args, options })
      return { status: 0 }
    }
    expect(killTree({ pid: 4242 }, { platform: 'win32', run })).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0].file).toBe('taskkill')
    expect(calls[0].args).toEqual(['/T', '/F', '/PID', '4242'])
    expect(calls[0].options.windowsHide).toBe(true)
    expect(calls[0].options.timeout).toBe(KILL_TIMEOUT_MS)
  })

  it('kills the process group away from Windows', () => {
    const signals = []
    const kill = (pid, signal) => signals.push({ pid, signal })
    expect(killTree({ pid: 4242, kill: () => true }, { platform: 'linux', kill })).toBe(true)
    expect(signals).toEqual([{ pid: -4242, signal: 'SIGKILL' }])
  })

  it('leaves an exited child alone on Windows, since its process id may be reused', () => {
    const calls = []
    const run = (file, args) => {
      calls.push({ file, args })
      return { status: 0 }
    }
    expect(killTree({ pid: 4242, exitCode: 0, signalCode: null }, { platform: 'win32', run })).toBe(false)
    expect(killTree({ pid: 4242, exitCode: null, signalCode: 'SIGTERM' }, { platform: 'win32', run })).toBe(false)
    expect(calls).toEqual([])
    expect(killTree({ pid: 4242, exitCode: null, signalCode: null }, { platform: 'win32', run })).toBe(true)
    expect(calls).toHaveLength(1)
  })

  it('still signals the group of an exited leader elsewhere', () => {
    const signals = []
    const kill = (pid, signal) => {
      signals.push({ pid, signal })
      return true
    }
    expect(killTree({ pid: 4242, exitCode: 0 }, { platform: 'linux', kill })).toBe(true)
    expect(signals).toEqual([{ pid: -4242, signal: 'SIGKILL' }])
  })

  it('falls back to the child alone when it leads no group', () => {
    const killed = []
    const child = { pid: 4242, kill: (signal) => killed.push(signal) }
    const kill = () => {
      throw Object.assign(new Error('no such group'), { code: 'ESRCH' })
    }
    expect(killTree(child, { platform: 'linux', kill })).toBe(true)
    expect(killed).toEqual(['SIGKILL'])
  })

  it('kills a plain process id when it leads no group', () => {
    const signals = []
    const kill = (pid, signal) => {
      if (pid < 0) throw Object.assign(new Error('no such group'), { code: 'ESRCH' })
      signals.push({ pid, signal })
      return true
    }
    expect(killTree({ pid: 4242 }, { platform: 'linux', kill })).toBe(true)
    expect(signals).toEqual([{ pid: 4242, signal: 'SIGKILL' }])
  })

  it('does nothing without a process id', () => {
    const run = () => {
      throw new Error('should not run')
    }
    expect(killTree({}, { platform: 'win32', run })).toBe(false)
    expect(killTree(null, { platform: 'linux' })).toBe(false)
  })

  it('starts a group leader only away from Windows', () => {
    expect(treeSpawnOptions('win32')).toEqual({})
    expect(treeSpawnOptions('linux')).toEqual({ detached: true })
    expect(treeSpawnOptions('darwin')).toEqual({ detached: true })
  })

  it('stops a real child and the process it started', async () => {
    const child = spawn(process.execPath, ['-e', PARENT], {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      ...treeSpawnOptions(),
    })
    let grandchild = 0
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
      const match = /grandchild (\d+)/.exec(output)
      if (match) grandchild = Number(match[1])
    })
    try {
      await waitUntil(() => grandchild > 0)
      expect(alive(child.pid)).toBe(true)
      expect(alive(grandchild)).toBe(true)
      expect(killTree(child)).toBe(true)
      await waitUntil(() => !alive(grandchild))
      await waitUntil(() => child.exitCode !== null || child.signalCode !== null)
    } finally {
      if (grandchild > 0 && alive(grandchild)) process.kill(grandchild, 'SIGKILL')
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
  })

  it('treats a process created after the lock file plus 2 seconds as stale on Windows', () => {
    expect(isCreatedAfterLock(13000, 10000, 'win32')).toBe(true)
    expect(isCreatedAfterLock(12001, 10000, 'win32')).toBe(true)
    expect(isCreatedAfterLock(12000, 10000, 'win32')).toBe(false)
    expect(isCreatedAfterLock(9000, 10000, 'win32')).toBe(false)
    expect(isCreatedAfterLock(13000, null, 'win32')).toBe(true)
    expect(isCreatedAfterLock(null, 10000, 'win32')).toBe(false)
    expect(isCreatedAfterLock(13000, 10000, 'linux')).toBe(false)
  })

  it('checks process list for stale lock holder on Windows', () => {
    const list = [
      { pid: 100, created: 9000 },
      { pid: 200, created: 13000 },
    ]
    expect(isLockHolderStale(200, 10000, { platform: 'win32', processes: list })).toBe(true)
    expect(isLockHolderStale(100, 10000, { platform: 'win32', processes: list })).toBe(false)
    expect(isLockHolderStale(200, 10000, { platform: 'linux', processes: list })).toBe(false)
  })

  it('calls list only on Windows and returns false when list is empty', () => {
    let called = false
    const list = () => {
      called = true
      return []
    }
    expect(isLockHolderStale(200, 10000, { platform: 'linux', list })).toBe(false)
    expect(called).toBe(false)
    expect(isLockHolderStale(200, 10000, { platform: 'win32', list })).toBe(false)
    expect(called).toBe(true)
  })

  it('supports Map of processes', () => {
    const map = new Map([
      [100, { pid: 100, created: 9000 }],
      [200, { pid: 200, created: 13000 }],
    ])
    expect(isLockHolderStale(200, 10000, { platform: 'win32', processes: map })).toBe(true)
    expect(isLockHolderStale(100, 10000, { platform: 'win32', processes: map })).toBe(false)
  })
})
