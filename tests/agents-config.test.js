import { fakeOwnerHeaders, fakeResolveOwner, ownerHeadersFor, ownerPairing, ownerRefusal } from './helpers/owner.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CONFIRM_CREATE_PROBLEM,
  HARNESS_EFFORTS,
  HARNESS_KEYS,
  LANES_JSON_DELETE_PROBLEM,
  LANES_JSON_UPDATE_PROBLEM,
  NAME_LENGTH_PROBLEM,
  buildMadeLane,
  codexAppProgram,
  codexProgramFor,
  createAgentsConfigApi,
  effortUnavailableProblem,
  isHarnessAvailable,
  laneRunningProblem,
  listHarnesses,
  nextFreeKey,
  readAgentsConfig,
  readAllLanes,
  saveAgentsConfig,
} from '../server/agents-config.js'
import { createBridge } from '../server/index.js'
import { activeLanesFileFor, projectLanesFileFor, readActiveLanesChoice, readHiddenLanes, writeActiveLanes } from '../server/active-lanes.js'
import { seatsFileFor, writeSeats } from '../server/seats.js'
import { modelAllowed } from '../server/harness-models.js'
import { gitPath } from '../server/programPath.js'
import { createClient } from '../src/control/client.js'
import { createMockClient } from '../src/control/mock.js'
import { waitFor } from './helpers/bridge.js'
import { makeTempDir } from './helpers/tempRoot.js'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn()
  }
})

function tempDir(prefix = 'mr-cfg-') {
  const dir = makeTempDir(prefix)
  cleanups.push(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch {}
  })
  return dir
}

function gitProject(prefix = 'mr-git-') {
  const dir = tempDir(prefix)
  execFileSync(gitPath(), ['init'], { cwd: dir, stdio: 'ignore' })
  execFileSync(gitPath(), ['config', 'user.email', 'test@example.invalid'], { cwd: dir, stdio: 'ignore' })
  execFileSync(gitPath(), ['config', 'user.name', 'test'], { cwd: dir, stdio: 'ignore' })
  writeFileSync(join(dir, 'README.md'), '# Test\n')
  mkdirSync(join(dir, 'docs', 'agents'), { recursive: true })
  writeFileSync(join(dir, 'docs', 'agents', 'lanes.json'), JSON.stringify(SAMPLE_LANES, null, 2))
  writeFileSync(join(dir, 'docs', 'agents', 'TASKS.md'), '## Open work\n\n**T1. Task (Claude Code).** Brief.\n')
  execFileSync(gitPath(), ['add', '.'], { cwd: dir, stdio: 'ignore' })
  execFileSync(gitPath(), ['commit', '-m', 'Initial commit'], { cwd: dir, stdio: 'ignore' })
  return dir
}

const SAMPLE_LANES = {
  orchestrator: {
    name: 'Orchestrator',
    harness: 'Claude Code',
    cli: { harness: 'claude', bin: process.execPath, model: 'opus', contextWindow: 200000 },
  },
  claude: {
    name: 'Claude Code',
    harness: 'Claude Code',
    model: 'Claude Sonnet',
    cli: { harness: 'claude', bin: process.execPath, model: 'sonnet' },
    worktree: 'C:\\work\\claude',
    role: 'You work on briefs.',
    forbidden: ['src/App.jsx'],
    notes: ['Keep output short.'],
  },
  opencode: {
    name: 'OpenCode',
    harness: 'OpenCode',
    model: 'DeepSeek',
    cli: { harness: 'opencode', bin: process.execPath, model: 'opencode-go/deepseek-v4.1-flash' },
    worktree: 'C:\\work\\opencode',
    role: 'You own the bridge.',
    forbidden: [],
    notes: ['Test everything.'],
  },
  opencode2: {
    name: 'OpenCode 2',
    harness: 'OpenCode',
    cli: { harness: 'opencode', bin: process.execPath, model: 'opencode-go/deepseek-v4.1-flash' },
  },
  agy: {
    name: 'agy',
    harness: 'agy',
    cli: { harness: 'agy', bin: join(tmpdir(), 'machineroom-no-such-agy', 'agy.exe'), model: 'gemini-3.8-flash-high' },
    notes: ['AGY note.'],
  },
}

function writeFakeRunner(dir, recordedPath) {
  const runnerFile = join(dir, 'fake-runner.mjs')
  const code = [
    "import { writeFileSync } from 'node:fs'",
    'const args = process.argv.slice(2)',
    `writeFileSync(${JSON.stringify(recordedPath)}, JSON.stringify(args))`,
    "console.log('runner started ' + args.join(' '))",
    'process.exit(0)',
  ].join('\n')
  writeFileSync(runnerFile, code, 'utf8')
  return runnerFile
}

async function startBridgeRig({
  projectRoot = gitProject('mr-proj-'),
  runsFolder = tempDir('mr-runs-'),
  lanes = SAMPLE_LANES,
  runnerPath,
  active = true,
  dynamicLanes = false,
} = {}) {
  mkdirSync(runsFolder, { recursive: true })
  if (active) writeActiveLanes(activeLanesFileFor(projectRoot, runsFolder), Object.keys(lanes))
  const lanesFile = join(projectRoot, 'docs', 'agents', 'lanes.json')
  if (dynamicLanes) {
    const previousLanesDir = process.env.MACHINEROOM_LANES_DIR
    process.env.MACHINEROOM_LANES_DIR = join(projectRoot, 'docs', 'agents')
    cleanups.push(() => {
      if (previousLanesDir === undefined) delete process.env.MACHINEROOM_LANES_DIR
      else process.env.MACHINEROOM_LANES_DIR = previousLanesDir
    })
  }

  const runnerCommand = runnerPath
    ? { file: process.execPath, args: [runnerPath] }
    : { file: process.execPath, args: ['-e', 'process.exit(0)'] }

  const bridge = createBridge({
    ...ownerPairing,
    port: 0,
    projectRoot,
    runsFolder,
    lanesFile,
    lanesSource: {
      folder: runsFolder,
      ...(dynamicLanes ? {} : { lanes }),
      repoRoot: projectRoot,
      pollMs: 20,
      quietMs: 60000,
    },
    runnerCommand,
    env: {
      PATH: process.env.PATH,
      LOCALAPPDATA: runsFolder,
      APPDATA: runsFolder,
    },
  })

  const { url } = await bridge.start()
  cleanups.push(() => bridge.stop())
  const client = createClient({
    baseUrl: url,
    fetchImpl: async (input, init) =>
      fetch(input, { ...init, headers: { ...init?.headers, ...await ownerHeadersFor(url) } }),
  })
  return { bridge, url, projectRoot, runsFolder, lanesFile, client }
}

async function getJson(url, options = {}) {
  const res = await fetch(url, options)
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}

function overlapApi(runsFolder, projectRoot) {
  const held = new Map()
  const api = createAgentsConfigApi({
    resolveOwner: fakeResolveOwner,
    runsFolder,
    projectRoot,
    lanes: SAMPLE_LANES,
    sendJson: (req, res, status, body) => {
      req.reply = { status, body }
    },
    readJsonBody: (req) => {
      const hold = held.get(req)
      if (hold) {
        hold.markRead()
        return hold.body
      }
      return Promise.resolve(req.body)
    },
  })
  return { api, held }
}

function heldDeleteRequest(api, held, path) {
  const req = new PassThrough()
  req.method = 'POST'
  req.headers = fakeOwnerHeaders
  let markRead
  const read = new Promise((resolve) => {
    markRead = resolve
  })
  const body = new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')))
  })
  held.set(req, { markRead, body })
  const done = api.handle(req, {}, new URL(path, 'http://localhost:5173'))
  return { req, read, done }
}

async function sendBody(api, path, body) {
  const req = { method: 'POST', headers: fakeOwnerHeaders, body }
  await api.handle(req, {}, new URL(path, 'http://localhost:5173'))
  return req.reply
}

const OLD_OPENCODE = {
  key: 'opencode-2',
  name: 'Old OpenCode',
  harness: 'opencode',
  model: 'opencode-go/deepseek-v4.1-flash',
  createdAt: '2026-10-25T10:00:00.000Z',
}

describe('key generation', () => {
  it('picks next free key that clashes with no lane in lanes.json', () => {
    expect(nextFreeKey('claude', SAMPLE_LANES, [])).toBe('claude-2')
    expect(nextFreeKey('opencode', SAMPLE_LANES, [])).toBe('opencode-3')
    expect(nextFreeKey('agy', SAMPLE_LANES, [])).toBe('agy-2')
    expect(nextFreeKey('acp', SAMPLE_LANES, [])).toBe('acp-1')
  })

  it('increments past taken keys in agents config', () => {
    const existing = [{ key: 'claude-2' }]
    expect(nextFreeKey('claude', SAMPLE_LANES, existing)).toBe('claude-3')
  })

  it('takes the number after the highest one handed out', () => {
    expect(nextFreeKey('opencode', SAMPLE_LANES, [], { opencode: 5 })).toBe('opencode-6')
    expect(nextFreeKey('opencode', SAMPLE_LANES, [{ key: 'opencode-7' }], { opencode: 5 })).toBe('opencode-8')
  })
})

describe('merged list and template copying', () => {
  it('builds made lane from first lanes.json lane with that harness', () => {
    const agent = {
      key: 'claude-2',
      name: 'Custom Claude',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      effort: 'high',
      createdAt: '2026-10-25T10:00:00.000Z',
    }
    const made = buildMadeLane(agent, SAMPLE_LANES)
    expect(made.key).toBe('claude-2')
    expect(made.name).toBe('Custom Claude')
    expect(made.custom).toBe(true)
    expect(made.model).toBe('claude-haiku-5-5')
    expect(made.effort).toBe('high')
    expect(made.reasoning).toBe('high')
    expect(made.cli).toEqual({ harness: 'claude', bin: process.execPath, model: 'claude-haiku-5-5' })
    expect(made.role).toBeUndefined()
    expect(made.forbidden).toBeUndefined()
    expect(made.notes).toEqual(['Keep output short.'])
  })

  it('returns lanes.json lanes plus owner made lanes in readAllLanes', () => {
    const runs = tempDir('mr-readall-')
    saveAgentsConfig(runs, {
      agents: [
        {
          key: 'claude-2',
          name: 'Custom Claude',
          harness: 'claude',
          model: 'claude-haiku-5-5',
          effort: 'low',
          createdAt: '2026-10-25T10:00:00.000Z',
        },
      ],
    })
    const all = readAllLanes({ lanesJson: SAMPLE_LANES, runsFolder: runs })
    expect(Object.hasOwn(all, 'claude')).toBe(true)
    expect(Object.hasOwn(all, 'claude-2')).toBe(true)
    expect(all['claude-2'].custom).toBe(true)
    expect(all['claude-2'].cli.model).toBe('claude-haiku-5-5')
  })

  it('reads a saved removed list and still keeps those lanes in readAllLanes', () => {
    const runs = tempDir('mr-removed-')
    saveAgentsConfig(runs, { agents: [], removed: ['claude', '', 'orchestrator', 'claude'] })
    expect(readAgentsConfig(runs)).toEqual({ agents: [], removed: ['claude'], allocated: {} })

    const all = readAllLanes({ lanesJson: SAMPLE_LANES, runsFolder: runs })
    expect(Object.hasOwn(all, 'claude')).toBe(true)
    expect(Object.hasOwn(all, 'opencode')).toBe(true)
    expect(Object.hasOwn(all, 'orchestrator')).toBe(true)
  })
})

describe('GET /api/harnesses', () => {
  it('lists harnesses run-lane can start with models and efforts', async () => {
    const { url } = await startBridgeRig()
    const { status, body } = await getJson(`${url}/api/harnesses`)
    expect(status).toBe(200)
    expect(Array.isArray(body)).toBe(true)
    expect(body.map((item) => item.key)).toEqual(HARNESS_KEYS)

    const claude = body.find((item) => item.key === 'claude')
    expect(claude.name).toBe('Claude Code')
    expect(Array.isArray(claude.models)).toBe(true)
    expect(claude.models.some((m) => m.id === 'claude-haiku-5-5')).toBe(true)
    expect(claude.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])

    const opencode = body.find((item) => item.key === 'opencode')
    expect(opencode.efforts).toEqual(['low', 'medium', 'high', 'max'])

    const agy = body.find((item) => item.key === 'agy')
    expect(agy.efforts).toEqual([])

    const acp = body.find((item) => item.key === 'acp')
    expect(acp.efforts).toEqual([])

    const machineroom = body.find((item) => item.key === 'machineroom')
    expect(machineroom.name).toBe('MachineRoom')
    expect(machineroom.efforts).toEqual([])
    expect(machineroom.models).toEqual([])
    expect(machineroom.available).toBe(false)

    const codex = body.find((item) => item.key === 'codex')
    expect(codex.name).toBe('Codex')
    expect(codex.efforts).toEqual(['low', 'medium', 'high', 'xhigh'])
    expect(codex.models.map((item) => item.id)).toEqual(['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-astra'])
    expect(modelAllowed('codex', 'gpt-6.1-terra')).toBe(true)
    expect(modelAllowed('codex', 'gpt-6.2-sol')).toBe(true)

    const copilot = body.find((item) => item.key === 'copilot')
    expect(copilot.name).toBe('GitHub Copilot')
    expect(copilot.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(copilot.models.map((item) => item.id)).toEqual(['claude-haiku-4.5', 'claude-sonnet-4.5', 'gpt-5-mini', 'gpt-5'])
  })
})

describe('machineroom availability', () => {
  it('needs one of the two key variables and never reads the value further', () => {
    const lanes = {}
    expect(isHarnessAvailable('machineroom', { lanes, env: {} })).toBe(false)
    expect(isHarnessAvailable('machineroom', { lanes, env: { MACHINEROOM_API_KEY: 'test' } })).toBe(true)
    expect(isHarnessAvailable('machineroom', { lanes, env: { OPENROUTER_API_KEY: 'placeholder' } })).toBe(true)
    expect(isHarnessAvailable('machineroom', { lanes, env: { MACHINEROOM_API_KEY: '   ', OPENROUTER_API_KEY: '' } })).toBe(false)
  })
})

describe('Codex app availability', () => {
  it('finds the newest Codex app program by modified time', () => {
    const localAppData = tempDir('mr-codex-app-')
    const older = join(localAppData, 'OpenAI', 'Codex', 'bin', '0123456789abcdef', 'codex.exe')
    const newer = join(localAppData, 'OpenAI', 'Codex', 'bin', 'fedcba9876543210', 'codex.exe')
    mkdirSync(dirname(older), { recursive: true })
    mkdirSync(dirname(newer), { recursive: true })
    writeFileSync(older, '')
    writeFileSync(newer, '')
    utimesSync(older, new Date(1000), new Date(1000))
    utimesSync(newer, new Date(2000), new Date(2000))

    expect(codexAppProgram({ env: { LOCALAPPDATA: localAppData }, platform: 'win32' })).toBe(newer)
  })

  it('skips a newer folder whose name is not 16 hex characters', () => {
    const localAppData = tempDir('mr-codex-app-backup-')
    const version = join(localAppData, 'OpenAI', 'Codex', 'bin', '0123456789abcdef', 'codex.exe')
    const backup = join(localAppData, 'OpenAI', 'Codex', 'bin', 'backup copy', 'codex.exe')
    mkdirSync(dirname(version), { recursive: true })
    mkdirSync(dirname(backup), { recursive: true })
    writeFileSync(version, '')
    writeFileSync(backup, '')
    utimesSync(version, new Date(1000), new Date(1000))
    utimesSync(backup, new Date(2000), new Date(2000))

    expect(codexAppProgram({ env: { LOCALAPPDATA: localAppData }, platform: 'win32' })).toBe(version)
  })

  it('returns null without a folder, variable, or on another system', () => {
    const localAppData = tempDir('mr-codex-app-empty-')
    expect(codexAppProgram({ env: { LOCALAPPDATA: localAppData }, platform: 'win32' })).toBeNull()
    expect(codexAppProgram({ env: {}, platform: 'win32' })).toBeNull()
    expect(codexAppProgram({ env: { LOCALAPPDATA: localAppData }, platform: 'linux' })).toBeNull()
  })

  it('answers the newest app program for codex or an empty bin when codex is not on PATH', () => {
    const localAppData = tempDir('mr-codex-helper-')
    const older = join(localAppData, 'OpenAI', 'Codex', 'bin', '0123456789abcdef', 'codex.exe')
    const newer = join(localAppData, 'OpenAI', 'Codex', 'bin', 'fedcba9876543210', 'codex.exe')
    mkdirSync(dirname(older), { recursive: true })
    mkdirSync(dirname(newer), { recursive: true })
    writeFileSync(older, '')
    writeFileSync(newer, '')
    utimesSync(older, new Date(1000), new Date(1000))
    utimesSync(newer, new Date(2000), new Date(2000))
    const env = { LOCALAPPDATA: localAppData, PATH: '', Path: '' }

    expect(codexProgramFor('codex', 'codex', { env, platform: 'win32' })).toBe(newer)
    expect(codexProgramFor('codex', '', { env, platform: 'win32' })).toBe(newer)
  })

  it('answers null for a full path or another harness', () => {
    const localAppData = tempDir('mr-codex-helper-null-')
    const program = join(localAppData, 'OpenAI', 'Codex', 'bin', '0123456789abcdef', 'codex.exe')
    mkdirSync(dirname(program), { recursive: true })
    writeFileSync(program, '')
    const env = { LOCALAPPDATA: localAppData, PATH: '', Path: '' }

    expect(codexProgramFor('codex', program, { env, platform: 'win32' })).toBeNull()
    expect(codexProgramFor('claude', 'codex', { env, platform: 'win32' })).toBeNull()
  })

  it.runIf(process.platform === 'win32')('answers null when codex is on PATH', () => {
    const localAppData = tempDir('mr-codex-helper-onpath-')
    const program = join(localAppData, 'OpenAI', 'Codex', 'bin', '0123456789abcdef', 'codex.exe')
    mkdirSync(dirname(program), { recursive: true })
    writeFileSync(program, '')
    const env = { LOCALAPPDATA: localAppData, PATH: '', Path: '' }

    const bin = join(tempDir('mr-codex-helper-path-'), 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'codex.exe'), '')
    expect(codexProgramFor('codex', 'codex', {
      env: { ...env, PATH: bin, Path: bin },
      platform: 'win32',
    })).toBeNull()
  })

  it('marks a Codex lane available when its app program is installed', () => {
    const localAppData = tempDir('mr-codex-app-available-')
    const program = join(localAppData, 'OpenAI', 'Codex', 'bin', '0123456789abcdef', 'codex.exe')
    mkdirSync(dirname(program), { recursive: true })
    writeFileSync(program, '')

    expect(isHarnessAvailable('codex', {
      lanes: { codex: { cli: { harness: 'codex', bin: 'codex' } } },
      env: { LOCALAPPDATA: localAppData, PATH: '', Path: '' },
      platform: 'win32',
    })).toBe(true)
  })

  it.runIf(process.platform === 'win32')('skips a junction hash folder in the Codex app bin', () => {
    const localAppData = tempDir('mr-codex-app-junction-')
    const binDir = join(localAppData, 'OpenAI', 'Codex', 'bin')
    mkdirSync(binDir, { recursive: true })
    const outsideDir = tempDir('mr-codex-app-outside-')
    const outsideExe = join(outsideDir, 'codex.exe')
    writeFileSync(outsideExe, '')
    utimesSync(outsideExe, new Date(5000), new Date(5000))
    symlinkSync(outsideDir, join(binDir, 'fedcba9876543210'), 'junction')

    expect(codexAppProgram({ env: { LOCALAPPDATA: localAppData }, platform: 'win32' })).toBeNull()

    const realExe = join(binDir, '0123456789abcdef', 'codex.exe')
    mkdirSync(dirname(realExe), { recursive: true })
    writeFileSync(realExe, '')
    utimesSync(realExe, new Date(1000), new Date(1000))

    expect(codexAppProgram({ env: { LOCALAPPDATA: localAppData }, platform: 'win32' })).toBe(realExe)
  })

  it.runIf(process.platform === 'win32')('skips a linked codex.exe in the Codex app bin', () => {
    const localAppData = tempDir('mr-codex-app-file-link-')
    const binDir = join(localAppData, 'OpenAI', 'Codex', 'bin')
    const outsideDir = tempDir('mr-codex-app-outside-file-')
    const outsideExe = join(outsideDir, 'codex.exe')
    writeFileSync(outsideExe, '')
    utimesSync(outsideExe, new Date(5000), new Date(5000))
    const linkedDir = join(binDir, 'fedcba9876543210')
    mkdirSync(linkedDir, { recursive: true })
    symlinkSync(outsideExe, join(linkedDir, 'codex.exe'), 'file')

    expect(codexAppProgram({ env: { LOCALAPPDATA: localAppData }, platform: 'win32' })).toBeNull()

    const realExe = join(binDir, '0123456789abcdef', 'codex.exe')
    mkdirSync(dirname(realExe), { recursive: true })
    writeFileSync(realExe, '')
    utimesSync(realExe, new Date(1000), new Date(1000))

    expect(codexAppProgram({ env: { LOCALAPPDATA: localAppData }, platform: 'win32' })).toBe(realExe)
  })

  it('skips a codex.exe whose real path is outside the Codex app bin folder', () => {
    const localAppData = tempDir('mr-codex-app-outside-real-')
    const binDir = join(localAppData, 'OpenAI', 'Codex', 'bin')
    const outsideDir = tempDir('mr-codex-app-outside-target-')
    const outsideExe = join(outsideDir, 'codex.exe')
    writeFileSync(outsideExe, '')
    const candidate = join(binDir, '0123456789abcdef', 'codex.exe')
    mkdirSync(dirname(candidate), { recursive: true })
    writeFileSync(candidate, '')

    expect(codexAppProgram({
      env: { LOCALAPPDATA: localAppData },
      platform: 'win32',
      realPath: (target) => (target === candidate ? outsideExe : realpathSync.native(target)),
    })).toBeNull()
  })

  function fakeFs({ dirs = {}, files = {}, symlinks = {}, realPaths = {}, unlistable = {} } = {}) {
    const statCalls = []
    const dirSet = new Set(Object.keys(dirs))
    for (const dir of dirSet) {
      for (const child of dirs[dir] ?? []) {
        const childPath = join(dir, child)
        if (!files[childPath]) dirSet.add(childPath)
      }
    }
    return {
      statCalls,
      listDir(target) {
        if (unlistable[target]) {
          const error = new Error('EPERM')
          error.code = unlistable[target]
          throw error
        }
        if (!Object.hasOwn(dirs, target)) {
          const error = new Error('ENOENT')
          error.code = 'ENOENT'
          throw error
        }
        return dirs[target]
      },
      lstatFile(target) {
        statCalls.push(target)
        if (symlinks[target]) {
          const kind = symlinks[target]
          return { isSymbolicLink: () => true, isDirectory: () => kind === 'dir', isFile: () => kind === 'file' }
        }
        if (Object.hasOwn(files, target)) {
          return { isSymbolicLink: () => false, isDirectory: () => false, isFile: () => true, mtimeMs: files[target] }
        }
        if (dirSet.has(target)) {
          return { isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false }
        }
        const error = new Error('ENOENT')
        error.code = 'ENOENT'
        throw error
      },
      statFile(target) {
        statCalls.push(target)
        if (Object.hasOwn(files, target)) {
          return { isFile: () => true, mtimeMs: files[target] }
        }
        const error = new Error('ENOENT')
        error.code = 'ENOENT'
        throw error
      },
      realPath(target) {
        if (Object.hasOwn(realPaths, target)) return realPaths[target]
        if (symlinks[target] || Object.hasOwn(files, target) || dirSet.has(target)) return target
        const error = new Error('ENOENT')
        error.code = 'ENOENT'
        throw error
      },
    }
  }

  it('prefers a newer packaged Codex app over an older bin copy', () => {
    const localAppData = join('C:', 'FakeLocal')
    const programFiles = join('C:', 'FakeProgramFiles')
    const binDir = join(localAppData, 'OpenAI', 'Codex', 'bin')
    const binHash = join(binDir, '0123456789abcdef')
    const binExe = join(binHash, 'codex.exe')
    const windowsApps = join(programFiles, 'WindowsApps')
    const pkgDir = join(windowsApps, 'OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0')
    const pkgExe = join(pkgDir, 'app', 'resources', 'codex.exe')

    const fileTimes = {
      [binExe]: 1000,
      [pkgExe]: 2000,
    }
    const fsMock = fakeFs({
      dirs: {
        [binDir]: ['0123456789abcdef'],
        [windowsApps]: ['OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0'],
        [pkgDir]: ['app'],
        [join(pkgDir, 'app')]: ['resources'],
      },
      files: fileTimes,
    })

    expect(codexAppProgram({
      env: { LOCALAPPDATA: localAppData, ProgramFiles: programFiles },
      platform: 'win32',
      ...fsMock,
    })).toBe(pkgExe)

    fileTimes[binExe] = 3000
    expect(codexAppProgram({
      env: { LOCALAPPDATA: localAppData, ProgramFiles: programFiles },
      platform: 'win32',
      ...fsMock,
    })).toBe(binExe)
  })

  it('picks the highest package version and inspects only matching folder names', () => {
    const programFiles = join('C:', 'FakeProgramFiles')
    const windowsApps = join(programFiles, 'WindowsApps')
    const lowerPkg = join(windowsApps, 'OpenAI.Codex_26.9.100.0_x64__2p2nqsd0c76g0')
    const higherPkg = join(windowsApps, 'OpenAI.Codex_26.10.2.0_x64__2p2nqsd0c76g0')
    const runtimePkg = join(windowsApps, 'OpenAI.CodexPrimaryRuntime.v26-1209-1414-0_26.1209.1414.0_x64__3k8sg7r9htsxt')
    const otherPkg = join(windowsApps, 'Other.Vendor_1.0.0.0_x64__0000000000000')
    const lowerExe = join(lowerPkg, 'app', 'resources', 'codex.exe')
    const higherExe = join(higherPkg, 'app', 'resources', 'codex.exe')

    const fsMock = fakeFs({
      dirs: {
        [windowsApps]: [
          'OpenAI.Codex_26.9.100.0_x64__2p2nqsd0c76g0',
          'OpenAI.Codex_26.10.2.0_x64__2p2nqsd0c76g0',
          'OpenAI.CodexPrimaryRuntime.v26-1209-1414-0_26.1209.1414.0_x64__3k8sg7r9htsxt',
          'Other.Vendor_1.0.0.0_x64__0000000000000',
        ],
        [lowerPkg]: ['app'],
        [join(lowerPkg, 'app')]: ['resources'],
        [higherPkg]: ['app'],
        [join(higherPkg, 'app')]: ['resources'],
      },
      files: {
        [lowerExe]: 5000,
        [higherExe]: 2000,
      },
    })

    expect(codexAppProgram({
      env: { ProgramFiles: programFiles },
      platform: 'win32',
      ...fsMock,
    })).toBe(higherExe)
    expect(fsMock.statCalls.some((target) => target.startsWith(runtimePkg) || target.startsWith(otherPkg))).toBe(false)
  })

  it('skips unlistable folders, symlinked package executables, and off-Windows calls', () => {
    const localAppData = join('C:', 'FakeLocal')
    const programFiles = join('C:', 'FakeProgramFiles')
    const binDir = join(localAppData, 'OpenAI', 'Codex', 'bin')
    const binExe = join(binDir, '0123456789abcdef', 'codex.exe')
    const windowsApps = join(programFiles, 'WindowsApps')
    const linkedPkg = join(windowsApps, 'OpenAI.Codex_26.1210.5.0_x64__2p2nqsd0c76g0')
    const validPkg = join(windowsApps, 'OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0')
    const validExe = join(validPkg, 'app', 'resources', 'codex.exe')
    const envPkg = join('C:', 'CustomCodex')
    const envExe = join(envPkg, 'app', 'resources', 'codex.exe')
    const outsideExe = join('C:', 'Outside', 'codex.exe')

    const unlistableApps = fakeFs({
      dirs: {
        [binDir]: ['0123456789abcdef'],
        [windowsApps]: [],
      },
      files: {
        [binExe]: 1000,
      },
      unlistable: {
        [windowsApps]: 'EPERM',
      },
    })
    expect(codexAppProgram({
      env: { LOCALAPPDATA: localAppData, ProgramFiles: programFiles },
      platform: 'win32',
      ...unlistableApps,
    })).toBe(binExe)

    const withEnvOverride = fakeFs({
      dirs: {
        [binDir]: ['0123456789abcdef'],
        [windowsApps]: [],
        [envPkg]: ['app'],
        [join(envPkg, 'app')]: ['resources'],
      },
      files: {
        [binExe]: 1000,
        [envExe]: 2000,
      },
      unlistable: {
        [windowsApps]: 'EPERM',
      },
    })
    expect(codexAppProgram({
      env: { LOCALAPPDATA: localAppData, ProgramFiles: programFiles, CODEX_APP_DIR: envPkg },
      platform: 'win32',
      ...withEnvOverride,
    })).toBe(envExe)

    const unlistableBin = fakeFs({
      dirs: {
        [binDir]: [],
        [windowsApps]: [
          'OpenAI.Codex_26.1210.5.0_x64__2p2nqsd0c76g0',
          'OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0',
        ],
        [linkedPkg]: ['app'],
        [join(linkedPkg, 'app')]: ['resources'],
        [validPkg]: ['app'],
        [join(validPkg, 'app')]: ['resources'],
      },
      files: {
        [validExe]: 2000,
      },
      symlinks: {
        [join(linkedPkg, 'app', 'resources', 'codex.exe')]: 'file',
      },
      unlistable: {
        [binDir]: 'EACCES',
      },
    })
    expect(codexAppProgram({
      env: { LOCALAPPDATA: localAppData, ProgramFiles: programFiles },
      platform: 'win32',
      ...unlistableBin,
    })).toBe(validExe)

    const outsideReal = fakeFs({
      dirs: {
        [windowsApps]: ['OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0'],
        [validPkg]: ['app'],
        [join(validPkg, 'app')]: ['resources'],
      },
      files: {
        [validExe]: 2000,
      },
      realPaths: {
        [validExe]: outsideExe,
      },
    })
    expect(codexAppProgram({
      env: { ProgramFiles: programFiles },
      platform: 'win32',
      ...outsideReal,
    })).toBeNull()

    expect(codexAppProgram({
      env: { LOCALAPPDATA: localAppData, ProgramFiles: programFiles, CODEX_APP_DIR: envPkg },
      platform: 'linux',
      ...withEnvOverride,
    })).toBeNull()
  })

  it('uses a packaged Codex app for codexProgramFor and harness availability', () => {
    const programFiles = tempDir('mr-codex-pkg-pf-')
    const olderPkg = join(programFiles, 'WindowsApps', 'OpenAI.Codex_26.1208.1.0_x64__2p2nqsd0c76g0', 'app', 'resources', 'codex.exe')
    const newerPkg = join(programFiles, 'WindowsApps', 'OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0', 'app', 'resources', 'codex.exe')
    mkdirSync(dirname(olderPkg), { recursive: true })
    mkdirSync(dirname(newerPkg), { recursive: true })
    writeFileSync(olderPkg, '')
    writeFileSync(newerPkg, '')
    utimesSync(olderPkg, new Date(5000), new Date(5000))
    utimesSync(newerPkg, new Date(2000), new Date(2000))

    const env = { ProgramFiles: programFiles, PATH: '', Path: '' }
    expect(codexProgramFor('codex', 'codex', { env, platform: 'win32' })).toBe(newerPkg)
    expect(isHarnessAvailable('codex', {
      lanes: { codex: { cli: { harness: 'codex', bin: 'codex' } } },
      env,
      platform: 'win32',
    })).toBe(true)
  })
})

describe('POST /api/lanes/create', () => {
  it('refuses request without credentials with 401', async () => {
    const { url } = await startBridgeRig()
    const { status, body } = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Test', harness: 'claude', model: 'claude-haiku-5-5', confirmed: true }),
    })
    expect(status).toBe(401)
    expect(body).toEqual(ownerRefusal)
  })

  it('refuses unconfirmed create with 400', async () => {
    const { url } = await startBridgeRig()
    const { status, body } = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ name: 'Test', harness: 'claude', model: 'claude-haiku-5-5' }),
    })
    expect(status).toBe(400)
    expect(body.error).toBe(CONFIRM_CREATE_PROBLEM)
  })

  it('refuses empty name or name over 40 characters with 400 and one sentence', async () => {
    const { url } = await startBridgeRig()
    const emptyRes = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ name: '   ', harness: 'claude', model: 'claude-haiku-5-5', confirmed: true }),
    })
    expect(emptyRes.status).toBe(400)
    expect(emptyRes.body.error).toBe(NAME_LENGTH_PROBLEM)

    const longRes = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ name: 'A'.repeat(41), harness: 'claude', model: 'claude-haiku-5-5', confirmed: true }),
    })
    expect(longRes.status).toBe(400)
    expect(longRes.body.error).toBe(NAME_LENGTH_PROBLEM)
  })

  it('refuses unavailable harness, unlisted model or unlisted effort', async () => {
    const { url } = await startBridgeRig()

    const badHarness = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ name: 'Test', harness: 'unknown-harness', model: 'any', confirmed: true }),
    })
    expect(badHarness.status).toBe(400)
    expect(badHarness.body.error).toMatch(/^The harness unknown-harness is not available/)

    const badModel = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ name: 'Test', harness: 'claude', model: 'not-a-real-model', confirmed: true }),
    })
    expect(badModel.status).toBe(400)
    expect(badModel.body.error).toBe('The model not-a-real-model is not available for claude.')

    const badEffort = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ name: 'Test', harness: 'claude', model: 'claude-haiku-5-5', effort: 'ultra', confirmed: true }),
    })
    expect(badEffort.status).toBe(400)
    expect(badEffort.body.error).toBe(effortUnavailableProblem('ultra', 'claude'))
  })

  it('creates lane, saves to agents.json, updates active lanes and answers new lane', async () => {
    const { url, runsFolder, client } = await startBridgeRig()

    await client.setActiveLanes(['opencode', 'claude'])
    const beforeActive = await client.lanes()
    expect(beforeActive.chosen).toBe(true)

    const created = await client.createLane({
      name: 'Helper Claude',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      effort: 'medium',
      confirmed: true,
    })

    expect(created.key).toBe('claude-2')
    expect(created.name).toBe('Helper Claude')
    expect(created.harness).toBe('claude')
    expect(created.model).toBe('claude-haiku-5-5')
    expect(created.effort).toBe('medium')

    const file = readAgentsConfig(runsFolder)
    expect(file.agents.length).toBe(1)
    expect(file.agents[0].key).toBe('claude-2')

    const lanesRes = await client.lanes()
    const customRow = lanesRes.lanes.find((l) => l.key === 'claude-2')
    expect(customRow).toBeTruthy()
    expect(customRow.custom).toBe(true)
    expect(customRow.effort).toBe('medium')
    expect(customRow.active).toBe(true)
  })

  it('makes the first made lane the active choice so the room and Auto see it', async () => {
    const projectRoot = gitProject('mr-proj-choice-')
    writeFileSync(
      join(projectRoot, 'docs', 'agents', 'policy.json'),
      JSON.stringify({
        tiers: {
          small: [{ lane: 'owner', model: null, reasoning: null, provider: null }],
          medium: [{ lane: 'owner', model: null, reasoning: null, provider: null }],
          large: [{ lane: 'owner', model: null, reasoning: null, provider: null }],
        },
        limits: {
          runUsd: 0.25,
          issueUsd: 1,
          agentMonthlyUsd: 10,
          companyMonthlyUsd: 30,
          maxTurnsPerRun: 200,
          timeoutSec: 3600,
        },
        quotaSkipPercent: 90,
      })
    )
    const { url, runsFolder, client } = await startBridgeRig({ projectRoot, active: false, dynamicLanes: true })
    expect(readActiveLanesChoice(activeLanesFileFor(projectRoot, runsFolder))).toBeNull()

    const created = await client.createLane({
      name: 'Coder',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })
    expect(created.key).toBe('claude-2')
    expect(readActiveLanesChoice(activeLanesFileFor(projectRoot, runsFolder))).toEqual(['claude-2'])

    const agentsRes = await getJson(`${url}/api/control/agents`)
    expect(agentsRes.status).toBe(200)
    expect(agentsRes.body.some((agent) => agent.key === 'claude-2')).toBe(true)

    const autoRes = await getJson(`${url}/api/control/route/lane`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ task: 'Fix the typo in src/a.js.' }),
    })
    expect(autoRes.status).toBe(200)
    expect(autoRes.body.error).toBeUndefined()
  })

  it('keeps the existing active choice when it makes another lane', async () => {
    const { projectRoot, runsFolder, client } = await startBridgeRig()
    await client.setActiveLanes(['opencode', 'claude'])

    await client.createLane({
      name: 'Coder',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })

    const choice = readActiveLanesChoice(activeLanesFileFor(projectRoot, runsFolder))
    expect(choice).toContain('opencode')
    expect(choice).toContain('claude')
  })
})

describe('POST /api/lanes/:key/update', () => {
  it('refuses update without credentials, unconfirmed, or for lanes.json lane', async () => {
    const { url } = await startBridgeRig()

    const withoutOwner = await getJson(`${url}/api/lanes/claude/update`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'New Name', confirmed: true }),
    })
    expect(withoutOwner.status).toBe(401)

    const unconfirmed = await getJson(`${url}/api/lanes/claude/update`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ name: 'New Name' }),
    })
    expect(unconfirmed.status).toBe(400)

    const laneJsonRefusal = await getJson(`${url}/api/lanes/claude/update`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ name: 'New Name', confirmed: true }),
    })
    expect(laneJsonRefusal.status).toBe(400)
    expect(laneJsonRefusal.body.error).toBe(LANES_JSON_UPDATE_PROBLEM)
  })

  it('updates owner-made lane name, model and effort', async () => {
    const { client } = await startBridgeRig()

    const created = await client.createLane({
      name: 'Initial Name',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      effort: 'low',
      confirmed: true,
    })

    const updated = await client.updateLane({
      key: created.key,
      name: 'Updated Name',
      model: 'claude-sonnet-5-5',
      effort: 'high',
      confirmed: true,
    })

    expect(updated.name).toBe('Updated Name')
    expect(updated.model).toBe('claude-sonnet-5-5')
    expect(updated.effort).toBe('high')
  })

  it('saves a backup lane, reads it back, clears it, and refuses a bad one', async () => {
    const { client, runsFolder } = await startBridgeRig()
    const created = await client.createLane({
      name: 'Backup Lane',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })

    const saved = await client.updateLane({ key: created.key, fallback: 'opencode', confirmed: true })
    expect(saved.fallback).toBe('opencode')
    expect(await client.laneBackups()).toMatchObject({ [created.key]: 'opencode' })
    const file = join(runsFolder, 'agents.json')
    expect(JSON.parse(readFileSync(file, 'utf8')).agents.find((agent) => agent.key === created.key).fallback).toBe('opencode')

    for (const [fallback, sentence] of [
      [created.key, `The lane ${created.key} cannot name itself as its backup lane.`],
      ['orchestrator', 'The orchestrator lane cannot be a backup lane.'],
      ['nope', 'The backup lane nope is not in lanes.json.'],
    ]) {
      await expect(client.updateLane({ key: created.key, fallback, confirmed: true })).rejects.toThrow(sentence)
    }
    expect(await client.laneBackups()).toMatchObject({ [created.key]: 'opencode' })

    const cleared = await client.updateLane({ key: created.key, fallback: null, confirmed: true })
    expect(cleared.fallback).toBeUndefined()
    expect(await client.laneBackups()).not.toHaveProperty(created.key)
  })
})

describe('POST /api/lanes/:key/delete', () => {
  it('refuses delete for the orchestrator with 400', async () => {
    const { url } = await startBridgeRig()
    const res = await getJson(`${url}/api/lanes/orchestrator/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ confirmed: true }),
    })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe(LANES_JSON_DELETE_PROBLEM)
  })

  it('removes a lane from lanes.json in this project only and drops it from active lanes', async () => {
    const { url, client, runsFolder, projectRoot } = await startBridgeRig()
    await client.setActiveLanes(['opencode', 'claude'])

    const res = await getJson(`${url}/api/lanes/claude/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ confirmed: true }),
    })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, deleted: 'claude' })

    const file = readAgentsConfig(runsFolder)
    expect(file.agents).toEqual([])
    expect(file.removed).toEqual([])
    expect(readHiddenLanes(projectLanesFileFor(projectRoot, runsFolder))).toEqual(['claude'])

    const otherProject = tempDir('mr-other-project-')
    expect(readHiddenLanes(projectLanesFileFor(otherProject, runsFolder))).toEqual([])
    expect(Object.hasOwn(readAllLanes({ lanesJson: SAMPLE_LANES, runsFolder }), 'claude')).toBe(true)

    const lanesRes = await client.lanes()
    const claudeLane = lanesRes.lanes.find((l) => l.key === 'claude')
    expect(claudeLane.hidden).toBe(true)
    expect(claudeLane.active).toBe(false)
    const opencodeLane = lanesRes.lanes.find((l) => l.key === 'opencode')
    expect(opencodeLane.hidden).toBe(false)
    expect(opencodeLane.active).toBe(true)

    const family = await client.family()
    expect(family.nodes.some((node) => node.id === 'claude')).toBe(false)
    expect(family.nodes.some((node) => node.id === 'opencode')).toBe(true)

    const again = await getJson(`${url}/api/lanes/claude/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ confirmed: true }),
    })
    expect(again.status).toBe(404)

    await client.showLane({ key: 'claude', confirmed: true })
    expect(readHiddenLanes(projectLanesFileFor(projectRoot, runsFolder))).toEqual([])
    const shownLanes = await client.lanes()
    expect(shownLanes.lanes.find((l) => l.key === 'claude').hidden).toBe(false)
  })

  it('creates a lane after a project remove and leaves the project hidden list alone', async () => {
    const { client, runsFolder, projectRoot } = await startBridgeRig()
    await client.deleteLane({ key: 'claude', confirmed: true })

    const created = await client.createLane({
      name: 'Helper Claude',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })
    expect(created.key).toBe('claude-2')
    const file = readAgentsConfig(runsFolder)
    expect(file.removed).toEqual([])
    expect(file.agents.map((agent) => agent.key)).toEqual(['claude-2'])
    expect(readHiddenLanes(projectLanesFileFor(projectRoot, runsFolder))).toEqual(['claude'])
  })

  it('moves an old removed list into this project hidden list when the bridge starts', async () => {
    const runs = tempDir('mr-move-removed-')
    saveAgentsConfig(runs, {
      agents: [
        {
          key: 'claude-2',
          name: 'Helper Claude',
          harness: 'claude',
          model: 'claude-haiku-5-5',
          createdAt: '2026-10-25T10:00:00.000Z',
        },
      ],
      removed: ['claude', 'opencode2'],
    })
    const lines = []
    const log = vi.spyOn(console, 'log').mockImplementation((line) => lines.push(String(line)))
    try {
      const { projectRoot } = await startBridgeRig({ runsFolder: runs })
      expect(readAgentsConfig(runs).removed).toEqual([])
      expect(readAgentsConfig(runs).agents.map((agent) => agent.key)).toEqual(['claude-2'])
      expect(readHiddenLanes(projectLanesFileFor(projectRoot, runs))).toEqual(['claude', 'opencode2'])

      const moved = lines.filter((line) => line.startsWith('Moved '))
      expect(moved).toHaveLength(1)
      expect(moved[0]).toContain('claude, opencode2')
    } finally {
      log.mockRestore()
    }
  })

  it('keeps starting when this project hidden lane file cannot be written', async () => {
    const runs = tempDir('mr-move-blocked-')
    saveAgentsConfig(runs, {
      agents: [],
      removed: ['claude', 'opencode2'],
    })
    const projectRoot = gitProject('mr-proj-blocked-')
    mkdirSync(projectLanesFileFor(projectRoot, runs), { recursive: true })
    const lines = []
    const log = vi.spyOn(console, 'log').mockImplementation((line) => lines.push(String(line)))
    try {
      const { url } = await startBridgeRig({ projectRoot, runsFolder: runs })
      const health = await getJson(`${url}/api/health`)
      expect(health.status).toBe(200)

      const failed = lines.filter((line) => line.startsWith('Could not move the old removed lanes: '))
      expect(failed).toHaveLength(1)
      expect(failed[0]).toContain('EISDIR')
      expect(readAgentsConfig(runs).removed).toEqual(['claude', 'opencode2'])
    } finally {
      log.mockRestore()
    }
  })

  it('refuses delete for running lane with 409', async () => {
    const runs = tempDir('mr-running-')
    saveAgentsConfig(runs, {
      agents: [
        {
          key: 'claude-2',
          name: 'Running Claude',
          harness: 'claude',
          model: 'claude-haiku-5-5',
          effort: 'low',
          createdAt: '2026-10-25T10:00:00.000Z',
        },
      ],
    })
    let statusSent = 0
    let bodySent = null
    const api = createAgentsConfigApi({
      resolveOwner: fakeResolveOwner,
      runsFolder: runs,
      isWorking: (key) => key === 'claude-2',
      sendJson: (req, res, status, body) => {
        statusSent = status
        bodySent = body
      },
      readJsonBody: async () => ({ confirmed: true }),
    })

    const handled = await api.handle(
      { method: 'POST', headers: fakeOwnerHeaders },
      {},
      new URL('http://localhost:5173/api/lanes/claude-2/delete')
    )
    expect(handled).toBe(true)
    expect(statusSent).toBe(409)
    expect(bodySent.error).toBe(laneRunningProblem('claude-2'))
  })

  it('deletes an owner-made lane for every project', async () => {
    const { client, runsFolder, projectRoot } = await startBridgeRig()
    await client.setActiveLanes(['opencode', 'claude'])

    const created = await client.createLane({
      name: 'To Delete',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })

    const delRes = await client.deleteLane({ key: created.key, confirmed: true })
    expect(delRes.ok).toBe(true)

    const file = readAgentsConfig(runsFolder)
    expect(file.agents.some((a) => a.key === created.key)).toBe(false)
    expect(file.removed).toEqual([])
    expect(readHiddenLanes(projectLanesFileFor(projectRoot, runsFolder))).toEqual([])

    const otherProject = tempDir('mr-other-project-')
    expect(readHiddenLanes(projectLanesFileFor(otherProject, runsFolder))).toEqual([])
    expect(Object.hasOwn(readAllLanes({ lanesJson: SAMPLE_LANES, runsFolder }), created.key)).toBe(false)

    const lanesRes = await client.lanes()
    expect(lanesRes.lanes.some((l) => l.key === created.key)).toBe(false)
  })

  it('does not give a deleted lane key to a new lane', async () => {
    const { client, runsFolder } = await startBridgeRig()
    const first = await client.createLane({
      name: 'First OpenCode',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      confirmed: true,
    })
    expect(first.key).toBe('opencode-3')

    await client.deleteLane({ key: first.key, confirmed: true })

    const second = await client.createLane({
      name: 'Second OpenCode',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      confirmed: true,
    })
    expect(second.key).toBe('opencode-4')
    expect(readAgentsConfig(runsFolder).agents.map((agent) => agent.key)).toEqual(['opencode-4'])
    expect(readAgentsConfig(runsFolder).allocated.opencode).toBe(4)
  })

  it('keeps the deleted key out of use after a bridge restart and keeps existing keys', async () => {
    const projectRoot = gitProject('mr-proj-restart-')
    const runsFolder = tempDir('mr-runs-restart-')
    const firstBridge = await startBridgeRig({ projectRoot, runsFolder })
    const first = await firstBridge.client.createLane({
      name: 'First OpenCode',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      confirmed: true,
    })
    const kept = await firstBridge.client.createLane({
      name: 'Kept Claude',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })
    expect(first.key).toBe('opencode-3')
    expect(kept.key).toBe('claude-2')

    await firstBridge.client.deleteLane({ key: first.key, confirmed: true })
    await firstBridge.bridge.stop()

    const secondBridge = await startBridgeRig({ projectRoot, runsFolder })
    expect(readAgentsConfig(runsFolder).agents.map((agent) => agent.key)).toEqual(['claude-2'])

    const remade = await secondBridge.client.createLane({
      name: 'Second OpenCode',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      confirmed: true,
    })
    expect(remade.key).toBe('opencode-4')

    const next = await secondBridge.client.createLane({
      name: 'Next Claude',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })
    expect(next.key).toBe('claude-3')
    expect(readAgentsConfig(runsFolder).agents.map((agent) => agent.key)).toEqual([
      'claude-2',
      'opencode-4',
      'claude-3',
    ])
  })

  it('starts an old configuration from its entries and kept run records', async () => {
    const runs = tempDir('mr-runs-floor-')
    saveAgentsConfig(runs, {
      agents: [
        {
          key: 'claude-2',
          name: 'Saved Claude',
          harness: 'claude',
          model: 'claude-haiku-5-5',
          createdAt: '2026-10-25T10:00:00.000Z',
        },
      ],
    })
    writeFileSync(
      join(runs, 'runs.jsonl'),
      `${JSON.stringify({ lane: 'claude-5', startedAt: '2026-10-25T10:00:00.000Z' })}\n`
    )

    const { client } = await startBridgeRig({ runsFolder: runs })
    const created = await client.createLane({
      name: 'From Records',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })
    expect(created.key).toBe('claude-6')
    expect(readAgentsConfig(runs).allocated).toEqual({ claude: 6 })
  })

  it('sends agents notice on create, update and delete', async () => {
    const { url, client } = await startBridgeRig()
    const notices = []
    const controller = new AbortController()
    cleanups.push(() => controller.abort())

    const response = await fetch(`${url}/events`, { signal: controller.signal })
    const decoder = new TextDecoder()
    let buffer = ''
    ;(async () => {
      try {
        for await (const chunk of response.body) {
          buffer += decoder.decode(chunk, { stream: true })
          let cut = buffer.indexOf('\n\n')
          while (cut !== -1) {
            const block = buffer.slice(0, cut)
            buffer = buffer.slice(cut + 2)
            cut = buffer.indexOf('\n\n')
            const lines = block.split('\n')
            if (lines.some((l) => l.trim() === 'event: change')) {
              const dataLine = lines.find((l) => l.startsWith('data: '))
              if (dataLine) {
                try {
                  notices.push(JSON.parse(dataLine.slice(6)))
                } catch {}
              }
            }
          }
        }
      } catch {}
    })()

    const created = await client.createLane({
      name: 'Notice Lane',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })

    await waitFor(() => notices.some((n) => n.topic === 'agents'), { what: 'agents notice on create' })

    const countBeforeUpdate = notices.filter((n) => n.topic === 'agents').length

    await client.updateLane({
      key: created.key,
      name: 'Notice Lane Renamed',
      confirmed: true,
    })

    await waitFor(() => notices.filter((n) => n.topic === 'agents').length > countBeforeUpdate, {
      what: 'agents notice on update',
    })

    const countBeforeDelete = notices.filter((n) => n.topic === 'agents').length

    await client.deleteLane({
      key: created.key,
      confirmed: true,
    })

    await waitFor(() => notices.filter((n) => n.topic === 'agents').length > countBeforeDelete, {
      what: 'agents notice on delete',
    })

    await waitFor(() => notices.some((n) => n.topic === 'family'), {
      what: 'family notice on delete',
    })
  })
})

describe('overlapping lane writes', () => {
  it('keeps a lane created while a delete holds its body open', async () => {
    const runs = tempDir('mr-overlap-delete-')
    saveAgentsConfig(runs, { agents: [{ ...OLD_OPENCODE }] })
    const { api, held } = overlapApi(runs, gitProject('mr-overlap-delete-proj-'))

    const deleting = heldDeleteRequest(api, held, '/api/lanes/opencode-2/delete')
    await deleting.read

    const created = await sendBody(api, '/api/lanes/create', {
      name: 'New OpenCode',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      confirmed: true,
    })
    expect(created.status).toBe(200)
    expect(created.body.key).toBe('opencode-3')

    deleting.req.end(JSON.stringify({ confirmed: true }))
    await deleting.done
    expect(deleting.req.reply.status).toBe(200)

    const config = readAgentsConfig(runs)
    expect(config.agents.map((agent) => agent.key)).toEqual(['opencode-3'])
    expect(config.allocated.opencode).toBe(3)

    const next = await sendBody(api, '/api/lanes/create', {
      name: 'Next OpenCode',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      confirmed: true,
    })
    expect(next.body.key).toBe('opencode-4')
    expect(readAgentsConfig(runs).allocated.opencode).toBe(4)
  })

  it('keeps a lane created while an update holds its body open', async () => {
    const runs = tempDir('mr-overlap-update-')
    saveAgentsConfig(runs, { agents: [{ ...OLD_OPENCODE }] })
    const { api, held } = overlapApi(runs, gitProject('mr-overlap-update-proj-'))

    const updating = heldDeleteRequest(api, held, '/api/lanes/opencode-2/update')
    await updating.read

    const created = await sendBody(api, '/api/lanes/create', {
      name: 'New OpenCode',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      confirmed: true,
    })
    expect(created.status).toBe(200)
    expect(created.body.key).toBe('opencode-3')

    updating.req.end(JSON.stringify({ name: 'Renamed OpenCode', confirmed: true }))
    await updating.done
    expect(updating.req.reply.status).toBe(200)

    const config = readAgentsConfig(runs)
    expect(config.agents.map((agent) => agent.key)).toEqual(['opencode-2', 'opencode-3'])
    expect(config.agents.find((agent) => agent.key === 'opencode-2').name).toBe('Renamed OpenCode')
    expect(config.allocated.opencode).toBe(3)

    const next = await sendBody(api, '/api/lanes/create', {
      name: 'Next OpenCode',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      confirmed: true,
    })
    expect(next.body.key).toBe('opencode-4')
    expect(readAgentsConfig(runs).allocated.opencode).toBe(4)
  })
})

describe('lane runs of made lanes', () => {
  it('starts a brief run for a made lane that is not in lanes.json', async () => {
    const { client } = await startBridgeRig({ projectRoot: REPO_ROOT })
    await client.createLane({
      name: 'Claude Made',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      confirmed: true,
    })

    const started = await client.startRun('claude-2', ['P100'])
    expect(started.lane).toBe('claude-2')
  })

  it('runs made lane on project with fake runner and passes effort as reasoning', async () => {
    const runnerDir = tempDir('mr-runner-')
    const outRecord = join(runnerDir, 'runner-args.json')
    const runnerPath = writeFakeRunner(runnerDir, outRecord)

    const { client, projectRoot } = await startBridgeRig({ runnerPath })
    await client.createLane({
      name: 'Claude Runner',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      effort: 'high',
      confirmed: true,
    })

    const runRes = await client.startRun('claude-2', {
      task: 'Check the files',
      worktree: true,
    })

    expect(runRes.lane).toBe('claude-2')
    const recorded = await waitFor(() => {
      try {
        return JSON.parse(readFileSync(outRecord, 'utf8'))
      } catch {
        return null
      }
    }, { what: 'fake runner to write args' })
    expect(recorded).toContain('claude-2')
    expect(recorded).toContain('--project')
    expect(recorded).toContain(projectRoot)
    expect(recorded).toContain('--task')
    expect(recorded).toContain('Check the files')
    expect(recorded).toContain('--worktree')
    expect(recorded).toContain('--reasoning')
    expect(recorded).toContain('high')
  })
})

describe('mock client integration', () => {
  it('provides harnesses with claude and opencode available, agy not', async () => {
    const mock = createMockClient()
    const harnesses = await mock.harnesses()
    const claude = harnesses.find((h) => h.key === 'claude')
    const opencode = harnesses.find((h) => h.key === 'opencode')
    const agy = harnesses.find((h) => h.key === 'agy')

    expect(claude.available).toBe(true)
    expect(claude.models.length).toBe(2)
    expect(opencode.available).toBe(true)
    expect(opencode.models.length).toBe(2)
    expect(agy.available).toBe(false)
  })

  it('creates, updates and deletes made lanes through mock', async () => {
    const mock = createMockClient()
    const created = await mock.createLane({
      name: 'Mock Agent',
      harness: 'claude',
      model: 'claude-haiku-5-5',
      effort: 'medium',
      confirmed: true,
    })
    expect(created.key).toBe('claude-2')
    expect(created.custom).toBe(true)

    const updated = await mock.updateLane({
      key: 'claude-2',
      name: 'Updated Mock',
      fallback: 'opencode',
      confirmed: true,
    })
    expect(updated.name).toBe('Updated Mock')
    expect(await mock.laneBackups()).toEqual({ 'claude-2': 'opencode' })
    await expect(mock.updateLane({ key: 'claude-2', fallback: 'claude-2', confirmed: true })).rejects.toThrow(
      'The lane claude-2 cannot name itself as its backup lane.'
    )

    const del = await mock.deleteLane({ key: 'claude-2', confirmed: true })
    expect(del.ok).toBe(true)
  })
})

describe('seat action lines on POST /api/lanes/create', () => {
  it('adds one chat-only line to the acting orchestrator conversation, and none for owner or refusals', async () => {
    const { bridge, url, projectRoot, runsFolder } = await startBridgeRig({ active: false })
    writeActiveLanes(activeLanesFileFor(projectRoot, runsFolder), ['claude'])
    const sub = {
      id: 'sub-claude',
      name: 'Sub Claude',
      harness: 'claude',
      model: 'sonnet',
      lanes: [],
      scope: ['server/**'],
      restricted: false,
      setBy: 'owner',
    }
    const ladderRes = await getJson(`${url}/api/orchestrator/ladder`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ confirmed: true, by: 'owner', ladder: { subs: [sub] } }),
    })
    expect(ladderRes.status).toBe(200)

    writeSeats(seatsFileFor(projectRoot, runsFolder), {
      rings: [4, 3],
      grants: {
        orchestrator: { lanes: 2, subs: 0 },
        'sub-claude': { lanes: 2, subs: 0 },
      },
    })

    const mainToken = bridge.orchestrators().token('orchestrator')
    const subToken = bridge.orchestrators().token('sub-claude')

    const mainCreate = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-machineroom-orchestrator': mainToken },
      body: JSON.stringify({ name: 'Main Helper', harness: 'claude', mode: 'auto', model: 'claude-haiku-5-5', confirmed: true }),
    })
    expect(mainCreate.status).toBe(200)
    expect(mainCreate.body.key).toBe('claude-2')

    const mainMessages = bridge.orchestrators().find('orchestrator').answer().messages
    expect(mainMessages).toHaveLength(1)
    expect(mainMessages[0]).toMatchObject({
      from: 'room',
      chatOnly: true,
      text: 'Made lane Main Helper (claude-2) on ring 0: 2 of 4 seats taken.',
    })
    expect(bridge.orchestrators().find('sub-claude').answer().messages).toEqual([])

    const subCreate = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-machineroom-orchestrator': subToken },
      body: JSON.stringify({ name: 'Sub Helper', harness: 'claude', mode: 'auto', model: 'claude-haiku-5-5', confirmed: true }),
    })
    expect(subCreate.status).toBe(200)
    expect(subCreate.body.key).toBe('claude-3')

    const subMessages = bridge.orchestrators().find('sub-claude').answer().messages
    expect(subMessages).toHaveLength(1)
    expect(subMessages[0]).toMatchObject({
      from: 'room',
      chatOnly: true,
      text: 'Made lane Sub Helper (claude-3) on ring 1: 2 of 3 seats taken.',
    })
    expect(bridge.orchestrators().find('orchestrator').answer().messages).toHaveLength(1)

    const ownerCreate = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...await ownerHeadersFor(url) },
      body: JSON.stringify({ name: 'Owner Helper', harness: 'claude', model: 'claude-haiku-5-5', confirmed: true }),
    })
    expect(ownerCreate.status).toBe(200)
    expect(bridge.orchestrators().find('orchestrator').answer().messages).toHaveLength(1)
    expect(bridge.orchestrators().find('sub-claude').answer().messages).toHaveLength(1)

    const refusedCreate = await getJson(`${url}/api/lanes/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-machineroom-orchestrator': mainToken },
      body: JSON.stringify({ name: 'Wrong Harness', harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', confirmed: true }),
    })
    expect(refusedCreate.status).toBe(409)
    expect(bridge.orchestrators().find('orchestrator').answer().messages).toHaveLength(1)
    expect(bridge.orchestrators().find('sub-claude').answer().messages).toHaveLength(1)
  })
})
