# Docs audit 9

Baseline: main at `3ee4c056`, compared with `7541b142`. Scope is the files and changed areas in P882. Severity counts: 0 High, 4 Medium, 7 Low. Medium means a reader can make a wrong operational decision or misunderstand a failure. Low means an incomplete contract or maintenance description.

## Findings

1. **Medium: Quick setup describes the wrong slot selection.** `docs/agents/architecture/LIVE.md:24` says the provider slot is used when another endpoint names the old slot. `server/endpoints.js:451` and `server/endpoints.js:494` also treat the search choice as a reference, require the old origin to match, and choose a free name with a numeric suffix when the preferred slot is already occupied. A reader may otherwise expect an existing key to be overwritten or a shared slot to be reused.

2. **Medium: Quick setup's answer and failure contract are incomplete.** `docs/agents/architecture/LIVE.md:24` says `models` is part of the returned endpoint but does not say it is a count, and only describes fetch failure. `server/endpoints.js:310` returns the count, `server/endpoints.js:525` through `server/endpoints.js:553` attempt rollback or bounded cleanup, and `server/endpoints.js:713` through `server/endpoints.js:732` can return 503 during the later model save even though the key and endpoint already took effect. A caller must not assume every failed response means nothing changed. A failed restore can also leave the new endpoint row in place.

3. **Medium: Busy credential saves and search are not documented as an API contract.** `docs/agents/architecture/LIVE.md:24` describes key and Quick setup writes without the shared lock or busy answer. `server/family.js:125`, `server/family.js:132`, and `server/family.js:220` through `server/family.js:252` use `.credential-store.lock` and return 503 on contention or lost ownership. `scripts/mr-agent.mjs:1041` through `scripts/mr-agent.mjs:1069` reads the search choice and key together under that lock, or double-checks them when the runs folder is read-only. `docs/agents/architecture/LIMITS.md:16` describes the wait but does not tell an API caller the status or distinguish a busy lock from a read-only fallback.

4. **Medium: Hermes metadata is not always written.** `docs/agents/architecture/LIVE.md:31` says run-lane writes real Hermes session IDs so session readers can skip lane runs. `scripts/run-lane.mjs:1462` through `scripts/run-lane.mjs:1480` only accepts top-level database sessions in the worktree started since the run, and `scripts/run-lane.mjs:2534` through `scripts/run-lane.mjs:2546` leaves an ambiguous or changed database candidate unrecorded. Printed IDs and usage reports also supply IDs (`scripts/run-lane.mjs:2510`, `scripts/run-lane.mjs:2801`). Without an ID, the stated duplicate suppression is not guaranteed.

5. **Low: Archive claims and unresolved recovery are missing.** `docs/agents/architecture/LIVE.md:23` explains pending markers but not the per-file `.archive-claim-<hash>` or the busy skip. `server/storage.js:971` through `server/storage.js:996` claims each file and `server/storage.js:1177` through `server/storage.js:1204` recovers it before the preview. `server/storage.js:1037` through `server/storage.js:1088` can retain a marker and skip when the source was replaced or publication cannot be located. Readers troubleshooting an archive need these states and the reason to inspect the files.

6. **Low: The reset description omits bare cursors for fetch streams.** `docs/agents/architecture/LIVE.md:46` explicitly explains bare tree versions only for older pages. `server/index.js:2315` treats a bare version as unknown on any reset, including `treeFetch=1`, before the current tree or fetch notice is sent (`server/index.js:2316`). State this for clients implementing the stream.

7. **Low: Reconnect refresh topics are not specified.** `docs/agents/architecture/LIVE.md:18` describes the notice relay but not its reconnect invalidation. `src/live/bridge.js:56` and `src/live/bridge.js:244` through `src/live/bridge.js:248` emit the listed topics once after a later open, including `runs`, `family` and `orchestrator`. This matters to panel authors depending on reconnect refresh.

8. **Low: Family Tree editor save semantics are missing.** `docs/GUIDE.md:123` and `docs/agents/architecture/ROOM.md:44` describe the editor but not concurrent edits or partial saves. `src/ui/FamilyTree.jsx:964` tracks edited fields and updates untouched drafts; `src/ui/FamilyTree.jsx:1340` through `src/ui/FamilyTree.jsx:1406` sends only changed fields, clears each successful write and rejects a model-only save if the harness changed. A retry after a partial failure only resends pending changes.

9. **Low: Pack check's pre-script dependency check is omitted.** `docs/agents/architecture/COMMANDS.md:18` lists its checks without package pre-scripts. `scripts/pack-check.mjs:140` and `scripts/pack-check.mjs:231` through `scripts/pack-check.mjs:235` inspect file references in `pre*` scripts and fail if they are absent from the pack. This is distinct from the Node preflight itself, which `COMMANDS.md:43` already describes.

10. **Low: Codex network opt-in is described without its scope.** `docs/agents/ORCHESTRATOR.md:174` presents `cli.network: true` as the fleet setting but does not explain that it acts only in workspace-write mode. `src/harnesses/codex.js:107` through `src/harnesses/codex.js:115` adds the network config only in that mode, and `server/agents-config.js:403` removes the field when making a lane. The option is not inherited by newly made lanes.

11. **Low: The guide puts a base URL field in Quick setup.** `docs/GUIDE.md:170` says the quick form takes a base URL. `src/ui/EndpointsPanel.jsx:494` through `src/ui/EndpointsPanel.jsx:528` offers a provider and key; the separate custom form has the URL field at `src/ui/EndpointsPanel.jsx:655`. A reader cannot enter a custom address in the quick form.

## Proposed fix briefs

- **`docs/agents/architecture/LIVE.md`:** Correct Quick setup slot and return shapes, add failure and contention semantics, describe archive claims and unresolved markers, clarify reset behavior for fetch streams, list reconnect invalidations, and qualify Hermes attribution and duplicate suppression. Files: `docs/agents/architecture/LIVE.md`.
- **`docs/agents/architecture/ROOM.md`, `docs/GUIDE.md`:** Describe edited-field saves, partial retry and concurrent harness refusal in the Family Tree editor, and correct the Quick setup fields in the guide. Files: `docs/agents/architecture/ROOM.md`, `docs/GUIDE.md`.
- **`docs/agents/architecture/COMMANDS.md`:** Add the pack check's pre-script file check. Files: `docs/agents/architecture/COMMANDS.md`.
- **`docs/agents/ORCHESTRATOR.md`:** State the Codex network option's mode and new-lane scope in This machine. Files: `docs/agents/ORCHESTRATOR.md`.

