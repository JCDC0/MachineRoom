6 findings across 8 test files in git diff 3722d2ab 9fb5bd17 -- tests (plus 1 flaky-test wait analysis).

Read-only audit of every test added or changed between `3722d2ab` and `9fb5bd17` across the 8 files in `git diff --stat 3722d2ab 9fb5bd17 -- tests` (the brief stated 9 files; git reports 8). Findings already reported in `docs/agents/AUDIT-2026-12-TESTS-4.md` are excluded. No test was run. All conclusions come from reading the diffs and source code.

## Findings

1. **Tautological assertion using production helpers:** `tests/meters-outcomes.test.js:63-86` (`formats a row with rates, M of D, fixes, repairs, wait and cost`)
   - Status: fixed by P1048.
   - Code: `src/ui/panels/format.js:73-99`, `src/briefs/run.js:247-269`
   - Why: Lines `81-84` compute the expected `cost`, `summary`, and `details` by calling `outcomeCost(0.42)`, `outcomePercent(0.75)`, `outcomeFixes(1.5)`, `outcomeRepairs(2)`, and `outcomeWait(12.3)`, which are the same helpers `outcomeRowText` calls. Breaking any of those formatters (for example dropping `%`, dropping `min`, or rounding `1.5` to `2`) still passes this test. Finite non-zero outputs for `outcomePercent(0.75)`, `outcomeFixes(1.5)`, `outcomeRepairs(2)`, and `outcomeWait(12.3)` are not asserted as literal strings anywhere else in the file.
   - Fix: Assert literal strings in lines `81-84`: `cost: '$0.42 a merge'`, `summary: '4 runs, 3 of 4 merged (75%)'`, and `details: 'fixes 1.5, repair runs 2, review wait 12.3 min'`.

2. **Real `setTimeout` waits can flake on a slow Windows runner:** `tests/meters-outcomes.test.js:60, 194, 200` (`reloads on a runs notice and not on a costs notice`, and `mountPanel` shared by lines `166, 186, 205, 214`)
   - Status: fixed by P1048.
   - Code: `src/ui/panels/MetersPanel.jsx:95-120, 147-152`, `src/ui/panels/notices.js:23-33, 56`
   - Why: `mountPanel` sleeps a real `settle(20)` (`tests/helpers/uiDom.js:527-531`) waiting for `client.outcomes()` to resolve and commit. Lines `194` and `200` sleep a real `settle(160)` against the default `100` ms notice debounce in `subscribeToNotices` (`src/ui/panels/notices.js:56`). On a loaded Windows runner, `settle(20)` can finish before React commits the rows, and `settle(160)` leaves only a 60 ms margin over the 100 ms timer (risking a false pass on line `195` if a `costs` bug fires late, or a false fail on line `201` if a `runs` reload fires late).
   - Fix: Use `vi.useFakeTimers()` with `vi.advanceTimersByTimeAsync(0)` on mount and `vi.advanceTimersByTimeAsync(200)` for notices, restoring real timers in `finally`, matching `tests/stage-family-top.test.js:221-252`.

3. **Unlabeled single-method iteration spy:** `tests/live.test.js:1363, 1375` (`clears the prune block when %s shrinks untracked files back to the limit`)
   - Status: fixed by P1049.
   - Code: `src/live/livePlayer.js:25-27, 94-95`, `src/model/state.js:232`
   - Why: Spies only on `player.state.untrackedFiles[Symbol.iterator]` (`:1363`) and asserts `expect(scanSpy).toHaveBeenCalledTimes(1)` (`:1375`), without spying on `keys`, `values`, `entries`, or `forEach` and without marking the test `(white-box)`. Switching `pruneUntracked` from `for..of` to `.forEach()` would fail line `1375` even while pruning runs. Also, `after` is never ended, so lines `1379-1380` expect `untrackedFiles.size === UNTRACKED_FILE_LIMIT + 1` and `untrackedPruneBlocked === true` either way; lines `1363-1380` do not prove pruning ran via behavior (only line `1361` catches undoing `addFile` or `dropFile`).
   - Fix: Either spy on all five iteration methods and mark the test `(white-box)` (matching `tests/state-focus.test.js:239-248`), or leave one unheld file before pushing `after` and assert that the unheld file is pruned.

4. **Unlabeled white-box iteration spies:** `tests/live.test.js:1238-1262` (`drops an emptied folder after its tree file is removed and its last untracked file is pruned`)
   - Status: fixed by P1049.
   - Code: `src/live/livePlayer.js:61-88`
   - Why: Embeds a five-method scan spy on `player.state.files` (`:1238-1259`) inside a behavior test without labeling the test `(white-box)`.
   - Fix: Add `(white-box)` to the test title or split the scan assertion into a separate `(white-box)` test so it matches `tests/state-focus.test.js:248`.

5. **Stop/retry timeout mismatch and cumulative waits in flaky test:** `tests/lane-interrupt.test.js:1581-1686` (`allows at most three interrupts per first run and lets the fourth wait for the next turn`)
   - Status: fixed by P1049; `STOP_TIMEOUT_MS` is now the listing limit plus the kill limit (30 seconds).
   - Code: `server/runs.js:55, 57, 1789, 1884-1889, 2149-2163, 2238-2269`, `server/processTree.js:5-6`, `scripts/run-lane.mjs:449, 2662`
   - Why: Three waits can run out on a loaded Windows runner (where `CI` is unset, so `slowMs` returns `1x` at `tests/helpers/timeout.js:7-9`):
     - `tests/lane-interrupt.test.js:1640` (`continuation CLI invocation ${step + 1}`, `CONTINUATION_WAIT_MS = 45000` at `:472`): `runStopCommand` times out at `STOP_TIMEOUT_MS = 15000` (`server/runs.js:55, 1789`), shorter than `LIST_TIMEOUT_MS = 20000` (`server/processTree.js:6`) used by `stopLane`'s synchronous `listProcesses()` PowerShell call (`scripts/run-lane.mjs:449`). On a retryable stop timeout or missed process-list lookup, `interruptLane` retries up to 4 times (`attempt = 0..3`) with `INTERRUPT_STOP_BACKOFF_MS = [250, 500, 1000]` (`server/runs.js:57, 2238, 2262, 2268`), totaling up to `61750` ms (or `121750` ms if `stopRunningItem`'s inner retry at `server/runs.js:1886-1889` also fires), exceeding `45000` ms.
     - `tests/lane-interrupt.test.js:470` (`timeout: slowMs(180000)`): the test chains 6 sequential `waitFor` loops totaling up to `3 * 30000 + 3 * 45000 + 30000 + 30000 = 285000` ms (`285` s > `180` s).
     - `tests/lane-interrupt.test.js:1665` (`fourth run to finish`, `CLI_WAIT_MS = 30000`): even a normal exit runs `listProcesses()` (`LIST_TIMEOUT_MS = 20000`) during cleanup (`scripts/run-lane.mjs:2662`), leaving only 10 s for the rest of call 4's teardown.
     - `waitForRunName` (`server/runs.js:2149-2163`) also has no timeout of its own, so a slow lock/meta write consumes `CONTINUATION_WAIT_MS` directly.
     - Checked and cleared: `startRun` and `laneTickets.get(item.ticket).interruptCount = interruptCount + 1` (`server/runs.js:2284-2296`) run synchronously with no `await` between them, so `callNumber === 4` cannot observe the old count.
   - Fix: Give `allows at most three interrupts per first run` its own timeout above the summed waits, raise `CONTINUATION_WAIT_MS` above the retry budget (or inject a fast stop/process-list seam when not testing Windows PowerShell listing), and consider raising `STOP_TIMEOUT_MS` above `LIST_TIMEOUT_MS` (or passing a shorter list timeout from `stopLane`).

6. **Real 150 ms sleep guarding against a duplicate orchestrator turn:** `tests/lane-interrupt.test.js:1027-1028` (`expectSingleRefusalWake`)
   - Status: left as is. A check that nothing more happens needs a wait, and a short one can only miss a fault, not fail a good run.
   - Code: `server/runs.js:1520-1530`
   - Why: Commit `db803900` added line `1027` (`await waitFor(() => rig.orchestratorCalls.length >= 1, ...)`), leaving the real `setTimeout(done, 150)` on line `1028`. On a slow Windows runner, an asynchronous duplicate turn could start after 150 ms and slip past `expect(rig.orchestratorCalls).toHaveLength(1)` (`:1038`).
   - Fix: Wait on an explicit idle/flush signal or assert directly on the refusal state instead of sleeping a fixed 150 ms.

## Audit by test

| Test (`file:line`) | Change it guards | Catches undo | Why |
| --- | --- | --- | --- |
| `tests/lane-costs.test.js:519` | `server/lanes-source.js:49-59`, `server/index.js:794, 825` | yes | Overrides and restores `TEMP`, `LOCALAPPDATA`, `XDG_STATE_HOME`, and `HOME`, and writes the decoy `9.99` record with `project: defaultBase` into `defaultRunsFolder()`; `costs`, `agents`, and `runs` (`project`-filtered) all fail if the default folder is read. |
| `tests/lane-interrupt.test.js:585` (`before stop`, `during stop`) | `server/runs.js:1910-1911, 1942-1946, 1952-1961, 2256` | yes | Undoing `handedOffBackup` or 409 return breaks `:633`, `:642`, and `:643`; undoing `notifyLaneHead` breaks `:633`; undoing `backupInterrupted` changes `note` from `'stopped by the owner'` to `'interrupted'` and breaks `:640`. (`recordStoppedBackup` call at `server/runs.js:1942` is not hit because `targetLane === item.entry.lane`.) |
| `tests/lane-interrupt.test.js:790` | `server/runs.js:1932-1934` | yes | Uses `fsHooks.onReadLock` after `stop` child closes to call `rig.bridge.stop()` before `waitForItemClose`; undoing line `1932` returns 200 and writes a record, failing `:815-818`. |
| `tests/lane-interrupt.test.js:1027` (`expectSingleRefusalWake`) | `server/runs.js:1520-1530` | yes (timing caveat) | Waits for the first orchestrator turn before checking single wake; still uses a 150 ms real sleep for duplicate absence. See finding 6. |
| `tests/lane-interrupt.test.js:1987` | `server/runs.js:1437-1465` | yes | Widened wait to default `SPAWN_WAIT_MS` (30000 ms); assertions still catch undoing queue `continues`/`interruptedBy`. |
| `tests/live.test.js:1216` | `src/live/livePlayer.js:61-88` | yes | Line `1236` (`untrackedDirs.get('a') === 1`) and lines `1265-1266` (`a/sub`, `a` dropped) fail if `pruneDirs` stops counting untracked files. See finding 4. |
| `tests/live.test.js:1272` | `src/live/livePlayer.js:61-88` | yes | Line `1294` (`untrackedDirs.get('a') === 2`), line `1314`, and lines `1337-1338` fail if `pruneDirs` drops untracked counts; line `1340` checks tree folder `b` stays. |
| `tests/live.test.js:1346` (`addFiles`, `removeFiles`) | `src/live/livePlayer.js:25-27, 94-95` | yes (via line `1361`) | Line `1361` (`untrackedPruneBlocked === false`) fails if `addFile` or `dropFile` stops clearing the flag; lines `1363-1380` rely on a single-method `Symbol.iterator` spy. See finding 3. |
| `tests/meters-outcomes.test.js:63` | `src/ui/panels/format.js:73-99`, `src/briefs/run.js:247-269` | no (for formatter output) | Calls the production helpers in `expect(...)`. See finding 1. |
| `tests/meters-outcomes.test.js:88` | `src/briefs/run.js:256-259`, `src/ui/panels/format.js:95` | yes | Checks literal `'not reported'` (for `null` and `NaN`) and `'$0.00 a merge'` (for `0`). |
| `tests/meters-outcomes.test.js:94` | `src/ui/panels/format.js:84-98` | yes | Checks literal `'1 run, 0 of 0 merged (-), 1 pending'`; removing `decided === 0 ? null : item.mergeRate` fails line `113` with `(50%)`. |
| `tests/meters-outcomes.test.js:118` | `src/ui/panels/format.js:74-98`, `src/briefs/run.js` `formatOutcomes` | yes | Checks literal strings for `ungraded`, `null` row defaults, and `formatOutcomes`. |
| `tests/meters-outcomes.test.js:166` | `src/ui/panels/MetersPanel.jsx:67-120, 254-281` | yes (timing caveat) | Lines `171-181` fail without the `Lane results` section or ordering after `Lane spend`; uses real `settle(20)`. See finding 2. |
| `tests/meters-outcomes.test.js:186` | `src/ui/panels/MetersPanel.jsx:147-152` | yes (timing caveat) | Lines `195` and `201` fail if `subscribeToNotices` subscribes to `costs` or omits `runs`; uses real `settle(160)` against 100 ms debounce. See finding 2. |
| `tests/meters-outcomes.test.js:205` | `src/ui/panels/MetersPanel.jsx:262-263` | yes (timing caveat) | Line `210` fails without `'No runs yet.'`; uses real `settle(20)`. See finding 2. |
| `tests/meters-outcomes.test.js:214` | `src/ui/panels/MetersPanel.jsx:67, 107-115, 128-134, 256-261` | yes (timing caveat) | Lines `221`, `235`, and `250` fail without `OUTCOMES_UNAVAILABLE` or error message while keeping cost sections. (`latestOnly()` cancellation at `MetersPanel.jsx:72, 97, 104, 108, 116, 129, 137` has no test.) See finding 2. |
| `tests/meters-panel.test.js:138` | `src/ui/panels/MetersPanel.jsx:254-255` | yes | Lines `140-141` fail if `Lane results` is removed or placed before `Lane spend`. |
| `tests/run-failover.test.js:156, 212, 590` | `scripts/run-lane.mjs:2237-2249, 2322-2327` | yes (212 is regression guard) | Built `FAKE_LANE_TICKET` from 4-char pieces and renamed `:212` to `regression guard:`. No new findings. |
| `tests/stage-family-top.test.js:213` | `src/Stage.jsx:1016-1017` | yes | Uses fake timers across mount, `60000` ms interval, `200` ms notice debounce, and visibility return. No new findings. |
| `tests/state-focus.test.js:248` | `src/model/state.js:193-207` | yes | Labeled `(white-box)` with five-method scan spies restored in `finally`. No new findings. |
| `tests/state-focus.test.js:286` | `src/model/state.js:232, 252, 436` | yes | Labeled `(white-box)` with five-method scan spies on both maps restored in `finally`. No new findings. |
| `tests/state-focus.test.js:326` | `src/model/state.js:428` | yes | Lines `337-340`, `346`, and `348` fail if `if (work.openCalls.delete(activity.id)) state.untrackedPruneBlocked = false` is reverted. |
