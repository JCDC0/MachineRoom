import { fakeOwnerHeaders, fakeResolveOwner } from './helpers/owner.js'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { gitPath } from '../server/programPath.js'
import { createReviewsApi } from '../server/reviews.js'
import { TEST_GIT_ARGS, testGitEnv } from './helpers/gitEnv.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'
import { SLOW_TEST_TIMEOUT_MS } from './helpers/timeout.js'

const GIT_ENV = testGitEnv({})
const cleanups = []
const savedGitEnv = new Map()
let templateRoot = ''
let templateRepo = ''
let templateCheckpointHead = ''
let templateHead = ''
let templateCommits = ''

beforeAll(() => {
  for (const [key, value] of Object.entries(GIT_ENV)) {
    savedGitEnv.set(key, process.env[key])
    process.env[key] = value
  }
  templateRoot = makeTempDir('mr-rewind-template-')
  templateRepo = join(templateRoot, 'repo')
  mkdirSync(templateRepo)
  git(templateRepo, ['init', '-q', '-b', 'main'])
  writeFileSync(join(templateRepo, 'a.txt'), 'one\n')
  git(templateRepo, ['add', '.'])
  git(templateRepo, ['commit', '-qm', 'Start'])
  templateCheckpointHead = git(templateRepo, ['rev-parse', 'HEAD'])
  git(templateRepo, ['switch', '-q', '-c', 'feat/rewind'])
  writeFileSync(join(templateRepo, 'b.txt'), 'two\n')
  git(templateRepo, ['add', '.'])
  git(templateRepo, ['commit', '-qm', 'Run commit'])
  templateHead = git(templateRepo, ['rev-parse', 'HEAD'])
  templateCommits = git(templateRepo, ['log', '--oneline', `${templateCheckpointHead}..HEAD`])
  git(templateRepo, ['switch', '-q', 'main'])
})

afterAll(() => {
  removeTempDir(templateRoot)
  for (const [key, value] of savedGitEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()()
})

function git(cwd, args) {
  return execFileSync(gitPath(), [...TEST_GIT_ARGS, ...args], {
    cwd,
    windowsHide: true,
    encoding: 'utf8',
    env: testGitEnv(),
  }).trim()
}

function setup({ dirty = false, branch = 'feat/rewind', throwing = false } = {}) {
  const dir = makeTempDir('mr-rewind-')
  cleanups.push(() => removeTempDir(dir))
  const repo = join(dir, 'repo')
  const worktree = join(dir, 'lane')
  const agentsDir = join(dir, 'docs', 'agents')
  const runsFolder = join(dir, 'runs')
  mkdirSync(agentsDir, { recursive: true })
  mkdirSync(runsFolder)
  cpSync(templateRepo, repo, { recursive: true })
  git(repo, ['worktree', 'add', '-q', worktree, 'feat/rewind'])
  const checkpointHead = templateCheckpointHead
  const head = templateHead
  writeFileSync(join(agentsDir, 'lanes.json'), JSON.stringify({ lane1: { name: 'Lane 1', worktree } }))
  const record = {
    lane: 'lane1',
    startedAt: '2026-11-17T10-00-00.000Z',
    checkpoint: { head: checkpointHead, branch, dirty },
    commits: templateCommits,
  }
  const answers = []
  const messages = []
  const api = createReviewsApi({
    resolveOwner: fakeResolveOwner,
    projectRoot: repo,
    briefsDir: agentsDir,
    runsFolder,
    sendJson: (req, res, status, body) => answers.push({ status, body }),
    readJsonBody: async (req) => req.body,
    orchestrators: () => ({
      idForToken: () => null,
      find: () => ({ deliver: (from, text) => { if (throwing) throw new Error('down'); messages.push({ from, text }) } }),
    }),
    readRuns: () => [record],
  })
  const url = new URL('http://127.0.0.1/api/control/reviews/lane1/rewind')
  const post = async (body, headers = fakeOwnerHeaders) => {
    await api.handle({ method: 'POST', headers, body }, {}, url)
    return answers.at(-1)
  }
  const get = async () => {
    await api.handle({ method: 'GET', headers: {} }, {}, url)
    return answers.at(-1)
  }
  return { record, worktree, repo, runsFolder, checkpointHead, head, messages, post, get }
}

describe('lane rewind', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('previews the commits and files a rewind drops', async () => {
    const s = setup()
    const answer = await s.get()
    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({ checkpointHead: s.checkpointHead, head: s.head, files: ['b.txt'] })
    expect(answer.body.commits).toHaveLength(1)
        expect(answer.body.recoveryRef).toMatch(/^refs\/machineroom\/recovery\/lane1-[0-9a-f]{6}-2026-11-17T10-00-00\.000Z$/)
  })

  it('moves a clean lane back, keeps the old head in a recovery ref and tells the orchestrator', async () => {
    const s = setup()
    const answer = await s.post({ confirmed: true, expectedHead: s.head })
    expect(answer.status).toBe(200)
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.checkpointHead)
    expect(git(s.worktree, ['rev-parse', answer.body.recoveryRef])).toBe(s.head)
    expect(answer.body.restore).toBe(`git reset --keep ${answer.body.recoveryRef}`)
    expect(s.messages).toEqual([
      {
        from: 'room',
        text: `lane1 was rewound to ${s.checkpointHead.slice(0, 7)}; its last run's commits are kept at ${answer.body.recoveryRef}.`,
      },
    ])
  })

  it('refuses a dirty worktree, an untracked file included', async () => {
    const s = setup()
    writeFileSync(join(s.worktree, 'c.txt'), 'loose\n')
    const answer = await s.post({ confirmed: true, expectedHead: s.head })
    expect(answer).toEqual({ status: 409, body: { error: 'The lane has uncommitted changes, so it was not rewound.' } })
    expect(existsSync(join(s.runsFolder, 'lane1.lock'))).toBe(false)
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.head)
  })

  it('refuses a commit the last run did not record', async () => {
    const s = setup()
    writeFileSync(join(s.worktree, 'hand.txt'), 'hand\n')
    git(s.worktree, ['add', '.'])
    git(s.worktree, ['commit', '-qm', 'By hand'])
    const head = git(s.worktree, ['rev-parse', 'HEAD'])
    const answer = await s.post({ confirmed: true, expectedHead: head })
    expect(answer).toEqual({
      status: 409,
      body: { error: 'The lane has commits the last run did not record, so it was not rewound.' },
    })
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(head)
  })

  it('refuses when the head moved since the preview', async () => {
    const s = setup()
    const answer = await s.post({ confirmed: true, expectedHead: s.checkpointHead })
    expect(answer).toEqual({ status: 409, body: { error: 'The lane moved since you read it. Read it again.' } })
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.head)
  })

  it('refuses while a run is going', async () => {
    const s = setup()
    writeFileSync(join(s.runsFolder, 'lane1.lock'), String(process.pid))
    const answer = await s.post({ confirmed: true, expectedHead: s.head })
    expect(answer).toEqual({ status: 409, body: { error: 'The lane has a run going, so stop it first.' } })
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.head)
  })

  it('refuses a commit from an earlier run', async () => {
    const s = setup()
    s.record.commits = ''
    const answer = await s.post({ confirmed: true, expectedHead: s.head })
    expect(answer.status).toBe(409)
    expect(answer.body.error).toBe('The lane has commits the last run did not record, so it was not rewound.')
  })

  it('answers 200 when the room message throws, and refuses a second rewind of the same run', async () => {
    const s = setup({ throwing: true })
    const answer = await s.post({ confirmed: true, expectedHead: s.head })
    expect(answer.status).toBe(200)
    expect(existsSync(join(s.runsFolder, 'lane1.lock'))).toBe(false)
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.checkpointHead)
    expect(git(s.worktree, ['rev-parse', answer.body.recoveryRef])).toBe(s.head)
    git(s.worktree, ['reset', '--hard', s.head])
    expect(await s.post({ confirmed: true, expectedHead: s.head })).toEqual({ status: 409, body: { error: 'This run was already rewound.' } })
    expect(existsSync(join(s.runsFolder, 'lane1.lock'))).toBe(false)
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.head)
  })

  it('answers 500 with no path and frees the lock when the recovery ref cannot be written', async () => {
    const s = setup()
    writeFileSync(join(s.repo, '.git', 'refs', 'machineroom'), 'blocked')
    const answer = await s.post({ confirmed: true, expectedHead: s.head })
    expect(answer).toEqual({ status: 500, body: { error: 'The rewind failed.' } })
    expect(existsSync(join(s.runsFolder, 'lane1.lock'))).toBe(false)
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.head)
  })

  it('answers 500, not a run going, when the lock cannot be taken for another reason', async () => {
    const s = setup()
    mkdirSync(join(s.runsFolder, 'lane1.lock'))
    const answer = await s.post({ confirmed: true, expectedHead: s.head })
    expect(answer).toEqual({ status: 500, body: { error: 'The rewind failed.' } })
  })

  it('refuses while the lane lock is held and moves nothing', async () => {
    const s = setup()
    writeFileSync(join(s.runsFolder, 'lane1.lock'), String(process.pid))
    expect((await s.post({ confirmed: true, expectedHead: s.head })).status).toBe(409)
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.head)
  })

  it('refuses a run that started on unsaved work', async () => {
    const s = setup({ dirty: true })
    const answer = await s.post({ confirmed: true, expectedHead: s.head })
    expect(answer).toEqual({
      status: 409,
      body: { error: 'The run started on unsaved work, so it cannot be rewound to its start.' },
    })
    expect((await s.get()).body).toMatchObject({ allowed: false })
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.head)
  })

  it('refuses an unauthenticated or unconfirmed request', async () => {
    const s = setup()
    expect((await s.post({ confirmed: true, expectedHead: s.head }, {})).status).toBe(401)
    expect((await s.post({ expectedHead: s.head })).status).toBe(400)
    expect((await s.post({ confirmed: true })).status).toBe(400)
    expect(git(s.worktree, ['rev-parse', 'HEAD'])).toBe(s.head)
    expect(s.messages).toEqual([])
  })
})
