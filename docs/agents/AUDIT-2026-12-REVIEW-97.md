# Review 97 of the Review 96 fixes

P885, 2026-12-05. Reviewed `e3ddce25..6de49137` on main, version 0.1.463. Found 2 High, 9 Medium and 3 Low findings. The review assumes one owner who can use multiple tabs, bridges and lane processes against the same runs folder.

| Brief | Grade | Result |
| --- | --- | --- |
| P876 (`389a43c1`) | C | Fresh claims serialize current bridges and hard-link recovery has a record before publication. The copy fallback can strand files, and recovery can race a bridge from before P876. |
| Orchestrator follow-up (`9af21a3c`) | D | Old claims are reclaimed, including those with a live PID. A displaced archive can still remove the source after recovery removes the destination. |
| P877 (`cdb93346`) | B- | Normal partial retries and reverted models are fixed. Confirmation can discard a pending edit, an explicit mode can be skipped and another bridge can still restore a stale harness. |
| P878 (`67e33a9c`) | D | Atomic acquisition closes the empty-directory replacement race, and each write checks ownership. A resumed writer can still publish after takeover, and two abandoned records can block future saves. The read-only check catches a single rotation. |
| P879 (`09a8a5b3`) | B | Setup warns about a failed restore or a busy model-list save, and cleanup retries a temporarily unreadable mark. A legacy rewrite followed by an unrelated current save can still lead to key deletion. |
| P880 (`8605ab7f`) | C+ | Both tree stream types replace a bare cursor after reset. Hermes still infers ownership from a database singleton and can report a lane as the owner's session while it runs. |

## Review 96 findings 1 to 16

| Prior finding | Result |
| --- | --- |
| 1. Archive recovery can remove the only copy | Fixed for overlapping current requests with a fresh claim. An aged live holder or a bridge from before P876 can still race recovery. See Finding 1. |
| 2. Read-only search can send a rotated key to the old provider | A single settings change or key rotation is caught. Two separately read pairs can still agree on the same mixed values. See Finding 5. |
| 3. Publication before the marker can strand a file | Fixed for hard links. The copy fallback still has a gap before it records the copy's identity. See Finding 3. |
| 4. A pending archive skips the file on every retry | A removed holding directory with a sole source hard link clears the marker. A replaced source is kept and gets a specific reason on apply. An existing destination can still hide the replaced source from a fresh preview, and some copy markers never clear. See Finding 3. |
| 5. An old credential lock can evict a live writer | An owner who reaches a check after displacement now fails. A live owner can still be displaced after ten minutes and a write already past its check can still publish. See Findings 2 and 4. |
| 6. Current credential acquisition can replace a fresh legacy empty lock | Fixed for the reported POSIX race. `mkdir` rejects an existing directory and a fresh empty lock blocks recovery. See `server/family.js:175` and `server/family.js:221`. |
| 7. Credential contention stalls the bridge | The synchronous wait remains the documented limit in `docs/agents/architecture/LIMITS.md:16`. The retry loop gives up at its two-second deadline. |
| 8. Failed Quick setup rollback leaves the new endpoint applied | The endpoint can still be applied. The requested warning now names the endpoint, new URL and old key state when both writes fail. See `server/endpoints.js:553` and `tests/endpoints.test.js:745`. |
| 9. Cleanup can delete a same-value save by an older bridge | The direct legacy rewrite is covered. An unrelated current save can hide the rewrite from the version check. See Finding 9. |
| 10. Quick setup can report failure after saving the endpoint and key | Fixed when the model-list write is busy. The route returns 200 with the saved endpoint and a warning. See `server/endpoints.js:724`. |
| 11. Family Tree resends unchanged or completed settings | The reported reverted-model and partial-retry cases are fixed. Values can diverge while confirmation is open, and mode comparison misses the harness setter's own changes. See Findings 6 and 7. |
| 12. Model-only confirmation can restore the old harness | Fixed for two tabs using the same bridge. The server checks its local harness and Direct API still requires a model. Two bridges can disagree on the saved harness. See Finding 8. |
| 13. Hermes claims the wrong session before or after the final check | A live database match stays out of the sidecar, and an ambiguous or different final candidate is rejected. The usage ID is read after the database result can be published, and matching singletons still have weak ownership evidence. See Findings 10 and 11. |
| 14. Tree-fetch resume can keep a tree from another bridge | Fixed. `server/index.js:2315` discards the bare version on reset for both modes. `tests/bridge-stream.test.js:1369` covers two bridges at version 1 with different trees. |
| 15. A killed credential writer leaves a staging directory | Fixed for the legacy credential staging directories. The sweep removes abandoned entries before taking the lock. See `server/family.js:185`. The archive introduces separate staging files. See Finding 12. |
| 16. A temporary mark read failure ends cleanup early | Fixed. Cleanup reads marks strictly and retries within its limit on a read error. A missing mark ends cleanup. See `server/endpoints.js:284` and `tests/endpoints-quick-race.test.js:251`. |

## High

1. **Archive takeover can remove both copies.** `server/storage.js:908`, `server/storage.js:914`, `server/storage.js:951`, `server/storage.js:976`, `server/storage.js:1071`, `server/storage.js:1193`. An archive pauses after its last destination check. After 30 minutes, another bridge takes its claim, verifies the source and removes the destination during recovery. Before the second bridge publishes again, the first resumes and unlinks the source. Both entries are gone. The claim is held for the whole request, so a later file in a long batch can have an aged claim as soon as publication begins. A bridge from before P876 can reach the same interleaving during an upgrade because it writes the legacy marker and removes the source without taking the new claim (`e3ddce25:server/storage.js:892`, `e3ddce25:server/storage.js:1000`).

2. **A displaced credential writer can overwrite a successful save.** `server/family.js:105`, `server/family.js:110`, `server/family.js:166`, `server/family.js:346`, `server/search.js:80`. A bridge stages `keys.json` and passes the final ownership check, then is suspended before the rename. After ten minutes, a second bridge runs first, reclaims the lock despite the live PID and saves a newer key map. The first bridge resumes at the rename and replaces the newer map with its stale copy. The key or its write mark can be lost even after the second request returned success. The current ownership tests displace the writer before its final check.

## Medium

3. **An interrupted copy can leave a file ineligible for recovery.** `server/storage.js:686`, `server/storage.js:876`, `server/storage.js:880`, `server/storage.js:915`, `server/storage.js:1059`, `server/storage.js:1084`. When hard links are unavailable, a process can stop after creating the copy destination and before recording its identity. Preview accepts the pending destination, but recovery will neither identify that file as its own nor clear the marker while it exists. A second case follows a failed copy after identity is recorded. If the move's error handler removes the partial file, later recovery still refuses the known copy record with a missing destination. Fixing the disk or removing the empty file does not cover both cases.

4. **Two abandoned credential owner records can block saves for good.** `server/family.js:155`, `server/family.js:175`, `server/family.js:221`, `server/family.js:241`. Writer A pauses just after `mkdir`. After the empty lock ages out, B replaces it and publishes its owner record. A resumes and creates its own record in B's directory before checking ownership. If both processes are killed before their cleanup runs, the directory keeps two records. Every later request returns busy because the recovery path refuses to inspect a directory with multiple records, even when both PIDs are gone.

5. **Two equal search reads can still pair a provider with the wrong key.** `scripts/mr-agent.mjs:1055`, `scripts/mr-agent.mjs:1060`, `scripts/mr-agent.mjs:1069`, `server/search.js:534`. A read-only lane reads the saved provider and slot. Before it reads the key, another bridge switches search away and rotates the freed slot for a Direct API endpoint. If the settings are restored before the second choice read and switched again before the second key read, both pairs contain the earlier provider and the replacement key. The lane sends the key to the earlier provider. The check compares values and cannot detect that either file was rewritten between the reads.

6. **An open confirmation can discard a pending model.** `src/ui/FamilyTree.jsx:979`, `src/ui/FamilyTree.jsx:1345`, `src/ui/FamilyTree.jsx:1379`. The owner chooses model B and edits effort. Another tab briefly saves B. The owner opens the confirmation while B matches the draft, so it captures only the effort change. The other tab saves model C before confirmation. The save deletes the model edit flag and writes effort, so the owner's still-pending B choice disappears. The same stale comparison can resend a setting that another tab already applied while the dialog was open.

7. **A harness switch can drop an explicitly chosen mode.** `src/ui/FamilyTree.jsx:1281`, `src/ui/FamilyTree.jsx:1347`, `src/ui/FamilyTree.jsx:1403`, `src/control/modes.js:12`, `server/orchestrator.js:2667`. A sub runs Claude in Bypass. The owner changes it to Codex and explicitly picks Bypass in the editor. The UI compares with Claude's saved Bypass and skips the mode write. The harness setter resets Bypass to Codex's Auto default, so the room saves Auto even though the confirmation showed Bypass.

8. **A model-only save can restore another bridge's old harness.** `server/orchestrator.js:579`, `server/orchestrator.js:1246`, `server/orchestrator.js:2611`, `server/orchestrator.js:3195`, `server/orchestrators.js:1641`. Two bridges open the same project's chat file with the same initial harness. The owner uses bridge A to change harness and bridge B to confirm a model for the old harness. B tests its in-memory harness, which still matches the request, and saves the whole chat file with the old harness and model. On restart it can undo A's saved choice. The stale guard needs to cover the shared write, including sub settings where applicable.

9. **A current key save can conceal a legacy rewrite from cleanup.** `server/endpoints.js:284`, `server/endpoints.js:287`, `server/family.js:333`, `server/family.js:338`, `tests/endpoints-quick-race.test.js:237`. A failed setup queues cleanup. An older bridge saves the same value to that slot, then a current bridge saves another key before cleanup runs. The current write preserves the first slot's mark and changes both file versions. The cleanup test for a legacy rewrite no longer matches, so cleanup deletes the owner's saved slot if it is still waiting to be attached.

10. **A database singleton can still be recorded as the wrong Hermes session.** `scripts/run-lane.mjs:1473`, `scripts/run-lane.mjs:2537`, `scripts/run-lane.mjs:2541`, `scripts/run-lane.mjs:2749`, `scripts/run-lane.mjs:2801`. A lane exits before creating a session row. An unrelated top-level session started in the same folder during the run is the only row at exit. It can match the tentative ID, or pass when there was no live sample. The runner writes it as the lane session. Even when a usage ID exists, the database ID can reach readers first because the runner writes it before reading usage. The brief put usage ahead of database attribution.

11. **A running Hermes lane can appear as the owner's session.** `scripts/run-lane.mjs:2544`, `server/hermes-sessions.js:265`, `server/hermes-sessions.js:410`, `server/hermes-sessions.js:516`. A Hermes lane writes a matching WAL row and starts doing work without printing an ID. P880 keeps the candidate only in memory, despite the brief saying it is shown. The session reader sees no sidecar ID to skip, follows the row as an owner session and emits that stream while the lane also runs. A correct sidecar at exit can stop later frames, but the earlier owner frames already reached the page and replay.

## Low

12. **Killed archives leave unused staging entries.** `server/storage.js:981`, `server/storage.js:987`, `server/storage.js:997`, `server/storage.js:1003`. A stop between creating a staging directory or temporary marker and renaming it leaves the staged entry behind. Later archives recover the fixed claim and marker names, so repeated forced stops accumulate unused entries in the runs folder.

13. **Every credential read or save scans the runs folder for old staging.** `server/family.js:185`, `server/family.js:217`, `scripts/mr-agent.mjs:1047`. On a long-lived project, a keyed search or a one-slot save synchronously enumerates every run entry before even trying the lock. The staging sweep runs on every attempt, even in a folder that has no legacy staging left.

14. **Each long Hermes lane keeps reopening the database after it has a candidate.** `scripts/run-lane.mjs:1462`, `scripts/run-lane.mjs:2537`, `scripts/run-lane.mjs:2544`, `scripts/run-lane.mjs:2683`. Once a lane without a printed ID has latched its first valid candidate, later live polls cannot change it. Each lane still opens the database and repeats the matching query twice per second until exit. Keep the final recheck and stop the unnecessary database reads once the tentative ID is set.

## Proposed briefs

### Keep archive recovery exclusive and recover interrupted copies

Findings 1, 3 and 12. Distinguish a reused PID from a live archive before reclaiming a claim. Establish when a legacy archive has stopped before deleting its publication. Stage copy data under an identifiable name so retry can distinguish its own partial copy from another file and continue after a failed copy was cleaned up. Reclaim abandoned staging entries. Cover a live aged holder, a legacy move in flight and both copy interruptions.

Files: `server/storage.js`, `tests/storage.test.js`.

### Keep credential ownership valid through publication

Findings 2, 4 and 13. Check process identity before taking a recorded lock from a live PID. Prevent a delayed owner from adding a record to a replacement directory. Recover multiple abandoned records only when their owners are known to be gone. Keep legacy staging cleanup out of the ordinary read and save path. Cover a pause at the last rename, delayed owner publication and stale records.

Files: `server/family.js`, `tests/credential-lock.test.js`.

### Require a consistent credential snapshot for read-only search

Finding 5. Verify that the choice and key files remained on the same publications over the read, or ask the caller to retry when a safe snapshot is unavailable. Keep the network request outside the lock. Cover a provider and key that change and return between reads.

Files: `scripts/mr-agent.mjs`, `tests/mr-agent-web.test.js`.

### Keep a Quick setup cleanup from deleting an owner's slot

Finding 9. Prove that the slot still belongs to the failed setup across every intervening key publication. Leave it in place when legacy and current writes make that ownership uncertain. Cover a same-value legacy rewrite followed by a current save to another slot.

Files: `server/endpoints.js`, `tests/endpoints-quick-race.test.js`.

### Save Family Tree edits against the current orchestrator settings

Findings 6, 7 and 8. Recheck pending fields at confirmation and clear each only after its intent is satisfied. Account for mode changes caused by a harness switch. Guard a model-only write against the shared saved harness through publication. Cover matching then divergent outside values, explicit Bypass across a switch and two bridges with different harness state.

Files: `src/ui/FamilyTree.jsx`, `server/orchestrator.js`, `server/orchestrators.js`, `tests/family-tree-ui.test.js`, `tests/orchestrators.test.js`.

### Give Hermes lane sessions a reliable owner

Findings 10, 11 and 14. Choose the printed or usage ID before publishing a database result. Require evidence beyond a matching folder and start time before claiming a database session. Coordinate the owner reader with running lanes so it can handle tentative matches without hiding unrelated sessions. Cover a lane that creates no row, a usage ID that disagrees with the database and the frames emitted while a lane runs.

Files: `scripts/run-lane.mjs`, `server/hermes-sessions.js`, `tests/run-lane.test.js`, `tests/hermes-sessions.test.js`.
