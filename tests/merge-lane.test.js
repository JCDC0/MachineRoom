import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  abortMerge,
  branchBroughtUnreleasedLine,
  checkMerge,
  checkPrerequisites,
  defaultGitRunner,
  finishMerge,
  insertUnreleasedLine,
  main,
  parseMergeArgs,
  prepareMerge,
  runChecks,
  tailLines,
  USAGE,
} from '../scripts/merge-lane.mjs'
import { gitPath } from '../server/programPath.js'
import { TEST_GIT_ARGS, testGitEnv } from './helpers/gitEnv.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'
import { SLOW_TEST_TIMEOUT_MS } from './helpers/timeout.js'

const GIT_ENV = testGitEnv({})
const cleanups = []
const savedGitEnv = new Map()

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()()
})

let templateRoot = ''
let mainTemplate = ''

function gitCmd(cwd, args) {
  const result = spawnSync(gitPath(), [...TEST_GIT_ARGS, '-c', 'user.name=MachineRoom Test', '-c', 'user.email=', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
    env: testGitEnv(),
  })
  if (result.error || result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${String(result.stderr ?? '').trim()}`)
  }
  return String(result.stdout ?? '').trim()
}

function write(dir, name, text) {
  mkdirSync(dirname(join(dir, name)), { recursive: true })
  writeFileSync(join(dir, name), text)
}

function commitAll(dir, message) {
  gitCmd(dir, ['add', '-A'])
  gitCmd(dir, ['commit', '-q', '-m', message])
}

const CRLF = '\r\n'
const CHANGELOG_CRLF = `# Changelog${CRLF}${CRLF}## Unreleased${CRLF}${CRLF}- Older line.${CRLF}${CRLF}## 0.1.0${CRLF}${CRLF}- First.${CRLF}`
const PACKAGE_JSON = `${JSON.stringify({ name: 'machineroom-test', version: '0.1.401' }, null, 2)}\n`

beforeAll(() => {
  for (const [key, value] of Object.entries(GIT_ENV)) {
    savedGitEnv.set(key, process.env[key])
    process.env[key] = value
  }
  templateRoot = makeTempDir('mr-merge-template-')
  mainTemplate = join(templateRoot, 'main')
  mkdirSync(mainTemplate, { recursive: true })
  gitCmd(mainTemplate, ['init', '-q', '-b', 'main'])
  write(mainTemplate, 'package.json', PACKAGE_JSON)
  write(mainTemplate, 'docs/agents/CHANGELOG.md', CHANGELOG_CRLF)
  write(mainTemplate, 'docs/agents/TASKS.md', '## Briefs\n\n**T1. Task (Hermes).** Description.\n')
  write(mainTemplate, 'src/index.js', 'console.log("main")\n')
  commitAll(mainTemplate, '0.1.401: Initial commit')
})

afterAll(() => {
  removeTempDir(templateRoot)
  for (const [key, value] of savedGitEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

function setupFixture() {
  const root = makeTempDir('mr-merge-fixture-')
  const mainDir = join(root, 'main')
  const laneDir = join(root, 'worktree-hermes')
  const runsDir = join(root, 'runs')
  mkdirSync(runsDir, { recursive: true })

  cpSync(mainTemplate, mainDir, { recursive: true })
  write(mainDir, 'docs/agents/lanes.json', JSON.stringify({
    hermes: { worktree: laneDir },
  }, null, 2))
  commitAll(mainDir, '0.1.401: Update lanes config')
  gitCmd(mainDir, ['worktree', 'add', '-q', '-b', 'feat/hermes-task', laneDir, 'refs/heads/main'])
  const previousLanesDir = process.env.MACHINEROOM_LANES_DIR
  process.env.MACHINEROOM_LANES_DIR = join(mainDir, 'docs', 'agents')

  cleanups.push(() => {
    if (previousLanesDir === undefined) delete process.env.MACHINEROOM_LANES_DIR
    else process.env.MACHINEROOM_LANES_DIR = previousLanesDir
    removeTempDir(root)
  })

  return { root, mainDir, laneDir, runsDir }
}

describe('parseMergeArgs', () => {
  it('parses prepare command with a lane', () => {
    expect(parseMergeArgs(['hermes'])).toEqual({
      lane: 'hermes',
      finish: false,
      abort: false,
    })
  })

  it('parses --abort command', () => {
    expect(parseMergeArgs(['--abort'])).toEqual({
      lane: '',
      finish: false,
      abort: true,
    })
    expect(parseMergeArgs(['hermes', '--abort'])).toEqual({
      lane: 'hermes',
      finish: false,
      abort: true,
    })
  })

  it('parses --finish with required and optional flags', () => {
    const parsed = parseMergeArgs([
      'hermes',
      '--finish',
      '--subject',
      'Fix something',
      '--line',
      'A change line',
      '--grade',
      'A-',
      '--fixes',
      '0',
      '--ids',
      'P33,P34',
      '--note',
      'Good job',
      '--trailer',
      'Reviewed-by: tester',
    ])
    expect(parsed).toEqual({
      lane: 'hermes',
      finish: true,
      abort: false,
      subject: 'Fix something',
      line: 'A change line',
      grade: 'A-',
      fixes: '0',
      note: 'Good job',
      ids: ['P33', 'P34'],
      trailer: 'Reviewed-by: tester',
    })
  })

  it('returns error on missing required args or flags', () => {
    expect(parseMergeArgs([])).toEqual({ error: USAGE })
    expect(parseMergeArgs(['hermes', '--finish', '--subject', 'S'])).toEqual({ error: USAGE })
    expect(parseMergeArgs(['hermes', '--finish', '--subject', 'S', '--grade', 'A', '--fixes', '0'])).toEqual({ error: USAGE })
    expect(parseMergeArgs(['hermes', '--extra'])).toEqual({ error: USAGE })
  })
})

describe('insertUnreleasedLine', () => {
  it('inserts line under ## Unreleased preserving CRLF', () => {
    const text = `# Title${CRLF}${CRLF}## Unreleased${CRLF}${CRLF}- Older line.${CRLF}${CRLF}## 0.1.0${CRLF}`
    const result = insertUnreleasedLine(text, 'New line.')
    expect(result).toBe(`# Title${CRLF}${CRLF}## Unreleased${CRLF}${CRLF}- New line.${CRLF}- Older line.${CRLF}${CRLF}## 0.1.0${CRLF}`)
    expect(result.includes('\r\n')).toBe(true)
  })

  it('inserts line under ## Unreleased preserving LF', () => {
    const text = '# Title\n\n## Unreleased\n\n- Older line.\n\n## 0.1.0\n'
    const result = insertUnreleasedLine(text, 'New line.')
    expect(result).toBe('# Title\n\n## Unreleased\n\n- New line.\n- Older line.\n\n## 0.1.0\n')
  })

  it('throws when ## Unreleased is missing', () => {
    expect(() => insertUnreleasedLine('# Title\n', 'New line.')).toThrow('has no ## Unreleased section')
  })
})

describe('tailLines', () => {
  it('returns last N lines', () => {
    const text = Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n')
    const tail = tailLines(text, 40)
    expect(tail.length).toBe(40)
    expect(tail[0]).toBe('line 20')
    expect(tail[39]).toBe('line 59')
  })
})

describe('refusals in prepareMerge', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('refuses when not in main checkout', () => {
    const { laneDir } = setupFixture()
    const result = prepareMerge({ root: laneDir, lane: 'hermes' })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('This command must run in the main checkout.')
  })

  it('refuses when main checkout is not on main branch', () => {
    const { mainDir } = setupFixture()
    gitCmd(mainDir, ['switch', '-c', 'other'])
    const result = prepareMerge({ root: mainDir, lane: 'hermes' })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('The main checkout must be on main.')
  })

  it('refuses when main checkout has uncommitted changes', () => {
    const { mainDir } = setupFixture()
    write(mainDir, 'dirty.txt', 'dirty')
    const result = prepareMerge({ root: mainDir, lane: 'hermes' })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('The main checkout has uncommitted changes.')
  })

  it('refuses when a merge is already in progress', () => {
    const { mainDir, laneDir } = setupFixture()
    write(laneDir, 'file.txt', 'feature')
    commitAll(laneDir, '0.1.401: Feature commit')
    const head = gitCmd(laneDir, ['rev-parse', 'HEAD'])
    gitCmd(mainDir, ['merge', '--no-ff', '--no-commit', head])

    const result = prepareMerge({ root: mainDir, lane: 'hermes' })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('A merge is already in progress.')
  })

  it('refuses an unknown lane', () => {
    const { mainDir } = setupFixture()
    const result = prepareMerge({ root: mainDir, lane: 'unknown' })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('There is no lane named unknown.')
  })

  it('refuses when worktree has uncommitted changes', () => {
    const { mainDir, laneDir } = setupFixture()
    write(laneDir, 'dirty.txt', 'dirty')
    const result = prepareMerge({ root: mainDir, lane: 'hermes' })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('The worktree for hermes has uncommitted changes.')
  })

  it('refuses when lane branch has no commits ahead of main', () => {
    const { mainDir } = setupFixture()
    const result = prepareMerge({ root: mainDir, lane: 'hermes' })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('The branch feat/hermes-task has no commits ahead of main.')
  })

  it('refuses when lane lock has a live run', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    write(laneDir, 'src/change.js', 'console.log(1)\n')
    commitAll(laneDir, '0.1.401: Change')

    const lockPath = join(runsDir, 'hermes.lock')
    writeFileSync(lockPath, JSON.stringify({ pid: process.pid, folder: laneDir }))

    const result = prepareMerge({ root: mainDir, lane: 'hermes', runsDir })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('The hermes lane has a live run.')
  })
})

describe('clean merge stays staged', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('merges cleanly, runs checks, and leaves merge staged', async () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    write(laneDir, 'src/feature.js', 'export const feat = true\n')
    commitAll(laneDir, '0.1.401: Add feature')

    const runsFile = join(runsDir, 'runs.jsonl')
    writeFileSync(runsFile, `${JSON.stringify({ branch: 'feat/hermes-task', briefs: ['T1'], startedAt: new Date().toISOString() })}\n`)

    const prep = prepareMerge({ root: mainDir, lane: 'hermes', runsDir })
    expect(prep.ok).toBe(true)
    expect(prep.changedFiles).toContain('src/feature.js')

    const mergeHead = gitCmd(mainDir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])
    expect(mergeHead).toBeTruthy()

    const check = await checkMerge({
      root: mainDir,
      lane: 'hermes',
      branch: prep.branch,
      changedFiles: prep.changedFiles,
      runChecksFn: async () => [
        { name: 'vitest related', ok: true, output: 'Tests passed' },
        { name: 'build', ok: true, output: 'Build passed' },
      ],
      runsPath: runsFile,
    })

    expect(check.ok).toBe(true)
    expect(check.briefIds).toEqual(['T1'])
    expect(check.checkResults.every((c) => c.ok)).toBe(true)

    const status = gitCmd(mainDir, ['status', '--porcelain'])
    expect(status).toContain('A  src/feature.js')
    const mergeHeadStill = gitCmd(mainDir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])
    expect(mergeHeadStill).toBeTruthy()
  })
})

describe('conflict handling', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('aborts merge on conflict and leaves main as it was', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    write(mainDir, 'src/index.js', 'console.log("main conflicting")\n')
    commitAll(mainDir, '0.1.401: Conflict on main')
    const mainHead = gitCmd(mainDir, ['rev-parse', 'HEAD'])

    write(laneDir, 'src/index.js', 'console.log("lane conflicting")\n')
    commitAll(laneDir, '0.1.401: Conflict on lane')

    const prep = prepareMerge({ root: mainDir, lane: 'hermes', runsDir })
    expect(prep.ok).toBe(false)
    expect(prep.conflict).toBe(true)
    expect(prep.conflicts).toContain('src/index.js')

    expect(gitCmd(mainDir, ['rev-parse', 'HEAD'])).toBe(mainHead)
    expect(gitCmd(mainDir, ['status', '--porcelain'])).toBe('')
  })
})

describe('failing check aborts merge', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('aborts merge and restores checkout when a check fails', async () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    write(laneDir, 'src/fail.js', 'export const fail = true\n')
    commitAll(laneDir, '0.1.401: Failing code')
    const mainHead = gitCmd(mainDir, ['rev-parse', 'HEAD'])

    const prep = prepareMerge({ root: mainDir, lane: 'hermes', runsDir })
    expect(prep.ok).toBe(true)

    const check = await checkMerge({
      root: mainDir,
      lane: 'hermes',
      branch: prep.branch,
      changedFiles: prep.changedFiles,
      runChecksFn: async () => [
        { name: 'vitest related', ok: false, output: 'Error in tests\nLine 2\nLine 3' },
      ],
    })

    expect(check.ok).toBe(false)
    expect(check.failed).toBe('vitest related')
    expect(check.tail).toContain('Error in tests')

    expect(gitCmd(mainDir, ['rev-parse', 'HEAD'])).toBe(mainHead)
    expect(gitCmd(mainDir, ['status', '--porcelain'])).toBe('')
  })
})

describe('runChecks', () => {
  it('runs only the build for a successful empty staged diff', async () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    gitCmd(laneDir, ['commit', '--allow-empty', '-m', 'Empty change'])
    const prep = prepareMerge({ root: mainDir, lane: 'hermes', runsDir })
    expect(prep).toMatchObject({ ok: true, changedFiles: [] })

    const runCommand = vi.fn(async () => ({ ok: true, output: '' }))
    const results = await runChecks({ root: mainDir, changedFiles: prep.changedFiles, runCommand })
    expect(results).toEqual([{ name: 'build', ok: true, output: '' }])
    expect(runCommand).toHaveBeenCalledOnce()
  })

  it('aborts when git cannot list the staged changes', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    gitCmd(laneDir, ['commit', '--allow-empty', '-m', 'Empty change'])
    const git = (cwd, args) => args[0] === 'diff' && args.includes('--cached')
      ? { ok: false, stderr: 'diff failed' }
      : defaultGitRunner(cwd, args)

    expect(prepareMerge({ root: mainDir, lane: 'hermes', runsDir, git })).toMatchObject({ ok: false, error: expect.stringContaining('diff failed') })
    expect(defaultGitRunner(mainDir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).ok).toBe(false)
  })

  it('passes the changed files to vitest related with no double dash', async () => {
    const executed = []
    await runChecks({
      root: templateRoot,
      changedFiles: ['src/feature.js', 'src/other.js'],
      runCommand: async (command) => {
        executed.push(command)
        return { ok: true, output: '' }
      },
    })
    const vitestCheck = executed.find((cmd) => cmd.includes('related'))
    expect(vitestCheck).toBeDefined()
    expect(vitestCheck).not.toContain('--')
    expect(vitestCheck.slice(-2)).toEqual(['src/feature.js', 'src/other.js'])
  })

  it('passes a changed file that starts with a dash as ./NAME', async () => {
    const executed = []
    await runChecks({
      root: templateRoot,
      changedFiles: ['-x.js', 'src/feature.js'],
      runCommand: async (command) => {
        executed.push(command)
        return { ok: true, output: '' }
      },
    })
    const vitestCheck = executed.find((cmd) => cmd.includes('related'))
    expect(vitestCheck).toContain('./-x.js')
    expect(vitestCheck).not.toContain('-x.js')
  })

  it('fails the check when vitest related reports no changed files', async () => {
    const results = await runChecks({
      root: templateRoot,
      changedFiles: ['src/feature.js'],
      runCommand: async () => ({ ok: true, output: 'No changed files found, exiting with code 0\n' }),
    })
    expect(results).toHaveLength(1)
    expect(results[0].name).toBe('vitest related')
    expect(results[0].ok).toBe(false)
  })

  it('passes when vitest related finds no affected test files for a docs change', async () => {
    const results = await runChecks({
      root: templateRoot,
      changedFiles: ['docs/agents/CHANGELOG.md'],
      runCommand: async () => ({ ok: true, output: 'No affected test files found, exiting with code 0\n' }),
    })
    expect(results.every((result) => result.ok)).toBe(true)
  })
})

describe('--finish command', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it.each([false, true])('commits staged edits and leaves untracked files when skipping the changelog line is %s', (skipLine) => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    const line = skipLine ? 'Older line.' : 'New merge line.'
    write(laneDir, 'src/index.js', 'lane change\n')
    commitAll(laneDir, 'Add feature')
    expect(prepareMerge({ root: mainDir, lane: 'hermes', runsDir }).ok).toBe(true)

    const tasks = 'docs/agents/TASKS.md'
    write(mainDir, tasks, 'Reviewed fix\n')
    gitCmd(mainDir, ['add', '--', tasks])
    write(mainDir, 'docs/agents/note.md', 'Untracked note\n')

    const git = vi.fn(defaultGitRunner)
    expect(finishMerge({
      root: mainDir, lane: 'hermes', subject: 'Add feature', line, grade: 'A', fixes: '0', git,
      runsDir, runsPath: join(runsDir, 'runs.jsonl'), outcomesPath: join(runsDir, 'outcomes.jsonl'),
    })).toMatchObject({ ok: true, isClean: false, skippedChangelogLine: skipLine, commitSubject: '0.1.401: Merge Add feature' })
    const stages = git.mock.calls.map(([, args]) => args).filter((args) => args.includes('add'))
    expect(stages).toEqual(skipLine ? [] : [['--literal-pathspecs', 'add', '--', 'docs/agents/CHANGELOG.md']])
    expect(gitCmd(mainDir, ['show', `HEAD:${tasks}`])).toBe('Reviewed fix')
    expect(gitCmd(mainDir, ['show', 'HEAD:src/index.js'])).toBe('lane change')
    expect(gitCmd(mainDir, ['status', '--porcelain'])).toBe('?? docs/agents/note.md')
  })

  it('refuses a tracked file edited after prepare and makes no commit', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    write(laneDir, 'src/index.js', 'lane change\n')
    commitAll(laneDir, 'Add feature')
    expect(prepareMerge({ root: mainDir, lane: 'hermes', runsDir }).ok).toBe(true)
    write(mainDir, 'src/index.js', 'Unstaged source edit\n')
    const headBefore = gitCmd(mainDir, ['rev-parse', 'HEAD'])

    expect(finishMerge({
      root: mainDir, lane: 'hermes', subject: 'Add feature', line: 'New merge line.', grade: 'A', fixes: '0',
      runsDir, runsPath: join(runsDir, 'runs.jsonl'), outcomesPath: join(runsDir, 'outcomes.jsonl'),
    })).toMatchObject({ ok: false, error: expect.stringContaining('src/index.js') })
    expect(gitCmd(mainDir, ['rev-parse', 'HEAD'])).toBe(headBefore)
    expect(defaultGitRunner(mainDir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).ok).toBe(true)
  })

  it('refuses an unstaged changelog edit and reports a failed changelog stage', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    const path = 'docs/agents/CHANGELOG.md'
    const line = 'New merge line.'
    const laneChangelog = insertUnreleasedLine(CHANGELOG_CRLF, 'Lane entry.')
    write(laneDir, path, laneChangelog)
    commitAll(laneDir, 'Log the change')
    expect(prepareMerge({ root: mainDir, lane: 'hermes', runsDir }).ok).toBe(true)
    const options = {
      root: mainDir, lane: 'hermes', subject: 'Log the change', line, grade: 'A', fixes: '0',
      runsDir, runsPath: join(runsDir, 'runs.jsonl'), outcomesPath: join(runsDir, 'outcomes.jsonl'),
    }

    const unstaged = insertUnreleasedLine(laneChangelog, line)
    write(mainDir, path, unstaged)
    expect(finishMerge(options)).toMatchObject({ ok: false, error: expect.stringContaining('unstaged') })
    expect(readFileSync(join(mainDir, path), 'utf8')).toBe(unstaged)
    const indexBefore = gitCmd(mainDir, ['diff', '--cached'])
    write(mainDir, path, laneChangelog)

    const git = (cwd, args) => args.includes('add') && args.includes(path)
      ? { ok: false, stderr: 'index is locked' }
      : defaultGitRunner(cwd, args)
    expect(finishMerge({ ...options, git })).toMatchObject({ ok: false, error: expect.stringContaining('index is locked') })
    expect(gitCmd(mainDir, ['diff', '--cached'])).toBe(indexBefore)
    expect(readFileSync(join(mainDir, path), 'utf8')).toBe(laneChangelog)
    expect(defaultGitRunner(mainDir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).ok).toBe(true)
  })

  it('refuses when no merge is in progress', () => {
    const { mainDir, runsDir } = setupFixture()
    const result = finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Finish test',
      line: 'Added line.',
      grade: 'A',
      fixes: '0',
      runsDir,
    })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('No merge is in progress.')
  })

  it('refuses changelog line with em dash or newline', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    write(laneDir, 'src/item.js', 'item\n')
    commitAll(laneDir, '0.1.401: Item')
    prepareMerge({ root: mainDir, lane: 'hermes', runsDir })

    const resultDash = finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Finish test',
      line: 'Line with \u2014 em dash.',
      grade: 'A',
      fixes: '0',
      runsDir,
    })
    expect(resultDash.ok).toBe(false)
    expect(resultDash.error).toBe('The changelog line cannot contain an em dash or a line break.')

    const resultNl = finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Finish test',
      line: 'Line with\nbreak.',
      grade: 'A',
      fixes: '0',
      runsDir,
    })
    expect(resultNl.ok).toBe(false)
    expect(resultNl.error).toBe('The changelog line cannot contain an em dash or a line break.')
  })

  it('refuses subject or trailer with em dash or newline leaving changelog and checkout unchanged', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    write(laneDir, 'src/item.js', 'item\n')
    commitAll(laneDir, '0.1.401: Item')
    prepareMerge({ root: mainDir, lane: 'hermes', runsDir })

    const changelogBefore = readFileSync(join(mainDir, 'docs/agents/CHANGELOG.md'), 'utf8')
    const statusBefore = gitCmd(mainDir, ['status', '--porcelain'])

    const resultSubjectDash = finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Subject with \u2014 em dash',
      line: 'Valid line.',
      grade: 'A',
      fixes: '0',
      runsDir,
    })
    expect(resultSubjectDash.ok).toBe(false)
    expect(resultSubjectDash.error).toBe('The subject cannot contain an em dash or a line break.')
    expect(readFileSync(join(mainDir, 'docs/agents/CHANGELOG.md'), 'utf8')).toBe(changelogBefore)
    expect(gitCmd(mainDir, ['status', '--porcelain'])).toBe(statusBefore)

    const resultSubjectNl = finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Subject with\nnewline',
      line: 'Valid line.',
      grade: 'A',
      fixes: '0',
      runsDir,
    })
    expect(resultSubjectNl.ok).toBe(false)
    expect(resultSubjectNl.error).toBe('The subject cannot contain an em dash or a line break.')
    expect(readFileSync(join(mainDir, 'docs/agents/CHANGELOG.md'), 'utf8')).toBe(changelogBefore)
    expect(gitCmd(mainDir, ['status', '--porcelain'])).toBe(statusBefore)

    const resultTrailerDash = finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Valid subject',
      line: 'Valid line.',
      grade: 'A',
      fixes: '0',
      trailer: 'Reviewed-by: tester \u2014 tag',
      runsDir,
    })
    expect(resultTrailerDash.ok).toBe(false)
    expect(resultTrailerDash.error).toBe('The trailer cannot contain an em dash or a line break.')
    expect(readFileSync(join(mainDir, 'docs/agents/CHANGELOG.md'), 'utf8')).toBe(changelogBefore)
    expect(gitCmd(mainDir, ['status', '--porcelain'])).toBe(statusBefore)

    const resultTrailerNl = finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Valid subject',
      line: 'Valid line.',
      grade: 'A',
      fixes: '0',
      trailer: 'Reviewed-by: tester\nExtra line',
      runsDir,
    })
    expect(resultTrailerNl.ok).toBe(false)
    expect(resultTrailerNl.error).toBe('The trailer cannot contain an em dash or a line break.')
    expect(readFileSync(join(mainDir, 'docs/agents/CHANGELOG.md'), 'utf8')).toBe(changelogBefore)
    expect(gitCmd(mainDir, ['status', '--porcelain'])).toBe(statusBefore)
  })

  it('writes changelog keeping CRLF line ends, commits, and records outcome', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    write(laneDir, 'src/finished.js', 'finished\n')
    commitAll(laneDir, '0.1.401: Finish item')

    const runsFile = join(runsDir, 'runs.jsonl')
    writeFileSync(runsFile, `${JSON.stringify({ branch: 'feat/hermes-task', briefs: ['T1'] })}\n`)

    const prep = prepareMerge({ root: mainDir, lane: 'hermes', runsDir })
    expect(prep.ok).toBe(true)

    const outcomesPath = join(runsDir, 'outcomes.jsonl')

    const finish = finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Finish item',
      line: 'A new feature added.',
      grade: 'A-',
      fixes: '0',
      ids: ['T1'],
      trailer: 'Reviewed-by: tester',
      outcomesPath,
      runsPath: runsFile,
    })

    expect(finish.ok).toBe(true)
    expect(finish.commitSubject).toBe('0.1.401: Merge T1, Finish item')
    expect(finish.isClean).toBe(true)

    const lastCommitMsg = gitCmd(mainDir, ['log', '-1', '--pretty=%B'])
    expect(lastCommitMsg).toContain('0.1.401: Merge T1, Finish item')
    expect(lastCommitMsg).toContain('Reviewed-by: tester')

    const changelog = readFileSync(join(mainDir, 'docs/agents/CHANGELOG.md'), 'utf8')
    expect(changelog).toContain(`## Unreleased${CRLF}${CRLF}- A new feature added.${CRLF}- Older line.`)
    expect(changelog.includes('\r\n')).toBe(true)

    const outcomeContent = readFileSync(outcomesPath, 'utf8')
    const outcomeRecord = JSON.parse(outcomeContent.trim())
    expect(outcomeRecord.branch).toBe('feat/hermes-task')
    expect(outcomeRecord.outcome).toBe('merged')
    expect(outcomeRecord.grade).toBe('A-')
    expect(outcomeRecord.fixes).toBe(0)
    expect(outcomeRecord.version).toBe('0.1.401')
  })

  it('reports skipping --line when the merge adds an Unreleased entry for one of its briefs', async () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    const path = 'docs/agents/CHANGELOG.md'
    const laneChangelog = insertUnreleasedLine(CHANGELOG_CRLF, 'The lane logged its change (T1).')
    write(laneDir, path, laneChangelog)
    commitAll(laneDir, '0.1.401: Log the change')

    const runsPath = join(runsDir, 'runs.jsonl')
    writeFileSync(runsPath, `${JSON.stringify({ branch: 'feat/hermes-task', briefs: ['T2', 'T1'] })}\n`)
    expect(prepareMerge({ root: mainDir, lane: 'hermes', runsDir }).ok).toBe(true)

    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const code = await main(
        ['hermes', '--finish', '--subject', 'Log the change', '--line', 'The merge logged its change (T1).', '--grade', 'A', '--fixes', '0'],
        { root: mainDir, runsPath, outcomesPath: join(runsDir, 'outcomes.jsonl') },
      )
      expect(code).toBe(0)
      expect(log).toHaveBeenCalledWith('Skipped --line because the merged changelog already has the Unreleased entry.')
    } finally {
      log.mockRestore()
    }
    expect(readFileSync(join(mainDir, path), 'utf8')).toBe(laneChangelog)
    expect(gitCmd(mainDir, ['log', '-1', '--pretty=%s'])).toBe('0.1.401: Merge T2, T1, Log the change')
  })

  it('uses --line when the merge adds no matching Unreleased entry', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    const path = 'docs/agents/CHANGELOG.md'
    const line = 'The merge logged its change (T1).'
    const before = insertUnreleasedLine(CHANGELOG_CRLF, 'An earlier entry named T1.')
    write(mainDir, path, before)
    commitAll(mainDir, '0.1.401: Log an earlier change')
    gitCmd(laneDir, ['merge', '--ff-only', 'refs/heads/main'])
    const laneChangelog = insertUnreleasedLine(before, 'The lane logged T10.').replace('- First.', `- ${line}`)
    write(laneDir, path, laneChangelog)
    commitAll(laneDir, '0.1.401: Log other changes')

    const runsPath = join(runsDir, 'runs.jsonl')
    writeFileSync(runsPath, `${JSON.stringify({ branch: 'feat/hermes-task', briefs: ['T10'] })}\n`)
    expect(prepareMerge({ root: mainDir, lane: 'hermes', runsDir }).ok).toBe(true)

    expect(finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Log the change',
      line,
      grade: 'A',
      fixes: '0',
      ids: ['T1'],
      runsPath,
      outcomesPath: join(runsDir, 'outcomes.jsonl'),
    })).toMatchObject({ ok: true, skippedChangelogLine: false, commitSubject: '0.1.401: Merge T1, Log the change' })
    expect(readFileSync(join(mainDir, path), 'utf8')).toBe(insertUnreleasedLine(laneChangelog, line))
  })

  it('uses --line when a new Unreleased heading names the brief', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    const path = 'docs/agents/CHANGELOG.md'
    const laneChangelog = CHANGELOG_CRLF.replace('- Older line.', `- Older line.${CRLF}${CRLF}### Follow-ups to T1${CRLF}`)
    write(laneDir, path, laneChangelog)
    commitAll(laneDir, '0.1.401: Add a follow-up heading')
    expect(prepareMerge({ root: mainDir, lane: 'hermes', runsDir }).ok).toBe(true)
    const broughtEntry = branchBroughtUnreleasedLine(mainDir, 'feat/hermes-task')

    const line = 'The merge logged its change (T1).'
    expect(finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Log the change',
      line,
      grade: 'A',
      fixes: '0',
      ids: ['T1'],
      runsDir,
      outcomesPath: join(runsDir, 'outcomes.jsonl'),
    })).toMatchObject({ ok: true, skippedChangelogLine: false })
    expect(readFileSync(join(mainDir, path), 'utf8')).toBe(insertUnreleasedLine(laneChangelog, line))
    expect(broughtEntry).toBe(false)
  })

  it('keeps one exact --line bullet when both sides already added it', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    const path = 'docs/agents/CHANGELOG.md'
    const line = 'Both sides logged the change (T1).'
    const changelog = insertUnreleasedLine(CHANGELOG_CRLF, line)
    write(mainDir, path, changelog)
    commitAll(mainDir, '0.1.401: Log the change on main')
    write(laneDir, path, changelog)
    write(laneDir, 'src/item.js', 'export const item = true\n')
    commitAll(laneDir, '0.1.401: Log the change on the lane')
    expect(prepareMerge({ root: mainDir, lane: 'hermes', runsDir }).ok).toBe(true)
    expect(gitCmd(mainDir, ['diff', 'HEAD', '--', path])).toBe('')

    expect(finishMerge({
      root: mainDir,
      lane: 'hermes',
      subject: 'Log the change',
      line,
      grade: 'A',
      fixes: '0',
      ids: ['T1'],
      runsDir,
      outcomesPath: join(runsDir, 'outcomes.jsonl'),
    })).toMatchObject({ ok: true, skippedChangelogLine: true })
    expect(readFileSync(join(mainDir, path), 'utf8')).toBe(changelog)
  })
})

describe('--abort command execution', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('aborts merge in progress cleanly', () => {
    const { mainDir, laneDir, runsDir } = setupFixture()
    write(laneDir, 'src/abort.js', 'abort test\n')
    commitAll(laneDir, '0.1.401: Abort test commit')

    prepareMerge({ root: mainDir, lane: 'hermes', runsDir })
    expect(gitCmd(mainDir, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).toBeTruthy()

    const result = abortMerge({ root: mainDir })
    expect(result.ok).toBe(true)
    expect(gitCmd(mainDir, ['status', '--porcelain'])).toBe('')
  })
})
