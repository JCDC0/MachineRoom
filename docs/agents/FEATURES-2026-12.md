# Feature suggestions, December 2026

Brief P1037, written by agyopus (Claude Opus 5.5, Medium) on 2026-12-21 against `main` at `32ebb529` (0.1.463). Read only: no code, test or config was changed, and no test or build was run.

The owner watches several coding agents work on one project and steers them. Each suggestion below is something the room does not do today, is not briefed in `TASKS.md` and is not a limit by choice in `architecture/LIMITS.md`. I checked each one against the code and docs with short searches; where a part already exists, the suggestion says what it builds on.

## 1. A desktop notice when something needs the owner

What the owner gets: when the room's tab is hidden, the browser shows a system notice for a failed run, a finished run, an orchestrator that waits for the owner and a lane that stops on the same failing call. The tab title also carries a count, such as `(2) MachineRoom`, until the owner looks.

Why now: the owner runs up to nine lanes and an orchestrator at once and works in other windows meanwhile. Today every signal (the failure tray, Needs you, `waiting for you` on the transport, the fault tone) lives inside the page, so a lane can wait for an approval for an hour unseen. Nothing in `src/ui/` calls the Notification API or sets `document.title`.

Size: small to medium.

Files: a new pure `src/ui/desktopNotice.js` (which activity makes a notice, the text, a rate limit), `src/ui/settings.js` and `src/ui/Settings.jsx` for an off by default switch per kind, `src/ui/pageVisibility.js` (already knows when the page is hidden), the activity hook in `src/Stage.jsx` (the `claude` lane's file), a new test file, and `architecture/ROOM.md`.

Main risk: noise and leaks. A busy room could raise dozens of notices, so it needs one notice per kind per agent per minute and grouping. The text must hold only the agent's label, the state and the brief id, never a command, a path or tool output, because a system notice sits outside the masked page and can show on a lock screen.

## 2. An overlap warning between lanes before the merge

What the owner gets: each row in Reviews names the files it shares with another open review branch or a running lane, such as `Also changed by codex2: src/ui/Transport.jsx`. An optional check says whether the two branches would really conflict, before anyone presses Merge.

Why now: parallel lanes are the room's whole point, and the briefs already warn by hand that "another lane edits the same file". Today a conflict shows only after a merge attempt (`conflictedPaths` in `server/reviews.js`, `conflictFiles` in `ReviewsPanel.jsx`), which costs a repair run and a second review. The reviews list already holds each branch's changed files (`stat.files`), so the plain overlap is almost free.

Size: medium (small for the file overlap alone, medium with a real conflict check through `git merge-tree --write-tree`).

Files: `server/reviews.js` (intersect the changed file lists of the listed branches, and the files running lanes have written from the run records), `src/ui/panels/reviews.js` and `src/ui/panels/ReviewsPanel.jsx` for the line, tests, and `architecture/ROOM.md`.

Main risk: cost and false alarms. The owner measured an uncached 21 lane list at 4.8 to 5.1 seconds (P502 in `architecture/LIMITS.md`), so the real conflict check must be cached per pair of heads like the rest of the list, or run only on demand. Two lanes that touch different parts of one file are not a conflict, so the plain overlap line should read as a heads up, not a block.

## 3. A quiet run mark

What the owner gets: an open run that has sent no output for a set time (10 minutes by default) reads `quiet 14 min` in its status line, its transport pill and its Inspector, so the owner can look at it, message it or stop it.

Why now: a run with no open tool call reads `thinking` (`agentStateWord` in `src/ui/inspector.js`) for as long as it stays open, and an open run expires only after two hours of inactivity. A harness waiting on an interactive prompt, a hung test or a dead network call looks exactly like a model thinking, and burns the lane's slot meanwhile.

Size: small to medium.

Files: `src/model/state.js` (keep the last activity time per run, which the expiry sweep already needs), `src/ui/inspector.js`, `src/ui/transportLanes.js`, the status line in `src/engine/agents.js`, a setting in `src/ui/settings.js`, tests, and `architecture/ROOM.md`.

Main risk: a long build or test suite is quiet by design, and some readers batch their output, so the mark must say only that nothing arrived, in yellow, never red and never `stuck`. The time must use the live clock in live mode and be absent in a replay, so a recording still draws the same room.

## 4. A lane report card in Meters

What the owner gets: a table in Meters with, per lane and model, the runs, the merge rate, the grades, the repair runs, the review wait and the cost per merged task, with a `Since` date.

Why now: the bridge already serves this (`GET /api/control/runs/outcomes`, `outcomeTable` in `server/outcomes.js`) and the client already has `outcomes()`, but nothing in `src/` calls it; the owner can read it only with `npm run run-lane -- --outcomes` in a terminal. The owner picks which lane gets which brief every day, and the room has the answer one click away.

Size: small.

Files: `src/ui/panels/MetersPanel.jsx`, a pure formatter in `src/ui/panels/format.js` (or reuse `formatOutcomes` from `src/briefs/run.js`), the mock in `src/control/mock.js`, tests, and `architecture/ROOM.md`.

Main risk: small samples and ungraded merges make a rate look surer than it is. Each rate needs its count beside it (`3 of 4`), and a lane whose runs report no cost must read `not reported`, as the command line already does.

## 5. A summary of what happened while the owner was away

What the owner gets: when the page comes back after being hidden or idle for more than a set time, one card lists what changed meanwhile: runs that finished and failed, branches waiting in Reviews, orchestrators waiting for the owner, and the spend since. Each line opens the right panel.

Why now: the owner steps away while a queue or a team runs, and on return has to read the failure tray, Needs you, Reviews, the transport and the chat tabs one by one. The pieces exist (`onPageVisible` in `src/ui/pageVisibility.js`, `IDLE_AFTER_MS` in `src/ui/idleView.js`, the failure tray, `client.costs()`), but nothing joins them.

Size: medium.

Files: a new pure `src/ui/awayDigest.js` (fold the activities and run notices since the last look into lines), a small card component under `src/ui/`, its mount in `src/ui/Hud.jsx` or `src/Stage.jsx`, `src/storage.js` for the last seen time, tests, and `architecture/ROOM.md`.

Main risk: it repeats what the failure tray and Needs you already say. It should be a short index that links to them and closes for good with one click, not a third copy of the same rows. It must not appear in a replay.

## 6. Run a failed task again from Needs you

What the owner gets: a `Run again` button on each Needs you row and failure tray row that opens Dispatch with the same brief or task, the same lane or another idle one picked, and a choice to continue from the failed branch.

Why now: Needs you offers only Open and Dismiss, so a retry means finding the brief again in Dispatch and picking a lane by hand. The runner already supports `--continue-from` and a later success clears the failure row, so the button closes a loop that is already half built.

Size: small to medium.

Files: `src/ui/panels/DispatchPanel.jsx` (the Needs you rows and a prefilled form), `src/ui/failureTray.js` for the tray row, `src/ui/panels/runs.js` for the start call, tests, and `architecture/ROOM.md`.

Main risk: a retry of a failure that is not random (a bad brief, a quota) burns quota again. The confirm card should show the failure reason, and a row already stopped by the repeated-failure rule should default to another lane.

## 7. Hold new starts

What the owner gets: one switch, `Hold new starts`, that lets running lanes finish but refuses every new lane run, queue task and sub start from orchestrators until the owner lifts it, with a yellow `On hold` mark on the transport. Optionally the hold turns on by itself when today's reported spend passes a line the owner sets.

Why now: the owner can stop everything (`Stop everything`, `client.stopTree`), but there is no gentle stop. When the owner wants to review, leave for the night or saw an orchestrator go the wrong way, the only choices are to kill work in flight or to let it start more. The meters already sum today's cost, but there is no budget editor.

Size: medium.

Files: `server/runs.js` (`startRun` and the `POST /api/control/runs` route refuse with 409 and a plain reason while held), `server/orchestrators.js` for sub starts, `server/project-settings.js` to keep the hold across a restart, `src/control/client.js` and `src/control/mock.js`, a switch in `src/ui/Transport.jsx` or the Control drawer, tests, and `architecture/LIVE.md`.

Main risk: the hold must take the owner credential and an orchestrator must never lift it, or it is no guard at all. An orchestrator refused mid plan must get a clear room message so it waits instead of retrying in a loop. The spend line is only as good as the cost reports: subscription harnesses report no cost, so the switch must say which lanes it cannot see.

## 8. Who touched this file

What the owner gets: a click on a file row in an open card shows which agents read, wrote or edited that file in this page session, newest first, with the run and a link to that lane's conversation.

Why now: with several lanes in one tree, the owner often asks why a file changed and which lane did it. The room draws each touch as a tunnel and a star, but once the star is gone the only way back is to scrub a replay or open each lane's conversation in turn. Nothing in `src/ui/` keeps a per file history.

Size: medium.

Files: `src/model/state.js` (a small bounded list of touches per file, beside `workByRun`), a new pure `src/ui/fileHistory.js`, the click in the card code under `src/engine/` and a panel in `src/ui/Inspector.jsx`, tests, and `architecture/ROOM.md`.

Main risk: memory and clicks. At 200,000 files the history must be capped per file and in total, like the parser's learned paths. A click on a card already holds the camera, so the history needs its own target (the file row) so the current camera behaviour does not change.

## The two I would build first

1. The desktop notice (suggestion 1). It is small, it uses signals the room already computes, and it fixes the most costly gap for an owner who is not looking at the tab: a lane that waits or fails unseen wastes the most time of anything on this list. It touches `src/Stage.jsx`, so it belongs on the `claude` lane.
2. The overlap warning (suggestion 2), starting with the plain file overlap. Parallel lanes are what the room is for, and today a clash is found only at merge time, after the work is done. The data is already in the reviews list, so the first step needs no new git calls, and the real conflict check can follow once its cost is measured.

The lane report card (suggestion 4) is the smallest of all and would make a good warm up brief for a coder lane, since the route and client call already exist.
