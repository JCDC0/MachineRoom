import { execFileSync } from 'node:child_process'
import { readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultGitRunner, readGitState, resetGitCache } from '../server/git.js'
import { gitEnv, gitPath } from '../server/programPath.js'
import { childEnvironment } from '../src/briefs/run.js'
import { defaultGitRunner as mergeGitRunner } from '../scripts/merge-lane.mjs'
import { worktreePlan } from '../scripts/run-lane.mjs'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

const NO_GIT_CONFIG = join(tmpdir(), 'machineroom-optional-locks-no-config')
const cleanups = []

afterEach(() => {
  resetGitCache()
  while (cleanups.length > 0) cleanups.pop()()
})

function envWithoutOptionalLocks(base = process.env) {
  const env = { ...base }
  for (const key of Object.keys(env)) {
    if (['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OPTIONAL_LOCKS'].includes(key.toUpperCase())) {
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
  return env
}

function makeStaleRepo() {
  const dir = makeTempDir('mr-opt-lock-')
  cleanups.push(() => removeTempDir(dir))
  const env = envWithoutOptionalLocks()
  const run = (args) => execFileSync(gitPath(), args, { cwd: dir, env, encoding: 'utf8', windowsHide: true })
  run(['init', '-q', '-b', 'main'])
  const file = join(dir, 'note.txt')
  writeFileSync(file, 'hello\n')
  run(['add', 'note.txt'])
  run(['commit', '-q', '-m', 'init'])
  const stat = statSync(file)
  const shifted = new Date(stat.mtimeMs + 10000)
  utimesSync(file, shifted, shifted)
  return { dir, file, indexPath: join(dir, '.git', 'index'), env, run }
}

describe('GIT_OPTIONAL_LOCKS in gitEnv and runners', () => {
  it('sets GIT_OPTIONAL_LOCKS to 0 and replaces any existing value or casing', () => {
    const base = {
      PATH: process.env.PATH,
      GIT_OPTIONAL_LOCKS: '1',
      git_optional_locks: 'yes',
      Git_Optional_Locks: 'true',
      GIT_DIR: '/tmp/other',
      git_work_tree: '/tmp/wt',
      GIT_INDEX_FILE: '/tmp/idx',
      GIT_COMMON_DIR: '/tmp/common',
    }
    const env = gitEnv(base)
    const lockKeys = Object.keys(env).filter((key) => key.toUpperCase() === 'GIT_OPTIONAL_LOCKS')
    expect(lockKeys).toEqual(['GIT_OPTIONAL_LOCKS'])
    expect(env.GIT_OPTIONAL_LOCKS).toBe('0')
    expect(env.GIT_DIR).toBeUndefined()
    expect(env.git_work_tree).toBeUndefined()
    expect(env.GIT_INDEX_FILE).toBeUndefined()
    expect(env.GIT_COMMON_DIR).toBeUndefined()
  })

  it('keeps GIT_OPTIONAL_LOCKS out of childEnvironment for lane agents', () => {
    const parent = {
      PATH: process.env.PATH,
      GIT_OPTIONAL_LOCKS: '0',
      git_optional_locks: '0',
    }
    const child = childEnvironment(parent, tmpdir())
    const lockKeys = Object.keys(child).filter((key) => key.toUpperCase() === 'GIT_OPTIONAL_LOCKS')
    expect(lockKeys).toEqual([])
  })

  it('leaves a stale index file untouched when shipped git readers run with GIT_OPTIONAL_LOCKS absent', async () => {
    const { dir, indexPath, env } = makeStaleRepo()
    const beforeBytes = readFileSync(indexPath)
    const beforeMtime = statSync(indexPath, { bigint: true }).mtimeNs

    await defaultGitRunner(dir, ['status', '--porcelain'], { env })
    expect(Buffer.compare(readFileSync(indexPath), beforeBytes)).toBe(0)
    expect(statSync(indexPath, { bigint: true }).mtimeNs).toBe(beforeMtime)

    const saved = process.env.GIT_OPTIONAL_LOCKS
    const savedKeys = Object.keys(process.env).filter((key) => key.toUpperCase() === 'GIT_OPTIONAL_LOCKS')
    const savedEntries = savedKeys.map((key) => [key, process.env[key]])
    for (const key of savedKeys) delete process.env[key]
    try {
      const state = await readGitState(dir, { force: true })
      expect(state.git).toBe(true)
      expect(state.dirty).toBe(false)
      expect(Buffer.compare(readFileSync(indexPath), beforeBytes)).toBe(0)
      expect(statSync(indexPath, { bigint: true }).mtimeNs).toBe(beforeMtime)

      const merged = mergeGitRunner(dir, ['status', '--porcelain'], { env })
      expect(merged.ok).toBe(true)
      expect(Buffer.compare(readFileSync(indexPath), beforeBytes)).toBe(0)
      expect(statSync(indexPath, { bigint: true }).mtimeNs).toBe(beforeMtime)

      const plan = worktreePlan(dir, 'coder')
      expect(plan.made).toBe(true)
      expect(Buffer.compare(readFileSync(indexPath), beforeBytes)).toBe(0)
      expect(statSync(indexPath, { bigint: true }).mtimeNs).toBe(beforeMtime)
    } finally {
      for (const [key, value] of savedEntries) process.env[key] = value
      if (saved === undefined && savedKeys.length === 0) delete process.env.GIT_OPTIONAL_LOCKS
    }
  })

  it('rewrites the same stale index when git runs without GIT_OPTIONAL_LOCKS=0', () => {
    const { dir, indexPath, env } = makeStaleRepo()
    const beforeBytes = readFileSync(indexPath)
    execFileSync(gitPath(), ['status', '--porcelain'], { cwd: dir, env, encoding: 'utf8', windowsHide: true })
    const afterBytes = readFileSync(indexPath)
    expect(Buffer.compare(afterBytes, beforeBytes)).not.toBe(0)
  })

  it('still allows mandatory locks for commits and branch switches', async () => {
    const { dir, file, env } = makeStaleRepo()
    await defaultGitRunner(dir, ['switch', '-c', 'feature'], { env })
    writeFileSync(file, 'updated\n')
    await defaultGitRunner(dir, ['add', 'note.txt'], { env })
    await defaultGitRunner(dir, ['commit', '-q', '-m', 'update'], { env })
    const branch = (await defaultGitRunner(dir, ['branch', '--show-current'], { env })).trim()
    expect(branch).toBe('feature')
  })

  it('uses pollWhileVisible in RepositoryPanel and Inspector', () => {
    const repoPanel = readFileSync(join(process.cwd(), 'src', 'ui', 'RepositoryPanel.jsx'), 'utf8')
    const inspector = readFileSync(join(process.cwd(), 'src', 'ui', 'Inspector.jsx'), 'utf8')
    expect(repoPanel).toContain('pollWhileVisible(read, 60000)')
    expect(repoPanel).not.toContain('setInterval(')
    expect(inspector).toContain('pollWhileVisible(read, 30000)')
    expect(inspector).toContain('pollWhileVisible(read, 10000)')
    expect(inspector).not.toContain('setInterval(')
  })
})
