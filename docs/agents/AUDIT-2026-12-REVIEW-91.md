# Review 91 of the Review 90 fixes

P847, 2026-12-03. Reviewed `a78cf42c..5fd1f275` on main. The review found 2 High, 4 Medium and 2 Low findings. The load cases use one local bridge, several live tabs and a tree large enough to cross the stream limits.

| Brief | Grade | Review 90 result |
| --- | --- | --- |
| P844 (`11e4e354`) | B | Findings 1 and 7 are fixed as reported. Quick setup checks the final slot against the other Direct API endpoints, and a numbered slot skips existing keys and endpoint reservations. A returning file cancels its pending removal on both tree paths. Shared slots outside Direct API still need protection. The editor approval came from P840 and is unchanged in this range. |
| P846 (`e37dbb5c`, `0c7cfd3b`) | A- | Finding 8 is fixed. Once warmed, file removal and learned-path eviction walk the file's parent chain. Shared folders and snapshot leaf directories that started empty keep their entries. Top-level folders count toward the root. The new count adds work during room setup and full tree replacement. |
| P845b (`a3baf16e`) | C | Finding 2's stalled recovery body has a deadline and backoff on a healthy stream. A snapshot followed by newer deltas can now converge. Finding 3 is fixed when the snapshot covers the gap at the notice, with an ordering error when the snapshot is ahead. Finding 5 is fixed on a draining stream for pages without the flag. Finding 9 is fixed per version and full shape or delta cursor. Recovery still has overload cases. |

The tree cache clears on every published file version. Full entries use the requested shape and deltas use the source version as the key. Both shapes use the same delta format. An out-of-range cursor or a cursor from another bridge start uses the full entry. The HTTP route reads the published tree after awaiting a refresh and stamps the packed body before compression. The review found no version or cursor mix-up in those paths.

## High

1. **Quick setup can replace a slot used by Web search.** `server/endpoints.js:588`, `server/endpoints.js:595`, `server/endpoints.js:607`, `server/endpoints.js:622`, `server/search.js:96`, `scripts/mr-agent.mjs:1055`, `server/search.js:508`. A Custom endpoint can use a saved Tavily slot and have the same name as the OpenRouter Quick setup entry. If that is the only Direct API endpoint using the slot, Quick setup reuses it for the new OpenRouter key. The next Tavily search reads the new value and sends it to Tavily. The check only covers Direct API endpoints, and the numbered-slot branch can also claim a name reserved by a search choice whose key is currently absent. The existing-slot gap predates P844 and the numbered-slot case is new.

2. **Direct API runs bypass the stored origin check.** `scripts/mr-agent.mjs:396`, `scripts/mr-agent.mjs:1171`, `scripts/mr-agent.mjs:1191`, `scripts/mr-agent.mjs:1538`, `server/endpoints.js:670`. A saved endpoint with a changed address and an approval for its previous origin is refused by model refresh. Starting a Direct API run with the same record reads the raw address, reads the slot and sends the credential to the changed origin. This gap predates the range. The editor and model refresh enforce the stored approval in their normal paths.

## Medium

3. **A recovery snapshot can put a later file move ahead of a held frame.** `server/index.js:2125`, `src/live/bridge.js:157`, `src/live/bridge.js:170`, `src/live/bridge.js:176`, `src/live/bridge.js:87`, `src/Stage.jsx:1304`. A large change moves the sole `math.js` to `a/math.js` and emits `tree-fetch` for version 11. Hermes reports a basename read before version 12 moves the file to `b/math.js`. If HTTP captures version 12, the client installs it before delivering the held read and skips the held version 12 delta as already applied. The frame order is preserved, but the read is recorded against `b/math.js`. The new basename test supplies a snapshot at the notice version.

4. **Reset can refill the hold before the page can use its tree.** `src/live/bridge.js:126`, `src/live/bridge.js:192`, `src/live/bridge.js:198`, `src/live/bridge.js:216`, `server/index.js:87`, `server/index.js:2206`. On a checkout whose full tree requires HTTP recovery, a reset sends a fresh notice and then up to 4 MiB of retained frame data. If the replay is near that cap and more live output arrives before the tree body completes, the hold overflows again and aborts that read. Every successful SSE open resets the retry delay, so this can repeat every second during a busy run. A single ordinary tree event between 4 and 8 MiB can also exhaust an existing hold by itself. The overflow test sends a reset and one frame without the real reset stream's tree notice and history.

5. **Overflow replay counts activity that the page already applied.** `src/live/bridge.js:192`, `src/live/bridge.js:223`, `server/index.js:2204`, `src/Stage.jsx:457`, `src/Stage.jsx:476`, `src/Stage.jsx:1304`, `src/model/pipeline.js:265`, `src/model/state.js:201`, `src/model/sessionRecorder.js:102`. Read a file before an oversized tree notice while that read's frames are still in server history. Overflow forces replay from the start of retained history. Reset clears the parser's seen set and agent run state. The existing file counts and recorder entries survive, so replay can count the read again and append the same frame to the recording. The pre-existing reset path has the same behavior, and overflow makes it reachable on a healthy connection.

6. **A tree that fits by itself can repeatedly lose to the reconnect queue cap.** `server/index.js:567`, `server/index.js:614`, `server/index.js:1267`, `server/index.js:2206`, `src/live/bridge.js:208`. An opting-in client reconnects with a stale tree cursor and missing frames. A 7 MiB tree goes over SSE first, followed in the same handler by 2 MiB of history. If those bytes are still queued on the socket, the writer drops the response. On a slow link where the tree cannot drain within the two-second drop deadline, the browser never receives the complete tree event or reaches a frame ID. It can reconnect with the same cursors and repeat. The size decision only checks the tree's own bytes.

## Low

7. **Opt-in recovery keeps oversized SSE payloads in memory.** `server/index.js:1173`, `server/index.js:1243`, `server/index.js:1266`. On a large checkout with only opt-in clients, one stale tab can cache a full encoding over 8 MiB, and tabs at different recent cursors can cache several overlapping large delta encodings. Those clients receive only the short notice. The bridge still holds the buffers until the next file version, alongside the HTTP tree cache. The bounded number of cache entries limits growth by client count.

8. **The folder count adds a full pass before idle warmup.** `src/model/pipeline.js:40`, `src/model/pipeline.js:59`, `src/model/pipeline.js:334`, `src/Stage.jsx:1289`, `src/Stage.jsx:1333`. Opening a 200,000-file room now builds a temporary file set and counts all files synchronously in the Stage effect before idle warmup. A full tree replacement repeats that work while processing the update. The 40,000-file removal tests start timing after warmup. The impact on the first visible frame has no measurement in this review.

## Proposed briefs

### Reserve key slots across Direct API and search

Finding 1. Include the saved search slot when choosing or reusing a Quick setup slot, including numbered candidates. Use the same check for named replacement. Cover a shared slot and an empty reserved slot with synthetic keys.

Files: `server/endpoints.js`, `tests/endpoints.test.js`.

### Check endpoint origin before Direct API sends a key

Finding 2. Apply the saved endpoint approval rule to the Direct API runner before reading or sending a slot value. Keep the existing compatibility rule for records without a stored origin. Test a matching origin and a mismatched origin with a local stub.

Files: `scripts/mr-agent.mjs`, `tests/mr-agent.test.js`.

### Give tree recovery an ordered snapshot and a bounded restart

Findings 3, 4, 6 and 7. Pair the snapshot with the stream boundary so a frame uses the tree in effect at its position. Define what happens when that snapshot expires. Leave room for replay in the stream writer and arrange overflow recovery so replay cannot abort the only in-progress tree read. Keep a size decision for oversized opt-in events and build legacy bytes only when requested. Test a fetched snapshot ahead of an intervening basename frame, reset under live output near the hold cap, and a slow reconnect with a large inline tree plus history.

Files: `server/index.js`, `src/live/bridge.js`, `tests/bridge-stream.test.js`, `tests/live.test.js`.

### Make stream reset safe to replay in the room

Finding 5. Rebuild transient run state from replay while keeping cumulative activity and recording entries idempotent for the same frame IDs. Test an already applied read followed by reset and replay. The Stage file belongs to the orchestrator or senior lane.

Files: `src/Stage.jsx`, `tests/stage-live-files.test.js`.

### Count folder children with path index warmup

Finding 8. Build the counts alongside the path index, keeping parent-only updates after warmup. Measure cold room setup and full replacement as well as the existing timed operations.

Files: `src/model/pipeline.js`, `tests/pipeline-index.test.js`.

## Verification

The ten specified test files passed with 292 passed and 1 skipped. The skip compares recorded shell commands when local recordings are available. The same selection contains 281 cases at the base by test diff and 293 at the reviewed tip. Only the tip was run. `npm.cmd run build` passed. The failure scenarios come from tracing the code. Browser rendering, real provider calls, sustained stream load and test runs with individual fixes undone were outside the verification performed here. The 15-second deadline covers SSE recovery. Initial discovery still uses its original HTTP path at `src/live/bridge.js:25`.
