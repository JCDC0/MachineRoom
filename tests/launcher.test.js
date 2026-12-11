import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  LAUNCHER_TIMEOUT_TEXT,
  POLL_INTERVAL_MS,
  POLL_TIMEOUT_MS,
  absolutePathProblem,
  keepWorkingLabel,
  launcherRows,
  launcherSeen,
  markLauncherSeen,
  openingLabel,
  pathName,
  pollProject,
  rootIsGit,
  samePath,
  shouldOpenLauncher,
} from '../src/ui/launcher.js'
import { makeTempDir } from './helpers/tempRoot.js'

const bin = join(dirname(dirname(fileURLToPath(import.meta.url))), 'bin', 'machine-room.mjs')

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  }
}

describe('launcher flag', () => {
  it('reads and writes machineroom.launcher', () => {
    const storage = memoryStorage()
    expect(launcherSeen(storage)).toBe(false)
    expect(markLauncherSeen(storage)).toBe(true)
    expect(storage.getItem('machineroom.launcher')).toBe('1')
    expect(launcherSeen(storage)).toBe(true)
  })
})

describe('launcher first load', () => {
  it('treats a root as a git checkout from the git flag or the folder list', () => {
    expect(rootIsGit({ current: { path: 'C:\\Work\\One', git: true } })).toBe(true)
    expect(rootIsGit({ current: { path: 'C:\\Work\\One', git: false }, folders: [{ path: 'C:\\Work\\Two' }] })).toBe(false)
    expect(rootIsGit({ current: { path: 'C:\\Work\\One' }, folders: [{ path: 'C:\\Work\\Two' }] })).toBe(true)
    expect(rootIsGit({ current: { path: 'C:\\Work\\One' } })).toBe(false)
    expect(rootIsGit({ current: { path: 'C:\\Work\\One' }, folders: [] })).toBe(false)
    expect(rootIsGit(null)).toBe(false)
  })

  it('opens once in a live room only when the root is not a git checkout', () => {
    const plain = { current: { path: 'C:\\Work\\One', git: false }, folders: [] }
    const git = { current: { path: 'C:\\Work\\One', git: true }, folders: [] }
    expect(shouldOpenLauncher({ live: true, seen: false, projects: plain })).toBe(true)
    expect(shouldOpenLauncher({ live: true, seen: true, projects: plain })).toBe(false)
    expect(shouldOpenLauncher({ live: false, seen: false, projects: plain })).toBe(false)
    expect(shouldOpenLauncher({ live: true, seen: false, projects: git })).toBe(false)
    expect(shouldOpenLauncher({ live: true, seen: false, projects: null })).toBe(false)
  })
})

describe('launcher rows', () => {
  it('keeps the current folder out, puts git checkouts first and removes repeats', () => {
    const rows = launcherRows({
      current: { path: 'C:\\Work\\Current', name: 'Current', git: false },
      recent: [
        { path: 'C:\\Work\\Alpha', name: 'Alpha' },
        { path: 'C:\\Work\\Beta', name: 'Beta' },
        { path: 'C:\\Work\\Current', name: 'Current' },
      ],
      folders: [
        { path: 'C:\\Work\\Gamma', name: 'Gamma', git: true },
        { path: 'C:\\Work\\Alpha', name: 'Alpha', git: true },
        { path: 'C:\\Work\\Delta', name: 'Delta', git: false },
      ],
    })

    expect(rows.map((row) => row.path)).toEqual([
      'C:\\Work\\Alpha',
      'C:\\Work\\Gamma',
      'C:\\Work\\Beta',
      'C:\\Work\\Delta',
    ])
    expect(rows.map((row) => row.git)).toEqual([true, true, false, false])
    expect(rows[0].source).toBe('recent')
    expect(rows[1].source).toBe('folder')
  })

  it('fills a missing name from the path and ignores empty entries', () => {
    const rows = launcherRows({
      current: { path: '/work/current', git: false },
      recent: [{ path: '/work/one' }, { path: '' }, null],
      folders: [{ path: '/work/two/', name: 'Two' }],
    })

    expect(rows.map((row) => row.name)).toEqual(['one', 'Two'])
  })

  it('answers nothing without a project answer', () => {
    expect(launcherRows(null)).toEqual([])
    expect(launcherRows({})).toEqual([])
  })
})

describe('folder path', () => {
  it('accepts absolute Windows, UNC and POSIX paths', () => {
    expect(absolutePathProblem('C:\\Work\\One')).toBeNull()
    expect(absolutePathProblem('C:/Work/One')).toBeNull()
    expect(absolutePathProblem('\\\\server\\share')).toBeNull()
    expect(absolutePathProblem('//server/share')).toBeNull()
    expect(absolutePathProblem('/work/one')).toBeNull()
  })

  it('refuses an empty or relative path', () => {
    expect(absolutePathProblem('')).toBe('Type the path of a folder.')
    expect(absolutePathProblem('   ')).toBe('Type the path of a folder.')
    expect(absolutePathProblem('work/one')).toBe('Type an absolute folder path.')
    expect(absolutePathProblem('.\\one')).toBe('Type an absolute folder path.')
    expect(absolutePathProblem('C:one')).toBe('Type an absolute folder path.')
    expect(absolutePathProblem('~/one')).toBe('Type an absolute folder path.')
    expect(absolutePathProblem('C:\\one\u0000two')).toBe('Type an absolute folder path.')
  })

  it('takes the last part of a path as its name', () => {
    expect(pathName('C:\\Work\\One')).toBe('One')
    expect(pathName('C:\\Work\\One\\')).toBe('One')
    expect(pathName('/work/one/')).toBe('one')
    expect(pathName('')).toBe('')
  })

  it('compares paths by separator and case on Windows', () => {
    expect(samePath('C:\\Work\\One', 'c:/work/one/')).toBe(true)
    expect(samePath('/work/one/', '/work/one')).toBe(true)
    expect(samePath('/work/One', '/work/one')).toBe(false)
    expect(samePath('', '')).toBe(false)
    expect(samePath('C:\\Work\\One', 'C:\\Work\\Two')).toBe(false)
  })

  it('names the rows and the wait', () => {
    expect(keepWorkingLabel('One')).toBe('Keep working in One')
    expect(openingLabel('One')).toBe('Opening One...')
    expect(LAUNCHER_TIMEOUT_TEXT).toBe('The room did not come back. Run machineroom in that folder.')
  })
})

describe('launcher poll', () => {
  it('answers when health is back and the current path is the new one', async () => {
    vi.useFakeTimers()
    try {
      const answers = [
        null,
        { current: { path: 'C:\\Work\\Old' } },
        { current: { path: 'C:\\Work\\New' } },
      ]
      const probe = vi.fn(async () => answers.shift() ?? null)
      const result = pollProject({ probe, path: 'c:/work/new/' })
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3)
      await expect(result).resolves.toMatchObject({ ok: true })
      expect(probe).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps waiting while the probe throws', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const probe = async () => {
        calls += 1
        if (calls < 3) throw new Error('The bridge is not reachable.')
        return { current: { path: '/work/new' } }
      }
      const result = pollProject({ probe, path: '/work/new' })
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3)
      await expect(result).resolves.toMatchObject({ ok: true })
      expect(calls).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up at the poll timeout', async () => {
    vi.useFakeTimers()
    try {
      const probe = vi.fn(async () => ({ current: { path: '/work/old' } }))
      const result = pollProject({ probe, path: '/work/new' })
      await vi.advanceTimersByTimeAsync(POLL_TIMEOUT_MS)
      await expect(result).resolves.toEqual({ ok: false, reason: 'timeout' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops when the card closes', async () => {
    vi.useFakeTimers()
    try {
      let stop = false
      const probe = vi.fn(async () => null)
      const result = pollProject({ probe, path: '/work/new', shouldStop: () => stop })
      await vi.advanceTimersByTimeAsync(500)
      stop = true
      await vi.advanceTimersByTimeAsync(500)
      await expect(result).resolves.toEqual({ ok: false, reason: 'cancelled' })
    } finally {
      vi.useRealTimers()
    }
  })
})

async function sessionsHealth(flags) {
  const base = makeTempDir('machine-room-sessions-')
  const dist = join(base, 'dist')
  mkdirSync(dist, { recursive: true })
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Room</title>')
  const env = { ...process.env, MACHINEROOM_SESSIONS: '1', TEMP: base, TMP: base }
  delete env.PROJECT_ROOT
  delete env.PORT
  const child = spawn(process.execPath, [bin, '--dist', dist, '--root', base, '--port', '0', ...flags], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    const origin = await new Promise((resolveOrigin, rejectOrigin) => {
      let output = ''
      child.stdout.on('data', (chunk) => {
        output += chunk
        const match = /machine-room: open (http:\/\/127\.0\.0\.1:\d+)\//.exec(output)
        if (match) resolveOrigin(match[1])
      })
      child.once('close', (code) => rejectOrigin(new Error(`the bin exited ${code}`)))
    })
    return await (await fetch(`${origin}/api/health`)).json()
  } finally {
    const closed = new Promise((done) => child.once('close', done))
    child.kill()
    await closed
    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

describe('machine-room sessions flag with MACHINEROOM_SESSIONS=1', () => {
  it('keeps the session source off with --no-sessions', async () => {
    expect(await sessionsHealth(['--no-sessions'])).toMatchObject({ sessions: false })
  }, 15000)

  it('turns the session source on when no sessions flag is given', async () => {
    expect(await sessionsHealth([])).toMatchObject({ sessions: true })
  }, 15000)
})

describe('machine-room command line', () => {
  function runCli(args, nodeArgs = []) {
    return spawnSync(process.execPath, [...nodeArgs, bin, ...args], { encoding: 'utf8', timeout: 10000 })
  }

  it.each([
    ['--root', '--sessions'],
    ['--port', '--root=folder'],
    ['--dist', '-h'],
  ])('reports a missing %s value before %s', (option, next) => {
    const result = runCli([option, next, '--help'])
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(`Missing a value for ${option}.`)
  })

  it('allows an explicit dash value and lists all four session sources in help', () => {
    const result = runCli(['--root=--sessions', '--help'])
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/--sessions +show Claude Code, OpenCode, Antigravity and Hermes sessions/)
  })

  it('stops a failed candidate, rejects overlap and switches from the restored bridge', () => {
    const dist = makeTempDir('mr-cli-switch-')
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Room</title>')
    const stub = `
      let first = true;
      export function readTree() {}
      export const VITE_PORT = 5173;
      export function createBridge({ projectRoot, port, onOpenProject }) {
        if (first) {
          first = false;
          setImmediate(async () => {
            const failed = onOpenProject('candidate');
            try { await onOpenProject('overlap'); } catch { console.log('step: refused overlap'); }
            await failed.catch(() => {});
            await onOpenProject('next');
            process.emit('SIGTERM');
          });
        }
        return {
          async start() {
            console.log('step: start ' + projectRoot + ' ' + port);
            if (projectRoot === 'candidate') throw new Error('Test start failure.');
            return { port: 4567 };
          },
          async stop() { console.log('step: stop ' + projectRoot); },
        };
      }
    `
    const preload = `
      import { registerHooks } from 'node:module';
      registerHooks({ load(url, context, nextLoad) {
        if (new URL(url).pathname.endsWith('/server/index.js')) {
          return { shortCircuit: true, format: 'module', source: ${JSON.stringify(stub)} };
        }
        return nextLoad(url, context);
      }});
    `
    try {
      const result = runCli(['--dist', dist, '--root', 'current', '--port', '0'], [
        '--import', `data:text/javascript,${encodeURIComponent(preload)}`,
      ])
      expect(result.error).toBeUndefined()
      expect(result.status).toBe(0)
      expect(result.stderr.trim()).toBe('machine-room could not open candidate: Test start failure.')
      expect(result.stdout.split(/\r?\n/).filter((line) => line.startsWith('step: '))).toEqual([
        'step: start current 0',
        'step: stop current',
        'step: start candidate 4567',
        'step: refused overlap',
        'step: stop candidate',
        'step: start current 4567',
        'step: stop current',
        'step: start next 4567',
        'step: stop next',
      ])
    } finally {
      rmSync(dist, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  }, 12000)
})
import { act, createElement } from 'react'
import OwnerUnlock from '../src/ui/OwnerUnlock.jsx'
import { withDom } from './helpers/uiDom.js'

describe('owner unlock control', () => {
  it('stays hidden when pairing is off and appears when it is on', async () => {
    await withDom(async ({ container, root }) => {
      const client = { ownerStatus: async () => ({ pairing: false }) }
      await act(async () => root.render(createElement(OwnerUnlock, { client })))
      expect(container.querySelector('.owner-unlock')).toBeNull()
      await act(async () => root.render(createElement(OwnerUnlock, { client: { ownerStatus: async () => ({ pairing: true }) } })))
      expect(container.querySelector('.owner-unlock')).not.toBeNull()
      expect(container.querySelector('input').type).toBe('password')
    })
  })
})
