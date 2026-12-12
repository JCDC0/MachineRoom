import { fakeOwnerHeaders, fakeResolveOwner } from './helpers/owner.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { userInfo } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAgentsConfigApi } from '../server/agents-config.js'
import { PROBE_RUNNING_PROBLEM, probeHarness } from '../server/harness-probe.js'
import { makeTempDir } from './helpers/tempRoot.js'

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal()
  return { ...fs, mkdtempSync: vi.fn(fs.mkdtempSync) }
})

let runs
const PRINT_OK = `console.log(JSON.stringify({ type: 'result', result: 'OK' }))`

function fakeProgram(name, source) {
  const file = join(runs, name)
  writeFileSync(file, source)
  writeFileSync(join(runs, 'harnesses.json'), JSON.stringify({ programs: { claude: file } }))
}

beforeEach(() => {
  runs = makeTempDir('probe')
  mkdirSync(runs, { recursive: true })
})
afterEach(() => rmSync(runs, { recursive: true, force: true }))

describe('probeHarness', () => {
  it('releases the harness when making the temporary folder fails', async () => {
    fakeProgram('retry.mjs', PRINT_OK)
    vi.mocked(mkdtempSync).mockImplementationOnce(() => { throw new Error('disk full') })
    await expect(probeHarness('claude', { runsFolder: runs })).rejects.toThrow('disk full')
    expect((await probeHarness('claude', { runsFolder: runs })).body.status).toBe('reached')
  })

  it('reaches a harness whose reply says OK', async () => {
    fakeProgram('ok.mjs', PRINT_OK)
    const { status, body } = await probeHarness('claude', { runsFolder: runs })
    expect(status).toBe(200)
    expect(body).toMatchObject({ key: 'claude', status: 'reached', line: '' })
  })

  it('fails with the first error line, masked', async () => {
    const home = ['C:', 'Users', userInfo().username, 'x'].join('\\')
    fakeProgram('bad.mjs', `console.error(${JSON.stringify(`Please sign in again. ${home} ${'sk-' + 'ant-'}api03-abcdefghijklmnopqrstuvwxyz0123456789`)})
process.exit(1)`)
    const { body } = await probeHarness('claude', { runsFolder: runs })
    expect(body.status).toBe('failed')
    expect(body.line).toContain('Please sign in again.')
    expect(body.line).not.toContain(userInfo().username)
    expect(body.line).not.toContain('abcdefghijklmnopqrstuvwxyz')
  })

  it('is unknown and kills the process when it outlasts the limit', async () => {
    const pidFile = join(runs, 'pid.txt')
    fakeProgram('slow.mjs', `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid))\nsetTimeout(() => {}, 30000)`)
    const { body } = await probeHarness('claude', { runsFolder: runs, limitMs: 1500 })
    expect(body.status).toBe('unknown')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    expect(() => process.kill(pid, 0)).toThrow()
  })

  it('refuses a second probe while one runs', async () => {
    fakeProgram('slow2.mjs', 'setTimeout(() => {}, 30000)')
    const first = probeHarness('claude', { runsFolder: runs, limitMs: 1500 })
    const second = await probeHarness('claude', { runsFolder: runs })
    expect(second).toEqual({ status: 409, error: PROBE_RUNNING_PROBLEM })
    await first
  })

  it('answers 409 for a harness that is off', async () => {
    writeFileSync(join(runs, 'harnesses.json'), JSON.stringify({ off: ['claude'] }))
    expect((await probeHarness('claude', { runsFolder: runs })).status).toBe(409)
  })
})

describe('probe route', () => {
  function call(headers, body) {
    return new Promise((done) => {
      const api = createAgentsConfigApi({
        resolveOwner: fakeResolveOwner,
        runsFolder: runs,
        lanes: {},
        readJsonBody: async () => body,
        sendJson: (req, res, status, data) => done({ status, data }),
      })
      api.handle({ method: 'POST', headers }, {}, new URL('http://x/api/harnesses/claude/probe'))
    })
  }

  it('refuses a request without owner credentials', async () => {
    expect((await call({}, { confirmed: true })).status).toBe(401)
  })

  it('refuses an unconfirmed request', async () => {
    expect((await call(fakeOwnerHeaders, {})).status).toBe(400)
  })

  it('answers a confirmed page request', async () => {
    fakeProgram('ok2.mjs', PRINT_OK)
    const { status, data } = await call(fakeOwnerHeaders, { confirmed: true })
    expect(status).toBe(200)
    expect(data.status).toBe('reached')
  })
})

describe('probeHarness inputs', () => {
  it('answers unknown for Direct API with no model', async () => {
    const { status, body } = await probeHarness('machineroom', { runsFolder: runs, lanes: {} })
    expect(status).toBe(200)
    expect(body).toMatchObject({ status: 'unknown', line: 'Set a Direct API model first.' })
  })

  it('gives OpenCode a title and a Plan config', async () => {
    const out = join(runs, 'args.json')
    const file = join(runs, 'oc.mjs')
    writeFileSync(file, `import { writeFileSync, readFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(out)}, JSON.stringify({ argv: process.argv.slice(2), config: JSON.parse(readFileSync(process.env.OPENCODE_CONFIG, 'utf8')) }))
console.log(JSON.stringify({ type: 'text', part: { text: 'OK' } }))`)
    writeFileSync(join(runs, 'harnesses.json'), JSON.stringify({ programs: { opencode: file } }))
    await probeHarness('opencode', { runsFolder: runs })
    const seen = JSON.parse(readFileSync(out, 'utf8'))
    expect(seen.argv[seen.argv.indexOf('--title') + 1]).toBe('MachineRoom connection test')
    expect(seen.config.permission).toMatchObject({ edit: 'deny', bash: 'deny' })
  })

  it('sets AGY_CLI_DISABLE_AUTO_UPDATE to true when env omits it or holds 1', async () => {
    const out = join(runs, 'agy-env.json')
    const file = join(runs, 'agy.mjs')
    writeFileSync(file, `import { writeFileSync } from 'node:fs'
writeFileSync(${JSON.stringify(out)}, JSON.stringify({ quiet: process.env.AGY_CLI_DISABLE_AUTO_UPDATE ?? null }))
console.log(JSON.stringify({ event: 'result', result: { response: 'OK' } }))`)
    writeFileSync(join(runs, 'harnesses.json'), JSON.stringify({ programs: { agy: file } }))

    const omitted = await probeHarness('agy', { runsFolder: runs, env: { PATH: process.env.PATH ?? '' } })
    expect(omitted.body.status).toBe('reached')
    expect(JSON.parse(readFileSync(out, 'utf8')).quiet).toBe('true')

    const one = await probeHarness('agy', { runsFolder: runs, env: { PATH: process.env.PATH ?? '', AGY_CLI_DISABLE_AUTO_UPDATE: '1' } })
    expect(one.body.status).toBe('reached')
    expect(JSON.parse(readFileSync(out, 'utf8')).quiet).toBe('true')

    const zero = await probeHarness('agy', { runsFolder: runs, env: { PATH: process.env.PATH ?? '', AGY_CLI_DISABLE_AUTO_UPDATE: '0' } })
    expect(zero.body.status).toBe('reached')
    expect(JSON.parse(readFileSync(out, 'utf8')).quiet).toBe('0')
  })
})
