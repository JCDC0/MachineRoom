# Review 110 of the continuation fixes

P944, 2026-12-08. Reviewed `4c5255a2..8daf241a` on main, with P930 and P931 as context. The review assumes one bridge and the normal stop and reply flows.

**High 0, Medium 2, Low 1.**

## Checks against review 109

1. **Finding 1 is fixed for an attached backup.** `main` locates the stopped record and checks its lane, run kind and brief IDs before `continuedBriefOwner` chooses the owner. A regular run still uses its own lane. A continuation of a backup can follow the same lane and brief IDs back to the failover record. The active lane supplies the file rules. The CLI test covers a backup in a different lane family and commits to its saved branch. A backup stopped while detached still loses its branch suffix (Finding 1 below). `scripts/run-lane.mjs:1637`, `scripts/run-lane.mjs:1647`, `scripts/run-lane.mjs:1653`, `scripts/run-lane.mjs:2158`, `scripts/run-lane.mjs:2407`, `tests/lane-interrupt.test.js:1729`.
2. **Finding 2 is fixed for prompts and records written by the runner.** `runQueueProject` takes the stopped index and gives `continueFrom` to that task alone. The two-task test checks one copy of the reply and one `continues` field. The bridge writes its own row when Stop kills the runner, and that row can still repeat the first task's link (Finding 3 below). `scripts/run-lane.mjs:1882`, `scripts/run-lane.mjs:1921`, `scripts/run-lane.mjs:2410`, `scripts/run-lane.mjs:2981`, `tests/lane-interrupt.test.js:1931`.

## Paths checked

| Run | Primary | Backup |
| --- | --- | --- |
| Brief | The CLI checks the owner and IDs. `startLane` checks the saved checkout and `runnerCommit` uses the saved branch when present. | `interruptLane` names the backup log. The CLI derives the owner from its failover history and uses the backup's rules. An attached backup keeps its branch. |
| Queue | `runQueueProject` takes the saved worktree, branch and index. Only that task receives the old reply. | A stopped backup saves its live branch alongside its queue and index. The resumed queue reuses that checkout. When a backup finishes in the original dispatch, the primary takes the next task on the backup branch. |
| Project | The bridge restarts the stored task in the same project. A direct run uses the current checkout. The own-worktree path uses the queue runner with one task. | Failover first switches the project checkout to its suffixed branch. The bridge restarts the same task on the backup lane using its stopped log. In the own-worktree path the runner reuses the saved worktree and checks the branch. |

The bridge checks the selected attempt before Stop, uses the returned log to name the interrupt file, and removes replies already fetched before writing it. `startLane` reads that file and appends the reply once to a fresh prompt. When Claude resumes a matching session it sends the reply as the next turn. `server/runs.js:2157`, `server/runs.js:2188`, `server/runs.js:2200`, `server/runs.js:2227`, `scripts/run-lane.mjs:2410`, `scripts/run-lane.mjs:2443`.

## Medium

1. **A detached brief backup can continue on the primary's feature branch.** A fresh brief starts detached. Its backup starts with `-on-BACKUP` in the prompt and the runner's commit target. If the backup is interrupted while still detached, the stopped row correctly saves an empty checkout branch. The continuation keeps the original owner but starts with an empty `branchSuffix`. Its fresh prompt asks for the unsuffixed branch and `runnerCommit` targets that same branch. It can commit to the primary branch or fail if that branch is checked out elsewhere. The same missing suffix makes the lost-run recovery guard refuse a backup that created its suffixed branch before the runner died. The in-memory prompt and branch-check probe confirmed both cases. **Likelihood is Medium.** A backup with runner commits and read-only Git can stay detached for its whole turn. A reply anywhere in that turn can hit the first case. The lost-run case also needs a crash or hard stop. `scripts/run-lane.mjs:1405`, `scripts/run-lane.mjs:2184`, `scripts/run-lane.mjs:2323`, `scripts/run-lane.mjs:2334`, `server/runs.js:1451`, `scripts/run-lane.mjs:2394`, `src/briefs/briefs.js:201`, `scripts/run-lane.mjs:685`.

2. **A later primary queue task cannot resume after an earlier task failed over.** Let task one finish on `QUEUE-on-BACKUP` after failover. Task two runs on the primary lane in that same checkout, while its metadata still names `QUEUE` as the queue. Interrupt task two. The bridge reads the actual branch but `runRecord` overwrites it with `QUEUE`. The bridge's primary stop path leaves that value in the row. `runQueueProject` compares it with `QUEUE-on-BACKUP` and refuses. The bridge has already marked the reply prompted, so the failed continuation leaves the reply out of the inbox. The in-memory stop-record probe confirmed the wrong saved branch. **Likelihood is Medium.** It needs a successful queue failover and a reply on a later task. The failover can finish well before the reply. `scripts/run-lane.mjs:1924`, `src/briefs/queue.js:172`, `server/runs.js:1383`, `server/runs.js:1427`, `src/briefs/run.js:1341`, `server/runs.js:1467`, `scripts/run-lane.mjs:1800`, `scripts/run-lane.mjs:1872`, `server/runs.js:2242`.

## Low

3. **A later stopped queue task can inherit an earlier task's continuation link.** Interrupt task one of a queue, let its continuation finish, then stop or interrupt task two. Task two's metadata has no `continues` because it received no continuation. `recordRefusal` uses the bridge item's dispatch-wide `continueFrom` and `interruptedBy`, so the stopped task two row says it continued task one and credits task one's sender. The in-memory stop-record probe confirmed both fields on the task two row. **Likelihood is Low.** The queue needs a continuation followed by another stop or interrupt in the same dispatch. The error is in the recorded history. The bridge still selects task two's log for the next interrupt. `scripts/run-lane.mjs:1921`, `scripts/run-lane.mjs:2466`, `server/runs.js:1413`, `server/runs.js:1433`, `server/runs.js:1563`, `server/runs.js:1906`, `server/runs.js:2200`. **Fixed by P1027:** when `meta.queue` is set, `recordRefusal` now records `continues` and `interruptedBy` only from that queue task's own `meta.continues`, leaving both off later tasks, and reads `interruptedBy` from `item.interruptedBy` only when it matches `meta.continues` (otherwise from `${continues}.interrupt.txt` inside the runs folder).

## Verification

`npx.cmd vitest run tests/lane-interrupt.test.js` exited 1 with 35 passed and 10 failed. Both P934 regression tests passed. The failures timed out waiting for continuations, and six also hit cleanup timeouts. A direct check of the Windows process-list query returned access denied in this sandbox. The native stop and continuation path remains unverified here.

## Proposed briefs

### Keep a detached brief backup's branch suffix

Finding 1. Recover the intended suffix from the same failover history as the owner. Use it for the fresh prompt, the commit target and the detached lost-run branch check. Test a detached backup through CLI continuation and runner commit, and a lost backup whose checkout already has its suffixed branch.

Files: `scripts/run-lane.mjs`, `tests/lane-interrupt.test.js`.

### Keep the checkout branch on a stopped primary queue row

Finding 2. Preserve the live checkout branch separately from the queue name and index in the bridge's primary stop record. Test an earlier task completing on a backup and an interrupt during the next primary task. Check that the saved row has both names and that the reply reaches the right task on the backup branch.

Files: `server/runs.js`, `tests/lane-interrupt.test.js`.

Run these briefs in order because both use `tests/lane-interrupt.test.js`. Record Finding 3 in `docs/agents/architecture/LIMITS.md`.
