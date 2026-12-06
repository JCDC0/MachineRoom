# Review 103 of the readiness retry and load test fixes

P912, 2026-12-06. Reviewed `2d0dfc49..6951c6fa` on main for P903 and `8f73b873..2d0dfc49` for P908, P909 and P910. The review assumes one bridge running several lanes and a busy two-core CI worker. It excludes the known limits in `docs/agents/architecture/LIMITS.md`.

**High 0, Medium 8, Low 0.**

| Brief | Grade | Result |
| --- | --- | --- |
| P903 (`33bed213`) | B- | The normal retry has its own timing and transcript. The bridge ticket reaches it through either lookup. Interrupted runs still have identity and record gaps. |
| P908 (`9520f076`) | A | The waits preserve the assertions and use completion signals within the test budgets. |
| P909 (`b7e91ed1`) | B | The controlled timers remove scheduler thresholds. The credential test can hang on a retry-loop regression, and the check test can pass without stopping the child. |
| P910 (`8b4168b7`) | B- | The startup and frame waits have room inside their timeouts. The history assertions and the browser-closed check can miss regressions. |

## P903 checks

- **Review 102 Finding 1.** Fixed for a live retry and for the normal completed records. A conversation read at either start returns the live retry log and the retry's start. Once the retry finishes, the first timestamp returns the first log and the retry has its own entry. The test checks both live reads and the first attempt's final status. A forced stop can lose the retry entry, as described in Finding 3. `server/runs.js:2355`, `server/runs.js:2444`, `server/runs.js:2459`, `server/runs.js:2509`, `tests/lane-interrupt.test.js:491`.
- **Review 102 Finding 2.** Fixed when the runner records the attempts. The retry starts after the first, gets separate log and usage paths, and uses its own elapsed minutes for the startup failure check. The test gives both failures 0.6 minutes and checks that the second calls the backup. `scripts/run-lane.mjs:2782`, `scripts/run-lane.mjs:2825`, `scripts/run-lane.mjs:2876`, `scripts/run-lane.mjs:2894`, `scripts/run-lane.mjs:2926`, `tests/run-lane.test.js:2269`.
- **Review 102 Finding 3.** Fixed. A successful retry has a strictly later record. The task recovery index can mark the first failure resolved, using the existing project, brief and mode rules. The regression checks both project task rows. An open retry has its own issue ID and `in_progress` status. Its issue timestamp still uses the bridge start until completion. `server/lane-tasks.js:172`, `server/lane-tasks.js:260`, `server/lane-tasks.js:292`, `tests/lane-tasks.test.js:632`.
- **Review 101 Finding 1.** Fixed for the reported case after the first log closes. The lock and open-runs paths both match the bridge start. An owner Stop using that start also reaches the retry, since the runner accepts either exact lock timestamp. If the incoming stop targets a newer known bridge item with an older start, the bridge refuses it. The runner checks the current lock again before stopping a process. The interrupt callback and handoff still have the cases in Findings 1 and 2. `server/runs.js:1820`, `server/runs.js:1982`, `scripts/run-lane.mjs:420`, `scripts/run-lane.mjs:452`, `tests/lane-interrupt.test.js:454`.
- **Old locks.** A lock without `bridgeStartedAt` still matches on `startedAt`. The controlled interrupt test uses a first-attempt lock and restores `performance.now` after checking the gate and before waiting for the continuation. The source also has a test for a log named by an old-format lock and a test for an older log whose name fails that match. `tests/lane-interrupt.test.js:522`, `tests/lane-interrupt.test.js:564`, `tests/lanes-source.test.js:1981`, `tests/lanes-source.test.js:1999`.

### Tests for the bridge start matches

These are conclusions from the test setup and assertions. The review did not run source mutations.

| Match in `server/runs.js` | Would a test fail without it? |
| --- | --- |
| Live touched files, line 1197 | **No.** The tests do not require the retry's writes from a matching lock while the open-runs view is hidden. |
| Refusal log lookup, line 1364 | **No.** The interrupt supplies `item.logPath` directly. The first attempt's record also suppresses recovery of a missing retry record. |
| Stop by the retry's attempt start, line 1822 | **No.** The interrupt calls `stopRunningItem` directly. The test never calls the owner Stop route with the retry's start. The original bridge start takes the existing direct-match path. |
| Interrupt lock lookup, line 1986 | **Yes.** The lock case hides all open runs and waits for exactly one continuation of the retry. Comparing only the attempt start prevents that continuation. |
| Interrupt open-runs lookup, line 1998 | **Yes, through the source.** The open-runs case hides the lock from the interrupt and requires the continuation. It depends on the source exposing the bridge start. The test hides the lock after the source has adopted the retry, so it can pass without the source's metadata fallback at `server/lanes-source.js:806`. |
| Conversation lookup, line 2463 | **Yes, for both timestamp branches.** The test asks for both and requires the retry's text and start in both responses. |

## Load test checks

| Brief and file | Behaviour and wait |
| --- | --- |
| P908 `tests/tree.test.js:72` | The disk tree returns with the expected file while the deletion promise is still held. The safety deadline is 10 seconds inside 20, and cleanup releases the promise. |
| P908 `tests/slash-commands.test.js:581`, `tests/slash-commands.test.js:812` | The prompt and chat assertions still run after spawn, turn completion and branch events. The longest sequence has three 5-second waits inside 20. The separate first-turn wait has 10 seconds. |
| P908 `tests/sub-effort.test.js:28`, `tests/orchestrator-saved-program.test.js:41`, `tests/orchestrator-saved-program.test.js:215` | The fake spawn signals when it captures the command, within 10 seconds. The working and idle checks for an effort save allow 6 and 8 seconds inside 20. All assertions on the command, result and saved effort remain. |
| P909 `tests/credential-lock.test.js:328` | Both access-denied cases keep denial active and check the 2-second deadline on a controlled clock. The synchronous test restores both mocks. Its failure-path bound is in Finding 5. |
| P909 `tests/bridge-stream.test.js:617` | The release timer is pending at 999 ms and finishes at 1 second. Real timers are restored before waiting up to 10 seconds for the ordered SSE frames and their original payloads. |
| P909 `tests/check-timeout.test.js:53` | The fake child and timers advance the timeout and settle window in 80 ms of simulated time. The output checks remain. The test still calls the real process list with fake timers active. See Finding 6. |
| P910 `tests/lanes-source.test.js:747` | The 20-second wait still checks queued, running and 498 log frames, now inside a 40-second test. The subscription can read those frames live. See Finding 7. |
| P910 `tests/machine-up.test.js:72`, `tests/machine-up.test.js:204` | Address and missing-opener text use stdout events and share 15 seconds inside 30, with up to 10 seconds for exit. The other address callers get a 15-second bound. The health fetches in the first two callers rely on the test timeout. The no-open caller retains its 300 ms sleep. See Finding 8. |
| P910 `tests/soak.test.js:106`, `tests/soak.test.js:138` | The simulated soak restores timers before checking the results. The bridge soak waits for the terminal frame twice against one 70-second budget inside 90, with bridge shutdown in cleanup. See Finding 7 for the retained frames. |

## Medium

1. **A deferred interrupt can pick up a newer dispatch on the same lane.** `server/orchestrators.js:954`, `server/orchestrators.js:972`, `server/orchestrators.js:998`, `server/runs.js:2027`. Queue an interrupt while a retry is ending. If the old runner closes and a queued dispatch starts before the deferred callback runs, the callback still holds the old inbox. Ending its ticket leaves its queued entries intact. The callback looks up the new item by lane and uses the new item's start for the lock check and stop. The old message can stop and continue the new run. This is an uncommon same-turn ordering when replies and dispatches overlap. It needs no stale process ID or long pause. The route's timestamp check happens before the callback is queued.

2. **The interrupt can stop the retry and continue from the failed first log.** `server/runs.js:1982`, `server/runs.js:2040`, `server/runs.js:2047`, `server/runs.js:2073`, `scripts/run-lane.mjs:420`, `scripts/run-lane.mjs:2884`. Send an interrupt after the first attempt has saved its failure while its log is still named in the lock. Let the retry publish its lock before the stop command checks it. The lookup retains the first log name, while the stop accepts the retry's bridge start and stops the retry. The continuation and message file point to the first attempt. A reply during the startup handoff and an ordinary child launch delay can hit this window. The retry test starts later, after the first log closes.

3. **Stopping the retry can leave only the first attempt's record.** `scripts/run-lane.mjs:465`, `server/runs.js:1339`, `server/runs.js:1361`, `server/runs.js:1399`, `server/runs.js:1612`. Stop a live retry and let the stop command kill the runner before it appends the retry's row. The bridge may find the retry log, but its failure writer returns as soon as it finds the first attempt's row for the same lane and bridge start. The retry has no finished row in the bridge list or conversation picker. The CLI can recover it from metadata later, and an interrupt continuation can recover it by name. A plain owner Stop has no such follow-up. This can happen in an ordinary force stop, especially on Windows. The bridge's synthetic record path also still uses the bridge timestamp and elapsed time if it reaches the write.

4. **The new match coverage leaves route-specific retry paths unprotected.** `server/runs.js:1197`, `server/runs.js:1364`, `server/runs.js:1822`, `server/lanes-source.js:806`, `tests/lane-interrupt.test.js:501`. A retry can lose its live touched files before the source adopts it, or the owner Stop route can refuse its attempt timestamp, while the interrupt cases still pass. A source that drops the metadata fallback can still pass when it has read the lock during adoption. These are plausible regressions at the three separate callers and the source fallback. The refusal match also needs an assertion once the missing-record path in Finding 3 is fixed.

5. **The credential deadline test can hang on the retry bug it exercises.** `tests/credential-lock.test.js:334`, `tests/credential-lock.test.js:341`, `server/family.js:224`. If a retry loop stops calling `Atomics.wait` on access denial, the test's clock stays at zero and the permanent denial keeps the synchronous loop running. The worker cannot run its test timeout or restore the mocks. The production loop would busy-spin until its real deadline. This is a credible failure when the retry branches are changed.

6. **The bounded check timeout test can pass without stopping the child.** `tests/check-timeout.test.js:53`, `server/processTree.js:91`, `server/processTree.js:462`, `server/processTree.js:471`. If timeout handling skips `kill(child)`, the fake never emits the exit this test describes. The fallback timer still resolves with the expected failure and output. A real test subprocess could keep running while this check stays green. The fake also permits the result to settle early. The timeout callback still calls the real process list while timers are mocked. That call alone allows 20 seconds, the whole test budget. The test can stub the list, check the stop and exit at 20 ms, then require the result to stay pending for the remaining 60 ms.

7. **The history tests can pass with the wrong retained frames.** `tests/lanes-source.test.js:766`, `tests/soak.test.js:159`, `server/index.js:693`. In the open-run test, the subscriber can attach before the lane source reads the log. If the bridge stops pinning the two start frames, a subscriber that sees the first 500 frames live can still satisfy every assertion. The soak opens a fresh stream after completion, but checks only its size and terminal status. A trim that drops newer log frames while keeping 500 total and the terminal frame can still pass. Subscription before the next source poll is normal. A change in the trim order is a credible regression.

8. **The no-open check can pass before the browser decision.** `tests/machine-up.test.js:235`, `bin/machine-room.mjs:202`, `bin/machine-room.mjs:207`. The helper now bounds address startup. Its no-open caller still sleeps 300 ms before checking for no diagnostic. If the flag is ignored and the child is descheduled after printing the address, the parent can check and kill it before it reaches the browser call. The false pass needs a short scheduling delay, which is plausible on a busy runner. Wait for a child event after the decision and drain stdout before checking for absence.

## Proposed briefs

### Keep interrupt and stop tied to the selected attempt

Findings 1 to 4. Bind deferred messages to the ticket and run that accepted them before doing a lane lookup. Keep the selected continuation name in step with the attempt the stop command actually stopped during a retry handoff. Write a missing retry record from the matching log and attempt metadata, with a duplicate check for that specific log. Test a stale callback, a handoff during stop, both stop time inputs, the lock-only touched view and metadata adoption with no matching lock.

Files: `server/runs.js`, `scripts/run-lane.mjs`, `tests/lane-interrupt.test.js`, `tests/lanes-source.test.js`.

### Bound the controlled timeout tests on failure

Findings 5 and 6. Give the credential test a clock that advances even if the wait call is skipped and assert the expected backoff. Check the fake child's stop, exit and settle deadline in separate steps. Stub the process list for the fake child.

Files: `tests/credential-lock.test.js`, `tests/check-timeout.test.js`.

### Check replayed history and startup completion

Findings 7 and 8. Wait for enough live frames to force trimming before reopening the pinned-run history. Assert the replayed start frames and complete retained suffix. Make the no-open test observe startup after the browser decision and drain the child's output.

Files: `tests/lanes-source.test.js`, `tests/soak.test.js`, `tests/machine-up.test.js`.
