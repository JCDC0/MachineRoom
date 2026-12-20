# Review 119: the night's fixes from 8daf241a to 59adb26a

Reviewed P954b, P956, P963, P964, `1f50b11b` (Claude child agent id guard) and `475fdeb7` (hub update arguments) at 59adb26a, by reading each merge's diff, its tests and the docs it touches. Counts: High 0, Medium 0, Low 3. No test, build or live agent was run; every case below follows from the code and needs a test to confirm.

Checked and found sound: the ACP orchestrator passes only `plan`, `auto` or `bypass` to `acp-run.mjs` (the modes `modesFor('acp')` lists, and `ask` never reaches it), the minutes value is the whole number 60 that `--minutes` requires, and the stdin pipe is closed after the prompt. The agent id regex `^[\w-]{1,128}$` admits no path separator or dot. Every other caller of `hub.update` already passes two arguments. `continuedBriefPrimaryLane` still finds the primary through a chain of continuations and the continuation record keeps its own lane.

1. **Low. An ACP call that never names a kind starts only when it ends.** `src/harnesses/acp.js:236`. P963 made `ready` require `call.kindKnown`. In ACP the `kind` field is optional and means `other` when absent, so an agent that sends no kind for a tool (typically an MCP or custom tool) now gives the room no `tool.start` until its status is completed or failed. A long call shows no callout, no status line and no open call for its whole run, and a run that is stopped or crashes first never shows it at all. Before P963 such a call started at once. `ACTIVITIES.md:39` states the wait, so the doc is right, but it states it as intended. Likelihood: low to moderate, since it depends on the agent, and the harm is display only. Start a kindless call after a short grace (for example the next update or a set time), or when it has a title and a command, and keep waiting only while a file kind may still come. Test a kindless call with an `in_progress` update and no later kind.

2. **Low. A cancelled permission answer may end the whole prompt turn, not only one call.** `scripts/acp-run.mjs:232-235`. In Plan and Auto an allowed request offered only `allow_always` now answers `cancelled`. In ACP that outcome means the prompt turn was cancelled, so an agent that follows the protocol may stop its turn instead of skipping the one tool. P963's brief asked for this and the test fixes it in place, so this is a risk of the chosen answer, not a defect. Likelihood: low, because most agents offer `allow_once` beside `allow_always`. Answer with a `reject_once` option when the agent offers one and use `cancelled` only when no reject is offered. Note that a refused request already answers `reject_once` and falls back to `reject_always`, a lasting refusal, only when no one-time reject exists.

3. **Low. Later replies in a cut batch drop to a bare mark while an earlier one keeps its tail.** `scripts/mr-agent.mjs:1498-1510`. When the new batch cannot fit whole, `boundNewInbox` restores replies in order and gives the first the longest tail the cap allows, so every later reply stays at `sender: [start cut]` with no text even when a share of the budget would have kept more of each. Every reply is still delivered marked, which is what P954b set out to do, so nothing is lost silently. Likelihood: low, since it needs two or more oversized replies in one batch near the cap. Split the spare room evenly among the cut replies, or document the first-reply priority in `LIMITS.md`. The test accepts a bare mark (`mr-agent-inbox.test.js` first case), so it would not catch either choice.

## Not found

P956 and P964 each have a test that exercises the missing behavior (a detached backup continuation and a fake ACP agent that receives `initialize`, the mode and the full prompt), and the P963 permission test covers all three modes and a later outside-project request. The Claude id guard has a test in `tests/claude-sessions.test.js`. No doc line the six changes made wrong was found beyond the note in finding 1.

## Proposed briefs

- **Start kindless ACP calls before they end.** Test a kindless call with an in-progress update and no later kind, and keep the late-kind test of P963. Files: `src/harnesses/acp.js`, `tests/acp-harness.test.js`, `docs/agents/architecture/ACTIVITIES.md`.
- **Answer a refused-by-policy always-only ACP request with a reject when one is offered.** Test an always-only offer beside a one-time reject in Plan and Auto. Files: `scripts/acp-run.mjs`, `tests/acp-permissions.test.js`.

Finding 3 is a known limit to record in `LIMITS.md`, not a fix brief.

## Orchestrator's grading

No High or Medium, so tonight's fixes hold. Findings 1 and 2 stay Low and get briefs, P966 and P967, for the next session. Finding 3 was fixed by P1024: `boundNewInbox` in `scripts/mr-agent.mjs` keeps shorter replies whole when they fit in their share and splits the remaining room evenly across cut replies while keeping every reply marked and the batch within the cap.
