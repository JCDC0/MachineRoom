# Review 90 of the Review 89 fixes

P843, 2026-12-03. Reviewed `09f1d7c1..a89e48af` on main. The review found 1 High, 7 Medium and 1 Low.

| Brief | Grade | Review 89 result |
| --- | --- | --- |
| P839 (`1878ecd9`) | C+ | Findings 1, 2, 10 and 11. The current page can fetch an oversized tree and reconnect from the applied version. A contiguous frame resume preserves open calls. Drop and close release queued data. Close cancels the destroy timer. History charges bytes on insertion and descriptor repair. Tree recovery still has failure cases, and the run details can miss notices. |
| P840 (`88af0068`) | B | Findings 3 and 4 are fixed. The editor names the slot and origin before granting approval. Same-origin edits and saves at both approved shared origins work. Quick setup still has a separate shared-slot problem. |
| P841 (`e6488566`) | B | Finding 5 is fixed for the reported swap. Verification captures the month identity before resolving the path. Finding 6 is fixed for a month renamed within the archive root. Moving the month out of that directory can still leave a duplicate after retry. |
| P842b (`12af6906`) | B+ | Finding 7 is fixed in the parser. A delta file survives reset and touch churn, and a removed file stops matching. The orchestrator wired Stage in `ab4b97d3`. Finding 8 no longer rebuilds the base path index on every eviction. The first live reset preserves the refreshed roster. Finding 9's reported cause was absent at the base. |
| P842c (`6db626a8`) | B | The 40,000-file parser stage passed the existing budget. Indexing takes one pass and folder counts build lazily. The first eviction can still walk the whole tree if the evicted path has an unshared parent. |

At `09f1d7c1`, room creation already called `sync(getState())` at `src/engine/room.js:1745`. That call stored the state in `syncedState` at line 629. The first live reset reused that same state. P842b makes the initial reconciliation explicit and adds coverage for the roster behavior. The stated cause in the P842b brief does not match the base code.

## High

1. **Quick setup can put a new provider key into a slot shared with another origin.** `server/endpoints.js:548`, `server/endpoints.js:585`, `server/endpoints.js:608`, `server/endpoints.js:655`, `src/ui/EndpointsPanel.jsx:372`. The named Replace key action refuses a shared slot. Quick setup starts with the preset's default slot and falls back to that same name when the saved slot is shared. If the saved endpoint already uses that default slot and another approved endpoint shares it, Quick setup writes the new key over the shared value. Refresh Models on the second endpoint then sends the newly entered key to that endpoint. The owner confirmed the preset provider when giving the new key. This path already existed at the base and remains reachable with P840's supported shared-slot workflow.

## Medium

2. **A large tree can get stuck waiting for HTTP recovery.** `src/live/bridge.js:98`, `src/live/bridge.js:144`, `src/live/bridge.js:167`, `src/live/bridge.js:173`, `src/live/bridge.js:187`. If the tree response body stalls while SSE still delivers frames, the page stays live with its old tree. The fetch has an abort signal but no deadline. Ordinary tree events from the same bridge only raise the pending version. Even when every request completes, if each snapshot is one version behind the newest notice when it finishes, the loop keeps fetching whole snapshots without applying any. A rejected request closes the working event stream, and every successful SSE open resets the retry delay before the tree fetch can fail again.

3. **Live frames can resolve paths against the old tree while a large delta is fetched.** `server/index.js:1221`, `src/live/bridge.js:123`, `src/live/bridge.js:174`, `src/Stage.jsx:1304`, `src/Stage.jsx:1321`. On a running stream, a large file move can produce a `tree-fetch` notice and then a frame for a tool call using a newly moved file. If a Hermes read gives only the basename and the old directory has the sole matching entry, the parser binds the call to that old path while the snapshot is in flight. The later full tree updates the index for future calls. The call already recorded in the room keeps the wrong path.

4. **A resumed stream can leave the dock showing a finished run as open.** `server/control.js:76`, `server/index.js:1824`, `server/index.js:2156`, `src/live/bridge.js:98`, `src/Stage.jsx:1249`, `src/Stage.jsx:1278`. If a run finishes while the page is disconnected, the reconnect delivers its end frame from history but omits the `liveRuns` change notice. The scene applies the end, while the dock and run picker still have the old open-run list. They wait for the next matching notice to read it again. This also affects the old resume path. P839's new open-call test checks frame state only.

5. **A tab loaded before the update can silently skip a large tree change.** `server/index.js:1221`, `server/index.js:1255`, `src/live/bridge.js:151`. The bridge sends the new `tree-fetch` event to every tree subscriber and advances its version for that connection. A tab running the old client has no listener for the event. After a bridge upgrade or a large delta, the tab can stay connected and receive small updates based on a tree it never applied. It can keep missing the original files until reload. The same event reaches clients that request the flat tree shape.

6. **Moving the month outside the archive root after publication can still leave a duplicate.** `server/storage.js:843`, `server/storage.js:873`, `server/storage.js:896`, `server/storage.js:960`. If an archive reorganization moves the just-written month to a holding folder beside `archive` and creates an empty month at the original path, the move keeps the source and reports a skip. Cleanup checks the old path and direct children of `archive`. The link in the holding folder stays behind. A retry writes another archived entry under the new month. The new test covers a rename among direct children of the unchanged archive root.

7. **A re-added file can vanish after a working agent finishes.** `src/live/livePlayer.js:23`, `src/live/livePlayer.js:68`, `src/live/livePlayer.js:84`, `src/live/livePlayer.js:96`, `src/Stage.jsx:1321`. Remove a path in a tree update while an agent holds it. The player queues the removal. If a later delta adds it back, or a fetched full tree includes it, the player sees the existing row and keeps the old pending removal. When the run ends, the player drops the row and any now-empty folder even though the file is present. The parser index keeps the re-added path. This race predates the range and also applies to the new fetched snapshot.

8. **The first learned-path eviction can traverse every file in the project.** `src/model/pipeline.js:268`, `src/model/pipeline.js:293`, `src/model/pipeline.js:311`, `tests/pipeline-index.test.js:122`. Learn 2,000 paths in separate generated folders, then learn one more. The evicted path has a parent with one recorded use. `removePath` walks the entire file set and counts all ancestors on the live frame path. The timed test puts all 2,000 paths in one folder and skips that branch. The first base-file removal also takes the full count. This review did not time that branch.

## Low

9. **The bridge builds a full SSE tree string only to discard it.** `server/index.js:398`, `server/index.js:1200`, `server/index.js:1221`, `server/index.js:1229`. When several tabs reconnect after a bridge restart on a large checkout, each stream packs the whole folder tree, serializes it and counts its UTF-8 bytes just to send a short notice. The tree route then packs and serializes its own response. Even with a shared HTTP response cache, the SSE connection work grows with both the number of tabs and the number of files.

## Proposed briefs

### Protect keys during Quick setup

Finding 1. Check whether another endpoint uses the final slot before writing the credential. Refuse the write or use a separate slot when it is shared. Cover the preset's default slot and test with a synthetic credential that never reaches the other endpoint.

Files: `server/endpoints.js`, `tests/endpoints.test.js`.

### Make large tree recovery complete under load

Findings 2, 3, 5 and 9. Agree on tree-fetch support when opening the stream. Give the HTTP snapshot a deadline and retry tree recovery independently of the healthy frame stream. Use a snapshot and the ordered deltas after it so progress does not depend on a quiet window. Define how to defer frames that follow a missing tree update, with a bounded buffer and recovery on overflow. Reuse the serialized tree or size decision for the same version and shape. Test a stalled body, changes during each fetch, a path-dependent frame immediately after the notice, and a page with the old stream contract.

Files: `server/index.js`, `src/live/bridge.js`, `tests/bridge-stream.test.js`, `tests/live.test.js`.

### Refresh run details on reconnect

Finding 4. Refresh the authoritative run and roster data once after a reconnect, including when the frame cursor is current. Cover a run ending while the page is away and verify that the room and the run picker agree.

Files: `src/Stage.jsx`, `tests/stage-live-files.test.js`. The Stage change belongs to the orchestrator or senior lane.

### Make an uncertain archive move safe to retry

Finding 6. Keep enough information about the publication to finish cleanup or recognize an unresolved move on retry. Preserve the source if the destination cannot be verified. Test a month moved to a holding directory and a replacement month created before the first move returns.

Files: `server/storage.js`, `tests/storage.test.js`.

### Cancel a deferred removal when the file returns

Finding 7. Clear the deferred removal when an authoritative delta or full tree includes the path. Cover both arrival paths and assert that the file and folder survive the run end.

Files: `src/live/livePlayer.js`, `tests/live.test.js`.

### Bound the first learned-path eviction

Finding 8. Resolve folder membership for the affected parents without counting the entire tree in a live frame. Keep shared and explicitly empty folders. Extend the 40,000-file case to time the first eviction with distinct learned folders and cover removal of a base file in a shared folder.

Files: `src/model/pipeline.js`, `tests/pipeline-index.test.js`.

## Verification

The ten requested test files returned 264 passed and 1 skipped. The skipped test compares shell commands from local recordings and skips when none are present. The same selection has 250 cases at the base by test diff and 265 at the reviewed tip. Only the tip was run. `npm.cmd run build` passed. The failure scenarios above come from tracing the code. No browser session, external endpoint or extra test run was used.
