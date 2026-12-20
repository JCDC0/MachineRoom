import { indexFor } from '../fileIndex.js'
import { isLocalAddress } from '../online.js'
import { basename, dirname, normalise, resolveKnown } from '../paths.js'
import { commandTouch, createLineReader, fileTouch, labelFor, mcpLabelOf, mcpPathOf, parseJson, shorten, toolEnd, toolStart } from './common.js'

export const LINE = /^\s*┊\s+\S+\s+(\$|[a-z_]+)\s+(.+?)\s+(\d+(?:\.\d+)?)s(?:\s+\[(exit (\d+)|error)\])?\s*$/u
const VERBS = { read: 'read', write: 'write', patch: 'edit', find: 'search', search: 'web', grep: 'search', fetch: 'web', $: 'shell' }
const TOOLS = { read_file: 'read', write_file: 'write', patch: 'edit', terminal: 'shell', search_files: 'search' }
const WEB_TOOLS = { web_search: 'search', search_web: 'search', web_fetch: 'fetch', fetch_url: 'fetch' }
const WEB = /^web_/
const URL_TOKEN = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi
const LOCAL_TOKEN = /(?:^|[\s=(,"'])((?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/[^\s"'<>]*)?)/gi
const SERVER_TOKEN = /^[A-Za-z0-9_-]+$/

function toolFor(name) {
  if (Object.hasOwn(TOOLS, name)) return TOOLS[name]
  if (Object.hasOwn(WEB_TOOLS, name) || WEB.test(name)) return 'web'
  return 'other'
}

function addServerName(servers, value) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (name !== '' && SERVER_TOKEN.test(name)) servers.add(name)
}

function learnServersFromList(servers, list, asServers = false) {
  if (!list || typeof list === 'string' || typeof list[Symbol.iterator] !== 'function') return
  for (const item of list) {
    if (typeof item === 'string') {
      if (item.startsWith('mcp__')) addServerName(servers, item.split('__')[1] ?? '')
      else if (asServers) addServerName(servers, item)
      continue
    }
    if (!item || typeof item !== 'object') continue
    addServerName(servers, item.server ?? item.ServerName ?? item.server_name ?? (asServers ? item.name : ''))
  }
}

function seedServers(ctx) {
  const servers = new Set()
  learnServersFromList(servers, ctx?.mcpServers ?? ctx?.servers, true)
  learnServersFromList(servers, ctx?.mcpTools ?? ctx?.tools, false)
  return servers
}

function splitMcpRest(rest, knownServers) {
  if (knownServers && knownServers.size > 0) {
    const lower = rest.toLowerCase()
    let match = ''
    for (const server of knownServers) {
      if (server.length <= match.length) continue
      if (lower.startsWith(`${server.toLowerCase()}_`) && rest.length > server.length + 1) {
        match = server
      }
    }
    if (match !== '') return { server: match, tool: rest.slice(match.length + 1) }
  }
  const sep = rest.indexOf('_')
  if (sep <= 0 || sep >= rest.length - 1) return null
  return { server: rest.slice(0, sep), tool: rest.slice(sep + 1) }
}

function mcpLabelFor(name, args = {}, knownServers = null) {
  if (typeof name !== 'string' || name === '') return ''
  if (name === 'mcp_list_tools' || name === 'mcp_call_tool' || name.startsWith('mcp__')) {
    return mcpLabelOf(name, args)
  }
  if (!name.startsWith('mcp_')) return ''
  const hasServer =
    (typeof args?.server === 'string' && args.server.trim() !== '') ||
    (typeof args?.ServerName === 'string' && args.ServerName.trim() !== '')
  if (hasServer) return mcpLabelOf(name, args)
  const split = splitMcpRest(name.slice(4), knownServers)
  if (!split) return ''
  return mcpLabelOf('mcp_call_tool', split)
}

function mcpUrlOf(input) {
  const direct = input?.url ?? input?.URL ?? input?.uri ?? input?.URI ?? input?.endpoint
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim()
  const nested = input?.arguments ?? input?.Arguments
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const value = nested.url ?? nested.URL ?? nested.uri ?? nested.URI ?? nested.endpoint
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

function extractUrls(text) {
  const value = String(text ?? '')
  const found = value.match(URL_TOKEN) ?? []
  if (found.length > 0) return found
  const local = []
  for (const match of value.matchAll(LOCAL_TOKEN)) {
    if (match[1]) local.push(match[1])
  }
  return local
}

function argObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  if (typeof raw !== 'string') return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function firstText(value, keys) {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''
  for (const key of keys) {
    if (typeof value[key] === 'string' && value[key].trim() !== '') return value[key].trim()
  }
  return ''
}

const DELEGATE_ID_KEYS = ['delegateId', 'delegationId', 'parentCallId', 'parent_call_id', 'parent_tool_use_id']
const CHILD_ID_KEYS = ['child', 'childId', 'child_id', 'sessionId', 'session_id']

function delegationIdOf(json) {
  return firstText(json, DELEGATE_ID_KEYS)
}

function firstTask(tasks) {
  let list = tasks
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      return null
    }
  }
  const item = Array.isArray(list) ? list[0] : list
  return item && typeof item === 'object' ? item : null
}

function delegateChildId(json, tasks) {
  return firstText(json, CHILD_ID_KEYS) || firstText(firstTask(tasks), CHILD_ID_KEYS)
}

function delegateGoal(tasks) {
  let list = tasks
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      return list.trim()
    }
  }
  return firstText(Array.isArray(list) ? list[0] : list, ['goal', 'description', 'task', 'prompt', 'name'])
}

export function createHermesParser(ctx) {
  const out = []
  const open = new Map()
  const children = new Map()
  const awaitingWorker = new Set()
  const delegations = new Map()
  const expectedChildren = new Map()
  const knownServers = seedServers(ctx)
  let counter = 0
  let spawned = 0
  let near
  const parentKey = ctx.agentKey ?? 'agent'
  const childPrefix = ctx.runToken ? `${parentKey}~${ctx.runToken}` : parentKey

  function withinDelegate(child, time) {
    return Boolean(child) && time >= child.startedAt && (child.endedAt === null || time <= child.endedAt)
  }

  function dropAwaiting(child) {
    awaitingWorker.delete(child)
    if (child.delegateId && delegations.get(child.delegateId) === child) delegations.delete(child.delegateId)
    if (child.childId && expectedChildren.get(child.childId) === child) expectedChildren.delete(child.childId)
  }

  function pruneAwaiting(time) {
    for (const child of awaitingWorker) if (child.endedAt !== null && time > child.endedAt) dropAwaiting(child)
  }

  function claimChild(marker, child) {
    dropAwaiting(child)
    children.set(marker, child)
    return child
  }

  function childFor(json, time) {
    const marker = typeof json.agent === 'string' ? json.agent.trim() : ''
    if (marker === '') return null
    const known = children.get(marker)
    if (known) return known
    pruneAwaiting(time)
    const delegationId = delegationIdOf(json)
    if (delegationId !== '') {
      const bound = delegations.get(delegationId)
      if (withinDelegate(bound, time) && (!bound.childId || bound.childId === marker)) {
        return claimChild(marker, bound)
      }
    } else {
      const expected = expectedChildren.get(marker)
      if (withinDelegate(expected, time)) return claimChild(marker, expected)
      for (const child of awaitingWorker) {
        if (child.childId || !withinDelegate(child, time)) continue
        return claimChild(marker, child)
      }
    }
    const key = `${childPrefix}~${(spawned += 1)}`
    const child = { key, endedAt: null }
    children.set(marker, child)
    const raw = typeof json.agentName === 'string' ? json.agentName.trim() : ''
    const name = raw || `subagent ${spawned}`
    out.push({ time, type: 'agent.spawn', agent: parentKey, child: key, name: shorten(name, 40), label: name })
    return child
  }

  function startCall(json, time) {
    const name = typeof json.name === 'string' ? json.name : ''
    const args = argObject(json.args)
    if (name.startsWith('mcp__')) addServerName(knownServers, name.split('__')[1] ?? '')
    addServerName(knownServers, args.server ?? args.ServerName ?? args.server_name)
    const id = typeof json.id === 'string' && json.id !== '' ? json.id : `hermes-${(counter += 1)}`
    const owner = childFor(json, time)
    const mcpLabel = mcpLabelFor(name, args, knownServers)
    const tool = mcpLabel !== '' ? 'mcp' : toolFor(name)
    let touches = []
    let outsidePath
    let label = name || 'tool'
    if (tool === 'mcp') {
      label = mcpLabel
      const raw = mcpPathOf(args)
      if (raw !== '') {
        const touched = fileTouch(ctx, raw, 'read')
        touches = touched.touches
        label = `${mcpLabel} ${touched.relative === null ? basename(raw) : touched.relative}`
      } else {
        const url = mcpUrlOf(args)
        if (url !== '' && isLocalAddress(url)) label = `${mcpLabel} ${shorten(url)}`
      }
    } else if (tool === 'read' || tool === 'write' || tool === 'edit') {
      const raw = typeof args.path === 'string' ? args.path : ''
      if (raw !== '') {
        const touched = fileTouch(ctx, raw, tool)
        touches = touched.touches
        outsidePath = touched.outsidePath
        label = labelFor(tool, touched.relative, raw)
      } else {
        label = `${tool} file`
      }
    } else if (tool === 'shell') {
      const command = typeof args.command === 'string' ? args.command : ''
      const workdir = typeof args.workdir === 'string' ? args.workdir : ''
      touches = commandTouch(ctx, command || workdir)
      label = `$ ${shorten(command || workdir || 'terminal')}`
    } else if (tool === 'search') {
      const pattern = typeof args.pattern === 'string' ? args.pattern.trim() : ''
      const folder = typeof args.path === 'string' ? args.path.trim() : ''
      const shown = shorten(pattern) || basename(folder) || ''
      label = shown ? `search ${shown}` : 'search'
    } else if (tool === 'web') {
      const verb = Object.hasOwn(WEB_TOOLS, name) ? WEB_TOOLS[name] : 'search'
      const value = verb === 'fetch' ? args.url ?? args.URL : args.query ?? args.q
      const shown = typeof value === 'string' ? shorten(value) : ''
      label = shown ? `web ${verb} ${shown}` : `web ${verb}`
    }
    const goal = name === 'delegate_task' ? delegateGoal(args.tasks) : ''
    if (name === 'delegate_task') label = goal ? `delegate ${shorten(goal)}` : 'delegate'
    const call = { owner: owner?.key, child: null }
    open.set(id, call)
    const activity = toolStart({ time, id, tool, label, touches, outsidePath })
    if (owner) activity.agent = owner.key
    if (owner?.endedAt != null) activity.keepFinished = true
    out.push(activity)
    if (name === 'delegate_task') {
      const key = `${childPrefix}~${(spawned += 1)}`
      const delegateId = typeof json.id === 'string' ? json.id.trim() : ''
      const childId = delegateChildId(json, args.tasks)
      call.child = { key, delegateId, childId, startedAt: time, endedAt: null }
      pruneAwaiting(time)
      awaitingWorker.add(call.child)
      if (delegateId !== '') delegations.set(delegateId, call.child)
      if (childId !== '') expectedChildren.set(childId, call.child)
      out.push({ time, type: 'agent.spawn', agent: parentKey, child: key, name: shorten(goal || 'delegate', 40), label })
    }
  }

  function endCall(json, time) {
    learnServersFromList(knownServers, json.servers, true)
    learnServersFromList(knownServers, json.tools, false)
    const id = typeof json.id === 'string' ? json.id : ''
    const call = open.get(id)
    if (!call) return
    open.delete(id)
    const ok = json.ok !== false
    out.push({ ...toolEnd({ time, id, ok }), ...(call.owner ? { agent: call.owner } : {}) })
    if (call.child) {
      call.child.endedAt = time
      out.push({ time, type: 'agent.end', agent: call.child.key, ok })
    }
  }

  const reader = createLineReader((line, time) => {
    const json = parseJson(line)
    if (json && typeof json === 'object' && typeof json.hermes === 'string') {
      if (json.hermes === 'call') startCall(json, time)
      else if (json.hermes === 'result') endCall(json, time)
      else if (json.hermes === 'tools') {
        learnServersFromList(knownServers, json.servers, true)
        learnServersFromList(knownServers, json.tools, false)
      }
      return
    }
    const found = LINE.exec(line)
    if (!found) return
    const [, verb, detail, seconds, mark, exit] = found
    const trimmedDetail = detail.trim()
    const tokens = trimmedDetail === '' ? [] : trimmedDetail.split(/\s+/)
    const firstDetail = tokens[0] ?? ''
    let mcpLabel = ''
    let mcpExtra = ''
    if (verb === 'mcp' || verb.startsWith('mcp_')) {
      const detailName = firstDetail.startsWith('mcp_') || firstDetail === 'mcp_list_tools' || firstDetail === 'mcp_call_tool'
      const toolName = detailName ? firstDetail : verb
      let usedDetail = detailName
      const restTokens = detailName ? tokens.slice(1) : tokens
      if (toolName === 'mcp_list_tools') {
        const serverArg = restTokens[0] && SERVER_TOKEN.test(restTokens[0]) ? restTokens[0] : ''
        if (serverArg) addServerName(knownServers, serverArg)
        mcpLabel = mcpLabelFor(toolName, serverArg ? { server: serverArg } : {}, knownServers)
      } else {
        if (toolName.startsWith('mcp__')) addServerName(knownServers, toolName.split('__')[1] ?? '')
        mcpLabel = mcpLabelFor(toolName, {}, knownServers)
        if (mcpLabel === '' && detailName) {
          usedDetail = false
          if (verb.startsWith('mcp__')) addServerName(knownServers, verb.split('__')[1] ?? '')
          mcpLabel = mcpLabelFor(verb, {}, knownServers)
        }
      }
      const urlSource = usedDetail ? restTokens.join(' ') : trimmedDetail
      const urls = extractUrls(urlSource)
      if (mcpLabel !== '' && urls.length > 0) mcpExtra = shorten(urls.join(' '))
    }
    const tool = mcpLabel !== '' ? 'mcp' : Object.hasOwn(VERBS, verb) ? VERBS[verb] : 'other'
    const id = `hermes-${(counter += 1)}`
    const startTime = time - Math.round(Number(seconds) * 1000)
    const ok = !mark || (exit !== undefined && Number(exit) === 0)
    let touches = []
    let outsidePath
    let label = `${verb} ${shorten(detail)}`
    if (tool === 'mcp') {
      label = mcpExtra !== '' ? `${mcpLabel} ${mcpExtra}` : mcpLabel
    } else if (tool === 'read' || tool === 'write' || tool === 'edit') {
      const bare = !/[\\/]/.test(detail)
      const named = bare ? resolveKnown(detail, ctx.files, near) : normalise(detail)
      const touched = fileTouch(ctx, named, tool)
      touches = touched.touches
      outsidePath = touched.outsidePath
      if (touched.relative && (indexFor(ctx.files).has(touched.relative) || dirname(touched.relative) !== '')) {
        near = dirname(touched.relative)
      }
      label = labelFor(tool, touched.relative, named)
    } else if (tool === 'shell') {
      const command = detail.replace(/\s+\+\s+\d+\s+commands?$/, '')
      touches = commandTouch(ctx, command)
      label = `$ ${shorten(command)}`
    } else if (tool === 'search') {
      label = `${verb} ${verb === 'grep' ? shorten(detail) : basename(detail)}`
    } else if (tool === 'web') {
      label = `web ${verb === 'fetch' ? 'fetch' : 'search'} ${shorten(detail)}`
    }
    out.push(toolStart({ time: startTime, id, tool, label, touches, outsidePath }))
    out.push(toolEnd({ time, id, ok }))
    if (verb === 'delegate') {
      const child = `${childPrefix}~${(spawned += 1)}`
      const goal = detail.replace(/^\d+x:\s*/i, '').replace(/(?:\.\.\.|…)\s*$/u, '')
      out.push({ time, type: 'agent.spawn', agent: parentKey, child, name: shorten(goal || 'delegate', 40), label })
      out.push({ time, type: 'agent.end', agent: child, ok })
    }
  })

  return {
    push(chunk, time) {
      out.length = 0
      reader.push(chunk, time)
      return [...out]
    },
    flush(time) {
      out.length = 0
      reader.flush(time)
      return [...out]
    },
  }
}
