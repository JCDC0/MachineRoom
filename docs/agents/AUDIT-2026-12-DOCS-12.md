# Docs audit 12

Scope: `2a818132..b36fbf1b`, focused on the stop and backup paths named in P932. Code is the authority. Docs Audit 11's four findings are excluded. Findings: 6.

Orchestrator's note: Findings 1 and 2 are the behaviour fixed by P931 (review 108 Findings 2 and 3). Finding 4 was fixed at the merge by removing the stale review 106 limit. Findings 3 and 5 and the contract detail go to P931, which edits `LIVE.md`.

## Findings

1. **A primary reply can still reach the old attempt.** `docs/agents/architecture/LIVE.md:9` says a conversation sends only to its selected live run and rejects an outdated start after a backup takes over. `server/runs.js:2992` keys tickets by `activeLane`, which remains the primary during this failover; `server/orchestrators.js:964` selects that ticket before checking the backup and `server/runs.js:2103` can interrupt the primary. Corrected sentence: "During a live backup, a message addressed to the primary can still be accepted against the primary ticket and an interrupt can continue from the primary's old log; a message addressed to the backup uses the live backup claim."

2. **The backup record sentence omits a primary stop.** `docs/agents/architecture/LIVE.md:11` says the bridge saves a stopped backup record when an owner stop or interrupt kills the backup. `server/runs.js:1861` calls `recordStoppedBackup` only for a stop targeted at the backup, not a stop targeted at its primary, even when the shared runner kills the backup. Corrected sentence: "When an owner stop or interrupt targets the backup and its runner did not save a record, the bridge tries to save a backup record from the stopped log and metadata before the stop note or continuation; a stop targeted at the primary does not save that backup record."

3. **The backup record write has conditions and can fail.** `docs/agents/architecture/LIVE.md:11` says the bridge saves the record and the record lets the starter receive a wake. `server/runs.js:1435` requires matching lane metadata, a failover link and a valid start, skips an existing record, and ignores append errors. Corrected sentence: "The bridge writes the missing record only when the log metadata names that backup, a primary and a valid start; an existing record is kept, and a failed append is ignored, so a completion wake is not guaranteed."

4. **The old backup interrupt limit is stale.** `docs/agents/architecture/LIMITS.md:28` says an interrupt sent to the backup after its lock is released stops the primary and continues from the finished backup log. `server/orchestrators.js:932` drops a previously locked claim when its lock no longer matches, and `server/runs.js:2114` rejects a backup interrupt when that attempt no longer matches. Corrected sentence: "After the backup lock is released, a message to that backup no longer uses its old claim, and a waiting backup interrupt stops waiting instead of continuing from that finished backup."

5. **The stop report description omits how cleanup errors are handled.** `docs/agents/architecture/LIVE.md:27` lists the report forms but does not state what happens when the command later fails or times out. `server/runs.js:1711` reads the report on close, error and timeout, and `server/runs.js:1721` treats a reported log or `ended: true` as a successful command result even when a later error occurs. Corrected sentence: "The bridge reads the report on command exit, error or timeout; a reported stopped attempt or ended attempt is used even if later cleanup fails or times out, and the cleanup problem remains in the output."

## Additional contract details

`docs/agents/architecture/LIVE.md:27` documents ticket copies but omits their lookup key. `server/runs.js:2992` selects `laneTicketsFor` entries by `activeLane`, not the ticket's original lane. Corrected sentence: "`laneTicketsFor` selects tickets whose `activeLane` matches the requested lane; both ticket lookups return copies whose inbox array stays shared."

## Checks and limits

The audit is based on the checked-out code at `b36fbf1b`. It does not assume the proposed P930 and P931 fixes have landed. No tests or build were run, as P932 requests a read-only audit and says another lane is running tests. This audit does not verify unrelated documentation or runtime behavior.
