import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { killTree } from '../server/processTree.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

const SCRIPT = fileURLToPath(new URL('../scripts/mr-agent.mjs', import.meta.url))
const cleanups = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()()
  }
})

function tempDir(prefix = 'mr-agent-inbox-') {
  const dir = makeTempDir(prefix)
  cleanups.push(async () => removeTempDir(dir))
  return dir
}

function baseEnvironment() {
  const env = {}
  for (const name of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'ComSpec', 'COMSPEC', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) {
    if (typeof process.env[name] === 'string') env[name] = process.env[name]
  }
  return env
}

function chatAnswer({ text = '', calls = [] } = {}) {
  const message = { role: 'assistant', content: text === '' ? null : text }
  if (calls.length > 0) {
    message.tool_calls = calls.map((call, index) => ({
      id: call.id ?? `call_${index}`,
      type: 'function',
      function: {
        name: call.name,
        arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}),
      },
    }))
  }
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion',
    choices: [{ index: 0, message, finish_reason: calls.length > 0 ? 'tool_calls' : 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0 },
  }
}

function startFakeApi(handler) {
  const calls = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', async () => {
      try {
        const parsed = body === '' ? null : JSON.parse(body)
        calls.push({ method: req.method, url: req.url, headers: req.headers, body: parsed })
        const answer = await handler(parsed, calls.length - 1, calls)
        const status = Number.isInteger(answer?.status) ? answer.status : 200
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(answer?.body ?? answer))
      } catch (error) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: String(error?.message ?? error) }))
      }
    })
  })
  cleanups.push(
    () =>
      new Promise((done) => {
        server.close(() => done())
        server.closeAllConnections?.()
      }),
  )
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      done({ url: `http://127.0.0.1:${address.port}/v1`, calls, server })
    })
  })
}

function startFakeBridge(handler) {
  const requests = []
  const timers = new Set()
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers })
    Promise.resolve(handler(req, res, { requests, timers })).catch((error) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' })
      }
      res.end(JSON.stringify({ error: String(error?.message ?? error) }))
    })
  })
  cleanups.push(() => {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    return new Promise((done) => {
      server.close(() => done())
      server.closeAllConnections?.()
    })
  })
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      done({ url: `http://127.0.0.1:${address.port}`, requests, server })
    })
  })
}

function runAgent({ folder, api, env = {}, seconds = 20 }) {
  return new Promise((done, fail) => {
    const childEnv = {
      ...baseEnvironment(),
      MACHINEROOM_API_URL: api.url,
      MACHINEROOM_API_KEY: 'test-key',
      ...env,
    }
    const args = [SCRIPT, '--model', 'test/model', '--cwd', folder, 'Do the task.']
    const child = spawn(process.execPath, args, {
      cwd: folder,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      killTree(child)
      fail(new Error(`mr-agent did not exit. stderr: ${stderr}`))
    }, seconds * 1000)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      fail(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      done({ code, stdout, stderr })
    })
  })
}

function jsonLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
}

describe('mr-agent lane inbox', () => {
  for (const [name, texts] of [
    ['two replies', ['First ' + 'a'.repeat(500), 'Second ' + 'b'.repeat(500)]],
    ['a multiline reply', ['First line\n' + 'c'.repeat(1000)]],
  ]) {
    it(`keeps ${name} whole or marked near the context cap`, async () => {
      const folder = tempDir()
      let inbox = []
      const bridge = await startFakeBridge((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ messages: inbox }))
      })
      const api = await startFakeApi((_body, index) => {
        if (index === 0) {
          inbox = texts.map((text, id) => ({ id: String(id), from: `sender${id}`, text }))
          return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
        }
        return chatAnswer({ text: 'Done.' })
      })
      const result = await runAgent({ folder, api, env: {
        MACHINEROOM_BRIDGE: bridge.url,
        MACHINEROOM_LANE_TICKET: 'test-inbox',
        MACHINEROOM_LANE_REPLIES: 'next-turn',
        MR_AGENT_CONTEXT_CHARS: '1200',
      } })
      const lines = texts.map((text, id) => `sender${id}: ${text}`)
      expect(result.code).toBe(0)
      expect(api.calls).toHaveLength(2)
      const messages = api.calls[1].body.messages
      expect(JSON.stringify(messages).length).toBeLessThanOrEqual(1200)
      const content = messages.at(-1).content
      for (let id = 0; id < lines.length; id += 1) {
        expect(content.includes(lines[id]) || content.includes(`sender${id}: [start cut]`)).toBe(true)
      }
      if (lines.length === 2) {
        const replyLines = content.split('\n').slice(1)
        expect(replyLines).toHaveLength(2)
        const firstTail = replyLines[0].match(/^sender0: \[start cut\] (a+)$/)?.[1] ?? ''
        const secondTail = replyLines[1].match(/^sender1: \[start cut\] (b+)$/)?.[1] ?? ''
        expect(firstTail.length).toBeGreaterThan(0)
        expect(secondTail.length).toBeGreaterThan(0)
        expect(Math.abs(firstTail.length - secondTail.length)).toBeLessThanOrEqual(1)
      }
    })
  }

  it('keeps a short reply whole and splits remaining room across two oversized replies', async () => {
    const folder = tempDir()
    let inbox = []
    const texts = ['Short note.', 'First ' + 'a'.repeat(500), 'Second ' + 'b'.repeat(500)]
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ messages: inbox }))
    })
    const api = await startFakeApi((_body, index) => {
      if (index === 0) {
        inbox = texts.map((text, id) => ({ id: String(id), from: `sender${id}`, text }))
        return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
      }
      return chatAnswer({ text: 'Done.' })
    })
    const result = await runAgent({ folder, api, env: {
      MACHINEROOM_BRIDGE: bridge.url,
      MACHINEROOM_LANE_TICKET: 'test-inbox',
      MACHINEROOM_LANE_REPLIES: 'next-turn',
      MR_AGENT_CONTEXT_CHARS: '1200',
    } })
    expect(result.code).toBe(0)
    const messages = api.calls[1].body.messages
    expect(JSON.stringify(messages).length).toBeLessThanOrEqual(1200)
    const replyLines = messages.at(-1).content.split('\n').slice(1)
    expect(replyLines[0]).toBe('sender0: Short note.')
    const firstTail = replyLines[1].match(/^sender1: \[start cut\] (a+)$/)?.[1] ?? ''
    const secondTail = replyLines[2].match(/^sender2: \[start cut\] (b+)$/)?.[1] ?? ''
    expect(firstTail.length).toBeGreaterThan(0)
    expect(secondTail.length).toBeGreaterThan(0)
    expect(Math.abs(firstTail.length - secondTail.length)).toBeLessThanOrEqual(1)
  })

  it('leaves every reply pending when their marked forms cannot fit', async () => {
    const folder = tempDir()
    let inbox = []
    const texts = Array.from({ length: 100 }, (_, id) => `Reply ${id}`)
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ messages: inbox }))
    })
    const api = await startFakeApi((_body, index) => {
      if (index === 0) inbox = texts.map((text, id) => ({ id: String(id), from: 'orchestrator', text }))
      return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
    })
    const result = await runAgent({ folder, api, env: {
      MACHINEROOM_BRIDGE: bridge.url,
      MACHINEROOM_LANE_TICKET: 'test-inbox',
      MR_AGENT_CONTEXT_CHARS: '1200',
    } })
    expect(result.code).toBe(1)
    expect(api.calls).toHaveLength(1)
    expect(jsonLines(result.stdout).find((line) => line.type === 'result')?.pendingReplies)
      .toEqual(texts.map((text) => `orchestrator: ${text}`))
  })

  it('trims delivered history to send a new batch whole', async () => {
    const folder = tempDir()
    let inbox = []
    const oldText = 'Old ' + 'a'.repeat(600)
    const newTexts = ['First ' + 'b'.repeat(400), 'Second ' + 'c'.repeat(400)]
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ messages: inbox }))
    })
    const api = await startFakeApi((_body, index) => {
      if (index === 0) inbox = [{ id: 'old', from: 'orchestrator', text: oldText }]
      if (index === 3) inbox = [...inbox, ...newTexts.map((text, id) => ({ id: String(id), from: 'orchestrator', text }))]
      return index < 4
        ? chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
        : chatAnswer({ text: 'Done.' })
    })
    const result = await runAgent({ folder, api, env: {
      MACHINEROOM_BRIDGE: bridge.url,
      MACHINEROOM_LANE_TICKET: 'test-inbox',
      MACHINEROOM_LANE_REPLIES: 'next-turn',
      MR_AGENT_CONTEXT_CHARS: '2100',
    } })
    expect(result.code).toBe(0)
    expect(api.calls).toHaveLength(5)
    const messages = api.calls[4].body.messages
    expect(JSON.stringify(messages).length).toBeLessThanOrEqual(2100)
    expect(JSON.stringify(messages)).not.toContain(oldText)
    expect(messages.at(-1).content).toBe(`Messages for you while you work:\n${newTexts.map((text) => `orchestrator: ${text}`).join('\n')}`)
  })

  it('reads unseen messages after the first model call and before it finishes, and does not repeat them on the third', async () => {
    const folder = tempDir()
    const ticket = 'lane-ticket-1'
    let inbox = []
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ messages: inbox }))
    })
    const api = await startFakeApi((_body, index) => {
      if (index === 0) {
        inbox = [{ from: 'orchestrator', text: 'Check tests first.', at: '2026-11-15T10:00:00.000Z' }]
        return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
      }
      if (index === 1) {
        return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
      }
      return chatAnswer({ text: 'Done.' })
    })

    const result = await runAgent({
      folder,
      api,
      env: {
        MACHINEROOM_BRIDGE: `${bridge.url}/`,
        MACHINEROOM_LANE_TICKET: ticket,
      },
    })

    expect(result.code).toBe(0)
    expect(result.stderr).toBe('')
    expect(api.calls).toHaveLength(3)
    expect(bridge.requests).toHaveLength(3)
    for (const request of bridge.requests) {
      expect(request.method).toBe('GET')
      expect(request.url).toBe('/api/orchestrator/messages')
      expect(request.headers['x-machineroom-lane']).toBe(ticket)
      expect(request.headers.origin).toBeUndefined()
    }

    const firstUsers = api.calls[0].body.messages.filter((m) => m.role === 'user')
    expect(firstUsers).toHaveLength(1)
    expect(firstUsers[0].content).toBe('Do the task.')

    const expectedInboxText = 'Messages for you while you work:\norchestrator: Check tests first.'
    const secondInbox = api.calls[1].body.messages.filter((m) => m.role === 'user' && m.content.startsWith('Messages for you while you work:'))
    expect(secondInbox).toEqual([{ role: 'user', content: expectedInboxText }])
    expect(api.calls[1].body.messages.at(-1)).toEqual({ role: 'user', content: expectedInboxText })

    const thirdInbox = api.calls[2].body.messages.filter((m) => m.role === 'user' && m.content.startsWith('Messages for you while you work:'))
    expect(thirdInbox).toHaveLength(1)
    expect(api.calls[2].body.messages.at(-1).role).toBe('tool')
  })

  it('compares messages by id, or else by sender, time and text, so only unseen replies are appended', async () => {
    const folder = tempDir()
    const firstMessage = { from: 'orchestrator', text: 'Same text.', at: '2026-11-15T10:00:00.000Z' }
    let inbox = []
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ messages: inbox }))
    })
    const api = await startFakeApi((_body, index) => {
      if (index === 0) {
        inbox = [firstMessage]
        return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
      }
      if (index === 1) {
        inbox = [
          firstMessage,
          { from: 'sub:ui', text: 'Same text.', at: '2026-11-15T10:00:00.000Z' },
          { from: 'orchestrator', text: 'Same text.', at: '2026-11-15T10:01:00.000Z' },
          { from: 'lane:opencode', text: 'Schema landed.', at: '2026-11-15T10:02:00.000Z' },
        ]
        return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
      }
      return chatAnswer({ text: 'Done.' })
    })

    const result = await runAgent({
      folder,
      api,
      env: {
        MACHINEROOM_BRIDGE: bridge.url,
        MACHINEROOM_LANE_TICKET: 'lane-ticket-2',
      },
    })

    expect(result.code).toBe(0)
    expect(api.calls[1].body.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Messages for you while you work:\norchestrator: Same text.',
    })
    expect(api.calls[2].body.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Messages for you while you work:\nsub:ui: Same text.\norchestrator: Same text.\nlane:opencode: Schema landed.',
    })
  })

  it('adds nothing and does not retry in that turn on 403', async () => {
    const folder = tempDir()
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'That lane run has ended or is not known.' }))
    })
    const api = await startFakeApi((_body, index) =>
      index === 0
        ? chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
        : chatAnswer({ text: 'Done.' }),
    )

    const result = await runAgent({
      folder,
      api,
      env: {
        MACHINEROOM_BRIDGE: bridge.url,
        MACHINEROOM_LANE_TICKET: 'lane-ticket-403',
      },
    })

    expect(result.code).toBe(0)
    expect(result.stderr).toBe('')
    expect(bridge.requests).toHaveLength(2)
    expect(api.calls[1].body.messages.filter((m) => m.role === 'user')).toHaveLength(1)
  })

  it('adds nothing and does not retry in that turn when the inbox read times out at 3 seconds', async () => {
    const folder = tempDir()
    const bridge = await startFakeBridge((_req, res, { timers }) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        if (!res.writableEnded) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ messages: [{ from: 'orchestrator', text: 'Too late.', at: '2026-11-15T10:05:00.000Z' }] }))
        }
      }, 15000)
      timers.add(timer)
    })
    const api = await startFakeApi((_body, index) =>
      index === 0
        ? chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
        : chatAnswer({ text: 'Done.' }),
    )

    const startedAt = Date.now()
    const result = await runAgent({
      folder,
      api,
      seconds: 16,
      env: {
        MACHINEROOM_BRIDGE: bridge.url,
        MACHINEROOM_LANE_TICKET: 'lane-ticket-slow',
      },
    })
    const elapsedMs = Date.now() - startedAt

    expect(result.code).toBe(0)
    expect(result.stderr).toBe('')
    expect(elapsedMs).toBeGreaterThanOrEqual(5500)
    expect(elapsedMs).toBeLessThan(13000)
    expect(bridge.requests).toHaveLength(2)
    expect(api.calls[1].body.messages.filter((m) => m.role === 'user')).toHaveLength(1)
  }, 25000)

  it('makes no inbox request when either variable is missing and makes one when both are set', async () => {
    const folder = tempDir()
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ messages: [{ from: 'orchestrator', text: 'Ping.', at: '2026-11-15T10:06:00.000Z' }] }))
    })
    const makeApi = () =>
      startFakeApi((_body, index) =>
        index === 0
          ? chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
          : chatAnswer({ text: 'Done.' }),
      )

    for (const env of [
      {},
      { MACHINEROOM_BRIDGE: bridge.url },
      { MACHINEROOM_LANE_TICKET: 'lane-ticket-only' },
    ]) {
      const api = await makeApi()
      const result = await runAgent({ folder, api, env })
      expect(result.code).toBe(0)
      expect(bridge.requests).toHaveLength(0)
    }

    const api = await makeApi()
    const result = await runAgent({
      folder,
      api,
      env: {
        MACHINEROOM_BRIDGE: bridge.url,
        MACHINEROOM_LANE_TICKET: 'lane-ticket-both',
      },
    })
    expect(result.code).toBe(0)
    expect(bridge.requests).toHaveLength(2)
    expect(api.calls[1].body.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Messages for you while you work:\norchestrator: Ping.',
    })
  })

  it('never prints, logs or puts the lane ticket into the conversation', async () => {
    const folder = tempDir()
    const ticket = 'secret-lane-ticket-998877'
    let count = 0
    const bridge = await startFakeBridge((_req, res) => {
      count += 1
      if (count === 1) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ messages: [{ from: 'orchestrator', text: 'Carry on.', at: '2026-11-15T10:07:00.000Z' }] }))
        return
      }
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'That lane run has ended or is not known.' }))
    })
    const command = `"${process.execPath}" -e "process.stdout.write(String(process.env.MACHINEROOM_LANE_TICKET ?? 'none'))"`
    const api = await startFakeApi((_body, index) => {
      if (index === 0) return chatAnswer({ calls: [{ name: 'run_shell', arguments: { command } }] })
      if (index === 1) return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
      return chatAnswer({ text: 'Done.' })
    })

    const result = await runAgent({
      folder,
      api,
      env: {
        MACHINEROOM_BRIDGE: bridge.url,
        MACHINEROOM_LANE_TICKET: ticket,
      },
    })

    expect(result.code).toBe(0)
    expect(result.stderr).toBe('')
    expect(bridge.requests).toHaveLength(3)
    expect(api.calls[1].body.messages.at(-1).content).toBe('Messages for you while you work:\norchestrator: Carry on.')
    expect(result.stdout).not.toContain(ticket)
    expect(result.stderr).not.toContain(ticket)
    for (const line of jsonLines(result.stdout)) {
      expect(JSON.stringify(line)).not.toContain(ticket)
    }
    const users = jsonLines(result.stdout).filter((line) => line.type === 'user')
    expect(users[0].message.content[0].content).toBe('none')
    expect(JSON.stringify(api.calls)).not.toContain(ticket)
  })

  it('reports held inbox replies when the agent exits without a final answer', async () => {
    const folder = tempDir()
    let delivered
    const inboxRead = new Promise((resolve) => {
      delivered = resolve
    })
    let calls = 0
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (calls === 1) {
        delivered()
        res.end(JSON.stringify({ messages: [{ from: 'orchestrator', text: 'Carry this note.', at: '2026-11-16T10:02:00.000Z', interrupt: false }] }))
        return
      }
      res.end(JSON.stringify({ messages: [] }))
    })
    const api = await startFakeApi(async (_body, index) => {
      calls = index
      if (index === 1) {
        await inboxRead
        await new Promise((done) => setTimeout(done, 100))
      }
      return chatAnswer({ text: '' })
    })

    const result = await runAgent({
      folder,
      api,
      env: {
        MACHINEROOM_BRIDGE: bridge.url,
        MACHINEROOM_LANE_TICKET: 'lane-ticket-empty',
        MACHINEROOM_LANE_REPLIES: 'next-turn',
      },
    })

    expect(result.code).toBe(1)
    const final = jsonLines(result.stdout).find((line) => line.type === 'result')
    expect(final?.result).toBe('The agent stopped without a final answer.')
    expect(final?.pendingReplies).toEqual(['orchestrator: Carry this note.'])
  }, 25000)

  it('keeps a reply in pendingReplies when the provider request fails after reading it', async () => {
    const folder = tempDir()
    let inbox = []
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ messages: inbox }))
    })
    const api = await startFakeApi((_body, index) => {
      if (index === 0) {
        inbox = [{ from: 'orchestrator', text: 'Survive HTTP 400.', at: '2026-11-16T10:03:00.000Z' }]
        return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
      }
      return { status: 400, body: { error: { message: 'Bad provider payload.' } } }
    })

    const result = await runAgent({
      folder,
      api,
      env: {
        MACHINEROOM_BRIDGE: bridge.url,
        MACHINEROOM_LANE_TICKET: 'lane-ticket-fail',
        MACHINEROOM_LANE_REPLIES: 'next-turn',
      },
    })

    expect(result.code).toBe(1)
    expect(api.calls).toHaveLength(2)
    expect(api.calls[1].body.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Messages for you while you work:\norchestrator: Survive HTTP 400.',
    })
    const final = jsonLines(result.stdout).find((line) => line.type === 'result')
    expect(final?.result).toContain('The API answered 400')
    expect(final?.result).not.toContain('Survive HTTP 400.')
    expect(final?.pendingReplies).toEqual(['orchestrator: Survive HTTP 400.'])
  }, 25000)

  it('does not duplicate a held reply when an interrupt aborts the request', async () => {
    const folder = tempDir()
    let inbox = []
    let interruptDelivered
    const interruptRead = new Promise((resolve) => {
      interruptDelivered = resolve
    })
    let requestIndex = 0
    const bridge = await startFakeBridge((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (requestIndex === 1) {
        res.end(JSON.stringify({ messages: inbox }))
        return
      }
      if (requestIndex === 2) {
        interruptDelivered()
        res.end(JSON.stringify({
          messages: [
            ...inbox,
            { id: 'm2', from: 'orchestrator', text: 'Urgent note.', at: '2026-11-16T10:04:00.000Z', interrupt: true },
          ],
        }))
        return
      }
      res.end(JSON.stringify({ messages: [] }))
    })
    const api = await startFakeApi(async (_body, index) => {
      if (index === 0) {
        inbox = [{ id: 'm1', from: 'orchestrator', text: 'First note.', at: '2026-11-16T10:03:00.000Z', interrupt: false }]
        requestIndex = 1
        return chatAnswer({ calls: [{ name: 'list_dir', arguments: { path: '.' } }] })
      }
      if (index === 1) {
        requestIndex = 2
        await interruptRead
        await new Promise((done) => setTimeout(done, 1500))
        return chatAnswer({ text: 'Aborted answer.' })
      }
      requestIndex = 3
      return chatAnswer({ text: 'Done after interrupt.' })
    })

    const result = await runAgent({
      folder,
      api,
      env: {
        MACHINEROOM_BRIDGE: bridge.url,
        MACHINEROOM_LANE_TICKET: 'lane-ticket-interrupt',
      },
    })

    expect(result.code).toBe(0)
    expect(api.calls).toHaveLength(3)
    const thirdInbox = api.calls[2].body.messages.filter(
      (message) => message.role === 'user' && message.content.startsWith('Messages for you while you work:'),
    )
    expect(thirdInbox).toEqual([
      { role: 'user', content: 'Messages for you while you work:\norchestrator: First note.\norchestrator: Urgent note.' },
    ])
    const final = jsonLines(result.stdout).find((line) => line.type === 'result')
    expect(final?.result).toBe('Done after interrupt.')
    expect(final?.pendingReplies).toBeUndefined()
  }, 25000)
})
