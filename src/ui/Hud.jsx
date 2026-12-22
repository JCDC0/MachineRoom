import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Switch } from './controls.jsx'
import OwnerUnlock from './OwnerUnlock.jsx'
import { name } from './brand.js'
import Transport, { OrchestratorsContext, openConversation } from './Transport.jsx'
import { useDialogFocus } from './dialogFocus.js'
import { useLogFollow } from './logScroll.js'
import ControlDrawer from './panels/ControlDrawer.jsx'
import PanelBoundary from './panels/PanelBoundary.jsx'
import AgentDock from './AgentDock.jsx'
import Assistant from './Assistant.jsx'
import Guide from './Guide.jsx'
import Launcher from './Launcher.jsx'
import OrchestratorChat from './OrchestratorChat.jsx'
import LaneConversation, { LaneSentMessagesContext } from './LaneConversation.jsx'
import Settings from './Settings.jsx'
import SetupCard from './SetupCard.jsx'
import Sidebar from './Sidebar.jsx'
import { agentForNumber, agentList, displayName } from './agentList.js'
import { actionBadges } from './badges.js'
import { wideLayout } from './agentStrip.js'
import { guideCanOpen, markGuideSeen, shouldShowGuide } from './guide.js'
import { healthNotice } from './healthNotice.js'
import { ladderGroups } from './ladderGroups.js'
import { lensProject } from './lens.js'
import {
  currentSessionTitle,
  lowerBreadcrumb,
  replayFoot,
} from './lowerHalf.js'
import { latestOnly } from './panels/notices.js'
import { TEAM_TAB, chatAgentColors, errorText, orchestratorOn, runnableLanes, useChatLanes } from './orchestratorChat.js'
import {
  areAllTerminalsOpen,
  isTerminalOpen,
  logButtonAriaLabel,
  toggleAllTerminalsLabel,
} from './terminalButtons.js'
import { OPEN_CHAT_EVENT } from './transportOrchestrators.js'

const STATUS_TEXT = {
  idle: 'idle',
  queued: 'queued',
  working: 'working',
  error: 'failed',
  done: 'finished',
}
const EMPTY = []

export const SHORTCUTS = [
  ['Space', 'Play or pause replay'],
  ['0', 'Overview camera'],
  ['1 to 9', 'Focus agent 1 to 9'],
  ['F', 'Follow the working agent: wide, close up, off'],
  ['T', 'Show or hide the log of the selected agent, or of every agent'],
  ['Left and Right arrows', 'Seek backward or forward 5 seconds'],
  ['[ and ]', 'Decrease or increase replay speed'],
  ['/', 'Open chat or Assistant'],
  ['L', 'Show or hide the event log'],
  ['C', 'Show or hide the Work drawer'],
  ['?', 'Show or hide this help'],
]

function namedLabel(value, key) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text && text !== key ? text : ''
}

function mergeHudLanes(agents, lanesData) {
  const byKey = new Map()
  for (const agent of Array.isArray(agents) ? agents : []) {
    if (agent?.key) byKey.set(agent.key, agent)
  }
  for (const entry of Array.isArray(lanesData) ? lanesData : []) {
    if (!entry?.key) continue
    const prior = byKey.get(entry.key)
    byKey.set(
      entry.key,
      prior
        ? {
            ...entry,
            ...prior,
            name: prior.name || entry.name,
            harness: prior.harness || entry.harness,
            mode: prior.mode || entry.mode,
          }
        : entry
    )
  }
  return [...byKey.values()]
}

export function hudKeyBlocked(target) {
  const dialog = typeof document === 'undefined' ? null : document.querySelector('[role="dialog"]')
  return Boolean(dialog || target?.closest?.('input, textarea, select, [role="dialog"]'))
}

function formatTime(ms) {
  if (ms == null) return ''
  if (typeof ms === 'string') return ms
  if (ms > 1e11) return new Date(ms).toISOString().slice(11, 19)
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = String(Math.floor(total / 60)).padStart(2, '0')
  const seconds = String(total % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

function EventLogBody({ entries, bodyRef = null, onScroll = null }) {
  return (
    <div className="hud-log-body mono" ref={bodyRef} onScroll={onScroll}>
      {entries.length === 0 ? (
        <div className="log-line is-dim">No events recorded.</div>
      ) : (
        entries.map((entry, index) => {
          const stamp = formatTime(entry.time)
          return (
            <div key={`${entry.time ?? index}-${index}`} className={`log-line is-${entry.tone ?? 'normal'}`}>
              {stamp && <span className="log-time">{stamp}</span>}
              {entry.agent && <span className="log-agent">{entry.agent}</span>}
              <span className="log-text">
                {String(entry.text ?? '').split('/').flatMap((part, at) => (at ? ['/', <wbr key={at} />, part] : [part]))}
              </span>
            </div>
          )
        })
      )}
    </div>
  )
}

export default function Hud({
  snapshot,
  project = '',
  focused,
  speeds,
  fpsStats = null,
  markers = [],
  log = EMPTY,
  costs = null,
  liveRuns = null,
  tasks = null,
  familyProposals = null,
  mode = 'replay',
  onMode = () => {},
  liveAvailable = false,
  client = null,
  assistantPaths = [],
  onAssistantAction = () => {},
  askAssistant = null,
  controlTarget = null,
  onToggle,
  onSeek,
  onSpeed,
  onFocus,
  onOverview,
  onToggleIdle = () => {},
  idleForced = false,
  openTerminals = [],
  onToggleTerminal = () => {},
  onShowTerminals = () => {},
  health = null,
  ladder = null,
  labels = null,
  helpOpen: controlledHelpOpen,
  initialHelpOpen = false,
  assistantOpen = false,
  effects = null,
  onSettingsChange = () => {},
  sidebar = null,
  settingsRequest = 0,
  inspector = null,
}) {
  const [logOpen, setLogOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const setupOpenRef = useRef(false)
  const handleSetupOpenChange = useCallback((value) => {
    setupOpenRef.current = Boolean(value)
  }, [])
  useEffect(() => {
    const session = client?.ownerSession
    if (!session || typeof session.subscribe !== 'function') return undefined
    let active = true
    let pending = false
    const shouldOpen = () => active && !setupOpenRef.current && session.ownerRequired?.() === true && session.unlocked?.() !== true
    const unsubscribe = session.subscribe(() => {
      if (!shouldOpen() || pending) return
      if (typeof client.ownerStatus !== 'function') {
        setSettingsOpen(true)
        return
      }
      pending = true
      let read
      try {
        read = Promise.resolve(client.ownerStatus())
      } catch {
        pending = false
        if (shouldOpen()) setSettingsOpen(true)
        return
      }
      read.then(
        (status) => {
          pending = false
          if (shouldOpen() && status?.pairing === true) setSettingsOpen(true)
        },
        () => {
          pending = false
          if (shouldOpen()) setSettingsOpen(true)
        },
      )
    })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [client])
  const [settingsDirectApi, setSettingsDirectApi] = useState(false)
  const clearSettingsDirectApi = useCallback(() => setSettingsDirectApi(false), [])
  const [controlOpen, setControlOpen] = useState(() => Boolean(controlTarget?.nonce != null))
  const [chatOpen, setChatOpen] = useState(false)
  const [chatFocus, setChatFocus] = useState(0)
  const [chatTab, setChatTab] = useState('orchestrator')
  const [chatLane, setChatLane] = useState('')
  const [laneChat, setLaneChat] = useState(null)
  const laneSentState = useState([])
  const laneSentSelection = useRef(null)
  const laneSentMessages = [...laneSentState, laneSentSelection]
  const logRevision = useRef({ mode, newest: log.at(-1), value: 0 })
  const newestLog = log.at(-1)
  if (logRevision.current.mode !== mode) {
    logRevision.current = { mode, newest: newestLog, value: logRevision.current.value }
  } else if (newestLog !== logRevision.current.newest) {
    const previous = logRevision.current.newest
    if (newestLog && (mode !== 'replay' || !previous || newestLog.at >= previous.at)) logRevision.current.value += 1
    logRevision.current.newest = newestLog
  }
  const lanesData = useChatLanes(client) ?? EMPTY
  const [separateWorktree, setSeparateWorktree] = useState(true)
  const [orchestratorList, setOrchestratorList] = useState([])
  const [sessionTitle, setSessionTitle] = useState('')
  const [idleOpen, setIdleOpen] = useState(false)
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? Number(window.innerWidth) || 0 : 0
  )
  const [flat, setFlat] = useState(() =>
    typeof window !== 'undefined' ? Number(window.scrollY) > 2 : false
  )
  const [orchestratorNonce, setOrchestratorNonce] = useState(0)
  const [orchestratorInfo, setOrchestratorInfo] = useState(null)
  const [reviewList, setReviewList] = useState([])
  const [reviewTarget, setReviewTarget] = useState(null)
  const sharedOrchestrators = useContext(OrchestratorsContext)
  const [guideOpen, setGuideOpen] = useState(
    () => typeof window !== 'undefined' && shouldShowGuide()
  )
  const [setupChecked, setSetupChecked] = useState(
    () => mode !== 'live' || !client || typeof client.lanes !== 'function'
  )
  const [internalHelpOpen, setHelpOpen] = useState(
    () => Boolean(initialHelpOpen || controlledHelpOpen)
  )
  const helpOpen = controlledHelpOpen !== undefined ? Boolean(controlledHelpOpen) : internalHelpOpen
  const [healthOpen, setHealthOpen] = useState(false)
  const notice = healthNotice(health)
  const bridgeDown =
    mode === 'live' &&
    (['reconnecting', 'disconnected'].includes(snapshot?.status) || health?.ok === false)
  const chatAvailable = orchestratorOn(health)
  const replay = replayFoot({ connected: liveAvailable })
  const wide = wideLayout(viewportWidth)
  const floatingChat = !wide || mode === 'replay'
  const inlineConversation = wide && (Boolean(laneChat) || mode !== 'replay')
  const settingsCountRef = useRef(Number(settingsRequest) || 0)
  const lastControlNonceRef = useRef(controlTarget?.nonce ?? null)
  const reviewTargetCountRef = useRef(0)
  const readReviewsRef = useRef(null)
  const liveRunCountRef = useRef(null)
  const controlOpenRef = useRef(controlOpen)
  const helpRef = useRef(null)
  const sessionsRef = useRef(null)
  const visibleLog = log.slice(-50)
  const logFollow = useLogFollow(logOpen, visibleLog.length)
  const lowerFollow = useLogFollow(wide && mode === 'replay', visibleLog.length)
  useDialogFocus(helpOpen, { containerRef: helpRef, openerSelector: 'hud-help-dialog' })
  useDialogFocus(!wide && sessionsOpen, { containerRef: sessionsRef, openerSelector: 'mr-side-overlay' })
  const visibleShortcuts = client ? SHORTCUTS : SHORTCUTS.filter(([k]) => k !== 'C')

  const agents = (snapshot?.agents ?? []).map(({ key, name }) => ({ key, name }))
  const list = agentList(snapshot?.agents ?? [], idleOpen)
  const grouped = ladderGroups(list.rows, ladder)
  const nav = grouped ?? list
  const workingAgent = list.rows.find((row) => row.agent?.status === 'working')?.agent ?? null
  const availableLanes = runnableLanes(lanesData)
  const subs = orchestratorList.filter((entry) => entry && entry.id !== 'orchestrator')
  const laneChatAgent = laneChat
    ? (snapshot?.agents ?? []).find((agent) => agent.key === laneChat.lane) ?? null
    : null
  const laneChatEntry = laneChat
    ? lanesData.find((entry) => entry?.key === laneChat.lane) ?? null
    : null
  const laneChatName = laneChat
    ? namedLabel(labels ? displayName(laneChat.lane, labels) : '', laneChat.lane) ||
      namedLabel(laneChatAgent?.name, laneChat.lane) ||
      namedLabel(laneChatEntry?.name, laneChat.lane) ||
      (typeof laneChatAgent?.name === 'string' && laneChatAgent.name.trim()) ||
      (typeof laneChatEntry?.name === 'string' && laneChatEntry.name.trim()) ||
      laneChat.lane
    : ''
  const hudLanes = mergeHudLanes(snapshot?.agents, lanesData)
  const roster = snapshot?.agents ?? EMPTY
  const chatColors = useMemo(() => chatAgentColors(roster), [roster])
  const canStartLane = Boolean(
    laneChat &&
      mode === 'live' &&
      chatAvailable &&
      typeof client?.sendOrchestrator === 'function' &&
      availableLanes.some((entry) => entry.key === laneChat.lane)
  )
  const activeRows = list.rows.filter((row) => row.group !== 'idle')
  const idleRows = list.rows.filter((row) => row.group === 'idle')
  const listRef = useRef(nav)
  const focusRef = useRef(onFocus)
  const idleForcedRef = useRef(idleForced)
  idleForcedRef.current = idleForced
  listRef.current = nav
  focusRef.current = onFocus
  const context = { agents, paths: assistantPaths }
  const projectLabel = lensProject(project)
  const toLane = availableLanes.find((entry) => entry.key === chatLane)
  const chatSub = subs.find((entry) => entry.id === chatTab)
  const conversationTitle = laneChatName ||
    (toLane && (toLane.name || toLane.key)) ||
    (chatTab === TEAM_TAB && subs.length > 0 ? 'Team' : chatSub?.name || chatSub?.id || 'Main')
  const badges =
    mode === 'live' && client
      ? actionBadges({
          reviews: reviewList,
          proposals: familyProposals,
          orchestrators: orchestratorList,
        })
      : { control: 0, orchestrator: 0 }

  const showChat = useCallback(() => {
    setChatFocus((value) => value + 1)
    if (inlineConversation) openConversation()
    else if (chatAvailable) setChatOpen(true)
  }, [inlineConversation, chatAvailable])

  function closeGuide() {
    markGuideSeen()
    setGuideOpen(false)
  }

  function openGuide() {
    if (typeof document === 'undefined' || !guideCanOpen(document)) return
    setHelpOpen(false)
    setGuideOpen(true)
  }

  useEffect(() => {
    function onResize() {
      setViewportWidth(Number(window.innerWidth) || 0)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    function onScroll() {
      setFlat((Number(window.scrollY) || 0) > 2)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll, { passive: true })
  }, [])

  useEffect(() => {
    if (wide) setSessionsOpen(false)
  }, [wide])

  useEffect(() => {
    if (!idleForced) return
    setControlOpen(false)
    setSettingsOpen(false)
    setLogOpen(false)
    setHelpOpen(false)
    setHealthOpen(false)
    setMenuOpen(false)
    setSessionsOpen(false)
    setChatOpen(false)
    setIdleOpen(false)
    if (typeof document !== 'undefined' && document.querySelector('.transport-agents-list')) {
      const event =
        typeof window?.PointerEvent === 'function'
          ? new window.PointerEvent('pointerdown', { bubbles: false })
          : typeof window?.Event === 'function'
            ? new window.Event('pointerdown', { bubbles: false })
            : { type: 'pointerdown', bubbles: false }
      document.dispatchEvent(event)
    }
  }, [idleForced])

  function toggleLog() {
    const next = !logOpen
    setLogOpen(next)
    if (next) {
      setControlOpen(false)
      if (wide) setSettingsOpen(false)
    }
  }

  function toggleSettings() {
    const next = !settingsOpen
    setSettingsOpen(next)
    if (next && wide) {
      setControlOpen(false)
      setLogOpen(false)
    }
  }

  function openControlReviews() {
    reviewTargetCountRef.current += 1
    setReviewTarget({ tab: 'reviews', nonce: reviewTargetCountRef.current })
    setControlOpen(true)
    setLogOpen(false)
    if (wide) setSettingsOpen(false)
  }

  useEffect(() => {
    if (controlOpen) {
      setLogOpen(false)
      if (wide) setSettingsOpen(false)
    }
  }, [controlOpen, wide])

  useEffect(() => {
    if (!chatAvailable) setChatOpen(false)
  }, [chatAvailable])

  useEffect(() => {
    const next = Number(settingsRequest) || 0
    const previous = settingsCountRef.current
    if (next === previous) return
    settingsCountRef.current = next
    if (next < previous) return
    setSettingsOpen(true)
    if (wide) {
      setControlOpen(false)
      setLogOpen(false)
    }
  }, [settingsRequest, wide])

  useEffect(() => {
    if (!settingsOpen) clearSettingsDirectApi()
  }, [settingsOpen, clearSettingsDirectApi])

  useEffect(() => {
    function onOpenSettings() {
      setSettingsOpen(true)
      setSettingsDirectApi(true)
      if (wide) {
        setControlOpen(false)
        setLogOpen(false)
      }
    }
    window.addEventListener('machineroom:open-settings', onOpenSettings)
    return () => window.removeEventListener('machineroom:open-settings', onOpenSettings)
  }, [wide])

  useEffect(() => {
    function onOpenChat(event) {
      const detail = event && event.detail ? event.detail : {}
      const lane = typeof detail.lane === 'string' ? detail.lane.trim() : ''
      if (lane) {
        setChatLane('')
        setLaneChat({
          lane,
          startedAt: typeof detail.startedAt === 'string' ? detail.startedAt : '',
          nonce: Date.now() + Math.random(),
        })
        setChatOpen(true)
        setSessionsOpen(false)
        return
      }
      const id = detail.id
      if (typeof id !== 'string' || !id) return
      setLaneChat(null)
      setChatLane('')
      setChatTab(id)
      setChatOpen(true)
      setSessionsOpen(false)
    }
    window.addEventListener(OPEN_CHAT_EVENT, onOpenChat)
    return () => window.removeEventListener(OPEN_CHAT_EVENT, onOpenChat)
  }, [])

  useEffect(() => {
    if (!wide || mode === 'replay' || chatTab === TEAM_TAB || !client || typeof client.orchestratorSessions !== 'function') {
      setSessionTitle('')
      return undefined
    }
    let active = true
    async function readTitle() {
      try {
        const answer = await client.orchestratorSessions(
          chatTab === 'orchestrator' ? {} : { id: chatTab }
        )
        if (active) setSessionTitle(currentSessionTitle(answer))
      } catch {
        if (active) setSessionTitle('')
      }
    }
    readTitle()
    const timer = setInterval(readTitle, 60000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [client, chatTab, mode, wide, orchestratorNonce])

  useEffect(() => {
    if (Array.isArray(sharedOrchestrators)) {
      setOrchestratorInfo(sharedOrchestrators.find((entry) => entry.id === 'orchestrator') ?? null)
      setOrchestratorList(sharedOrchestrators)
      return undefined
    }
    if (!client || typeof client.orchestrators !== 'function' || (!chatAvailable && !wide)) {
      setOrchestratorInfo(null)
      return undefined
    }
    let active = true
    async function read() {
      try {
        const answer = await client.orchestrators()
        if (!active) return
        const items = Array.isArray(answer) ? answer : Array.isArray(answer?.orchestrators) ? answer.orchestrators : []
        const list = items.filter((entry) => entry && typeof entry.id === 'string' && entry.id)
        const main = list.find((entry) => entry.id === 'orchestrator') ?? null
        setOrchestratorInfo(main)
        setOrchestratorList(list)
      } catch {
        if (active) {
          setOrchestratorInfo(null)
          setOrchestratorList([])
        }
      }
    }
    read()
    const timer = setInterval(read, 60000)
    const unsubscribe =
      typeof client.subscribe === 'function'
        ? client.subscribe((notice) => {
            if (notice && notice.topic === 'orchestrator') read()
          })
        : null
    return () => {
      active = false
      clearInterval(timer)
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [chatAvailable, client, sharedOrchestrators, wide, orchestratorNonce])

  useEffect(() => {
    if (!client || mode !== 'live' || typeof client.reviews !== 'function') {
      readReviewsRef.current = null
      setReviewList([])
      return undefined
    }
    let active = true
    const latest = latestOnly()

    async function readReviews() {
      const isLatest = latest()
      try {
        const answer = await client.reviews()
        if (!active || !isLatest()) return
        setReviewList(Array.isArray(answer) ? answer : [])
      } catch {
        if (!active || !isLatest()) return
        setReviewList([])
      }
    }

    readReviewsRef.current = readReviews
    readReviews()
    const timer = setInterval(readReviews, 300000)
    return () => {
      active = false
      readReviewsRef.current = null
      clearInterval(timer)
    }
  }, [client, mode])

  useEffect(() => {
    const count = Array.isArray(liveRuns) ? liveRuns.length : null
    const previous = liveRunCountRef.current
    liveRunCountRef.current = count
    if (count === null || previous === null || count >= previous) return
    readReviewsRef.current?.()
  }, [liveRuns])

  useEffect(() => {
    if (controlOpenRef.current && !controlOpen) readReviewsRef.current?.()
    controlOpenRef.current = controlOpen
  }, [controlOpen])

  useEffect(() => {
    if (chatTab === 'orchestrator' || orchestratorList.length === 0) return
    const available = chatTab === TEAM_TAB
      ? orchestratorList.some((entry) => entry.id !== 'orchestrator')
      : orchestratorList.some((entry) => entry.id === chatTab)
    if (!available) setChatTab('orchestrator')
  }, [chatTab, orchestratorList])

  async function changeAutocompact(id, on, percent) {
    if (!client || typeof client.setAutocompact !== 'function') {
      return { ok: false, message: 'Autocompact is not available from this bridge.' }
    }
    try {
      const answer =
        percent === undefined || percent === null
          ? await client.setAutocompact(id, on)
          : await client.setAutocompact(id, on, percent)
      setOrchestratorInfo((current) => ({
        ...(current ?? {}),
        ...(answer && typeof answer === 'object' ? answer : {}),
        id: current?.id ?? id,
        autocompact: on,
      }))
      setOrchestratorList((list) =>
        list.map((row) =>
          row?.id === id ? { ...row, ...(answer && typeof answer === 'object' ? answer : {}), id: row.id, autocompact: on } : row,
        ),
      )
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error && error.message ? error.message : 'The bridge refused the change. Check that the bridge is running, then try again.',
      }
    }
  }

  useEffect(() => {
    function onKey(event) {
      if (idleForcedRef.current) return
      if (!/^[1-9]$/.test(event.key)) return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (hudKeyBlocked(event.target)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const agent = agentForNumber(listRef.current, event.key)
      if (agent) focusRef.current(agent.key)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  useEffect(() => {
    if (controlTarget?.nonce != null) {
      if (controlTarget.nonce !== lastControlNonceRef.current) {
        lastControlNonceRef.current = controlTarget.nonce
        setReviewTarget(null)
        setControlOpen(true)
        setLogOpen(false)
      }
    } else {
      lastControlNonceRef.current = null
    }
  }, [controlTarget])

  useEffect(() => {
    function onKey(event) {
      if (idleForcedRef.current) return
      if (event.key === 'Escape') {
        setHelpOpen(false)
        setHealthOpen(false)
        setSettingsOpen(false)
        setMenuOpen(!wide && sessionsOpen)
        setSessionsOpen(false)
        return
      }
      if (event.defaultPrevented) return
      if (hudKeyBlocked(event.target)) return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === 'l' || event.key === 'L') {
        event.preventDefault()
        toggleLog()
      } else if (chatAvailable && event.key === '/') {
        event.preventDefault()
        showChat()
      } else if (client && (event.key === 'c' || event.key === 'C')) {
        event.preventDefault()
        setControlOpen((open) => {
          const next = !open
          if (next) setLogOpen(false)
          return next
        })
      } else if (event.key === '?') {
        event.preventDefault()
        setHelpOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [client, chatAvailable, showChat, wide, logOpen, sessionsOpen])

  function renderAgentRow(row, indent = 0) {
    const { agent, depth, number, group, visible } = row
    const isOpen = isTerminalOpen(openTerminals, agent.key)
    const classes = [
      'hud-agent-row',
      depth > 0 ? 'is-subagent' : '',
      group === 'idle' && !visible ? 'is-idle-hidden' : '',
    ]
      .filter(Boolean)
      .join(' ')
    const left = indent + (depth > 0 ? depth * 16 : 0)
    return (
      <div
        key={agent.key}
        className={classes}
        aria-hidden={visible ? undefined : true}
        style={left > 0 ? { paddingLeft: `${left}px` } : undefined}
      >
        <button
          type="button"
          className={`agent is-${agent.status}`}
          aria-pressed={focused === agent.key}
          onClick={() => onFocus(agent.key)}
        >
          <span className="agent-head">
            <span className="dot" aria-hidden="true" />
            <span className="agent-name">{labels ? displayName(agent.key, labels) : agent.name}</span>
            {number !== null && <span className="agent-key mono">{number}</span>}
          </span>
          <span className="agent-subtags mono">
            <span className="agent-subtag agent-lane">{agent.key}</span>
            <span className="agent-subtag agent-status">{STATUS_TEXT[agent.status] ?? agent.status}</span>
            {depth > 0 && <span className="agent-subtag agent-subagent">subagent</span>}
          </span>
        </button>
        <button
          type="button"
          className="agent-log"
          aria-pressed={isOpen}
          aria-label={logButtonAriaLabel(labels ? displayName(agent.key, labels) : agent.name, isOpen)}
          onClick={() => onToggleTerminal(agent.key)}
        >
          Log
        </button>
      </div>
    )
  }

  function renderGroupHeader(group) {
    if (!group.header) return null
    const state = group.header.state
    const stateText = state ? STATUS_TEXT[state] ?? state : ''
    const count = group.header.laneCount
    return (
      <div className="hud-agent-row hud-agent-group">
        <span className="agent-name">{group.header.name}</span>
        {stateText ? <span className="agent-subtag agent-status mono">{stateText}</span> : null}
        <span className="agent-subtag agent-lane mono">{`${count} ${count === 1 ? 'lane' : 'lanes'}`}</span>
      </div>
    )
  }

  function renderIdleRow(count) {
    return (
      <div className="hud-agent-row">
        <button
          type="button"
          className="idle-toggle"
          aria-expanded={idleOpen}
          onClick={() => setIdleOpen((open) => !open)}
        >
          <span className="idle-toggle-label">{`${count} idle ${count === 1 ? 'lane' : 'lanes'}`}</span>
          <span className="agent-key mono">{idleOpen ? '-' : '+'}</span>
        </button>
      </div>
    )
  }

  async function sendToLane(text, id) {
    if (!client || typeof client.sendOrchestrator !== 'function') {
      return { ok: false, error: 'The orchestrator is not connected. Switch to Live or check that the bridge is running.' }
    }
    try {
      await client.sendOrchestrator(text, { id, worktree: separateWorktree })
      return { ok: true }
    } catch (failure) {
      return { ok: false, error: errorText(failure, 'Could not send the message. Check that the bridge is running, then try again.') }
    }
  }

  function changeLaneRecipient(id) {
    if (id === 'orchestrator' || subs.some((entry) => entry.id === id)) {
      setLaneChat(null)
      setChatTab(id)
      setChatOpen(true)
      return
    }
    if (availableLanes.some((entry) => entry.key === id)) {
      setLaneChat({ lane: id, startedAt: '', nonce: Date.now() + Math.random() })
    }
  }

  function renderLaneConversation(inline) {
    return (
      <LaneConversation
        key={laneChat.lane}
        client={client}
        lane={laneChat.lane}
        laneName={laneChatName}
        project={projectLabel}
        lanes={hudLanes}
        agentColors={chatColors}
        focusRequest={chatFocus}
        liveRuns={liveRuns ?? []}
        initialStartedAt={laneChat.startedAt}
        requestKey={laneChat.nonce}
        inline={inline}
        tick={logRevision.current.value}
        recipientOptions={canStartLane ? availableLanes : null}
        recipients={canStartLane ? subs : []}
        onRecipientChange={canStartLane ? changeLaneRecipient : undefined}
        onRecipientSend={canStartLane ? (text) => sendToLane(text, laneChat.lane) : null}
        worktreeChoice={
          canStartLane ? (
            <Switch
              label="Separate worktree"
              checked={separateWorktree}
              onChange={(checked) => setSeparateWorktree(checked)}
            />
          ) : null
        }
        onBack={() => {
          setLaneChat(null)
          setChatOpen(true)
        }}
      />
    )
  }

  const hud = (
    <div className={`hud${bridgeDown ? ' is-disconnected' : ''}`}>
      <header className={`hud-menu${menuOpen ? ' is-open' : ''}${flat ? ' is-flat' : ''}`}>
        {wide ? (
          <div className="hud-band" role="group" aria-label="Project and conversation">
            <span className="hud-band-project">{projectLabel}</span>
            <div className="hud-band-chat">
              <button
                type="button"
                className="hud-band-switch"
                aria-label={`${conversationTitle} conversation, show the chat`}
                onClick={showChat}
              >
                <span className="hud-band-title">{conversationTitle}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="hud-header-strip">
            <h1>{name}</h1>
            <span className="hud-status-tag">{mode === 'live' ? 'LIVE' : 'REPLAY'}</span>
          </div>
        )}

        <button
          type="button"
          className="hud-menu-toggle"
          aria-expanded={menuOpen}
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? 'Close' : 'Menu'}
        </button>

        <div className="hud-modes" role="group" aria-label="Mode">
          <button
            type="button"
            aria-pressed={mode === 'replay'}
            onClick={() => onMode('replay')}
          >
            Replay
          </button>
          <button
            type="button"
            aria-pressed={mode === 'live'}
            disabled={!liveAvailable}
            onClick={() => liveAvailable && onMode('live')}
          >
            Live
          </button>
        </div>

        <div className="hud-actions">
          {!wide && (
            <button
              type="button"
              className="hud-action"
              aria-pressed={sessionsOpen}
              aria-expanded={sessionsOpen}
              aria-controls="mr-side-overlay"
              onClick={() => {
                setMenuOpen(false)
                setSessionsOpen(true)
              }}
            >
              <span>Projects &amp; Chat</span>
            </button>
          )}
          {client && (
            <span className="hud-action-slot">
              <button
                type="button"
                className={badges.control > 0 ? 'hud-action is-control has-badge' : 'hud-action is-control'}
                title="Work: start, tasks, cost, team and merge"
                aria-pressed={controlOpen}
                aria-expanded={controlOpen}
                aria-controls="hud-control-drawer"
                aria-label={
                  badges.control > 0
                    ? `Work, ${badges.control} lane ${badges.control === 1 ? 'branch' : 'branches'} with commits ahead`
                    : 'Work: start, tasks, cost, team and merge'
                }
                onClick={() => {
                  setControlOpen((open) => {
                    const next = !open
                    if (next) setLogOpen(false)
                    return next
                  })
                }}
              >
                <span>Work</span>
                <span className="agent-key mono">C</span>
              </button>
              {badges.control > 0 && (
                <button
                  type="button"
                  className="hud-action-badge mono"
                  title={`${badges.control} lane ${badges.control === 1 ? 'branch has' : 'branches have'} commits ahead. Open Merge`}
                  aria-label={`Open Merge, ${badges.control} lane ${badges.control === 1 ? 'branch has' : 'branches have'} commits ahead`}
                  onClick={(event) => {
                    event.stopPropagation()
                    openControlReviews()
                  }}
                >
                  {badges.control}
                </button>
              )}
            </span>
          )}
          {client && chatAvailable && (
            <button
              type="button"
              className="hud-action is-orchestrator"
              aria-pressed={floatingChat ? chatOpen : undefined}
              aria-expanded={floatingChat ? chatOpen : undefined}
              aria-controls={floatingChat ? 'hud-orchestrator-chat' : undefined}
              aria-label={
                badges.orchestrator > 0
                  ? `Chat, ${badges.orchestrator} ${badges.orchestrator === 1 ? 'item needs' : 'items need'} you`
                  : 'Chat'
              }
              onClick={() => {
                if (floatingChat) {
                  if (chatOpen) setChatOpen(false)
                  else showChat()
                } else showChat()
              }}
            >
              <span>Chat</span>
              <span className="agent-key mono">/</span>
              {badges.orchestrator > 0 && (
                <span
                  className="hud-action-badge mono"
                  title={`${badges.orchestrator} ${badges.orchestrator === 1 ? 'item needs' : 'items need'} your reply`}
                >
                  {badges.orchestrator}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            className="hud-action"
            aria-pressed={logOpen}
            aria-expanded={logOpen}
            aria-controls="hud-log-drawer"
            aria-label="Event log"
            onClick={toggleLog}
          >
            <span>Event Log</span>
            <span className="agent-key mono">L</span>
          </button>
          <button
            type="button"
            className="hud-action"
            aria-pressed={settingsOpen}
            aria-expanded={settingsOpen}
            aria-controls="hud-settings"
            aria-label="Settings"
            onClick={toggleSettings}
          >
            <span>Settings</span>
          </button>
          <button
            type="button"
            className="hud-action"
            aria-pressed={helpOpen}
            aria-expanded={helpOpen}
            aria-controls="hud-help-dialog"
            aria-label="Help"
            onClick={() => setHelpOpen((open) => !open)}
          >
            <span>Help</span>
            <span className="agent-key mono">?</span>
          </button>
        </div>

        {notice && (
          <div className={`hud-health is-${notice.tone}`}>
            {notice.lines.length > 0 ? (
              <button
                type="button"
                className="hud-health-chip mono"
                onClick={() => setHealthOpen((open) => !open)}
                aria-expanded={healthOpen}
              >
                {notice.title}
              </button>
            ) : <span className="hud-health-chip mono">{notice.title}</span>}
            {notice.lines.length > 0 && healthOpen && (
              <div className="hud-health-popover" role="group" aria-label="Health details">
                <ul className="hud-health-lines mono">
                  {notice.lines.map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="hud-health-close mono"
                  onClick={() => setHealthOpen(false)}
                >
                  Close
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      {!wide && (
        <section className="hud-dock" aria-label="Dock">
        <div className="hud-dock-agents">
          {fpsStats ? (
            <p className="hud-fps-line mono">
              {`frame ${Math.round(fpsStats.median)} ms, 95th ${Math.round(fpsStats.p95)} ms`}
            </p>
          ) : null}
          <div className="hud-agents-box">
            <nav className="hud-agents" aria-label="Agents">
              {grouped
                ? grouped.groups.map((group) => (
                    <Fragment key={group.key}>
                      {renderGroupHeader(group)}
                      {group.rows.map((row) => renderAgentRow(row, group.indent))}
                      {group.idleCount > 0 && renderIdleRow(group.idleCount)}
                      {group.idleRows.map((row) => renderAgentRow(row, group.indent))}
                    </Fragment>
                  ))
                : (
                    <>
                      {activeRows.map((row) => renderAgentRow(row))}
                      {list.idleCount > 0 && renderIdleRow(list.idleCount)}
                      {idleRows.map((row) => renderAgentRow(row))}
                    </>
                  )}
              <div className="hud-agent-row">
                <button
                  type="button"
                  className="overview"
                  aria-pressed={focused === null}
                  onClick={onOverview}
                >
                  <span className="overview-label">Overview</span>
                  <span className="agent-key mono">0</span>
                </button>
                <button
                  type="button"
                  className="agent-log"
                  aria-pressed={areAllTerminalsOpen(snapshot?.agents, openTerminals)}
                  aria-label={areAllTerminalsOpen(snapshot?.agents, openTerminals) ? 'Hide all agent logs' : 'Show all agent logs'}
                  onClick={() => onShowTerminals(!areAllTerminalsOpen(snapshot?.agents, openTerminals))}
                >
                  {toggleAllTerminalsLabel(snapshot?.agents, openTerminals)}
                </button>
              </div>
            </nav>
          </div>
          {logOpen && (
            <PanelBoundary label="Log">
            <aside id="hud-log-drawer" className="hud-log" aria-label="Event log">
              <header className="hud-log-header hud-header-strip">
                <span className="hud-log-title">Event Log</span>
                <span className="hud-log-count mono">{visibleLog.length}</span>
              </header>
              <EventLogBody entries={visibleLog} bodyRef={logFollow.ref} onScroll={logFollow.onScroll} />
            </aside>
            </PanelBoundary>
          )}
        </div>
        <div className="hud-dock-context">
          <PanelBoundary label="Inspector">
          <AgentDock
            agent={focused}
            working={workingAgent}
            lanes={snapshot?.agents ?? []}
            costs={costs}
            liveRuns={liveRuns}
            tasks={tasks}
            log={log}
            orchestrator={orchestratorList}
            client={client}
            onFocus={onFocus}
            onToggleTerminal={onToggleTerminal}
            onOpenChat={() => chatAvailable && setChatOpen(true)}
            onSaved={() => setOrchestratorNonce((value) => value + 1)}
          />
          </PanelBoundary>
        </div>
        <div className="hud-dock-side">
          {settingsOpen && (
            <PanelBoundary label="Settings">
              <Settings
              effects={effects}
              onChange={onSettingsChange}
              onClose={() => setSettingsOpen(false)}
              client={client}
              project={project}
              focusDirectApi={settingsDirectApi}
              onDirectApiFocused={clearSettingsDirectApi}
            ><OwnerUnlock client={client} /></Settings>
            </PanelBoundary>
          )}
          <div id="hud-dock-costs" className="hud-dock-costs" />
        </div>
        <ul className="hud-legend mono" aria-label="Colour legend">
          <li className="is-white">activity</li>
          <li className="is-red">failure</li>
          <li className="is-yellow">active</li>
          <li className="is-green">finished</li>
          <li className="is-line">Line from an agent: the file it is working on</li>
        </ul>
        </section>
      )}

      {!wide && (
        <Transport
          snapshot={snapshot}
          speeds={speeds}
          markers={markers}
          onToggle={onToggle}
          onSeek={onSeek}
          onSpeed={onSpeed}
          onOverview={onOverview}
          onToggleIdle={onToggleIdle}
          idleForced={idleForced}
        />
      )}

      {!wide && <PanelBoundary label="Inspector">{inspector}</PanelBoundary>}

      {wide && (
        <Transport
          snapshot={snapshot}
          speeds={speeds}
          markers={markers}
          orchestrator={orchestratorInfo}
          onToggle={onToggle}
          onSeek={onSeek}
          onSpeed={onSpeed}
          onOverview={onOverview}
          onToggleIdle={onToggleIdle}
          idleForced={idleForced}
        />
      )}

      {wide && settingsOpen && (
        <div className="hud-dropdown is-settings">
          <PanelBoundary label="Settings">
            <Settings
            effects={effects}
            onChange={onSettingsChange}
            onClose={() => setSettingsOpen(false)}
            client={client}
            project={project}
            focusDirectApi={settingsDirectApi}
            onDirectApiFocused={clearSettingsDirectApi}
          ><OwnerUnlock client={client} /></Settings>
          </PanelBoundary>
        </div>
      )}

      {wide && logOpen && (
        <PanelBoundary label="Log">
        <aside id="hud-log-drawer" className="hud-dropdown hud-log" aria-label="Event log">
          <header className="hud-log-header hud-header-strip">
            <span className="hud-log-title">Event Log</span>
            <span className="hud-log-count mono">{visibleLog.length}</span>
            <button type="button" className="hud-dropdown-close mono" onClick={() => setLogOpen(false)}>
              Close
            </button>
          </header>
          <EventLogBody entries={visibleLog} bodyRef={logFollow.ref} onScroll={logFollow.onScroll} />
        </aside>
        </PanelBoundary>
      )}

      {wide && (
        <div className="hud-lower">
          <div className="hud-lower-left">
            <PanelBoundary label="Sidebar">
            {sidebar ?? (
              <Sidebar
                client={client}
                live={mode === 'live'}
                project={project}
                onOpenSettings={() => {
                  setSettingsOpen(true)
                  setControlOpen(false)
                  setLogOpen(false)
                }}
              />
            )}
            </PanelBoundary>
          </div>
          <div className="hud-lower-main">
            <PanelBoundary label="Conversation">
            {!laneChat && <p className="hud-lower-crumb mono">{lowerBreadcrumb(project, sessionTitle)}</p>}
            {laneChat ? (
              renderLaneConversation(true)
            ) : mode === 'replay' ? (
              <div className="hud-lower-replay">
                <div className="hud-lower-log">
                  <EventLogBody entries={visibleLog} bodyRef={lowerFollow.ref} onScroll={lowerFollow.onScroll} />
                </div>
                <div className="hud-lower-replay-foot">
                  <p className="hud-lower-note">{replay.line}</p>
                  {replay.connect && (
                    <button
                      type="button"
                      className="hud-lower-connect"
                      onClick={() => onMode('live')}
                    >
                      Connect
                    </button>
                  )}
                </div>
              </div>
            ) : client && chatAvailable ? (
              <OrchestratorChat
                client={client}
                open
                inline
                focusRequest={chatFocus}
                lanes={lanesData}
                agentColors={chatColors}
                liveRuns={liveRuns ?? []}
                tick={logRevision.current.value}
                orchestrators={orchestratorList}
                selected={chatTab}
                onSelect={setChatTab}
                selectedLane={chatLane}
                onSelectLane={setChatLane}
                onAutocompact={changeAutocompact}
                onOrchestratorChange={() => setOrchestratorNonce((value) => value + 1)}
              />
            ) : (
              <div className="hud-lower-replay">
                <div className="hud-lower-log">
                  <EventLogBody entries={visibleLog} bodyRef={lowerFollow.ref} onScroll={lowerFollow.onScroll} />
                </div>
                <div className="hud-lower-replay-foot">
                  <p className="hud-lower-note">The orchestrator is not connected. Switch to Live or check that the bridge is running.</p>
                </div>
              </div>
            )}
            </PanelBoundary>
          </div>
          <div className="hud-lower-right">
            <PanelBoundary label="Inspector">
            {inspector ?? (
              <div className="hud-lower-detail">
                <AgentDock
                  agent={focused}
                  working={workingAgent}
                  lanes={snapshot?.agents ?? []}
                  costs={costs}
                  liveRuns={liveRuns}
                  tasks={tasks}
                  log={log}
                  orchestrator={orchestratorList}
                  client={client}
                  onFocus={onFocus}
                  onToggleTerminal={onToggleTerminal}
                  onOpenChat={() => {
                    setChatFocus((value) => value + 1)
                  }}
                  onSaved={() => setOrchestratorNonce((value) => value + 1)}
                />
              </div>
            )}
            </PanelBoundary>
            <div className="hud-lower-costs">
              <div id="hud-dock-costs" className="hud-dock-costs" />
            </div>
          </div>
        </div>
      )}

      {client && (
        <ControlDrawer
          client={client}
          open={controlOpen}
          onClose={() => setControlOpen(false)}
          controlTarget={reviewTarget ?? controlTarget}
        />
      )}

      {!wide && sessionsOpen && (
        <div
          id="mr-side-overlay"
          ref={sessionsRef}
          className="mr-side-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Projects & Chat"
        >
          <header className="mr-side-overlay-head">
            <span className="mr-side-overlay-title mono">Projects &amp; Chat</span>
            <button
              type="button"
              className="mr-side-overlay-close"
              onClick={() => {
                setMenuOpen(true)
                setSessionsOpen(false)
              }}
            >
              Close
            </button>
          </header>
          <PanelBoundary label="Sidebar">
          <Sidebar
            client={client}
            live={mode === 'live'}
            project={project}
            onOpenSettings={() => {
              setSessionsOpen(false)
              setMenuOpen(false)
              toggleSettings()
            }}
          />
          </PanelBoundary>
        </div>
      )}

      {helpOpen && (
        <div className="hud-help-backdrop" onClick={() => setHelpOpen(false)}>
          <section
            id="hud-help-dialog"
            ref={helpRef}
            className="hud-help"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hud-help-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="hud-help-header hud-header-strip">
              <h2 id="hud-help-title">Help and shortcuts</h2>
              <button type="button" className="hud-help-close" onClick={openGuide}>
                Guide
              </button>
              <button
                type="button"
                className="hud-help-close"
                onClick={() => setHelpOpen(false)}
              >
                Close
              </button>
            </header>
            <ol className="hud-shortcuts hud-index-list">
              {visibleShortcuts.map(([keys, description], index) => (
                <li key={keys} className="hud-shortcut-row">
                  <span className="hud-index-rule mono" aria-hidden="true">│</span>
                  <span className="hud-index-num mono">{index + 1}</span>
                  <span className="hud-shortcut-key mono">{keys}</span>
                  <span className="hud-shortcut-desc">{description}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}

      {guideOpen && setupChecked && <Guide mode={mode} onClose={closeGuide} />}

      {mode === 'live' && client && (
        <SetupCard
          client={client}
          onCheck={() => setSetupChecked(true)}
          onOpenChange={handleSetupOpenChange}
        />
      )}

      <Launcher client={client} live={mode === 'live'} />

      {!chatAvailable && (
        <PanelBoundary label="Assistant">
        <Assistant
          context={context}
          onAction={onAssistantAction}
          onAssistantAction={onAssistantAction}
          ask={askAssistant}
          askAssistant={askAssistant}
          initialOpen={assistantOpen}
          idleForced={idleForced}
        />
        </PanelBoundary>
      )}

      {client && laneChat && !wide && (
        <PanelBoundary label="Conversation">
          {renderLaneConversation(false)}
        </PanelBoundary>
      )}

      {client && chatAvailable && floatingChat && !laneChat && (
        <PanelBoundary label="Conversation">
        <OrchestratorChat
          client={client}
          open={chatOpen}
          focusRequest={chatFocus}
          lanes={lanesData}
          agentColors={chatColors}
          liveRuns={liveRuns ?? []}
          tick={logRevision.current.value}
          orchestrators={orchestratorList}
          selected={chatTab}
          onSelect={setChatTab}
          selectedLane={chatLane}
          onSelectLane={setChatLane}
          onClose={() => setChatOpen(false)}
        />
        </PanelBoundary>
      )}
    </div>
  )
  return <LaneSentMessagesContext.Provider value={laneSentMessages}>{hud}</LaneSentMessagesContext.Provider>
}
