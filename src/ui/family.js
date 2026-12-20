import { SESSION_HARNESSES } from '../harnesses/index.js'
import { effortLevels, modelChoices } from './agentStrip.js'
import { idFromName, ladderSubs } from './ladderForm.js'
import { modelName } from './modelRefresh.js'
import { AGENT_NAME_MAX, cleanText } from './sidebar.js'

export const DIRECT_HARNESS = 'machineroom'
export const DIRECT_LABEL = 'Direct API'
export const DIRECT_KEY_PROBLEM = 'Add a Direct API key in Settings first.'
export const NO_READY_HARNESS = 'No harness is ready. Add one in Settings, under Harnesses.'
export const LANES_JSON_SAVE_PROBLEM = 'A lane from lanes.json cannot be updated.'
export const MAX_SUBS = 5

const KINDS = new Set(['orchestrator', 'sub', 'lane', 'session'])
const SESSION_TOP_KEYS = new Set(SESSION_HARNESSES.map((harness) => harness.sessionKey))
const DEFAULT_LABEL = { session: 'Session', orchestrator: 'Orchestrator', sub: 'Sub orchestrator', lane: 'Lane' }

export function labelProblem(value) {
  const text = cleanText(value)
  if (!text) return 'Write a label for the agent.'
  if (text.length > AGENT_NAME_MAX) return `Keep the label to ${AGENT_NAME_MAX} characters.`
  return ''
}

function childRows(value) {
  const list = Array.isArray(value) ? value : []
  const ids = []
  for (const entry of list) {
    const id = cleanText(entry, 80)
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids
}

function seatRows(value) {
  const list = Array.isArray(value) ? value : []
  const rows = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const ring = Number(item.ring)
    const taken = Number(item.taken)
    if (!Number.isInteger(ring) || ring < 0 || !Number.isInteger(taken) || taken < 0) continue
    if (rows.some((row) => row.ring === ring)) continue
    const limit = Number.isInteger(item.limit) && item.limit >= 0 ? item.limit : null
    rows.push({ ring, taken, limit, full: limit !== null && taken >= limit })
  }
  rows.sort((a, b) => a.ring - b.ring)
  return rows
}

const SEATS_SHAPE_PROBLEM = 'Seats must be whole numbers from 0, or empty for no limit.'

export function seatLine(row) {
  const head = `Ring ${row.ring} · ${row.taken}`
  return row.limit === null
    ? `${head} ${row.taken === 1 ? 'seat' : 'seats'}, no limit`
    : `${head} of ${row.limit} ${row.limit === 1 ? 'seat' : 'seats'}`
}

export function seatDraftValue(row) {
  return row.limit === null ? '' : String(row.limit)
}

export function seatRings(rows, draft) {
  const list = Array.isArray(rows) ? rows : []
  const values = {}
  for (const row of list) {
    const raw = draft && Object.hasOwn(draft, row.ring) ? draft[row.ring] : seatDraftValue(row)
    const text = typeof raw === 'string' ? raw.trim() : String(raw ?? '').trim()
    if (!text) {
      values[row.ring] = null
      continue
    }
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) return { rings: [], problem: SEATS_SHAPE_PROBLEM }
    values[row.ring] = Number(text)
  }
  return { rings: list.map((row) => values[row.ring]), problem: '' }
}

function treeNode(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = cleanText(raw.id, 80)
  if (!id) return null
  const kind = KINDS.has(raw.kind) ? raw.kind : 'lane'
  return {
    id,
    kind,
    label: cleanText(raw.label, AGENT_NAME_MAX) || DEFAULT_LABEL[kind],
    harness: cleanText(raw.harness, 40),
    model: cleanText(raw.model, 120),
    effort: cleanText(raw.effort, 20),
    mode: cleanText(raw.mode, 40),
    parent: cleanText(raw.parent, 80),
    requested: childRows(raw.children),
    createdBy: cleanText(raw.createdBy, 80),
    active: raw.active !== false,
    working: raw.working === true,
    custom: raw.custom === true,
  }
}

export function familyTree(answer) {
  const source = answer && typeof answer === 'object' ? answer : {}
  const nodes = []
  const byId = new Map()
  for (const raw of Array.isArray(source.nodes) ? source.nodes : []) {
    const node = treeNode(raw)
    if (!node || byId.has(node.id)) continue
    nodes.push(node)
    byId.set(node.id, node)
  }
  for (const node of nodes) {
    if (node.parent && (node.parent === node.id || !byId.has(node.parent))) node.parent = ''
  }
  for (const node of nodes) {
    const ids = []
    for (const child of node.requested) {
      if (child === node.id) continue
      const target = byId.get(child)
      if (!target || target.parent !== node.id || ids.includes(child)) continue
      ids.push(child)
    }
    for (const other of nodes) {
      if (other.parent === node.id && other.id !== node.id && !ids.includes(other.id)) ids.push(other.id)
    }
    node.children = ids
  }
  const roots = nodes.filter((node) => !node.parent)
  const ordered = [
    ...roots.filter((node) => node.kind === 'orchestrator'),
    ...roots.filter((node) => node.kind !== 'orchestrator'),
  ]
  const rows = []
  const seen = new Set()
  function walk(node, depth) {
    if (!node || seen.has(node.id) || depth > 64) return
    seen.add(node.id)
    const { requested, ...rest } = node
    rows.push({ ...rest, depth })
    for (const child of node.children) walk(byId.get(child), depth + 1)
  }
  for (const root of ordered) walk(root, 0)
  for (const node of nodes) if (!seen.has(node.id)) walk(node, 0)
  return {
    nodes,
    rows,
    root: ordered[0] ?? null,
    top: SESSION_TOP_KEYS.has(source.top) ? source.top : 'orchestrator',
    byId,
    keys: keyNames(source.keys),
    proposals: proposalRows(source.proposals),
    seats: seatRows(source.seats),
  }
}

function harnessKey(harness) {
  if (typeof harness === 'string') return cleanText(harness, 40)
  return cleanText(harness?.key, 40)
}

export function harnessLabel(harness) {
  const key = harnessKey(harness)
  if (key === DIRECT_HARNESS) return DIRECT_LABEL
  if (harness && typeof harness === 'object') {
    const name = cleanText(harness.name, 60)
    if (name) return name
  }
  return key
}

export function familyModel(node, choices = null) {
  const harness = harnessLabel(node?.harness) || 'harness unknown'
  const key = harnessKey(node?.harness)
  let list = Array.isArray(choices) ? choices : []
  if (!Array.isArray(choices) && choices && typeof choices === 'object') {
    const known = 'harnesses' in choices ? choices.harnesses : choices
    const extra = 'models' in choices ? choices.models : null
    const entry = key ? findHarness(known, key) : null
    const fromHarness = entry ? harnessModels(entry, extra) : []
    const fromModels = key ? modelChoices(extra, key) : []
    list = [...fromHarness, ...fromModels]
  }
  return `${harness} · ${modelName(node?.model, list)}`
}

export function familyMeta(node, choices = null) {
  const effort = cleanText(node?.effort, 20) || 'default'
  return `${familyModel(node, choices)} · ${effort}`
}

export function stateWord(node) {
  if (node?.active === false) return 'off'
  if (node?.working === true) return 'working'
  return 'idle'
}

export function laneParentLabel(nodes, lane) {
  const parentId = cleanText(lane?.parent, 80)
  const parent = (Array.isArray(nodes) ? nodes : []).find((node) => node && node.id === parentId)
  return cleanText(parent?.label, AGENT_NAME_MAX) || 'Orchestrator'
}

export function agentCountLine(nodes) {
  const agents = (Array.isArray(nodes) ? nodes : []).filter(
    (node) => node && typeof node === 'object' && KINDS.has(node.kind)
  )
  const working = agents.filter((node) => node.active !== false && node.working === true).length
  return `${working} of ${agents.length} working`
}

export function splitMoreLanes(rows) {
  const main = []
  const more = []
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row && row.kind === 'lane' && row.active === false) more.push(row)
    else main.push(row)
  }
  return { main, more }
}

export function familyBoxes(rows, extraSessions = []) {
  const list = Array.isArray(rows) ? rows : []
  const boxes = new Map()
  const box = (node) => ({ node, subs: [], lanes: [], more: [] })
  for (const row of list) if (row.kind !== 'lane') boxes.set(row.id, box(row))
  const main = list.find((row) => row.kind === 'orchestrator')
  const extras = []
  for (const row of Array.isArray(extraSessions) ? extraSessions : []) {
    const own = boxes.get(row.id)
    if (!own) extras.push(box({ ...row, parent: main?.id ?? '' }))
    else if (own.node.kind === 'session' && row.working === true) own.node = { ...own.node, working: true }
  }
  const roots = []
  for (const row of list) {
    if (row.kind !== 'lane') continue
    const host = boxes.get(row.parent) ?? boxes.get(main?.id)
    if (!host) continue
    ;(row.active === false ? host.more : host.lanes).push(row)
  }
  for (const entry of boxes.values()) {
    const host = boxes.get(entry.node.parent)
    if (host && host !== entry) host.subs.push(entry)
    else roots.push(entry)
  }
  boxes.get(main?.id)?.subs.unshift(...extras)
  if (!boxes.has(main?.id)) roots.push(...extras)
  return roots
}

export function moreLanesLabel(count) {
  const value = Math.max(0, Math.floor(Number(count) || 0))
  return `${value} more ${value === 1 ? 'lane' : 'lanes'}`
}

export function teamRows(answer) {
  const list = Array.isArray(answer) ? answer : Array.isArray(answer?.teams) ? answer.teams : []
  const seen = new Set()
  const rows = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const name = cleanText(entry.name, 40)
    if (!name || seen.has(name)) continue
    seen.add(name)
    rows.push({
      name,
      lanes: Array.isArray(entry.lanes) ? entry.lanes.filter((key) => typeof key === 'string') : [],
      savedAt: cleanText(entry.savedAt, 40),
    })
  }
  return rows
}

export function droppedLaneLine(answer) {
  const list = Array.isArray(answer?.dropped?.lanes) ? answer.dropped.lanes : []
  const keys = list.filter((key) => typeof key === 'string' && key.trim())
  if (keys.length === 0) return ''
  return `Dropped ${keys.join(', ')}.`
}

export function hideLaneText(label, project = '') {
  const name = cleanText(label, AGENT_NAME_MAX) || 'this agent'
  const where = cleanText(project, 80) || 'this project'
  return `Hide ${name} in ${where}? It stays in your other projects.`
}

export function removeLaneText(label, project = '') {
  const name = cleanText(label, AGENT_NAME_MAX) || 'this agent'
  const where = cleanText(project, 80) || 'this project'
  return `Remove ${name} from ${where}? It stays in your other projects.`
}

export function deleteLaneText(label) {
  const name = cleanText(label, AGENT_NAME_MAX) || 'this agent'
  return `Delete ${name} in every project? Its runs stay in the records.`
}

function rowStateWord(node, state = '') {
  const word = typeof state === 'string' ? state.trim().toLowerCase() : ''
  if (word === 'working' || node?.working === true) return 'working'
  if (word === 'paused') return 'paused'
  return 'waiting'
}

export function rowText(node, state = '', task = '') {
  if (!node || typeof node !== 'object') return ''
  if (node.kind === 'lane') return node.working === true ? cleanText(task, 40) : ''
  return rowStateWord(node, state)
}

export function proposalRows(value) {
  const rows = []
  const seen = new Set()
  for (const raw of Array.isArray(value) ? value : []) {
    if (!raw || typeof raw !== 'object') continue
    const id = cleanText(raw.id, 80)
    if (!id || seen.has(id)) continue
    seen.add(id)
    rows.push({
      id,
      from: cleanText(raw.from, 80),
      parent: cleanText(raw.parent, 80),
      label: cleanText(raw.label, AGENT_NAME_MAX) || DEFAULT_LABEL.lane,
      harness: cleanText(raw.harness, 40),
      model: cleanText(raw.model, 120),
      effort: cleanText(raw.effort, 20),
      reason: cleanText(raw.reason, 200),
      createdAt: cleanText(raw.createdAt, 40),
    })
  }
  return rows
}

export function keyNames(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.keys) ? value.keys : []
  const names = []
  for (const entry of list) {
    const name = cleanText(typeof entry === 'string' ? entry : entry?.name, 40)
    if (name && !names.includes(name)) names.push(name)
  }
  return names
}

function modelRows(value) {
  const list = Array.isArray(value) ? value : []
  const seen = new Set()
  const rows = []
  for (const entry of list) {
    const id = cleanText(typeof entry === 'string' ? entry : entry?.id, 120)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const label = cleanText(typeof entry === 'string' ? '' : entry?.label, 120)
    rows.push({ id, label: label || id })
  }
  return rows
}

function effortRows(value) {
  const list = Array.isArray(value) ? value : []
  const seen = new Set()
  const rows = []
  for (const entry of list) {
    const text = cleanText(entry, 20).toLowerCase()
    if (!text || seen.has(text)) continue
    seen.add(text)
    rows.push(text)
  }
  return rows
}

export function harnessList(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.harnesses) ? value.harnesses : []
  const seen = new Set()
  const rows = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const key = cleanText(entry.key, 40)
    if (!key || seen.has(key)) continue
    seen.add(key)
    rows.push({
      key,
      name: cleanText(entry.name, 60) || key,
      available: entry.available === true,
      ready: typeof entry.ready === 'boolean' ? entry.ready : null,
      enabled: entry.enabled !== false,
      models: modelRows(entry.models),
      efforts: effortRows(entry.efforts),
    })
  }
  return rows
}

export function harnessReady(harness) {
  if (!harness || typeof harness !== 'object') return false
  if (harness.enabled === false) return false
  if (typeof harness.ready === 'boolean') return harness.ready
  return harness.available === true
}

export function harnessGroups(value) {
  const all = harnessList(value)
  return {
    all,
    available: all.filter((row) => row.available),
    unavailable: all.filter((row) => !row.available),
    ready: all.filter((row) => harnessReady(row)),
    notReady: all.filter((row) => !harnessReady(row)),
  }
}

export function findHarness(value, key) {
  const wanted = cleanText(key, 40)
  if (!wanted) return null
  return harnessList(value).find((row) => row.key === wanted) ?? null
}

export function harnessModels(harness, models) {
  const key = harnessKey(harness)
  if (harness && typeof harness === 'object') {
    const own = Array.isArray(harness.models) ? harness.models : []
    if (own.length > 0 || !key || harness.fallback !== true) return own
    return modelChoices(models, key)
  }
  return key ? modelChoices(models, key) : []
}

export function harnessEfforts(harness) {
  const key = harnessKey(harness)
  if (harness && typeof harness === 'object') {
    const own = Array.isArray(harness.efforts) ? harness.efforts : []
    if (own.length > 0 || !key || harness.fallback !== true) return [...own]
    return effortLevels(key)
  }
  return effortLevels(key)
}

export function directHarness(harnesses = null, models = null) {
  const listed = harnessList(harnesses).find((row) => row.key === DIRECT_HARNESS) ?? null
  const directModels = listed && listed.models.length > 0 ? listed.models : []
  const directEfforts = listed && listed.efforts.length > 0 ? listed.efforts : effortLevels(DIRECT_HARNESS)
  return {
    key: DIRECT_HARNESS,
    name: DIRECT_LABEL,
    available: listed ? listed.available : true,
    ready: listed ? listed.ready : null,
    enabled: listed ? listed.enabled : true,
    models: directModels,
    efforts: [...directEfforts],
  }
}

export function childHarnesses(harnesses = null, models = null) {
  const groups = harnessGroups(harnesses)
  const offered = groups.all.filter((row) => row.key !== DIRECT_HARNESS && harnessReady(row))
  const direct = directHarness(harnesses, models)
  if (harnessReady(direct)) offered.push(direct)
  return offered
}

export function childDraft(harnesses = null, models = null) {
  const offered = childHarnesses(harnesses, models)
  const first = offered.find((row) => row.key === 'opencode') ?? offered[0] ?? null
  const own = first?.key === 'opencode'
  return {
    label: '',
    harness: first?.key ?? '',
    model: '',
    effort: own && first.efforts.includes('max') ? 'max' : first?.efforts?.[0] ?? '',
  }
}

export function childFormProblem(draft, { harnesses = null, models = null, directModels = null } = {}) {
  const problem = labelProblem(draft?.label)
  if (problem) return problem
  const offered = childHarnesses(harnesses, models)
  const harness = offered.find((row) => row.key === cleanText(draft?.harness, 40))
  if (!harness) return 'Choose a harness.'
  if (!harnessReady(harness)) return 'Install this harness or pick another in Settings > Harnesses.'
  const choices =
    harness.key === DIRECT_HARNESS && Array.isArray(directModels)
      ? modelRows(directModels)
      : harnessModels(harness, models)
  const model = cleanText(draft?.model, 120)
  if (choices.length === 0) {
    if (harness.key === DIRECT_HARNESS) return DIRECT_KEY_PROBLEM
    if (model) return 'This harness has no models.'
  }
  if ((harness.key === DIRECT_HARNESS || model) && !choices.some((row) => row.id === model)) {
    return 'Choose a model for this harness.'
  }
  const efforts = harnessEfforts(harness)
  const effort = cleanText(draft?.effort, 20).toLowerCase()
  if (efforts.length > 0 && effort && !efforts.includes(effort)) return 'Choose an effort for this harness.'
  if (efforts.length === 0 && effort) return 'This harness has no effort levels.'
  return ''
}

export function childConfirmText(draft, parent) {
  if (parent?.kind === 'lane') {
    const label = cleanText(parent.label, AGENT_NAME_MAX) || cleanText(parent.id, 80) || 'This agent'
    return `${label} becomes a sub orchestrator and leads the new agent.`
  }
  const label = cleanText(draft?.label, AGENT_NAME_MAX) || 'the new agent'
  const under = cleanText(parent?.label, AGENT_NAME_MAX) || 'the orchestrator'
  return `Create "${label}" under ${under}?`
}

export function childDetail(draft, harnesses = null, models = null) {
  const harness = childHarnesses(harnesses, models).find((row) => row.key === cleanText(draft?.harness, 40))
  const name = harness?.name || cleanText(draft?.harness, 40) || 'the harness'
  const model = modelName(draft?.model, harness ? harnessModels(harness, models) : null)
  const effort = cleanText(draft?.effort, 20) || 'default'
  return [name, model, effort].join(' · ')
}

function cleanLaneIds(value) {
  const ids = []
  for (const entry of Array.isArray(value) ? value : []) {
    const id = cleanText(entry, 80)
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids
}

export function subsLosingLanes(subs, laneIds) {
  const claimed = new Set(cleanLaneIds(laneIds))
  const rows = []
  for (const sub of Array.isArray(subs) ? subs : []) {
    const before = cleanLaneIds(sub?.lanes)
    const lost = before.filter((lane) => claimed.has(lane))
    if (lost.length === 0) continue
    rows.push({
      id: cleanText(sub?.id, 80),
      name: cleanText(sub?.name, AGENT_NAME_MAX) || cleanText(sub?.id, 80) || DEFAULT_LABEL.sub,
      lost: lost.length,
      empty: lost.length === before.length,
    })
  }
  return rows
}

export function affectedSubText(rows) {
  const parts = []
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue
    const name = cleanText(row.name, AGENT_NAME_MAX) || DEFAULT_LABEL.sub
    if (row.empty === true) {
      parts.push(row.removed === true ? `${name} goes away.` : `${name} loses all its agents.`)
      continue
    }
    const count = Number(row.lost)
    parts.push(`${name} loses ${count} ${count === 1 ? 'agent' : 'agents'}.`)
  }
  return parts.join(' ')
}

function freeSubId(label, currentSubs, laneKeys = [], fallback = '') {
  const taken = new Set()
  for (const sub of Array.isArray(currentSubs) ? currentSubs : []) {
    const id = cleanText(sub?.id, 80)
    if (id) taken.add(id)
  }
  for (const key of Array.isArray(laneKeys) ? laneKeys : []) {
    const value = cleanText(key, 80)
    if (value) taken.add(value)
  }
  const base = idFromName(label) || idFromName(fallback) || 'sub'
  let root = base.slice(0, 24).replace(/-+$/g, '') || 'sub'
  if (root === 'orchestrator') root = 'orchestrator-sub'
  let id = root
  let number = 2
  while (taken.has(id)) {
    const suffix = `-${number}`
    id = `${root.slice(0, 24 - suffix.length).replace(/-+$/g, '')}${suffix}`
    number += 1
  }
  return id
}

export function convertPlan(ladder, node, childKey = '', laneKeys = []) {
  const subs = ladderSubs(ladder)
  const id = cleanText(node?.id, 80)
  const label = cleanText(node?.label, AGENT_NAME_MAX) || id || 'Sub orchestrator'
  const child = cleanText(childKey, 80)
  const empty = { problem: '', ladder: { subs }, sub: null, inactive: [] }
  if (!id) return { ...empty, problem: 'The lane has no name. Reload the agents list and try again.' }
  if (subs.length >= MAX_SUBS) {
    return { ...empty, problem: `There are at most ${MAX_SUBS} sub orchestrators.` }
  }
  const subId = freeSubId(label, subs, laneKeys, id)
  const sub = {
    id: subId,
    name: label,
    harness: cleanText(node?.harness, 40),
    model: cleanText(node?.model, 120),
    lanes: child ? [child] : [],
    scope: ['**'],
    restricted: true,
    setBy: 'owner',
  }
  return {
    problem: '',
    ladder: { subs: [...subs, sub] },
    sub,
    inactive: [id],
  }
}

export const TEAM_ORCHESTRATORS_MAX = 4
export const TEAM_CODERS_MAX = 3

function teamLaneRows(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.lanes) ? value.lanes : []
  const seen = new Set()
  const rows = []
  for (const entry of list) {
    if (!entry || (typeof entry !== 'object' && typeof entry !== 'string')) continue
    const key = cleanText(typeof entry === 'string' ? entry : entry.key, 80)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const name = cleanText(typeof entry === 'string' ? '' : entry.name, AGENT_NAME_MAX) || key
    rows.push({ key, name, active: typeof entry === 'string' || entry.active !== false })
  }
  return rows
}

export function teamLanePool(lanes, ladder) {
  const claimed = new Set()
  for (const sub of ladderSubs(ladder)) {
    for (const lane of Array.isArray(sub.lanes) ? sub.lanes : []) {
      const key = cleanText(lane, 80)
      if (key) claimed.add(key)
    }
  }
  const list = Array.isArray(lanes) ? lanes : Array.isArray(lanes?.lanes) ? lanes.lanes : []
  const visible = list.filter((entry) => !(entry && typeof entry === 'object' && entry.hidden === true))
  const rows = teamLaneRows(visible).filter((row) => !claimed.has(row.key))
  return [...rows.filter((row) => row.active), ...rows.filter((row) => !row.active)]
}

export function teamDraft(harnesses = null, models = null) {
  if (harnessList(harnesses).length === 0) {
    return { orchestrators: 1, coders: 1, harness: '', model: '' }
  }
  const base = childDraft(harnesses, models)
  return {
    orchestrators: 1,
    coders: 1,
    harness: base.harness,
    model: base.model,
  }
}

export function teamHarnesses(harnesses = null, models = null) {
  const offered = childHarnesses(harnesses, models)
  return [
    ...offered.filter((row) => row.key === 'opencode'),
    ...offered.filter((row) => row.key !== 'opencode'),
  ]
}

export function teamPlan({
  lanes = null,
  ladder = null,
  orchestrators = 1,
  coders = 1,
  harness = '',
  model = '',
} = {}) {
  const existing = ladderSubs(ladder)
  const unchanged = { problem: '', subs: [...existing], teams: [], needed: 0, available: 0, missing: 0 }
  const count = Number(orchestrators)
  if (!Number.isInteger(count) || count < 1 || count > TEAM_ORCHESTRATORS_MAX) {
    return { ...unchanged, problem: `Choose 1 to ${TEAM_ORCHESTRATORS_MAX} orchestrators.` }
  }
  const each = Number(coders)
  if (!Number.isInteger(each) || each < 1 || each > TEAM_CODERS_MAX) {
    return { ...unchanged, problem: `Choose 1 to ${TEAM_CODERS_MAX} lanes per sub orchestrator.` }
  }
  if (existing.length + count > MAX_SUBS) {
    return { ...unchanged, problem: `There are at most ${MAX_SUBS} sub orchestrators.` }
  }
  const pool = teamLanePool(lanes, ladder)
  const needed = count * each
  const available = pool.length
  const missing = Math.max(0, needed - available)
  const takenNames = new Set()
  for (const sub of existing) {
    const name = cleanText(sub.name, AGENT_NAME_MAX)
    if (name) takenNames.add(name)
  }
  const laneKeys = pool.map((row) => row.key)
  const subs = [...existing]
  const teams = []
  let number = 1
  for (let index = 0; index < count; index += 1) {
    while (takenNames.has(`Team ${number}`)) number += 1
    const name = `Team ${number}`
    takenNames.add(name)
    const id = freeSubId(name, subs, laneKeys)
    const laneRows = pool.slice(index * each, index * each + each)
    const sub = {
      id,
      name,
      harness: cleanText(harness, 40) || 'opencode',
      model: cleanText(model, 120),
      lanes: laneRows.map((row) => row.key),
      scope: ['**'],
      restricted: false,
      setBy: 'owner',
    }
    subs.push(sub)
    teams.push({
      id,
      name,
      lanes: [...sub.lanes],
      laneNames: laneRows.map((row) => row.name),
    })
    number += 1
  }
  const problem =
    missing > 0
      ? `Need ${missing} more ${missing === 1 ? 'agent' : 'agents'} outside existing teams. Add agents or make the team smaller.`
      : ''
  return { problem, subs, teams, needed, available, missing }
}
