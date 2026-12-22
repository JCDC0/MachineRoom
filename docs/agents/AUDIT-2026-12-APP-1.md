# App audit 1: the room used as its owner would

Findings: 22. Highest severity: High.
High: 1. Medium: 5. Low: 16.

P1054, by Claude Code 2 (Sonnet 5.6), on 2026-12-23, at `529df2d8`. The built viewer and bridge were driven in headless Chrome at 1280x800, with some checks at 1920x1080. Every finding was seen at least twice. Line numbers are where the cause was found by reading; a cause marked "likely" was not proved.

## How it was run

Everything was made new in one temp folder: a git project with spaces in its path, a plain folder, a runs folder, a home folder, a lane file with one fake lane (OpenCode harness, `node` as the program, a small `run` script in the project), and an environment built from scratch with no AI program on `PATH`. View-only rooms used `bin/machine-room.mjs up`. Paired rooms used a small script around `createBridge` and `createPairingVerifier`; the project switch findings used the real launcher with a stand-in terminal. No model, native run, owner session or key was used.

The browser was the Puppeteer Chrome 157 build on this PC with SwiftShader, because the Playwright Chromium that `npm run screenshots` looks for is not installed here.

## Findings

### High

1. **A run started from a lane's conversation shows an error for the whole run, with no output and no Stop button.**
   Status: fixed by P1057.
   Steps: unlock a paired room, turn a lane on, open its conversation (Agents tab), type a task and send it.
   Saw: `No run of that lane started at that time.` and a Retry button while the run chip reads `running` and the status line reads `Working`. It stayed for 65 seconds, until Retry was pressed, which brought the tool calls and Stop. The page had asked once, 74 ms after the start time, got a 404 and never asked again. Seen on three sends out of three.
   Should: show the run starting, then its calls and Stop, with no press.
   Cause: `src/ui/LaneConversation.jsx:551` reads again only while the last read said `running`, so a failed first read is never retried.

### Medium

2. **In a locked paired room, the first-run dialog asks for an unlock that it covers.**
   Status: fixed by P1058.
   Steps: paired room on a git project with no lane turned on, load the page, press `Start fresh with 1 agent`.
   Saw: `Unlock the room to do this.` in the dialog. Settings opens with the pairing field behind the dimmed backdrop. The field takes no click, typing or Tab. After `Later` and an unlock the question does not come back, and a reload locks the room again, so on a git project this button cannot succeed. Seen on the plain folder and on the git project.
   Should: show the unlock field in the dialog, or wait with the question until the room is unlocked.
   Cause: `src/styles.css:6753` (the backdrop covers Settings), `src/ui/Hud.jsx:183` (opens Settings on the refusal).

3. **A view-only room asks a question it cannot act on, at every load.**
   Status: fixed by P1058.
   Steps: `machineroom` without a pairing value on a project with no lane turned on, load the page. Press `Start fresh with 1 agent`.
   Saw: the dialog `How many agents should work on this project?` covers the room and the guide. The button answers `Owner controls are off for this room.` with a 401 in the console. `Later` lasts until the next reload.
   Should: no first-run dialog in a room with nothing to unlock, as P1052 did for Settings.
   Cause: `src/ui/Hud.jsx:1409` mounts `src/ui/SetupCard.jsx` without reading the owner status.

4. **A refused run says `The run's log is missing.` in the lane conversation instead of why it was refused.**
   Status: fixed by P1057.
   Steps: finish a lane run that commits, do not merge it, then send another task from the lane's conversation.
   Saw: the run turns `failed` and the view reads `The run's log is missing.` with Retry. Work > Start lists the real reason: `The fake worktree is on ... with 1 commit not in the project yet. Merge or remove it first.` Seen twice.
   Should: show that note in the conversation.
   Cause: `server/runs.js:2703` answers the missing log sentence and ignores the record's `note`.

5. **After refused runs, the Merge card describes a run that did not make the commit.**
   Status: fixed by P1057.
   Steps: as in finding 4, then open Work > Merge.
   Saw: before the refused runs the card read `0.9 min, $0.01, exit 0` with the agent's words. After two refused runs the same branch and commit read `0 min, cost unknown, exit 1`. It stayed after Refresh and after the merge.
   Should: describe the run that produced the commits on the card.
   Cause: `server/reviews.js:460` takes the lane's newest record.

6. **A refused project switch tells the owner the room did not come back, when it did.**
   Status: fixed by P1058.
   Steps: run a room on folder B. In a paired room on folder A, unlock, Projects > Open project, pick B.
   Saw: `Opening B...`, then `The room did not come back. Run machineroom in that folder.` The room was up on folder A the whole time. The real reason was only in the terminal: `Another room is already running on this project (process N).` The owner also has to unlock again. Seen twice.
   Should: show the terminal's reason on the page.
   Cause: `bin/machine-room.mjs:239` only prints it; `src/ui/launcher.js:8` is all the page can say.

### Low

7. **The report of a stopped run promises a commit.**
   Status: fixed by P1057.
   Steps: start a lane task, press Stop, read the Main chat.
   Saw: `ended: failed ... commits none`, then `The runner commits it on machineroom/queue-... only after the project's tests pass, a few seconds to minutes after this message`. Seen after two stops.
   Should: say nothing about a later commit when the run failed or was stopped.
   Cause: `server/orchestrator.js:942`.

8. **Lane results never counts a merge made from the room.**
   Status: fixed by P1057.
   Steps: run a lane task, Work > Merge > Merge, then Work > Cost.
   Saw: `Merged as <sha>.`, then `0 of 0 merged (-)` and every run `pending`. Failed orchestrator turns are listed too, as `ORCHESTRATOR · MODEL UNKNOWN`, `5 pending`.
   Should: count the merge, and leave orchestrator turns out of merge results.
   Cause (likely): the room's merge path writes no outcome row; `server/outcomes.js:109` then has nothing to count.

9. **Lane results says `cost not reported` for a run that reported its cost.**
   Status: fixed by P1057.
   Steps: as in finding 8, before any merge.
   Saw: lane spend `$0.01`, and under it `1 run, 0 of 0 merged (-), 1 pending, cost not reported`.
   Should: `no merge yet`, or the cost spent.
   Cause: `src/ui/panels/format.js:95` prints the cost per merge through `src/briefs/run.js:300`.

10. **The Main chat shows each lane report two or three times.**
    Status: open, the owner decides: it changes what the Main chat shows.
    Steps: run a lane that sends one message, then one that is refused.
    Saw: the message as `FAKE LANE`, then again as `Fake lane to Orchestrator, message: ...`. A refused run appears as a `wake` line, a lane line and a `ROOM` line with the same text.
    Should: once each.
    Cause: `server/index.js:2125` records the room line beside the message itself.

11. **A new conversation is aged `26y`.**
    Status: fixed by P1058.
    Steps: open any new room and look at the Chat tab.
    Saw: `Untitled conversation CURRENT 26y`.
    Should: no age.
    Cause: `src/ui/sidebar.js:143` sets `at: 0`, and `src/ui/sidebar.js:104` parses `"0"` as the year 2000.

12. **The bare address of a room stops working after any saved preference, in a room not on port 5174.**
    Status: fixed by P1058.
    Steps: open the printed address of a room on 5183, pick the Projects or Agents tab, then open `http://127.0.0.1:5183/`.
    Saw: `Connection failed. Could not reach http://127.0.0.1:5174.` The Bridge URL field on the same screen holds the right address. The printed address still works.
    Should: a served page uses its own address.
    Cause: `src/ui/settings.js:234` saves the whole settings object, including the default `bridge` of `src/ui/settings.js:14`.

13. **A view-only room says `Unlock owner controls to see this.`**
    Status: fixed by P1058.
    Steps: view-only room, look under the Model chip, in Settings > Direct API and in Settings > MCP tools.
    Saw: that line, in a room with no way to unlock.
    Should: the line about starting the room with a pairing value.
    Cause: `src/ui/ModelRefresh.jsx:145`, `src/ui/EndpointsPanel.jsx:506`, `src/ui/McpSettings.jsx:409`, `src/ui/Inspector.jsx:810`.

14. **At 1280x800, a replay tick mark runs through the `IDLE` button.**
    Status: fixed by P1058.
    Steps: after several runs, press Replay.
    Saw: a red error tick drawn over `IDLE`. It clears at 1920x1080.
    Should: the marker rows stay above the buttons.
    Cause (likely): `src/styles.css:2551`, where the marker block grows a row for each overlap.

15. **Agent labels are covered.**
    Status: open, the owner decides: it changes how the 3D room looks.
    Steps: watch any session or lane run at 1280x800 or 1920x1080.
    Saw: the small log card sits on the agent's own name (`AN[card]IGRAVITY SESSION`, `CLAU[card] CODE ORCHESTRATOR`). The model and status text under a lane is drawn under the root folder card.
    Should: the card above the name, and the labels readable.
    Cause (likely): `src/engine/agents.js:337`.

16. **The folder picker's focus line strikes through the git hint.**
    Status: fixed by P1058.
    Steps: open a room on the plain folder.
    Saw: the yellow outline of `Keep working in plain folder` cuts `Not a git repository. Run git init here.` below it. Seen on three loads.
    Should: a gap between the outline and the hint.
    Cause (likely): `src/styles.css:6999`.

17. **Lane runs log `run run- started`.**
    Status: fixed by P1057.
    Steps: run a lane and read the Inspector or Event log.
    Saw: `run run- started`.
    Should: an id a person can tell apart.
    Cause: `server/lanes-source.js:792` makes `run-<name>` and `src/model/log.js:24` and `src/model/state.js:407` take four characters.

18. **The Inspector's `Task` for a project run reads `project`.**
    Status: fixed by P1057.
    Steps: run a lane task and select the lane.
    Saw: `TASK project`.
    Should: the task's text.
    Cause: `server/lane-tasks.js:72`.

19. **The Failures list names a session by its internal key.**
    Status: fixed by the orchestrator in `src/Stage.jsx`.
    Steps: let a command fail in a Claude Code or Antigravity session.
    Saw: `CLAUDE-SESSION` and `ANTIGRAVITY-SESSION`; everywhere else they read `Claude Code session` and `Antigravity session`.
    Should: the name.
    Cause: `src/Stage.jsx:1579` returns the key when no label is saved.

20. **The room says `Working 0 / 7` when one agent is ready.**
    Status: fixed by P1058.
    Steps: open a new room with no sessions.
    Saw: `WORKING 0 / 7` at the top, `1 agent ready: Orchestrator.` in the card and `0 of 2 working` in the Agents tab. The seven are the orchestrator and six session kinds that have never appeared.
    Should: count the agents the room shows.
    Cause: `src/ui/lens.js:25`.

21. **Times are printed as raw UTC strings.**
    Status: fixed by P1057.
    Steps: look at Work > Start > Runs, the Stop card in a lane conversation, and the `ROOM` line after a stop.
    Saw: `2026-12-22T16:50:55.896Z` while the clock in the room reads 00:50 on the next day.
    Should: local time, as the rest of the room.
    Cause: `src/ui/panels/runs.js:60`, `src/ui/LaneConversation.jsx:744`, `server/runs.js:1827`.

22. **The activity line says `Orchestrator` twice.**
    Status: fixed by P1058.
    Steps: replay a run that was dispatched from a lane's conversation.
    Saw: `ORCHESTRATOR ORCHESTRATOR > FAKE: DISPATCH`.
    Should: the name once.
    Cause: `src/ui/lens.js:35` puts the agent before a text that already starts with it.

## The seven parts

| Part | Result | Notes |
| ---- | ------ | ----- |
| 1. Each folder without pairing | Fail | Both rooms open and refused changes read plainly. Findings 3, 11, 13, 16, 20. |
| 2. Paired room, unlock, lock, reload | Fail | A wrong value says `Pairing failed.`, the right one unlocks, a reload locks. There is no Lock button. Finding 2. |
| 3. Claude Code and Antigravity session files | Pass | Each agent appeared, read, edited, created, showed a failed command and finished. Findings 15 and 19. |
| 4. Fake lane: reply, stop, conversation, cost, result | Fail | The reply arrived, the run finished with its cost, tokens and commit, Merge worked and Stop worked. Findings 1, 4, 5, 7 to 10, 17, 18, 21. |
| 5. Ten idle minutes, each kind of room | Pass | See below. |
| 6. Bridge restart under an open page | Pass | Twice: `Reconnecting` and `The bridge is not reachable.` with Retry, then both clear by themselves. The unlock is lost, as the credential rules say. |
| 7. Replay | Pass | Play, seek and back to Live worked. It held the runs inside the record window with quiet time cut. Findings 14 and 22. |

Idle numbers, both pages visible, 606 seconds, memory after a garbage collection:

| Room | Requests | JS heap, start to end | DOM nodes | Event listeners |
| ---- | -------- | --------------------- | --------- | --------------- |
| View only, plain folder | 162 | 12.3 to 13.9 MB | 817, unchanged | 351, unchanged |
| Paired and unlocked, git project | 162 | 13.3 to 15.3 MB | 1716, unchanged | 427, unchanged |

No request loop and no console error in either. An earlier view-only run of 565 seconds, with the tab likely hidden for part of it, made 32 requests and grew from 12.3 to 13.8 MB.

## What was not tested

- No real model or AI program. So no orchestrator turn that works, no approvals, no sub orchestrators, and no OpenCode, Codex, Copilot or Hermes sessions.
- The pairing prompt typed in a real terminal.
- Saving a key, MCP servers, web search, music, sound, model refresh from a live endpoint.
- Rewind, checks on the Merge tab, saving a team or a new lane, seats, renaming or archiving conversations.
- A page open for hours and a PC that sleeps.
- A real GPU. Picture findings come from SwiftShader.
- Widths under 1280, by the owner's rule.

One note on the method: before it was blocked in the test browser, the viewer itself sent a few requests to `127.0.0.1:5174` (finding 12 and the connect screen). Nothing was listening there and each was refused.
