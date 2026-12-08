# Test audit 3, December 2026

Read-only audit of every test added or changed from `8daf241a` to `45709086` across the 16 test files in `git diff --stat 8daf241a 45709086 -- tests`. No test was run. All conclusions come from reading the diffs and current code. Findings already reported in `docs/agents/AUDIT-2026-12-TESTS-2.md` are excluded; the two P948 tests added afterward (`b438d2f3`) are audited here.

## Audit by test

| Test (`file:line`) | Change it guards | Catches undo | Why |
| --- | --- | --- | --- |
| `tests/acp-harness.test.js:136` | `src/harnesses/acp.js:206, 222, 237` (`kindKnown` gate for late ACP tool kinds, P963) | yes | Line 142-144 fails because without `kindKnown`, line 138 emits `tool.start` immediately as `tool: 'other'` with `touches: []` and ignores the later `read` kind and location. |
| `tests/acp-harness.test.js:148` | `src/harnesses/acp.js:236-237` (start kindless ACP calls on `in_progress`, P966) | yes | Line 153 fails because without `running`, the `in_progress` update on line 151 returns `[]` instead of a `tool.start` activity. |
| `tests/acp-permissions.test.js:119` (`plan`) | `scripts/acp-run.mjs:230-235` (reject once on always-only allowed call outside Bypass, P967) | yes | Line 127 fails with `[{ outcome: 'cancelled' }]` instead of `[selected('deny')]`. |
| `tests/acp-permissions.test.js:119` (`auto`) | `scripts/acp-run.mjs:230-235` (reject once on always-only allowed call outside Bypass, P967) | yes | Line 127 fails with `[{ outcome: 'cancelled' }]` instead of `[selected('deny')]`. |
| `tests/acp-permissions.test.js:193` (`plan`, `auto`, `bypass`) | `scripts/acp-run.mjs:234-235` (keep `allow_always` fallback to `bypass` only, P963) | yes | Line 200-202 fails for `plan` and `auto` because the undone fallback matches `startsWith('allow')` on `allow_always` and returns `selected('always')` instead of `{ outcome: 'cancelled' }`. |
| `tests/agent-context.test.js:543` | `src/ui/AgentDock.jsx:64` (`contextTitle` formatting in dock row, P949) | yes | Line 560 fails because the rendered HTML shows `60% of 200000 tokens` instead of `120k of 200k tokens`. |
| `tests/agent-context.test.js:563` | `src/ui/agentContext.js:201` and `src/ui/AgentDock.jsx:64` (formatted unknown-window label without `null`, P949) | yes | Line 573 fails with `12500 tokens` if `agentContext.js:201` is undone, and line 586 fails on `12.5k tokens of null tokens` if `AgentDock.jsx:64` is undone. |
| `tests/agent-context.test.js:589` | `src/ui/AgentDock.jsx:64` (`contextTitle` formatting with autocompact, P949) | yes | Line 603 fails because the rendered HTML shows `85% of 200000 tokens` instead of `170k of 200k tokens`. |
| `tests/autocompact.test.js:116` | `src/ui/autocompact.js:106` (comma-formatted token bounds in `valueProblem`, P949) | yes | Lines 120-122 fail because `valueProblem` returns `1000 to 10000000.` without commas. |
| `tests/autocompact.test.js:219` | `src/ui/autocompact.js:106` (comma-formatted token bounds in `AutocompactInput`, P949) | yes | Line 227 fails because rendered HTML contains `1000 to 10000000.` without commas. |
| `tests/claude-sessions.test.js:316` | `server/claude-sessions.js:372` (`/^[\w-]{1,128}$/` guard on `agentId`, review 117) | yes | Five `..` parts after `agent-` resolve lexically to `join(sessionsFolder, '..', 'outside.jsonl')`, so undoing to `if (!agentId) return` reads `outside.jsonl` and fails line 337. |
| `tests/family-tree-ui.test.js:370` | `src/ui/FamilyTree.jsx:134-138, 991, 1290` (`keptSubMode` Bypass rule across harness switch and refresh, P948) | yes | Line 387 fails with `'bypass'` because after the `orchestrator` refresh at line 384, `chosenSubMode('codex', 'bypass')` retains `'bypass'` when `keptSubMode` is undone. |
| `tests/family-tree-ui.test.js:1705` | `src/ui/family.js:51-55` (singular `seat` when count or limit is 1, P949) | yes | Lines 1715-1719 fail with `Ring 1 · 1 seats, no limit` and `Ring 2 · 1 of 1 seats`. |
| `tests/hermes-sessions.test.js:357` | `server/hermes-sessions.js:315` (`processAlive` instead of `isHolderAlive`, P948) | yes on Windows, no on non-Windows | Line 370 fails on Windows because `isHolderAlive` calls `listProcesses` via `spawnSync`, but passes on Linux and macOS because `scripts/lane-lock.mjs:48` returns `true` before listing processes. |
| `tests/lane-interrupt.test.js:1751` (`attached`) | `scripts/run-lane.mjs:2170, 2187, 2215` (backup brief continuation refactored into `it.each`, P956) | no | Passes with `9ca38cc2` undone because `previous.branch` and the checked-out branch already equal `briefBranch`, so `branchSuffix` is not used. |
| `tests/lane-interrupt.test.js:1751` (`detached`) | `scripts/run-lane.mjs:2170, 2187, 2215` (keep `-on-backup` suffix on detached backup continuation, P956) | yes | Lines 1923, 1931, 1934 and 1935 fail because undoing `branchSuffix` drops `-on-backup` from both the prompt switch instruction and `runnerCommit`. |
| `tests/lane-interrupt.test.js:1939` | `scripts/run-lane.mjs:1653-1666, 2168-2170` (`continuedBriefPrimaryLane` across `continues` chain, P956) | yes | `runBriefContinuationCli` fails at line 156 because `branchSuffix` is `''` and `startLane` at `:2402-2406` throws `The interrupted run worktree is on a different branch.`. |
| `tests/mr-agent-inbox.test.js:165` (`two replies`) | `scripts/mr-agent.mjs:1457-1511, 1711-1713` (`boundNewInbox` keeping all replies in a new batch, P954b) | yes | Line 192 fails for `sender0` because old `boundMessages` at `:1411-1413` drops `sender0` completely before cutting `sender1`. |
| `tests/mr-agent-inbox.test.js:165` (`a multiline reply`) | `scripts/mr-agent.mjs:1457-1511, 1711-1713` (`boundNewInbox` keeping multiline sender prefix, P954b) | yes | Line 192 fails because old `boundMessages` splits on `\n` at `:1410` and shifts off `sender0: First line`, leaving `[start cut]` without `sender0:`. |
| `tests/mr-agent-inbox.test.js:197` | `scripts/mr-agent.mjs:1480-1485, 1711-1716` (leave batch pending when marked replies exceed cap, P954b) | yes | Lines 214-217 fail because old `boundMessages` silently drops early replies until the tail fits, so the agent sends a partial batch and exits 0. |
| `tests/mr-agent-inbox.test.js:220` | `scripts/mr-agent.mjs:1468-1475` (`boundNewInbox` trimming history to send new batch whole, P954b) | yes on Windows temp, no on short paths | On Windows `%TEMP%` (`~1821` chars after dropping `oldText`), old `boundMessages` falls through to `:1411` and drops `First`, failing line 247; on Linux `/tmp` or short `TEMP` (`<= 1800` chars), old `boundMessages` already removes `oldText` at `:1374` and returns at `:1377` with `newTexts` whole. |
| `tests/orchestrator-chat.test.js:247` | `src/ui/orchestratorChat.js:252` (`in` instead of `on` in `seatConfirmText`, P949) | yes | Line 261 fails because `grantLine` says `3 lanes turned on on ring 1`. |
| `tests/orchestrator.test.js:473` | `server/orchestrator.js:2181-2186, 2219, 2228-2231` (run ACP orchestrator via `acpRunCommand` and stdin, P964) | yes | Lines 515-520 fail because without `acpRunCommand` and stdin, `script` never receives `initialize`, `session/prompt`, or `reject` and produces no reply. |
| `tests/plan-handoff.test.jsx:275` | `src/ui/LaneConversation.jsx:683` (`Could not start the run.` fallback on rejection, P949) | yes | Line 364 fails with `Could not start run.` when `startRun` rejects with an empty error (`LaneConversation.jsx:669` is not tested). |
| `tests/run-checkpoint.test.js:250` | `src/ui/Inspector.jsx:509-513` (singular `1 changed file`, P949) | yes | Lines 323 and 341 fail with `1 changed files` both without and with a recovery ref. |
| `tests/run-checkpoint.test.js:387` | `src/ui/Inspector.jsx:515-516` (singular `1 untracked file`, P949) | yes | Line 429 fails with `1 untracked files not kept`. |
| `tests/slash-chat-ui.test.js:222` | `src/ui/orchestratorChat.js:252` (`in` instead of `on` in `/grant` confirm card, P949) | yes | Line 243 fails because `container.textContent` says `3 lanes turned on on ring 0`. |
| `tests/state-runs.test.js:55` | `src/Stage.jsx:459` (reset `state.latest = 0` in `resetRunState`, review 114) | yes | Lines 60 and 62 fail because `state.latest` stays `1_000_000` after reset and after replaying time `1_000`. |
| `tests/storage-denied.test.jsx:54` | `src/ui/RoomBoundary.jsx:16-17` (strip trailing periods from error message, P949) | yes | Line 60 fails with `The room stopped: broken room..`. |

## Timing, speed, home folder and network dependencies

- **Timing and machine speed:**
  - `tests/family-tree-ui.test.js:370` uses a fixed `setTimeout(resolve, 120)` at `:385` waiting for the debounced `orchestrator` refresh.
  - `tests/lane-interrupt.test.js:1751` (`{ timeout: slowMs(180000) }`) polls `waitFor(() => launches[1])` at `:1897` and spawns `scripts/run-lane.mjs` (`slowMs(30000)`) and `git`.
  - `tests/lane-interrupt.test.js:1939` spawns `scripts/run-lane.mjs` (`slowMs(30000)`) and `git`.
  - `tests/orchestrator.test.js:473` spawns nested Node processes (`acp-run.mjs` and `agent.mjs`), waits `waitFor(..., { timeoutMs: SPAWN_WAIT_MS })` at `:513`, uses `setTimeout(..., 100)` at `:501`, and sleeps `20` ms in cleanup at `:510`.
  - `tests/acp-permissions.test.js:119, 193` spawn Node child processes with a 10-second `runAcp` deadline (`:77`).
  - `tests/mr-agent-inbox.test.js:165, 197, 220` spawn `scripts/mr-agent.mjs` with a 20-second child deadline (`:132-135`).
  - `tests/run-checkpoint.test.js:387` spawns `git` and `scripts/run-lane.mjs` and settles UI renders via `settle(20)` (`setTimeout`).
  - `tests/plan-handoff.test.jsx:275`, `tests/run-checkpoint.test.js:250`, and `tests/slash-chat-ui.test.js:222` use `settle(...)` (`setTimeout(resolve, ms)`).
- **Home folder and temp path:**
  - None of the added or changed tests read real `~/.` user session or config folders; all use temp directories under `os.tmpdir()`.
  - `tests/mr-agent-inbox.test.js:220` depends indirectly on `os.tmpdir()` path length (under `%LOCALAPPDATA%\Temp` on Windows) and `powershell.exe` in `systemPrompt` to push message length over `1800` after `oldText` is removed.
- **Network:**
  - None of the added or changed tests contact an external network. `tests/mr-agent-inbox.test.js:165, 197, 220` bind local `127.0.0.1` loopback HTTP servers on ephemeral ports.

## Proposed briefs

- **Prove `server/hermes-sessions.js` skips process listing on non-Windows too, not only on Windows.** In `tests/hermes-sessions.test.js:357`, `isHolderAlive` returns early without calling `listProcesses` when `process.platform !== 'win32'`, so `expect(list).not.toHaveBeenCalled()` cannot catch restoring `isHolderAlive` on Linux or macOS. Add an injected `isAlive` or platform seam (or test `process.platform` forced to `'win32'` via a helper seam) and assert both that `processAlive` runs and `isHolderAlive` / `listProcesses` is never invoked.
  Files: `tests/hermes-sessions.test.js`, `server/hermes-sessions.js`.

- **Make `tests/mr-agent-inbox.test.js:220` fail with `boundNewInbox` undone regardless of `TEMP` path length or OS.** Add a delivered assistant and tool turn (or use a tighter `MR_AGENT_CONTEXT_CHARS` with a short history message that old `boundMessages` only drops after `:1396`) so that removing `oldText` alone stays over the cap on `/tmp` too, forcing old `boundMessages` to truncate `newTexts` while `boundNewInbox` trims history and keeps `newTexts` whole.
  Files: `tests/mr-agent-inbox.test.js`.

- **Cover non-failover continuation alongside `attached` in `tests/lane-interrupt.test.js:1751` and make `:1923` a hard assertion.** The `attached` case at `:1751` passes with `9ca38cc2` undone because `previous.branch` is already `briefBranch`. Add a continuation case for a primary lane's own detached brief confirming `continuedBriefPrimaryLane` adds no `-on-<lane>` suffix when `failoverFrom` is absent, and change `expect.soft` at `:1923` to `expect`.
  Files: `tests/lane-interrupt.test.js`.

## Orchestrator's grading

Read back against main at `19ea26b5`.

- The two path and platform gaps hold, and they matter because CI runs on Ubuntu as well as Windows. The Hermes holder test cannot catch the undo off Windows, and the inbox trim test cannot catch it under a short temp path. Brief P974.
- The `attached` case at `tests/lane-interrupt.test.js:1751` is a guard that the attached path keeps working, not a test of the P956 change; the `detached` case and the chain test catch the undo. `expect.soft` still fails the test when it fails, so it is not weaker. No brief.
