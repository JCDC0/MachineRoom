import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { killTree } from '../server/processTree.js'

const SCRIPT = fileURLToPath(new URL('../scripts/mr-agent.mjs', import.meta.url))
const dirs = []
const servers = []
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.close()
    server.closeAllConnections?.()
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function answer(text) {
  return {
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 0, completion_tokens: 0 },
  }
}

function startBridge(handler) {
  const requests = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', async () => {
      const record = { url: req.url, body: body === '' ? null : JSON.parse(body) }
      requests.push(record)
      const reply = await handler(record, requests)
      const status = Number.isInteger(reply?.__status) ? reply.__status : 200
      const bodyOut = reply?.__status !== undefined ? reply.body : reply
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(bodyOut))
    })
  })
  servers.push(server)
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${server.address().port}`, requests }))
  })
}

function runAgent(folder, bridge, maxSteps = 2, extraEnv = {}) {
  return new Promise((done, fail) => {
    const env = { ...process.env, MACHINEROOM_API_URL: `${bridge.url}/v1`, MACHINEROOM_API_KEY: 'test-key', MACHINEROOM_BRIDGE: bridge.url, MACHINEROOM_LANE_TICKET: 'ticket-1', MACHINEROOM_LANE_REPLIES: 'interrupt', MR_AGENT_MAX_STEPS: String(maxSteps), ...extraEnv }
    const child = spawn(process.execPath, [SCRIPT, '--model', 'test/model', '--cwd', folder, 'Do the task.'], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    const timer = setTimeout(() => {
      killTree(child)
      fail(new Error('mr-agent did not exit'))
    }, 20000)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      done({ code, stdout })
    })
  })
}

function resultEvent(stdout) {
  const events = String(stdout ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => JSON.parse(line))
  return events.find((event) => event.type === 'result') ?? null
}

describe('a native final answer and a reply read at the same time', () => {
  it.each([2, 1])('handles a reply with a limit of %i steps', async (maxSteps) => {
    const folder = mkdtempSync(join(tmpdir(), 'mr-native-final-'))
    dirs.push(folder)
    let inboxStarted
    const started = new Promise((resolve) => {
      inboxStarted = resolve
    })
    const bridge = await startBridge(async (record, requests) => {
      if (record.url === '/api/orchestrator/messages') {
        inboxStarted()
        const accepted = requests.some((r) => r.url === '/v1/chat/completions')
        await new Promise((done) => setTimeout(done, 800))
        return { messages: accepted ? [{ from: 'lane:main', text: 'Also check the docs.', at: '2026-11-16T10:00:00.000Z' }] : [] }
      }
      if (requests.filter((r) => r.url === '/v1/chat/completions').length === 1) {
        await started
        await new Promise((done) => setTimeout(done, 300))
        return answer('First answer.')
      }
      return answer('Second answer.')
    })

    const result = await runAgent(folder, bridge, maxSteps)

    expect(result.code).toBe(maxSteps === 2 ? 0 : 1)
    const calls = bridge.requests.filter((r) => r.url === '/v1/chat/completions')
    expect(calls).toHaveLength(maxSteps)
    if (maxSteps === 2) {
      expect(JSON.stringify(calls[1].body.messages)).toContain('Also check the docs.')
      expect(result.stdout).toContain('"result":"Second answer."')
    } else {
      const final = resultEvent(result.stdout)
      expect(final?.result).toBe('First answer.')
      expect(final?.pendingReplies).toEqual(['lane:main: Also check the docs.'])
    }
  }, 30000)

  it('reports held inbox replies on an error exit', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mr-native-error-'))
    dirs.push(folder)
    let delivered
    const inboxRead = new Promise((resolve) => {
      delivered = resolve
    })
    const bridge = await startBridge(async (record) => {
      if (record.url === '/api/orchestrator/messages') {
        delivered()
        return { messages: [{ from: 'lane:main', text: 'Keep this on error.', at: '2026-11-16T10:00:00.000Z', interrupt: false }] }
      }
      await inboxRead
      await new Promise((done) => setTimeout(done, 100))
      return { choices: [{ index: 0, error: { message: 'Upstream exploded.' }, finish_reason: 'error' }] }
    })

    const result = await runAgent(folder, bridge, 3, { MACHINEROOM_LANE_REPLIES: 'next-turn' })
    expect(result.code).toBe(1)
    const final = resultEvent(result.stdout)
    expect(final?.result).toBe('Upstream exploded.')
    expect(final?.pendingReplies).toEqual(['lane:main: Keep this on error.'])
  }, 30000)

  it('keeps a reply in pendingReplies when the provider request fails after reading it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mr-native-fail-after-read-'))
    dirs.push(folder)
    let delivered
    const inboxRead = new Promise((resolve) => {
      delivered = resolve
    })
    const bridge = await startBridge(async (record, requests) => {
      if (record.url === '/api/orchestrator/messages') {
        delivered()
        return { messages: [{ from: 'lane:main', text: 'Survive failed request.', at: '2026-11-16T10:00:30.000Z', interrupt: false }] }
      }
      const chatCalls = requests.filter((r) => r.url === '/v1/chat/completions').length
      if (chatCalls === 1) {
        await inboxRead
        await new Promise((done) => setTimeout(done, 100))
        return answer('First answer.')
      }
      return { __status: 400, body: { error: { message: 'Bad request from provider.' } } }
    })

    const result = await runAgent(folder, bridge, 3, { MACHINEROOM_LANE_REPLIES: 'next-turn' })
    expect(result.code).toBe(1)
    const calls = bridge.requests.filter((r) => r.url === '/v1/chat/completions')
    expect(calls).toHaveLength(2)
    expect(JSON.stringify(calls[1].body.messages)).toContain('Survive failed request.')
    const final = resultEvent(result.stdout)
    expect(final?.result).toContain('The API answered 400')
    expect(final?.result).not.toContain('Survive failed request.')
    expect(final?.pendingReplies).toEqual(['lane:main: Survive failed request.'])
  }, 30000)

  it('reports held inbox replies on a cost-limit exit', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mr-native-cost-'))
    dirs.push(folder)
    let delivered
    const inboxRead = new Promise((resolve) => {
      delivered = resolve
    })
    const bridge = await startBridge(async (record) => {
      if (record.url === '/api/orchestrator/messages') {
        delivered()
        return { messages: [{ from: 'lane:main', text: 'Keep this on cost limit.', at: '2026-11-16T10:01:00.000Z', interrupt: false }] }
      }
      await inboxRead
      await new Promise((done) => setTimeout(done, 100))
      return {
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_dir', arguments: '{"path":"."}' } }],
          },
          finish_reason: 'tool_calls',
        }],
        usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.05 },
      }
    })

    const result = await runAgent(folder, bridge, 5, {
      MACHINEROOM_LANE_REPLIES: 'next-turn',
      MR_AGENT_MAX_COST_USD: '0.03',
    })
    expect(result.code).toBe(3)
    const final = resultEvent(result.stdout)
    expect(final?.result).toBe('Stopped at the cost limit of $0.03.')
    expect(final?.pendingReplies).toEqual(['lane:main: Keep this on cost limit.'])
  }, 30000)
})
