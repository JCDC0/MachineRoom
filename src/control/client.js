import { ownerSession } from './ownerSession.js'

export const STREAM_START = 1000
export const STREAM_LIMIT = 15000
export const REQUEST_TIMEOUT_MS = 30000

export const REQUEST_LIMITS = {
  postComment: 40000,
  decideApproval: 40000,
  setAgentBudget: 40000,
  askPlanner: 40000,
  reviewDiff: 50000,
  reviews: 210000,
  mergeReview: 140000,
  rewindReview: 140000,
  switchBranch: 140000,
  createBranch: 140000,
  storage: 60000,
  previewStorageArchive: 60000,
  archiveStorage: 120000,
  decide: 10000,
  quickEndpoint: 60000,
}

function timeoutError(timeoutMs) {
  return new Error(`The bridge did not answer within ${Math.round(timeoutMs / 1000)} seconds.`)
}

export function createClient({
  baseUrl = '',
  fetchImpl = fetch,
  EventSourceImpl = globalThis.EventSource,
  notices = null,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const base = String(baseUrl ?? '').replace(/\/+$/, '')
  ownerSession.select(base)
  const listeners = new Set()
  let source = null
  let timer = null
  let delay = STREAM_START
  let noticeStop = null

  async function request(method, path, body, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController()
    let expired = false
    const timer = setTimer(() => {
      expired = true
      controller.abort()
    }, timeoutMs)
    try {
      let response
      try {
        response = await ownerSession.request(base, path, {
          method,
          headers: body === undefined ? undefined : { 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        }, fetchImpl)
      } catch {
        if (expired) throw timeoutError(timeoutMs)
        throw new Error('The bridge is not reachable.')
      }
      let json = null
      try {
        json = await response.json()
      } catch {
        if (expired) throw timeoutError(timeoutMs)
        json = null
      }
      if (!response.ok) {
        const message = typeof json?.error === 'string' && json.error.trim() ? json.error : 'The request failed.'
        const error = new Error(message)
        if (Array.isArray(json?.files)) error.files = json.files.filter((file) => typeof file === 'string')
        if (Array.isArray(json?.problems)) error.problems = json.problems.filter((item) => typeof item === 'string')
        if (json?.outside === true) error.outside = true
        if (Number.isInteger(json?.overRing) && json.overRing >= 0) error.overRing = json.overRing
        if (Number.isInteger(json?.deepest) && json.deepest >= 0) error.deepest = json.deepest
        if (Number.isInteger(json?.deepestAgents) && json.deepestAgents >= 0) error.deepestAgents = json.deepestAgents
        if (Array.isArray(json?.rings)) {
          error.rings = json.rings
            .filter(
              (item) =>
                item &&
                Number.isInteger(item.ring) &&
                item.ring >= 0 &&
                Number.isInteger(item.agents) &&
                item.agents >= 0
            )
            .map((item) => ({ ring: item.ring, agents: item.agents }))
        }
        throw error
      }
      return json
    } finally {
      clearTimer(timer)
    }
  }

  function deliverNotice(parsed) {
    if (!parsed || typeof parsed !== 'object' || typeof parsed.topic !== 'string') return
    const payload = parsed.id !== undefined ? { topic: parsed.topic, id: parsed.id } : { topic: parsed.topic }
    for (const listener of [...listeners]) {
      listener({ ...payload })
    }
  }

  function handleChange(event) {
    let parsed
    try {
      parsed = JSON.parse(event.data)
    } catch {
      return
    }
    deliverNotice(parsed)
  }

  function reopenStream() {
    timer = null
    if (listeners.size === 0) return
    ensureStream()
  }

  function ensureStream() {
    if (notices && typeof notices.subscribe === 'function') {
      if (noticeStop === null) noticeStop = notices.subscribe(deliverNotice)
      return
    }
    if (source || timer !== null || typeof EventSourceImpl !== 'function') return
    const current = new EventSourceImpl(`${base}/events`)
    source = current
    current.addEventListener('change', handleChange)
    current.addEventListener('open', () => {
      if (source !== current) return
      delay = STREAM_START
    })
    current.addEventListener('error', () => {
      if (source !== current || current.readyState !== 2) return
      source = null
      if (listeners.size === 0 || timer !== null) return
      timer = setTimer(reopenStream, delay)
      delay = Math.min(delay * 2, STREAM_LIMIT)
    })
  }

  function closeStreamIfIdle() {
    if (listeners.size > 0) return
    if (noticeStop !== null) {
      const stop = noticeStop
      noticeStop = null
      stop()
      return
    }
    if (timer !== null) {
      clearTimer(timer)
      timer = null
    }
    if (!source) return
    const current = source
    source = null
    try {
      current.close()
    } catch {}
  }

  return {
    ownerSession,
    ownerStatus: () => ownerSession.status(base, fetchImpl),
    pairOwner: (value) => ownerSession.pair(base, value, fetchImpl),
    agents: () => request('GET', '/api/control/agents'),

    issues: ({ status } = {}) => {
      const query = status ? `?status=${encodeURIComponent(status)}` : ''
      return request('GET', `/api/control/issues${query}`)
    },

    comments: (issueId) => request('GET', `/api/control/comments?issueId=${encodeURIComponent(issueId ?? '')}`),

    postComment: (issueId, body) => request('POST', '/api/control/comments', { issueId, body }, REQUEST_LIMITS.postComment),

    approvals: () => request('GET', '/api/control/approvals'),

    decideApproval: (id, decision, note) =>
      request(
        'POST',
        `/api/control/approvals/${encodeURIComponent(id ?? '')}/decide`,
        note !== undefined ? { decision, note } : { decision },
        REQUEST_LIMITS.decideApproval
      ),

    costs: () => request('GET', '/api/control/costs'),

    setAgentBudget: (agentId, budgetMonthlyCents) =>
      request(
        'POST',
        `/api/control/agents/${encodeURIComponent(agentId ?? '')}/budget`,
        { budgetMonthlyCents },
        REQUEST_LIMITS.setAgentBudget
      ),

    models: () => request('GET', '/api/control/models'),

    searchProvider: () => request('GET', '/api/search-provider'),

    setSearchProvider: ({ provider, url, keyName, confirmed = true } = {}) =>
      request('POST', '/api/search-provider', { provider, url, keyName, confirmed }),

    health: () => request('GET', '/api/health'),

    suggestRoute: (profile, { failures } = {}) =>
      request('POST', '/api/control/route', failures === undefined ? { profile } : { profile, failures }),

    routeLane: ({ brief, task, failures } = {}) => {
      const body = {}
      if (brief !== undefined) body.brief = brief
      if (task !== undefined) body.task = task
      if (failures !== undefined) body.failures = failures
      return request('POST', '/api/control/route/lane', body)
    },

    briefs: async () => {
      const data = await request('GET', '/api/control/briefs')
      return Array.isArray(data) ? data : data?.briefs ?? []
    },

    briefPrompt: (ids, lane) => {
      const list = Array.isArray(ids) ? ids.map((id) => encodeURIComponent(id ?? '')).join(',') : encodeURIComponent(ids ?? '')
      return request('GET', `/api/control/brief-prompt?ids=${list}&lane=${encodeURIComponent(lane ?? '')}`)
    },

    runs: ({ lane = '' } = {}) => request('GET', `/api/control/runs${lane ? `?lane=${encodeURIComponent(lane)}` : ''}`),

    runConversation: ({ lane = '', startedAt = '' } = {}) =>
      request(
        'GET',
        `/api/control/runs/conversation?lane=${encodeURIComponent(lane)}&startedAt=${encodeURIComponent(startedAt)}`
      ),

    runStats: ({ since } = {}) => {
      const query = since ? `?since=${encodeURIComponent(since)}` : ''
      return request('GET', `/api/control/runs/stats${query}`)
    },

    outcomes: async () => {
      const data = await request('GET', '/api/control/runs/outcomes')
      return Array.isArray(data) ? data : data?.rows ?? []
    },

    liveRuns: async () => {
      const data = await request('GET', '/api/control/live-runs')
      return Array.isArray(data?.runs) ? data.runs : []
    },

    orchestrators: () => request('GET', '/api/orchestrators'),

    orchestrator: (id) =>
      request('GET', id === undefined || id === null || id === '' ? '/api/orchestrator' : `/api/orchestrator?id=${encodeURIComponent(id)}`),

    orchestratorCommands: async (id) => {
      const query = id === undefined || id === null || id === '' ? '' : `?id=${encodeURIComponent(id)}`
      const data = await request('GET', `/api/orchestrator/commands${query}`)
      return Array.isArray(data?.commands) ? data.commands : []
    },

    sendOrchestrator: (text, { id, worktree } = {}) => {
      const body = id === undefined || id === null || id === '' ? { text, confirmed: true } : { text, id, confirmed: true }
      if (typeof worktree === 'boolean') body.worktree = worktree
      return request('POST', '/api/orchestrator/messages', body)
    },

    sendToOrchestrator: (text, { confirmed } = {}) =>
      request('POST', '/api/orchestrator/messages', { text, confirmed }),

    sendLaneMessage: ({ lane = '', text = '', interrupt, startedAt } = {}) => {
      const target = typeof lane === 'string' ? lane.trim() : ''
      const body = { to: `lane:${target}`, text }
      if (typeof interrupt === 'boolean') body.interrupt = interrupt
      if (startedAt !== undefined) body.startedAt = startedAt
      return request('POST', '/api/orchestrator/messages', body)
    },

    laneMessageStatus: (id) =>
      request('GET', `/api/orchestrator/messages/status?id=${encodeURIComponent(id ?? '')}`),

    stopOrchestrator: ({ confirmed = true, id } = {}) => {
      const body = id === undefined || id === null || id === '' ? { confirmed } : { confirmed, id }
      return request('POST', '/api/orchestrator/stop', body)
    },

    stopTree: ({ id, confirmed = true } = {}) => {
      const omitId = id === undefined || id === null || id === '' || id === 'orchestrator'
      const body = omitId ? { confirmed } : { confirmed, id }
      return request('POST', '/api/orchestrator/stop-tree', body)
    },

    compactOrchestrator: ({ id, keep, confirmed = true } = {}) => {
      const body = { confirmed }
      if (id !== undefined && id !== null && id !== '') body.id = id
      if (keep !== undefined && keep !== null) body.keep = keep
      return request('POST', '/api/orchestrator/compact', body)
    },

    setAutocompact: (idOrOptions, onArg, percentArg) => {
      let id
      let on
      let mode
      let value
      let rules
      let percent
      if (typeof idOrOptions === 'object' && idOrOptions !== null) {
        id = idOrOptions.id
        on = idOrOptions.on
        mode = idOrOptions.mode
        value = idOrOptions.value
        rules = idOrOptions.rules
        percent = idOrOptions.percent
      } else {
        id = idOrOptions
        if (typeof onArg === 'object' && onArg !== null) {
          on = onArg.on
          mode = onArg.mode
          value = onArg.value
          rules = onArg.rules
          percent = onArg.percent
        } else {
          on = onArg
          percent = percentArg
        }
      }
      const body = {
        id: id === undefined || id === null || id === '' ? 'orchestrator' : id,
      }
      if (on !== undefined) body.on = on
      if (mode !== undefined) body.mode = mode
      if (value !== undefined) body.value = value
      if (rules !== undefined) body.rules = rules
      if (percent !== undefined) body.percent = percent
      body.confirmed = true
      return request('POST', '/api/orchestrator/autocompact', body)
    },

    setOrchestratorModel: (idOrOptions, modelArg, options = {}) => {
      let id
      let model
      let confirmed = true
      if (typeof idOrOptions === 'object' && idOrOptions !== null) {
        id = idOrOptions.id
        model = idOrOptions.model
        if (idOrOptions.confirmed !== undefined) confirmed = idOrOptions.confirmed
      } else {
        id = idOrOptions
        model = modelArg
        if (options.confirmed !== undefined) confirmed = options.confirmed
      }
      const body = { model, confirmed }
      if (typeof idOrOptions === 'object' && idOrOptions?.expectedHarness !== undefined) body.expectedHarness = idOrOptions.expectedHarness
      if (id !== undefined && id !== null && id !== '') body.id = id
      return request('POST', '/api/orchestrator/model', body)
    },

    setOrchestratorHarness: (idOrOptions, harnessArg, modelArg, options = {}) => {
      let id
      let harness
      let model
      let mode
      let confirmed = true
      if (typeof idOrOptions === 'object' && idOrOptions !== null) {
        id = idOrOptions.id
        harness = idOrOptions.harness
        model = idOrOptions.model
        if (idOrOptions.mode !== undefined) mode = idOrOptions.mode
        if (idOrOptions.confirmed !== undefined) confirmed = idOrOptions.confirmed
      } else {
        id = idOrOptions
        harness = harnessArg
        model = modelArg
        if (options.mode !== undefined) mode = options.mode
        if (options.confirmed !== undefined) confirmed = options.confirmed
      }
      const body = { harness, model, confirmed }
      if (id !== undefined && id !== null && id !== '') body.id = id
      if (mode !== undefined) body.mode = mode
      return request('POST', '/api/orchestrator/harness', body)
    },

    setOrchestratorEffort: (idOrOptions, effortArg, options = {}) => {
      let id
      let effort
      let confirmed = true
      if (typeof idOrOptions === 'object' && idOrOptions !== null) {
        id = idOrOptions.id
        effort = idOrOptions.effort
        if (idOrOptions.confirmed !== undefined) confirmed = idOrOptions.confirmed
      } else {
        id = idOrOptions
        effort = effortArg
        if (options.confirmed !== undefined) confirmed = options.confirmed
      }
      const body = { effort, confirmed }
      if (id !== undefined && id !== null && id !== '') body.id = id
      return request('POST', '/api/orchestrator/effort', body)
    },

    setOrchestratorMode: (idOrOptions, modeArg, options = {}) => {
      let id
      let mode
      let confirmed = true
      if (typeof idOrOptions === 'object' && idOrOptions !== null) {
        id = idOrOptions.id
        mode = idOrOptions.mode
        if (idOrOptions.confirmed !== undefined) confirmed = idOrOptions.confirmed
      } else {
        id = idOrOptions
        mode = modeArg
        if (options.confirmed !== undefined) confirmed = options.confirmed
      }
      const body = { mode, confirmed }
      if (id !== undefined && id !== null && id !== '') body.id = id
      return request('POST', '/api/orchestrator/mode', body)
    },

    answerApproval: ({ id, approvalId, allow, confirmed = true } = {}) => {
      const body = { allow, confirmed }
      if (id !== undefined && id !== null && id !== '') body.id = id
      return request('POST', `/api/orchestrator/approvals/${encodeURIComponent(approvalId ?? '')}`, body)
    },

    orchestratorSessions: ({ id } = {}) => {
      const query = id !== undefined && id !== null && id !== '' ? `?id=${encodeURIComponent(id)}` : ''
      return request('GET', `/api/orchestrator/sessions${query}`)
    },

    orchestratorSession: (idOrOptions, sessionArg) => {
      let id
      let session
      if (typeof idOrOptions === 'object' && idOrOptions !== null) {
        id = idOrOptions.id
        session = idOrOptions.session
      } else {
        session = idOrOptions
        id = sessionArg?.id ?? sessionArg
      }
      const query = id !== undefined && id !== null && id !== '' ? `?id=${encodeURIComponent(id)}` : ''
      return request('GET', `/api/orchestrator/sessions/${encodeURIComponent(session ?? '')}${query}`)
    },

    newOrchestratorSession: ({ id, confirmed = true } = {}) => {
      const body = { confirmed }
      if (id !== undefined && id !== null && id !== '') body.id = id
      return request('POST', '/api/orchestrator/sessions/new', body)
    },

    branchOrchestratorSession: ({ id, index, confirmed = true } = {}) => {
      const body = { index, confirmed }
      if (id !== undefined && id !== null && id !== '') body.id = id
      return request('POST', '/api/orchestrator/sessions/branch', body)
    },

    updateOrchestratorSession: ({ id, session, pinned, starred, unread, archived, title, confirmed = true } = {}) => {
      const body = { confirmed }
      if (pinned !== undefined) body.pinned = pinned
      if (starred !== undefined) body.starred = starred
      if (unread !== undefined) body.unread = unread
      if (archived !== undefined) body.archived = archived
      if (title !== undefined) body.title = title
      if (id !== undefined && id !== null && id !== '') body.id = id
      const query = id !== undefined && id !== null && id !== '' ? `?id=${encodeURIComponent(id)}` : ''
      return request('POST', `/api/orchestrator/sessions/${encodeURIComponent(session ?? '')}${query}`, body)
    },

    openOrchestratorSession: ({ id, session, confirmed = true } = {}) => {
      const body = { confirmed }
      if (id !== undefined && id !== null && id !== '') body.id = id
      const query = id !== undefined && id !== null && id !== '' ? `?id=${encodeURIComponent(id)}` : ''
      return request('POST', `/api/orchestrator/sessions/${encodeURIComponent(session ?? '')}/open${query}`, body)
    },

    deleteOrchestratorSession: ({ id, session, confirmed = true } = {}) => {
      const body = { confirmed }
      if (id !== undefined && id !== null && id !== '') body.id = id
      const query = id !== undefined && id !== null && id !== '' ? `?id=${encodeURIComponent(id)}` : ''
      return request('POST', `/api/orchestrator/sessions/${encodeURIComponent(session ?? '')}/delete${query}`, body)
    },

    setLadder: (ladderOrOptions, options = {}) => {
      let ladder = ladderOrOptions
      let overRing = options?.overRing
      if (
        ladderOrOptions &&
        typeof ladderOrOptions === 'object' &&
        !Array.isArray(ladderOrOptions) &&
        Object.hasOwn(ladderOrOptions, 'ladder')
      ) {
        ladder = ladderOrOptions.ladder
        if (overRing === undefined) overRing = ladderOrOptions.overRing
      } else if (
        overRing === undefined &&
        ladderOrOptions &&
        typeof ladderOrOptions === 'object' &&
        Object.hasOwn(ladderOrOptions, 'overRing')
      ) {
        const { overRing: ring, ...rest } = ladderOrOptions
        ladder = rest
        overRing = ring
      }
      const body = { ladder, by: 'owner', confirmed: true }
      if (overRing !== undefined) body.overRing = overRing
      return request('POST', '/api/orchestrator/ladder', body)
    },

    startRun: (lane, run) => {
      const body = Array.isArray(run) ? { briefs: run } : { ...(run ?? {}) }
      if (typeof body.mode === 'string' && body.mode.trim() !== '') body.mode = body.mode.trim()
      return request('POST', '/api/control/runs', { lane, ...body, confirmed: true })
    },

    stopRun: (laneOrOptions = {}, startedAtOption, options = {}) => {
      if (typeof laneOrOptions === 'string') {
        const confirmed = Object.hasOwn(options, 'confirmed') ? options.confirmed : true
        return request('POST', '/api/control/runs/stop', { lane: laneOrOptions, startedAt: startedAtOption, confirmed })
      }
      const { lane = '', startedAt = '', confirmed = true } = laneOrOptions ?? {}
      return request('POST', '/api/control/runs/stop', { lane, startedAt, confirmed })
    },
    projectSettings: () => request('GET', '/api/control/project-settings'),

    saveProjectSettings: (options = {}) => {
      const source = options && typeof options === 'object' ? options : {}
      const { checkCommand, planByDefault, confirmed = true } = source
      const body = { confirmed }
      if (Object.hasOwn(source, 'checkCommand') && checkCommand !== undefined) {
        body.checkCommand = checkCommand
      }
      if (Object.hasOwn(source, 'planByDefault') && planByDefault !== undefined) {
        body.planByDefault = planByDefault
      }
      return request('POST', '/api/control/project-settings', body)
    },

    lanes: () => request('GET', '/api/lanes'),

    harnesses: () => request('GET', '/api/harnesses'),

    checkHarnesses: (options = {}) => {
      const confirmed =
        options && typeof options === 'object' && Object.hasOwn(options, 'confirmed') ? options.confirmed : true
      return request('POST', '/api/harnesses/check', { confirmed })
    },

    probeHarness: (key) => request('POST', `/api/harnesses/${encodeURIComponent(key)}/probe`, { confirmed: true }),

    harnessSettings: (options = {}) => {
      const body = options && typeof options === 'object' ? { ...options } : {}
      const confirmed = Object.hasOwn(body, 'confirmed') ? body.confirmed : true
      return request('POST', '/api/harnesses/settings', { ...body, confirmed })
    },

    harnessModels: (harnessOrOptions = {}, refreshOption = false) => {
      let harness = ''
      let refresh = false
      if (typeof harnessOrOptions === 'string') {
        harness = harnessOrOptions
        refresh = Boolean(refreshOption)
      } else if (harnessOrOptions && typeof harnessOrOptions === 'object') {
        harness = typeof harnessOrOptions.harness === 'string' ? harnessOrOptions.harness : ''
        refresh = Boolean(harnessOrOptions.refresh)
      }
      const query = refresh ? '?refresh=1' : ''
      return request('GET', `/api/harnesses/${encodeURIComponent(harness)}/models${query}`)
    },

    providers: () => request('GET', '/api/providers'),

    endpoints: async () => {
      const data = await request('GET', '/api/endpoints')
      return Array.isArray(data) ? data : data?.endpoints ?? []
    },

    saveEndpoint: (draft) => request('POST', '/api/endpoints', draft ?? {}),

    quickEndpoint: ({ provider, key, name, keyName, confirmed = true } = {}) =>
      request(
        'POST',
        '/api/endpoints/quick',
        { provider, key, confirmed, ...(name ? { name, keyName } : {}) },
        REQUEST_LIMITS.quickEndpoint
      ),

    deleteEndpoint: ({ name, confirmed = true } = {}) =>
      request('POST', `/api/endpoints/${encodeURIComponent(name ?? '')}/delete`, { confirmed }),

    endpointModels: async (name) => {
      const data = await request('GET', `/api/endpoints/${encodeURIComponent(name ?? '')}/models`)
      if (Array.isArray(data)) return { models: data, modelDetails: [] }
      return {
        models: Array.isArray(data?.models) ? data.models : [],
        modelDetails: Array.isArray(data?.modelDetails) ? data.modelDetails : [],
      }
    },

    modelPins: async () => {
      const data = await request('GET', '/api/model-pins')
      return Array.isArray(data) ? data : data?.pins ?? []
    },

    saveModelPins: ({ pins } = {}) => request('PUT', '/api/model-pins', { pins }),

    createLane: ({ name, harness, model, effort, overRing, confirmed = true } = {}) => {
      const body = { name, harness, model, effort, confirmed }
      if (overRing !== undefined) body.overRing = overRing
      return request('POST', '/api/lanes/create', body)
    },

    updateLane: ({ key, name, model, effort, fallback, confirmed = true } = {}) => {
      const body = { confirmed }
      if (name !== undefined) body.name = name
      if (model !== undefined) body.model = model
      if (effort !== undefined) body.effort = effort
      if (fallback !== undefined) body.fallback = fallback
      return request('POST', `/api/lanes/${encodeURIComponent(key ?? '')}/update`, body)
    },

    laneBackups: async () => {
      const data = await request('GET', '/api/lanes/backups')
      return data && typeof data === 'object' && data.backups && typeof data.backups === 'object' ? data.backups : {}
    },

    deleteLane: ({ key, confirmed = true } = {}) =>
      request('POST', `/api/lanes/${encodeURIComponent(key ?? '')}/delete`, { confirmed }),

    hideLane: (optionsOrKey, maybeConfirmed) => {
      let key
      let confirmed = true
      if (typeof optionsOrKey === 'string') {
        key = optionsOrKey
        if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
        else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
          confirmed = maybeConfirmed.confirmed
        }
      } else if (optionsOrKey && typeof optionsOrKey === 'object') {
        key = optionsOrKey.key
        if (optionsOrKey.confirmed !== undefined) confirmed = optionsOrKey.confirmed
      }
      return request('POST', `/api/lanes/${encodeURIComponent(key ?? '')}/hide`, { confirmed })
    },

    showLane: (optionsOrKey, maybeConfirmed) => {
      let key
      let confirmed = true
      if (typeof optionsOrKey === 'string') {
        key = optionsOrKey
        if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
        else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
          confirmed = maybeConfirmed.confirmed
        }
      } else if (optionsOrKey && typeof optionsOrKey === 'object') {
        key = optionsOrKey.key
        if (optionsOrKey.confirmed !== undefined) confirmed = optionsOrKey.confirmed
      }
      return request('POST', `/api/lanes/${encodeURIComponent(key ?? '')}/show`, { confirmed })
    },

    teams: () => request('GET', '/api/teams'),

    saveTeam: (optionsOrName, maybeConfirmed) => {
      let name
      let confirmed = true
      if (typeof optionsOrName === 'string') {
        name = optionsOrName
        if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
        else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
          confirmed = maybeConfirmed.confirmed
        }
      } else if (optionsOrName && typeof optionsOrName === 'object') {
        name = optionsOrName.name
        if (optionsOrName.confirmed !== undefined) confirmed = optionsOrName.confirmed
      }
      return request('POST', '/api/teams', { name, confirmed })
    },

    applyTeam: (optionsOrName, maybeConfirmed) => {
      let name
      let confirmed = true
      if (typeof optionsOrName === 'string') {
        name = optionsOrName
        if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
        else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
          confirmed = maybeConfirmed.confirmed
        }
      } else if (optionsOrName && typeof optionsOrName === 'object') {
        name = optionsOrName.name
        if (optionsOrName.confirmed !== undefined) confirmed = optionsOrName.confirmed
      }
      return request('POST', `/api/teams/${encodeURIComponent(name ?? '')}/apply`, { confirmed })
    },

    deleteTeam: (optionsOrName, maybeConfirmed) => {
      let name
      let confirmed = true
      if (typeof optionsOrName === 'string') {
        name = optionsOrName
        if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
        else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
          confirmed = maybeConfirmed.confirmed
        }
      } else if (optionsOrName && typeof optionsOrName === 'object') {
        name = optionsOrName.name
        if (optionsOrName.confirmed !== undefined) confirmed = optionsOrName.confirmed
      }
      return request('POST', `/api/teams/${encodeURIComponent(name ?? '')}/delete`, { confirmed })
    },

    copyProjectTeam: (optionsOrPath, maybeConfirmed) => {
      let path
      let confirmed = true
      if (typeof optionsOrPath === 'string') {
        path = optionsOrPath
        if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
        else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
          confirmed = maybeConfirmed.confirmed
        }
      } else if (optionsOrPath && typeof optionsOrPath === 'object') {
        path = optionsOrPath.path
        if (optionsOrPath.confirmed !== undefined) confirmed = optionsOrPath.confirmed
      }
      return request('POST', '/api/teams/copy', { path, confirmed })
    },

    setActiveLanes: (optionsOrLanes, maybeConfirmed) => {
      let lanes
      let confirmed = true
      if (Array.isArray(optionsOrLanes)) {
        lanes = optionsOrLanes
        if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
        else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
          confirmed = maybeConfirmed.confirmed
        }
      } else if (optionsOrLanes && typeof optionsOrLanes === 'object') {
        lanes = optionsOrLanes.lanes
        if (optionsOrLanes.confirmed !== undefined) confirmed = optionsOrLanes.confirmed
      }
      const body = { lanes, confirmed }
      if (optionsOrLanes && typeof optionsOrLanes === 'object' && !Array.isArray(optionsOrLanes) && optionsOrLanes.overRing !== undefined) {
        body.overRing = optionsOrLanes.overRing
      }
      return request('POST', '/api/lanes/active', body)
    },

    reviews: async () => {
      const data = await request('GET', '/api/control/reviews', undefined, REQUEST_LIMITS.reviews)
      return Array.isArray(data) ? data : data?.lanes ?? []
    },

    reviewDiff: (lane) =>
      request('GET', `/api/control/reviews/${encodeURIComponent(lane ?? '')}/diff`, undefined, REQUEST_LIMITS.reviewDiff),

    mergeReview: (lane, { head, base, baseHead, message, allowOutside } = {}) => {
      const body = { confirmed: true, head }
      if (base !== undefined) body.base = base
      if (baseHead !== undefined) body.baseHead = baseHead
      if (message !== undefined) body.message = message
      if (allowOutside !== undefined) body.allowOutside = allowOutside
      return request(
        'POST',
        `/api/control/reviews/${encodeURIComponent(lane ?? '')}/merge`,
        body,
        REQUEST_LIMITS.mergeReview
      )
    },

    reviewRewind: (lane) =>
      request('GET', `/api/control/reviews/${encodeURIComponent(lane ?? '')}/rewind`, undefined, REQUEST_LIMITS.reviewDiff),

    rewindReview: (lane, { expectedHead } = {}) =>
      request(
        'POST',
        `/api/control/reviews/${encodeURIComponent(lane ?? '')}/rewind`,
        { confirmed: true, expectedHead },
        REQUEST_LIMITS.rewindReview
      ),

    askPlanner: (goal) => request('POST', '/api/control/plans', { goal, confirmed: true }, REQUEST_LIMITS.askPlanner),

    plan: (issueId) => request('GET', `/api/control/plans/${encodeURIComponent(issueId ?? '')}`),

    acceptPlan: (issueId, ids, planId) =>
      request('POST', `/api/control/plans/${encodeURIComponent(issueId ?? '')}/accept`, { ids, planId, confirmed: true }),

    decide: ({ state, questions, model, confirmed = true } = {}) =>
      request(
        'POST',
        '/api/decide',
        model === undefined ? { state, questions, confirmed } : { state, questions, model, confirmed },
        REQUEST_LIMITS.decide
      ),

    projects: () => request('GET', '/api/projects'),

    openProject: (pathOrOptions, options = {}) => {
      let path
      let confirmed = true
      if (typeof pathOrOptions === 'object' && pathOrOptions !== null) {
        path = pathOrOptions.path
        if (pathOrOptions.confirmed !== undefined) confirmed = pathOrOptions.confirmed
      } else {
        path = pathOrOptions
        if (options.confirmed !== undefined) confirmed = options.confirmed
      }
      return request('POST', '/api/projects/open', { path, confirmed })
    },

    forgetProject: (pathOrOptions, options = {}) => {
      let path
      let confirmed = true
      if (typeof pathOrOptions === 'object' && pathOrOptions !== null) {
        path = pathOrOptions.path
        if (pathOrOptions.confirmed !== undefined) confirmed = pathOrOptions.confirmed
      } else {
        path = pathOrOptions
        if (options.confirmed !== undefined) confirmed = options.confirmed
      }
      return request('POST', '/api/projects/forget', { path, confirmed })
    },

    family: () => request('GET', '/api/family'),

    agentDepth: () => request('GET', '/api/agent-depth'),

    setAgentDepth: ({ limit, unlocked, confirmed = true, hideOccupied } = {}) =>
      request(
        'POST',
        '/api/agent-depth',
        hideOccupied === undefined ? { limit, unlocked, confirmed } : { limit, unlocked, confirmed, hideOccupied }
      ),

    setAgentLabel: ({ id, label, confirmed = true } = {}) =>
      request('POST', '/api/family/label', { id, label, confirmed }),

    setFamilyTop: ({ top, confirmed = true } = {}) =>
      request('POST', '/api/family/top', { top, confirmed }),

    setRingSeats: ({ rings, confirmed = true } = {}) =>
      request('POST', '/api/family/seats', { rings, confirmed }),

    keys: async () => {
      const data = await request('GET', '/api/keys')
      return Array.isArray(data) ? data : data?.keys ?? []
    },

    setKey: ({ name, value, confirmed = true } = {}) =>
      request('POST', '/api/keys', { name, value, confirmed }),

    deleteKey: ({ name, confirmed = true } = {}) =>
      request('POST', `/api/keys/${encodeURIComponent(name ?? '')}/delete`, { confirmed }),

    approveProposal: ({ id, confirmed = true } = {}) =>
      request('POST', `/api/family/proposals/${encodeURIComponent(id ?? '')}/approve`, { confirmed }),

    declineProposal: ({ id, confirmed = true } = {}) =>
      request('POST', `/api/family/proposals/${encodeURIComponent(id ?? '')}/decline`, { confirmed }),

    mcpServers: () => request('GET', '/api/mcp/servers'),

    saveMcpServer: ({
      name,
      transport = 'stdio',
      command = '',
      args = [],
      env,
      url = '',
      enabled = true,
      confirmed = false,
      create,
    } = {}) => {
      const body = { name, transport, command, args, url, enabled, confirmed }
      if (env !== undefined) body.env = env
      if (create === true) body.create = true
      return request('POST', '/api/mcp/servers', body)
    },

    deleteMcpServer: ({ name, confirmed = false } = {}) =>
      request('POST', `/api/mcp/servers/${encodeURIComponent(name ?? '')}/delete`, { confirmed }),

    mcpTools: () => request('GET', '/api/mcp/tools'),

    callMcpTool: ({ server, tool, arguments: toolArgs = {}, confirmed = false } = {}) =>
      request('POST', '/api/mcp/call', { server, tool, arguments: toolArgs, confirmed }),

    gitState: () => request('GET', '/api/git'),

    fileInfo: ({ path } = {}) => request('GET', `/api/file?path=${encodeURIComponent(path ?? '')}`),

    network: () => request('GET', '/api/network'),

    switchBranch: ({ branch, confirmed = true } = {}) => request('POST', '/api/git/switch', { branch, confirmed }, REQUEST_LIMITS.switchBranch),

    createBranch: ({ name, from, confirmed = true } = {}) => request('POST', '/api/git/branch', { name, from, confirmed }, REQUEST_LIMITS.createBranch),

    storage: () => request('GET', '/api/storage', undefined, REQUEST_LIMITS.storage),

    previewStorageArchive: ({ days } = {}) =>
      request('POST', '/api/storage/preview', days === undefined ? {} : { days }, REQUEST_LIMITS.previewStorageArchive),

    archiveStorage: ({ days, files, confirmed = false } = {}) => {
      const body = { confirmed }
      if (days !== undefined) body.days = days
      if (files !== undefined) body.files = files
      return request('POST', '/api/storage/archive', body, REQUEST_LIMITS.archiveStorage)
    },

    subscribe(listener) {
      listeners.add(listener)
      ensureStream()
      return () => {
        listeners.delete(listener)
        closeStreamIfIdle()
      }
    },
  }
}
