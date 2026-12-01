# Review 81: af8bd1eb to b836cfc5

Brief P783, claude (Opus 5.5), 2026-12-01. Read `git log --first-parent af8bd1eb..HEAD` and its diff, briefs P775b, P774b, P777, P778, P779, P780 and P782, and review 80. Code read only. One probe run with `node -e` on `laneCommandsFromShell`.

## Findings

1. **Medium, a user can meet it. A delegation change never refreshes the family tree.** `server/index.js:1832-1843` (`trackDelegation`) feeds session frames into the bridge's delegation state, but nothing sends a `family` notice when `delegatingSessionTop` changes. A Claude session's subagent arrives in a `heartbeat.run.log` chunk, and `changeEvents` (`server/control.js:25,81`) sends notices only for queued, status and starter frames. Case: Main idle and unpinned, an OpenCode session starts a subagent. The room puts OpenCode on top at once; the tree keeps Main until the 60 second timer in `src/Stage.jsx:992` or an unrelated notice. The same holds when the ten minute window lapses. Fix: in `trackDelegation`, compare the top before and after the applied activities and call `notify({ topic: 'family' })` when it changes; schedule one timer for the window's end.

2. **Medium, a user can meet it. The late starter in `.meta.json` is overwritten by the runner.** `scripts/run-lane.mjs:2430-2436` (`saveSessionId`) writes `{ ...meta, sessionId }` from the runner's copy taken at start. The bridge's `saveStarter` (`server/lanes-source.js`, after `claimLaneCommand`) writes `startedBy` into the same file. Case: AGY launches a Codex lane; the bridge matches the shell call within a second and saves `startedBy`; Codex's session id shows a second later and the runner rewrites the file without `startedBy`. After a bridge restart the starter is gone, which is what review 80 finding 7 asked to keep. The reverse interleave (bridge reads, runner renames, bridge renames) drops `sessionId`, edge case only. Fix: both writers re-read the file just before writing and merge their one key; the runner keeps `startedBy` if present.

3. **Low, edge case only. A newline after a failed `cd` still moves the directory.** `server/lanes-source.js:375`: `afterChange` is cleared without nulling the directory when the separator is a newline. Probe: `cd C:/missing\nnpm run run-lane -- codex P7` gives project `C:\missing`, the same wrong credit review 80 finding 2 fixed for `;`. A PowerShell script block runs line 2 after line 1 fails. Fix: treat a newline after a directory change like `;`.

4. **Low, a user can meet it. In PowerShell 5.1 a `cd` then launch is never credited.** Same lines. Probe: `cd C:/missing; npm run run-lane -- codex P7` gives no launch at all, and 5.1 has no `&&`, so `cd X; npm run run-lane ...` is the only chain an agent there can write. The lane run then has no starter and no session takes the top. Fix: after a `cd` and `;`, keep both the target and the prior directory as candidates and let `commandMatchesRun` pick the one whose project matches the run.

5. **Low, a user can meet it. A title can sit on another agent's model and status lines.** `src/engine/agents.js:2081-2083`: titles are tested only against titles and lower pairs only against lower pairs (P782 asked for that). A farther agent whose title projects onto a nearer agent's model line keeps both at full opacity. Fix: also test each title against the kept lower pairs of agents ranked before it, in `shownLabels` with a second `others` list.

6. **Low, edge case only. The pointed agent stays favoured after the pointer leaves the window.** `src/engine/room.js:481-503`: `pointedKey` is cleared only by a `pointermove` on another element. Leave the browser over an agent and its labels keep beating a nearer agent's. Fix: clear `pointedKey` on `pointerleave` of the document and on `blur`.

7. **Low, a user can meet it. P775b part 2 was not built as briefed.** `src/engine/hub.js:7` sets `HUB_RADIUS = 450`; level 0 does not grow with its agents and `tests/hub.test.js` was not changed. With 8 hub agents a slot is 2π·450/8 ≈ 353 units against a title near 460, so neighbouring titles fade by turns. The fade handles it, so this is a plan mismatch more than a defect. Fix: the growth P775b described, or record that 450 fixed is the owner's choice.

8. **Low, edge case only. The bridge parses every session line twice and never forgets a run.** `server/index.js:1832-1843`: the delegation pipeline keeps a parser entry per run and pushes every frame, log chunks included, for the life of the bridge. Fix: push only frames whose type can yield the five kept activities' sources, and drop entries on `run.end`.

9. **Low, edge case only. `trimHistory` drops a descriptor when the run's next kept frame has another agent id.** `server/index.js:611-620`: `seen` is set before the `agentId` check, so a later matching frame never gets the descriptor. Fix: add to `seen` only after a successful carry.

Checked and sound: the `busy` drop for review 80 finding 1 (quiet runs do not block, only an active run in the same slot); quiet run starter emit and `state.js` accepting it after the run ended, applied once by `??=`; `run.parser` from `meta.harness` on the bridge and `payload.parser` in `pipeline.js`, spread so the roster agent is not mutated; git timeouts return `null` and are not cached, permanent misses retry once a minute; `stopSectorLanes` bounds each list by the time left and `execFile` kills on timeout; the roster revision guard keeps frame views made after the poll began; omitted `model` keeps the previous one; the 13th MCP node is kept; Codex id-less MCP completions match by server and tool; Hermes `mcp__` names. Docs: ROOM.md line 30 matches `labelFade.js`; I found no contradicted sentence in the lines I checked.

## Tests that pass with the change undone

- P775b: no hub radius test; any `HUB_RADIUS` passes.
- P782: no test that a delegation change sends a `family` notice (finding 1).

## Grades

- P775b (label fade, hub 450): B. Fade and hysteresis are sound; the hub growth and its tests are missing.
- P774b (test audit 5): not graded in depth; diff read only.
- P777 (launch, starter, parser, git, stop): B. Findings 2, 3, 4.
- P778 (docs audit 7): A-. No contradiction found in what I checked.
- P779 (hidden-lane top, roster revision, models, MCP node): A-. Finding 6 is from P775b's pointer.
- P780 (history, OpenCode prime, Codex, Hermes): A-. Finding 9.
- P782 (delegating top, browser parser, split fade): B. Finding 1.

## Proposed briefs

**P784 (claude2, Sonnet 5.5). Family notice and lighter delegation tracking.** Findings 1, 8 and 9. Files: server/index.js, tests/bridge-stream.test.js. Test: an OpenCode subagent log frame sends one `family` notice; a second identical frame sends none; a trimmed run whose next frame has another agent id still carries its descriptor. Each fails with its fix undone.

**P785 (claude3, Sonnet 5.5). Starter persistence and shell directory rules.** Findings 2, 3 and 4. Files: scripts/run-lane.mjs, server/lanes-source.js, tests/lanes-source.test.js, tests/run-lane.test.js. Test: runner session id save after a bridge starter save keeps `startedBy`; newline after a failed `cd` gives no wrong project; `cd X; npm run run-lane ...` in PowerShell credits the run whose project matches.

**P786 (claude2 or claude3, Sonnet 5.5). Pointer reset and hub growth.** Findings 6 and 7, and finding 5 if the owner wants cross checks. Files: src/engine/room.js, src/engine/hub.js, src/engine/labelFade.js, tests/hub.test.js, tests/label-fade.test.js. Nothing needs `src/Stage.jsx` or `src/App.jsx`.

## The orchestrator's corrections

- Findings 1 to 6, 8 and 9 are confirmed and briefed as P784, P785 and P786.
- Finding 7 (`HUB_RADIUS = 450` fixed): this was the previous orchestrator's intentional simplification in `d2435aa4`, already documented in `ROOM.md` and `ARCHITECTURE.md`. P786 keeps the fixed 450 radius, adds a regression test in `tests/hub.test.js`, and the 1536 by 864 visual check will confirm the spacing by eye.
- Briefs rebalanced across the active Claude fleet: P784 on `claude2` (Sonnet 5.5), P785 on `claude3` (Sonnet 5.5), and P786 on `claude` (Opus 5.5) with finding 5 cross-tier label check included.
