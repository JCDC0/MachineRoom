# Review 130: the code merges after review 129

Findings: 5. Highest severity: Medium.
High: 0. Medium: 2. Low: 3.

Read-only review of `git diff 3722d2ab 9fb5bd17 -- src server scripts`: P1045 (`server/runs.js`), P1044 (`src/live/livePlayer.js` and `src/model/state.js`), and P1040 (`src/ui/panels/MetersPanel.jsx`, `src/ui/panels/format.js`, and `src/briefs/run.js`). Tests and build were not run per the brief. Findings already listed in `docs/agents/AUDIT-2026-12-REVIEW-129.md` or `docs/agents/architecture/LIMITS.md` are not reported again, and review 109 finding 3 (no chained failover) is left alone as the owner's settled choice.

## Findings

1. **Medium: `outcomesLoading` stays `true` forever if a `runs` notice supersedes the initial `loadOutcomes` call.**
   Status: fixed by P1048.
   `src/ui/panels/MetersPanel.jsx:69`, `src/ui/panels/MetersPanel.jsx:95-119`, `src/ui/panels/MetersPanel.jsx:135`, `src/ui/panels/MetersPanel.jsx:149-151`, `src/ui/panels/MetersPanel.jsx:166-171`, `src/ui/panels/MetersPanel.jsx:258`.
   Concrete failing sequence:
   1. `MetersPanel` mounts with `canReadOutcomes === true`, so `outcomesLoading` starts `true` (line 69).
   2. The mount effect calls `loadOutcomes({ isInitial: true })` (call 1, `id = 1`, line 135). The `subscribeToNotices` effect for `['runs']` mounts in the same commit (lines 147-152) with a 100 ms batch delay (`src/ui/panels/notices.js:56`).
   3. Before call 1 settles (for example, while the bridge reads `runs.jsonl` and git merge commits on a busy repo), a `runs` notice triggers `loadOutcomes()` (call 2, `isInitial = false`, `id = 2`, line 150).
   4. `outcomesOrderRef.current()` at line 97 bumps `current` to 2. Call 1's `isLatest()` is now `false`.
   5. Call 2 resolves (or rejects) with `isLatest() === true`, updates `outcomes` and `outcomesError`, and enters `finally` at line 115. Because `isInitial` is `false`, `if (isInitial && isLatest())` skips `setOutcomesLoading(false)`.
   6. Call 1 settles later, fails `isLatest()`, and also skips `setOutcomesLoading(false)`.
   7. `outcomesLoading` stays `true`, and line 258 keeps rendering `Loading lane results...` until `client` or `canReadOutcomes` changes or the panel closes and reopens. Clicking `Refresh` (line 167) only calls `loadData`, so it cannot clear the stuck state.
   Fix: clear `outcomesLoading` in `finally` whenever `isLatest()` is `true` (drop the `isInitial` gate on `setOutcomesLoading(false)`), since `outcomesLoading` only needs to turn off when the newest request finishes.

2. **Medium (pre-existing): `loadData` in `MetersPanel.jsx` has no response-order or unmount guard, so an overlapping slower read can overwrite a newer one and a stale client read can still write state.**
   Status: fixed by P1048.
   `src/ui/panels/MetersPanel.jsx:74-93`, `src/ui/panels/MetersPanel.jsx:122-125`, `src/ui/panels/MetersPanel.jsx:141-145`.
   `loadData` was not changed by P1040, but the brief asked to check whether a Meters read can land after close, overlap a second read, or show an older answer over a newer one. Unlike `loadOutcomes`, `loadData` does not use `latestOnly()`.
   Concrete failing sequences:
   1. A `costs` notice starts `loadData()` (request 1, slow, returns `$10.00`). Before it resolves, clicking `Refresh` or a second `costs` notice starts `loadData()` (request 2, fast, returns `$12.00`). Request 2 writes `$12.00`; request 1 resolves later and overwrites `costs` with `$10.00`.
   2. `client` switches from `clientA` to `clientB` while `clientA.costs()` is pending. When `clientA.costs()` settles, it overwrites `clientB`'s `costs`, `loadError`, `refreshError`, or `loading`.
   3. The panel closes while `loadData()` is pending; the handler still calls state setters after unmount.
   Fix: guard `loadData` with its own `latestOnly()` ref and cancel it in the effect cleanup, matching `loadOutcomes` (while clearing `loading` whenever `isLatest()` is `true`).

3. **Low: On a handed-off interrupt refusal, `recordRefusal` still writes the primary run as `interrupted` on the backup's branch (with no `failover`) for deferred project runs and early non-project failovers.**
   Status: fixed by P1049; the record keeps the primary's own branch.
   `server/runs.js:1910-1911`, `server/runs.js:1944-1950`, `server/runs.js:1402`, `server/runs.js:1410`, `server/runs.js:1429-1436`, `server/runs.js:1687`, `scripts/run-lane.mjs:1928`, `scripts/run-lane.mjs:2124`, `scripts/run-lane.mjs:2302`, `scripts/run-lane.mjs:2492`, `scripts/run-lane.mjs:2613`, `scripts/run-lane.mjs:3045-3063`.
   Concrete failing sequence:
   1. A project run (`deferRecord: true` at `scripts/run-lane.mjs:1928` and `2124`) runs on primary lane `opencode` on branch `work`.
   2. `opencode` fails over to `backup`. `startFailover` switches the checkout to `work-on-backup`, writes `backup.lock` (line 2302), writes `backup.meta.json` (line 2492), and starts `backup`. Because `deferredProject` is `true`, `onStart` (`scripts/run-lane.mjs:3045-3048`) does not call `writeFailedRecord()`; it waits until `startFailover` returns at line 3061.
   3. An interrupt reply runs `stopRunningItem` with `item.interrupting = true` and `item.stopPending = true` (`server/runs.js:1879`). The runner is killed before `writeFailedRecord()` runs. (On a non-project run, the same window exists between `backup.meta.json` at line 2492 and `onStart` at line 2613.)
   4. `stopRunningItem` matches `handedOffBackup`, sets `backupInterrupted = false` (line 1911), and writes `backup`'s record with `note: 'stopped by the owner'` (lines 1944-1946).
   5. At line 1950, `recordRefusal(item, item.exitCode || 1)` runs while `item.interrupting` is still `true` (it is only cleared in `interruptLane` at line 2255). Because `item.stopPending` suppressed line 1687 and `writeFailedRecord()` never ran, `hasRecordForLaneSince` at line 1402 returns `false`.
   6. `recordRefusal` writes a primary record with `killed: true`, `note: 'interrupted'` (lines 1429-1431), no `failover` field, and `branch: 'work-on-backup'` (read live from the checkout at line 1410). That contradicts both `backup`'s `'stopped by the owner'` note and the 409 message saying no continuation was started, and tags the primary row with the backup's branch. The P1045 test (`tests/lane-interrupt.test.js:617`) did not catch this because `rig.saveFirst()` pre-wrote the primary record before sending the interrupt.
   Fix: clear `item.interrupting` (or pass `handedOff` into `recordRefusal`) before line 1950 so the refused primary is not recorded as `interrupted`.

4. **Low: The `handedOff: true` notice tells the head orchestrator `"Send the reply again."`, but the backup run was already stopped and its ticket is dropped immediately after.**
   Status: fixed by P1049.
   `server/runs.js:1865`, `server/runs.js:1944-1946`, `server/runs.js:1952-1959`, `server/runs.js:2256-2259`, `server/orchestrators.js:1006-1011`.
   Concrete failing sequence:
   1. `stopRunningItem` only returns `handedOff: true` after `runStopCommand` succeeded (or `enteredKill` ran `killTree(item.child)`) on the shared runner PID that `backup.lock` shares (`server/runs.js:1865`).
   2. Lines 1944-1946 already appended `backup`'s killed record (`killed: true, exitCode: 1`) to `runs.jsonl`.
   3. `interruptLane` calls `notifyLaneHead(lane, stopResult.error)` at line 2256 with the text `... No continuation was started. Send the reply again.` (line 1957).
   4. On lines 2257-2258, `item.closed` is `true` (forced by `stopRunningItem` lines 1922-1931 if still in `running`, or already set by `finish` plus `settleItem`), so `dropTicket(item.ticket)` runs immediately. `endLaneTicket` (`server/orchestrators.js:1006-1011`) deletes `laneBackups` and moves `held.inbox` (including the unseen reply, since `markSeen` was never called) into `endedTickets`.
   5. When the head orchestrator follows `"Send the reply again."`, neither the primary nor the backup has a live ticket, so the resend cannot reach the backup.
   Fix: replace `"Send the reply again."` with text that says the backup run was stopped too and to start a new run (or inspect the backup branch) with that reply.

5. **Low: A transient failure on a background `outcomes` refresh wipes previously loaded rows, and the `Refresh` button does not reload `Lane results`.**
   Status: fixed by P1048.
   `src/ui/panels/MetersPanel.jsx:106-114`, `src/ui/panels/MetersPanel.jsx:166-171`.
   Concrete failing sequence:
   1. `MetersPanel` loads `Lane results` normally and displays rows.
   2. A `runs` notice triggers `loadOutcomes()` (`isInitial = false`), which hits a transient 500 or network error.
   3. Line 109 calls `setOutcomes(null)`, erasing the valid rows and replacing the section with `outcomesError`. (By contrast, `loadData` at lines 85-87 keeps the previous `costs` and sets `refreshError`.)
   4. Clicking `Refresh` (line 167) calls only `loadData({ isInitial: false })`, so the owner cannot retry `Lane results` without closing and reopening the panel or waiting for another `runs` notice.
   Fix: keep existing `outcomes` on non-initial refresh errors (show `outcomesError` beside or above them), and call `loadOutcomes()` from the `Refresh` button as well when `canReadOutcomes` is `true`.

## Checks against earlier fixes and invariants

- **P1045 non-interrupt stops (`server/runs.js:1910-1911`, `:1952`, `:1996`, `:2085`):** unchanged. `stopRun` rejects while `item.stopping` is `true` (set synchronously beside `item.interrupting` at lines 2245-2246), and `stopSectorLanes` passes `item = null` for `lockOnly` stops, so `handedOffBackup` is always `null` and `backupInterrupted` is always `false` outside interrupts.
- **P1045 retry loop, ticket drop, and duplicate notices (`server/runs.js:2170-2172`, `:2248-2259`):** `isRetryableInterruptStop` returns `false` for `status: 409`, so `handedOff: true` never retries. `notifyLaneHead` fires once before `interruptLane` returns `false`. A concurrent second reply while `interruptLane` awaits `stopRunningItem` sees either `activeInterrupts` or `item.interrupting === true` (or `item.closed === true` afterward) and returns `false` without a second stop or second notice. `item.closed` is always `true` when line 1952 is reached, so line 2258 drops the ticket.
- **P1044 `untrackedDirs` counts and safety (`src/live/livePlayer.js:25-32`, `:61-88`, `:90-108`, `src/model/state.js:193-207`, `:244-270`):** counts stay consistent. `pruneDirs` only writes `state.untrackedDirs.set(folder, count)` when `used.has(folder)` is `false` (no tracked file remains under `folder`) and `count > 0`, and skips `untrackedCounts` updates when `state.untrackedFiles.size === 0` or `state.untrackedDirs` is not a `Map`. A file written before `addFile` keeps `exists: true` while staying in `untrackedFiles`, and `pruneDirs` checks `untrackedFiles.has(path)`, not `!file.exists`. When `addFile` adds a tracked file under `dir`, it deletes `dir` from `untrackedDirs`; when `removeFiles` later removes that tracked file, `pruneDirs` recounts remaining untracked descendants. `dropFile` only decrements `untrackedDirs` when `state.untrackedFiles.delete(path)` returns `true`. `pruneUntracked` never drops a folder while a file remains under it.
- **P1044 `untrackedPruneBlocked` (`src/live/livePlayer.js:25-27`, `:94-95`, `src/model/state.js:428`):** cleared when `addFile` or `dropFile` brings `state.untrackedFiles.size` to or below `UNTRACKED_FILE_LIMIT`, and when `tool.start` deletes an existing open call id before inserting the replacement. Even if `tool.start` replaces an open call with zero touches or a `dir` touch, `untrackedPruneBlocked` is now `false`, so the next new untracked file or end event runs `pruneUntracked`.
- **P1044 `pruneDirs` cost on a 100,000-file tree (`src/live/livePlayer.js:61-88`):** unchanged asymptotic cost. `pruneDirs` already scanned `state.files.keys()` once per non-empty `removeFiles`, `replaceFiles`, or `flushRemovals` batch. P1044 adds one O(1) `untrackedFiles.has(path)` lookup per file only when `untrackedFiles.size > 0`, plus `untrackedCounts` `Map` updates for matching ancestor folders. There is no nested loop over `untrackedFiles` or `folders`.
- **P1040 formatters and `outcomeTable` shape (`src/briefs/run.js:247-269`, `src/ui/panels/format.js:73-99`, `src/control/client.js:245-248`, `server/outcomes.js:121-205`):** field names match (`lane`, `model`, `runs`, `merged`, `rejected`, `pending`, `ungraded`, `mergeRate`, `costPerMerge`, `averageFixes`, `repairRuns`, `reviewWaitMinutes`). `outcomeRowText` guards non-object rows, negative or non-integer counts, and `decided === 0` (`mergeRate` passed as `null` so it prints `-`). StrictMode double-mount and unmount work in `loadOutcomes` because the effect cleanup bumps `outcomesOrderRef.current()` and the remount calls `loadOutcomes({ isInitial: true })`.
