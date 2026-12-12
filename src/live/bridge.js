import { ownerSession } from '../control/ownerSession.js'
import { toAgents } from './source.js'
import { FOLDER_SHAPE, FOLDER_SHAPE_ACCEPT, readFileList, readTreeVersion, rememberTreeVersion, treeVersionFor } from './tree.js'

const treeStarts = new Map()
const bridgeStarts = new Map()

function readTreeStart(data) {
  return typeof data?.start === 'string' && data.start !== '' ? data.start : null
}

function noteBridgeStart(url, start) {
  if (start === null) return
  const key = String(url ?? '').replace(/\/+$/, '')
  const previous = bridgeStarts.get(key) ?? null
  bridgeStarts.set(key, start)
  if (previous !== null && previous !== start) ownerSession.lock()
}

function treeNotice(event) {
  try {
    const data = JSON.parse(event.data)
    const start = readTreeStart(data)
    const version = readTreeVersion(data)
    return start === null || version === null ? null : { start, version }
  } catch {
    return null
  }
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
  const start = readTreeStart(raw)
  rememberTreeVersion(url, version)
  rememberTreeStart(url, start)
  noteBridgeStart(url, start)
  const rootPath = typeof raw.rootPath === 'string' && raw.rootPath !== '' ? raw.rootPath : null
  return { agents: toAgents(agents), rootName: root ?? tree.root, rootPath, files: tree.files, version }
}

export const REOPEN_START = 1000
export const REOPEN_LIMIT = 15000
const TREE_FETCH_TIMEOUT = 15000
const TREE_BUFFER_FRAMES = 2000
const TREE_BUFFER_BYTES = 4 * 1024 * 1024

export const RECONNECT_TOPICS = ['agents', 'issues', 'liveRuns', 'runs', 'family', 'orchestrator', 'harnesses', 'git', 'costs', 'network', 'keys', 'comments', 'approvals']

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
  let wasLive = false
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

  function disconnect() {
    const current = source
    source = null
    current?.close()
  }

  function scheduleOpen() {
    if (closed) return
    timer = setTimer(open, delay)
    delay = Math.min(delay * 2, REOPEN_LIMIT)
  }

  function applyTree(tree, start) {
    if (start !== null && start === bridgeStart && cursor !== null) {
      if (tree.version === cursor || (!tree.full && tree.version < cursor)) return
    }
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
    const frameStart = typeof event.lastEventId === 'string' ? /^([^:]+):\d+$/.exec(event.lastEventId)?.[1] ?? null : null
    if (frameStart) noteBridgeStart(url, frameStart)
    const id = typeof event.lastEventId === 'string' && event.lastEventId !== '' ? event.lastEventId : frame?.id
    const known = typeof id === 'string' || typeof id === 'number'
    if (known) lastId = String(id)
    onFrame(frame, known ? String(id) : null)
  }

  function deliverTree(event) {
    let data
    try {
      data = JSON.parse(event.data)
    } catch {
      return
    }
    const start = readTreeStart(data)
    noteBridgeStart(url, start)
    const tree = readFileList(data)
    if (!tree.error) applyTree(tree, start)
  }

  function needsTree(start, version) {
    return start !== bridgeStart || version !== cursor
  }

  function bufferTreeEvent(request, type, event, notice) {
    if (type === 'frame' && request.frames === TREE_BUFFER_FRAMES) return false
    const data = notice ? JSON.stringify(notice) : event.data
    if (request.bytes + data.length > TREE_BUFFER_BYTES) return false
    const bytes = Math.max(1, byteEncoder.encode(data).byteLength)
    if (request.bytes + bytes > TREE_BUFFER_BYTES) return false
    request.events.push({ type, event, notice, bytes })
    request.bytes += bytes
    if (type === 'frame') request.frames += 1
    return true
  }

  async function readRecoveryTree({ start, version }, signal) {
    const target = `${url}/api/tree?at=${encodeURIComponent(`${start}:${version}`)}`
    const response = await fetchImpl(target, { headers: { Accept: FOLDER_SHAPE_ACCEPT }, signal })
    if (response.status === 410) return null
    if (!response.ok) throw new Error(`${target} answered ${response.status}`)
    return response.json()
  }

  function resetRecovery() {
    cancelTreeFetch()
    resetNeeded = true
    disconnect()
    onStatus('reconnecting')
    scheduleOpen()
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
      const raw = await Promise.race([readRecoveryTree(request, controller.signal), aborted])
      if (pendingTree !== request) return
      const version = readTreeVersion(raw)
      const start = readTreeStart(raw)
      noteBridgeStart(url, start)
      if (raw === null || (start !== null && start !== request.start) || version > request.version) {
        resetRecovery()
        return
      }
      tree = readFileList(raw)
      if (start !== request.start || version !== request.version || tree.error) throw new Error('The bridge sent an invalid recovery tree.')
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
    if (source === null) scheduleOpen()
    else delay = REOPEN_START
  }

  function open() {
    timer = null
    onStatus('connecting')
    const openedWith = resetNeeded ? '&since=0' : treeCursor()
    const after = resetNeeded ? 'after=reset' : lastId === null ? 'history=1' : `after=${encodeURIComponent(lastId)}`
    const current = new EventSourceImpl(`${url}/events?${after}&tree=${FOLDER_SHAPE}&treeFetch=1${openedWith}`)
    let opened = false
    source = current
    current.onopen = () => {
      if (source !== current) return
      opened = true
      onStatus('live')
      if (wasLive) for (const topic of RECONNECT_TOPICS) onNotice({ topic })
      wasLive = true
    }
    current.onerror = () => {
      if (closed || timer !== null || source !== current) return
      const disconnected = current.readyState === 2
      onStatus(disconnected ? 'disconnected' : 'reconnecting')
      if (pendingTree) {
        disconnect()
      } else if (disconnected || resetNeeded || openedWith !== treeCursor()) {
        if (opened && !resetNeeded) delay = REOPEN_START
        disconnect()
        scheduleOpen()
      }
    }
    function pauseForTree() {
      disconnect()
      onStatus('reconnecting')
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
      noteBridgeStart(url, start)
      lastId = start === null ? null : `${start}:0`
      onReset(data)
    })
    current.addEventListener('frame', (event) => {
      if (source !== current) return
      if (pendingTree) {
        if (!bufferTreeEvent(pendingTree, 'frame', event)) pauseForTree()
      } else {
        deliverFrame(event)
      }
    })
    current.addEventListener('tree', (event) => {
      if (source !== current) return
      if (!pendingTree) {
        deliverTree(event)
      } else if (!bufferTreeEvent(pendingTree, 'tree', event)) {
        const notice = treeNotice(event)
        if (!notice || !bufferTreeEvent(pendingTree, 'tree-fetch', null, notice)) pauseForTree()
      }
    })
    current.addEventListener('tree-fetch', (event) => {
      if (source !== current) return
      const notice = treeNotice(event)
      if (!notice) return
      noteBridgeStart(url, notice.start)
      if (pendingTree) {
        if (!bufferTreeEvent(pendingTree, 'tree-fetch', null, notice)) pauseForTree()
        return
      }
      if (!needsTree(notice.start, notice.version)) return
      pendingTree = { ...notice, events: [], bytes: 0, frames: 0, delay: REOPEN_START, timer: null, controller: null }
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
      disconnect()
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
