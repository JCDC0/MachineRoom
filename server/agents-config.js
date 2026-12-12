import { execFileSync } from 'node:child_process'
import { BYPASS_PROBLEM, isOwnerRequest, sendOwnerRequired } from './owner-auth.js'
import { clearHarnessChecks, harnessStatus, HARNESS_OFF_PROBLEM, readHarnessSettings, updateHarnessSettings } from './harness-settings.js'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { projectLanesFileFor, readHiddenLanes, writeHiddenLanes } from './active-lanes.js'
import { readEndpoints } from './endpoints.js'
import { MODELS, modelsFor } from './models.js'
import { programPath } from './programPath.js'
import { readLanes, runsFolder } from './lanes-source.js'
import { cachedRunRecords } from './runs.js'
import { defaultMode, laneModesFor, legacyMode } from '../src/control/modes.js'
import { harnessByKey } from '../src/harnesses/index.js'
import { harnessUnavailableProblem, modelUnavailableProblem } from './model-list.js'
import { machineroomModels, modelAllowed, readHarnessModelsCache } from './harness-models.js'
import { probeHarness } from './harness-probe.js'
import { fallbackProblem } from '../src/briefs/run.js'
import { familySeatsFor, seatActor } from './family.js'
import { formatSeatAction, levelOf, overRingProblem, ringSummary, seatCheck } from './seats.js'

const MAX_AGENTS = 30
export const HARNESS_KEYS = ['claude', 'opencode', 'agy', 'acp', 'machineroom', 'codex', 'copilot', 'hermes']

const HARNESS_NAMES = {
  claude: 'Claude Code',
  opencode: 'OpenCode',
  agy: 'AGY',
  acp: 'ACP',
  machineroom: 'MachineRoom',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  hermes: 'Hermes',
}

export const HARNESS_EFFORTS = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  opencode: ['low', 'medium', 'high', 'max'],
  agy: [],
  acp: [],
  machineroom: [],
  codex: ['low', 'medium', 'high', 'xhigh'],
  copilot: ['low', 'medium', 'high', 'xhigh', 'max'],
}

export const CONFIRM_CREATE_PROBLEM = 'Confirm creating the lane first.'
const CONFIRM_UPDATE_PROBLEM = 'Confirm updating the lane first.'
const CONFIRM_DELETE_PROBLEM = 'Confirm deleting the lane first.'
export const NAME_LENGTH_PROBLEM = 'The lane name must be 1 to 40 characters.'
const MAX_AGENTS_PROBLEM = 'At most 30 custom agents are allowed.'
export const LANES_JSON_DELETE_PROBLEM = 'A lane from lanes.json cannot be deleted; make it inactive instead.'
export const LANES_JSON_UPDATE_PROBLEM = 'A lane from lanes.json cannot be updated.'

export { harnessUnavailableProblem, modelAllowed, modelUnavailableProblem }

export function effortUnavailableProblem(effort, harness) {
  return `The effort ${effort} is not available for ${harness}.`
}

export function laneRunningProblem(lane) {
  return `The lane ${lane} is running.`
}

function laneNotFoundProblem(lane) {
  return `The lane ${lane} was not found.`
}

const VARIABLE = /%([A-Za-z_][A-Za-z0-9_]*)%/g
const CODEX_VERSION_FOLDER = /^[0-9a-f]{16}$/i
const CODEX_PACKAGE_FOLDER = /^OpenAI\.Codex_(\d+(?:\.\d+)*)_[^_\\/]+__[^_\\/]+$/i
const WINDOWS_PACKAGE_REG_KEY = 'HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\Repository\\Packages'

function expand(bin, env) {
  let missing = ''
  const text = String(bin).replace(VARIABLE, (whole, name) => {
    const value = env?.[name]
    if (typeof value !== 'string' || value === '') {
      missing = name
      return whole
    }
    return value
  })
  return { text, missing }
}

function isProgram(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function envValue(env, ...names) {
  if (!env || typeof env !== 'object') return ''
  for (const name of names) {
    const value = env[name]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

function isInsideFolder(parentReal, childReal) {
  const inside = relative(parentReal, childReal)
  return Boolean(inside) && !isAbsolute(inside) && !inside.split(/[\\/]+/).includes('..')
}

function readCodexCandidate(folderDir, programParts, parentReal, { statFile, lstatFile, realPath }) {
  const program = join(folderDir, ...programParts)
  try {
    const folderStat = lstatFile(folderDir)
    if (folderStat.isSymbolicLink() || !folderStat.isDirectory()) return null
    const resolvedFolder = realPath(folderDir)
    if (parentReal && !isInsideFolder(parentReal, resolvedFolder)) return null
    const linkStat = lstatFile(program)
    if (linkStat.isSymbolicLink() || !linkStat.isFile()) return null
    const resolvedProgram = realPath(program)
    if (!isInsideFolder(resolvedFolder, resolvedProgram)) return null
    const file = statFile === statSync ? linkStat : statFile(program)
    const modified = Number(file.mtimeMs)
    if (!file.isFile() || !Number.isFinite(modified)) return null
    return { program, modified }
  } catch {
    return null
  }
}

function comparePackageVersions(a, b) {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function packagedCodexNamesFromRegistry(env) {
  const systemRoot = envValue(env, 'SystemRoot', 'SYSTEMROOT') || process.env.SystemRoot || 'C:\\Windows'
  const regExe = join(systemRoot, 'System32', 'reg.exe')
  try {
    const output = execFileSync(regExe, ['query', WINDOWS_PACKAGE_REG_KEY, '/f', 'OpenAI.Codex_', '/k'], {
      encoding: 'utf8',
      timeout: 2000,
      windowsHide: true,
    })
    const names = []
    for (const rawLine of String(output ?? '').split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line.startsWith('HKEY_')) continue
      const slash = line.lastIndexOf('\\')
      if (slash === -1) continue
      const name = line.slice(slash + 1)
      if (CODEX_PACKAGE_FOLDER.test(name)) names.push(name)
    }
    return names
  } catch {
    return []
  }
}

function newestBinProgram(env, deps) {
  if (typeof env?.LOCALAPPDATA !== 'string' || env.LOCALAPPDATA === '') return null
  const binDir = join(env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin')
  let folders
  let realBinDir
  try {
    const binStat = deps.lstatFile(binDir)
    if (binStat.isSymbolicLink() || !binStat.isDirectory()) return null
    folders = deps.listDir(binDir)
    realBinDir = deps.realPath(binDir)
  } catch {
    return null
  }
  if (!Array.isArray(folders)) return null
  let newest = null
  for (const folder of folders) {
    if (typeof folder !== 'string' || !CODEX_VERSION_FOLDER.test(folder)) continue
    const candidate = readCodexCandidate(join(binDir, folder), ['codex.exe'], realBinDir, deps)
    if (candidate && (!newest || candidate.modified > newest.modified)) newest = candidate
  }
  return newest
}

function newestPackageProgram(env, deps) {
  let best = null
  const programFiles = envValue(env, 'ProgramFiles', 'PROGRAMFILES', 'ProgramW6432')
  if (programFiles) {
    const windowsAppsDir = join(programFiles, 'WindowsApps')
    let appsStat = null
    try {
      appsStat = deps.lstatFile(windowsAppsDir)
    } catch {
      appsStat = null
    }
    if (appsStat && !appsStat.isSymbolicLink() && appsStat.isDirectory()) {
      let realWindowsApps = null
      try {
        realWindowsApps = deps.realPath(windowsAppsDir)
      } catch {
        realWindowsApps = null
      }
      let entries = null
      try {
        entries = deps.listDir(windowsAppsDir)
      } catch {
        entries = deps.listDir === readdirSync && process.platform === 'win32'
          ? packagedCodexNamesFromRegistry(env)
          : null
      }
      if (Array.isArray(entries)) {
        const packages = []
        for (const folder of entries) {
          if (typeof folder !== 'string') continue
          const match = CODEX_PACKAGE_FOLDER.exec(folder)
          if (match) packages.push({ folder, version: match[1] })
        }
        packages.sort((a, b) => comparePackageVersions(b.version, a.version))
        for (const entry of packages) {
          if (best && comparePackageVersions(entry.version, best.version) < 0) break
          const candidate = readCodexCandidate(
            join(windowsAppsDir, entry.folder),
            ['app', 'resources', 'codex.exe'],
            realWindowsApps,
            deps,
          )
          if (candidate && (!best || candidate.modified > best.modified)) {
            best = { ...candidate, version: entry.version }
          }
        }
      }
    }
  }
  const appDir = envValue(env, 'CODEX_APP_DIR')
  if (appDir) {
    const envCandidate = readCodexCandidate(appDir, ['app', 'resources', 'codex.exe'], null, deps)
    if (envCandidate && (!best || envCandidate.modified >= best.modified)) {
      best = { ...envCandidate, version: best?.version ?? '' }
    }
  }
  return best ? { program: best.program, modified: best.modified } : null
}

export function codexAppProgram({
  env = process.env,
  platform = process.platform,
  listDir = readdirSync,
  statFile = statSync,
  lstatFile = lstatSync,
  realPath = realpathSync.native,
} = {}) {
  if (platform !== 'win32') return null
  const deps = { listDir, statFile, lstatFile, realPath }
  const binCandidate = newestBinProgram(env, deps)
  const packageCandidate = newestPackageProgram(env, deps)
  if (!packageCandidate) return binCandidate?.program ?? null
  if (!binCandidate) return packageCandidate.program
  return packageCandidate.modified >= binCandidate.modified ? packageCandidate.program : binCandidate.program
}

export function codexProgramFor(harness, bin, { env = process.env, platform = process.platform } = {}) {
  if (harness !== 'codex') return null
  if (bin !== undefined && bin !== null && bin !== '' && bin !== 'codex') return null
  if (programPath('codex', { env, platform })) return null
  return codexAppProgram({ env, platform })
}

export function isHarnessAvailable(harnessKey, { lanes = {}, env = process.env, platform = process.platform, endpoints = [], runsFolder = null } = {}) {
  if (harnessKey === 'machineroom') {
    if (Array.isArray(endpoints) && endpoints.length > 0) return true
    const key = env?.MACHINEROOM_API_KEY
    const fallback = env?.OPENROUTER_API_KEY
    return (typeof key === 'string' && key.trim() !== '') || (typeof fallback === 'string' && fallback.trim() !== '')
  }

  let laneBin = runsFolder ? readHarnessSettings(runsFolder).programs[harnessKey] : null
  for (const lane of Object.values(lanes ?? {})) {
    if (!laneBin && lane?.cli?.harness === harnessKey && typeof lane?.cli?.bin === 'string') {
      laneBin = lane.cli.bin
      break
    }
  }
  const descriptor = Object.hasOwn(harnessByKey, harnessKey) ? harnessByKey[harnessKey] : null
  if (!laneBin && typeof descriptor?.defaultProgram === 'string' && descriptor.defaultProgram !== '') {
    laneBin = descriptor.defaultProgram
  }

  if (laneBin) {
    const { text, missing } = expand(laneBin, env)
    if (missing) return false
    if (isAbsolute(text) || text.includes('/') || text.includes('\\')) {
      return isProgram(text)
    }
    const endings = platform === 'win32' && !/\.(exe|com)$/i.test(text) ? [text, `${text}.exe`, `${text}.com`] : [text]
    for (const name of endings) {
      if (programPath(name, { env, platform })) return true
    }
    if (harnessKey === 'codex' && text === 'codex' && codexAppProgram({ env, platform })) return true
    return false
  }

  const endings = platform === 'win32' && !/\.(exe|com)$/i.test(harnessKey) ? [harnessKey, `${harnessKey}.exe`, `${harnessKey}.com`] : [harnessKey]
  for (const name of endings) {
    if (programPath(name, { env, platform })) return true
  }
  return false
}

export function listHarnesses({ lanes = {}, env = process.env, platform = process.platform, runsFolder = null } = {}) {
  const endpoints = runsFolder ? readEndpoints(runsFolder) : []
  const staticModels = runsFolder ? modelsFor(runsFolder) : MODELS
  const cache = runsFolder ? readHarnessModelsCache(runsFolder) : {}
  return HARNESS_KEYS.map((key) => {
    if (key === 'machineroom') {
      return {
        key,
        name: HARNESS_NAMES[key] ?? key,
        available: isHarnessAvailable(key, { lanes, env, platform, endpoints, runsFolder }),
        models: runsFolder ? machineroomModels(runsFolder, env).models : [],
        efforts: [...(HARNESS_EFFORTS[key] ?? [])],
      }
    }
    const seen = new Set()
    const models = []
    for (const m of staticModels) {
      if (m.harness === key && !seen.has(m.id)) {
        seen.add(m.id)
        models.push({ id: m.id, label: m.label })
      }
    }
    const cachedEntry = Object.hasOwn(cache, key) ? cache[key] : null
    if (cachedEntry && Array.isArray(cachedEntry.models)) {
      for (const m of cachedEntry.models) {
        if (m?.id && !seen.has(m.id)) {
          seen.add(m.id)
          models.push({ id: m.id, label: m.label || m.id })
        }
      }
    }
    return {
      key,
      name: HARNESS_NAMES[key] ?? key,
      available: isHarnessAvailable(key, { lanes, env, platform, endpoints, runsFolder }),
      models,
      efforts: [...(HARNESS_EFFORTS[key] ?? [])],
    }
  })
}

function agentsConfigFile(runsDir) {
  return join(runsDir, 'agents.json')
}

function readRemovedList(value) {
  if (!Array.isArray(value)) return []
  const list = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const key = entry.trim()
    if (!key || key === 'orchestrator' || list.includes(key)) continue
    list.push(key)
  }
  return list
}

function keyParts(key) {
  const text = typeof key === 'string' ? key.trim() : ''
  if (HARNESS_KEYS.includes(text)) return { harness: text, number: 1 }
  const match = /^([a-z][a-z0-9]*?)-?(\d+)$/.exec(text)
  if (!match || !HARNESS_KEYS.includes(match[1])) return null
  return { harness: match[1], number: Number(match[2]) }
}

function raiseAllocated(allocated, harness, number) {
  if (!Number.isInteger(number) || number < 1) return
  if (number > (allocated[harness] ?? 0)) allocated[harness] = number
}

function readAllocatedList(value) {
  const allocated = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return allocated
  for (const [harness, number] of Object.entries(value)) {
    if (!harness || !Number.isInteger(number) || number < 1) continue
    allocated[harness] = number
  }
  return allocated
}

function allocatedFromEntries(agents) {
  const allocated = {}
  for (const agent of agents ?? []) {
    const parts = keyParts(agent?.key)
    if (parts) raiseAllocated(allocated, parts.harness, parts.number)
  }
  return allocated
}

function allocatedFromRecords(runsDir) {
  const allocated = {}
  let records = []
  try {
    records = cachedRunRecords(join(runsDir, 'runs.jsonl'))
  } catch {
    return allocated
  }
  for (const record of records) {
    const parts = keyParts(record?.lane)
    if (parts) raiseAllocated(allocated, parts.harness, parts.number)
  }
  return allocated
}

function mergedAllocated(...lists) {
  const merged = {}
  for (const allocated of lists) {
    for (const [harness, number] of Object.entries(allocated ?? {})) {
      raiseAllocated(merged, harness, number)
    }
  }
  return merged
}

export function readAgentsConfig(runsDir) {
  const file = agentsConfigFile(runsDir)
  try {
    if (!existsSync(file)) return { agents: [], removed: [], allocated: allocatedFromRecords(runsDir) }
    const text = readFileSync(file, 'utf8')
    const parsed = JSON.parse(text)
    if (parsed && Array.isArray(parsed.agents)) {
      const agents = parsed.agents.filter(
        (a) => a && typeof a === 'object' && typeof a.key === 'string' && a.key.trim()
      )
      return {
        agents,
        removed: readRemovedList(parsed.removed),
        allocated: mergedAllocated(
          readAllocatedList(parsed.allocated),
          allocatedFromEntries(agents),
          allocatedFromRecords(runsDir)
        ),
      }
    }
    return { agents: [], removed: [], allocated: allocatedFromRecords(runsDir) }
  } catch {
    return { agents: [], removed: [], allocated: allocatedFromRecords(runsDir) }
  }
}

export function saveAgentsConfig(runsDir, config, { rename = renameSync } = {}) {
  const file = agentsConfigFile(runsDir)
  mkdirSync(dirname(file), { recursive: true })
  const content = `${JSON.stringify(config, null, 2)}\n`
  const temporary = `${file}.tmp`
  writeFileSync(temporary, content, 'utf8')
  try {
    rename(temporary, file)
  } catch {
    writeFileSync(file, content, 'utf8')
  } finally {
    try {
      unlinkSync(temporary)
    } catch {}
  }
}

export function nextFreeKey(harness, lanesJson = {}, existingAgents = [], allocated = {}) {
  const prefix = `${harness}-`
  const regex = new RegExp(`^${harness}-?(\\d+)$`)
  const allKeys = new Set([
    ...Object.keys(lanesJson ?? {}),
    ...(existingAgents ?? []).map((a) => a?.key).filter(Boolean),
  ])
  let highest = 0

  for (const key of allKeys) {
    if (key === harness) {
      highest = Math.max(highest, 1)
      continue
    }
    const match = regex.exec(key)
    if (match) highest = Math.max(highest, Number(match[1]))
  }

  const kept = Number(allocated?.[harness])
  if (Number.isInteger(kept) && kept > highest) highest = kept

  let num = highest + 1
  while (allKeys.has(`${prefix}${num}`)) {
    num += 1
  }
  return `${prefix}${num}`
}

function endpointModelId(endpoint, model) {
  const wanted = typeof model === 'string' ? model.trim() : ''
  if (!endpoint || wanted === '') return ''
  const prefix = `${endpoint.name}/`
  if (wanted.startsWith(prefix)) return endpoint.models.includes(wanted.slice(prefix.length)) ? wanted : ''
  return endpoint.models.includes(wanted) ? `${prefix}${wanted}` : ''
}

function laneEndpointProblem(harness, name) {
  if (harness !== 'machineroom') return 'Only a MachineRoom lane can name an endpoint.'
  return `The endpoint ${name} was not found.`
}

export function buildMadeLane(agent, lanesJson = {}) {
  let template = null
  for (const [laneKey, lane] of Object.entries(lanesJson ?? {})) {
    if (laneKey === 'orchestrator') continue
    if (lane?.cli?.harness === agent.harness) {
      template = lane
      break
    }
  }
  if (!template && lanesJson?.orchestrator?.cli?.harness === agent.harness) {
    template = lanesJson.orchestrator
  }
  const descriptor = Object.hasOwn(harnessByKey, agent.harness) ? harnessByKey[agent.harness] : null

  const cli = template?.cli
    ? { ...template.cli, model: agent.model }
    : {
        harness: agent.harness,
        bin: descriptor?.defaultProgram ?? agent.harness,
        model: agent.model,
      }
  delete cli.network
  if (agent.mode) cli.mode = agent.mode
  else delete cli.mode
  if (agent.bin) cli.bin = agent.bin
  if (agent.endpoint) cli.endpoint = agent.endpoint
  else delete cli.endpoint

  return {
    key: agent.key,
    name: agent.name,
    harness: template?.harness ?? descriptor?.laneName ?? agent.harness,
    custom: true,
    model: agent.model,
    effort: agent.effort ?? null,
    reasoning: agent.effort ?? null,
    cli,
    notes: template?.notes ? [...template.notes] : [],
    ...(typeof agent.fallback === 'string' && agent.fallback.trim() ? { fallback: agent.fallback.trim() } : {}),
    createdAt: agent.createdAt,
    ...(agent.createdBy ? { createdBy: agent.createdBy } : {}),
  }
}

export function readAllLanes(options = {}) {
  let runsDir
  let lanesJson
  let agentsList

  if (typeof options === 'string') {
    runsDir = runsFolder()
  } else if (options && typeof options === 'object') {
    runsDir = options.runsFolder ?? runsFolder()
    lanesJson = options.lanesJson
    agentsList = options.agents
  } else {
    runsDir = runsFolder()
  }

  const base = lanesJson ?? readLanes()
  const config = readAgentsConfig(runsDir)
  const agents = agentsList ?? config.agents

  const all = {}
  for (const [key, lane] of Object.entries(base ?? {})) {
    all[key] = lane
  }
  for (const agent of agents) {
    if (agent && typeof agent.key === 'string' && agent.key) {
      all[agent.key] = buildMadeLane(agent, base)
    }
  }
  return all
}

export function moveRemovedLanesToProject({ projectRoot, runsFolder: folder = runsFolder(), print = console.log } = {}) {
  const config = readAgentsConfig(folder)
  const moved = config.removed
  if (moved.length === 0) return { moved: [], hidden: [] }
  const file = projectLanesFileFor(projectRoot ?? process.cwd(), folder)
  const hidden = readHiddenLanes(file)
  for (const key of moved) {
    if (!hidden.includes(key)) hidden.push(key)
  }
  writeHiddenLanes(file, hidden)
  saveAgentsConfig(folder, { agents: config.agents, removed: [], allocated: config.allocated })
  if (typeof print === 'function') {
    print(`Moved ${moved.join(', ')} from the removed list to this project's hidden lanes.`)
  }
  return { moved, hidden }
}

export function createAgentLane(body, {
  runsFolder: runsDir,
  lanes = {},
  env = process.env,
  activeLanes = null,
  notify = null,
  actor = { owner: true },
  seatContext = null,
} = {}) {
  if (body?.confirmed !== true) {
    return { ok: false, status: 400, error: CONFIRM_CREATE_PROBLEM }
  }

  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 40) {
    return { ok: false, status: 400, error: NAME_LENGTH_PROBLEM }
  }

  const harness = typeof body?.harness === 'string' ? body.harness.trim() : ''
  const mode = body?.mode ?? ''
  if (!actor.owner && (mode || legacyMode(harness)) === 'bypass') {
    return { ok: false, status: 403, error: BYPASS_PROBLEM }
  }
  const baseLanes = typeof lanes === 'function' ? lanes() : (lanes ?? {})
  const runs = runsDir ?? runsFolder()
  const endpoints = readEndpoints(runs)
  const settings = readHarnessSettings(runs)
  if (settings.off.includes(harness)) return { ok: false, status: 400, error: HARNESS_OFF_PROBLEM }
  let endpoint = null
  if (body?.endpoint !== undefined && body?.endpoint !== null && String(body.endpoint).trim() !== '') {
    const endpointName = String(body.endpoint).trim()
    endpoint = harness === 'machineroom' ? endpoints.find((entry) => entry.name === endpointName) ?? null : null
    if (!endpoint) {
      return { ok: false, status: 400, error: laneEndpointProblem(harness, endpointName) }
    }
  }
  const available = HARNESS_KEYS.includes(harness) && isHarnessAvailable(harness, { lanes: baseLanes, env, endpoints, runsFolder: runs })
  if (!available) {
    return { ok: false, status: 400, error: harnessUnavailableProblem(harness) }
  }

  let model = typeof body?.model === 'string' ? body.model.trim() : ''
  if (endpoint) {
    model = endpointModelId(endpoint, model)
    if (model === '') {
      return { ok: false, status: 400, error: modelUnavailableProblem(body?.model, harness) }
    }
  } else if ((model || harness === 'machineroom') && !modelAllowed(harness, model, runs)) {
    return { ok: false, status: 400, error: modelUnavailableProblem(body?.model, harness) }
  }

  if (mode !== '' && (typeof mode !== 'string' || !(mode === 'choice' ? defaultMode(harness) !== null : laneModesFor(harness).some((item) => item.id === mode)))) {
    return { ok: false, status: 400, error: `The mode ${mode} is not available for ${harness}.` }
  }

  const allowedEfforts = HARNESS_EFFORTS[harness] ?? []
  let effort = null
  if (body?.effort !== undefined && body?.effort !== null && body?.effort !== '') {
    const effortText = String(body.effort).trim()
    if (!allowedEfforts.includes(effortText)) {
      return { ok: false, status: 400, error: effortUnavailableProblem(body.effort, harness) }
    }
    effort = effortText
  }

  const { agents, removed, allocated } = readAgentsConfig(runs)
  if (agents.length >= MAX_AGENTS) {
    return { ok: false, status: 400, error: MAX_AGENTS_PROBLEM }
  }

  const seat = seatContext ? seatCheck({ ...seatContext, actor, action: 'createLane', harness }) : { on: true }
  if (seat.ok === false) return { ok: false, status: 409, error: seat.reason }
  const overRing = overRingProblem(body, seat.overRing)
  if (overRing) return { ok: false, status: 409, ...overRing }

  const subKeys = seatContext?.tree.filter((node) => node.kind === 'sub').map((node) => ({ key: node.id })) ?? []
  const key = nextFreeKey(harness, baseLanes, [...agents, ...subKeys], allocated)
  const nextAllocated = { ...allocated }
  const madeParts = keyParts(key)
  if (madeParts) raiseAllocated(nextAllocated, madeParts.harness, madeParts.number)
  const newAgent = {
    key,
    name,
    harness,
    model,
    effort,
    ...(mode ? { mode } : {}),
    ...(settings.programs[harness] ? { bin: settings.programs[harness] } : {}),
    ...(endpoint ? { endpoint: endpoint.name } : {}),
    ...(actor.id ? { createdBy: actor.id, parent: actor.id } : {}),
    createdAt: new Date().toISOString(),
  }

  agents.push(newAgent)
  const active = typeof activeLanes === 'function' ? activeLanes() : activeLanes
  saveAgentsConfig(runs, { agents, removed, allocated: nextAllocated })
  try {
    if (seat.on) active?.addActiveLane?.(key)
    if (actor.id) seatContext.orchestrators.placeCreatedLane(actor.id, key)
  } catch (error) {
    if (seat.on) active?.removeActiveLane?.(key)
    saveAgentsConfig(runs, { agents: agents.slice(0, -1), removed, allocated })
    throw error
  }

  if (typeof notify === 'function') {
    notify({ topic: 'agents' })
  }

  const agent = actor.id ? { ...newAgent, active: seat.on, ...(seat.reason ? { reason: seat.reason } : {}) } : newAgent
  return { ok: true, status: 200, agent }
}

export function createAgentsConfigApi(options = {}) {
  const runsDir = options.runsFolder ?? runsFolder()
  const projectRoot = options.projectRoot ?? process.cwd()
  const sendJson = options.sendJson
  const readJsonBody = options.readJsonBody
  const notify = options.notify
  const isWorking = options.isWorking
  const activeLanes = options.activeLanes
  const getBaseLanes = typeof options.lanes === 'function' ? options.lanes : () => options.lanes ?? readLanes()
  const env = options.env ?? process.env
  const onSeatAction = typeof options.onSeatAction === 'function' ? options.onSeatAction : null

  async function rowsFor(lanes) {
    const laneReplies = readHarnessSettings(runsDir).laneReplies
    return Promise.all(listHarnesses({ lanes, env, runsFolder: runsDir }).map(async (row) => ({ ...row, laneReplies, ...await harnessStatus(row.key, { runsFolder: runsDir, lanes, env, available: row.available }) })))
  }

  async function handle(req, res, url) {
    const path = url.pathname
    const method = req.method ?? 'GET'
    const page = isOwnerRequest(req, options.resolveOwner)

    if (path === '/api/harnesses') {
      if (method !== 'GET') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      const lanes = getBaseLanes()
      const data = await rowsFor(lanes)
      sendJson(req, res, 200, data)
      return true
    }

    if (path === '/api/harnesses/check' || path === '/api/harnesses/settings') {
      if (method !== 'POST') { sendJson(req, res, 405, { error: 'Method not allowed.' }); return true }
      if (!page) return sendOwnerRequired(sendJson, req, res)
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.confirmed !== true) { sendJson(req, res, 400, { error: 'Confirm the harness change first.' }); return true }
      if (path.endsWith('/settings')) {
        const error = updateHarnessSettings(runsDir, body, projectRoot)
        if (error) { sendJson(req, res, 400, { error }); return true }
      } else clearHarnessChecks(runsDir)
      const rows = await rowsFor(getBaseLanes())
      if (typeof notify === 'function') notify({ topic: 'harnesses' })
      sendJson(req, res, 200, path.endsWith('/settings') && typeof body.key === 'string' ? rows.find((row) => row.key === body.key) : rows)
      return true
    }

    const probeMatch = /^\/api\/harnesses\/([a-z0-9_-]+)\/probe$/.exec(path)
    if (probeMatch) {
      if (method !== 'POST') { sendJson(req, res, 405, { error: 'Method not allowed.' }); return true }
      if (!page) return sendOwnerRequired(sendJson, req, res)
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.confirmed !== true) { sendJson(req, res, 400, { error: 'Confirm the connection test first.' }); return true }
      const lanes = getBaseLanes()
      const key = probeMatch[1]
      const result = await probeHarness(key, {
        runsFolder: runsDir,
        lanes,
        env,
        available: isHarnessAvailable(key, { lanes, env, endpoints: readEndpoints(runsDir), runsFolder: runsDir }),
      })
      sendJson(req, res, result.status, result.body ?? { error: result.error })
      return true
    }

    if (path === '/api/lanes/backups') {
      if (method !== 'GET') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      const all = readAllLanes({ lanesJson: getBaseLanes(), runsFolder: runsDir })
      const backups = {}
      for (const [key, lane] of Object.entries(all)) {
        const fallback = typeof lane?.fallback === 'string' ? lane.fallback.trim() : ''
        if (fallback) backups[key] = fallback
      }
      sendJson(req, res, 200, { backups })
      return true
    }

    if (path === '/api/lanes/create') {
      if (method !== 'POST') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      const seatOptions = { projectRoot, runsFolder: runsDir, lanesConfig: getBaseLanes, activeLanes }
      const actor = seatActor(req, sendJson, page)
      if (!actor) return sendOwnerRequired(sendJson, req, res)
      const body = await readJsonBody(req, res)
      if (body === null) return true

      let result
      try {
        result = createAgentLane(body, {
          runsFolder: runsDir,
          lanes: getBaseLanes,
          env,
          activeLanes,
          notify,
          actor,
          seatContext: familySeatsFor(sendJson, seatOptions),
        })
      } catch {
        sendJson(req, res, 500, { error: 'The bridge could not save the new lane.' })
        return true
      }
      if (!result.ok) {
        sendJson(req, res, result.status, { error: result.error, ...(result.overRing !== undefined ? { overRing: result.overRing } : {}) })
        return true
      }

      if (actor.id && onSeatAction) {
        const after = familySeatsFor(sendJson, seatOptions)
        const node = after.tree.find((item) => item.id === result.agent.key)
        const actorNode = after.tree.find((item) => item.id === actor.id)
        const ring = node ? levelOf(after.tree, node) : actorNode ? levelOf(after.tree, actorNode) : 0
        const summary = ringSummary({ ...after, depth: Math.max(after.depth, ring + 1) }).find((row) => row.ring === ring)
        try {
          onSeatAction(actor.id, formatSeatAction({
            action: 'createLane',
            key: result.agent.key,
            name: result.agent.name,
            ring,
            taken: summary?.taken ?? 0,
            limit: summary?.limit ?? null,
          }))
        } catch {}
      }

      sendJson(req, res, 200, result.agent)
      return true
    }

    const updateMatch = /^\/api\/lanes\/([a-zA-Z0-9_-]+)\/update$/.exec(path)
    if (updateMatch) {
      if (method !== 'POST') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      if (!page) return sendOwnerRequired(sendJson, req, res)
      const key = updateMatch[1]
      const body = await readJsonBody(req, res)
      if (body === null) return true

      const baseLanes = getBaseLanes()
      if (Object.hasOwn(baseLanes, key)) {
        sendJson(req, res, 400, { error: LANES_JSON_UPDATE_PROBLEM })
        return true
      }

      const { agents, removed, allocated } = readAgentsConfig(runsDir)
      const agent = agents.find((a) => a.key === key)
      if (!agent) {
        sendJson(req, res, 404, { error: laneNotFoundProblem(key) })
        return true
      }

      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: CONFIRM_UPDATE_PROBLEM })
        return true
      }

      if (body.name !== undefined) {
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        if (!name || name.length > 40) {
          sendJson(req, res, 400, { error: NAME_LENGTH_PROBLEM })
          return true
        }
        agent.name = name
      }

      const endpointChanged = body.endpoint !== undefined
      const endpoints = readEndpoints(runsDir)
      let endpoint = null
      if (endpointChanged) {
        const endpointName = body.endpoint === null ? '' : String(body.endpoint).trim()
        if (endpointName !== '') {
          if (agent.harness !== 'machineroom') {
            sendJson(req, res, 400, { error: laneEndpointProblem(agent.harness, endpointName) })
            return true
          }
          endpoint = endpoints.find((entry) => entry.name === endpointName) ?? null
          if (!endpoint) {
            sendJson(req, res, 400, { error: laneEndpointProblem(agent.harness, endpointName) })
            return true
          }
        }
      } else if (agent.endpoint) {
        endpoint = endpoints.find((entry) => entry.name === agent.endpoint) ?? null
      }

      if (body.model !== undefined || endpointChanged) {
        let model = typeof body.model === 'string' ? body.model.trim() : agent.model
        if (endpoint) {
          model = endpointModelId(endpoint, model)
          if (model === '') {
            sendJson(req, res, 400, { error: modelUnavailableProblem(body.model ?? agent.model, agent.harness) })
            return true
          }
        } else if ((model || agent.harness === 'machineroom') && !modelAllowed(agent.harness, model, runsDir)) {
          sendJson(req, res, 400, { error: modelUnavailableProblem(body.model ?? agent.model, agent.harness) })
          return true
        }
        agent.model = model
      }

      if (endpointChanged) {
        if (endpoint) agent.endpoint = endpoint.name
        else delete agent.endpoint
      }

      if (body.effort !== undefined) {
        const allowedEfforts = HARNESS_EFFORTS[agent.harness] ?? []
        if (body.effort !== null && body.effort !== '') {
          const effortText = String(body.effort).trim()
          if (!allowedEfforts.includes(effortText)) {
            sendJson(req, res, 400, { error: effortUnavailableProblem(body.effort, agent.harness) })
            return true
          }
          agent.effort = effortText
        } else {
          agent.effort = null
        }
      }

      if (body.mode !== undefined) {
        const mode = body.mode ?? ''
        if (mode !== '' && (typeof mode !== 'string' || !(mode === 'choice' ? defaultMode(agent.harness) !== null : laneModesFor(agent.harness).some((item) => item.id === mode)))) {
          sendJson(req, res, 400, { error: `The mode ${mode} is not available for ${agent.harness}.` })
          return true
        }
        if (mode) agent.mode = mode
        else delete agent.mode
      }

      if (body.fallback !== undefined) {
        const fallback = body.fallback === null ? '' : String(body.fallback).trim()
        const allLanes = readAllLanes({ lanesJson: baseLanes, agents, runsFolder: runsDir })
        const problem = fallbackProblem({ laneKey: key, fallback, lanes: allLanes })
        if (problem) {
          sendJson(req, res, 400, { error: problem })
          return true
        }
        if (fallback) agent.fallback = fallback
        else delete agent.fallback
      }

      saveAgentsConfig(runsDir, { agents, removed, allocated })

      if (typeof notify === 'function') {
        notify({ topic: 'agents' })
      }

      sendJson(req, res, 200, agent)
      return true
    }

    const deleteMatch = /^\/api\/lanes\/([a-zA-Z0-9_-]+)\/delete$/.exec(path)
    if (deleteMatch) {
      if (method !== 'POST') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      if (!page) return sendOwnerRequired(sendJson, req, res)
      const key = deleteMatch[1]
      if (key === 'orchestrator') {
        sendJson(req, res, 400, { error: LANES_JSON_DELETE_PROBLEM })
        return true
      }

      const body = await readJsonBody(req, res)
      if (body === null) return true

      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: CONFIRM_DELETE_PROBLEM })
        return true
      }

      const baseLanes = getBaseLanes()
      const config = readAgentsConfig(runsDir)
      const hiddenFile = projectLanesFileFor(projectRoot, runsDir)
      const hidden = readHiddenLanes(hiddenFile)
      const fromBase = Object.hasOwn(baseLanes, key) && !hidden.includes(key)
      const agentIndex = config.agents.findIndex((a) => a.key === key)
      if (!fromBase && agentIndex === -1) {
        sendJson(req, res, 404, { error: laneNotFoundProblem(key) })
        return true
      }

      if (typeof isWorking === 'function' && isWorking(key)) {
        sendJson(req, res, 409, { error: laneRunningProblem(key) })
        return true
      }

      const agents = config.agents
      if (fromBase) {
        writeHiddenLanes(hiddenFile, [...hidden, key])
      } else {
        agents.splice(agentIndex, 1)
        if (hidden.includes(key)) {
          writeHiddenLanes(hiddenFile, hidden.filter((entry) => entry !== key))
        }
      }
      saveAgentsConfig(runsDir, { agents, removed: config.removed, allocated: config.allocated })

      const active = typeof activeLanes === 'function' ? activeLanes() : activeLanes
      if (active && typeof active.isChosen === 'function' && active.isChosen()) {
        if (typeof active.removeActiveLane === 'function') {
          active.removeActiveLane(key)
        }
      }

      if (typeof notify === 'function') {
        notify({ topic: 'agents' })
        notify({ topic: 'family' })
      }

      sendJson(req, res, 200, { ok: true, deleted: key })
      return true
    }

    return false
  }

  return {
    handle,
  }
}
