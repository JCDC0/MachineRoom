# Review 92 of the Review 91 fixes

P852, 2026-12-03. Reviewed `68ec9b74..c2c1d998` on main, version 0.1.448. The review found 1 High, 3 Medium and 1 Low finding. The failure scenarios come from tracing the code. The load cases use one local bridge, several live tabs and a large checkout.

| Brief | Grade | Result |
| --- | --- | --- |
| P848 (`503400c3`) | B- | Review 91 Finding 1 is fixed for saved search choices, including a slot with no key, the default candidate, numbered candidates and named replacement. Finding 2's stored-origin mismatch is refused before key lookup. A matching origin works, and legacy records use the current origin as before. A partial Quick setup save can still put a new key under the old origin. |
| P849 (`4db9eb15`) | B- | Review 91 Finding 3 is fixed for frames held on the same connection. Recovery asks for the notice's version and resets if it has expired. Finding 4's abort loop is fixed. The read continues during an overflow, large inline events can be held by version, and the reopen delay survives another overflow. A resume can still apply the latest tree before earlier missed frames. Findings 6 and 7 are fixed for the reported cases. The tree budget subtracts queued bytes and history, and notice-only clients keep the size and notice for oversized trees. |
| P850 (`e2ad7e38`) | A | Review 91 Finding 8 is fixed. The folder count runs when the path index is built, including first use before warmup. Removal still walks only the parent chain after warmup. Top-level folders count toward the root, and duplicate paths count once. |
| P851 (`0f4a25f5`) | A | The state half of Review 91 Finding 5 works as scoped. Replayed reads and writes hold their file counts while rebuilding the run, calls and write targets. A replayed write can still establish that a file exists. |
| Orchestrator (`88f1c7dd`) | B- | The other half of Review 91 Finding 5 protects file counts, recording, the failure tray and the live log on reset within the same bridge start. A different start accepts a fresh sequence. Agent totals and terminal lines still repeat. Review 90 Finding 4 is fixed for the dock and run picker. The `liveRuns` reconnect notice reaches the batched Stage refresh, and some other panels issue several copies of their reads. |

## High

1. **A failed Quick setup save can leave a new key paired with an old origin.** `server/endpoints.js:586`, `server/endpoints.js:624`, `server/endpoints.js:632`, `server/endpoints.js:237`, `server/family.js:106`, `scripts/mr-agent.mjs:1554`, `scripts/mr-agent.mjs:1560`. A Custom endpoint named OpenRouter has a private slot and an approved address. Quick setup for OpenRouter reuses that slot. Its key write can succeed while replacing `endpoints.json` fails, for example if Windows blocks the rename while the old file is open. The old endpoint and its approval remain, with the new provider key in the slot. A later run passes the origin check and sends that key to the old Custom address. The two writes predate P848. The new origin check validates the saved address but cannot detect this mixed state.

## Medium

2. **Resume can put a later tree ahead of a missed frame.** `src/live/bridge.js:229`, `src/live/bridge.js:237`, `src/live/bridge.js:261`, `server/index.js:2263`, `server/index.js:2301`, `src/model/pipeline.js:209`. Version 11 has `a/math.js`. While that tree is loading, the hold fills and the next frame, a Hermes read of `math.js`, closes the stream without being applied. Version 12 moves the file to `b/math.js` while the connection is closed. After applying its hold for version 11, the page resumes from the last applied frame. The bridge sends version 12 before the missed read, so the read counts against `b/math.js`. The same ordering occurs if the initial tree arrives as a fetch notice. The overflow test resumes with a frame alone and does not cover a tree change while paused.

3. **Reset repeats the agent's run count, outside-path count and terminal lines.** `src/Stage.jsx:457`, `src/Stage.jsx:1323`, `src/Stage.jsx:1325`, `src/model/state.js:68`, `src/model/state.js:132`, `src/model/state.js:319`, `src/model/state.js:363`, `src/engine/terminals.js:263`. Start a run, read a file outside the project, and reconnect after a history gap that retains the start and read. The reset keeps the existing totals and terminal lines. Stage marks the replayed activities and the model applies them again. The run count and outside-path count rise, and the terminal appends the same lines, which can push older lines out. The file count and the Stage live log stay correct. This part of the reset path predates the replay marker and remains reachable.

4. **One reopen makes the family panels repeat their reads.** `src/live/bridge.js:246`, `src/control/client.js:98`, `src/ui/FamilyTree.jsx:739`, `src/ui/FamilyTree.jsx:769`, `src/ui/FamilyTree.jsx:828`, `src/ui/FamilyTree.jsx:848`, `src/ui/FamilyTeam.jsx:125`, `src/ui/HarnessesSettings.jsx:131`. An open Family Tree tab receives `agents`, `family` and `harnesses` together, which start three copies of the five-request roster refresh. It also receives `agents`, `liveRuns` and `runs`, which start three copies of its session read. Harnesses Settings and Family Team also react more than once when mounted. Each tree recovery pause that reopens the stream repeats the burst. The dock uses `subscribeToNotices` and batches its refresh. The reconnect test checks the emitted topic list and does not count the receiving panels' calls.

## Low

5. **Tabs recovering the same older tree each rebuild and compress it.** `server/index.js:1233`, `server/index.js:1269`, `server/index.js:1275`, `server/index.js:2204`, `server/index.js:2237`. Several tabs receive one large tree notice, then the bridge publishes a small file change before their requests arrive. Each request now copies the current file set, reverses the changes, sorts, packs and compresses the same older version. Latest-version requests share their build and cache, while these older requests repeat the work on the same bridge. The review did not measure the cost.

## Proposed briefs

### Keep the old origin's slot until Quick setup has saved its replacement

Finding 1. Allocate a fresh slot when Quick setup changes the origin. Reserve the old slot until the endpoint points to the new one, and preserve the saved endpoint and old key if the endpoint save fails. Test a failed endpoint save after the key write with synthetic keys, then verify which value the old endpoint can still read.

Files: `server/endpoints.js`, `tests/endpoints.test.js`.

### Resume with the tree in effect at each missed frame

Findings 2 and 5. Carry the tree boundary with retained frame history and replay tree changes at those boundaries during a contiguous resume. Define the fallback if a boundary has expired. Share in-flight builds of a retained tree version and bound the versions kept for recovery. Test a real bridge resume after a hold fills, with a basename frame followed by a move. Also test two tabs requesting the same retained tree while a newer version is live.

Files: `server/index.js`, `src/live/bridge.js`, `tests/bridge-stream.test.js`, `tests/live.test.js`, `docs/agents/architecture/LIVE.md`.

### Keep cumulative agent state stable on replay

Finding 3. Use the replay flag to keep run totals, outside-path totals and terminal history stable while rebuilding live run state. Test reset and replay of a run start and an outside read. Keep new activity behavior covered in the same test.

Files: `src/model/state.js`, `tests/state-runs.test.js`, `tests/stage-live-files.test.js`.

### Batch family and harness reads after reopen

Finding 4. Use the existing notice batcher for each group of panel reads. Have the Family Tree's roster batch cover `orchestrator` too, since the roster refresh already reads it. Check that one reconnect refreshes each group once and that the run picker still picks up a run that ended while the stream was away.

Files: `src/ui/FamilyTree.jsx`, `src/ui/FamilyTeam.jsx`, `src/ui/HarnessesSettings.jsx`, `tests/one-stream.test.js`.
