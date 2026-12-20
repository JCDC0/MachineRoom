import { execFileSync } from 'node:child_process'
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, realpathSync, rmSync, renameSync, statSync, watch, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'
import { isHolderAlive } from '../scripts/lane-lock.mjs'
import { parseQueueArgs } from '../src/briefs/queue.js'
import { agentsFile, createRunLineReader, failureText } from '../src/briefs/recording.js'
import { laneLockBridgeStartedAt, laneLockLog, laneLockPids, laneLockStartedAt, parseRunArgs, worktreeFor } from '../src/briefs/run.js'
import { HARNESSES } from '../src/harnesses/index.js'
import { codexThreadId, findCodexRollout, readCodexQuota } from './codex-rollout.js'
import { readEndpoints } from './endpoints.js'
import { resolveContextWindow } from './model-list.js'
import { claudeContextWindow } from '../src/harnesses/claude.js'
import { contextTokensFromLog } from './orchestrator.js'
import { activeLanesFileFor, readActiveLanesChoice, ROOM_LANE_LINGER_MS, roomLaneVisible } from './active-lanes.js'
import { readAllLanes } from './agents-config.js'
import { isRunnerCommand, listProcesses } from './processTree.js'
import { gitEnv, gitPath } from './programPath.js'

export { readAllLanes }

const DEFAULT_QUIET_MS = 10 * 60 * 1000
const DEFAULT_POLL_MS = 200
const DEFAULT_PRIME_MS = 60 * 1000
const DEFAULT_SCAN_MS = 2000
const DEFAULT_FULL_LIST_MS = 60 * 1000
const DEFAULT_LAGGING_DROP_MS = 60 * 60 * 1000
const META_GRACE_MS = 10 * 1000
const LANE_START_WINDOW_MS = 60 * 1000
const CHECKOUT_MISS_RETRY_MS = 60 * 1000
const LOCK_CHECK_MS = 30 * 1000
const READ_CHUNK = 64 * 1024
const MAX_PARTIAL = 8 * 1024 * 1024
const QUIET_KEPT = 50
const LANE_KEY = /^[A-Za-z0-9_-]{1,40}$/
const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..')

export function lanesFolder(env = process.env) {
  const given = env.MACHINEROOM_LANES_DIR
  return given ? resolve(given) : join(REPO_ROOT, 'config')
}

function tempFolder(env) {
  return env.TEMP || tmpdir()
}

function defaultRunsFolder(env, platform) {
  const local = typeof env.LOCALAPPDATA === 'string' ? env.LOCALAPPDATA.trim() : ''
  if (platform === 'win32' && local) return join(resolve(local), 'MachineRoom', 'runs')
  if (platform !== 'win32') {
    const state = typeof env.XDG_STATE_HOME === 'string' ? env.XDG_STATE_HOME.trim() : ''
    if (state) return join(resolve(state), 'machineroom', 'runs')
    const home = typeof env.HOME === 'string' ? env.HOME.trim() : ''
    if (home) return join(resolve(home), '.local', 'state', 'machineroom', 'runs')
  }
  return join(tempFolder(env), 'machineroom-runs')
}

function oldRunsLabel() {
  return '%TEMP%\\machineroom-runs'
}

function newRunsLabel(env, platform) {
  if (platform === 'win32') return '%LOCALAPPDATA%\\MachineRoom\\runs'
  const state = typeof env.XDG_STATE_HOME === 'string' ? env.XDG_STATE_HOME.trim() : ''
  if (state) return '$XDG_STATE_HOME/machineroom/runs'
  return '~/.local/state/machineroom/runs'
}

export function migrateRunsFolder(env = process.env, platform = process.platform, print = console.log) {
  if (env.MACHINEROOM_RUNS) return null
  const folder = defaultRunsFolder(env, platform)
  const old = join(tempFolder(env), 'machineroom-runs')
  if (resolve(folder) === resolve(old) || existsSync(folder) || !existsSync(old)) return null
  const staging = `${folder}.moving-${process.pid}`
  try {
    mkdirSync(dirname(folder), { recursive: true })
    rmSync(staging, { recursive: true, force: true })
    cpSync(old, staging, { recursive: true })
    if (existsSync(folder)) {
      rmSync(staging, { recursive: true, force: true })
      return null
    }
    renameSync(staging, folder)
  } catch {
    try {
      rmSync(staging, { recursive: true, force: true })
    } catch {}
    return null
  }
  print(`Moved the runs folder from ${oldRunsLabel()} to ${newRunsLabel(env, platform)}.`)
  return { from: old, to: folder }
}

export function runsFolder(env = process.env, platform = process.platform) {
  const given = env.MACHINEROOM_RUNS
  if (given) return resolve(given)
  const folder = defaultRunsFolder(env, platform)
  migrateRunsFolder(env, platform)
  return folder
}

export function readLanes(folder = lanesFolder()) {
  try {
    return JSON.parse(readFileSync(join(folder, 'lanes.json'), 'utf8'))
  } catch {
    return {}
  }
}

export function laneAgents(lanes) {
  const agents = []
  for (const [lane, entry] of Object.entries(lanes ?? {})) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    if (entry.retired === true) continue
    if (!entry.cli || typeof entry.cli !== 'object') continue
    try {
      const file = agentsFile(lane, lanes)
      const agent = file.agents[0]
      if (agent) {
        const harness = entry.cli.harness
        const model = entry.cli.model
        const effort = entry.cli.effort ?? entry.effort
        agents.push({
          ...agent,
          key: lane,
          role: null,
          harness: typeof harness === 'string' && harness ? harness : agent.parser,
          model: typeof model === 'string' && model ? model : null,
          ...(typeof effort === 'string' && effort ? { effort } : {}),
          mode: entry.cli.mode,
        })
      }
    } catch {}
  }
  return agents
}

function subModel(sub, harness, lanes) {
  const own = typeof sub?.model === 'string' ? sub.model.trim() : ''
  if (own) return own
  for (const entry of [lanes?.orchestrator, ...Object.values(lanes ?? {})]) {
    if (!entry || typeof entry !== 'object' || entry.retired === true) continue
    if (!entry.cli || entry.cli.harness !== harness) continue
    const model = typeof entry.cli.model === 'string' ? entry.cli.model.trim() : ''
    if (model) return model
  }
  return null
}

export function subOrchestratorAgent(sub, lanes = {}) {
  const id = typeof sub?.id === 'string' ? sub.id.trim() : ''
  if (!id) return null
  const key = `sub-${id}`
  const name = typeof sub?.name === 'string' && sub.name.trim() ? sub.name.trim() : id
  const harness = typeof sub?.harness === 'string' && sub.harness.trim() ? sub.harness.trim() : 'claude'
  const model = subModel(sub, harness, lanes)
  try {
    const agent = agentsFile(key, { [key]: { name, cli: { harness } } }).agents[0]
    if (agent) return { ...agent, key, role: null, harness, model, subOrchestrator: true }
  } catch {}
  return { id: `agent-${key}`, key, name, adapterType: null, parser: harness, role: null, harness, model, subOrchestrator: true }
}

function pathKey(path) {
  try {
    const resolved = resolve(String(path ?? ''))
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  } catch {
    return ''
  }
}

function projectKey(path) {
  try {
    return pathKey(realpathSync.native(path))
  } catch {
    return pathKey(path)
  }
}

export function mainCheckoutOf(folder) {
  try {
    const common = execFileSync(gitPath(), ['rev-parse', '--git-common-dir'], {
      cwd: folder,
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: gitEnv(),
    }).trim()
    if (!common) return ''
    return dirname(resolve(folder, common))
  } catch (error) {
    return error?.code === 'ETIMEDOUT' || error?.signal ? null : false
  }
}

function onceList(list) {
  let loaded = false
  let cached = null
  return (options) => {
    if (!loaded) {
      loaded = true
      cached = list(options)
    }
    return cached
  }
}

function checkLaneLock(folder, lane, options) {
  if (!folder || !lane) return false
  const path = join(folder, `${lane}.lock`)
  let text = ''
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return false
  }
  const holder = laneLockPids(text)
  return isHolderAlive(holder.pid, path, options) || isHolderAlive(holder.child, path, options)
}

export function laneLockAlive(folder, lane, { platform = process.platform, list = listProcesses, stat = statSync } = {}) {
  return checkLaneLock(folder, lane, { platform, list: onceList(list), stat })
}

export function createLaneLockCheck({ platform = process.platform, list = listProcesses, stat = statSync } = {}) {
  const options = { platform, list: onceList(list), stat }
  return (folder, lane) => checkLaneLock(folder, lane, options)
}

export function createRecordsCache(file, folder = dirname(file)) {
  let size = -1
  let mtimeMs = -1
  let tail = ''
  let decoder = new StringDecoder('utf8')
  let records = new Map()
  let reads = 0

  function restart() {
    records = new Map()
    tail = ''
    decoder = new StringDecoder('utf8')
  }

  function apply(text) {
    const parts = (tail + text).split(/\r?\n/)
    tail = parts.pop() ?? ''
    for (const line of parts) {
      if (!line.trim()) continue
      let record
      try {
        record = JSON.parse(line)
      } catch {
        continue
      }
      if (record && typeof record.log === 'string') {
        const fullLog = isAbsolute(record.log) ? record.log : resolve(folder, record.log)
        records.set(pathKey(fullLog), record)
      }
    }
  }

  function read() {
    let stat
    try {
      stat = statSync(file)
    } catch {
      restart()
      size = -1
      mtimeMs = -1
      return records
    }
    if (stat.size === size && stat.mtimeMs === mtimeMs) return records
    reads += 1
    if (size < 0 || stat.size <= size) {
      restart()
      let full
      try {
        full = openSync(file, 'r')
      } catch {
        return records
      }
      try {
        const buffer = Buffer.alloc(stat.size)
        const got = readSync(full, buffer, 0, stat.size, 0)
        apply(decoder.write(buffer.subarray(0, got)))
        stat = { size: got, mtimeMs: stat.mtimeMs }
      } catch {
        return records
      } finally {
        closeSync(full)
      }
      size = stat.size
      mtimeMs = stat.mtimeMs
      return records
    }
    let fd
    try {
      fd = openSync(file, 'r')
    } catch {
      return records
    }
    let got = 0
    try {
      const length = stat.size - size
      const buffer = Buffer.alloc(length)
      got = readSync(fd, buffer, 0, length, size)
      apply(decoder.write(buffer.subarray(0, got)))
    } catch {
      return records
    } finally {
      closeSync(fd)
    }
    size += got
    mtimeMs = stat.mtimeMs
    return records
  }

  return {
    read,
    get reads() {
      return reads
    },
  }
}

function startedByOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const harness = typeof value.harness === 'string' ? value.harness.trim() : ''
  const session = typeof value.session === 'string' ? value.session.trim() : ''
  return harness && session ? { harness, session } : null
}

const RUN_LANE_SCRIPT = /(?:^|[\\/])run-lane\.mjs$/
const RUN_LANE_READ_FLAGS = new Set(['--list', '--stats', '--outcomes', '--stop', '--dry-run', '--help', '-h'])
const SHELL_DIRECTORY_COMMANDS = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl'])

function shellRunOptions(args) {
  const queue = args.some((arg) => arg === '--queue' || arg.startsWith('--queue='))
  const filtered = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    const [flag] = arg.split('=', 1)
    if (flag === '--allowed-lanes' || flag === '--started-by' || (queue && (flag === '--mode' || flag === '--started-at'))) {
      if (arg === flag) index += 1
      continue
    }
    if ((index === 0 && arg === '--') || (queue && arg === '--worktree')) continue
    if (RUN_LANE_READ_FLAGS.has(arg)) return null
    filtered.push(arg)
  }
  try {
    if (!queue) return parseRunArgs(filtered)
    return { ...parseQueueArgs(filtered), worktree: args.includes('--worktree') }
  } catch {
    return null
  }
}

function shellDirectory(args, cwd) {
  const offset = /^(?:--|\/d|-path|-literalpath)$/i.test(args[0] ?? '') ? 1 : 0
  if (args.length !== offset + 1) return null
  const token = args[offset]
  const quoted = /^(["'])(.*)\1$/.exec(token)
  const folder = quoted?.[2] ?? token
  if (!folder || /["'%!]/.test(folder)) return null
  if (quoted?.[1] !== "'" && /[$`]/.test(folder)) return null
  if (!quoted && /[~*?[\]{}()<>^]|\\\s/.test(folder)) return null
  if (/^(?:-|\+\d+$)/.test(folder)) return null
  if (/^[^/\\]+:/.test(folder) && !/^[a-z]:[\\/]/i.test(folder)) return null
  if (cwd) return resolve(cwd, folder)
  return isAbsolute(folder) && !(process.platform === 'win32' && /^[\\/][^\\/]/.test(folder)) ? resolve(folder) : null
}

export function laneCommandsFromShell(command, cwd) {
  if (typeof command !== 'string') return []
  const launches = []
  const parts = command.match(/(?:[^"'&|;\r\n]|"(?:\\.|[^"\\])*"|'[^']*')+|\|\|?|&&?|;|[\r\n]+/g) ?? []
  let directory = cwd
  let changedDirectory = false
  let afterChange = false
  let before = null
  let prior = null
  for (const part of parts) {
    if (/^(?:\|\|?|&&?|;|[\r\n]+)$/.test(part)) {
      if ((part === '|' || part === '||') && changedDirectory) directory = null
      if (afterChange && (part === ';' || /^[\r\n]/.test(part))) prior = before
      else if (afterChange && part !== '&&') directory = null
      afterChange = false
      continue
    }
    const tokens = part.match(/(?:[^\s"']|"(?:\\.|[^"\\])*"|'[^']*')+/g) ?? []
    const program = tokens[0]?.toLowerCase()
    if (SHELL_DIRECTORY_COMMANDS.has(program) || program === 'popd' || program === 'pop-location') {
      before = directory
      prior = null
      directory = SHELL_DIRECTORY_COMMANDS.has(program) ? shellDirectory(tokens.slice(1), directory) : null
      changedDirectory = true
      afterChange = true
      continue
    }
    if (!directory) continue
    const words = tokens.map((word) => word.replace(/(^|=)(["'])(.*)\2$/, '$1$3'))
    let script = -1
    if (/(?:^|[\\/])npm(?:\.cmd|\.exe)?$/.test(words[0]) && words[1] === 'run' && words[2] === 'run-lane') script = 2
    else if (RUN_LANE_SCRIPT.test(words[0])) script = 0
    else if (isRunnerCommand(part)) script = words.findIndex((word) => RUN_LANE_SCRIPT.test(word))
    if (script === -1) continue
    const launch = shellRunOptions(words.slice(script + 1))
    if (!launch?.lane || !LANE_KEY.test(launch.lane)) continue
    const seenTargets = new Set()
    for (const base of [directory, prior]) {
      if (!base) continue
      const project = resolve(base, launch.project ?? '')
      const target = launch.worktree ? worktreeFor(project, launch.lane) : project
      if (target && !seenTargets.has(target)) {
        seenTargets.add(target)
        launches.push({ lane: launch.lane, briefs: launch.briefs, project: target })
      }
    }
  }
  return launches
}

function metaFor(logPath) {
  try {
    const meta = JSON.parse(readFileSync(String(logPath).replace(/\.log$/i, '.meta.json'), 'utf8'))
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null
    const project = typeof meta.project === 'string' ? meta.project.trim() : ''
    const startedBy = startedByOf(meta.startedBy)
    const briefs = Array.isArray(meta.briefs) && meta.briefs.every((id) => typeof id === 'string') ? meta.briefs : null
    if (!project && !startedBy && !briefs) return null
    return { ...meta, project, briefs, ...(startedBy ? { startedBy } : {}) }
  } catch {
    return null
  }
}

function iso(ms) {
  const value = Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? ms : Date.now()
  return new Date(value).toISOString()
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function rewriter(worktree, roomRoot) {
  const from = String(worktree ?? '').replace(/[\\/]+/g, '/').replace(/\/+$/, '')
  const to = String(roomRoot ?? '').replace(/[\\/]+/g, '/').replace(/\/+$/, '')
  if (!from || !to || from.toLowerCase() === to.toLowerCase()) return (line) => line
  const pattern = new RegExp(from.split('/').map(escapeRegExp).join('[\\\\/]+'), 'gi')
  return (line) => line.replace(pattern, to)
}

function laneOf(name, lanes) {
  const keys = Object.keys(lanes ?? {}).sort((a, b) => b.length - a.length)
  return keys.find((key) => name.startsWith(`${key}-`)) ?? null
}

function subOf(name) {
  const match = /^(sub-[a-z0-9-]{1,24})-chat-\d{8}-/.exec(name)
  return match ? match[1] : null
}

export function createLanesSource(options = {}) {
  const folder = resolve(options.folder ?? runsFolder())
  const recordsFile = resolve(options.recordsFile ?? join(folder, 'runs.jsonl'))
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT)
  const roomRoot = options.projectRoot ? resolve(options.projectRoot) : ''
  const readAllLanesFn = typeof options.readAllLanes === 'function' ? options.readAllLanes : readAllLanes
  let lanesCache = null
  let agentsCache = null
  function laneFileStamp(file) {
    try {
      const stat = statSync(file)
      return `${stat.size}:${stat.mtimeMs}`
    } catch {
      return '-'
    }
  }
  function currentLanes() {
    if (typeof options.lanes === 'function') return options.lanes()
    if (options.lanes) return options.lanes
    const stamp = `${laneFileStamp(join(lanesFolder(), 'lanes.json'))}|${laneFileStamp(join(folder, 'agents.json'))}`
    if (lanesCache && lanesCache.stamp === stamp) return lanesCache.lanes
    const lanes = readAllLanesFn({ folder: repoRoot, runsFolder: folder })
    lanesCache = { stamp, lanes }
    return lanes
  }
  const subOrchestrators = typeof options.subOrchestrators === 'function' ? options.subOrchestrators : () => []
  const worktreeRoots = new Set([pathKey(repoRoot)])
  const checkoutOf = options.mainCheckoutOf ?? mainCheckoutOf
  const mainCheckout = checkoutOf(repoRoot)
  if (mainCheckout) worktreeRoots.add(pathKey(mainCheckout))
  const worktreeRunsShown = !roomRoot || worktreeRoots.has(pathKey(roomRoot))
  let roomCheckout = roomRoot ? checkoutOf(roomRoot) : ''
  const sameRepo = new Map()
  const checkoutMisses = new Map()
  const quietMs = Number(options.quietMs ?? DEFAULT_QUIET_MS)
  const pollMs = Number(options.pollMs ?? DEFAULT_POLL_MS)
  const scanMs = Number(options.scanMs ?? DEFAULT_SCAN_MS)
  const fullListMs = Number(options.fullListMs ?? DEFAULT_FULL_LIST_MS)
  const laggingDropMs = Number(options.laggingDropMs ?? DEFAULT_LAGGING_DROP_MS)
  const primeMs = Number(options.primeMs ?? DEFAULT_PRIME_MS)
  const laggingPollMs = Number(options.laggingPollMs ?? 10000)
  const now = options.now ?? Date.now
  const onFrame = options.onFrame ?? (() => {})
  const lingerMs = Number(options.lingerMs ?? ROOM_LANE_LINGER_MS)
  const isHidden = options.isHidden ?? (() => false)
  const onNotice = typeof options.onNotice === 'function' ? options.onNotice : null
  const listFolder = typeof options.listFolder === 'function' ? options.listFolder : (dir) => readdirSync(dir, { withFileTypes: true })
  const watchFolder = typeof options.watchFolder === 'function' ? options.watchFolder : watch
  const statFile = typeof options.statFile === 'function' ? options.statFile : statSync
  const statFolder = typeof options.statFolder === 'function' ? options.statFolder : statSync
  const lockPlatform = options.platform ?? process.platform
  const listRunningProcesses = typeof options.list === 'function' ? options.list : listProcesses
  const statLock = typeof options.stat === 'function' ? options.stat : statSync
  const active = new Map()
  const ended = new Map()
  const lingerTimers = new Set()
  const quiet = new Map()
  const seen = new Set()
  const waitingMeta = new Map()
  const lagging = new Map()
  const dropped = new Map()
  const pendingChecks = new Set()
  const recordsCache = createRecordsCache(recordsFile)
  const closedLaneStarts = new Map()
  let laneCommands = []
  const claimedCalls = new Map()
  let watcher = null
  let timer = null
  let scanTimer = null
  let lastScanAt = 0
  let lastListAt = 0
  let lastFolderStamp = null
  let hasListed = false
  let scanWanted = false
  let listWanted = false
  let stopped = false
  let ticking = false
  let primed = false

  function emit(frame) {
    try {
      onFrame(frame)
    } catch {}
  }

  function configuredAgents(lanes = currentLanes()) {
    let subs = []
    try {
      subs = subOrchestrators() ?? []
    } catch {
      subs = []
    }
    const list = Array.isArray(subs) ? subs : []
    const key = list.map((sub) => `${sub?.id ?? ''}:${sub?.name ?? ''}:${sub?.harness ?? ''}:${sub?.model ?? ''}`).join('|')
    if (agentsCache && agentsCache.lanes === lanes && agentsCache.key === key) return agentsCache.agents
    const agents = laneAgents(lanes)
    for (const sub of list) {
      const agent = subOrchestratorAgent(sub, lanes)
      if (agent && !agents.some((item) => item.key === agent.key)) agents.push(agent)
    }
    agentsCache = { lanes, key, agents }
    return agents
  }

  function allAgents() {
    const lanes = currentLanes()
    const agents = configuredAgents(lanes)
    const discovered = new Map()
    const at = now()
    for (const [key, run] of ended) {
      if (!run.agent.discovered) continue
      if (at - run.at > lingerMs) ended.delete(key)
      else discovered.set(key, run.agent)
    }
    for (const { agent } of active.values()) {
      if (agent.discovered) discovered.set(agent.key, agent)
    }
    if (discovered.size === 0) return agents
    return [...agents, ...[...discovered.values()].filter((agent) => !Object.hasOwn(lanes, agent.key))]
  }

  function runningLanes() {
    return new Set([...active.values()].map((run) => run.agent.key))
  }

  function agentsNow() {
    const list = allAgents()
    const choiceFile = activeLanesFileFor(roomRoot, folder)
    if (readActiveLanesChoice(choiceFile) === null) {
      const running = runningLanes()
      return list.filter((agent) => agent.discovered || agent.key === 'orchestrator' || String(agent.key ?? '').startsWith('sub-') || running.has(agent.key))
    }
    return list
  }

  function agentFor(name, meta, map) {
    const sub = subOf(name)
    if (sub) return map.get(sub) ?? null
    const lanes = currentLanes()
    if (!meta?.project || meta.lane === undefined) return map.get(laneOf(name, lanes)) ?? null
    const key = meta.lane
    if (typeof key !== 'string' || !LANE_KEY.test(key)) return null
    if (Object.hasOwn(lanes, key)) return map.get(key) ?? null
    if (!roomRoot || key === 'orchestrator' || key.startsWith('sub-') || key.endsWith('-session')) return null
    const harness = HARNESSES.find(({ key: harnessKey }) => meta.harness ? harnessKey === meta.harness : key.startsWith(harnessKey))
    if (!harness) return null
    return {
      id: `agent-${key}`, key, name: key === harness.key ? harness.name : `${harness.name} (${key})`, adapterType: harness.adapterType,
      parser: harness.key, role: null, harness: harness.key,
      model: typeof meta.model === 'string' && meta.model ? meta.model : null,
      ...(typeof meta.reasoning === 'string' && meta.reasoning ? { effort: meta.reasoning } : {}),
      discovered: true,
    }
  }

  function inRoomRepo(project) {
    if (!roomCheckout && roomRoot) roomCheckout = checkoutOf(roomRoot)
    if (!roomCheckout) return null
    const key = pathKey(project)
    if (!sameRepo.has(key)) {
      if (now() - (checkoutMisses.get(key) ?? -Infinity) < CHECKOUT_MISS_RETRY_MS) return null
      const checkout = checkoutOf(project)
      if (checkout === false) {
        checkoutMisses.delete(key)
        return false
      }
      if (!checkout) {
        checkoutMisses.set(key, now())
        return null
      }
      checkoutMisses.delete(key)
      if (sameRepo.size >= 1024) sameRepo.delete(sameRepo.keys().next().value)
      sameRepo.set(key, pathKey(checkout) === pathKey(roomCheckout))
    }
    return sameRepo.get(key)
  }

  function runLockText(key, log) {
    let text = ''
    if (key) {
      try {
        text = readFileSync(join(folder, `${key}.lock`), 'utf8')
      } catch {
        text = ''
      }
    }
    return laneLockLog(text) === log ? text : ''
  }

  function laneSlot(lane, project) {
    return JSON.stringify([lane, projectKey(project || roomRoot || repoRoot)])
  }

  function commandPrecedesRun(command, run) {
    return command.slot === run.slot && command.at <= run.startedAt
  }

  function commandMatchesRun(command, run) {
    if (run.startedAt - command.at > LANE_START_WINDOW_MS) return false
    if (command.briefs.length === 0) return Boolean(run.project) && !run.briefs?.length
    return command.briefs.length === run.briefs?.length && command.briefs.every((id, index) => id === run.briefs[index])
  }

  function expireLaneCommands(at) {
    laneCommands = laneCommands.filter((command) => at - command.verifiedAt <= LANE_START_WINDOW_MS)
    for (const [call, claimedAt] of claimedCalls) if (at - claimedAt > LANE_START_WINDOW_MS) claimedCalls.delete(call)
  }

  function claimCall(call, at) {
    if (!call) return
    claimedCalls.set(call, at)
    laneCommands = laneCommands.filter((command) => command.call !== call)
  }

  function takeLaneStarter(run) {
    const at = now()
    expireLaneCommands(at)
    let best = null
    const calls = new Set()
    laneCommands = laneCommands.filter((command) => {
      if (!commandPrecedesRun(command, run)) return true
      if (commandMatchesRun(command, run)) {
        if (command.call) calls.add(command.call)
        if (!run.startedBy && (!best || command.at >= best.at)) best = command
      }
      return false
    })
    for (const call of calls) claimCall(call, at)
    return best ? { harness: best.harness, session: best.session } : null
  }

  function rememberLaneCommand(entry) {
    if (stopped || !Number.isFinite(entry.at)) return
    const at = now()
    expireLaneCommands(at)
    if (entry.call && claimedCalls.has(entry.call)) return
    const command = {
      ...entry, verifiedAt: at, slot: laneSlot(entry.lane, entry.project),
      briefs: (entry.briefs ?? []).map((id) => id.toUpperCase()),
    }
    let match = null
    let busy = false
    for (const run of [...active.values(), ...quiet.values()]) {
      if (commandPrecedesRun(command, run)) {
        if (!match || run.startedAt < match.startedAt) match = run
      } else if (active.has(run.key) && run.slot === command.slot) {
        busy = true
      }
    }
    const closedStart = closedLaneStarts.get(command.slot)
    if (closedStart >= command.at && (!match || closedStart <= match.startedAt)) return
    if (!match) {
      if (!busy) laneCommands.push(command)
    } else if (commandMatchesRun(command, match)) {
      claimCall(command.call, at)
      if (match.startedBy) return
      const { harness, session } = command
      match.startedBy = match.base.startedBy = { harness, session }
      emit({
        type: 'heartbeat.run.starter',
        companyId: match.companyId,
        createdAt: iso(at),
        payload: { ...match.base },
      })
      saveStarter(match.path, match.startedBy)
    }
  }

  function saveStarter(logPath, startedBy) {
    const path = String(logPath).replace(/\.log$/i, '.meta.json')
    const temp = `${path}.${process.pid}.${now()}.tmp`
    try {
      const meta = JSON.parse(readFileSync(path, 'utf8'))
      if (!meta || typeof meta !== 'object' || Array.isArray(meta) || meta.startedBy) return
      writeFileSync(temp, `${JSON.stringify({ ...meta, startedBy })}\n`)
      renameSync(temp, path)
    } catch {
      try {
        rmSync(temp, { force: true })
      } catch {}
    }
  }

  function describeRun(run) {
    const runningOrRecent = !Number.isFinite(run.recordedEnd) || now() - run.recordedEnd <= lingerMs
    return { ...run.agent, visible: roomLaneVisible(run.agent.key, isHidden, runningOrRecent) }
  }

  function emitRunning(run, at) {
    emit({
      type: 'heartbeat.run.status',
      companyId: run.companyId,
      createdAt: iso(at),
      payload: { ...run.base, agent: describeRun(run), status: 'running', error: null, errorCode: null, startedAt: iso(run.startedAt), finishedAt: null },
    })
  }

  function beginRun(name, path, agent, { keepPaths, project, briefs, startedBy, record, harness, meta }) {
    const recordedStart = Date.parse(record?.startedAt)
    const recordedEnd = Date.parse(record?.finishedAt)
    const current = now()
    const lock = Number.isFinite(recordedStart) ? '' : runLockText(agent.key, basename(path))
    const retryStart = meta?.bridgeStartedAt ? Date.parse(meta.startedAt) : NaN
    let startedAt = recordedStart
    if (!Number.isFinite(startedAt)) {
      const locked = Date.parse(laneLockStartedAt(lock))
      const attemptStart = Number.isFinite(retryStart) ? retryStart : locked
      const latestStart = Number.isFinite(recordedEnd) ? Math.min(recordedEnd, current) : current
      startedAt = Number.isFinite(attemptStart) && attemptStart <= latestStart ? attemptStart : latestStart
    }
    const run = {
      name,
      path,
      key: pathKey(path),
      agent,
      parser: HARNESSES.some(({ key }) => key === harness) ? harness : agent.parser,
      project,
      slot: laneSlot(agent.key, project),
      briefs: briefs?.map((id) => id.toUpperCase()),
      startedBy,
      trackStart: !record || Number.isFinite(recordedStart),
      base: {
        runId: `run-${name}`, agentId: agent.id, issueId: `issue-${name}`,
      },
      companyId: `company-${name}`,
      seq: 0,
      offset: 0,
      buffer: '',
      decoder: new StringDecoder('utf8'),
      skipLine: false,
      feed: null,
      rewrite: keepPaths ? (line) => line : rewriter(project || currentLanes()[agent.key]?.worktree, roomRoot),
      readLines: 0,
      threadId: '',
      contextWindow: null,
      contextTokens: null,
      contextAssistant: false,
      contextResultIterations: false,
      reportedModel: '',
      contextCheckAt: 0,
      contextSignature: '',
      plainLines: [],
      startedAt,
      bridgeStartedAt: laneLockBridgeStartedAt(lock) || (Number.isFinite(Date.parse(meta?.bridgeStartedAt)) ? meta.bridgeStartedAt : ''),
      lastGrowth: startedAt,
      recordedEnd,
      describeNextLog: false,
    }
    run.feed = createRunLineReader(run.parser)
    if (!record) options.readLaneCommands?.()
    if (run.trackStart) {
      const starter = takeLaneStarter(run)
      if (!record) run.startedBy ??= starter
    }
    if (run.startedBy) run.base.startedBy = run.startedBy
    run.base.parser = run.parser
    active.set(run.key, run)
    emit({ type: 'heartbeat.run.queued', companyId: run.companyId, createdAt: iso(startedAt), payload: { ...run.base, agent: describeRun(run) } })
    emitRunning(run, startedAt)
    if (record) finishRecord(run, record)
    else readNew(run)
  }

  function runsFolderStamp() {
    try {
      const stat = statFolder(folder, { bigint: true })
      return String(stat.mtimeNs ?? stat.mtimeMs)
    } catch {
      return null
    }
  }

  function adoptLog(name, path, getAgentMap, getRecords) {
    const key = pathKey(path)
    if (seen.has(key)) return
    const meta = metaFor(path)
    const metaProject = meta?.project ?? ''
    const ownProject = metaProject !== '' && pathKey(metaProject) === pathKey(roomRoot)
    if (metaProject !== '' && !ownProject) {
      const matches = inRoomRepo(metaProject)
      if (matches === null) {
        waitingMeta.set(key, { name, path })
        return
      }
      if (!matches) {
        waitingMeta.delete(key)
        seen.add(key)
        return
      }
    }
    const agent = agentFor(name, meta, getAgentMap())
    if (metaProject === '' && (!agent || !worktreeRunsShown)) {
      if (meta === null) {
        const current = now()
        const existing = waitingMeta.get(key)
        let firstSeen = existing?.firstSeen
        if (firstSeen === undefined) {
          let mtimeMs = NaN
          try {
            mtimeMs = statFile(path).mtimeMs
          } catch {
            waitingMeta.delete(key)
            return
          }
          if (Number.isFinite(mtimeMs)) firstSeen = Math.min(mtimeMs, current)
        }
        if (Number.isFinite(firstSeen) && current - firstSeen <= META_GRACE_MS) {
          if (!existing) waitingMeta.set(key, { name, path, firstSeen })
          return
        }
      }
      waitingMeta.delete(key)
      seen.add(key)
      return
    }
    waitingMeta.delete(key)
    seen.add(key)
    if (agent) {
      beginRun(name.slice(0, -4), path, agent, {
        keepPaths: ownProject,
        project: metaProject,
        briefs: meta?.briefs,
        startedBy: meta?.startedBy ?? null,
        record: getRecords().get(key),
        harness: meta?.harness,
        meta,
      })
    }
  }

  function scan() {
    const current = now()
    const stamp = runsFolderStamp()
    let records = null
    const getRecords = () => (records ??= recordsCache.read())
    if (hasListed && !listWanted && stamp !== null && stamp === lastFolderStamp && current - lastListAt < fullListMs) {
      if (waitingMeta.size > 0) {
        let agentMap = null
        const getAgentMap = () => (agentMap ??= new Map(configuredAgents().map((agent) => [agent.key, agent])))
        for (const info of [...waitingMeta.values()]) {
          adoptLog(info.name, info.path, getAgentMap, getRecords)
        }
      }
      return
    }
    let entries
    try {
      entries = listFolder(folder)
    } catch {
      return
    }
    listWanted = false
    lastFolderStamp = stamp
    lastListAt = current
    hasListed = true
    const present = new Set()
    let agentMap = null
    const getAgentMap = () => (agentMap ??= new Map(configuredAgents().map((agent) => [agent.key, agent])))
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.log')) continue
      const path = join(folder, entry.name)
      const key = pathKey(path)
      present.add(key)
      if (lagging.has(key)) continue
      if (dropped.has(key)) {
        const info = dropped.get(key)
        let size
        try {
          size = statFile(path).size
        } catch {
          dropped.delete(key)
          continue
        }
        if (size <= info.size) continue
        dropped.delete(key)
      } else {
        if (seen.has(key)) continue
        if (!primed) {
          try {
            const stat = statSync(path)
            if (current - stat.mtimeMs > primeMs) {
              if (current - stat.mtimeMs >= laggingDropMs && getRecords().has(key)) {
                dropped.set(key, { size: stat.size })
              } else {
                lagging.set(key, {
                  name: entry.name,
                  path,
                  size: stat.size,
                  lastGrowth: stat.mtimeMs,
                  checkedAt: current,
                })
              }
              continue
            }
          } catch {
            continue
          }
        }
      }
      adoptLog(entry.name, path, getAgentMap, getRecords)
    }
    for (const key of dropped.keys()) {
      if (!present.has(key)) dropped.delete(key)
    }
    for (const key of lagging.keys()) {
      if (!present.has(key)) lagging.delete(key)
    }
    for (const key of waitingMeta.keys()) {
      if (!present.has(key)) waitingMeta.delete(key)
    }
  }

  function checkLagging() {
    if (lagging.size === 0) return
    const current = now()
    let agentMap = null
    const getAgentMap = () => (agentMap ??= new Map(configuredAgents().map((agent) => [agent.key, agent])))
    let records = null
    const getRecords = () => (records ??= recordsCache.read())
    for (const [key, info] of [...lagging.entries()]) {
      const isNamed = pendingChecks.has(key)
      const isTime = current - info.checkedAt >= laggingPollMs
      if (!isNamed && !isTime) continue
      pendingChecks.delete(key)
      info.checkedAt = current
      let size
      try {
        size = statFile(info.path).size
      } catch {
        lagging.delete(key)
        continue
      }
      if (size > info.size) {
        lagging.delete(key)
        adoptLog(info.name, info.path, getAgentMap, getRecords)
        continue
      }
      if (current - info.lastGrowth >= laggingDropMs && getRecords().has(key)) {
        lagging.delete(key)
        dropped.set(key, { size })
      }
    }
  }

  function reset(run) {
    run.offset = 0
    run.buffer = ''
    run.skipLine = false
    run.decoder = new StringDecoder('utf8')
    run.feed = createRunLineReader(run.parser)
    run.readLines = 0
    run.plainLines = []
  }

  function readNew(run, at = null) {
    let size
    try {
      size = statSync(run.path).size
    } catch {
      return
    }
    if (size < run.offset) reset(run)
    if (size === run.offset) return
    let fd
    try {
      fd = openSync(run.path, 'r')
    } catch {
      return
    }
    try {
      const buffer = Buffer.alloc(READ_CHUNK)
      while (run.offset < size) {
        const wanted = Math.min(READ_CHUNK, size - run.offset)
        const read = readSync(fd, buffer, 0, wanted, run.offset)
        if (read <= 0) break
        run.offset += read
        run.buffer += run.decoder.write(buffer.subarray(0, read))
        if (run.buffer.length > MAX_PARTIAL) emitLines(run, false, at)
      }
    } finally {
      closeSync(fd)
    }
    run.lastGrowth = now()
    emitLines(run, false, at)
  }

  function emitLines(run, final, recordedAt) {
    if (run.skipLine) {
      const cut = run.buffer.indexOf('\n')
      if (cut === -1) {
        run.buffer = ''
        return
      }
      run.buffer = run.buffer.slice(cut + 1)
      run.skipLine = false
    }
    const parts = run.buffer.split(/\r?\n/)
    run.buffer = final ? '' : parts.pop() ?? ''
    for (const line of parts) {
      if (!line.trim()) continue
      const cli = run.agent.discovered ? run.agent : currentLanes()[run.agent.key]?.cli ?? {}
      if (cli.harness === 'codex') run.threadId ||= codexThreadId(line)
      let item
      try { item = JSON.parse(line) } catch { item = null }
      if (cli.harness === 'claude') {
        if (!item?.parent_tool_use_id && ((item?.type === 'system' && item.subtype === 'init') || item?.type === 'assistant')) {
          run.reportedModel = item.message?.model || item.model || run.reportedModel
        }
        run.contextWindow = claudeContextWindow(line, run.reportedModel || cli.model) ?? run.contextWindow
      }
      const tokens = contextTokensFromLog(cli.harness, line)
      const iterations = item?.type === 'result' && Array.isArray(item.usage?.iterations)
        ? contextTokensFromLog(cli.harness, JSON.stringify({ type: 'result', usage: { iterations: item.usage.iterations } }))
        : null
      if (tokens !== null && (cli.harness === 'opencode' || item?.type !== 'result' || (!run.contextAssistant && (!run.contextResultIterations || iterations !== null)))) {
        run.contextTokens = tokens
        if (item?.type === 'assistant') run.contextAssistant = true
        if (iterations !== null) run.contextResultIterations = true
      }
      const entry = run.feed(run.rewrite(line))
      if (!entry || entry.read !== true) {
        // A plain line can be megabytes long, and only its start helps the error text.
        run.plainLines.push(line.slice(0, 500))
        if (run.plainLines.length > 20) run.plainLines.shift()
        continue
      }
      run.readLines += 1
      run.seq += 1
      const receivedAt = recordedAt ?? now()
      const at = Number.isFinite(entry.at) ? entry.at : receivedAt
      const agent = run.describeNextLog ? describeRun(run) : null
      run.describeNextLog = false
      emit({
        type: 'heartbeat.run.log',
        companyId: run.companyId,
        createdAt: iso(receivedAt),
        payload: {
          ...run.base,
          ...(agent ? { agent } : {}),
          ts: iso(at),
          seq: run.seq,
          stream: 'stdout',
          chunk: entry.chunk,
          truncated: false,
        },
      })
    }
    if (run.buffer.length > MAX_PARTIAL) {
      run.buffer = ''
      run.skipLine = true
    }
  }

  function flushRun(run, at) {
    run.buffer += run.decoder.end()
    emitLines(run, true, at)
    run.decoder = new StringDecoder('utf8')
  }

  function finish(run, status, error, { reopen = false, at = now() } = {}) {
    if (!active.has(run.key)) return
    flushRun(run, at)
    active.delete(run.key)
    if (!reopen && run.trackStart && run.startedAt > (closedLaneStarts.get(run.slot) ?? -Infinity)) {
      closedLaneStarts.set(run.slot, run.startedAt)
    }
    if (at >= (ended.get(run.agent.key)?.at ?? -Infinity)) {
      ended.set(run.agent.key, { at, agent: run.agent, startedBy: run.startedBy })
    }
    const lingerLeft = at + lingerMs - now()
    if (onNotice && Number.isFinite(lingerLeft) && lingerLeft > 0) {
      const lingerTimer = setTimeout(() => {
        lingerTimers.delete(lingerTimer)
        if (stopped) return
        try {
          onNotice({ topic: 'agents' })
        } catch {}
      }, lingerLeft + 1000)
      if (typeof lingerTimer?.unref === 'function') lingerTimer.unref()
      lingerTimers.add(lingerTimer)
    }
    if (status === 'failed' && run.readLines === 0 && run.plainLines.length > 0) {
      run.seq += 1
      emit({
        type: 'heartbeat.run.event',
        companyId: run.companyId,
        createdAt: iso(at),
        payload: {
          ...run.base,
          seq: run.seq,
          level: 'error',
          message: run.plainLines.join('\n'),
        },
      })
    }
    emit({
      type: 'heartbeat.run.status',
      companyId: run.companyId,
      createdAt: iso(at),
      payload: {
        ...run.base,
        status,
        error,
        errorCode: null,
        startedAt: iso(run.startedAt),
        finishedAt: iso(at),
      },
    })
    if (reopen) {
      quiet.set(run.key, run)
      while (quiet.size > QUIET_KEPT) quiet.delete(quiet.keys().next().value)
    }
  }

  function reopenRun(run) {
    quiet.delete(run.key)
    active.set(run.key, run)
    run.lastGrowth = now()
    run.describeNextLog = true
    emitRunning(run, run.lastGrowth)
    readNew(run)
  }

  function finishRecord(run, record) {
    const recordedEnd = Date.parse(record.finishedAt)
    const at = Number.isFinite(recordedEnd) ? recordedEnd : now()
    readNew(run, at)
    const ok = record.exitCode === 0 && record.killed !== true
    finish(run, ok ? 'succeeded' : 'failed', ok ? null : failureText(record), { at })
  }

  function scanDue() {
    if (scanWanted) return true
    if (lastScanAt === 0) return true
    return now() - lastScanAt >= scanMs
  }

  function checkQuietRun(run) {
    let size
    try {
      size = statFile(run.path).size
    } catch {
      return
    }
    if (size > run.offset) reopenRun(run)
  }

  function tick() {
    if (stopped || ticking) return
    ticking = true
    try {
      const scanning = scanDue()
      if (scanning) {
        scan()
        lastScanAt = now()
        scanWanted = false
      }
      checkLagging()
      for (const run of [...quiet.values()]) {
        const named = pendingChecks.has(run.key)
        if (!scanning && !named) continue
        pendingChecks.delete(run.key)
        checkQuietRun(run)
      }
      pendingChecks.clear()
      if (active.size === 0) return
      const records = recordsCache.read()
      let checkLock = null
      for (const run of [...active.values()]) {
        const record = records.get(run.key)
        if (record) {
          finishRecord(run, record)
          continue
        }
        readNew(run)
        if (now() - run.lastGrowth >= quietMs && now() - (run.lockCheckAt ?? -Infinity) >= LOCK_CHECK_MS) {
          run.lockCheckAt = now()
          checkLock ??= createLaneLockCheck({ platform: lockPlatform, list: listRunningProcesses, stat: statLock })
          if (checkLock(folder, run.agent.key)) run.lastGrowth = now()
          else finish(run, 'failed', 'no record', { reopen: true })
        }
      }
      if ([...active.values()].some((run) => now() - run.contextCheckAt >= 2000)) {
        for (const item of openRuns()) {
          const run = [...active.values()].find((entry) => entry.name === item.name)
          if (!run || now() - run.contextCheckAt < 2000) continue
          run.contextCheckAt = now()
          const signature = JSON.stringify([item.contextTokens, item.contextWindow])
          if (signature !== run.contextSignature) {
            run.contextSignature = signature
            emit({ type: 'heartbeat.run.context', companyId: run.companyId, createdAt: iso(now()), payload: { ...run.base } })
          }
        }
      }
    } finally {
      ticking = false
    }
  }

  function start() {
    if (stopped) return
    try {
      mkdirSync(folder, { recursive: true })
    } catch {}
    scan()
    primed = true
    lastScanAt = now()
    scanWanted = false
    listWanted = false
    try {
      watcher = watchFolder(folder, (eventType, filename) => {
        scanWanted = true
        if (filename) {
          const file = String(filename)
          const key = pathKey(join(folder, file))
          pendingChecks.add(key)
          if (eventType === 'rename' && file.endsWith('.log') && !seen.has(key) && !lagging.has(key) && !dropped.has(key)) {
            listWanted = true
          } else if (file.endsWith('.meta.json')) {
            const logKey = pathKey(join(folder, file.replace(/\.meta\.json$/i, '.log')))
            if (!seen.has(logKey) && !lagging.has(logKey) && !dropped.has(logKey)) {
              listWanted = true
            }
          }
        } else if (eventType === 'rename') {
          listWanted = true
        }
        tick()
      })
      watcher.on('error', () => {
        try {
          watcher?.close()
        } catch {}
        watcher = null
      })
    } catch {
      watcher = null
    }
    scanTimer = setInterval(() => {
      scanWanted = true
      tick()
    }, scanMs)
    timer = setInterval(tick, pollMs)
  }

  function stop() {
    stopped = true
    laneCommands = []
    closedLaneStarts.clear()
    active.clear()
    ended.clear()
    quiet.clear()
    lagging.clear()
    dropped.clear()
    seen.clear()
    waitingMeta.clear()
    sameRepo.clear()
    checkoutMisses.clear()
    pendingChecks.clear()
    lastFolderStamp = null
    lastListAt = 0
    hasListed = false
    listWanted = false
    for (const lingerTimer of lingerTimers) clearTimeout(lingerTimer)
    lingerTimers.clear()
    if (scanTimer) {
      clearInterval(scanTimer)
      scanTimer = null
    }
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    if (watcher) {
      try {
        watcher.close()
      } catch {}
      watcher = null
    }
  }

  function openRuns() {
    return [...active.values()].map((run) => {
      const cli = run.agent.discovered ? run.agent : currentLanes()[run.agent.key]?.cli ?? {}
      if (cli.harness === 'codex' && run.threadId) run.rolloutFile ||= findCodexRollout({ threadId: run.threadId, env: process.env, startedAt: run.startedAt, now: now() })
      const file = run.rolloutFile || ''
      const reading = file ? readCodexQuota(file) : null
      return {
        name: run.name,
        lane: run.agent.key,
        startedAt: run.bridgeStartedAt || iso(run.startedAt),
        ...(run.bridgeStartedAt ? { attemptStartedAt: iso(run.startedAt) } : {}),
        project: run.project || null,
        ...(run.agent.discovered ? { discovered: true } : {}),
        ...(run.startedBy ? { startedBy: run.startedBy } : {}),
        contextTokens: reading?.contextTokens ?? run.contextTokens,
        contextWindow: resolveContextWindow(cli.model, cli.harness, cli.contextWindow) ?? reading?.contextWindow ?? run.contextWindow ?? resolveContextWindow(cli.model, cli.harness, 0, readEndpoints(folder)),
      }
    })
  }

  function starterFor(lane) {
    let newest = null
    for (const run of active.values()) {
      if (run.agent.key === lane && (!newest || run.startedAt >= newest.startedAt)) newest = run
    }
    if (newest) return newest.startedBy
    const recent = ended.get(lane)
    return recent && now() - recent.at <= lingerMs ? recent.startedBy : null
  }

  return {
    get agents() {
      return agentsNow()
    },
    get allAgents() {
      return allAgents()
    },
    openRuns,
    runningLanes,
    rememberLaneCommand,
    starterFor,
    recentLanes: (windowMs, at = now()) => new Set([...ended].filter(([, run]) => at - run.at <= windowMs).map(([key]) => key)),
    start,
    stop,
    tick,
  }
}
