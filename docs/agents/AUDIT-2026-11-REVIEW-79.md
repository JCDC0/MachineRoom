# Review 79

Reviewed `a14b3b74..b66142a4`. Lines refer to `b66142a4`.

## Findings

1. **High, a user can meet it. Hidden lanes reappear.** `server/active-lanes.js:125-131`, `server/lanes-source.js:659-661`, `src/engine/room.js:1376-1380`. Hide a finished lane and reload while SSE history still has its frames. A frame creates its view and an unchanged roster poll leaves it there. Expired lanes also return. Gate frame-driven views on current visibility.

2. **High, a user can meet it. Shell directory changes credit the wrong project.** `server/lanes-source.js:350-366`. From A run `cd ../B && node ../tools/run-lane.mjs codex --project . --task "Read files"`. The parser records A, where a manual run can claim B's starter. Track literal directory changes and skip unknown directories.

3. **Medium, a user can meet it. A refused launch can claim a later run.** `server/lanes-source.js:581-625,683-687`. B tries P2 while the lane is busy. A later starts P2 with explicit A. Matching consumes A, leaving B to claim a manual P2 run within the window. Carry a launch ID or match only successful commands.

4. **Medium, edge case only. A late starter can start a run twice.** `src/model/pipeline.js:63-67,121-139`, `src/model/state.js:291-307`. After 10,001 sequenced logs, the seen set evicts the running key. A late match emits another `run.start`, increments the run count and clears open calls. Keep start state outside the frame cache or use a distinct starter frame.

5. **Medium, a user can meet it. The tree and room disagree on seating.** `server/family.js:119-126,437-460`, `server/opencode-sessions.js:243-265`, `server/index.js:1757-1763`, `src/engine/agents.js:1993-2004`, `src/Stage.jsx:457-473`. Unpinned, the tree uses Main while the room can choose OpenCode as a starter. Restart with a pinned OpenCode starter and its lane still running. The reader skips old messages, losing the session ID. A connected room retains the ID. Seed from verified sessions, replace membership on restart, and share the top rule. `tests/room-roster.test.js:173-184` pins for the tree and unpins for the room.

6. **Medium, a user can meet it. Overflow hits deeper folders.** `src/engine/ring.js:245-275`. Use 14 tops, children `0` to `15` under `top-010`, and a grandchild under `9`. At spacing 1200, `top-012` is 49.1 units from the grandchild against a floor near 649. Place the ring trees first and size the overflow band from all descendants.

7. **Medium, edge case only. A revealed satellite can blink.** `src/engine/room.js:1255-1288,1301-1357,1452-1456`, `src/engine/trace.js:330-335`. A child without a view reveals the browser while another agent's star is in flight. The star then lands and starts the trace at zero. Skip delayed traces at full reveal and prevent stale progress from lowering it.

8. **Low, edge case only. A beam loses an open MCP target.** `src/engine/satellites.js:264-268`, `src/engine/agents.js:2395-2405`. Keep A open while other agents visit 12 servers. Eviction drops A's beam entry. Open and close a second call to A. The first is open, its target is back, and its beam is gone. Keep open entries through eviction and skip absent anchors.

9. **Low, a user can meet it. A hidden tab can finish an old swoop.** `src/ui/sound.js:618-619,852-855,878-886`. Hide the page mid-flight. With animation paused, its held voice can play until its half-second expiry. Stop room sounds on `visibilitychange` when hidden.

10. **Medium, a user can meet it. An edited harness keeps the old parser.** `src/briefs/recording.js:176-192`, `src/model/pipeline.js:97-104,157-166,218-224`, `src/model/state.js:103-113`. Edit a lane file from Codex to OpenCode under the same key. The sprite retitles while the next run's parser and snapshot harness stay Codex. Replace metadata for existing IDs and use the new descriptor for new parsers.

11. **Low, edge case only. Roster normalization clears an omitted model.** `src/live/source.js:67-79`, `src/model/state.js:106-112`. A roster entry without `model` arrives at `addAgents` as `{model: null}`, clearing both stored and reported values. Preserve omission through the live adapter.

12. **Medium, a user can meet it. Codex calls can finish green on a stopped run.** `src/model/pipeline.js:140-150`, `src/model/parsers/codex.js:26-28,78-79,108-147`. Stop a lane before Codex writes a turn outcome. Failure flushes with time alone, ending the open command `ok: true`. Pass the run outcome. An ID-less web failure also creates a second call. Pair ID-less starts and ends across item types.

13. **Medium, a user can meet it. Native replies can disappear or change failover.** `scripts/mr-agent.mjs:1582-1592,1616-1618,1640-1648`, `src/harnesses/machineroom.js:52-79`. A provider request errors after taking a reply out of `heldLines`. The final report omits it. A still-held note mentioning “quota” can make an unrelated error trigger quota failover. Keep replies until request success and report them in a separate result field.

14. **Low, edge case only. Hermes loses the live tool list.** `server/hermes-sessions.js:382-387`, `src/model/parsers/hermes.js:28-57,229-231`. A result lists `node_repl`, then `mcp_node_repl_js` runs. The reader drops the list and the room shows `node`. The parser test supplies the list directly. Forward names from structured results. Boxed `delegate` is fixed.

15. **Low, a user can meet it. Every log repeats its agent descriptor.** `server/lanes-source.js:659-661,907-955`, `server/index.js:1718-1726`, `src/model/pipeline.js:97-114`. A sample Codex descriptor adds 187 bytes per frame, 1.87 MB per 10,000 frames per viewer, plus parsing and allocation. Send it with retained starts and the first log of a log-only resume.

16. **Low, edge case only. Exited worker directories linger.** `tests/helpers/isolate.js:11-12`, `tests/helpers/tempRoot.js:9-30`, `tests/helpers/cleanTemp.js:5-18,31-48`. One-shot tests leave roots until another run starts. In watch mode, exited threads keep directories under the live PID. Remove owned roots at teardown and keep the stale PID sweep for crashes.

## Grades

| Merge | Grade | Result |
| --- | --- | --- |
| P754 `b05ab68d` | A | Review 78 report. |
| P755 `c3c1f635` | B+ | OpenCode session frame fixed. See 9. |
| P758 `a6c193cf` | C+ | Direct children clear. See 6. |
| P756 `923cf513` | B- | Ordinary overlap passes. The fault gap advances only when `play` returns true. See 7, 8. |
| P749b `4bdec498` | C | Filters lane, project and brief. See 2–4. |
| P760 `2c4ec056` | B- | AGY respawn and mounted Stage checks added. See 12–14. |
| P761 `7f1ec119` | A- | Flake report. Load claims were outside this run. |
| P762 `a8bb39c1` | B+ | Worker separation passes. See 16. |
| P757 `783eda4a` | C | First touch and history trim pass. See 1, 5, 15. |
| P759 `b968661e` | B- | Lane suffix and title refresh fixed. See 10, 11. |

Hand commits. B+ `744917be` passes session IDs through. In `tests/stage-family-top.test.js:171-246`, mounted Stage tests use empty ID maps, so they would pass if Stage dropped populated IDs at the room call. B `9fa828d0` guards direct roster entries. A `b66142a4` includes the parser's direct dependency. Parent diffs preserve P755 and P758 through the P756 and P749b merges.

Seven focused files passed, with 142 tests run and 53 filtered out. Node probes checked 2–4, 6, 11–13 and 15. Browser visuals and audio, live CLI streams, bridge restart and the packed runtime remain unverified.
