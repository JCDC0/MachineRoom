import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createLivePlayer } from '../src/live/livePlayer.js'
import { toAgents } from '../src/live/source.js'
import { createPlayer } from '../src/model/player.js'
import AgentDock from '../src/ui/AgentDock.jsx'
import Hud from '../src/ui/Hud.jsx'
import { DOCK_LOG_LIMIT, agentContext } from '../src/ui/agentContext.js'

const lane = {
  id: 'agent-opencode',
  key: 'opencode',
  name: 'OpenCode',
  adapterType: 'opencode_local',
  harness: 'opencode',
  model: 'opencode-go/deepseek-v4.1-flash',
  status: 'idle',
}

const orchestrator = {
  id: 'agent-orchestrator',
  key: 'orchestrator',
  name: 'Orchestrator',
  adapterType: 'claude_local',
  harness: 'claude',
  model: 'opus',
  status: 'idle',
}

function board(rows) {
  return {
    summary: { spendCents: 1234, budgetCents: 0, percent: null, over: false },
    rows,
    quota: [],
  }
}

const costRow = {
  key: 'opencode',
  agentId: 'agent-opencode',
  name: 'OpenCode',
  costCents: 1234,
  inputTokens: 1200,
  outputTokens: 300,
  reported: true,
  share: 1,
}

const mainRow = {
  id: 'orchestrator',
  name: 'Orchestrator',
  harness: 'claude',
  model: 'opus',
  state: 'idle',
  contextTokens: null,
  contextWindow: 200000,
  autocompact: true,
  lanes: ['claude'],
  scope: [],
  restricted: false,
  setBy: 'owner',
}

const subRow = {
  id: 'ui',
  name: 'UI',
  harness: 'opencode',
  model: 'opencode-go/deepseek-v4.1-flash',
  state: 'idle',
  contextTokens: null,
  contextWindow: 200000,
  autocompact: true,
  lanes: ['opencode', 'opencode3'],
  scope: ['src/ui/**', 'src/styles.css'],
  restricted: true,
  setBy: 'owner',
}

const subAgent = {
  id: 'agent-sub-ui',
  key: 'sub-ui',
  name: 'UI',
  harness: 'opencode',
  model: 'opencode-go/deepseek-v4.1-flash',
  status: 'idle',
}

const freeLane = {
  id: 'agent-claude',
  key: 'claude',
  name: 'Claude',
  harness: 'claude',
  model: 'opus',
  status: 'idle',
}


describe('agentContext', () => {
  it('formats large and unknown token counts', () => {
    const result = agentContext({ agent: lane, costs: board([{ ...costRow, inputTokens: 30206300, outputTokens: null }]) })
    expect(result.tokens).toBe('30.2M in / ? out')
  })

  it('an idle lane', () => {
    const result = agentContext({
      agent: lane,
      lanes: [lane, orchestrator],
      costs: board([costRow]),
      liveRuns: [],
      tasks: [],
      log: [],
    })

    expect(result.isOrchestrator).toBe(false)
    expect(result.key).toBe('opencode')
    expect(result.name).toBe('OpenCode')
    expect(result.harness).toBe('opencode')
    expect(result.model).toBe('opencode-go/deepseek-v4.1-flash')
    expect(result.status).toBe('idle')
    expect(result.task).toBe('none')
    expect(result.command).toBe('none')
    expect(result.cost).toBe('$12.34')
    expect(result.tokens).toBe('1.2k in / 300 out')
    expect(result.context).toBeNull()
    expect(result.log).toEqual([])
  })

  it('a lane keeps its identity, harness and model through the room state', () => {
    const tree = { root: 'room', files: [], dirs: [], created: [] }
    const source = toAgents([lane])
    const players = [
      createPlayer({ tree, agents: source, activities: [], onReset: () => {} }),
      createLivePlayer({ tree, agents: source }),
    ]

    for (const player of players) {
      const snapshot = player.snapshot()
      const [row] = snapshot.agents
      const result = agentContext({ agent: row, lanes: snapshot.agents })

      expect(row.id).toBe('agent-opencode')
      expect(row.harness).toBe('opencode')
      expect(row.model).toBe('opencode-go/deepseek-v4.1-flash')
      expect(result.harness).toBe('opencode')
      expect(result.model).toBe('opencode-go/deepseek-v4.1-flash')

      const html = renderToString(
        createElement(Hud, {
          mode: 'replay',
          snapshot,
          speeds: [1, 2, 4],
          focused: 'opencode',
          costs: board([]),
          liveRuns: [],
          tasks: [],
          log: [],
        })
      )
      expect(html).toContain('opencode-go/deepseek-v4.1-flash')
    }
  })

  it('a working lane with a task', () => {
    const task = { id: 'opencode-I2-20261024-120000', identifier: 'I2' }
    const result = agentContext({
      agent: lane,
      lanes: [lane, orchestrator],
      costs: board([costRow]),
      liveRuns: [
        { runId: 'run-I2', agentId: 'agent-opencode', agentName: 'OpenCode', status: 'running', issueId: task.id },
      ],
      tasks: [task],
      log: [
        { agent: 'Orchestrator', text: 'started a turn', tone: 'dim' },
        { agent: 'OpenCode', text: 'read src/ui/Hud.jsx', tone: 'normal' },
        { agent: 'opencode', text: 'npm test', tone: 'normal' },
      ],
    })

    expect(result.status).toBe('working')
    expect(result.task).toBe('I2')
    expect(result.command).toBe('npm test')
    expect(result.log.map((line) => line.text)).toEqual(['read src/ui/Hud.jsx', 'npm test'])
  })

  it('a room lane without an id takes its task from its run', () => {
    const roomLane = { key: 'opencode', name: 'OpenCode', status: 'working', runs: 1 }
    const result = agentContext({
      agent: roomLane,
      lanes: [roomLane],
      costs: board([costRow]),
      liveRuns: [
        {
          runId: 'run-JC-19',
          agentId: 'agent-opencode',
          agentName: 'OpenCode',
          status: 'running',
          issueId: 'issue-19',
        },
      ],
      tasks: [{ id: 'issue-19', identifier: 'JC-19' }],
      log: [],
    })

    expect(result.status).toBe('working')
    expect(result.cost).toBe('$12.34')
    expect(result.tokens).toBe('1.2k in / 300 out')
    expect(result.task).toBe('JC-19')
  })

  it('a lane with no cost row', () => {
    const result = agentContext({
      agent: lane,
      lanes: [lane],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
    })

    expect(result.cost).toBe('not reported')
    expect(result.tokens).toBe('not reported')
    expect(result.costCents).toBeNull()
    expect(result.inputTokens).toBeNull()
    expect(result.outputTokens).toBeNull()
  })

  it('picks the first working agent when none is selected', () => {
    const secondWorking = {
      id: 'agent-hermes',
      key: 'hermes',
      name: 'Hermes',
      harness: 'hermes',
      model: 'hermes-4',
      status: 'working',
    }
    const result = agentContext({
      agent: null,
      lanes: [freeLane, { ...lane, status: 'working' }, secondWorking, orchestrator],
      costs: board([costRow]),
      liveRuns: [],
      tasks: [],
      log: [],
    })

    expect(result.empty).toBe(false)
    expect(result.key).toBe('opencode')
    expect(result.status).toBe('working')
    expect(result.isOrchestrator).toBe(false)
    expect(result.cost).toBe('$12.34')
  })

  it('takes the working agent the dock is given', () => {
    const given = { ...freeLane, status: 'working' }
    const result = agentContext({
      agent: null,
      working: given,
      lanes: [{ ...lane, status: 'working' }, given],
      costs: board([costRow]),
      liveRuns: [],
      tasks: [],
      log: [],
    })

    expect(result.key).toBe('claude')
    expect(result.status).toBe('working')
    expect(result.isOrchestrator).toBe(false)
  })

  it('keeps the selected agent when it ends', () => {
    const ended = { ...lane, status: 'done' }
    const other = { ...freeLane, status: 'working' }
    const result = agentContext({
      agent: 'opencode',
      lanes: [ended, other, orchestrator],
      costs: board([costRow]),
      liveRuns: [],
      tasks: [],
      log: [],
    })

    expect(result.key).toBe('opencode')
    expect(result.status).toBe('finished')
    expect(result.name).toBe('OpenCode')
  })

  it('asks for a pick when no agent can be shown', () => {
    const result = agentContext({
      agent: null,
      lanes: [freeLane],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
    })

    expect(result.empty).toBe(true)
    expect(result.key).toBe('')
    expect(result.name).toBe('')
    expect(result.message).toBe('Pick an agent in the room or Agents tab to see what it is doing.')
  })

  it('the orchestrator with context data', () => {
    const withContext = {
      ...orchestrator,
      status: 'working',
      contextTokens: 120000,
      contextWindow: 200000,
    }
    const result = agentContext({
      agent: null,
      lanes: [lane, withContext],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
    })

    expect(result.isOrchestrator).toBe(true)
    expect(result.key).toBe('orchestrator')
    expect(result.name).toBe('Orchestrator')
    expect(result.harness).toBe('claude')
    expect(result.model).toBe('opus')
    expect(result.status).toBe('working')
    expect(result.context).toEqual({
      tokens: 120000,
      window: 200000,
      share: 0.6,
      percent: 60,
      label: '60%',
    })
  })

  it('the orchestrator without context data', () => {
    const result = agentContext({
      agent: null,
      lanes: [lane, orchestrator],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
    })

    expect(result.isOrchestrator).toBe(true)
    expect(result.context).toBeNull()
  })

  it('the orchestrator with context and autocompact from the chat route', () => {
    const result = agentContext({
      agent: null,
      lanes: [lane, orchestrator],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
      orchestrator: { id: 'orchestrator', contextTokens: 170000, contextWindow: 200000, autocompact: false },
    })

    expect(result.isOrchestrator).toBe(true)
    expect(result.context).toEqual({
      tokens: 170000,
      window: 200000,
      share: 0.85,
      percent: 85,
      label: '85%',
    })
    expect(result.autocompact).toBe(false)
  })

  it('the log cut to the dock limit', () => {
    const total = 20
    const log = []
    for (let index = 1; index <= total; index += 1) {
      log.push({ agent: 'OpenCode', text: `line ${index}`, tone: 'normal' })
    }
    log.splice(10, 0, { agent: 'Orchestrator', text: 'other agent', tone: 'normal' })

    const result = agentContext({
      agent: lane,
      lanes: [lane],
      costs: board([costRow]),
      liveRuns: [],
      tasks: [],
      log,
    })

    expect(result.log).toHaveLength(DOCK_LOG_LIMIT)
    expect(result.log[0].text).toBe(`line ${total - DOCK_LOG_LIMIT + 1}`)
    expect(result.log[DOCK_LOG_LIMIT - 1].text).toBe(`line ${total}`)
    expect(result.command).toBe(`line ${total}`)
  })

  it('reads the address from the agent console lines', () => {
    const result = agentContext({
      agent: lane,
      lanes: [lane],
      costs: board([costRow]),
      liveRuns: [],
      tasks: [],
      log: [
        { agent: 'OpenCode', text: 'vite v6 ready', tone: 'normal' },
        { agent: 'OpenCode', text: '  Local: localhost:5173', tone: 'normal' },
      ],
    })

    expect(result.address).toBe('localhost:5173')
    expect(result.addressUrl).toBe('http://localhost:5173')
  })

  it('leaves the dock address empty without an address in the newest lines', () => {
    const result = agentContext({
      agent: lane,
      lanes: [lane],
      costs: board([costRow]),
      liveRuns: [],
      tasks: [],
      log: [{ agent: 'OpenCode', text: 'Test Files  42 passed (42)', tone: 'normal' }],
    })

    expect(result.address).toBeNull()
    expect(result.addressUrl).toBeNull()
  })

  it('does not invent an address from a script link', () => {
    const result = agentContext({
      agent: lane,
      lanes: [lane],
      costs: board([costRow]),
      liveRuns: [],
      tasks: [],
      log: [{ agent: 'OpenCode', text: 'open javascript:alert(1)', tone: 'normal' }],
    })

    expect(result.addressUrl).toBeNull()
  })

  it('a sub orchestrator shows its lanes, scope, restriction and setter', () => {
    const result = agentContext({
      agent: subAgent,
      lanes: [lane, subAgent, orchestrator],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
      orchestrator: [mainRow, subRow],
    })

    expect(result.isOrchestrator).toBe(false)
    expect(result.key).toBe('sub-ui')
    expect(result.name).toBe('UI')
    expect(result.sector).toBeNull()
    expect(result.lanes).toBe('opencode, opencode3')
    expect(result.scope).toBe('src/ui/**\nsrc/styles.css')
    expect(result.restricted).toBe('yes')
    expect(result.setBy).toBe('owner')
  })

  it('a sub orchestrator with no lanes and an open scope', () => {
    const openRow = { ...subRow, lanes: [], scope: [], restricted: false, setBy: 'orchestrator' }
    const result = agentContext({
      agent: subAgent,
      lanes: [lane, subAgent],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
      orchestrator: openRow,
    })

    expect(result.lanes).toBe('none')
    expect(result.scope).toBe('whole project')
    expect(result.restricted).toBe('no')
    expect(result.setBy).toBe('orchestrator')
  })

  it('a lane in a sub orchestrator sector names the sub and its rules', () => {
    const result = agentContext({
      agent: lane,
      lanes: [lane, orchestrator],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
      orchestrator: [mainRow, subRow],
    })

    expect(result.sector).toBe('UI')
    expect(result.lanes).toBeNull()
    expect(result.scope).toBe('src/ui/**\nsrc/styles.css')
    expect(result.restricted).toBe('yes')
    expect(result.setBy).toBe('owner')
  })

  it('a lane in no sector shows no sector rows', () => {
    const result = agentContext({
      agent: freeLane,
      lanes: [freeLane, orchestrator],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
      orchestrator: [mainRow, subRow],
    })

    expect(result.sector).toBeNull()
    expect(result.lanes).toBeNull()
    expect(result.scope).toBeNull()
    expect(result.restricted).toBeNull()
    expect(result.setBy).toBeNull()
  })

  it('missing orchestrator data shows not reported and never throws', () => {
    const result = agentContext({
      agent: subAgent,
      lanes: [subAgent],
      costs: null,
      liveRuns: null,
      tasks: null,
      log: null,
      orchestrator: null,
    })

    expect(result.lanes).toBe('not reported')
    expect(result.scope).toBe('not reported')
    expect(result.restricted).toBe('not reported')
    expect(result.setBy).toBe('not reported')

    const partial = agentContext({
      agent: lane,
      lanes: [lane],
      orchestrator: [{ id: 'ui', name: 'UI', lanes: ['opencode'] }, null, 'bad'],
    })

    expect(partial.sector).toBe('UI')
    expect(partial.scope).toBe('not reported')
    expect(partial.restricted).toBe('not reported')
    expect(partial.setBy).toBe('not reported')
  })
})

describe('AgentDock', () => {
  it('draws the orchestrator rows with Open chat', () => {
    const withContext = { ...orchestrator, contextTokens: 120000, contextWindow: 200000 }
    const html = renderToString(
      createElement(AgentDock, {
        agent: null,
        lanes: [lane, withContext],
        costs: board([]),
        liveRuns: [],
        tasks: [],
        log: [],
      })
    )

    expect(html).toContain('Orchestrator')
    expect(html).toContain('Focus')
    expect(html).toContain('Log')
    expect(html).toContain('Open chat')
    expect(html).toContain('120k of 200k tokens')
  })

  it('shows formatted context tokens without null when the window is unknown', () => {
    const withUnknownWindow = { ...orchestrator, contextTokens: 12500, contextWindow: null }
    const ctx = agentContext({
      agent: null,
      lanes: [lane, withUnknownWindow],
      costs: board([]),
      liveRuns: [],
      tasks: [],
      log: [],
    })
    expect(ctx.context.label).toBe('12.5k tokens')

    const html = renderToString(
      createElement(AgentDock, {
        agent: null,
        lanes: [lane, withUnknownWindow],
        costs: board([]),
        liveRuns: [],
        tasks: [],
        log: [],
      })
    )
    expect(html).toContain('12.5k tokens')
    expect(html).not.toContain('null')
  })

  it('draws the Autocompact switch for the orchestrator', () => {
    const html = renderToString(
      createElement(AgentDock, {
        agent: null,
        lanes: [lane, orchestrator],
        costs: board([]),
        liveRuns: [],
        tasks: [],
        log: [],
        orchestrator: { id: 'orchestrator', contextTokens: 170000, contextWindow: 200000, autocompact: true },
      })
    )

    expect(html).toContain('Autocompact')
    expect(html).toContain('170k of 200k tokens')
    expect(html).toContain('role="switch"')
    expect(html).toContain('checked')
  })

  it('leaves Open chat off a lane', () => {
    const html = renderToString(
      createElement(AgentDock, {
        agent: lane,
        lanes: [lane, orchestrator],
        costs: board([costRow]),
        liveRuns: [],
        tasks: [],
        log: [],
      })
    )

    expect(html).toContain('OpenCode')
    expect(html).toContain('Status')
    expect(html).toContain('$12.34')
    expect(html).toContain('Focus')
    expect(html).not.toContain('Open chat')
    expect(html).not.toContain('Autocompact')
  })

  it('draws the sub orchestrator rows in the brief order', () => {
    const html = renderToString(
      createElement(AgentDock, {
        agent: subAgent,
        lanes: [lane, subAgent, orchestrator],
        costs: board([]),
        liveRuns: [],
        tasks: [],
        log: [],
        orchestrator: [mainRow, subRow],
      })
    )

    const order = ['Status', 'Lanes', 'Scope', 'Restricted', 'Set by', 'Key', 'Harness', 'Model']
    const places = order.map((label) => html.indexOf(label))
    expect(places.every((place) => place >= 0)).toBe(true)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(html).toContain('opencode, opencode3')
    expect(html).toContain('src/ui/**')
    expect(html).toContain('src/styles.css')
    expect(html).toContain('white-space:pre-line')
  })

  it('draws a lane sector row before the rest', () => {
    const html = renderToString(
      createElement(AgentDock, {
        agent: lane,
        lanes: [lane, orchestrator],
        costs: board([]),
        liveRuns: [],
        tasks: [],
        log: [],
        orchestrator: [mainRow, subRow],
      })
    )

    expect(html).toContain('Sector')
    expect(html).toContain('UI')
    expect(html).not.toContain('Lanes')
    expect(html.indexOf('Status')).toBeLessThan(html.indexOf('Sector'))
    expect(html.indexOf('Sector')).toBeLessThan(html.indexOf('Scope'))
    expect(html.indexOf('Scope')).toBeLessThan(html.indexOf('Restricted'))
    expect(html.indexOf('Restricted')).toBeLessThan(html.indexOf('Set by'))
    expect(html.indexOf('Set by')).toBeLessThan(html.indexOf('Key'))
  })

  it('draws only the pick line when there is no agent to show', () => {
    const html = renderToString(
      createElement(AgentDock, {
        agent: null,
        lanes: [freeLane],
        costs: board([]),
        liveRuns: [],
        tasks: [],
        log: [],
      })
    )

    expect(html).toContain('Pick an agent in the room or Agents tab to see what it is doing.')
    expect(html).not.toContain('Orchestrator')
    expect(html).not.toContain('not reported')
    expect(html).not.toContain('Focus')
    expect(html).not.toContain('No log lines.')
  })

  it('leaves out rows with nothing to say except Status', () => {
    const bare = { key: 'claude', name: 'Claude', status: 'idle' }
    const html = renderToString(
      createElement(AgentDock, {
        agent: bare,
        lanes: [bare],
        costs: board([]),
        liveRuns: [],
        tasks: [],
        log: [],
      })
    )

    expect(html).toContain('Status')
    expect(html).toContain('idle')
    expect(html).not.toContain('not reported')
    expect(html).not.toContain('>Harness<')
    expect(html).not.toContain('>Model<')
    expect(html).not.toContain('>Task<')
    expect(html).not.toContain('>Command<')
    expect(html).not.toContain('>Cost<')
    expect(html).not.toContain('>Tokens<')
  })

  it('draws Open address with the full address as its title', () => {
    const html = renderToString(
      createElement(AgentDock, {
        agent: lane,
        lanes: [lane],
        costs: board([costRow]),
        liveRuns: [],
        tasks: [],
        log: [{ agent: 'OpenCode', text: 'Local: localhost:5173', tone: 'normal' }],
      })
    )

    expect(html).toContain('title="localhost:5173"')
    expect(html).toContain('>Open address</button>')
  })

  it('leaves Open address off when the console has no address', () => {
    const html = renderToString(
      createElement(AgentDock, {
        agent: lane,
        lanes: [lane],
        costs: board([costRow]),
        liveRuns: [],
        tasks: [],
        log: [{ agent: 'OpenCode', text: 'npm test', tone: 'normal' }],
      })
    )

    expect(html).not.toContain('Open address')
  })
})

describe('Hud dock', () => {
  it('gives the selected lane its cost, tokens and task', () => {
    const roomLane = { key: 'opencode', name: 'OpenCode', status: 'working', runs: 1 }
    const html = renderToString(
      createElement(Hud, {
        mode: 'replay',
        snapshot: {
          position: 0,
          duration: 60,
          playing: false,
          speed: 1,
          agents: [roomLane],
          log: [],
        },
        speeds: [1, 2, 4],
        focused: 'opencode',
        costs: board([costRow]),
        liveRuns: [
          {
            runId: 'run-JC-19',
            agentId: 'agent-opencode',
            agentName: 'OpenCode',
            status: 'running',
            issueId: 'issue-19',
          },
        ],
        tasks: [{ id: 'issue-19', identifier: 'JC-19' }],
        log: [],
      })
    )

    expect(html).toContain('$12.34')
    expect(html).toContain('1.2k in / 300 out')
    expect(html).toContain('JC-19')
  })

  it('shows the working lane when nothing is focused', () => {
    const roomLane = { key: 'claude', name: 'Claude', status: 'working', runs: 1 }
    const html = renderToString(
      createElement(Hud, {
        mode: 'replay',
        snapshot: {
          position: 0,
          duration: 60,
          playing: false,
          speed: 1,
          agents: [roomLane],
          log: [],
        },
        speeds: [1, 2, 4],
        focused: null,
        costs: board([
          {
            key: 'claude',
            agentId: 'agent-claude',
            name: 'Claude',
            costCents: 4242,
            inputTokens: 10,
            outputTokens: 5,
            reported: true,
            share: 1,
          },
        ]),
        liveRuns: [],
        tasks: [],
        log: [],
      })
    )

    expect(html).toContain('$42.42')
    expect(html).not.toContain('Orchestrator')
    expect(html).not.toContain('Pick an agent in the room')
  })
})

it('shows the live lane context', () => {
  const result = agentContext({ agent: lane, lanes: [lane], liveRuns: [{ agentId: lane.id, status: 'running', contextTokens: 116800, contextWindow: 163840 }] })
  expect(result.context).toMatchObject({ tokens: 116800, window: 163840 })
})
