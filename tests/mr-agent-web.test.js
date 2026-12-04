import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { webSearchTool } from '../scripts/mr-agent.mjs'
import * as family from '../server/family.js'
import { writeKey } from '../server/family.js'
import * as searchSettings from '../server/search.js'
import { writeSearchChoice } from '../server/search.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SCRIPT = join(ROOT, 'scripts', 'mr-agent.mjs')
const servers = new Set()
const tempDirs = []

function tempDir(prefix) {
  const dir = makeTempDir(prefix)
  tempDirs.push(dir)
  return dir
}

async function fakeServer(handler) {
  const seen = []
  const server = createServer((req, res) => {
    Promise.resolve(handler(req, res, seen)).catch(() => {
      if (!res.headersSent) res.statusCode = 500
      res.end()
    })
  })
  servers.add(server)
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  return {
    url: `http://127.0.0.1:${address.port}`,
    seen,
  }
}

async function bodyOf(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

function runAgent(args, env) {
  return new Promise((done) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env, windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('close', (code) => done({ code, stdout, stderr }))
  })
}

afterEach(async () => {
  vi.restoreAllMocks()
  for (const server of servers) {
    server.closeAllConnections?.()
    await new Promise((done) => server.close(() => done()))
  }
  servers.clear()
  while (tempDirs.length > 0) removeTempDir(tempDirs.pop())
})

describe('the MachineRoom agent web tools', () => {
  it('keeps a search provider and its key together while another room rotates the slot', async () => {
    const runs = tempDir('mr-agent-search-rotation-')
    const slot = 'shared'
    const searchKey = ['old', 'search', 'value'].join('-')
    const endpointKey = ['new', 'endpoint', 'value'].join('-')
    const choice = { provider: 'tavily', url: '', keyName: slot }
    writeSearchChoice(runs, choice)
    writeKey(runs, slot, searchKey)

    function rotate() {
      writeSearchChoice(runs, { provider: 'brave', url: '', keyName: 'other' })
      writeKey(runs, slot, endpointKey)
    }

    const readChoice = searchSettings.readSearchChoice
    let blocked
    const snapshotRead = vi.spyOn(searchSettings, 'readSearchChoice').mockImplementation((folder) => {
      const saved = readChoice(folder)
      try {
        rotate()
      } catch (error) {
        blocked = error.code
      }
      return saved
    })
    const searchClient = vi.spyOn(searchSettings, 'searchWeb').mockImplementation(async () => {
      rotate()
      return { text: 'Found it.' }
    })

    const outcome = await webSearchTool({ query: 'machineroom' }, { runsFolder: runs })
    expect(snapshotRead).toHaveBeenCalledOnce()
    expect(blocked).toBe('EBUSY')
    expect(searchClient).toHaveBeenCalledExactlyOnceWith('machineroom', { choice, key: searchKey })
    expect(readChoice(runs).provider).toBe('brave')
    expect(outcome).toEqual({ text: 'Found it.', isError: false })
  })

  it.each(['shared', ''])('reads the search choice without the lock in a read-only folder (slot %j)', async (slot) => {
    const runs = tempDir('mr-agent-search-readonly-')
    const key = slot ? ['read', 'only', 'value'].join('-') : ''
    const choice = { provider: slot ? 'tavily' : 'duckduckgo', url: '', keyName: slot }
    writeSearchChoice(runs, choice)
    if (slot) writeKey(runs, slot, key)
    vi.spyOn(family, 'withCredentialStoreLock').mockImplementation(() => {
      throw Object.assign(new Error('denied'), { code: 'EPERM' })
    })
    const readChoice = vi.spyOn(searchSettings, 'readSearchChoice')
    const searchClient = vi.spyOn(searchSettings, 'searchWeb').mockImplementation(async () => ({ text: 'Found it.' }))
    const outcome = await webSearchTool({ query: 'machineroom' }, { runsFolder: runs })
    expect(readChoice).toHaveBeenCalledTimes(slot ? 2 : 1)
    expect(searchClient).toHaveBeenCalledExactlyOnceWith('machineroom', { choice, key })
    expect(outcome).toEqual({ text: 'Found it.', isError: false })
  })

  it.each(['provider', 'key'])('sends nothing when the %s changes during a read-only search', async (changed) => {
    const runs = tempDir('mr-agent-search-readonly-rotation-')
    const slot = 'shared'
    const searchKey = ['old', 'search', 'value'].join('-')
    const replacement = ['rotated', 'search', 'value'].join('-')
    writeSearchChoice(runs, { provider: 'tavily', url: '', keyName: slot })
    writeKey(runs, slot, searchKey)
    vi.spyOn(family, 'withCredentialStoreLock').mockImplementationOnce(() => {
      throw Object.assign(new Error('denied'), { code: 'EROFS' })
    })
    if (changed === 'key') {
      const readKey = family.keyFromFile
      vi.spyOn(family, 'keyFromFile').mockImplementationOnce((folder, name) => {
        const key = readKey(folder, name)
        writeKey(runs, slot, replacement)
        return key
      })
    } else {
      const readChoice = searchSettings.readSearchChoice
      vi.spyOn(searchSettings, 'readSearchChoice').mockImplementationOnce((folder) => {
        const choice = readChoice(folder)
        writeSearchChoice(runs, { provider: 'brave', url: '', keyName: 'other' })
        writeKey(runs, 'other', replacement)
        writeKey(runs, slot, replacement)
        return choice
      })
    }
    const searchClient = vi.spyOn(searchSettings, 'searchWeb').mockImplementation(async () => ({ text: 'Found it.' }))

    expect(await webSearchTool({ query: 'machineroom' }, { runsFolder: runs })).toEqual({
      text: 'Web search settings changed while reading. Try again.',
      isError: true,
    })
    expect(searchClient).not.toHaveBeenCalled()
  })

  it('answers a busy key store as a tool error', async () => {
    const runs = tempDir('mr-agent-search-busy-')
    vi.spyOn(family, 'withCredentialStoreLock').mockImplementation(() => {
      throw Object.assign(new Error('The key store is busy. Try again.'), { code: 'EBUSY' })
    })
    expect(await webSearchTool({ query: 'machineroom' }, { runsFolder: runs })).toEqual({ text: 'The key store is busy. Try again.', isError: true })
  })

  it('calls web_search through the saved provider and returns the result', async () => {
    const search = await fakeServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        results: [{ title: 'MachineRoom room', url: 'https://example.com/room', content: 'A 3D room of agents.' }],
      }))
    })
    const api = await fakeServer(async (req, res, seen) => {
      const body = JSON.parse(await bodyOf(req))
      seen.push(body)
      const first = seen.length === 1
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        choices: [{
          message: first
            ? {
                role: 'assistant',
                content: 'Looking.',
                tool_calls: [{
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'web_search', arguments: JSON.stringify({ query: 'machineroom' }) },
                }],
              }
            : { role: 'assistant', content: 'Found it.' },
        }],
        usage: { prompt_tokens: 10, completion_tokens: 4 },
      }))
    })
    const runs = tempDir('mr-agent-runs-')
    const project = tempDir('mr-agent-project-')
    writeSearchChoice(runs, { provider: 'searxng', url: search.url, keyName: '' })
    const result = await runAgent(
      [SCRIPT, '--model', 'test-model', '--cwd', project, 'Find the room'],
      {
        ...process.env,
        MACHINEROOM_API_KEY: 'test-key',
        MACHINEROOM_API_URL: `${api.url}/v1`,
        MACHINEROOM_RUNS: runs,
      }
    )
    expect(result.code, result.stderr).toBe(0)
    const lines = result.stdout
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line))
    const assistant = lines.find((line) => line.type === 'assistant' && line.message.content.some((item) => item.type === 'tool_use'))
    const use = assistant.message.content.find((item) => item.type === 'tool_use')
    expect(use.name).toBe('WebSearch')
    expect(use.input).toEqual({ query: 'machineroom' })
    const toolResult = lines.find((line) => line.type === 'user')
    expect(toolResult.message.content[0].content).toContain('MachineRoom room')
    expect(toolResult.message.content[0].content).toContain('https://example.com/room')
    const final = lines.find((line) => line.type === 'result')
    expect(final.is_error).toBe(false)
    expect(final.result).toBe('Found it.')
    const tools = api.seen[0].tools.map((tool) => tool.function.name)
    expect(tools).toContain('web_search')
    expect(tools).toContain('web_fetch')
    const toolMessage = api.seen[1].messages.find((message) => message.role === 'tool')
    expect(toolMessage.content).toContain('https://example.com/room')
  })

  it('calls web_fetch and refuses a loopback address', async () => {
    const api = await fakeServer(async (req, res, seen) => {
      const body = JSON.parse(await bodyOf(req))
      seen.push(body)
      const first = seen.length === 1
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        choices: [{
          message: first
            ? {
                role: 'assistant',
                content: 'Reading.',
                tool_calls: [{
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'web_fetch', arguments: JSON.stringify({ url: 'http://127.0.0.1:1/' }) },
                }],
              }
            : { role: 'assistant', content: 'Done.' },
        }],
        usage: { prompt_tokens: 10, completion_tokens: 4 },
      }))
    })
    const runs = tempDir('mr-agent-runs-')
    const project = tempDir('mr-agent-project-')
    const result = await runAgent(
      [SCRIPT, '--model', 'test-model', '--cwd', project, 'Read the page'],
      {
        ...process.env,
        MACHINEROOM_API_KEY: 'test-key',
        MACHINEROOM_API_URL: `${api.url}/v1`,
        MACHINEROOM_RUNS: runs,
      }
    )
    expect(result.code, result.stderr).toBe(0)
    const lines = result.stdout
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line))
    const assistant = lines.find((line) => line.type === 'assistant' && line.message.content.some((item) => item.type === 'tool_use'))
    const use = assistant.message.content.find((item) => item.type === 'tool_use')
    expect(use.name).toBe('WebFetch')
    expect(use.input).toEqual({ url: 'http://127.0.0.1:1/' })
    const toolResult = lines.find((line) => line.type === 'user')
    expect(toolResult.message.content[0].is_error).toBe(true)
    expect(toolResult.message.content[0].content).toContain('not public')
    const final = lines.find((line) => line.type === 'result')
    expect(final.is_error).toBe(false)
    expect(final.result).toBe('Done.')
  })
})
