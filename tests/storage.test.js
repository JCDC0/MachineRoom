import { ownerPairing, ownerRefusal, pairOwner } from './helpers/owner.js'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { link, lstat, readdir, realpath, rename, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBridge } from '../server/index.js'
import {
  ARCHIVE_CHANGED_REASON,
  ARCHIVE_PATH_PROBLEM,
  CONFIRM_PROBLEM,
  DAYS_PROBLEM,
  DESTINATION_EXISTS_REASON,
  FILES_PROBLEM,
  NOT_ELIGIBLE_REASON,
  STAT_CONCURRENCY,
  applyStorageArchive,
  ARCHIVE_CLAIM_ORPHAN_MS,
  measureDirectoryBytes,
  measureStorage,
  moveFileSafe,
  previewStorageArchive,
  worktreesCleanCommand,
} from '../server/storage.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal()
  return { ...fs, rename: vi.fn(fs.rename), unlink: vi.fn(fs.unlink) }
})

const fsPromises = await vi.importActual('node:fs/promises')
const NO_GIT_CONFIG = join(tmpdir(), 'machineroom-storage-no-git-config')
const DAY_MS = 24 * 60 * 60 * 1000
const NOW_MS = Date.UTC(2026, 10, 13, 12, 0, 0)
const OLD_45_MS = NOW_MS - 45 * DAY_MS
const RECENT_5_MS = NOW_MS - 5 * DAY_MS

const cleanups = []

afterEach(async () => {
  vi.mocked(rename).mockReset()
  vi.mocked(unlink).mockReset()
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn()
  }
})

function writeAgedFile(filePath, content, mtimeMs) {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, content)
  if (typeof mtimeMs === 'number') {
    const date = new Date(mtimeMs)
    utimesSync(filePath, date, date)
  }
  return Buffer.byteLength(content, 'utf8')
}

function testGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    shell: false,
    windowsHide: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_CONFIG_SYSTEM: NO_GIT_CONFIG,
      GIT_CONFIG_GLOBAL: NO_GIT_CONFIG,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'MachineRoom Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'MachineRoom Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  })
}

function buildSyntheticFixture() {
  const base = makeTempDir('mr-storage-')
  cleanups.push(() => removeTempDir(base))
  const project = join(base, 'project')
  const runs = join(base, 'runs')
  const recordings = join(project, 'public', 'recordings')
  const worktrees = join(project, '.worktrees')
  mkdirSync(project, { recursive: true })
  mkdirSync(runs, { recursive: true })
  mkdirSync(recordings, { recursive: true })
  mkdirSync(join(worktrees, 'agy'), { recursive: true })
  mkdirSync(join(worktrees, 'codex'), { recursive: true })
  return { base, project, runs, recordings, worktrees }
}

async function sequentialWalkBytes(dirPath) {
  let bytes = 0
  const stack = [dirPath]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      entries = []
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
        continue
      }
      if (entry.isFile()) {
        try {
          const info = await lstat(fullPath)
          if (info.isFile()) bytes += info.size
        } catch {
        }
      }
    }
  }
  return bytes
}

describe('server/storage', () => {
  it('skips linked recordings outside the project unless explicitly configured', async () => {
    const { base, project, recordings, runs } = buildSyntheticFixture()
    const outside = join(base, 'outside')
    const name = 'old-run.jsonl'
    renameSync(recordings, outside)
    writeAgedFile(join(outside, name), 'recording', OLD_45_MS)
    symlinkSync(outside, recordings, process.platform === 'win32' ? 'junction' : 'dir')
    const options = { runsFolder: runs, projectRoot: project, now: () => NOW_MS, files: [name] }
    expect((await measureStorage(options)).kinds.recordings.count).toBe(0)
    expect((await previewStorageArchive(options)).files).toEqual([])
    expect((await applyStorageArchive(options)).count).toBe(0)
    expect(readFileSync(join(outside, name), 'utf8')).toBe('recording')

    const approved = { ...options, recordingsFolder: recordings }
    expect((await measureStorage(approved)).kinds.recordings.count).toBe(1)
    const result = await applyStorageArchive(approved)
    expect(result.count).toBe(1)
    expect(readFileSync(result.moved[0].destination, 'utf8')).toBe('recording')
    expect(existsSync(join(outside, name))).toBe(false)
  })

  it.each(['before the move', 'before unlinking', 'after replacing the file'])('skips a recording source changed %s', async (when) => {
    const { base, project, recordings, runs } = buildSyntheticFixture()
    const name = 'old-run.jsonl'
    const source = join(recordings, name)
    const outside = join(base, 'outside')
    const saved = join(base, 'saved')
    const replacedFile = join(recordings, 'saved-run.jsonl')
    writeAgedFile(source, 'original recording', OLD_45_MS)
    writeAgedFile(join(outside, name), 'outside recording', OLD_45_MS)
    const swapDir = () => {
      renameSync(recordings, saved)
      symlinkSync(outside, recordings, process.platform === 'win32' ? 'junction' : 'dir')
    }
    const result = await applyStorageArchive({
      runsFolder: runs,
      projectRoot: project,
      now: () => NOW_MS,
      files: [name],
      beforeMove: () => {
        if (when === 'before the move') swapDir()
      },
      linkFn: async (from, to) => {
        await link(from, to)
        if (when === 'before unlinking') swapDir()
        if (when === 'after replacing the file') {
          renameSync(source, replacedFile)
          writeAgedFile(source, 'replacement recording', OLD_45_MS)
        }
      },
    })
    expect(result.moved).toEqual([])
    expect(result.skipped).toEqual([{ name, reason: NOT_ELIGIBLE_REASON }])
    expect(readFileSync(join(outside, name), 'utf8')).toBe('outside recording')
    const original = when === 'after replacing the file' ? replacedFile : join(saved, name)
    expect(readFileSync(original, 'utf8')).toBe('original recording')
    expect(existsSync(join(runs, 'archive', '2026-09', name))).toBe(false)
  })

  it('counts missing folders as 0 and measures synthetic runs, recordings, conversations and worktrees by kind', async () => {
    const base = makeTempDir('mr-storage-empty-')
    cleanups.push(() => removeTempDir(base))
    const emptySummary = await measureStorage({
      runsFolder: join(base, 'missing-runs'),
      projectRoot: join(base, 'missing-project'),
    })
    expect(emptySummary.kinds).toEqual({
      logs: { count: 0, bytes: 0 },
      recordings: { count: 0, bytes: 0 },
      conversations: { count: 0, bytes: 0 },
      worktrees: { count: 0, bytes: 0 },
    })
    expect(emptySummary.totalBytes).toBe(0)
    expect(emptySummary.worktrees.clean).toEqual([])

    const fixture = buildSyntheticFixture()
    const targetOutside = join(fixture.base, 'shared-node-modules')
    mkdirSync(targetOutside, { recursive: true })
    writeFileSync(join(targetOutside, 'huge.bin'), 'x'.repeat(2000))

    let logBytes = 0
    logBytes += writeAgedFile(join(fixture.runs, 'agy-20260925-100000-001.log'), 'log-old-1\n', OLD_45_MS)
    logBytes += writeAgedFile(
      join(fixture.runs, 'agy-20260925-100000-001.meta.json'),
      JSON.stringify({ lane: 'agy' }),
      OLD_45_MS
    )
    logBytes += writeAgedFile(
      join(fixture.runs, 'agy-20260925-100000-001.usage.json'),
      JSON.stringify({ totalUsd: 0.1 }),
      OLD_45_MS
    )
    logBytes += writeAgedFile(join(fixture.runs, 'orchestrator-abc-chat-20260925-100000-001.meta.json'), '{}', OLD_45_MS)

    mkdirSync(join(fixture.runs, 'archive', '2026-08'), { recursive: true })
    writeAgedFile(join(fixture.runs, 'archive', '2026-08', 'already-archived.log'), 'ignored\n', OLD_45_MS)

    let recordingBytes = 0
    writeAgedFile(join(fixture.recordings, 'index.json'), JSON.stringify([{ name: 'rec-kept' }]), OLD_45_MS)
    recordingBytes += writeAgedFile(join(fixture.recordings, 'rec-kept-run.jsonl'), '{"frame":1}\n', OLD_45_MS)
    recordingBytes += writeAgedFile(join(fixture.recordings, 'rec-kept-agents.json'), '{"agents":[]}\n', OLD_45_MS)
    recordingBytes += writeAgedFile(join(fixture.recordings, 'rec-kept-tree.json'), '{"files":[]}\n', OLD_45_MS)

    let conversationBytes = 0
    conversationBytes += writeAgedFile(
      join(fixture.runs, 'orchestrator-abc.json'),
      JSON.stringify({ messages: [{ text: 'hello' }] }),
      OLD_45_MS
    )
    conversationBytes += writeAgedFile(
      join(fixture.runs, 'orchestrator-abc-sub1.json'),
      JSON.stringify({ messages: [] }),
      OLD_45_MS
    )
    writeAgedFile(join(fixture.runs, 'orchestrator-abc.lock'), 'pid=999999\n', NOW_MS)

    let worktreeBytes = 0
    worktreeBytes += writeAgedFile(join(fixture.worktrees, 'agy', 'note.txt'), 'agy-worktree', NOW_MS)
    worktreeBytes += writeAgedFile(join(fixture.worktrees, 'codex', 'sub', 'code.js'), 'export const x = 1\n', NOW_MS)
    symlinkSync(targetOutside, join(fixture.worktrees, 'agy', 'node_modules'), 'junction')

    const summary = await measureStorage({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      collectWorktreesFn: () => ({
        project: fixture.project,
        branch: 'main',
        worktrees: [
          {
            lane: 'agy',
            path: join(fixture.worktrees, 'agy'),
            branch: 'feat/done',
            ahead: 0,
            dirty: false,
            ignored: 0,
            merged: true,
            running: false,
            locked: false,
            prunable: false,
          },
          {
            lane: 'codex',
            path: join(fixture.worktrees, 'codex'),
            branch: 'feat/wip',
            ahead: 1,
            dirty: true,
            ignored: 0,
            merged: false,
            running: false,
            locked: false,
            prunable: false,
          },
        ],
      }),
    })

    expect(summary.kinds).toEqual({
      logs: { count: 4, bytes: logBytes },
      recordings: { count: 3, bytes: recordingBytes },
      conversations: { count: 2, bytes: conversationBytes },
      worktrees: { count: 2, bytes: worktreeBytes },
    })
    expect(summary.totalBytes).toBe(logBytes + recordingBytes + conversationBytes + worktreeBytes)
    expect(summary.worktrees.clean).toEqual([
      {
        lane: 'agy',
        branch: 'feat/done',
        path: join(fixture.worktrees, 'agy'),
        bytes: Buffer.byteLength('agy-worktree', 'utf8'),
      },
    ])
    expect(summary.worktrees.command).toBe(worktreesCleanCommand(fixture.project))
  })

  it('excludes running runs, held lane locks, kept recordings and saved conversations from preview', async () => {
    const fixture = buildSyntheticFixture()

    writeAgedFile(join(fixture.runs, 'agy-20260920-090000-001.log'), 'done-old-log', OLD_45_MS)
    writeAgedFile(
      join(fixture.runs, 'agy-20260920-090000-001.meta.json'),
      JSON.stringify({ lane: 'agy' }),
      OLD_45_MS
    )
    writeAgedFile(
      join(fixture.runs, 'agy-20260920-090000-001.usage.json'),
      JSON.stringify({ tokens: 10 }),
      OLD_45_MS
    )
    writeAgedFile(join(fixture.runs, 'agy-20261108-090000-002.log'), 'recent-log', RECENT_5_MS)

    writeAgedFile(join(fixture.runs, 'opencode-20260919-080000-001.log'), 'running-old-log', OLD_45_MS)
    writeAgedFile(
      join(fixture.runs, 'opencode-20260919-080000-001.meta.json'),
      JSON.stringify({ lane: 'opencode' }),
      OLD_45_MS
    )
    writeAgedFile(join(fixture.runs, 'runner-20260917-070000-001.log'), 'is-running-log', OLD_45_MS)

    writeAgedFile(join(fixture.runs, 'codex-20260918-070000-001.log'), 'held-lock-log', OLD_45_MS)
    writeAgedFile(
      join(fixture.runs, 'codex-20260918-070000-001.meta.json'),
      JSON.stringify({ lane: 'codex' }),
      OLD_45_MS
    )
    writeFileSync(join(fixture.runs, 'codex.lock'), `${process.pid}\n`)
    writeFileSync(join(fixture.runs, 'agy.lock'), '999999999\n')
    writeFileSync(join(fixture.runs, 'orchestrator-abc.lock'), `${process.pid}\n`)
    writeAgedFile(join(fixture.runs, 'orchestrator-abc-chat-20260920-090000-001.log'), 'old-chat-turn', OLD_45_MS)

    writeAgedFile(join(fixture.runs, 'orchestrator-abc.json'), '{"messages":[]}', OLD_45_MS)

    writeAgedFile(join(fixture.recordings, 'index.json'), JSON.stringify([{ name: 'in-index-old' }]), OLD_45_MS)
    writeAgedFile(join(fixture.recordings, 'in-index-old-run.jsonl'), '{}', OLD_45_MS)
    writeAgedFile(join(fixture.recordings, 'kept-by-record-run.jsonl'), '{}', OLD_45_MS)
    writeAgedFile(join(fixture.recordings, 'orphan-old-run.jsonl'), '{"frame":1}', OLD_45_MS)
    writeAgedFile(join(fixture.recordings, 'orphan-old-agents.json'), '{}', OLD_45_MS)
    writeAgedFile(join(fixture.recordings, 'orphan-old-tree.json'), '{}', OLD_45_MS)

    const records = [
      {
        lane: 'agy',
        startedAt: new Date(OLD_45_MS).toISOString(),
        exitCode: 0,
        log: join(fixture.runs, 'agy-20260920-090000-001.log'),
      },
      {
        lane: 'agy',
        startedAt: new Date(RECENT_5_MS).toISOString(),
        exitCode: 0,
        log: join(fixture.runs, 'kept-by-record.log'),
      },
      {
        lane: 'agy',
        startedAt: new Date(OLD_45_MS).toISOString(),
        exitCode: 0,
        log: join(fixture.runs, 'orphan-old.log'),
      },
    ]
    writeFileSync(join(fixture.runs, 'runs.jsonl'), records.map((row) => JSON.stringify(row)).join('\n') + '\n')

    const preview = await previewStorageArchive({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      days: 30,
      now: () => NOW_MS,
      openRuns: () => [{ name: 'opencode-20260919-080000-001', lane: 'opencode' }],
      isRunningFn: (lane) => lane === 'runner',
      isHolderAliveFn: (holder, path) => {
        if (path.endsWith('codex.lock') && holder.pid === process.pid) return true
        return false
      },
    })

    const previewNames = preview.files.map((item) => item.name).sort()
    expect(previewNames).toEqual([
      'agy-20260920-090000-001.log',
      'agy-20260920-090000-001.meta.json',
      'agy-20260920-090000-001.usage.json',
      'orchestrator-abc-chat-20260920-090000-001.log',
      'orphan-old-agents.json',
      'orphan-old-run.jsonl',
      'orphan-old-tree.json',
    ])
    expect(preview.files.every((item) => item.archiveDir === 'archive/2026-09')).toBe(true)
    expect(preview.totalBytes).toBe(preview.files.reduce((sum, item) => sum + item.bytes, 0))
  })

  it('archives exact previewed files into archive/YYYY-MM, keeps everything else, and moves nothing a second time', async () => {
    const fixture = buildSyntheticFixture()
    writeAgedFile(join(fixture.runs, 'agy-20260910-100000-001.log'), 'old-log-body', OLD_45_MS)
    writeAgedFile(join(fixture.runs, 'agy-20260910-100000-001.meta.json'), '{"lane":"agy"}', OLD_45_MS)
    writeAgedFile(join(fixture.runs, 'agy-20260910-100000-001.usage.json'), '{"cost":1}', OLD_45_MS)
    writeAgedFile(join(fixture.runs, 'agy-20261110-100000-002.log'), 'new-log-body', RECENT_5_MS)
    writeAgedFile(join(fixture.runs, 'orchestrator-abc.json'), '{"saved":true}', OLD_45_MS)
    writeAgedFile(join(fixture.worktrees, 'agy', 'keep.txt'), 'worktree-file', OLD_45_MS)
    writeAgedFile(join(fixture.recordings, 'orphan-agents.json'), '{"a":1}', OLD_45_MS)

    const preview = await previewStorageArchive({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      days: 30,
      now: () => NOW_MS,
    })
    expect(preview.files.map((item) => item.name).sort()).toEqual([
      'agy-20260910-100000-001.log',
      'agy-20260910-100000-001.meta.json',
      'agy-20260910-100000-001.usage.json',
      'orphan-agents.json',
    ])

    const previewNames = preview.files.map((item) => item.name)
    const oneName = 'agy-20260910-100000-001.log'
    const partial = await applyStorageArchive({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      days: 30,
      files: [oneName],
      now: () => NOW_MS,
    })
    expect(partial.ok).toBe(true)
    expect(partial.count).toBe(1)
    expect(partial.moved.map((item) => item.name)).toEqual([oneName])
    expect(existsSync(join(fixture.runs, 'agy-20260910-100000-001.meta.json'))).toBe(true)
    expect(existsSync(join(fixture.runs, 'agy-20260910-100000-001.usage.json'))).toBe(true)
    expect(existsSync(join(fixture.recordings, 'orphan-agents.json'))).toBe(true)

    const restNames = previewNames.filter((name) => name !== oneName)
    const archived = await applyStorageArchive({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      days: 30,
      files: restNames,
      now: () => NOW_MS,
    })

    expect(archived.ok).toBe(true)
    expect(archived.count).toBe(preview.count - 1)
    expect(partial.totalBytes + archived.totalBytes).toBe(preview.totalBytes)
    expect(archived.moved.map((item) => item.name).sort()).toEqual(restNames.slice().sort())
    expect(archived.skipped).toEqual([])

    expect(existsSync(join(fixture.runs, 'agy-20260910-100000-001.log'))).toBe(false)
    expect(existsSync(join(fixture.runs, 'agy-20260910-100000-001.meta.json'))).toBe(false)
    expect(existsSync(join(fixture.runs, 'agy-20260910-100000-001.usage.json'))).toBe(false)
    expect(existsSync(join(fixture.recordings, 'orphan-agents.json'))).toBe(false)

    const monthDir = join(fixture.runs, 'archive', '2026-09')
    expect(readFileSync(join(monthDir, 'agy-20260910-100000-001.log'), 'utf8')).toBe('old-log-body')
    expect(readFileSync(join(monthDir, 'agy-20260910-100000-001.meta.json'), 'utf8')).toBe('{"lane":"agy"}')
    expect(readFileSync(join(monthDir, 'agy-20260910-100000-001.usage.json'), 'utf8')).toBe('{"cost":1}')
    expect(readFileSync(join(monthDir, 'orphan-agents.json'), 'utf8')).toBe('{"a":1}')

    expect(existsSync(join(fixture.runs, 'agy-20261110-100000-002.log'))).toBe(true)
    expect(existsSync(join(fixture.runs, 'orchestrator-abc.json'))).toBe(true)
    expect(existsSync(join(fixture.worktrees, 'agy', 'keep.txt'))).toBe(true)

    const second = await applyStorageArchive({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      days: 30,
      files: previewNames,
      now: () => NOW_MS,
    })
    expect(second).toEqual({
      ok: true,
      days: 30,
      count: 0,
      totalBytes: 0,
      moved: [],
      skipped: previewNames.map((name) => ({ name, reason: NOT_ELIGIBLE_REASON })),
    })
  })

  it('lists real clean merged worktrees via git without deleting them', async () => {
    const base = makeTempDir('mr-storage-git-')
    cleanups.push(() => removeTempDir(base))
    const repo = join(base, 'repo')
    const runs = join(base, 'runs')
    mkdirSync(repo, { recursive: true })
    mkdirSync(runs, { recursive: true })
    testGit(repo, ['init', '-b', 'main'])
    testGit(repo, ['config', 'user.name', 'MachineRoom Test'])
    testGit(repo, ['config', 'user.email', 'test@example.invalid'])
    writeFileSync(join(repo, 'README.md'), 'init\n')
    testGit(repo, ['add', '.'])
    testGit(repo, ['commit', '-m', 'init'])

    const wtDir = join(repo, '.worktrees', 'agy')
    mkdirSync(join(repo, '.worktrees'), { recursive: true })
    testGit(repo, ['worktree', 'add', '-b', 'feat/merged', wtDir])

    const summary = await measureStorage({ runsFolder: runs, projectRoot: repo })
    expect(summary.kinds.worktrees.count).toBe(1)
    expect(summary.worktrees.clean).toHaveLength(1)
    expect(summary.worktrees.clean[0].lane).toBe('agy')
    expect(summary.worktrees.clean[0].branch).toBe('feat/merged')
    expect(summary.worktrees.command).toBe(worktreesCleanCommand(repo))
    expect(existsSync(wtDir)).toBe(true)
  })

  it('serves storage routes over the bridge and enforces owner credentials, Origin and confirmation', async () => {
    const fixture = buildSyntheticFixture()
    const bytes = writeAgedFile(join(fixture.runs, 'agy-20260915-100000-001.log'), 'http-archive-me', OLD_45_MS)

    const bridge = createBridge({
      ...ownerPairing,
      projectRoot: fixture.project,
      runsFolder: fixture.runs,
      port: 0,
      now: () => NOW_MS,
    })
    const { url } = await bridge.start(0)
    cleanups.push(() => bridge.stop())

    const storageResponse = await fetch(`${url}/api/storage`)
    expect(storageResponse.status).toBe(200)
    const storageBody = await storageResponse.json()
    expect(storageBody.kinds.logs).toEqual({ count: 1, bytes })

    const badDays = await fetch(`${url}/api/storage/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: 0 }),
    })
    expect(badDays.status).toBe(400)
    expect(await badDays.json()).toEqual({ error: DAYS_PROBLEM })

    const defaultPreview = await fetch(`${url}/api/storage/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(defaultPreview.status).toBe(200)
    const previewBody = await defaultPreview.json()
    expect(previewBody.days).toBe(30)
    expect(previewBody.count).toBe(1)
    expect(previewBody.totalBytes).toBe(bytes)

    const noOrigin = await fetch(`${url}/api/storage/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: 30, confirmed: true }),
    })
    expect(noOrigin.status).toBe(401)
    expect(await noOrigin.json()).toEqual(ownerRefusal)

    const evilOrigin = await fetch(`${url}/api/storage/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ days: 30, confirmed: true }),
    })
    expect(evilOrigin.status).toBe(403)

    const unconfirmed = await fetch(`${url}/api/storage/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await pairOwner(url) },
      body: JSON.stringify({ days: 30, confirmed: false }),
    })
    expect(unconfirmed.status).toBe(400)
    expect(await unconfirmed.json()).toEqual({ error: CONFIRM_PROBLEM })

    const missingFiles = await fetch(`${url}/api/storage/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await pairOwner(url) },
      body: JSON.stringify({ days: 30, confirmed: true }),
    })
    expect(missingFiles.status).toBe(400)
    expect(await missingFiles.json()).toEqual({ error: FILES_PROBLEM })

    const emptyFiles = await fetch(`${url}/api/storage/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await pairOwner(url) },
      body: JSON.stringify({ days: 30, files: [], confirmed: true }),
    })
    expect(emptyFiles.status).toBe(400)
    expect(await emptyFiles.json()).toEqual({ error: FILES_PROBLEM })

    const badFiles = await fetch(`${url}/api/storage/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await pairOwner(url) },
      body: JSON.stringify({ days: 30, files: ['../escape.log'], confirmed: true }),
    })
    expect(badFiles.status).toBe(400)
    expect(await badFiles.json()).toEqual({ error: FILES_PROBLEM })

    const previewNames = previewBody.files.map((item) => item.name)
    const archiveOk = await fetch(`${url}/api/storage/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await pairOwner(url) },
      body: JSON.stringify({ days: 30, files: previewNames, confirmed: true }),
    })
    expect(archiveOk.status).toBe(200)
    const archivedBody = await archiveOk.json()
    expect(archivedBody.ok).toBe(true)
    expect(archivedBody.count).toBe(1)
    expect(archivedBody.totalBytes).toBe(bytes)
    expect(archivedBody.skipped).toEqual([])
    expect(existsSync(join(fixture.runs, 'archive', '2026-09', 'agy-20260915-100000-001.log'))).toBe(true)

    const secondArchive = await fetch(`${url}/api/storage/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await pairOwner(url) },
      body: JSON.stringify({ days: 30, files: previewNames, confirmed: true }),
    })
    expect(secondArchive.status).toBe(200)
    expect(await secondArchive.json()).toEqual({
      ok: true,
      days: 30,
      count: 0,
      totalBytes: 0,
      moved: [],
      skipped: previewNames.map((name) => ({ name, reason: NOT_ELIGIBLE_REASON })),
    })
  })

  it('matches the sequential walk byte totals across nested folders and skipped symbolic links, and counts failed reads as 0', async () => {
    const fixture = buildSyntheticFixture()
    const opencodeWt = join(fixture.worktrees, 'opencode')
    mkdirSync(opencodeWt, { recursive: true })

    const outsideDir = join(fixture.base, 'outside-target')
    mkdirSync(outsideDir, { recursive: true })
    writeAgedFile(join(outsideDir, 'linked.bin'), 'z'.repeat(4096), NOW_MS)

    let expectedWorktreeBytes = 0
    const agyRoot = join(fixture.worktrees, 'agy')
    expectedWorktreeBytes += writeAgedFile(join(agyRoot, 'root.txt'), 'alpha', NOW_MS)
    expectedWorktreeBytes += writeAgedFile(join(agyRoot, 'src', 'index.js'), 'export const a = 1\n', NOW_MS)
    expectedWorktreeBytes += writeAgedFile(join(agyRoot, 'src', 'deep', 'leaf', 'data.json'), '{"ok":true}', NOW_MS)
    mkdirSync(join(agyRoot, 'empty', 'nested'), { recursive: true })
    symlinkSync(
      outsideDir,
      join(agyRoot, 'src', 'linked-modules'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )

    const codexRoot = join(fixture.worktrees, 'codex')
    for (let i = 0; i < 40; i += 1) {
      expectedWorktreeBytes += writeAgedFile(join(codexRoot, `mod-${i % 4}`, `f-${i}.txt`), 'x'.repeat(10 + i), NOW_MS)
    }

    const failingFile = join(opencodeWt, 'a', 'broken.txt')
    const nonFilePath = join(opencodeWt, 'a', 'special.txt')
    const failingBytes = writeAgedFile(failingFile, 'secret-unreadable', NOW_MS)
    const nonFileBytes = writeAgedFile(nonFilePath, 'not-a-regular-file', NOW_MS)
    const keptOpenCodeBytes = writeAgedFile(join(opencodeWt, 'a', 'b', 'kept.txt'), 'kept-bytes', NOW_MS)
    expectedWorktreeBytes += failingBytes + nonFileBytes + keptOpenCodeBytes

    const agySequential = await sequentialWalkBytes(agyRoot)
    const codexSequential = await sequentialWalkBytes(codexRoot)
    const opencodeSequential = await sequentialWalkBytes(opencodeWt)
    expect(agySequential + codexSequential + opencodeSequential).toBe(expectedWorktreeBytes)

    expect(await measureDirectoryBytes(agyRoot)).toBe(agySequential)
    expect(await measureDirectoryBytes(codexRoot)).toBe(codexSequential)
    expect(await measureDirectoryBytes(opencodeWt)).toBe(opencodeSequential)

    const summary = await measureStorage({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      collectWorktreesFn: () => ({ worktrees: [] }),
    })
    expect(summary.kinds.worktrees).toEqual({ count: 3, bytes: expectedWorktreeBytes })
    expect(summary.worktrees.bytes).toBe(expectedWorktreeBytes)
    expect(summary.totalBytes).toBe(expectedWorktreeBytes)

    const withFailureSummary = await measureStorage({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      collectWorktreesFn: () => ({ worktrees: [] }),
      lstatFn: async (filePath) => {
        if (filePath === failingFile) throw new Error('EACCES')
        if (filePath === nonFilePath) return { isFile: () => false, size: 9999 }
        return lstat(filePath)
      },
    })
    expect(withFailureSummary.kinds.worktrees).toEqual({
      count: 3,
      bytes: expectedWorktreeBytes - failingBytes - nonFileBytes,
    })
  })

  it('keeps at most 64 lstat calls in flight across the whole scan and standalone directory reads', async () => {
    expect(STAT_CONCURRENCY).toBe(64)
    const fixture = buildSyntheticFixture()
    let expectedRunsBytes = 0
    for (let i = 0; i < 70; i += 1) {
      expectedRunsBytes += writeAgedFile(join(fixture.runs, `agy-20261101-100000-${String(i).padStart(3, '0')}.log`), 'run-log', NOW_MS)
    }
    let expectedRecBytes = 0
    for (let i = 0; i < 30; i += 1) {
      expectedRecBytes += writeAgedFile(join(fixture.recordings, `rec-${i}-agents.json`), '{}', NOW_MS)
    }
    let expectedWtBytes = 0
    let agyBytes = 0
    for (let f = 0; f < 70; f += 1) {
      agyBytes += writeAgedFile(join(fixture.worktrees, 'agy', 'dir-0', `file-${f}.txt`), '12345678', NOW_MS)
    }
    for (let d = 1; d < 4; d += 1) {
      for (let f = 0; f < 10; f += 1) {
        agyBytes += writeAgedFile(join(fixture.worktrees, 'agy', `dir-${d}`, `file-${f}.txt`), '12345678', NOW_MS)
      }
    }
    expectedWtBytes += agyBytes
    for (const wt of ['codex', 'opencode', 'lane-4', 'lane-5', 'lane-6']) {
      for (let d = 0; d < 4; d += 1) {
        for (let f = 0; f < 20; f += 1) {
          expectedWtBytes += writeAgedFile(join(fixture.worktrees, wt, `dir-${d}`, `file-${f}.txt`), '12345678', NOW_MS)
        }
      }
    }

    let inFlight = 0
    let maxInFlight = 0
    let calls = 0
    const trackedLstat = async (filePath) => {
      calls += 1
      inFlight += 1
      if (inFlight > maxInFlight) maxInFlight = inFlight
      try {
        await new Promise((resolve) => setTimeout(resolve, 15))
        return await lstat(filePath)
      } finally {
        inFlight -= 1
      }
    }

    const summary = await measureStorage({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      collectWorktreesFn: () => ({ worktrees: [] }),
      lstatFn: trackedLstat,
    })

    expect(calls).toBe(70 + 30 + 100 + 5 * 4 * 20)
    expect(inFlight).toBe(0)
    expect(maxInFlight).toBe(STAT_CONCURRENCY)
    expect(summary.kinds.logs.bytes).toBe(expectedRunsBytes)
    expect(summary.kinds.recordings.bytes).toBe(expectedRecBytes)
    expect(summary.kinds.worktrees).toEqual({ count: 6, bytes: expectedWtBytes })
    expect(summary.totalBytes).toBe(expectedRunsBytes + expectedRecBytes + expectedWtBytes)

    inFlight = 0
    maxInFlight = 0
    calls = 0
    const standaloneWt = join(fixture.worktrees, 'agy')
    const singleBytes = await measureDirectoryBytes(standaloneWt, { lstatFn: trackedLstat })
    expect(calls).toBe(100)
    expect(inFlight).toBe(0)
    expect(maxInFlight).toBe(STAT_CONCURRENCY)
    expect(singleBytes).toBe(agyBytes)
  })

  it('refuses archive when the archive folder is a junction or symbolic link and keeps the source file', async (ctx) => {
    const fixture = buildSyntheticFixture()
    const outsideDir = join(fixture.base, 'outside-archive')
    mkdirSync(outsideDir, { recursive: true })
    const linkPath = join(fixture.runs, 'archive')
    try {
      symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    } catch (error) {
      if (error?.code === 'EPERM' || error?.code === 'EACCES' || error?.code === 'ENOTSUP') {
        ctx.skip()
        return
      }
      throw error
    }

    const logPath = join(fixture.runs, 'agy-20260910-100000-001.log')
    writeAgedFile(logPath, 'keep-me-in-runs', OLD_45_MS)

    await expect(
      applyStorageArchive({
        runsFolder: fixture.runs,
        projectRoot: fixture.project,
        days: 30,
        files: ['agy-20260910-100000-001.log'],
        now: () => NOW_MS,
      })
    ).rejects.toThrow(ARCHIVE_PATH_PROBLEM)

    expect(existsSync(logPath)).toBe(true)
    expect(readFileSync(logPath, 'utf8')).toBe('keep-me-in-runs')
    expect(readdirSync(outsideDir)).toEqual([])

    const bridge = createBridge({
      ...ownerPairing,
      projectRoot: fixture.project,
      runsFolder: fixture.runs,
      port: 0,
      now: () => NOW_MS,
    })
    const { url } = await bridge.start(0)
    cleanups.push(() => bridge.stop())

    const response = await fetch(`${url}/api/storage/archive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...await pairOwner(url) },
      body: JSON.stringify({ days: 30, files: ['agy-20260910-100000-001.log'], confirmed: true }),
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: ARCHIVE_PATH_PROBLEM })
    expect(existsSync(logPath)).toBe(true)
    expect(readdirSync(outsideDir)).toEqual([])
  })

  it('refuses archive when realpath places the archive or month folder outside the real runs folder', async () => {
    const fixture = buildSyntheticFixture()
    const outsideDir = join(fixture.base, 'outside-real')
    mkdirSync(outsideDir, { recursive: true })
    mkdirSync(join(fixture.runs, 'archive', '2026-09'), { recursive: true })
    const logPath = join(fixture.runs, 'agy-20260910-100000-001.log')
    writeAgedFile(logPath, 'keep-outside-check', OLD_45_MS)

    await expect(
      applyStorageArchive({
        runsFolder: fixture.runs,
        projectRoot: fixture.project,
        days: 30,
        files: ['agy-20260910-100000-001.log'],
        now: () => NOW_MS,
        realpathFn: async (targetPath) => {
          if (targetPath.endsWith('2026-09')) return outsideDir
          return realpath(targetPath)
        },
      })
    ).rejects.toThrow(ARCHIVE_PATH_PROBLEM)
    expect(existsSync(logPath)).toBe(true)
    expect(readdirSync(outsideDir)).toEqual([])
  })

  it('refuses archive when a month folder is a junction or symbolic link before moving any file', async (ctx) => {
    const fixture = buildSyntheticFixture()
    const outsideMonth = join(fixture.base, 'outside-month')
    mkdirSync(outsideMonth, { recursive: true })
    mkdirSync(join(fixture.runs, 'archive'), { recursive: true })
    const monthLink = join(fixture.runs, 'archive', '2026-09')
    try {
      symlinkSync(outsideMonth, monthLink, process.platform === 'win32' ? 'junction' : 'dir')
    } catch (error) {
      if (error?.code === 'EPERM' || error?.code === 'EACCES' || error?.code === 'ENOTSUP') {
        ctx.skip()
        return
      }
      throw error
    }

    const old80Ms = NOW_MS - 80 * DAY_MS
    const augLog = join(fixture.runs, 'agy-20260820-100000-001.log')
    const sepLog = join(fixture.runs, 'agy-20260910-100000-001.log')
    writeAgedFile(augLog, 'august-log', old80Ms)
    writeAgedFile(sepLog, 'september-log', OLD_45_MS)

    await expect(
      applyStorageArchive({
        runsFolder: fixture.runs,
        projectRoot: fixture.project,
        days: 30,
        files: ['agy-20260820-100000-001.log', 'agy-20260910-100000-001.log'],
        now: () => NOW_MS,
      })
    ).rejects.toThrow(ARCHIVE_PATH_PROBLEM)

    expect(existsSync(augLog)).toBe(true)
    expect(existsSync(sepLog)).toBe(true)
    expect(readFileSync(augLog, 'utf8')).toBe('august-log')
    expect(readFileSync(sepLog, 'utf8')).toBe('september-log')
    expect(existsSync(join(fixture.runs, 'archive', '2026-08'))).toBe(false)
    expect(readdirSync(outsideMonth)).toEqual([])
  })

  it('never overwrites an existing destination file or symlink', async () => {
    const fixture = buildSyntheticFixture()
    const source = join(fixture.runs, 'agy-20260910-100000-001.log')
    const monthDir = join(fixture.runs, 'archive', '2026-09')
    mkdirSync(monthDir, { recursive: true })
    const destination = join(monthDir, 'agy-20260910-100000-001.log')
    writeAgedFile(source, 'new-log-content', OLD_45_MS)
    writeAgedFile(destination, 'existing-archive-content', OLD_45_MS)

    await expect(moveFileSafe(source, destination)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(readFileSync(destination, 'utf8')).toBe('existing-archive-content')
    expect(readFileSync(source, 'utf8')).toBe('new-log-content')

    await expect(
      moveFileSafe(source, destination, {
        linkFn: async () => {
          const error = new Error('cross device')
          error.code = 'EXDEV'
          throw error
        },
      })
    ).rejects.toMatchObject({ code: 'EEXIST' })
    expect(readFileSync(destination, 'utf8')).toBe('existing-archive-content')
    expect(readFileSync(source, 'utf8')).toBe('new-log-content')

    const raceLog = join(fixture.runs, 'agy-20260911-100000-001.log')
    const raceDest = join(monthDir, 'agy-20260911-100000-001.log')
    writeAgedFile(raceLog, 'race-source-content', OLD_45_MS)
    const archived = await applyStorageArchive({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      days: 30,
      files: ['agy-20260911-100000-001.log'],
      now: () => NOW_MS,
      beforeMove: async (item) => {
        if (item.name === 'agy-20260911-100000-001.log') {
          writeFileSync(raceDest, 'concurrent-existing')
        }
      },
    })
    expect(archived.count).toBe(0)
    expect(archived.moved).toEqual([])
    expect(archived.skipped).toEqual([
      { name: 'agy-20260911-100000-001.log', reason: DESTINATION_EXISTS_REASON },
    ])
    expect(readFileSync(raceDest, 'utf8')).toBe('concurrent-existing')
    expect(readFileSync(raceLog, 'utf8')).toBe('race-source-content')

    const symLog = join(fixture.runs, 'agy-20260912-100000-001.log')
    const symDest = join(monthDir, 'agy-20260912-100000-001.log')
    const outsideTarget = join(fixture.base, 'outside-file.txt')
    writeAgedFile(symLog, 'sym-source', OLD_45_MS)
    writeFileSync(outsideTarget, 'outside-keep')
    let madeFileSym = false
    try {
      symlinkSync(outsideTarget, symDest, 'file')
      madeFileSym = true
    } catch (error) {
      if (error?.code !== 'EPERM' && error?.code !== 'EACCES' && error?.code !== 'ENOTSUP') throw error
    }
    if (madeFileSym) {
      const symResult = await applyStorageArchive({
        runsFolder: fixture.runs,
        projectRoot: fixture.project,
        days: 30,
        files: ['agy-20260912-100000-001.log'],
        now: () => NOW_MS,
      })
      expect(symResult.count).toBe(0)
      expect(symResult.skipped).toEqual([
        { name: 'agy-20260912-100000-001.log', reason: NOT_ELIGIBLE_REASON },
      ])
      expect(lstatSync(symDest).isSymbolicLink()).toBe(true)
      expect(readFileSync(outsideTarget, 'utf8')).toBe('outside-keep')
      expect(readFileSync(symLog, 'utf8')).toBe('sym-source')
    }
  })

  it('refuses archive with no files and moves only files in both the request and a fresh preview', async () => {
    const fixture = buildSyntheticFixture()
    const firstLog = join(fixture.runs, 'agy-20260910-100000-001.log')
    const secondLog = join(fixture.runs, 'agy-20260915-100000-001.log')
    const thirdLog = join(fixture.runs, 'agy-20260920-100000-001.log')
    const firstBytes = writeAgedFile(firstLog, 'first-old', OLD_45_MS)
    writeAgedFile(secondLog, 'became-eligible-later', RECENT_5_MS)
    writeAgedFile(thirdLog, 'became-ineligible-later', OLD_45_MS)

    const preview = await previewStorageArchive({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      days: 30,
      now: () => NOW_MS,
    })
    expect(preview.files.map((item) => item.name).sort()).toEqual([
      'agy-20260910-100000-001.log',
      'agy-20260920-100000-001.log',
    ])

    const oldDate = new Date(OLD_45_MS)
    const recentDate = new Date(RECENT_5_MS)
    utimesSync(secondLog, oldDate, oldDate)
    utimesSync(thirdLog, recentDate, recentDate)

    await expect(
      applyStorageArchive({
        runsFolder: fixture.runs,
        projectRoot: fixture.project,
        days: 30,
        now: () => NOW_MS,
      })
    ).rejects.toThrow()

    await expect(
      applyStorageArchive({
        runsFolder: fixture.runs,
        projectRoot: fixture.project,
        days: 30,
        files: [],
        now: () => NOW_MS,
      })
    ).rejects.toThrow()

    const archived = await applyStorageArchive({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      days: 30,
      files: preview.files.map((item) => item.name),
      now: () => NOW_MS,
    })

    expect(archived.ok).toBe(true)
    expect(archived.count).toBe(1)
    expect(archived.totalBytes).toBe(firstBytes)
    expect(archived.moved.map((item) => item.name)).toEqual(['agy-20260910-100000-001.log'])
    expect(archived.skipped).toEqual([
      { name: 'agy-20260920-100000-001.log', reason: 'The file is no longer eligible.' },
    ])
    expect(existsSync(join(fixture.runs, 'archive', '2026-09', 'agy-20260910-100000-001.log'))).toBe(true)
    expect(existsSync(secondLog)).toBe(true)
    expect(existsSync(join(fixture.runs, 'archive', '2026-09', 'agy-20260915-100000-001.log'))).toBe(false)
    expect(existsSync(thirdLog)).toBe(true)
  })

  it('skips the file, keeps the source, leaves the outside folder empty, and continues when a month or archive folder becomes a junction during the move', async (ctx) => {
    const fixture = buildSyntheticFixture()
    const outsideMonth = join(fixture.base, 'outside-during-move')
    mkdirSync(outsideMonth, { recursive: true })
    const old80Ms = NOW_MS - 80 * DAY_MS
    const augLog = join(fixture.runs, 'agy-20260820-100000-001.log')
    const sepLog = join(fixture.runs, 'agy-20260910-100000-001.log')
    writeAgedFile(augLog, 'keep-aug-source', old80Ms)
    const sepBytes = writeAgedFile(sepLog, 'move-sep-source', OLD_45_MS)

    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    let symlinkBlocked = false
    const archived = await applyStorageArchive({
      runsFolder: fixture.runs,
      projectRoot: fixture.project,
      days: 30,
      files: ['agy-20260820-100000-001.log', 'agy-20260910-100000-001.log'],
      now: () => NOW_MS,
      beforeMove: async (item) => {
        if (item.name !== 'agy-20260820-100000-001.log') return
        const monthDir = join(fixture.runs, 'archive', '2026-08')
        const asideDir = join(fixture.base, 'aside-2026-08')
        renameSync(monthDir, asideDir)
        try {
          symlinkSync(outsideMonth, monthDir, linkType)
        } catch (error) {
          if (error?.code === 'EPERM' || error?.code === 'EACCES' || error?.code === 'ENOTSUP') {
            renameSync(asideDir, monthDir)
            symlinkBlocked = true
            return
          }
          throw error
        }
      },
    })
    if (symlinkBlocked) {
      ctx.skip()
      return
    }

    expect(archived.ok).toBe(true)
    expect(archived.count).toBe(1)
    expect(archived.totalBytes).toBe(sepBytes)
    expect(archived.moved.map((item) => item.name)).toEqual(['agy-20260910-100000-001.log'])
    expect(archived.skipped).toEqual([
      { name: 'agy-20260820-100000-001.log', reason: 'The archive folder changed during the move.' },
    ])
    expect(existsSync(augLog)).toBe(true)
    expect(readFileSync(augLog, 'utf8')).toBe('keep-aug-source')
    expect(readdirSync(outsideMonth)).toEqual([])
    expect(existsSync(sepLog)).toBe(false)
    expect(readFileSync(join(fixture.runs, 'archive', '2026-09', 'agy-20260910-100000-001.log'), 'utf8')).toBe('move-sep-source')

    const copyFixture = buildSyntheticFixture()
    const outsideCopyDir = join(copyFixture.base, 'outside-copy')
    mkdirSync(outsideCopyDir, { recursive: true })
    const copyLog = join(copyFixture.runs, 'agy-20260912-100000-001.log')
    writeAgedFile(copyLog, 'keep-copy-source', OLD_45_MS)

    const copyResult = await applyStorageArchive({
      runsFolder: copyFixture.runs,
      projectRoot: copyFixture.project,
      days: 30,
      files: ['agy-20260912-100000-001.log'],
      now: () => NOW_MS,
      linkFn: async () => {
        const error = new Error('cross device')
        error.code = 'EXDEV'
        throw error
      },
      beforeMove: async () => {
        const monthDir = join(copyFixture.runs, 'archive', '2026-09')
        renameSync(monthDir, join(copyFixture.base, 'aside-copy-2026-09'))
        symlinkSync(outsideCopyDir, monthDir, linkType)
      },
    })
    expect(copyResult.count).toBe(0)
    expect(copyResult.moved).toEqual([])
    expect(copyResult.skipped).toEqual([
      { name: 'agy-20260912-100000-001.log', reason: 'The archive folder changed during the move.' },
    ])
    expect(existsSync(copyLog)).toBe(true)
    expect(readFileSync(copyLog, 'utf8')).toBe('keep-copy-source')
    expect(readdirSync(outsideCopyDir)).toEqual([])

    const archiveSwapFixture = buildSyntheticFixture()
    const outsideArchive = join(archiveSwapFixture.base, 'outside-archive')
    mkdirSync(join(outsideArchive, '2026-09'), { recursive: true })
    const swapLog = join(archiveSwapFixture.runs, 'agy-20260915-100000-001.log')
    writeAgedFile(swapLog, 'keep-archive-swap-source', OLD_45_MS)

    const swapResult = await applyStorageArchive({
      runsFolder: archiveSwapFixture.runs,
      projectRoot: archiveSwapFixture.project,
      days: 30,
      files: ['agy-20260915-100000-001.log'],
      now: () => NOW_MS,
      beforeMove: async () => {
        const archiveDir = join(archiveSwapFixture.runs, 'archive')
        renameSync(archiveDir, join(archiveSwapFixture.base, 'aside-archive'))
        symlinkSync(outsideArchive, archiveDir, linkType)
      },
    })
    expect(swapResult.count).toBe(0)
    expect(swapResult.moved).toEqual([])
    expect(swapResult.skipped).toEqual([
      { name: 'agy-20260915-100000-001.log', reason: ARCHIVE_CHANGED_REASON },
    ])
    expect(ARCHIVE_CHANGED_REASON).toBe('The archive folder changed during the move.')
    expect(existsSync(swapLog)).toBe(true)
    expect(readFileSync(swapLog, 'utf8')).toBe('keep-archive-swap-source')
    expect(readdirSync(join(outsideArchive, '2026-09'))).toEqual([])

    const directFixture = buildSyntheticFixture()
    const directArchiveDir = join(directFixture.runs, 'archive')
    const directMonthDir = join(directArchiveDir, '2026-09')
    mkdirSync(directMonthDir, { recursive: true })
    const directSource = join(directFixture.runs, 'agy-20260916-100000-001.log')
    const directDest = join(directMonthDir, 'agy-20260916-100000-001.log')
    writeAgedFile(directSource, 'keep-direct-source', OLD_45_MS)
    await expect(
      moveFileSafe(directSource, directDest, {
        realArchiveDir: directArchiveDir,
        realpathFn: async () => {
          throw new Error('ENOENT')
        },
      })
    ).rejects.toThrow(ARCHIVE_CHANGED_REASON)
    expect(existsSync(directSource)).toBe(true)
    expect(readFileSync(directSource, 'utf8')).toBe('keep-direct-source')
    expect(existsSync(directDest)).toBe(false)
  })

  it('quotes a project path with shell characters in the cleanup command', () => {
    const path = join(tmpdir(), "a b;calc & it's")
    const command = worktreesCleanCommand(path)
    expect(command).toBe(`npm run worktrees -- --project '${resolve(path).replace(/'/g, "''")}' --clean`)
    expect(command).not.toContain('"')
  })

})


it('keeps the source when the destination month is replaced by another archive month', async () => {
  const fixture = buildSyntheticFixture()
  const name = 'agy-20260910-100000-001.log'
  const source = join(fixture.runs, name)
  writeAgedFile(source, 'archive source', OLD_45_MS)
  const other = join(fixture.runs, 'archive', '2026-08')
  mkdirSync(other, { recursive: true })
  const result = await applyStorageArchive({
    runsFolder: fixture.runs, projectRoot: fixture.project, days: 30, files: [name], now: () => NOW_MS,
    beforeMove: () => {
      const month = join(fixture.runs, 'archive', '2026-09')
      renameSync(month, join(fixture.base, 'saved-month'))
      symlinkSync(other, month, process.platform === 'win32' ? 'junction' : 'dir')
    },
  })
  expect(result.count).toBe(0)
  expect(result.skipped[0].reason).toBe(ARCHIVE_CHANGED_REASON)
  expect(existsSync(source)).toBe(true)
  expect(existsSync(join(other, name))).toBe(false)
})


it('keeps a replacement destination and the source when the created file is swapped', async () => {
  const fixture = buildSyntheticFixture()
  const name = 'agy-20260910-100000-001.log'
  const source = join(fixture.runs, name)
  writeAgedFile(source, 'archive source', OLD_45_MS)
  const result = await applyStorageArchive({
    runsFolder: fixture.runs, projectRoot: fixture.project, days: 30, files: [name], now: () => NOW_MS,
    linkFn: async (from, to) => {
      await link(from, to)
      renameSync(to, join(fixture.base, 'created-file'))
      writeFileSync(to, 'replacement')
    },
  })
  expect(result.count).toBe(0)
  expect(existsSync(source)).toBe(true)
  expect(readFileSync(join(fixture.runs, 'archive', '2026-09', name), 'utf8')).toBe('replacement')
})

it('keeps the source if the verified month is swapped before verification returns', async () => {
  const fixture = buildSyntheticFixture()
  const name = 'agy-20260910-100000-001.log'
  const source = join(fixture.runs, name)
  const archive = join(fixture.runs, 'archive')
  const month = join(archive, '2026-09')
  const other = join(archive, '2026-08')
  writeAgedFile(source, 'source', OLD_45_MS)
  mkdirSync(month, { recursive: true })
  mkdirSync(other, { recursive: true })
  const verifiedMonth = join(await realpath(archive), '2026-09')
  let swapped = false
  const result = await applyStorageArchive({
    runsFolder: fixture.runs, projectRoot: fixture.project, days: 30, files: [name], now: () => NOW_MS,
    realpathFn: async (path) => {
      const resolved = await realpath(path)
      if (relative(verifiedMonth, path) === '' && !swapped) {
        renameSync(month, join(fixture.base, 'saved-month'))
        symlinkSync(other, month, process.platform === 'win32' ? 'junction' : 'dir')
        swapped = true
      }
      return resolved
    },
  })
  expect(swapped).toBe(true)
  expect(result.count).toBe(0)
  expect(result.skipped[0].reason).toBe(ARCHIVE_CHANGED_REASON)
  expect(existsSync(source)).toBe(true)
  expect(existsSync(join(other, name))).toBe(false)
})

it('removes the created link from a renamed month before a retry', async () => {
  const fixture = buildSyntheticFixture()
  const name = 'agy-20260910-100000-001.log'
  const source = join(fixture.runs, name)
  const archive = join(fixture.runs, 'archive')
  const month = join(archive, '2026-09')
  const renamed = join(archive, '2026-08')
  writeAgedFile(source, 'source', OLD_45_MS)
  const options = { runsFolder: fixture.runs, projectRoot: fixture.project, days: 30, files: [name], now: () => NOW_MS }
  const result = await applyStorageArchive({
    ...options,
    linkFn: async (from, to) => {
      await link(from, to)
      renameSync(month, renamed)
      mkdirSync(month)
    },
  })
  expect(result.count).toBe(0)
  expect(existsSync(source)).toBe(true)
  expect(existsSync(join(renamed, name))).toBe(false)
  const retry = await applyStorageArchive(options)
  expect(retry.count).toBe(1)
  expect(existsSync(join(month, name))).toBe(true)
  expect(existsSync(join(renamed, name))).toBe(false)
})

it('cleans an uncertain publication moved beside the archive before retrying', async () => {
  const fixture = buildSyntheticFixture()
  const name = 'agy-20260910-100000-001.log'
  const source = join(fixture.runs, name)
  const month = join(fixture.runs, 'archive', '2026-09')
  const holding = join(fixture.runs, 'holding')
  writeAgedFile(source, 'source', OLD_45_MS)
  const options = { runsFolder: fixture.runs, projectRoot: fixture.project, days: 30, files: [name], now: () => NOW_MS }
  const result = await applyStorageArchive({
    ...options,
    linkFn: async (from, to) => {
      await link(from, to)
      renameSync(month, holding)
      mkdirSync(month)
    },
  })
  expect(result.count).toBe(0)
  expect(result.skipped).toHaveLength(1)
  expect(existsSync(source)).toBe(true)
  expect(existsSync(join(holding, name))).toBe(true)
  const retry = await applyStorageArchive(options)
  expect(retry.count).toBe(1)
  expect(existsSync(source)).toBe(false)
  expect(readFileSync(join(month, name), 'utf8')).toBe('source')
  expect(existsSync(join(holding, name))).toBe(false)
  expect(readdirSync(fixture.runs).filter((entry) => entry.startsWith('.archive-pending-'))).toEqual([])
})

it('archives after a crash left a pending marker with no publication', async () => {
  const fixture = buildSyntheticFixture()
  const name = 'agy-20260910-100000-002.log'
  const source = join(fixture.runs, name)
  writeAgedFile(source, 'source', OLD_45_MS)
  const marker = join(fixture.runs, `.archive-pending-${createHash('sha256').update(source).digest('hex')}.json`)
  writeFileSync(marker, '{}')
  const result = await applyStorageArchive({ runsFolder: fixture.runs, projectRoot: fixture.project, days: 30, files: [name], now: () => NOW_MS })
  expect(result.count).toBe(1)
  expect(existsSync(marker)).toBe(false)
  expect(readFileSync(join(fixture.runs, 'archive', '2026-09', name), 'utf8')).toBe('source')
})

function pendingArchiveFixture() {
  const { runs, project } = buildSyntheticFixture()
  const name = 'agy-20260910-100000-001.log'
  const source = join(runs, name)
  const month = join(runs, 'archive', '2026-09')
  const destination = join(month, name)
  const options = { runsFolder: runs, projectRoot: project, days: 30, files: [name], now: () => NOW_MS }
  const markers = () => readdirSync(runs).filter((entry) => entry.startsWith('.archive-pending-'))
  writeAgedFile(source, 'original', OLD_45_MS)
  return { runs, name, source, month, destination, options, markers }
}

const noHardLink = async () => { throw Object.assign(new Error('No hard links'), { code: 'EXDEV' }) }

it('recovers a copy stopped after staging and before its identity was recorded', async () => {
  const { runs, name, source, month, destination, options } = pendingArchiveFixture()
  mkdirSync(month, { recursive: true })
  const owner = `${process.pid}-${Date.now()}-aabbccdd-1234-4000-8000-aabbccddeeff`
  const staged = join(month, `.${name}.archive-copy-${owner}`)
  writeFileSync(staged, 'partial')
  const sourceInfo = lstatSync(source)
  const dirInfo = lstatSync(month)
  const key = createHash('sha256').update(name).digest('hex')
  writeFileSync(join(runs, `.archive-pending-${key}.json`), JSON.stringify({
    month: '2026-09', sourceDev: sourceInfo.dev, sourceIno: sourceInfo.ino,
    dirDev: dirInfo.dev, dirIno: dirInfo.ino, copy: true, owner,
  }))
  const result = await applyStorageArchive({ ...options, linkFn: noHardLink })
  expect(result.count).toBe(1)
  expect(existsSync(staged)).toBe(false)
  expect(readFileSync(destination, 'utf8')).toBe('original')
  expect(existsSync(source)).toBe(false)
})

it.each(['EPERM', 'EEXIST'])('recovers a stage left by failed publication and cleanup on the same process (%s)', async (code) => {
  const { runs, source, month, destination, options, markers } = pendingArchiveFixture()
  const copyOptions = { ...options, linkFn: noHardLink }
  let staged
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to !== destination) return fsPromises.rename(from, to)
    staged = from
    throw Object.assign(new Error('Publication failed'), { code })
  })
  vi.mocked(unlink).mockImplementation(async (path) => {
    if (path !== staged) return fsPromises.unlink(path)
    throw Object.assign(new Error('Stage cleanup failed'), { code: 'EPERM' })
  })

  if (code === 'EPERM') await expect(applyStorageArchive(copyOptions)).rejects.toMatchObject({ code })
  else expect((await applyStorageArchive(copyOptions)).skipped[0].reason).toBe(DESTINATION_EXISTS_REASON)
  expect(existsSync(source)).toBe(true)
  expect(existsSync(destination)).toBe(false)
  expect(readFileSync(staged, 'utf8')).toBe('original')
  expect(markers()).toHaveLength(1)
  const marker = readFileSync(join(runs, markers()[0]), 'utf8')
  expect(JSON.parse(marker).owner).toMatch(new RegExp(`^${process.pid}-`))

  vi.mocked(rename).mockReset()
  expect((await applyStorageArchive(copyOptions)).count).toBe(0)
  expect(readFileSync(join(runs, markers()[0]), 'utf8')).toBe(marker)
  expect(existsSync(staged)).toBe(true)

  vi.mocked(unlink).mockReset()
  expect((await applyStorageArchive(copyOptions)).count).toBe(1)
  expect(existsSync(source)).toBe(false)
  expect(readdirSync(month)).toEqual(options.files)
  expect(readFileSync(destination, 'utf8')).toBe('original')
  expect(markers()).toEqual([])
})

it('retries a failed copy after its recorded destination was cleaned up', async () => {
  const { source, destination, options } = pendingArchiveFixture()
  const first = await applyStorageArchive({
    ...options, linkFn: noHardLink,
    realpathFn: async (path) => {
      if (path === destination) throw new Error('Interrupted')
      return realpath(path)
    },
  })
  expect(first.count).toBe(0)
  expect(existsSync(source)).toBe(true)
  expect(existsSync(destination)).toBe(false)
  const retry = await applyStorageArchive({ ...options, linkFn: noHardLink })
  expect(retry.count).toBe(1)
  expect(readFileSync(destination, 'utf8')).toBe('original')
})

it('clears abandoned claim and marker staging entries', async () => {
  const { runs, name, options } = pendingArchiveFixture()
  const owner = `${process.pid}-${Date.now() - ARCHIVE_CLAIM_ORPHAN_MS - 1000}-aabbccdd-1234-4000-8000-aabbccddeeff`
  const key = createHash('sha256').update(name).digest('hex')
  const claim = join(runs, `.archive-claim-${key}.${owner}`)
  const marker = join(runs, `.archive-pending-${key}.json.${owner}.tmp`)
  mkdirSync(claim)
  writeFileSync(join(claim, owner), '')
  writeFileSync(marker, '{}')
  expect((await applyStorageArchive({ ...options, linkFn: noHardLink })).count).toBe(1)
  expect(existsSync(claim)).toBe(false)
  expect(existsSync(marker)).toBe(false)
})

it('archives when another sweep removes a marker temp before unlink', async () => {
  const { runs, name, destination, options } = pendingArchiveFixture()
  const owner = `${process.pid}-${Date.now() - ARCHIVE_CLAIM_ORPHAN_MS - 1000}-aabbccdd-1234-4000-8000-aabbccddeeff`
  const key = createHash('sha256').update(name).digest('hex')
  const marker = join(runs, `.archive-pending-${key}.json.${owner}.tmp`)
  writeFileSync(marker, '{}')
  vi.mocked(unlink).mockImplementation(async (path) => {
    if (path === marker) rmSync(marker)
    return fsPromises.unlink(path)
  })

  expect((await applyStorageArchive({ ...options, linkFn: noHardLink })).count).toBe(1)
  expect(unlink).toHaveBeenCalledWith(marker)
  expect(existsSync(marker)).toBe(false)
  expect(readFileSync(destination, 'utf8')).toBe('original')
})

it.each([200, 255])('archives a %s-byte recording basename on the copy path', async (bytes) => {
  const { project, runs, recordings } = buildSyntheticFixture()
  const suffix = 'é-run.jsonl'
  const name = 'a'.repeat(bytes - Buffer.byteLength(suffix)) + suffix
  const source = join(recordings, name)
  const month = join(runs, 'archive', '2026-09')
  writeAgedFile(source, 'recording', OLD_45_MS)

  const result = await applyStorageArchive({
    runsFolder: runs, projectRoot: project, files: [name], now: () => NOW_MS, linkFn: noHardLink,
  })
  expect(result.moved.map((item) => item.name)).toEqual([name])
  expect(existsSync(source)).toBe(false)
  expect(readdirSync(month)).toEqual([name])
  expect(readFileSync(join(month, name), 'utf8')).toBe('recording')
})

async function interruptAfterLink(options, afterLink = () => {}) {
  await expect(applyStorageArchive({
    ...options,
    linkFn: async (source, destination) => {
      await link(source, destination)
      afterLink()
      throw new Error('Interrupted after linking')
    },
  })).rejects.toThrow('Interrupted after linking')
}

it('skips a file claimed by an overlapping archive request', async () => {
  const { runs, name, source, destination, options, markers } = pendingArchiveFixture()
  const linked = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const first = applyStorageArchive({
    ...options,
    linkFn: async (from, to) => {
      await link(from, to)
      linked.resolve()
      await resume.promise
    },
  })
  try {
    await Promise.race([linked.promise, first])
    const before = markers().map((entry) => readFileSync(join(runs, entry), 'utf8'))
    const second = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { applyStorageArchive } from './server/storage.js'
      const { nowMs, ...options } = JSON.parse(process.argv[1])
      console.log(JSON.stringify(await applyStorageArchive({ ...options, now: () => nowMs })))
    `, JSON.stringify({ ...options, nowMs: NOW_MS })], { encoding: 'utf8', timeout: 5000 }))
    expect(second.skipped).toEqual([{ name, reason: 'Another archive request is working on this file.' }])
    expect(second.count).toBe(0)
    expect(markers().map((entry) => readFileSync(join(runs, entry), 'utf8'))).toEqual(before)
    expect(lstatSync(source).ino).toBe(lstatSync(destination).ino)
  } finally {
    resume.resolve()
    await first
  }
  expect((await first).moved.map((item) => item.name)).toEqual([name])
  expect(existsSync(source)).toBe(false)
  expect(readFileSync(destination, 'utf8')).toBe('original')
  expect(lstatSync(destination).nlink).toBe(1)
  expect(markers()).toEqual([])
})

it('finds an interrupted hard link before the existing destination can hide the file', async () => {
  const { runs, name, source, destination, options, markers } = pendingArchiveFixture()
  await interruptAfterLink(options)
  expect(lstatSync(destination).ino).toBe(lstatSync(source).ino)
  expect((await previewStorageArchive(options)).files.map((item) => item.name)).toEqual([name])
  expect(existsSync(source)).toBe(true)
  expect(existsSync(destination)).toBe(true)

  const deadPid = execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }).trim()
  const claim = join(runs, `.archive-claim-${createHash('sha256').update(name).digest('hex')}`)
  mkdirSync(claim)
  writeFileSync(join(claim, `${deadPid}-${Date.now()}-aabbccdd-1234-4000-8000-aabbccddeeff`), '')

  const retry = await applyStorageArchive(options)
  expect(retry.skipped).toEqual([])
  expect(retry.moved.map((item) => item.name)).toEqual([name])
  expect(existsSync(claim)).toBe(false)
  expect(existsSync(source)).toBe(false)
  expect(readFileSync(destination, 'utf8')).toBe('original')
  expect(lstatSync(destination).nlink).toBe(1)
  expect(markers()).toEqual([])
})

it('takes over a claim whose owner started past the orphan age even when its pid is alive', async () => {
  const fixture = buildSyntheticFixture()
  const name = 'agy-20260910-100000-003.log'
  writeAgedFile(join(fixture.runs, name), 'source', OLD_45_MS)
  const claim = join(fixture.runs, `.archive-claim-${createHash('sha256').update(name).digest('hex')}`)
  mkdirSync(claim)
  writeFileSync(join(claim, `${process.pid}-${Date.now() - ARCHIVE_CLAIM_ORPHAN_MS - 1000}-aabbccdd-1234-4000-8000-aabbccddeeff`), '')
  const result = await applyStorageArchive({ runsFolder: fixture.runs, projectRoot: fixture.project, days: 30, files: [name], now: () => NOW_MS })
  expect(result.count).toBe(1)
  expect(existsSync(claim)).toBe(false)
})

it('keeps the source and clears the pending record when the holding folder is removed', async () => {
  const { runs, name, source, month, destination, options, markers } = pendingArchiveFixture()
  const holding = join(runs, 'holding')
  await interruptAfterLink(options, () => renameSync(month, holding))
  expect(readFileSync(join(holding, name), 'utf8')).toBe('original')
  rmSync(holding, { recursive: true })

  const retry = await applyStorageArchive(options)
  expect(retry.count).toBe(0)
  expect(retry.skipped).toEqual([{ name, reason: 'Check the archive month and any backup folders for the earlier archive file.' }])
  expect(readFileSync(source, 'utf8')).toBe('original')
  expect(existsSync(destination)).toBe(false)
  expect(markers()).toEqual([])
  expect((await applyStorageArchive(options)).count).toBe(1)
})

it('never takes its own staging folder for a removed month that had the same identity', async () => {
  const { runs, name, source, month, destination, options, markers } = pendingArchiveFixture()
  const holding = join(runs, 'holding')
  await interruptAfterLink(options, () => renameSync(month, holding))
  rmSync(holding, { recursive: true })
  const reused = join(runs, '.archive-reused')
  mkdirSync(reused)
  const marker = join(runs, markers()[0])
  const reusedInfo = lstatSync(reused)
  writeFileSync(marker, JSON.stringify({ ...JSON.parse(readFileSync(marker, 'utf8')), dirDev: reusedInfo.dev, dirIno: reusedInfo.ino }))

  const retry = await applyStorageArchive(options)
  expect(retry.count).toBe(0)
  expect(retry.skipped).toEqual([{ name, reason: 'Check the archive month and any backup folders for the earlier archive file.' }])
  expect(readFileSync(source, 'utf8')).toBe('original')
  expect(existsSync(destination)).toBe(false)
})

it('keeps a replacement source and the earlier publication in a holding folder', async () => {
  const { runs, name, source, month, destination, options, markers } = pendingArchiveFixture()
  const holding = join(runs, 'holding')
  await interruptAfterLink(options, () => renameSync(month, holding))
  rmSync(source)
  writeAgedFile(source, 'replacement', OLD_45_MS)

  const retry = await applyStorageArchive(options)
  expect(retry.count).toBe(0)
  expect(retry.skipped).toEqual([{ name, reason: 'The source file was replaced. Check it and the earlier archive file before retrying.' }])
  expect(readFileSync(source, 'utf8')).toBe('replacement')
  expect(readFileSync(join(holding, name), 'utf8')).toBe('original')
  expect(existsSync(destination)).toBe(false)
  expect(markers()).toHaveLength(1)
})
