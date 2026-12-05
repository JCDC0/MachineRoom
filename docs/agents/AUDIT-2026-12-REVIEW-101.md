# Review 101 of the Review 100 fix

P900, 2026-12-06. Reviewed `cb57303a..c6642d00` on main and traced the P895 interrupt path through the bridge and the lane runner. The review assumes one owner running several lanes in parallel.

**High 0, Medium 1, Low 0.** Review 100 Finding 1 is fixed for the reported startup loop. An automatic readiness retry can still leave an interrupt queued for the rest of the run.

| Brief | Grade | Result |
| --- | --- | --- |
| P899 (`4991953b`) | A- | A waiting ticket checks the lock on every poll and calls the full open-runs view at most once per second under normal polling. The new test covers the lock path across several polls. It can pass without reaching the second fallback check. |
| P895 (`208bf9a1`, read with P899) | B | A slow worktree no longer loses the interrupt at five seconds. A readiness retry can publish a different lock start time while the original ticket stays active. |

## Review 100 Finding 1

`server/runs.js:1988` checks the relevant lane locks before the open-runs fallback. `server/runs.js:2012` uses a monotonic clock for the one-second gate and still schedules the next lock read after 20 ms. A matching lock can release the waiter on the next poll even while the gate is closed. The stop command and continuation startup take additional time (`server/runs.js:1776`, `server/runs.js:2056`). An unrelated Codex rollout is no longer read at the lock poll rate by that waiter. The limit is per waiting ticket. The full view still reads a rollout tail for each open Codex run when called (`server/lanes-source.js:1340`, `server/codex-rollout.js:85`).

The test at `tests/lane-interrupt.test.js:454` hides a real lock in the bridge, holds the first CLI invocation, and puts a synthetic Codex rollout in the open-runs view. It spies on view calls and checks for one continuation after it reveals the lock. The timing check can pass with just the first fallback call. The continuation deadline lets a delay of more than one second through, and the test does not cover reopening the fallback gate. The fixture uses Node and joined paths on both platforms.

The message route returns HTTP 202 after putting the message in the ticket inbox (`server/orchestrators.js:954`, `server/orchestrators.js:1167`). One waiter per ticket takes the queued messages after it finds the run. It gives up on runner close, stop, or bridge shutdown (`server/runs.js:1601`, `server/runs.js:2012`, `server/runs.js:2033`, `server/runs.js:2120`). After stopping the runner it gathers newly queued messages, drops entries already fetched by the lane, and writes the interrupt text before starting the continuation. It marks the included entries prompted and advances the three-interrupt count before a new waiter can start. The runner reads that text from the previous run name. A readiness retry reuses the prompt with the text already included (`server/runs.js:2056`, `server/runs.js:2076`, `scripts/run-lane.mjs:2358`, `scripts/run-lane.mjs:2882`).

Review 100 Findings 2 and 3 and the earlier narrow cases are recorded in `docs/agents/architecture/LIMITS.md:16` and `docs/agents/architecture/LIMITS.md:27`.

## Medium

1. **An interrupt can wait out a whole readiness retry.** `scripts/run-lane.mjs:2070`, `scripts/run-lane.mjs:2406`, `scripts/run-lane.mjs:2546`, `scripts/run-lane.mjs:2882`, `server/lanes-source.js:640`, `server/lanes-source.js:761`, `server/runs.js:1980`, `server/runs.js:2012`. Start an OpenCode brief or a project task without `--worktree` through the bridge. If the first attempt fails with the handled readiness error, the runner retries under the same bridge ticket. The retry omits the supplied start time and gives its new log a new start time in the lane lock. Once the source has closed the first log, an interrupt sent to the retry gets HTTP 202, but both the lock and the open-runs view carry a start time different from the ticket's. The message stays queued through the retry and the waiter polls until the runner closes, the lane starts stopping, or the bridge shuts down. No continuation is triggered for that message. This can happen any time during a live retry after the first log closes. It needs a readiness retry and a reply during it. The time mismatch predates P895. P895 extends the failed lookup from five seconds to the remaining lifetime of the runner. The worktree queue path already preserves the lock start time.

## Proposed briefs

### Keep an automatic retry interruptible

Finding 1. Keep the bridge run's start time in the lane lock when a readiness retry changes the log name. Preserve the exact start-time check that protects a newer run. Test a bridge-started non-worktree OpenCode task whose first attempt exits with the readiness error. Hold the retry open, wait for the retry log in the lock and the first log to leave the open-runs view, then send the interrupt. Verify exactly one continuation of the retry with the message included once. Use a controlled clock to check that the waiter can take a matching lock on the next step while the fallback gate is closed and can use the fallback again after one second if the lock is unavailable.

Files: `scripts/run-lane.mjs`, `tests/lane-interrupt.test.js`.
