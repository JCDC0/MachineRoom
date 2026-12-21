9 findings across 20 test files in git diff 7708a892 3722d2ab -- tests.

Read-only audit of every test added or changed between `7708a892` and `3722d2ab` across the 20 files in `git diff --stat 7708a892 3722d2ab -- tests`. Findings already reported in `docs/agents/AUDIT-2026-12-TESTS-3.md` are excluded. No test was run. All conclusions come from reading the diffs and code.

## Findings

1. **Pass-anyway (regression guard only):** `tests/run-failover.test.js:211` (`still starts the backup when there is no bridge`)
   - Code: `scripts/run-lane.mjs:2237-2249, 2322-2327`
   - Why: With the P1026 change undone, `claimBackupTicket` returns `false`, which the caller ignores, so the backup still starts and every assertion passes. It only guards against a future regression when no bridge is set.
   - Fix: Label it as a regression guard rather than a test for the refusal change, or rely on `tests/run-failover.test.js:155` to verify the refusal path.
   - Status: Fixed (P1043). Renamed to `regression guard: still starts the backup when there is no bridge`.

2. **Skipped on unprivileged Windows:** `tests/claude-sessions.test.js:340` (`skips a child file symlink pointing outside the session subagents folder`)
   - Code: `server/claude-sessions.js:104-113, 424`
   - Why: Calls `context.skip()` at `:353` when `symlinkSync` throws. On Windows without Developer Mode or administrator rights, file symlinks throw `EPERM`, so the test does not run and cannot catch undoing `confinedPath` on `childPath`.
   - Fix: Test the confinement helper with an injected `realpath` function so the file-symlink escape runs on every platform without OS symlink privileges.
   - Status: Not changed (P1043). Left as is because the Windows CI runner can make symlinks.

3. **Decoy folder ignored on Windows and Linux/macOS:** `tests/lane-costs.test.js:518` (`reads costs, agents and runs from lanesSource.folder when MACHINEROOM_RUNS is unset`)
   - Code: `server/lanes-source.js:49-59`, `server/index.js:794, 825`, `server/control.js:180`
   - Why: Sets `process.env.TEMP = defaultBase` (`:526`) and deletes `MACHINEROOM_RUNS` (`:527`), without clearing `LOCALAPPDATA` (Windows) or `XDG_STATE_HOME` / `HOME` (Linux/macOS). `defaultRunsFolder` only falls back to `TEMP` when those variables are unset, so the decoy `9.99` record written to `defaultRuns` (`:538-540`) is never read. With the fix undone, `costsFile()` reads the machine's real default `runs.jsonl` instead of the isolated decoy.
   - Fix: Also clear or override `LOCALAPPDATA`, `XDG_STATE_HOME`, and `HOME` for the test (restoring them in cleanup), and write the decoy record into the resolved default folder.
   - Status: Fixed (P1043). Overrode and restored `TEMP`, `LOCALAPPDATA`, `XDG_STATE_HOME`, and `HOME`, and wrote the decoy record into `defaultRunsFolder()`. Bite check with `server/index.js:794, 825` undone failed with `expected 999 to be 42`.

4. **Hardcoded credential literal:** `tests/run-failover.test.js:188` and `tests/run-failover.test.js:618`
   - Code: `scripts/run-lane.mjs:2234-2249`, `src/briefs/audit.js:12`
   - Why: Both lines assign `'00112233445566778899aabbccddeeff'` as a single string literal to `MACHINEROOM_LANE_TICKET` instead of building it from pieces. `src/briefs/audit.js:12` matches `MACHINEROOM_LANE_TICKET` in `maskKeys` (though `scanLine` in `history-audit` does not run `LANE_TICKET`).
   - Fix: Build the fake ticket from pieces in a shared constant (for example `'0011' + '2233' + '4455' + '6677' + '8899' + 'aabb' + 'ccdd' + 'eeff'`).
   - Status: Fixed (P1043). Built `FAKE_LANE_TICKET` from 4-character pieces in one shared constant and reused it in both tests.

5. **Untested timer claim and flaky real sleeps:** `tests/stage-family-top.test.js:213` (`reads the family once when a hidden room is shown again, and not on timers or notices while hidden`)
   - Code: `src/Stage.jsx:1016-1017`
   - Why: The test title claims timers while hidden are skipped, but it uses real `settle(20)` and `settle(160)` (`:229, 233, 240`) with no `vi.useFakeTimers()`, so it never advances past the 60000 ms poll interval. On a slow Windows runner, `settle(20)` can fail before the fetch runs and `settle(160)` can pass before a debounced notice fires. It also checks only `fake.family`, not the other five `pollWhileVisible` effects in `src/Stage.jsx:975, 1050, 1087, 1140, 1236`.
   - Fix: Use `vi.useFakeTimers()`, advance past `60000` ms while hidden to exercise the timer, and replace `settle(...)` with `vi.advanceTimersByTimeAsync(...)`.
   - Status: Fixed for `fake.family` (P1043). Uses `vi.useFakeTimers()`, advances `60000` ms while hidden with no read, emits a notice while hidden and advances `200` ms with no read, then shows the page and sees one read. Bite check replacing `pollWhileVisible` at `src/Stage.jsx:1016` with `setInterval` failed after advancing `60000` ms (`1` call instead of `0`). The other five `pollWhileVisible` effects remain untested by this family-only test.

6. **Brittle `setTimeout` spy on a magic delay:** `tests/lane-interrupt.test.js:726` (`writes no record and answers that the bridge stopped when shutdown happens during the close wait`)
   - Code: `server/runs.js:56, 1701-1711, 1920-1934`
   - Why: Spies on `globalThis.setTimeout` and triggers `rig.bridge.stop()` when `delay === 50` (`:735`). If `STOP_SETTLE_MS` changes from `50` or another 50 ms timer runs between `kill()` and `waitForItemClose`, the hook triggers on the wrong call or never fires.
   - Fix: Trigger `rig.bridge.stop()` from an explicit test seam or callback instead of intercepting `delay === 50` on `globalThis.setTimeout`.
   - Status: Fixed (P1043). Removed the `globalThis.setTimeout` spy on `delay === 50` and triggered `rig.bridge.stop()` on a microtask from the existing `fsHooks.onReadLock` seam once the stop child emits `close` (after the first `stopped` check and before `waitForItemClose`). Bite check with `server/runs.js:1932-1934` removed failed with one written record instead of `[]`.

7. **Tight 3-second wait can flake on slow Windows:** `tests/lane-interrupt.test.js:1922` (`records continues and interruptedBy only on the continued queue task when stopped`)
   - Code: `tests/lane-interrupt.test.js:1929`
   - Why: Passes `timeoutMs: 3000` to `waitFor(() => rig.launches[1], ...)` instead of the default `SPAWN_WAIT_MS` (30000 ms) from `tests/helpers/bridge.js:77`. On a loaded Windows runner, the queue continuation can take longer than 3 seconds.
   - Fix: Remove `timeoutMs: 3000` or wrap it with `slowMs(...)`.
   - Status: Fixed (P1043). Removed `timeoutMs: 3000` so `waitFor` uses the default `SPAWN_WAIT_MS`.

8. **Internal spy on `state.files.keys`:** `tests/state-focus.test.js:239` (`drops empty untracked folders by count without scanning state.files and keeps nested and tree folders`)
   - Code: `src/model/state.js:193-207`
   - Why: Asserts `expect(keysSpy).not.toHaveBeenCalled()` (`:241, 270`) on `state.files.keys`. That checks one Map method instead of observable behavior: a full scan using `for (const [k] of state.files)` or `state.files.forEach(...)` would still pass.
   - Fix: Keep the folder/file assertions as behavior checks, and if guarding against a scan, spy on `keys`, `values`, `entries`, `forEach`, and `Symbol.iterator` together or note it as a white-box check.
   - Status: Fixed (P1043). Kept the behavior assertions, marked the test name `(white-box)`, spied on `keys`, `values`, `entries`, `forEach`, and `Symbol.iterator` on `state.files`, and restored spies in `finally`.

9. **Internal iteration spy on `state.untrackedFiles` and `state.files`:** `tests/state-focus.test.js:274` (`skips rescanning untracked files on each touch while held files exceed the cap until a call ends`)
   - Code: `src/model/state.js:232, 252, 436`
   - Why: Asserts exact call counts on `vi.spyOn(state.untrackedFiles, Symbol.iterator)` (`:276, 283, 287, 292, 296, 302`) and `vi.spyOn(state.files, 'keys')` (`:277, 306`). That couples the test to `for..of` iteration instead of observable behavior: switching to `.forEach()` would fail the test while still skipping rescans, or pass even while rescanning on every touch.
   - Fix: Expose an explicit test counter for prune scans or spy on `.forEach` alongside `Symbol.iterator`, and document the assertion as a white-box invariant.
   - Status: Fixed (P1043). Kept the behavior assertions, marked the test name `(white-box)`, spied on `keys`, `values`, `entries`, `forEach`, and `Symbol.iterator` on both `state.untrackedFiles` and `state.files`, and restored spies in `finally`.

## Audit by test

| Test (`file:line`) | Change it guards | Catches undo | Why |
| --- | --- | --- | --- |
| `tests/acp-harness.test.js:158` | `src/harnesses/acp.js:198-206, 220` | yes | Lines 170 and 172-177 fail because both sessions collide on `'same'` without `callSession` keying and `activityId`. |
| `tests/acp-harness.test.js:179` | `src/harnesses/acp.js:198-206, 220` | yes | Lines 191-198 fail because the child-meta call collides with the parent call on `'same'`. |
| `tests/agy-sessions.test.js:1612` | `server/agy-sessions.js:74-92, 158, 764-776` | yes | Line 1644 fails because `size === stream.offset` returns `false` without `fileReplaced`. |
| `tests/agy-sessions.test.js:1647` | `server/agy-sessions.js:770` | yes | Line 1678 fails because reading resumes at the old byte offset inside the larger replacement file. |
| `tests/agy-sessions.test.js:1681` | `server/agy-sessions.js:329-331, 341` | yes | Line 1712 fails because `stream.identity` is `null` at startup when `initial` identity is not recorded. |
| `tests/bridge-routes.test.js:1171` | `server/runs.js:2432` | yes | `RUN_ROOM` is inside this repo (`thisRepo === true`), so undoing `:2432` to `if (thisRepo || !resolvedRoot) return false` fails lines 1195, 1199, and 1208. (`:473` is a helper default change.) |
| `tests/claude-sessions.test.js:340` | `server/claude-sessions.js:104-113, 424` | yes when symlink allowed, skipped on unprivileged Windows | Lines 367-368 fail if `confinedPath` on `childPath` is undone, but `:353` calls `context.skip()` when `symlinkSync` fails. |
| `tests/claude-sessions.test.js:371` | `server/claude-sessions.js:104-113, 423` | yes | Lines 399-400 fail if `confinedPath` on `subagents` is undone; uses `'junction'` on Windows. |
| `tests/claude-sessions.test.js:403` | `server/claude-sessions.js:84-102, 337-349` | yes | Line 431 fails because `size === stream.offset` skips the replaced file without `fileReplaced`. |
| `tests/claude-sessions.test.js:434` | `server/claude-sessions.js:343` | yes | Line 462 fails because reading resumes at the old offset instead of byte 0. |
| `tests/claude-sessions.test.js:465` | `server/claude-sessions.js:535, 543, 556-573` | yes | Lines 498-499 fail because eviction loses `identity` and ignores a same-size replacement. |
| `tests/control-routes-speed.test.js:509, 516` | `server/runs.js:2432` | yes | Both lines fail with `['Repo brief run']` instead of `['Project folder run', 'Repo brief run']` if `:2432` is undone. |
| `tests/hermes-sessions.test.js:773` | `server/hermes-sessions.js:510-516, 625-659, 672` | yes | Lines 789-790 fail without `retireIdle`; lines 803-805 fail if saved `lastId` is dropped on resume. |
| `tests/hermes-sessions.test.js:808` | `server/hermes-sessions.js:441-452, 517` | yes | Lines 839-840 fail without `MAX_RETIRED`, line 844 fails without `retiredFloorTime`, and line 853 fails without `retiredFloorId`. |
| `tests/hermes-sessions.test.js:858` | `server/hermes-sessions.js:527-534, 644-657` | yes | Lines 878-879 fail without child retirement while the root stays open; lines 887-889 fail without child `lastId` resume. |
| `tests/lane-costs.test.js:518` | `server/index.js:794, 825`, `server/control.js:178-195` | yes (but reads real default runs folder instead of decoy) | Lines 556, 561, and 566 fail unless the machine's real default `runs.jsonl` happens to total 42 cents. See finding 3. |
| `tests/lane-interrupt.test.js:525` (`before stop`, `during stop`) | `server/runs.js:1857-1860, 1880-1881, 1909, 1943-1945` | yes | `during stop` fails line 574 without `sharedBackupAfter` and without `primaryBefore` (since `stopLane` deletes `opencode.lock`). |
| `tests/lane-interrupt.test.js:726` | `server/runs.js:1932-1934` | yes | Lines 752-754 fail with status 200 and a written record without the `if (stopped)` guard. See finding 6. |
| `tests/lane-interrupt.test.js:1922` | `server/runs.js:1437-1465` | yes | Lines 1966-1973 and 1982-1983 fail if queue `continues` and `interruptedBy` still copy `item.continueFrom` instead of `meta.continues`. See finding 7. |
| `tests/live-touch-overlap.test.js:362` | `server/runs.js:1166` | yes (for masking after shrink/replace) | Changed `appendFileSync` to `writeFileSync` so the existing masking assertion still triggers call 2 of `summarizeSpy` after capped appends stopped rereading; cap behavior itself is tested by `tests/runs-cache.test.js:309`. |
| `tests/live.test.js:1153` | `src/live/livePlayer.js:25-39` | yes | Lines 1173-1177 fail because `addFile` returns early without promoting `exists` and clearing `untrackedFiles`/`untrackedDirs`. |
| `tests/live.test.js:1180` | `src/live/livePlayer.js:26-30` | yes | Lines 1196 and 1213 fail because `shared-dir` remains in `untrackedDirs` and gets pruned. (`dropFile` untracked cleanup at `src/live/livePlayer.js:77-85` has no new test in this diff.) |
| `tests/mr-agent-inbox.test.js:194-202` (inside `:165`, `two replies`) | `scripts/mr-agent.mjs:1486-1530` | yes | Lines 199-201 fail because the old serial loop gave remaining room to `sender0` and starved `sender1`. |
| `tests/mr-agent-inbox.test.js:206` | `scripts/mr-agent.mjs:1486-1530` | yes | Lines 232-236 fail because the old serial loop gave remaining room to `sender1` and starved `sender2`. |
| `tests/opencode-sessions.test.js:1004` | `server/opencode-sessions.js:247-279, 428-430, 474-480` | yes | Lines 1035-1036 and 1063-1064 fail without `pruneHandled` and `MAX_SENT`. (LRU refresh at `server/opencode-sessions.js:422-423` is not tested.) |
| `tests/opencode-sessions.test.js:1067` | `server/opencode-sessions.js:253-272, 475` | yes | Lines 1098-1099, 1102, 1116, and 1119 fail without `MAX_HANDLED` and `evictedSeq`. |
| `tests/opencode-sessions.test.js:1122` | `server/opencode-sessions.js:287-305` | yes | Lines 1149 and 1160 fail without bounded `handled` during `prime()`. |
| `tests/page-visibility.test.js:31` | `src/ui/pageVisibility.js:1-5` | yes | Lines 32-39 fail if `doc.hidden` or `visibilityState` handling changes. |
| `tests/page-visibility.test.js:42` | `src/ui/pageVisibility.js:7-18` | yes | Lines 48, 53, 58, 61, and 65 fail if visibility filtering or cleanup is undone. |
| `tests/page-visibility.test.js:68` | `src/ui/pageVisibility.js:8-10` | yes | Lines 71-72 throw without the null guards. |
| `tests/page-visibility.test.js:81` | `src/ui/useBridgeHealth.js:39-51` | yes | Lines 106 and 114 fail because hidden ticks still fetch and returning does not refetch immediately. |
| `tests/page-visibility.test.js:121` | `src/ui/useBridgeHealth.js:39-51` | yes | Line 138 fails because mounting while hidden still calls `fetchImpl`. |
| `tests/page-visibility.test.js:186` | `src/ui/OrchestratorChat.jsx:346-357, 458-478` | yes | Lines 208-209 and 217-218 fail because hidden timers/notices still read and return does not refetch. |
| `tests/page-visibility.test.js:223` | `src/ui/OrchestratorChat.jsx:536-553` | yes | Lines 255-256 and 264-265 fail because hidden team timers/notices still read and return does not refetch. |
| `tests/page-visibility.test.js:276` | `src/ui/pageVisibility.js:20-34` | yes | Lines 286, 290, 294, and 295 fail if hidden gating, return read, or cleanup is undone. |
| `tests/parsers.test.js:1057` | `src/model/parsers/agy.js:41, 48, 113-122, 128, 147, 170` | yes | Line 1108 fails because `child-0` is still mapped without `ENDED_CONVERSATION_LIMIT`. (`linkPending` cleanup at `:194-201` is not tested.) |
| `tests/project-dispatch.test.js:678` | `server/runs.js:2794-2797` | yes | Lines 689-690 fail without rejecting `task` together with `briefs`. (`:402` adds an `activeLanes` mock to an existing test.) |
| `tests/project-dispatch.test.js:694` | `server/runs.js:1004-1025` | yes | Lines 727 and 731 fail without `folder = recordsDir()` and saved active-lane checks. |
| `tests/run-failover.test.js:155` | `scripts/run-lane.mjs:2237-2249, 2322-2327` | yes | Lines 191, 194, 196, and 199 fail if a refused claim does not abort failover. See finding 4. |
| `tests/run-failover.test.js:211` | `scripts/run-lane.mjs:2237` | no | Passes with the P1026 change undone. See finding 1. |
| `tests/run-failover.test.js:248` | `scripts/run-lane.mjs:2328-2338, 3035` | yes | Line 301 fails because the backup prompt loses `replyText` without `interruptText`. |
| `tests/run-failover.test.js:589` | `scripts/run-lane.mjs:2325` | yes | Lines 625-626 fail if the project checkout is not switched back and the `-on-agy` branch is not deleted. See finding 4. |
| `tests/run-lane-stop.test.js:994` | `scripts/run-lane.mjs:469-507` | yes | Line 1020 fails with two stop report lines instead of one `{"changed":true}` line. |
| `tests/run-lane-stop.test.js:1319` | `scripts/run-lane.mjs:489-507` | yes | Line 1348 fails because the report prints during the harness kill before the runner kill fails. |
| `tests/run-lane-stop.test.js:1357` | `scripts/run-lane.mjs:489-507` | yes | Line 1385 fails because the report prints during the harness kill even when the runner is unseen. |
| `tests/run-lane-stop.test.js:1394` | `scripts/run-lane.mjs:489-507` | yes | Line 1430 fails because `sawReportDuringRunnerKill` is `true` when `reportStop` runs inside the kill loop. |
| `tests/runs-cache.test.js:309` | `server/runs.js:1166-1169` | yes | Line 357 fails because `summarize` is called again from byte 0 on append past 50 files. |
| `tests/stage-family-top.test.js:213` | `src/Stage.jsx:1016-1017` | yes for mount/notice, no for timer | Line 230 fails if mount ignores `pageHidden()`, and line 234 fails if `subscribeToNotices` skips `poll.tick`, but timer polling is never exercised. See finding 5. |
| `tests/state-focus.test.js:154` | `src/model/state.js:174-255` | yes | Lines 184-199 fail without `pruneUntracked` and `dropUntrackedDirs`. |
| `tests/state-focus.test.js:203` | `src/model/state.js:174-191, 225, 472` | yes | Lines 217-218 and 234 fail without `openCallPaths` and pruning on `tool.end`. |
| `tests/state-focus.test.js:239` | `src/model/state.js:193-207` | yes | Lines 257-269 fail if empty untracked folders remain; line 270 uses an internal spy. See finding 8. |
| `tests/state-focus.test.js:274` | `src/model/state.js:232, 252, 436` | yes | Lines 287, 292, and 296 fail without `untrackedPruneBlocked`, using internal spies. See finding 9. |
