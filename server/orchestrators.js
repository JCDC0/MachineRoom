import { HARNESS_OFF_PROBLEM, readHarnessSettings } from './harness-settings.js'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { maskKeys } from '../src/briefs/audit.js'
import { defaultMode, legacyMode, modesFor } from '../src/control/modes.js'
import { HARNESSES } from '../src/harnesses/index.js'
import { canChange, outsideScope, readLadder, subPrompt } from '../src/model/hierarchy.js'
import { HARNESS_EFFORTS, harnessUnavailableProblem, isHarnessAvailable, modelAllowed, modelUnavailableProblem } from './agents-config.js'
import { readEndpoints } from './endpoints.js'
import { MODELS } from './models.js'
import { MODEL_ALIASES } from './model-list.js'
import {
  COMPACT_RUNNING_PROBLEM,
  CONFIRM_MESSAGE_PROBLEM,
  CONFIRM_STOP_PROBLEM,
  createOrchestrator,
  APPROVAL_TIMEOUT_MS,
  DEFAULT_AUTOCOMPACT_MODE,
  DEFAULT_COMPACT_RULES,
  DEFAULT_AUTOCOMPACT_PERCENT,
  DEFAULT_AUTOCOMPACT_VALUE,
  EFFORT_PROBLEM,
  MESSAGE_PROBLEM,
  NO_NEW_REPORT,
  NO_REPORT,
  ORCHESTRATOR_KEY,
  ORCHESTRATOR_MESSAGE_LIMIT,
} from './orchestrator.js'
import { gitEnv, gitPath } from './programPath.js'
import { readAllLanes } from './agents-config.js'
import { activeEligibleLaneKeys, eligibleLanes, projectLanesFileFor, readHiddenLanes } from './active-lanes.js'
import { createRecordsCache, runsFolder as sharedRunsFolder } from './lanes-source.js'
import { decodePathPart, familySeatsFor } from './family.js'
import {
  formatAgentsReply,
  formatGrantNotice,
  formatRevokeNotice,
  formatSeatAction,
  formatSeatsReply,
  isUnder,
  levelOf,
  overRingProblem,
  ringSummary,
  seatCheck,
  seatLine,
  seatSummary,
  seatsFileFor,
  setGrant,
} from './seats.js'

function pathKey(path) {
  try {
    const resolved = resolve(String(path ?? ''))
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  } catch {
    return ''
  }
}

export const CONFIRM_LADDER_PROBLEM = 'Confirm the ladder first.'
export const NO_ORCHESTRATOR_PROBLEM = 'There is no orchestrator with that id.'
const LADDER_BY_PROBLEM = 'A ladder change comes from the owner or the orchestrator.'
export const OWNER_LADDER_PROBLEM = 'A request with no Origin cannot change the ladder as the owner.'
export const PAGE_LADDER_PROBLEM = 'A page cannot change the ladder as the orchestrator.'
export const OWNER_MESSAGE_PROBLEM = 'A request with no Origin cannot send a message as the owner.'
export const PAGE_MESSAGE_PROBLEM = 'A page cannot send a message as the orchestrator.'
const ORCHESTRATOR_TARGET_PROBLEM = 'The orchestrator sends a message to a sub orchestrator.'
const MESSAGE_FROM_PROBLEM = 'A message comes from the owner or the orchestrator.'
export const NO_TOKEN_PROBLEM = 'A request with no Origin needs a valid orchestrator token.'
const SECTOR_STOPPING_PROBLEM = 'That sector is stopping.'
const SUB_STOP_TREE_PROBLEM = 'A sub can only stop its own sector.'
export const LANE_ENDED_PROBLEM = 'That lane run has ended or is not known.'
export const LANE_LIMIT_PROBLEM = 'This lane run has sent its 4 messages.'
const LANE_MESSAGE_LIMIT = 4
const LANE_SELF_PROBLEM = 'A lane cannot message itself.'
const PAGE_INBOX_PROBLEM = 'A page cannot read a lane inbox.'
const TOKEN_INBOX_PROBLEM = 'A lane inbox is read with a lane ticket, not an orchestrator token.'
const PAGE_FAILOVER_PROBLEM = 'A page cannot take over a lane ticket.'
const TOKEN_FAILOVER_PROBLEM = 'A lane ticket is taken over with the lane ticket, not an orchestrator token.'
export const LANE_BACKUP_PROBLEM = 'Name the backup lane the run moves to.'
export const LANE_TAKEOVER_PROBLEM = 'A lane can take over only its own backup lane.'
const LANE_INBOX_LIMIT = 20
const LANE_MESSAGE_KEEP_MS = 10 * 60 * 1000

function laneNoRunProblem(key) {
  return `The lane ${key} has no run that can read a message now.`
}
export const MAIN_MESSAGE_PROBLEM = 'A message to a sub needs the main orchestrator\'s token.'
export const OWNER_COMPACT_PROBLEM = 'A request with no Origin cannot compact an orchestrator.'
export const OWNER_AUTOCOMPACT_PROBLEM = 'A request with no Origin cannot set autocompact.'
export const OWNER_MODEL_PROBLEM = 'A request with no Origin cannot set the model.'
export const OWNER_EFFORT_PROBLEM = 'A request with no Origin cannot set effort.'
export const OWNER_SESSION_PROBLEM = 'A request with no Origin cannot change sessions.'
export const OWNER_HARNESS_PROBLEM = 'A request with no Origin cannot set the harness.'
export const OWNER_MODE_PROBLEM = 'A request with no Origin cannot set the mode.'
export const PAGE_APPROVAL_PROBLEM = 'A page cannot ask for an approval.'
export const OWNER_ANSWER_PROBLEM = 'A request with no Origin cannot answer an approval.'
export const APPROVAL_TOOL_PROBLEM = 'Name the tool the approval is for.'
export const CONFIRM_APPROVAL_PROBLEM = 'Confirm the approval answer first.'
export const APPROVAL_ALLOW_PROBLEM = 'Say whether to allow the request.'
export const NO_APPROVAL_PROBLEM = 'There is no approval with that id.'
export const APPROVAL_LIMIT_PROBLEM = '20 approvals are already waiting for the owner.'
export const APPROVAL_INPUT_LIMIT = 2000

export function sameHarnessProblem(harness) {
  return `An orchestrator can add agents only on its own harness (${harness}).`
}

export function runsFolderDefault(env = process.env) {
  return sharedRunsFolder(env)
}

export const SCOPE_UNREAD_PROBLEM = 'The scope could not be read.'

function gitText(folder, args) {
  return String(
    execFileSync(gitPath(), ['-C', folder, '-c', 'core.fsmonitor=false', ...args], {
      env: gitEnv(),
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  )
}

function projectBranch(folder) {
  if (!folder) return ''
  try {
    const name = gitText(folder, ['symbolic-ref', '--short', 'HEAD']).trim()
    return name && name !== 'HEAD' ? name : ''
  } catch {
    return ''
  }
}

function projectPrefix(project) {
  try {
    const top = gitText(project, ['rev-parse', '--show-toplevel']).trim()
    if (!top) return ''
    const start = relative(resolve(top), resolve(project)).replace(/\\/g, '/')
    if (!start || start === '..' || start.startsWith('../') || isAbsolute(start)) return ''
    return `${start}/`
  } catch {
    return ''
  }
}

function newestBase(record, options) {
  const lane = typeof record?.lane === 'string' ? record.lane.trim() : ''
  let newest = record && typeof record === 'object' && !Array.isArray(record) ? record : null
  if (lane !== '') {
    for (const item of Array.isArray(options?.records) ? options.records : []) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      if (typeof item.lane !== 'string' || item.lane.trim() !== lane) continue
      newest = item
    }
  }
  return typeof newest?.base === 'string' ? newest.base.trim() : ''
}

export function branchChanges(record, lanes = {}, options = {}) {
  let folder = typeof record?.project === 'string' && record.project.trim() ? record.project.trim() : ''
  const laneEntry = lanes && typeof lanes === 'object' && typeof record?.lane === 'string' && Object.hasOwn(lanes, record.lane)
    ? lanes[record.lane]
    : null
  if (!folder && laneEntry?.worktree) folder = laneEntry.worktree
  if (!folder) return []
  const project = typeof options?.project === 'string' && options.project.trim() ? options.project.trim() : folder
  const commit = newestBase(record, options)
  const branch = commit ? '' : projectBranch(project)
  if (!commit && !branch) return null
  try {
    const prefix = projectPrefix(project)
    const relativePath = (path) => {
      if (!path) return ''
      return prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path
    }
    const range = commit ? `${commit}..HEAD` : `${branch}...HEAD`
    const committed = gitText(folder, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '--relative', range])
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    const fields = gitText(folder, ['status', '--porcelain', '--untracked-files=all', '-z']).split('\0')
    const uncommitted = []
    for (let index = 0; index < fields.length; index += 1) {
      const field = fields[index]
      if (!field) continue
      const code = field.slice(0, 2)
      uncommitted.push(field.slice(3))
      if (code.includes('R') || code.includes('C')) {
        uncommitted.push(fields[index + 1] ?? '')
        index += 1
      }
    }
    const paths = [...committed, ...uncommitted].map(relativePath).filter(Boolean)
    return [...new Set(paths)]
  } catch {
    return null
  }
}

export function availableHarnesses(lanes = {}, env = process.env, platform = process.platform, endpoints = [], runsFolder = null) {
  const keys = [...new Set([...HARNESSES.map((h) => h.key), ...MODELS.map((m) => m.harness)])]
  const list = []
  for (const key of keys) {
    if (isHarnessAvailable(key, { lanes, env, platform, endpoints, runsFolder })) {
      const descriptor = HARNESSES.find((h) => h.key === key)
      const name = descriptor?.name ?? key
      const models = key === 'machineroom' && endpoints.length > 0
        ? endpoints.flatMap((endpoint) => (endpoint.models ?? []).map((id) => {
            const detail = endpoint.modelDetails?.find((d) => d.id === id)
            const contextWindow = typeof detail?.contextLength === 'number' && detail.contextLength > 0 ? detail.contextLength : undefined
            return {
              id: `${endpoint.name}/${id}`,
              label: `${endpoint.name}/${id}`,
              ...(contextWindow ? { contextWindow } : {}),
            }
          }))
        : MODELS.filter((m) => m.harness === key).map(({ id, label, contextWindow }) => ({
          id,
          label,
          ...(contextWindow ? { contextWindow } : {}),
        }))
      list.push({
        key,
        name,
        harness: key,
        models,
      })
    }
  }
  return list
}

function harnessFor(sub) {
  const h = String(sub?.harness ?? '').trim()
  return h || 'claude'
}

export function createOrchestrators({
  projectRoot = '',
  runsFolder = runsFolderDefault(),
  lanes = {},
  spawn,
  now,
  onNotice,
  promptFile,
  bridgeUrl,
  sendJson,
  readJsonBody,
  changedFiles = branchChanges,
  onMasked,
  onMessage = () => {},
  activeLanes,
  home = '',
  recordsCache,
  approvalTimeoutMs = APPROVAL_TIMEOUT_MS,
  isWorking,
  startLaneTask,
  harnessAvailable = isHarnessAvailable,
  laneTicket,
  laneTickets,
  runs = null,
  interruptLane,
  readTaskState = null,
  refreshModelDetails,
  onSeatAction = null,
} = {}) {
  const root = projectRoot ? resolve(projectRoot) : ''
  const folder = resolve(runsFolder)
  const sharedCache = recordsCache ?? createRecordsCache(join(folder, 'runs.jsonl'), folder)
  const mainName = typeof lanes?.[ORCHESTRATOR_KEY]?.name === 'string' ? lanes[ORCHESTRATOR_KEY].name : 'Orchestrator'
  const instances = new Map()
  const configs = new Map()
  let stopped = false
  let attachedRuns = runs ?? null
  const stoppingSectors = new Map()

  function agentKey(id) {
    const key = typeof id === 'string' ? id.trim() : ''
    if (!key) return ''
    return key === ORCHESTRATOR_KEY ? ORCHESTRATOR_KEY : `sub-${key}`
  }

  const recentAgentMessages = new Set()

  function recordAgentMessage(message) {
    if (stopped) return
    const from = typeof message?.from === 'string' ? message.from.trim() : ''
    const to = typeof message?.to === 'string' ? message.to.trim() : ''
    const kind = message?.kind
    const text = typeof message?.text === 'string' ? message.text.trim() : ''
    if (!from || !to || !kind) return
    const dedupKey = `${from}|${to}|${kind}|${text}|${Math.floor(Date.now() / 2000)}`
    if (recentAgentMessages.has(dedupKey)) return
    recentAgentMessages.add(dedupKey)
    setTimeout(() => recentAgentMessages.delete(dedupKey), 5000).unref?.()
    const allLanes = typeof lanes === 'function' ? lanes() : (lanes ?? {})
    main.recordAgentMessage?.({ from, to, kind, text, lanes: allLanes })
  }

  function announce(from, to, kind, text = '') {
    if (stopped) return
    const sender = typeof from === 'string' ? from.trim() : ''
    const receiver = typeof to === 'string' ? to.trim() : ''
    if (!sender || !receiver || !kind) return
    const messageText = typeof text === 'string' ? text.trim() : ''
    try {
      onMessage({ from: sender, to: receiver, kind })
    } catch {}
    recordAgentMessage({ from: sender, to: receiver, kind, text: messageText })
  }

  function eligibleLaneKeys() {
    const all = readAllLanes({ folder: root, runsFolder: folder, lanesJson: typeof lanes === 'function' ? lanes() : (lanes ?? {}) })
    return eligibleLanes(all).map((lane) => lane.key)
  }

  function currentLaneKeys() {
    const all = readAllLanes({ folder: root, runsFolder: folder, lanesJson: typeof lanes === 'function' ? lanes() : (lanes ?? {}) })
    return activeEligibleLaneKeys({
      lanesConfig: all,
      projectRoot: root,
      runsFolder: folder,
      activeLanes,
    })
  }

  const scopesNow = () =>
    readSaved().ladder.subs.map((sub) => ({
      name: sub.name ?? sub.id,
      folders: [...(sub.scope ?? []), ...(sub.lanes ?? []).filter((lane) => !isLaneHidden(lane))],
    }))
  const stateReader = typeof readTaskState === 'function' ? async () => ({ ...(await readTaskState()), scopes: scopesNow() }) : null
  function seatContext(ladder) {
    return familySeatsFor(sendJson, {
      projectRoot: root,
      runsFolder: folder,
      lanesConfig: lanes,
      activeLanes,
      orchestrators: { find, getLadder: () => readSaved().ladder },
    }, ladder)
  }

  function seatSummaryFor(id) {
    return seatSummary({ ...seatContext(), id })
  }

  function runSeatCommand(id, command) {
    const instance = instances.get(id)
    if (!instance) return { status: 404, body: { error: NO_ORCHESTRATOR_PROBLEM } }
    if (command?.error) return { status: 400, body: { error: command.error } }
    if (command.kind === 'seats') {
      const reply = formatSeatsReply({ ...seatContext(), id })
      const msg = instance.addRoomReply(reply)
      return { status: 200, body: { ok: true, command: 'seats', reply, id: msg?.id ?? null } }
    }
    if (command.kind === 'agents') {
      const reply = formatAgentsReply({ ...seatContext(), id })
      const msg = instance.addRoomReply(reply)
      return { status: 200, body: { ok: true, command: 'agents', reply, id: msg?.id ?? null } }
    }
    const before = seatContext()
    const summaryBefore = seatSummary({ ...before, id })
    const requestedSubs = command.kind === 'grant' ? command.subs : 0
    const lanesCount = command.kind === 'grant' ? command.lanes : 0
    const subsCount = command.kind === 'grant' && summaryBefore.nextRing !== null ? command.subs : 0
    let savedSeats
    try {
      savedSeats = setGrant(seatsFileFor(root, folder), id, { lanes: lanesCount, subs: subsCount })
    } catch {
      return { status: 500, body: { error: 'The bridge could not save the seat grant.' } }
    }
    const after = { ...before, seats: savedSeats }
    const notice = command.kind === 'revoke'
      ? formatRevokeNotice({ ...after, id })
      : formatGrantNotice({ ...after, id, lanes: lanesCount, subs: subsCount, requestedSubs })
    const msg = instance.queueNotice(notice)
    try {
      onNotice?.({ topic: 'family' })
    } catch {}
    return {
      status: 200,
      body: {
        ok: true,
        command: command.kind,
        grant: { lanes: lanesCount, subs: subsCount },
        seats: seatSummary({ ...after, id }),
        notice,
        id: msg?.id ?? null,
      },
    }
  }

  const main = createOrchestrator({
    id: ORCHESTRATOR_KEY,
    name: mainName,
    projectRoot: root,
    runsFolder: folder,
    lanes,
    spawn,
    now,
    promptFile,
    bridgeUrl,
    onNotice,
    onMasked,
    onMessage: (message) => announce(message?.from, message?.to, message?.kind, message?.text),
    hasSub: (id) => instances.has(id),
    home,
    recordsCache: sharedCache,
    approvalTimeoutMs,
    readTaskState: stateReader,
    readSeatLine: () => seatLine({ ...seatContext(), id: ORCHESTRATOR_KEY }),
    onSeatCommand: (command) => runSeatCommand(ORCHESTRATOR_KEY, command),
    refreshModelDetails,
  })
  instances.set(ORCHESTRATOR_KEY, main)

  function readSaved() {
    const raw = main.getLadder()
    if (!raw) return { ladder: { subs: [] }, problems: [] }
    const read = readLadder(raw, { lanes: eligibleLaneKeys() })
    const saved = new Map((Array.isArray(raw.subs) ? raw.subs : []).map((sub) => [sub?.id, sub]))
    return {
      ...read,
      ladder: {
        ...read.ladder,
        subs: read.ladder.subs.map((sub) => {
          const { effort, mode, parent, createdBy } = saved.get(sub.id)
          return {
            ...withAliasModel(sub),
            ...(effort === null || (typeof effort === 'string' && effort.trim()) ? { effort: effort?.trim() ?? null } : {}),
            ...(typeof mode === 'string' && mode.trim() ? { mode: mode.trim() } : {}),
            ...(typeof parent === 'string' && parent ? { parent } : {}),
            ...(typeof createdBy === 'string' && createdBy ? { createdBy } : {}),
          }
        }),
      },
    }
  }

  function withAliasModel(sub) {
    const model = MODEL_ALIASES[sub.model] ?? sub.model
    return model === sub.model ? sub : { ...sub, model }
  }

  function laneDefaults(harness) {
    const preferred = lanes?.[ORCHESTRATOR_KEY]
    if (preferred?.cli && preferred.cli.harness === harness) return preferred.cli
    for (const entry of Object.values(lanes ?? {})) {
      if (!entry || typeof entry !== 'object' || entry.retired === true) continue
      if (entry.cli && entry.cli.harness === harness) return entry.cli
    }
    return null
  }

  function subConfig(sub) {
    const harness = harnessFor(sub)
    const defaults = laneDefaults(harness)
    const descriptor = HARNESSES.find((entry) => entry.key === harness)
    const defaultProgram = typeof descriptor?.defaultProgram === 'string' && descriptor.defaultProgram !== ''
      ? descriptor.defaultProgram
      : harness
    const laneBin = String(defaults?.bin ?? '').trim()
    const siblings = readSaved().ladder.subs
      .map((entry) => entry.id)
      .filter((id) => id !== sub.id)
      .sort()
    const fallbackModel = String(defaults?.model ?? '')
    const model = sub.model ?? (MODEL_ALIASES[fallbackModel] ?? fallbackModel)
    const laneWindow = Number.isFinite(defaults?.contextWindow) && defaults.contextWindow > 0 ? Math.round(defaults.contextWindow) : 0
    return {
      id: sub.id,
      name: sub.name,
      harness,
      model,
      effort: typeof sub.effort === 'string' && sub.effort.trim() ? sub.effort.trim() : null,
      bin: laneBin && laneBin !== defaultProgram ? laneBin : '',
      ...(laneWindow > 0 ? { contextWindow: laneWindow } : {}),
      lanes: [...sub.lanes],
      scope: [...sub.scope],
      restricted: sub.restricted,
      setBy: sub.setBy,
      parent: sub.parent ?? ORCHESTRATOR_KEY,
      siblings,
    }
  }

  function sameConfig(left, right) {
    const shape = (config) => [
      config.id,
      config.name,
      config.harness,
      config.model,
      config.effort,
      config.bin,
      config.contextWindow,
      [...config.lanes].sort(),
      [...config.scope],
      config.restricted,
      config.setBy,
      config.parent,
    ]
    return JSON.stringify(shape(left)) === JSON.stringify(shape(right))
  }

  function sameConfigApartFromEffort(left, right) {
    return Boolean(left) && sameConfig({ ...left, effort: right.effort }, right)
  }

  function saveSubSettings(id, instance) {
    if (!id || id === ORCHESTRATOR_KEY) return
    const { ladder } = readSaved()
    const sub = ladder.subs.find((entry) => entry.id === id)
    if (!sub) return
    const { harness, model, effort, mode } = instance.answer()
    Object.assign(sub, { harness, model, effort })
    if (mode) sub.mode = mode
    else delete sub.mode
    main.setLadder(ladder)
    const nextConfig = subConfig(sub)
    instance.setBin?.(nextConfig.bin)
    configs.set(id, nextConfig)
  }

  function createSub(sub) {
    const config = subConfig(sub)
    configs.set(config.id, config)
    const instance = createOrchestrator({
      id: config.id,
      name: config.name,
      harness: config.harness,
      model: config.model,
      bin: config.bin,
      parent: config.parent,
      projectRoot: root,
      runsFolder: folder,
      lanes,
      spawn,
      now,
      promptFile,
      bridgeUrl,
      contextWindow: config.contextWindow,
      effort: Object.hasOwn(sub, 'effort') ? config.effort : undefined,
      onNotice,
      onMasked,
      recordsCache: sharedCache,
      approvalTimeoutMs,
      readTaskState: stateReader,
      readSeatLine: () => seatLine({ ...seatContext(), id: config.id }),
      onSeatCommand: (command) => runSeatCommand(config.id, command),
      refreshModelDetails,
      onMessage: (message) => announce(message?.from, agentKey(message?.to), message?.kind, message?.text),
      extraInstructions: () => {
        const ladder = readSaved().ladder
        const current = ladder.subs.find((entry) => entry.id === config.id) || sub
        const cleanSub = {
          ...current,
          lanes: Array.isArray(current.lanes) ? current.lanes.filter((lane) => !isLaneHidden(lane)) : [],
        }
        const cleanLadder = {
          ...ladder,
          subs: Array.isArray(ladder.subs)
            ? ladder.subs.map((entry) => ({
                ...entry,
                lanes: Array.isArray(entry.lanes) ? entry.lanes.filter((lane) => !isLaneHidden(lane)) : [],
              }))
            : [],
        }
        return subPrompt(cleanSub, config.parent, cleanLadder)
      },
      home,
      siblings: config.siblings,
      onReply: (text) => {
        if (stopped) return
        if (!instances.has(config.id)) return
        const trimmed = typeof text === 'string' ? text.trim() : ''
        if (trimmed === NO_REPORT || trimmed === NO_NEW_REPORT) return
        const parentKey = typeof sub.parent === 'string' && sub.parent.trim() ? sub.parent.trim() : ORCHESTRATOR_KEY
        const parent = instances.get(parentKey)
        if (!parent) return
        const delivered = parent.deliver(`sub:${config.id}`, text)
        if (delivered) announce(agentKey(config.id), agentKey(parentKey), 'report', trimmed)
      },
      outsideFiles: (record) => {
        if (sub.restricted !== true) return []
        const changes = changedFiles(record, lanes, { project: root, records: [...sharedCache.read().values()] })
        if (!Array.isArray(changes)) {
          if (!stopped && instances.has(config.id)) {
            const parent = instances.get(ORCHESTRATOR_KEY)
            if (parent) parent.deliver('room', SCOPE_UNREAD_PROBLEM)
          }
          return []
        }
        return outsideScope(changes, sub, { windows: process.platform === 'win32' })
      },
      onOutsideScope: (text) => {
        if (stopped) return
        if (!instances.has(config.id)) return
        const parent = instances.get(ORCHESTRATOR_KEY)
        if (parent) parent.deliver('room', text)
      },
    })
    instances.set(config.id, instance)
  }

  function sync() {
    const { ladder } = readSaved()
    const wanted = new Map(ladder.subs.map((sub) => [sub.id, sub]))
    for (const [id, instance] of [...instances]) {
      if (id === ORCHESTRATOR_KEY) continue
      const next = wanted.get(id)
      const config = configs.get(id)
      if (!next) {
        instances.delete(id)
        configs.delete(id)
        instance.close({ removed: true })
        continue
      }
      const nextConfig = subConfig(next)
      if (!config || !sameConfig(config, nextConfig)) {
        const moved = sameConfigApartFromEffort(config, nextConfig)
          ? instance.setEffort({ confirmed: true, effort: nextConfig.effort })
          : null
        if (moved?.status === 200) {
          config.effort = nextConfig.effort
          config.siblings = nextConfig.siblings
          instance.setSiblings?.(nextConfig.siblings)
          continue
        }
        instances.delete(id)
        configs.delete(id)
        instance.close({ removed: false })
      } else {
        config.siblings = nextConfig.siblings
        instance.setSiblings?.(nextConfig.siblings)
      }
    }
    for (const [id, sub] of wanted) {
      if (!instances.has(id)) createSub(sub)
    }
  }

  function effortOnlyOnWorkingSub(ladder) {
    for (const sub of ladder.subs) {
      const config = configs.get(sub.id)
      if (!config) continue
      const next = subConfig(sub)
      if (sameConfig(config, next) || !sameConfigApartFromEffort(config, next)) continue
      if (instances.get(sub.id)?.answer().state === 'working') return true
    }
    return false
  }

  function list() {
    const { ladder } = readSaved()
    const claimed = new Set(ladder.subs.flatMap((sub) => sub.lanes))
    const answer = main.answer()
    const seatsCtx = seatContext(ladder)
    const activeHarnesses = availableHarnesses(lanes, process.env, process.platform, readEndpoints(folder), folder)
    const entries = [
      {
        id: ORCHESTRATOR_KEY,
        name: mainName,
        harness: answer.harness,
        model: answer.model,
        state: answer.state,
        contextTokens: answer.contextTokens,
        contextWindow: answer.contextWindow,
        autocompact: answer.autocompact,
        autocompactMode: answer.autocompactMode,
        autocompactValue: answer.autocompactValue,
        compactRules: answer.compactRules,
        defaultCompactRules: DEFAULT_COMPACT_RULES,
        autocompactPercent: answer.autocompactPercent,
        effort: answer.effort ?? null,
        mode: answer.mode,
        modes: answer.modes,
        approvals: answer.approvals,
        seats: seatSummary({ ...seatsCtx, id: ORCHESTRATOR_KEY }),
        lanes: currentLaneKeys().filter((lane) => !claimed.has(lane)),
        scope: [],
        restricted: false,
        setBy: 'owner',
        harnesses: activeHarnesses,
      },
    ]
    for (const sub of ladder.subs) {
      const instance = instances.get(sub.id)
      const state = instance ? instance.answer() : null
      const harness = state?.harness ?? harnessFor(sub)
      entries.push({
        id: sub.id,
        name: sub.name,
        harness,
        model: state?.model ?? subConfig(sub).model,
        state: state?.state ?? 'idle',
        contextTokens: state?.contextTokens ?? null,
        contextWindow: state?.contextWindow ?? subConfig(sub).contextWindow ?? null,
        autocompact: state?.autocompact ?? true,
        autocompactMode: state?.autocompactMode ?? DEFAULT_AUTOCOMPACT_MODE,
        autocompactValue: state?.autocompactValue ?? DEFAULT_AUTOCOMPACT_VALUE,
        compactRules: state?.compactRules ?? '',
        defaultCompactRules: DEFAULT_COMPACT_RULES,
        autocompactPercent: state?.autocompactPercent ?? DEFAULT_AUTOCOMPACT_PERCENT,
        effort: state?.effort ?? null,
        mode: state?.mode ?? legacyMode(harness),
        modes: modesFor(harness),
        approvals: state?.approvals ?? [],
        seats: seatSummary({ ...seatsCtx, id: sub.id }),
        lanes: sub.lanes.filter((lane) => !isLaneHidden(lane)),
        scope: [...sub.scope],
        restricted: sub.restricted,
        setBy: sub.setBy,
        ...(sub.parent ? { parent: sub.parent } : {}),
        ...(sub.createdBy ? { createdBy: sub.createdBy } : {}),
        harnesses: activeHarnesses,
      })
    }
    return entries
  }

  function isLaneHidden(key) {
    if (activeLanes) {
      const helper = typeof activeLanes === 'function' ? activeLanes() : activeLanes
      if (helper && typeof helper.isLaneHidden === 'function') {
        return helper.isLaneHidden(key)
      }
    }
    const file = projectLanesFileFor(root, folder)
    return readHiddenLanes(file).includes(key)
  }

  function subs() {
    return readSaved().ladder.subs.map((sub) => {
      const instance = instances.get(sub.id)
      const answer = instance ? instance.answer() : null
      const own = typeof sub.model === 'string' ? sub.model.trim() : ''
      return {
        id: sub.id,
        name: sub.name,
        harness: answer?.harness ?? harnessFor(sub),
        model: answer?.model ?? (own || null),
      }
    })
  }

  function sector(id) {
    const key = typeof id === 'string' ? id.trim() : ''
    if (!key) return null
    const { ladder } = readSaved()
    if (key === ORCHESTRATOR_KEY) {
      const claimed = new Set(ladder.subs.flatMap((sub) => sub.lanes.filter((lane) => !isLaneHidden(lane))))
      return { id: ORCHESTRATOR_KEY, name: mainName, lanes: currentLaneKeys().filter((lane) => !claimed.has(lane)) }
    }
    const sub = ladder.subs.find((entry) => entry.id === key)
    if (!sub) return null
    return { id: sub.id, name: sub.name, lanes: sub.lanes.filter((lane) => !isLaneHidden(lane)) }
  }

  function sectorForLane(lane) {
    const key = typeof lane === 'string' ? lane.trim() : ''
    if (!key || isLaneHidden(key)) return null
    const { ladder } = readSaved()
    const sub = ladder.subs.find((entry) => Array.isArray(entry.lanes) && entry.lanes.includes(key))
    if (!sub) return null
    return { id: sub.id, name: sub.name, lanes: sub.lanes.filter((l) => !isLaneHidden(l)) }
  }

  function find(id) {
    const key = typeof id === 'string' && id.trim() ? id.trim() : ORCHESTRATOR_KEY
    return instances.get(key) ?? null
  }

  function token(id) {
    const key = typeof id === 'string' && id.trim() ? id.trim() : ORCHESTRATOR_KEY
    const instance = instances.get(key)
    return instance?.token ?? null
  }

  function idForToken(value) {
    if (typeof value !== 'string' || !value) return null
    for (const [id, instance] of instances) {
      if (instance.token && instance.token === value) return id
    }
    return null
  }

  function placeCreatedLane(id, key) {
    if (id === ORCHESTRATOR_KEY) return
    const { ladder } = readSaved()
    const sub = ladder.subs.find((entry) => entry.id === id)
    sub.lanes.push(key)
    if (!main.setLadder(ladder)) throw new Error('The bridge could not save the lane parent.')
    configs.get(id).lanes = sub.lanes
  }

  const sentMessages = new Map()
  const laneSent = new Map()
  const laneBackups = new Map()
  const laneMessageEntries = new Map()
  const endedTickets = new Map()
  const clock = typeof now === 'function' ? now : Date.now

  function attachRuns(nextRuns) {
    if (nextRuns && typeof nextRuns === 'object') attachedRuns = nextRuns
  }

  function enterStopping(id, sectorLanes) {
    const entry = { lanes: sectorLanes ? new Set(sectorLanes) : null }
    const list = stoppingSectors.get(id) ?? []
    list.push(entry)
    stoppingSectors.set(id, list)
    return () => {
      const current = stoppingSectors.get(id)
      if (!current) return
      const index = current.indexOf(entry)
      if (index !== -1) current.splice(index, 1)
      if (current.length === 0) stoppingSectors.delete(id)
    }
  }

  function isSectorStopping(id) {
    if (stoppingSectors.has(ORCHESTRATOR_KEY)) return true
    const key = typeof id === 'string' ? id.trim() : ''
    return key !== '' && stoppingSectors.has(key)
  }

  function isLaneStopping(lane) {
    if (stoppingSectors.has(ORCHESTRATOR_KEY)) return true
    const key = typeof lane === 'string' ? lane.trim() : ''
    if (!key) return false
    const holder = sectorForLane(key)
    if (holder && stoppingSectors.has(holder.id)) return true
    for (const entries of stoppingSectors.values()) {
      for (const entry of entries) {
        if (entry.lanes === null || entry.lanes.has(key)) return true
      }
    }
    return false
  }

  async function stopTree(body, page, tokenValue = '') {
    const actor = page ? null : idForToken(tokenValue)
    if (!page && !actor) {
      return { status: 403, body: { error: NO_TOKEN_PROBLEM } }
    }
    const hasId = Object.hasOwn(body, 'id') && body.id !== undefined
    if (actor && actor !== ORCHESTRATOR_KEY) {
      if (hasId && (typeof body.id !== 'string' || body.id.trim() !== actor)) {
        return { status: 403, body: { error: SUB_STOP_TREE_PROBLEM } }
      }
    }
    if (body.confirmed !== true) {
      return { status: 400, body: { error: CONFIRM_STOP_PROBLEM } }
    }
    if (hasId && body.id !== null && typeof body.id !== 'string') {
      return { status: 404, body: { error: NO_ORCHESTRATOR_PROBLEM } }
    }
    const targetId = actor && actor !== ORCHESTRATOR_KEY
      ? actor
      : typeof body.id === 'string' && body.id.trim()
        ? body.id.trim()
        : ORCHESTRATOR_KEY
    const targetInstance = find(targetId)
    if (!targetInstance) {
      return { status: 404, body: { error: NO_ORCHESTRATOR_PROBLEM } }
    }
    const isWholeTree = targetId === ORCHESTRATOR_KEY
    const targetOrchestrators = isWholeTree ? [...instances.keys()] : [targetId]
    const targetLanes = isWholeTree ? null : new Set(sector(targetId)?.lanes ?? [])
    const releaseGate = enterStopping(targetId, targetLanes)
    try {
      const stoppedOrchestrators = []
      for (const id of targetOrchestrators) {
        const instance = instances.get(id)
        if (!instance) continue
        const out = instance.stop({ confirmed: true })
        if (out?.status === 200) stoppedOrchestrators.push(id)
      }
      const backupAttempts = []
      for (const ticket of laneBackups.keys()) {
        const held = typeof laneTicket === 'function' ? laneTicket(ticket) : null
        const backup = liveBackup(ticket, held)
        if (!backup?.locked) continue
        if (
          isWholeTree ||
          targetLanes.has(held.lane) ||
          (held.startedBy && targetOrchestrators.includes(held.startedBy))
        ) {
          backupAttempts.push(backup)
        }
      }
      let stoppedLanes = []
      let stillRunning = []
      if (attachedRuns && typeof attachedRuns.stopSectorLanes === 'function') {
        const laneResult = await attachedRuns.stopSectorLanes({
          targetId,
          isWholeTree,
          targetOrchestrators,
          targetLanes,
          backupAttempts,
        })
        stoppedLanes = laneResult?.stoppedLanes ?? []
        stillRunning = laneResult?.stillRunning ?? []
      }
      return {
        status: 200,
        body: { stoppedOrchestrators, stoppedLanes, stillRunning },
      }
    } finally {
      releaseGate()
    }
  }

  function laneHarnessFor(laneKey) {
    const given = typeof lanes === 'function' ? lanes() : (lanes ?? {})
    const all = readAllLanes({ folder: root, runsFolder: folder, lanesJson: given })
    const entry =
      (all && typeof all === 'object' && Object.hasOwn(all, laneKey) ? all[laneKey] : null) ??
      (given && typeof given === 'object' && Object.hasOwn(given, laneKey) ? given[laneKey] : null)
    return typeof entry?.cli?.harness === 'string' ? entry.cli.harness.trim() : ''
  }

  function laneKeyOf(value) {
    const target = typeof value === 'string' ? value.trim() : ''
    return target.startsWith('lane:') ? target.slice(5).trim() : ''
  }

  function liveBackup(ticket, held) {
    const backup = laneBackups.get(ticket)
    if (!backup) return null
    if (held && held.startedAt === backup.dispatchStart) {
      const locked = attachedRuns?.matchesBackupAttempt?.(backup.lane, backup.startedAt)
      if (locked) backup.locked = true
      if (locked || (locked == null && !backup.locked)) return backup
    }
    laneBackups.delete(ticket)
    return null
  }

  function laneName(ticket, held) {
    return liveBackup(ticket, held)?.lane ?? held.activeLane ?? held.lane
  }

  function backupHeld(lane, primary) {
    for (const [ticket, backup] of laneBackups) {
      if (!primary && backup.lane !== lane) continue
      const held = typeof laneTicket === 'function' ? laneTicket(ticket) : null
      if (primary && held?.inbox !== primary.inbox) continue
      if (liveBackup(ticket, held)) {
        return { ...held, activeLane: backup.lane, bridgeStartedAt: held.startedAt, startedAt: backup.startedAt }
      }
    }
    return null
  }

  function lastLaneTicket(lane) {
    const tickets = typeof laneTickets === 'function' ? laneTickets(lane) : null
    return Array.isArray(tickets) && tickets.length > 0 ? tickets[tickets.length - 1] : null
  }

  function receiveLaneMessage(lane, from, text, at, sender, interrupt, startedAt) {
    const direct = lastLaneTicket(lane)
    const backup = backupHeld(lane, direct)
    const held = backup ?? direct
    const target = backup ? backup.activeLane : lane
    const named = startedAt === undefined || held?.startedAt === startedAt || (backup && lane !== target && held.bridgeStartedAt === startedAt)
    if (!named && !held?.matchesAttempt?.(lane, held.startedAt, startedAt)) return 'stale'
    if (!held || !Array.isArray(held.inbox)) return false
    const shouldInterrupt =
      typeof interrupt === 'boolean'
        ? interrupt
        : readHarnessSettings(folder).laneReplies === 'interrupt'
    const entry = { id: randomUUID(), from, text, at: new Date(at).toISOString(), status: 'queued', sender, interrupt: shouldInterrupt }
    held.inbox.push(entry)
    laneMessageEntries.set(entry.id, entry)
    while (held.inbox.length > LANE_INBOX_LIMIT) laneMessageEntries.delete(held.inbox.shift().id)
    if (
      !stopped &&
      typeof interruptLane === 'function' &&
      shouldInterrupt &&
      laneHarnessFor(target) !== 'machineroom'
    ) {
      setImmediate(() => {
        if (stopped) return
        void Promise.resolve(
          interruptLane({
            lane: target,
            held,
            startedAt: backup ? held.startedAt : (startedAt ?? held.startedAt),
            takeUnseen: () => held.inbox.filter((item) => item.status === 'queued'),
            markSeen: (items) => {
              for (const item of items) item.status = 'prompted'
            },
          })
        ).catch(() => {})
      })
    }
    return entry
  }

  function forgetEndedTickets() {
    const cutoff = clock() - LANE_MESSAGE_KEEP_MS
    for (const [ticket, ended] of endedTickets) {
      if (ended.at > cutoff) break
      for (const id of ended.ids) laneMessageEntries.delete(id)
      endedTickets.delete(ticket)
    }
  }

  function endLaneTicket(ticket, inbox) {
    laneSent.delete(ticket)
    laneBackups.delete(ticket)
    endedTickets.delete(ticket)
    endedTickets.set(ticket, { at: clock(), ids: (Array.isArray(inbox) ? inbox : []).map((entry) => entry?.id) })
    forgetEndedTickets()
  }

  function takeOrchestratorSlot(actor, at) {
    const cutoff = at - 10 * 60 * 1000
    const recent = (sentMessages.get(actor) ?? []).filter((time) => time > cutoff)
    if (recent.length >= 6) {
      sentMessages.set(actor, recent)
      return false
    }
    recent.push(at)
    sentMessages.set(actor, recent)
    return true
  }

  function laneInbox(page, tokenValue = '', laneTicketValue = '') {
    if (page) return { status: 403, body: { error: PAGE_INBOX_PROBLEM } }
    if (typeof tokenValue === 'string' && tokenValue.trim()) {
      return { status: 403, body: { error: TOKEN_INBOX_PROBLEM } }
    }
    const ticket = typeof laneTicketValue === 'string' ? laneTicketValue.trim() : ''
    const held = ticket && typeof laneTicket === 'function' ? laneTicket(ticket) : null
    if (!held) return { status: 403, body: { error: LANE_ENDED_PROBLEM } }
    const messages = Array.isArray(held.inbox)
      ? held.inbox.filter((entry) => entry.status !== 'prompted').map((entry) => {
          if (entry.status === 'queued') {
            entry.status = 'fetched'
            entry.fetchedAt = new Date(clock()).toISOString()
          }
          return { id: entry.id, from: entry.from, text: entry.text, at: entry.at, interrupt: entry.interrupt === true }
        })
      : []
    return { status: 200, body: { messages } }
  }

  function messageStatus(id, page, tokenValue, laneTicketValue) {
    forgetEndedTickets()
    const entry = laneMessageEntries.get(id)
    const credential = tokenValue ? `orchestrator:${tokenValue}` : laneTicketValue ? `lane:${laneTicketValue}` : ''
    const sender = credential ? createHash('sha256').update(credential).digest('hex') : ''
    if (!entry || (!page && sender !== entry.sender)) {
      return { status: 404, body: { error: 'not found' } }
    }
    const { status, at, fetchedAt } = entry
    return { status: 200, body: { id: entry.id, status, at, ...(fetchedAt ? { fetchedAt } : {}) } }
  }

  function takeOver(body, page, tokenValue = '', laneTicketValue = '') {
    if (page) return { status: 403, body: { error: PAGE_FAILOVER_PROBLEM } }
    if (typeof tokenValue === 'string' && tokenValue.trim()) {
      return { status: 403, body: { error: TOKEN_FAILOVER_PROBLEM } }
    }
    const ticket = typeof laneTicketValue === 'string' ? laneTicketValue.trim() : ''
    const held = ticket && typeof laneTicket === 'function' ? laneTicket(ticket) : null
    if (!held) return { status: 403, body: { error: LANE_ENDED_PROBLEM } }
    const lane = typeof body.lane === 'string' ? body.lane.trim() : ''
    const allLanes = typeof lanes === 'function' ? lanes() : (lanes ?? {})
    if (liveBackup(ticket, held)) {
      return { status: 403, body: { error: LANE_TAKEOVER_PROBLEM } }
    }
    if (lane === '' || !Object.hasOwn(allLanes, lane)) {
      return { status: 400, body: { error: LANE_BACKUP_PROBLEM } }
    }
    const own = Object.hasOwn(allLanes, held.lane) ? allLanes[held.lane] : null
    const ownBackup = typeof own?.fallback === 'string' ? own.fallback.trim() : ''
    if (ownBackup === '' || lane !== ownBackup) {
      return { status: 403, body: { error: LANE_TAKEOVER_PROBLEM } }
    }
    if (isLaneStopping(lane) || isLaneStopping(held.lane) || (held.startedBy && isSectorStopping(held.startedBy))) {
      return { status: 409, body: { error: SECTOR_STOPPING_PROBLEM } }
    }
    const startedAt = typeof body.startedAt === 'string' && Number.isFinite(Date.parse(body.startedAt)) ? body.startedAt : held.startedAt
    const locked = attachedRuns?.matchesBackupAttempt?.(lane, startedAt)
    if (locked === false) return { status: 403, body: { error: LANE_TAKEOVER_PROBLEM } }
    laneBackups.set(ticket, { lane, startedAt, dispatchStart: held.startedAt, locked })
    return { status: 200, body: { lane, from: held.lane } }
  }

  async function message(body, page, tokenValue = '', laneTicketValue = '') {
    const ticketValue = typeof laneTicketValue === 'string' ? laneTicketValue.trim() : ''
    const interrupt = page === true && typeof body?.interrupt === 'boolean' ? body.interrupt : undefined
    if (!page && !tokenValue && ticketValue) {
      const held = typeof laneTicket === 'function' ? laneTicket(ticketValue) : null
      if (!held) return { status: 403, body: { error: LANE_ENDED_PROBLEM } }
      const senderLane = laneName(ticketValue, held)
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text.length < 1 || text.length > ORCHESTRATOR_MESSAGE_LIMIT) {
        return { status: 400, body: { error: MESSAGE_PROBLEM } }
      }
      const hasTarget = typeof body.to === 'string' && body.to.trim() !== ''
      const laneTarget = hasTarget ? laneKeyOf(body.to) : ''
      if (hasTarget && !laneTarget && String(body.to).trim().startsWith('lane:')) {
        return { status: 400, body: { error: MESSAGE_PROBLEM } }
      }
      if (laneTarget) {
        if (laneTarget === senderLane) return { status: 400, body: { error: LANE_SELF_PROBLEM } }
        const sentCount = laneSent.get(ticketValue) ?? 0
        if (sentCount >= LANE_MESSAGE_LIMIT) return { status: 429, body: { error: LANE_LIMIT_PROBLEM } }
        const sender = `lane:${senderLane}`
        const identity = createHash('sha256').update(`lane:${ticketValue}`).digest('hex')
        const delivered = receiveLaneMessage(laneTarget, sender, text, clock(), identity, undefined, body.startedAt)
        if (delivered === 'stale') return { status: 409, body: { error: 'That run is no longer running.' } }
        if (!delivered) {
          return { status: 409, body: { error: laneNoRunProblem(laneTarget) } }
        }
        laneSent.set(ticketValue, sentCount + 1)
        announce(sender, laneTarget, 'message', text)
        return { status: 202, body: { id: delivered.id } }
      }
      const starter = typeof held.startedBy === 'string' ? held.startedBy.trim() : ''
      const target = hasTarget
        ? body.to.trim()
        : starter && instances.has(starter)
          ? starter
          : ORCHESTRATOR_KEY
      if (!instances.has(target)) return { status: 404, body: { error: NO_ORCHESTRATOR_PROBLEM } }
      const sentCount = laneSent.get(ticketValue) ?? 0
      if (sentCount >= LANE_MESSAGE_LIMIT) return { status: 429, body: { error: LANE_LIMIT_PROBLEM } }
      const sender = `lane:${senderLane}`
      const delivered = instances.get(target).deliver(sender, text)
      if (!delivered) return { status: 500, body: { error: 'The message did not reach that orchestrator.' } }
      laneSent.set(ticketValue, sentCount + 1)
      announce(sender, agentKey(target), 'message', text)
      return { status: 202, body: { id: delivered?.id ?? null } }
    }
    const actor = page ? null : idForToken(tokenValue)
    if (!page && !actor) return { status: 403, body: { error: NO_TOKEN_PROBLEM } }
    const hasTo = typeof body.to === 'string' && body.to.trim() !== ''
    const target = hasTo
      ? body.to.trim()
      : typeof body.id === 'string' && body.id.trim()
        ? body.id.trim()
        : ORCHESTRATOR_KEY
    const laneTarget = laneKeyOf(target)
    if (!laneTarget && target.startsWith('lane:')) {
      return { status: 400, body: { error: MESSAGE_PROBLEM } }
    }
    if (laneTarget) {
      if (!page && actor !== ORCHESTRATOR_KEY) {
        const own = sector(actor)
        if (!own || !Array.isArray(own.lanes) || !own.lanes.includes(laneTarget)) {
          const name = own?.name?.trim() || actor
          return { status: 403, body: { error: `The ${name} sector does not hold the lane ${laneTarget}.` } }
        }
      }
      const from =
        body.from === undefined || body.from === null || body.from === ''
          ? page
            ? 'owner'
            : 'orchestrator'
          : body.from
      if (page) {
        if (from === 'orchestrator') return { status: 403, body: { error: PAGE_MESSAGE_PROBLEM } }
        if (from !== 'owner') return { status: 400, body: { error: MESSAGE_FROM_PROBLEM } }
      } else if (from !== 'orchestrator' && from !== actor && from !== `sub:${actor}`) {
        return { status: 400, body: { error: MESSAGE_FROM_PROBLEM } }
      }
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text.length < 1 || text.length > ORCHESTRATOR_MESSAGE_LIMIT) {
        return { status: 400, body: { error: MESSAGE_PROBLEM } }
      }
      const at = clock()
      if (!page && !takeOrchestratorSlot(actor, at)) {
        return { status: 429, body: { error: 'Too many messages from this orchestrator. Wait, or ask the owner.' } }
      }
      const sender = page ? 'owner' : actor === ORCHESTRATOR_KEY ? ORCHESTRATOR_KEY : `sub:${actor}`
      const identity = page ? 'owner' : createHash('sha256').update(`orchestrator:${tokenValue}`).digest('hex')
      const delivered = receiveLaneMessage(laneTarget, sender, text, at, identity, interrupt, body.startedAt)
      if (delivered === 'stale') return { status: 409, body: { error: 'That run is no longer running.' } }
      if (!delivered) {
        return { status: 409, body: { error: laneNoRunProblem(laneTarget) } }
      }
      announce(page ? 'owner' : agentKey(actor), laneTarget, 'message', text)
      return { status: 202, body: { id: delivered.id } }
    }
    if (!instances.has(target)) {
      const currentLanes = typeof lanes === 'function' ? lanes() : (lanes ?? {})
      const isLaneTarget = Object.hasOwn(currentLanes, target) || eligibleLaneKeys().includes(target)
      if (isLaneTarget) {
        if (!page && actor !== ORCHESTRATOR_KEY) {
          const own = sector(actor)
          if (!own || !Array.isArray(own.lanes) || !own.lanes.includes(target)) {
            const name = own?.name?.trim() || actor
            return { status: 403, body: { error: `The ${name} sector does not hold the lane ${target}.` } }
          }
        }
        if (isLaneStopping(target) || (actor && isSectorStopping(actor))) {
          return { status: 409, body: { error: SECTOR_STOPPING_PROBLEM } }
        }
        if (typeof isWorking === 'function' && isWorking(target)) {
          return { status: 409, body: { error: 'That lane is working. Wait for it, or stop it.' } }
        }
        const text = typeof body.text === 'string' ? body.text.trim() : ''
        if (text.length < 1 || text.length > ORCHESTRATOR_MESSAGE_LIMIT) {
          return { status: 400, body: { error: MESSAGE_PROBLEM } }
        }
        if (typeof startLaneTask === 'function') {
          try {
            const started = await startLaneTask(target, text, { worktree: page ? body.worktree : undefined })
            if (!started || started.status !== 202) {
              const status = Number.isInteger(started?.status) ? started.status : 500
              const error = typeof started?.body?.error === 'string' && started.body.error.trim()
                ? started.body.error.trim()
                : 'Could not start lane.'
              return { status, body: { error } }
            }
          } catch (err) {
            if (/working/i.test(err?.message ?? '')) {
              return { status: 409, body: { error: 'That lane is working. Wait for it, or stop it.' } }
            }
            return { status: 500, body: { error: err?.message || 'Could not start lane.' } }
          }
        }
        main.markDirectLaneTask?.(target)
        main.addMessage?.(page ? 'owner' : actor === ORCHESTRATOR_KEY ? ORCHESTRATOR_KEY : `sub:${actor}`, text)
        return { status: 202, body: { ok: true, started: true } }
      }
      return { status: 404, body: { error: NO_ORCHESTRATOR_PROBLEM } }
    }
    const id = target
    const instance = instances.get(id)
    const from =
      body.from === undefined || body.from === null || body.from === ''
        ? page
          ? 'owner'
          : 'orchestrator'
        : body.from
    if (from === 'owner' && !page) return { status: 403, body: { error: OWNER_MESSAGE_PROBLEM } }
    if (!page) {
      if (from !== 'orchestrator' && from !== actor && from !== `sub:${actor}`) {
        return { status: 400, body: { error: MESSAGE_FROM_PROBLEM } }
      }
      if (id === actor) return { status: 400, body: { error: ORCHESTRATOR_TARGET_PROBLEM } }
      if (body.confirmed === false || (!hasTo && body.from === 'orchestrator' && body.confirmed !== true)) {
        return { status: 400, body: { error: CONFIRM_MESSAGE_PROBLEM } }
      }
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text.length < 1 || text.length > ORCHESTRATOR_MESSAGE_LIMIT) {
        return { status: 400, body: { error: MESSAGE_PROBLEM } }
      }
      const at = clock()
      if (!takeOrchestratorSlot(actor, at)) {
        return {
          status: 429,
          body: { error: 'Too many messages from this orchestrator. Wait, or ask the owner.' },
        }
      }
      const sender = actor === ORCHESTRATOR_KEY ? ORCHESTRATOR_KEY : `sub:${actor}`
      const sent = instance.deliver(sender, text)
      if (sent) announce(agentKey(actor), agentKey(id), 'message', text)
      return { status: 202, body: { id: sent?.id ?? null } }
    }
    if (from === 'orchestrator') return { status: 403, body: { error: PAGE_MESSAGE_PROBLEM } }
    if (from !== 'owner') return { status: 400, body: { error: MESSAGE_FROM_PROBLEM } }
    return instance.send(body)
  }

  function ladderChange(body, page, tokenValue = '') {
    let actor = null
    if (!page) {
      actor = idForToken(tokenValue)
      if (!actor) return { status: 403, body: { error: NO_TOKEN_PROBLEM } }
    }
    if (body.confirmed !== true) return { status: 400, body: { error: CONFIRM_LADDER_PROBLEM } }
    const by =
      body.by === undefined || body.by === null || body.by === ''
        ? page
          ? 'owner'
          : 'orchestrator'
        : body.by
    if (by !== 'owner' && by !== 'orchestrator') return { status: 400, body: { error: LADDER_BY_PROBLEM } }
    if (by === 'owner' && !page) return { status: 403, body: { error: OWNER_LADDER_PROBLEM } }
    if (by === 'orchestrator' && page) return { status: 403, body: { error: PAGE_LADDER_PROBLEM } }
    const current = readSaved().ladder
    const previousById = new Map(current.subs.map((sub) => [sub.id, sub]))
    let ladderInput = body.ladder
    if (actor && Array.isArray(ladderInput?.subs) && ladderInput.subs.some((sub) => sub?.id && !previousById.has(sub.id))) {
      const submitted = new Set(ladderInput.subs.map((sub) => sub?.id))
      ladderInput = { subs: [...current.subs.filter((sub) => !submitted.has(sub.id)), ...ladderInput.subs] }
    }
    if (body.keepHidden !== false && ladderInput && typeof ladderInput === 'object' && Array.isArray(ladderInput.subs)) {
      const claimedByNew = new Map()
      for (const sub of ladderInput.subs) {
        if (!sub || typeof sub !== 'object') continue
        if (Array.isArray(sub.lanes)) {
          for (const lane of sub.lanes) {
            if (typeof lane === 'string' && lane) {
              claimedByNew.set(lane, sub.id)
            }
          }
        }
      }
      const subs = ladderInput.subs.map((sub) => {
        if (!sub || typeof sub !== 'object' || typeof sub.id !== 'string') return sub
        const saved = previousById.get(sub.id)
        if (!saved || !Array.isArray(saved.lanes)) return sub
        const lanes = Array.isArray(sub.lanes) ? [...sub.lanes] : []
        for (const lane of saved.lanes) {
          if (typeof lane !== 'string' || !lane) continue
          if (isLaneHidden(lane)) {
            const claimingSub = claimedByNew.get(lane)
            if ((claimingSub === undefined || claimingSub === sub.id) && !lanes.includes(lane)) {
              lanes.push(lane)
            }
          }
        }
        return { ...sub, lanes }
      })
      ladderInput = { ...ladderInput, subs }
    }
    const next = readLadder(ladderInput, { lanes: eligibleLaneKeys() })
    if (next.problems.length > 0) {
      return { status: 400, body: { error: next.problems.join(' '), problems: next.problems } }
    }
    if (actor) {
      const context = seatContext()
      const ownHarness = context.tree.find((node) => node.id === actor)?.harness
      for (const sub of next.ladder.subs) {
        const previous = previousById.get(sub.id)
        if (!previous) {
          if (sub.lanes.length) return { status: 409, body: { error: 'A new sub cannot take existing lanes.' } }
          const seat = seatCheck({ ...context, actor: { id: actor }, action: 'addSub', harness: harnessFor(sub), scope: sub.scope })
          if (!seat.ok) return { status: 409, body: { error: seat.reason } }
          context.tree.push({ id: sub.id, kind: 'sub', parent: actor, active: true })
          continue
        }
        const harness = harnessFor(sub)
        if (harness !== harnessFor(previous) && ownHarness && harness !== ownHarness) {
          return { status: 400, body: { error: sameHarnessProblem(ownHarness) } }
        }
        if (!canChange(current, sub, by)) {
          const error = `Sub "${sub.id}" was set by the owner, so only the owner can change its scope or its restriction.`
          return { status: 403, body: { error, problems: [error] } }
        }
        const normalized = withAliasModel(sub)
        const unchanged = ['harness', 'model', 'lanes', 'scope', 'restricted', 'setBy'].every(
          (key) => JSON.stringify(normalized[key]) === JSON.stringify(previous[key])
        )
        const node = context.tree.find((item) => item.id === sub.id)
        if (!unchanged || (sub.name !== previous.name && (!node || !isUnder(context.tree, node, actor)))) {
          return { status: 409, body: { error: 'You can only add subs or rename subs under you.' } }
        }
      }
      const removed = current.subs.find((sub) => !next.ladder.subs.some((entry) => entry.id === sub.id))
      if (removed) {
        const error = removed.setBy === 'owner'
          ? `Sub "${removed.id}" was set by the owner, so only the owner can remove it.`
          : `Only the owner can remove sub "${removed.id}" from the ladder.`
        return { status: 403, body: { error, problems: [error] } }
      }
    }
    if (next.ladder.subs.length > 0) {
      const known = new Set([...HARNESSES.map((h) => h.key), ...MODELS.map((m) => m.harness)])
      const allLanes = readAllLanes({
        folder: root,
        runsFolder: folder,
        lanesJson: typeof lanes === 'function' ? lanes() : (lanes ?? {}),
      })
      const endpoints = readEndpoints(folder)
      const unavailable = []
      const modelProblems = []
      for (const sub of next.ladder.subs) {
        const harness = harnessFor(sub)
        const previous = previousById.get(sub.id)
        if (readHarnessSettings(folder).off.includes(harness) && (!previous || harnessFor(previous) !== harness)) return { status: 400, body: { error: HARNESS_OFF_PROBLEM } }
        if (!known.has(harness) || !harnessAvailable(harness, { lanes: allLanes, endpoints, runsFolder: folder })) {
          const problem = harnessUnavailableProblem(harness)
          if (!unavailable.includes(problem)) unavailable.push(problem)
        }
        const model = withAliasModel(sub).model
        const changed = !previous || harnessFor(previous) !== harness || previous.model !== model
        if (changed && (model || harness === 'machineroom') && !modelAllowed(harness, model, folder)) {
          const problem = modelUnavailableProblem(model, harness)
          if (!modelProblems.includes(problem)) modelProblems.push(problem)
        }
      }
      const problems = [...unavailable, ...modelProblems]
      if (problems.length > 0) {
        return { status: 400, body: { error: problems.join(' '), problems } }
      }
    }
    const namedEfforts = new Map()
    const namedParents = new Map()
    for (const sub of Array.isArray(ladderInput?.subs) ? ladderInput.subs : []) {
      if (!sub || typeof sub !== 'object' || typeof sub.id !== 'string') continue
      if (Object.hasOwn(sub, 'effort')) namedEfforts.set(sub.id, sub.effort)
      if (typeof sub.parent === 'string') namedParents.set(sub.id, sub.parent)
    }
    const savedEfforts = new Map()
    const savedModes = new Map()
    const savedHarnesses = new Map()
    const savedRaw = main.getLadder()
    for (const sub of Array.isArray(savedRaw?.subs) ? savedRaw.subs : []) {
      if (!sub || typeof sub !== 'object' || typeof sub.id !== 'string') continue
      if (typeof sub.effort === 'string' && sub.effort.trim()) savedEfforts.set(sub.id, sub.effort.trim())
      if (typeof sub.mode === 'string' && sub.mode.trim()) savedModes.set(sub.id, sub.mode.trim())
      const oldHarness = harnessFor(sub)
      if (oldHarness) savedHarnesses.set(sub.id, oldHarness)
    }
    const effortProblems = []
    const savedSubs = next.ladder.subs.map((sub) => {
      const harness = harnessFor(sub)
      const levels = HARNESS_EFFORTS[harness]?.length ? HARNESS_EFFORTS[harness] : HARNESS_EFFORTS.opencode
      const previous = previousById.get(sub.id)
      const createdBy = previous?.createdBy ?? (!previous ? actor : null)
      const parent = actor ? previous?.parent ?? (!previous ? actor : null) : namedParents.get(sub.id) ?? previous?.parent
      const restricted = !previous && actor && previousById.get(actor)?.restricted ? true : sub.restricted
      let nextSub = {
        ...sub,
        ...(parent ? { parent } : {}),
        ...(createdBy ? { createdBy } : {}),
        restricted,
        setBy: actor ? previous?.setBy ?? 'orchestrator' : sub.setBy,
      }
      if (namedEfforts.has(sub.id) && (!actor || !previous)) {
        const named = namedEfforts.get(sub.id)
        if (named === null) {
          nextSub = { ...nextSub, effort: null }
        } else {
          const value = typeof named === 'string' ? named.trim() : ''
          if (!value || !levels.includes(value)) {
            if (!effortProblems.includes(EFFORT_PROBLEM)) effortProblems.push(EFFORT_PROBLEM)
          } else {
            nextSub = { ...nextSub, effort: value }
          }
        }
      } else {
        const kept = savedEfforts.get(sub.id)
        if (kept && levels.includes(kept)) nextSub = { ...nextSub, effort: kept }
        else if (actor && previous?.effort === null) nextSub = { ...nextSub, effort: null }
      }
      const previousHarness = savedHarnesses.get(sub.id)
      const keptMode =
        previousHarness && previousHarness !== harness
          ? defaultMode(harness)
          : savedModes.get(sub.id) ?? null
      const validMode = keptMode && modesFor(harness).some((entry) => entry.id === keptMode) ? keptMode : null
      return validMode ? { ...nextSub, mode: validMode } : nextSub
    })
    if (effortProblems.length > 0) {
      return { status: 400, body: { error: effortProblems.join(' '), problems: effortProblems } }
    }
    const ladder = { ...next.ladder, subs: savedSubs }
    if (!actor) {
      const before = seatContext(current)
      const after = seatContext(ladder)
      const beforeById = new Map(before.tree.map((node) => [node.id, node]))
      const afterById = new Map(after.tree.map((node) => [node.id, node]))
      for (const sub of ladder.subs) {
        if (sub.parent) sub.parent = afterById.get(sub.id).parent
      }
      const moved = after.tree.filter((node) => {
        if (!node.active || (node.kind !== 'lane' && node.kind !== 'sub')) return false
        const old = beforeById.get(node.id)
        return !old || levelOf(before.tree, old) !== levelOf(after.tree, node)
      })
      for (const node of moved) node.active = false
      for (const node of moved) {
        const seat = seatCheck({ ...after, actor: { owner: true }, action: 'turnOn', target: node.id })
        if (!seat.ok) return { status: seat.status ?? 409, body: { error: seat.reason } }
        const problem = overRingProblem(body, seat.overRing)
        if (problem) return { status: 409, body: problem }
        node.active = true
      }
    }
    if (effortOnlyOnWorkingSub(ladder)) return { status: 409, body: { error: COMPACT_RUNNING_PROBLEM } }
    if (!main.setLadder(ladder)) return { status: 500, body: { error: 'The bridge could not save the ladder.' } }
    sync()
    onNotice?.({ topic: 'agents' })
    onNotice?.({ topic: 'family' })
    if (actor && typeof onSeatAction === 'function') {
      const added = ladder.subs.filter((sub) => !previousById.has(sub.id))
      if (added.length > 0) {
        const after = seatContext(ladder)
        for (const sub of added) {
          const node = after.tree.find((item) => item.id === sub.id)
          const ring = node ? levelOf(after.tree, node) : 1
          const summary = ringSummary({ ...after, depth: Math.max(after.depth, ring + 1) }).find((row) => row.ring === ring)
          try {
            onSeatAction(actor, formatSeatAction({
              action: 'addSub',
              key: sub.id,
              name: node?.label || sub.name || sub.id,
              ring,
              taken: summary?.taken ?? 0,
              limit: summary?.limit ?? null,
            }))
          } catch {}
        }
      }
    }
    return { status: 200, body: { ladder } }
  }

  function methodNotAllowed(req, res) {
    sendJson(req, res, 405, { error: 'Method not allowed.' })
    return true
  }

  async function handle(req, res, url) {
    const path = url.pathname
    const method = req.method ?? 'GET'
    const page = Boolean(req.headers.origin)
    const tokenHeader = req.headers['x-machineroom-orchestrator']
    const token = typeof tokenHeader === 'string' ? tokenHeader.trim() : Array.isArray(tokenHeader) ? tokenHeader[0].trim() : ''
    if (path === '/api/orchestrators') {
      if (method !== 'GET') return methodNotAllowed(req, res)
      sendJson(req, res, 200, list())
      return true
    }
    if (path === '/api/orchestrator') {
      if (method !== 'GET') return methodNotAllowed(req, res)
      const instance = find(url.searchParams.get('id'))
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const payload = instance.answer()
      sendJson(req, res, 200, { ...payload, seats: seatSummaryFor(payload.id) })
      return true
    }
    if (path === '/api/orchestrator/commands') {
      if (method !== 'GET') return methodNotAllowed(req, res)
      const instance = find(url.searchParams.get('id'))
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      sendJson(req, res, 200, { commands: instance.commands() })
      return true
    }
    if (path === '/api/orchestrator/messages/status') {
      if (method !== 'GET') return methodNotAllowed(req, res)
      const laneHeader = req.headers['x-machineroom-lane']
      const laneValue = typeof laneHeader === 'string' ? laneHeader.trim() : Array.isArray(laneHeader) ? laneHeader[0].trim() : ''
      const out = messageStatus(url.searchParams.get('id'), page, token, laneValue)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/messages') {
      const laneHeader = req.headers['x-machineroom-lane']
      const laneValue = typeof laneHeader === 'string' ? laneHeader.trim() : Array.isArray(laneHeader) ? laneHeader[0].trim() : ''
      if (method === 'GET') {
        const out = laneInbox(page, token, laneValue)
        sendJson(req, res, out.status, out.body)
        return true
      }
      if (method !== 'POST') return methodNotAllowed(req, res)
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const out = await message(body, page, token, laneValue)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/failover') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      const laneHeader = req.headers['x-machineroom-lane']
      const laneValue = typeof laneHeader === 'string' ? laneHeader.trim() : Array.isArray(laneHeader) ? laneHeader[0].trim() : ''
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const out = takeOver(body, page, token, laneValue)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/stop') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      const actor = page ? null : idForToken(token)
      if (!page && !actor) {
        sendJson(req, res, 403, { error: NO_TOKEN_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (actor && actor !== ORCHESTRATOR_KEY && Object.hasOwn(body, 'id') && body.id !== actor) {
        sendJson(req, res, 403, { error: 'A sub can only stop itself.' })
        return true
      }
      const instance = find(actor && actor !== ORCHESTRATOR_KEY ? actor : body.id)
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.stop(body)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/stop-tree') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const out = await stopTree(body, page, token)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/compact') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_COMPACT_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id)
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.compact(body)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/autocompact') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_AUTOCOMPACT_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id)
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.setAutocompact(body)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/model') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_MODEL_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id)
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.setModel(body)
      if (out.status === 200) saveSubSettings(body.id, instance)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/harness') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_HARNESS_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id)
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.setHarness(body)
      if (out.status === 200) saveSubSettings(body.id, instance)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/mode') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_MODE_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id)
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.setMode(body)
      if (out.status === 200) saveSubSettings(body.id, instance)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/approvals') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (page) {
        sendJson(req, res, 403, { error: PAGE_APPROVAL_PROBLEM })
        return true
      }
      const actor = idForToken(token)
      if (!actor) {
        sendJson(req, res, 403, { error: NO_TOKEN_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.id !== undefined && body.id !== null && body.id !== '' && body.id !== actor) {
        sendJson(req, res, 403, { error: NO_TOKEN_PROBLEM })
        return true
      }
      const instance = instances.get(actor)
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const tool = typeof body.tool === 'string' ? body.tool.trim() : ''
      if (!tool) {
        sendJson(req, res, 400, { error: APPROVAL_TOOL_PROBLEM })
        return true
      }
      const raw = typeof body.input === 'string' ? body.input : JSON.stringify(body.input ?? {})
      const masked = maskKeys(raw)
      if (masked.count > 0 && typeof onMasked === 'function') {
        try {
          onMasked(masked.count)
        } catch {}
      }
      const waiting = instance.requestApproval({ tool, input: masked.text.slice(0, APPROVAL_INPUT_LIMIT) })
      if (waiting === null) {
        sendJson(req, res, 429, { error: APPROVAL_LIMIT_PROBLEM })
        return true
      }
      sendJson(req, res, 200, await waiting)
      return true
    }
    const approvalMatch = /^\/api\/orchestrator\/approvals\/([^/?#]+)$/.exec(path)
    if (approvalMatch) {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_ANSWER_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: CONFIRM_APPROVAL_PROBLEM })
        return true
      }
      if (typeof body.allow !== 'boolean') {
        sendJson(req, res, 400, { error: APPROVAL_ALLOW_PROBLEM })
        return true
      }
      const instance = find(body.id)
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const approvalId = decodePathPart(approvalMatch[1], req, res, sendJson)
      if (approvalId === null) return true
      const out = instance.answerApproval({ approvalId, allow: body.allow })
      if (!out) {
        sendJson(req, res, 404, { error: NO_APPROVAL_PROBLEM })
        return true
      }
      sendJson(req, res, 200, out)
      return true
    }
    if (path === '/api/orchestrator/effort') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_EFFORT_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id)
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.setEffort(body)
      if (out.status === 200) saveSubSettings(body.id, instance)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/sessions') {
      if (method !== 'GET') return methodNotAllowed(req, res)
      const instance = find(url.searchParams.get('id'))
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      sendJson(req, res, 200, {
        current: instance.currentSessionInfo(),
        sessions: instance.listSessions(),
      })
      return true
    }
    if (path === '/api/orchestrator/sessions/new') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_SESSION_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id || url.searchParams.get('id'))
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.newSession(body)
      sendJson(req, res, out.status, out.body)
      return true
    }
    if (path === '/api/orchestrator/sessions/branch') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_SESSION_PROBLEM })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id || url.searchParams.get('id'))
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.branchSession(body)
      sendJson(req, res, out.status, out.body)
      return true
    }
    const openMatch = /^\/api\/orchestrator\/sessions\/([^/?#]+)\/open$/.exec(path)
    if (openMatch) {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_SESSION_PROBLEM })
        return true
      }
      const sid = decodePathPart(openMatch[1], req, res, sendJson)
      if (sid === null) return true
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id || url.searchParams.get('id'))
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.openSession(sid, body)
      sendJson(req, res, out.status, out.body)
      return true
    }
    const deleteMatch = /^\/api\/orchestrator\/sessions\/([^/?#]+)\/delete$/.exec(path)
    if (deleteMatch) {
      if (method !== 'POST') return methodNotAllowed(req, res)
      if (!page) {
        sendJson(req, res, 403, { error: OWNER_SESSION_PROBLEM })
        return true
      }
      const sid = decodePathPart(deleteMatch[1], req, res, sendJson)
      if (sid === null) return true
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const instance = find(body.id || url.searchParams.get('id'))
      if (!instance) {
        sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
        return true
      }
      const out = instance.deleteSession(sid, body)
      sendJson(req, res, out.status, out.body)
      return true
    }
    const sessionMatch = /^\/api\/orchestrator\/sessions\/([^/?#]+)$/.exec(path)
    if (sessionMatch) {
      const sid = decodePathPart(sessionMatch[1], req, res, sendJson)
      if (sid === null) return true
      if (method === 'GET') {
        const instance = find(url.searchParams.get('id'))
        if (!instance) {
          sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
          return true
        }
        const out = instance.getSession(sid)
        sendJson(req, res, out.status, out.body)
        return true
      }
      if (method === 'POST') {
        if (!page) {
          sendJson(req, res, 403, { error: OWNER_SESSION_PROBLEM })
          return true
        }
        const body = await readJsonBody(req, res)
        if (body === null) return true
        const instance = find(body.id || url.searchParams.get('id'))
        if (!instance) {
          sendJson(req, res, 404, { error: NO_ORCHESTRATOR_PROBLEM })
          return true
        }
        const out = instance.updateSession(sid, body)
        sendJson(req, res, out.status, out.body)
        return true
      }
      return methodNotAllowed(req, res)
    }
    if (path === '/api/orchestrator/ladder') {
      if (method !== 'POST') return methodNotAllowed(req, res)
      const body = await readJsonBody(req, res)
      if (body === null) return true
      const out = ladderChange(body, page, token)
      sendJson(req, res, out.status, out.body)
      return true
    }
    return false
  }

  function onFrame(frame) {
    let preloadedRecord = undefined
    if (frame?.type === 'heartbeat.run.status') {
      const status = frame.payload?.status
      if (status === 'succeeded' || status === 'failed') {
        const runId = typeof frame.payload?.runId === 'string' ? frame.payload.runId : ''
        const runName = runId.startsWith('run-') ? runId.slice(4) : ''
        if (runName) {
          const wanted = pathKey(join(folder, `${runName}.log`))
          preloadedRecord = sharedCache.read().get(wanted) ?? null
        }
      }
    }
    for (const instance of instances.values()) instance.onFrame(frame, preloadedRecord)
  }

  function close() {
    stopped = true
    for (const instance of instances.values()) instance.close()
    instances.clear()
    configs.clear()
  }

  sync()

  return {
    main,
    handle,
    message,
    stopTree,
    attachRuns,
    endLaneTicket,
    hasLiveBackup: (ticket, held) => Boolean(liveBackup(ticket, held)),
    isSectorStopping,
    isLaneStopping,
    list,
    subs,
    sector,
    sectorForLane,
    find,
    token,
    idForToken,
    placeCreatedLane,
    onFrame,
    close,
    ladderChange,
    recordAgentMessage,
    getLadder: () => readSaved().ladder,
  }
}
