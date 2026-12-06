# Docs audit 11

Scope: `8a930cc3..ac162545` on local main. The audit covers the named docs and the stop, interrupt, readiness, ticket and test changes in P925. Code is the authority. Severity counts: High 0, Medium 1, Low 3.

## Findings

1. **Medium: The command guide gives the wrong stop identity rule.** `docs/agents/architecture/COMMANDS.md:23` says a stop with `--started-at` refuses when the lock start is missing or different. `scripts/run-lane.mjs:420` accepts a match against either `startedAt` or `bridgeStartedAt`. A missing or emptied lock also returns a successful no-run result instead of the different-run refusal (`scripts/run-lane.mjs:434`, `scripts/run-lane.mjs:455`). A caller following the guide can mistake a valid readiness retry or an already-ended run for a refusal.

2. **Low: The stop route omits failure answers needed by callers.** `docs/agents/architecture/LIVE.md:24` describes success and some 409 answers but does not name `No run is running on LANE.`, the 409 `That run is already stopping.`, or the 500 answers for a failed stop, a stop timeout and bridge shutdown. These are distinct outcomes in `server/runs.js:1693`, `server/runs.js:1718`, `server/runs.js:1805`, `server/runs.js:1875` and `server/runs.js:1882`. The failed command can also return its output in the response (`server/runs.js:1890`).

3. **Low: The stop report protocol is not documented.** `docs/agents/architecture/LIVE.md:25` says the stop reports the attempt but does not say that the bridge requests a `lane stop result: ` JSON line, what null and changed mean, or that it removes the line from the returned output. `scripts/run-lane.mjs:427`, `scripts/run-lane.mjs:434`, `scripts/run-lane.mjs:465` and `scripts/run-lane.mjs:497` produce these results; `server/runs.js:1679` and `server/runs.js:1702` request and parse them. A maintainer changing the runner or its output needs this contract to preserve stop and interrupt handling.

4. **Low: The ticket copy contract is absent.** `docs/agents/architecture/LIVE.md:25` describes the inbox and accepted start bound to a deferred interrupt but does not say that `laneTicket` and `laneTicketsFor` return separate ticket objects whose inbox array stays shared. `server/runs.js:2948` and `server/runs.js:2968` implement that contract, and `server/orchestrators.js:945` derives the accepted run identity from it. A caller needs to know which mutations are isolated and which are shared.

## Proposed briefs

### `docs/agents/architecture/COMMANDS.md`

Correct the `--started-at` rule to include `bridgeStartedAt` and the no-lock result. Keep the different-run refusal for a nonempty lock whose two starts do not match.

### `docs/agents/architecture/LIVE.md`

Add the missing 409 and 500 stop answers and optional failure output. Describe the requested stop report line, its null, changed and attempt forms, and its removal from returned output. Document the ticket copies and shared inbox.

## Checks and limits

The review 104 and 106 stop limits remain listed at `docs/agents/architecture/LIMITS.md:27` and `:28`. No stale limit was established in the scoped changes. The P908 to P918 test changes were checked where the scoped docs name helpers or timeouts. This audit does not establish that unrelated historical measurements or every older limit still hold.
