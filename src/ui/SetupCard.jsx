import { useEffect, useRef, useState } from 'react'
import OwnerUnlock from './OwnerUnlock.jsx'
import { useDialogFocus } from './dialogFocus.js'
import {
  SETUP_LATER,
  SETUP_QUESTION,
  clampAgentCount,
  initialAgentCount,
  pickedLanes,
  postponeSetup,
  setupCountLabel,
  setupFromAnswer,
  setupNeeded,
  setupPostponed,
  setupProjects,
  setupSavePayload,
  setupStartLabel,
  setupTeams,
} from './setup.js'

const NOOP = () => {}

function messageOf(error, fallback) {
  return error instanceof Error && error.message.trim() ? error.message : fallback
}

function ladderErrorOf(answer) {
  const text = typeof answer?.ladderError === 'string' ? answer.ladderError.trim() : ''
  return text
}

export default function SetupCard({
  client = null,
  answer = undefined,
  onClose = NOOP,
  onCheck = NOOP,
  onOpenChange = NOOP,
}) {
  const [state, setState] = useState(answer)
  const [count, setCount] = useState(() => initialAgentCount(setupFromAnswer(answer)?.max))
  const [teams, setTeams] = useState([])
  const [projects, setProjects] = useState([])
  const [closed, setClosed] = useState(() => setupPostponed())
  const [ownerState, setOwnerState] = useState(() => (
    client && typeof client.ownerStatus === 'function' ? 'checking' : 'unknown'
  ))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const cardRef = useRef(null)
  const onCheckRef = useRef(onCheck)
  onCheckRef.current = onCheck
  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange

  useEffect(() => {
    if (closed) {
      setOwnerState('unknown')
      onCheckRef.current()
      return undefined
    }
    if (!client || typeof client.ownerStatus !== 'function') {
      setOwnerState('unknown')
      return undefined
    }
    let alive = true
    setOwnerState('checking')
    Promise.resolve()
      .then(() => client.ownerStatus())
      .then((status) => {
        if (!alive) return
        const required = client?.ownerSession?.ownerRequired?.() === true
        if (status?.pairing === false && !required) {
          setOwnerState('view-only')
          onCheckRef.current()
          return
        }
        setOwnerState(status?.pairing === true || required ? 'paired' : 'unknown')
      })
      .catch(() => {
        if (!alive) return
        setOwnerState('unknown')
      })
    return () => {
      alive = false
    }
  }, [client, closed])

  useEffect(() => {
    const session = client?.ownerSession
    if (!session || typeof session.subscribe !== 'function') return undefined
    return session.subscribe(() => {
      if (session.unlocked?.() === true) setError('')
    })
  }, [client])

  useEffect(() => {
    if (closed || ownerState === 'checking' || ownerState === 'view-only') return undefined
    if (answer !== undefined) {
      onCheckRef.current()
      return undefined
    }
    if (!client || typeof client.lanes !== 'function') {
      setState(null)
      onCheckRef.current()
      return undefined
    }
    let alive = true
    Promise.resolve()
      .then(() => client.lanes())
      .then((value) => {
        if (!alive) return
        setState(value)
        setCount(initialAgentCount(setupFromAnswer(value)?.max))
        if (!setupNeeded(value)) onCheckRef.current()
      })
      .catch(() => {
        if (!alive) return
        setState(null)
        onCheckRef.current()
      })
    return () => {
      alive = false
    }
  }, [answer, client, closed, ownerState])

  useEffect(() => {
    if (closed || !client || ownerState === 'checking' || ownerState === 'view-only') return undefined
    let alive = true
    Promise.resolve()
      .then(() => client.teams?.())
      .then((value) => {
        if (alive && value) setTeams(setupTeams(value))
      })
      .catch(() => {})
    Promise.resolve()
      .then(() => client.projects?.())
      .then((value) => {
        if (alive && value) setProjects(setupProjects(value))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [client, closed, ownerState])

  const info = setupFromAnswer(state)
  const needed = setupNeeded(state)
  const canSave = Boolean(client && typeof client.setActiveLanes === 'function')
  const visible = !closed && ownerState !== 'checking' && ownerState !== 'view-only' && needed && Boolean(info)

  useEffect(() => {
    onOpenChangeRef.current(visible)
    return () => onOpenChangeRef.current(false)
  }, [visible])

  useDialogFocus(visible, { containerRef: cardRef })

  function change(delta) {
    if (!info) return
    setCount((value) => clampAgentCount(value + delta, info.max))
  }

  function later() {
    postponeSetup()
    setClosed(true)
    onCheckRef.current()
    onClose()
  }

  async function start() {
    if (!info || saving) return
    const payload = setupSavePayload(info.lanes, count)
    if (payload.lanes.length === 0) {
      setError('Pick at least one agent.')
      return
    }
    if (!canSave) return
    setSaving(true)
    setError('')
    try {
      await client.setActiveLanes(payload)
      setClosed(true)
      onCheckRef.current()
      onClose()
    } catch (err) {
      setError(messageOf(err, 'Could not save. Check the bridge or click Later to continue.'))
    } finally {
      setSaving(false)
    }
  }

  async function applyTeam(name) {
    if (saving) return
    if (typeof client?.applyTeam !== 'function') {
      setError('This bridge cannot apply a team. Update the bridge or click Later to continue.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const answer = await client.applyTeam({ name, confirmed: true })
      const ladderError = ladderErrorOf(answer)
      if (ladderError) {
        setNotice(`Applied ${name}. ${ladderError}`)
        return
      }
      setClosed(true)
      onCheckRef.current()
      onClose()
    } catch (err) {
      setError(messageOf(err, 'Could not save. Check the bridge or click Later to continue.'))
    } finally {
      setSaving(false)
    }
  }

  async function copyTeam(path) {
    if (saving) return
    if (typeof client?.copyProjectTeam !== 'function') {
      setError('This bridge cannot copy a team. Update the bridge or click Later to continue.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const answer = await client.copyProjectTeam({ path, confirmed: true })
      const ladderError = ladderErrorOf(answer)
      if (ladderError) {
        const name = projects.find((row) => row.path === path)?.name ?? 'the project'
        setNotice(`Applied ${name}. ${ladderError}`)
        return
      }
      setClosed(true)
      onCheckRef.current()
      onClose()
    } catch (err) {
      setError(messageOf(err, 'Could not save. Check the bridge or click Later to continue.'))
    } finally {
      setSaving(false)
    }
  }

  if (!visible) return null
  const lanes = pickedLanes(info.lanes, count)

  return (
    <div className="mr-setup-backdrop">
      <section
        className="mr-setup"
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mr-setup-title"
      >
        <p className="mr-setup-kicker mono">First run</p>
        <h2 className="mr-setup-title" id="mr-setup-title">
          {SETUP_QUESTION}
        </h2>
        {client ? <OwnerUnlock client={client} pairing={ownerState === 'paired' ? true : undefined} /> : null}
        {teams.length > 0 ? (
          <div className="mr-setup-options" role="group" aria-label="Saved teams">
            <p className="mr-setup-options-title mono">Saved teams</p>
            {teams.map((team) => (
              <button
                type="button"
                className="mr-setup-team mono"
                key={team.name}
                disabled={saving || typeof client?.applyTeam !== 'function'}
                onClick={() => applyTeam(team.name)}
              >
                {team.name}
              </button>
            ))}
          </div>
        ) : null}
        {projects.length > 0 && typeof client?.copyProjectTeam === 'function' ? (
          <div className="mr-setup-options" role="group" aria-label="Copy a team">
            <p className="mr-setup-options-title mono">Copy from</p>
            {projects.map((row) => (
              <button
                type="button"
                className="mr-setup-team mono"
                key={row.path}
                disabled={saving}
                onClick={() => copyTeam(row.path)}
              >
                {`Copy from ${row.name}`}
              </button>
            ))}
          </div>
        ) : null}
        <div className="mr-setup-stepper" role="group" aria-label="Agent count">
          <button
            type="button"
            className="mr-setup-step mono"
            aria-label="Fewer agents"
            onClick={() => change(-1)}
            disabled={count <= 1}
          >
            -
          </button>
          <span className="mr-setup-count mono" aria-live="polite">
            {setupCountLabel(count)}
          </span>
          <button
            type="button"
            className="mr-setup-step mono"
            aria-label="More agents"
            onClick={() => change(1)}
            disabled={count >= info.max}
          >
            +
          </button>
        </div>
        <ul className="mr-setup-lanes" aria-label="Agents picked">
          {lanes.map((lane) => (
            <li className="mr-setup-lane" key={lane.key}>
              <span className="mr-setup-lane-name">{lane.name || lane.key}</span>
              <span className="mr-setup-lane-key mono">{lane.key}</span>
            </li>
          ))}
        </ul>
        {!canSave && (
          <p className="mr-setup-note mono">
            Saving agents is not available from this bridge.
          </p>
        )}
        {notice && (
          <p className="mr-setup-note mono" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="mr-setup-error mono" role="status">
            {error}
          </p>
        )}
        <div className="mr-setup-actions">
          <button type="button" className="mr-setup-later mono" onClick={later}>
            {SETUP_LATER}
          </button>
          <button
            type="button"
            className="mr-setup-start mono"
            onClick={start}
            disabled={saving || !canSave}
          >
            {saving ? 'Saving' : setupStartLabel(count)}
          </button>
        </div>
      </section>
    </div>
  )
}
