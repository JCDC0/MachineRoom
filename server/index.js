import './quiet-agy.js'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { statSync, watch } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { gzip as gzipCallback } from 'node:zlib'
import { createSplitMasker, maskKeys } from '../src/briefs/audit.js'
import { LANE_START_TOP_MS, cleanStartedBy, delegatingSessionTop } from '../src/model/laneStarter.js'
import { createPipeline } from '../src/model/pipeline.js'
import { maskProfilePaths } from '../src/model/paths.js'
import { apply as applyActivity, createState } from '../src/model/state.js'
import { createUnreadableCounter } from '../src/model/parsers/unreadable.js'
import { ROOM_LANE_LINGER_MS, createActiveLanesApi, roomLaneAgents } from './active-lanes.js'
import { createAgentsConfigApi, moveRemovedLanesToProject } from './agents-config.js'
import { createAssistantApi } from './assistant.js'
import { createBriefsApi } from './briefs.js'
import { changeEvents, createControlApi } from './control.js'
import { createDecideApi } from './decide.js'
import { createFamilyApi } from './family.js'
import { createAgentDepthApi } from './agent-depth.js'
import { createEndpointsApi, createModelPinsApi } from './endpoints.js'
import { createFilesApi } from './files.js'
import { createGitApi, defaultGitRunner } from './git.js'
import { createHarnessModelsApi } from './harness-models.js'
import { SESSION_HARNESSES } from './harnesses/index.js'
import { createLanesSource, readLanes, runsFolder } from './lanes-source.js'
import { createMcpApi } from './mcp.js'
import { createMusicApi } from './music.js'
import { createNetworkApi } from './network.js'
import { createOrchestrators } from './orchestrators.js'
import { createOwnerAuth, OWNER_HEADER } from './owner-auth.js'
import { createPlansApi } from './plans.js'
import { createPolicyApi } from './policy.js'
import { createProjectsApi } from './projects.js'
import { createReviewsApi } from './reviews.js'
import { createRunsApi, isGitCheckout } from './runs.js'
import { createTeamsApi } from './teams.js'
import { createSearchApi } from './search.js'
import { createSessionsSource } from './sessions-source.js'
import { createStorageApi } from './storage.js'
import { gitEnv, gitPath, gitUntrustedMessage, isGitUntrustedError } from './programPath.js'
import { createStaticHandler } from './static.js'

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):(\d+)$/
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i
export const VITE_PORT = 5173
const BODY_LIMIT = 64 * 1024
const PAIR_BODY_LIMIT = 4 * 1024
const SOCKET_DRAIN_MS = 2000
const GIT_NO_FSMONITOR = ['-c', 'core.fsmonitor=false']

function bridgeGitRunner(cwd, args, options) {
  if (args[0] === 'switch' || (args[0] === 'branch' && args[1] === '--')) {
    return defaultGitRunner(cwd, args, options)
  }
  return defaultGitRunner(cwd, [...GIT_NO_FSMONITOR, ...args], options)
}

function localOrigin(origin) {
  const match = LOCAL_ORIGIN.exec(String(origin ?? ''))
  if (!match) return null
  const port = Number(match[2])
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  return { port, text: `http://${match[1]}:${port}` }
}

function namedOrigins(value) {
  const origins = new Set()
  const skipped = []
  for (const raw of String(value ?? '').split(',')) {
    const entry = raw.trim()
    if (!entry) continue
    const origin = localOrigin(entry)
    if (origin) origins.add(origin.text)
    else skipped.push(entry)
  }
  return { origins, skipped }
}

export function isAllowedHost(host) {
  return typeof host === 'string' && LOCAL_HOST.test(host)
}

const HISTORY_LIMIT = 500
export const PROJECT_SESSION_LIMIT = 500
const HISTORY_BYTE_LIMIT = 4 * 1024 * 1024
const TREE_VERSIONS_KEPT = 4
const OLDER_TREE_ANSWER_LIMIT = 16 * 1024 * 1024
const TREE_REUSE_MS = 1000
const TREE_RETRY_BASE_MS = 5000
const TREE_RETRY_MAX_MS = 60000
const WATCH_QUIET_MS = 2000
const WATCH_BURST_QUIET_MS = 300
const QUIET_FULL_READ_MS = 30000
const TREE_LAST_FILE_BUDGET_MS = 3000
const POLL_READ_GAP = 3
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.worktrees', '.venv', 'target', 'build'])
const TREE_MAX_BUFFER = 64 * 1024 * 1024
const TREE_TIMEOUT_MS = 20000
export const GIT_RECHECK_MS = 60000
const PARTIAL_NAME_LIMIT = 50
const PARTIAL_FULL_EVERY = 10
const IGNORED_WATCH = /(^|[/\\])(\.git|node_modules|\.worktrees)([/\\]|$)/
const GIT_META_WATCH_PATHS = new Set(['.git/index', '.git/info/exclude'])
const RUN_END_STATUSES = new Set(['succeeded', 'failed', 'cancelled', 'timed_out'])
const AGENT_MESSAGE_KINDS = new Set(['order', 'report', 'dispatch', 'wake'])
const PLAIN_TREE = Symbol('plainTree')
const gzipAsync = promisify(gzipCallback)

function normalizeWatchName(filename) {
  return filename ? String(filename).replace(/\\/g, '/').replace(/^\.\//, '') : ''
}

function isGitMetaWatchPath(filename) {
  return GIT_META_WATCH_PATHS.has(normalizeWatchName(filename))
}

function matchesGitWatchName(filename, target) {
  return normalizeWatchName(filename) === target
}

async function walkFiles(listDir, currentDir, prefix = '', out = [], failed = []) {
  let entries
  if (prefix === '') {
    entries = await listDir(currentDir, { withFileTypes: true })
  } else {
    try {
      entries = await listDir(currentDir, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return out
      failed.push(prefix.slice(0, -1))
      return out
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walkFiles(listDir, join(currentDir, entry.name), `${prefix}${entry.name}/`, out, failed)
    } else if (entry.isFile()) {
      out.push(`${prefix}${entry.name}`)
    }
  }
  return out
}

async function walkTree(projectRoot, listDir = readdir) {
  const resolved = resolve(projectRoot)
  const failed = []
  const files = (await walkFiles(listDir, resolved, '', [], failed)).sort()
  const tree = { root: basename(resolved), files, created: [] }
  if (failed.length > 0) tree.failed = failed
  return tree
}

function runGitPaths(resolved, args) {
  return new Promise((resolveList) => {
    let file
    try {
      file = gitPath()
    } catch {
      resolveList(null)
      return
    }
    execFile(
      file,
      ['-C', resolved, ...GIT_NO_FSMONITOR, ...args],
      {
        encoding: 'utf8',
        env: { ...gitEnv(), GIT_CEILING_DIRECTORIES: dirname(resolved) },
        maxBuffer: TREE_MAX_BUFFER,
        timeout: TREE_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          resolveList(null)
          return
        }
        resolveList(
          stdout
            .split('\0')
            .filter(Boolean)
            .map((line) => line.replace(/\\/g, '/'))
        )
      }
    )
  })
}

function isGitNotRepoError(stderr) {
  const message = String(stderr ?? '')
  if (/not a git repository/i.test(message)) return true
  return /cannot change to/i.test(message) && /no such file or directory/i.test(message)
}

function runGitCommand(resolved, args) {
  return new Promise((resolveResult) => {
    let file
    try {
      file = gitPath()
    } catch {
      resolveResult({ ok: false, notRepo: false, untrusted: false, stderr: '', stdout: '' })
      return
    }
    execFile(
      file,
      ['-C', resolved, ...GIT_NO_FSMONITOR, ...args],
      {
        encoding: 'utf8',
        env: { ...gitEnv(), GIT_CEILING_DIRECTORIES: dirname(resolved) },
        timeout: TREE_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const text = String(stderr ?? '')
          resolveResult({
            ok: false,
            notRepo: isGitNotRepoError(text),
            untrusted: isGitUntrustedError(text),
            stderr: text,
            stdout: '',
          })
          return
        }
        resolveResult({ ok: true, notRepo: false, untrusted: false, stderr: '', stdout: String(stdout ?? '') })
      }
    )
  })
}

export async function unmergedBranches(resolved, run = runGitCommand) {
  const result = await run(resolved, ['for-each-ref', '--no-merged=main', '--format=%(refname:short)|%(worktreepath)', 'refs/heads'])
  if (!result.ok) return null
  return result.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((row) => {
      const [branch, path = ''] = row.split('|')
      return { lane: basename(path.trim()), branch }
    })
}

async function gitWorkTreeState(resolved) {
  const result = await runGitCommand(resolved, ['rev-parse', '--is-inside-work-tree'])
  if (!result.ok) {
    return {
      inside: result.notRepo ? false : null,
      untrusted: result.untrusted,
      stderr: result.stderr,
    }
  }
  const value = result.stdout.trim()
  if (value === 'true') return { inside: true, untrusted: false, stderr: '' }
  if (value === 'false') return { inside: false, untrusted: false, stderr: '' }
  return { inside: null, untrusted: false, stderr: '' }
}

async function isGitWorkTree(resolved) {
  return (await gitWorkTreeState(resolved)).inside
}

async function readGitDirs(resolved) {
  const result = await runGitCommand(resolved, ['rev-parse', '--git-dir', '--git-common-dir'])
  if (!result.ok) return result.notRepo ? false : null
  const lines = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length === 0) return null
  const gitDir = resolve(resolved, lines[0])
  const commonDir = resolve(resolved, lines[1] ?? lines[0])
  const infoDirs = [...new Set([join(commonDir, 'info'), join(gitDir, 'info')])]
  return { gitDir, infoDirs }
}

function gitListPaths(resolved, args) {
  return runGitPaths(resolved, ['ls-files', '-z', ...args])
}

export function deletedDiffArgs(names) {
  const args = [
    '-c',
    'core.longpaths=true',
    'diff-files',
    '--name-only',
    '-z',
    '--diff-filter=D',
    '--no-ext-diff',
    '--no-textconv',
    '--relative',
  ]
  if (names !== null && names !== undefined) args.push('--', ...names)
  return args
}

function gitDeletedPaths(resolved, names) {
  return runGitPaths(resolved, deletedDiffArgs(names))
}

function dropDeleted(files, deleted) {
  if (deleted === null) return files
  const gone = new Set(deleted)
  return files.filter((file) => !gone.has(file))
}

export async function readTree(
  projectRoot,
  { listDir = readdir, gitList = gitListPaths, gitDeleted = gitDeletedPaths, gitWorkTree = isGitWorkTree } = {}
) {
  if (!projectRoot) return { root: '', files: [], created: [] }
  const resolved = resolve(projectRoot)
  const root = basename(resolved)
  const listedPromise = gitList(resolved, ['--cached', '--others', '--exclude-standard'])
  const deletedPromise = gitDeleted(resolved)
  const listed = await listedPromise
  if (listed === null) {
    if (gitWorkTree === isGitWorkTree) {
      const state = await gitWorkTreeState(resolved)
      if (state.inside === false) {
        return { ...(await walkTree(resolved, listDir)), [PLAIN_TREE]: true }
      }
      if (state.untrusted) {
        throw new Error(gitUntrustedMessage(resolved, state.stderr))
      }
    } else {
      const inside = await gitWorkTree(resolved)
      if (inside === false) {
        return { ...(await walkTree(resolved, listDir)), [PLAIN_TREE]: true }
      }
    }
    throw new Error('Could not read the git file list.')
  }
  const deleted = await deletedPromise
  return { root, files: dropDeleted(listed, deleted).sort(), created: [] }
}

export async function readTreePartial(projectRoot, names, { gitList = gitListPaths, gitDeleted = gitDeletedPaths } = {}) {
  const wanted = Array.isArray(names) ? names.filter((name) => typeof name === 'string' && name !== '') : []
  if (!projectRoot || wanted.length === 0) return null
  const resolved = resolve(projectRoot)
  const root = basename(resolved)
  const listed = await gitList(resolved, ['--cached', '--others', '--exclude-standard', '--', ...wanted])
  if (listed === null) return null
  const deleted = await gitDeleted(resolved, wanted)
  return { root, files: dropDeleted(listed, deleted).sort(), created: [] }
}

export function mergeNamedFiles(current, names, listed) {
  const base = current && Array.isArray(current.files) ? current.files : []
  const root = current && typeof current.root === 'string' ? current.root : ''
  const clean = []
  for (const name of names) {
    if (typeof name !== 'string') continue
    const path = name.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
    if (!path || path === '..' || path.startsWith('../') || path.startsWith('/') || /^[A-Za-z]:\//.test(path)) continue
    clean.push(path)
  }
  const seen = new Set()
  const wanted = []
  for (const file of Array.isArray(listed) ? listed : []) {
    if (typeof file !== 'string' || seen.has(file)) continue
    seen.add(file)
    wanted.push(file)
  }
  wanted.sort()
  const covered = (file) => clean.some((name) => file === name || file.startsWith(`${name}/`))
  const kept = []
  for (const file of base) {
    if (!covered(file)) kept.push(file)
  }
  const files = []
  let held = 0
  let add = 0
  while (held < kept.length && add < wanted.length) {
    if (kept[held] < wanted[add]) files.push(kept[held++])
    else if (kept[held] > wanted[add]) files.push(wanted[add++])
    else {
      files.push(kept[held++])
      add += 1
    }
  }
  while (held < kept.length) files.push(kept[held++])
  while (add < wanted.length) files.push(wanted[add++])
  return { root, files, created: Array.isArray(current?.created) ? current.created : [] }
}

export const FOLDER_SHAPE = 'folders'

function joinPath(folder, name) {
  return folder === '' ? name : `${folder}/${name}`
}

function splitPath(path) {
  const at = path.lastIndexOf('/')
  return { folder: at === -1 ? '' : path.slice(0, at), name: path.slice(at + 1) }
}

export function packTree(tree) {
  const paths = { root: tree.root, files: tree.files }
  const ids = new Map([['', 0]])
  const folders = []
  const runs = []
  const folderId = (path) => {
    if (ids.has(path)) return ids.get(path)
    const { folder, name } = splitPath(path)
    const parent = folderId(folder)
    if (parent === null || joinPath(folder, name) !== path) return null
    folders.push([parent, name])
    ids.set(path, folders.length)
    return folders.length
  }
  for (const file of tree.files) {
    if (typeof file !== 'string') return paths
    const { folder, name } = splitPath(file)
    const id = folderId(folder)
    if (id === null || joinPath(folder, name) !== file) return paths
    const last = runs.at(-1)
    if (last && last[0] === id) last.push(name)
    else runs.push([id, name])
  }
  return { root: tree.root, shape: FOLDER_SHAPE, folders, files: runs }
}

const TREE_EVENT_HEAD = 'event: tree\ndata: '
const SSE_EVENT_END = '\n\n'

function stampTree(body, version, start) {
  if (Number.isInteger(version) && version >= 0) body.version = version
  if (typeof start === 'string' && start !== '') body.start = start
  return body
}

function fullTreeBody(tree, shape) {
  return shape === FOLDER_SHAPE ? { ...packTree(tree), full: true } : { root: tree.root, files: tree.files, full: true }
}

function encodeTreeEvent(body) {
  return TREE_EVENT_HEAD + JSON.stringify(body) + SSE_EVENT_END
}

function treeJsonBytes(value, limit) {
  if (Array.isArray(value)) {
    let bytes = 2
    for (let i = 0; i < value.length; i += 1) {
      bytes += (i === 0 ? 0 : 1) + treeJsonBytes(value[i], limit - bytes)
      if (bytes > limit) break
    }
    return bytes
  }
  if (value !== null && typeof value === 'object') {
    let bytes = 2
    for (const [key, item] of Object.entries(value)) {
      bytes += (bytes === 2 ? 1 : 2) + Buffer.byteLength(JSON.stringify(key)) + treeJsonBytes(item, limit - bytes)
      if (bytes > limit) break
    }
    return bytes
  }
  return Buffer.byteLength(JSON.stringify(value))
}

export function treeEvent(tree, sent = null, shape = null, version = null, start = null) {
  if (!sent) {
    return encodeTreeEvent(stampTree(fullTreeBody(tree, shape), version, start))
  }
  const known = new Set(sent)
  const files = tree.files.filter((file) => !known.has(file))
  if (files.length === 0) return ''
  return encodeTreeEvent(stampTree({ root: tree.root, files }, version, start))
}

function pathChanges(previous, next) {
  const added = []
  const removed = []
  let before = 0
  let after = 0
  while (before < previous.length || after < next.length) {
    if (after >= next.length || (before < previous.length && previous[before] < next[after])) {
      removed.push(previous[before])
      before += 1
    } else if (before >= previous.length || next[after] < previous[before]) {
      added.push(next[after])
      after += 1
    } else {
      before += 1
      after += 1
    }
  }
  return { added, removed }
}

function treeSinceVersion(text, start) {
  const value = String(text ?? '')
  if (/^\d+$/.test(value)) return Number(value)
  const match = /^([0-9a-f]+):(\d+)$/.exec(value)
  if (!match || match[1] !== start) return null
  return Number(match[2])
}

function corsHeaders(req, isAllowed) {
  const origin = req.headers.origin
  if (origin && !isAllowed(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin ?? 'http://localhost:5173',
    Vary: 'Origin',
  }
}

function createSendJson(isAllowed) {
  return function sendJson(req, res, status, body) {
    const payload = JSON.stringify(body)
    res.writeHead(status, {
      ...corsHeaders(req, isAllowed),
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
    })
    res.end(payload)
  }
}

function createReadJsonBody(sendJson) {
  return function readJsonBody(req, res, limit = BODY_LIMIT) {
    return new Promise((resolveBody) => {
      const type = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase()
      if (type !== 'application/json') {
        sendJson(req, res, 415, { error: 'Send JSON.' })
        resolveBody(null)
        return
      }
      let size = 0
      let done = false
      const chunks = []
      const stop = (value) => {
        if (done) return
        done = true
        resolveBody(value)
      }
      req.on('data', (chunk) => {
        if (done) return
        size += chunk.length
        if (size > limit) {
          res.once('finish', () => req.destroy())
          res.setHeader('Connection', 'close')
          sendJson(req, res, 413, { error: 'That request is too large.' })
          stop(null)
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (done) return
        let parsed
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
        } catch {
          sendJson(req, res, 400, { error: 'That body is not valid JSON.' })
          stop(null)
          return
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          sendJson(req, res, 400, { error: 'Send a JSON object.' })
          stop(null)
          return
        }
        stop(parsed)
      })
      req.on('error', () => stop(null))
    })
  }
}

export function treeReadDue({ now, lastReadEndAt, lastReadMs, lastReadChanged, lastTreeAt, quietMs, pollMs, budgetMs }) {
  if (lastReadChanged) {
    const gap = Math.max(pollMs, budgetMs - lastReadMs)
    return now - lastReadEndAt >= gap
  }
  return now - lastTreeAt >= quietMs
}

const RUN_PIN_TIMEOUT_MS = 2 * 60 * 60 * 1000

function readEventCursor(text, start) {
  const match = /^([0-9a-f]+):(\d+)$/.exec(String(text ?? ''))
  if (!match || match[1] !== start) return null
  return Number(match[2])
}

export function eventResetNeeded(history, lastEventId, start, latestSeq) {
  const seq = readEventCursor(lastEventId, start)
  if (seq === null) return true
  if (seq > latestSeq) return true
  let expected = seq + 1
  for (const item of history) {
    if (item.seq <= seq) continue
    if (item.seq !== expected) return true
    expected += 1
  }
  return expected <= latestSeq
}

export const SSE_PENDING_LIMIT = 8 * 1024 * 1024

export function createSseWriter({ limit = SSE_PENDING_LIMIT, onDrop = null } = {}) {
  const dropped = new WeakSet()
  const states = new WeakMap()

  function clearQueue(state) {
    state.queue.length = 0
    state.bytes = 0
  }

  function available(res) {
    const state = states.get(res)
    const written = (res.writableLength ?? 0) - (state?.largeInFlight ? state.largeBytes : 0)
    return limit - Math.max(0, written) - (state?.bytes ?? 0)
  }

  function drop(res) {
    if (!res || dropped.has(res)) return
    dropped.add(res)
    const state = states.get(res)
    clearQueue(state)
    if (typeof onDrop === 'function') onDrop(res)
    try {
      state.destroyTimer = setTimeout(() => res.destroy?.(), SOCKET_DRAIN_MS)
      state.destroyTimer.unref?.()
      res.end()
    } catch {
      clearTimeout(state.destroyTimer)
      res.destroy?.()
    }
  }

  function flush(res, state) {
    state.blocked = false
    if (state.largeInFlight) {
      state.largeBytes = 0
      state.largeInFlight = false
    }
    while (state.queue.length && !dropped.has(res)) {
      const item = state.queue.shift()
      if (!item.large) state.bytes -= item.bytes
      try {
        if (!send(res, state, item)) break
      } catch { drop(res); return }
    }
  }

  function send(res, state, { chunk, large }) {
    state.blocked = !res.write(chunk)
    if (large) {
      state.largeInFlight = state.blocked
      if (!state.blocked) state.largeBytes = 0
    }
    return !state.blocked
  }

  function write(res, chunk, { allowLarge = false } = {}) {
    if (!res || dropped.has(res)) return false
    let state = states.get(res)
    if (!state) {
      state = { queue: [], bytes: 0, blocked: false, largeBytes: 0, largeInFlight: false, destroyTimer: null }
      states.set(res, state)
      res.on?.('drain', () => flush(res, state))
      res.once?.('close', () => {
        dropped.add(res)
        clearQueue(state)
        clearTimeout(state.destroyTimer)
        states.delete(res)
      })
    }
    const bytes = Buffer.byteLength(chunk)
    const oversized = bytes > limit
    const large = oversized && allowLarge && state.largeBytes === 0
    if ((oversized && !large) || (large ? 0 : bytes) > available(res)) {
      drop(res)
      return false
    }
    if (large) state.largeBytes = bytes
    const item = { chunk, bytes, large }
    if (state.blocked) {
      state.queue.push(item)
      if (!large) state.bytes += bytes
      return false
    }
    try { return send(res, state, item) } catch { drop(res); return false }
  }

  return { write, available, isDropped: (res) => !res || dropped.has(res) }
}

function chunkedBytes(bytes) {
  return bytes + bytes.toString(16).length + 4
}

function historyItemBytes(item) {
  return item.bytes ??= Buffer.byteLength(item.data ?? '')
}

export function trimHistory(history, now = Date.now, bytes = history.reduce((total, item) => total + historyItemBytes(item), 0)) {
  const currentTime = typeof now === 'function' ? now() : Number(now ?? Date.now())
  const lastFrameAt = new Map()
  for (const item of history) {
    if (item.runId && typeof item.at === 'number') {
      const prev = lastFrameAt.get(item.runId)
      if (prev === undefined || item.at > prev) lastFrameAt.set(item.runId, item.at)
    }
  }
  const expired = new Set()
  for (const [runId, latest] of lastFrameAt) {
    if (currentTime - latest >= RUN_PIN_TIMEOUT_MS) expired.add(runId)
  }
  if (expired.size > 0) {
    for (const item of history) {
      if (item.runId && expired.has(item.runId)) item.pinned = false
    }
  }
  const removed = []
  while (history.length > HISTORY_LIMIT || bytes > HISTORY_BYTE_LIMIT) {
    const index = history.findIndex((item) => !item.pinned)
    const [item] = history.splice(index < 0 ? 0 : index, 1)
    bytes -= historyItemBytes(item)
    removed.push(item)
  }
  const descriptors = new Map()
  for (const item of removed) {
    if (!item.runId || !item.data) continue
    const frame = JSON.parse(item.data)
    if (frame.payload?.agent) descriptors.set(item.runId, frame.payload.agent)
  }
  const seen = new Set()
  for (const item of history) {
    if (!descriptors.has(item.runId) || seen.has(item.runId)) continue
    const frame = JSON.parse(item.data)
    const agent = descriptors.get(item.runId)
    if (!frame.payload?.agent && frame.payload?.agentId === agent.id) {
      seen.add(item.runId)
      frame.payload.agent = agent
      bytes -= historyItemBytes(item)
      item.data = JSON.stringify(frame)
      item.bytes = Buffer.byteLength(item.data)
      bytes += item.bytes
      item.visibleLane = agent.visible === true ? agent.key : null
    }
  }
  return bytes > HISTORY_BYTE_LIMIT ? trimHistory(history, currentTime, bytes) : bytes
}

export function createBridge(options = {}) {
  const projectRoot = options.projectRoot ?? process.env.PROJECT_ROOT ?? process.cwd()
  const projectRootPath = resolve(projectRoot)
  const listDir = options.listDir ?? readdir
  const gitWorkTreeCheck = options.gitWorkTree ?? isGitWorkTree
  const gitDirCheck = options.gitDir ?? readGitDirs
  const waitGitMetaOnRead = !options.readTree || Boolean(options.gitDir)
  const treeReader =
    options.readTree ??
    ((root) =>
      readTree(root, {
        listDir,
        gitWorkTree: gitWorkTreeCheck,
        ...(options.gitList ? { gitList: options.gitList } : {}),
        ...(options.gitDeleted ? { gitDeleted: options.gitDeleted } : {}),
      }))
  const partialTreeReader = options.readTreePartial ?? readTreePartial
  const watchProject = options.watchProject ?? watch
  const packFolderTree = options.packTree ?? packTree
  const port = Number(options.port ?? process.env.PORT ?? 5174)
  const heartbeatMs = Number(options.heartbeatMs ?? 15000)
  const debounceMs = Number(options.debounceMs ?? 300)
  const pollMs = Number(options.pollMs ?? Math.min(debounceMs, 200))
  const pollBesideWatcher = Boolean(options.pollBesideWatcher)
  const quietMs = Number(options.quietMs ?? WATCH_QUIET_MS)
  const quietFullMs = Number(options.quietFullMs ?? QUIET_FULL_READ_MS)
  const treeBudgetMs = Number(options.treeBudgetMs ?? TREE_LAST_FILE_BUDGET_MS)
  const gitRecheckMs = Number(options.gitRecheckMs ?? GIT_RECHECK_MS)
  const now = typeof options.now === 'function' ? options.now : Date.now
  const env = options.env ?? process.env
  const origins = namedOrigins(env.MACHINEROOM_ORIGINS)
  for (const entry of origins.skipped) {
    console.log(`MACHINEROOM_ORIGINS: skipped ${entry}.`)
  }
  let servingPort = port
  const viteOrigin = !options.staticDir
  const isAllowed = (origin) => {
    const parsed = localOrigin(origin)
    if (!parsed) return false
    return parsed.port === servingPort || (viteOrigin && parsed.port === VITE_PORT) || origins.origins.has(parsed.text)
  }
  const sendJson = createSendJson(isAllowed)
  const readJsonBody = createReadJsonBody(sendJson)
  const ownerAuth = createOwnerAuth({
    verifyPairing: options.staticDir && port !== VITE_PORT ? options.verifyPairing : undefined,
    now,
  })
  const verifiedOwner = Symbol('verifiedOwner')
  const resolveOwner = (req) => req[verifiedOwner]
  let orchestrators = null
  let activeLanes = null

  const briefs = createBriefsApi({
    projectRoot,
    briefsDir: options.briefsDir ?? process.env.BRIEFS_DIR,
    sendJson,
  })
  const lanesSourceOption = options.lanesSource
  const lanesSourceOn =
    lanesSourceOption === true || (lanesSourceOption !== null && typeof lanesSourceOption === 'object') || env.MACHINEROOM_LANES === '1'
  const lanesSourceObject = lanesSourceOption !== null && typeof lanesSourceOption === 'object' ? lanesSourceOption : {}
  const runs = createRunsApi({
    resolveOwner,
    projectRoot,
    briefsDir: options.briefsDir ?? process.env.BRIEFS_DIR,
    runnerCommand: options.runnerCommand,
    refreshModelDetails: (...args) => endpoints.refreshMissing(...args),
    lanesFile: options.lanesFile,
    runsFolder: options.runsFolder ?? options.orchestratorFolder ?? lanesSourceObject.folder,
    sendJson: sendRunsJson,
    readJsonBody,
    orchestrators: () => orchestrators,
    lanesSource: () => lanesSource,
    activeLanes: () => activeLanes,
    onMessage: sendAgentMessage,
    onRefusal: (frame) => {
      if (orchestrators) orchestrators.onFrame(frame)
    },
    bridgeUrl: () => (servingPort ? `http://127.0.0.1:${servingPort}` : ''),
    notify: (event) => {
      for (const client of clients) writeSseChange(client, event)
    },
  })
  const reviews = createReviewsApi({
    resolveOwner,
    projectRoot,
    briefsDir: options.briefsDir ?? process.env.BRIEFS_DIR,
    patchLimit: options.patchLimit,
    runsFolder: options.runsFolder ?? options.orchestratorFolder ?? lanesSourceObject.folder ?? '',
    sendJson,
    readJsonBody,
    orchestrators: () => orchestrators,
    notify: (event) => {
      for (const client of clients) writeSseChange(client, event)
    },
  })
  const control = createControlApi({
    sendJson,
    readJsonBody,
    runsFolder: options.runsFolder ?? options.orchestratorFolder ?? lanesSourceObject.folder,
    lanes: () => lanesSource,
  })
  const policy = createPolicyApi({
    projectRoot,
    briefsDir: options.briefsDir ?? process.env.BRIEFS_DIR,
    runsFolder: options.runsFolder ?? options.orchestratorFolder ?? (options.lanesSource && typeof options.lanesSource === 'object' ? options.lanesSource.folder : null),
    lanesFile: options.lanesFile,
    sendJson,
    readJsonBody,
    lanes: () => lanesSource,
  })
  const plans = createPlansApi({
    sendJson,
    readJsonBody,
  })
  const assistant = createAssistantApi({
    resolveOwner,
    sendJson,
    readJsonBody,
    runner: options.assistantRunner,
    model: options.assistantModel,
    settingsFile: options.settingsFile ?? process.env.MACHINEROOM_SETTINGS_FILE,
    env,
  })
  const decideApi = createDecideApi({
    resolveOwner,
    sendJson,
    readJsonBody,
    env,
    decideUrl: options.decideUrl,
    timeoutMs: options.decideTimeoutMs,
  })
  const music = createMusicApi({
    resolveOwner,
    folder: options.musicFolder,
    env,
    sendJson,
    readJsonBody,
    corsHeaders: (req) => corsHeaders(req, isAllowed),
    platform: options.musicPlatform,
    check: options.musicProgramCheck,
    spawn: options.musicSpawn,
    openFolder: options.musicOpenFolder,
  })
  const serveStatic = createStaticHandler({ staticDir: options.staticDir })
  const projectSessionIds = new Map()
  const laneRuns = new Map()
  const bridgeRunsFolder = resolve(options.runsFolder ?? options.orchestratorFolder ?? lanesSourceObject.folder ?? runsFolder())

  const lanesConfig = lanesSourceOn ? lanesSourceObject.lanes ?? readLanes() : {}
  const lanesSource = lanesSourceOn
    ? createLanesSource({
        ...lanesSourceObject,
        projectRoot,
        readLaneCommands: () => sessionsSource?.tick(),
        subOrchestrators: () => (orchestrators ? orchestrators.subs() : []),
        lingerMs: ROOM_LANE_LINGER_MS,
        isHidden: (key) => activeLanes.isLaneHidden(key),
        onFrame: (frame) => {
          rememberLaneStarter(frame)
          if (frame.type === 'heartbeat.run.status' && frame.payload.status === 'running') rememberLaneParsers()
          if (orchestrators) orchestrators.onFrame(frame)
          accept(frame)
        },
        onNotice: (event) => {
          for (const client of clients) writeSseChange(client, event)
        },
      })
    : null

  function sendRunsJson(req, res, status, body) {
    if (!lanesSource || req.method !== 'GET' || !Array.isArray(body?.running)) return sendJson(req, res, status, body)
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname !== '/api/control/runs') return sendJson(req, res, status, body)
    const lane = (url.searchParams.get('lane') ?? '').trim()
    const running = [...body.running]
    const startedHere = new Set(running.map((run) => run.lane))
    for (const run of lanesSource.openRuns()) {
      if (!run.discovered || startedHere.has(run.lane) || (lane && lane !== run.lane)) continue
      running.push({ lane: run.lane, startedAt: run.startedAt, briefs: [], lastLines: [], touched: null })
    }
    return sendJson(req, res, status, { ...body, running })
  }

  const sessionsSourceOption = options.sessionsSource
  const sessionSettings = sessionsSourceOption && typeof sessionsSourceOption === 'object' ? sessionsSourceOption : {}
  const sessionsSourceOn =
    sessionsSourceOption === true || (sessionsSourceOption !== null && typeof sessionsSourceOption === 'object') || (sessionsSourceOption !== false && env.MACHINEROOM_SESSIONS === '1')
  const DELEGATION_ACTIVITIES = new Set(['run.queued', 'run.start', 'run.end', 'agent.spawn', 'agent.end'])
  const DELEGATION_FRAMES = new Set(['heartbeat.run.queued', 'heartbeat.run.status', 'heartbeat.run.log'])
  let delegation = null
  const sessionsSource = sessionsSourceOn
    ? createSessionsSource({
        runsFolder: bridgeRunsFolder,
        ...sessionSettings,
        projectRoot,
        onFrame: (frame) => accept(frame),
        readers: (Array.isArray(sessionSettings.readers) && sessionSettings.readers.length > 0
          ? sessionSettings.readers
          : SESSION_HARNESSES.map((harness) => harness.createSessionsReader)
        ).map((make) => typeof make === 'function' ? (shared) => make({ ...shared, onLaneCommand: lanesSource?.rememberLaneCommand }) : make),
      })
    : null

  const clients = new Set()
  const recordSeatAction = (actorId, line) => {
    orchestrators?.find?.(actorId)?.addRoomReply?.(line)
  }
  activeLanes = createActiveLanesApi({
    resolveOwner,
    projectRoot,
    runsFolder: resolve(options.runsFolder ?? options.orchestratorFolder ?? lanesSourceObject.folder ?? runsFolder()),
    lanesFile: options.lanesFile,
    lanes: () => (lanesSourceOn ? lanesConfig : readLanes()),
    isWorking: (key) => {
      const fromSource = lanesSource ? lanesSource.openRuns().some((r) => r.lane === key) : false
      const fromRuns = runs && typeof runs.isRunning === 'function' ? runs.isRunning(key) : false
      return fromSource || fromRuns
    },
    notify: (event) => {
      for (const client of clients) writeSseChange(client, event)
    },
    onSeatAction: recordSeatAction,
    sendJson,
    readJsonBody,
  })
  const agentsConfig = createAgentsConfigApi({
    resolveOwner,
    runsFolder: resolve(options.runsFolder ?? options.orchestratorFolder ?? lanesSourceObject.folder ?? runsFolder()),
    projectRoot,
    lanes: () => (lanesSourceOn ? lanesConfig : readLanes()),
    activeLanes: () => activeLanes,
    isWorking: (key) => {
      const fromSource = lanesSource ? lanesSource.openRuns().some((r) => r.lane === key) : false
      const fromRuns = runs && typeof runs.isRunning === 'function' ? runs.isRunning(key) : false
      return fromSource || fromRuns
    },
    notify: (event) => {
      for (const client of clients) writeSseChange(client, event)
    },
    onSeatAction: recordSeatAction,
    sendJson,
    readJsonBody,
    env,
  })
  const endpoints = createEndpointsApi({
    resolveOwner,
    runsFolder: resolve(options.runsFolder ?? options.orchestratorFolder ?? lanesSourceObject.folder ?? runsFolder()),
    sendJson,
    readJsonBody,
    notify: notifyHeard,
  })
  const modelPins = createModelPinsApi({
    resolveOwner,
    runsFolder: resolve(options.runsFolder ?? options.orchestratorFolder ?? lanesSourceObject.folder ?? runsFolder()),
    sendJson,
    readJsonBody,
  })
  const maskedSince = new Date().toISOString()
  let maskedTotal = 0
  if (lanesSourceOn) {
    orchestrators = createOrchestrators({
      resolveOwner,
      projectRoot,
      refreshModelDetails: (...args) => endpoints.refreshMissing(...args),
      runsFolder: resolve(options.orchestratorFolder ?? lanesSourceObject.folder ?? runsFolder()),
      lanes: lanesConfig,
      spawn: options.orchestratorSpawn,
      ...(typeof options.orchestratorHarnessAvailable === 'function' ? { harnessAvailable: options.orchestratorHarnessAvailable } : {}),
      now: options.now,
      promptFile: options.orchestratorPrompt,
      bridgeUrl: () => (servingPort ? `http://127.0.0.1:${servingPort}` : ''),
      onNotice: (event) => {
        for (const client of clients) writeSseChange(client, event)
      },
      onSeatAction: recordSeatAction,
      onMasked: (count) => {
        maskedTotal += count
      },
      onMessage: sendAgentMessage,
      sendJson,
      readJsonBody,
      readTaskState: async () => ({
        running: lanesSource ? lanesSource.openRuns().map((run) => ({ lane: run.lane, task: run.name })) : null,
        reviews: await unmergedBranches(projectRoot),
      }),
      isWorking: (key) => {
        const fromSource = lanesSource ? lanesSource.openRuns().some((r) => r.lane === key) : false
        const fromRuns = runs && typeof runs.isRunning === 'function' ? runs.isRunning(key) : false
        return fromSource || fromRuns
      },
      laneTicket: (value) => (runs && typeof runs.laneTicket === 'function' ? runs.laneTicket(value) : null),
      laneTickets: (lane) => (runs && typeof runs.laneTicketsFor === 'function' ? runs.laneTicketsFor(lane) : []),
      interruptLane: (payload) => (runs && typeof runs.interruptLane === 'function' ? runs.interruptLane(payload) : false),
      startLaneTask: async (lane, taskText, options = {}) => {
        if (!runs || typeof runs.startProjectTask !== 'function') throw new Error('The runner is not available.')
        const git = await isGitCheckout(projectRoot)
        const asked = options && typeof options.worktree === 'boolean' ? options.worktree : git
        return runs.startProjectTask({
          lane,
          task: taskText,
          owner: options.owner,
          allowedLanes: options.allowedLanes,
          worktree: git ? asked : false,
          allowDirty: false,
          startedBy: 'orchestrator',
          checkCommand: runs.readSavedCheckCommand(),
        })
      },
    })
  }
  const harnessModelsApi = createHarnessModelsApi({
    resolveOwner,
    projectRoot,
    runsFolder: bridgeRunsFolder,
    lanes: () => (lanesSourceOn ? lanesConfig : readLanes()),
    sendJson,
    env,
  })
  const search = createSearchApi({
    resolveOwner,
    runsFolder: bridgeRunsFolder,
    sendJson,
    readJsonBody,
  })
  const mcp = createMcpApi({
    resolveOwner,
    projectRoot: projectRootPath,
    runsFolder: bridgeRunsFolder,
    sendJson,
    readJsonBody,
    notify: notifyHeard,
  })
  const projects = createProjectsApi({
    resolveOwner,
    projectRoot,
    runsFolder: bridgeRunsFolder,
    onOpenProject: options.onOpenProject,
    orchestrators: () => orchestrators,
    runs: () => runs,
    lanesSource: () => lanesSource,
    sendJson,
    readJsonBody,
    now: options.now,
  })
  const familyApi = createFamilyApi({
    resolveOwner,
    projectRoot,
    runsFolder: bridgeRunsFolder,
    lanes: () => (lanesSourceOn ? lanesConfig : readLanes()),
    activeLanes: () => activeLanes,
    orchestrators: () => orchestrators,
    laneRuns: () => laneRuns.values(),
    now,
    delegatingTop: () => (delegation ? delegatingSessionTop({ agents: delegation.state.agents, at: now() }) : ''),
    sessionIds: () => {
      seedProjectSessions()
      return new Map(
        (sessionsSource?.agents ?? []).map(({ key }) => [key, projectSessionIds.get(key) ?? new Set()]),
      )
    },
    isWorking: (key) => {
      const fromSource = lanesSource ? lanesSource.openRuns().some((r) => r.lane === key) : false
      const fromRuns = runs && typeof runs.isRunning === 'function' ? runs.isRunning(key) : false
      const fromSessions = Boolean(sessionsSource?.sessionWorking?.(key))
      return fromSource || fromRuns || fromSessions
    },
    notify: (event) => {
      for (const client of clients) writeSseChange(client, event)
    },
    sendJson,
    readJsonBody,
    env,
  })
  const teamsApi = createTeamsApi({
    resolveOwner,
    projectRoot,
    runsFolder: bridgeRunsFolder,
    lanes: () => (lanesSourceOn ? lanesConfig : readLanes()),
    activeLanes: () => activeLanes,
    orchestrators: () => orchestrators,
    lanesSource: () => lanesSource,
    runs: () => runs,
    sendJson,
    readJsonBody,
    notify: (event) => {
      for (const client of clients) writeSseChange(client, event)
    },
  })
  const agentDepthApi = createAgentDepthApi({
    resolveOwner,
    runsFolder: bridgeRunsFolder,
    sendJson,
    readJsonBody,
    notify: (event) => {
      for (const client of clients) writeSseChange(client, event)
    },
  })
  const gitApi = createGitApi({
    resolveOwner,
    projectRoot,
    sendJson,
    readJsonBody,
    orchestrators: options.orchestrators ?? (() => orchestrators),
    lanesSource: options.lanesSourceApi ?? (() => lanesSource),
    notify: (event) => {
      for (const client of clients) writeSseChange(client, event)
    },
    gitRunner: options.gitRunner ?? bridgeGitRunner,
    ttlMs: options.gitTtlMs,
  })
  const filesApi = createFilesApi({ projectRoot, sendJson, resolveOwner })
  const storageApi = createStorageApi({
    resolveOwner,
    runsFolder: bridgeRunsFolder,
    projectRoot,
    recordingsFolder: options.recordingsFolder,
    sendJson,
    readJsonBody,
    lanesSource: () => lanesSource,
    runs: () => runs,
    now: options.now,
    collectWorktreesFn: options.collectWorktrees,
    listProcessesFn: options.listProcesses,
    isHolderAliveFn: options.isHolderAlive,
    platform: options.platform,
  })
  const networkApi = createNetworkApi({
    sendJson,
    connector: options.networkConnector,
    now: options.networkNow ?? options.now,
    intervalMs: options.networkIntervalMs,
    activeMs: options.networkActiveMs,
    timeoutMs: options.networkTimeoutMs,
    onNotice: (event) => {
      for (const client of clients) writeSseChange(client, event)
    },
  })
  const treeClientVersion = new WeakMap()
  const folderClients = new WeakSet()
  const treeFetchClients = new WeakSet()
  const treeClients = new WeakSet()
  const sseWriter = createSseWriter({
    onDrop: (res) => {
      clients.delete(res)
      treeClients.delete(res)
      folderClients.delete(res)
      treeFetchClients.delete(res)
    },
  })
  const history = []
  let historyBytes = 0
  let nextId = 0
  let stopped = false
  let watcher = null
  let gitWatchers = []
  let gitWatchersExpected = 0
  let gitMeta = null
  let gitMetaDirty = true
  let gitMetaPromise = null
  let pollTimer = null
  let pendingNames = new Set()
  let pendingAllNamed = true
  let pendingOverflow = false
  let partialStreak = 0
  let lastFiles = []
  let lastTree = null
  let lastTreeAt = 0
  let lastTreeError = ''
  let lastTreeProblems = []
  let lastFullReadOk = false
  let treeChangedAt = 0
  let lastReadMs = 0
  let lastReadEndAt = 0
  let lastReadChanged = false
  let watchFallback = false
  let treeNotGit = false
  let plainCheckedAt = 0
  let gitRecheckTimer = null
  let treePrimed = false
  const treeStart = randomBytes(8).toString('hex')
  let treeVersion = 0
  const treeVersions = new Map()
  const treeEvents = new Map()
  let treeFetchEvent = null
  let treeReading = null
  let treeDirty = false
  let quietReadTimer = null
  let quietFullDue = false
  let treeRetryTimer = null
  let treeRetryMs = 0
  const treeAnswers = new Map()
  const unreadable = createUnreadableCounter()
  const unparsedSince = new Date().toISOString()
  const masker = createSplitMasker()
  let maskTimer = null
  let parserByAgentId = new Map()

  function sseFrame(entry, data = entry.data) {
    return `id: ${entry.id}\nevent: frame\ndata: ${data}\n\n`
  }

  function writeSseChange(res, event) {
    sseWriter.write(res, `event: change\ndata: ${JSON.stringify(event)}\n\n`)
  }

  function notifyHeard(event) {
    if (event?.topic === 'endpoints' || event?.topic === 'mcp') return
    for (const client of clients) writeSseChange(client, event)
  }

  function trimTreeAnswers() {
    let remaining = OLDER_TREE_ANSWER_LIMIT
    for (const [version, entry] of [...treeAnswers].reverse()) {
      if (version === treeVersion) continue
      if (entry.bytes > remaining) treeAnswers.delete(version)
      else remaining -= entry.bytes
    }
  }

  function rememberTreeVersion(added, removed, previous) {
    treeVersion += 1
    treeVersions.set(treeVersion, { added, removed, root: previous.root, created: previous.created })
    while (treeVersions.size > TREE_VERSIONS_KEPT) {
      const oldestChange = treeVersions.keys().next().value
      treeVersions.delete(oldestChange)
      treeAnswers.delete(oldestChange - 1)
    }
    trimTreeAnswers()
    treeEvents.clear()
    treeFetchEvent = null
  }

  function treeFilesBetween(sinceVersion, throughVersion) {
    const last = new Map()
    for (const [version, change] of treeVersions) {
      if (version <= sinceVersion) continue
      if (version > throughVersion) break
      for (const file of change.added) last.set(file, 'add')
      for (const file of change.removed) last.set(file, 'remove')
    }
    const added = []
    const removed = []
    for (const [file, kind] of last) {
      if (kind === 'add') added.push(file)
      else removed.push(file)
    }
    return { added, removed }
  }

  function treeAt(version) {
    if (version === treeVersion) return lastTree
    const previous = treeVersions.get(version + 1)
    const files = new Set(lastTree.files)
    for (let next = treeVersion; next > version; next -= 1) {
      const { added, removed } = treeVersions.get(next)
      for (const file of added) files.delete(file)
      for (const file of removed) files.add(file)
    }
    return { root: previous.root, files: [...files].sort(), created: previous.created }
  }

  function sendFolderPayload(req, res, answer) {
    const wantsGzip = /(^|,)\s*gzip\b/i.test(String(req.headers['accept-encoding'] ?? ''))
    if (!wantsGzip) {
      res.writeHead(200, {
        ...corsHeaders(req, isAllowed),
        'Content-Type': 'application/json; charset=utf-8',
        Vary: 'Origin',
        'Content-Length': answer.payload.length,
      })
      res.end(answer.payload)
      return
    }
    res.writeHead(200, {
      ...corsHeaders(req, isAllowed),
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip',
      Vary: 'Origin, Accept-Encoding',
      'Content-Length': answer.gzipped.length,
    })
    res.end(answer.gzipped)
  }

  function buildFolderAnswer(version) {
    const tree = treeAt(version)
    const body = { ...packFolderTree(tree), rootPath: projectRootPath, created: tree.created, version, start: treeStart }
    const payload = Buffer.from(JSON.stringify(body), 'utf8')
    return gzipAsync(payload).then((gzipped) => ({ payload, gzipped }))
  }

  function folderAnswerFor(version) {
    const cached = treeAnswers.get(version)
    if (cached) return cached.promise
    const entry = { bytes: 0 }
    entry.promise = buildFolderAnswer(version).then(
      (answer) => {
        entry.bytes = answer.payload.buffer.byteLength + answer.gzipped.buffer.byteLength
        trimTreeAnswers()
        return answer
      },
      (error) => {
        treeAnswers.delete(version)
        throw error
      },
    )
    treeAnswers.set(version, entry)
    return entry.promise
  }

  function oldestTreeVersion() {
    return Math.max(1, treeVersion - treeVersions.size)
  }

  function treeEventFor(shape, since, version, budget) {
    const latest = version === treeVersion
    const delta = since !== null && since >= oldestTreeVersion() && since < version
    const key = delta ? since : shape
    const cached = latest ? treeEvents.get(key) : undefined
    if (cached?.bytes > budget || cached?.chunk) return cached
    let body
    if (delta) {
      const { added, removed } = treeFilesBetween(since, version)
      const { root } = latest ? lastTree : treeVersions.get(version + 1)
      body = { root, files: added, removed }
    } else {
      if (!latest) return { bytes: Infinity }
      body = fullTreeBody(lastTree, shape)
    }
    stampTree(body, version, treeStart)
    const entry = cached ?? {}
    if (budget !== Infinity && entry.bytes === undefined) {
      const wrapper = TREE_EVENT_HEAD.length + SSE_EVENT_END.length
      entry.bytes = wrapper + treeJsonBytes(body, SSE_PENDING_LIMIT - wrapper)
    }
    if (budget === Infinity || entry.bytes <= budget) {
      entry.chunk = Buffer.from(encodeTreeEvent(body))
      entry.bytes = entry.chunk.length
    }
    if (latest) treeEvents.set(key, entry)
    return entry
  }

  function treeFetchNotice(version) {
    return Buffer.from(`event: tree-fetch\ndata: ${JSON.stringify({ start: treeStart, version })}\n\n`)
  }

  function writeTree(client, since = null, version = treeVersion, replayBytes = 0) {
    treeClientVersion.set(client, version)
    if (since === version) return
    const shape = folderClients.has(client) ? FOLDER_SHAPE : null
    const supportsFetch = treeFetchClients.has(client)
    const available = sseWriter.available(client) - replayBytes
    const chunkOverhead = chunkedBytes(SSE_PENDING_LIMIT) - SSE_PENDING_LIMIT
    const laterNotices = supportsFetch && version < treeVersion
      ? (treeVersion - version) * chunkedBytes((treeFetchEvent ??= treeFetchNotice(treeVersion)).length)
      : 0
    const budget = supportsFetch ? available - chunkOverhead - laterNotices : Infinity
    const event = treeEventFor(shape, since, version, budget)
    if (event.bytes <= budget) {
      sseWriter.write(client, event.chunk, { allowLarge: !supportsFetch })
      return
    }
    const notice = version === treeVersion ? (treeFetchEvent ??= treeFetchNotice(version)) : treeFetchNotice(version)
    sseWriter.write(client, notice)
  }

  function publishTree(current) {
    if (stopped) return false
    const previous = lastTree
    lastTree = current
    lastTreeAt = Date.now()
    if (!treePrimed) {
      treePrimed = true
      treeVersion = 1
      treeChangedAt = lastTreeAt
      lastFiles = current.files
      for (const client of clients) {
        if (treeClients.has(client)) writeTree(client)
      }
      return false
    }
    const changes = pathChanges(lastFiles, current.files)
    const changed = changes.added.length > 0 || changes.removed.length > 0 || current.files.length !== lastFiles.length
    if (!changed) return false
    treeChangedAt = lastTreeAt
    lastFiles = current.files
    rememberTreeVersion(changes.added, changes.removed, previous)
    for (const client of clients) {
      if (!treeClients.has(client)) continue
      writeTree(client, treeClientVersion.get(client))
    }
    return true
  }

  function mergeFailedSubtrees(nextFiles, previousFiles, failedDirs) {
    if (!Array.isArray(previousFiles) || previousFiles.length === 0 || failedDirs.length === 0) return nextFiles
    const merged = new Set(nextFiles)
    for (const file of previousFiles) {
      if (failedDirs.some((dir) => file === dir || file.startsWith(`${dir}/`))) merged.add(file)
    }
    return [...merged].sort()
  }

  function clearGitRecheck() {
    if (gitRecheckTimer) {
      clearTimeout(gitRecheckTimer)
      gitRecheckTimer = null
    }
  }

  async function recheckGitWorkTree() {
    if (stopped || !treeNotGit) return
    if (treeReading) {
      scheduleGitRecheck()
      return
    }
    let inside = null
    try {
      inside = await gitWorkTreeCheck(resolve(projectRoot))
    } catch {
      inside = null
    }
    if (stopped || !treeNotGit) return
    if (inside === false) {
      plainCheckedAt = now()
      scheduleGitRecheck()
      return
    }
    treeNotGit = false
    clearGitRecheck()
    gitMetaDirty = true
    checkTreeChange()
  }

  function scheduleGitRecheck() {
    if (stopped || !treeNotGit || gitRecheckTimer) return
    const delay = Math.max(1, gitRecheckMs - Math.max(0, now() - plainCheckedAt))
    gitRecheckTimer = setTimeout(() => {
      gitRecheckTimer = null
      if (stopped || !treeNotGit) return
      recheckGitWorkTree().catch(() => {})
    }, delay)
    gitRecheckTimer.unref?.()
  }

  function normalizeGitMeta(result, resolvedRoot) {
    if (result === null || result === undefined || result === false) return result
    if (typeof result === 'string') {
      const trimmed = result.trim()
      if (!trimmed) return null
      const gitDir = resolve(resolvedRoot, trimmed)
      return { gitDir, infoDirs: [join(gitDir, 'info')] }
    }
    const gitDir = typeof result.gitDir === 'string' && result.gitDir ? resolve(resolvedRoot, result.gitDir) : ''
    if (!gitDir) return null
    const rawInfo = Array.isArray(result.infoDirs) ? result.infoDirs : [join(gitDir, 'info')]
    const infoDirs = [...new Set(rawInfo.filter((dir) => typeof dir === 'string' && dir !== '').map((dir) => resolve(resolvedRoot, dir)))]
    return { gitDir, infoDirs }
  }

  function closeGitWatchers() {
    for (const item of gitWatchers) {
      try {
        item.close()
      } catch {}
    }
    gitWatchers = []
    gitWatchersExpected = 0
  }

  function gitMetaWatchersMissing() {
    if (!gitMeta) return false
    return gitWatchers.length < gitWatchersExpected
  }

  function isFolderQuietly(folder) {
    try {
      return statSync(folder).isDirectory()
    } catch {
      return false
    }
  }

  function ensureGitMeta() {
    if (stopped || !projectRoot) return Promise.resolve(null)
    if (!gitMetaDirty && !gitMetaPromise) return Promise.resolve(gitMeta)
    if (gitMetaPromise) return gitMetaPromise
    const resolvedRoot = resolve(projectRoot)
    const pending = Promise.resolve(gitDirCheck(resolvedRoot))
      .then((raw) => {
        if (stopped) return null
        const result = normalizeGitMeta(raw, resolvedRoot)
        if (result === null || result === undefined) {
          gitMetaDirty = true
          return gitMeta
        }
        if (result === false) {
          gitMeta = null
          gitMetaDirty = false
          closeGitWatchers()
          return null
        }
        gitMeta = result
        gitMetaDirty = false
        closeGitWatchers()
        if (watcher && !pollTimer) armGitWatchers()
        return gitMeta
      })
      .catch(() => {
        gitMetaDirty = true
        return gitMeta
      })
      .finally(() => {
        if (gitMetaPromise === pending) gitMetaPromise = null
      })
    gitMetaPromise = pending
    return pending
  }

  async function readWholeTree() {
    let tree
    const gitMetaWait = gitMetaDirty || gitMetaPromise ? ensureGitMeta() : null
    try {
      if (treeNotGit && now() - plainCheckedAt >= gitRecheckMs) {
        treeNotGit = false
        clearGitRecheck()
        gitMetaDirty = true
      }
      if (treeNotGit) {
        tree = await walkTree(projectRoot, listDir)
      } else {
        const wasPlain = treeNotGit
        tree = await treeReader(projectRoot)
        if (tree?.[PLAIN_TREE]) {
          treeNotGit = true
          plainCheckedAt = now()
          scheduleGitRecheck()
        } else {
          treeNotGit = false
          clearGitRecheck()
          if (wasPlain) gitMetaDirty = true
        }
      }
      if (waitGitMetaOnRead) {
        if (gitMetaWait) await gitMetaWait
        if (!tree?.[PLAIN_TREE] && gitMetaDirty) await ensureGitMeta()
      }
      if (typeof tree?.error === 'string' && tree.error) {
        throw new Error(tree.error)
      }
      if (!tree || !Array.isArray(tree.files)) {
        throw new Error('The tree read returned no file list.')
      }
      lastTreeError = ''
      const failedDirs = Array.isArray(tree.failed) ? tree.failed.filter((dir) => typeof dir === 'string' && dir !== '') : []
      if (failedDirs.length > 0) {
        lastFullReadOk = false
        const files = mergeFailedSubtrees(tree.files, lastTree?.files, failedDirs)
        lastTreeProblems = failedDirs.map((dir) => `The tree could not read ${dir}.`)
        return { root: tree.root, files, created: Array.isArray(tree.created) ? tree.created : [] }
      }
      lastFullReadOk = true
      lastTreeProblems = []
      return { root: tree.root, files: tree.files, created: Array.isArray(tree.created) ? tree.created : [] }
    } catch (error) {
      lastFullReadOk = false
      lastTreeError = error instanceof Error ? error.message : String(error)
      lastTreeProblems = []
      if (gitMetaWait) await gitMetaWait.catch(() => {})
      gitMetaDirty = true
      return null
    }
  }

  function clearQuietRead() {
    if (quietReadTimer) {
      clearTimeout(quietReadTimer)
      quietReadTimer = null
    }
  }

  function scheduleQuietRead() {
    if (stopped || watchFallback) return
    clearQuietRead()
    quietReadTimer = setTimeout(() => {
      quietReadTimer = null
      if (stopped || watchFallback) return
      quietFullDue = true
      if (!treeReading) startTreeRead().catch(() => {})
    }, quietFullMs)
  }

  function clearTreeRetry() {
    if (treeRetryTimer) {
      clearTimeout(treeRetryTimer)
      treeRetryTimer = null
    }
    treeRetryMs = 0
  }

  function scheduleTreeRetry() {
    if (stopped || treeRetryTimer) return
    treeRetryMs = treeRetryMs === 0 ? TREE_RETRY_BASE_MS : Math.min(treeRetryMs * 2, TREE_RETRY_MAX_MS)
    treeRetryTimer = setTimeout(() => {
      treeRetryTimer = null
      if (stopped) return
      quietFullDue = true
      startTreeRead().catch(() => {})
    }, treeRetryMs)
  }

  function startTreeRead() {
    if (stopped) return Promise.resolve(null)
    if (treeReading) return treeReading
    clearQuietRead()
    let changed = false
    let usedPartial = false
    const read = (async () => {
      const forceFull = quietFullDue
      quietFullDue = false
      if (pendingNames.size > 0 || !pendingAllNamed) {
        await new Promise((resolveTurn) => setImmediate(resolveTurn))
      }
      const names = [...pendingNames]
      const allNamed = pendingAllNamed && !pendingOverflow
      pendingNames = new Set()
      pendingAllNamed = true
      pendingOverflow = false
      let tree = null
      if (
        !forceFull &&
        !treeNotGit &&
        names.length > 0 &&
        allNamed &&
        names.length <= PARTIAL_NAME_LIMIT &&
        partialStreak < PARTIAL_FULL_EVERY &&
        !watchFallback
      ) {
        let listed = null
        try {
          listed = await partialTreeReader(projectRoot, names)
        } catch {
          listed = null
        }
        if (listed && Array.isArray(listed.files)) tree = mergeNamedFiles(lastTree, names, listed.files)
      }
      if (tree) {
        lastTreeError = ''
        lastTreeProblems = []
        partialStreak += 1
        usedPartial = true
      } else {
        partialStreak = 0
        tree = await readWholeTree()
      }
      if (stopped) return tree
      if (!tree) {
        changed = false
        return lastTree
      }
      changed = publishTree(tree)
      return tree
    })()
    treeReading = read
    const began = Date.now()
    const done = () => {
      lastReadMs = Date.now() - began
      lastReadEndAt = Date.now()
      lastReadChanged = changed
      if (treeReading === read) treeReading = null
      if (!pollBesideWatcher && !treeDirty && watcher && pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      if (treeDirty && watchFallback && !stopped) {
        treeDirty = false
        startTreeRead().catch(() => {})
      }
      if (treeDirty && !pollTimer && !watchFallback) beginPolling(false)
      if (usedPartial) scheduleQuietRead()
      else clearQuietRead()
      if (!usedPartial) {
        if (lastTreeError !== '' || lastTreeProblems.length > 0) scheduleTreeRetry()
        else clearTreeRetry()
      }
      if (quietFullDue && !stopped) startTreeRead().catch(() => {})
    }
    read.then(done, done)
    return read
  }

  function checkTreeChange() {
    if (stopped) return
    if (treeReading) {
      treeDirty = true
      return
    }
    startTreeRead().catch(() => {})
  }

  function folderTreeReuseAllowed() {
    if (!lastTree || !lastFullReadOk) return false
    if (!watcher || watchFallback || pollTimer) return false
    if (gitMetaDirty || gitMetaWatchersMissing()) return false
    if (lastTreeError !== '' || lastTreeProblems.length > 0) return false
    if (treeReading || treeDirty) return false
    if (quietReadTimer || quietFullDue || treeRetryTimer) return false
    return true
  }

  function adoptInitialTree(tree) {
    if (!tree || !Array.isArray(tree.files)) return false
    const root = typeof tree.root === 'string' && tree.root ? tree.root : basename(resolve(projectRoot))
    lastFullReadOk = !Array.isArray(tree.failed) || tree.failed.length === 0
    publishTree({
      root,
      files: tree.files,
      created: Array.isArray(tree.created) ? tree.created : [],
    })
    return true
  }

  function startWatcher() {
    if (!projectRoot || stopped) {
      treePrimed = true
      return
    }
    ensureGitMeta().catch(() => {})
    if (!adoptInitialTree(options.initialTree)) startTreeRead().catch(() => {})
    if (!armWatcher()) beginPolling(false)
    else if (pollBesideWatcher) pollTimer = setInterval(pollTreeChange, pollMs)
  }

  function invalidateGitTree() {
    if (stopped) return
    pendingAllNamed = false
    beginPolling()
  }

  function armOneGitWatcher(folder, targetName) {
    try {
      if (!statSync(folder).isDirectory()) return null
      const current = watchProject(folder, { recursive: false }, (_eventType, filename) => {
        if (stopped) return
        if (!matchesGitWatchName(filename, targetName)) return
        invalidateGitTree()
      })
      if (typeof current?.on === 'function') {
        current.on('error', () => {
          gitWatchers = gitWatchers.filter((entry) => entry !== current)
          try {
            current.close()
          } catch {}
          gitMetaDirty = true
        })
      }
      return current
    } catch {
      return null
    }
  }

  function armGitWatchers() {
    if (stopped || !watcher || !gitMeta || gitWatchers.length > 0) return
    const watched = []
    let expected = 0
    const arm = (folder, targetName) => {
      if (isFolderQuietly(folder)) expected += 1
      const current = armOneGitWatcher(folder, targetName)
      if (current) watched.push(current)
    }
    arm(gitMeta.gitDir, 'index')
    for (const infoDir of gitMeta.infoDirs) arm(infoDir, 'exclude')
    gitWatchers = watched
    gitWatchersExpected = expected
  }

  function noteWatchName(filename) {
    const name = filename ? String(filename).replace(/\\/g, '/') : ''
    if (!name) {
      pendingAllNamed = false
      return
    }
    if (pendingOverflow || pendingNames.has(name)) return
    if (pendingNames.size >= PARTIAL_NAME_LIMIT) {
      pendingOverflow = true
      pendingNames.clear()
      return
    }
    pendingNames.add(name)
  }

  function armWatcher() {
    if (stopped || !projectRoot) return false
    if (watcher) return true
    try {
      if (!statSync(resolve(projectRoot)).isDirectory()) return false
      const current = watchProject(resolve(projectRoot), { recursive: true }, (_eventType, filename) => {
        if (stopped) return
        if (filename && isGitMetaWatchPath(filename)) {
          invalidateGitTree()
          return
        }
        if (filename && IGNORED_WATCH.test(String(filename))) return
        noteWatchName(filename)
        beginPolling()
      })
      current.on('error', () => {
        if (watcher !== current) return
        try {
          current.close()
        } catch {}
        watcher = null
        closeGitWatchers()
        watchFallback = true
        clearQuietRead()
        beginPolling(false)
      })
      watcher = current
      watchFallback = false
      armGitWatchers()
      return true
    } catch {
      watcher = null
      closeGitWatchers()
      watchFallback = true
      clearQuietRead()
      return false
    }
  }

  function beginPolling(readNow = true) {
    if (stopped) return
    clearQuietRead()
    if (watcher) {
      try {
        watcher.close()
      } catch {}
      watcher = null
    }
    closeGitWatchers()
    if (pollTimer) return
    if (readNow) checkTreeChange()
    pollTimer = setInterval(pollTreeChange, pollMs)
  }

  function pollTreeChange() {
    if (stopped) return
    if (treeReading) return
    const at = Date.now()
    if (!watchFallback) {
      const due = treeReadDue({
        now: at,
        lastReadEndAt,
        lastReadMs,
        lastReadChanged,
        lastTreeAt,
        quietMs: WATCH_BURST_QUIET_MS,
        pollMs,
        budgetMs: treeBudgetMs,
      })
      if (!due) return
      if (!lastReadChanged && armWatcher()) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      treeDirty = false
      startTreeRead().catch(() => {})
      return
    }
    if (at - treeChangedAt >= quietMs && armWatcher()) {
      clearInterval(pollTimer)
      pollTimer = null
      startTreeRead().catch(() => {})
      return
    }
    if (at - lastTreeAt < Math.max(pollMs, lastReadMs * POLL_READ_GAP)) return
    checkTreeChange()
  }

  function rememberParsers() {
    const next = new Map()
    if (lanesSource) {
      for (const agent of lanesSource.allAgents ?? lanesSource.agents) {
        if (agent.id !== '') next.set(String(agent.id), agent.parser)
      }
    }
    if (sessionsSource) {
      for (const agent of sessionsSource.agents) {
        if (agent.id !== '') next.set(String(agent.id), agent.parser)
      }
    }
    parserByAgentId = next
  }

  function rememberLaneParsers() {
    rememberParsers()
  }

  function rememberSessionsParsers() {
    rememberParsers()
  }

  function countUnreadable(parsed) {
    const payload = parsed.payload
    if (parsed.type === 'heartbeat.run.log' && payload?.stream === 'stdout') {
      const agentId = String(payload.agentId ?? '')
      if (!parserByAgentId.has(agentId)) return
      unreadable.push(parserByAgentId.get(agentId), payload.runId, payload.chunk)
      return
    }
    if (parsed.type === 'heartbeat.run.status' && RUN_END_STATUSES.has(payload?.status)) {
      unreadable.end(payload.runId)
    }
  }

  function holdsRunStart(parsed) {
    return (
      parsed?.type === 'heartbeat.run.queued' ||
      parsed?.type === 'heartbeat.run.starter' ||
      (parsed?.type === 'heartbeat.run.status' && parsed.payload?.status === 'running')
    )
  }

  function emit(parsed) {
    if (parsed?.type === 'heartbeat.run.context') {
      for (const client of clients) {
        for (const notice of changeEvents(parsed)) writeSseChange(client, notice)
      }
      return
    }
    nextId += 1
    const seq = nextId
    const id = `${treeStart}:${seq}`
    const data = JSON.stringify(parsed)
    const runId = parsed?.payload?.runId
    const agent = parsed?.payload?.agent
    const endsRun = parsed?.type === 'heartbeat.run.status' && RUN_END_STATUSES.has(parsed.payload?.status)
    const at = typeof now === 'function' ? now() : Date.now()
    const entry = { id, seq, treeVersion, data, runId, pinned: holdsRunStart(parsed), at, visibleLane: agent?.visible === true ? agent.key : null }
    historyBytes += historyItemBytes(entry)
    history.push(entry)
    if (runId !== undefined && runId !== null && endsRun) {
      for (const item of history) {
        if (item.runId === runId) item.pinned = false
      }
    }
    historyBytes = trimHistory(history, at, historyBytes)
    if (endsRun) gitApi.invalidateCache()
    const notices = changeEvents(parsed)
    if (endsRun) notices.push({ topic: 'git' })
    for (const client of clients) {
      sseWriter.write(client, sseFrame(entry))
      for (const notice of notices) writeSseChange(client, notice)
    }
  }

  function release(out) {
    maskedTotal += out.count
    for (const frame of out.frames) emit(frame)
    if (maskTimer) {
      clearTimeout(maskTimer)
      maskTimer = null
    }
    const at = masker.nextDue()
    if (at === null || stopped) return
    maskTimer = setTimeout(() => {
      maskTimer = null
      if (!stopped) release(masker.due(Date.now()))
    }, Math.max(0, at - Date.now()))
  }

  function rememberLaneStarter(frame) {
    if (frame.type !== 'heartbeat.run.status' && frame.type !== 'heartbeat.run.starter') return
    const { agent, agentId, runId, status, startedBy, finishedAt } = frame.payload
    const run = laneRuns.get(agentId)
    if (frame.type === 'heartbeat.run.starter') {
      if (run?.runId === runId && run.status === 'working') run.startedBy ??= cleanStartedBy(startedBy)
    } else if (status === 'running' && agent) {
      const starter = cleanStartedBy(startedBy)
      if (run?.runId === runId && run.status === 'working') {
        run.startedBy ??= starter
      } else {
        laneRuns.set(agentId, { key: agent.key, runId, startedBy: starter, status: 'working', startedAt: Date.parse(frame.createdAt) })
      }
    } else if (finishedAt && run?.runId === runId) {
      run.status = 'done'
      run.endedAt = Date.parse(frame.createdAt)
    }
  }

  function rememberProjectSession(key, id) {
    if (!projectSessionIds.has(key)) projectSessionIds.set(key, new Set())
    const ids = projectSessionIds.get(key)
    ids.delete(id)
    ids.add(id)
    while (ids.size > PROJECT_SESSION_LIMIT) {
      ids.delete(ids.values().next().value)
    }
  }

  function seedProjectSessions() {
    for (const reader of sessionsSource?.readers ?? []) {
      const key = reader.agent?.key
      if (!key) continue
      for (const id of reader.verifiedSessionIds?.() ?? []) rememberProjectSession(key, id)
      if (key === 'antigravity-session' || key === 'hermes-session') {
        for (const [id, session] of reader.sessions?.() ?? []) {
          const verified = key === 'antigravity-session'
            ? !session.skipped && !session.parentId && session.decision === 'inside'
            : session.root === session
          if (verified) rememberProjectSession(key, id)
        }
      }
    }
  }

  let delegationTop = ''
  let delegationTimer = null

  function delegationExpiryDelay(agents, at, topKey) {
    if (!agents || !topKey) return null
    let latestEnd = -Infinity
    const session = agents.get(topKey)
    if (Number.isFinite(session?.lastChildEnd?.endedAt)) latestEnd = Math.max(latestEnd, session.lastChildEnd.endedAt)
    for (const child of agents.values()) {
      if (child?.parent !== topKey) continue
      if (child.status === 'working' || child.status === 'queued') return null
      if ((child.status === 'done' || child.status === 'error') && Number.isFinite(child.endedAt)) {
        latestEnd = Math.max(latestEnd, child.endedAt)
      }
    }
    if (latestEnd === -Infinity) return null
    return Math.max(1, latestEnd + LANE_START_TOP_MS + 1 - at)
  }

  function refreshDelegationTop() {
    clearTimeout(delegationTimer)
    delegationTimer = null
    const at = now()
    const top = delegation ? delegatingSessionTop({ agents: delegation.state.agents, at }) : ''
    if (top !== delegationTop) {
      delegationTop = top
      notifyHeard({ topic: 'family' })
    }
    const delay = top && !stopped ? delegationExpiryDelay(delegation.state.agents, at, top) : null
    if (delay !== null) {
      delegationTimer = setTimeout(refreshDelegationTop, delay)
      delegationTimer.unref?.()
    }
  }

  function trackDelegation(frame) {
    if (!DELEGATION_FRAMES.has(frame.type)) return
    const agents = sessionsSource?.agents ?? []
    if (!agents.some((agent) => agent.id === frame.payload?.agentId)) return
    delegation ??= {
      pipeline: createPipeline({ agents, tree: { rootName: basename(projectRoot), files: [], dirs: [] } }),
      state: createState({ files: [], dirs: [], created: [] }, agents),
    }
    for (const activity of delegation.pipeline.push(frame)) {
      if (DELEGATION_ACTIVITIES.has(activity.type)) applyActivity(delegation.state, activity)
    }
    refreshDelegationTop()
  }

  function accept(parsed) {
    trackDelegation(parsed)
    if ((parsed.type === 'heartbeat.run.queued' || (parsed.type === 'heartbeat.run.status' && parsed.payload?.status === 'running')) && typeof parsed.payload?.session === 'string' && parsed.payload.session) {
      const agent = sessionsSource?.agents.find((item) => item.id === parsed.payload.agentId)
      if (agent) rememberProjectSession(agent.key, parsed.payload.session)
    }
    countUnreadable(parsed)
    release(masker.push(parsed, Date.now()))
  }

  function sendAgentMessage(first, second, third, fourth) {
    let from = ''
    let to = ''
    let kind = ''
    let text = ''
    if (first && typeof first === 'object') {
      from = typeof first.from === 'string' ? first.from.trim() : ''
      to = typeof first.to === 'string' ? first.to.trim() : ''
      kind = first.kind
      text = typeof first.text === 'string' && first.text.trim()
        ? first.text.trim()
        : typeof second === 'string'
          ? second.trim()
          : ''
    } else {
      from = typeof first === 'string' ? first.trim() : ''
      to = typeof second === 'string' ? second.trim() : ''
      kind = third
      text = typeof fourth === 'string' ? fourth.trim() : ''
    }
    if (!from || !to || !AGENT_MESSAGE_KINDS.has(kind)) return
    const ts = new Date().toISOString()
    accept({
      type: 'orchestrator.message',
      companyId: 'company-orchestrator',
      createdAt: ts,
      payload: { from, to, kind, ts },
    })
    orchestrators?.recordAgentMessage?.({ from, to, kind, text })
  }

  const heartbeatTimer = setInterval(() => {
    for (const client of clients) {
      sseWriter.write(client, ': keepalive\n\n')
    }
  }, heartbeatMs)
  heartbeatTimer.unref?.()

  function visibleLaneAgents() {
    if (!lanesSource) return []
    const hidden = activeLanes.hiddenKeySet()
    return roomLaneAgents(lanesSource.allAgents, {
      isHidden: (key) => hidden.has(key),
      running: lanesSource.runningLanes(),
      recent: lanesSource.recentLanes(ROOM_LANE_LINGER_MS),
    })
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/api/owner/pair' || url.pathname === '/api/owner/status') {
      res.setHeader('Cache-Control', 'no-store')
    }
    if (!isAllowedHost(req.headers.host)) {
      res.writeHead(403)
      res.end()
      return
    }
    if (req.headers.origin && !isAllowed(req.headers.origin)) {
      res.writeHead(403)
      res.end()
      return
    }
    req.pairingEnabled = ownerAuth.pairingEnabled()
    const ownOrigin = req.headers.origin === `http://${req.headers.host}` &&
      localOrigin(req.headers.origin)?.port === servingPort
    if (req.method === 'OPTIONS') {
      const allowedHeaders = ['Last-Event-ID', 'Content-Type', 'X-MachineRoom-Orchestrator']
      if (options.staticDir && ownOrigin && servingPort !== VITE_PORT) allowedHeaders.push(OWNER_HEADER)
      res.writeHead(204, {
        ...corsHeaders(req, isAllowed),
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, OPTIONS',
        'Access-Control-Allow-Headers': allowedHeaders.join(', '),
      })
      res.end()
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/owner/status') {
      sendJson(req, res, 200, { pairing: ownerAuth.pairingEnabled() })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/owner/pair') {
      if (!ownOrigin) {
        res.writeHead(403)
        res.end()
        return
      }
      const body = ownerAuth.pairingEnabled() ? await readJsonBody(req, res, PAIR_BODY_LIMIT) : {}
      if (body) {
        const result = ownerAuth.pair(body.value)
        sendJson(req, res, result.status, result.body)
      }
      return
    }

    req[verifiedOwner] = ownerAuth.resolveOwner(req)
    if (await briefs.handle(req, res, url)) return
    if (await harnessModelsApi.handle(req, res, url)) return
    if (await agentsConfig.handle(req, res, url)) return
    if (await endpoints.handle(req, res, url)) return
    if (await modelPins.handle(req, res, url)) return
    if (await mcp.handle(req, res, url)) return
    if (await activeLanes.handle(req, res, url)) return
    if (await runs.handle(req, res, url)) return
    if (await reviews.handle(req, res, url)) return
    if (await policy.handle(req, res, url)) return
    if (await plans.handle(req, res, url)) return
    if (await control.handle(req, res, url)) return
    if (await search.handle(req, res, url)) return
    if (await assistant.handle(req, res, url)) return
    if (await decideApi.handle(req, res, url)) return
    if (await music.handle(req, res, url)) return

    if (orchestrators && (await orchestrators.handle(req, res, url))) return
    if (await projects.handle(req, res, url)) return
    if (await agentDepthApi.handle(req, res, url)) return
    if (await familyApi.handle(req, res, url)) return
    if (await teamsApi.handle(req, res, url)) return
    if (await gitApi.handle(req, res, url)) return
    if (await filesApi.handle(req, res, url)) return
    if (await storageApi.handle(req, res, url)) return
    if (await networkApi.handle(req, res, url)) return

    if (req.method === 'GET' && url.pathname === '/api/health') {
      const problems = []
      const folder = resolve(projectRoot)
      let folderOk = false
      try {
        folderOk = statSync(folder).isDirectory()
      } catch {}
      if (!folderOk) problems.push(`The project folder ${folder} does not exist or is not a folder.`)
      if (options.staticDir) {
        const index = join(resolve(options.staticDir), 'index.html')
        let indexOk = false
        try {
          indexOk = statSync(index).isFile()
        } catch {}
        if (!indexOk) problems.push(`The built viewer is missing ${index}. Run npm run build.`)
      }
      // The page shows ok: false as a dead room, so only a room that cannot work sets it.
      const fatal = problems.length
      if (lastTreeError) problems.push(`The last tree read failed: ${lastTreeError}`)
      for (const problem of lastTreeProblems) problems.push(problem)
      if (sessionsSource && typeof sessionsSource.problems === 'function') {
        for (const problem of sessionsSource.problems()) {
          problems.push(`The ${problem.name} source stopped: ${problem.message}`)
        }
      }
      const rawSwitchError = options.projectSwitchError
      const projectSwitchError = rawSwitchError && typeof rawSwitchError === 'object'
        && typeof rawSwitchError.path === 'string' && rawSwitchError.path.trim()
        && typeof rawSwitchError.message === 'string' && rawSwitchError.message.trim()
        ? {
            path: rawSwitchError.path.trim(),
            message: rawSwitchError.message.trim(),
            ...(Number.isFinite(rawSwitchError.at) ? { at: rawSwitchError.at } : {}),
          }
        : null
      sendJson(req, res, 200, {
        ok: fatal === 0,
        problems,
        lanes: lanesSource !== null,
        sessions: sessionsSource !== null,
        ...(orchestrators ? { orchestrator: true } : {}),
        ...(projectSwitchError ? { projectSwitchError } : {}),
        unparsed: { ...unreadable.counts(), since: unparsedSince },
        masked: { total: maskedTotal, since: maskedSince },
      })
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/agents') {
      rememberLaneParsers()
      rememberSessionsParsers()
      const laneAgents = visibleLaneAgents()
      const sessionAgents = sessionsSource ? [...sessionsSource.agents] : []
      sendJson(req, res, 200, [...laneAgents, ...sessionAgents])
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/tree') {
      const wantsFolders = String(req.headers.accept ?? '').includes(`shape=${FOLDER_SHAPE}`)
      const at = url.searchParams.get('at')
      let version
      if (at === null) {
        const recent = lastTree && Date.now() - lastTreeAt <= TREE_REUSE_MS
        const reuse = recent || (wantsFolders && folderTreeReuseAllowed())
        if (!reuse) await startTreeRead()
        version = treeVersion
      } else {
        version = at.startsWith(`${treeStart}:`) ? treeSinceVersion(at, treeStart) : null
      }
      if (stopped) {
        res.destroy()
        return
      }
      const available = lastTree && version >= oldestTreeVersion() && version <= treeVersion
      if (at !== null && !available) {
        sendJson(req, res, 410, { error: 'That tree version is no longer available.' })
        return
      }
      if (!available) {
        const fallback = { root: '', files: [], created: [] }
        if (!wantsFolders) {
          sendJson(req, res, 200, { ...fallback, start: treeStart })
          return
        }
        const payload = Buffer.from(
          JSON.stringify({ ...packFolderTree(fallback), rootPath: projectRootPath, created: fallback.created, version: 0, start: treeStart }),
          'utf8'
        )
        const gzipped = await gzipAsync(payload)
        if (stopped) {
          res.destroy()
          return
        }
        sendFolderPayload(req, res, { payload, gzipped })
        return
      }
      if (!wantsFolders) {
        const tree = treeAt(version)
        sendJson(req, res, 200, { ...tree, ...(at === null ? {} : { version }), start: treeStart })
        return
      }
      const answer = await folderAnswerFor(version)
      if (stopped) {
        res.destroy()
        return
      }
      sendFolderPayload(req, res, answer)
      return
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        ...corsHeaders(req, isAllowed),
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      res.flushHeaders()

      const lastEventId =
        req.headers['last-event-id'] !== undefined
          ? String(req.headers['last-event-id']).trim()
          : String(url.searchParams.get('after') ?? '').trim()
      const wantsHistory = url.searchParams.get('history') === '1'
      const wantsTree = url.searchParams.has('tree')
      const wantsTreeFetch = wantsTree && url.searchParams.get('treeFetch') === '1'
      const sinceText = url.searchParams.get('since')
      if (wantsTree) {
        if (url.searchParams.get('tree') === FOLDER_SHAPE) folderClients.add(res)
        if (wantsTreeFetch) treeFetchClients.add(res)
      }

      let visibleKeys
      function historyFrame(entry) {
        let data = entry.data
        if (entry.visibleLane) {
          visibleKeys ??= new Set(visibleLaneAgents().map(({ key }) => key))
          if (!visibleKeys.has(entry.visibleLane)) {
            const frame = JSON.parse(data)
            frame.payload.agent.visible = false
            data = JSON.stringify(frame)
          }
        }
        return sseFrame(entry, data)
      }
      const seq = readEventCursor(lastEventId, treeStart) ?? 0
      const expiredTree = wantsTreeFetch && lastTree &&
        history.find((entry) => entry.seq > seq)?.treeVersion < oldestTreeVersion()
      const reset = lastEventId && (expiredTree || eventResetNeeded(history, lastEventId, treeStart, nextId))
      const orderedTrees = wantsTreeFetch && lastTree && !reset && !expiredTree && (lastEventId || sinceText !== null)
      if (reset) sseWriter.write(res, `event: reset\ndata: ${JSON.stringify({ start: treeStart })}\n\n`)
      const replay = []
      let replayBytes = 0
      if (wantsHistory || lastEventId) {
        for (const entry of history) {
          if (!reset && entry.seq <= seq) continue
          const chunk = historyFrame(entry)
          const bytes = wantsTreeFetch ? chunkedBytes(Buffer.byteLength(chunk)) : 0
          replay.push({ version: entry.treeVersion, chunk, bytes })
          replayBytes += bytes
        }
      }
      let since = reset && /^\d+$/.test(sinceText ?? '') ? null : treeSinceVersion(sinceText, treeStart)
      if (!orderedTrees && wantsTreeFetch && lastTree && (sinceText !== null || reset)) {
        writeTree(res, since, treeVersion, replayBytes)
      }
      for (const { version, chunk, bytes } of replay) {
        if (orderedTrees && version !== since) {
          writeTree(res, since, version, replayBytes)
          since = version
        }
        sseWriter.write(res, chunk)
        replayBytes -= bytes
      }
      if (orderedTrees) writeTree(res, since)
      else if (wantsTree && !wantsTreeFetch && lastTree && (sinceText !== null || lastEventId)) {
        writeTree(res, since)
      }

      if (sseWriter.isDropped(res)) return

      clients.add(res)
      if (wantsTree) treeClients.add(res)
      req.on('close', () => {
        clients.delete(res)
        treeClients.delete(res)
        folderClients.delete(res)
        treeFetchClients.delete(res)
      })
      return
    }

    if (await serveStatic(req, res, url)) return

    sendJson(req, res, 404, { error: 'not found' })
  }

  const server = createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      if (res.headersSent) {
        res.end()
        return
      }
      sendJson(req, res, 500, { error: 'The bridge could not answer that.' })
    })
  })

  async function start() {
    if (stopped) throw new Error('The bridge stopped before it started.')
    try {
      moveRemovedLanesToProject({ projectRoot, runsFolder: bridgeRunsFolder })
    } catch (error) {
      console.log(`Could not move the old removed lanes: ${error?.message ?? error}`)
    }
    rememberLaneParsers()
    rememberSessionsParsers()
    sessionsSource?.start()
    seedProjectSessions()
    lanesSource?.start()
    startWatcher()
    await new Promise((resolveStart, rejectStart) => {
      const onClose = () => onError(new Error('The bridge stopped before it started.'))
      const clearListeners = () => {
        server.off('listening', onListen)
        server.off('error', onError)
        server.off('close', onClose)
      }
      const onError = (error) => {
        clearListeners()
        rejectStart(error)
      }
      const onListen = () => {
        clearListeners()
        resolveStart()
      }
      server.once('listening', onListen)
      server.once('error', onError)
      server.once('close', onClose)
      try {
        server.listen(port, '127.0.0.1')
      } catch (error) {
        onError(error)
      }
    })
    if (stopped) throw new Error('The bridge stopped before it started.')
    const address = server.address()
    servingPort = typeof address === 'object' && address ? address.port : port
    projects.recordCurrent()
    return { port: servingPort, url: `http://127.0.0.1:${servingPort}` }
  }

  let stopPromise
  function stop() {
    stopPromise ??= stopBridge()
    return stopPromise
  }

  async function stopBridge() {
    stopped = true
    ownerAuth.stop()
    mcp.stop()
    if (maskTimer) {
      clearTimeout(maskTimer)
      maskTimer = null
    }
    clearTimeout(delegationTimer)
    runs.stopAll()
    orchestrators?.close()
    networkApi.stop()
    lanesSource?.stop()
    sessionsSource?.stop()
    clearInterval(heartbeatTimer)
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    clearQuietRead()
    clearTreeRetry()
    clearGitRecheck()
    quietFullDue = false
    if (watcher) {
      try {
        watcher.close()
      } catch {}
      watcher = null
    }
    closeGitWatchers()
    for (const client of clients) {
      try {
        client.end()
      } catch {}
    }
    clients.clear()
    await new Promise((resolveStop, rejectStop) => {
      const drain = setTimeout(() => server.closeAllConnections(), SOCKET_DRAIN_MS)
      server.close((error) => {
        clearTimeout(drain)
        if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') rejectStop(error)
        else resolveStop()
      })
    })
  }

  return { server, start, stop, resolveOwner: ownerAuth.resolveOwner, orchestrators: () => orchestrators }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href

function bridgeError(action, error) {
  const message = String(error?.message ?? error).split(/\r?\n/, 1)[0]
  console.error(`The bridge could not ${action}: ${maskProfilePaths(maskKeys(message).text)}`)
}

async function runBridge() {
  const bridge = createBridge()
  try {
    const { url } = await bridge.start()
    console.log(`bridge listening on ${url}`)
  } catch (error) {
    await bridge.stop().catch((stopError) => bridgeError('stop', stopError))
    throw error
  }
  let shuttingDown = false
  const shutdown = () => {
    if (shuttingDown) return
    shuttingDown = true
    bridge.stop().then(
      () => process.exit(0),
      (error) => {
        bridgeError('stop', error)
        process.exit(1)
      },
    )
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (isMain) {
  runBridge().catch((error) => {
    bridgeError('start', error)
    process.exit(1)
  })
}
