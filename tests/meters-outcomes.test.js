import { act, createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatOutcomes } from '../src/briefs/run.js'
import { createMockClient } from '../src/control/mock.js'
import { outcomeRowText } from '../src/ui/panels/format.js'
import MetersPanel, { OUTCOMES_UNAVAILABLE } from '../src/ui/panels/MetersPanel.jsx'
import { buttonWithText, click, withDom } from './helpers/uiDom.js'

const COSTS = {
  summary: { spendCents: 405, budgetCents: 0, utilizationPercent: null },
  byAgent: [
    { agentId: 'agent-claude', agentName: 'Claude Code', costCents: 218, inputTokens: 310000, outputTokens: 26000 },
  ],
  quota: [],
}

function costsWith(spendCents) {
  return {
    summary: { spendCents, budgetCents: 0, utilizationPercent: null },
    byAgent: [
      { agentId: 'agent-claude', agentName: 'Claude Code', costCents: spendCents, inputTokens: 1000, outputTokens: 500 },
    ],
    quota: [],
  }
}

function outcomeRow(lane, model) {
  return {
    lane,
    model,
    runs: 2,
    merged: 1,
    rejected: 1,
    pending: 0,
    ungraded: 0,
    mergeRate: 0.5,
    averageFixes: 1,
    repairRuns: 0,
    reviewWaitMinutes: 5,
    costPerMerge: 0.5,
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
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

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function mountPanel(root, client, props = {}) {
  await act(async () => {
    root.render(createElement(MetersPanel, { client, ...props }))
  })
  await flush(0)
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
      cost: '$0.42 a merge',
      summary: '4 runs, 3 of 4 merged (75%)',
      details: 'fixes 1.5, repair runs 2, review wait 12.3 min',
    })
  })

  it('reports no merge yet with zero merges, not reported when cost is missing and formats a zero cost', () => {
    expect(outcomeRowText({ lane: 'agy', model: 'flash', runs: 1, merged: 0, rejected: 1, mergeRate: 0, costPerMerge: null }).cost).toBe('no merge yet')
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
      cost: 'no merge yet',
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
      cost: 'no merge yet',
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
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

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
      expect(text).toContain('no merge yet')
      expect(wrapped.counts().outcomes).toBe(1)
    })
  })

  it('reloads on a runs notice and not on a costs notice or timer', async () => {
    const wrapped = wrapMockClient({ costs: async () => COSTS })
    await withDom(async ({ root }) => {
      await mountPanel(root, wrapped.client, { initialCosts: COSTS })
      expect(wrapped.counts()).toEqual({ costs: 1, outcomes: 1 })

      await act(async () => {
        wrapped.emit({ topic: 'costs' })
      })
      await flush(200)
      expect(wrapped.counts()).toEqual({ costs: 2, outcomes: 1 })

      await flush(60000)
      expect(wrapped.counts()).toEqual({ costs: 2, outcomes: 1 })

      await act(async () => {
        wrapped.emit({ topic: 'runs' })
      })
      await flush(200)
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

  it('clears outcomesLoading when a runs notice supersedes the initial outcomes read', async () => {
    const first = deferred()
    const second = deferred()
    const queue = [first, second]
    const wrapped = wrapMockClient({
      costs: async () => COSTS,
      outcomes: () => queue.shift().promise,
    })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, wrapped.client, { initialCosts: COSTS })
      const section = container.querySelector('section[aria-label="Lane results"]')
      expect(section.textContent).toContain('Loading lane results...')

      await act(async () => {
        wrapped.emit({ topic: 'runs' })
      })
      await flush(200)
      expect(wrapped.counts().outcomes).toBe(2)

      await act(async () => {
        second.resolve([outcomeRow('opencode', 'newer-model')])
      })
      await flush(0)
      expect(section.textContent).not.toContain('Loading lane results...')
      expect(section.textContent).toContain('opencode · newer-model')

      await act(async () => {
        first.resolve([outcomeRow('opencode', 'older-model')])
      })
      await flush(0)
      expect(section.textContent).toContain('opencode · newer-model')
      expect(section.textContent).not.toContain('older-model')
    })
  })

  it('clears outcomesLoading and shows the error when a superseding outcomes read fails', async () => {
    const first = deferred()
    const second = deferred()
    const queue = [first, second]
    const wrapped = wrapMockClient({
      costs: async () => COSTS,
      outcomes: () => queue.shift().promise,
    })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, wrapped.client, { initialCosts: COSTS })
      await act(async () => {
        wrapped.emit({ topic: 'runs' })
      })
      await flush(200)

      await act(async () => {
        second.reject(new Error('Superseding outcomes error.'))
      })
      await flush(0)
      const section = container.querySelector('section[aria-label="Lane results"]')
      expect(section.textContent).not.toContain('Loading lane results...')
      expect(section.textContent).toContain('Superseding outcomes error.')
      expect(section.textContent).not.toContain('No runs yet.')

      await act(async () => {
        first.resolve([outcomeRow('opencode', 'older-model')])
      })
      await flush(0)
      expect(section.textContent).toContain('Superseding outcomes error.')
      expect(section.textContent).not.toContain('older-model')
    })
  })

  it('keeps the newer costs answer when an older overlapping read finishes later', async () => {
    const first = deferred()
    const second = deferred()
    let call = 0
    const wrapped = wrapMockClient({
      costs: () => {
        call += 1
        if (call === 1) return Promise.resolve(costsWith(405))
        return call === 2 ? first.promise : second.promise
      },
    })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, wrapped.client, { initialCosts: costsWith(405) })

      await act(async () => {
        wrapped.emit({ topic: 'costs' })
      })
      await flush(200)
      expect(wrapped.counts().costs).toBe(2)

      await click(root, buttonWithText(container, 'Refresh'))
      expect(wrapped.counts().costs).toBe(3)

      await act(async () => {
        second.resolve(costsWith(1200))
      })
      await flush(0)
      expect(container.textContent).toContain('$12.00')

      await act(async () => {
        first.resolve(costsWith(1000))
      })
      await flush(0)
      expect(container.textContent).toContain('$12.00')
      expect(container.textContent).not.toContain('$10.00')
    })
  })

  it('ignores a stale client costs read after switching clients', async () => {
    const first = deferred()
    const second = deferred()
    const clientA = wrapMockClient({ costs: () => first.promise })
    const clientB = wrapMockClient({ costs: () => second.promise })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, clientA.client)
      await mountPanel(root, clientB.client)

      await act(async () => {
        second.resolve(costsWith(1200))
      })
      await flush(0)
      expect(container.textContent).toContain('$12.00')

      await act(async () => {
        first.resolve(costsWith(1000))
      })
      await flush(0)
      expect(container.textContent).toContain('$12.00')
      expect(container.textContent).not.toContain('$10.00')
    })
  })

  it('clears an older load error when a newer costs read succeeds', async () => {
    const first = deferred()
    const second = deferred()
    const queue = [first, second]
    const wrapped = wrapMockClient({ costs: () => queue.shift().promise })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, wrapped.client)

      await act(async () => {
        first.reject(new Error('Old cost failure.'))
      })
      await flush(0)
      expect(container.textContent).toContain('Old cost failure.')
      expect(buttonWithText(container, 'Retry')).not.toBeNull()

      await act(async () => {
        wrapped.emit({ topic: 'costs' })
      })
      await flush(200)

      await act(async () => {
        second.resolve(costsWith(1200))
      })
      await flush(0)
      expect(container.textContent).not.toContain('Old cost failure.')
      expect(container.textContent).toContain('$12.00')
    })
  })

  it('shows the load error when a superseding costs read fails before any cost data arrived', async () => {
    const first = deferred()
    const second = deferred()
    const queue = [first, second]
    const wrapped = wrapMockClient({ costs: () => queue.shift().promise })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, wrapped.client)
      expect(container.textContent).toContain('Loading cost data...')

      await act(async () => {
        wrapped.emit({ topic: 'costs' })
      })
      await flush(200)

      await act(async () => {
        second.reject(new Error('Newer cost failure.'))
      })
      await flush(0)
      expect(container.textContent).not.toContain('Loading cost data...')
      expect(container.textContent).toContain('Newer cost failure.')
      expect(container.textContent).not.toContain('No cost data available.')
      expect(buttonWithText(container, 'Retry')).not.toBeNull()

      await act(async () => {
        first.resolve(costsWith(1000))
      })
      await flush(0)
      expect(container.textContent).toContain('Newer cost failure.')
      expect(container.textContent).not.toContain('$10.00')
    })
  })

  it('keeps loaded lane results with the error above them on a failed background read', async () => {
    const second = deferred()
    let call = 0
    const wrapped = wrapMockClient({
      costs: async () => COSTS,
      outcomes: () => {
        call += 1
        return call === 1 ? Promise.resolve([outcomeRow('opencode', 'kept-model')]) : second.promise
      },
    })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, wrapped.client, { initialCosts: COSTS })
      const section = container.querySelector('section[aria-label="Lane results"]')
      expect(section.textContent).toContain('opencode · kept-model')

      await act(async () => {
        wrapped.emit({ topic: 'runs' })
      })
      await flush(200)

      await act(async () => {
        second.reject(new Error('Background outcomes error.'))
      })
      await flush(0)
      const alert = section.querySelector('[role="alert"]')
      expect(alert).not.toBeNull()
      expect(alert.textContent).toContain('Background outcomes error.')
      expect(section.textContent).toContain('opencode · kept-model')
      expect(section.textContent.indexOf('Background outcomes error.')).toBeLessThan(
        section.textContent.indexOf('opencode · kept-model')
      )
    })
  })

  it('starts Lane results empty on a client change', async () => {
    const clientBFirst = deferred()
    const clientBSecond = deferred()
    const queue = [clientBFirst, clientBSecond]
    const clientA = wrapMockClient({
      costs: async () => COSTS,
      outcomes: async () => [outcomeRow('opencode', 'client-a-model')],
    })
    const clientB = wrapMockClient({
      costs: async () => COSTS,
      outcomes: () => queue.shift().promise,
    })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, clientA.client, { initialCosts: COSTS })
      let section = container.querySelector('section[aria-label="Lane results"]')
      expect(section.textContent).toContain('opencode · client-a-model')

      await mountPanel(root, clientB.client, { initialCosts: COSTS })
      section = container.querySelector('section[aria-label="Lane results"]')
      expect(section.textContent).toContain('Loading lane results...')
      expect(section.textContent).not.toContain('client-a-model')

      await act(async () => {
        clientB.emit({ topic: 'runs' })
      })
      await flush(200)

      await act(async () => {
        clientBSecond.reject(new Error('Client B outcomes error.'))
      })
      await flush(0)
      expect(section.textContent).toContain('Client B outcomes error.')
      expect(section.textContent).not.toContain('client-a-model')
      expect(section.textContent).not.toContain('No runs yet.')
      expect(section.querySelector('[role="alert"]')).toBeNull()
    })
  })

  it('reloads lane results on Refresh when outcomes are supported', async () => {
    const wrapped = wrapMockClient({ costs: async () => COSTS })
    await withDom(async ({ container, root }) => {
      await mountPanel(root, wrapped.client, { initialCosts: COSTS })
      expect(wrapped.counts()).toEqual({ costs: 1, outcomes: 1 })

      await click(root, buttonWithText(container, 'Refresh'))
      await flush(0)
      expect(wrapped.counts()).toEqual({ costs: 2, outcomes: 2 })
    })
  })
})
