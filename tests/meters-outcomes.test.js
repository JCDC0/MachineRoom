import { act, createElement } from 'react'
import { describe, expect, it } from 'vitest'
import {
  formatOutcomes,
  outcomeCost,
  outcomeFixes,
  outcomePercent,
  outcomeRepairs,
  outcomeWait,
} from '../src/briefs/run.js'
import { createMockClient } from '../src/control/mock.js'
import { outcomeRowText } from '../src/ui/panels/format.js'
import MetersPanel, { OUTCOMES_UNAVAILABLE } from '../src/ui/panels/MetersPanel.jsx'
import { settle, withDom } from './helpers/uiDom.js'

const COSTS = {
  summary: { spendCents: 405, budgetCents: 0, utilizationPercent: null },
  byAgent: [
    { agentId: 'agent-claude', agentName: 'Claude Code', costCents: 218, inputTokens: 310000, outputTokens: 26000 },
  ],
  quota: [],
}

function wrapMockClient(overrides = {}) {
  const base = createMockClient({ latencyMs: 0 })
  const listeners = new Set()
  let costsCalls = 0
  let outcomesCalls = 0
  const client = {
    ...base,
    costs: async () => {
      costsCalls += 1
      return overrides.costs ? overrides.costs() : base.costs()
    },
    outcomes: async () => {
      outcomesCalls += 1
      return overrides.outcomes ? overrides.outcomes() : base.outcomes()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      const unsubscribe = base.subscribe(listener)
      return () => {
        listeners.delete(listener)
        unsubscribe()
      }
    },
  }
  return {
    client,
    emit(event) {
      for (const listener of [...listeners]) listener(event)
    },
    counts: () => ({ costs: costsCalls, outcomes: outcomesCalls }),
  }
}

async function mountPanel(root, client, props = {}) {
  await act(async () => {
    root.render(createElement(MetersPanel, { client, ...props }))
  })
  await settle(20)
}

describe('outcomeRowText', () => {
  it('formats a row with rates, M of D, fixes, repairs, wait and cost', () => {
    const row = {
      lane: 'opencode',
      model: 'mimo-pro',
      runs: 4,
      merged: 3,
      rejected: 1,
      pending: 0,
      ungraded: 0,
      mergeRate: 0.75,
      averageFixes: 1.5,
      repairRuns: 2,
      reviewWaitMinutes: 12.3,
      costPerMerge: 0.42,
    }
    expect(outcomeRowText(row)).toEqual({
      lane: 'opencode',
      model: 'mimo-pro',
      cost: outcomeCost(0.42),
      summary: `4 runs, 3 of 4 merged (${outcomePercent(0.75)})`,
      details: `fixes ${outcomeFixes(1.5)}, repair runs ${outcomeRepairs(2)}, review wait ${outcomeWait(12.3)}`,
    })
  })

  it('reports not reported when cost is missing and formats a zero cost', () => {
    expect(outcomeRowText({ lane: 'agy', model: 'flash', runs: 1, merged: 0, rejected: 1, mergeRate: 0, costPerMerge: null }).cost).toBe('not reported')
    expect(outcomeRowText({ lane: 'agy', model: 'flash', runs: 1, merged: 1, rejected: 0, mergeRate: 1, costPerMerge: NaN }).cost).toBe('not reported')
    expect(outcomeRowText({ lane: 'agy', model: 'flash', runs: 1, merged: 1, rejected: 0, mergeRate: 1, costPerMerge: 0 }).cost).toBe('$0.00 a merge')
  })

  it('formats a pending only row without a rate or false numbers', () => {
    const row = {
      lane: 'hermes',
      model: 'deepseek',
      runs: 1,
      merged: 0,
      rejected: 0,
      pending: 1,
      ungraded: 0,
      mergeRate: 0.5,
      averageFixes: null,
      repairRuns: 0,
      reviewWaitMinutes: null,
      costPerMerge: null,
    }
    expect(outcomeRowText(row)).toEqual({
      lane: 'hermes',
      model: 'deepseek',
      cost: 'not reported',
      summary: '1 run, 0 of 0 merged (-), 1 pending',
      details: 'fixes -, repair runs 0, review wait ?',
    })
  })

  it('notes ungraded merges and handles empty or hostile rows', () => {
    expect(outcomeRowText({
      lane: 'claude',
      model: 'sonnet',
      runs: 2,
      merged: 1,
      rejected: 1,
      ungraded: 1,
      mergeRate: 0.5,
      averageFixes: null,
      repairRuns: 1,
      reviewWaitMinutes: 4,
      costPerMerge: null,
    })).toEqual({
      lane: 'claude',
      model: 'sonnet',
      cost: 'not reported',
      summary: '2 runs, 1 of 2 merged (50%), 1 not graded',
      details: 'fixes -, repair runs 1, review wait 4 min',
    })
    expect(outcomeRowText(null)).toEqual({
      lane: 'Lane',
      model: 'model unknown',
      cost: 'not reported',
      summary: '0 runs, 0 of 0 merged (-)',
      details: 'fixes -, repair runs ?, review wait ?',
    })
    expect(formatOutcomes([
      {
        lane: 'opencode',
        model: 'mimo-pro',
        runs: 2,
        merged: 1,
        ungraded: 0,
        rejected: 0,
        pending: 1,
        mergeRate: 1,
        averageFixes: 2,
        costPerMerge: 0.42,
        repairRuns: 0,
        reviewWaitMinutes: null,
      },
    ])).toEqual([
      'opencode  mimo-pro  runs 2, merged 1 (0 not graded), rejected 0, pending 1, merge rate 100%, fixes 2, $0.42 a merge, repair runs 0, review wait ?',
    ])
  })
})

describe('MetersPanel Lane results', () => {
  it('renders rows from the mock client after Lane spend', async () => {
    const wrapped = wrapMockClient({ costs: async () => COSTS })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, wrapped.client, { initialCosts: COSTS })
      const text = container.textContent
      expect(text).toContain('Lane results')
      expect(text.indexOf('Lane results')).toBeGreaterThan(text.indexOf('Lane spend'))
      expect(text).toContain('opencode · opencode-go/mimo-v2.6-pro')
      expect(text).toContain('2 runs, 1 of 1 merged (100%), 1 pending')
      expect(text).toContain('$0.42 a merge')
      expect(text).toContain('hermes · deepseek/deepseek-v4.1-flash-1017')
      expect(text).toContain('$0.18 a merge')
      expect(text).toContain('agy · Gemini 3.8 Flash (High)')
      expect(text).toContain('1 run, 0 of 1 merged (0%)')
      expect(text).toContain('not reported')
      expect(wrapped.counts().outcomes).toBe(1)
    })
  })

  it('reloads on a runs notice and not on a costs notice', async () => {
    const wrapped = wrapMockClient({ costs: async () => COSTS })
    await withDom(async ({ root }) => {
      await mountPanel(root, wrapped.client, { initialCosts: COSTS })
      expect(wrapped.counts()).toEqual({ costs: 1, outcomes: 1 })

      await act(async () => {
        wrapped.emit({ topic: 'costs' })
      })
      await settle(160)
      expect(wrapped.counts()).toEqual({ costs: 2, outcomes: 1 })

      await act(async () => {
        wrapped.emit({ topic: 'runs' })
      })
      await settle(160)
      expect(wrapped.counts()).toEqual({ costs: 2, outcomes: 2 })
    })
  })

  it('shows No runs yet. when the outcomes list is empty', async () => {
    const wrapped = wrapMockClient({ costs: async () => COSTS, outcomes: async () => [] })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, wrapped.client, { initialCosts: COSTS })
      const section = container.querySelector('section[aria-label="Lane results"]')
      expect(section.textContent).toContain('No runs yet.')
    })
  })

  it('keeps the cost sections when outcomes fails, returns 404 or is missing', async () => {
    const missing = { costs: async () => COSTS, subscribe: () => () => {} }
    await withDom(async ({ container, root }) => {
      await mountPanel(root, missing, { initialCosts: COSTS })
      expect(container.textContent).toContain('Spent this month')
      expect(container.textContent).toContain('$4.05')
      expect(container.textContent).toContain('Claude Code')
      expect(container.textContent).toContain(OUTCOMES_UNAVAILABLE)
    })

    const notFound = wrapMockClient({
      costs: async () => COSTS,
      outcomes: async () => {
        throw Object.assign(new Error('Not found.'), { status: 404 })
      },
    })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, notFound.client, { initialCosts: COSTS })
      expect(container.textContent).toContain('Spent this month')
      expect(container.textContent).toContain('$4.05')
      expect(container.textContent).toContain('Claude Code')
      expect(container.textContent).toContain(OUTCOMES_UNAVAILABLE)
    })

    const failed = wrapMockClient({
      costs: async () => COSTS,
      outcomes: async () => {
        throw new Error('Could not read outcomes.')
      },
    })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, failed.client, { initialCosts: COSTS })
      expect(container.textContent).toContain('Spent this month')
      expect(container.textContent).toContain('$4.05')
      expect(container.textContent).toContain('Claude Code')
      expect(container.textContent).toContain('Could not read outcomes.')
    })
  })
})
