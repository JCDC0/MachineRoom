# Review 95 of the Review 94 fixes

P867, 2026-12-05. Reviewed `7541b142..392b47bc` on main, version 0.1.461. Found 1 High, 8 Medium and 4 Low findings. The review assumes one owner who may have several room tabs, bridges and running lanes. The failure scenarios come from tracing the code.

| Brief or commit | Grade | Result |
| --- | --- | --- |
| P862 (`009b2c2f`) | C+ | Strict reads, first-save key preservation and legacy rows work in the covered paths. A running search can still read the wrong key. A failed key save can leave an endpoint update applied. Deferred cleanup can stop too early or keep retrying. |
| P863 (`85f984db`) | B+ | A primed bridge sends one latest tree after missed frames on legacy resume and reset without `since`. A reset still trusts a bare tree version from the previous bridge. |
| P864 (`9468a163`) | B | A progress-only read refreshes the row and editor, and errors stay with their sources. The editor can still undo an outside permission change or lose a pending field edit. |
| P865 (`3483d569`) | A | The test reader scans each incoming chunk once and joins the pieces at the event boundary. It preserves partial delimiters and the reconnect assertions. The oversized case passed in the requested Windows run. |
| P866 (`6b28dc57`) | B | The storage test waits for the intended swap, the interrupt test waits for the child's lock record, and the Hermes fixture keeps its WAL database open. The rollback-journal fallback reads after child exit, when the newest session in the folder may belong to another run. The scale probe changed again in `40c7ff5c`. |
| Credential lock (`1c85614b`) | C | An ordinary busy lock returns `EBUSY` to the caller after the wait. Stale recovery can remove a live lock, and two error paths bypass the deadline. |
| Scale probe (`40c7ff5c`) | B+ | Each pass warms its own index before timing activity, and warm-up has its own load row. The row labelled worst reports the median of five maxima. |
| Node checks (`d2994cc8`) | B | The checkout build passes the new preflight on Windows. The packed package leaves out the preflight script that `npm run serve` now requires. |
| Linked command (`cfe1008f`) | A | Git records `bin/machineroom.mjs` as `100755`. The entry point and its shebang are in the package's `bin/` set. |
| Codex network (`0e8dc8de`) | C+ | The command builder only emits the flag for a boolean `true` in workspace-write mode. The lane builder can copy that permission from a different lane. |

## Review 94 findings 1 to 9

| Finding | Result |
| --- | --- |
| 1. Quick setup can overwrite a search slot after a failed read | The reported path is fixed. Both Quick setup forms read search settings strictly before writing. Finding 1 below covers a separate gap between a successful search choice read and its key read. |
| 2. A failed first endpoint save can lose the old key | Fixed for the first save. A reused key is written after the endpoint save, so the old value survives either write failing. The endpoint itself can already have changed when the second write fails. See Finding 5. |
| 3. Rollback can delete a slot adopted by another bridge | The ordinary case is fixed. The endpoint, search and key writers share the runs-folder lock with the rollback reference check and delete. Stale recovery can break that exclusion. See Finding 2. |
| 4. An unreadable store can turn a successful setup into a model-list conflict | Fixed. A failed strict read during the model save returns the saved endpoint with a warning. A missing or changed endpoint still returns 409. |
| 5. A legacy preset row blocks unrelated Quick setup | Fixed for a valid older address on a named preset. The write path keeps the old row and its slot when saving another endpoint or writing back its model list. |
| 6. A legacy resume or reset without `since` can miss the tree | Fixed for both requested cases. The stream tests cover the order through the next live frame. Finding 7 covers resets with an old bare `since`. |
| 7. The orchestrator row and editor keep old status and settings | The tested progress-only path now refreshes working state, model and effort. The draft merge still has gaps. See Finding 6. |
| 8. A successful progress read can hide a failed roster read | Fixed. Each source records and clears its own error. The roster failure stays visible in either completion order. |
| 9. An unreadable store leaves a new slot behind | Partly fixed. If the bridge stays open and the key file keeps its version, cleanup retries and checks both stores again. Findings 10 and 11 cover when that retry fails to finish. |

## High

1. **A search in progress can send a rotated endpoint key to the old search provider.** `scripts/mr-agent.mjs:1055`, `scripts/mr-agent.mjs:1039`, `server/endpoints.js:450`, `server/endpoints.js:491`, `server/endpoints.js:540`, `server/search.js:526`. A search reads a Tavily choice that names a shared slot and yields before reading the key. The owner moves search off that slot in another room and rotates the Direct API key through Quick setup. The slot is private by the time Quick setup checks it, so the save can reuse it. The search still has the old choice and can send the replacement value to Tavily. Serializing settings writers leaves the runtime choice and key reads separate. This is a remaining gap from the earlier fixes.

## Medium

2. **Stale-lock recovery can remove a running writer's lock.** `server/family.js:125`, `server/family.js:132`, `server/family.js:136`, `server/family.js:155`. If a bridge pauses for over 30 seconds during a save, another bridge can remove its lock and start writing. The first bridge can then resume and remove the second bridge's lock on exit. A pair of contenders can also both read the timestamp of an abandoned lock. If one acquires a replacement before the other removes the path, the second can remove the fresh lock based on the old timestamp. Concurrent writers can replace each other's key data or invalidate the reference check before rollback deletes a slot.

3. **The credential lock can stall a whole bridge past its two-second limit.** `server/family.js:131`, `server/family.js:136`, `server/family.js:142`, `server/endpoints.js:295`, `server/family.js:747`. When Windows denies a stat or removal after `mkdirSync` reports an existing lock, the loop jumps past the deadline and tries again immediately. An old directory that cannot be removed can keep the bridge spinning until someone repairs it. Even a fresh lock blocks every request and stream on that bridge during the synchronous wait. The HTTP save routes catch the ordinary `EBUSY` case and report generic read or save failures.

4. **A UI-created Codex lane inherits another lane's network permission.** `server/agents-config.js:382`, `server/agents-config.js:397`, `server/agents-config.js:450`, `src/briefs/run.js:101`, `src/harnesses/codex.js:115`. The owner sets `cli.network: true` for one fleet lane to reach a local server, then runs a lane created in the Family Tree in Edits or Auto. If the enabled lane is its template, the copied CLI block turns on network access in the new lane too. A reorder of the fleet entries can also change the permission of an existing UI-created lane without editing it.

5. **Quick setup can return a save failure after changing the endpoint.** `server/endpoints.js:491`, `server/endpoints.js:500`, `server/endpoints.js:524`, `server/endpoints.js:538`. An owner has a Custom endpoint named for a preset, with a different API path on the same origin and its own key slot. Quick setup reuses the slot and saves the preset path before saving the new key. If the key file replacement fails, the old key survives and the request returns an error. The endpoint now points at the preset path with the old key.

6. **An open Family Tree editor can undo a newer permission choice.** `src/ui/FamilyTree.jsx:975`, `src/ui/FamilyTree.jsx:1221`, `src/ui/FamilyTree.jsx:1331`, `src/ui/FamilyTree.jsx:1375`, `server/orchestrator.js:2624`. Open a sub's setup editor while it is in Bypass. Change it to Plan in Orchestrator Chat, then change only its effort in the open editor. The progress read updates the saved mode used for comparison, while the draft still says Bypass. Saving the effort can also send Bypass again. Value comparison has a second gap for model or effort. If the owner picks B in the draft, and outside answers move from A to B and then to C, the second answer overwrites the owner's pending B because B matched the previous answer.

7. **A legacy reset can skip the tree when both bridges have the same tree version.** `server/index.js:466`, `server/index.js:2301`, `server/index.js:2315`, `server/index.js:2328`, `server/index.js:1344`. A legacy page reconnects after a restart with its old event ID and `since=1`. The new bridge has different files at version 1. It sends a reset and replays frames, then skips the tree because the bare version matches. On a quiet checkout the page keeps stale files or has an empty tree. This adjacent case predates the no-cursor fix.

8. **A rollback-journal Hermes lane can record another session after exit.** `scripts/run-lane.mjs:1468`, `scripts/run-lane.mjs:1473`, `scripts/run-lane.mjs:2532`, `scripts/run-lane.mjs:2734`. With no printed session ID, a long Hermes lane on an older rollback database waits until exit to look up its session. If another top-level Hermes session starts in the same worktree during that run, the final query picks the newer session. The sidecar can then attribute the run to the wrong conversation. Waiting until exit widens the window from the first live lookup to the entire run.

9. **The packaged server script fails on supported Node.** `package.json:14`, `package.json:18`, `package.json:97`. The npm package includes the server and built viewer but omits `scripts/check-node.mjs`. On Windows or Linux, `npm run serve -- up` inside the unpacked package fails in the pre-script with a missing module even on Node 24. The shipped binary entry point can still start the server directly.

## Low

10. **A save to an unrelated key can cancel deferred cleanup.** `server/endpoints.js:280`, `server/endpoints.js:285`, `server/endpoints.js:295`. When the endpoint store becomes readable after a failed setup, the owner may have saved some other key in the meantime. The entire key file gets a new version. Cleanup stops even when the failed slot has the original value and neither store references it. The unused copy stays in the key list.

11. **A persistent store error leaves one retry timer per failed setup.** `server/endpoints.js:292`, `server/endpoints.js:519`, `server/endpoints.js:532`. An endpoint store that becomes unreadable after a new key write can stay unreadable for the bridge's lifetime. Each such failed setup leaves a callback that wakes every 30 seconds. Even when the key file version could never be verified, a failed rollback read can schedule cleanup that cannot prove ownership.

12. **The credential-lock tests leave their temporary stores on disk.** `tests/credential-lock.test.js:10`, `tests/credential-lock.test.js:20`. Each run leaves one temporary folder with a synthetic key file and another with a mock busy lock. Repeating the suite accumulates both directories. This review removed the two fixtures left by its run.

13. **The scale probe calls a typical maximum the worst.** `scripts/scale-probe.mjs:354`, `scripts/scale-probe.mjs:363`, `tests/scale.test.js:21`. With five passes, a pause on one or two passes disappears from the reported worst row. Filtering timing noise fits the probe's aim. Calling the median of five maxima the worst leaves the reader unable to tell which figure the test limits.

## Proposed briefs

### Read a matched search choice and key

Finding 1. Read both values under the credential store's lock. Release the lock before network I/O. Use a synthetic key and a stubbed search client to verify that a settings change and a rotation cannot mix the old choice with the new value.

Files: `scripts/mr-agent.mjs`, `tests/mr-agent.test.js`.

### Make credential saves and recovery respect ownership

Findings 2, 3 and 12. Use a lock that retains ownership through a stalled writer and only permits safe recovery of a dead owner. Ensure release and stale recovery operate on the same ownership record they inspected. Make bridge waits yield to other requests, apply the deadline on every retry path and return an actionable busy response. Test simultaneous stale recovery, a live holder past the age threshold and denied removal. Clean up each test's temporary store.

Findings 5, 10 and 11. Preserve the previous endpoint and key if the second save fails, or commit a new private slot and its endpoint change together with safe rollback. Track a failed slot's own identity so unrelated key writes leave it eligible for cleanup, while a rewrite or adoption protects it. Use a bounded retry for recoverable failures and stop retrying when ownership cannot be proved.

Files: `server/family.js`, `server/endpoints.js`, `server/search.js`, `tests/credential-lock.test.js`, `tests/endpoints.test.js`, `tests/endpoints-quick-race.test.js`.

### Keep Codex network permission local to the chosen lane

Finding 4. Exclude network permission from the CLI fields copied to a UI-created lane. Test the resulting command for both the configured lane with access and a made lane that uses it as a template.

Files: `server/agents-config.js`, `tests/codex-harness.test.js`.

### Preserve Family Tree edits and outside permission changes

Finding 6. Track edited fields as the owner changes them. Apply outside changes to untouched fields, including mode. Keep an edited field pending until the owner saves or closes the editor. Verify that an effort save leaves a newly selected Plan mode in place and that a draft model survives a matching outside update followed by a different one.

Files: `src/ui/FamilyTree.jsx`, `tests/family-tree-ui.test.js`.

### Replace a legacy tree on a bridge reset

Finding 7. Send a full tree for a reset with a bare version that cannot be tied to this bridge start. Test a previous event ID and matching version numbers on two different trees. Keep the legacy replay order.

Files: `server/index.js`, `tests/bridge-stream.test.js`.

### Keep Hermes session attribution safe after exit

Finding 8. Prefer a printed session ID. Where the database is the only source, reject ambiguous matches in one worktree instead of choosing its newest session. Cover a rollback database with a second top-level session and retain the live WAL test.

Files: `scripts/run-lane.mjs`, `tests/run-lane.test.js`.

### Ship the Node preflight with the server package

Finding 9. Include the helper in the package file set and check for it in the pack check. Cover the unpacked `npm run serve` command on Node 24.

Files: `package.json`, `scripts/pack-check.mjs`, `tests/pack-check.test.js`.

### Name the scale probe statistic

Finding 13. Label the row as the median of five per-pass maxima and use the same label in the measurement table and command guide. Keep the current warm-up row and threshold.

Files: `scripts/scale-probe.mjs`, `tests/scale.test.js`, `docs/agents/architecture/COMMANDS.md`.
