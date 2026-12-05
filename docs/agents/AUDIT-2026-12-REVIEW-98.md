# Review 98 of the Review 97 fixes

P890, 2026-12-05. Reviewed `19549a2c..93b97d46` on main, version 0.1.463. The review assumes one owner who may use several tabs, bridges and lane processes on the same project.

**High 0, Medium 4, Low 4.** Fix Findings 1 to 4. Record Findings 5 to 8 in the limits. Review 97 Findings 1, 2, 5, 8 and 9 remain covered by `docs/agents/architecture/LIMITS.md:16`.

| Brief | Grade | Result |
| --- | --- | --- |
| P886 (`6f646ad6`) | C+ | The two new copy retry cases work. A retry can still lose the record of a staged copy left by a failed request. |
| P887 (`593b37c6`) | B- | Confirmation rechecks pending fields, and the reported Bypass case is fixed. An explicit Auto choice can still be dropped on a harness switch. |
| P888 (`5690e080`) | C | The sidecar gives printed and usage IDs priority, and the live database poll stops. A tentative ID can still hide the wrong session or arrive too late to hide the lane. |
| P889 (`c0ca55cc`, `97b6f24a`) | A | Dead owner records are recovered together, a live owner keeps the lock, and repeat calls for the same runs folder skip the staging sweep. The publication test uses the platform path helper. |

## Review 97 findings

| Prior finding | Result |
| --- | --- |
| 3. Interrupted copies can get stuck | Fixed for the tested dead-owner stage and a failed copy whose files were removed. Recovery can still strand a stage from a failed request on the same bridge. An older copy record with an unidentifiable destination stays blocked. See Findings 2 and 5. |
| 4. Two abandoned credential records can block saves | Fixed for normal owner records. The lock checks every record before unlinking any, verifies each file again before removing it, and still refuses a directory with a live owner. A writer that sees two owners releases its own record. See `server/family.js:146` and `server/family.js:235`. |
| 6. Confirmation can drop or resend a pending model | Fixed for the reported same-bridge sequence. Save compares the pending values against the latest rendered node before it clears the matching flags or writes the values. Both directions of the model change are covered. See `src/ui/FamilyTree.jsx:1385`. |
| 7. Harness switch can drop the picked mode | The Bypass example is fixed. The comparison assumes the setter always resets to the new default. See Finding 1. |
| 10. The wrong Hermes database session can win | The metadata gives the printed ID priority, then the usage ID. A final database match requires the same live candidate. The two database reads still use the same weak evidence. See Finding 3. |
| 11. A running Hermes lane can look like the owner's session | The reader skips a candidate once it sees metadata with that ID. The reader can emit lane frames before then, or keep emitting them if a different candidate was latched. See Finding 4. |
| 12. Killed archives leave unused staging entries | Archive apply sweeps abandoned claim stages and marker temps, with a 30-minute age check for old UUID-only marker temps. A concurrent sweep can still fail a request. See Finding 6. |
| 13. Every credential call scans the runs folder | Fixed for repeated calls in the same process. The first lock call for a folder still reads its entries. See `server/family.js:186` and `server/family.js:216`. |
| 14. A long Hermes lane keeps reopening the database | Fixed after the first valid candidate is latched. Later live polls only retry the sidecar write if needed. The WAL tests count database opens through exit. See `scripts/run-lane.mjs:2535` and `tests/run-lane.test.js:3545`. |

## Medium

1. **An explicit Auto choice can save as Plan.** `src/ui/FamilyTree.jsx:1283`, `src/ui/FamilyTree.jsx:1352`, `src/ui/FamilyTree.jsx:1420`, `server/orchestrator.js:2650`, `server/orchestrator.js:2667`. Start with a Claude sub in Plan. Switch it to Codex, pick Edits and then pick Auto. The UI shows Auto and records an explicit choice. Save skips the mode write because Auto is the Codex default. The server keeps Plan because Codex supports it. This repeats in a single tab. The brief's premise that the server always resets the mode is incorrect. It carries a supported mode across the switch, with an exception for Bypass.

2. **A retry can leave an untracked archive copy.** `server/storage.js:878`, `server/storage.js:898`, `server/storage.js:918`, `server/storage.js:1021`, `server/storage.js:1084`, `server/storage.js:1116`. On the copy fallback, a temporary filesystem error can block both publication and removal of the stage. An open file handle that denies rename and delete on Windows is one example. The request ends and releases its claim. Retry on the same bridge after the handle closes. The old PID is still alive, so recovery skips stage cleanup. It clears the marker because the source is unchanged and the final destination is absent. The new request can then finish while the old stage remains with no recovery record. This takes one failed request and a normal retry within 30 minutes.

3. **A guessed Hermes ID can hide the owner's session for good.** `scripts/run-lane.mjs:1473`, `scripts/run-lane.mjs:2538`, `scripts/run-lane.mjs:2752`, `server/hermes-sessions.js:245`, `server/hermes-sessions.js:273`. Start a lane and an owner session in the same folder. If the lane fails before creating its own session row, the owner's row can be the only candidate both live and at exit. A lane that prints no ID and produces no usage report promotes the owner's ID to `sessionId`. The reader skips it until the sidecar is removed, even if the owner resumes it. A forced stop after capturing the wrong live candidate also leaves it hidden. The reader treats the tentative field as active regardless of whether the runner still exists, even after a bridge restart. Both cases are plausible for project-mode lanes and need no precisely timed pause.

4. **The owner feed can read a lane before the runner hides it.** `scripts/run-lane.mjs:1468`, `scripts/run-lane.mjs:2538`, `scripts/run-lane.mjs:2679`, `server/hermes-sessions.js:402`, `server/hermes-sessions.js:512`. Hermes commits its new session and a user message before a 500 ms runner poll. The bridge can tick first and emit owner frames. A later skip drops the reader's session but those frames have already reached the room. With a rollback-journal database there is no live match. A same-folder owner session can also make the poll ambiguous or become the candidate first. If the lane then reports neither a printed ID nor a usage ID, the actual lane can remain in the owner feed after it ends. The reader test puts the tentative sidecar in place before it makes the session visible, so it misses these orderings.

## Low

5. **An already stranded legacy copy stays blocked after upgrade.** `server/storage.js:684`, `server/storage.js:1091`, `server/storage.js:1116`. A copy made before P886 can have an existing destination and a marker with no copy identity. Preview still offers it, but apply cannot prove the destination is its own and keeps refusing it. This needs a pre-upgrade interruption between creating the destination and recording its identity. Manual inspection can establish which file to keep.

6. **Two staging sweeps can fail one archive request.** `server/storage.js:988`, `server/storage.js:991`, `server/storage.js:1210`. Two applies after an interrupted archive can both stat the same abandoned marker temp. One removes it and the other's unlink throws `ENOENT` before it claims any files. This requires overlapping applies after a crash. A retry succeeds once the temp is gone.

7. **A long eligible basename can fail on the copy path.** `server/storage.js:72`, `server/storage.js:874`, `server/storage.js:878`. A 200-byte recording basename fits a filesystem with a 255-byte name limit. The stage adds more than 55 bytes, so opening it fails with `ENAMETOOLONG`. A recording on another volume can hit this on every attempt. Both a long name and the copy fallback are required.

8. **Copy publication can overwrite a destination created during the final check.** `server/storage.js:897`, `server/storage.js:898`. If another program restores the same archive filename after the existence check and before the rename, the rename can replace it. The previous copy path used an exclusive open on the final name. The claim keeps current bridge requests for the same name apart. This needs a separate program to create that exact destination in the short gap.

## Proposed briefs

### Preserve explicitly picked Family Tree modes

Finding 1. Save an explicit mode after a harness change using the mode returned by the harness setter to skip an unnecessary write. If the response omits the mode, apply the explicit choice. Keep the pending mode available for retry if its write fails. Test Claude Plan to Codex with Auto explicitly picked. Keep the existing Bypass and confirmation cases.

Files: `src/ui/FamilyTree.jsx`, `tests/family-tree-ui.test.js`.

### Keep an archive copy recoverable when cleanup fails

Finding 2. Use the acquired file claim and recorded stage identity to recover a stage from an earlier request on a still-running bridge. Keep the marker if recovery cannot remove or account for the stage. Test a failed publication and failed cleanup, followed by a successful retry on the same bridge. Check that exactly one archived copy remains and the staging file is gone.

Files: `server/storage.js`, `tests/storage.test.js`.

### Track Hermes lane ownership before emitting session frames

Findings 3 and 4. Give the runner and reader an ownership signal tied to the actual Hermes session, before its frames become visible. Treat a same-folder database singleton as a guess. Tie tentative exclusions to a live run and release them after a forced stop or a failed final metadata write. Test an owner-only singleton with a failed lane, a killed tentative runner, and a bridge tick before the first runner poll. Keep the printed and usage ID order.

Files: `scripts/run-lane.mjs`, `server/hermes-sessions.js`, `tests/run-lane.test.js`, `tests/hermes-sessions.test.js`.

## Verification

The seven requested Vitest files ran on Windows. Of 429 tests, 428 passed and one failed. The known process-list failure was `ignores a reused child pid but refuses a live child before taking the project lock` at `tests/run-lane.test.js:1684`. The sandbox could not distinguish the reused PID from the live child, and the runner refused the lane lock before it reached the project lock. `stops the whole shell tree on the time limit` was outside the requested files and did not run. The build passed. The base has 416 cases by diff count in those files, and the audit adds zero. No baseline or Linux test run was made. The failure scenarios above were checked by reading the code and existing tests.
