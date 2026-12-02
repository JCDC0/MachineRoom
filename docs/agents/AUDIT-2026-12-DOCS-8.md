# Docs audit 8

2026-12-02. P816. Read at `e6ca8b8d` (main; the brief names `7877937f`, and the only commit since is the P815 to P820 brief), v0.1.401. Audited `docs/agents/ARCHITECTURE.md`, every file under `docs/agents/architecture/`, `docs/GUIDE.md`, `README.md`, `docs/agents/HOUSE-RULES.md` and `docs/agents/OWNER.md` against the code, with weight on P779 to P814 (Reviews 81 to 86, Wave 1 and Wave 2). Read only: no test or server was run.

Severity: High misleads a reader into a wrong action, label or command. Medium is a wrong constant, name or behaviour. Low is a missing mention or a stale detail.

| Severity | Count |
| --- | --- |
| High | 6 |
| Medium | 14 |
| Low | 24 |

Format: doc:line | code:line -> the true sentence.

## GUIDE.md

High

1. GUIDE.md:206, 217, 264-270, 298, 336 | src/ui/panels/ControlDrawer.jsx:27-31,131; src/ui/Hud.jsx:883; server/doctor.js:16 -> Press C or click Work at the top right. The Work drawer has Start, Tasks, Cost, Team and Merge. Rename Dispatch to Start, Meters to Cost, Reviews to Merge and CONTROL to Work throughout.
2. GUIDE.md:211-212 | src/ui/panels/DispatchPanel.jsx:1368 -> The switch is `Separate worktree`, on by default; "With Separate worktree off, one task runs in your project folder itself."
3. GUIDE.md:133-136 | src/ui/Transport.jsx:297,318-374 -> The live transport has one button, `Agents · N working` (or `none working`, plus `· N waiting`). Its list holds working sessions, the orchestrator only while working or waiting, working or waiting subs, and every lane pill with no cap. A sub opens its chat; a lane is inspected. There is no ORCHESTRATOR status, no sub chip cap of four, no lane cap of six, and no `paused` word.
4. GUIDE.md:181 | src/ui/Hud.jsx:635-637,921 -> Click Chat in the menu, beside Work, or press `/`. There is no ORCHESTRATOR button.
5. GUIDE.md:91-95 | src/Stage.jsx:1682-1684; src/engine/camera.js:4-5 -> One Zoom rail on the right edge, 500 to 8000. The Height rail was removed (136cc7a5); the lens always fills the first screen.
6. GUIDE.md:198, 200 | src/ui/FamilyTree.jsx:1672-1673,2859 -> `Add sub orchestrator…` in the Agents header menu adds one; Remove, behind a confirm card, returns its agents to the orchestrator. No Attach or Detach exists in `src/`.

Medium

7. GUIDE.md:89 | docs/agents/ARCHITECTURE.md:34 (U158); src/styles.css:8164 -> The menu, lens and transport fill the first screen, and the page scrolls to the lower half beneath them. (GUIDE.md:117 and :138 already say so.)
8. GUIDE.md:125 | src/ui/Sidebar.jsx:32; src/ui/sidebar.js:231-289 -> Conversations group as Pinned, Recent and Archived. A row's menu has Pin or Unpin, Rename, Branch, Export, Mark as unread, Archive or Unarchive and Delete; the current conversation cannot be archived or deleted. There is no Star.
9. GUIDE.md:153-177 | src/ui/Settings.jsx:25-37,142,218-250; src/engine/ring.js:20-23 -> Add the `Section` picker, the Harnesses and Storage sections, `Folder spacing` (600 to 2000, step 100, default 1200), `Show folder contents` (on) and `Open when an agent touches it` (on; off while folder contents show).
10. GUIDE.md:320 | src/harnesses/codex.js:102; src/harnesses/hermes.js:14; src/harnesses/agy.js:68; src/harnesses/opencode.js:108 -> OpenCode, AGY and Hermes start from their usual install folders; Codex, Claude Code, Copilot and the rest start by name on PATH.
11. GUIDE.md:48, 71, 204, 244 | src/harnesses/index.js:10-17; server/agy-sessions.js:29; server/hermes-sessions.js:18 -> `--sessions` follows Claude Code, OpenCode, Antigravity and Hermes sessions, listed as `Claude Code session`, `OpenCode session`, `Antigravity session` and `Hermes session`. (The same stale text is in `bin/machine-room.mjs:22`, outside this audit's files.)
12. GUIDE.md:305 | src/briefs/run.js:740-751,787 -> The lane environment allow-list also passes `CODEX_HOME`, forces `AGY_CLI_DISABLE_AUTO_UPDATE=true`, and gives the Direct API harness `MR_AGENT_MAX_COST_USD` and `MR_AGENT_MINUTES`.

Low

13. GUIDE.md:61 | server/doctor.js:16,378-388 -> The block starts `MachineRoom is running.` and ends with the tip `Press C in the room for Work, then Start.`, not a Dispatch tip.
14. GUIDE.md:336 | src/ui/panels/DispatchPanel.jsx:1389-1405 -> `Allow uncommitted changes` shows only while Separate worktree is off; turning on Separate worktree or One lane per task clears it.
15. GUIDE.md:206-215 | src/ui/panels/DispatchPanel.jsx:1202,1232,1253,1316,1346 -> Name the Start fields `Model for this run`, `Mode for this run`, `Check command`, `Start new runs in Plan` and the `Auto` lane choice.
16. GUIDE.md:274, 372 | server/lanes-source.js:72-73 -> The old `%TEMP%\machineroom-runs` folder is copied only when `MACHINEROOM_RUNS` is unset, and only into the default runs folder. Line 372: lanes are made in the sidebar Agents tab, not in Settings (as GUIDE.md:204 says).

## HOUSE-RULES.md and OWNER.md

Medium

17. HOUSE-RULES.md:7 | docs/agents/ORCHESTRATOR.md:3,215-216; src/harnesses/index.js:10-17 -> `claude` (Opus 5.5) is the sub orchestrator and senior coder, `claude2` and `claude3` (Sonnet 5.5) are the coders, and the session sources are Claude Code, OpenCode, Antigravity and Hermes. This paragraph goes into every lane prompt (`src/briefs/briefs.js:152-165`, `scripts/run-lane.mjs:2118`), so it matters more than its size.
18. OWNER.md:33 | docs/agents/ORCHESTRATOR.md:7,9,22,59,76 -> Read `Where things stand`, `Rules`, `Session start` and `The loop`. There is no `Working method` section.

## ARCHITECTURE.md

Medium

19. ARCHITECTURE.md:102 | docs/agents/ORCHESTRATOR.md:3,214-218; docs/agents/lanes.json -> Since 2026-12-01 Claude Code Opus 5.5 (`claude`) is the sub orchestrator and senior coder and may edit Stage.jsx and App.jsx; Sonnet 5.5 `claude2` and `claude3` are the coder lanes; the codex lanes get no briefs.

Low

20. ARCHITECTURE.md:102 | docs/agents/architecture/DOCUMENTS.md:143-153 -> "Later reviews through 86, the December 2026 deep audits and the design, docs and test audits are listed in `architecture/DOCUMENTS.md`."
21. ARCHITECTURE.md:87 | src/Stage.jsx:1325; src/model/pipeline.js:275 -> `pipeline.learn` also gets the whole file list on each tree update, and a batch replay learns each `tool.start`'s created paths (P797).
22. ARCHITECTURE.md:90 | src/model/sessionRecorder.js:10-11,68-91 -> The recorder also caps at `RECORD_FRAMES_MAX` 20000 frames and `RECORD_BYTES_MAX` 20 MiB (LIVE.md:39 already says so).
23. ARCHITECTURE.md:85-90 (or ACTIVITIES.md); CODE.md:17 | src/model/pipeline.js:37-39,64-84,190 -> No doc has the pipeline run expiry (P808, P812). True: a run quiet for 30 minutes (`RUN_IDLE_MS`) is swept; a still-open run only after 2 hours (`4 * RUN_IDLE_MS`), when its parser flushes and it ends `ok:false` with `Run expired after inactivity.`; a new stdout log revives an expired open run, a real end still drops late logs, and the ended and expired sets cap at 1000. (LIVE.md:44's "two hours without a frame" is the bridge history pin, not this.)

## CODE.md

Medium

24. CODE.md:19 | src/model/state.js:50,59-63,271-273,333-362 -> Each agent keeps calls, open calls and run writes per runId in `workByRun`; `openCalls` is the selected run's map (P797). Not "one `openCalls` map".
25. CODE.md:30 | scripts/mr-agent.mjs:1337-1443,1631-1638 -> After the newest turn's results are cut to 2,000 characters, mr-agent keeps only the newest inbox message, trims the newest assistant text, cuts the largest messages, then evicts the oldest complete turns until the 400,000 cap fits; the newest turn is never removed, a context still over the cap warns on stderr, and inbox replies that cannot fit end the run (P804).

Low

26. CODE.md:44 | src/engine/satellites.js:17,217-225 -> Up to 12 idle MCP nodes, evicted oldest first; a node with an open call is never evicted, so the count can pass 12.
27. CODE.md:28 | src/model/laneStarter.js:8-103 -> Name `delegatingSessionTop` and `topKeyFor` beside `laneStarterTop` and `sessionKeyFor`.
28. CODE.md:131, 435; LIVE.md:39 | src/App.jsx:61-67; tests/startup.test.js:4 -> App.jsx exports pure `modeQuery(search, mode)`, which drops `replay`, `recording`, `fixture`, `tour`, `scale` and `connect` on the way to Live (P800, P810); startup.test.js also tests it.
29. CODE.md:86 | server/lanes-source.js:33,1234-1238 -> The quiet-run lock check runs at most every 30 seconds (`LOCK_CHECK_MS`), and a live lock refreshes `lastGrowth` (P795).
30. CODE.md:81 | server/claude-sessions.js:16-17 -> A session run stays open 30 minutes (`OPEN_CALL_QUIET_MS`) while a tool call is open, else 30 seconds (P798).
31. CODE.md:277, 466 -> `label-fade.test.js` is listed twice; keep one.

## LIVE.md

Medium

32. LIVE.md:24 | server/lanes-source.js:389-393 -> After a directory change, `;` or a newline keeps the new folder and adds the folder from before the cd as a second candidate (P785, P788); `||`, `|` and a single `&` clear the launch folder; `&&` keeps the new one.
33. LIVE.md:31 | server/claude-sessions.js:17,548 -> A Claude session run ends after 30 seconds with no growth only while no tool call is open; with an open `tool_use` it holds 30 minutes.

Low

34. LIVE.md:24 | server/lanes-source.js:33,1234-1238 -> Add: the quiet-run lock check runs at most every 30 seconds, a live lock restarts the 10 minute window, and a dead lock ends the run `no record`.
35. LIVE.md:31 | server/lanes-source.js:340,398 -> The reader follows `cd`, `chdir`, `pushd`, `Set-Location` and `sl`; `popd` and `Pop-Location` make the folder unknown.
36. LIVE.md:44 | src/Stage.jsx:476 -> On `event: reset` the page runs `pipeline.reset()`, resets run state and calls `room.reset` (P800), not only clearing seen ids.

## LIMITS.md

Medium

37. LIMITS.md:29 | server/index.js:5,111,135 -> A plain folder is walked asynchronously since P801 and no longer blocks the bridge; the 2.0 and 3.9 second figures are pre-P801 P19 measurements and should be dropped or remeasured.

Low

38. LIMITS.md:16 | scripts/run-lane.mjs:1007,2638,2664-2670 -> After a time-limit or signal stop, cleanup not done in 10 seconds ends the run with code 1 and `, cleanup did not finish`; after the 30 second close wait with no harness exit code, the code is 0 only when the final `result` line succeeded (P796).

## COMMANDS.md

Low

39. COMMANDS.md:31 | scripts/merge-lane.mjs:326 -> vitest related is skipped when the staged diff is empty (P797).
40. COMMANDS.md:16 | bin/machine-room.mjs:123-125; server/index.js:799 -> `--no-sessions` wins over `MACHINEROOM_SESSIONS=1` (P801).
41. COMMANDS.md:23 | scripts/run-lane.mjs:696,843 -> An existing folder that is not the top level of a linked worktree is refused (`The folder PATH is not the top level of a linked git worktree. Remove it or make the worktree with git.`), and a setup left pending (`machineroom-setup-pending`) reruns the file copy and setup command on the next run (P796).
42. COMMANDS.md (run-lane) | scripts/run-lane.mjs:1204-1211 -> On Windows a lane `bin` that is a `.cmd` or `.bat` npm shim runs through Node with the shim's `.js` entry; with no entry found it is refused as a batch file Windows cannot start directly (P796).

## ROOM.md and ACTIVITIES.md

Low

43. ROOM.md:30 | src/engine/agents.js:2084-2089; src/engine/labelFade.js:19-30 -> Titles and lower pairs are no longer independent: pairs are decided first, and a farther title also fades when it meets a kept pair of a nearer, focused or pointed agent; the 5 percent hold applies across both tiers (P786, P789, P800).
44. ROOM.md (hover, cards, sound: :52, :57) | src/engine/room.js:489,505-514; src/engine/cards.js:900-901; ACTIVITIES.md (Copilot row) | src/model/parsers/copilot.js:181-186 -> A pointer over `.lens-failures` or another HUD overlay, pointer leave, window blur and a `pointerout` with no `relatedTarget` clear the pointed agent (P789); a card and its items take `pointer-events: none` at opacity zero (P809); star flight audio pauses at speed zero and room audio stops on dispose (P799); Copilot open calls end at flush with the outer run status (P797).

## Checked and correct

- ARCHITECTURE.md: Version 0.1.401 matches package.json; all 22 npm scripts are listed; `pipeline.warm`, `frameTimes`, recorder 10 and 1 to 240, `recordedReplay` keys and the `Nothing recorded yet` text match.
- CODE.md names every one of the 730 tracked files under src, server, scripts, bin, tests and config, and names no removed file; `readTop` and `folderName` (removed by P801) appear in no audited doc.
- DOCUMENTS.md lists every file in `docs/agents` and its subfolders, including Reviews 80 to 86 and the four December audits, with matching finding counts.
- LIMITS.md:40 (2 second MCP kill), LIVE.md:23 (`SKIP_DIRS`), COMMANDS.md:31 (`--finish` refusal of unstaged tracked edits), hub radius 450 and the ring minimum of 450 at spacing 600, `CALLOUT_CROWD_LIMIT` 4, `MAX_MCP_NODES` 12, and the bridge limits in LIMITS.md and LIVE.md match.
- README.md has no contradiction: its images exist, `drawer.png` shows Start, Tasks, Cost, Team and Merge, and its commands, harness list and folder spacing match.

## Outside the audited files

- `docs/agents/lanes.json` names the orchestrator Claude Code `claude-opus-5-5`, while ORCHESTRATOR.md:3 says Antigravity leads.
- ORCHESTRATOR.md:13 calls codex, codex2 and codex3 active; ORCHESTRATOR.md:217 says they were replaced on 2026-12-01.
- `bin/machine-room.mjs:22` help text names only Claude Code and OpenCode sessions.

## Proposed fix briefs

- D8a (GUIDE.md, one lane): rewrite the transport, rails, sidebar, chat, Work drawer and Start sections to findings 1 to 16. A section rewrite is safer than line patches here.
- D8b (HOUSE-RULES.md, OWNER.md, ARCHITECTURE.md roles): findings 17 to 20, and align `docs/agents/lanes.json` and ORCHESTRATOR.md:13 in the same change.
- D8c (ARCHITECTURE.md data flow and CODE.md): findings 21 to 31.
- D8d (LIVE.md, LIMITS.md, COMMANDS.md): findings 32 to 42; remeasure or drop the LIMITS.md:29 numbers.
- D8e (ROOM.md, ACTIVITIES.md): findings 43 and 44.
- Code copy, not docs: `bin/machine-room.mjs:22` help text (finding 11).

## Not verified

The very long single lines of ROOM.md and LIVE.md were checked by targeted search for the P779 to P814 behaviours, not sentence by sentence, so other stale sentences may remain. Narrow-screen GUIDE text and the doctor's exact warning count on a plain folder were not run.

## The orchestrator's corrections

Verified the High and Medium contradictions in Docs Audit 8 against `main` and accepted all 44 findings for immediate documentation fixes:

- Findings 1 to 23 (`docs/GUIDE.md`, `docs/agents/HOUSE-RULES.md`, `docs/agents/OWNER.md`, `docs/agents/ARCHITECTURE.md`) are briefed as **P825** on `claude`.
- Findings 24 to 44 (`CODE.md`, `LIVE.md`, `LIMITS.md`, `COMMANDS.md`, `ROOM.md`, `ACTIVITIES.md`) are briefed as **P826** on `codex2`.
- Finding 11's copy note in `bin/machine-room.mjs:22` (`--sessions` help text) is folded into **P822** on `claude2`.
