import { readdirSync, readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { link, lstat, mkdir, open, readFile, readdir, realpath, rename, rmdir, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { WORKTREES_FOLDER } from '../src/briefs/run.js'
import { isHolderAlive, readLaneLock } from '../scripts/lane-lock.mjs'
import { cleanDecision, collectWorktrees } from '../scripts/worktrees.mjs'
import { listProcesses } from './processTree.js'
import { readAllRunRecords } from './runs.js'

const DEFAULT_ARCHIVE_DAYS = 30
const MIN_ARCHIVE_DAYS = 1
const MAX_ARCHIVE_DAYS = 365
const ARCHIVE_DIR_NAME = 'archive'
export const STAT_CONCURRENCY = 64
const DIR_STAT_FLUSH_SIZE = 256

export const DAYS_PROBLEM = 'Choose 1 to 365 days.'
export const CONFIRM_PROBLEM = 'Confirm the archive before moving files.'
export const FILES_PROBLEM = 'Choose the files to archive from a preview first.'
export const ORIGIN_PROBLEM = 'Archiving storage needs a page Origin.'
const FILE_BUSY_REASON = 'Another archive request is working on this file.'
const PUBLICATION_MISSING_REASON = 'Check the archive month and any backup folders for the earlier archive file.'
const SOURCE_REPLACED_REASON = 'The source file was replaced. Check it and the earlier archive file before retrying.'
export const ARCHIVE_PATH_PROBLEM = 'The archive folder must stay inside the runs folder.'
export const NOT_ELIGIBLE_REASON = 'The file is no longer eligible.'
export const DESTINATION_EXISTS_REASON = 'The destination already exists.'
export const ARCHIVE_CHANGED_REASON = 'The archive folder changed during the move.'
const METHOD_PROBLEM = 'Use GET for /api/storage or POST for /api/storage/preview and /api/storage/archive.'

const DAY_MS = 24 * 60 * 60 * 1000
const META_SUFFIX = /^(.+)\.meta\.json$/i
const USAGE_SUFFIX = /^(.+)\.usage\.json$/i
const LOG_SUFFIX = /^(.+)\.log$/i
const CONVERSATION_FILE = /^orchestrator-.+\.json$/i
const RECORDING_PART = /^(.+)-(run\.jsonl|agents\.json|tree\.json)$/i
const RUN_TIMESTAMP_SUFFIX = /^(.+?)-\d{8}-\d{6}-\d{3}$/i
const MONTH_FOLDER = /^\d{4}-\d{2}$/
const NO_HARDLINK_CODES = new Set(['EXDEV', 'EPERM', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP'])

function refusal(message, status = 400) {
  const error = new Error(message)
  error.status = status
  return error
}

function archiveChangedError() {
  const error = refusal(ARCHIVE_CHANGED_REASON, 400)
  error.code = 'EARCHIVECHANGED'
  return error
}

function recordingChangedError() {
  const error = refusal(NOT_ELIGIBLE_REASON, 400)
  error.code = 'ERECORDINGCHANGED'
  return error
}

function resolvedOption(value) {
  const raw = typeof value === 'function' ? value() : value
  return typeof raw === 'string' && raw.trim() ? resolve(raw.trim()) : ''
}

function cleanArchiveDays(value) {
  if (value === undefined) return DEFAULT_ARCHIVE_DAYS
  if (typeof value === 'number' && Number.isInteger(value) && value >= MIN_ARCHIVE_DAYS && value <= MAX_ARCHIVE_DAYS) {
    return value
  }
  throw refusal(DAYS_PROBLEM, 400)
}

function cleanArchiveFiles(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw refusal(FILES_PROBLEM, 400)
  }
  const unique = []
  const seen = new Set()
  for (const entry of value) {
    if (typeof entry !== 'string') throw refusal(FILES_PROBLEM, 400)
    const name = entry.trim()
    if (!name || name !== entry || name.includes('/') || name.includes('\\') || name.includes('\0') || name === '.' || name === '..') {
      throw refusal(FILES_PROBLEM, 400)
    }
    if (seen.has(name)) continue
    seen.add(name)
    unique.push(name)
  }
  return unique
}

export function worktreesCleanCommand(projectRoot) {
  const project = resolvedOption(projectRoot)
  if (!project) return 'npm run worktrees -- --clean'
  const flag = /^[\w:./\\-]+$/.test(project) ? project : `'${project.replace(/'/g, "''")}'`
  return `npm run worktrees -- --project ${flag} --clean`
}

function createLimiter(limit = STAT_CONCURRENCY) {
  const maxActive = Number.isInteger(limit) && limit > 0 ? limit : STAT_CONCURRENCY
  let active = 0
  const queue = []
  let head = 0

  function drain() {
    while (active < maxActive && head < queue.length) {
      const entry = queue[head]
      queue[head] = undefined
      head += 1
      if (head === queue.length) {
        queue.length = 0
        head = 0
      } else if (head >= 1024 && head * 2 >= queue.length) {
        queue.splice(0, head)
        head = 0
      }
      active += 1
      let pending
      try {
        pending = Promise.resolve(entry.task())
      } catch (error) {
        active -= 1
        entry.reject(error)
        continue
      }
      pending.then(
        (value) => {
          active -= 1
          drain()
          entry.resolve(value)
        },
        (error) => {
          active -= 1
          drain()
          entry.reject(error)
        }
      )
    }
  }

  return function runLimited(task) {
    return new Promise((resolve, reject) => {
      queue.push({ task, resolve, reject })
      drain()
    })
  }
}

async function lstatOrNull(filePath, lstatFn = lstat) {
  try {
    return await lstatFn(filePath)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null
    throw error
  }
}

async function statFileSafe(filePath, lstatFn = lstat) {
  try {
    const info = await lstatFn(filePath)
    return info && typeof info.isFile === 'function' && info.isFile() ? info : null
  } catch {
    return null
  }
}

async function pathExists(filePath, lstatFn = lstat) {
  try {
    await lstatFn(filePath)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false
    return true
  }
}

function isInsideDir(parentReal, childReal) {
  const rel = relative(parentReal, childReal)
  if (!rel || rel === '.' || isAbsolute(rel)) return false
  const parts = rel.split(/[\\/]+/)
  return parts[0] !== '..' && !parts.includes('..')
}

function isExpectedChild(parentReal, childReal, expectedName, platform = process.platform) {
  const rel = relative(parentReal, childReal)
  if (!rel || isAbsolute(rel)) return false
  return platform === 'win32' ? rel.toLowerCase() === expectedName.toLowerCase() : rel === expectedName
}

async function realpathSafe(targetPath, realpathFn = realpath) {
  try {
    return await realpathFn(targetPath)
  } catch {
    throw refusal(ARCHIVE_PATH_PROBLEM, 400)
  }
}

async function safePreviewMonthDir(runsDir, month, cache, platform = process.platform) {
  if (cache.has(month)) return cache.get(month)
  let resolved = null
  try {
    const runsInfo = await lstatOrNull(runsDir)
    if (runsInfo) {
      const realRunsDir = await realpath(runsDir)
      const archiveDir = join(runsDir, ARCHIVE_DIR_NAME)
      const archiveInfo = await lstatOrNull(archiveDir)
      if (archiveInfo && !archiveInfo.isSymbolicLink() && archiveInfo.isDirectory()) {
        const realArchiveDir = await realpath(archiveDir)
        if (isExpectedChild(realRunsDir, realArchiveDir, ARCHIVE_DIR_NAME, platform)) {
          const monthDir = join(realArchiveDir, month)
          const monthInfo = await lstatOrNull(monthDir)
          if (monthInfo && !monthInfo.isSymbolicLink() && monthInfo.isDirectory()) {
            const realMonthDir = await realpath(monthDir)
            if (isExpectedChild(realArchiveDir, realMonthDir, month, platform) && isInsideDir(realRunsDir, realMonthDir)) {
              resolved = realMonthDir
            }
          }
        }
      }
    }
  } catch {
    resolved = null
  }
  cache.set(month, resolved)
  return resolved
}

async function verifyRealChildDir(parentReal, dirPath, expectedName, { lstatFn, realpathFn, platform, create = false, captureIdentity }) {
  let info = await lstatOrNull(dirPath, lstatFn)
  if (!info) {
    if (!create) return null
    try {
      await mkdir(dirPath)
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }
    info = await lstatOrNull(dirPath, lstatFn)
  }
  if (!info || info.isSymbolicLink() || !info.isDirectory()) {
    throw refusal(ARCHIVE_PATH_PROBLEM, 400)
  }
  if (captureIdentity) captureIdentity(info)
  const realChild = await realpathSafe(dirPath, realpathFn)
  if (!isExpectedChild(parentReal, realChild, expectedName, platform)) {
    throw refusal(ARCHIVE_PATH_PROBLEM, 400)
  }
  return realChild
}

async function ensureSafeArchiveDirs(runsDir, months, options = {}) {
  const monthDirs = new Map()
  const monthIdentities = new Map()
  if (!runsDir) return { realArchiveDir: '', monthDirs, monthIdentities }
  const lstatFn = typeof options.lstatFn === 'function' ? options.lstatFn : lstat
  const realpathFn = typeof options.realpathFn === 'function' ? options.realpathFn : realpath
  const platform = options.platform ?? process.platform

  let runsInfo = await lstatOrNull(runsDir, lstatFn)
  if (!runsInfo) {
    if (months.length === 0) return { realArchiveDir: '', monthDirs, monthIdentities }
    await mkdir(runsDir, { recursive: true })
    runsInfo = await lstatOrNull(runsDir, lstatFn)
  }
  if (!runsInfo) throw refusal(ARCHIVE_PATH_PROBLEM, 400)

  const realRunsDir = await realpathSafe(runsDir, realpathFn)
  let realRunsStat = null
  try {
    realRunsStat = await stat(realRunsDir)
  } catch {
    realRunsStat = null
  }
  if (!realRunsStat || !realRunsStat.isDirectory()) throw refusal(ARCHIVE_PATH_PROBLEM, 400)

  const archiveDir = join(runsDir, ARCHIVE_DIR_NAME)
  const existingArchive = await verifyRealChildDir(realRunsDir, archiveDir, ARCHIVE_DIR_NAME, {
    lstatFn,
    realpathFn,
    platform,
    create: false,
  })
  if (existingArchive) {
    for (const month of months) {
      if (!MONTH_FOLDER.test(month)) throw refusal(ARCHIVE_PATH_PROBLEM, 400)
      const realMonth = await verifyRealChildDir(existingArchive, join(existingArchive, month), month, {
        lstatFn,
        realpathFn,
        platform,
        create: false,
        captureIdentity: (info) => monthIdentities.set(month, info),
      })
      if (realMonth) {
        if (!isInsideDir(realRunsDir, realMonth)) throw refusal(ARCHIVE_PATH_PROBLEM, 400)
        monthDirs.set(month, realMonth)
      }
    }
  }

  if (months.length === 0) return { realArchiveDir: existingArchive ?? '', monthDirs, monthIdentities }

  const realArchiveDir =
    existingArchive ??
    (await verifyRealChildDir(realRunsDir, archiveDir, ARCHIVE_DIR_NAME, {
      lstatFn,
      realpathFn,
      platform,
      create: true,
    }))

  for (const month of months) {
    if (monthDirs.has(month)) continue
    if (!MONTH_FOLDER.test(month)) throw refusal(ARCHIVE_PATH_PROBLEM, 400)
    const realMonth = await verifyRealChildDir(realArchiveDir, join(realArchiveDir, month), month, {
      lstatFn,
      realpathFn,
      platform,
      create: true,
      captureIdentity: (info) => monthIdentities.set(month, info),
    })
    if (!isInsideDir(realRunsDir, realMonth)) throw refusal(ARCHIVE_PATH_PROBLEM, 400)
    monthDirs.set(month, realMonth)
  }
  return { realArchiveDir, monthDirs, monthIdentities }
}

async function statDirEntries(dirPath, entries, lstatFn, limit) {
  if (entries.length === 0) return []
  return Promise.all(
    entries.map((entry) => limit(() => statFileSafe(join(dirPath, entry.name), lstatFn)))
  )
}

async function readDirentsSafe(dirPath) {
  if (!dirPath) return []
  try {
    return await readdir(dirPath, { withFileTypes: true })
  } catch {
    return []
  }
}

export async function measureDirectoryBytes(dirPath, options = {}) {
  if (!dirPath) return 0
  const lstatFn = typeof options.lstatFn === 'function' ? options.lstatFn : lstat
  const limit = typeof options.limit === 'function' ? options.limit : createLimiter(STAT_CONCURRENCY)
  let bytes = 0
  const stack = [dirPath]
  const pending = []

  async function flushPending() {
    if (pending.length === 0) return
    const batch = pending.splice(0, pending.length)
    const infos = await Promise.all(batch)
    for (const info of infos) {
      if (info) bytes += info.size
    }
  }

  while (stack.length > 0) {
    const current = stack.pop()
    const entries = await readDirentsSafe(current)
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const fullPath = join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
        continue
      }
      if (entry.isFile()) {
        pending.push(limit(() => statFileSafe(fullPath, lstatFn)))
      }
    }
    if (pending.length >= DIR_STAT_FLUSH_SIZE) {
      await flushPending()
    }
  }
  await flushPending()
  return bytes
}

function runLogPart(name) {
  const metaMatch = META_SUFFIX.exec(name)
  if (metaMatch) return { stem: metaMatch[1], role: 'meta' }
  const usageMatch = USAGE_SUFFIX.exec(name)
  if (usageMatch) return { stem: usageMatch[1], role: 'usage' }
  const logMatch = LOG_SUFFIX.exec(name)
  if (logMatch) return { stem: logMatch[1], role: 'log' }
  return null
}

function isSavedConversationFile(name) {
  if (!name || name.startsWith('.') || name.endsWith('.tmp') || name.endsWith('.lock')) return false
  if (runLogPart(name)) return false
  return CONVERSATION_FILE.test(name)
}

function recordingStemOf(name) {
  const match = RECORDING_PART.exec(name)
  if (match) return match[1]
  return name.replace(/\.[^.]+$/, '')
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

function parseTimeMs(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

function utcMonth(ms) {
  return new Date(ms).toISOString().slice(0, 7)
}

function readHeldLanes(runsDir, { platform = process.platform, listProcessesFn = listProcesses, isHolderAliveFn = isHolderAlive } = {}) {
  const held = new Set()
  if (!runsDir) return held
  for (const lockName of readLockFileNames(runsDir)) {
    if (lockName.startsWith('orchestrator-')) continue
    const lockPath = join(runsDir, lockName)
    const holder = readLaneLock(lockPath)
    if (isHolderAliveFn(holder, lockPath, { platform, list: listProcessesFn })) {
      held.add(lockName.slice(0, -5))
    }
  }
  return held
}

function readLockFileNames(runsDir) {
  try {
    return readdirSyncSafe(runsDir).filter((name) => name.endsWith('.lock') && !name.startsWith('.'))
  } catch {
    return []
  }
}

function readdirSyncSafe(dirPath) {
  try {
    return readdirSync(dirPath)
  } catch {
    return []
  }
}

function resolveFolders(options = {}) {
  const runsDir = resolvedOption(options.runsFolder)
  const projectDir = resolvedOption(options.projectRoot)
  const explicitRecordings = resolvedOption(options.recordingsFolder)
  const recordingsDir = explicitRecordings || (projectDir ? join(projectDir, 'public', 'recordings') : '')
  const worktreesDir = projectDir ? join(projectDir, WORKTREES_FOLDER) : ''
  return { runsDir, projectDir, recordingsDir, explicitRecordings, worktreesDir }
}

async function realRecordingsDir({ recordingsDir, explicitRecordings, projectDir }, realpathFn = realpath) {
  if (!recordingsDir) return ''
  try {
    const realDir = await realpathFn(recordingsDir)
    if (explicitRecordings || isInsideDir(await realpathFn(projectDir), realDir)) return realDir
  } catch {}
  return ''
}

async function scanRunsFolder(runsDir, { counts, logGroups, lstatFn, limit }) {
  const entries = (await readDirentsSafe(runsDir)).filter(
    (entry) => !entry.isSymbolicLink() && entry.isFile() && !entry.name.startsWith('.') && !entry.name.endsWith('.tmp')
  )
  const infos = await statDirEntries(runsDir, entries, lstatFn, limit)
  for (let index = 0; index < entries.length; index += 1) {
    const info = infos[index]
    if (!info) continue
    const entry = entries[index]
    const filePath = join(runsDir, entry.name)
    const part = runLogPart(entry.name)
    if (part) {
      counts.logs.count += 1
      counts.logs.bytes += info.size
      const group = logGroups.get(part.stem) ?? []
      group.push({ name: entry.name, path: filePath, role: part.role, bytes: info.size, mtimeMs: info.mtimeMs })
      logGroups.set(part.stem, group)
      continue
    }
    if (isSavedConversationFile(entry.name)) {
      counts.conversations.count += 1
      counts.conversations.bytes += info.size
    }
  }
}

async function scanRecordingsFolder(recordingsDir, { counts, recordingGroups, lstatFn, limit }) {
  const entries = (await readDirentsSafe(recordingsDir)).filter(
    (entry) =>
      !entry.isSymbolicLink() &&
      entry.isFile() &&
      entry.name !== 'index.json' &&
      !entry.name.startsWith('.') &&
      !entry.name.endsWith('.tmp')
  )
  const infos = await statDirEntries(recordingsDir, entries, lstatFn, limit)
  for (let index = 0; index < entries.length; index += 1) {
    const info = infos[index]
    if (!info) continue
    const entry = entries[index]
    const filePath = join(recordingsDir, entry.name)
    counts.recordings.count += 1
    counts.recordings.bytes += info.size
    const stem = recordingStemOf(entry.name)
    const group = recordingGroups.get(stem) ?? []
    group.push({ name: entry.name, path: filePath, bytes: info.size, mtimeMs: info.mtimeMs, dev: info.dev, ino: info.ino })
    recordingGroups.set(stem, group)
  }
}

async function scanWorktreesFolder(worktreesDir, { counts, worktreeSizes, lstatFn, limit }) {
  const entries = (await readDirentsSafe(worktreesDir)).filter(
    (entry) => !entry.isSymbolicLink() && entry.isDirectory() && !entry.name.startsWith('.')
  )
  const measured = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = join(worktreesDir, entry.name)
      const bytes = await measureDirectoryBytes(entryPath, { lstatFn, limit })
      return { path: resolve(entryPath), bytes }
    })
  )
  for (const item of measured) {
    counts.worktrees.count += 1
    counts.worktrees.bytes += item.bytes
    worktreeSizes.set(item.path, item.bytes)
  }
}

async function scanStorage(options = {}) {
  const folders = resolveFolders(options)
  const { runsDir, projectDir, worktreesDir } = folders
  const recordingsDir = await realRecordingsDir(folders, options.realpathFn)
  const lstatFn = typeof options.lstatFn === 'function' ? options.lstatFn : lstat
  const limit = createLimiter(STAT_CONCURRENCY)
  const logGroups = new Map()
  const recordingGroups = new Map()
  const worktreeSizes = new Map()
  const counts = {
    logs: { count: 0, bytes: 0 },
    recordings: { count: 0, bytes: 0 },
    conversations: { count: 0, bytes: 0 },
    worktrees: { count: 0, bytes: 0 },
  }

  await Promise.all([
    scanRunsFolder(runsDir, { counts, logGroups, lstatFn, limit }),
    scanRecordingsFolder(recordingsDir, { counts, recordingGroups, lstatFn, limit }),
    scanWorktreesFolder(worktreesDir, { counts, worktreeSizes, lstatFn, limit }),
  ])

  return { runsDir, projectDir, recordingsDir, worktreesDir, counts, logGroups, recordingGroups, worktreeSizes }
}

function cleanWorktreesSummary({ projectDir, runsDir, platform = process.platform, collectWorktreesFn = collectWorktrees, worktreeSizes }) {
  const command = worktreesCleanCommand(projectDir)
  if (!projectDir) return { clean: [], command }
  let listed
  try {
    listed = collectWorktreesFn({ project: projectDir, runs: runsDir || undefined, platform })
  } catch {
    return { clean: [], command }
  }
  const rows = Array.isArray(listed?.worktrees) ? listed.worktrees : []
  const clean = []
  for (const row of rows) {
    if (!cleanDecision(row).remove) continue
    const rowPath = resolve(String(row.path ?? ''))
    clean.push({
      lane: String(row.lane ?? basename(rowPath)),
      branch: String(row.branch ?? ''),
      path: String(row.path ?? rowPath),
      bytes: worktreeSizes.get(rowPath) ?? 0,
    })
  }
  return { clean, command }
}

export async function measureStorage(options = {}) {
  const scanned = await scanStorage(options)
  const totalBytes =
    scanned.counts.logs.bytes +
    scanned.counts.recordings.bytes +
    scanned.counts.conversations.bytes +
    scanned.counts.worktrees.bytes
  const worktrees = cleanWorktreesSummary({
    projectDir: scanned.projectDir,
    runsDir: scanned.runsDir,
    platform: options.platform ?? process.platform,
    collectWorktreesFn: options.collectWorktreesFn ?? collectWorktrees,
    worktreeSizes: scanned.worktreeSizes,
  })
  return {
    runsFolder: scanned.runsDir,
    projectRoot: scanned.projectDir,
    kinds: scanned.counts,
    totalBytes,
    worktrees: {
      count: scanned.counts.worktrees.count,
      bytes: scanned.counts.worktrees.bytes,
      clean: worktrees.clean,
      command: worktrees.command,
    },
  }
}

function recordStem(record) {
  if (!record || typeof record !== 'object') return ''
  if (typeof record.log === 'string' && record.log.trim()) {
    return basename(record.log.trim()).replace(/\.log$/i, '')
  }
  return ''
}

function recordRecordingNames(record) {
  const names = []
  const stem = recordStem(record)
  if (stem) names.push(stem)
  if (typeof record?.recording === 'string' && record.recording.trim()) {
    const clean = basename(record.recording.trim())
      .replace(/\.log$/i, '')
      .replace(/-(run\.jsonl|agents\.json|tree\.json)$/i, '')
    if (clean) names.push(clean)
  }
  return names
}

function inferLaneForGroup(stem, groupFiles, recordsByStem) {
  const record = recordsByStem.get(stem)
  if (record && typeof record.lane === 'string' && record.lane.trim()) return record.lane.trim()
  const metaEntry = groupFiles.find((file) => file.role === 'meta')
  if (metaEntry) {
    const meta = readJsonSafe(metaEntry.path)
    if (meta && typeof meta.lane === 'string' && meta.lane.trim()) return meta.lane.trim()
  }
  const match = RUN_TIMESTAMP_SUFFIX.exec(stem)
  if (match) return match[1]
  return ''
}

function isProtectedByLaneOrRun({ stem, lane, runningStems, runningLanes, heldLanes, isRunningFn }) {
  if (runningStems.has(stem)) return true
  if (lane) {
    if (runningLanes.has(lane) || heldLanes.has(lane)) return true
    if (typeof isRunningFn === 'function' && isRunningFn(lane)) return true
    return false
  }
  for (const activeLane of runningLanes) {
    if (stem === activeLane || stem.startsWith(`${activeLane}-`)) return true
  }
  for (const heldLane of heldLanes) {
    if (stem === heldLane || stem.startsWith(`${heldLane}-`)) return true
  }
  return false
}

function indexRecordingNames(recordingsDir) {
  const names = new Set()
  if (!recordingsDir) return names
  const entries = readJsonSafe(join(recordingsDir, 'index.json'))
  if (!Array.isArray(entries)) return names
  for (const entry of entries) {
    if (entry && typeof entry.name === 'string' && entry.name.trim()) {
      names.add(entry.name.trim())
    }
  }
  return names
}

async function hasPendingDestination(runsDir, file, destination) {
  try {
    const marker = archiveMarker(runsDir, archiveFileKey(file.name))
    const record = await readArchiveRecord(marker) ?? await readArchiveRecord(archiveMarker(runsDir, archiveHash(file.path)))
    if (!record) return false
    const source = await lstat(file.path)
    const published = await lstat(destination)
    const dir = await lstat(dirname(destination))
    return archiveFileMatches(source, record.sourceDev, record.sourceIno) &&
      dir.isDirectory() && dir.dev === record.dirDev && dir.ino === record.dirIno &&
      (archiveFileMatches(published, record.fileDev, record.fileIno) ||
        (record.copy && record.fileIno === undefined && published.isFile()))
  } catch {
    return false
  }
}

async function buildGroupCandidates({ runsDir, groupFiles, month, kind, previewMonthCache, platform }) {
  const archiveDir = `${ARCHIVE_DIR_NAME}/${month}`
  const existingMonthDir = await safePreviewMonthDir(runsDir, month, previewMonthCache, platform)
  const groupCandidates = []
  for (const file of groupFiles) {
    const destination = join(runsDir, ARCHIVE_DIR_NAME, month, file.name)
    if (existingMonthDir) {
      const existing = join(existingMonthDir, file.name)
      if (await pathExists(existing) && !await hasPendingDestination(runsDir, file, existing)) return null
    }
    groupCandidates.push({
      name: file.name,
      kind,
      bytes: file.bytes,
      mtimeMs: file.mtimeMs,
      archiveDir,
      source: file.path,
      destination,
    })
  }
  return groupCandidates
}

export async function previewStorageArchive(options = {}, recordingIdentities) {
  const days = cleanArchiveDays(options.days)
  const nowMs = typeof options.now === 'function' ? options.now() : Date.now()
  const cutoffMs = nowMs - days * DAY_MS
  const scanned = await scanStorage(options)
  if (!scanned.runsDir) {
    return { days, cutoff: new Date(cutoffMs).toISOString(), count: 0, totalBytes: 0, files: [] }
  }

  const openListRaw = typeof options.openRuns === 'function' ? options.openRuns() : options.openRuns
  const openList = Array.isArray(openListRaw) ? openListRaw : []
  const runningStems = new Set(openList.map((entry) => String(entry?.name ?? '').trim()).filter(Boolean))
  const runningLanes = new Set([
    ...(Array.isArray(options.runningLanes) ? options.runningLanes.map((lane) => String(lane ?? '').trim()).filter(Boolean) : []),
    ...openList.map((entry) => String(entry?.lane ?? '').trim()).filter(Boolean),
  ])
  const heldLanes = readHeldLanes(scanned.runsDir, {
    platform: options.platform ?? process.platform,
    listProcessesFn: options.listProcessesFn ?? listProcesses,
    isHolderAliveFn: options.isHolderAliveFn ?? isHolderAlive,
  })

  const records = readAllRunRecords(join(scanned.runsDir, 'runs.jsonl'))
  const recordsByStem = new Map()
  for (const record of records) {
    const stem = recordStem(record)
    if (stem) recordsByStem.set(stem, record)
  }

  const platform = options.platform ?? process.platform
  const previewMonthCache = new Map()
  const candidateFiles = []
  const archivedStems = new Set()

  for (const [stem, groupFiles] of scanned.logGroups) {
    const lane = inferLaneForGroup(stem, groupFiles, recordsByStem)
    if (isProtectedByLaneOrRun({ stem, lane, runningStems, runningLanes, heldLanes, isRunningFn: options.isRunningFn })) {
      continue
    }
    const newestMtimeMs = Math.max(...groupFiles.map((file) => file.mtimeMs))
    const record = recordsByStem.get(stem)
    if (record?.running === true) continue
    const recordMs = record ? parseTimeMs(record.startedAt) : null
    if (newestMtimeMs >= cutoffMs || (recordMs !== null && recordMs >= cutoffMs)) continue

    const month = utcMonth(recordMs ?? newestMtimeMs)
    const groupCandidates = await buildGroupCandidates({
      runsDir: scanned.runsDir,
      groupFiles,
      month,
      kind: 'logs',
      previewMonthCache,
      platform,
    })
    if (!groupCandidates) continue
    archivedStems.add(stem)
    candidateFiles.push(...groupCandidates)
  }

  const protectedRecordings = indexRecordingNames(scanned.recordingsDir)
  for (const record of records) {
    const names = recordRecordingNames(record)
    if (names.length === 0) continue
    const stem = recordStem(record)
    const lane = typeof record?.lane === 'string' ? record.lane.trim() : ''
    const recordMs = parseTimeMs(record?.startedAt)
    const liveLogKept = stem && scanned.logGroups.has(stem) && !archivedStems.has(stem)
    const active = record?.running === true || isProtectedByLaneOrRun({ stem, lane, runningStems, runningLanes, heldLanes, isRunningFn: options.isRunningFn })
    const recent = recordMs !== null && recordMs >= cutoffMs
    if (liveLogKept || active || recent) {
      for (const name of names) protectedRecordings.add(name)
    }
  }

  for (const [recStem, groupFiles] of scanned.recordingGroups) {
    if (protectedRecordings.has(recStem)) continue
    if (isProtectedByLaneOrRun({ stem: recStem, lane: '', runningStems, runningLanes, heldLanes, isRunningFn: options.isRunningFn })) {
      continue
    }
    const newestMtimeMs = Math.max(...groupFiles.map((file) => file.mtimeMs))
    if (newestMtimeMs >= cutoffMs) continue

    const month = utcMonth(newestMtimeMs)
    const groupCandidates = await buildGroupCandidates({
      runsDir: scanned.runsDir,
      groupFiles,
      month,
      kind: 'recordings',
      previewMonthCache,
      platform,
    })
    if (groupCandidates) {
      for (const file of groupFiles) recordingIdentities?.set(file.path, file)
      candidateFiles.push(...groupCandidates)
    }
  }

  candidateFiles.sort((left, right) =>
    left.kind < right.kind ? -1
    : left.kind > right.kind ? 1
    : left.archiveDir < right.archiveDir ? -1
    : left.archiveDir > right.archiveDir ? 1
    : left.name < right.name ? -1
    : left.name > right.name ? 1
    : 0
  )

  const totalBytes = candidateFiles.reduce((sum, item) => sum + item.bytes, 0)
  return {
    days,
    cutoff: new Date(cutoffMs).toISOString(),
    count: candidateFiles.length,
    totalBytes,
    files: candidateFiles,
  }
}

async function verifyDestinationInArchive(destination, realArchiveDir, realpathFn) {
  if (!realArchiveDir) return
  let realDestination
  try {
    realDestination = await realpathFn(destination)
  } catch {
    throw archiveChangedError()
  }
  if (!isInsideDir(realArchiveDir, realDestination)) {
    throw archiveChangedError()
  }
}

/**
 * Move one file into an existing destination directory without overwriting an existing target, verifying realArchiveDir before removing source.
 */
export async function moveFileSafe(source, destination, options = {}) {
  const linkFn = typeof options.linkFn === 'function' ? options.linkFn : link
  const unlinkFn = typeof options.unlinkFn === 'function' ? options.unlinkFn : unlink
  const lstatFn = typeof options.lstatFn === 'function' ? options.lstatFn : lstat
  const utimesFn = typeof options.utimesFn === 'function' ? options.utimesFn : utimes
  const realpathFn = typeof options.realpathFn === 'function' ? options.realpathFn : realpath
  const realArchiveDir = typeof options.realArchiveDir === 'string' ? options.realArchiveDir : ''
  const verifySource = options.verifySource
  const expectedDir = options.expectedDir

  const info = verifySource ? await verifySource() : await lstatFn(source)
  if (!info.isFile()) {
    throw refusal('Archive source is not a regular file.', 400)
  }

  await options.recordPublication?.(info, info, false)
  let linked = false
  try {
    await linkFn(source, destination)
    linked = true
  } catch (error) {
    if (!NO_HARDLINK_CODES.has(error?.code)) throw error
  }

  let created = linked ? info : null
  const stage = linked ? '' : archiveCopyStage(options.owner ?? randomUUID())
  const copyPath = stage ? join(dirname(destination), stage) : ''
  try {
    if (!linked) {
      await options.recordPublication?.(null, info, true, stage)
      const target = await open(copyPath, 'wx')
      try {
        created = await target.stat()
        await options.recordPublication?.(created, info, true, stage)
        const input = await open(source, 'r')
        try {
          const buffer = Buffer.allocUnsafe(64 * 1024)
          for (;;) {
            const { bytesRead } = await input.read(buffer, 0, buffer.length, null)
            if (bytesRead === 0) break
            let offset = 0
            while (offset < bytesRead) {
              const { bytesWritten } = await target.write(buffer, offset, bytesRead - offset)
              if (bytesWritten === 0) throw new Error('Archive copy failed.')
              offset += bytesWritten
            }
          }
        } finally { await input.close() }
      } finally { await target.close() }
      if (await lstatOrNull(destination)) throw Object.assign(new Error('Destination exists.'), { code: 'EEXIST' })
      await rename(copyPath, destination)
    }
    const first = await lstatFn(destination)
    if (!first.isFile() || first.dev !== created.dev || first.ino !== created.ino) throw archiveChangedError()
    if (expectedDir) {
      const currentDir = await stat(dirname(destination))
      if (currentDir.dev !== expectedDir.dev || currentDir.ino !== expectedDir.ino) throw archiveChangedError()
    }
    await verifyDestinationInArchive(destination, realArchiveDir, realpathFn)
    if (!linked) {
      await utimesFn(destination, info.atime, info.mtime)
    }
    if (verifySource) await verifySource()
    const current = await lstatFn(destination)
    if (current.dev !== created.dev || current.ino !== created.ino) throw archiveChangedError()
    if (expectedDir) {
      const currentDir = await stat(dirname(destination))
      if (currentDir.dev !== expectedDir.dev || currentDir.ino !== expectedDir.ino) throw archiveChangedError()
    }
    await unlinkFn(source)
  } catch (error) {
    if (copyPath) {
      try {
        const staged = await lstatOrNull(copyPath, lstatFn)
        if (staged) {
          if (!archiveFileMatches(staged, created?.dev, created?.ino)) throw archiveChangedError()
          await unlinkIfPresent(copyPath, unlinkFn)
        } else if (error?.code === 'EEXIST' && expectedDir) {
          const dir = await lstatFn(dirname(copyPath))
          if (!dir.isDirectory() || dir.dev !== expectedDir.dev || dir.ino !== expectedDir.ino) throw archiveChangedError()
        }
      } catch {
        if (error?.code === 'EEXIST') error.archiveStagePending = true
      }
    }
    try {
      const current = await lstatFn(destination)
      if (created && current.dev === created.dev && current.ino === created.ino) await unlinkFn(destination)
    } catch {}
    if (created && expectedDir && realArchiveDir) {
      for (const entry of await readDirentsSafe(realArchiveDir)) {
        if (!entry.isDirectory()) continue
        const dir = join(realArchiveDir, entry.name)
        try {
          const dirInfo = await lstatFn(dir)
          if (!dirInfo.isDirectory() || dirInfo.dev !== expectedDir.dev || dirInfo.ino !== expectedDir.ino) continue
          const candidate = join(dir, basename(destination))
          const current = await lstatFn(candidate)
          if (current.dev === created.dev && current.ino === created.ino) await unlinkFn(candidate)
        } catch {}
      }
    }
    throw error
  }
}

function archiveHash(value) {
  return createHash('sha256').update(value).digest('hex')
}

function archiveFileKey(name) {
  return archiveHash(process.platform === 'win32' ? name.toLowerCase() : name)
}

function archiveCopyStage(owner) {
  return `.archive-copy-${archiveHash(owner)}`
}

function archiveMarker(runsDir, key) {
  return join(runsDir, `.archive-pending-${key}.json`)
}

export const ARCHIVE_CLAIM_ORPHAN_MS = 30 * 60 * 1000
const ARCHIVE_OWNER = /^([1-9]\d*)-(\d+)-[a-f\d-]{36}$/

function archiveOwnerGone(owner, now = Date.now()) {
  const match = ARCHIVE_OWNER.exec(owner)
  if (!match || now - Number(match[2]) > ARCHIVE_CLAIM_ORPHAN_MS) return true
  try {
    process.kill(Number(match[1]), 0)
    return false
  } catch (error) {
    return error.code === 'ESRCH'
  }
}

async function unlinkIfPresent(path, unlinkFn = unlink) {
  try { await unlinkFn(path) } catch (error) { if (error.code !== 'ENOENT') throw error }
}

async function releaseArchiveClaim(claim, owner) {
  if (owner) await unlinkIfPresent(join(claim, owner))
  try { await rmdir(claim) } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
  }
}

async function clearArchiveStaging(runsDir) {
  for (const entry of await readdir(runsDir, { withFileTypes: true })) {
    const claim = /^\.archive-claim-[a-f\d]{64}\.(.+)$/.exec(entry.name)
    const marker = /^\.archive-pending-[a-f\d]{64}\.json\.(.+)\.tmp$/.exec(entry.name)
    const path = join(runsDir, entry.name)
    if (claim && entry.isDirectory() && ARCHIVE_OWNER.test(claim[1]) && archiveOwnerGone(claim[1])) {
      await releaseArchiveClaim(path, claim[1])
    } else if (marker && entry.isFile()) {
      const owner = marker[1]
      const info = await lstatOrNull(path)
      if (info && (/^[a-f\d-]{36}$/.test(owner)
        ? Date.now() - info.mtimeMs > ARCHIVE_CLAIM_ORPHAN_MS
        : ARCHIVE_OWNER.test(owner) && archiveOwnerGone(owner))) await unlinkIfPresent(path)
    }
  }
}

async function claimArchiveFile(runsDir, key) {
  const claim = join(runsDir, `.archive-claim-${key}`)
  let entries
  try { entries = await readdir(claim) } catch (error) { if (error.code !== 'ENOENT') throw error }
  if (entries) {
    if (entries.length > 1 || (entries.length === 1 && !archiveOwnerGone(entries[0]))) return null
    await releaseArchiveClaim(claim, entries[0])
  }

  const owner = `${process.pid}-${Date.now()}-${randomUUID()}`
  const pending = `${claim}.${owner}`
  await mkdir(pending)
  let held = false
  try {
    /* Publish the owner and claim together. A stale remover can only unlink
       its observed owner, and rmdir cannot remove a new owner's directory. */
    await writeFile(join(pending, owner), '', { flag: 'wx' })
    try {
      await rename(pending, claim)
    } catch (error) {
      if (['EEXIST', 'ENOTEMPTY'].includes(error.code)) return null
      if (['EACCES', 'EPERM'].includes(error.code) && await pathExists(claim)) return null
      throw error
    }
    held = true
    return { owner, release: () => releaseArchiveClaim(claim, owner) }
  } finally {
    if (!held) await releaseArchiveClaim(pending, owner)
  }
}

async function writeArchiveRecord(marker, record, owner) {
  const pending = `${marker}.${owner}.tmp`
  try {
    await writeFile(pending, JSON.stringify(record), { flag: 'wx' })
    await rename(pending, marker)
  } finally {
    await unlinkIfPresent(pending)
  }
}

async function readArchiveRecord(marker) {
  const info = await lstatOrNull(marker)
  if (!info) return null
  if (!info.isFile()) throw new Error(PUBLICATION_MISSING_REASON)
  const record = JSON.parse(await readFile(marker, 'utf8'))
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error(PUBLICATION_MISSING_REASON)
  return record
}

function archiveFileMatches(info, dev, ino) {
  return info?.isFile() && info.dev === dev && info.ino === ino
}

async function findPublicationMonth(record, runsDir, realArchiveDir) {
  for (const root of [runsDir, realArchiveDir].filter(Boolean)) {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.archive-')) continue
      const dir = join(root, entry.name)
      const info = await lstatOrNull(dir)
      if (info?.isDirectory() && info.dev === record.dirDev && info.ino === record.dirIno) return dir
    }
  }
  return ''
}

async function recoverArchivePublication(marker, name, source, recordingSource, runsDir, realArchiveDir) {
  let record
  try {
    record = await readArchiveRecord(marker)
    if (!record) return ''
  } catch (error) {
    return error.code === 'ENOENT' ? '' : PUBLICATION_MISSING_REASON
  }
  try {
    const sourcePath = record.recording ? recordingSource : source
    const current = sourcePath ? await lstatOrNull(sourcePath) : null
    if (Object.keys(record).length === 0) {
      if (!current?.isFile() || current.nlink > 1) return PUBLICATION_MISSING_REASON
      await unlink(marker)
      return ''
    }
    const sameSource = archiveFileMatches(current, record.sourceDev, record.sourceIno)
    if (current && !sameSource) return SOURCE_REPLACED_REASON

    const dir = await findPublicationMonth(record, runsDir, realArchiveDir)
    const candidate = dir ? join(dir, name) : ''
    const published = candidate ? await lstatOrNull(candidate) : null
    if (sameSource && record.copy && (record.owner !== undefined || record.stage !== undefined)) {
      if (!dir || typeof record.owner !== 'string' || !ARCHIVE_OWNER.test(record.owner)) return PUBLICATION_MISSING_REASON
      if (record.stage !== undefined && record.stage !== archiveCopyStage(record.owner)) return PUBLICATION_MISSING_REASON
      const staged = join(dir, record.stage ?? `.${name}.archive-copy-${record.owner}`)
      const stagedInfo = await lstatOrNull(staged)
      if (stagedInfo) {
        const ownsStage = record.fileDev === undefined && record.fileIno === undefined
          ? stagedInfo.isFile()
          : archiveFileMatches(stagedInfo, record.fileDev, record.fileIno)
        if (!ownsStage) return PUBLICATION_MISSING_REASON
        await unlinkIfPresent(staged)
      }
    }
    if (archiveFileMatches(published, record.fileDev, record.fileIno)) {
      if (!sameSource) {
        if (record.copy || !realArchiveDir || !MONTH_FOLDER.test(record.month) ||
            relative(join(realArchiveDir, record.month), dir) !== '') return PUBLICATION_MISSING_REASON
        await unlink(marker)
        return ''
      }
      if (!archiveFileMatches(await lstatOrNull(sourcePath), record.sourceDev, record.sourceIno)) return SOURCE_REPLACED_REASON
      const checkedDir = await lstatOrNull(dir)
      const checkedFile = await lstatOrNull(candidate)
      if (!checkedDir?.isDirectory() || checkedDir.dev !== record.dirDev || checkedDir.ino !== record.dirIno ||
          !archiveFileMatches(checkedFile, record.fileDev, record.fileIno)) return PUBLICATION_MISSING_REASON
      await unlink(candidate)
      await unlink(marker)
      return ''
    }

    /* With just one link left, the original source accounts for it. The
       publication cannot still be in a holding folder we cannot see. */
    const wasLink = !record.copy && record.fileDev === record.sourceDev && record.fileIno === record.sourceIno
    const remaining = sameSource && wasLink ? await lstatOrNull(sourcePath) : null
    if (archiveFileMatches(remaining, record.sourceDev, record.sourceIno) && remaining.nlink === 1) {
      await unlink(marker)
      return dir && !published ? '' : PUBLICATION_MISSING_REASON
    }
    if (sameSource && record.copy && dir && !published) {
      await unlink(marker)
      return ''
    }
  } catch {}
  return PUBLICATION_MISSING_REASON
}

async function moveArchiveFiles(options, folders, toMove, recordingIdentities, skipped, claims) {
  const { runsDir } = folders
  const months = [...new Set(toMove.map((item) => item.archiveDir.slice(`${ARCHIVE_DIR_NAME}/`.length)))]
  const { realArchiveDir, monthDirs: verifiedMonthDirs, monthIdentities } = await ensureSafeArchiveDirs(runsDir, months, {
    platform: options.platform ?? process.platform,
    realpathFn: options.realpathFn,
  })
  const moved = []
  for (const item of toMove) {
    const month = item.archiveDir.slice(`${ARCHIVE_DIR_NAME}/`.length)
    const monthDir = verifiedMonthDirs.get(month)
    const dirInfo = monthIdentities.get(month)
    const destination = join(monthDir, item.name)
    const expected = recordingIdentities.get(item.source)
    const verifySource = expected ? async () => {
      const realDir = await realRecordingsDir(folders, options.realpathFn)
      if (!realDir || relative(realDir, dirname(item.source)) !== '') throw recordingChangedError()
      const current = await lstat(item.source)
      if (!current.isFile() || current.dev !== expected.dev || current.ino !== expected.ino) throw recordingChangedError()
      return current
    } : undefined
    const marker = archiveMarker(runsDir, archiveFileKey(item.name))
    if (typeof options.beforeMove === 'function') {
      await options.beforeMove(item, destination)
    }
    try {
      await moveFileSafe(item.source, destination, {
        linkFn: options.linkFn,
        owner: claims.get(item.name).owner,
        realpathFn: options.realpathFn,
        realArchiveDir,
        expectedDir: dirInfo,
        verifySource,
        recordPublication: (created, sourceInfo, copy, stage) => writeArchiveRecord(marker, {
          month,
          recording: Boolean(expected),
          sourceDev: sourceInfo.dev,
          sourceIno: sourceInfo.ino,
          dirDev: dirInfo.dev,
          dirIno: dirInfo.ino,
          fileDev: created?.dev,
          fileIno: created?.ino,
          copy,
          stage,
          owner: claims.get(item.name).owner,
        }, claims.get(item.name).owner),
      })
      await unlink(marker)
    } catch (error) {
      if (error?.code === 'EEXIST') {
        if (!error.archiveStagePending) await unlink(marker)
        skipped.set(item.name, DESTINATION_EXISTS_REASON)
        continue
      }
      if (error?.code === 'ENOENT' || error?.code === 'ERECORDINGCHANGED') {
        skipped.set(item.name, NOT_ELIGIBLE_REASON)
        continue
      }
      if (error?.code === 'EARCHIVECHANGED') {
        skipped.set(item.name, ARCHIVE_CHANGED_REASON)
        continue
      }
      throw error
    }
    moved.push({
      name: item.name,
      kind: item.kind,
      bytes: item.bytes,
      archiveDir: item.archiveDir,
      destination,
    })
  }
  return moved
}

export async function applyStorageArchive(options = {}) {
  const requestedFiles = cleanArchiveFiles(options.files)
  const days = cleanArchiveDays(options.days)
  const folders = resolveFolders(options)
  const { runsDir } = folders
  const claims = new Map()
  const skipped = new Map()
  let moved = []
  try {
    const runsInfo = runsDir && await lstatOrNull(runsDir)
    if (runsInfo) {
      if (!runsInfo.isDirectory() && !runsInfo.isSymbolicLink()) throw refusal(ARCHIVE_PATH_PROBLEM, 400)
      await clearArchiveStaging(runsDir)
      for (const name of requestedFiles) {
        const release = await claimArchiveFile(runsDir, archiveFileKey(name))
        if (release) claims.set(name, release)
        else skipped.set(name, FILE_BUSY_REASON)
      }
    }
    if (claims.size > 0) {
      const { realArchiveDir } = await ensureSafeArchiveDirs(runsDir, [], {
        platform: options.platform ?? process.platform,
        realpathFn: options.realpathFn,
      })
      const recordingsDir = await realRecordingsDir(folders, options.realpathFn)
      for (const name of claims.keys()) {
        const source = join(runsDir, name)
        const recordingSource = recordingsDir ? join(recordingsDir, name) : ''
        const marker = archiveMarker(runsDir, archiveFileKey(name))
        let reason = await recoverArchivePublication(marker, name, source, recordingSource, runsDir, realArchiveDir)
        for (const legacySource of [source, recordingSource].filter(Boolean)) {
          if (reason) break
          const legacyMarker = archiveMarker(runsDir, archiveHash(legacySource))
          reason = await recoverArchivePublication(legacyMarker, name, legacySource, '', runsDir, realArchiveDir)
        }
        if (reason) skipped.set(name, reason)
      }
      const recordingIdentities = new Map()
      const preview = await previewStorageArchive({
        ...options, runsFolder: runsDir, projectRoot: folders.projectDir, recordingsFolder: folders.explicitRecordings,
      }, recordingIdentities)
      const toMove = preview.files.filter((item) => claims.has(item.name) && !skipped.has(item.name))
      moved = await moveArchiveFiles(options, folders, toMove, recordingIdentities, skipped, claims)
    }
  } finally {
    await Promise.all([...claims.values()].map((claim) => claim.release()))
  }
  const movedNames = new Set(moved.map((item) => item.name))
  return {
    ok: true,
    days,
    count: moved.length,
    totalBytes: moved.reduce((sum, item) => sum + item.bytes, 0),
    moved,
    skipped: requestedFiles.filter((name) => !movedNames.has(name)).map((name) => ({ name, reason: skipped.get(name) ?? NOT_ELIGIBLE_REASON })),
  }
}

export function createStorageApi({
  runsFolder,
  projectRoot,
  recordingsFolder,
  sendJson,
  readJsonBody,
  lanesSource,
  runs,
  now,
  collectWorktreesFn,
  listProcessesFn,
  isHolderAliveFn,
  platform,
} = {}) {

  function sourceOptions(extra = {}) {
    const lanesApi = typeof lanesSource === 'function' ? lanesSource() : lanesSource
    const runsApi = typeof runs === 'function' ? runs() : runs
    return {
      runsFolder,
      projectRoot,
      recordingsFolder,
      now,
      collectWorktreesFn,
      listProcessesFn,
      isHolderAliveFn,
      platform,
      openRuns: lanesApi && typeof lanesApi.openRuns === 'function' ? () => lanesApi.openRuns() : undefined,
      isRunningFn: runsApi && typeof runsApi.isRunning === 'function' ? (lane) => runsApi.isRunning(lane) : undefined,
      ...extra,
    }
  }

  async function handle(req, res, url) {
    if (url.pathname === '/api/storage') {
      if (req.method !== 'GET') {
        sendJson(req, res, 405, { error: METHOD_PROBLEM })
        return true
      }
      const summary = await measureStorage(sourceOptions())
      sendJson(req, res, 200, summary)
      return true
    }

    if (url.pathname === '/api/storage/preview') {
      if (req.method !== 'POST') {
        sendJson(req, res, 405, { error: METHOD_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (!body) return true
      let days
      try {
        days = cleanArchiveDays(body.days)
      } catch (error) {
        sendJson(req, res, error.status ?? 400, { error: error.message })
        return true
      }
      const preview = await previewStorageArchive(sourceOptions({ days }))
      sendJson(req, res, 200, preview)
      return true
    }

    if (url.pathname === '/api/storage/archive') {
      if (req.method !== 'POST') {
        sendJson(req, res, 405, { error: METHOD_PROBLEM })
        return true
      }
      if (!req.headers.origin) {
        sendJson(req, res, 403, { error: ORIGIN_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (!body) return true
      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: CONFIRM_PROBLEM })
        return true
      }
      let days
      let files
      try {
        days = cleanArchiveDays(body.days)
        files = cleanArchiveFiles(body.files)
      } catch (error) {
        sendJson(req, res, error.status ?? 400, { error: error.message })
        return true
      }
      try {
        const result = await applyStorageArchive(sourceOptions({ days, files }))
        sendJson(req, res, 200, result)
      } catch (error) {
        if (error?.status) {
          sendJson(req, res, error.status, { error: error.message })
          return true
        }
        throw error
      }
      return true
    }

    return false
  }

  return { handle }
}
