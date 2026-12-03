import { describe, expect, it } from 'vitest'
import { afterIdle, pathsKey, replayedFrames, resetLive, touchedFiles } from '../src/Stage.jsx'
import { createLivePlayer } from '../src/live/livePlayer.js'
import { makeTree } from '../src/model/paths.js'
import { createPipeline } from '../src/model/pipeline.js'

describe('the paths a live frame hands to the pipeline', () => {
  it('keeps only the file touches, each once', () => {
    const activities = [
      {
        type: 'tool.start',
        touches: [
          { kind: 'file', path: 'src/a.js' },
          { kind: 'dir', path: 'src' },
          { kind: 'file', path: 'src/a.js' },
          { kind: 'file', path: 'src/b.js' },
        ],
      },
      { type: 'tool.end', touches: [{ kind: 'file', path: 'src/c.js' }] },
      { type: 'run.start' },
    ]
    expect(touchedFiles(activities)).toEqual(['src/a.js', 'src/b.js'])
    expect(touchedFiles([])).toEqual([])
  })
})

describe('warming the pipeline after the first frame', () => {
  it('uses an idle callback when the window has one', () => {
    const calls = []
    const win = {
      requestIdleCallback(callback, options) {
        calls.push(options)
        callback()
        return 7
      },
      cancelIdleCallback(id) {
        calls.push(id)
      },
    }
    const stop = afterIdle(() => calls.push('warm'), win)
    expect(calls).toEqual([{ timeout: 2000 }, 'warm'])
    stop()
    expect(calls).toEqual([{ timeout: 2000 }, 'warm', 7])
  })

  it('uses a timer when the window has no idle callback', () => {
    const calls = []
    const win = {
      setTimeout(callback) {
        calls.push(callback)
        return 3
      },
      clearTimeout(id) {
        calls.push(id)
      },
    }
    const stop = afterIdle(() => calls.push('warm'), win)
    expect(calls).toHaveLength(1)
    calls[0]()
    expect(calls).toContain('warm')
    stop()
    expect(calls).toContain(3)
  })

  it('does nothing without a window', () => {
    expect(afterIdle(() => {}, null)).toBeTypeOf('function')
  })
})

describe('the key of the path caches', () => {
  it('changes when a rename keeps the file and folder counts', () => {
    const player = createLivePlayer({ tree: makeTree({ root: 'demo', files: ['src/a.js', 'src/b.js'] }), agents: [] })
    const before = pathsKey(player.state)
    player.replaceFiles(['src/a.js', 'src/c.js'])
    expect(player.state.files.size).toBe(2)
    expect(pathsKey(player.state)).not.toBe(before)
  })
})

describe('frames a stream reset replays', () => {
  it('marks a frame at or before the last applied position of the same bridge', () => {
    const seen = replayedFrames()
    expect(seen('ab:1')).toBe(false)
    expect(seen('ab:2')).toBe(false)
    expect(seen('ab:2')).toBe(true)
    expect(seen('ab:1')).toBe(true)
    expect(seen('ab:3')).toBe(false)
    expect(seen('cd:1')).toBe(false)
    expect(seen(null)).toBe(false)
    expect(seen('frame-7')).toBe(false)
  })

  it('rebuilds the run from a replayed read without counting the read again', () => {
    const agent = { id: 'h1', key: 'hermes', name: 'Hermes', parser: 'hermes' }
    const tree = makeTree({ root: 'demo', files: ['src/a.js'] })
    const pipeline = createPipeline({ agents: [agent], tree })
    const player = createLivePlayer({ tree, agents: [agent] })
    const seen = replayedFrames()
    const frame = {
      type: 'heartbeat.run.log',
      createdAt: new Date(1000).toISOString(),
      payload: { agentId: 'h1', runId: 'run-1', stream: 'stdout', seq: 1, chunk: '  ┊ 📖 read      a.js  1.2s\n' },
    }
    const deliver = (eventId) => {
      const replayed = seen(eventId)
      const activities = pipeline.push(frame)
      if (replayed) for (const activity of activities) activity.replayed = true
      player.push(activities)
    }
    deliver('ab:1')
    expect(player.state.files.get('src/a.js').reads).toBe(1)
    resetLive(pipeline, player, null)
    expect(player.state.agents.get('hermes').runId).toBe(null)
    deliver('ab:1')
    expect(player.state.files.get('src/a.js').reads).toBe(1)
    expect(player.state.agents.get('hermes').runId).toBe('run-1')
  })
})
