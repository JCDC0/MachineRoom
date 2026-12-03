import { toAgents } from './source.js'
import { FOLDER_SHAPE, FOLDER_SHAPE_ACCEPT, readFileList, readTreeVersion, rememberTreeVersion, treeVersionFor } from './tree.js'

const treeStarts = new Map()

function readTreeStart(data) {
  return typeof data?.start === 'string' && data.start !== '' ? data.start : null
}

function rememberTreeStart(url, start) {
  if (start === null) treeStarts.delete(url)
  else treeStarts.set(url, start)
}

function treeStartFor(url) {
  return treeStarts.get(url) ?? null
}

async function getJson(fetchImpl, url, init) {
  const response = await fetchImpl(url, init)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.json()
}

export async function discoverBridge({ url, root, fetchImpl = fetch }) {
  const [agents, raw] = await Promise.all([
    getJson(fetchImpl, `${url}/api/agents`),
    getJson(fetchImpl, `${url}/api/tree`, { headers: { Accept: FOLDER_SHAPE_ACCEPT } }),
  ])
  const tree = readFileList(raw)
  if (tree.error) throw new Error(tree.error)
  const version = readTreeVersion(raw)
  rememberTreeVersion(url, version)
  rememberTreeStart(url, readTreeStart(raw))
  const rootPath = typeof raw.rootPath === 'string' && raw.rootPath !== '' ? raw.rootPath : null
  return { agents: toAgents(agents), rootName: root ?? tree.root, rootPath, files: tree.files, version }
}

export const REOPEN_START = 1000
export const REOPEN_LIMIT = 15000

export function createNoticeRelay() {
  const listeners = new Set()
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    push(notice) {
      for (const listener of [...listeners]) listener(notice)
    },
  }
}

export function openBridge({ url, since, onFrame, onTree, onStatus, onReset = () => {}, onNotice = () => {}, EventSourceImpl = EventSource, fetchImpl = fetch, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let source = null
  let timer = null
  let delay = REOPEN_START
  let closed = false
  let lastId = null
  let cursor = Number.isInteger(since) && since >= 0 ? since : null
  let bridgeStart = treeStartFor(url)
  let pendingTree = null

  function treeCursor() {
    const version = cursor ?? treeVersionFor(url)
    if (version === undefined) return ''
    return bridgeStart === null ? `&since=${version}` : `&since=${bridgeStart}:${version}`
  }

  function cancelTreeFetch() {
    pendingTree?.controller.abort()
    pendingTree = null
  }

  function applyTree(tree, start) {
    if (start !== null && start === bridgeStart && cursor !== null && tree.version <= cursor) return
    onTree(tree)
    if (start !== null) {
      bridgeStart = start
      rememberTreeStart(url, start)
    }
    if (Number.isInteger(tree.version)) {
      cursor = cursor === null || tree.full ? tree.version : Math.max(cursor, tree.version)
      rememberTreeVersion(url, cursor)
    }
  }

  function open() {
    timer = null
    onStatus('connecting')
    const openedWith = treeCursor()
    const after = lastId === null ? 'history=1' : `after=${encodeURIComponent(lastId)}`
    const current = new EventSourceImpl(`${url}/events?${after}&tree=${FOLDER_SHAPE}${openedWith}`)
    source = current
    current.onopen = () => {
      delay = REOPEN_START
      onStatus('live')
    }
    function reopen() {
      current.close()
      timer = setTimer(open, delay)
      delay = Math.min(delay * 2, REOPEN_LIMIT)
    }
    current.onerror = () => {
      if (closed || timer !== null || source !== current) return
      cancelTreeFetch()
      const disconnected = current.readyState === 2
      onStatus(disconnected ? 'disconnected' : 'reconnecting')
      if (disconnected || openedWith !== treeCursor()) reopen()
    }
    current.addEventListener('reset', (event) => {
      let data = {}
      try {
        data = JSON.parse(event.data)
      } catch {}
      const start = readTreeStart(data)
      lastId = start === null ? null : `${start}:0`
      onReset(data)
    })
    current.addEventListener('frame', (event) => {
      let frame
      try {
        frame = JSON.parse(event.data)
      } catch {
        return
      }
      const id = typeof event.lastEventId === 'string' && event.lastEventId !== '' ? event.lastEventId : frame?.id
      if (typeof id === 'string' || typeof id === 'number') lastId = String(id)
      onFrame(frame)
    })
    current.addEventListener('tree', (event) => {
      let data
      try {
        data = JSON.parse(event.data)
      } catch {
        return
      }
      const tree = readFileList(data)
      if (tree.error) return
      const start = readTreeStart(data)
      if (pendingTree && start === pendingTree.start && tree.version !== undefined) {
        pendingTree.version = Math.max(pendingTree.version, tree.version)
        return
      }
      cancelTreeFetch()
      applyTree(tree, start)
    })
    current.addEventListener('tree-fetch', async (event) => {
      let data
      try {
        data = JSON.parse(event.data)
      } catch {
        return
      }
      const start = readTreeStart(data)
      const version = readTreeVersion(data)
      if (start === null || version === null || (start === bridgeStart && cursor !== null && version <= cursor)) return
      if (pendingTree?.start === start) {
        pendingTree.version = Math.max(pendingTree.version, version)
        return
      }
      cancelTreeFetch()
      if (treeCursor() === '') cursor = 0
      const controller = new AbortController()
      const request = { start, version, controller }
      pendingTree = request
      try {
        let raw
        do {
          const target = request.version
          raw = await getJson(fetchImpl, `${url}/api/tree`, {
            headers: { Accept: FOLDER_SHAPE_ACCEPT },
            signal: controller.signal,
          })
          if (pendingTree !== request) return
          if (readTreeStart(raw) !== start || readTreeVersion(raw) === null || raw.version < target) {
            throw new Error('The bridge sent an older tree than it announced.')
          }
        } while (raw.version < request.version)
        const tree = readFileList(raw)
        if (tree.error) throw new Error(tree.error)
        pendingTree = null
        applyTree({ ...tree, full: true }, start)
      } catch {
        if (pendingTree !== request) return
        pendingTree = null
        onStatus('reconnecting')
        reopen()
      }
    })
    current.addEventListener('change', (event) => {
      let notice
      try {
        notice = JSON.parse(event.data)
      } catch {
        return
      }
      onNotice(notice)
    })
  }

  open()

  return {
    close() {
      closed = true
      cancelTreeFetch()
      if (timer !== null) clearTimer(timer)
      timer = null
      source?.close()
    },
  }
}

export async function probeLive({ bridge, fetchImpl = fetch, timeoutMs = 1500 }) {
  if (!bridge) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    await getJson(fetchImpl, `${bridge}/api/health`, { signal: controller.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
