import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ALL_CHECKS_PASSED,
  NEXT_STEP,
  PROJECT_READ_LIMIT_MS,
  READY_MEANS,
  checksPassedLine,
  doctorSettings,
  openBrowser,
  openCommand,
  runDoctor,
  runDoctorWithProject,
  upArgs,
  upBlock,
} from '../server/doctor.js'
import { createBridge, FOLDER_SHAPE, readTree } from '../server/index.js'
import { printedRunsFolder } from '../server/printed-path.js'
import { gitPath } from '../server/programPath.js'
import { withLanePrograms } from './helpers/lanePrograms.js'
import { makeTempDir } from './helpers/tempRoot.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const BIN = join(root, 'bin', 'machine-room.mjs')
const MACHINEROOM_BIN = join(root, 'bin', 'machineroom.mjs')
const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop()
    try {
      await cleanup()
    } catch {}
  }
})

function makeFolder(prefix) {
  const folder = makeTempDir(prefix)
  cleanups.push(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return folder
}

function writeLanes(lanes) {
  const folder = makeFolder('machine-room-doctor-lanes-')
  const file = join(folder, 'lanes.json')
  writeFileSync(file, JSON.stringify(lanes))
  return file
}

function makeDist(withIndex = true) {
  const dist = join(makeFolder('machine-room-doctor-dist-'), 'dist')
  mkdirSync(dist, { recursive: true })
  if (withIndex) writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Room</title>')
  return dist
}

function doctorOptions(options = {}) {
  const project = makeFolder('machine-room-doctor-project-')
  const runs = join(makeFolder('machine-room-doctor-runs-'), 'machineroom-runs')
  return {
    projectRoot: project,
    runsFolder: runs,
    dist: makeDist(),
    lanesFile: writeLanes({
      opencode: { name: 'OpenCode', cli: { harness: 'opencode', bin: process.execPath } },
    }),
    env: process.env,
    ...options,
  }
}

function doctor(options = {}) {
  return runDoctor(doctorOptions(options))
}

function failures(lines) {
  return lines.filter((line) => line.startsWith('FAIL '))
}

function childEnv(temp) {
  const env = { ...process.env }
  delete env.PROJECT_ROOT
  delete env.PORT
  delete env.MACHINEROOM_LANES
  delete env.MACHINEROOM_SESSIONS
  delete env.MACHINEROOM_RUNS
  env.TEMP = temp
  env.XDG_STATE_HOME = join(temp, 'state')
  env.HOME = join(temp, 'home')
  return withLanePrograms(env, temp)
}

function runBin(args, env, bin = BIN) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [bin, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    cleanups.push(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill()
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      rejectRun(new Error('the doctor bin did not exit'))
    }, 15000)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      rejectRun(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      resolveRun({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

describe('machine-room doctor', () => {
  it('passes the folder, git, the runs folder and the lane programs', () => {
    const project = makeFolder('machine-room-doctor-project-')
    writeFileSync(join(project, 'AGENTS.md'), '# Guide')
    const base = makeFolder('machine-room-doctor-runs-')
    const runs = join(base, 'machineroom-runs')
    const lanes = writeLanes({
      opencode: { name: 'OpenCode', cli: { harness: 'opencode', bin: process.execPath } },
      claude: { name: 'Claude Code', cli: { harness: 'claude', bin: '%NODE_BIN%' } },
    })
    const env = { ...process.env, NODE_BIN: process.execPath, TEMP: process.env.TEMP || tmpdir() }
    const result = runDoctor({
      projectRoot: project,
      runsFolder: runs,
      dist: makeDist(),
      lanesFile: lanes,
      env,
    })

    expect(result.exitCode).toBe(0)
    expect(failures(result.lines)).toEqual([])
    expect(result.lines).toHaveLength(9)
    expect(result.lines[0]).toContain('The project folder')
    expect(result.lines[1]).toContain('Git is found at')
    expect(result.lines[2]).toBe('warn This folder is not a git repository. Source control stays empty. Run git init here to fill it.')
    expect(result.lines[3]).toBe('ok The project has an agent guide: AGENTS.md.')
    expect(result.lines[4]).toContain('The built viewer is ready')
    expect(result.lines[5]).toBe(`ok Node ${process.versions.node} is new enough.`)
    expect(result.lines[6]).toBe(`ok The runs folder ${printedRunsFolder(runs, env)} is ready.`)
    expect(result.lines[6]).toContain('%TEMP%')
    expect(result.lines[6]).not.toContain(runs)
    expect(result.lines[7]).toContain('The OpenCode lane starts from')
    expect(result.lines[8]).toContain('The Claude Code lane starts from')
    expect(statSync(runs).isDirectory()).toBe(true)

    const old = runDoctor({ projectRoot: project, runsFolder: runs, dist: makeDist(), lanesFile: lanes, env, nodeVersion: '18.19.1', platform: 'linux' })
    expect(old.exitCode).toBe(1)
    expect(old.lines[5]).toMatch(/^FAIL Node 18\.19\.1 is too old\. MachineRoom needs Node \d+ or newer\. Linux Mint 22/)
  })

  it('masks the profile folder in every path it prints', () => {
    const profile = makeFolder('machine-room-doctor-profile-')
    const project = join(profile, 'project')
    const runs = join(profile, 'runs')
    const dist = join(profile, 'dist')
    const binFolder = join(profile, 'bin')
    const bin = join(binFolder, process.platform === 'win32' ? 'node.exe' : 'node')
    const lanes = join(profile, 'lanes.json')
    mkdirSync(project, { recursive: true })
    mkdirSync(dist, { recursive: true })
    mkdirSync(binFolder, { recursive: true })
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Room</title>')
    writeFileSync(bin, '')
    writeFileSync(lanes, JSON.stringify({
      opencode: { name: 'OpenCode', cli: { harness: 'opencode', bin } },
    }))
    const env = { ...process.env, HOME: profile, USERPROFILE: profile }

    const result = runDoctor({ projectRoot: project, runsFolder: runs, dist, lanesFile: lanes, env })

    expect(result.exitCode).toBe(0)
    expect(result.lines.every((line) => !line.includes(profile))).toBe(true)
    expect(printedRunsFolder(bin, env)).not.toBe(bin)
    expect(result.lines).toContain(`ok The OpenCode lane starts from ${printedRunsFolder(bin, env)}.`)
    expect(result.lines).toContain(`ok The project folder ${printedRunsFolder(project, env)} exists.`)
    expect(result.lines).toContain(`ok The runs folder ${printedRunsFolder(runs, env)} is ready.`)
    expect(result.lines).toContain(`ok The built viewer is ready in ${printedRunsFolder(dist, env)}.`)

    const missingLanes = join(profile, 'missing-lanes.json')
    const missing = runDoctor({ projectRoot: project, runsFolder: runs, dist, lanesFile: missingLanes, env })
    expect(missing.exitCode).toBe(1)
    expect(missing.lines).toContain(`FAIL The lane file ${printedRunsFolder(missingLanes, env)} could not be read.`)
    expect(missing.lines.every((line) => !line.includes(profile))).toBe(true)
  })

  it('checks the runs folder MACHINEROOM_RUNS names', () => {
    const project = makeFolder('machine-room-doctor-project-')
    const runs = join(makeFolder('machine-room-doctor-runs-'), 'named-runs')
    const lanes = writeLanes({})
    const env = { ...process.env, MACHINEROOM_RUNS: runs, TEMP: process.env.TEMP || tmpdir() }

    expect(doctorSettings({}, env).runsFolder).toBe(resolve(runs))
    const result = runDoctor({ projectRoot: project, dist: makeDist(), lanesFile: lanes, env })
    expect(result.lines).toContain(`ok The runs folder ${printedRunsFolder(runs, env)} is ready.`)
    const runsLine = result.lines.find((line) => line.startsWith('ok The runs folder '))
    expect(runsLine).toContain('%TEMP%')
    expect(runsLine).not.toContain(runs)
  })

  it('fails a project folder that does not exist', () => {
    const project = makeFolder('machine-room-doctor-project-')
    const result = doctor({ projectRoot: join(project, 'missing') })

    expect(result.exitCode).toBe(1)
    expect(failures(result.lines)).toHaveLength(1)
    expect(failures(result.lines)[0]).toContain('does not exist')
  })

  it('fails a project path that is a file', () => {
    const project = makeFolder('machine-room-doctor-project-')
    const file = join(project, 'notes.txt')
    writeFileSync(file, 'x')
    const result = doctor({ projectRoot: file })

    expect(result.exitCode).toBe(1)
    expect(failures(result.lines)).toEqual([`FAIL The project folder ${printedRunsFolder(file)} is not a folder.`])
    expect(failures(result.lines)[0]).toContain('%TEMP%')
    expect(failures(result.lines)[0]).not.toContain(file)
  })

  it('fails when git is not on the PATH', () => {
    const result = doctor({ env: { PATH: '' } })

    expect(result.exitCode).toBe(1)
    expect(failures(result.lines)).toContain('FAIL Git is not on the PATH.')
  })

  it('warns when the project is not a git repository without failing', () => {
    const result = doctor()

    expect(result.exitCode).toBe(0)
    expect(result.lines).toContain(
      'warn This folder is not a git repository. Source control stays empty. Run git init here to fill it.'
    )
  })

  it('does not warn inside a git repository', () => {
    const project = makeFolder('machine-room-doctor-project-')
    mkdirSync(join(project, '.git'))
    const result = doctor({ projectRoot: project })

    expect(result.exitCode).toBe(0)
    expect(result.lines.join('\n')).not.toContain('not a git repository')

    const sub = join(project, 'src')
    mkdirSync(sub)
    const nested = doctor({ projectRoot: sub })
    expect(nested.exitCode).toBe(0)
    expect(nested.lines.join('\n')).not.toContain('not a git repository')
  })

  it('fails when the built viewer is missing and names the build command', () => {
    const dist = makeDist(false)
    const result = doctor({ dist })

    expect(result.exitCode).toBe(1)
    expect(failures(result.lines)).toHaveLength(1)
    expect(failures(result.lines)[0]).toContain('The built viewer is missing')
    expect(failures(result.lines)[0]).toContain('index.html')
    expect(failures(result.lines)[0]).toContain(`Run npm run build in ${printedRunsFolder(root)}.`)
    expect(failures(result.lines)[0]).toContain('%TEMP%')
    expect(failures(result.lines)[0]).not.toContain(dist)
  })

  it('fails a lane program that was not found', () => {
    const project = makeFolder('machine-room-doctor-project-')
    const runs = join(makeFolder('machine-room-doctor-runs-'), 'machineroom-runs')
    const missing = join(project, 'no-such-program.exe')
    const lanes = writeLanes({
      opencode: { name: 'OpenCode', cli: { harness: 'opencode', bin: process.execPath } },
      opencode2: { name: 'OpenCode 2', cli: { harness: 'opencode', bin: missing } },
    })
    const result = runDoctor({ projectRoot: project, runsFolder: runs, dist: makeDist(), lanesFile: lanes, env: process.env })

    expect(result.exitCode).toBe(1)
    expect(failures(result.lines)).toEqual([
      `FAIL The OpenCode 2 lane program was not found: ${printedRunsFolder(missing)}.`,
    ])
    expect(failures(result.lines)[0]).toContain('%TEMP%')
    expect(failures(result.lines)[0]).not.toContain(missing)
  })

  it('starts a Codex lane from the app program when codex is not on PATH', () => {
    const project = makeFolder('machine-room-doctor-project-')
    const runs = join(makeFolder('machine-room-doctor-runs-'), 'machineroom-runs')
    const localAppData = makeFolder('machine-room-doctor-codex-')
    const program = join(localAppData, 'OpenAI', 'Codex', 'bin', '0123456789abcdef', 'codex.exe')
    mkdirSync(dirname(program), { recursive: true })
    writeFileSync(program, '')
    const gitFolder = dirname(gitPath())
    const env = { ...process.env, LOCALAPPDATA: localAppData, PATH: gitFolder, Path: gitFolder }
    const lanes = writeLanes({
      codex: { name: 'Codex', cli: { harness: 'codex', bin: 'codex' } },
    })
    const result = runDoctor({
      projectRoot: project,
      runsFolder: runs,
      dist: makeDist(),
      lanesFile: lanes,
      env,
      platform: 'win32',
    })

    expect(result.exitCode).toBe(0)
    expect(failures(result.lines)).toEqual([])
    expect(result.lines).toContain(`ok The Codex lane starts from ${printedRunsFolder(program, env)}.`)
  })

  it('fails a lane program whose environment variable is not set', () => {
    const project = makeFolder('machine-room-doctor-project-')
    const runs = join(makeFolder('machine-room-doctor-runs-'), 'machineroom-runs')
    const lanes = writeLanes({
      opencode: { name: 'OpenCode', cli: { harness: 'opencode', bin: join('%MACHINEROOM_MISSING_BIN%', 'opencode.exe') } },
    })
    const env = { ...process.env }
    delete env.MACHINEROOM_MISSING_BIN
    const result = runDoctor({ projectRoot: project, runsFolder: runs, dist: makeDist(), lanesFile: lanes, env })

    expect(result.exitCode).toBe(1)
    expect(failures(result.lines)).toHaveLength(1)
    expect(failures(result.lines)[0]).toContain('The OpenCode lane program cannot start.')
    expect(failures(result.lines)[0]).toContain('The environment variable MACHINEROOM_MISSING_BIN is not set.')
  })

  it('keeps a retired lane out of the checks', () => {
    const project = makeFolder('machine-room-doctor-project-')
    const runs = join(makeFolder('machine-room-doctor-runs-'), 'machineroom-runs')
    const lanes = writeLanes({
      hermes: { name: 'Hermes', retired: true, cli: { harness: 'hermes', bin: join(project, 'gone.exe') } },
      opencode: { name: 'OpenCode', cli: { harness: 'opencode', bin: process.execPath } },
    })
    const result = runDoctor({ projectRoot: project, runsFolder: runs, dist: makeDist(), lanesFile: lanes, env: { ...process.env } })

    expect(result.exitCode).toBe(0)
    expect(result.lines.join('\n')).not.toContain('Hermes')
  })

  it('fails a lane file that is missing, broken or not a list', () => {
    const project = makeFolder('machine-room-doctor-project-')
    const runs = join(makeFolder('machine-room-doctor-runs-'), 'machineroom-runs')
    const folder = makeFolder('machine-room-doctor-lanes-')

    const missing = runDoctor({ projectRoot: project, runsFolder: runs, dist: makeDist(), lanesFile: join(folder, 'gone.json'), env: { ...process.env } })
    expect(missing.exitCode).toBe(1)
    expect(failures(missing.lines)[0]).toContain('could not be read')

    const brokenPath = join(folder, 'broken.json')
    writeFileSync(brokenPath, '{')
    const broken = runDoctor({ projectRoot: project, runsFolder: runs, dist: makeDist(), lanesFile: brokenPath, env: { ...process.env } })
    expect(broken.exitCode).toBe(1)
    expect(failures(broken.lines)[0]).toContain('is not JSON')

    const listPath = join(folder, 'list.json')
    writeFileSync(listPath, '[]')
    const list = runDoctor({ projectRoot: project, runsFolder: runs, dist: makeDist(), lanesFile: listPath, env: { ...process.env } })
    expect(list.exitCode).toBe(1)
    expect(failures(list.lines)[0]).toContain('is not a list of lanes')
  })

  it('fails a runs path that is a file', () => {
    const project = makeFolder('machine-room-doctor-project-')
    const base = makeFolder('machine-room-doctor-runs-')
    const file = join(base, 'runs.txt')
    writeFileSync(file, 'x')
    const result = doctor({ projectRoot: project, runsFolder: file })

    expect(result.exitCode).toBe(1)
    expect(failures(result.lines)).toEqual([`FAIL The runs folder ${printedRunsFolder(file)} is not a folder.`])
    expect(failures(result.lines)[0]).toContain('%TEMP%')
    expect(failures(result.lines)[0]).not.toContain(file)
  })
})

describe('the doctor summary', () => {
  it('names the number of warnings and keeps the plain line for none', () => {
    expect(checksPassedLine(0)).toBe(ALL_CHECKS_PASSED)
    expect(checksPassedLine(1)).toBe('All checks passed, 1 warning.')
    expect(checksPassedLine(2)).toBe('All checks passed, 2 warnings.')
  })

  it('counts a warning without failing the checks', () => {
    const project = makeFolder('machine-room-doctor-project-')
    writeFileSync(join(project, 'AGENTS.md'), '# Guide')
    const result = doctor({ projectRoot: project })

    expect(result.exitCode).toBe(0)
    expect(result.warnings).toBe(1)
  })
})

describe('the doctor project read', () => {
  it('reads the project with the reader /api/tree uses', async () => {
    const options = doctorOptions()
    mkdirSync(join(options.projectRoot, 'src'))
    writeFileSync(join(options.projectRoot, 'README.md'), 'x')
    writeFileSync(join(options.projectRoot, 'src', 'a.js'), 'x')
    writeFileSync(join(options.projectRoot, 'src', 'b.js'), 'x')

    const result = await runDoctorWithProject(options)

    expect(result.project).toEqual({ ok: true, text: 'The project holds 3 files in 2 folders.' })
    expect(result.lines[1]).toBe('ok The project holds 3 files in 2 folders.')
    expect(result.exitCode).toBe(0)
  })

  it('puts the project line under the folder line and before git', async () => {
    const readProject = async () => ({ files: ['docs/one.md', 'docs/two.md', 'README.md'] })
    const result = await runDoctorWithProject(doctorOptions({ readProject }))

    expect(result.lines[0]).toContain('The project folder')
    expect(result.lines[1]).toBe('ok The project holds 3 files in 2 folders.')
    expect(result.lines[2]).toContain('Git is found at')
    expect(result.exitCode).toBe(0)
  })

  it('counts one file in one folder and an empty project', async () => {
    const one = await runDoctorWithProject(doctorOptions({ readProject: async () => ({ files: ['src/only.js'] }) }))
    expect(one.lines[1]).toBe('ok The project holds 1 file in 1 folder.')

    const nested = await runDoctorWithProject(
      doctorOptions({ readProject: async () => ({ files: ['src/ui/one.js', 'src/model/two.js'] }) })
    )
    expect(nested.lines[1]).toBe('ok The project holds 2 files in 3 folders.')

    const empty = await runDoctorWithProject(doctorOptions({ readProject: async () => ({ files: [] }) }))
    expect(empty.lines[1]).toBe('ok The project holds 0 files in 0 folders.')
  })

  it('fails the project line without a path when the reader throws', async () => {
    const options = doctorOptions()
    const readProject = async () => {
      throw new Error(`EACCES: permission denied, scandir '${options.projectRoot}'`)
    }
    const result = await runDoctorWithProject({ ...options, readProject })

    expect(result.lines[1]).toBe('FAIL The project could not be read: The folder could not be listed.')
    expect(result.lines[1]).not.toContain(options.projectRoot)
    expect(result.exitCode).toBe(1)
  })

  it('fails when readTree cannot read the root instead of reporting zero files', async () => {
    const options = doctorOptions()
    const listDir = () => {
      throw Object.assign(new Error(`EACCES: permission denied, scandir '${options.projectRoot}'`), { code: 'EACCES' })
    }
    const readProject = (rootDir) => readTree(rootDir, { listDir })
    const result = await runDoctorWithProject({ ...options, readProject })

    expect(result.lines[1]).toBe('FAIL The project could not be read: The folder could not be listed.')
    expect(result.lines[1]).not.toContain(options.projectRoot)
    expect(result.tree).toBeNull()
    expect(result.exitCode).toBe(1)
  })

  it('gives up on a project read after the limit', async () => {
    expect(PROJECT_READ_LIMIT_MS).toBe(10000)
    const options = doctorOptions()
    const result = await runDoctorWithProject({
      ...options,
      readProject: () => new Promise(() => {}),
      projectReadLimitMs: 20,
    })

    expect(result.lines[1]).toBe('FAIL The project could not be read: The folder did not answer in time.')
    expect(result.lines[1]).not.toContain(options.projectRoot)
    expect(result.exitCode).toBe(1)
  })

  it('leaves the project line out when the folder is missing', async () => {
    const project = makeFolder('machine-room-doctor-project-')
    const result = await runDoctorWithProject(doctorOptions({ projectRoot: join(project, 'missing') }))

    expect(result.lines[0]).toContain('does not exist')
    expect(result.lines.join('\n')).not.toContain('The project holds')
    expect(result.project).toBeNull()
    expect(result.exitCode).toBe(1)
  })

  it('hands its tree to the bridge so the project read happens once', async () => {
    const options = doctorOptions()
    let reads = 0
    const tree = { root: 'project', files: ['src/a.js'], created: [] }
    const result = await runDoctorWithProject({
      ...options,
      readProject: async () => {
        reads += 1
        return tree
      },
    })
    expect(reads).toBe(1)
    expect(result.tree).toEqual(tree)

    let bridgeReads = 0
    const bridge = createBridge({
      projectRoot: options.projectRoot,
      port: 0,
      env: {},
      initialTree: result.tree,
      readTree: async () => {
        bridgeReads += 1
        return { root: 'project', files: [], created: [] }
      },
    })
    cleanups.push(() => bridge.stop())
    const { url } = await bridge.start()
    const answer = await fetch(`${url}/api/tree`, { headers: { Accept: `application/json; shape=${FOLDER_SHAPE}` } })
    expect(answer.status).toBe(200)
    expect((await answer.json()).version).toBe(1)
    expect(bridgeReads).toBe(0)
  })
})

describe('the machine-room doctor command', () => {
  it('runs as a child process and exits 0 when every check passes', async () => {
    const project = makeFolder('machine-room-doctor-project-')
    const temp = makeFolder('machine-room-doctor-temp-')
    const run = await runBin(['doctor', '--root', project, '--dist', makeDist()], childEnv(temp))

    expect(run.code).toBe(0)
    expect(run.stderr).toBe('')
    const lines = run.stdout.trim().split(/\r?\n/)
    expect(lines.length).toBeGreaterThan(3)
    expect(lines.every((line) => /^(ok|warn|info) /.test(line) || line === checksPassedLine(2) || line === NEXT_STEP)).toBe(true)
    expect(lines).toContain(
      'warn This folder is not a git repository. Source control stays empty. Run git init here to fill it.'
    )
    expect(lines).toContain('warn The project has no agent guide (AGENTS.md, CLAUDE.md or GEMINI.md).')
    expect(lines).toContain(`info ${READY_MEANS}`)
    expect(lines[1]).toBe('ok The project holds 0 files in 0 folders.')
    expect(lines.slice(-2)).toEqual([NEXT_STEP, checksPassedLine(2)])
    const runs = process.platform === 'win32'
      ? join(temp, 'localappdata', 'MachineRoom', 'runs')
      : join(temp, 'state', 'machineroom', 'runs')
    expect(existsSync(runs)).toBe(true)
  })

  it('takes the folder first and ends without a warning inside a git repository', async () => {
    const temp = makeFolder('machine-room-doctor-temp-')
    const project = join(temp, 'project')
    mkdirSync(join(project, '.git'), { recursive: true })
    writeFileSync(join(project, 'AGENTS.md'), '# Guide')
    const env = childEnv(temp)
    const run = await runBin(['doctor', project, '--dist', makeDist()], env)

    expect(run.code).toBe(0)
    expect(run.stderr).toBe('')
    expect(run.stdout).toContain(`ok The project folder ${printedRunsFolder(project, env)} exists.`)
    expect(run.stdout).toContain('%TEMP%')
    expect(run.stdout).not.toContain(project)
    const lines = run.stdout.trim().split(/\r?\n/)
    expect(lines.slice(-2)).toEqual([NEXT_STEP, ALL_CHECKS_PASSED])
  })

  it('refuses a folder and --root together in one sentence', async () => {
    const project = makeFolder('machine-room-doctor-project-')
    const temp = makeFolder('machine-room-doctor-temp-')
    const runs = [
      await runBin(['doctor', project, '--root', project, '--dist', makeDist()], childEnv(temp)),
      await runBin(['doctor', '--root', project, project, '--dist', makeDist()], childEnv(temp)),
    ]

    for (const run of runs) {
      expect(run.code).toBe(1)
      expect(run.stdout).toBe('')
      expect(run.stderr).toBe('Give the project folder once, as FOLDER or --root FOLDER.\n')
    }
  })

  it('stops after a failed project folder so that one block is the last line', async () => {
    const temp = makeFolder('machine-room-doctor-temp-')
    const missing = join(temp, 'project', 'missing')
    const env = childEnv(temp)
    const run = await runBin(['doctor', '--root', missing, '--dist', makeDist()], env)

    expect(run.code).toBe(1)
    expect(run.stderr).toBe('')
    expect(run.stdout.trim().split(/\r?\n/)).toEqual([
      `FAIL The project folder ${printedRunsFolder(missing, env)} does not exist.`,
    ])
    expect(run.stdout).toContain('%TEMP%')
    expect(run.stdout).not.toContain(missing)
  })

  it('prints its help', async () => {
    const temp = makeFolder('machine-room-doctor-temp-')
    const run = await runBin(['--help'], childEnv(temp))

    expect(run.code).toBe(0)
    expect(run.stdout).toContain('Usage: machine-room')
    expect(run.stdout).toContain('--no-sessions')
    expect(run.stdout).toContain('--open')
  })
})

describe('the up block and browser open command', () => {
  it('formats the short block with the pid, port, next step and Ctrl+C', () => {
    const url = 'http://127.0.0.1:5174/?live&bridge=http://127.0.0.1:5174'
    expect(upBlock(url, { pid: 1234 })).toEqual([
      'MachineRoom is running.',
      'machine-room: pid 1234, port 5174',
      `machine-room: open ${url}`,
      'The room fills when a lane or a session works on the project.',
      NEXT_STEP,
      'Press Ctrl+C in the terminal to stop the room.',
    ])
  })

  it('chooses the platform open command per platform', () => {
    const url = 'http://127.0.0.1:5174/?live&bridge=http://127.0.0.1:5174'
    const win = openCommand(url, {
      platform: 'win32',
      env: { Path: 'C:\\Windows\\System32' },
      check: (p) => p === 'C:\\Windows\\System32\\rundll32.exe',
    })
    expect(win).toEqual({
      command: 'C:\\Windows\\System32\\rundll32.exe',
      args: ['url.dll,FileProtocolHandler', url],
    })

    const mac = openCommand(url, {
      platform: 'darwin',
      env: { PATH: '/usr/bin' },
      check: (p) => p === '/usr/bin/open',
    })
    expect(mac).toEqual({
      command: '/usr/bin/open',
      args: [url],
    })

    const linux = openCommand(url, {
      platform: 'linux',
      env: { PATH: '/usr/bin' },
      check: (p) => p === '/usr/bin/xdg-open',
    })
    expect(linux).toEqual({
      command: '/usr/bin/xdg-open',
      args: [url],
    })

    const missing = openCommand(url, {
      platform: 'linux',
      env: { PATH: '/usr/bin' },
      check: () => false,
    })
    expect(missing).toBeNull()
  })

  it('spawns the browser with fake spawn per platform and unrefs the child', () => {
    const url = 'http://127.0.0.1:5174/?live&bridge=http://127.0.0.1:5174'
    const spawned = []
    const fakeSpawn = (command, args, options) => {
      let unreferenced = false
      spawned.push({ command, args, options, get unreferenced() { return unreferenced } })
      return {
        on: () => {},
        unref: () => {
          unreferenced = true
        },
      }
    }

    const ranWin = openBrowser(url, {
      platform: 'win32',
      env: { Path: 'C:\\Windows\\System32' },
      check: (p) => p === 'C:\\Windows\\System32\\rundll32.exe',
      spawn: fakeSpawn,
    })
    expect(ranWin).toBe(true)
    expect(spawned[0].command).toBe('C:\\Windows\\System32\\rundll32.exe')
    expect(spawned[0].args).toEqual(['url.dll,FileProtocolHandler', url])
    expect(spawned[0].options).toMatchObject({ detached: true, stdio: 'ignore' })
    expect(spawned[0].unreferenced).toBe(true)

    const ranMac = openBrowser(url, {
      platform: 'darwin',
      env: { PATH: '/usr/bin' },
      check: (p) => p === '/usr/bin/open',
      spawn: fakeSpawn,
    })
    expect(ranMac).toBe(true)
    expect(spawned[1].command).toBe('/usr/bin/open')
    expect(spawned[1].args).toEqual([url])

    const ranLinux = openBrowser(url, {
      platform: 'linux',
      env: { PATH: '/usr/bin' },
      check: (p) => p === '/usr/bin/xdg-open',
      spawn: fakeSpawn,
    })
    expect(ranLinux).toBe(true)
    expect(spawned[2].command).toBe('/usr/bin/xdg-open')
    expect(spawned[2].args).toEqual([url])
  })

  it('prints a line and does not throw when the program is missing or fails to spawn', () => {
    const url = 'http://127.0.0.1:5174/?live&bridge=http://127.0.0.1:5174'
    const logged = []
    const log = (line) => logged.push(line)

    const ranMissing = openBrowser(url, {
      platform: 'linux',
      env: { PATH: '/usr/bin' },
      check: () => false,
      log,
    })
    expect(ranMissing).toBe(false)
    expect(logged).toEqual(['The xdg-open program was not found.'])

    const handlers = {}
    const fakeSpawn = () => ({
      on: (event, handler) => {
        handlers[event] = handler
      },
      unref: () => {},
    })

    const ranError = openBrowser(url, {
      platform: 'darwin',
      env: { PATH: '/usr/bin' },
      check: () => true,
      spawn: fakeSpawn,
      log,
    })
    expect(ranError).toBe(true)
    handlers.error(new Error('ENOENT'))
    expect(logged).toEqual([
      'The xdg-open program was not found.',
      'The open program was not found.',
    ])
  })
})

describe('the machineroom command', () => {
  const cwd = resolve('/work/LowBeam')

  it('runs up on the current folder and opens the browser', () => {
    expect(upArgs([], cwd)).toEqual({ root: cwd, args: ['up', '--root', cwd, '--open'] })
  })

  it('takes a folder first and passes the other options through', () => {
    const other = resolve('/work/ulolTris')
    expect(upArgs([other, '--port', '5199'], cwd)).toEqual({ root: other, args: ['up', '--root', other, '--open', '--port', '5199'] })
    expect(upArgs(['../ulolTris'], cwd).root).toBe(resolve(cwd, '../ulolTris'))
  })

  it('leaves the browser closed with --no-open', () => {
    expect(upArgs(['--no-open', '--no-sessions'], cwd).args).toEqual(['up', '--root', cwd, '--no-sessions'])
  })

  it('prints its own usage with the folder argument', async () => {
    const temp = makeFolder('machine-room-doctor-temp-')
    const run = await runBin(['--help'], childEnv(temp), MACHINEROOM_BIN)

    expect(run.code).toBe(0)
    expect(run.stdout).toContain('Usage: machineroom [FOLDER] [options]')
    expect(run.stdout).toContain('--no-open')
    expect(run.stdout).not.toContain('Usage: machine-room')
    expect(run.stdout).not.toContain('starting the room')
  })
})

