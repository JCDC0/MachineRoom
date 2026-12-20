# Review 128: the batch since the last push

Findings: 5. Highest severity: Medium.
High: 0. Medium: 1. Low: 4.

Read-only review of `git diff 7708a892..e96f295c -- server src scripts tests` (P1021 to P1031, P1030b, and P1029 in `src/Stage.jsx` and `src/ui/pageVisibility.js`). The 20 changed test files passed (668 tests). Note that P1032 is briefed at `141e116d` and is not part of `7708a892..e96f295c`.

## Findings

1. **Medium: `stopLane` prints two `lane stop result:` lines when the same runner replaces the lock after the harness kill.**
   `scripts/run-lane.mjs:476-483`, `server/runs.js:1767-1780`, `tests/run-lane-stop.test.js:994-1026`.
   P1030b moved the main attempt report after the kill loop, but kept the early print at `scripts/run-lane.mjs:479` (`if (attempt && failed === 0) reportStop(attempt)`) right before `return reportStop({ changed: true })` at line 482.
   Failure scenario: on a readiness retry where the same runner PID replaces `<lane>.lock` between killing `holder.child` and checking `holder.pid`, `stopLane` prints `lane stop result: {"log":"first.log","startedAt":"..."}` and then `lane stop result: {"changed":true}` and exits 0. `runStopCommand` (`server/runs.js:1767-1774`) loops over every prefix line and overwrites `attempt` with the last one (`{ changed: true }`). `stopRunningItem` (`server/runs.js:1884-1885`) then retries `runStopCommand` with the old `wantedStart`; `stopLane` rejects the newer lock with `differentRunText` and exit 1, so the bridge returns 409 `STOP_MISMATCH_PROBLEM`, calls `releaseUnstopped()`, and drops the killed attempt report. The new test at `tests/run-lane-stop.test.js:1020` uses `.find((line) => line.startsWith('lane stop result: {"log"'))`, so it passes despite the second `{ changed: true }` line.
   Fix: emit exactly one `lane stop result:` line from `scripts/run-lane.mjs:478-483` (matching lines 524 and 553, `return reported ? 0 : reportStop({ changed: true })`, or carrying both facts in a single report if the bridge must distinguish a killed first attempt from a live retry), update `runStopCommand` only if the contract changes, and assert in `tests/run-lane-stop.test.js` that only one `lane stop result: ` line was printed.

2. **Low (recorded as a limit in `docs/agents/architecture/LIMITS.md` by P1034): Hermes `retiredFloorTime` can permanently ignore qualifying sessions with an earlier timestamp.**
   `server/hermes-sessions.js:430-452`, `server/hermes-sessions.js:517`.
   When more than `MAX_RETIRED` (200) sessions retire, `rememberRetired` evicts the oldest entry and raises `retiredFloorTime` to `Math.max(retiredFloorTime, dropped.rowTime)`, where `rowStamp` is `Math.max(last_activity_at, started_at, ended_at)`.
   Failure scenario: after 200 retired sessions, if a long-lived session with a later `last_activity_at` (or clock-ahead `ended_at`) retires and is evicted before an older-stamped session finishes qualifying (for example a root created before that timestamp that appears on a later DB sync, a session after a clock step back, or a lane session whose skip lifts later), `rowStamp(row) <= retiredFloorTime` at line 517 skips that root permanently until restart. In addition, `rowChangedSinceRetired` (line 430) checks only `rowStamp(row) > entry.rowTime || timeMs(row?.ended_at) !== entry.endedAt`, so a retired root or child that gets a new message without updating `last_activity_at` or `ended_at` stays retired and misses the message.
   Fix: stop filtering unrelated roots by a global `retiredFloorTime`; gate retired replay by message id (`initialLastId`) or per-id cursor, or document the 200-session timestamp assumption in `docs/agents/architecture/LIMITS.md`.

3. **Low (recorded as a limit in `docs/agents/architecture/LIMITS.md` by P1034): OpenCode `evictedSeq` can drop an out-of-order row at `info.since`, and `sent` LRU eviction can replay an old tool call.**
   `server/opencode-sessions.js:253-273`, `server/opencode-sessions.js:420-430`, `server/opencode-sessions.js:474-475`.
   When more than `MAX_HANDLED` (200) messages share `info.since`, `pruneHandled` evicts the lowest `seq` at `info.since` and raises `info.evictedSeq`. `sent` is also capped at `MAX_SENT` (200) per session.
   Failure scenario: if an unseen message with `row.seq <= info.evictedSeq` is committed late at the same millisecond as `info.since`, line 475 skips it permanently. Separately, once a session emits more than 200 completed tool calls, the oldest tool id is removed from `sent`; if the assistant message holding that older tool call is later updated (`time_updated` increases, bypassing `handled`), line 421 sees it as unsent and emits the old `tool_use` frame again.
   Fix: record both bounds as accepted tradeoffs in `docs/agents/architecture/LIMITS.md`, or keep a small secondary guard for updates to older messages while the session stays open.

4. **Low (fixed by P1034): `pruneUntrackedDirs` scans every `state.files` key when evicting an untracked file from an empty folder.**
   `src/model/state.js:196-243`, `src/model/state.js:258`, `src/model/state.js:392`, `src/model/state.js:476`, `src/model/state.js:481`, `src/model/state.js:507`, `src/model/state.js:524`.
   When `pruneUntracked` drops a file whose ancestor is in `state.untrackedDirs`, `pruneUntrackedDirs` iterates all of `state.files.keys()` whenever no remaining untracked file shares that folder.
   Failure scenario: on a 200,000-file repository, once a live session touches more than `UNTRACKED_FILE_LIMIT` (2,000) untracked files, every eviction from a now-empty unique folder never clears `folders` early and scans all 200,000 keys. If 2,000 or more untracked files stay held by open calls, `untracked.size > UNTRACKED_FILE_LIMIT` stays true and `pruneUntracked` repeats `openCallPaths` and the untracked scan on every `ensureFile`, `tool.end`, `error`, `run.end`, and `agent.end`.
   Fix: keep a small refcount map for untracked directories and skip re-running `pruneUntracked` inside `ensureFile` when the previous pass evicted nothing until a call or run ends.

5. **Low (fixed by P1034): `livePlayer.addFile` leaves a previously untracked file marked `exists: false` and `missingFiles` elevated.**
   `src/live/livePlayer.js:23-29`, `tests/live.test.js:1153-1161`.
   When an agent touches `a/b.js` before the tree reports it, `ensureFile` inserts `{ path: 'a/b.js', exists: false, ... }` and increments `state.missingFiles` (`src/model/state.js:244-249`). When the bridge later reports `a/b.js`, `addFile` deletes it from `state.untrackedFiles` and removes its ancestors from `state.untrackedDirs`, then returns at line 26 without setting `file.exists = true` or decrementing `state.missingFiles` (unlike `applyTouch` on write at `src/model/state.js:289-292`). `tests/live.test.js:1157` manually inserts `exists: true`, so it would not catch this.
   Fix: when `state.files.get(path)` already exists with `exists === false`, set `file.exists = true`, decrement `state.missingFiles`, and increment `state.fileVersion`; update `tests/live.test.js` to add the untracked file through `player.push` first and assert `exists: true` and `missingFiles === 0`.

## Checks against earlier fixes and batch goals

- **P927 and review 107 finding 1:** preserved. `stopLane` prints the attempt report right after the kill loop when no kill failed and no run was unseen, before descendants and leftovers are handled (`scripts/run-lane.mjs:506-512`). The existing cleanup-failure and deadline tests in `tests/lane-interrupt.test.js` and `tests/run-lane-stop.test.js` pass unchanged.
- **P931:** preserved. `sharedBackupForStop` still runs before `runStopCommand` and records the backup once (`server/runs.js:1879`, `1939`).
- **P896 and review 99 finding 1:** preserved. P1020 was not merged, and `server/hermes-sessions.js` was not changed to keep database guesses after a lane exits.
- **Failover and stop path (`scripts/run-lane.mjs`, `server/runs.js`):**
  - `claimBackupTicket` separates HTTP refusal from no bridge, no ticket, and network error (`scripts/run-lane.mjs:2235-2251`). On refusal, `startFailover` prints one plain line, switches back and deletes `${branchBefore}-on-${target}` for project runs, starts no backup, and releases the backup lock in `finally` (`scripts/run-lane.mjs:2323-2328`).
  - Continuation failover appends `interruptText` without passing `continueFrom` or resuming the session on the backup (`scripts/run-lane.mjs:2329-2335`).
  - Bridge shutdown during `waitForItemClose` returns `{ ok: false, status: 500, error: 'The bridge stopped.', output: '' }` with no `recordStoppedBackup` or `recordRefusal` call (`server/runs.js:1929-1931`). `stopAll()` clears `running` synchronously (`server/runs.js:2334`), so line 1920 cannot fire a second `killTree` after shutdown begins during the first settle wait.
  - `recordRefusal` reads `meta.continues` for queue tasks and confines the fallback interrupt file read with `runLogInside` (`server/runs.js:1437-1446`).
- **Session readers, parsers, and state:**
  - `server/claude-sessions.js` and `server/agy-sessions.js` detect replaced transcripts with `dev`, `ino`, and birthtime using `bigint: true` (falling back to injected `statFile` in AGY tests) and handle `null` identities safely. Claude confines `sessionDir`, `subagents`, and `agent-<id>.jsonl` with `realpathSync.native` at all three levels (`server/claude-sessions.js:421-425`).
  - `src/harnesses/acp.js:198-203` keys calls by `${callSession}\u0000${id}` and prefixes non-parent activity ids while leaving single-session parent ids unchanged.
  - `src/model/parsers/agy.js:113-201` caps ended child conversations at 200 oldest-first and deletes from `conversations` only when the stored child is still `ended`.
  - `scripts/mr-agent.mjs:1486-1531` keeps shorter replies whole when they fit their share and splits the spare JSON-encoded budget evenly across cut replies without exceeding `limit`.
- **Hidden-tab pause:** `src/live/bridge.js`, stream reconnects, owner sends, and click handlers are untouched. `useBridgeHealth`, all three `OrchestratorChat` effects (list, chat, team), and all six `Stage.jsx` effects pause timers and notices while hidden and read once on return.
- **Runs and control routes:** `touchedForLog` skips re-reading from byte 0 once `cut` is true and the log has not shrunk or been replaced (`server/runs.js:1166-1169`). `createControlApi` accepts `runsFolder` and `server/index.js` passes `lanesSourceObject.folder` to both APIs. `POST /api/control/runs` rejects mixed `task` and `briefs`. `laneStartProblem` uses `recordsDir()` and reads saved active lanes when helpers are omitted. `matchesRoom` accepts project records for the room's own checkout and its lane worktrees by real path, intentionally updating `GET /api/control/issues` and `GET /api/control/runs` alongside conversation lookup (`tests/control-routes-speed.test.js:509-516`).
- **Test quality check:**
  - `tests/run-lane-stop.test.js:1020` misses the second `lane stop result: {"changed":true}` line (Finding 1).
  - `tests/live.test.js:1157` seeds `exists: true` directly and misses Finding 5.
  - `tests/live-touch-overlap.test.js:362` changed `appendFileSync` to `writeFileSync` to trigger a shrink reset after the P1025 `cut` cache change, which matches the new behavior.
  - `tests/stage-family-top.test.js:213-246` checks `updateLabels` mount/notice/return without fake timers; the other five `Stage.jsx` effects rely on `pollWhileVisible`'s unit test in `tests/page-visibility.test.js`.
  - The remaining new tests directly exercise their fixes and would fail with them undone.

## Proposed briefs

### Emit one stop report when a retry replaces the lock

Finding 1. Make `scripts/run-lane.mjs:478-483` emit only one `lane stop result:` line instead of both `attempt` and `{ changed: true }`, and tighten the test in `tests/run-lane-stop.test.js`.

Files: `scripts/run-lane.mjs`, `tests/run-lane-stop.test.js`, `docs/agents/CHANGELOG.md`

### Mark reported untracked files as existing in live state

Finding 5. Update `addFile` in `src/live/livePlayer.js` to set `file.exists = true` and decrement `state.missingFiles` when a previously untracked file appears in the tree, and test via `player.push`.

Files: `src/live/livePlayer.js`, `tests/live.test.js`, `docs/agents/CHANGELOG.md`

### Document reader bound limits and avoid full scans on untracked eviction

Findings 2, 3 and 4. Record the Hermes 200-retired timestamp assumption and OpenCode 200-entry `evictedSeq` and `sent` limits in `docs/agents/architecture/LIMITS.md` (or tighten `retiredFloorTime` to per-id cursors in `server/hermes-sessions.js`), and add an untracked-dir refcount and no-op pass skip to `src/model/state.js`.

Files: `server/hermes-sessions.js`, `src/model/state.js`, `docs/agents/architecture/LIMITS.md`, `tests/hermes-sessions.test.js`, `tests/state-focus.test.js`, `docs/agents/CHANGELOG.md`

## Verification

- `npx.cmd vitest run` on all 20 batch test files (`tests/acp-harness.test.js`, `tests/agy-sessions.test.js`, `tests/bridge-routes.test.js`, `tests/claude-sessions.test.js`, `tests/control-routes-speed.test.js`, `tests/hermes-sessions.test.js`, `tests/lane-costs.test.js`, `tests/lane-interrupt.test.js`, `tests/live-touch-overlap.test.js`, `tests/live.test.js`, `tests/mr-agent-inbox.test.js`, `tests/opencode-sessions.test.js`, `tests/page-visibility.test.js`, `tests/parsers.test.js`, `tests/project-dispatch.test.js`, `tests/run-failover.test.js`, `tests/run-lane-stop.test.js`, `tests/runs-cache.test.js`, `tests/stage-family-top.test.js`, `tests/state-focus.test.js`): 20 passed, 668 passed (158.75s).
- Full `npm test` and `npm run build` were not run (review-only doc change, per brief).
- Live browser checks and visual room checks were not run and are left to the orchestrator.
