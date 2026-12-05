# Review 102 of the Review 101 fix

P902, 2026-12-06. Reviewed `263351f3..b88cb0f3` on main for P901. The review assumes one owner running several lanes through one bridge. The later change at `b88cb0f3` only adjusts a separate end-to-end test.

**High 0, Medium 3, Low 0.** Review 101 Finding 1 is fixed. The shared start time hides the live retry transcript, changes the retry's reported minutes and startup failure handling, and can leave a recovered task marked blocked.

| Brief | Grade | Result |
| --- | --- | --- |
| P901 (`4b9b3140`) | B- | A readiness retry stays interruptible under the original bridge ticket. The retry still needs its own attempt timing and a way for readers to distinguish it from the failed attempt. |

## Checked paths

- **Interrupt during a retry.** The recursive call passes `startedAt` to the retry (`scripts/run-lane.mjs:2882`). The runner keeps the lane lock and publishes the retry's log name with the original time (`scripts/run-lane.mjs:2406`, `scripts/run-lane.mjs:2546`). `currentRunName` checks the lock first and compares the time exactly on the original lane (`server/runs.js:1980`, `server/runs.js:1988`). The regression test waits for the first log to close and expects one continuation of the retry with the message included once (`tests/lane-interrupt.test.js:454`). The controlled-clock cases cover the lock poll while the gate is closed and the open-runs fallback when it reopens (`tests/lane-interrupt.test.js:500`).
- **A later dispatch on the same lane.** A separate start or interrupt continuation on the same bridge receives a strictly later start time (`server/runs.js:1499`, `server/runs.js:2079`). Both the original-lane lock lookup and the fallback require the ticket's exact start (`server/runs.js:1992`, `server/runs.js:2004`). The stop command checks the current lock again (`scripts/run-lane.mjs:427`, `scripts/run-lane.mjs:458`). The source takes a lock timestamp only when the lock names that log. It stores and closes active runs by log path and returns each remaining run by name (`server/lanes-source.js:640`, `server/lanes-source.js:761`, `server/lanes-source.js:816`, `server/lanes-source.js:1225`, `server/lanes-source.js:1340`). Equal times within the retry pair therefore leave a later independent run visible in `openRuns()`. A missing or different lock when a log is first seen gives it the source's observation time. The interrupt regression exercises the matching-lock route after the first log closes.
- **Records and totals.** The failed attempt is appended before the retry with its own log and usage. The retry writes a second record with its own suffixed paths, or returns that record for the project caller to write (`scripts/run-lane.mjs:2845`, `scripts/run-lane.mjs:2881`, `scripts/run-lane.mjs:2891`, `scripts/run-lane.mjs:2998`, `scripts/run-lane.mjs:2091`). The source and lost-run recovery key records by log path or name (`server/lanes-source.js:249`, `scripts/run-lane.mjs:1628`). `--list` prints both rows within its last ten, and `--stats` counts both rows and sums each reported cost (`scripts/run-lane.mjs:1700`, `src/briefs/run.js:154`, `src/briefs/run.js:203`). The bridge cost totals also count and sum rows individually within the selected period (`server/lane-costs.js:117`). Start-date filters assign both records to the original start date. The amounts still come from the separate logs and usage files. Minutes have the error in Finding 2. The runner test checks that both attempt records survive with different log names (`tests/run-lane.test.js:2212`).

Review 100 Findings 2 and 3 and the earlier narrow cases stay under `docs/agents/architecture/LIMITS.md:16` and `docs/agents/architecture/LIMITS.md:27`.

## Medium

1. **The conversation shows the failed attempt while the retry is live.** `server/runs.js:2450`, `server/runs.js:2465`, `server/runs.js:2491`, `server/runs.js:2513`, `server/runs.js:2361`, `src/ui/laneConversation.js:24`. Start an OpenCode task through the bridge. Let the first attempt exit with the readiness error, then let the retry print output and keep running. A conversation read for the active start time finds the failed attempt's record and skips the open-runs lookup. It returns the first log and labels it running because the bridge item has that same time. The live retry transcript stays hidden until the retry records. After it records, the per-lane recent list sorts the equal starts in append order. The picker keeps the first finished row at a given start, while the endpoint searches records in reverse and returns the retry transcript. This can give the retry the failed attempt's status in the picker. Any conversation read during an otherwise normal bridge retry can hit the live issue.

2. **The retry counts the first attempt's time and can miss its backup.** `scripts/run-lane.mjs:2406`, `scripts/run-lane.mjs:2787`, `scripts/run-lane.mjs:2830`, `scripts/run-lane.mjs:2888`, `scripts/run-lane.mjs:2929`, `src/briefs/run.js:154`, `src/briefs/run.js:696`. Let the first attempt fail readiness after about 30 seconds and let the retry fail the same way about 30 seconds later. The first row reports about 0.5 minutes and the retry about 1.0, so `--list` overstates the retry and `--stats` reports about 1.5 minutes of work that took about one minute. The retry's `minutes < 1` startup failure check then fails. A configured backup that should take over after the second short failure is skipped unless the log also supplies a separate limit reason. The time error applies to ordinary retries once the first attempt contributes enough time to affect rounding. The backup failure needs two short startup failures and a configured backup. A slow or unhealthy harness is enough.

3. **A successful retry can leave its first attempt blocked in the task list.** `server/lane-tasks.js:125`, `server/lane-tasks.js:172`, `server/lane-tasks.js:191`, `server/lane-tasks.js:260`. Start a project task that fails readiness and then succeeds on retry. Once the retry ends, `/api/control/issues` sees a successful record with the same task and the same start time. Recovery only accepts a success with a strictly greater start time. The first attempt remains `blocked` alongside the retry's `done` row. The same check applies to unmerged briefs. This occurs on normal successful retries whenever the retry is the only recovery for the task or brief.

## Proposed briefs

### Show the retry conversation under its bridge start time

Finding 1. When the matching record is a failed first attempt marked as retried, use the matching live retry log once it is available. Prefer the current lock's log if it matches the exact bridge start and names that retry. Keep the displayed status aligned with the newest completed record when starts tie. Test a held retry with distinct log output, then let it succeed and check the transcript and status again. Check that a separate later start on the lane cannot supply the earlier conversation.

Files: `server/runs.js`, `tests/lane-interrupt.test.js`.

### Measure each attempt from its own start

Finding 2. Keep the bridge start in the lock and the records. Use an attempt start for elapsed minutes and startup failure classification. Test two individual startup failures below one minute whose combined time reaches one minute. Check the two durations and the backup decision.

Files: `scripts/run-lane.mjs`, `tests/run-lane.test.js`.

### Clear the blocked task when its retry succeeds

Finding 3. Count a same-start success as recovery when it is the failed record's named retry. Keep the existing later-start rule for other runs and keep the plan-mode restriction. Test a successful retry of a project task, a successful retry of a brief, and an unrelated equal-time record that leaves the original failure blocked.

Files: `server/lane-tasks.js`, `tests/lane-tasks.test.js`.
