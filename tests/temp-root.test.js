import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { Worker, threadId } from 'node:worker_threads'
import { afterAll, describe, expect, it } from 'vitest'
import cleanTemp, { cleanTempRoot, staleFolders } from './helpers/cleanTemp.js'
import { TEMP_ROOT, makeTempDir } from './helpers/tempRoot.js'

const made = []

function track(dir) {
  made.push(dir)
  return dir
}

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

describe('makeTempDir', () => {
  it('puts the folder under the root in the process and thread folder', () => {
    const dir = track(makeTempDir('temp-root-'))
    expect(dirname(dir)).toBe(realpathSync.native(join(TEMP_ROOT, `${process.pid}-${threadId}`)))
    expect(existsSync(dir)).toBe(true)
    expect(basename(dir).startsWith('temp-root-')).toBe(true)
  })

  it('gives a new folder for each call', () => {
    const first = track(makeTempDir('temp-root-'))
    const second = track(makeTempDir('temp-root-'))
    expect(first).not.toBe(second)
    expect(existsSync(first)).toBe(true)
    expect(existsSync(second)).toBe(true)
  })
})

describe('testRunsFolder', () => {
  it('gives each worker thread a different runs folder', async () => {
    const root = track(makeTempDir('temp-root-workers-'))
    const workerSource = `
      const { parentPort, workerData } = require('node:worker_threads')
      import(workerData.module).then(({ testRunsFolder }) => {
        parentPort.postMessage(testRunsFolder(process.pid, workerData.root))
      })
    `
    const runWorker = () => new Promise((resolve, reject) => {
      const worker = new Worker(workerSource, {
        eval: true,
        workerData: { module: new URL('./helpers/tempRoot.js', import.meta.url).href, root },
      })
      let folder
      worker.on('message', (value) => { folder = value })
      worker.on('error', reject)
      worker.on('exit', (code) => code === 0 && folder ? resolve(folder) : reject(new Error(`Worker exited with code ${code}`)))
    })
    const [first, second] = await Promise.all([runWorker(), runWorker()])
    expect(first).not.toBe(second)
    expect(dirname(first)).toMatch(new RegExp(`[\\\\/]${process.pid}-[0-9]+$`))
    expect(dirname(second)).toMatch(new RegExp(`[\\\\/]${process.pid}-[0-9]+$`))
  })
})

describe('staleFolders', () => {
  it('deletes the folders of dead processes and keeps the live and unreadable names', () => {
    const names = ['100', '200', 'live', 'abc', '12x', '', '-4', '0']
    const alive = (pid) => pid === 200
    expect(staleFolders(names, alive)).toEqual(['100'])
  })

  it('checks thread folders by process id', () => {
    expect(staleFolders(['100-3', '200-3'], (pid) => pid === 200)).toEqual(['100-3'])
  })

  it('keeps a name whose check throws', () => {
    const alive = () => {
      throw new Error('no answer')
    }
    expect(staleFolders(['100'], alive)).toEqual([])
  })
})

describe('cleanTempRoot', () => {
  it('removes only the dead folders under the given root', () => {
    const root = track(makeTempDir('temp-root-clean-'))
    const dead = join(root, '4100')
    const live = join(root, '4200')
    const odd = join(root, 'notes')
    for (const dir of [dead, live, odd]) track(dir)
    for (const dir of [dead, live, odd]) mkdirSync(dir, { recursive: true })
    const removed = cleanTempRoot(root, (pid) => pid === 4200)
    expect(removed).toEqual(['4100'])
    expect(existsSync(dead)).toBe(false)
    expect(existsSync(live)).toBe(true)
    expect(existsSync(odd)).toBe(true)
  })
})

describe('global temp cleanup', () => {
  it('removes this process thread folders and keeps another live process folder', () => {
    const root = track(makeTempDir('temp-root-teardown-'))
    const own = [join(root, `${process.pid}-1`), join(root, `${process.pid}-2`)]
    const other = join(root, `${process.ppid}-1`)
    for (const dir of [...own, other]) mkdirSync(dir, { recursive: true })

    const teardown = cleanTemp(undefined, root)
    teardown()

    for (const dir of own) expect(existsSync(dir)).toBe(false)
    expect(existsSync(other)).toBe(true)
  })
})

it('registers temp cleanup as Vitest global setup', async () => {
  const config = (await import('../vite.config.js')).default
  expect(config.test.globalSetup).toContain('./tests/helpers/cleanTemp.js')
})
