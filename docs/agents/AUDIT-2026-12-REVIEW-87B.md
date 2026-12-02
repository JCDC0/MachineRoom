# Review 87B of P815, P823 and the P822 merge adjustments

P828, December 3, 2026. Reviewed `1d3338d2`, `d3349e8a` and the two named server changes at `9511d1cc`. Both server edits are already in `19870211`, the commit merged by `a02a8145`. The engine review assumes one live room can stay open for hours, including time in a background tab.

| High | Medium | Low | Total |
| ---: | ---: | ---: | ---: |
| 0 | 1 | 4 | 5 |

| Change | Grade | Result |
| --- | --- | --- |
| P815 | B | Text and tool stdout both recover a single expired run. The synthetic start can replace the selected run or clear its starter. |
| P823 | B+ | The trail buffers, optional Bloom setup and teardown, card caches, terminal side entries and lens sizing have focused coverage. The pending touch array is bounded. Folder holds recorded at run end still accumulate while frames are paused, and a fast tree replacement can keep a stale sound marker. |
| P822 adjustments | Reviewed | `server/index.js:2282` passes the masked string to the path masker. `server/mcp.js:411-416` supports the progress suite's plain mock stdin and still attaches an error listener to real child stdin. |

## Findings

1. **Medium. Completed runs still accumulate folder holds in a background tab.** `src/engine/room.js:1109-1112`, `:1250-1257`, `:1462-1464` and `src/engine/cards.js:1323-1337`, `:1545-1557`. Run end moves each pending touch into `touchLife`, which has one entry per distinct folder and ages only on animation frames. Any number of runs can finish while frames are paused, even though each pending batch is capped at 48. The first frame back scans the accumulated entries. **User reachable.** Leave a live tab in the background while runs finish across distinct folders. `tests/room.test.js:457-487` covers a burst of successful tool ends within one run. It leaves the run-end path untested.

2. **Low. Older stdout can take over a newer run's display.** `src/model/pipeline.js:190-208` and `src/model/state.js:271-275`, `:314-324`, `:329-349`. Expire run A, start run B on the same agent, then deliver text stdout for A. The synthetic start selects A, and B's later tool calls update only B's stored work while the room follows A. **User reachable at the edge.** A replay or live feed must carry overlapping runs on one agent and omit A's upstream end. An in-memory pipeline and live-player probe reproduced the selection change. `tests/live.test.js:476-488` covers only one run.

3. **Low. A reopened run loses its starter.** `src/model/pipeline.js:168-172`, `:190-193` and `src/model/state.js:314-327`. The expiry end leaves the original `startedBy` in state. The synthetic start carries no starter and clears it, so the room can lose the session that launched the lane (`src/model/laneStarter.js:93-100`, `src/engine/agents.js:2013`). **User reachable at the edge.** A replay or live feed needs a lane with a known starter, a local expiry and returning stdout without a fresh running frame. The regular lane source uses a 10-minute quiet timer and sends a running frame before reading resumed stdout (`server/lanes-source.js:24`, `:1173-1179`). The same in-memory probe reproduced loss of the starter.

4. **Low. A removed and re-added path can keep a delete marker.** `src/live/livePlayer.js:23-30`, `:58-78`, `src/engine/room.js:1412-1416`, `:1480-1498` and `src/ui/sound.js:452-460`. If the tree removes and re-adds a path before the room next prunes markers, the path is present again and the stale marker survives. A read of the re-added file makes it known to the room. The next write still sounds like a creation because the stale marker wins. **User reachable.** A generated file can disappear and return under the same path while the tab is in the background. `tests/room.test.js:492-520` gives removal its own frame before adding the path back.

5. **Low. Bridge error tests leave redaction unasserted.** `server/index.js:2280-2282` and `tests/bridge.test.js:1045-1072`. The direct-entry tests assert a busy port error and a plain shutdown error. They would still pass if raw error text were logged. **User reachable if redaction regresses.** A startup or shutdown error can contain sensitive text. The current `.text` access matches the return type at `src/briefs/audit.js:210-220`.

## Proposed briefs

- **Preserve run identity on resume (2, 3).** In `src/model/pipeline.js` and `src/model/state.js`, distinguish a resume from a fresh start. Clear the expiry error for the selected run, retain its original starter, and keep a newer active run selected while accepting work for the reopened run. Extend `tests/live.test.js` with both sequences.
- **Bound folder holds that expire on animation frames (1).** Cap the folder holds in `src/engine/cards.js` and retain the newest holds on overflow. In `tests/room.test.js`, end several runs across distinct folders before delivering another frame and check the holds and model state.
- **Retire delete markers on file replacement (4).** Tie a marker to the file entry it describes, or clear it when the live tree removes that path. Extend `tests/room.test.js` with remove, add, read and write before the next frame.
- **Assert redaction at the direct bridge entry point (5).** Extend the shutdown failure case in `tests/bridge.test.js` with a harmless synthetic redaction fixture and assert that stderr keeps the useful error text with the sensitive part masked.

## Verification

- `npx.cmd vitest run tests/live.test.js tests/bloom.test.js tests/room.test.js tests/cards-virtual.test.js tests/engine-dispose.test.js tests/mcp-progress.test.js` passed all 110 tests. The same suites held 96 cases before the reviewed changes, counted from the diff. The historical revision was not run.
- `npm.cmd run build` passed. PowerShell blocked the unsigned `npx.ps1` shim on the first attempt. The `.cmd` shim ran the suite.
- The GPU checks use Three.js buffer and listener bookkeeping with test renderers. Browser WebGL allocation, actual background-tab behavior and visual checks remain with the orchestrator.

## The orchestrator's corrections

Verified Findings 1 to 5 against `main`:

- Finding 1 (Medium: capping `touchLife` folder holds in `cards.js` when background-tab runs finish across distinct folders) and Findings 2 to 5 (Low: preserving run identity/starter on resume, retiring delete markers on file replacement, asserting bridge error redaction) are accepted and queued for the Review 87 fix pass immediately after Review 87A (`P827`) lands.
