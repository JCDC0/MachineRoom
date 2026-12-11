import { ownerPairing, ownerRefusal, pairOwner } from './helpers/owner.js'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createBridge } from '../server/index.js'
import {
  CHECK_COMMAND_PROBLEM,
  PLAN_BY_DEFAULT_PROBLEM,
  checkCommandProblem,
  hasNpmTestScript,
  projectSettingsFileFor,
  readProjectSettings,
  writeProjectSettings,
} from '../server/project-settings.js'
import { createMockClient } from '../src/control/mock.js'
import { CHECK_COMMAND_COUNT_PROBLEM, CHECK_QUOTE_PROBLEM, CHECK_SHELL_PROBLEM } from '../src/briefs/run.js'
import { makeTempDir } from './helpers/tempRoot.js'

const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn()
  }
})

function tempDir(prefix) {
  const dir = makeTempDir(prefix)
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

async function startBridge() {
  const project = tempDir('mr-project-settings-')
  const runs = tempDir('mr-project-settings-runs-')
  writeFileSync(join(project, 'package.json'), JSON.stringify({ scripts: { test: 'node test.mjs' } }))
  const bridge = createBridge({ projectRoot: project, port: 0, runsFolder: runs, env: {}, ...ownerPairing })
  cleanups.push(() => bridge.stop())
  const { url } = await bridge.start()
  return { url, project, runs }
}

async function postSettings(url, body) {
  return fetch(`${url}/api/control/project-settings`, {
    method: 'POST',
    headers: { ...await pairOwner(url), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('project settings file', () => {
  it('saves, reads back and clears the check command and planByDefault', () => {
    const runs = tempDir('mr-project-settings-runs-')
    const file = projectSettingsFileFor('C:\\work\\demo', runs)
    expect(file).toMatch(/project-settings-[0-9a-f]{8}\.json$/)
    expect(readProjectSettings(file)).toEqual({ checkCommand: '', planByDefault: false })

    writeProjectSettings(file, 'node scripts/check.mjs')
    expect(readProjectSettings(file)).toEqual({ checkCommand: 'node scripts/check.mjs', planByDefault: false })
    expect(readFileSync(file, 'utf8')).toContain('node scripts/check.mjs')

    writeProjectSettings(file, { checkCommand: 'npm test\nnpm run check', planByDefault: true })
    expect(readProjectSettings(file)).toEqual({ checkCommand: 'npm test\nnpm run check', planByDefault: true })

    writeProjectSettings(file, '')
    expect(readProjectSettings(file)).toEqual({ checkCommand: '', planByDefault: false })
  })

  it('accepts up to four commands, one per line, and refuses a fifth', () => {
    expect(checkCommandProblem('npm test\nnpm run check')).toBeNull()
    expect(checkCommandProblem('npm test\r\nnpm run check')).toBeNull()
    expect(checkCommandProblem('npm test\n\nnpm run check\n')).toBeNull()
    expect(checkCommandProblem('one\ntwo\nthree\nfour')).toBeNull()
    expect(checkCommandProblem('one\ntwo\nthree\nfour\nfive')).toBe(CHECK_COMMAND_COUNT_PROBLEM)
    expect(checkCommandProblem('one\rtwo\rthree\rfour\rfive')).toBe(CHECK_COMMAND_COUNT_PROBLEM)
    expect(checkCommandProblem('one\n\n\n\n\n')).toBeNull()
  })

  it('refuses a too-long command, shell syntax on any line and an open quote', () => {
    expect(checkCommandProblem('x'.repeat(501))).toBe(CHECK_COMMAND_PROBLEM)
    expect(checkCommandProblem('')).toBeNull()
    expect(checkCommandProblem('npm run check')).toBeNull()
    expect(checkCommandProblem('npm test && npm run build')).toBe(CHECK_SHELL_PROBLEM)
    expect(checkCommandProblem('npm test\nnpm run check && npm run build')).toBe(CHECK_SHELL_PROBLEM)
    expect(checkCommandProblem('npm test\nnode "x.test.cjs')).toBe(CHECK_QUOTE_PROBLEM)
    const sentence = CHECK_COMMAND_PROBLEM
    expect(sentence.endsWith('.')).toBe(true)
    expect(sentence.slice(0, -1)).not.toContain('.')
  })

  it('finds an npm test script when package.json has one', () => {
    const project = tempDir('mr-project-settings-')
    expect(hasNpmTestScript(project)).toBe(false)
    writeFileSync(join(project, 'package.json'), JSON.stringify({ scripts: { test: 'node test.mjs' } }))
    expect(hasNpmTestScript(project)).toBe(true)
    writeFileSync(join(project, 'package.json'), JSON.stringify({ scripts: {} }))
    expect(hasNpmTestScript(project)).toBe(false)
  })
})

describe('the project settings route', () => {
  it('saves, reads back and clears the setting for the room project', async () => {
    const { url } = await startBridge()
    const empty = await (await fetch(`${url}/api/control/project-settings`)).json()
    expect(empty).toEqual({ checkCommand: '', planByDefault: false, hasTestScript: true })

    const saved = await postSettings(url, { checkCommand: ' node scripts/check.mjs ', confirmed: true })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toEqual({ checkCommand: 'node scripts/check.mjs', planByDefault: false, hasTestScript: true })

    const read = await (await fetch(`${url}/api/control/project-settings`)).json()
    expect(read).toEqual({ checkCommand: 'node scripts/check.mjs', planByDefault: false, hasTestScript: true })

    const planOn = await postSettings(url, { planByDefault: true, confirmed: true })
    expect(planOn.status).toBe(200)
    expect(await planOn.json()).toEqual({ checkCommand: 'node scripts/check.mjs', planByDefault: true, hasTestScript: true })

    const cleared = await postSettings(url, { checkCommand: '', confirmed: true })
    expect(cleared.status).toBe(200)
    expect(await cleared.json()).toEqual({ checkCommand: '', planByDefault: true, hasTestScript: true })

    const planOff = await postSettings(url, { planByDefault: false, confirmed: true })
    expect(planOff.status).toBe(200)
    expect(await planOff.json()).toEqual({ checkCommand: '', planByDefault: false, hasTestScript: true })
  })

  it('saves two commands on two lines and reads both back', async () => {
    const { url } = await startBridge()
    const saved = await postSettings(url, { checkCommand: 'npm test\nnpm run check', confirmed: true })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toEqual({ checkCommand: 'npm test\nnpm run check', planByDefault: false, hasTestScript: true })

    const read = await (await fetch(`${url}/api/control/project-settings`)).json()
    expect(read).toEqual({ checkCommand: 'npm test\nnpm run check', planByDefault: false, hasTestScript: true })
  })

  it('refuses shell syntax and never saves it', async () => {
    const { url } = await startBridge()
    const res = await postSettings(url, { checkCommand: 'npm test && npm run build', confirmed: true })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: CHECK_SHELL_PROBLEM })

    const read = await (await fetch(`${url}/api/control/project-settings`)).json()
    expect(read).toEqual({ checkCommand: '', planByDefault: false, hasTestScript: true })
  })

  it('refuses a carriage return inside a quoted argument and never saves it', async () => {
    const { url } = await startBridge()
    const quoted = 'powershell -NoProfile -Command "Write-Output first\rWrite-Output second"'
    const res = await postSettings(url, { checkCommand: quoted, confirmed: true })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: CHECK_QUOTE_PROBLEM })

    const read = await (await fetch(`${url}/api/control/project-settings`)).json()
    expect(read).toEqual({ checkCommand: '', planByDefault: false, hasTestScript: true })
  })

  it('refuses a write with no owner credential, a non-boolean planByDefault and a check of more than four lines', async () => {
    const { url } = await startBridge()
    const noOrigin = await fetch(`${url}/api/control/project-settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ checkCommand: 'npm test', confirmed: true }),
    })
    expect(noOrigin.status).toBe(401)
    expect(await noOrigin.json()).toEqual(ownerRefusal)

    const badPlan = await postSettings(url, { planByDefault: 'yes', confirmed: true })
    expect(badPlan.status).toBe(400)
    expect(await badPlan.json()).toEqual({ error: PLAN_BY_DEFAULT_PROBLEM })

    const tooLong = await postSettings(url, { checkCommand: 'x'.repeat(501), confirmed: true })
    expect(tooLong.status).toBe(400)
    expect(await tooLong.json()).toEqual({ error: CHECK_COMMAND_PROBLEM })

    const fiveLines = await postSettings(url, { checkCommand: 'one\ntwo\nthree\nfour\nfive', confirmed: true })
    expect(fiveLines.status).toBe(400)
    expect(await fiveLines.json()).toEqual({ error: CHECK_COMMAND_COUNT_PROBLEM })
  })
})

describe('the mock project settings', () => {
  it('saves, reads back and clears the check command', async () => {
    const client = createMockClient({ latencyMs: 0 })
    expect(await client.projectSettings()).toEqual({ checkCommand: '', planByDefault: false, hasTestScript: true })
    expect(await client.saveProjectSettings({ checkCommand: 'node scripts/check.mjs' })).toEqual({
      checkCommand: 'node scripts/check.mjs',
      planByDefault: false,
      hasTestScript: true,
    })
    expect(await client.projectSettings()).toEqual({ checkCommand: 'node scripts/check.mjs', planByDefault: false, hasTestScript: true })
    expect(await client.saveProjectSettings({ checkCommand: '' })).toEqual({ checkCommand: '', planByDefault: false, hasTestScript: true })
    expect(await client.projectSettings()).toEqual({ checkCommand: '', planByDefault: false, hasTestScript: true })
  })

  it('takes two commands on one field and refuses a fifth line', async () => {
    const client = createMockClient({ latencyMs: 0 })
    expect(await client.saveProjectSettings({ checkCommand: 'npm test\nnpm run check' })).toEqual({
      checkCommand: 'npm test\nnpm run check',
      planByDefault: false,
      hasTestScript: true,
    })
    await expect(client.saveProjectSettings({ checkCommand: 'x'.repeat(501) })).rejects.toThrow(CHECK_COMMAND_PROBLEM)
    await expect(client.saveProjectSettings({ checkCommand: 'one\ntwo\nthree\nfour\nfive' })).rejects.toThrow(CHECK_COMMAND_COUNT_PROBLEM)
  })
})
