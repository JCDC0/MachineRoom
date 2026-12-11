import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { readModelPins, saveEndpoints } from '../server/endpoints.js'
import { writeMcpServers } from '../server/mcp.js'
import { OWNER_HEADER } from '../server/owner-auth.js'
import { gitPath } from '../server/programPath.js'
import { startLaneBridge } from './helpers/bridge.js'
import { withoutRepoEnv } from './helpers/gitEnv.js'
import { ownerPairing, ownerRefusal, pairOwner } from './helpers/owner.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

vi.mock('node:child_process', { spy: true })

const LANES = {
  orchestrator: { name: 'Orchestrator', cli: { harness: 'opencode' } },
  opencode: { name: 'OpenCode', cli: { harness: 'opencode' } },
}

function initProject(projectRoot) {
  const git = (args) => execFileSync(gitPath(), args, { cwd: projectRoot, env: withoutRepoEnv(), stdio: 'ignore' })
  git(['init', '-b', 'main'])
  writeFileSync(join(projectRoot, 'README.md'), 'A room fixture.\n')
  git(['add', 'README.md'])
  git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Initial file'])
}

const MCP_URL = 'http://127.0.0.1:1/mcp'
const MODEL_BASE = 'http://127.0.0.1:1/v1'
const DECIDE_URL = 'https://decision.example.invalid/decide'

function mcpAnswer(init) {
  if (init.method === 'DELETE') return new Response(null, { status: 204 })
  const { id, method } = JSON.parse(init.body)
  if (method === 'notifications/initialized') return new Response(null, { status: 202 })
  const results = {
    initialize: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'Fake MCP', version: '1' } },
    'tools/list': { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] },
    'tools/call': { content: [{ type: 'text', text: 'MCP reply' }] },
  }
  return Response.json({ jsonrpc: '2.0', id, result: results[method] })
}

it('requires owner credentials on every migrated route before side effects', async () => {
  const base = makeTempDir('mr-owner-routes-')
  const projectRoot = join(base, 'project')
  const runsDir = join(base, 'runs')
  const other = join(base, 'other')
  const musicFolder = join(base, 'music')
  const lanesFile = join(base, 'lanes.json')
  const log = 'opencode-20260101-100000-001.log'
  const endpoint = { name: 'Remote', provider: 'Custom', baseUrl: MODEL_BASE, keyName: '', models: [] }
  const modelFetch = vi.fn(() => Response.json({ data: [{ id: 'alpha' }] }))
  const mcpSpawn = vi.fn(() => { throw new Error('Test MCP launch.') })
  const musicOpenFolder = vi.fn(() => true)
  const onOpenProject = vi.fn()
  const assistantRunner = vi.fn(async () => 'Assistant reply')
  const runner = new EventEmitter()
  const runnerCommand = { file: 'test-owner-lane', args: [] }
  const realSpawn = (await vi.importActual('node:child_process')).spawn
  let laneTicket
  let started

  try {
    mkdirSync(projectRoot)
    mkdirSync(runsDir)
    mkdirSync(other)
    initProject(projectRoot)
    writeFileSync(lanesFile, JSON.stringify(LANES))
    writeFileSync(join(runsDir, 'projects.json'), JSON.stringify({ recent: [{ path: other, openedAt: new Date().toISOString() }] }))
    writeFileSync(join(runsDir, log), 'An old test log.')
    const old = new Date('2026-01-01T00:00:00Z')
    utimesSync(join(runsDir, log), old, old)
    saveEndpoints(runsDir, [endpoint])
    writeMcpServers(runsDir, [{ name: 'Local', transport: 'stdio', command: 'test-owner-mcp', enabled: true }])

    vi.mocked(spawn).mockImplementation((file, args, options) => {
      if (file === runnerCommand.file) {
        laneTicket = options.env.MACHINEROOM_LANE_TICKET
        return runner
      }
      if (file === 'test-owner-mcp') return mcpSpawn()
      return realSpawn(file, args, options)
    })

    const fetchLocal = globalThis.fetch
    vi.stubGlobal('fetch', async (input, init) => {
      const address = new URL(input)
      if ([MODEL_BASE + '/models', 'https://openrouter.ai/api/v1/models'].includes(address.href)) return modelFetch()
      if (address.href === MCP_URL) return mcpAnswer(init)
      if (address.href === DECIDE_URL) {
        return Response.json({ answers: { safe: { type: 'noul', noul: 1 } } })
      }
      if (address.hostname === '127.0.0.1') return fetchLocal(input, init)
      throw new Error('Unexpected upstream address.')
    })

    started = await startLaneBridge({
      projectRoot,
      runsDir,
      lanes: LANES,
      bridge: {
        ...ownerPairing,
        lanesFile,
        runsFolder: runsDir,
        runnerCommand,
        musicFolder,
        musicOpenFolder,
        onOpenProject,
        assistantRunner,
        decideUrl: DECIDE_URL,
        env: { OPENROUTER_API_KEY: ['test', 'decision', 'input'].join('-') },
      },
    })
    const { url, bridge } = started
    const ownerHeaders = await pairOwner(url)
    async function request(method, path, body, headers = {}) {
      const response = await fetch(url + path, {
        method,
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify({ confirmed: true, ...body }) : undefined,
      })
      return { status: response.status, body: response.status === 204 ? null : await response.json() }
    }

    const dispatch = await request('POST', '/api/control/runs', { lane: 'opencode', task: 'Test the room.' }, { origin: url })
    expect(dispatch.status, 'issue the lane ticket').toBe(202)
    expect(Boolean(laneTicket), 'lane ticket issued').toBe(true)
    const orchestratorToken = bridge.orchestrators().token('orchestrator')
    expect(Boolean(orchestratorToken), 'orchestrator token issued').toBe(true)

    const routes = [
      ['POST', '/api/endpoints', endpoint],
      ['GET', '/api/endpoints/Remote/models'],
      ['POST', '/api/endpoints/Remote/delete', {}],
      ['POST', '/api/endpoints/quick', { provider: 'OpenRouter', key: ['test', 'quick', 'input'].join('-') }],
      ['PUT', '/api/model-pins', { pins: ['alpha'] }],
      ['POST', '/api/search-provider', { provider: 'duckduckgo' }],
      ['GET', '/api/harnesses/claude/models'],
      ['POST', '/api/agent-depth', { limit: 2 }],
      ['POST', '/api/teams', { name: 'Team' }],
      ['POST', '/api/teams/Team/apply', {}],
      ['POST', '/api/teams/copy', { path: projectRoot }],
      ['POST', '/api/teams/Team/delete', {}],
      ['POST', '/api/projects/open', { path: other }],
      ['POST', '/api/projects/forget', { path: other }],
      ['POST', '/api/control/project-settings', { checkCommand: 'npm run check' }],
      ['POST', '/api/git/branch', { name: 'feature', from: 'main' }],
      ['POST', '/api/git/switch', { branch: 'feature' }],
      ['GET', '/api/file?path=README.md'],
      ['POST', '/api/storage/archive', { days: 30, files: [log] }],
      ['POST', '/api/music/open', {}, 204],
      ['POST', '/api/assistant', { prompt: 'Tell me about the room.' }],
      ['POST', '/api/decide', { state: 'Test', questions: { safe: { type: 'noul', question: 'Is it ready?' } } }],
      ['GET', '/api/mcp/servers'],
      ['POST', '/api/mcp/servers/Local/delete', {}],
      ['POST', '/api/mcp/servers', { name: 'Web', transport: 'http', url: MCP_URL, enabled: true }],
      ['GET', '/api/mcp/tools'],
      ['POST', '/api/mcp/call', { server: 'Web', tool: 'echo' }],
    ]
    const refusals = [
      ['no credential', {}],
      ['wrong credential', { [OWNER_HEADER]: randomBytes(32).toString('base64url') }],
      ['orchestrator credential', { 'X-MachineRoom-Orchestrator': orchestratorToken }],
      ['lane credential', { 'X-MachineRoom-Lane': laneTicket }],
    ]
    for (const [method, path, body] of routes) {
      for (const [caller, headers] of refusals) {
        const answer = await request(method, path, body, { origin: url, ...headers })
        expect(answer, method + ' ' + path + ' with ' + caller).toEqual({ status: 401, body: ownerRefusal })
      }
    }

    expect(modelFetch).not.toHaveBeenCalled()
    expect(mcpSpawn).not.toHaveBeenCalled()
    expect(assistantRunner).not.toHaveBeenCalled()
    expect(musicOpenFolder).not.toHaveBeenCalled()
    expect(onOpenProject).not.toHaveBeenCalled()
    expect(readModelPins(runsDir)).toEqual([])
    expect(existsSync(join(runsDir, log))).toBe(true)

    runner.emit('close', 0)
    for (const [method, path, body, status = 200] of routes) {
      const answer = await request(method, path, body, ownerHeaders)
      expect(answer.status, [method, path, answer.body?.error].filter(Boolean).join(' ')).toBe(status)
      if (path === '/api/mcp/call') expect(answer.body).toMatchObject({ ok: true })
    }
    expect(modelFetch).toHaveBeenCalledTimes(2)
    expect(readModelPins(runsDir)).toEqual(['alpha'])
    expect(existsSync(join(runsDir, log))).toBe(false)
  } finally {
    runner.emit('close', 0)
    try {
      await started?.stop()
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      removeTempDir(base)
    }
  }
}, 30000)
