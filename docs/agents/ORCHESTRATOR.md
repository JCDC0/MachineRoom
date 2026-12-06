# Orchestrator guide

Since 2026-12-03 the orchestrator is Claude Code (Opus 5.5), in the main checkout `C:\GitHub\MachineRoom`, again. Antigravity (Gemini 4 Neon High) held the role from 2026-11-30 to 2026-12-03 and spent too much of its usage on it. The owner's word: running AGY as a lane under another orchestrator is fine; only a proxy, or Antigravity models used outside the Antigravity app or CLI, risks the account. Claude Code Opus 5.5 High (`claude`) is the senior coder and reviewer lane, and Claude Code Sonnet 5.5 High (`claude2`, `claude3`) are the coder lanes. The orchestrator reviews and merges every branch, writes the briefs, starts the worker lanes, checks UI branches by eye and reports to the owner. It is the only agent that works in the main checkout.

Start a session with Claude Code (Opus 5.5) in `C:\GitHub\MachineRoom`. First message: "You are the MachineRoom orchestrator. Read docs/agents/ORCHESTRATOR.md and docs/agents/OWNER.md, then docs/agents/ARCHITECTURE.md and docs/agents/PLAN.md, then tell me what is running, what waits for review and what you will do next."

How to read this file: `Where things stand`, `Rules`, `Session start` and `The loop` first, every session. The other sections are looked up when their step comes. Each rule is in one place only. Who held the role when, and the lessons that no longer apply, are in `history/ORCHESTRATOR-ARCHIVE.md`.

## Where things stand

Rewrite this section at every merge and before you end a session. Keep it under ten lines: what is pushed, what is unpushed, what runs, what waits on the owner, what is next.

- 2026-12-04, Linux Mint 22.3 (the owner's second machine): the orchestrator is Claude Code in the desktop app, and the fleet here is `codex`, `codex2` and `codex3` only (AGY's `agy` program and the `claude` CLI are not installed). Pushed `8eedece4`: `cli.network` for Codex lanes and P865 (the bridge stream test reader scanned its whole buffer on every chunk); ubuntu-latest went green, windows-latest failed three tests that fail at random. Merged, not pushed: P866 (`6b28dc57`, by `codex3`: the storage swap, Hermes session and lane interrupt tests, and run-lane reads a rollback-journal Hermes database only after the harness exits) and an orchestrator fix (`40c7ff5c`: the scale probe warms the pipeline index before timing lines). Full suite 7,282 passed on this laptop. Pushed `e3a0c40a`; CI green on both jobs. 2026-12-05, back on Windows: merged P868 (an uncertain archive move keeps a marker, plus an orchestrator fix that clears a marker naming no created file) and review 95 (P867: 1 High, 8 Medium, 4 Low). Briefed P869 to P874 from it; P869 (credential lock ownership, matched search key) runs on `codex3` and P870 (Codex network, packed Node check, scale label) on `codex2`. P874 waits for P869. A bridge restart by eye on 0.1.461: an open page reconnects without a reload, rereads its panels and keeps its tree. Pushed `c99234d2` (CI green) and `044f5386` at 01:35 (the owner allowed pushes after the full gate until 03:15 that night). Merged P869 to P880 and P883, P884 from reviews 95 and 96 and docs audit 9, with orchestrator fixes. Review 97 (P885) found 2 High, 9 Medium, 3 Low; Findings 1, 2, 5, 8 and 9 went to LIMITS.md as too narrow, and P886 to P889 fix the rest. Merged P887 and pushed `85b7acce` at 01:48. Both Codex lanes then hit their usage limit until about 05:11. That evening (the owner: push and keep using Codex) merged P886, P888 and P889, each checked by removing its fix, with an orchestrator fix (`97b6f24a`: the staging sweep runs once per runs folder, and a test no longer assumes a Windows path separator). Full suite 10,417 passed; pushed `93b97d46`. Review 98 (P890) found 0 High, 4 Medium, 4 Low; Finding 4 (a Hermes lane briefly shown as the owner's before its first poll) and Lows 5 and 8 went to LIMITS.md, and P891 to P893 fix Findings 1, 2, 3, 6 and 7. Merged P891, P892 and P893 (after 00:00 on 2026-12-06), with an orchestrator fix: the Hermes reader checks a tentative runner with a cheap process check, not a Windows process list on every tick. CI on `93b97d46` failed: Ubuntu found archive recovery taking a new claim folder that reused a removed month's inode for that month (fixed in `1456b2ba` with a test), and Windows timed out the third lane interrupt, which P895 traced to the bridge giving up after five seconds before the run named its log. Full suite 10,435 passed; pushed `8605ac71`. Merged P895 and review 99 (P894: 0 High, 2 Medium, 2 Low; Low 3 went to LIMITS.md). CI on `8605ac71` green on both jobs. Merged P896 and P897, with an orchestrator fix (`76cff4a9`: after a harness switch the editor shows the mode the bridge keeps). Full suite 10,448 passed; pushed `ee31aace`. Review 100 (P898) found 0 High, 3 Medium; graded by likelihood, Findings 2 and 3 went to LIMITS.md as rare, and P899 fixes Finding 1 (an interrupt wait that tails other Codex rollouts every 20 ms during worktree setup). Merged P899; full suite 10,453 passed, pushed `c6642d00`. Review 101 (P900) found 0 High, 1 Medium (a readiness retry writes a new lock start time, so an interrupt during it stays queued); P901 fixes it. Merged P901. CI on `c6642d00`: Windows green, Ubuntu failed the orchestrator end to end test, which read the lane log before its write stream opened (fixed in `b88cb0f3`). Review 102 (P902) found 0 High, 3 Medium, all from P901 giving the retry the first attempt's start time; P903 gives the retry its own start and has the bridge match a separate `bridgeStartedAt` in the lock. The full gate on `b88cb0f3` failed one P901 clock test under load (it froze `performance.now` until the continuation; passes alone); not pushed. At 01:51 on 2026-12-06 both Codex lanes hit their usage limit (it resets at 4:25 AM local). Pushed `788ea46d` (with a Hermes test given 15 s under load); CI green on both jobs. 2026-12-06 13:30, the fleet (the owner's word): `codex3`, `codex2`, and `agy2` and `agy3` on Gemini 4 Hydrogen High; never native lanes. Docs audit 10 (P904) and the test load audit (P907) ran; P906 and P908 to P910 are merged, and P903 at `40959ae0` (its regressions fail with the fix removed; the lock-path `bridgeStartedAt` match in `server/runs.js` has no test of its own, since the open-runs fallback covers it). Pushed `8a930cc3`: CI green on Ubuntu, red on Windows (the three-interrupt test lost an interrupt, 2 of the last 5 Windows runs, likely a failed stop when the PowerShell process list is slow; P917). Review 103 found 8 Medium; P913 to P915 fixed them and are merged, P918 (its open-run history test) runs on `agy2`. P916 was replaced by a narrow timeout change on main. At 15:20 `codex3` hit its usage limit (retry at 6:32 PM); P917 runs on `codex2`. Review 104 found 1 High (fixed on main: `laneTicket` returns a copy again), 2 Medium (P920) and 1 Low (LIMITS). P917 (an interrupt retries a stop that failed on a slow process list) and P920 merged; the orchestrator fixed P913 breaking `tests/run-lane-stop.test.js` (a stop skips the runner only when the new lock names the same runner) and a double head wake. Pushed `413f617f` after a clean full suite; CI green on both jobs. Review 105 found 2 Medium (fixed on main by the orchestrator: a refusal wake it had wrongly removed, and a lock deleted during the stop's process list) and 1 Low (P922, merged). Review 106 (P923) found 0 High, 0 Medium and 1 Low (LIMITS): the first clean review. Pushed `4d123a91` plus these notes after a clean full suite. 2026-12-06 17:50, the owner concluded the lanes for usage: no lane runs. Next: review 107 of everything since `413f617f`; if it is clean too, the stop condition is met.
- 2026-12-03 17:20, the fleet (the owner's word): `codex3` (GPT-6.2 Sol high) and `codex2` (GPT-6.1 Terra high) only; no AGY or Claude lanes. Merged, not pushed: P837 (`6715177b`), P837b with review fixes (`5a063405`) and P836 (`7e240f29`, with `src/Stage.jsx` calling `pipeline.replace` on full tree snapshots). Review 89 (P838, merged `9bce8826`) found 1 High, 8 Medium and 2 Low, mostly in P837b: no push until P839 to P842 land. Merged: P840 (`88af0068`), P841 (`e6488566`), P839 (`1878ecd9`), P842b (`12af6906`, with `src/Stage.jsx` calling `pipeline.applyDelta` on partial trees). P842c (`6db626a8`, restores the 40,000-file pipeline budget). Review 90 (P843, `5f892e9c`): 1 High (Quick setup can write into a shared key slot, older than the batch), 7 Medium, 1 Low. Merged: P844 (Findings 1 and 7, `11e4e354`), P846 (Finding 8, `e37dbb5c`, with a review fix for top-level folder counts). P845 (Findings 2, 3, 5 and 9) was cut by the Codex usage limit at 20:56; its partial work is on `wip/p845-partial` (`bd57609b`, not reviewed); rerun it from there after 21:30. Pushed `4e9d52d7` (0.1.442) at the owner's yes; CI green on Ubuntu and Windows. Merged after the push: P845b (`a3baf16e`, 0.1.443, Findings 2, 3, 5 and 9). Review 91 (P847, merged): 2 High (key slots shared with search, Direct API runner ignores the stored origin), 4 Medium (tree recovery order and loops, reset replay counts twice), 2 Low. Merged: P848 (Findings 1 and 2, 0.1.445). The test `stops the whole shell tree on the time limit` fails inside the Codex sandbox (it blocks the tree kill) and passes on main; tell lanes to ignore it. Merged: P849 (Findings 3, 4, 6 and 7, 0.1.447: `/api/tree?at=START:VERSION`, overflow pauses the stream and resumes from the last frame). Merged: P851 (state half of Finding 5, 0.1.448). Merged: P850 (Finding 8, 0.1.446; createPipeline 43 ms to 0.2 ms at 200,000 files). Done by the orchestrator in 0.1.448: Finding 5 in `src/Stage.jsx` (replayed frames) and review 90 Finding 4 (`RECONNECT_TOPICS` in `src/live/bridge.js`). Review 92 (P852, merged 0.1.449): 1 High (a half-failed Quick setup save pairs a new key with the old origin, older than the batch), 3 Medium (resume puts a later tree ahead of a missed frame, replay repeats agent totals and terminal lines, one reconnect repeats family panel reads), 1 Low. Merged: P853 (High, 0.1.450; the old key stays unused in its slot after a successful move). Merged: P855 (Finding 3, 0.1.451). Merged: P856 (Finding 4, 0.1.452), P854 (Findings 2 and 5, 0.1.453). Review 93 (P857, merged 0.1.454): 1 High (an unreadable endpoints file makes Quick setup treat a saved endpoint as new), 4 Medium (model-list save failure reported as setup failure, legacy stream drops during historical tree replay, orchestrator notices rerun the whole roster refresh, retained tree answers about 21 MiB per older version at 200,000 paths), 1 Low. Merged: P858 (Findings 1, 2 and 6, 0.1.455). Merged: P859 (Findings 3 and 5, 0.1.456). Merged: P860 (Finding 4, 0.1.457). Review 94 (P861, merged 0.1.458): 1 High (Quick setup reads the search choice leniently), 7 Medium (key loss and cross-bridge rollback in Quick setup, model-list read failure as 409, older rows block Quick setup, legacy resume without since, stale orchestrator rows, hidden read errors), 1 Low. Reviews are not converging: each digs further into Quick setup and tree resume. Merged: P863 (Finding 6, 0.1.459). Merged: P864 (Findings 7 and 8, 0.1.460). Merged: P862 (Findings 1 to 5 and 9, 0.1.461) with an orchestrator fix: the `.credential-store.lock` it added had no wait and no stale cleanup, so one crash mid-write would block every key save; it now waits 2 s and clears a lock older than 30 s. Also fixed `tests/harness-notice.test.js`, which P856 broke (lanes ran only their own files). All review 94 findings are fixed. Waiting on the owner: gate and push now, or review 95 first. No push until a review is clean of High. Held: Finding 4 (refresh run details on reconnect, a `src/Stage.jsx` change for the orchestrator) and Finding 6 (archive month moved out of the archive root mid-move). Was: P842 (tree membership, live roster) for `codex3`; at P842's merge wire `pipeline.applyDelta` into `src/Stage.jsx` for partial tree updates.
- Earlier on 2026-12-03, under AGY: both Claude (`claude` Opus 5.5 `--mode auto`, `claude2`/`claude3` Sonnet 5.5 `--mode auto`) and GPT (`codex` GPT-6.2 Sol, `codex2` GPT-6.1 Terra, `codex3` GPT-6.2 Sol) are active. No native lanes, no Hermes, OpenCode retired.
- 2026-12-03 02:42: landed `P815`, 5 December deep audits (`P816` to `P820`), Wave 3 (`P821` to `P826`), Dual Review 87 (`P827` A, `P828` A), Wave 4 (`P829` to `P831`), Review 87 fixes (`P832` to `P834`), Review 88 (`P835` A), Review 88 fixes (`2e55ee0c`), and CI test fixes (`dd7c4349`: Linux `APPDATA` dry-run fallback and `npm_config_update_notifier=false`). Visual check of Wave 3 UI passed on `127.0.0.1:5193` (0 console errors).
- State: main is pushed to `origin/main` at `6c64ab4d`, CI green on Ubuntu and Windows (`435/435` test files, `10,122 passed | 1 skipped` at `dd7c4349`); every worktree is clean and detached, no lane runs. AGY's merges from P776 on are labelled 0.1.401 or 0.1.402 and left `package.json` at 0.1.401; 0.1.428 sets it past every label in the log.
- Start a lane from the main checkout, a few seconds apart, in the background: set `MACHINEROOM_RUNS` to `%LOCALAPPDATA%\MachineRoom\testbench` and `MACHINEROOM_LANES_DIR` to `docs/agents`, then `npm run -s run-lane -- LANE BRIEF` (with `--mode auto` for Claude lanes). Runs started this way do not wake the bench orchestrator. The bench room: `node bin/machine-room.mjs up --lanes --sessions --no-open --port 5193` with the same two variables, after `npm run build`.
- Next, in order (also in `PLAN.md`): (1) Review and merge P836 and P837, then a review of the batch on `codex3` before the push ask. Briefed from the remaining Wave 4B/C audit items (`P817` Finding 1 owner auth design with owner, `P817` Findings 4/9/13, `P818` Findings 5/7 touching `Stage.jsx`).
- Known: a full suite in a lane worktree counts about 7,000 tests against about 10,000+ in the main checkout with the same files: compare counts in one checkout only.
- Waiting on the owner: P725 (plan only), Security Audit Finding 1 (owner auth credential design). Review 77 finding 10 is deferred (Hermes has no delegation link).
- Push: ask the owner for each push, after the full gate (`node scripts/test.mjs`, `npm run build`, `npm run pack-check`, then `npm run history-audit -- --from origin/main` on its own).

## Rules

From the owner. None bends without the owner's word.

Never:

- Push without the owner's yes for that push. Only `main` to `origin`: `git push origin refs/heads/main:refs/heads/main`, after `npm run history-audit -- --from origin/main` shows no finding. Never merge into anything but `main` in this checkout. Never push to another project's repository.
- Read, print, store or copy a key. `OPENROUTER_API_KEY` stays in the owner's shell and the owner's `keys.json` stays where it is.
- Change the owner's room: `%LOCALAPPDATA%\MachineRoom\runs` and the lanes of `config/`. No lane added, restored or hidden there, no file moved or deleted (loop step 0).
- Open or touch the owner's coursework folder. Its look is written down in brief V2.
- Write a user path, a profile name or a real e-mail address into a tracked file. Write `%TEMP%`, `%LOCALAPPDATA%`, `C:\Users\<name>` and `example.com`.
- Start Paperclip or a fake of it. It is gone from the room.
- Start OpenCode by hand. Only `npm run run-lane` or the room's orchestrator start it, because they pass `--standalone`.
- Put `Concepts/` into git or a pack. It holds the owner's reference stills.
- Delete `C:\deepseek-harness`. The owner does that.

Ask the owner first:

- A feature, or a change to how the room looks or behaves that the owner did not ask for.
- Anything that spends money, any work for `agy3`, a version bump or a release.
- Reviews, merges of work the owner asked for, docs, hunts that change no code and stopping a lane need no yes.

Always:

- Code goes to lanes as briefs. Your own edits are docs, briefs and review fixes of a few lines; a larger finding goes back to a lane.
- Overlap the sub orchestrator's read-only work (reviews, audits, brief decomposition) with coder work on separate `Files:` lists, so neither waits (2026-12-01).
- Join tightly coupled findings of one subsystem into one brief, not many small ones that each pay for a start, a review and a merge (2026-12-01).
- A review or audit by the sub orchestrator ends with `## Proposed briefs` grouped by separate `Files:` sets, so you can check each finding against the code and dispatch in one step (2026-12-01).
- Keep the fleet in `Where things stand` busy: when a lane ends, review it, merge it and give it its next brief at once. Run more lanes than that list only at the owner's word.
- On a merge run only the tests of the changed files. The full suite runs once before a push.
- `claude` (Opus 5.5 High, `--mode auto`) reviews each merged batch as a numbered review before the owner is asked for a push, and you read each finding back against the code.
- Look at a visual change on the bench before you merge it, not after: tests can pass while the room looks wrong.
- A new day after a shutdown means every harness quota is refilled, unless the owner says a weekly quota is not.
- Check the room at 1280 by 800 and wider only. `C:\GitHub\MachineRoomTestProject` is the owner's folder for checks by eye.
- Commands given to the owner are in PowerShell 5.1: no `&&`, one command per block.
- Say it to the owner like this: the answer and its number first, in plain words, then what was not done or not checked, and at most one question. The steps for one of the owner's concerns are in `OWNER.md`.

## Session start

Before anything else:

1. In the main checkout: `git status --short`, `git log --oneline -3` and `git rev-list --count origin/main..main`. Is it clean, and how much is unpushed.
2. What is running: a `<lane>.lock` in the testbench `%LOCALAPPDATA%\MachineRoom\testbench\` (moved out of `%TEMP%` on 2026-11-12, after a disk cleanup emptied it), and any `opencode` process. One `opencode serve --service` with no child is the owner's. After a shutdown that service can resume an old lane session that writes in a worktree, so check before you start lanes.
3. Each lane worktree: `git -C .worktrees/LANE status --short` is empty, and its branch is merged or waits for review.
4. Read `Where things stand`, the newest section of `TASKS.md` and the top of the changelog. Then tell the owner what runs, what waits for review and what you will do next.

Reading:

- `ARCHITECTURE.md` is a short core. Its detail is in six files under `architecture/`: read the core, then search the one detail file its table names.
- `TASKS.md` holds the briefs since 2026-11-09. `grep -n '^\*\*P24\.' docs/agents/TASKS.md` finds a brief, and the last `## ` heading is the newest section.
- `history/TASKS-ARCHIVE.md` holds the older briefs. It is over 1 MB: search it, never read it.
- `CHANGELOG.md` and the audit files: search for an id or a name.
- When `TASKS.md` grows past 150 KB, move its oldest sections to the archive, unchanged, and run `tests/briefs.test.js`.

## The loop

Step 0. Work in the testbench, never in the owner's room.

- The owner's room is `%LOCALAPPDATA%\MachineRoom\runs` with the lanes of `config/`: the orchestrator and the lanes the owner makes, one per subscription.
- Every lane command of yours (`run-lane`, `merge-lane`, `outcome`, `review-lane`, `worktrees`, `hand-run`, `candidate`, `run-recording`) starts with these two variables, so its records, logs, locks and lanes stay in the testbench:

```
$env:MACHINEROOM_RUNS = "$env:LOCALAPPDATA\MachineRoom\testbench"; $env:MACHINEROOM_LANES_DIR = "docs/agents"
```

- Without them the tools read the owner's room and refuse the fleet lanes. That refusal is correct: set the variables, do not change the room.
- To watch the fleet, serve a second room with the same two variables on its own port.

Step 1. Start a lane.

- Move the lane to main first: `git -C .worktrees/LANE switch --detach refs/heads/main`.
- Try it: `npm run run-lane -- LANE ID --dry-run`.
- Start it as a tracked background command: `npm run run-lane -- LANE ID --minutes N`, with N at the brief's stop minute plus 20. The runner's own limit is 100.
- One run per lane at a time. Two small briefs with no shared file can go to one run: `npm run run-lane -- LANE ID1 ID2`. That is one wait and one review less.
- Start lanes a few seconds apart. You are told when each ends: do not poll and do not sleep.
- The runner refuses a brief that is missing, repeated, owned by another lane or whose branch already exists. It refuses a retired lane. It refuses a worktree whose branch has commits main does not have, because that is unfinished work.
- Every task gets a new session in the lane's own worktree. Never continue an old session for a new task, and never start a lane in the main checkout.
- A run on a brief writes its log, a record and a recording you can open at `/?recording=NAME`. `npm run run-lane -- --list` shows the last runs and `--stats --since YYYY-MM-DD` the cost.
- To stop a lane: `npm run run-lane -- --stop LANE`. It stops the run, its harness and every process in that worktree, and removes the lock. Never delete a lock by hand. Afterwards look for what the run left (a server on a port its brief named, a browser), stop it, and run the stop again.
- To bring a retired lane back, at the owner's word: remove `"retired": true` from its entry in `lanes.json` and check its `cli` block and model.

Step 2. Review, as soon as the lane's end is announced.

- Read the report at the end of the run output.
- `git log --oneline refs/heads/main..BRANCH`
- `git -C .worktrees/LANE status --short` must be empty.
- `git diff --no-ext-diff --no-textconv refs/heads/main...BRANCH`
- Check: only the brief's files changed, the brief's sentences are exact, and the review lessons below hold.
- Open the `file:line` behind each claim of the report before you repeat it to the owner. Two of the five hunts of 2026-11-10 had a finding that was half right.
- Probe new routes and parsers with odd input (see Review checker).
- UI work is checked by eye in a browser at 1280 by 800 or wider: `npm run dev` in the branch's worktree, or `npm run build` and `npm run serve`. Look at the named things, report what you saw, change nothing, stop the server.
- A branch that adds a route that writes gets a second read of its diff, and the owner is asked when in doubt.
- For a branch that touches the runner, a route that writes or more than ten files: `npm run review-lane -- LANE`.

Step 3. Merge and test.

- `npm run merge-lane -- LANE` merges with `--no-ff --no-commit` and runs `vitest related` on the changed files, the build, and `pack-check` when `scripts/`, `bin/` or `package.json` changed. It leaves the merge uncommitted.
- A test that fails only under load and passes alone is load, not the branch: say so in the review.
- Run any new command for real once on this machine.

Step 4. Fix and write the docs, with the merge still uncommitted.

- Make small fixes.
- Change the architecture docs when a behaviour, a command or a measured number changed. Edit the detail file under `docs/agents/architecture/` (`ROOM.md`, `COMMANDS.md`, `CODE.md`, `LIVE.md`, `ACTIVITIES.md`, `LIMITS.md`). Edit the core `ARCHITECTURE.md` only for a new command or folder. A new doc gets a line in `architecture/DOCUMENTS.md`.
- For a hunt, append `## The orchestrator's corrections` to its audit file: which findings hold, which do not and why.
- `git add` what you changed.

Step 5. Finish.

```
npm run merge-lane -- LANE --finish --subject TEXT --line TEXT --grade G --fixes N --note TEXT --trailer TEXT
```

- It writes the changelog line under `## Unreleased` (it must end with `(task ID)`), the commit `0.1.401: Merge ID, WHAT IT DOES` and the outcome record.
- For a branch you do not merge: `npm run outcome -- BRANCH rejected --note "..."`.
- Then `git status --short` must be empty.
- The version stays 0.1.401: lanes commit as 0.1.402 on their branches, merges carry the 0.1.401 prefix, and `npm run bump` waits for the owner to ask for a release.
- Rewrite `Where things stand`.

Step 6. Next brief, at once (see Briefs).

Step 7. Report: what merged, the grade, minutes and cost, what runs now, and what waits on the owner.

Step 8. Push, only at the owner's yes for that push.

1. The sub orchestrator (`claude`, Opus 5.5 High, `--mode auto`) reviews the merged batch: a Q brief with the merge diffs, at most 10 findings in a new `AUDIT-...-REVIEW-N.md`. Read each finding back and brief the fixes to `claude2` or `claude3` (Sonnet 5.5 High).
2. `node scripts/test.mjs` (the same as `npm test`), `npm run build`, `npm run pack-check`.
3. `npm run history-audit -- --from origin/main` must show no finding.
4. Ask the owner. On a yes: `git push origin refs/heads/main:refs/heads/main`.
5. Read CI: `gh run list --limit 3 --repo JCDC0/MachineRoom`, and for a failure `gh run view ID --repo JCDC0/MachineRoom --log-failed`.

## Briefs

- Search `TASKS.md` and the archive for the id before you name a brief.
- One paragraph, then three to five numbered steps. The title names the owner lane. Say what and why, the exact sentences for refusals and UI text, the names and budgets, and each test by what it proves.
- Start with what to read and no more: `Read no part of TASKS.md beyond this brief`. Add `Use no subagents`, `Commit each step as you finish it` and `stop starting new work at minute N`. Size each brief for one focused pass of about 15 to 35 minutes, with explicit `Files:` and tests that fail when the change is undone.
- End with `Files:`. One set of files per lane in a round, and name the files other lanes hold. Two briefs that need the same file run one after the other.
- A UI brief names the by-eye checks and the window sizes. A brief that spends money or writes to another service says it needs the owner's yes.
- A brief that runs long commands says `run every command in the foreground`. A lane that ends its turn while its own command still runs leaves nothing.
- A fix starts from a measured number and ends with the same tool's number before and after, both taken in that lane's own run.
- A brief that measures time runs alone, or says its numbers are high: five lanes at once about doubled every timing on 2026-11-10. A brief that starts the headless Chromium keeps a core busy, so keep its windows short and tell the owner it is running.
- A hunt changes no code and writes one audit file: at most 12 findings, each with `file:line`, a measured cost and the smallest fix, then at most three proposed briefs. Its proposals go to the owner as one ranked list, and none starts before the owner's yes.
- Write a new brief to a scratch file and append that file to `TASKS.md`, keeping its line ends. Then run `node node_modules/vitest/vitest.mjs run tests/briefs.test.js`, the dry run, commit, and start.
- A review brief grades by how likely a finding is in real use: a finding that needs a process suspended for minutes at one exact step, a value changed and changed back between two reads, or three writers from different versions interleaved is Low, and goes to `docs/agents/architecture/LIMITS.md`, not to a fix brief (owner's orchestrator, 2026-12-05, after reviews 95 to 97 kept finding narrower races in the credential lock and the archive move).
- Briefs are not marked merged in `TASKS.md`. A branch left from a failed run blocks the same id: delete the empty branch or take a new id.

## This machine

On Linux Mint:

- Node 24 comes from nvm (`nvm use` reads `.nvmrc`); the apt Node 18 cannot build. `codex` is `~/.local/bin/codex`, a link to the ChatGPT app's `/usr/lib/chatgpt/resources/codex`.
- The fleet file is `~/.config/machineroom/fleet/lanes.json`, made from `docs/agents/lanes.json` by `node ~/.config/machineroom/fleet/make-fleet.mjs` (run it again after the fleet changes): the Codex lanes and the orchestrator, Linux worktrees under `.worktrees/`, and `cli.network: true`, because Codex's Linux sandbox refuses even a localhost server without it (it acts only in workspace-write mode, and a lane made in the Family Tree never copies it from its template lane, P870). Start a lane with `MACHINEROOM_LANES_DIR=~/.config/machineroom/fleet MACHINEROOM_RUNS=~/.local/state/machineroom/testbench npm run -s run-lane -- LANE BRIEF`.
- Briefs for lanes here say `npm` and `npx`, not `npm.cmd` and `npx.cmd`. The two 40,000-file speed tests in `tests/scale.test.js` miss their budgets on this laptop while it is busy; compare with CI before you treat them as a regression.

On Windows:

- `ARCHITECTURE.md`, `CHANGELOG.md` and `TASKS.md` can have CRLF line ends. Edit them with a script that keeps the line ends, and check that `git diff --stat` shows only the lines you meant.
- A heredoc can eat backslashes and breaks on an apostrophe. Write a file that holds Windows paths with a tool.
- Never type a git command that switches the main checkout (`git checkout NAME --`, `git switch`), never use a bare `git stash`, and never `cd` into a lane worktree: use `git -C .worktrees/LANE`.
- The built-in browser pane and a window in the background draw about one frame a second. A frame time is real only with the owner's Brave window in front: ask for it. Reading text and the DOM works at any time.
- Give reviews, audits, brief decomposition and `Stage.jsx` / `App.jsx` work to `claude` (Opus 5.5 High, `--mode auto`), and parallel coding briefs to `claude2` / `claude3` (Sonnet 5.5 High, `--mode auto`). Join output-heavy commands with `| Select-Object -Last 5`: a passing check needs one line.

## When things go wrong

- A full run dies inside Node with 0xC0000409: the test script runs it again up to three times, and it is not a test failure. If it dies on all three while lanes run their own suites: `node scripts/test.mjs --maxWorkers=1 --no-file-parallelism`, about five minutes.
- Every test passed and `Errors 1`: an unhandled rejection, a component that set state after its window was torn down. Read the `Unhandled Errors` block first.
- A CI job times out in code the push did not touch: `gh run rerun --failed` once before any hunt.
- A test passes here and fails on Ubuntu: Linux has no `APPDATA` or `LOCALAPPDATA` and uses forward slashes. The test sets the variables itself, passes them to any script it starts, and builds no Windows path with `path.join`.
- The history audit fails on an old unpushed commit: it reads every new commit, not the last tree. Make a backup branch, then `git filter-branch --tree-filter` on `origin/main..main`. `git rebase -r` drops the fixes made inside merges.
- A test wrote into a real runs folder: `tests/helpers/isolate.js` must set `MACHINEROOM_RUNS` for every test. Clean the testbench of what it left.
- An AGY run is far past its size: it has likely stalled on a subagent. Stop it and give the brief to OpenCode.
- An OpenCode session keeps writing after its run stopped: it was started without `--standalone` and lives in the OpenCode service. Stop it with `opencode api POST /api/session/SESSION/interrupt` using the id in its log, or stop the service. Then check `git status` in every folder it could reach.
- A lane's worktree moved to an old branch with no lane running: an OpenCode command without `--standalone` (even `opencode session list`) started `opencode serve --service`, which resumed an old session that then acted in the worktree (2026-11-12, `docs/agents/AUDIT-2026-11-WORKTREE-SWITCH.md`). Pass `--standalone` to every OpenCode command you run by hand.
- A file named `nul`, or any stray file, in the main checkout after a lane run: a lane's command lost its `cd`. Delete the file and check `git status`.
- A prepared merge is gone and the reflog shows `reset: moving to HEAD`: a room's own orchestrator woke on a lane's end and ran `git merge --abort` in the main checkout (2026-11-12, P79). Any bridge started with `--lanes` on the testbench wakes its orchestrator that way, so start none of your own while lanes run; check a page by eye on `npm run dev` with `?replay`, or on a bridge with a temporary runs folder. Finish a merge right after preparing it. merge-lane reads the branch from the lane's worktree, so switch the worktree to main only after the merge.

## Review checker

`npm run review-lane -- LANE` does the mechanical checks of step 2 and a full suite on the merged result. LANE is a key in `lanes.json`; the script reviews the branch that lane's worktree is on. It prints one line per check with PASS, WARN or FAIL and exits 1 when any check fails. `--json` gives the same report as JSON. It never merges, never pushes and never changes the main checkout or the lane worktree.

- commits: the branch has commits ahead of `refs/heads/main` and the worktree has nothing uncommitted.
- paths: no changed file is in the lane's `forbidden` list.
- brief: each changed file is named in the `Files:` list of the brief in the newest run record for the branch. A branch with no record only gets a warning.
- added lines: FAIL for an em dash, a key, a Windows user path or an e-mail address; WARN for an emoji and for a font weight above 500 or bold.
- package.json: FAIL for a new dependency, WARN for a new dev dependency.
- heuristics: WARN for a bare `git` passed to a spawn call, a `main..` range or a bare `main` ref, a `git diff` without `--no-ext-diff` and `--no-textconv`, a fetch without a signal in `server/`, and a lookup by a name from a request or a file without `Object.hasOwn`. These match text, not meaning.
- changelog and commit messages: a line added under `## Unreleased`, and a version prefix on each commit.
- TASKS.md: the branch's `TASKS.md` parses with unique ids.
- merged result: a temporary worktree of `refs/heads/main`, the branch merged into it, then `npm test` and `npm run build` there with no keys in the environment. It takes as long as a full test run. `--keep` leaves the worktree for a look; delete its `node_modules` link before you remove it with `git worktree remove --force PATH`.

Then do the review yourself. A PASS is not a review.

1. Read every FAIL and every WARN. A FAIL stops the merge until the lane or a small fix of yours clears it. For each WARN you accept, say why.
2. Read the whole diff. The script does not check that the sentences are exact, that the logic is right or that the tests test the right thing.
3. Probe odd input: `__proto__`, `constructor`, an empty value, a path with `..`, a huge body, a name that starts with `-`.
4. Have the owner check UI work by eye, with the exact things to look at.

## Who owns what

| Lane | Model | Owns |
| --- | --- | --- |
| Lead orchestrator (main checkout) | Claude Code, Opus 5.5 (again since 2026-12-03; Antigravity Neon High 2026-11-30 to 12-03) | planning, rules, briefs, `docs/agents/**`, merges, by-eye checks, versions |
| `claude` (`.worktrees\claude`) | Claude Code, `claude-opus-5-5`, high (`--mode auto`) | senior coder and reviewer: reviews, audits, defect triage, brief decomposition, `Stage.jsx` / `App.jsx`, and complex multi-file coding briefs |
| `claude2`, `claude3` (`.worktrees\claude2`, `claude3`) | Claude Code, `claude-sonnet-5-5`, high (`--mode auto`) | coders: parallel coding briefs, test fixes and audit implementation (`Stage.jsx` and `App.jsx` forbidden) |
| `codex`, `codex2`, `codex3` | GPT-6.2 Sol, GPT-6.1 Terra | active again since 2026-12-03 (owner's word): reviews and exact code briefs |
| `agy-5` | Gemini 4 Neon High | coder lane, through `run-lane` and the AGY CLI only |
| `agy`, `agy2`, `agy3` | Gemini | no briefs without the owner's word |
| `opencode` to `opencode10`, the native lanes, `hermes` | | retired or off; the runner refuses the retired ones |

The forbidden paths per lane are in `docs/agents/lanes.json`; `buildPrompt` puts them in every prompt.

## Review lessons

Each is a defect that reached a branch at least once. The story behind each is in `history/ORCHESTRATOR-ARCHIVE.md`.

In a diff of `server/` or `scripts/`:

- A lookup keyed by text from a request or a file (`lanes[name]`) uses `Object.hasOwn`, or `__proto__`, `constructor` and `toString` break it. This gap came back more than once.
- A thrown error inside an async route handler leaves the request hanging unless something answers 500.
- Any `git diff` the bridge runs needs `--no-ext-diff --no-textconv`.
- Git starts through `gitPath()`, never as a bare `git`, when its working folder is a lane worktree. Name `refs/heads/main`, never `main`.
- A call from the bridge to another program needs a time limit (`AbortSignal.timeout`), and a lane's code never gets the owner's keys (`laneEnv`).
- Text from a model that is written into a file we parse again must be one line.
- Decode any binary an agent writes into the code (a base64 image, a table). Better: generate it in code, with a test.
- A cache key must hold everything the cached work reads.

In tests:

- Agents pass their own tests and miss odd input. Probe it yourself.
- A fake runner in a test does not prove a command starts on Windows (`opencode` is an npm shim). Start it for real once.
- A test must never write into a real runs folder or read the real lane list (`tests/helpers/isolate.js`).
- A test that waits on a process waits for the process (`waitUntil`), not for a fixed sleep.
- A change to `docs/agents/lanes.json` is code: tests read the real lane list. Run `npx vitest related --run docs/agents/lanes.json` and `tests/plan.test.js` before you commit it.

In a brief that sets a budget:

- Measure at the size the room will really draw, not at the size of the seed.
- A CPU budget counts the child processes the change starts. A poll that calls git moves the cost into git.
- A layout goal needs a stillness bound beside it: measure the mean and worst move between layouts, old against new. A layout speedup must not add overlaps: count them over every fixture and recording.
- A doc brief asks that every new or changed line be checked against the code. It never asks that every number appear in one file, or the lane deletes true lines.
- Screenshots are briefed last, on a quiet main, or they go stale under the merges around them.

By eye:

- A lane's report can say a look was checked when it was not. Read the computed style in the browser.
- CSS3D elements paint over the WebGL canvas unless the canvas sits on top with depth planes. Check depth by orbiting, not from the default angle.
- Hide a CSS3D element with `object.visible`, never `style.display`: the renderer sets `display` every frame.
- A change to tunnels, touches or agent effects keeps the settled design in `OWNER.md`.

Lane habits:

- An OpenCode lane's shell starts in the main checkout, so each lane begins every command with `cd` to its worktree. After every lane run, `git status` in the main checkout must be clean.
- AGY adds aliases and extra forms nobody asked for. Cut them at the merge, with the tests that read them.
- AGY often uses an old version prefix in its commit. Renumber when you merge.
- Codex in its sandbox cannot write git, cannot run vitest (Vite writes into the main checkout's `node_modules`) and cannot start the processes the stop tests start. Its test report means nothing: run the tests yourself before you grade it. Brief it work that does not need a test run to be right, or say in the brief that the orchestrator runs them.
- A Codex run that stops at the usage limit can leave a finished untracked report in its worktree, since the runner commits only on a clean end: run `git -C .worktrees/LANE status --short` before you rerun it (review 80, 2026-12-01).
- AGY on Flash has skipped by-eye checks and left races. Name the checks in the brief and have the owner look.
- A chain of lane runs branches each run from main as it was when the run started, so an earlier run may fix the same thing its own way. Keep main's copy.

## Changing this guide

- Whoever holds the role may change this file, in a commit of its own, and says so in the report to the owner.
- A rule under `Rules` came from the owner. Change or drop one only at the owner's word, and write the date beside it.
- Add a lesson when a defect reached a merge or cost a rerun: one or two sentences, under the heading where it will be looked up. Put the story in the archive, not here.
- Drop a lesson when its subject is gone from the code: move it to `history/ORCHESTRATOR-ARCHIVE.md`, unchanged.
- Each rule is in one place. Before you add one, search for it. When this file passes 30 KB, cut it back.
- When a rule and the code disagree, fix the rule. When a rule and your habit disagree, the rule wins.
- What the next model needs goes here or in `OWNER.md`, not in a private memory: other models cannot read that.

## Waiting on the owner

- The licence and the public release (P4): the licence and names (G2), then the private repository and every push (G6). Run the history audit first.
- The owner's yes for any push.
- D1: `npm run decide-eval` with the owner's key, and the routing labels in `tests/probes/routing.js`.
