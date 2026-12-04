# Review 96 of the Review 95 fixes

P875, 2026-12-05. Reviewed `01212bcb..e3ddce25` on main, version 0.1.463. Found 2 High, 12 Medium and 2 Low findings. The review assumes one owner with multiple room tabs, bridges and lane processes. The failure scenarios below come from tracing the code. The requested nine test files passed on rerun with a writable npm cache, and the build passed.

| Brief and companion fixes | Grade | Result |
| --- | --- | --- |
| P868 (`168152c6`, `8d75da9a`) | D | Retry finds a moved month directly under `runs` and clears an empty marker when nothing was published. An active move and its recovery can race and lose the file. |
| P869 (`b0f8bb0a`, `9a2981df`) | D | Current bridges serialize normal credential reads and writes. Busy saves return 503. The age cutoff can evict a live writer, and the read-only search fallback can mix a provider with the wrong key. |
| P870 (`af477e29`) | A | Made lanes drop inherited network access. The preflight is in the pack, and the probe row names the statistic it reports. |
| P871 (`3200fe7c`) | B- | Untouched settings refresh, and a matching outside value no longer clears the owner's pending model. The editor can still resend a completed or reverted change and can send a stale harness with a model edit. |
| P872 (`0fb0b895`) | A- | A legacy reset with a bare version gets a full tree after replay. A stream that requests tree fetches and sends the same bare version still has the gap. |
| P873 (`540e66c4`, `ca02d428`) | B- | At exit, two database matches are treated as ambiguous. A printed ID or usage report still supplies the ID. The live lookup can claim another session, and the exit lookup can replace a correct live ID. |
| P874 (`74d259f9`, `1a2e3940`) | B- | The old endpoint is restored when its rollback write succeeds. New writers track individual slots, retries are bounded, and older readers can still read `keys.json`. Same-value saves by older writers leave the cleanup mark valid. |

## Review 95 findings 1 to 13 and Review 90 finding 6

| Prior finding | Result |
| --- | --- |
| 95.1. Search can send a rotated key to the old provider | Fixed when the reader can take the lock. The read-only fallback brings back the two separate reads. See Finding 2. |
| 95.2. Stale recovery can remove a live or replacement lock | Current contenders use an owner-specific record and leave a newly published current lock alone. A live owner can still lose its lock after ten minutes. Old and new writers also disagree on what an empty lock directory means. See Findings 5 and 6. |
| 95.3. Lock wait skips its deadline and busy saves hide the cause | The retry loop has a monotonic deadline and denied stat and removal have test coverage. HTTP writes report 503 for `EBUSY`. The wait still pauses the bridge, and Quick setup can send the busy error after its main save succeeds. See Findings 7 and 10. |
| 95.4. Made Codex lane inherits network permission | Fixed. `server/agents-config.js:403` drops `cli.network` from the made lane. The test keeps access on the configured lane through a template reorder. |
| 95.5. Failed Quick setup can change an endpoint | The reuse path saves the old bytes and restores them after a key write fails. A failed restore still leaves the new endpoint. See Finding 8. |
| 95.6. Family Tree drops a pending field or resends old mode | The reported effort and mode case is fixed, and a pending model survives outside values that match it and then diverge. The save still bundles model with harness and clears all edit flags only after all writes succeed. See Findings 11 and 12. |
| 95.7. Bare tree version survives a legacy reset | Fixed for the requested legacy stream. The test checks same-start resume, reset replay order and the full replacement. See Finding 14 for a tree-fetch stream. |
| 95.8. Hermes rollback journal can attribute a lane to the latest unrelated session | Fixed for two matching rows at exit. The printed and usage report paths still supply their own IDs. Database matches are still tentative during WAL polling. See Finding 13. |
| 95.9. The package leaves out the Node preflight | Fixed. `package.json:19` ships `scripts/check-node.mjs`. The pack test checks the real file list, and the build ran the helper. |
| 95.10. An unrelated key save cancels deferred cleanup | Fixed between current writers. The cleanup check uses the slot's mark and value. Older writers can leave that mark valid after saving the same value to the slot. See Finding 9. |
| 95.11. Deferred cleanup can retry indefinitely | Fixed. `server/endpoints.js:293` limits the callback to ten retries and skips scheduling when ownership is already unknown. See Finding 16 for a temporary metadata read error. |
| 95.12. Credential lock tests leave temp stores | Fixed. `tests/credential-lock.test.js:47` removes the fixture directories after each test. |
| 95.13. The scale probe calls a median the worst | Fixed. `scripts/scale-probe.mjs:363` and the command guide name the median of five pass maxima. |
| 90.6. A moved archive month can leave a duplicate after retry | Fixed for the tested move directly beside `archive`. Recovery needs a readable record and a month in one of the two scanned directories. See Findings 1, 3 and 4. |

## High

1. **An archive retry can delete the only copy of a file.** `server/storage.js:886`, `server/storage.js:892`, `server/storage.js:928`, `server/storage.js:940`, `server/storage.js:982`. Two confirmed requests preview the same file before either publishes it. The second sees the first request's completed marker and verifies that the source still exists. The first has already verified the destination and proceeds to remove the source. The second unlinks the published file as part of recovery. Both directory entries are gone. The marker has file identities but no way to tell an active move from an abandoned one.

2. **Search from a read-only view can send a rotated key to the old provider.** `scripts/mr-agent.mjs:1047`, `scripts/mr-agent.mjs:1053`, `server/endpoints.js:462`, `server/endpoints.js:494`, `server/search.js:567`. A lane has a read-only view of the runs folder and a bridge can write to that same folder. Search falls back to reading the provider choice and key separately. If the owner switches search to another slot and rotates the now-private Direct API slot between those reads, the lane pairs the old Tavily choice with the replacement Direct API key and sends it to Tavily. The permission that prevents the lane from taking the lock does not stop the bridge from writing.

## Medium

3. **A crash between publication and the marker write can strand an archive.** `server/storage.js:680`, `server/storage.js:846`, `server/storage.js:855`, `server/storage.js:874`, `server/storage.js:923`, `server/storage.js:993`. A process exits after making the hard link or opening the copy destination but before recording its identity. The next preview rejects a group with an existing destination, so the move loop never reaches recovery. If the month was moved aside, preview can reach recovery, clear the empty marker and publish a second copy. The empty marker test covers a crash before publication.

4. **A recorded archive move can get stuck on every retry.** `server/storage.js:928`, `server/storage.js:930`, `server/storage.js:942`, `server/storage.js:982`. Move a month to another backup folder during archive, then remove that holding folder after retaining what was needed. The source remains, but recovery cannot find the recorded month identity and skips it on every retry. Recreating a source under the same name also leaves a permanent skip because its identity no longer matches. The response only reports that the archive changed.

5. **An old lock timestamp can evict a live writer.** `server/family.js:155`, `server/family.js:160`, `server/family.js:185`, `server/family.js:209`, `tests/credential-lock.test.js:92`. A bridge pauses in the middle of saving credentials for over ten minutes, for example during machine sleep or a suspended filesystem operation. When another bridge runs first, it skips the PID check because of the timestamp and starts writing. The original bridge resumes inside its save with no ownership check before publishing. It can overwrite a newer key map or change a slot after the new owner checked who uses it. The PID reuse test uses the current PID and an old timestamp, so it also accepts the live-owner case.

6. **A current writer can replace a legacy writer's live lock on POSIX.** `server/family.js:141`, `server/family.js:143`, `server/family.js:198`, and `01212bcb:server/family.js:125`. A current writer sees the lock path absent. An older bridge creates its empty lock directory and enters its update before the current writer's rename. POSIX rename can replace an existing empty directory, so the current writer can publish its owner directory and enter the update as well. The key file stays readable across versions, but the two writers can overwrite each other's changes during a rolling upgrade.

7. **A busy credential store still stalls the whole bridge.** `server/family.js:195`, `server/family.js:206`, `server/endpoints.js:691`. Another process holds the runs-folder lock while a tab submits a key save. The bridge's main thread sleeps in the lock loop for up to two seconds. Tree updates, stream writes and requests unrelated to credentials wait behind it. Several queued saves can repeat the pause.

8. **A failed rollback can still leave Quick setup's endpoint applied.** `server/endpoints.js:525`, `server/endpoints.js:542`, `server/endpoints.js:545`. Quick setup repoints a custom endpoint to a preset path on the same origin and reuses its slot. If Windows denies the replacement of `keys.json` and the restore of the endpoint file also fails, the request returns an error while the new endpoint path stays saved with the old key. The current test allows the restore write to succeed.

9. **An older bridge can save a key that deferred cleanup later deletes.** `server/endpoints.js:282`, `server/endpoints.js:286`, `server/endpoints.js:296`, `server/family.js:273`, and `01212bcb:server/family.js:223`. After a failed Quick setup queues cleanup, the owner saves the same value to that named slot through an older bridge. The older bridge rewrites `keys.json` without updating `.keys-marks.json`. If the owner has yet to attach the slot to an endpoint or search setting when cleanup runs, both the old mark and value still match. The slot is deleted after a successful owner save. The earlier whole-file version check would have detected that write.

10. **Quick setup can tell the owner to retry a save that already took effect.** `server/endpoints.js:691`, `server/endpoints.js:701`, `server/endpoints.js:709`, `server/endpoints.js:716`, `src/control/client.js:69`. The bridge saves the endpoint and key, then fetches the models. A bridge holding the lock during the later model-list write causes a 503. The page reports a failed request even though the credential is now active. Retrying Quick setup can overwrite a newer key saved in the meantime. The response should say which part saved.

11. **The Family Tree can resend an unchanged harness and clear conversation links.** `src/ui/FamilyTree.jsx:1339`, `src/ui/FamilyTree.jsx:1366`, `src/ui/FamilyTree.jsx:1387`, `src/ui/FamilyTree.jsx:2277`, `server/orchestrator.js:2660`. Pick another model, pick the original again and save an effort edit. The model flag remains set, so the editor sends the harness and original model before the effort. The harness handler clears the orchestrator's session IDs even when the harness value is unchanged. A partial save has a similar effect. If the harness write succeeds and the effort write fails, retry sends the completed harness write again because the flags are only cleared at the end.

12. **A model-only confirmation can restore a harness that the owner replaced elsewhere.** `src/ui/FamilyTree.jsx:977`, `src/ui/FamilyTree.jsx:1339`, `src/ui/FamilyTree.jsx:1359`, `src/ui/FamilyTree.jsx:1366`, `server/orchestrator.js:2651`. Open a model-only confirmation, then change the orchestrator's harness in another tab before confirming. The draft can refresh its untouched harness, but the confirmation has already captured the old harness and model. It calls the combined setter and puts the old harness back. A model-only write needs to check the harness it was edited against at save time.

13. **A Hermes lane can claim the wrong session before or after the final check.** `scripts/run-lane.mjs:1473`, `scripts/run-lane.mjs:2492`, `scripts/run-lane.mjs:2535`, `scripts/run-lane.mjs:2743`, `server/hermes-sessions.js:265`. On WAL, an unrelated top-level session in the same worktree can be the only match before the lane creates its row. The lane publishes that ID and stops the poll, and the session reader can hide the unrelated session while the lane is running. A final ambiguity check comes too late to undo that. The new exit recheck can also replace a correct live ID with a different singleton if the first row was pruned during the run. Both cases matter when Hermes supplies neither a printed ID nor a usage ID.

14. **A tree-fetch stream can still keep a tree from the previous bridge.** `server/index.js:2301`, `server/index.js:2315`, `server/index.js:2317`, `server/index.js:2329`, `server/index.js:1344`. A client sends a previous bridge's event ID and a bare `since=1` with `treeFetch=1`. The new bridge resets the stream and also has version 1. It passes the bare version to `writeTree`, which sends neither a snapshot nor a fetch notice. On a quiet checkout the client has no replacement tree. This is the adjacent case for a client using the accepted bare cursor with fetch support. Current clients usually have a start-qualified cursor.

## Low

15. **A killed process can leave a staging lock directory on disk.** `server/family.js:186`, `server/family.js:188`, `server/family.js:198`, `server/family.js:210`. If a lane or bridge is killed after it creates the staging directory and before it publishes the lock, its `finally` block never runs. Later acquisitions only check the published lock and their own staging directory. These abandoned directories accumulate with forced stops.

16. **A temporary mark read failure can end cleanup early.** `server/family.js:273`, `server/family.js:275`, `server/endpoints.js:282`, `server/endpoints.js:296`. Antivirus or a file-share error briefly prevents reading `.keys-marks.json` when cleanup wakes. The tolerant read returns an empty map, so cleanup treats the unavailable mark as a definite mismatch and drops the retry. A failed setup leaves its unused key slot behind even after the file becomes readable again.

## Proposed briefs

### Serialize archive publication and recovery

Findings 1, 3 and 4. Give recovery exclusive ownership of the file before it touches a marker or a destination. Record enough intent before publication to recognize work interrupted between file creation and the next marker write. Reconcile pending records before preview excludes a destination. Keep the source and provide a clear recovery result when an earlier publication cannot be located. Cover overlapping confirmed requests, interrupted publication and a removed holding directory.

Files: `server/storage.js`, `tests/storage.test.js`.

### Keep credential reads, saves and cleanup consistent

Findings 5, 6, 7 and 15. Verify the process identity when distinguishing PID reuse from a live owner. Use a lock acquisition and recovery path that preserves exclusion with the legacy empty-directory lock or explicitly refuses mixed writers. Yield while waiting in HTTP routes and reclaim abandoned staging directories. Cover a suspended owner, a legacy acquisition and traffic during a busy save.

Finding 2. Give read-only search a matched snapshot from one publication, or make keyed search report that it cannot get a safe snapshot. Cover a separate writable bridge changing search and rotating the previous slot. Keep the network call outside the lock.

Findings 8, 9, 10 and 16. Keep a connection change from taking effect until its key can be used. Return the saved endpoint with a warning when only the model-list write is busy. Detect older key-file writes before deleting a slot, and distinguish an unreadable mark file from a missing mark. Cover a failed restore, a legacy same-value save and a transient mark read failure.

Files: `server/family.js`, `server/endpoints.js`, `server/search.js`, `scripts/mr-agent.mjs`, `tests/credential-lock.test.js`, `tests/endpoints.test.js`, `tests/endpoints-quick-race.test.js`, `tests/mr-agent-web.test.js`.

### Save each Family Tree setting once

Findings 11 and 12. Clear acknowledged edits as they succeed and skip reverted edits. Save a model against its expected harness without resubmitting an untouched harness. Cover a reverted model, a partial save and an outside harness change while confirmation is open.

Files: `src/ui/FamilyTree.jsx`, `src/control/client.js`, `src/control/mock.js`, `server/orchestrator.js`, `tests/family-tree-ui.test.js`.

### Publish only a Hermes session that the lane can claim

Finding 13. Keep database candidates tentative while the lane is running. Use the printed or usage ID where available. Test an unrelated session that appears first and a final singleton that differs from the live candidate.

Files: `scripts/run-lane.mjs`, `tests/run-lane.test.js`.

### Reset bare tree cursors for both stream types

Finding 14. Treat a bare version as unknown after a reset for both tree stream modes. Test that a tree-fetch client receives the current tree or a fetch notice when versions coincide across bridges.

Files: `server/index.js`, `tests/bridge-stream.test.js`.
