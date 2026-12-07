import AutocompactInput from './AutocompactInput.jsx'
import { orchestratorEntry } from './agentStrip.js'
import { agentContext } from './agentContext.js'
import { contextTitle } from './contextRing.js'

const NOTHING_TO_SAY = new Set(['not reported', 'none'])

function hasValue(value) {
  const text = String(value ?? '').trim()
  return text.length > 0 && !NOTHING_TO_SAY.has(text.toLowerCase())
}

function dockRows(context) {
  const candidates = [
    ['Status', context.status || 'idle'],
    ['Sector', context.sector],
    ['Lanes', context.lanes],
    ['Scope', context.scope],
    ['Restricted', context.restricted],
    ['Set by', context.setBy],
    ['Key', context.key],
    ['Harness', context.harness],
    ['Model', context.model],
    ['Task', context.task],
    ['Command', context.command],
    ['Cost', context.cost],
    ['Tokens', context.tokens],
  ]
  const rows = []
  for (const [label, value] of candidates) {
    if (label !== 'Status' && !hasValue(value)) continue
    rows.push([label, value])
  }
  return rows
}

export default function AgentDock({
  agent = null,
  working = null,
  lanes = null,
  costs = null,
  liveRuns = null,
  tasks = null,
  log = null,
  orchestrator = null,
  client = null,
  onFocus = () => {},
  onToggleTerminal = () => {},
  onOpenChat = () => {},
  onSaved = () => {},
}) {
  const context = agentContext({ agent, working, lanes, costs, liveRuns, tasks, log, orchestrator })

  if (context.empty) {
    return (
      <section className="agent-dock" aria-label="Agent context">
        <p className="agent-dock-line is-dim mono">{context.message}</p>
      </section>
    )
  }

  const rows = dockRows(context)
  if (context.isOrchestrator && context.context) {
    rows.push(['Context', contextTitle(context.context.tokens, context.context.window)])
  }
  const settings = context.isOrchestrator ? orchestratorEntry(orchestrator, context.key) : null

  return (
    <section className="agent-dock" aria-label="Agent context">
      <div className="agent-dock-head">
        <h2 className="agent-dock-name">{context.name}</h2>
      </div>
      <dl className="agent-dock-rows">
        {rows.map(([label, value]) => (
          <div className="agent-dock-row" key={label}>
            <dt>{label}</dt>
            <dd
              className="mono"
              style={String(value).includes('\n') ? { whiteSpace: 'pre-line' } : undefined}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {settings && (
        <div className="agent-dock-autocompact">
          <AutocompactInput orchestrator={settings} client={client} onSaved={onSaved} />
        </div>
      )}
      <ol className="agent-dock-log" aria-label="Recent log lines">
        {context.log.length === 0 ? (
          <li className="agent-dock-line is-dim mono">No log lines.</li>
        ) : (
          context.log.map((line, index) => (
            <li className={`agent-dock-line is-${line.tone} mono`} key={`${index}-${line.text}`}>
              {line.text}
            </li>
          ))
        )}
      </ol>
      <div className="agent-dock-actions">
        <button type="button" onClick={() => onFocus(context.key)} disabled={!context.key}>
          Focus
        </button>
        <button type="button" onClick={() => onToggleTerminal(context.key)} disabled={!context.key}>
          Log
        </button>
        {context.addressUrl && (
          <button
            type="button"
            title={context.address}
            onClick={() => window.open(context.addressUrl, '_blank', 'noopener,noreferrer')}
          >
            Open address
          </button>
        )}
        {context.isOrchestrator && (
          <button type="button" onClick={() => onOpenChat()}>
            Open chat
          </button>
        )}
      </div>
    </section>
  )
}
