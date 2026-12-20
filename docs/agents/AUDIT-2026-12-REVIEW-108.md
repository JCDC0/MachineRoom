# Review 108 of the stop report and backup attempt fixes

P929, 2026-12-06. Reviewed `2a818132..686a6066` on main as one change. The review assumes one bridge on Windows or Linux, with ordinary overlap between lane replies, failover and sector stops.

**High 0, Medium 5, Low 0.**

Orchestrator's grading: Findings 1 to 3 stay Medium and are fixed by P930 and P931. Findings 4 and 5 are Low by likelihood (a failed kill of the room's own runner; a failover arriving inside one sector Stop's wait with a cross-sector fallback). Finding 4 was fixed by P1030b: `stopLane` prints `lane stop result:` with the attempt only after the kill loop finishes with no failed kill and no unseen run, keeping the report before descendants and leftovers are handled. Finding 5 was fixed by P1026: `claimBackupTicket` separates an HTTP refusal from no bridge, no ticket or a network failure, and `startFailover` prints one plain line, releases the backup lock, starts no backup and leaves the run failed on a refusal.

## Checks against review 107

1. The stop prints the attempt on the first successful kill. The bridge uses it even if later cleanup exits with an error or reaches the deadline. This fixes loss of the stop report when both the harness and runner were killed. The bridge still needs to check whether the runner stopped when only one kill landed. See Finding 4. `scripts/run-lane.mjs:486`, `server/runs.js:1721`, `server/runs.js:1735`.
2. When both processes are already gone by the time their kill calls run, the stop reports `ended: true`. The bridge returns 409, keeps the original record and skips the continuation. `scripts/run-lane.mjs:492`, `scripts/run-lane.mjs:506`, `server/runs.js:1830`, `server/runs.js:2155`.
3. A stop or interrupt that gets a successful report for the live backup writes a row for its log and gives its starter a completion wake. Stopping the same process through the primary lane can still leave the backup row missing. The new row also carries the wrong branch for queue continuations. See Findings 1 and 3. `server/runs.js:1435`, `server/runs.js:1861`, `server/lanes-source.js:1232`, `server/orchestrator.js:3048`.
4. An ended backup claim loses its lock match. A primary queue task can be interrupted after the backup ends, and an old claim or failover record cannot add a reused lane to a sector stop. A continuation moves the ticket lookup to its new lane. While the original failover is still live, the primary lookup also accepts messages. See Finding 2. `server/orchestrators.js:932`, `server/runs.js:1962`, `server/runs.js:2114`, `server/runs.js:2992`.

P926 covers the four items from Docs Audit 11. The command guide names both lock timestamps and the missing-lock result. The live guide describes the stop route's status codes, output, JSON report and ticket copies.

## Medium

1. **A stopped queue backup cannot continue from its recorded branch.** A project queue fails over on `QUEUE-on-BACKUP`. The backup metadata has that checkout branch and also the original queue branch, `QUEUE`. `recordStoppedBackup` passes both to `runRecord`, which puts `QUEUE` into both fields. The runner reads the new row first and rejects the actual checkout with `The interrupted run worktree is on a different branch.` An in-memory probe of the record constructor confirmed that the branch check fails with these inputs. The bridge already marked the reply as prompted. For a brief, the same writer takes the branch from before the harness creates the brief branch. Once the backup switches branches, the brief continuation also fails its branch check. **Likelihood is Medium.** A queue hits this whenever its live backup on the suffixed branch is interrupted. A brief hits it after the backup creates its branch. `scripts/run-lane.mjs:1782`, `scripts/run-lane.mjs:1851`, `scripts/run-lane.mjs:2280`, `scripts/run-lane.mjs:2365`, `scripts/run-lane.mjs:2430`, `server/runs.js:1439`, `server/runs.js:2197`, `src/briefs/run.js:1341`.

2. **An interrupt addressed to the finished primary can kill the live backup.** The ticket's `activeLane` stays set to the primary during a failover. A reply to the primary still gets 202, even with the original dispatch timestamp. Its lock still identifies the primary log and the shared runner, and `interruptLane` takes the primary path. Killing that runner also kills the backup harness. The continuation then starts on the primary from the old primary log. A reply without an interrupt can also enter the shared inbox under the old lane name while the backup is reading it. **Likelihood is Medium.** The primary remains addressable for the full live backup, so a reply to an existing lane conversation can hit this at any point in that interval. `server/runs.js:1575`, `server/runs.js:2103`, `server/runs.js:2143`, `server/runs.js:2992`, `server/orchestrators.js:959`, `server/orchestrators.js:964`, `scripts/run-lane.mjs:2267`, `server/processTree.js:379`.

3. **Stopping the shared runner can leave the backup with no stop record.** Stop the original lane from its running row while its backup is working. The primary stop kills the shared runner and its harness tree, but `stopRunningItem` only calls `recordStoppedBackup` when the command names the backup. In a sector Stop the bridge launches both commands in parallel. If the primary command kills the tree before the backup command lands a kill, the backup can report `ended` or `null`. The sector can still list both lanes as stopped. The backup has no row to finish its log and wake the sub that started it. The sector test for an unclaimed backup uses a separate process for that lane, so it cannot expose this ordering. **Likelihood is Medium.** The direct stop only needs a live backup. The sector case needs the primary kill to land before the backup kill during the same stop. `scripts/run-lane.mjs:473`, `scripts/run-lane.mjs:506`, `scripts/run-lane.mjs:2267`, `server/runs.js:1830`, `server/runs.js:1861`, `server/runs.js:1986`, `server/runs.js:2008`, `server/lanes-source.js:1232`, `server/orchestrator.js:3048`, `tests/stop-tree.test.js:418`.

4. **A harness kill can report success while the runner still owns the lane.** If the harness kill succeeds but the runner kill fails, `stopLane` keeps the lock and exits 1. The bridge accepts the first report as success anyway. A direct stop of a source-only backup has no bridge item, so it returns 200 and writes a killed row while the shared runner can still write its own row. For a tracked run, a failed fallback kill can lead the bridge to remove the running item without a child close. An interrupt can then launch a continuation while the original still holds the lock. A cleanup failure can also leave a tracked descendant that makes the new runner refuse to start after the bridge marks the message prompted. **Likelihood is Medium.** One failed runner kill or one failed cleanup after the first kill is enough. No PID reuse or long suspension is required. `scripts/run-lane.mjs:359`, `scripts/run-lane.mjs:486`, `scripts/run-lane.mjs:495`, `scripts/run-lane.mjs:552`, `server/runs.js:1721`, `server/runs.js:1843`, `server/runs.js:1861`, `server/runs.js:2185`, `server/runs.js:2197`.

5. **A runner can start a backup after the sector refuses its claim.** Start an owner run on a lane outside a sub's sector, with its backup inside that sector. While the sub's Stop is waiting for another lane to close, the primary fails over. The stop already took its lane and lock snapshots. The takeover route answers 409 because the backup's sector is stopping. The runner ignores that answer and starts the harness. The stop never added that attempt to its targets and can finish while the backup is still working. **Likelihood is Medium.** The failover can arrive during the ordinary stop and verification waits. Owner starts can configure this cross-sector fallback. `server/orchestrators.js:874`, `server/orchestrators.js:1082`, `server/runs.js:1936`, `server/runs.js:1986`, `scripts/run-lane.mjs:2204`, `scripts/run-lane.mjs:2286`.

## Proposed briefs

These briefs share files. Run them in order.

### Keep continuations on the selected backup branch

Finding 1. Save the stopped backup's actual checkout branch separately from its queue branch and retain the queue index. Use the worktree state at stop time for briefs. Cover a queue backup and a brief backup that switch branches before an interrupt. Assert that the continuation reaches its harness with the reply on the same branch.

Files: `server/runs.js`, `tests/lane-interrupt.test.js`.

### Use the live backup for messages and enforce the sector gate

Findings 2 and 5. While a backup holds the shared ticket, resolve it by the backup lane and attempt. Refuse a reply that names the ended primary attempt. Keep the next primary queue task reachable when the backup releases its lock. Treat an explicit sector refusal as a failed failover, release the backup lock and keep the primary failure record. Cover a reply to each lane during live failover and a backup claim refused after the sector stop snapshot.

Files: `server/orchestrators.js`, `server/runs.js`, `scripts/run-lane.mjs`, `tests/lane-interrupt.test.js`, `tests/stop-tree.test.js`.

### Confirm the runner stop and keep the backup's completion record

Findings 3 and 4. Keep early kill evidence and check whether the shared runner actually stopped before writing a killed record or starting a continuation. Account for each active backup when its primary runner is the stop target. When the commands share a runner, save one row and send one completion wake for each stopped backup even if the primary kill lands first. Keep the reply queued if cleanup still blocks a continuation. Cover a failed runner kill after a harness kill, a surviving recorded descendant, and both stop command orders with one shared runner.

Files: `server/runs.js`, `scripts/run-lane.mjs`, `tests/lane-interrupt.test.js`, `tests/run-lane-stop.test.js`, `tests/stop-tree.test.js`.
