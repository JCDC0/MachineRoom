# Review 118: harness descriptors and ACP and MCP bridges

Reviewed the descriptors, ACP and MCP bridges, and their lane and orchestrator callers at 1f50b11b. Counts: High 0, Medium 3, Low 1. The parser cases below were reproduced with in-memory inputs. The other cases follow from the code and need an end-to-end test.

1. **Medium. An ACP orchestrator starts the agent without an ACP client.** `server/orchestrator.js:2163`, `:2177`, `:2202-2212`; `src/harnesses/acp.js:349-351`; `scripts/run-lane.mjs:1231-1233`. The descriptor returns the raw ACP program and marks it `transport: 'acp'`. The lane runner wraps it in `acp-run.mjs` and sends the prompt on stdin, but the orchestrator ignores the transport and starts the raw program with stdin ignored. An ACP orchestrator receives no initialize or prompt and cannot answer the owner. This affects a user who selects ACP as an orchestrator, though the current fleet has no ACP lane. Use the ACP wrapper and provide the prompt and selected mode as the lane runner does.

2. **Medium. A restricted ACP permission can become a lasting approval.** `scripts/acp-run.mjs:224-236`. In Plan or Auto, when an agent offers only `allow_always` for an otherwise allowed read or in-project edit, the fallback selects it. The agent may remember that approval and stop asking for later operations, so the room can no longer check their kind or location. This needs an agent that offers or retains a lasting approval, but ACP agents and their options vary. In restricted modes select only a one-time allow, or cancel if none is offered. Test a later request outside the project after an always-only offer.

3. **Medium. An ACP call described in a later update loses its file touch.** `src/harnesses/acp.js:194-235`. A `tool_call` with an ID and title but no kind starts immediately as `other`. If a later `tool_call_update` supplies `kind: read` and a file location, `startCall` refuses a second start and the only end carries no touch. The room and run summary never show the file. This can happen with an agent that streams the call description in stages. Preserve and emit late details for an already started call, and test a start without kind followed by a file update.

4. **Low. ACP calls with the same ID in two sessions collide.** `src/harnesses/acp.js:194-215`, `:236-239`; `scripts/acp-run.mjs:242-248`. The parser keys its calls by tool ID alone, while the bridge records them by session and tool ID. If a parent and child session both use `same`, the second start is lost and its completion ends the first call under the child agent. The parent completion is then dropped. An in-memory probe reproduced this; its likelihood depends on an agent reusing IDs across sessions. Key parser calls and emitted activity IDs by session and tool ID, with a test for overlapping calls.

## Proposed briefs

- **Start ACP orchestrators through the client.** Test a fake ACP orchestrator receiving initialize, its selected mode and the full prompt, and returning a reply. Files: `server/orchestrator.js`, `scripts/acp-run.mjs`, `tests/orchestrator.test.js`.
- **Keep restricted ACP approvals temporary.** Test an allowed operation offered only `allow_always`, and a subsequent outside-project request. Files: `scripts/acp-run.mjs`, `tests/acp-permissions.test.js`.
- **Keep late ACP tool details.** Test a start without kind followed by a file location. Files: `src/harnesses/acp.js`, `tests/acp-harness.test.js`.

Finding 4 is an edge case for the known limits, not a fix brief.

The focused ACP test was started but did not finish in this sandbox and was stopped. No live ACP or MCP agent, external service, or visual room check was used. This review does not establish that every possible agent's arguments, permission behavior or child cleanup is safe.

## Orchestrator's grading

The three Mediums hold on main. `answerRequest` in `scripts/acp-run.mjs` falls back to any `allow` option, `allow_always` included, outside Bypass. The `acp` descriptor's `command` returns the raw program with `transport: 'acp'`, and the orchestrator spawns it with stdin ignored. P963 fixes Findings 2 and 3, and P964 fixes Finding 1. Finding 4 was fixed by P1023: `src/harnesses/acp.js` keys calls by session (using child owner id when present) and tool call id, and prefixes emitted non-parent activity ids with `<session>:` when not already prefixed while keeping single-session parent ids unchanged.
