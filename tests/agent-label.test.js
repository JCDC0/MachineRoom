import { describe, expect, it } from 'vitest'
import { agentModelText, agentTitle, doingText, modelLabel, nameLabel } from '../src/engine/agents.js'
import { roomAgent } from '../src/engine/room.js'
import { addAgents, apply, createState } from '../src/model/state.js'

describe('agent name label', () => {
  it('answers a short name in capitals', () => {
    expect(nameLabel('Hermes')).toBe('HERMES')
  })

  it('keeps a name of exactly 32 characters', () => {
    const name = 'abcdefghijklmnopqrstuvwxyz012345'
    expect(name).toHaveLength(32)
    expect(nameLabel(name)).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ012345')
  })

  it('cuts a long name to 32 characters with a tilde last', () => {
    const name = 'Claude Code '.repeat(5)
    expect(name).toHaveLength(60)
    const label = nameLabel(name)
    expect(label).toBe('CLAUDE CODE CLAUDE CODE CLAUDE ~')
    expect(label).toHaveLength(32)
  })

  it('answers empty text for a name that is not text', () => {
    expect(nameLabel(null)).toBe('')
  })
})

describe('doingText', () => {
  it('says what an agent is doing, or its state', () => {
    expect(doingText({ status: 'working', label: 'Read src/App.jsx' })).toBe('read src/app.jsx')
    expect(doingText({ status: 'working', label: 'x'.repeat(60) })).toBe(`${'x'.repeat(39)}~`)
    expect(doingText({ status: 'idle' })).toBe('idle')
    expect(doingText({ status: 'done', label: 'done' })).toBe('finished')
    expect(doingText({ status: 'error' })).toBe('failed')
    expect(doingText({})).toBe('')
    expect(doingText(null)).toBe('')
  })

  it('says queued for a queued entry with an old label', () => {
    expect(doingText({ status: 'queued', label: 'done', calls: new Map() })).toBe('queued')
    expect(doingText({ status: 'queued', label: 'Edit src/a.js' })).toBe('queued')
  })

  it('says thinking for a working entry with no open call', () => {
    expect(doingText({ status: 'working', label: 'edit src/a.js', openCalls: new Map(), calls: new Map([['c1', []]]) })).toBe('thinking')
    expect(doingText({ status: 'working', label: 'edit src/a.js', openCalls: new Set(), calls: new Map([['c1', []]]) })).toBe('thinking')
    expect(doingText({ status: 'working', label: 'edit src/a.js', openCalls: 0 })).toBe('thinking')
    expect(doingText({ status: 'working', label: 'edit src/a.js', calls: new Map() })).toBe('thinking')
    expect(doingText({ status: 'working', calls: new Map() })).toBe('thinking')
  })

  it('shows the label for a working entry with an open call', () => {
    const calls = new Map([['c1', []]])
    expect(doingText({ status: 'working', label: 'Edit src/a.js', openCalls: new Map([['c1', { tool: 'edit', label: 'Edit src/a.js', touches: [] }]]), calls })).toBe('edit src/a.js')
    expect(doingText({ status: 'working', label: '', openCalls: new Map([['c1', { tool: 'shell', label: 'npm run dev', touches: [] }]]), calls })).toBe('npm run dev')
    expect(doingText({ status: 'working', label: 'Edit src/a.js', openCalls: new Set(['c1']), calls })).toBe('edit src/a.js')
    expect(doingText({ status: 'working', label: 'Edit src/a.js', calls })).toBe('edit src/a.js')
  })

  it('shows the label for a working entry with no calls at all', () => {
    expect(doingText({ status: 'working', label: 'Edit src/a.js' })).toBe('edit src/a.js')
  })
})

describe('modelLabel', () => {
  it('names the model in capitals with its effort, and never twice', () => {
    expect(modelLabel({ model: 'gpt-6.2-sol', effort: 'high' })).toBe('GPT-6.2-SOL · HIGH')
    expect(modelLabel({ model: 'gpt-6.1-terra', effort: 'high' })).toBe('GPT-6.1-TERRA · HIGH')
    expect(modelLabel({ model: 'gemini-4-hydrogen-xhigh' })).toBe('GEMINI-4-HYDROGEN-XHIGH')
    expect(modelLabel({ model: 'gemini-4-neon-high', effort: 'high' })).toBe('GEMINI-4-NEON-HIGH')
    expect(modelLabel({ model: 'gemini-4-neon-xhigh', effort: 'high' })).toBe('GEMINI-4-NEON-XHIGH · HIGH')
  })

  it('drops the provider path and keeps an effort without a model', () => {
    expect(modelLabel({ model: 'OpenRouter/deepseek/deepseek-v4.1-flash-1017', effort: 'xhigh' })).toBe('DEEPSEEK-V4.1-FLASH-1017 · XHIGH')
    expect(modelLabel({ effort: 'high' })).toBe('HIGH')
  })

  it('answers empty text with no model, and cuts a long one to 40 characters', () => {
    expect(modelLabel(null)).toBe('')
    expect(modelLabel({ model: 42 })).toBe('')
    const label = modelLabel({ model: 'm'.repeat(60) })
    expect(label).toHaveLength(40)
    expect(label.endsWith('~')).toBe(true)
  })
})

describe('agentModelText', () => {
  it('uses a report until the roster model changes, then accepts a later report', () => {
    const roster = { key: 'claude-session', name: 'Claude Code session', model: 'old', effort: 'low' }
    const state = createState({ files: [], dirs: [], created: [] }, [roster])
    const entry = state.agents.get(roster.key)
    apply(state, { type: 'agent.model', agent: roster.key, model: 'reported', time: 1 })
    expect(agentModelText(roster, entry)).toBe('REPORTED · LOW')
    const next = { ...roster, model: 'new' }
    addAgents(state, [next])
    expect(agentModelText(next, entry)).toBe('NEW · LOW')
    apply(state, { type: 'agent.model', agent: roster.key, model: 'later', time: 2 })
    expect(agentModelText(next, entry)).toBe('LATER · LOW')
    addAgents(state, [roster])
    expect(agentModelText(roster, entry)).toBe('OLD · LOW')
    expect(agentModelText({ model: 'gpt-6.2-sol', effort: 'high' }, null)).toBe('GPT-6.2-SOL · HIGH')
  })

  it('keeps the report when a roster update omits the model, and clears on an explicit empty model', () => {
    const descriptor = { key: 'codex', name: 'Codex', parser: 'codex', model: 'configured' }
    const state = createState({ files: [], dirs: [], created: [] }, [descriptor])
    const entry = state.agents.get(descriptor.key)
    apply(state, { type: 'agent.model', agent: descriptor.key, model: 'reported', time: 1 })
    const shown = roomAgent(descriptor)
    const omitted = { key: 'codex', name: 'Codex', parser: 'codex' }
    addAgents(state, [omitted])
    expect(agentModelText(roomAgent(omitted, shown), entry)).toBe('REPORTED')
    for (const model of [null, '']) {
      const cleared = { ...omitted, model }
      addAgents(state, [cleared])
      expect(roomAgent(cleared, shown).model).toBe(model)
      expect(agentModelText(roomAgent(cleared, shown), entry)).toBe('')
    }
  })
})

describe('agentTitle', () => {
  it('puts the harness before a lane label and keeps the lane number', () => {
    expect(agentTitle({ key: 'agy-4', name: 'agy-4', harness: 'agy' }, 'Hydrogen')).toBe('Antigravity Hydrogen 4')
  })

  it('keeps a session name that already names its harness', () => {
    expect(agentTitle({ key: 'claude-session', name: 'Claude Code session', shape: 'claude' })).toBe('Claude Code session')
    expect(agentTitle({ key: 'antigravity-session', name: 'Antigravity session', shape: 'agy' })).toBe('Antigravity session')
  })

  it('names a bare harness key by its harness', () => {
    expect(agentTitle({ key: 'agy', name: 'agy', harness: 'agy' })).toBe('Antigravity')
    expect(agentTitle({ key: 'native3', name: 'Native 3', harness: 'machineroom' })).toBe('Native 3')
  })

  it('leaves a name with its harness and number alone', () => {
    expect(agentTitle({ key: 'codex2', name: 'Codex 2', harness: 'codex' })).toBe('Codex 2')
  })

  it('keeps the lane number when the label holds another number', () => {
    expect(agentTitle({ key: 'codex2', name: 'codex2', harness: 'codex' }, 'Neon 7')).toBe('Codex Neon 7 2')
    expect(agentTitle({ key: 'codex2', name: 'codex2', harness: 'codex' }, 'GPT-6.2')).toBe('Codex GPT-6.2 2')
    expect(agentTitle({ key: 'codex2', name: 'codex2', harness: 'codex' }, '2.5')).toBe('Codex 2.5 2')
    expect(agentTitle({ key: 'codex12', name: 'codex12', harness: 'codex' }, 'Codex 2')).toBe('Codex 2 12')
  })

  it('falls back to the key with no harness', () => {
    expect(agentTitle({ key: 'mystery' })).toBe('mystery')
  })
})
