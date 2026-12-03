# Review 93 of the Review 92 fixes

P857, 2026-12-03. Reviewed `1447fc45..87042c64` on main, version 0.1.453. The review found 1 High, 4 Medium and 1 Low finding. The failure scenarios below come from tracing the code. The memory figures come from a local bridge probe with synthetic file lists.

| Brief | Grade | Review 92 result |
| --- | --- | --- |
| P853 (`e7f27333`) | C | Finding 1 is fixed when the old endpoint can be read. A changed origin takes a fresh slot and the old slot survives either outcome of the first endpoint write. An unreadable endpoint file can still lead to the same wrong-origin result. |
| P855 (`723a0fcd`) | A | Finding 3 is fixed. A same-start replay rebuilds active runs, open calls and outside-path details while keeping run counts, outside counts and terminal lines. A higher sequence or a new bridge start still counts. |
| P856 (`2a3c780e`) | B | Finding 4 is fixed for a reconnect burst. Each subscribed group refreshes once and the run picker picks up a run that finished while the stream was away. Orchestrator-only activity now refreshes the entire Family Tree roster. |
| P854 (`c76ea243`) | B- | Finding 2 is fixed for a contiguous resume with retained versions. Frames arrive in sequence with their tree boundaries, and the page advances to the live tree at the end. An expired version triggers reset and replay with the current tree. Finding 5 is fixed for shared builds, with a new memory cost and a legacy reconnect problem. |

## High

1. **Quick setup can still pair a new key with the old origin.** `server/endpoints.js:218`, `server/endpoints.js:580`, `server/endpoints.js:598`, `server/endpoints.js:627`, `server/endpoints.js:635`, `scripts/mr-agent.mjs:1554`. Suppose a saved Custom endpoint named OpenRouter uses the `OpenRouter` slot. A temporary Windows file lock denies reads and replacement of `endpoints.json`. `readEndpoints` returns an empty list, so Quick setup treats OpenRouter as new and writes to its default slot. The endpoint save fails and leaves the old file in place. Once the file is readable again, a run with the old endpoint passes its saved origin check and can send the new key to the old address. The P853 test fails only the endpoint write after a successful read and therefore exercises the fresh-slot branch.

## Medium

2. **Quick setup can report failure after the endpoint has moved.** `server/endpoints.js:393`, `server/endpoints.js:635`, `server/endpoints.js:640`, `server/endpoints.js:641`, `server/index.js:2339`, `src/ui/EndpointsPanel.jsx:378`. The first endpoint save succeeds and activates the fresh slot. Fetching the model list then gives another process time to lock `endpoints.json`. If the second save fails, the bridge returns 500 and the form reports an error. The next run uses the new origin and key anyway. The old key survives in its old slot, while the user sees a failure for a change that is already active.

3. **A legacy page can drop its stream during historical tree replay.** `server/index.js:644`, `server/index.js:1346`, `server/index.js:2293`, `server/index.js:2310`. A page without `treeFetch=1` opens at version 2, and retained history starts at version 1. Version 1 needs an inline full tree over 8 MiB. A large branch change can make the forward delta to version 2 exceed 8 MiB as well. The bridge queues the history frame while the first tree drains. The next oversized write drops the stream and clears that queued frame. A reconnect with the same cursors repeats the sequence. Before P854 the page already at version 2 got no initial tree and could receive the history. The existing legacy test covers a single oversized tree during startup.

4. **Orchestrator-only notices can overload the Family Tree refresh and leave older data on screen.** `server/orchestrator.js:1918`, `src/ui/panels/notices.js:23`, `src/ui/FamilyTree.jsx:736`, `src/ui/FamilyTree.jsx:757`. A turn that produces progress notices more than 100 ms apart now starts five roster reads per batch. Review 92's baseline did one orchestrator read for each of those notices. If the first batch gets the old orchestrator state and then waits on a slow harness read, a second batch can show the new state first. The first batch can then overwrite it. The code applies every completed notice batch, even if a newer one has already finished. The reconnect test emits a single burst with immediate replies.

5. **The bridge keeps several full tree answers after file changes.** `server/index.js:1205`, `server/index.js:1241`, `server/index.js:1250`, `server/index.js:1282`. The bridge can retain four older snapshots beside the latest. Each cached version keeps a path array and, once requested in folder format, both the raw and gzipped payloads. On a large checkout, several late joins or recovery reads can populate the whole cache after a handful of small updates. A version stays in memory until its delta ages out. A quiet checkout can hold that memory indefinitely.

   The probe served 200,000 synthetic paths through the real bridge. It published five versions with one path changed per version and took Node memory readings after forced garbage collection. The latest answer was about 486 kB over gzip. The baseline had only the latest folder answer cached. The older versions were either fetched after publication or cached while each was current, using fresh strings from each simulated full read. The table adds `heapUsed` to `arrayBuffers`. The increase per older version averages across four cached versions.

   | Cache state | Heap used | Array buffers | Increase over baseline | Average per older version |
   | --- | ---: | ---: | ---: | ---: |
   | Latest only | 115.9 MiB | 6.9 MiB | | |
   | Four older versions rebuilt on demand | 122.5 MiB | 33.2 MiB | 32.9 MiB | 8.2 MiB |
   | Four older versions cached as published | 173.9 MiB | 33.2 MiB | 84.3 MiB | 21.1 MiB |

   These are retained memory estimates for the synthetic reader. Real checkout path lengths and the mix of full and partial reads affect the cost.

## Low

6. **A failed endpoint save leaves an unused key slot.** `server/endpoints.js:606`, `server/endpoints.js:627`, `server/endpoints.js:635`, `tests/endpoints.test.js:627`. When a changed-origin setup writes a fresh slot and the first endpoint save fails, the old endpoint stays usable. The new key remains on disk in a slot no endpoint uses. A retry skips that occupied slot and creates another one. Several failures leave several saved copies for the owner to identify and remove.

## Proposed briefs

### Make Quick setup's key and endpoint writes agree

Findings 1, 2 and 6. Distinguish a missing endpoint store from one that cannot be read or parsed before any key write. If the first endpoint save fails, safely remove only the unused slot created for that attempt. Treat model-list persistence as a separate step and report its failure with the saved endpoint. Test unreadable settings, a failure of the first save, and a failure of the model-list save with synthetic keys.

Files: `server/endpoints.js`, `tests/endpoints.test.js`.

### Keep older streams open and limit retained tree answers

Findings 3 and 5. Preserve the latest-only tree handshake for clients that lack historical tree support. Keep exact historical recovery for supporting clients. Share concurrent historical builds and bound the retained answers by bytes. Release reconstructed snapshots when they are only needed to build an answer. Test a legacy reconnect across two oversized changes and measure the retained cache with several requested versions.

Files: `server/index.js`, `src/live/bridge.js`, `tests/bridge-stream.test.js`, `tests/live.test.js`, `docs/agents/architecture/LIVE.md`.

### Limit Family Tree reads to the topics that changed

Finding 4. Coalesce the roster and orchestrator topics so a reconnect still reads each needed endpoint once. Keep an orchestrator-only burst to a single orchestrator read and guard against older results overwriting newer state. Test separated progress notices and responses that complete in reverse order.

Files: `src/ui/FamilyTree.jsx`, `tests/family-tree-ui.test.js`.
