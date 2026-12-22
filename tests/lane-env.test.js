import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { captureToolLines, printedRunsFolder } from '../scripts/run-lane.mjs'
import { childEnvironment, commandFor, createLaneLog } from '../src/briefs/run.js'
import { makeTempDir } from './helpers/tempRoot.js'

const ROUTER_NAME = ['OPENROUTER', 'API', 'KEY'].join('_')
const ANTHROPIC_NAME = ['ANTHROPIC', 'API', 'KEY'].join('_')

const RUN_LANE_SCRIPT = fileURLToPath(new URL('../scripts/run-lane.mjs', import.meta.url))
const lanes = JSON.parse(readFileSync(new URL('../docs/agents/lanes.json', import.meta.url), 'utf8'))
const cleanups = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()()
})

function tempDir(prefix = 'lane-env-') {
  const dir = makeTempDir(prefix)
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  return dir
}

function fakeKey(head) {
  return `${head}${'q'.repeat(40)}`
}

const PARENT = {
  PATH: 'C:\\bin',
  Path: 'C:\\bin',
  SystemRoot: 'C:\\Windows',
  TEMP: 'C:\\Temp',
  USERPROFILE: 'C:\\Users\\user',
  MACHINEROOM_RUNS: 'C:\\runs',
  MACHINEROOM_LANES_FILE: 'C:\\work\\lanes.json',
  [ROUTER_NAME]: fakeKey('sk-or-v1-'),
  [ANTHROPIC_NAME]: fakeKey('sk-ant-'),
  GITHUB_TOKEN: `ghp_${'z'.repeat(36)}`,
  UNRELATED_NAME: 'kept',
}

describe('childEnvironment', () => {
  it('keeps only the allow-list and drops every secret name from the parent', () => {
    const child = childEnvironment(PARENT, 'C:\\work', { harness: 'opencode' })
    expect(child).toEqual({
      PATH: 'C:\\bin',
      Path: 'C:\\bin',
      SystemRoot: 'C:\\Windows',
      TEMP: 'C:\\Temp',
      USERPROFILE: 'C:\\Users\\user',
      PWD: 'C:\\work',
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    })
  })

  it('turns the AGY updater off, so a lane or orchestrator agy opens no console window, and keeps the owner value', () => {
    expect(childEnvironment({ PATH: '/usr/bin' }, '/work', { harness: 'agy' }).AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true')
    expect(childEnvironment({ PATH: '/usr/bin', AGY_CLI_DISABLE_AUTO_UPDATE: '0' }, '/work', { harness: 'agy' }).AGY_CLI_DISABLE_AUTO_UPDATE).toBe('0')
    expect(childEnvironment({ PATH: '/usr/bin', AGY_CLI_DISABLE_AUTO_UPDATE: '1' }, '/work', { harness: 'agy' }).AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true')
  })

  it('keeps PATH and USERPROFILE for a lane', () => {
    const child = childEnvironment({ PATH: '/usr/bin', USERPROFILE: 'C:\\Users\\user' }, '/work')
    expect(child.PATH).toBe('/usr/bin')
    expect(child.USERPROFILE).toBe('C:\\Users\\user')
    expect(child.PWD).toBe('/work')
  })

  it('matches the Windows names without case', () => {
    const child = childEnvironment({ SystemRoot: 'C:\\Windows', ComSpec: 'C:\\Windows\\cmd.exe', pathext: '.EXE' }, '')
    expect(child).toEqual({ SystemRoot: 'C:\\Windows', ComSpec: 'C:\\Windows\\cmd.exe', pathext: '.EXE', AGY_CLI_DISABLE_AUTO_UPDATE: 'true' })
  })

  it('passes npm_config_update_notifier without passing npm auth tokens', () => {
    const npmAuthName = ['npm', 'config', '', 'authToken'].join('_')
    const npmTokenName = ['NPM', 'TOKEN'].join('_')
    const child = childEnvironment({
      PATH: '/usr/bin',
      npm_config_update_notifier: 'false',
      [npmAuthName]: 'fake-auth-value',
      [npmTokenName]: 'fake-token-value',
    }, '/work', { harness: 'opencode' })
    expect(child.npm_config_update_notifier).toBe('false')
    expect(child).not.toHaveProperty(npmAuthName)
    expect(child).not.toHaveProperty(npmTokenName)
  })

  it('gives the MachineRoom harness its own key names only', () => {
    const child = childEnvironment(PARENT, 'C:\\work', { harness: 'machineroom' })
    expect(child.OPENROUTER_API_KEY).toBe(PARENT.OPENROUTER_API_KEY)
    expect(child).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(child).not.toHaveProperty('GITHUB_TOKEN')
    expect(child).not.toHaveProperty('UNRELATED_NAME')
  })

  it('gives Hermes its OpenRouter key and no other key', () => {
    const child = childEnvironment({ ...PARENT, MACHINEROOM_API_KEY: 'fake' }, 'C:\\work', { harness: 'hermes' })
    expect(child.OPENROUTER_API_KEY).toBe(PARENT.OPENROUTER_API_KEY)
    expect(child).not.toHaveProperty('MACHINEROOM_API_KEY')
    expect(child).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(child).not.toHaveProperty('GITHUB_TOKEN')
  })

  it('gives OpenCode and Claude Code no key', () => {
    for (const harness of ['opencode', 'claude']) {
      const child = childEnvironment(PARENT, 'C:\\work', { harness })
      expect(child).not.toHaveProperty('OPENROUTER_API_KEY')
      expect(child).not.toHaveProperty('ANTHROPIC_API_KEY')
      expect(child).not.toHaveProperty('GITHUB_TOKEN')
    }
  })

  it('gives only MachineRoom the MR_AGENT_MAX_COST_USD variable', () => {
    const parentWithCost = { ...PARENT, MR_AGENT_MAX_COST_USD: '0.03' }
    const mr = childEnvironment(parentWithCost, 'C:\\work', { harness: 'machineroom' })
    expect(mr.MR_AGENT_MAX_COST_USD).toBe('0.03')
    for (const harness of ['hermes', 'opencode', 'claude']) {
      const child = childEnvironment(parentWithCost, 'C:\\work', { harness })
      expect(child).not.toHaveProperty('MR_AGENT_MAX_COST_USD')
    }
  })

  it('keeps MR_AGENT_MAX_COST_USD for MachineRoom when using a saved endpoint', () => {
    const parentWithCost = { ...PARENT, MR_AGENT_MAX_COST_USD: '0.03' }
    const mr = childEnvironment(parentWithCost, 'C:\\work', {
      harness: 'machineroom',
      model: 'local/test/model',
      endpoints: [{ name: 'local' }],
    })
    expect(mr.MR_AGENT_MAX_COST_USD).toBe('0.03')
    expect(mr).not.toHaveProperty('OPENROUTER_API_KEY')
    expect(mr).not.toHaveProperty('MACHINEROOM_API_KEY')
  })

  it('gives only MachineRoom the MR_AGENT_MINUTES variable', () => {
    const parentWithMinutes = { ...PARENT, MR_AGENT_MINUTES: '25' }
    const mr = childEnvironment(parentWithMinutes, 'C:\\work', { harness: 'machineroom' })
    expect(mr.MR_AGENT_MINUTES).toBe('25')
    for (const harness of ['hermes', 'opencode', 'claude']) {
      const child = childEnvironment(parentWithMinutes, 'C:\\work', { harness })
      expect(child).not.toHaveProperty('MR_AGENT_MINUTES')
    }
  })

  it('keeps MR_AGENT_MINUTES for MachineRoom when using a saved endpoint', () => {
    const parentWithMinutes = { ...PARENT, MR_AGENT_MINUTES: '25' }
    const mr = childEnvironment(parentWithMinutes, 'C:\\work', {
      harness: 'machineroom',
      model: 'local/test/model',
      endpoints: [{ name: 'local' }],
    })
    expect(mr.MR_AGENT_MINUTES).toBe('25')
    expect(mr).not.toHaveProperty('OPENROUTER_API_KEY')
    expect(mr).not.toHaveProperty('MACHINEROOM_API_KEY')
  })

  it('adds MACHINEROOM_RUNS and MACHINEROOM_LANES_FILE only when the runner names them', () => {
    const none = childEnvironment(PARENT, 'C:\\work')
    expect(none).not.toHaveProperty('MACHINEROOM_RUNS')
    expect(none).not.toHaveProperty('MACHINEROOM_LANES_FILE')
    const named = childEnvironment(PARENT, 'C:\\work', { names: ['MACHINEROOM_RUNS'] })
    expect(named.MACHINEROOM_RUNS).toBe('C:\\runs')
    expect(named).not.toHaveProperty('MACHINEROOM_LANES_FILE')
  })
})

describe('createLaneLog', () => {
  it.each([
    ['alone', (key) => [key], '[key]'],
    ['across chunks', (key) => [key.slice(0, 9), key.slice(9)], '[key]'],
    ['inside text', (key) => [`canary text ${key} end`], 'canary text [key] end'],
  ])('masks a credential with a repeated prefix %s', (_label, parts, expected) => {
    const chunks = []
    const key = ['canary', 'ab', 'canary'].join('-')
    const log = createLaneLog({ write: (text) => chunks.push(text), secrets: [key] })
    for (const part of parts(key)) log.push('stdout', part)
    log.flush()
    expect(chunks.join('')).toBe(expected)
  })

  it('masks the native credential and assignments across chunks', () => {
    const chunks = []
    const key = 'invented-canary-value'
    const log = createLaneLog({ write: (text) => chunks.push(text), secrets: [key] })
    log.push('stdout', `MACHINEROOM_API_KEY=${key.slice(0, 8)}`)
    log.push('stdout', `${key.slice(8)}\n${key}\nMACHINEROOM_API_`)
    log.push('stdout', 'KEY=another-canary\n')
    log.flush()
    expect(chunks.join('')).toBe('MACHINEROOM_API_KEY=[key]\n[key]\nMACHINEROOM_API_KEY=[key]\n')
  })

  it('masks exported Hermes tool lines', () => {
    const folder = tempDir()
    const path = join(folder, 'lane.log')
    const key = 'invented-export-canary'
    const session = JSON.stringify({ messages: [{ role: 'assistant', timestamp: 1, tool_calls: [{ id: 'c', type: 'function', function: { name: 'terminal', arguments: JSON.stringify({ command: ['echo', 'OPENROUTER_API' + '_KEY', key].join(' ').replace(' ' + key, '=' + key) }) } }] }] })
    const result = captureToolLines('hermes', 's', path, [key], () => ({ status: 0, stdout: session }))
    expect(result.count).toBe(1)
    expect(readFileSync(path, 'utf8')).not.toContain(key)
    expect(readFileSync(path, 'utf8')).toContain('[key]')
    expect(result.session).not.toContain(key)
  })
  it('masks a key split across two chunks', () => {
    const chunks = []
    const log = createLaneLog({ write: (text) => chunks.push(text) })
    const line = `${ROUTER_NAME}=${fakeKey('sk-or-v1-')}\n`
    log.push('stdout', line.slice(0, 18))
    log.push('stdout', line.slice(18))
    log.flush()
    expect(chunks.join('')).toBe(`${ROUTER_NAME}=[key]\n`)
  })

  it('masks a key that a child prints from its environment into the log file', () => {
    const folder = tempDir()
    const logPath = join(folder, 'lane.log')
    const key = fakeKey('sk-or-v1-')
    const script = "process.stdout.write('OPENROUTER_API_KEY=' + process.env.OPENROUTER_API_KEY + '\\n')"
    const result = spawnSync(process.execPath, ['-e', script], {
      env: childEnvironment({ ...process.env, OPENROUTER_API_KEY: key }, folder, { harness: 'machineroom' }),
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true,
    })
    expect(result.status, result.stderr).toBe(0)
    const log = createLaneLog({ write: (text) => appendFileSync(logPath, text) })
    log.push('stdout', result.stdout)
    log.flush()
    const text = readFileSync(logPath, 'utf8')
    expect(text).toBe(`${ROUTER_NAME}=[key]\n`)
    expect(text).not.toContain(key)
  })
})

describe('a lane runner with the allow-list', () => {
  it('starts run-lane with --dry-run on this machine', () => {
    const base = tempDir()
    const project = join(base, 'project')
    mkdirSync(project, { recursive: true })
    const result = spawnSync(process.execPath, [RUN_LANE_SCRIPT, 'opencode', '--project', project, '--task', 'List the files.', '--dry-run'], {
      env: {
        ...process.env,
        APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
        LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
        MACHINEROOM_RUNS: join(base, 'runs'),
        MACHINEROOM_LANES_DIR: fileURLToPath(new URL('../docs/agents', import.meta.url)),
      },
      encoding: 'utf8',
      timeout: 30000,
      windowsHide: true,
    })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('file:')
    expect([`cwd: ${project}`, `cwd: ${printedRunsFolder(project)}`].some((text) => result.stdout.includes(text))).toBe(true)
  })

  it('starts the OpenCode command with the filtered environment', (context) => {
    const lane = process.platform === 'win32'
      ? lanes.opencode
      : { ...lanes.opencode, cli: { ...lanes.opencode.cli, bin: 'opencode' } }
    const cwd = tempDir()
    const command = commandFor({
      lane, prompt: 'List the files.', env: process.env, title: 'lane-env-test', cwd,
    })
    const result = spawnSync(command.file, ['--version'], {
      cwd: command.cwd,
      env: childEnvironment(process.env, command.cwd, {
        harness: 'opencode',
        extra: {
          XDG_CACHE_HOME: join(cwd, 'cache'),
          XDG_CONFIG_HOME: join(cwd, 'config'),
          XDG_DATA_HOME: join(cwd, 'data'),
          XDG_STATE_HOME: join(cwd, 'state'),
        },
      }),
      encoding: 'utf8',
      timeout: 30000,
      windowsHide: true,
    })
    if (result.error?.code === 'ENOENT') context.skip('The OpenCode executable was not found.')
    if (result.error) throw result.error
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toMatch(/\d+\.\d+/)
  })
})
