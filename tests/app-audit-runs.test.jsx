import { act, createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatOutcomes } from '../src/briefs/run.js'
import { createLogger } from '../src/model/log.js'
import { apply, createState } from '../src/model/state.js'
import { formatTime } from '../src/ui/inspector.js'
import { LANE_READ_GAP_MS } from '../src/ui/laneConversation.js'
import LaneConversation from '../src/ui/LaneConversation.jsx'
import { outcomeRowText } from '../src/ui/panels/format.js'
import MetersPanel from '../src/ui/panels/MetersPanel.jsx'
import { recordLine } from '../src/ui/panels/runs.js'
import { buttonWithText, click, settle, withDom } from './helpers/uiDom.js'

afterEach(() => vi.useRealTimers())

describe('app audit 1 UI regressions', () => {
  it('shows starting, offers Stop and retries 404 reads while a live run starts', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const lane = 'fake'
    const startedAt = '2026-12-22T16:50:55.896Z'
    let calls = 0
    const client = {
      runs: async () => ({ running: [{ lane, startedAt, running: true }], recent: [] }),
      runConversation: async () => {
        calls += 1
        if (calls === 1) throw new Error('No run of that lane started at that time.')
        return { lane, startedAt, running: true, entries: [{ role: 'agent', text: 'Started work.', at: startedAt }] }
      },
    }
    try {
      await withDom(async ({ container, root }) => {
        await act(async () => root.render(createElement(LaneConversation, {
          client, lane, laneName: 'Fake', initialStartedAt: startedAt,
        })))
        expect(calls).toBe(1)
        expect(container.textContent).toContain('Run is starting...')
        expect(container.querySelector('[role="alert"]')).toBeNull()
        expect(buttonWithText(container, 'Retry')).toBeNull()
        expect(buttonWithText(container, 'Stop')).not.toBeNull()

        await act(async () => {
          vi.advanceTimersByTime(LANE_READ_GAP_MS)
        })
        await settle(5)
        expect(calls).toBe(2)
        expect(container.textContent).toContain('Started work.')
        expect(container.textContent).not.toContain('Run is starting...')
        expect(buttonWithText(container, 'Stop')).not.toBeNull()
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('ends on the plain missing line with Retry when a starting run ends with 404', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const lane = 'fake'
    const startedAt = '2026-12-22T16:50:55.896Z'
    let history = { running: [{ lane, startedAt, running: true }], recent: [] }
    let notice
    let calls = 0
    const client = {
      runs: async () => history,
      subscribe: (fn) => {
        notice = fn
        return () => {}
      },
      runConversation: async () => {
        calls += 1
        throw new Error('No run of that lane started at that time.')
      },
    }
    try {
      await withDom(async ({ container, root }) => {
        await act(async () => root.render(createElement(LaneConversation, {
          client, lane, laneName: 'Fake', initialStartedAt: startedAt,
        })))
        expect(calls).toBe(1)
        expect(container.textContent).toContain('Run is starting...')
        expect(buttonWithText(container, 'Stop')).not.toBeNull()

        history = { running: [], recent: [{ lane, startedAt, exitCode: 1 }] }
        await act(async () => notice({ topic: 'runs' }))
        await settle(5)
        const settledCalls = calls
        expect(container.querySelector('[role="alert"]')?.textContent).toBe('No run of that lane started at that time.')
        expect(buttonWithText(container, 'Retry')).not.toBeNull()
        expect(buttonWithText(container, 'Stop')).toBeNull()

        await act(async () => {
          vi.advanceTimersByTime(LANE_READ_GAP_MS * 3)
        })
        await settle(5)
        expect(calls).toBe(settledCalls)
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the missing line immediately and stops reading for an unknown run', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    let calls = 0
    const client = {
      runs: async () => ({ running: [], recent: [{ lane: 'fake', startedAt: '2026-12-22T15:00:00.000Z', exitCode: 0 }] }),
      runConversation: async () => {
        calls += 1
        throw new Error('No run of that lane started at that time.')
      },
    }
    try {
      await withDom(async ({ container, root }) => {
        await act(async () => root.render(createElement(LaneConversation, {
          client, lane: 'fake', laneName: 'Fake', initialStartedAt: '2026-12-22T16:00:00.000Z',
        })))
        await settle(5)
        const settledCalls = calls
        expect(container.querySelector('[role="alert"]')?.textContent).toBe('No run of that lane started at that time.')
        expect(buttonWithText(container, 'Retry')).not.toBeNull()
        expect(buttonWithText(container, 'Stop')).toBeNull()

        await act(async () => {
          vi.advanceTimersByTime(LANE_READ_GAP_MS * 3)
        })
        await settle(5)
        expect(calls).toBe(settledCalls)
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('says no merge yet when no merge exists and keeps not reported for unpriced merges', async () => {
    const rows = [
      { lane: 'fake', model: 'm1', runs: 1, merged: 0, rejected: 0, pending: 1, ungraded: 0, mergeRate: null, averageFixes: null, repairRuns: 0, reviewWaitMinutes: null, costUsd: 0.01, costPerMerge: null },
      { lane: 'other', model: 'm2', runs: 1, merged: 1, rejected: 0, pending: 0, ungraded: 0, mergeRate: 1, averageFixes: 0, repairRuns: 0, reviewWaitMinutes: null, costUsd: 0, costPerMerge: null },
    ]
    expect(outcomeRowText(rows[0]).cost).toBe('no merge yet')
    expect(outcomeRowText(rows[1]).cost).toBe('not reported')
    expect(formatOutcomes(rows)).toEqual([
      'fake  m1  runs 1, merged 0 (0 not graded), rejected 0, pending 1, merge rate -, fixes -, no merge yet, repair runs 0, review wait ?',
      'other  m2  runs 1, merged 1 (0 not graded), rejected 0, pending 0, merge rate 100%, fixes 0, not reported, repair runs 0, review wait ?',
    ])

    const client = {
      costs: async () => ({ summary: { spendCents: 1 }, rows: [] }),
      outcomes: async () => rows,
    }
    await withDom(async ({ container, root }) => {
      await act(async () => root.render(createElement(MetersPanel, { client })))
      await settle(5)
      expect(container.textContent).toContain('no merge yet')
      expect(container.textContent).toContain('not reported')
    })
  })

  it('logs a readable lane run id in the event log and inspector state', () => {
    const runId = 'run-fake-project-20261222-165055'
    const expected = 'run fake-project-20261222-165055 started'
    const logger = createLogger([{ key: 'fake', name: 'Fake' }])
    expect(logger({ type: 'run.start', agent: 'fake', runId })).toEqual({
      agent: 'Fake',
      text: expected,
      tone: 'dim',
    })

    const state = createState({ files: [], dirs: [], created: [] }, [{ key: 'fake', name: 'Fake' }])
    apply(state, { type: 'run.start', agent: 'fake', runId, time: 1 })
    expect(state.agents.get('fake').lines.at(-1)?.text).toBe(expected)
  })

  it('prints local time instead of raw UTC in recordLine and the lane stop card', async () => {
    const startedAt = '2026-12-22T16:50:55.896Z'
    const local = formatTime(startedAt, startedAt)
    const line = recordLine({
      lane: 'fake',
      briefs: [],
      task: 'Do work',
      startedAt,
      minutes: 1,
      exitCode: 0,
      killed: false,
      costUsd: 0.01,
    })
    expect(line).toContain(local)
    expect(line).not.toContain(startedAt)

    const client = {
      runs: async () => ({ running: [{ lane: 'fake', startedAt, task: 'Do work', running: true }], recent: [] }),
      runConversation: async () => ({ lane: 'fake', startedAt, running: true, entries: [] }),
    }
    await withDom(async ({ container, root }) => {
      await act(async () => root.render(createElement(LaneConversation, {
        client, lane: 'fake', laneName: 'Fake', initialStartedAt: startedAt,
      })))
      await click(root, buttonWithText(container, 'Stop'))
      const card = container.querySelector('.brief-confirm-card')
      expect(card).not.toBeNull()
      expect(card.textContent).toContain(`Started: ${local}`)
      expect(card.textContent).not.toContain(startedAt)
    })
  })
})
