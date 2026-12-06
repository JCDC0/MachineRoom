# Review 106 of the review 105 fixes

P923, 2026-12-06. Reviewed `413f617f..HEAD` on main: the orchestrator fixes in `3c75c78e` (`releaseUnstopped` in `server/runs.js` calling `notifyRefusal` again, and `stopLane` in `scripts/run-lane.mjs` treating a lock gone after its process list as an ended run with tests in `tests/run-lane-stop.test.js`) and P922 (`4a31cfc2`, merged at `7e003a38`: pre-log refusal wake tests in `tests/lane-interrupt.test.js` and `laneTicketsFor` returning copies with tests in `tests/project-dispatch.test.js`). The review excludes documented limits in `docs/agents/architecture/LIMITS.md`.

**High 0, Medium 0, Low 1.**

| Change | Grade | Result |
| --- | --- | --- |
| `3c75c78e` | A | Restores `notifyRefusal` inside `releaseUnstopped` (`server/runs.js:1802`) and treats a lock deleted during `list()` as an ended run (`scripts/run-lane.mjs:456-459`), closing both Review 105 Medium findings. |
| P922 (`4a31cfc2`) | A | Tests both owner-stop and interrupt pre-log refusal wakes (`tests/lane-interrupt.test.js:595-627`) and returns shallow copies from `laneTicketsFor` via `copyLaneTicket` (`server/runs.js:2948-2981`), closing Review 105 Low Finding 1. |

## Prior finding and invariant checks

- **Review 105 Medium Finding 1.** Fixed (`server/runs.js:1794-1804`, `tests/lane-interrupt.test.js:531-627`). `releaseUnstopped` clears `stopPending`, `stopping`, `stoppedByOwner`, and `interrupting`, then calls `recordRefusal` and `notifyRefusal` when `item.closed && item.exitCode`.
- **Review 105 Medium Finding 2.** Fixed (`scripts/run-lane.mjs:455-459`, `tests/run-lane-stop.test.js:1022-1060`). When `before` is non-empty and `checked = lockText(path)` is empty after `list()`, `stopLane` logs `Nothing was running for the <lane> lane.` and returns `finishStop(null)` (`0`), both with and without `startedAt`.
- **Review 105 Low Finding 1.** Fixed (`server/runs.js:2948-2981`, `tests/project-dispatch.test.js:1653-1682`). `laneTicketsFor` uses `copyLaneTicket(held)` matching `laneTicket` (same shared `inbox` array, omitting `interruptCount`). All production callers (`server/index.js:998`, `server/orchestrators.js:952-988`) only read ticket fields and push or shift on the shared `inbox` array; nothing relied on `laneTicketsFor` returning the live object.
- **Review 104 and 103 findings.** Stay fixed (`server/runs.js:1340-1433`, `1782-1902`, `2092-2191`, `2948-2982`, `server/orchestrators.js:939-991`, `scripts/run-lane.mjs:420-553`). `laneTicket` returns a copy, pre-lock stops kill `item.child` with one owner-stop record, closed runs return 409 and keep their own exit records, deleted locks at the end of a stop return `null`, lock mismatches answer 409 `STOP_MISMATCH_PROBLEM`, deferred interrupts bind to `held` and `acceptedStart`, retry handoffs retry once on `changed` or a matching lock, `hasRecordForLaneSince` keys by log name when present, and owner Stop accepts both attempt and bridge start times.
- **Single pre-log refusal wake on every path.** Checked across `startRun`, `stopRunningItem`, `stopRun`, and `interruptLane` (`server/runs.js:1450-1487`, `1604-1622`, `1794-1840`, `2123-2162`):
  - No stop: `child.on('error')` or `child.on('close', code)` records refusal and calls `notifyRefusal` once; `item.refusalNotified = true` prevents a second wake even if both events fire.
  - Owner Stop (carried out): `stopRunningItem` kills `item.child` (`enteredKill = true`) or `stopLane` returns an attempt; `stoppedByOwner` stays `true`, so `notifyRefusal` never fires and `notifyHeadStop` notifies once.
  - Owner Stop or interrupt (not carried out): if the runner refuses before a log while `runStopCommand` runs, during `waitForItemClose` (`!enteredKill`), or when `runStopCommand` returns `!result.ok`, `child.on('close')` skips recording (`stopPending`) and skips `notifyRefusal` (`stoppedByOwner || interrupting`, leaving `refusalNotified` unset), and `releaseUnstopped` then clears the flags and calls `recordRefusal` and `notifyRefusal` once.
  - Interrupt before `stopRunningItem` or during backoff: a refusal before `waitForRunName` finds a lock runs `child.on('close')` with `stopPending` and `interrupting` false; a refusal during `waitInterruptBackoff` after a retryable 500 runs `child.on('close')` after `releaseUnstopped` already cleared the flags and wakes `waitInterruptBackoff` via `item.onClose`.
- **Lock checks in `stopLane` (`scripts/run-lane.mjs:434-553`) and `stopRunningItem` (`server/runs.js:1785-1790`).**
  - Initial `before` (`434-439`): empty with `startedAt` prints `Nothing was running` and returns `finishStop(null)`.
  - Post-`list()` `checked` (`455-468`): empty after non-empty `before` returns `finishStop(null)` (ended run); mismatched `startedAt` returns `1` via `differentRunText` (`409 STOP_MISMATCH_PROBLEM`); same-run lock update or CLI `--stop` newer lock returns `{ changed: true }`, which `stopRunningItem` retries once.
  - Pre-runner-kill `current` (`476-481`): a changed lock keeping `holder.pid` (readiness retry) keeps the lock and returns `{ changed: true }`; a newer run with a different `pid` leaves the lock intact at `afterKill` (`511`) and returns `attempt` if the old harness was already stopped.
  - `afterKill` (`510-514`), `!before` post-list (`516-519`), and `afterFinal` (`540-544`): all guard `trim() !== ''` (or `!before && !== ''`), so a deleted lock is treated as ended and a newer non-empty lock is preserved with `attempt ?? { changed: true }`.

## Low

1. **Interrupting a failover backup during deferred `--test` (`projectCheck`) kills the finished run's primary runner and continues a completed backup.** `server/runs.js:1819-1839`, `server/runs.js:2132-2168`, `scripts/run-lane.mjs:2092-2105`, `scripts/run-lane.mjs:2303-2305`. In a `--project` or `--queue` run (`deferRecord: true`), `startFailover` releases `<backup>.lock` in `finally` (`scripts/run-lane.mjs:2304`) before returning to `main()`, which then runs `projectCheck` (`--test`, line 2096) and appends the deferred run record afterward (`writeProjectRecord`, line 2104). Because the backup log still has no record in `runs.jsonl` during `projectCheck`, `openRuns()` keeps reporting the backup as open. If an interrupt arrives for `lane:<backup>` in that window, `waitForRunName` resolves the backup log from `openRuns()`, `runStopCommand(backupLane, ...)` sees `<backup>.lock` gone and returns `attempt: null`, and `stopRunningItem` (`server/runs.js:1819-1830`) sees the primary `item` (`opencode`'s runner, still running `projectCheck`) is not closed, kills `item.child` after `STOP_SETTLE_MS`, records a synthetic `interrupted` refusal on the primary lane (`server/runs.js:1838`) without writing the backup's completed record, and lets `interruptLane` (`server/runs.js:2168`) start a continuation of the already-finished backup. **Likelihood: Low.** Requires a `--project` or `--queue` run with `--test`, failover to a backup lane, completion of the backup harness before `projectCheck`, and an interrupt sent specifically to the backup lane during `projectCheck`.

## Proposed briefs

### Document the failover backup post-lock projectCheck interrupt window

Low Finding 1. Document under `Known limits` in `docs/agents/architecture/LIMITS.md` that on a `--project` or `--queue` failover run with `--test`, `<backup>.lock` is released before `projectCheck` and deferred record writing, so an interrupt sent to the backup lane during `projectCheck` kills the primary runner and continues from the backup log.

Files: `docs/agents/architecture/LIMITS.md`.
