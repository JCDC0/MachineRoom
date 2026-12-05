# Review 99 of the Review 98 fixes

P894, 2026-12-06. Reviewed `7e6f80dd..0ac22d8e` on main, version 0.1.463. This was the main tip when the review started and the checked-out revision for the test run. The review assumes one owner who can use the Family Tree, run Hermes and start project lanes at the same time.

**High 0, Medium 2, Low 2.** Fix the wrong Hermes session attribution and the Family Tree mode that can change after a second harness choice. Record the two Low cases in the limits.

| Brief | Grade | Result |
| --- | --- | --- |
| P891 (`bdbb229a`) | B- | The explicit Auto save and mode retry work. A second harness choice can save an untouched default as an explicit mode. |
| P892 (`3fc6dbab`) | A- | Same-bridge recovery, vanished sweep entries and new long-name copies are covered. An old failed long-name copy can still block retry. |
| P893 (`d06013b3`, `1faff697`) | C | A dead runner's tentative exclusion ends. A same-folder owner session started during a failed lane can still become the permanent ID. |

## Review 98 findings

| Prior finding | Result |
| --- | --- |
| 1. Explicit Auto saves as Plan | Fixed for the reported sequence. The save uses the mode returned by the harness setter. It writes Auto if the reply says Plan or omits the mode, skips the write if the reply says Auto, and keeps the edit for retry if the mode write fails. See `src/ui/FamilyTree.jsx:1352`, `src/ui/FamilyTree.jsx:1400`, `src/ui/FamilyTree.jsx:1422` and `tests/family-tree-ui.test.js:349`. |
| 2. A retry strands a stage | Fixed for the failed publication and cleanup on a live bridge. Apply holds the file claim before recovery. Recovery checks the stage name and the recorded file identity when present, removes the stage and clears the marker only after it can account for the copy. The test covers both `EPERM` and `EEXIST`, including a retry while cleanup still fails. See `server/storage.js:1101`, `server/storage.js:1196`, `server/storage.js:1236` and `tests/storage.test.js:1336`. |
| 3. A Hermes guess hides an owner session for good | Fixed for a dead tentative lock holder and for an owner session already in the database when the lane starts. A live lock has to name the run's log. A later owner row can still be promoted. See `server/hermes-sessions.js:285`, `tests/hermes-sessions.test.js:332`, `tests/run-lane.test.js:3605` and Finding 1 below. |
| 6. Concurrent sweeps can fail an apply | Fixed. The sweep accepts a temp file that vanishes before unlink. Claim cleanup also tolerates a vanished owner file or folder. See `server/storage.js:985`, `server/storage.js:989`, `server/storage.js:1008` and `tests/storage.test.js:1403`. |
| 7. A long recording name breaks copying | Fixed for new copy attempts. The stage basename is 78 ASCII bytes, regardless of the recording name. The tests exercise 200-byte and 255-byte recording names. An old marker from a failed attempt can still block that file. See `server/storage.js:874`, `server/storage.js:963`, `tests/storage.test.js:1420` and Finding 3 below. |

Review 98 Findings 4, 5 and 8 and the narrow Review 97 cases remain in `docs/agents/architecture/LIMITS.md:16` and `docs/agents/architecture/LIMITS.md:21`.

Main advanced during the review. I read the later archive follow-up `1456b2ba`, which excludes `.archive-` folders when recovery looks for a former month by device and inode. It addresses the Linux case where a newly created claim takes a removed month's inode. That follow-up and its added test were outside this worktree's test run.

## Medium

1. **A Hermes lane can still claim the owner's session permanently.** `scripts/run-lane.mjs:1474`, `scripts/run-lane.mjs:2536`, `scripts/run-lane.mjs:2543`, `scripts/run-lane.mjs:2756`, `server/hermes-sessions.js:283`. Start a Hermes lane in project mode with no Hermes sessions in that folder. While the harness starts up, open an owner session in the same folder. If the harness stalls and exits before creating its own session, the owner row can be the only match at the live poll and at exit. With no printed or usage ID, the runner saves that row as `sessionId`, even on failure. The reader then skips the owner's session after the lock is gone and across bridge restarts. This needs one overlapping owner start during a failing lane and at least one 500 ms poll. A cold start or setup failure can leave seconds for that overlap. The new runner test seeds the owner row before launch, so it covers the preflight gate and misses this sequence.

2. **A mode edit can carry over to a different harness choice.** `src/ui/FamilyTree.jsx:1274`, `src/ui/FamilyTree.jsx:1283`, `src/ui/FamilyTree.jsx:1352`, `src/ui/FamilyTree.jsx:1422`, `src/ui/FamilyTree.jsx:2335`, `server/orchestrator.js:2668`. Start with Claude in Plan. Select OpenCode, pick Edits, then select Codex and save without touching the Codex mode field. The second harness change replaces the draft mode with Auto and leaves the earlier edit flag set. The Codex setter keeps Plan. The UI treats the displayed Auto default as an explicit Codex choice and issues a second write. Codex ends up able to edit and run commands in its sandbox. It takes a single edit session with two harness choices and no concurrent writes. Before P891, the default-mode comparison skipped this second write when changing to Codex.

## Low

3. **An old failed long-name copy can stay blocked after the upgrade.** `7e6f80dd:server/storage.js:874`, `7e6f80dd:server/storage.js:878`, `server/storage.js:148`, `server/storage.js:1104`, `server/storage.js:1143`. On a filesystem with a 255-byte component limit, try a 200-byte recording name on the pre-P892 copy path. It writes a pending record before the old stage name fails to open with `ENAMETOOLONG`. After upgrading, recovery reconstructs that same old name and the stat returns `ENAMETOOLONG`. The catch leaves the marker. Each new apply refuses the file even though the source is intact and no stage was created. This needs a long basename, a prior copy fallback and an upgrade after the failed attempt. Review 98 Finding 5 covers an existing legacy destination. In this case the old attempt could not create its stage.

4. **Stale tentative metadata adds work to every Hermes tick.** `server/hermes-sessions.js:248`, `server/hermes-sessions.js:281`, `server/hermes-sessions.js:287`, `scripts/lane-lock.mjs:14`, `server/sessions-source.js:27`. Force-stop Hermes runners after the tentative write and leave their sidecars in the runs folder. A single stale sidecar keeps the reader rebuilding the skipped-ID set from all cached metadata every second. For 100 stale sidecars from one lane, each tick issues 100 synchronous reads if its lock is absent, or 200 reads if a newer lock for that lane exists. The second read also happens for a lock that names another log. The counts follow from the loop. Tick time was not measured. A few stale files have a small cost. A large runs folder or many interrupted Hermes runs make this more noticeable, and the session readers share a serial tick.

## Proposed briefs

### Require Hermes ownership before saving a final session ID

Finding 1. Require an ID tied to the actual lane before writing `sessionId`. Keep the printed ID and usage ID precedence and the live lock check for tentative exclusions. If a run has only a database guess, leave the final ID unset. Test an initially empty WAL database where the owner row appears after spawn and the harness exits unsuccessfully without creating its own row. Check that the reader follows the owner again after the lane ends and after a bridge restart.

Files: `scripts/run-lane.mjs`, `server/hermes-sessions.js`, `tests/run-lane.test.js`, `tests/hermes-sessions.test.js`.

### Tie a Family Tree mode edit to the chosen harness

Finding 2. Clear the explicit mode edit when a new harness choice replaces its value. Keep mode retry after the harness save and preserve choices made on the final harness. Test Claude Plan to OpenCode Edits to Codex with no Codex mode edit. Check that the bridge keeps Plan and receives no mode setter call.

Files: `src/ui/FamilyTree.jsx`, `tests/family-tree-ui.test.js`.

## Verification

- `npx.cmd vitest run tests/storage.test.js tests/family-tree-ui.test.js tests/run-lane.test.js tests/hermes-sessions.test.js` exited 1 on Windows. Of 354 tests, 353 passed. The only failure was the known process-list case, `ignores a reused child pid but refuses a live child before taking the project lock` at `tests/run-lane.test.js:1684`. The sandbox could not check the supposed reused child against the Windows process list. The runner refused the lane lock before reaching the project lock. This failure is excluded from the findings. `stops the whole shell tree on the time limit` in `tests/mr-agent.test.js` was outside the requested files and did not run.
- `npm.cmd run build` passed.
- The four test files have 345 cases at the base by diff count and 354 at the reviewed tip. The audit adds zero. I did not run the base, run Linux tests, or replay the new failure scenarios. Those scenarios were traced through the code and existing tests.
