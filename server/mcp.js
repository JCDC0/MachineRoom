import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { maskKeys } from '../src/briefs/audit.js'
import { maskProfilePaths } from '../src/model/paths.js'
import { writeFileAtomic } from './family.js'
import { killTree } from './processTree.js'

export const MCP_PROTOCOL_VERSION = '2024-11-05'
const MCP_SERVER_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,40}$/
export const MCP_LIST_TIMEOUT_MS = 8000
export const MCP_CALL_TIMEOUT_MS = 15000
export const MCP_CALL_CEILING_MS = 600000
const CHILD_KILL_DELAY_MS = 2000
const MCP_LIST_CACHE_MS = 60000

export const MCP_NAME_PROBLEM = 'The MCP server name must be 1 to 40 letters, digits, dashes or underscores.'
export const MCP_TRANSPORT_PROBLEM = 'The MCP transport must be stdio or http.'
export const MCP_COMMAND_PROBLEM = 'A stdio MCP server needs a command.'
export const MCP_URL_PROBLEM = 'An http MCP server needs a full http or https URL.'
export const MCP_ARGS_PROBLEM = 'The MCP server arguments must be a list of text.'
export const MCP_ENV_PROBLEM = 'The MCP server environment must map names to text.'
export const MCP_ENABLED_PROBLEM = 'The MCP server switch must be on or off.'
export const MCP_SAVE_CONFIRM_PROBLEM = 'Confirm saving the MCP server first.'
export const MCP_DELETE_CONFIRM_PROBLEM = 'Confirm deleting the MCP server first.'
export const MCP_CALL_CONFIRM_PROBLEM = 'The owner must confirm the tool call first.'
export const OWNER_MCP_PROBLEM = 'Only the owner can use the MCP servers.'
export const MCP_NOT_FOUND_PROBLEM = 'The MCP server was not found.'
export const MCP_SERVER_PROBLEM = 'Choose an MCP server.'
export const MCP_OFF_PROBLEM = 'The MCP server is turned off.'
export const MCP_TOOL_PROBLEM = 'Choose an MCP tool.'
export const MCP_TOOL_ARGS_PROBLEM = 'The tool arguments must be a JSON object.'
export const MCP_START_PROBLEM = 'The MCP server could not be started.'
export const MCP_STOPPED_PROBLEM = 'The MCP server stopped before it answered.'
export const MCP_TIMEOUT_PROBLEM = 'The MCP server did not answer in time.'
export const MCP_CEILING_PROBLEM = 'The MCP tool call ran past its ten minute limit.'
export const MCP_HTTP_PROBLEM = 'The MCP server did not answer.'
export const MCP_HTTP_STATUS_PROBLEM = 'The MCP server refused the request.'
export const MCP_JSON_PROBLEM = 'The MCP server answer was not JSON.'
const MCP_NO_ANSWER_PROBLEM = 'The MCP server did not answer the request.'
export const MCP_RPC_PROBLEM = 'The MCP server answered with an error:'
export const MCP_TOOLS_PROBLEM = 'The MCP server tools list was not a list.'

const MCP_RUNTIME_ENV = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA',
  'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'LANG', 'LC_ALL', 'USER', 'USERNAME', 'SHELL', 'TERM',
])
export const MCP_REPLY_LIMIT = 8 * 1024 * 1024
export const MCP_TOO_LARGE_PROBLEM = 'The MCP server answer was too large.'
export const MCP_RPC_DETAIL = 'It gave an error.'

export function mcpChildEnv(extra, base = process.env) {
  const env = {}
  for (const [name, value] of Object.entries(base)) {
    if (MCP_RUNTIME_ENV.has(name.toUpperCase())) env[name] = value
  }
  return { ...env, ...extra }
}

function pageRequest(req) {
  const headers = req.headers ?? {}
  if (headers.origin) return true
  if ((req.method ?? 'GET') !== 'GET') return false
  return headers['sec-fetch-site'] === 'same-origin'
}

class McpError extends Error {}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function textList(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function httpUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return false
  let url
  try {
    url = new URL(value.trim())
  } catch {
    return false
  }
  return url.protocol === 'http:' || url.protocol === 'https:'
}

export function mcpExistsProblem(name) {
  return `The MCP server ${name} is already saved.`
}

export function mcpFile(runsDir) {
  return join(runsDir, 'mcp.json')
}

export function mcpServerProblem(draft) {
  if (!isPlainObject(draft)) return MCP_NAME_PROBLEM
  const name = typeof draft.name === 'string' ? draft.name.trim() : ''
  if (!MCP_SERVER_NAME_PATTERN.test(name)) return MCP_NAME_PROBLEM
  const transport = typeof draft.transport === 'string' ? draft.transport.trim() : ''
  if (transport !== 'stdio' && transport !== 'http') return MCP_TRANSPORT_PROBLEM
  if (draft.args !== undefined && !textList(draft.args)) return MCP_ARGS_PROBLEM
  if (draft.env !== undefined && (!isPlainObject(draft.env) || !Object.values(draft.env).every((value) => typeof value === 'string'))) {
    return MCP_ENV_PROBLEM
  }
  if (draft.enabled !== undefined && typeof draft.enabled !== 'boolean') return MCP_ENABLED_PROBLEM
  if (transport === 'stdio') {
    if (typeof draft.command !== 'string' || draft.command.trim() === '') return MCP_COMMAND_PROBLEM
    return null
  }
  if (!httpUrl(draft.url)) return MCP_URL_PROBLEM
  return null
}

export function cleanMcpServer(draft) {
  const transport = draft.transport.trim()
  return {
    name: draft.name.trim(),
    transport,
    command: transport === 'stdio' ? draft.command.trim() : '',
    args: Array.isArray(draft.args) ? draft.args.map((arg) => arg) : [],
    env: isPlainObject(draft.env) ? { ...draft.env } : {},
    url: transport === 'http' ? draft.url.trim() : '',
    enabled: draft.enabled !== false,
  }
}

function maskText(text) {
  return maskProfilePaths(maskKeys(text).text)
}

function maskSecrets(text, secrets) {
  let masked = maskText(text)
  for (const secret of secrets) masked = masked.split(secret).join('[key]')
  return masked
}

function maskPublic(value, secrets = []) {
  if (typeof value === 'string') return maskSecrets(value, secrets)
  if (Array.isArray(value)) return value.map((item) => maskPublic(item, secrets))
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [maskSecrets(key, secrets), maskPublic(item, secrets)]))
  }
  return value
}

const SECRET_ENV_NAME = /(?:key|token|secret|password|passwd|auth|cookie|credential)/i
const MIN_SECRET_VALUE = 4

function secretValues(server) {
  const env = isPlainObject(server?.env) ? server.env : {}
  const values = []
  for (const [name, value] of Object.entries(env)) {
    if (!SECRET_ENV_NAME.test(name) || typeof value !== 'string') continue
    if (value.trim().length < MIN_SECRET_VALUE) continue
    values.push(value)
  }
  return [...new Set(values)].sort((a, b) => b.length - a.length)
}

export function publicMcpServer(server) {
  const env = isPlainObject(server?.env) ? server.env : {}
  return {
    name: server.name,
    transport: server.transport,
    command: maskText(server.command),
    args: maskPublic(server.args),
    url: maskText(server.url),
    enabled: server.enabled,
    envNames: Object.keys(env),
  }
}

export function readMcpServers(runsDir) {
  if (typeof runsDir !== 'string' || runsDir.trim() === '') return []
  let parsed
  try {
    parsed = JSON.parse(readFileSync(mcpFile(runsDir), 'utf8'))
  } catch {
    return []
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.servers) ? parsed.servers : []
  const servers = []
  const seen = new Set()
  for (const entry of list) {
    if (mcpServerProblem(entry) !== null) continue
    const server = cleanMcpServer(entry)
    if (seen.has(server.name)) continue
    seen.add(server.name)
    servers.push(server)
  }
  return servers
}

export function writeMcpServers(runsDir, servers, { rename = renameSync } = {}) {
  const file = mcpFile(runsDir)
  mkdirSync(dirname(file), { recursive: true })
  const list = Array.isArray(servers)
    ? servers.filter((entry) => mcpServerProblem(entry) === null).map((entry) => cleanMcpServer(entry))
    : []
  const content = `${JSON.stringify({ servers: list }, null, 2)}\n`
  writeFileAtomic(file, content, { rename })
}

export function upsertMcpServer(runsDir, entry) {
  const problem = mcpServerProblem(entry)
  if (problem !== null) return { ok: false, problem }
  const servers = readMcpServers(runsDir)
  const index = servers.findIndex((item) => item.name === entry.name.trim())
  const saved = index === -1 ? null : servers[index]
  if (entry.create === true && saved) {
    return { ok: false, conflict: true, problem: mcpExistsProblem(saved.name) }
  }
  let merged = saved && entry.env === undefined ? { ...entry, env: saved.env } : { ...entry }
  if (saved) {
    for (const field of ['command', 'url', 'args']) {
      const previous = field === 'args' ? saved.args : [saved[field]]
      const incoming = field === 'args' ? merged.args : [merged[field]]
      if (!Array.isArray(incoming)) continue
      if (field === 'args' && incoming.some((value, index) => {
        const matches = previous.filter((item) => item !== value && maskText(item) === value)
        return matches.length > 0 && (incoming.length !== previous.length || (matches.length > 1 && maskText(previous[index]) !== value))
      })) return { ok: false, problem: 'Replace the masked arguments with complete values before changing their order or count.' }
      const restored = incoming.map((value, index) => {
        const original = previous[index] !== value && maskText(previous[index] ?? '') === value
          ? previous[index]
          : previous.find((item) => maskText(item) === value && item !== value)
        return original ?? value
      })
      if (restored.some((value, index) => value === incoming[index] && previous.some((item) => item !== maskText(item) && /\[key\]|%USERPROFILE%|%LOCALAPPDATA%|%APPDATA%|%TEMP%|\$XDG_STATE_HOME|~/.test(value)))) {
        return { ok: false, problem: 'Replace the masked value with a complete new value.' }
      }
      merged = { ...merged, [field]: field === 'args' ? restored : restored[0] }
    }
  }
  const server = cleanMcpServer(merged)
  if (index === -1) servers.push(server)
  else servers[index] = server
  writeMcpServers(runsDir, servers)
  return { ok: true, server, servers }
}

export function removeMcpServer(runsDir, name) {
  const wanted = typeof name === 'string' ? name.trim() : ''
  const servers = readMcpServers(runsDir)
  const index = servers.findIndex((entry) => entry.name === wanted)
  if (index === -1) return { ok: false, missing: true, problem: MCP_NOT_FOUND_PROBLEM }
  const [server] = servers.splice(index, 1)
  writeMcpServers(runsDir, servers)
  return { ok: true, server, servers }
}

function timeoutValue(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : fallback
}

function timeoutProblem() {
  return new McpError(MCP_TIMEOUT_PROBLEM)
}

function isAbort(error) {
  return error?.name === 'TimeoutError' || error?.name === 'AbortError'
}

function answerFrom(messages, id) {
  const all = []
  for (const message of Array.isArray(messages) ? messages : [messages]) {
    if (Array.isArray(message)) all.push(...message)
    else all.push(message)
  }
  const answer = all.find((item) => isPlainObject(item) && item.id === id)
  if (!answer) throw new McpError(MCP_NO_ANSWER_PROBLEM)
  if (answer.error) throw new McpError(`${MCP_RPC_PROBLEM} ${MCP_RPC_DETAIL}`)
  return answer.result ?? null
}

function sseMessages(text) {
  const messages = []
  let data = []
  const flush = () => {
    if (data.length === 0) return
    const raw = data.join('\n')
    data = []
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new McpError(MCP_JSON_PROBLEM)
    }
    messages.push(parsed)
  }
  for (const line of String(text).split(/\r?\n/)) {
    if (line === '') {
      flush()
      continue
    }
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
  }
  flush()
  return messages
}

function terminateChild(child) {
  try {
    if (!killTree(child)) child.kill?.()
  } catch {}
}

function closeChild(child, signal) {
  if (!child) return
  if (signal?.aborted) return
  try {
    child.stdin?.end()
  } catch {}
  if (child.exitCode != null || child.signalCode != null) return
  const timer = setTimeout(() => terminateChild(child), CHILD_KILL_DELAY_MS)
  timer.unref?.()
  child.once?.('exit', () => clearTimeout(timer))
}

function isProgress(message, tokens) {
  return (
    isPlainObject(message) &&
    message.id === undefined &&
    message.method === 'notifications/progress' &&
    tokens.has(message.params?.progressToken) &&
    Number.isFinite(message.params?.progress)
  )
}

function stdioSession(server, { timeoutMs, ceilingMs, spawnImpl = spawn, cwd = process.cwd(), signal, children, replyLimit = MCP_REPLY_LIMIT }, work) {
  return new Promise((resolveSession) => {
    let child = null
    let settled = false
    let timer = null
    let ceilingTimer = null
    const tokens = new Set()
    let nextId = 0
    let buffer = ''
    const pending = new Map()

    const finish = (value) => {
      if (settled) return
      settled = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      clearTimeout(ceilingTimer)
      for (const { reject } of pending.values()) reject(new McpError(MCP_STOPPED_PROBLEM))
      pending.clear()
      signal?.removeEventListener('abort', stop)
      closeChild(child, signal)
      resolveSession(value)
    }

    const fail = (problem) => finish({ ok: false, problem })
    const stop = () => fail(MCP_STOPPED_PROBLEM)

    const readLine = (line) => {
      if (settled) return
      const text = line.trim()
      if (text === '') return
      let message
      try {
        message = JSON.parse(text)
      } catch {
        return
      }
      if (isProgress(message, tokens)) {
        clearTimeout(timer)
        timer = setTimeout(() => fail(MCP_TIMEOUT_PROBLEM), timeoutMs)
        return
      }
      if (!isPlainObject(message) || message.id === undefined || message.id === null) return
      const answer = pending.get(message.id)
      if (!answer) return
      pending.delete(message.id)
      answer.receive(message)
    }

    const write = (message) => {
      try {
        child.stdin.write(`${JSON.stringify(message)}\n`)
      } catch {
        fail(MCP_START_PROBLEM)
      }
    }

    const request = (method, params) =>
      new Promise((resolveRequest, rejectRequest) => {
        if (settled) {
          rejectRequest(new McpError(MCP_STOPPED_PROBLEM))
          return
        }
        nextId += 1
        const id = nextId
        if (params?._meta?.progressToken !== undefined) tokens.add(params._meta.progressToken)
        pending.set(id, {
          reject: rejectRequest,
          receive(message) {
            if (message.error) {
              rejectRequest(new McpError(`${MCP_RPC_PROBLEM} ${MCP_RPC_DETAIL}`))
              return
            }
            resolveRequest(message.result ?? null)
          },
        })
        write({ jsonrpc: '2.0', id, method, params })
      })

    const notify = (method, params) => {
      write({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
    }

    try {
      child = spawnImpl(server.command, server.args, {
        cwd,
        detached: process.platform !== 'win32',
        env: mcpChildEnv(server.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
      })
    } catch {
      fail(MCP_START_PROBLEM)
      return
    }

    if (child && children) {
      children.add(child)
      child.once?.('close', () => children.delete(child))
    }
    child?.stdin?.on?.('error', () => fail(MCP_STOPPED_PROBLEM))
    child?.on?.('error', () => fail(MCP_START_PROBLEM))
    if (!child?.stdin || !child.stdout) {
      fail(MCP_START_PROBLEM)
      return
    }

    const tooLarge = () => {
      buffer = ''
      terminateChild(child)
      fail(MCP_TOO_LARGE_PROBLEM)
    }

    child.stdout.on('data', (chunk) => {
      if (settled) return
      buffer += String(chunk)
      let cut = buffer.indexOf('\n')
      while (cut !== -1) {
        const line = buffer.slice(0, cut)
        buffer = buffer.slice(cut + 1)
        if (line.length > replyLimit) return tooLarge()
        readLine(line)
        if (settled) return
        cut = buffer.indexOf('\n')
      }
      if (buffer.length > replyLimit) tooLarge()
    })
    child.stderr?.on('data', () => {})
    child.on?.('exit', () => {
      if (!settled && pending.size > 0) stop()
    })
    signal?.addEventListener('abort', stop, { once: true })

    timer = setTimeout(() => fail(MCP_TIMEOUT_PROBLEM), timeoutMs)
    if (ceilingMs) ceilingTimer = setTimeout(() => fail(MCP_CEILING_PROBLEM), ceilingMs)

    const start = async () => {
      await request('initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'machineroom', version: '1' },
      })
      notify('notifications/initialized')
      return work({ request, notify })
    }

    start().then(
      (value) => finish(value),
      (error) => fail(error instanceof McpError ? error.message : MCP_STOPPED_PROBLEM)
    )
  })
}

async function httpSession(server, { timeoutMs, ceilingMs, fetchImpl = fetch, signal: stopSignal, replyLimit = MCP_REPLY_LIMIT }, work) {
  let deadline = Date.now() + timeoutMs
  const ceilingAt = ceilingMs ? Date.now() + ceilingMs : Infinity
  const tokens = new Set()
  const expired = () => {
    if (stopSignal?.aborted) return new McpError(MCP_STOPPED_PROBLEM)
    return Date.now() >= ceilingAt ? new McpError(MCP_CEILING_PROBLEM) : timeoutProblem()
  }
  const idle = () => {
    deadline = Date.now() + timeoutMs
  }
  let nextId = 0
  let sessionId = ''

  const post = async (message, { reply = true } = {}) => {
    if (stopSignal?.aborted || Math.min(deadline, ceilingAt) - Date.now() <= 0) throw expired()
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    }
    if (sessionId !== '') headers['mcp-session-id'] = sessionId
    const controller = new AbortController()
    let abortTimer = null
    const arm = () => {
      clearTimeout(abortTimer)
      abortTimer = setTimeout(() => controller.abort(), Math.max(1, Math.min(deadline, ceilingAt) - Date.now()))
    }
    arm()
    try {
      const signal = stopSignal ? AbortSignal.any([stopSignal, controller.signal]) : controller.signal
      return await exchange(message, headers, signal, reply, arm)
    } finally {
      clearTimeout(abortTimer)
    }
  }

  const exchange = async (message, headers, signal, reply, arm) => {
    let response
    try {
      response = await fetchImpl(server.url, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: JSON.stringify(message),
        signal,
      })
    } catch (error) {
      throw isAbort(error) ? expired() : new McpError(MCP_HTTP_PROBLEM)
    }
    const nextSession = response?.headers?.get?.('mcp-session-id')
    if (typeof nextSession === 'string' && nextSession !== '') sessionId = nextSession
    if (!response?.ok) {
      const status = Number(response?.status)
      const detail = Number.isInteger(status) && status > 0 ? ` It answered ${status}.` : ''
      throw new McpError(`${MCP_HTTP_STATUS_PROBLEM}${detail}`)
    }
    if (!reply) {
      try {
        await response.body?.cancel()
      } catch {}
      return null
    }
    const status = Number(response.status)
    if (status === 202 || status === 204) return null
    const type = String(response.headers?.get?.('content-type') ?? '').toLowerCase()
    let text
    try {
      if (response.body?.getReader) {
        text = await readStream(response.body.getReader(), arm, tokens.size > 0 && type.includes('text/event-stream'))
      } else {
        text = await response.text()
        if (text.length > replyLimit) throw new McpError(MCP_TOO_LARGE_PROBLEM)
      }
    } catch (error) {
      throw isAbort(error) ? expired() : error instanceof McpError ? error : new McpError(MCP_HTTP_PROBLEM)
    }
    if (String(text).trim() === '') throw new McpError(MCP_NO_ANSWER_PROBLEM)
    if (type.includes('text/event-stream')) return sseMessages(text)
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new McpError(MCP_JSON_PROBLEM)
    }
    return parsed
  }

  const readStream = async (reader, arm, watch) => {
    const decoder = new TextDecoder()
    let text = ''
    let seen = 0
    let bytes = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return text
      bytes += value?.length ?? 0
      if (bytes > replyLimit) {
        await reader.cancel().catch(() => {})
        throw new McpError(MCP_TOO_LARGE_PROBLEM)
      }
      text += typeof value === 'string' ? value : decoder.decode(value, { stream: true })
      if (!watch) continue
      let cut = seen
      for (const gap of text.slice(seen).matchAll(/\r?\n\r?\n/g)) cut = seen + gap.index + gap[0].length
      if (cut === seen) continue
      let found = false
      for (const message of sseMessages(text.slice(seen, cut))) {
        if (isProgress(message, tokens)) found = true
      }
      seen = cut
      if (found) {
        idle()
        arm()
      }
    }
  }

  const request = async (method, params) => {
    nextId += 1
    const id = nextId
    if (params?._meta?.progressToken !== undefined) tokens.add(params._meta.progressToken)
    const messages = await post({ jsonrpc: '2.0', id, method, params })
    return answerFrom(messages, id)
  }

  const notify = (method, params) => post({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }, { reply: false })

  await request('initialize', {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: 'machineroom', version: '1' },
  })
  await notify('notifications/initialized')
  return work({ request, notify })
}

async function runSession(serverConfig, options, work) {
  if (options.signal?.aborted) return { ok: false, problem: MCP_STOPPED_PROBLEM }
  const problem = mcpServerProblem(serverConfig)
  if (problem !== null) return { ok: false, problem }
  const server = cleanMcpServer(serverConfig)
  try {
    if (server.transport === 'http') return await httpSession(server, options, work)
    return await stdioSession(server, options, work)
  } catch (error) {
    return { ok: false, problem: error instanceof McpError ? error.message : MCP_STOPPED_PROBLEM }
  }
}

function readToolList(result) {
  if (!Array.isArray(result?.tools)) throw new McpError(MCP_TOOLS_PROBLEM)
  const tools = []
  for (const item of result.tools) {
    if (!isPlainObject(item)) continue
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (name === '') continue
    tools.push({
      name,
      description: typeof item.description === 'string' ? item.description : '',
      inputSchema: isPlainObject(item.inputSchema) ? item.inputSchema : { type: 'object', properties: {} },
    })
  }
  return tools
}

export async function listMcpServerTools(serverConfig, options = {}) {
  const timeoutMs = timeoutValue(options.timeoutMs, MCP_LIST_TIMEOUT_MS)
  return runSession(serverConfig, { ...options, timeoutMs }, async (session) => {
    const result = await session.request('tools/list', {})
    return { ok: true, tools: maskPublic(readToolList(result), secretValues(serverConfig)) }
  })
}

export async function callMcpServerTool(serverConfig, toolName, toolArgs = {}, options = {}) {
  const name = typeof toolName === 'string' ? toolName.trim() : ''
  if (name === '') return { ok: false, problem: MCP_TOOL_PROBLEM }
  const args = toolArgs === undefined || toolArgs === null ? {} : toolArgs
  if (!isPlainObject(args)) return { ok: false, problem: MCP_TOOL_ARGS_PROBLEM }
  const timeoutMs = timeoutValue(options.timeoutMs, MCP_CALL_TIMEOUT_MS)
  const ceilingMs = timeoutValue(options.ceilingMs, MCP_CALL_CEILING_MS)
  const progressToken = `mr-${randomUUID()}`
  return runSession(serverConfig, { ...options, timeoutMs, ceilingMs }, async (session) => {
    const result = await session.request('tools/call', { name, arguments: args, _meta: { progressToken } })
    return { ok: true, result: maskPublic(result ?? null, secretValues(serverConfig)) }
  })
}

export async function listAllMcpTools(runsDir, options = {}) {
  const enabled = readMcpServers(runsDir).filter((server) => server.enabled)
  const answers = await Promise.all(
    enabled.map(async (server) => ({
      server,
      answer: await cachedToolList(runsDir, server, options.cwd, () => listMcpServerTools(server, options)),
    }))
  )
  const tools = []
  const errors = []
  for (const { server, answer } of answers) {
    if (answer.ok) {
      for (const tool of answer.tools) {
        tools.push({ server: server.name, name: tool.name, description: tool.description, inputSchema: tool.inputSchema })
      }
    } else {
      errors.push({ server: server.name, problem: answer.problem })
    }
  }
  return { ok: errors.length === 0, tools, errors }
}

const toolListCache = new Map()
const toolListRequests = new Map()

function sortedKeys(_key, value) {
  if (!isPlainObject(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map((name) => [name, value[name]]))
}

function toolListKey(runsDir, server, cwd) {
  const digest = createHash('sha256').update(JSON.stringify(server, sortedKeys)).digest('hex')
  return JSON.stringify([runsDir, server.name, cwd, digest])
}

function cachedToolList(runsDir, server, cwd, load) {
  const key = toolListKey(runsDir, server, cwd)
  const now = Date.now()
  for (const [held, entry] of toolListCache) {
    if (entry.expiresAt <= now) toolListCache.delete(held)
  }
  const entry = toolListCache.get(key)
  if (entry) return Promise.resolve(entry.answer)
  const running = toolListRequests.get(key)
  if (running) return running
  const request = load().then(
    (answer) => {
      toolListRequests.delete(key)
      if (answer.ok) toolListCache.set(key, { answer, expiresAt: Date.now() + MCP_LIST_CACHE_MS })
      return answer
    },
    (error) => {
      toolListRequests.delete(key)
      throw error
    }
  )
  toolListRequests.set(key, request)
  return request
}

export async function callMcpTool(runsDir, request = {}, options = {}) {
  const wanted = typeof request?.server === 'string' ? request.server.trim() : ''
  if (wanted === '') return { ok: false, problem: MCP_SERVER_PROBLEM }
  const server = readMcpServers(runsDir).find((entry) => entry.name === wanted) ?? null
  if (!server) return { ok: false, problem: MCP_NOT_FOUND_PROBLEM }
  if (!server.enabled) return { ok: false, problem: MCP_OFF_PROBLEM }
  const tool = typeof request?.tool === 'string' ? request.tool.trim() : ''
  if (tool === '') return { ok: false, problem: MCP_TOOL_PROBLEM }
  const args = request?.arguments === undefined || request?.arguments === null ? {} : request.arguments
  if (!isPlainObject(args)) return { ok: false, problem: MCP_TOOL_ARGS_PROBLEM }
  return callMcpServerTool(server, tool, args, options)
}

export function createMcpApi(options = {}) {
  const runsDir = options.runsFolder ?? ''
  const sendJson = options.sendJson
  const readJsonBody = options.readJsonBody
  const notify = options.notify
  const controller = new AbortController()
  const children = new Set()
  const sessionOptions = { cwd: options.projectRoot, signal: controller.signal, children }

  function stop() {
    controller.abort()
    for (const child of children) {
      if (child.exitCode == null && child.signalCode == null) terminateChild(child)
    }
    children.clear()
  }

  async function handle(req, res, url) {
    const path = url.pathname
    const method = req.method ?? 'GET'
    const deleteMatch = /^\/api\/mcp\/servers\/([^/]+)\/delete$/.exec(path)
    const known = path === '/api/mcp/servers' || path === '/api/mcp/tools' || path === '/api/mcp/call' || Boolean(deleteMatch)
    if (!known) return false
    if (!pageRequest(req)) {
      sendJson(req, res, 403, { error: OWNER_MCP_PROBLEM })
      return true
    }

    if (path === '/api/mcp/servers') {
      if (method === 'GET') {
        sendJson(req, res, 200, { ok: true, servers: readMcpServers(runsDir).map(publicMcpServer) })
        return true
      }
      if (method !== 'POST') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: MCP_SAVE_CONFIRM_PROBLEM })
        return true
      }
      const answer = upsertMcpServer(runsDir, body)
      if (!answer.ok) {
        sendJson(req, res, answer.conflict ? 409 : 400, { error: answer.problem })
        return true
      }
      if (typeof notify === 'function') notify({ topic: 'mcp' })
      sendJson(req, res, 200, {
        ok: true,
        server: publicMcpServer(answer.server),
        servers: answer.servers.map(publicMcpServer),
      })
      return true
    }

    if (deleteMatch) {
      if (method !== 'POST') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: MCP_DELETE_CONFIRM_PROBLEM })
        return true
      }
      let name
      try {
        name = decodeURIComponent(deleteMatch[1])
      } catch {
        name = deleteMatch[1]
      }
      const answer = removeMcpServer(runsDir, name)
      if (!answer.ok) {
        sendJson(req, res, 404, { error: answer.problem })
        return true
      }
      if (typeof notify === 'function') notify({ topic: 'mcp' })
      sendJson(req, res, 200, {
        ok: true,
        deleted: answer.server.name,
        servers: answer.servers.map(publicMcpServer),
      })
      return true
    }

    if (path === '/api/mcp/tools') {
      if (method !== 'GET') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      sendJson(req, res, 200, maskPublic(await listAllMcpTools(runsDir, sessionOptions)))
      return true
    }

    if (path === '/api/mcp/call') {
      if (method !== 'POST') {
        sendJson(req, res, 405, { error: 'Method not allowed.' })
        return true
      }
      const body = await readJsonBody(req, res)
      if (body === null) return true
      if (body.confirmed !== true) {
        sendJson(req, res, 400, { error: MCP_CALL_CONFIRM_PROBLEM })
        return true
      }
      const answer = await callMcpTool(runsDir, body, sessionOptions)
      sendJson(req, res, 200, maskPublic({ ok: answer.ok === true, result: answer.result ?? null, problem: answer.problem ?? null }))
      return true
    }

    return false
  }

  return { handle, stop }
}
