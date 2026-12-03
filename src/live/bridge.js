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
const TREE_FETCH_TIMEOUT = 15000
const TREE_BUFFER_FRAMES = 2000
const TREE_BUFFER_BYTES = 4 * 1024 * 1024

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
  let resetNeeded = false
  const byteEncoder = new TextEncoder()

  function treeCursor() {
    const version = cursor ?? treeVersionFor(url)
    if (version === undefined) return ''
    return bridgeStart === null ? `&since=${version}` : `&since=${bridgeStart}:${version}`
  }

  function cancelTreeFetch() {
    const request = pendingTree
    pendingTree = null
    if (!request) return
    if (request.timer !== null) clearTimer(request.timer)
    request.controller?.abort()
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

  function deliverFrame(event) {
    let frame
    try {
      frame = JSON.parse(event.data)
    } catch {
      return
    }
    const id = typeof event.lastEventId === 'string' && event.lastEventId !== '' ? event.lastEventId : frame?.id
    if (typeof id === 'string' || typeof id === 'number') lastId = String(id)
    onFrame(frame)
  }

  function deliverTree(event) {
    let data
    try {
      data = JSON.parse(event.data)
    } catch {
      return
    }
    const tree = readFileList(data)
    if (!tree.error) applyTree(tree, readTreeStart(data))
  }

  function needsTree(start, version) {
    return start !== bridgeStart || cursor === null || version > cursor
  }

  function bufferTreeEvent(request, type, event, notice) {
    if (type === 'frame' && request.frames === TREE_BUFFER_FRAMES) return false
    if (request.bytes + event.data.length > TREE_BUFFER_BYTES) return false
    const bytes = Math.max(1, byteEncoder.encode(event.data).byteLength)
    if (request.bytes + bytes > TREE_BUFFER_BYTES) return false
    request.events.push({ type, event, notice, bytes })
    request.bytes += bytes
    if (type === 'frame') request.frames += 1
    return true
  }

  async function fetchTree(request) {
    const controller = new AbortController()
    request.controller = controller
    const deadline = setTimer(() => controller.abort(), TREE_FETCH_TIMEOUT)
    request.timer = deadline
    const aborted = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
    })
    let tree
    try {
      const raw = await Promise.race([
        getJson(fetchImpl, `${url}/api/tree`, {
          headers: { Accept: FOLDER_SHAPE_ACCEPT },
          signal: controller.signal,
        }),
        aborted,
      ])
      if (pendingTree !== request) return
      const version = readTreeVersion(raw)
      tree = readFileList(raw)
      if (readTreeStart(raw) !== request.start || version === null || version < request.version || tree.error) throw new Error('The bridge sent an invalid recovery tree.')
    } catch {
      if (pendingTree !== request) return
      request.controller = null
      request.timer = setTimer(() => fetchTree(request), request.delay)
      request.delay = Math.min(request.delay * 2, REOPEN_LIMIT)
      return
    } finally {
      clearTimer(deadline)
    }
    request.controller = null
    request.timer = null
    request.delay = REOPEN_START
    applyTree({ ...tree, full: true }, request.start)
    for (const [index, item] of request.events.entries()) {
      if (pendingTree !== request) return
      request.bytes -= item.bytes
      if (item.type === 'frame') {
        request.frames -= 1
        deliverFrame(item.event)
      } else if (item.type === 'tree') {
        deliverTree(item.event)
      } else if (needsTree(item.notice.start, item.notice.version)) {
        request.start = item.notice.start
        request.version = item.notice.version
        request.events = request.events.slice(index + 1)
        return fetchTree(request)
      }
    }
    pendingTree = null
  }

  function open() {
    timer = null
    onStatus('connecting')
    const openedWith = resetNeeded ? '&since=0' : treeCursor()
    const after = resetNeeded ? 'after=reset' : lastId === null ? 'history=1' : `after=${encodeURIComponent(lastId)}`
    const current = new EventSourceImpl(`${url}/events?${after}&tree=${FOLDER_SHAPE}&treeFetch=1${openedWith}`)
    source = current
    current.onopen = () => {
      if (source !== current) return
      delay = REOPEN_START
      onStatus('live')
    }
    function reopen() {
      if (source !== current) return
      source = null
      current.close()
      timer = setTimer(open, delay)
      delay = Math.min(delay * 2, REOPEN_LIMIT)
    }
    current.onerror = () => {
      if (closed || timer !== null || source !== current) return
      const recovering = pendingTree !== null
      cancelTreeFetch()
      const disconnected = current.readyState === 2
      onStatus(disconnected ? 'disconnected' : 'reconnecting')
      if (disconnected || recovering || resetNeeded || openedWith !== treeCursor()) reopen()
    }
    function bufferOrReset(type, event, notice) {
      if (bufferTreeEvent(pendingTree, type, event, notice)) return
      cancelTreeFetch()
      resetNeeded = true
      onStatus('reconnecting')
      reopen()
    }
    current.addEventListener('reset', (event) => {
      if (source !== current) return
      cancelTreeFetch()
      resetNeeded = false
      let data = {}
      try {
        data = JSON.parse(event.data)
      } catch {}
      const start = readTreeStart(data)
      lastId = start === null ? null : `${start}:0`
      onReset(data)
    })
    current.addEventListener('frame', (event) => {
      if (source !== current) return
      if (pendingTree) bufferOrReset('frame', event)
      else deliverFrame(event)
    })
    current.addEventListener('tree', (event) => {
      if (source !== current) return
      if (pendingTree) bufferOrReset('tree', event)
      else deliverTree(event)
    })
    current.addEventListener('tree-fetch', (event) => {
      if (source !== current) return
      let data
      try {
        data = JSON.parse(event.data)
      } catch {
        return
      }
      const start = readTreeStart(data)
      const version = readTreeVersion(data)
      if (start === null || version === null || !needsTree(start, version)) return
      if (pendingTree) {
        bufferOrReset('tree-fetch', event, { start, version })
        return
      }
      if (treeCursor() === '') cursor = 0
      pendingTree = { start, version, events: [], bytes: 0, frames: 0, delay: REOPEN_START, timer: null, controller: null }
      return fetchTree(pendingTree)
    })
    current.addEventListener('change', (event) => {
      if (source !== current) return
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
      source = null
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
