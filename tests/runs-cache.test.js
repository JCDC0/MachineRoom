import { fakeOwnerHeaders, fakeResolveOwner } from './helpers/owner.js'
import { appendFileSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { activeLanesFileFor, writeActiveLanes } from '../server/active-lanes.js'
import { cachedRunRecords as cachedRunRecordsLaneCosts } from '../server/lane-costs.js'
import { RUN_READ_CHUNK_BYTES, clearRunsCache, createRunsApi, readAllRunRecords, readMainSubjects } from '../server/runs.js'
import { summarizeRun } from '../src/briefs/run.js'
import { waitFor } from './helpers/bridge.js'
import { makeTempDir } from './helpers/tempRoot.js'

const cleanups = []

afterEach(() => {
  clearRunsCache()
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    fn()
  }
})

function tempDir(prefix = 'mr-runs-cache-') {
  const dir = makeTempDir(prefix)
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

describe('shared runs.jsonl cache', () => {
  it('reads incrementally by byte offset as new lines are appended', () => {
    const folder = tempDir()
    const file = join(folder, 'runs.jsonl')
    const first = { lane: 'opencode', startedAt: '2026-11-03T10:00:00.000Z', exitCode: 0 }
    writeFileSync(file, `${JSON.stringify(first)}\n`)

    const initial = readAllRunRecords(file)
    expect(initial).toEqual([first])

    const second = { lane: 'opencode2', startedAt: '2026-11-03T11:00:00.000Z', exitCode: 0 }
    appendFileSync(file, `${JSON.stringify(second)}\n`)

    const updated = readAllRunRecords(file)
    expect(updated).toEqual([first, second])
  })

  it('starts again from 0 when the file shrinks', () => {
    const folder = tempDir()
    const file = join(folder, 'runs.jsonl')
    const rec1 = { lane: 'opencode', note: 'long record with lots of extra text to make it large' }
    const rec2 = { lane: 'opencode2', note: 'another long record that will be truncated' }
    writeFileSync(file, `${JSON.stringify(rec1)}\n${JSON.stringify(rec2)}\n`)

    const initial = readAllRunRecords(file)
    expect(initial.length).toBe(2)

    const small = { lane: 'agy', note: 'short' }
    writeFileSync(file, `${JSON.stringify(small)}\n`)

    const afterShrink = readAllRunRecords(file)
    expect(afterShrink).toEqual([small])
  })

  it('starts again from 0 when file mtime goes back', () => {
    const folder = tempDir()
    const file = join(folder, 'runs.jsonl')
    const rec1 = { lane: 'opencode', step: 1 }
    writeFileSync(file, `${JSON.stringify(rec1)}\n`)

    const initial = readAllRunRecords(file)
    expect(initial).toEqual([rec1])

    const rec2 = { lane: 'opencode', step: 2 }
    writeFileSync(file, `${JSON.stringify(rec2)}\n`)
    const past = new Date(Date.now() - 60000)
    utimesSync(file, past, past)

    const afterMtimeBack = readAllRunRecords(file)
    expect(afterMtimeBack).toEqual([rec2])
  })

  it('hands every caller the same frozen records, so no caller can change the cache', () => {
    const folder = tempDir()
    const file = join(folder, 'runs.jsonl')
    const rec = { lane: 'opencode', costUsd: 1 }
    writeFileSync(file, `${JSON.stringify(rec)}\n`)

    const callerOne = readAllRunRecords(file)
    expect(callerOne).toEqual([rec])

    expect(() => callerOne.push({ lane: 'rogue', costUsd: 999 })).toThrow()
    expect(() => { callerOne[0].costUsd = 999 }).toThrow()

    const callerTwo = readAllRunRecords(file)
    expect(callerTwo).toEqual([rec])
    expect(callerTwo).toBe(callerOne)
  })

  it('shares the same cache between readAllRunRecords and lane costs cachedRunRecords', () => {
    const folder = tempDir()
    const file = join(folder, 'runs.jsonl')
    const rec = { lane: 'opencode', costUsd: 0.5 }
    writeFileSync(file, `${JSON.stringify(rec)}\n`)

    const fromRuns = readAllRunRecords(file)
    const fromLaneCosts = cachedRunRecordsLaneCosts(file)

    expect(fromRuns).toEqual([rec])
    expect(fromLaneCosts).toEqual([rec])
    expect(fromRuns).toBe(fromLaneCosts)

    const rec2 = { lane: 'opencode2', costUsd: 0.25 }
    appendFileSync(file, `${JSON.stringify(rec2)}\n`)

    const updatedFromLaneCosts = cachedRunRecordsLaneCosts(file)
    expect(updatedFromLaneCosts).toEqual([rec, rec2])
  })

  it('reads a 10 MB unread delta in chunks across cut lines and still appends as the file grows', () => {
    const folder = tempDir()
    const file = join(folder, 'runs.jsonl')
    const seed = { lane: 'seed', step: 0 }
    writeFileSync(file, `${JSON.stringify(seed)}\n`)
    expect(readAllRunRecords(file)).toEqual([seed])

    const filler = 'x'.repeat(2000)
    const parts = []
    let bytes = 0
    let seq = 1
    const pushLine = (record) => {
      const line = `${JSON.stringify(record)}\n`
      parts.push(line)
      bytes += Buffer.byteLength(line)
    }

    while (bytes + 2100 < RUN_READ_CHUNK_BYTES - 100) {
      pushLine({ lane: 'opencode', seq: seq++, note: filler })
    }
    const gapToFirstEdge = RUN_READ_CHUNK_BYTES - bytes - 25
    pushLine({ lane: 'pad', seq: seq++, pad: 'p'.repeat(Math.max(1, gapToFirstEdge - 36)) })
    const firstEdgeStart = bytes
    pushLine({ lane: 'edge1', seq: seq++, note: 'cut-across-first-4mb-chunk-boundary-' + 'y'.repeat(120) })
    const firstEdgeEnd = bytes
    expect(firstEdgeStart).toBeLessThan(RUN_READ_CHUNK_BYTES)
    expect(firstEdgeEnd).toBeGreaterThan(RUN_READ_CHUNK_BYTES)

    while (bytes + 2100 < 2 * RUN_READ_CHUNK_BYTES - 100) {
      pushLine({ lane: 'opencode', seq: seq++, note: filler })
    }
    const remToSecondEdge = 2 * RUN_READ_CHUNK_BYTES - bytes
    const padBase = Buffer.byteLength(`${JSON.stringify({ lane: 'p', p: '' })}\n`)
    const utf8Target = Buffer.byteLength('{"lane":"utf8","note":"') + 1
    pushLine({ lane: 'p', p: 'a'.repeat(remToSecondEdge - utf8Target - padBase) })
    expect(2 * RUN_READ_CHUNK_BYTES - bytes).toBe(utf8Target)
    const secondEdgeStart = bytes
    pushLine({ lane: 'utf8', note: '\u4e2d'.repeat(20) })
    const secondEdgeEnd = bytes
    expect(secondEdgeStart).toBeLessThan(2 * RUN_READ_CHUNK_BYTES)
    expect(secondEdgeEnd).toBeGreaterThan(2 * RUN_READ_CHUNK_BYTES)

    while (bytes <= 10 * 1024 * 1024) {
      pushLine({ lane: 'opencode', seq: seq++, note: filler })
    }

    const delta = parts.join('')
    expect(Buffer.byteLength(delta)).toBeGreaterThan(10 * 1024 * 1024)
    appendFileSync(file, delta)

    const chunked = readAllRunRecords(file)
    const oneRead = readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line))

    expect(chunked).toEqual(oneRead)

    const tail = { lane: 'after', seq: seq++ }
    appendFileSync(file, `${JSON.stringify(tail)}\n`)
    const afterGrow = readAllRunRecords(file)
    expect(afterGrow.length).toBe(oneRead.length + 1)
    expect(afterGrow.at(-1)).toEqual(tail)
  })
})

describe('main subjects cache', () => {
  it('runs one git log for calls within 30 seconds and reads again after that', async () => {
    let time = 1000
    let calls = 0
    const run = async () => {
      calls += 1
      return `abcdef${calls} 2026-11-21T00:00:00Z 0.1.402: Merge P648 and P649, plain names\n`
    }

    const firstPromise = readMainSubjects({ now: () => time, run })
    time = 15000
    const secondPromise = readMainSubjects({ now: () => time, run })
    expect(secondPromise).toBe(firstPromise)

    const [first, second] = await Promise.all([firstPromise, secondPromise])
    expect(calls).toBe(1)
    expect(first).toEqual([{ hash: 'abcdef1', committedAt: '2026-11-21T00:00:00Z', subject: '0.1.402: Merge P648 and P649, plain names' }])
    expect(second).toEqual(first)

    time = 30999
    expect(await readMainSubjects({ now: () => time, run })).toEqual(first)
    expect(calls).toBe(1)

    time = 31000
    const third = await readMainSubjects({ now: () => time, run })
    expect(calls).toBe(2)
    expect(third[0].hash).toBe('abcdef2')
  })

  it('does not keep an empty answer when git fails', async () => {
    let time = 1000
    let calls = 0
    const run = async () => {
      calls += 1
      return calls === 1 ? null : 'abcdef2 2026-11-21T00:00:00Z 0.1.402: Merge U167, the menu\n'
    }

    expect(await readMainSubjects({ now: () => time, run })).toEqual([])
    expect(calls).toBe(1)

    time = 2000
    const next = await readMainSubjects({ now: () => time, run })
    expect(calls).toBe(2)
    expect(next).toEqual([{ hash: 'abcdef2', committedAt: '2026-11-21T00:00:00Z', subject: '0.1.402: Merge U167, the menu' }])
  })
})

function writeLine(path, id) {
  return `${JSON.stringify({ type: 'tool_use', part: { id, tool: 'write', state: { status: 'completed', input: { filePath: path } } } })}\n`
}

function writeHoldRunner(dir) {
  const path = join(dir, 'hold-runner.mjs')
  writeFileSync(
    path,
    [
      "import { existsSync, writeFileSync } from 'node:fs'",
      "import { join } from 'node:path'",
      'const args = process.argv.slice(2)',
      'if (args[0] === "--stop") process.exit(0)',
      'const lane = args[0]',
      'const value = (flag) => { const at = args.indexOf(flag); return at === -1 ? "" : args[at + 1] ?? "" }',
      'const runs = process.env.MACHINEROOM_RUNS',
      'const spec = JSON.parse(process.env.HOLD_SPEC)',
      'writeFileSync(join(runs, `${spec.logName}.meta.json`), JSON.stringify({ lane, project: value("--project") }))',
      'writeFileSync(join(runs, `${spec.logName}.log`), spec.logContent)',
      'writeFileSync(join(runs, `${lane}.lock`), JSON.stringify({ pid: process.pid, folder: value("--project"), startedAt: value("--started-at"), log: `${spec.logName}.log` }) + "\\n")',
      'while (!existsSync(spec.release)) await new Promise((done) => setTimeout(done, 25))',
    ].join('\n')
  )
  return path
}

describe('live touched cache', () => {
  it('summarizes only the appended bytes of a growing log and the whole log after it shrinks', async () => {
    const base = tempDir('mr-touched-cache-')
    const project = join(base, 'project')
    const runs = join(base, 'runs')
    const release = join(base, 'release')
    mkdirSync(project, { recursive: true })
    mkdirSync(runs, { recursive: true })
    const lanesFile = join(base, 'lanes.json')
    writeFileSync(lanesFile, JSON.stringify({ opencode: { name: 'OpenCode', cli: { harness: 'opencode', bin: 'opencode', model: 'm' } } }))
    writeActiveLanes(activeLanesFileFor(project, runs), ['opencode'])
    vi.stubEnv('HOLD_SPEC', JSON.stringify({ logName: 'opencode-grow', logContent: writeLine('src/a.js', 'w1'), release }))
    cleanups.push(() => vi.unstubAllEnvs())
    const summarize = vi.fn(summarizeRun)
    let answer = null
    const api = createRunsApi({
      resolveOwner: fakeResolveOwner,
      projectRoot: project,
      briefsDir: base,
      lanesFile,
      runsFolder: runs,
      runnerCommand: { file: process.execPath, args: [writeHoldRunner(base)] },
      activeLanes: { isChosen: () => true, isLaneActive: () => true, isLaneHidden: () => false },
      summarize,
      sendJson: (_req, _res, status, body) => {
        answer = { status, body }
      },
      readJsonBody: async () => ({ lane: 'opencode', task: 'Work.', allowDirty: true, confirmed: true }),
    })
    cleanups.push(() => {
      writeFileSync(release, 'done')
      api.stopAll()
    })
    const get = () => api.handle({ method: 'GET', headers: {} }, {}, new URL('http://127.0.0.1/api/control/runs'))
    await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/control/runs'))
    await waitFor(async () => {
      await get()
      return Array.isArray(answer?.body?.running?.[0]?.touched)
    }, { what: 'first touched answer' })
    expect(answer.body.running[0].touched).toEqual(['src/a.js'])

    const log = join(runs, 'opencode-grow.log')
    appendFileSync(log, writeLine('src/b.js', 'w2'))
    await get()
    expect(answer.body.running[0].touched).toEqual(['src/a.js', 'src/b.js'])
    expect(summarize.mock.calls.at(-1)[0].log).toBe(writeLine('src/b.js', 'w2'))

    writeFileSync(log, writeLine('src/c.js', 'w3'))
    await get()
    expect(answer.body.running[0].touched).toEqual(['src/c.js'])
    expect(summarize.mock.calls.at(-1)[0].log).toBe(writeLine('src/c.js', 'w3'))
  })

  it('keeps the capped partial list without rereading from byte 0 after 50 files', async () => {
    const base = tempDir('mr-touched-cut-')
    const project = join(base, 'project')
    const runs = join(base, 'runs')
    const release = join(base, 'release')
    mkdirSync(project, { recursive: true })
    mkdirSync(runs, { recursive: true })
    const lanesFile = join(base, 'lanes.json')
    writeFileSync(lanesFile, JSON.stringify({ opencode: { name: 'OpenCode', cli: { harness: 'opencode', bin: 'opencode', model: 'm' } } }))
    writeActiveLanes(activeLanesFileFor(project, runs), ['opencode'])
    const first51 = Array.from({ length: 51 }, (_, index) => `src/f${String(index + 1).padStart(2, '0')}.js`)
    vi.stubEnv('HOLD_SPEC', JSON.stringify({ logName: 'opencode-cut', logContent: first51.map((file, index) => writeLine(file, `w${index + 1}`)).join(''), release }))
    cleanups.push(() => vi.unstubAllEnvs())
    const summarize = vi.fn(summarizeRun)
    let answer = null
    const api = createRunsApi({
      resolveOwner: fakeResolveOwner,
      projectRoot: project,
      briefsDir: base,
      lanesFile,
      runsFolder: runs,
      runnerCommand: { file: process.execPath, args: [writeHoldRunner(base)] },
      activeLanes: { isChosen: () => true, isLaneActive: () => true, isLaneHidden: () => false },
      summarize,
      sendJson: (_req, _res, status, body) => {
        answer = { status, body }
      },
      readJsonBody: async () => ({ lane: 'opencode', task: 'Work.', allowDirty: true, confirmed: true }),
    })
    cleanups.push(() => {
      writeFileSync(release, 'done')
      api.stopAll()
    })
    const get = () => api.handle({ method: 'GET', headers: {} }, {}, new URL('http://127.0.0.1/api/control/runs'))
    await api.handle({ method: 'POST', headers: fakeOwnerHeaders }, {}, new URL('http://127.0.0.1/api/control/runs'))
    await waitFor(async () => {
      await get()
      return Array.isArray(answer?.body?.running?.[0]?.touched)
    }, { what: 'capped touched answer' })
    expect(answer.body.running[0].touched).toEqual(first51.slice(0, 50))
    expect(answer.body.running[0].touchedPartial).toBe(true)

    const callsBefore = summarize.mock.calls.length
    const log = join(runs, 'opencode-cut.log')
    appendFileSync(log, writeLine('src/f52.js', 'w52'))
    await get()
    expect(answer.body.running[0].touched).toEqual(first51.slice(0, 50))
    expect(answer.body.running[0].touchedPartial).toBe(true)
    expect(summarize.mock.calls.length).toBe(callsBefore)

    writeFileSync(log, writeLine('src/reset.js', 'wr'))
    await get()
    expect(answer.body.running[0].touched).toEqual(['src/reset.js'])
    expect(answer.body.running[0].touchedPartial).toBeUndefined()
  })
})
