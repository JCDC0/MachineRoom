#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'
import { keyFromFile, withCredentialStoreLock } from '../server/family.js'
import { killTree } from '../server/processTree.js'
import { runsFolder } from '../server/lanes-source.js'
import { gitPath, programPath } from '../server/programPath.js'
import { SEARCH_OFF, fetchPage, readSearchChoice, searchWeb } from '../server/search.js'
import { childEnvironment } from '../src/briefs/run.js'
import { callMcpTool, listAllMcpTools, mcpResultText, mcpRunsDir } from './mcp-bridge.mjs'

const DEFAULT_URL = 'https://openrouter.ai/api/v1'
const FETCH_TIMEOUT_MS = 300000
const FETCH_TIMEOUT_MIN_MS = 10000
const FETCH_TIMEOUT_MAX_MS = 1800000
const SHELL_TIMEOUT_MS = 120000
const SHELL_TIMEOUT_MAX_S = 600
const SHELL_HEAD_LIMIT = 2000
const SHELL_TAIL_LIMIT = 6000
const DEFAULT_MAX_STEPS = 200
const MAX_TOKENS = 32000
const DEFAULT_CONTEXT_CHARS = 400000
const TOOL_RESULT_REMOVED = '[Output removed to save room. Run the tool again if it is needed.]'
const TOOL_RESULT_CUT = '\n[Output cut to save room.]'
const ASSISTANT_TEXT_REMOVED = '[Text removed to save room.]'
const TOOL_ARGUMENTS_REMOVED = '[Arguments removed to save room.]'
const NEWEST_READABLE_CHARS = 2000
const INSTRUCTIONS_LIMIT = 20000
const RETRY_LIMIT = 4
const DAMAGED_RETRY_LIMIT = 1
const RETRY_BASE_MS = 2000
const RETRY_MAX_MS = 60000
const RETRY_STATUS = new Set([429, 500, 502, 503, 529])
const POST_TIMEOUT_MS = 15 * 60 * 1000
const NUDGE = 'Continue with the task. Use tools, or say you are done.'
const LOOP_WARNING = 'This call has failed the same way three times. Try something else or stop and report.'
const LOOP_WARN_AT = 3
const LOOP_STOP_AT = 5
const LOOP_STOP_EXIT_CODE = 4
const SEARCH_MATCH_LIMIT = 200
const SEARCH_LINE_LIMIT = 300
const SEARCH_FILE_LIMIT = 2000000
const GLOB_FILE_LIMIT = 500
const GIT_LIST_BUFFER = 64 * 1024 * 1024
const READ_LINE_LIMIT = 2000
const READ_LINE_WIDTH = 2000
const READ_BINARY_BYTES = 8192
const READ_SIZE_LIMIT = 50 * 1024 * 1024
const READ_CHUNK_BYTES = 64 * 1024
const READ_MORE = '[more lines. Read again with offset to see them.]'
const MISSING_KEY = 'Set MACHINEROOM_API_KEY or OPENROUTER_API_KEY.'
const MCP_TEXT_LIMIT = 20000
const MCP_EMPTY = 'No MCP servers are configured.'

function envNumber(env, name, fallback) {
  const value = Number(env?.[name])
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback
}

function platformName(platform) {
  if (platform === 'win32') return 'Windows'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return String(platform)
}

function instructionDocs(cwd) {
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const full = join(cwd, name)
    let info
    try {
      info = statSync(full)
    } catch {
      continue
    }
    if (!info.isFile()) continue
    try {
      return { name, text: readFileSync(full, 'utf8').slice(0, INSTRUCTIONS_LIMIT) }
    } catch {}
  }
  return null
}

function systemPrompt({ cwd, shell, platform = process.platform, date = new Date() } = {}) {
  const file = typeof shell?.file === 'string' && shell.file !== '' ? shell.file : '/bin/sh'
  const lines = [
    `You are MachineRoom, a coding agent. Work only inside the working folder ${cwd}.`,
    `The system is ${platformName(platform)}. run_shell runs commands with ${file}.`,
    `Today is ${date.toISOString().slice(0, 10)}.`,
    'Use the tools to read, write, edit, list, search and run commands.',
    "Read a file before you edit it. Keep changes small. Run the project's tests when you change code.",
    'When the work is done, reply with plain text and no tool call, ending with a short report of what you changed and what you could not check.',
  ]
  const docs = instructionDocs(cwd)
  if (docs) lines.push(`Project instructions from ${docs.name}:`, docs.text)
  return lines.join('\n')
}

const CORE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read one file. Lines are numbered from 1. Reads 2000 lines at most.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          offset: { type: 'number', description: 'The first line to read, 1-based.' },
          limit: { type: 'number', description: 'How many lines to read, 2000 at most.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Write a file, making its folders when needed.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Replace an exact string in a file. Set replace_all to replace every match.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          old_string: { type: 'string' },
          new_string: { type: 'string' },
          replace_all: { type: 'boolean' },
        },
        required: ['path', 'old_string', 'new_string'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_dir',
      description: 'List the entries in a folder.',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search',
      description: 'Find a regular expression in the files under a folder. Skips files git ignores.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          path: { type: 'string' },
          glob: { type: 'string', description: 'Only search files that match this glob, such as *.js.' },
          ignore_case: { type: 'boolean' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'glob_files',
      description: 'List the files that match a glob, such as *.js, sorted by name.',
      parameters: {
        type: 'object',
        properties: { pattern: { type: 'string' }, path: { type: 'string' } },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_shell',
      description: 'Run a command in the working folder. On Windows it uses Git Bash.',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' }, timeout: { type: 'number', description: 'Seconds to wait, 600 at most.' } },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the web and return up to 8 results.',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: 'Fetch an http or https page as plain text.',
      parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    },
  },
]

const MCP_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'mcp_list_tools',
      description: 'List the tools the configured MCP servers offer.',
      parameters: { type: 'object', properties: { server: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'mcp_call_tool',
      description: 'Call a tool on a configured MCP server.',
      parameters: {
        type: 'object',
        properties: {
          server: { type: 'string' },
          tool: { type: 'string' },
          arguments: { type: 'object' },
        },
        required: ['server', 'tool'],
      },
    },
  },
]

const TOOLS = [...CORE_TOOLS, ...MCP_TOOLS]

const PLAN_TOOL_NAMES = new Set(['read_file', 'list_dir', 'search', 'glob_files', 'web_search', 'web_fetch', 'mcp_list_tools'])
const EDIT_TOOL_NAMES = new Set([...PLAN_TOOL_NAMES, 'write_file', 'edit_file'])
const AUTO_SHELL_PROBLEM = 'Auto mode does not run this command.'
const AUTO_FORBIDDEN = [
  /\brm\b[^\n;&|]*\s(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)\b/i,
  /\bRemove-Item\b[^\n;&|]*-Recurse\b/i,
  /\bdel(?:ete)?\s+[^\n;&|]*\/s\b/i,
  /\brmdir\s+[^\n;&|]*\/s\b/i,
  /\brd\s+[^\n;&|]*\/s\b/i,
  /\berase\s+[^\n;&|]*\/s\b/i,
  /\bgit\b[^\n;&|]*\bpush\b/i,
  /\bgit\b[^\n;&|]*\breset\b[^\n;&|]*--hard\b/i,
  /\bgit\b[^\n;&|]*\bclean\b/i,
  /\bgit\b[^\n;&|]*\bcheckout\b[^\n;&|]*--/i,
  /\bgit\b[^\n;&|]*\bbranch\b[^\n;&|]*-[dD]\b/i,
  /(?:^|[;&|]\s*|["'`]|(?:-c|\/[ck])\s+)(?:\S*[\\/])?format(?:\.com)?\b/i,
  /(?:^|[;&|]\s*|["'`]|(?:-c|\/[ck])\s+)(?:\S*[\\/])?shutdown(?:\.exe)?\b/i,
  /(?:^|[;&|]\s*|["'`]|(?:-c|\/[ck])\s+)(?:\S*[\\/])?mkfs(?:\.\w+)?\b/i,
]

function permissionModeFrom(env) {
  const value = String(env?.MACHINEROOM_PERMISSION_MODE ?? '').trim().toLowerCase()
  return ['plan', 'edits', 'ask', 'auto', 'bypass'].includes(value) ? value : ''
}

const PERMISSION_MODE = permissionModeFrom(process.env)

function toolsForMode(mode) {
  if (mode === 'plan') return TOOLS.filter((tool) => PLAN_TOOL_NAMES.has(tool.function.name))
  if (mode === 'edits') return TOOLS.filter((tool) => EDIT_TOOL_NAMES.has(tool.function.name))
  return TOOLS
}

const MODE_TOOLS = toolsForMode(PERMISSION_MODE)
const MODE_TOOL_NAMES = new Set(MODE_TOOLS.map((tool) => tool.function.name))
const MODE_REFUSES_TOOLS = MODE_TOOLS.length < TOOLS.length

function autoShellProblem(command) {
  if (PERMISSION_MODE !== 'auto') return ''
  return AUTO_FORBIDDEN.some((pattern) => pattern.test(command)) ? AUTO_SHELL_PROBLEM : ''
}

const APPROVAL_TOOLS = new Set(['write_file', 'edit_file', 'run_shell', 'mcp_call_tool'])
const APPROVAL_WAIT_MS = 4.5 * 60 * 1000
const APPROVAL_DENIED = 'The owner did not allow it.'

function approvalSettings() {
  const bridge = String(process.env.MACHINEROOM_BRIDGE ?? '').trim().replace(/\/+$/, '')
  const id = String(process.env.MACHINEROOM_ORCHESTRATOR_ID ?? '').trim() || 'orchestrator'
  const token = String(process.env.MACHINEROOM_ORCHESTRATOR_TOKEN ?? '').trim()
  return { bridge, id, token }
}

async function askApproval(tool, input) {
  if (PERMISSION_MODE !== 'ask') return null
  const { bridge, id, token } = approvalSettings()
  if (!bridge || !token) return { text: 'The approval bridge is not configured.', isError: true }
  let response
  try {
    response = await fetch(`${bridge}/api/orchestrator/approvals`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-MachineRoom-Orchestrator': token,
      },
      body: JSON.stringify({ id, tool, input }),
      signal: AbortSignal.timeout(APPROVAL_WAIT_MS),
    })
  } catch (error) {
    return { text: `The approval request failed: ${String(error?.message ?? error)}`, isError: true }
  }
  let answer = null
  try {
    answer = await response.json()
  } catch {
    answer = null
  }
  if (!response.ok) {
    const problem = typeof answer?.error === 'string' && answer.error.trim() ? answer.error : 'The approval request failed.'
    return { text: problem, isError: true }
  }
  if (answer?.allow === true) return null
  const message = typeof answer?.message === 'string' && answer.message.trim() ? answer.message : APPROVAL_DENIED
  return { text: message, isError: true }
}

function writeJson(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

function sanitize(text, key) {
  const value = String(text ?? '')
  return key ? value.replaceAll(key, '[key]') : value
}

function parseArgs(argv) {
  const options = { model: '', cwd: process.cwd(), endpoint: '', prompt: '', reasoning: '', transcript: '' }
  const words = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--model' || arg === '--cwd' || arg === '--endpoint' || arg === '--reasoning' || arg === '--transcript') {
      const value = argv[index + 1]
      if (value === undefined) throw new Error(`${arg} needs a value.`)
      options[arg.slice(2)] = value
      index += 1
      continue
    }
    if (arg === '--help' || arg === '-h') {
      process.stdout.write('Usage: node scripts/mr-agent.mjs --model ID [--endpoint NAME] [--cwd FOLDER] [--reasoning EFFORT] [--transcript FILE] PROMPT\n')
      return null
    }
    if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}.`)
    words.push(arg)
  }
  if (!String(options.model).trim()) throw new Error('--model needs a model id.')
  options.prompt = words.join(' ').trim()
  if (!options.prompt) throw new Error('The prompt is missing.')
  options.endpoint = String(options.endpoint).trim()
  options.cwd = workingFolder(options.cwd)
  return options
}

function workingFolder(value) {
  const folder = resolve(String(value || '.'))
  let info
  try {
    info = statSync(folder)
  } catch {
    throw new Error(`The working folder ${folder} was not found.`)
  }
  if (!info.isDirectory()) throw new Error(`The working folder ${folder} is not a folder.`)
  return folder
}

function keyFrom(env) {
  for (const name of ['MACHINEROOM_API_KEY', 'OPENROUTER_API_KEY']) {
    const value = env?.[name]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return ''
}

function baseUrl(env) {
  const value = env?.MACHINEROOM_API_URL
  const url = typeof value === 'string' && value.trim() !== '' ? value.trim() : DEFAULT_URL
  return url.replace(/\/+$/, '')
}

export function runsFolderFrom(env = process.env) {
  return runsFolder(env)
}

function readEndpoint(runsFolder, name) {
  let parsed
  try {
    parsed = JSON.parse(readFileSync(join(runsFolder, 'endpoints.json'), 'utf8'))
  } catch {
    return null
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.endpoints) ? parsed.endpoints : []
  return list.find((entry) => entry && entry.name === name) ?? null
}

async function keyForSlot(runsFolder, name) {
  return keyFromFile(runsFolder, name)
}

function modelForEndpoint(endpoint, model) {
  const prefix = `${endpoint.name}/`
  return model.startsWith(prefix) ? model.slice(prefix.length) : model
}

function counted(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function usageOf(data) {
  const usage = data?.usage && typeof data.usage === 'object' && !Array.isArray(data.usage) ? data.usage : {}
  const input = counted(usage.input_tokens) ?? counted(usage.prompt_tokens) ?? 0
  const output = counted(usage.output_tokens) ?? counted(usage.completion_tokens) ?? 0
  const cost = counted(usage.cost) ?? counted(usage.total_cost_usd) ?? counted(usage.total_cost) ?? counted(data?.cost)
  const cachedInput = counted(usage.prompt_tokens_details?.cached_tokens) ?? counted(usage.cache_read_input_tokens)
  return { input, output, cost, cachedInput }
}

function replyOf(data) {
  const choice = Array.isArray(data?.choices) ? data.choices[0] : null
  const message = choice?.message
  if (!message || typeof message !== 'object' || Array.isArray(message)) throw new Error('The API answer had no message.')
  return message
}

function providerErrorOf(data, choice) {
  for (const value of [data?.error, choice?.error, choice?.message?.error]) {
    if (value === undefined || value === null || value === false) continue
    if (typeof value === 'string') return value.trim() === '' ? 'The provider reported an error.' : value.trim()
    if (typeof value === 'object' && !Array.isArray(value)) {
      const message = typeof value.message === 'string' ? value.message.trim() : ''
      return message === '' ? 'The provider reported an error.' : message
    }
    return 'The provider reported an error.'
  }
  if (choice?.finish_reason === 'error' || choice?.finish_reason === 'failed') return 'The provider reported an error.'
  return ''
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const words = []
  for (const part of content) {
    if (typeof part === 'string') {
      words.push(part)
      continue
    }
    if (part?.type === 'text' && typeof part.text === 'string') words.push(part.text)
  }
  return words.join('\n')
}

function toolCallsOf(message, prefix) {
  const calls = []
  for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
    const fn = call?.function
    if (!fn || typeof fn.name !== 'string' || fn.name === '') continue
    calls.push({
      id: typeof call.id === 'string' && call.id !== '' ? call.id : `${prefix}_${calls.length}`,
      name: fn.name,
      arguments: fn.arguments,
    })
  }
  if (calls.length === 0 && typeof message.function_call?.name === 'string' && message.function_call.name !== '') {
    calls.push({ id: `${prefix}_0`, name: message.function_call.name, arguments: message.function_call.arguments })
  }
  return calls
}

function argumentsOf(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value !== 'string' || value.trim() === '') return {}
  let parsed
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error('The tool call arguments were not JSON.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The tool call arguments were not an object.')
  return parsed
}

function pathFrom(args, fallback = '') {
  for (const key of ['path', 'file_path', 'file', 'folder']) {
    const value = args?.[key]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return fallback
}

function leavesRoot(root, path) {
  const seen = relative(root, path)
  return seen !== '' && (seen.startsWith(`..${sep}`) || seen === '..' || isAbsolute(seen))
}

function realPathOrParent(path) {
  let probe = path
  for (;;) {
    try {
      return realpathSync.native(probe)
    } catch {
      try {
        lstatSync(probe)
        return null
      } catch {}
      const parent = dirname(probe)
      if (parent === probe) return probe
      probe = parent
    }
  }
}

function realInside(cwd, path) {
  let root
  try {
    root = realpathSync.native(cwd)
  } catch {
    root = cwd
  }
  const real = realPathOrParent(path)
  return real !== null && !leavesRoot(root, real)
}

function inside(cwd, raw) {
  const value = String(raw)
  const full = resolve(cwd, value)
  if (leavesRoot(cwd, full) || !realInside(cwd, full)) {
    throw new Error(`The path ${value} is outside the working folder.`)
  }
  return full
}

function streamInput(name, args) {
  if (name === 'read_file') return { file_path: pathFrom(args) }
  if (name === 'write_file') return { file_path: pathFrom(args), content: typeof args.content === 'string' ? args.content : '' }
  if (name === 'edit_file') {
    return {
      file_path: pathFrom(args),
      old_string: typeof args.old_string === 'string' ? args.old_string : '',
      new_string: typeof args.new_string === 'string' ? args.new_string : '',
    }
  }
  if (name === 'list_dir') return { path: pathFrom(args, '.') }
  if (name === 'search') {
    return {
      pattern: typeof args.pattern === 'string' ? args.pattern : '',
      path: pathFrom(args, '.'),
    }
  }
  if (name === 'glob_files') {
    return {
      pattern: typeof args.pattern === 'string' ? args.pattern : '',
      path: pathFrom(args, '.'),
    }
  }
  if (name === 'run_shell') return { command: typeof args.command === 'string' ? args.command : '' }
  if (name === 'web_search') return { query: typeof args.query === 'string' ? args.query : '' }
  if (name === 'web_fetch') return { url: typeof args.url === 'string' ? args.url : '' }
  if (name === 'mcp_list_tools') {
    const server = typeof args.server === 'string' ? args.server.trim() : ''
    return server === '' ? {} : { server }
  }
  if (name === 'mcp_call_tool') {
    const inner = args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments) ? args.arguments : {}
    const input = {
      server: typeof args.server === 'string' ? args.server : '',
      tool: typeof args.tool === 'string' ? args.tool : '',
      arguments: inner,
    }
    if (typeof inner.path === 'string' && inner.path !== '') input.path = inner.path
    else if (typeof inner.file === 'string' && inner.file !== '') input.path = inner.file
    return input
  }
  return args
}

const STREAM_NAMES = {
  read_file: 'Read',
  write_file: 'Write',
  edit_file: 'Edit',
  list_dir: 'LS',
  search: 'Grep',
  glob_files: 'Glob',
  run_shell: 'Bash',
  web_search: 'WebSearch',
  web_fetch: 'WebFetch',
}

function lineCount(text) {
  const value = String(text ?? '')
  if (value === '') return 0
  const lines = value.split('\n')
  return lines[lines.length - 1] === '' ? lines.length - 1 : lines.length
}

function countText(lines) {
  return `${lines} ${lines === 1 ? 'line' : 'lines'}`
}

function readWindow(full, offset, limit) {
  const handle = openSync(full, 'r')
  const decoder = new StringDecoder('utf8')
  const chunk = Buffer.alloc(READ_CHUNK_BYTES)
  const lines = []
  let position = 0
  let number = 1
  let carry = ''
  let done = false
  let more = false
  try {
    while (!done) {
      const got = readSync(handle, chunk, 0, chunk.length, position)
      if (got === 0) {
        carry += decoder.end()
        break
      }
      position += got
      const text = carry + decoder.write(chunk.subarray(0, got))
      const parts = text.split('\n')
      carry = parts.pop()
      if (carry.length > READ_LINE_WIDTH + 1) carry = carry.slice(0, READ_LINE_WIDTH + 1)
      for (let index = 0; index < parts.length; index += 1) {
        if (number >= offset && lines.length < limit) {
          const raw = parts[index]
          lines.push(raw.endsWith('\r') ? raw.slice(0, -1) : raw)
        }
        number += 1
        if (lines.length >= limit) {
          more = index < parts.length - 1 || carry !== ''
          if (!more) {
            const probe = Buffer.alloc(1)
            more = readSync(handle, probe, 0, 1, position) > 0
          }
          done = true
          break
        }
      }
    }
    const total = number - 1 + (carry === '' ? 0 : 1)
    if (!done && carry !== '' && number >= offset && lines.length < limit) {
      lines.push(carry.endsWith('\r') ? carry.slice(0, -1) : carry)
    }
    return { lines, total, more }
  } finally {
    closeSync(handle)
  }
}

function readTool(args, cwd) {
  const path = pathFrom(args)
  if (!path) throw new Error('read_file needs a path.')
  const full = inside(cwd, path)
  let info
  try {
    info = statSync(full)
  } catch {
    throw new Error(`The file ${path} was not found.`)
  }
  if (!info.isFile()) throw new Error(`The path ${path} is not a file.`)
  const askedOffset = Math.trunc(Number(args.offset))
  const offset = Number.isFinite(askedOffset) && askedOffset > 1 ? askedOffset : 1
  const askedLimit = Math.trunc(Number(args.limit))
  const hasLimit = Number.isFinite(askedLimit) && askedLimit > 0
  const limit = hasLimit ? Math.min(askedLimit, READ_LINE_LIMIT) : READ_LINE_LIMIT
  if (info.size > READ_SIZE_LIMIT && !hasLimit) {
    throw new Error(`The file ${path} is over 50 MB, so read it with offset and limit.`)
  }
  const probe = Buffer.alloc(Math.min(READ_BINARY_BYTES, info.size))
  let read = 0
  if (probe.length > 0) {
    const handle = openSync(full, 'r')
    try {
      while (read < probe.length) {
        const got = readSync(handle, probe, read, probe.length - read, read)
        if (got === 0) break
        read += got
      }
    } finally {
      closeSync(handle)
    }
  }
  if (probe.subarray(0, read).includes(0)) return { text: `The file ${path} is binary, so it was not read.`, isError: false }
  let window
  try {
    window = readWindow(full, offset, limit)
  } catch {
    throw new Error(`The file ${path} could not be read.`)
  }
  if (window.lines.length === 0 && offset > window.total) {
    return { text: `The file ${path} has ${countText(window.total)}.`, isError: false }
  }
  const numbered = window.lines.map((line, index) => {
    const cut = line.length > READ_LINE_WIDTH ? line.slice(0, READ_LINE_WIDTH) : line
    return `${offset + index}\t${cut}`
  })
  const body = numbered.join('\n')
  const answer = window.more ? `${body}\n${READ_MORE}` : body
  return { text: answer === '' ? '(empty file)' : answer, isError: false }
}

function writeTool(args, cwd) {
  const path = pathFrom(args)
  if (!path) throw new Error('write_file needs a path.')
  if (typeof args.content !== 'string') throw new Error('write_file needs content as a string.')
  const full = inside(cwd, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, args.content, 'utf8')
  return {
    text: `Wrote ${relative(cwd, full) || basename(full)}. ${countText(lineCount(args.content))}.`,
    isError: false,
  }
}

function editTool(args, cwd) {
  const path = pathFrom(args)
  if (!path) throw new Error('edit_file needs a path.')
  const oldText = typeof args.old_string === 'string' ? args.old_string : ''
  const newText = typeof args.new_string === 'string' ? args.new_string : ''
  if (oldText === '') throw new Error('edit_file needs old_string.')
  const full = inside(cwd, path)
  let text
  try {
    text = readFileSync(full, 'utf8')
  } catch {
    throw new Error(`The file ${path} was not found.`)
  }
  const first = text.indexOf(oldText)
  if (first === -1) throw new Error(`The old string was not found in ${path}.`)
  const replaceAll = args.replace_all === true
  if (!replaceAll && text.indexOf(oldText, first + oldText.length) !== -1) {
    throw new Error(`The old string appears more than once in ${path}. Set replace_all to replace every match.`)
  }
  const next = replaceAll
    ? text.split(oldText).join(newText)
    : `${text.slice(0, first)}${newText}${text.slice(first + oldText.length)}`
  writeFileSync(full, next, 'utf8')
  return {
    text: `Edited ${relative(cwd, full) || basename(full)}. ${countText(lineCount(next))}.`,
    isError: false,
  }
}

function listTool(args, cwd) {
  const path = pathFrom(args, '.')
  const full = inside(cwd, path)
  let info
  try {
    info = statSync(full)
  } catch {
    throw new Error(`The folder ${path} was not found.`)
  }
  if (!info.isDirectory()) throw new Error(`The path ${path} is not a folder.`)
  const entries = readdirSync(full, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
  return { text: entries.length > 0 ? entries.join('\n') : '(empty folder)', isError: false }
}

function gitFileList(cwd, start) {
  if (!existsSync(join(cwd, '.git'))) return null
  const base = relative(cwd, start).split(sep).join('/') || '.'
  let listed
  try {
    listed = execFileSync(gitPath(), ['--literal-pathspecs', '-C', cwd, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', base], {
      encoding: 'utf8',
      maxBuffer: GIT_LIST_BUFFER,
      timeout: 30000,
      windowsHide: true,
    })
  } catch {
    return null
  }
  return listed
    .split('\0')
    .filter(Boolean)
    .map((name) => name.replace(/\\/g, '/'))
}

function walkFiles(start, cwd) {
  const files = []
  const visited = new Set()
  const visit = (path) => {
    let info
    try {
      info = lstatSync(path)
    } catch {
      return
    }
    if (info.isSymbolicLink()) {
      if (!realInside(cwd, path)) return
      try {
        info = statSync(path)
      } catch {
        return
      }
    }
    if (info.isDirectory()) {
      const name = basename(path)
      if (name === '.git' || name === 'node_modules') return
      let real
      try {
        real = realpathSync.native(path)
      } catch {
        return
      }
      if (visited.has(real)) return
      visited.add(real)
      let entries
      try {
        entries = readdirSync(path, { withFileTypes: true })
      } catch {
        return
      }
      entries.sort((left, right) => left.name.localeCompare(right.name))
      for (const entry of entries) visit(join(path, entry.name))
      return
    }
    if (!info.isFile()) return
    files.push(relative(cwd, path).split(sep).join('/'))
  }
  visit(start)
  return files
}

function filesUnder(cwd, start) {
  let info
  try {
    info = statSync(start)
  } catch {
    return []
  }
  if (info.isFile()) return [relative(cwd, start).split(sep).join('/')]
  if (!info.isDirectory()) return []
  const listed = gitFileList(cwd, start)
  if (listed === null) return walkFiles(start, cwd)
  return listed
}

function globPattern(glob) {
  const source = String(glob ?? '').trim()
  if (source === '') return null
  let body = ''
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (char === '*') {
      if (source[index + 1] === '*') {
        index += 1
        if (source[index + 1] === '/') {
          index += 1
          body += '(?:.*/)?'
        } else {
          body += '.*'
        }
      } else {
        body += '[^/]*'
      }
      continue
    }
    if (char === '?') {
      body += '[^/]'
      continue
    }
    body += /[\\^$.*+?()[\]{}|]/.test(char) ? `\\${char}` : char
  }
  const regex = new RegExp(`^${body}$`)
  return source.includes('/') ? (name) => regex.test(name) : (name) => regex.test(basename(name))
}

function searchTool(args, cwd) {
  const pattern = typeof args.pattern === 'string' ? args.pattern : ''
  if (pattern === '') throw new Error('search needs a pattern.')
  let regex
  try {
    regex = new RegExp(pattern, args.ignore_case === true ? 'i' : '')
  } catch {
    throw new Error(`The pattern ${pattern} is not a regular expression.`)
  }
  const start = inside(cwd, pathFrom(args, '.'))
  const matchGlob = globPattern(typeof args.glob === 'string' ? args.glob : '')
  const found = []
  for (const name of filesUnder(cwd, start)) {
    if (found.length >= SEARCH_MATCH_LIMIT) break
    if (matchGlob && !matchGlob(name)) continue
    const full = join(cwd, name)
    if (!realInside(cwd, full)) continue
    let info
    try {
      info = statSync(full)
    } catch {
      continue
    }
    if (!info.isFile() || info.size > SEARCH_FILE_LIMIT) continue
    let text
    try {
      text = readFileSync(full, 'utf8')
    } catch {
      continue
    }
    if (text.includes('\0')) continue
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length && found.length < SEARCH_MATCH_LIMIT; index += 1) {
      if (!regex.test(lines[index])) continue
      const line = `${name}:${index + 1}: ${lines[index]}`
      found.push(line.length > SEARCH_LINE_LIMIT ? line.slice(0, SEARCH_LINE_LIMIT) : line)
    }
  }
  return { text: found.length > 0 ? found.join('\n') : 'No matches.', isError: false }
}

function globFilesTool(args, cwd) {
  const matchGlob = globPattern(typeof args.pattern === 'string' ? args.pattern : '')
  if (!matchGlob) throw new Error('glob_files needs a pattern.')
  const start = inside(cwd, pathFrom(args, '.'))
  const names = filesUnder(cwd, start)
    .filter((name) => matchGlob(name) && realInside(cwd, join(cwd, name)))
    .sort((left, right) => left.localeCompare(right))
    .slice(0, GLOB_FILE_LIMIT)
  return { text: names.length > 0 ? names.join('\n') : 'No files.', isError: false }
}

function shellTimeoutMs(args) {
  const seconds = Number(args?.timeout)
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds, SHELL_TIMEOUT_MAX_S) * 1000
  const envMs = Number(process.env.MR_AGENT_SHELL_TIMEOUT_MS)
  if (Number.isFinite(envMs) && envMs > 0) return envMs
  return SHELL_TIMEOUT_MS
}

function underFolder(file, folder) {
  if (typeof folder !== 'string' || folder.trim() === '') return false
  const root = win32.resolve(folder).toLowerCase().replace(/[\\/]+$/, '')
  const target = win32.resolve(file).toLowerCase()
  return target === root || target.startsWith(`${root}\\`)
}

export function shellFor(command, {
  platform = process.platform,
  git = gitPath,
  onPath = programPath,
  exists = existsSync,
  systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT || process.env.WINDIR || '',
} = {}) {
  if (platform !== 'win32') return { file: '/bin/sh', args: ['-c', command] }
  let bash = ''
  try {
    const gitExe = git()
    if (gitExe) {
      const beside = win32.resolve(win32.dirname(gitExe), '..', 'bin', 'bash.exe')
      if (exists(beside) && !underFolder(beside, systemRoot)) bash = beside
    }
  } catch {}
  if (bash === '') {
    try {
      const found = onPath('bash')
      if (found && exists(found) && !underFolder(found, systemRoot)) bash = found
    } catch {}
  }
  if (bash !== '') return { file: bash, args: ['-c', command] }
  return { file: 'powershell.exe', args: ['-NoProfile', '-Command', command] }
}

function shellOutput() {
  let head = ''
  let tail = ''
  let total = 0
  return {
    add(text) {
      total += text.length
      head += text
      if (head.length > SHELL_HEAD_LIMIT) {
        tail += head.slice(SHELL_HEAD_LIMIT)
        head = head.slice(0, SHELL_HEAD_LIMIT)
        if (tail.length > SHELL_TAIL_LIMIT) tail = tail.slice(-SHELL_TAIL_LIMIT)
      }
    },
    text() {
      const cut = total - head.length - tail.length
      return cut > 0 ? `${head}\n[${cut} characters cut]\n${tail}` : `${head}${tail}`
    },
  }
}

function shellTool(args, cwd) {
  const timeoutMs = shellTimeoutMs(args)
  const command = typeof args.command === 'string' ? args.command : ''
  if (command.trim() === '') return Promise.resolve({ text: 'run_shell needs a command.', isError: true })
  if (autoShellProblem(command)) return Promise.resolve({ text: AUTO_SHELL_PROBLEM, isError: true })
  const env = childEnvironment(process.env, cwd)
  const shell = shellFor(command)
  return new Promise((done) => {
    let timedOut = false
    let finished = false
    const output = shellOutput()
    // exec drops detached, and killTree needs its own process group to reach the shell's children on Linux.
    const child = spawn(shell.file, shell.args, {
      cwd,
      env,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    for (const name of ['stdout', 'stderr']) {
      child[name].setEncoding('utf8')
      child[name].on('data', (text) => output.add(text))
    }
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child)
    }, timeoutMs)
    function finish(failure) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      const text = output.text()
      if (timedOut) done({ text: text || `The command ran past ${timeoutMs / 1000} seconds.`, isError: true })
      else if (failure) done({ text: text === '' ? failure : `${text}\n${failure}`, isError: true })
      else done({ text: text === '' ? '(no output)' : text, isError: false })
    }
    child.on('error', (error) => finish(error.message))
    child.on('close', (code, signal) => finish(code === 0 ? '' : `exit ${code ?? signal}`))
  })
}

function slotKey(folder, slot) {
  if (slot === '') return ''
  const stored = keyFromFile(folder, slot)
  return stored || (/^[A-Za-z_][A-Za-z0-9_]*$/.test(slot) ? process.env[slot] ?? '' : '')
}

export async function webSearchTool(args, web) {
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  if (query === '') return { text: 'web_search needs a query.', isError: true }
  const folder = web.runsFolder
  let snapshot
  try {
    snapshot = withCredentialStoreLock(folder, (assertHeld) => {
      const choice = readSearchChoice(folder)
      const key = slotKey(folder, choice.keyName)
      assertHeld()
      return { choice, key }
    }, { create: false })
  } catch (error) {
    if (error?.code === 'EBUSY') return { text: error.message, isError: true }
    if (['EACCES', 'EPERM', 'EROFS'].includes(error?.code)) {
      const choice = readSearchChoice(folder)
      const key = slotKey(folder, choice.keyName)
      if (choice.keyName) {
        const repeated = readSearchChoice(folder)
        const repeatedKey = slotKey(folder, repeated.keyName)
        if (choice.provider !== repeated.provider || choice.url !== repeated.url || choice.keyName !== repeated.keyName || key !== repeatedKey) {
          return { text: 'Web search settings changed while reading. Try again.', isError: true }
        }
      }
      snapshot = { choice, key }
    } else if (error?.code !== 'ENOENT') throw error
  }
  if (!snapshot || snapshot.choice.provider === '') return { text: SEARCH_OFF, isError: false }
  const outcome = await searchWeb(query, snapshot)
  return { text: outcome.text, isError: Boolean(outcome.error) }
}

async function webFetchTool(args) {
  const url = typeof args.url === 'string' ? args.url.trim() : ''
  if (url === '') return { text: 'web_fetch needs a URL.', isError: true }
  const page = await fetchPage(url)
  return { text: page.error || page.text || 'The page was empty.', isError: Boolean(page.error) }
}

function mcpServerOf(args) {
  return typeof args?.server === 'string' ? args.server.trim() : ''
}

async function mcpListTool(args) {
  const server = mcpServerOf(args)
  const outcome = await listAllMcpTools(mcpRunsDir(), { server })
  const lines = outcome.tools.map((tool) => {
    const description = String(tool.description ?? '').replace(/\s+/g, ' ').trim()
    const shown = description.length > 100 ? `${description.slice(0, 99)}~` : description
    return `${tool.server}: ${tool.name}${shown === '' ? '' : ` - ${shown}`}`
  })
  for (const failure of outcome.errors) lines.push(`${failure.server}: ${failure.error}`)
  if (lines.length === 0) {
    return { text: server === '' ? MCP_EMPTY : `The MCP server ${server} offers no tools.`, isError: false }
  }
  return { text: lines.join('\n'), isError: outcome.tools.length === 0 && outcome.errors.length > 0 }
}

async function mcpCallTool(args) {
  const server = mcpServerOf(args)
  const tool = typeof args?.tool === 'string' ? args.tool.trim() : ''
  if (server === '') return { text: 'mcp_call_tool needs a server name.', isError: true }
  if (tool === '') return { text: 'mcp_call_tool needs a tool name.', isError: true }
  const toolArgs = args?.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments) ? args.arguments : {}
  const outcome = await callMcpTool(mcpRunsDir(), { server, tool, arguments: toolArgs })
  if (!outcome.ok) return { text: outcome.problem, isError: true }
  const text = mcpResultText(outcome.result)
  const capped = text.length > MCP_TEXT_LIMIT ? `${text.slice(0, MCP_TEXT_LIMIT)}\n[result cut at ${MCP_TEXT_LIMIT} characters]` : text
  return { text: capped === '' ? '(no result)' : capped, isError: outcome.result?.isError === true }
}

async function runTool(name, args, cwd, web) {
  try {
    if (MODE_REFUSES_TOOLS && !MODE_TOOL_NAMES.has(name)) {
      return { text: `The ${name} tool is not allowed in ${PERMISSION_MODE} mode.`, isError: true }
    }
    if (APPROVAL_TOOLS.has(name)) {
      const denied = await askApproval(name, args)
      if (denied) return denied
    }
    if (name === 'read_file') return readTool(args, cwd)
    if (name === 'write_file') return writeTool(args, cwd)
    if (name === 'edit_file') return editTool(args, cwd)
    if (name === 'list_dir') return listTool(args, cwd)
    if (name === 'search') return searchTool(args, cwd)
    if (name === 'glob_files') return globFilesTool(args, cwd)
    if (name === 'run_shell') return await shellTool(args, cwd)
    if (name === 'web_search') return await webSearchTool(args, web)
    if (name === 'web_fetch') return await webFetchTool(args)
    if (name === 'mcp_list_tools') return await mcpListTool(args)
    if (name === 'mcp_call_tool') return await mcpCallTool(args)
    return { text: `The tool ${name} is not known.`, isError: true }
  } catch (error) {
    return { text: String(error?.message ?? error), isError: true }
  }
}

function retryBaseMs() {
  const value = Number(process.env.MR_AGENT_RETRY_BASE_MS)
  return Number.isFinite(value) && value >= 0 ? value : RETRY_BASE_MS
}

function retryDelayMs(attempt, response) {
  const header = response?.headers?.get?.('retry-after')
  let delay = null
  if (typeof header === 'string' && header.trim() !== '') {
    const seconds = Number(header)
    if (Number.isFinite(seconds) && seconds >= 0) delay = seconds * 1000
    else {
      const when = Date.parse(header)
      if (Number.isFinite(when)) delay = Math.max(0, when - Date.now())
    }
  }
  if (delay === null) delay = retryBaseMs() * 2 ** attempt
  return Math.min(delay, RETRY_MAX_MS)
}

export function requestTimeoutMs(env = process.env) {
  const text = env.MR_AGENT_REQUEST_TIMEOUT_MS
  const value = Number(text)
  const valid = typeof text === 'string' && /^\d+$/.test(text.trim()) && value >= FETCH_TIMEOUT_MIN_MS && value <= FETCH_TIMEOUT_MAX_MS
  return valid ? value : FETCH_TIMEOUT_MS
}

function sleep(ms, signal) {
  signal.throwIfAborted()
  return new Promise((done, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      done()
    }, ms)
    signal.addEventListener('abort', abort, { once: true })
  })
}

export async function post(url, key, payload, { onDamaged, costLimit, signal } = {}) {
  const headers = { 'content-type': 'application/json' }
  if (key) headers.authorization = `Bearer ${key}`
  const deadline = AbortSignal.timeout(POST_TIMEOUT_MS)
  const overall = signal ? AbortSignal.any([deadline, signal]) : deadline
  const timedOut = () => new Error('The API request failed: it reached its 15 minute limit.')
  const retry = async (attempt, response) => {
    try {
      await sleep(retryDelayMs(attempt, response), overall)
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (deadline.aborted) throw timedOut()
      throw error
    }
  }
  let damagedRetries = 0
  for (let attempt = 0; attempt <= RETRY_LIMIT; attempt += 1) {
    let response
    let body
    const requestSignal = AbortSignal.any([AbortSignal.timeout(requestTimeoutMs()), overall])
    try {
      requestSignal.throwIfAborted()
      response = await fetch(`${url}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: requestSignal,
      })
      body = await response.text()
      requestSignal.throwIfAborted()
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (costLimit !== null && costLimit !== undefined) {
        const failure = new Error('The cost limit is set but the provider did not report a cost; stopped.')
        failure.isCostLimit = true
        throw failure
      }
      if (deadline.aborted) throw timedOut()
      const failure = new Error(`The API request failed: ${sanitize(error?.message ?? String(error), key)}`)
      if (attempt === RETRY_LIMIT) throw failure
      await retry(attempt, null)
      continue
    }
    if (!response.ok) {
      const detail = sanitize(body.slice(0, 500), key)
      const failure = new Error(`The API answered ${response.status}${detail ? `: ${detail}` : ''}.`)
      if (!RETRY_STATUS.has(response.status) || attempt === RETRY_LIMIT) throw failure
      await retry(attempt, response)
      continue
    }
    let data = null
    try {
      data = JSON.parse(body)
    } catch {}
    if (data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.choices)) {
      return data
    }
    onDamaged?.()
    if (costLimit !== null && costLimit !== undefined) {
      const error = new Error('The cost limit is set but the provider did not report a cost; stopped.')
      error.isCostLimit = true
      throw error
    }
    const text = sanitize(body.slice(0, 200), key)
    const failure = new Error(`The API answer was not JSON (${response.status}): ${text}.`)
    if (damagedRetries >= DAMAGED_RETRY_LIMIT || attempt === RETRY_LIMIT) throw failure
    damagedRetries += 1
    await retry(attempt, response)
    continue
  }
  throw new Error('The API request failed.')
}

function contextLimit(env) {
  return envNumber(env, 'MR_AGENT_CONTEXT_CHARS', DEFAULT_CONTEXT_CHARS)
}

function maxSteps(env) {
  return envNumber(env, 'MR_AGENT_MAX_STEPS', DEFAULT_MAX_STEPS)
}

function costLimitOf(env) {
  const value = Number(env?.MR_AGENT_MAX_COST_USD)
  return Number.isFinite(value) && value > 0 ? value : null
}

export function minuteLimitOf(env) {
  const value = Number(env?.MR_AGENT_MINUTES)
  return Number.isFinite(value) && value > 0 ? value : null
}

function readClock(env = process.env) {
  const file = typeof env?.MR_AGENT_CLOCK_FILE === 'string' ? env.MR_AGENT_CLOCK_FILE.trim() : ''
  if (file !== '') {
    try {
      const text = readFileSync(file, 'utf8').trim()
      const value = Number(text)
      if (Number.isFinite(value)) return value
    } catch {}
  }
  const rawNow = Number(env?.MR_AGENT_NOW)
  if (Number.isFinite(rawNow)) return rawNow
  return Date.now()
}

export function toolResultWithMinutes(text, { used, limit, warned = false } = {}) {
  const base = typeof text === 'string' ? text : ''
  const head = base === '' ? '' : base.endsWith('\n') ? base : `${base}\n`
  const lines = [`Minutes used: ${used} of ${limit}.`]
  if (warned) {
    lines.push('Time is past 60 percent. Stop reading; write your file or your change now, then report.')
  }
  return `${head}${lines.join('\n')}`
}

function messageChars(messages) {
  return JSON.stringify(messages).length
}

function shortArguments(text) {
  let path = ''
  try {
    const parsed = JSON.parse(text)
    if (typeof parsed?.path === 'string') path = parsed.path
  } catch {}
  return JSON.stringify(path === ''
    ? { note: TOOL_ARGUMENTS_REMOVED }
    : { path, note: TOOL_ARGUMENTS_REMOVED })
}

function trimAssistant(message) {
  const content = typeof message.content === 'string' && message.content !== ''
    ? ASSISTANT_TEXT_REMOVED
    : message.content
  const toolCalls = Array.isArray(message.tool_calls)
    ? message.tool_calls.map((call) => {
        const name = call?.function?.name
        if (name !== 'write_file' && name !== 'edit_file') return call
        return { ...call, function: { ...call.function, arguments: shortArguments(call.function.arguments) } }
      })
    : message.tool_calls
  const trimmed = { ...message, content }
  if (toolCalls !== undefined) trimmed.tool_calls = toolCalls
  return JSON.stringify(trimmed).length < JSON.stringify(message).length ? trimmed : message
}

function newestToolTurn(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      return index
    }
  }
  return messages.length
}

function cutToolResult(message) {
  const content = String(message.content ?? '')
  if (content.length <= NEWEST_READABLE_CHARS) return message
  return { ...message, content: `${content.slice(0, NEWEST_READABLE_CHARS)}${TOOL_RESULT_CUT}` }
}

function isInboxMessage(message) {
  return message?.role === 'user' &&
    typeof message.content === 'string' &&
    message.content.startsWith('Messages for you while you work:')
}

export function boundMessages(messages, limit) {
  if (messageChars(messages) <= limit) return
  const firstUser = messages.findIndex((message) => message?.role === 'user')
  const start = firstUser >= 0 ? firstUser + 1 : 2
  let newestTurn = newestToolTurn(messages)
  const oldTools = []
  messages.forEach((message, index) => {
    if (message?.role === 'tool' && index < newestTurn) oldTools.push(index)
  })
  for (const index of oldTools) {
    if (messageChars(messages) <= limit) break
    messages[index] = { ...messages[index], content: TOOL_RESULT_REMOVED }
  }
  if (messageChars(messages) <= limit) return
  for (let index = start; index < newestTurn; index += 1) {
    if (messageChars(messages) <= limit) return
    if (messages[index]?.role === 'assistant') messages[index] = trimAssistant(messages[index])
  }
  if (messageChars(messages) <= limit) return
  const inbox = []
  for (let index = start; index < messages.length; index += 1) {
    if (isInboxMessage(messages[index])) inbox.push(index)
  }
  let removed = 0
  for (let i = 0; i < inbox.length - 1; i += 1) {
    if (messageChars(messages) <= limit) break
    messages.splice(inbox[i] - removed, 1)
    removed += 1
  }
  if (messageChars(messages) <= limit) return
  newestTurn = newestToolTurn(messages)
  const newestTools = []
  for (let index = newestTurn; index < messages.length; index += 1) {
    if (messages[index]?.role === 'tool') newestTools.push(index)
  }
  const newestChars = newestTools.reduce((total, index) => total + JSON.stringify(messages[index]).length, 0)
  if (newestChars > limit) {
    for (const index of newestTools) messages[index] = cutToolResult(messages[index])
  }
  if (messageChars(messages) <= limit) return
  for (let index = newestTurn; index < messages.length; index += 1) {
    if (messageChars(messages) <= limit) return
    if (messages[index]?.role === 'assistant') messages[index] = trimAssistant(messages[index])
  }
  if (messageChars(messages) <= limit) return
  const rest = []
  for (let index = start; index < messages.length; index += 1) rest.push(index)
  rest.sort((left, right) => JSON.stringify(messages[right]).length - JSON.stringify(messages[left]).length)
  for (const index of rest) {
    if (messageChars(messages) <= limit) return
    const message = messages[index]
    if (message?.role === 'assistant') {
      messages[index] = trimAssistant(message)
      continue
    }
    if (message?.role === 'tool') {
      messages[index] = cutToolResult(message)
      continue
    }
    if (message?.role !== 'user') continue
    const content = String(message.content ?? '')
    if (isInboxMessage(message)) {
      const [heading, ...replies] = content.split('\n')
      while (replies.length > 1 && messageChars(messages) > limit) {
        replies.shift()
        messages[index] = { ...message, content: `${heading}\n${replies.join('\n')}` }
      }
      const rawReply = replies.join('\n')
      if (messageChars(messages) <= limit) return
      if (rawReply === '') continue
      const [, sender, rest] = rawReply.match(/^([^\n]{1,80}?): ([\s\S]*)$/) ?? []
      const keepSender = sender && heading.length + 15 + sender.length < NEWEST_READABLE_CHARS
      const base = `${heading}\n${keepSender ? `${sender}: [start cut] ` : '[start cut] '}`
      const body = keepSender ? rest : rawReply
      const shortest = base.slice(0, -1)
      messages[index] = { ...message, content: base }
      const room = limit - messageChars(messages)
      let budget = Math.min(NEWEST_READABLE_CHARS - base.length, room, body.length - 1)
      const tailAtWord = (text, maxChars) => {
        const cutAt = Math.max(0, text.length - maxChars)
        const cut = text.slice(cutAt)
        if (cutAt === 0 || /\s/.test(text[cutAt - 1])) return cut.trimStart()
        const next = cut.search(/\s+\S/)
        return next >= 0 ? cut.slice(next).trimStart() : /\s/.test(cut) ? '' : cut
      }
      while (budget > 0) {
        const tail = tailAtWord(body, budget)
        messages[index] = { ...message, content: tail === '' ? shortest : `${base}${tail}` }
        if (messageChars(messages) <= limit) return
        const excess = messageChars(messages) - limit
        budget = Math.min(budget - 1, Math.floor((tail.length * room) / (room + excess)))
      }
      messages[index] = { ...message, content: shortest.length < content.length ? shortest : content }
    } else {
      messages[index] = { ...message, content: content.slice(0, NEWEST_READABLE_CHARS) }
    }
  }
  for (let index = start; index < messages.length && messageChars(messages) > limit;) {
    let end = index + 1
    while (messages[end]?.role === 'tool') end += 1
    if (index === newestTurn) {
      index = end
      continue
    }
    messages.splice(index, end - index)
    if (index < newestTurn) newestTurn -= end - index
  }
}

function boundNewInbox(messages, limit, lines) {
  const original = messages.map((message) => ({ ...message }))
  boundMessages(messages, limit)
  const content = messages.at(-1)?.content
  if (content === inboxText(lines) && messageChars(messages) <= limit) return true
  if (lines.length === 1 && isInboxMessage(messages.at(-1))) {
    const match = lines[0].match(/^([^\n]{1,80}?): ([\s\S]*)$/)
    const prefix = `Messages for you while you work:\n${match ? `${match[1]}: ` : ''}[start cut]`
    const tail = typeof content === 'string' && content.startsWith(prefix) ? content.slice(prefix.length).trimStart() : null
    if (tail !== null && (match ? match[2] : lines[0]).endsWith(tail) && messageChars(messages) <= limit) return true
  }
  const fullMessage = original.pop()
  const fullHistory = original.map((message) => ({ ...message }))
  boundMessages(fullHistory, limit - JSON.stringify(fullMessage).length - 1)
  fullHistory.push(fullMessage)
  if (messageChars(fullHistory) <= limit) {
    messages.splice(0, messages.length, ...fullHistory)
    return true
  }
  const parts = lines.map((line) => {
    const match = line.match(/^([^\n]{1,80}?): ([\s\S]*)$/)
    return { line, prefix: `${match ? `${match[1]}: ` : ''}[start cut]`, body: match ? match[2] : line }
  })
  const rendered = parts.map((part) => JSON.stringify(part.line).length <= JSON.stringify(part.prefix).length ? part.line : part.prefix)
  const newMessage = fullMessage
  newMessage.content = inboxText(rendered)
  boundMessages(original, limit - JSON.stringify(newMessage).length - 1)
  original.push(newMessage)
  if (messageChars(original) > limit) return false
  const cutTail = (part, maxChars) => {
    if (maxChars <= 0) return part.prefix
    const cut = part.body.slice(-maxChars)
    const boundary = part.body.length === maxChars || /\s/.test(part.body[part.body.length - maxChars - 1])
    const tail = boundary ? cut.trimStart() : /\s/.test(cut) ? cut.replace(/^\S+\s*/, '') : cut
    return tail ? `${part.prefix} ${tail}` : part.prefix
  }
  let pending = parts.map((_, index) => index).filter((index) => rendered[index] !== parts[index].line)
  while (pending.length > 0) {
    const spare = limit - messageChars(original)
    if (spare <= 0) break
    const share = Math.floor(spare / pending.length)
    const nextPending = []
    let fitted = false
    for (const index of pending) {
      const part = parts[index]
      const extra = JSON.stringify(part.line).length - JSON.stringify(rendered[index]).length
      if (extra <= share) {
        rendered[index] = part.line
        original[original.length - 1].content = inboxText(rendered)
        fitted = true
      } else {
        nextPending.push(index)
      }
    }
    if (fitted) {
      pending = nextPending
      continue
    }
    const equalShare = Math.floor((limit - messageChars(original)) / pending.length)
    for (const index of pending) {
      const part = parts[index]
      const baseCost = JSON.stringify(rendered[index]).length
      const budget = baseCost + equalShare
      let low = 0
      let high = part.body.length - 1
      while (low < high) {
        const mid = Math.ceil((low + high) / 2)
        if (JSON.stringify(cutTail(part, mid)).length <= budget) low = mid
        else high = mid - 1
      }
      rendered[index] = cutTail(part, low)
    }
    original[original.length - 1].content = inboxText(rendered)
    break
  }
  messages.splice(0, messages.length, ...original)
  return true
}

const INBOX_TIMEOUT_MS = 3000
const INBOX_POLL_MS = 1000

const NO_INBOX = { lines: [], interrupt: false }

function inboxText(lines) {
  return lines.length === 0 ? '' : `Messages for you while you work:\n${lines.join('\n')}`
}

function inboxConfig(env = process.env) {
  const bridge = String(env?.MACHINEROOM_BRIDGE ?? '').trim().replace(/\/+$/, '')
  const ticket = String(env?.MACHINEROOM_LANE_TICKET ?? '').trim()
  if (bridge && ticket) {
    return { url: `${bridge}/api/orchestrator/messages`, headers: { 'X-MachineRoom-Lane': ticket } }
  }
  const token = String(env?.MACHINEROOM_ORCHESTRATOR_TOKEN ?? '').trim()
  if (bridge && token && String(env?.MACHINEROOM_ORCHESTRATOR_INBOX ?? '').trim() === '1') {
    return { url: `${bridge}/api/orchestrator/inbox`, headers: { 'X-MachineRoom-Orchestrator': token } }
  }
  return null
}

function loadTranscript(file) {
  if (!file) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const raw = Array.isArray(parsed?.messages) ? parsed.messages : null
    if (!raw || raw.length === 0) return null
    const list = raw.filter((item) => item && typeof item === 'object' && typeof item.role === 'string')
    if (list.length === 0) return null
    while (list.length > 0 && list.at(-1).role === 'tool') {
      const assistantIndex = list.findLastIndex((item) => item.role === 'assistant')
      if (assistantIndex === -1) break
      const calls = Array.isArray(list[assistantIndex].tool_calls) ? list[assistantIndex].tool_calls : []
      const done = new Set(list.slice(assistantIndex + 1).filter((item) => item.role === 'tool').map((item) => item.tool_call_id))
      if (calls.every((call) => done.has(call?.id))) break
      list.splice(assistantIndex)
    }
    while (list.length > 0 && list.at(-1).role === 'assistant' && Array.isArray(list.at(-1).tool_calls) && list.at(-1).tool_calls.length > 0) {
      list.pop()
    }
    return list.length > 0 ? list : null
  } catch {
    return null
  }
}

function saveTranscript(file, messages) {
  if (!file) return
  try {
    mkdirSync(dirname(file), { recursive: true })
    const content = `${JSON.stringify({ version: 1, messages })}\n`
    const temp = `${file}.${process.pid}.tmp`
    writeFileSync(temp, content, { mode: 0o600 })
    try {
      renameSync(temp, file)
    } catch {
      writeFileSync(file, content, { mode: 0o600 })
      try {
        unlinkSync(temp)
      } catch {}
    }
  } catch {}
}

async function readLaneInbox(seen, env = process.env) {
  const target = inboxConfig(env)
  if (!target) return NO_INBOX
  let data = null
  try {
    const response = await fetch(target.url, {
      headers: target.headers,
      signal: AbortSignal.timeout(INBOX_TIMEOUT_MS),
    })
    if (!response.ok) return NO_INBOX
    data = await response.json()
  } catch {
    return NO_INBOX
  }
  const fallback = String(env?.MACHINEROOM_LANE_REPLIES ?? '').trim() === 'interrupt'
  const items = Array.isArray(data?.messages) ? data.messages : []
  const lines = []
  let interrupt = false
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const text = typeof item.text === 'string' ? item.text : ''
    if (text.trim() === '') continue
    const at = typeof item.at === 'string' ? item.at : typeof item.at === 'number' ? String(item.at) : ''
    const from = typeof item.from === 'string' && item.from.trim() !== '' ? item.from.trim() : 'unknown'
    const key = typeof item.id === 'string' && item.id !== ''
      ? JSON.stringify(item.id)
      : JSON.stringify([from, at, text])
    if (seen.has(key)) continue
    seen.add(key)
    lines.push(`${from}: ${text}`)
    if (typeof item.interrupt === 'boolean' ? item.interrupt : fallback) interrupt = true
  }
  return { lines, interrupt }
}

function startInboxWatch(seen, env, onMessage) {
  let stopped = false
  let timer = null
  let wake = null
  const wait = (ms) => new Promise((done) => {
    wake = done
    timer = setTimeout(done, ms)
  })
  const loop = (async () => {
    while (!stopped) {
      await wait(INBOX_POLL_MS)
      if (stopped) return
      const inbox = await readLaneInbox(seen, env)
      if (inbox.lines.length === 0) {
        if (stopped) return
        continue
      }
      onMessage(inbox)
    }
  })()
  return {
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      if (wake) wake()
    },
    done: loop,
  }
}

function loopStopText(name, args) {
  const raw = JSON.stringify(args ?? {})
  const shown = raw.length > 200 ? `${raw.slice(0, 197)}...` : raw
  return `Stopped: the call ${name} with ${shown} failed the same way five times.`
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!options) return
  let key = ''
  let url = ''
  if (options.endpoint === '' && options.model.includes('/')) {
    const named = readEndpoint(runsFolderFrom(process.env), options.model.split('/')[0])
    if (named) options.endpoint = named.name
  }
  if (options.endpoint !== '') {
    const runsFolder = runsFolderFrom(process.env)
    const endpoint = readEndpoint(runsFolder, options.endpoint)
    if (!endpoint) {
      process.stderr.write(`The endpoint ${options.endpoint} was not found.\n`)
      process.exitCode = 1
      return
    }
    url = String(endpoint.baseUrl ?? '').replace(/\/+$/, '')
    if (typeof endpoint.keyName === 'string' && endpoint.keyName.trim() !== '') {
      let origin
      try {
        origin = new URL(url).origin
      } catch {
        process.stderr.write('The endpoint address is invalid.\n')
        process.exitCode = 1
        return
      }
      const approvedOrigin = typeof endpoint.approvedOrigin === 'string' ? endpoint.approvedOrigin : origin
      if (approvedOrigin !== origin) {
        process.stderr.write('The endpoint address is not approved for its key slot.\n')
        process.exitCode = 1
        return
      }
      key = await keyForSlot(runsFolder, endpoint.keyName)
      if (key.trim() === '') {
        process.stderr.write(`The key slot ${endpoint.keyName} has no key.\n`)
        process.exitCode = 1
        return
      }
    }
    options.model = modelForEndpoint(endpoint, options.model)
  } else {
    key = keyFrom(process.env)
    if (!key) {
      process.stderr.write(`${MISSING_KEY}\n`)
      process.exitCode = 1
      return
    }
    url = baseUrl(process.env)
  }
  const web = { runsFolder: runsFolderFrom(process.env) }
  const shell = shellFor('')
  const transcriptFile = String(options.transcript || process.env.MACHINEROOM_TRANSCRIPT || '').trim()
  const savedMessages = loadTranscript(transcriptFile)
  const messages = savedMessages
    ? [...savedMessages, { role: 'user', content: options.prompt }]
    : [
        { role: 'system', content: systemPrompt({ cwd: options.cwd, shell }) },
        { role: 'user', content: options.prompt },
      ]
  const limit = contextLimit(process.env)
  const stepLimit = maxSteps(process.env)
  const costLimit = costLimitOf(process.env)
  const minuteLimit = minuteLimitOf(process.env)
  const providerOrder = (process.env.MR_AGENT_PROVIDER_ORDER ?? '').split(',').map((name) => name.trim()).filter(Boolean)
  const startedAt = readClock(process.env)
  let warned60 = false
  let inputTokens = 0
  let outputTokens = 0
  let cachedInputTokens = null
  const providers = new Map()
  let cost = null
  let costUnknown = false
  let lastText = ''
  let step = 0
  let damagedAnswers = 0
  let nudged = false
  let lastFailure = ''
  let failureRun = 0
  const seenInbox = new Set()
  const watchInbox = inboxConfig(process.env) !== null
  const heldLines = []

  const finish = (isError, result, exitCode = isError ? 1 : 0) => {
    saveTranscript(transcriptFile, messages)
    const pending = heldLines.splice(0)
    writeJson({
      type: 'result',
      subtype: isError ? 'error' : 'success',
      is_error: isError,
      result,
      ...(pending.length > 0 ? { pendingReplies: pending } : {}),
      usage: { input_tokens: inputTokens, output_tokens: outputTokens },
      ...(cachedInputTokens === null ? {} : { cached_input_tokens: cachedInputTokens }),
      ...(providers.size === 0 ? {} : { providers: Object.fromEntries(providers) }),
      ...(cost === null ? {} : { total_cost_usd: cost }),
      ...(damagedAnswers > 0 ? { damagedAnswers } : {}),
    })
    if (exitCode !== 0) process.exitCode = exitCode
  }

  try {
    for (step = 0; step < stepLimit; step += 1) {
      if (costLimit !== null && costUnknown) {
        const sentence = 'The cost limit is set but the provider did not report a cost; stopped.'
        finish(true, sentence, 3)
        process.stdout.write(`${sentence}\n`)
        return
      }
      if (costLimit !== null && cost !== null && cost >= costLimit) {
        const sentence = `Stopped at the cost limit of $${costLimit}.`
        finish(true, sentence, 3)
        process.stdout.write(`${sentence}\n`)
        return
      }
      if (step > 0) heldLines.push(...(await readLaneInbox(seenInbox)).lines)
      const sendingCount = heldLines.length
      const requestMessages = sendingCount > 0
        ? [...messages, { role: 'user', content: inboxText(heldLines) }]
        : [...messages]
      const inboxFits = sendingCount > 0
        ? boundNewInbox(requestMessages, limit, heldLines.slice(0, sendingCount))
        : (boundMessages(requestMessages, limit), true)
      if (!inboxFits || (sendingCount > 0 && (requestMessages.length === 2 || !isInboxMessage(requestMessages.at(-1))))) {
        finish(true, `The new lane inbox replies do not fit in the ${limit} character context cap.`)
        return
      }
      const chars = messageChars(requestMessages)
      if (chars > limit) {
        process.stderr.write(`The required context uses ${chars} characters, over the ${limit} character cap.\n`)
      }
      const payload = {
        model: options.model,
        messages: requestMessages,
        tools: toolsForMode(PERMISSION_MODE),
        tool_choice: 'auto',
        max_tokens: MAX_TOKENS,
      }
      if (options.reasoning !== '') payload.reasoning = { effort: options.reasoning }
      if (providerOrder.length > 0) payload.provider = { order: providerOrder, allow_fallbacks: false }
      const postOptions = {
        costLimit,
        onDamaged: () => { damagedAnswers += 1 },
      }
      let data = null
      const controller = watchInbox ? new AbortController() : null
      const watch = controller
        ? startInboxWatch(seenInbox, process.env, (inbox) => {
            heldLines.push(...inbox.lines)
            if (inbox.interrupt && !controller.signal.aborted) controller.abort()
          })
        : null
      try {
        data = await post(url, key, payload, { ...postOptions, ...(controller ? { signal: controller.signal } : {}) })
      } catch (error) {
        if (watch) {
          watch.stop()
          await watch.done
        }
        if (controller?.signal.aborted && heldLines.length > 0) continue
        throw error
      }
      if (watch) {
        watch.stop()
        await watch.done
      }
      const choice = Array.isArray(data?.choices) ? data.choices[0] : null
      const providerError = providerErrorOf(data, choice)
      if (providerError !== '') throw new Error(sanitize(providerError, key))
      const message = replyOf(data)
      if (sendingCount > 0) heldLines.splice(0, sendingCount)
      messages.splice(0, messages.length, ...requestMessages)
      const usage = usageOf(data)
      const provider = typeof data?.provider === 'string' ? sanitize(data.provider.trim(), key) : ''
      inputTokens += usage.input
      outputTokens += usage.output
      if (usage.cachedInput !== null) cachedInputTokens = (cachedInputTokens ?? 0) + usage.cachedInput
      if (provider !== '') providers.set(provider, (providers.get(provider) ?? 0) + 1)
      if (usage.cost !== null) {
        cost = (cost ?? 0) + usage.cost
      } else {
        costUnknown = true
      }
      const text = textOf(message.content).trim()
      if (text !== '') lastText = text
      const calls = toolCallsOf(message, `call_${step}`)
      const inputs = calls.map((call) => {
        try {
          return { args: argumentsOf(call.arguments), error: '' }
        } catch (error) {
          return { args: {}, error: String(error?.message ?? error) }
        }
      })
      const items = []
      if (text !== '') items.push({ type: 'text', text })
      calls.forEach((call, index) => {
        items.push({ type: 'tool_use', id: call.id, name: STREAM_NAMES[call.name] ?? call.name, input: streamInput(call.name, inputs[index].args) })
      })
      if (items.length > 0 || provider !== '' || usage.cachedInput !== null) {
        writeJson({
          type: 'assistant',
          message: {
            role: 'assistant',
            content: items,
            ...(provider === '' ? {} : { provider }),
            usage: {
              input_tokens: usage.input,
              output_tokens: usage.output,
              ...(usage.cachedInput === null ? {} : { cache_read_input_tokens: usage.cachedInput }),
            },
          },
        })
      }
      if (items.length === 0) {
        if (nudged) {
          finish(true, 'The agent stopped without a final answer.')
          return
        }
        nudged = true
        messages.push({ role: 'user', content: NUDGE })
        writeJson({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: NUDGE }] } })
        continue
      }
      nudged = false
      if (calls.length === 0) {
        const inbox = await readLaneInbox(seenInbox)
        heldLines.push(...inbox.lines)
        if (heldLines.length > 0) {
          messages.push({ role: 'assistant', content: text })
          saveTranscript(transcriptFile, messages)
          continue
        }
        messages.push({ role: 'assistant', content: text })
        finish(false, lastText)
        return
      }
      messages.push({
        role: 'assistant',
        content: text === '' ? null : text,
        tool_calls: calls.map((call, index) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(inputs[index].args) },
        })),
      })
      for (let index = 0; index < calls.length; index += 1) {
        const call = calls[index]
        const outcome = inputs[index].error !== ''
          ? { text: inputs[index].error, isError: true }
          : await runTool(call.name, inputs[index].args, options.cwd, web)
        const failureKey = outcome.isError
          ? `${call.name}\n${JSON.stringify(inputs[index].args)}\n${outcome.text}`
          : ''
        if (failureKey === '') {
          lastFailure = ''
          failureRun = 0
        } else if (failureKey === lastFailure) {
          failureRun += 1
        } else {
          lastFailure = failureKey
          failureRun = 1
        }
        let text = outcome.text
        if (failureRun === LOOP_WARN_AT) text = `${text}\n${LOOP_WARNING}`
        if (minuteLimit !== null) {
          const now = readClock(process.env)
          const elapsedMs = Math.max(0, now - startedAt)
          const used = Math.floor(elapsedMs / 60000)
          const shouldWarn = !warned60 && elapsedMs >= minuteLimit * 60000 * 0.6
          if (shouldWarn) warned60 = true
          text = toolResultWithMinutes(text, { used, limit: minuteLimit, warned: shouldWarn })
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: text })
        saveTranscript(transcriptFile, messages)
        writeJson({
          type: 'user',
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: call.id, content: text, is_error: Boolean(outcome.isError) }],
          },
        })
        if (failureRun >= LOOP_STOP_AT) {
          finish(true, loopStopText(call.name, inputs[index].args), LOOP_STOP_EXIT_CODE)
          return
        }
      }
    }
    const result = lastText !== '' ? lastText : `Stopped after ${stepLimit} steps.`
    finish(true, result)
  } catch (error) {
    if (error?.isCostLimit) {
      const sentence = error.message
      finish(true, sentence, 3)
      process.stdout.write(`${sentence}\n`)
      return
    }
    finish(true, String(error?.message ?? error))
  }
}

const startedFile = process.argv[1] ? resolve(process.argv[1]) : ''
const currentFile = fileURLToPath(import.meta.url)
const isMain = startedFile !== '' && (process.platform === 'win32'
  ? startedFile.toLowerCase() === currentFile.toLowerCase()
  : startedFile === currentFile)

if (isMain) {
  main().catch((error) => {
    process.stderr.write(`${String(error?.message ?? error)}\n`)
    process.exitCode = 1
  })
}
