import { useEffect, useMemo, useRef, useState } from 'react'
import { sandboxSummary } from '../control/modes.js'
import { basename, visibleText } from '../model/paths.js'
import { agentContext, waitingForOwner } from './agentContext.js'
import { orchestratorEntry, orchestratorId } from './agentStrip.js'
import { isOrchestratorAgent } from './agentList.js'
import { chatLines, normalizeChat } from './orchestratorChat.js'
import { modelName } from './modelRefresh.js'
import { useOwnerRead } from './ModelRefresh.jsx'
import { pollWhileVisible } from './pageVisibility.js'
import { subscribeToNotices } from './panels/notices.js'
import { OPEN_CHAT_EVENT } from './transportOrchestrators.js'
import {
  CONTEXT_NOT_REPORTED,
  agentStateWord,
  breadcrumbRows,
  cutPath,
  effortForAgent,
  explorerMoreText,
  explorerView,
  formatBytes,
  formatTime,
  gitChangesView,
  gitGraphView,
  inspectTarget,
  internetStatus,
  outsidePathView,
  previewLines,
  touchRows,
} from './inspector.js'
import { shortSha } from './repository.js'

function Row({ label, children }) {
  return (
    <div className="mr-inspector-row">
      <dt>{label}</dt>
      <dd className="mono">{children}</dd>
    </div>
  )
}

function runUsageText(record) {
  const { inputTokens, cachedInputTokens, providers } = record ?? {}
  const parts = []
  if (Number.isFinite(inputTokens) && inputTokens > 0 && Number.isFinite(cachedInputTokens)) {
    parts.push(`cached ${Math.round(cachedInputTokens / inputTokens * 100)}%`)
  }
  const names = Object.entries(providers ?? {})
  if (names.length > 0) {
    const calls = names.map(([name, count]) => `${name} ${count} ${count === 1 ? 'call' : 'calls'}`)
    parts.push(`${names.length} ${names.length === 1 ? 'provider' : 'providers'}: ${calls.join(', ')}`)
  }
  return parts.join(', ')
}

function sameAgent(agent, id) {
  const wanted = String(id ?? '').toLowerCase()
  if (!wanted) return false
  return (
    String(agent?.key ?? '').toLowerCase() === wanted ||
    String(agent?.id ?? '').toLowerCase() === wanted
  )
}

function titleOf(target, lane, tree) {
  if (!target) return ''
  if (target.kind === 'agent') return lane?.name || lane?.key || target.id
  if (target.kind === 'internet') return 'INTERNET'
  if (target.kind === 'git') return 'Repository'
  if (target.kind === 'folder') {
    return target.id === '' ? tree?.rootName || 'Project' : basename(target.id)
  }
  return basename(target.id) || target.id
}

function runningEntryFor(running, ...ids) {
  if (!Array.isArray(running)) return null
  const targets = ids
    .map((id) => String(id ?? '').trim().toLowerCase())
    .filter(Boolean)
  if (targets.length === 0) return null
  return running.find((entry) => targets.includes(String(entry?.lane ?? '').trim().toLowerCase())) ?? null
}

function familyEntry(family, ...ids) {
  if (!Array.isArray(family)) return null
  const targets = ids
    .map((id) => String(id ?? '').trim().toLowerCase())
    .filter(Boolean)
  if (targets.length === 0) return null
  return (
    family.find((row) => {
      if (!row || typeof row !== 'object') return false
      const id = String(row.id ?? '').trim().toLowerCase()
      if (!id) return false
      if (row.kind === 'sub') return targets.includes(`sub-${id}`) || targets.includes(id)
      return targets.includes(id)
    }) ?? null
  )
}

function laneEntryMode(answer, ...ids) {
  const list = Array.isArray(answer?.lanes) ? answer.lanes : []
  const targets = ids
    .map((id) => String(id ?? '').trim().toLowerCase())
    .filter(Boolean)
  if (targets.length === 0) return ''
  const found = list.find((entry) => targets.includes(String(entry?.key ?? '').trim().toLowerCase()))
  return typeof found?.mode === 'string' ? found.mode.trim() : ''
}

function runningWorkInfo(entry, fallbackTask = '') {
  const briefs = Array.isArray(entry?.briefs) ? entry.briefs.filter(Boolean) : []
  if (briefs.length > 0) return { label: 'Briefs', text: briefs.join(' ') }
  if (entry?.queue) {
    const text =
      entry.tasks === 1 && typeof entry?.task === 'string' && entry.task.trim()
        ? entry.task.trim()
        : `${entry.tasks} task${entry.tasks === 1 ? '' : 's'} in order`
    return { label: 'Task', text }
  }
  const task = typeof entry?.task === 'string' && entry.task.trim() ? entry.task.trim() : fallbackTask
  return { label: 'Task', text: task || 'none' }
}

function stopStartedText(startedAt) {
  if (!startedAt) return 'not reported'
  const formatted = formatTime(startedAt, '')
  return formatted && formatted !== startedAt ? `${formatted} (${startedAt})` : startedAt
}

export default function Inspector({
  target = null,
  live = false,
  bridge = false,
  client = null,
  lanes = [],
  working = null,
  costs = null,
  liveRuns = null,
  tasks = null,
  log = null,
  orchestrator = null,
  family = [],
  tree = null,
  touches = [],
  webAgents = [],
  onClose = () => {},
  onSelect = () => {},
  onOpenPath = () => {},
}) {
  const item = inspectTarget(target)
  const roster = Array.isArray(lanes) ? lanes : []
  const lane = useMemo(() => roster.find((agent) => sameAgent(agent, item?.id)) ?? null, [roster, item?.id])
  const subOrchestrator = String(item?.id ?? '').toLowerCase().startsWith('sub-')
  const orchestratorAgent = subOrchestrator || isOrchestratorAgent(lane ?? { key: item?.id, name: item?.id })
  const orchestratorRow = orchestratorAgent
    ? (orchestratorEntry(orchestrator, item?.id) ?? (lane?.key ? orchestratorEntry(orchestrator, lane.key) : null))
    : null
  const agentInput =
    item?.kind === 'agent'
      ? orchestratorAgent
        ? {
            ...(lane ?? {}),
            key: item.id,
            name: lane?.name || item.id,
            orchestrator: true,
            ...(orchestratorRow
              ? {
                  contextTokens: orchestratorRow.contextTokens,
                  contextWindow: orchestratorRow.contextWindow,
                  autocompact: orchestratorRow.autocompact,
                }
              : {}),
          }
        : item.id
      : null
  const context = agentContext({
    agent: agentInput,
    working,
    lanes: roster,
    costs,
    liveRuns,
    tasks,
    log,
    orchestrator: subOrchestrator ? null : orchestrator,
  })
  const outside = useMemo(() => outsidePathView(lane?.outsidePaths?.length ? lane : context), [lane, context])
  const stateWord = agentStateWord({
    status: lane?.status ?? context.status,
    openCalls: lane?.openCalls,
    tool: lane?.tool,
    label: context.command,
  })
  const mainOrchestrator =
    orchestratorAgent && !subOrchestrator && orchestratorId(item?.id).toLowerCase() === 'orchestrator'
  const shownState =
    mainOrchestrator && waitingForOwner(orchestrator)
      ? { word: 'waiting for you', tool: '', command: '' }
      : stateWord
  const effort = effortForAgent({
    key: context.key || item?.id,
    harness: context.harness,
    family,
    orchestrators: orchestrator,
  })

  const owner = useOwnerRead(client)
  const ownerReady = owner.ready
  const [preview, setPreview] = useState(null)
  const [connection, setConnection] = useState(null)
  const [chat, setChat] = useState(null)
  const [runs, setRuns] = useState(null)
  const [lastRuns, setLastRuns] = useState(null)
  const [laneConfig, setLaneConfig] = useState({ target: '', loaded: false, mode: '' })
  const [confirmStop, setConfirmStop] = useState(false)
  const [stoppingRun, setStoppingRun] = useState(false)
  const [stopError, setStopError] = useState('')
  const [git, setGit] = useState(null)
  const [gitError, setGitError] = useState('')
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (item?.kind !== 'file' || !bridge || !client || typeof client.fileInfo !== 'function') {
      setPreview(null)
      return undefined
    }
    if (!ownerReady) { setPreview(null); return undefined }
    let active = true
    setPreview({ loading: true, info: null, error: '' })
    client
      .fileInfo({ path: item.id })
      .then((info) => {
        if (!active) return
        setPreview({ loading: false, info: info && typeof info === 'object' ? info : null, error: '' })
      })
      .catch((failure) => {
        if (!active) return
        setPreview({ loading: false, info: null, error: failure?.message || 'The bridge refused the preview. Check the bridge and try again.' })
      })
    return () => {
      active = false
    }
  }, [item?.kind, item?.id, bridge, client, ownerReady])

  useEffect(() => {
    if (item?.kind !== 'internet' || !bridge || !client || typeof client.network !== 'function') {
      setConnection(null)
      return undefined
    }
    let active = true
    let ticket = 0
    let offline = false
    async function read() {
      ticket += 1
      const mine = ticket
      try {
        const answer = await client.network()
        if (!active || mine !== ticket || offline) return
        setConnection(answer?.online === true)
      } catch {
        if (active && mine === ticket && !offline) setConnection(null)
      }
    }
    function onOffline() {
      offline = true
      ticket += 1
      if (active) setConnection(false)
    }
    function onOnline() {
      offline = false
      read()
    }
    const poll = pollWhileVisible(read, 30000)
    const unsubscribe = client.subscribe?.((notice) => {
      if (notice?.topic === 'network') read()
    })
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      active = false
      poll.stop()
      if (typeof unsubscribe === 'function') unsubscribe()
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [item?.kind, bridge, client])

  useEffect(() => {
    if (item?.kind !== 'git' || !bridge || !client || typeof client.gitState !== 'function') {
      setGit(null)
      setGitError('')
      return undefined
    }
    let active = true
    let ticket = 0
    async function read() {
      ticket += 1
      const mine = ticket
      try {
        const answer = await client.gitState()
        if (!active || mine !== ticket) return
        setGit(answer && typeof answer === 'object' ? answer : null)
        setGitError('')
      } catch (failure) {
        if (!active || mine !== ticket) return
        setGit(null)
        setGitError(failure?.message || 'The bridge refused the repository read. Check the bridge and try again.')
      }
    }
    const poll = pollWhileVisible(read, 10000)
    const unsubscribe = client.subscribe?.((notice) => {
      if (notice?.topic === 'git') read()
    })
    return () => {
      active = false
      poll.stop()
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [item?.kind, bridge, client])

  useEffect(() => {
    if (item?.kind !== 'agent' || !orchestratorAgent || !bridge || !client || typeof client.orchestrator !== 'function') {
      setChat(null)
      return undefined
    }
    let active = true
    let ticket = 0
    const id = orchestratorId(item.id)
    async function read() {
      ticket += 1
      const mine = ticket
      try {
        const answer = await client.orchestrator(id === 'orchestrator' ? undefined : id)
        if (active && mine === ticket) setChat({ chat: normalizeChat(answer), error: '' })
      } catch (failure) {
        if (active && mine === ticket) setChat({ chat: null, error: failure?.message || 'Could not read the chat. Check the bridge and try again.' })
      }
    }
    const poll = pollWhileVisible(read, 10000)
    return () => {
      active = false
      poll.stop()
    }
  }, [item?.kind, item?.id, orchestratorAgent, bridge, client])

  useEffect(() => {
    if (item?.kind !== 'agent' || orchestratorAgent || !bridge || !client || typeof client.runs !== 'function') {
      setRuns(null)
      setLastRuns(null)
      return undefined
    }
    let active = true
    let ticket = 0
    async function readRuns() {
      ticket += 1
      const mine = ticket
      try {
        const answer = await client.runs()
        if (active && mine === ticket) {
          setRuns(Array.isArray(answer?.running) ? answer.running : [])
          setLastRuns(Array.isArray(answer?.last) ? answer.last : [])
        }
      } catch {
        if (active && mine === ticket) {
          setRuns(null)
          setLastRuns(null)
        }
      }
    }
    readRuns()
    const unsubscribe = subscribeToNotices(client, 'runs', readRuns, 50)
    return () => {
      active = false
      unsubscribe()
    }
  }, [item?.kind, item?.id, orchestratorAgent, bridge, client])

  useEffect(() => {
    const targetId = String(item?.id ?? '')
    if (item?.kind !== 'agent' || orchestratorAgent || !bridge || !client || typeof client.lanes !== 'function') {
      setLaneConfig({ target: '', loaded: false, mode: '' })
      return undefined
    }
    setLaneConfig({ target: '', loaded: false, mode: '' })
    let active = true
    let ticket = 0
    async function readLanes() {
      ticket += 1
      const mine = ticket
      try {
        const answer = await client.lanes()
        if (!active || mine !== ticket) return
        setLaneConfig({
          target: targetId,
          loaded: true,
          mode: laneEntryMode(answer, lane?.key, context.key, item?.id),
        })
      } catch {
        if (active && mine === ticket) setLaneConfig({ target: '', loaded: false, mode: '' })
      }
    }
    readLanes()
    const unsubscribe = subscribeToNotices(client, ['agents', 'family'], readLanes, 50)
    return () => {
      active = false
      unsubscribe()
    }
  }, [item?.kind, item?.id, lane?.key, context.key, orchestratorAgent, bridge, client])

  const runningRun = !orchestratorAgent
    ? runningEntryFor(runs, lane?.key, context.key, item?.id)
    : null
  const familyNode = useMemo(
    () => (item?.kind === 'agent' ? familyEntry(family, context.key, lane?.key, item?.id) : null),
    [item?.kind, item?.id, family, context.key, lane?.key]
  )
  const laneConfigFresh = laneConfig.loaded && laneConfig.target === String(item?.id ?? '')
  const sandboxHarness =
    (context.harness && context.harness !== 'not reported' ? context.harness : '') ||
    orchestratorRow?.harness ||
    familyNode?.harness ||
    ''
  const sandboxMode = orchestratorAgent
    ? orchestratorRow?.mode || chat?.chat?.mode || familyNode?.mode || lane?.mode || ''
    : runningRun?.mode || lane?.mode || (laneConfigFresh ? laneConfig.mode : familyNode?.mode) || ''
  const sandbox = sandboxSummary(sandboxHarness, sandboxMode)

  useEffect(() => {
    setConfirmStop(false)
    setStopError('')
    setStoppingRun(false)
  }, [item?.id, runningRun?.lane, runningRun?.startedAt])

  const folderView = useMemo(
    () => (item?.kind === 'folder' ? explorerView(item.id, tree ?? {}) : { rows: [], total: 0, more: false }),
    [item?.kind, item?.id, tree]
  )
  const crumbs = useMemo(
    () => (item?.kind === 'folder' ? breadcrumbRows(item.id, tree?.rootName ?? '') : []),
    [item?.kind, item?.id, tree?.rootName]
  )
  const touchList = touchRows(touches)
  const previewText = previewLines(preview?.info)
  const chatList = chat?.chat ? chatLines(chat.chat, 6) : []
  const webNames = (Array.isArray(webAgents) ? webAgents : []).map((key) => {
    const found = roster.find((agent) => sameAgent(agent, key))
    return found?.name || String(key)
  })
  const gitReady = item?.kind === 'git' && git?.git === true
  const changesView = gitChangesView(gitReady ? git : null)
  const graphView = gitGraphView(gitReady ? git : null)
  const graphRows = graphView.rows
  const graphWidth = Math.max(1, ...graphRows.map((row) => row.width))
  const changeRows = changesView.rows
  const branchText = gitReady
    ? git.detached === true || !git.branch
      ? `Detached at ${shortSha(git.head) || 'HEAD'}`
      : git.branch
    : ''

  const laneKey = String(lane?.key || context.key || item?.id || '').toLowerCase()
  const laneRecords = Array.isArray(lastRuns) ? lastRuns : []
  const laneRecord = laneRecords.find((record) => String(record?.lane ?? '').trim().toLowerCase() === laneKey)
  const lastRunUsage = runUsageText(laneRecord)
  let failoverLine = ''
  if (!orchestratorAgent && laneRecord?.failover) {
    const kind = typeof laneRecord.failover.kind === 'string' ? laneRecord.failover.kind.trim() : ''
    const to = typeof laneRecord.failover.to === 'string' ? laneRecord.failover.to.trim() : ''
    if (kind && to) {
      failoverLine = laneRecord.failover.refused === true
        ? `Backup ${to} could not start: ${kind}`
        : `Moved to ${to}: ${kind}`
    }
  } else if (!orchestratorAgent && laneRecord?.failoverFrom) {
    const from = typeof laneRecord.failoverFrom.lane === 'string' ? laneRecord.failoverFrom.lane.trim() : ''
    const failed = laneRecords.find(
      (record) =>
        String(record?.lane ?? '').trim().toLowerCase() === from.toLowerCase() &&
        String(record?.failover?.to ?? '').trim().toLowerCase() === laneKey
    )
    const kind = typeof failed?.failover?.kind === 'string' ? failed.failover.kind.trim() : ''
    if (from) failoverLine = `Taken over from ${from}${kind ? `: ${kind}` : ''}`
  }
  let checkpointLine = ''
  if (!orchestratorAgent && laneRecord?.checkpoint) {
    const reading = laneRecord.checkpoint
    const head = shortSha(reading.head)
    if (head !== '') {
      const branch = typeof reading.branch === 'string' && reading.branch.trim() !== '' ? reading.branch.trim() : 'a detached commit'
      const count = Number.isInteger(reading.dirtyCount) && reading.dirtyCount >= 0
        ? reading.dirtyCount
        : Array.isArray(reading.dirtyFiles)
          ? reading.dirtyFiles.length
          : 0
      const untracked = Number.isInteger(reading.untrackedCount) && reading.untrackedCount > 0
        ? reading.untrackedCount
        : 0
      const tracked = Math.max(0, count - untracked)
      const recovery = typeof reading.recovery === 'string' ? shortSha(reading.recovery) : ''
      checkpointLine = `${head} on ${branch}`
      if (reading.dirty === true) {
        if (tracked > 0) {
          const unit = tracked === 1 ? 'file' : 'files'
          checkpointLine += recovery !== ''
            ? `, ${tracked} changed ${unit} kept as ${recovery}`
            : `, ${tracked} changed ${unit} kept without a backup ref`
        }
        if (untracked > 0) {
          const unit = untracked === 1 ? 'file' : 'files'
          checkpointLine += `, ${untracked} untracked ${unit} not kept`
        }
      }
    }
  }

  if (!item) return null

  const canStopRunning =
    bridge &&
    !orchestratorAgent &&
    Boolean(runningRun?.startedAt) &&
    typeof client?.stopRun === 'function'
  const runningWork = canStopRunning
    ? runningWorkInfo(runningRun, context.task !== 'none' ? context.task : '')
    : null

  function openChat() {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
    const detail = { id: orchestratorId(context.key || item.id) }
    if (typeof window.CustomEvent === 'function') {
      window.dispatchEvent(new window.CustomEvent(OPEN_CHAT_EVENT, { detail }))
    }
    onClose()
  }

  function openLaneConversation() {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
    const detail = { lane: item.id }
    if (typeof window.CustomEvent === 'function') {
      window.dispatchEvent(new window.CustomEvent(OPEN_CHAT_EVENT, { detail }))
    }
    onClose()
  }

  async function handleConfirmStop() {
    if (!canStopRunning) return
    setStoppingRun(true)
    setStopError('')
    try {
      await client.stopRun({
        lane: runningRun.lane,
        startedAt: runningRun.startedAt,
        confirmed: true,
      })
      if (!mountedRef.current) return
      setConfirmStop(false)
      if (typeof client.runs === 'function') {
        try {
          const answer = await client.runs()
          if (mountedRef.current) {
            setRuns(Array.isArray(answer?.running) ? answer.running : [])
            setLastRuns(Array.isArray(answer?.last) ? answer.last : [])
          }
        } catch {}
      }
    } catch (failure) {
      if (!mountedRef.current) return
      setStopError(failure?.message || 'Could not stop the run. Check the bridge and try again.')
    } finally {
      if (mountedRef.current) setStoppingRun(false)
    }
  }

  return (
    <aside className={`mr-inspector is-${item.kind}`} aria-label="Inspector" role="region">
      <header className="mr-inspector-head">
        <p className="mr-inspector-kind mono">{item.kind}</p>
        <h2 className="mr-inspector-title">{titleOf(item, lane, tree)}</h2>
        <button type="button" className="mr-inspector-close mono" onClick={onClose} aria-label="Close inspector">
          Close
        </button>
      </header>

      <div className="mr-inspector-body">
        {item.kind === 'agent' && !context.empty && (
          <>
            <dl className="mr-inspector-rows">
              <Row label="State">
                <span className={`mr-inspector-state is-${shownState.word.split(' ')[0]}`}>{shownState.word}</span>
                {shownState.word === 'working' && shownState.tool !== '' && (
                  <span className="mr-inspector-tool">{` · ${shownState.tool}`}</span>
                )}
                {shownState.word === 'working' && shownState.command !== '' && (
                  <span className="mr-inspector-command">{` · ${shownState.command}`}</span>
                )}
              </Row>
              {failoverLine ? <Row label="Run">{failoverLine}</Row> : null}
              {checkpointLine ? <Row label="Checkpoint">{checkpointLine}</Row> : null}
              <Row label="Harness">{context.harness}</Row>
              <Row label="Model">{modelName(context.model)}</Row>
              <Row label="Effort">{effort}</Row>
              <Row label="Sandbox">{sandbox}</Row>
              <Row label="Task">{context.task}</Row>
              <Row label="Context">
                {context.context
                  ? context.context.window ? `${context.context.percent}% · ${context.context.tokens} of ${context.context.window} tokens` : `${context.context.tokens} tokens`
                  : CONTEXT_NOT_REPORTED}
              </Row>
              {live && <Row label="Cost">{context.cost}{lastRunUsage && ` · last run (${lastRunUsage})`}</Row>}
              <Row label="Tokens">{context.tokens}</Row>
            </dl>

            {canStopRunning && (
              <div className="mr-inspector-run-stop">
                {!confirmStop ? (
                  <button
                    type="button"
                    className="mr-inspector-action mono"
                    onClick={() => {
                      setConfirmStop(true)
                      setStopError('')
                    }}
                  >
                    Stop
                  </button>
                ) : (
                  <div
                    className="brief-confirm-card"
                    role="region"
                    aria-label={`Confirm stop ${runningRun.lane}`}
                  >
                    <div className="brief-confirm-meta mono">
                      <span className="brief-confirm-lane">Lane: {runningRun.lane}</span>
                      <span className="brief-confirm-model">
                        {runningWork.label}: {runningWork.text}
                      </span>
                      <span className="brief-confirm-id">
                        Started: {stopStartedText(runningRun.startedAt)}
                      </span>
                    </div>
                    <div className="brief-confirm-warning">
                      This stops the running lane and tells its orchestrator.
                    </div>
                    <div className="brief-confirm-actions">
                      <button
                        type="button"
                        className="brief-confirm-btn"
                        disabled={stoppingRun}
                        onClick={handleConfirmStop}
                      >
                        {stoppingRun ? 'Stopping' : 'Stop'}
                      </button>
                      <button
                        type="button"
                        className="brief-cancel-btn"
                        disabled={stoppingRun}
                        onClick={() => {
                          setConfirmStop(false)
                          setStopError('')
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                    {stopError && (
                      <div className="brief-confirm-error mono" role="alert">
                        {stopError}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <h3 className="mr-inspector-subtitle mono">Last 12 log lines</h3>
            <ol className="mr-inspector-log" aria-label="Last 12 log lines">
              {context.log.length === 0 ? (
                <li className="mr-inspector-note mono">No log lines.</li>
              ) : (
                context.log.map((line, index) => (
                  <li className={`mr-inspector-log-line is-${line.tone} mono`} key={`${index}-${line.text}`}>
                    {line.text}
                  </li>
                ))
              )}
            </ol>

            {outside.items.length > 0 && (
              <>
                <h3 className="mr-inspector-subtitle mono">Outside the project {outside.count}</h3>
                <ul className="mr-inspector-touches" aria-label="Outside the project">
                  {outside.items.map((entry) => (
                    <li
                      className={`mr-inspector-touch ${entry.kind === 'read' ? 'is-read' : 'is-write'} mono`}
                      key={entry.path}
                    >
                      <span className="mr-inspector-touch-agent" title={entry.path}>
                        {entry.path}
                      </span>
                      <span className="mr-inspector-touch-mode">{entry.kind}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {!orchestratorAgent && bridge && client && (
              <button type="button" className="mr-inspector-action mono" onClick={openLaneConversation}>
                Open conversation
              </button>
            )}

            {orchestratorAgent && bridge && (
              <section className="mr-inspector-chat" aria-label="Chat">
                <h3 className="mr-inspector-subtitle mono">Chat</h3>
                {chat?.error && <p className="mr-inspector-error mono">{chat.error}</p>}
                {!chat?.error && chatList.length === 0 && (
                  <p className="mr-inspector-note mono">Nothing said yet.</p>
                )}
                <ol className="mr-inspector-chat-list">
                  {chatList.map((line) => (
                    <li className={`mr-inspector-chat-line is-${line.from}`} key={line.id}>
                      <span className="mr-inspector-chat-from mono">{line.from}</span>
                      <p className="mr-inspector-chat-text mono">{line.text}</p>
                    </li>
                  ))}
                </ol>
                <button type="button" className="mr-inspector-action mono" onClick={openChat}>
                  Open chat
                </button>
              </section>
            )}
          </>
        )}

        {item.kind === 'folder' && (
          <>
            <nav className="mr-inspector-crumbs" aria-label="Folder path">
              {crumbs.map((crumb, index) => (
                <span className="mr-inspector-crumb" key={crumb.path}>
                  {index > 0 && <span className="mr-inspector-crumb-sep">/</span>}
                  <button
                    type="button"
                    className="mr-inspector-crumb-btn mono"
                    onClick={() => onOpenPath(crumb.path)}
                  >
                    {crumb.name}
                  </button>
                </span>
              ))}
            </nav>
            {folderView.rows.length === 0 ? (
              <p className="mr-inspector-note mono">This folder is empty.</p>
            ) : (
              <ul className="mr-inspector-explorer" aria-label="Folder contents">
                {folderView.rows.map((row) => (
                  <li className={`mr-inspector-entry is-${row.kind}`} key={`${row.kind}-${row.path}`}>
                    <button
                      type="button"
                      className="mr-inspector-entry-btn mono"
                      onClick={() => (row.kind === 'dir' ? onOpenPath(row.path) : onSelect({ kind: 'file', id: row.path }))}
                    >
                      <span className="mr-inspector-entry-name">{row.kind === 'dir' ? `${row.name}/` : row.name}</span>
                      <span className="mr-inspector-entry-kind">{` ${row.kind}`}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {folderView.more ? (
              <p className="mr-inspector-note mono">{explorerMoreText(folderView.total)}</p>
            ) : null}
          </>
        )}

        {item.kind === 'file' && (
          <>
            <p className="mr-inspector-path mono">{visibleText(item.id)}</p>
            <dl className="mr-inspector-rows">
              <Row label="Size">{preview?.info ? formatBytes(preview.info.size) : 'not reported'}</Row>
              <Row label="Last change">{preview?.info ? formatTime(preview.info.modified) : 'not reported'}</Row>
            </dl>

            <h3 className="mr-inspector-subtitle mono">Touched this session</h3>
            {touchList.length === 0 ? (
              <p className="mr-inspector-note mono">No agent touched this file this session.</p>
            ) : (
              <ul className="mr-inspector-touches" aria-label="Touched this session">
                {touchList.map((touch, index) => (
                  <li className={`mr-inspector-touch is-${touch.mode} mono`} key={`${touch.key}-${touch.time}-${index}`}>
                    <span className="mr-inspector-touch-agent">
                      {roster.find((agent) => sameAgent(agent, touch.key))?.name || touch.key}
                    </span>
                    <span className="mr-inspector-touch-mode">{touch.mode}</span>
                    <span className="mr-inspector-touch-time">{formatTime(touch.time, '')}</span>
                  </li>
                ))}
              </ul>
            )}

            {bridge && !ownerReady && <p className="mr-inspector-note mono">{owner.message}</p>}
            {bridge && ownerReady && preview?.loading && <p className="mr-inspector-note mono">Loading file...</p>}
            {bridge && ownerReady && preview?.error && <p className="mr-inspector-error mono">{preview.error}</p>}
            {bridge && ownerReady && preview?.info && (
              <>
                <h3 className="mr-inspector-subtitle mono">Preview</h3>
                {previewText.notice && <p className="mr-inspector-note mono">{previewText.notice}</p>}
                {previewText.text !== '' && <pre className="mr-inspector-pre">{previewText.text}</pre>}
              </>
            )}
          </>
        )}

        {item.kind === 'internet' && (
          <>
            <dl className="mr-inspector-rows">
              <Row label="Connection">{internetStatus(connection)}</Row>
            </dl>
            <h3 className="mr-inspector-subtitle mono">On the web now</h3>
            {webNames.length === 0 ? (
              <p className="mr-inspector-note mono">No agents on the web now.</p>
            ) : (
              <ul className="mr-inspector-web" aria-label="On the web now">
                {webNames.map((name, index) => (
                  <li className="mr-inspector-web-agent mono" key={`${name}-${index}`}>
                    {name}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {item.kind === 'git' && (
          <>
            {gitError && <p className="mr-inspector-error mono">{gitError}</p>}
            {git?.git === false && <p className="mr-inspector-note mono">Not a git repository. Run git init here.</p>}
            {gitReady && (
              <>
                <dl className="mr-inspector-rows">
                  <Row label="Branch">{branchText}</Row>
                </dl>
                <h3 className="mr-inspector-subtitle mono">
                  {changesView.count === null ? 'Changes' : `Changes ${changesView.count}`}
                </h3>
                {changesView.notice !== '' ? (
                  <p className="mr-inspector-error mono">{changesView.notice}</p>
                ) : changeRows.length === 0 ? (
                  <p className="mr-inspector-note mono">No uncommitted changes.</p>
                ) : (
                  <ul className="mr-inspector-changes" aria-label="Changes">
                    {changeRows.map((change, index) => (
                      <li className="mr-inspector-change" key={`${change.path}-${index}`}>
                        <button
                          type="button"
                          className="mr-inspector-change-btn mono"
                          onClick={() =>
                            onSelect(
                              typeof change.path === 'string' && change.path.endsWith('/')
                                ? { kind: 'folder', id: change.path.slice(0, -1) }
                                : { kind: 'file', id: change.path }
                            )
                          }
                          disabled={change.status === 'D'}
                        >
                          <span className="mr-inspector-change-path">{cutPath(change.path)}</span>
                          <span className="mr-inspector-change-status">{change.status}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <h3 className="mr-inspector-subtitle mono">Graph</h3>
                {graphView.notice !== '' ? (
                  <p className="mr-inspector-error mono">{graphView.notice}</p>
                ) : graphRows.length === 0 ? (
                  <p className="mr-inspector-note mono">No commits.</p>
                ) : (
                  <ol className="mr-inspector-graph" aria-label="Graph">
                    {graphRows.map((row) => (
                      <li className="mr-inspector-graph-row" key={row.sha}>
                        <svg
                          className="mr-inspector-graph-svg"
                          width={graphWidth * 12}
                          height={24}
                          viewBox={`0 0 ${graphWidth * 12} 24`}
                          aria-hidden="true"
                        >
                          {row.edges.map((edge, index) => (
                            <line
                              key={`${edge.kind}-${index}`}
                              className={`mr-inspector-graph-edge is-${edge.kind}`}
                              x1={edge.from * 12 + 6}
                              y1={edge.kind === 'bottom' ? 12 : 0}
                              x2={edge.to * 12 + 6}
                              y2={edge.kind === 'top' ? 12 : 24}
                            />
                          ))}
                          <circle
                            className="mr-inspector-graph-dot"
                            cx={row.lane * 12 + 6}
                            cy={12}
                            r={3}
                            fill={row.sha === git.head ? '#e5ff00' : '#ffffff'}
                          />
                        </svg>
                        <span className="mr-inspector-graph-subject">{row.subject}</span>
                        {row.refs.map((ref) => (
                          <span
                            className={`mr-inspector-graph-ref${ref === git.branch ? ' is-current' : ''}`}
                            key={ref}
                          >
                            {ref}
                          </span>
                        ))}
                      </li>
                    ))}
                  </ol>
                )}
                {git.truncated === true && (
                  <p className="mr-inspector-note mono">Showing the newest 200 commits.</p>
                )}
              </>
            )}
          </>
        )}
      </div>
    </aside>
  )
}
