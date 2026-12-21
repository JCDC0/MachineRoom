import { act, createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTree } from '../src/model/paths.js'
import { settle, withDom } from './helpers/uiDom.js'

const harness = vi.hoisted(() => ({
  rooms: [],
  client: null,
}))

vi.mock('../src/engine/room.js', () => ({
  createRoom: () => {
    const topCalls = []
    const room = {
      topCalls,
      setOptions() {},
      setBloom() {},
      setIdle() {},
      setCosts() {},
      setTasks() {},
      setLadder() {},
      setLabels() {},
      setChosenTop(top, options) {
        topCalls.push({ top, options })
      },
      setSeatCounts() {},
      setGitState() {},
      setOnline() {},
      setRoster() {},
      setSpeed() {},
      setBands() {},
      setBeat() {},
      setSway() {},
      onActivity() {},
      reset() {},
      dispose() {},
      free: () => true,
      yaw: () => 0,
      pitch: () => 0,
      zoomShare: () => 0,
      zoomMultiplier: () => 1,
    }
    harness.rooms.push(room)
    return room
  },
}))

vi.mock('../src/control/mock.js', () => ({
  createMockClient: () => harness.client,
}))

vi.mock('../src/live/livePlayer.js', () => ({
  createLivePlayer: () => ({
    live: true,
    state: { files: new Map(), dirs: new Map(), agents: new Map() },
    snapshot: () => ({
      position: 0,
      duration: 0,
      playing: true,
      speed: 1,
      live: true,
      status: 'live',
      agents: [],
    }),
    play() {},
    pause() {},
    toggle() {},
    setSpeed() {},
    seek() {},
    tick() {},
    push() {},
    addFiles() {},
    replaceFiles() {},
    removeFiles() {},
    addAgents() {},
    setStatus() {},
    subscribe: () => () => {},
  }),
}))

vi.mock('../src/live/simulated.js', () => ({
  openSimulated: () => ({ close() {} }),
}))

vi.mock('../src/ui/Hud.jsx', () => ({
  default: () => null,
  hudKeyBlocked: () => false,
}))

vi.mock('../src/ui/Inspector.jsx', () => ({
  default: () => null,
}))

vi.mock('../src/ui/sound.js', () => ({
  sound: {
    setSettings() {},
    armOnGesture() {},
    bands: () => null,
    dance: () => null,
    beep() {},
  },
  activitySounds: () => [],
}))

vi.mock('../src/ui/musicQueue.js', () => ({
  startMusicQueue() {},
}))

vi.mock('../src/ui/aberration.js', () => ({
  aberrationChannels: () => ({ red: 0, green: 0, blue: 0 }),
  mapPlacement: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  radialMapDataUrl: () => '',
}))

vi.mock('../src/ui/grain.js', () => ({
  startGrain: () => () => {},
}))

vi.mock('../src/ui/useBridgeHealth.js', () => ({
  useBridgeHealth: () => null,
}))

vi.mock('../src/engine/void.js', () => ({
  setFineDust() {},
}))

import Stage, { familyTopOptions, refreshFamily } from '../src/Stage.jsx'

function fakeClient(answers) {
  const listeners = new Set()
  const queue = [...answers]
  const family = vi.fn(() => {
    const next = queue.shift()
    return typeof next === 'function' ? next() : next ?? Promise.reject(new Error('offline'))
  })
  return {
    family,
    emit(event) {
      for (const listener of [...listeners]) listener(event)
    },
    client: {
      family,
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      orchestrators: async () => [],
      agentDepth: async () => 3,
      agents: async () => [],
      costs: async () => ({}),
      issues: async () => [],
      liveRuns: async () => [],
      runs: async () => null,
    },
  }
}

beforeEach(() => {
  harness.rooms.length = 0
  harness.client = null
})

describe('the top options Stage hands the room from the family answer', () => {
  it('passes the pin and a saved main conversation only when the answer says so', () => {
    expect(familyTopOptions({ top: 'orchestrator', pinned: true, mainHasConversation: true })).toEqual({ pinned: true, mainHasConversation: true, sessionIds: {} })
    expect(familyTopOptions({ top: 'orchestrator', pinned: 'yes', mainHasConversation: 1 })).toEqual({ pinned: false, mainHasConversation: false, sessionIds: {} })
    expect(familyTopOptions(null)).toEqual({ pinned: false, mainHasConversation: false, sessionIds: {} })
    expect(familyTopOptions({ sessionIds: { 'hermes-session': ['s1', 2, ''], bad: 'x' } }).sessionIds).toEqual({ 'hermes-session': ['s1'] })
  })

  it('mounts Stage, passes the pinned top options on refresh, and keeps them when a later family refresh fails', async () => {
    const fake = fakeClient([
      () => Promise.resolve({
        top: 'claude-session',
        pinned: true,
        mainHasConversation: true,
        sessionIds: { 'claude-session': ['s1'], 'opencode-session': [] },
        nodes: [{ id: 'orchestrator', kind: 'orchestrator', label: 'Main' }],
      }),
      () => Promise.reject(new Error('offline')),
    ])
    harness.client = fake.client
    const tree = makeTree({ root: 'agent-sandbox', files: [], created: [] })
    const live = { simulated: true, frames: [], speed: 1 }

    await withDom(async ({ root }) => {
      await act(async () => {
        root.render(createElement(Stage, {
          mode: 'live',
          data: { agents: [], tree, activities: [], live },
        }))
      })
      await settle(20)

      expect(fake.family).toHaveBeenCalledTimes(1)
      expect(harness.rooms).toHaveLength(1)
      expect(harness.rooms[0].topCalls.at(-1)).toEqual({
        top: 'claude-session',
        options: { pinned: true, mainHasConversation: true, sessionIds: { 'claude-session': ['s1'], 'opencode-session': [] } },
      })

      fake.emit({ topic: 'family' })
      await settle(160)

      expect(fake.family).toHaveBeenCalledTimes(2)
      expect(harness.rooms[0].topCalls.at(-1)).toEqual({
        top: 'claude-session',
        options: { pinned: true, mainHasConversation: true, sessionIds: { 'claude-session': ['s1'], 'opencode-session': [] } },
      })
    })
  })

  it('reads the family once when a hidden room is shown again, and not on timers or notices while hidden', async () => {
    const answer = () => Promise.resolve({ top: 'orchestrator', nodes: [] })
    const fake = fakeClient([answer, answer, answer])
    harness.client = fake.client
    const tree = makeTree({ root: 'agent-sandbox', files: [], created: [] })
    const live = { simulated: true, frames: [], speed: 1 }

    await withDom(async ({ root }) => {
      vi.useFakeTimers()
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      try {
        await act(async () => {
          root.render(createElement(Stage, {
            mode: 'live',
            data: { agents: [], tree, activities: [], live },
          }))
          await vi.advanceTimersByTimeAsync(0)
        })
        expect(fake.family).not.toHaveBeenCalled()

        await act(async () => {
          await vi.advanceTimersByTimeAsync(60000)
        })
        expect(fake.family).not.toHaveBeenCalled()

        fake.emit({ topic: 'family' })
        await act(async () => {
          await vi.advanceTimersByTimeAsync(200)
        })
        expect(fake.family).not.toHaveBeenCalled()

        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
        await act(async () => {
          document.dispatchEvent({ type: 'visibilitychange' })
          await vi.advanceTimersByTimeAsync(0)
        })
        expect(fake.family).toHaveBeenCalledTimes(1)
      } finally {
        delete document.hidden
        vi.useRealTimers()
      }
    })
  })

  it('hands the saved pinned top options to a recreated room after data updates', async () => {
    const fake = fakeClient([
      () => Promise.resolve({
        top: 'claude-session',
        pinned: true,
        mainHasConversation: true,
        nodes: [{ id: 'orchestrator', kind: 'orchestrator', label: 'Main' }],
      }),
    ])
    harness.client = fake.client
    const tree = makeTree({ root: 'agent-sandbox', files: [], created: [] })
    const live = { simulated: true, frames: [], speed: 1 }

    await withDom(async ({ root }) => {
      await act(async () => {
        root.render(createElement(Stage, {
          mode: 'live',
          data: { agents: [], tree, activities: [], live },
        }))
      })
      await settle(20)
      expect(harness.rooms).toHaveLength(1)

      await act(async () => {
        root.render(createElement(Stage, {
          mode: 'live',
          data: { agents: [], tree, activities: [], live },
        }))
      })
      await settle(20)

      expect(harness.rooms).toHaveLength(2)
      expect(harness.rooms[1].topCalls.at(-1)).toEqual({
        top: 'claude-session',
        options: { pinned: true, mainHasConversation: true, sessionIds: {} },
      })
    })
  })

  it('drops an answer that arrives after a newer refresh', async () => {
    const seen = []
    expect(await refreshFamily({ family: async () => ({ top: 'claude-session' }) }, () => false, (answer) => seen.push(answer))).toBe(false)
    expect(seen).toEqual([])
  })
})
