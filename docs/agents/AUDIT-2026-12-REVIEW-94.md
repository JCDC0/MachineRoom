# Review 94 of the Review 93 fixes

P861, 2026-12-03. Reviewed `976b3f05..fd97fbd9` on main, version 0.1.457. This review found 1 High, 7 Medium and 1 Low finding. The failure scenarios come from tracing the code.

| Brief | Grade | Review 93 result |
| --- | --- | --- |
| P858 (`8a36b894`) | C | Finding 1 is fixed for an unreadable or invalid endpoint store. A failed search settings read still bypasses the shared-slot check. Finding 2 is fixed when the model-list write throws. A failed read before that write still reports failure for the setup. Finding 6 is fixed when rollback can read the stores and no other bridge writes during the check. |
| P859 (`037fe809`) | B | Finding 3 is fixed for the tested legacy resume with a tree cursor. A resume without that cursor can miss the latest tree. Finding 5 is fixed for completed folder answers. Requests for a version share one build, and older completed answers share a 16 MiB buffer budget. |
| P860 (`8c312549`) | B- | Finding 4 is fixed for read volume and out-of-order successful results of the same kind. Progress-only batches do one read, and a roster batch reads each source once. The rows still use settings and status from the last roster answer, and the error guard uses one sequence for every source. |

Both `treeAt` callers run behind the same route check, which rejects versions outside the retained range. Tree reconstruction runs before the folder build first waits for gzip. Modern streams still replay in sequence with their tree boundaries and reset on an expired version. Eviction keeps the promise and buffers available to requests that already hold them. The 16 MiB check counts completed older cache entries. Pending compression and active responses can hold additional buffers.

## High

1. **Quick setup can overwrite a slot used by web search.** `server/endpoints.js:565`, `server/endpoints.js:598`, `server/endpoints.js:608`, `server/search.js:54`, `scripts/mr-agent.mjs:1055`. An owner uses a slot for web search and starts Quick setup while Windows temporarily denies a read of `search.json`. The search reader returns an empty choice. Quick setup may then reuse and overwrite the slot, even with a valid endpoint store. Once search settings are readable again, the next search can send the Direct API key to the search provider. The named key replacement flow has the same gap.

## Medium

2. **A failed first endpoint save can lose an existing key.** `server/endpoints.js:601`, `server/endpoints.js:644`, `server/endpoints.js:654`, `server/endpoints.js:656`. An owner repeats Quick setup for a preset with a private slot and the same origin. The new key replaces the existing value before the endpoint file is written. If that write fails, the request returns an error and the old endpoint points to the replacement key. The rollback handles only a new slot. The old key is gone even if the replacement was mistyped.

3. **Rollback can delete a slot another bridge just adopted.** `server/index.js:955`, `server/lanes-source.js:97`, `server/endpoints.js:482`, `server/endpoints.js:502`, `server/endpoints.js:658`, `server/endpoints.js:666`, `server/endpoints.js:669`. Two bridges can share the default runs folder. After one bridge fails its first endpoint save, its rollback checks the endpoint and search files for references to the new slot. If the other bridge saves an endpoint that uses the slot after those checks and before the key file is replaced, rollback removes the key from under the saved endpoint. The file rename is atomic. The reference check and the rename can run on either side of another process's save.

4. **A failed read during model refresh can still report setup failure.** `server/endpoints.js:218`, `server/endpoints.js:385`, `server/endpoints.js:679`, `server/endpoints.js:683`, `server/endpoints.js:688`. Quick setup saves the endpoint, then waits for its model list. If a temporary lock denies the subsequent read of `endpoints.json`, the reader returns an empty list. `saveFetched` returns `null`, so Quick setup reports that the endpoint was deleted or changed. The endpoint and key are active, and the owner gets a 409 instead of the saved endpoint with a model-list warning. The regression test covers a throw from the write.

5. **An older saved row can block Quick setup for the rest of the store.** `server/endpoints.js:96`, `server/endpoints.js:228`, `server/endpoints.js:232`, `server/endpoints.js:536`. Before `fef7234f`, the endpoint form could save a named preset with another valid base URL. A store from then can hold that row beside a current, valid preset. The ordinary reader skips the old row and lists the valid one. Quick setup could previously update the valid preset. It now returns 500 for the whole list. The old row's slot still needs protection during any repair.

6. **A legacy resume without `since` can leave the page without a tree.** `server/index.js:2299`, `server/index.js:2316`, `server/index.js:2328`, `server/index.js:2333`. A legacy stream opens before loading a tree, gets a frame and disconnects. The bridge primes the tree while the page is away. The page resumes with `Last-Event-ID` but no `since`. The bridge replays frames and attaches the stream without sending the current tree. The page waits for a file change on a quiet checkout. A reset after a bridge restart has the same gap. The previous route sent a tree on reset even without `since`.

7. **An orchestrator row can keep old status and settings.** `server/family.js:253`, `server/family.js:273`, `server/orchestrator.js:2619`, `src/ui/FamilyTree.jsx:748`, `src/ui/FamilyTree.jsx:1174`, `src/ui/FamilyTree.jsx:2693`, `src/ui/family.js:293`. Open the Family Tree during a turn so its roster records the orchestrator as working. When the turn ends, the progress notice refreshes the orchestrator list. The row still says working because the status helper gives the old roster flag priority over the new waiting state. Likewise, changing the model from Orchestrator Chat sends only an orchestrator notice. The row and its edit form still read the model from the last roster. Both stay stale until a roster notice or a full refresh.

8. **A successful progress read can hide a failed roster read.** `src/ui/FamilyTree.jsx:751`, `src/ui/FamilyTree.jsx:762`, `src/ui/FamilyTree.jsx:774`, `src/ui/FamilyTree.jsx:2875`. The agents list fails to load, so the panel shows an error. The next orchestrator-only notice succeeds and clears that error even though it never retries the agents list. If the orchestrator response arrives before the initial agents-list failure, the shared error sequence suppresses the error from the start. The panel can sit on “Loading agents...” until another roster refresh.

## Low

9. **An unreadable store can still leave a new key slot behind.** `server/endpoints.js:645`, `server/endpoints.js:654`, `server/endpoints.js:658`, `server/endpoints.js:671`. If a Windows lock starts after the key write and blocks both the endpoint replacement and the rollback read, cleanup stops to avoid deleting a slot that might be in use. No later cleanup is scheduled. When the old endpoint used a different origin and slot, another failed attempt can leave another unused copy.

## Proposed briefs

### Keep Quick setup credentials safe through both saves

Findings 1 to 5 and 9. Check shared search use with a strict read before writing any key. Preserve an existing key on a failed setup and coordinate slot ownership with endpoint, search and key writes across bridges that share a runs folder. Retry deferred cleanup only while the slot still belongs to the failed attempt and has no references. Distinguish a model-list save failure from a deleted or changed endpoint. Recognize pre-preset-address rows and keep their slot references intact during repair. Cover the failure paths with synthetic keys and test two writers against one runs folder.

Files: `server/endpoints.js`, `server/family.js`, `server/search.js`, `tests/endpoints.test.js`, `tests/endpoints-quick-race.test.js`.

### Send the current tree on legacy resume without a tree cursor

Finding 6. Preserve the legacy order of missed frames followed by one latest tree. Send the tree when a legacy page resumes or resets without `since`. Test both a same-bridge resume and a reset from a previous bridge start with the tree already primed. Clarify legacy reset order in the live guide.

Files: `server/index.js`, `tests/bridge-stream.test.js`, `docs/agents/architecture/LIVE.md`.

### Keep Family Tree rows and read errors current

Findings 7 and 8. Use the latest orchestrator result for live status and settings shown in rows and editors. Preserve a read failure until a newer read of that source succeeds. Keep a progress-only batch to one request. Test the end of a turn, a settings change from outside the panel, and roster failures on both sides of a successful progress response.

Files: `src/ui/FamilyTree.jsx`, `src/ui/family.js`, `tests/family-tree-ui.test.js`.
