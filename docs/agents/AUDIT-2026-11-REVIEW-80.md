# Review 80

Reviewed `b66142a4..af8bd1eb` on main. Lines refer to `af8bd1eb`. Fix 1 to 4 before relying on launch attribution, seating or the new labels.

## Findings

1. **High, a user can meet it. A refused launch claims the next manual run.** `server/lanes-source.js:623-667`. While Codex P7 is busy, Hermes tries the same project and brief. Its command is newer than the busy run's start, so it stays pending. Finish the busy run and start P7 manually within 60 seconds. Hermes gets credit. Match an attempt ID written by the runner after it takes the lock. The test at `tests/lanes-source.test.js:1535` always supplies an intervening explicit starter.

2. **Medium, a user can meet it. A failed directory change credits the wrong project.** `server/lanes-source.js:368-394`. In PowerShell, `cd missing; npm run run-lane -- codex P7` can launch in the original project after `cd` errors. The matcher credits `missing`. Keep shell operators in the parse and require a successful directory change before inferring the launch directory. A runner receipt would settle both this and 1.

3. **Medium, a user can meet it. The tree and room still choose different tops.** `server/family.js:438-451`, `src/engine/agents.js:1998-2008`. Leave Main idle and delegate inside an OpenCode session without starting a room lane. The room promotes OpenCode and the tree keeps Main. A recently finished lane hidden by the owner can also promote its starter from retained room state, while the tree filters it out. Share the candidate inputs as well as the chooser, and use visible lanes on both sides.

4. **Medium, a user can meet it. Labels can overlap and swap heights during motion.** `src/engine/agents.js:2415-2451`, `src/engine/room.js:1629,1652-1664`. Two identical 50 px blocks need 58 px of lift. The first 16 ms frame applies about 9 px. When the camera crosses the two agents' equal-distance line, the lift target swaps sides and can cross again with sway. The room also computes with the camera from before `rig.update`. Project after the rig moves, keep the order stable near ties and snap the minimum lift needed for clearance. Let excess lift ease down. The test at `tests/room-roster.test.js:122` uses a fixed camera and a one-second step.

5. **Medium, a user can meet it. History can start with a log whose descriptor is gone.** `server/index.js:574-599,1733-1740,2009-2036`, `src/model/pipeline.js:97-105`. Finish a previously unseen lane after 500 log frames and join after the starts trim. A page whose roster read preceded the run drops the retained logs before its next roster fetch. Keep or inject one descriptor before the first retained frame of each run, including finished runs.

6. **Low, edge case only. A stale poll can remove a lane the bridge now lists.** `src/Stage.jsx:1101-1116`, `src/engine/room.js:1889-1895`. Take the roster snapshot just before a lane starts, then deliver the frame before that roster response or the next agents notice. `keepRoster` drops the frame-made view even though the live roster now lists it. Compare the roster and frame revisions before removing a view.

7. **Medium, a user can meet it. A verified late starter can vanish from history.** `server/lanes-source.js:653-677,1093-1105`, `src/model/state.js:310-312`. Verify an Antigravity launch after the lane went quiet. The source puts the starter on the parked run in memory and emits nothing unless the log grows again. Emit a starter for the matching recent run too, let state apply it to that ended run and keep it beside the run's retained history. Store verified attribution so a bridge restart preserves it.

8. **Low, edge case only. A delayed OpenCode prime misses restart membership.** `server/index.js:1789-1809,2098-2100`, `server/opencode-sessions.js:244-269,515`. Start the bridge while the reader cannot open its database. It primes successfully on a later tick, skips old messages and publishes no IDs to the bridge's one-time seed. A running lane with a verified old starter seats under Main. Expose current reader membership after prime and refresh it after a scan.

9. **Medium, a user can meet it. Reopening the bridge can parse a run with the wrong harness.** `server/lanes-source.js:574-587,721-723`, `scripts/run-lane.mjs:2362-2367`. Finish a Codex run, edit its lane file to OpenCode and restart while the old log is fresh. The configured-lane branch ignores the harness in the run metadata and opens an OpenCode parser for Codex output. Keep the current roster descriptor and choose a separate run parser from the log metadata.

10. **Low, edge case only. A roster omission changes the model on screen.** `src/engine/room.js:259-267`, `src/engine/agents.js:507-509`. With `configured` in state and `reported` shown from the harness, omit `model` in a roster update. State keeps both, but the title falls back to `configured`. Keep the previous roster model for omissions and preserve an explicit clear.

11. **Low, edge case only. The thirteenth MCP target can be disposed as it opens.** `src/engine/room.js:948-965`, `src/engine/satellites.js:266-311`. Keep 12 calls open and open a thirteenth server with an id-less activity. `useMcp` returns its new node after trimming it, so the anchor and beam vanish. Track a stable call ID through start and end, or retain an untracked target through its reveal before trimming it.

12. **Medium, edge case only. An id-less Codex failure can close the wrong call.** `src/model/parsers/codex.js:24-39,118-126`. Start MCP calls at Alpha and then Beta. End Beta first. The type-only queue closes Alpha and leaves Beta open. Preserve the previous server and tool matching for MCP when the completion carries them, with type order as a fallback.

13. **Low, edge case only. A structured Hermes tool list can still lose its server.** `server/hermes-sessions.js:64-73,102-109`. A result such as `{"tools":[{"name":"mcp__node_repl__js"}]}` has the server in the tool name. The object branch skips it, so the next `mcp_node_repl_js` can still display `node`. Read prefixed names from tool objects as well as strings.

14. **Medium, a user can meet it. Permanent Git errors retry on every scan.** `server/lanes-source.js:182-196,594-603,768-772,823-829`. Leave a log in the shared runs folder for a deleted worktree. Checking that path now returns the same retry result as a timeout. Many such logs cause repeated synchronous Git calls and can stall a different project's bridge. Distinguish a timeout from a permanent miss and back off retries per path.

15. **Medium, a user can meet it. Stop can stall the bridge past its settle window.** `server/runs.js:861-865,1917-1924`, `server/processTree.js:91-107`. On a loaded Windows host a synchronous process query may take 20 seconds, including the first query before the five-second deadline starts. A later query can also run past the deadline. Budget the whole poll, use an asynchronous query and bound each attempt by the time left.

16. **Low, edge case only. The JSONL helper can hide a broken record.** `tests/helpers/bridge.js:87-95`, `tests/orchestrator.test.js:3313`. A completed malformed line in `runs.jsonl` satisfies a test expecting zero records. Skip only an unfinished tail and fail on malformed complete lines.

17. **Low, edge case only. Watch workers keep temp folders until Vitest exits.** `tests/helpers/cleanTemp.js:47-62`, `tests/temp-root.test.js:95-109`. Rerun files in watch mode and ended workers' folders accumulate under the live PID. The test calls the callback directly, so it stays green if `vite.config.js:42` stops registering it. Clean on worker exit and add a real one-shot invocation check. Separate CLI runs use separate PIDs.

18. **Low, edge case only. The label stack lifts for invisible text and scales poorly.** `src/engine/agents.js:2155-2166,2415-2450`, `src/engine/labelStack.js:6-17`. A zero-opacity drawing agent still pushes nearby text up. Filter invisible labels. All-overlap placement rescans the placed list once per collision in the worst case, cubic in visible agents. The helper alone took 0.001, 0.025 and 1.487 ms median at 4, 32 and 128 blocks. Scan ordered occupied intervals once per block and reuse projection buffers.

## Grades

| Merge | Grade | Result |
| --- | --- | --- |
| P763 `4f6bbdb5` | B | Better waits. See 16. |
| P764 `31d5a76d` | C | Retries and settle work on the happy path. See 14 and 15. |
| P765 `035edde2` | A | Review 79 records the original failures. |
| P769a `8d720e79` | A | Radial gap covers all placed ring descendants. |
| P771 `66c4307c` | B | Stop flush and pending native reply tests pass. See 12 and 13. |
| P766 `df5c42b9` | C+ | Replayed hidden starts stay out. See 5 and 6. |
| P767 `0ecaeb86` | C | Literal success path works. See 1 and 2. |
| P770 `32c72f60` | B- | New-run parser test passes. See 9 and 10. |
| P768 `0a727a9c` | C+ | Verified OpenCode restart case passes. See 3 and 8. |
| P772b `5ee49745` | B | One-shot teardown wired. See 17. |
| P769b `22df092e` | B | Reveal is monotone. Active stars and whirs refresh sound when frames resume. See 11. |
| P774 `fab05d83` | B | Six undos caught. Fifteen merges remain outside that audit. |
| P767b `c58eb75a` | B | Active late starter stays in history without a second start. See 7. |
| P775 `af8bd1eb` | C+ | Static geometry passes. See 4 and 18. |

Hand commits. B `3e205e1d` wires every accepted poll. See 6. A `b41555fd` sets the port where `createBridge` reads it. A `982f2517` checks the recorded harness. A `ac2b33c8` reads the late starter frame. `1cc95ddf` is P771's implementation. Combined parent diffs show shared resolutions in docs. The implementation fixes from both parents remain in the reviewed tip.

Thirteen single files passed, 336 tests. Node probes reproduced 2, 5, 10, 11 and 12. Concurrent load, browser visuals and audio, and live CLI streams remain unverified.

## The orchestrator's corrections

Read back against `main` at `55e1de11` on 2026-12-01. The report was written on 2026-11-29 by P776 on `codex3`, which stopped at the Codex usage limit, and was found uncommitted in `.worktrees/codex3`.

Superseded by P775b (`2f946e11` reverted P775, `d2435aa4` is P775b):

- Findings 4 and 18 read `src/engine/labelStack.js`, which is gone. `src/engine/labelFade.js` fades overlapping labels and keeps last frame's winner unless distances differ by 5 percent. Watch for flicker in the by-eye check of P775b.

Confirmed in the code (1 High, 8 Medium to brief next):

- 1 (High, `server/lanes-source.js:623-667`): `rememberLaneCommand` drops a command only when it precedes a known run, so a refused launch stays in `laneCommands` and can claim a later manual run within 60 seconds.
- 2 (`server/lanes-source.js:366-398`): `laneCommandsFromShell` splits on `;` and never checks that `cd` worked, so a failed `cd` still moves the directory.
- 3 (`server/family.js:438-451` against `src/engine/agents.js`): the tree filters hidden lanes and has no delegating-session fallback, the room has both.
- 5 (`src/model/pipeline.js:97-105`): after history trims the start frames, a log frame has no descriptor and is dropped until the next roster fetch.
- 7 (`server/lanes-source.js:653-677`): the starter is emitted only when `active.has(match.key)`, so a late match on a quiet run emits nothing.
- 9 (`server/lanes-source.js:574-592`): a configured lane returns today's descriptor and ignores `meta.harness`.
- 12 (`src/model/parsers/codex.js:26-40`): an id-less completion pops by item type only, so MCP calls to two servers can close in the wrong order.
- 14 (`server/lanes-source.js:182-197`): `mainCheckoutOf` answers null for a timeout and for a deleted worktree, so the permanent miss is retried on every scan.
- 15 (`server/runs.js:1917-1925`): the first process query runs before the five second deadline starts and each later query is not bounded by the time left.

Low, confirmed or left as edge cases: 13 (`server/hermes-sessions.js:65-75`, object tool entries skip a `mcp__` prefix in `name`) holds. 6, 8, 10, 11, 16 and 17 stay edge cases, to fold into a brief when their files are open.

Not reached: nothing was run. The by-eye checks and the concurrent cases stay unverified.
