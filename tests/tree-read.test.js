import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, watch, writeFileSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FOLDER_SHAPE, GIT_RECHECK_MS, createBridge, packTree, readTree, readTreePartial, treeReadDue } from '../server/index.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'
import { SLOW_TEST_TIMEOUT_MS } from './helpers/timeout.js'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(check, { timeoutMs = 10000, everyMs = 10 } = {}) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error('Timed out waiting for the tree read.')
    await wait(everyMs)
  }
}

async function waitForReal(check, { timeoutMs = 10000, everyMs = 10 } = {}) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error('Timed out waiting for the bridge.')
    await sleep(everyMs)
  }
}

async function healthOf(url) {
  return new Promise((resolveHealth, rejectHealth) => {
    get(`${url}/api/health`, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        try {
          resolveHealth(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch (error) {
          rejectHealth(error)
        }
      })
    }).on('error', rejectHealth)
  })
}

function queuedReads() {
  const reads = []
  const readTree = () => {
    let resolve
    const promise = new Promise((done) => {
      resolve = done
    })
    reads.push({ promise, resolve })
    return promise
  }
  return { reads, readTree }
}

async function openEvents(url, query = '') {
  const controller = new AbortController()
  const response = await fetch(`${url}/events${query}`, { signal: controller.signal })
  const chunks = []
  const decoder = new TextDecoder()
  const reading = (async () => {
    try {
      for await (const chunk of response.body) chunks.push(decoder.decode(chunk, { stream: true }))
    } catch {}
  })()
  return {
    text: () => chunks.join(''),
    async close() {
      controller.abort()
      await reading
    },
  }
}

const roots = []
const bridges = []

function makeRoot() {
  const root = makeTempDir('mr-tree-read-')
  roots.push(root)
  return root
}

function startBridge({ readTree, root, debounceMs = 15, pollMs, quietMs, watchProject, pollBesideWatcher }) {
  const bridge = createBridge({
    projectRoot: root,
    port: 0,
    env: {},
    debounceMs,
    pollMs,
    quietMs,
    pollBesideWatcher,
    readTree,
    ...(watchProject ? { watchProject } : {}),
  })
  bridges.push(bridge)
  return { bridge, started: bridge.start() }
}

afterEach(async () => {
  while (bridges.length > 0) await bridges.pop().stop()
  while (roots.length > 0) removeTempDir(roots.pop())
})

describe('a tree read in flight', () => {
  it('does not hold GET /api/health', async () => {
    const root = makeRoot()
    const queued = queuedReads()
    const { started } = startBridge({ readTree: queued.readTree, root })
    queued.reads[0].resolve({ root: 'project', files: [], created: [] })
    const { url } = await started

    writeFileSync(join(root, 'a.js'), '1\n')
    await waitFor(() => queued.reads.length === 2)

    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10000) })
    expect(response.status).toBe(200)
    expect((await response.json()).ok).toBe(true)

    queued.reads[1].resolve({ root: 'project', files: ['a.js'], created: [] })
  })

  it('reads once more after five changes during one pending read', async () => {
    const root = makeRoot()
    const queued = queuedReads()
    const { started } = startBridge({ readTree: queued.readTree, root, debounceMs: 10 })
    queued.reads[0].resolve({ root: 'project', files: ['a.js'], created: [] })
    await started

    writeFileSync(join(root, 'start.js'), 'start\n')
    await waitFor(() => queued.reads.length === 2)
    for (let index = 0; index < 5; index += 1) {
      writeFileSync(join(root, `change-${index}.js`), `${index}\n`)
      await wait(40)
    }
    await wait(50)
    expect(queued.reads).toHaveLength(2)

    queued.reads[1].resolve({ root: 'project', files: ['a.js', 'b.js'], created: [] })
    await waitFor(() => queued.reads.length === 3)
    await wait(150)
    expect(queued.reads).toHaveLength(3)

    queued.reads[2].resolve({ root: 'project', files: ['a.js', 'b.js'], created: [] })
  })

  it('writes no tree event after the bridge stops during a read', async () => {
    const root = makeRoot()
    const queued = queuedReads()
    const { bridge, started } = startBridge({ readTree: queued.readTree, root, debounceMs: 10 })
    queued.reads[0].resolve({ root: 'project', files: ['a.js'], created: [] })
    const { url } = await started
    const events = await openEvents(url)

    writeFileSync(join(root, 'b.js'), '2\n')
    await waitFor(() => queued.reads.length === 2)

    await bridge.stop()
    queued.reads[1].resolve({ root: 'project', files: ['a.js', 'b.js'], created: [] })
    await wait(50)

    await events.close()
    expect(events.text()).not.toContain('event: tree')
  })

  it('answers GET /api/tree with the tree from the read', async () => {
    const queued = queuedReads()
    const { started } = startBridge({ readTree: queued.readTree, root: makeRoot() })
    queued.reads[0].resolve({ root: 'project', files: ['old.js'], created: [] })
    const { url } = await started
    await wait(1100)

    const pending = fetch(`${url}/api/tree`, { signal: AbortSignal.timeout(10000) })
    await waitFor(() => queued.reads.length === 2)

    queued.reads[1].resolve({ root: 'project', files: ['src/a.js'], created: [] })
    const response = await pending
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ root: 'project', files: ['src/a.js'], created: [], start: expect.any(String) })
  })
})

const FOLDER_ACCEPT = `application/json; shape=${FOLDER_SHAPE}`

async function folderTree(url) {
  const response = await fetch(`${url}/api/tree`, {
    headers: { Accept: FOLDER_ACCEPT },
    signal: AbortSignal.timeout(10000),
  })
  return { status: response.status, body: await response.json() }
}

describe('the folder tree answer', () => {
  it('packs once and reuses the answer while the version holds', async () => {
    const root = makeRoot()
    writeFileSync(join(root, 'a.js'), '1\n')
    let packs = 0
    const bridge = createBridge({
      projectRoot: root,
      port: 0,
      env: {},
      readTree: async () => ({ root: 'project', files: ['a.js'], created: [] }),
      packTree: (tree) => {
        packs += 1
        return packTree(tree)
      },
    })
    bridges.push(bridge)
    const { url } = await bridge.start()

    const [first, second] = await Promise.all([folderTree(url), folderTree(url)])
    expect(first.status).toBe(200)
    expect(first.body.version).toBe(1)
    expect(second.body).toEqual(first.body)
    expect(packs).toBe(1)

    const third = await folderTree(url)
    expect(third.body).toEqual(first.body)
    expect(packs).toBe(1)
  })

  it('answers a folder ask from the last tree while the fresh read fails', async () => {
    const root = makeRoot()
    writeFileSync(join(root, 'a.js'), '1\n')
    let reads = 0
    const bridge = createBridge({
      projectRoot: root,
      port: 0,
      env: {},
      debounceMs: 1000,
      pollMs: 60000,
      quietMs: 60000,
      watchProject: () => {
        throw new Error('watch is off')
      },
      readTree: async () => {
        reads += 1
        if (reads > 1) throw new Error('the read broke')
        return { root: 'project', files: ['a.js'], created: [] }
      },
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    await waitFor(() => reads === 1)

    await wait(1100)
    const answer = await folderTree(url)
    expect(answer.body.version).toBe(1)
    expect(reads).toBe(2)
    const health = await healthOf(url)
    expect(health.problems.join('\n')).toContain('the read broke')
  })

  it('waits for the read in flight and starts no other', async () => {
    const queued = queuedReads()
    const { started } = startBridge({ readTree: queued.readTree, root: makeRoot() })
    const { url } = await started

    const pending = folderTree(url)
    await wait(50)
    expect(queued.reads).toHaveLength(1)
    queued.reads[0].resolve({ root: 'project', files: ['a.js'], created: [] })
    const answer = await pending
    expect(answer.body.version).toBe(1)
    expect(queued.reads).toHaveLength(1)
  })

  it('makes no new read for three folder asks seconds apart while the watcher is armed', async () => {
    const root = makeRoot()
    writeFileSync(join(root, 'a.js'), '1\n')
    let reads = 0
    const { started } = startBridge({
      root,
      debounceMs: 60000,
      pollMs: 60000,
      quietMs: 60000,
      readTree: async () => {
        reads += 1
        return { root: 'project', files: ['a.js'], created: [] }
      },
    })
    const { url } = await started
    await waitFor(() => reads === 1)

    const first = await folderTree(url)
    expect(first.status).toBe(200)
    expect(first.body.version).toBe(1)

    await wait(1200)
    const second = await folderTree(url)
    expect(second.body).toEqual(first.body)

    await wait(1200)
    const third = await folderTree(url)
    expect(third.body).toEqual(first.body)
    expect(reads).toBe(1)
  })

  it('reads again for a folder ask after a git metadata watcher failed', async () => {
    const root = makeRoot()
    writeFileSync(join(root, 'a.js'), '1\n')
    const gitDir = join(root, 'gitdir')
    const infoDir = join(gitDir, 'info')
    mkdirSync(infoDir, { recursive: true })
    const stubs = []
    let reads = 0
    let gitDirCalls = 0
    let gitRewatchBlocked = false
    const bridge = createBridge({
      projectRoot: root,
      port: 0,
      env: {},
      debounceMs: 60000,
      pollMs: 60000,
      quietMs: 60000,
      gitDir: async () => {
        gitDirCalls += 1
        return { gitDir, infoDirs: [infoDir] }
      },
      watchProject: (folder, watchOptions, listener) => {
        if (resolve(folder) === resolve(root)) return watch(folder, watchOptions, listener)
        if (gitRewatchBlocked && resolve(folder) === resolve(gitDir)) {
          throw new Error('watch is off')
        }
        const stub = {
          handlers: [],
          on(event, handler) {
            if (event === 'error') this.handlers.push(handler)
            return this
          },
          close() {},
          fail() {
            for (const handler of this.handlers) handler(new Error('watch is off'))
          },
        }
        stubs.push(stub)
        return stub
      },
      readTree: async () => {
        reads += 1
        return { root: 'project', files: ['a.js'], created: [] }
      },
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    await waitFor(() => reads === 1)
    await waitFor(() => stubs.length === 2)

    const first = await folderTree(url)
    expect(first.status).toBe(200)
    expect(first.body.version).toBe(1)

    gitRewatchBlocked = true
    stubs[0].fail()
    await wait(1200)
    const second = await folderTree(url)
    expect(second.status).toBe(200)
    expect(reads).toBe(2)
    expect(gitDirCalls).toBe(2)

    await wait(1200)
    const third = await folderTree(url)
    expect(third.status).toBe(200)
    expect(reads).toBe(3)
    expect(gitDirCalls).toBe(2)
  })

  it('reads again for a folder ask after a full read failed', async () => {
    const root = makeRoot()
    let reads = 0
    const { started } = startBridge({
      root,
      debounceMs: 60000,
      pollMs: 60000,
      quietMs: 60000,
      watchProject: () => {
        throw new Error('watch is off')
      },
      readTree: async () => {
        reads += 1
        if (reads === 2) throw new Error('the read broke')
        return { root: 'project', files: ['a.js'], created: [] }
      },
    })
    const { url } = await started
    await waitFor(() => reads === 1)
    await wait(1100)

    const failed = await folderTree(url)
    expect(failed.body.version).toBe(1)
    expect(reads).toBe(2)
    expect((await healthOf(url)).problems.join('\n')).toContain('the read broke')

    const again = await folderTree(url)
    expect(again.body.version).toBe(1)
    expect(reads).toBe(3)
  })

  it('keeps the one-second rule for a folder ask while the bridge polls', async () => {
    const root = makeRoot()
    writeFileSync(join(root, 'a.js'), '1\n')
    let reads = 0
    let watcherArmed = false
    let watcherClosed = false
    const { started } = startBridge({
      root,
      debounceMs: 60000,
      pollMs: 60000,
      quietMs: 60000,
      pollBesideWatcher: true,
      watchProject: (folder, watchOptions, listener) => {
        const current = watch(folder, watchOptions, listener)
        watcherArmed = true
        current.on('close', () => {
          watcherClosed = true
        })
        return current
      },
      readTree: async () => {
        reads += 1
        return { root: 'project', files: ['a.js'], created: [] }
      },
    })
    const { url } = await started
    await waitFor(() => reads === 1)
    expect(watcherArmed).toBe(true)
    await wait(1100)

    const first = await folderTree(url)
    expect(first.body.version).toBe(1)
    expect(reads).toBe(2)
    expect(watcherClosed).toBe(false)
  })
})

describe('a full tree read that failed', () => {
  it('reads again by itself and clears the health problem, with no file event or tree GET', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const root = makeRoot()
      let files = ['old.js']
      let reads = 0
      const bridge = createBridge({
        projectRoot: root,
        port: 0,
        env: {},
        debounceMs: 60000,
        pollMs: 60000,
        quietMs: 60000,
        readTree: async () => {
          reads += 1
          if (reads === 1) throw new Error('the read broke')
          return { root: 'project', files: [...files], created: [] }
        },
      })
      bridges.push(bridge)
      const { url } = await bridge.start()
      const events = await openEvents(url, '?tree=1')
      try {
        const failed = await waitForReal(async () => {
          const health = await healthOf(url)
          return health.problems.length > 0 ? health : null
        })
        expect(failed.problems.join('\n')).toContain('the read broke')
        expect(reads).toBe(1)
        expect(events.text()).not.toContain('new.js')
        files = ['old.js', 'new.js']

        for (let step = 0; step < 20 && !events.text().includes('new.js'); step += 1) {
          await vi.advanceTimersByTimeAsync(1000)
          await sleep(5)
        }
        await waitForReal(async () => {
          if (events.text().includes('new.js')) return true
          await vi.advanceTimersByTimeAsync(1000)
          return events.text().includes('new.js')
        })
        const health = await healthOf(url)
        expect(health.problems).toEqual([])
        expect(reads).toBe(2)
      } finally {
        await events.close()
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves no timer after shutdown and starts no read from the timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const root = makeRoot()
      let reads = 0
      const bridge = createBridge({
        projectRoot: root,
        port: 0,
        env: {},
        debounceMs: 60000,
        pollMs: 60000,
        quietMs: 60000,
        readTree: async () => {
          reads += 1
          throw new Error('the read broke')
        },
      })
      bridges.push(bridge)
      const { url } = await bridge.start()
      await waitForReal(async () => (await healthOf(url)).problems.length > 0)
      await waitForReal(() => vi.getTimerCount() === 1, { timeoutMs: 10000 })
      expect(vi.getTimerCount()).toBe(1)

      await bridge.stop()
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(120000)
      await sleep(50)
      expect(reads).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the bridge before its first tree', () => {
  it('answers health while the first read is open and tree waits for it', async () => {
    const queued = queuedReads()
    const { started } = startBridge({ readTree: queued.readTree, root: makeRoot() })
    const { url } = await started

    const health = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10000) })
    expect(health.status).toBe(200)
    expect((await health.json()).ok).toBe(true)

    const pending = fetch(`${url}/api/tree`, { signal: AbortSignal.timeout(10000) })
    await wait(50)
    queued.reads[0].resolve({ root: 'project', files: ['a.js'], created: [] })
    const tree = await (await pending).json()
    expect(tree.files).toEqual(['a.js'])
    expect(queued.reads).toHaveLength(1)
  })

  it('takes an initial tree as its first one and starts no read', async () => {
    let reads = 0
    const bridge = createBridge({
      projectRoot: makeRoot(),
      port: 0,
      env: {},
      initialTree: { root: 'project', files: ['a.js', 'src/b.js'], created: [] },
      readTree: async () => {
        reads += 1
        return { root: 'project', files: [], created: [] }
      },
    })
    bridges.push(bridge)
    const { url } = await bridge.start()

    const folder = await folderTree(url)
    expect(folder.body.version).toBe(1)
    expect(folder.body.shape).toBe(FOLDER_SHAPE)
    expect(reads).toBe(0)
  })
})

describe('the tree read timing rule', () => {
  const base = {
    lastReadEndAt: 1000,
    lastReadMs: 1600,
    lastReadChanged: true,
    lastTreeAt: 1000,
    quietMs: 300,
    pollMs: 200,
    budgetMs: 3000,
  }

  it('waits the budget minus the last read after a read that saw changes', () => {
    expect(treeReadDue({ ...base, now: 2399 })).toBe(false)
    expect(treeReadDue({ ...base, now: 2400 })).toBe(true)
  })

  it('starts at once after a long read that used the budget', () => {
    const long = { ...base, lastReadMs: 3700 }
    expect(treeReadDue({ ...long, now: 1199 })).toBe(false)
    expect(treeReadDue({ ...long, now: 1200 })).toBe(true)
  })

  it('waits for quiet after a read that saw no change', () => {
    const same = { ...base, lastReadChanged: false }
    expect(treeReadDue({ ...same, now: 1299 })).toBe(false)
    expect(treeReadDue({ ...same, now: 1300 })).toBe(true)
  })

  it('does not use the quiet wait after a read that saw changes', () => {
    expect(treeReadDue({ ...base, now: 1100 })).toBe(false)
  })
})

function removeRoot(root) {
  removeTempDir(root)
}

describe('the watcher when it cannot be armed', () => {
  it('keeps polling after a burst when watch throws on the way back', async () => {
    const root = makeRoot()
    let files = ['a.js']
    let reads = 0
    const readTree = async () => {
      reads += 1
      return { root: 'project', files: [...files], created: [] }
    }
    const { started } = startBridge({ readTree, root, debounceMs: 5, pollMs: 5, quietMs: 50 })
    const { url } = await started
    const events = await openEvents(url, '?tree=1')
    try {
      writeFileSync(join(root, 'burst.js'), '1\n')
      await waitFor(() => reads >= 2)
      removeRoot(root)
      await wait(250)

      const before = reads
      await wait(60)
      expect(reads).toBeGreaterThan(before)

      files = ['a.js', 'b.js']
      await waitFor(() => events.text().includes('b.js'))
    } finally {
      await events.close()
    }
  })

  it('polls at once when watch throws at startup', async () => {
    const root = makeRoot()
    removeRoot(root)
    let files = ['a.js']
    let reads = 0
    const readTree = async () => {
      reads += 1
      return { root: 'project', files: [...files], created: [] }
    }
    const { started } = startBridge({ readTree, root, debounceMs: 5, pollMs: 10, quietMs: 10 })
    const { url } = await started
    expect(reads).toBe(1)
    const events = await openEvents(url, '?tree=1')
    try {
      files = ['a.js', 'b.js']
      await waitFor(() => events.text().includes('b.js'))
      expect(reads).toBeGreaterThan(1)
    } finally {
      await events.close()
    }
  })
})

function readTreeEvents(text) {
  const events = []
  for (const block of text.split('\n\n')) {
    const lines = block.split('\n')
    if (!lines.includes('event: tree')) continue
    const data = lines.find((line) => line.startsWith('data: '))
    if (data) events.push(JSON.parse(data.slice(6)))
  }
  return events
}

function changingReads(files) {
  let current = files
  let count = 0
  const readTree = async () => {
    count += 1
    return { root: 'project', files: [...current], created: [] }
  }
  return { readTree, count: () => count, set: (next) => { current = next } }
}

async function waitForVersion(url, version, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const answer = await folderTree(url)
    if (answer.body.version === version) return answer
    if (Date.now() > deadline) throw new Error(`Timed out waiting for tree version ${version}.`)
    await wait(20)
  }
}

describe('a file that leaves the project', () => {
  it('sends the removed path to a plain stream and a folder stream', async () => {
    const root = makeRoot()
    writeFileSync(join(root, 'a.js'), '1\n')
    const reads = changingReads(['a.js', 'b.js'])
    const { started } = startBridge({ readTree: reads.readTree, root, debounceMs: 10, pollMs: 10, quietMs: 20 })
    const { url } = await started
    const tree = await waitForVersion(url, 1)
    expect(tree.body.files.length).toBeGreaterThan(0)
    const since = `${tree.body.start}:1`
    const plain = await openEvents(url, `?tree=1&since=${since}`)
    const folder = await openEvents(url, `?tree=${FOLDER_SHAPE}&since=${since}`)
    try {
      reads.set(['a.js'])
      writeFileSync(join(root, 'tick.js'), '1\n')
      await waitFor(() => reads.count() >= 2)
      await waitFor(() => readTreeEvents(plain.text()).length > 0 && readTreeEvents(folder.text()).length > 0)
      expect(readTreeEvents(plain.text())).toEqual([{ root: 'project', files: [], removed: ['b.js'], version: 2, start: tree.body.start }])
      expect(readTreeEvents(folder.text())).toEqual([{ root: 'project', files: [], removed: ['b.js'], version: 2, start: tree.body.start }])
    } finally {
      await plain.close()
      await folder.close()
    }
  })

  it('sends the old path removed and the new path added for a rename', async () => {
    const root = makeRoot()
    writeFileSync(join(root, 'a.js'), '1\n')
    const reads = changingReads(['a.js', 'old.js'])
    const { started } = startBridge({ readTree: reads.readTree, root, debounceMs: 10, pollMs: 10, quietMs: 20 })
    const { url } = await started
    const tree = await waitForVersion(url, 1)
    const events = await openEvents(url, `?tree=1&since=${tree.body.start}:1`)
    try {
      reads.set(['a.js', 'new.js'])
      writeFileSync(join(root, 'tick.js'), '1\n')
      await waitFor(() => readTreeEvents(events.text()).length > 0)
      expect(readTreeEvents(events.text())).toEqual([
        { root: 'project', files: ['new.js'], removed: ['old.js'], version: 2, start: tree.body.start },
      ])
    } finally {
      await events.close()
    }
  })

  it('sends a page at an old version both the added and the removed paths', async () => {
    const root = makeRoot()
    writeFileSync(join(root, 'a.js'), '1\n')
    const reads = changingReads(['a.js', 'b.js'])
    const { started } = startBridge({ readTree: reads.readTree, root, debounceMs: 10, pollMs: 10, quietMs: 20 })
    const { url } = await started
    const tree = await waitForVersion(url, 1)

    reads.set(['a.js'])
    writeFileSync(join(root, 'tick-1.js'), '1\n')
    await waitForVersion(url, 2)

    reads.set(['a.js', 'c.js'])
    writeFileSync(join(root, 'tick-2.js'), '1\n')
    await waitForVersion(url, 3)

    const events = await openEvents(url, `?tree=1&since=${tree.body.start}:1`)
    try {
      await waitFor(() => readTreeEvents(events.text()).length > 0)
      expect(readTreeEvents(events.text())).toEqual([
        { root: 'project', files: ['c.js'], removed: ['b.js'], version: 3, start: tree.body.start },
      ])
    } finally {
      await events.close()
    }
  })
})

describe('unreadable folders in the plain tree', () => {
  it('reports an unreadable root error in health and keeps the last good tree', async () => {
    const root = makeRoot()
    writeFileSync(join(root, 'a.js'), '1\n')
    let blockRoot = true
    const listDir = (folder, options) => {
      if (blockRoot && folder === root) throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
      return readdirSync(folder, options)
    }
    const initialFailBridge = createBridge({
      projectRoot: root,
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
      listDir,
    })
    bridges.push(initialFailBridge)
    const { url: failUrl } = await initialFailBridge.start()
    await waitFor(async () => {
      const health = await (await fetch(`${failUrl}/api/health`)).json()
      return health.problems.length > 0
    })
    const initialHealth = await (await fetch(`${failUrl}/api/health`)).json()
    expect(initialHealth.ok).toBe(true)
    expect(initialHealth.problems.join('\n')).toContain('permission denied')

    blockRoot = false
    const recoverRoot = makeRoot()
    writeFileSync(join(recoverRoot, 'kept.js'), '1\n')
    let lockAfter = false
    const recoverBridge = createBridge({
      projectRoot: recoverRoot,
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
      listDir: (folder, options) => {
        if (lockAfter && folder === recoverRoot) throw Object.assign(new Error('root locked'), { code: 'EACCES' })
        return readdirSync(folder, options)
      },
    })
    bridges.push(recoverBridge)
    const { url } = await recoverBridge.start()
    const before = await (await fetch(`${url}/api/tree`)).json()
    expect(before.files).toEqual(['kept.js'])
    const events = await openEvents(url, `?tree=1&since=${before.start}:1`)
    try {
      lockAfter = true
      await wait(1100)
      const after = await (await fetch(`${url}/api/tree`)).json()
      expect(after.files).toEqual(['kept.js'])
      const health = await (await fetch(`${url}/api/health`)).json()
      expect(health.ok).toBe(true)
      expect(health.problems.join('\n')).toContain('root locked')
      expect(readTreeEvents(events.text())).toEqual([])
    } finally {
      await events.close()
    }
  })

  it('keeps the old files of an unreadable child folder and names it in health problems', async () => {
    const root = makeRoot()
    mkdirSync(join(root, 'open'), { recursive: true })
    mkdirSync(join(root, 'sub', 'locked', 'deep'), { recursive: true })
    writeFileSync(join(root, 'open', 'a.js'), '1\n')
    writeFileSync(join(root, 'sub', 'locked', 'b.js'), '2\n')
    writeFileSync(join(root, 'sub', 'locked', 'deep', 'c.js'), '3\n')
    let blockChild = false
    const bridge = createBridge({
      projectRoot: root,
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
      listDir: (folder, options) => {
        if (blockChild && folder === join(root, 'sub', 'locked')) {
          throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
        }
        return readdirSync(folder, options)
      },
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    const first = await (await fetch(`${url}/api/tree`)).json()
    expect(first.files).toEqual(['open/a.js', 'sub/locked/b.js', 'sub/locked/deep/c.js'])

    blockChild = true
    writeFileSync(join(root, 'open', 'added.js'), '4\n')
    await waitFor(async () => {
      const health = await (await fetch(`${url}/api/health`)).json()
      return health.problems.some((line) => line.includes('sub/locked'))
    })

    const tree = await (await fetch(`${url}/api/tree`)).json()
    expect(tree.files).toEqual(['open/a.js', 'open/added.js', 'sub/locked/b.js', 'sub/locked/deep/c.js'])
    const health = await (await fetch(`${url}/api/health`)).json()
    expect(health.ok).toBe(true)
    expect(health.problems.some((line) => line.includes('sub/locked'))).toBe(true)
  })
})

describe('git timeouts and plain-to-git transitions', () => {
  it('keeps the git tree on a git timeout and tries git again on the next read', async () => {
    const root = makeRoot()
    execFileSync('git', ['init', '-b', 'main'], { cwd: root, stdio: 'ignore' })
    writeFileSync(join(root, '.gitignore'), 'ignored.txt\n')
    writeFileSync(join(root, 'kept.js'), '1\n')
    writeFileSync(join(root, 'ignored.txt'), 'secret\n')
    let calls = 0
    const gitList = async () => {
      calls += 1
      if (calls === 1) return ['.gitignore', 'kept.js']
      if (calls === 2) return null
      return ['.gitignore', 'kept.js', 'next.js']
    }
    const bridge = createBridge({
      projectRoot: root,
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
      gitList,
      gitDeleted: () => Promise.resolve([]),
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    const first = await (await fetch(`${url}/api/tree`)).json()
    expect(first.files).toEqual(['.gitignore', 'kept.js'])

    const events = await openEvents(url, `?tree=1&since=${first.start}:1`)
    try {
      await wait(1100)
      const duringTimeout = await (await fetch(`${url}/api/tree`)).json()
      expect(duringTimeout.files).toEqual(['.gitignore', 'kept.js'])
      const failedHealth = await (await fetch(`${url}/api/health`)).json()
      expect(failedHealth.ok).toBe(true)
      expect(failedHealth.problems.length).toBeGreaterThan(0)
      expect(readTreeEvents(events.text())).toEqual([])

      await wait(1100)
      const recovered = await (await fetch(`${url}/api/tree`)).json()
      expect(calls).toBeGreaterThanOrEqual(3)
      expect(recovered.files).toEqual(['.gitignore', 'kept.js', 'next.js'])
      const recoveredHealth = await (await fetch(`${url}/api/health`)).json()
      expect(recoveredHealth.problems).toEqual([])
    } finally {
      await events.close()
    }
  })

  it('reads a plain folder with git within the minute after git init', async () => {
    expect(GIT_RECHECK_MS).toBe(60000)
    const root = makeRoot()
    mkdirSync(join(root, 'ignored'), { recursive: true })
    writeFileSync(join(root, '.gitignore'), 'ignored/\n')
    writeFileSync(join(root, 'keep.txt'), '1\n')
    writeFileSync(join(root, 'ignored', 'secret.txt'), '2\n')

    const bridge = createBridge({
      projectRoot: root,
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
      gitRecheckMs: 80,
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    const before = await (await fetch(`${url}/api/tree`)).json()
    expect(before.files).toEqual(['.gitignore', 'ignored/secret.txt', 'keep.txt'])

    execFileSync('git', ['init', '-b', 'main'], { cwd: root, stdio: 'ignore' })
    await waitFor(async () => {
      const tree = await (await fetch(`${url}/api/tree`)).json()
      return tree.files.length === 2 && !tree.files.includes('ignored/secret.txt')
    })

    const after = await (await fetch(`${url}/api/tree`)).json()
    expect(after.files).toEqual(['.gitignore', 'keep.txt'])
  })
})

const NO_GIT_CONFIG = join(tmpdir(), 'machineroom-tree-read-no-git-config')

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    shell: false,
    windowsHide: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_CONFIG_SYSTEM: NO_GIT_CONFIG,
      GIT_CONFIG_GLOBAL: NO_GIT_CONFIG,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'MachineRoom Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'MachineRoom Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  })
}

describe('git index and exclude changes', () => {
  it('adds a force-added ignored file to the tree on an index-only change', async () => {
    const root = makeRoot()
    git(root, ['init', '-b', 'main'])
    writeFileSync(join(root, '.gitignore'), 'ignored.txt\n')
    writeFileSync(join(root, 'keep.txt'), '1\n')
    writeFileSync(join(root, 'ignored.txt'), 'secret\n')
    git(root, ['add', '.gitignore', 'keep.txt'])
    git(root, ['commit', '-m', 'init'])

    const bridge = createBridge({
      projectRoot: root,
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    const first = await (await fetch(`${url}/api/tree`)).json()
    expect(first.files).toEqual(['.gitignore', 'keep.txt'])

    const events = await openEvents(url, `?tree=1&since=${first.start}:1`)
    try {
      git(root, ['add', '-f', 'ignored.txt'])
      await waitFor(() => readTreeEvents(events.text()).some((event) => event.files?.includes('ignored.txt')), { timeoutMs: 10000 })
      const after = await (await fetch(`${url}/api/tree`)).json()
      expect(after.files).toEqual(['.gitignore', 'ignored.txt', 'keep.txt'])
    } finally {
      await events.close()
    }
  })

  it('removes a file from the tree on an index-only removal and on a .git/info/exclude change', async () => {
    const root = makeRoot()
    git(root, ['init', '-b', 'main'])
    writeFileSync(join(root, '.gitignore'), 'ignored.txt\n')
    writeFileSync(join(root, 'keep.txt'), '1\n')
    writeFileSync(join(root, 'ignored.txt'), 'secret\n')
    writeFileSync(join(root, 'scratch.log'), 'temp\n')
    git(root, ['add', '.gitignore', 'keep.txt'])
    git(root, ['add', '-f', 'ignored.txt'])
    git(root, ['commit', '-m', 'init'])

    const bridge = createBridge({
      projectRoot: root,
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
      treeBudgetMs: 60,
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    const first = await (await fetch(`${url}/api/tree`)).json()
    expect(first.files).toEqual(['.gitignore', 'ignored.txt', 'keep.txt', 'scratch.log'])

    const events = await openEvents(url, `?tree=1&since=${first.start}:1`)
    try {
      git(root, ['rm', '--cached', 'ignored.txt'])
      await waitFor(() => readTreeEvents(events.text()).some((event) => event.removed?.includes('ignored.txt')), { timeoutMs: 10000 })

      await wait(450)
      writeFileSync(join(root, '.git', 'info', 'exclude'), '*.log\n')
      await waitFor(() => readTreeEvents(events.text()).some((event) => event.removed?.includes('scratch.log')), { timeoutMs: 10000 })

      const after = await (await fetch(`${url}/api/tree`)).json()
      expect(after.files).toEqual(['.gitignore', 'keep.txt'])
    } finally {
      await events.close()
    }
  })

  it('does not read the tree when .git/logs/HEAD changes alone', async () => {
    const root = makeRoot()
    git(root, ['init', '-b', 'main'])
    writeFileSync(join(root, 'keep.txt'), '1\n')
    git(root, ['add', 'keep.txt'])
    git(root, ['commit', '-m', 'init'])

    let fullReads = 0
    let partialReads = 0
    const watched = []
    const gitDirPath = join(root, '.git')
    const infoDirPath = join(root, '.git', 'info')
    const bridge = createBridge({
      projectRoot: root,
      runsFolder: makeRoot(),
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
      gitDir: async () => ({ gitDir: gitDirPath, infoDirs: [infoDirPath] }),
      watchProject: (folder, watchOptions, listener) => {
        watched.push(folder)
        return watch(folder, watchOptions, listener)
      },
      readTree: (folder) => {
        fullReads += 1
        return readTree(folder)
      },
      readTreePartial: (folder, names) => {
        partialReads += 1
        return readTreePartial(folder, names)
      },
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    await waitFor(() => watched.includes(gitDirPath) && watched.includes(infoDirPath))
    await wait(100)
    const first = await folderTree(url)
    expect(first.body.version).toBeGreaterThanOrEqual(1)
    expect(fullReads).toBeGreaterThanOrEqual(1)

    const readsBefore = fullReads
    const partialBefore = partialReads
    const events = await openEvents(url, `?tree=1&since=${first.body.start}:${first.body.version}`)
    try {
      writeFileSync(join(root, '.git', 'logs', 'HEAD'), '0000000000000000000000000000000000000000 1111111111111111111111111111111111111111 Test <test@example.invalid> 1 +0000\tcommit: note\n', { flag: 'a' })
      await wait(250)
      expect(fullReads).toBe(readsBefore)
      expect(partialReads).toBe(partialBefore)
      expect(readTreeEvents(events.text())).toEqual([])
    } finally {
      await events.close()
    }
  }, SLOW_TEST_TIMEOUT_MS)

  it('sees an index change in a git worktree and watches only the index and exclude folders without recursion', async () => {
    const base = makeRoot()
    const main = join(base, 'main')
    const wt = join(base, 'wt')
    mkdirSync(main, { recursive: true })
    git(main, ['init', '-b', 'main'])
    writeFileSync(join(main, '.gitignore'), 'ignored.txt\n')
    writeFileSync(join(main, 'keep.txt'), '1\n')
    git(main, ['add', '.gitignore', 'keep.txt'])
    git(main, ['commit', '-m', 'init'])
    git(main, ['worktree', 'add', '-b', 'wt', wt])
    writeFileSync(join(wt, 'ignored.txt'), 'secret\n')

    const watched = []
    const bridge = createBridge({
      projectRoot: wt,
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
      watchProject: (folder, watchOptions, listener) => {
        watched.push({ folder, recursive: Boolean(watchOptions?.recursive) })
        return watch(folder, watchOptions, listener)
      },
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    const first = await (await fetch(`${url}/api/tree`)).json()
    expect(first.files).toEqual(['.gitignore', 'keep.txt'])

    const gitDirWatches = watched.filter((entry) => entry.folder !== resolve(wt))
    expect(gitDirWatches.length).toBeGreaterThan(0)
    expect(gitDirWatches.every((entry) => entry.recursive === false)).toBe(true)

    const events = await openEvents(url, `?tree=1&since=${first.start}:1`)
    try {
      git(wt, ['add', '-f', 'ignored.txt'])
      await waitFor(() => readTreeEvents(events.text()).some((event) => event.files?.includes('ignored.txt')), { timeoutMs: 10000 })
      const after = await (await fetch(`${url}/api/tree`)).json()
      expect(after.files).toEqual(['.gitignore', 'ignored.txt', 'keep.txt'])
    } finally {
      await events.close()
    }
  })

  it('reads git-dir once at start and again only after a failed read', async () => {
    const base = makeRoot()
    const main = join(base, 'main')
    const wt = join(base, 'wt')
    mkdirSync(main, { recursive: true })
    git(main, ['init', '-b', 'main'])
    writeFileSync(join(main, '.gitignore'), 'ignored.txt\n')
    writeFileSync(join(main, 'keep.txt'), '1\n')
    git(main, ['add', '.gitignore', 'keep.txt'])
    git(main, ['commit', '-m', 'init'])
    git(main, ['worktree', 'add', '-b', 'wt', wt])

    const wtGitDir = resolve(wt, git(wt, ['rev-parse', '--git-dir']).trim())
    const wtCommonDir = resolve(wt, git(wt, ['rev-parse', '--git-common-dir']).trim())
    let gitDirCalls = 0
    let listCalls = 0
    const bridge = createBridge({
      projectRoot: wt,
      port: 0,
      env: {},
      debounceMs: 15,
      pollMs: 15,
      quietMs: 50,
      gitDir: async () => {
        gitDirCalls += 1
        return { gitDir: wtGitDir, infoDirs: [join(wtCommonDir, 'info')] }
      },
      gitList: async () => {
        listCalls += 1
        if (listCalls === 2) return null
        return ['.gitignore', 'keep.txt']
      },
      gitDeleted: () => Promise.resolve([]),
    })
    bridges.push(bridge)
    const { url } = await bridge.start()
    await folderTree(url)
    expect(gitDirCalls).toBe(1)
    expect(listCalls).toBe(1)

    await wait(1100)
    await (await fetch(`${url}/api/tree`)).json()
    expect(listCalls).toBe(2)
    expect(gitDirCalls).toBe(1)

    await (await fetch(`${url}/api/tree`)).json()
    expect(listCalls).toBe(3)
    expect(gitDirCalls).toBe(2)

    await wait(1100)
    await (await fetch(`${url}/api/tree`)).json()
    expect(listCalls).toBe(4)
    expect(gitDirCalls).toBe(2)
  }, 15000)
})
