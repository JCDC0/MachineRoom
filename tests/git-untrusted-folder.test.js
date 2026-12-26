import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readProjectLine } from '../server/doctor.js'
import { createGitApi, readGitState, resetGitCache } from '../server/git.js'
import { readTree } from '../server/index.js'
import { GIT_UNTRUSTED_HEADING, gitPath, gitUntrustedMessage, isGitUntrustedError } from '../server/programPath.js'
import { createRunsApi } from '../server/runs.js'
import { worktreePlan } from '../scripts/run-lane.mjs'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

const NO_GIT_CONFIG = join(tmpdir(), 'machineroom-untrusted-no-config')
const cleanups = []

afterEach(() => {
  resetGitCache()
  while (cleanups.length > 0) cleanups.pop()()
})

function makeRepo() {
  const dir = makeTempDir('mr-untrusted-')
  cleanups.push(() => removeTempDir(dir))
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OPTIONAL_LOCKS', 'GIT_TEST_ASSUME_DIFFERENT_OWNER'].includes(key.toUpperCase())) {
      delete env[key]
    }
  }
  env.GIT_CONFIG_NOSYSTEM = '1'
  env.GIT_CONFIG_SYSTEM = NO_GIT_CONFIG
  env.GIT_CONFIG_GLOBAL = NO_GIT_CONFIG
  env.GIT_TERMINAL_PROMPT = '0'
  env.GIT_AUTHOR_NAME = 'MachineRoom Test'
  env.GIT_AUTHOR_EMAIL = 'test@example.invalid'
  env.GIT_COMMITTER_NAME = 'MachineRoom Test'
  env.GIT_COMMITTER_EMAIL = 'test@example.invalid'
  execFileSync(gitPath(), ['init', '-q', '-b', 'main'], { cwd: dir, env, windowsHide: true })
  writeFileSync(join(dir, 'index.js'), 'export const ok = true\n')
  execFileSync(gitPath(), ['add', 'index.js'], { cwd: dir, env, windowsHide: true })
  execFileSync(gitPath(), ['commit', '-q', '-m', 'init'], { cwd: dir, env, windowsHide: true })
  return dir
}

function withDifferentOwner(fn) {
  // GitHub's runners trust every folder in the system git config, so the reads must not see the machine's config.
  const set = { GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: NO_GIT_CONFIG, GIT_CONFIG_GLOBAL: NO_GIT_CONFIG }
  const names = [...Object.keys(set), 'GIT_OPTIONAL_LOCKS']
  const clear = () => {
    for (const key of Object.keys(process.env)) if (names.includes(key.toUpperCase())) delete process.env[key]
  }
  const before = Object.entries(process.env).filter(([key]) => names.includes(key.toUpperCase()))
  clear()
  Object.assign(process.env, set)
  const restore = () => {
    clear()
    Object.assign(process.env, Object.fromEntries(before))
  }
  try {
    const result = fn()
    if (result && typeof result.finally === 'function') return result.finally(restore)
    restore()
    return result
  } catch (error) {
    restore()
    throw error
  }
}

function makeLaneFixture() {
  const runsDir = makeTempDir('mr-untrusted-runs-')
  const lanesDir = makeTempDir('mr-untrusted-lanes-')
  cleanups.push(() => removeTempDir(runsDir))
  cleanups.push(() => removeTempDir(lanesDir))
  writeFileSync(
    join(lanesDir, 'lanes.json'),
    JSON.stringify({
      coder: {
        name: 'Coder',
        cli: { harness: 'codex', bin: 'codex', model: 'test-model' },
      },
    }),
  )
  return { runsDir, lanesDir }
}

describe('dubious ownership untrusted folder messages', () => {
  it('names the home folder as $HOME so the command runs in PowerShell and bash, and quotes paths with spaces', () => {
    const user = userInfo().username
    const spaced = join(homedir(), 'my project')
    const stderr = `fatal: detected dubious ownership in repository at '${spaced.replace(/\\/g, '/')}'`
    expect(isGitUntrustedError(stderr)).toBe(true)
    const message = gitUntrustedMessage(spaced, stderr)
    expect(message).toContain(GIT_UNTRUSTED_HEADING)
    expect(message).toContain('git config --global --add safe.directory ')
    expect(message.endsWith('safe.directory "$HOME/my project"')).toBe(true)
    expect(gitUntrustedMessage('C:/work/plain').endsWith('safe.directory C:/work/plain')).toBe(true)
    expect(gitUntrustedMessage('C:/work/two words').endsWith('safe.directory "C:/work/two words"')).toBe(true)
    if (user) expect(message.toLowerCase()).not.toContain(user.toLowerCase())
  })

  it('reports untrusted ownership in readTree, doctor, readGitState, /api/git, lane start and worktreePlan', async () => {
    const repo = makeRepo()
    const { runsDir, lanesDir } = makeLaneFixture()
    const user = userInfo().username
    await withDifferentOwner(async () => {
      await expect(readTree(repo)).rejects.toThrow(GIT_UNTRUSTED_HEADING)
      let treeError = ''
      try {
        await readTree(repo)
      } catch (error) {
        treeError = error.message
      }
      expect(treeError).toContain('git config --global --add safe.directory ')
      if (user) expect(treeError.toLowerCase()).not.toContain(user.toLowerCase())

      const doctor = await readProjectLine(repo)
      expect(doctor.ok).toBe(false)
      expect(doctor.text).toContain(GIT_UNTRUSTED_HEADING)
      expect(doctor.text).toContain('git config --global --add safe.directory ')

      const state = await readGitState(repo, { force: true })
      expect(state.git).toBe(false)
      expect(state.untrusted).toBe(true)
      expect(state.error).toContain(GIT_UNTRUSTED_HEADING)
      expect(state.error).toContain('git config --global --add safe.directory ')

      let gitApiAnswer = null
      const gitApi = createGitApi({
        projectRoot: repo,
        sendJson: (_req, _res, status, body) => {
          gitApiAnswer = { status, body }
        },
        readJsonBody: async () => ({}),
        resolveOwner: () => ({ ok: true }),
      })
      await gitApi.handle({ method: 'GET' }, {}, new URL('http://127.0.0.1/api/git'))
      expect(gitApiAnswer.status).toBe(200)
      expect(gitApiAnswer.body.git).toBe(false)
      expect(gitApiAnswer.body.untrusted).toBe(true)
      expect(gitApiAnswer.body.error).toContain(GIT_UNTRUSTED_HEADING)
      expect(gitApiAnswer.body.error).toContain('git config --global --add safe.directory ')

      const runsApi = createRunsApi({
        projectRoot: repo,
        lanesFile: join(lanesDir, 'lanes.json'),
        runsFolder: runsDir,
        activeLanes: { isChosen: () => true, isLaneActive: () => true },
        sendJson: () => {},
        readJsonBody: async () => ({}),
        resolveOwner: () => ({ ok: true }),
      })
      const startAnswer = await runsApi.startProjectTask({
        owner: true,
        lane: 'coder',
        task: 'Check untrusted repo handling',
        worktree: true,
      })
      expect(startAnswer.status).toBe(400)
      expect(startAnswer.body.error).toContain(GIT_UNTRUSTED_HEADING)
      expect(startAnswer.body.error).toContain('git config --global --add safe.directory ')

      expect(() => worktreePlan(repo, 'coder')).toThrow(GIT_UNTRUSTED_HEADING)
      let planError = ''
      try {
        worktreePlan(repo, 'coder')
      } catch (error) {
        planError = error.message
      }
      expect(planError).toContain('git config --global --add safe.directory ')
    })
  })
})
