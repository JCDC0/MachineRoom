# Review 129: the two code merges after review 128

Findings: 5. Highest severity: Medium.
High: 0. Medium: 2. Low: 3.

Read-only review of `git diff 141e116d 3722d2ab -- src server scripts`: P1034 (`src/model/state.js` and `src/live/livePlayer.js`), P1032 (`server/runs.js`), and the one-line fix in `scripts/run-lane.mjs` (`c60be6c8`) for review 128 finding 1. Tests and build were not run per the brief. Findings already listed in `docs/agents/AUDIT-2026-12-REVIEW-128.md` are not reported again.

## Findings

1. **Medium: When P1032 catches a backup during an `interruptLane` stop, it records the backup as `interrupted` while still returning the primary log so `interruptLane` continues on the primary.**
   Status: fixed by P1045.
   `server/runs.js:1909`, `server/runs.js:1943-1945`, `server/runs.js:2235-2240`, `server/runs.js:2261-2271`, `scripts/run-lane.mjs:2317`.
   Concrete failing sequence:
   1. Primary lane `opencode` runs a project task on branch `work`.
   2. A reply triggers `interruptLane` (`server/runs.js:2197`). No backup has claimed the ticket yet, so `stillSelected()` returns `true`.
   3. `interruptLane` calls `stopRunningItem(item, 'opencode', stopStartedAt, '.../primary.log')` with `item.interrupting = true` (`server/runs.js:2235`).
   4. While `runStopCommand('opencode')` runs, `opencode` fails, `startFailover` switches the checkout to `work-on-backup` (`scripts/run-lane.mjs:2317`), and `startLane` writes `backup.lock`, `backup.meta.json` and `backup.log`.
   5. `stopLane('opencode')` kills the shared runner and prints `lane stop result: {"log":"primary.log","startedAt":"..."}`.
   6. `sharedBackupAfter` (`server/runs.js:1909`) finds `backup.lock`, and line 1944 calls `recordStoppedBackup('backup', backup.log, true)`, saving a record on `work-on-backup` with `killed: true, exitCode: 1, note: 'interrupted'` and waking the starter with `backup`'s failure.
   7. `stopRunningItem` still returns `logPath: '.../primary.log'`. `interruptLane` reads `runName = 'primary'` (line 2240), writes `primary.interrupt.txt` (line 2270) and starts a continuation on `opencode` (line 2271) from `primary.log` while the checkout sits on `work-on-backup`.
   Fix: when `sharedBackupAfter` (or `sharedBackup`) matches a backup on an interrupt, return that backup's log and lane or refuse the stale primary continuation instead of recording `backup` as `interrupted` and continuing `primary.log` on `backup`'s branch.

2. **Medium: `stopRunningItem` can still miss a late backup when `primaryBefore` was empty before the lock existed, when `stopLane` fails cleanup after killing the runner, or when a backup starts between `sharedBackupAfter` and `killTree(item.child)`.**
   Status: recorded as a known limit in `docs/agents/architecture/LIMITS.md` (P1045).
   `server/runs.js:1880-1881`, `server/runs.js:1905-1909`, `server/runs.js:1920-1923`, `scripts/run-lane.mjs:505`.
   Concrete failing sequences:
   1. Early stop before the lock exists: `stopRunningItem` reads `primaryBefore` at line 1880 before `run-lane.mjs` writes `opencode.lock`, so `primaryBefore.pid` is `null`. While `runStopCommand` runs, the runner writes `opencode.lock`, fails over to `backup`, and `stopLane` kills the runner and removes `opencode.lock`. At line 1909 both `current` and `primaryBefore` are empty, so `sharedBackupForStop` returns `null` and misses the backup row and completion wake.
   2. Cleanup failure after killing the runner: if `stopLane` kills the shared runner after `backup` wrote its lock and meta, then hits `failed > 0` in `stopDescendants` or `stopLeftovers`, `scripts/run-lane.mjs:505` omits `lane stop result:` and exits 1. `runStopCommand` returns `{ ok: false, status: 500 }`, and `server/runs.js:1905` returns before `sharedBackupAfter` runs at line 1909. (A fix must not record backups on every `!result.ok`, because a failed kill leaves the backup alive.)
   3. `waitForItemClose` fallback kill: if `runStopCommand` returns `attempt === null` while `!item.closed` (or `attempt === undefined` with no JSON line), `ended` is false, `sharedBackupAfter` runs at line 1909, and `stopRunningItem` then waits `STOP_SETTLE_MS` (line 1920) and calls `killTree(item.child)` (line 1923). A backup that starts between line 1909 and line 1923 is killed without a second check.
   Fix: identify and report any shared backup from `stopLane` at the kill boundary (using the lock state the stop actually killed), and recheck before/after the `killTree(item.child)` fallback when the runner was still alive at line 1909.

3. **Low: `sharedBackupForStop` falls back to stale `knownPrimary` after `opencode.lock` is removed or replaced, without checking process creation time or an upper time bound.**
   Status: recorded as a known limit in `docs/agents/architecture/LIMITS.md` (P1045).
   `server/runs.js:1857-1875`, `server/runs.js:1880`, `server/runs.js:1909`, `server/runs.js:1943-1945`, `scripts/run-lane.mjs:560`.
   Concrete failing sequence:
   1. `stopRunningItem` snapshots `primaryBefore` with `{ pid: P, startedAt: T1 }` at line 1880 (for example during a `lockOnly` stop in `stopSectorLanes` where `running` does not hold `opencode`, or while an external CLI can start on the same runs folder).
   2. `stopLane` kills runner `P` and deletes `opencode.lock` (`scripts/run-lane.mjs:560`).
   3. Before `sharedBackupAfter` runs at line 1909, a new run `A2` on `opencode` (`startedAt: T2 > T1`) reuses OS PID `P` and fails over to `backup` (`backup.lock` has `pid: P`, `backup.meta.json` has `failoverFrom: { lane: 'opencode', startedAt: T2 }`).
   4. Line 1859 sees `lockMatchesAttempt(current, wantedStart)` is `false` (whether `opencode.lock` is absent or already holds `A2`) and falls back to `knownPrimary` (`primaryBefore`).
   5. Line 1865 compares `lock.pid === primary.pid` (`P === P`, with no process creation time) and line 1871 compares `Date.parse(from.startedAt) >= Date.parse(primary.startedAt)` (`T2 >= T1`). Line 1944 then calls `recordStoppedBackup` on `A2`'s still-running backup, writing a false `killed: true` row and sending a premature completion wake.
   Fix: do not fall back to `knownPrimary` when `current.pid` exists for a different attempt, compare the primary runner's recorded creation time (or confirm the backup lock is no longer alive), and avoid accepting arbitrarily newer `from.startedAt` values on a stale snapshot.

4. **Low: Removing a tree file beside an untracked file and then pruning the untracked file leaves the emptied folder orphaned in `state.dirs`.**
   Status: being fixed by P1044.
   `src/live/livePlayer.js:23-30`, `src/live/livePlayer.js:59-71`, `src/model/state.js:193-207`, `src/model/state.js:244-251`.
   Concrete failing sequence:
   1. Agent touches `a/sub/temp.js` (untracked). `state.dirs` gains `'a'` and `'a/sub'`, and `state.untrackedDirs` has `'a' => 1` and `'a/sub' => 1`.
   2. Bridge reports `a/real.js` via `addFiles(['a/real.js'])`. `addFile` (`src/live/livePlayer.js:28`) deletes `'a'` from `state.untrackedDirs` while leaving `'a/sub' => 1`.
   3. Bridge removes `a/real.js` via `removeFiles(['a/real.js'])`. `pruneDirs` (`src/live/livePlayer.js:59-71`) sees `a/sub/temp.js` in `state.files` and keeps `'a'` in `state.dirs`.
   4. Later, `pruneUntracked` evicts `a/sub/temp.js`. `dropUntrackedDirs` (`src/model/state.js:193-207`) deletes `'a/sub'` from `state.untrackedDirs` and `state.dirs`, sees `untrackedDirs.get('a') === undefined`, and never deletes `'a'` from `state.dirs`.
   The same leak happens when `a/real.js` is added beside `a/temp.js`, `a/real.js` is removed, and `a/temp.js` is later pruned, or when `'a'` started as a tree folder and its last tree file is removed while an untracked file remains under `'a'`. No file remains under `'a'`, yet `'a'` stays in `state.dirs` until another tree file under `'a'` is added and removed.
   Fix: track non-tree folders or, when `pruneDirs` keeps a folder solely because untracked files remain under it, either re-insert that folder into `state.untrackedDirs` with the count of untracked files under it or run a dir cleanup for those folders when `dropUntrackedDirs` removes their last untracked descendant.

5. **Low: `untrackedPruneBlocked` stays `true` after `tool.start` replaces an open call ID or after `livePlayer` shrinks `untrackedFiles`, skipping pruning until an end event or `CALL_LIMIT` eviction.**
   Status: being fixed by P1044.
   `src/model/state.js:232`, `src/model/state.js:252`, `src/model/state.js:428-437`, `src/live/livePlayer.js:25`, `src/live/livePlayer.js:48-56`, `src/live/livePlayer.js:77`.
   Concrete failing sequences:
   1. Call `'c1'` holds 2,001 untracked files, so `pruneUntracked` sets `state.untrackedPruneBlocked = true` (`src/model/state.js:232`). A later `tool.start` reuses `id: 'c1'` with one touch (`src/model/state.js:428-429`), dropping the 2,000 old held files. `work.openCalls.size` is 1 (not `> CALL_LIMIT`), so `untrackedPruneBlocked` stays `true` and `ensureFile` (`src/model/state.js:252`) skips pruning even though 2,001 files are now unheld.
   2. `addFiles` promotes or `removeFiles` removes untracked files (note `heldByWorkingAgent` at `src/live/livePlayer.js:48-56` ignores non-selected `workByRun` entries and agents with `status !== 'working'`, unlike `openCallPaths` at `src/model/state.js:173-191`), shrinking `state.untrackedFiles.size` to or below `UNTRACKED_FILE_LIMIT`. Neither `addFile` nor `dropFile` clears `state.untrackedPruneBlocked`, so if new untracked touches grow back past 2,000 with no end event, `ensureFile` skips pruning.
   In normal streams this is not permanent because `agent.end` (`src/model/state.js:385`), `tool.end` (`472`), `error` (`477`), `run.end` (`503`, `520`) and `openCalls.size > CALL_LIMIT` (`436`) still run or reset it. A stream that keeps reusing one call id without sending end frames can grow `untrackedFiles` past the cap.
   Fix: clear `state.untrackedPruneBlocked = false` in `tool.start` when `work.openCalls.delete(activity.id)` removes an existing open call, and in `addFile`/`dropFile` when `state.untrackedFiles.size <= UNTRACKED_FILE_LIMIT`.

## Checks against earlier fixes and invariants

- **P927 and review 107 finding 1:** preserved. `stopLane` still reports the killed attempt after the kill loop when `failed === 0`, before `stopDescendants` and `stopLeftovers` (`scripts/run-lane.mjs:505-506`).
- **P1030b and `c60be6c8`:** preserved. `scripts/run-lane.mjs:481` no longer prints a second `lane stop result:` line before `{ changed: true }`. (The retry behavior when `wantedStart` is the first attempt's `startedAt` was already described in review 128 finding 1 and is not counted again here.)
- **P931:** preserved for same-backup deduplication. `server/runs.js:1943` deduplicates `sharedBackup` and `sharedBackupAfter` by `(lane, log)`, and `recordStoppedBackup` checks `hasRecordForLaneSince` synchronously after `appendFileSync`; `cachedRunRecords` checks `stat.size` and `stat.mtimeMs`, so one backup log is not appended twice by `recordStoppedBackup`.
- **P1031:** preserved. `if (stopped)` at `server/runs.js:1889` and `1932` returns `{ ok: false, status: 500, error: 'The bridge stopped.', output: '' }` without writing any record.
- **`untrackedDirs` counts and safety (P1024, P1034):** counts do not go negative (`count <= 1` deletes the entry in `src/model/state.js:200-201` and `src/live/livePlayer.js:82`). `dropFile` only decrements counts when `state.untrackedFiles.delete(path)` returns `true` (`src/live/livePlayer.js:77`), so removing a promoted or tree file does not drift counts. A folder in `untrackedDirs` is not pruned while a file lives under it: it enters `untrackedDirs` only when absent from `state.dirs`, increments for each new untracked file under it, and leaves `untrackedDirs` when `addFile` adds a tree file under it.
- **`missingFiles` and `fileVersion` (P1034):** `addFile` (`src/live/livePlayer.js:33-37`) sets `exists = true`, decrements `missingFiles` and bumps `fileVersion`, matching `applyTouch` (`src/model/state.js:281-285`). Read-then-promote-then-drop and write-then-promote-then-drop both leave `missingFiles` balanced.
