import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { threadId } from 'node:worker_threads'

export const TEMP_ROOT = join(tmpdir(), 'machineroom-tests')

const made = new Set()

export function processTempRoot(pid = process.pid, root = TEMP_ROOT) {
  const dir = join(root, `${pid}-${threadId}`)
  if (!made.has(dir)) {
    mkdirSync(dir, { recursive: true })
    made.add(dir)
  }
  return dir
}

export function testRunsFolder(pid = process.pid, root = TEMP_ROOT) {
  const dir = join(processTempRoot(pid, root), 'runs')
  if (!made.has(dir)) {
    mkdirSync(dir, { recursive: true })
    made.add(dir)
  }
  return dir
}

export function testRecordingsFolder(pid = process.pid, root = TEMP_ROOT) {
  const dir = join(processTempRoot(pid, root), 'recordings')
  if (!made.has(dir)) {
    mkdirSync(dir, { recursive: true })
    made.add(dir)
  }
  return dir
}

export function makeTempDir(prefix, root = TEMP_ROOT) {
  // A runner's TEMP can be an 8.3 short path; the code under test resolves the long one.
  return realpathSync.native(mkdtempSync(join(processTempRoot(process.pid, root), prefix)))
}

export function removeTempDir(dir) {
  if (!dir) return
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  } catch (error) {
    console.warn(`Test cleanup could not remove ${basename(dir)} (${error.code ?? error.name}).`)
  }
}
