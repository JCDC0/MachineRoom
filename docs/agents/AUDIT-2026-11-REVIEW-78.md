# Review 78 of `cba0af8c..a14b3b74`

Lines refer to `a14b3b74`.

## Findings

1. **High, a user can meet it. Idle configured lanes lose first frames; discovered lanes lose early room effects.** `server/active-lanes.js:127-134`, `server/lanes-source.js:564-568`, `src/model/pipeline.js:82-84,97-104`, `src/Stage.jsx:1093-1104,1286-1290`, `src/engine/room.js:1112-1116,1354,1466`. `/api/agents` hides idle configured lanes; P748 sends/accepts `payload.agent` only for `discovered`. Start configured `opencode` from idle: `queued`, `running` (`startedBy`) and early logs beat `/api/agents`, get marked seen and drop. Discovered lanes also hit `room.onActivity` before `setRoster` adds a view, dropping start stars, touches and beams. Send `payload.agent` for every lane (or buffer unmarked) and add the view before `onActivity`.

2. **High, a user can meet it. P749 breaks OpenCode starters.** `src/model/laneStarter.js:21-24`, `server/family.js:455-456`, `server/index.js:1780-1787`, `server/opencode-sessions.js:270-272`, `scripts/run-lane.mjs:861-862`. `sessionSawStart` requires `sessions.has(value.session)`. `run-lane.mjs` reads `OPENCODE_SESSION_ID`, but `opencode-sessions.js` omits `session: run.rootId`, so tree and room reject OpenCode starters. Add `session: run.rootId` to `basePayload`.

3. **High, a user can meet it. Overlapping web and satellite calls misaim the beam and light the sphere for a browser call.** `src/engine/room.js:908-956,1550`, `src/engine/agents.js:1296-1320,2284-2356`. `trackWeb` keeps one `view.webKind` and skips `webEnd` while another call stays open. Open browser and web calls on one agent and end the web call: `webCalls` is empty, yet `view.webKind` stays `'internet'` and lights the sphere; in reverse, ending browser leaves it dark. Retarget `webStart` to the newest open call on `tool.end`/`setOnline(false)` and drive glow from online `webCalls`.

4. **High, a user can meet it. Reloading after history trims splits tree and room.** `server/index.js:72,591-598,1750-1754,1780-1787`, `src/model/state.js:278,288`, `src/model/laneStarter.js:21-24,102`. `projectSessionIds` persists while ended session frames drop after 500 frames. Reload past 500 frames of a lane run: `/api/family` nests the lane under the session, while `agent.sessions` is null so the room will not seat it. Seed project session IDs from `/api/agents` or `/api/family`.

5. **Medium, a user can meet it. Overflow hits `top-010`/`top-011` children even at spacing 1200.** `src/engine/ring.js:170-188,244-252`, `tests/ring.test.js:71-81`. `overflowAngle` is 15 degrees from `top-010` and `top-011`. With 14 tops and `top-010/only` at 1200, `top-010/only` and `top-012` sit 427.3 apart (under width 446.4 and floor 649.0; 172.0 at 600, 496.7 with 1 overflow). At 600, adjacent 2-child tops put `top-000/b` and `top-001/a` 343.6 apart. Tests check only `top-000/only`. Reserve an overflow slot or outer band and test `top-010/only` and `top-011/only`.

6. **Medium, a user can meet it. Hidden tabs still play star swoops.** `src/ui/sound.js:825,852-853`, `src/engine/room.js:328,1423,1473,1480`, `src/engine/stars.js:248`. `9f41b514` gated `sound.play`, not `sound.voice`. Hide a live tab with Sound on: SSE `run.start`, `agent.message` and web/browser/MCP calls launch stars and call `sound.voice` synchronously. Gate `sound.voice` on `document?.hidden` and stop voices on `visibilitychange`.

7. **Medium, a user can meet it. Roster edits skip title/model refresh and `entry.model` shadows updates.** `src/live/source.js:35-52`, `src/Stage.jsx:1098-1102`, `src/model/state.js:31,98-107`, `src/engine/agents.js:502,506-508,1741`. `diffRoster` checks keys only, so harness, name, model or effort edits skip `setRoster` and `refreshTitles()`. Even after `setRoster`, `entry.model` keeps the old model over the roster (`CLAUDE-SONNET-5-5 · LOW`). `agentTitle` also drops lane 2 on `codex2` labelled `GPT-6.2`. Diff metadata, split `entry.reportedModel` and ignore decimals in lane numbers.

8. **Medium, a user can meet it. Satellites revealed without a view or under reduced motion blank and re-trace.** `src/engine/room.js:1276,1310,1421-1426`, `src/engine/satellites.js:226-237,302-315`. A new child calling browser/MCP before its view exists (or motion re-enabled) reveals at 1 without claiming its trace. The next trace runs `onProgress(0)`, snapping it to opacity 0. Claim the trace on reveal(1).

9. **Medium, edge case only. An Antigravity child resuming past 7.5s is dropped.** `src/model/parsers/agy.js:60,136-137`, `src/model/state.js:8,211-221,249-253`, `src/engine/agents.js:1568,2359`. Past `CHILD_LIFE_MS` (7500 ms), `pruneChildren` deletes the child and `agents.js` retires it. On resume, `agy.js` omits `agent.spawn`, dropping new calls and the second `agent.end`. Re-emit `agent.spawn` on resume and un-retire in `agents.js`.

10. **Low, edge case only. `codex.js` marks non-MCP `item.failed` `ok: true` and leaks `anonymousMcp`.** `src/model/parsers/codex.js:91-97,118-130,139-147`. Line 118 enabled `item.failed` for all four types, passing `failed` only to `handleMcp`; commands, file changes and web searches with `status: 'in_progress'` end `ok: true`. `flush()` leaves `anonymousMcp` uncleared; `error` ignores `runOk`. Pass `failed` to all handlers, clear `anonymousMcp` and update `runOk` on `turn.started`/`error`.

11. **Low, edge case only. Early exits in `mr-agent.mjs` drop read replies.** `scripts/mr-agent.mjs:1599-1610,1695-1697,1759-1762,1765-1775`. Only line 1766 reports `heldLines`; cost-limit, loop-stop, empty-reply and error exits drop replies `startInboxWatch` read. Append `heldLines` inside `finish()`.

12. **Low, edge case only. Hermes boxed MCP catches `delegate` and drops local URLs.** `src/model/parsers/hermes.js:27-30,180-190,211`. `delegate mcp_browser_fix` emits `tool: 'mcp'` while spawning a child; boxed `mcp_fetch_get http://localhost:3000` drops the URL so `callPlace` returns `'internet'`; `mcp_node_repl_js` splits to `node`. Require `mcp*` verbs and keep URLs in `label`.

13. **Low, edge case only. Inaudible faults consume the 0.6s gap; `pendingFolderTraces` leaks on early `run.end`.** `src/engine/room.js:1078,1370,1386,1457-1461`. `faultSoundAt` updates when `play()` returns false, muting a visible fault within 600 ms. Early `run.end` clears `item.holdDir` without deleting from `pendingFolderTraces`. Gate `faultSoundAt` on `play()` and delete in `startTouchTrace`.

14. **Low, edge case only. `tests/stage-family-top.test.js` greps strings instead of mounting `Stage`.** `tests/stage-family-top.test.js:12-28`. Passing `UNPINNED` in `updateLabels` still passes. Mount `Stage` with a fake `client.family()` that resolves then rejects.

## Grades

| Merge | Grade | Result |
| --- | --- | --- |
| P746 `8bbe4cb3` | B- | Browser, 12-node LRU, no seek draw. See 3, 8, 12. |
| P743 `685302f7` | A | Review 77 report. |
| P751 `ee89afaa` | A- | Reset stop, live whir, waiting traces, reveals. See 13. |
| P752b `9c1b3a6c` | C | Drift floor helps tops; overflow hits `top-010`/`011` kids. See 5. |
| P747 `20f78fd2` | A- | Main stays in engine; seat rules use `liveNow`. |
| P752a `483d0200` | A | Labels and star waypoints follow moving cards. |
| P750 `4f374a37` | B- | Short AGY resume; finding 10 deferred. See 9. |
| P753 `4cd8caa0` | B | Pending report and Codex MCP fixes. See 10, 11. |
| P748 `005e25f1` | C+ | Ended logs skip shell starters; idle lanes drop starts. See 1. |
| P749 `afbbac7f` | C- | Finding 6 narrows matching; 3, 4 move to P749b. See 2, 4. |

Hand: A `42cc6fcf`, C+ `6a6a7379` (7), B- `9f41b514` (6, 14), B+ `535d0777` (13). Follow-ups: B `a51e9860` (12), A- `fc77509d`, C `afbbac7f`/`688608a5` (2, 4). Review 77 findings 3, 4 (P749b) and 10 (deferred) stay open.

8 Vitest files passed (170 tests). Node probes reproduced 1, 2, 3, 5, 6, 7, 8, 9, 10 and 12. Visual checks, browser audio and live CLI streams remain unverified.
