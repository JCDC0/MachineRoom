# Orchestrator guide

Since 2026-12-03 the orchestrator is Claude Code (Opus 5.6), in the main checkout `C:\GitHub\MachineRoom`, again. Antigravity (Gemini 4 Neon High) held the role from 2026-11-30 to 2026-12-03 and spent too much of its usage on it. The owner's word: running AGY as a lane under another orchestrator is fine; only a proxy, or Antigravity models used outside the Antigravity app or CLI, risks the account. Claude Code Opus 5.6 High (`claude`) is the senior coder and reviewer lane, and Claude Code Sonnet 5.6 High (`claude2`, `claude3`) are the coder lanes. The orchestrator reviews and merges every branch, writes the briefs, starts the worker lanes, checks UI branches by eye and reports to the owner. It is the only agent that works in the main checkout.

Start a session with Claude Code (Opus 5.6) in `C:\GitHub\MachineRoom`. First message: "You are the MachineRoom orchestrator. Read docs/agents/ORCHESTRATOR.md and docs/agents/OWNER.md, then docs/agents/ARCHITECTURE.md and docs/agents/PLAN.md, then tell me what is running, what waits for review and what you will do next."

How to read this file: `Where things stand`, `Rules`, `Session start` and `The loop` first, every session. The other sections are looked up when their step comes. Each rule is in one place only. Who held the role when, and the lessons that no longer apply, are in `history/ORCHESTRATOR-ARCHIVE.md`.

## Where things stand

Rewrite this section at every merge and before you end a session. Keep it under ten lines: what is pushed, what is unpushed, what runs, what waits on the owner, what is next.
- 2026-12-20: the orchestrator is Claude Code (Opus 5.6 since 2026-12-23). Fleet (the owner's word, 2026-12-20): `agy2` and `agy3` on Gemini Helium High (`gemini-helium-high`), and `agy` on Helium XHigh; Hydrogen is retired from the lanes and Helium is in the model list. The owner's ChatGPT trial ended, and the Codex app and its CLI were uninstalled at the owner's word on 2026-12-12, so no Codex lane can run; never native lanes.
- 2026-12-21: the owner added `agyopus`, a short-lived AGY lane on Antigravity's Claude pool (`claude-opus-5-5-medium`, worktree `.worktrees/agyopus`). That pool runs out fast, so it gets light read-only briefs only: feature suggestions, design notes and reviews, writing one document per brief. It ran P1037 (the feature list) and then ran out of AI credits on P1041 (429 RESOURCE_EXHAUSTED, "credits balance is too low"), so it is retired (`"retired": true`); the Gemini lanes were not affected.
- The owner chose Design A for Security Finding 1 and answered its four decisions; they are in `OWNER-AUTH.md` ("The owner's decisions") with the pairing contract. Owner rights now need the `X-MachineRoom-Owner` credential on every owner route; orchestrators and lanes keep their own tokens and cannot pass a check command or start a lane in Bypass.
- Low left open: `projectSessionIds` in `server/index.js` (review 123); pruning needs each session reader to say what it still lists.
- Start a lane from the main checkout, a few seconds apart, in the background: set `MACHINEROOM_RUNS` to `%LOCALAPPDATA%\MachineRoom\testbench` and `MACHINEROOM_LANES_DIR` to `docs/agents`, then `npm run -s run-lane -- LANE BRIEF`. Run one test run at a time. In the Codex sandbox, process tree tests, `os.userInfo()` tests and the ACP tests fail; rerun them outside it. The lane runner sometimes leaves edits uncommitted: commit them to its branch before review.
- Pushed as `9fb5bd17` (2026-12-21), on top of `3722d2ab`: docs audits 16 and 17 and their fixes (P1035, P1036, P1038, P1039, 51 findings), the feature list (P1037, `FEATURES-2026-12.md`; the owner chose the lane report card), the report card in Meters (P1040, checked at 1280x800, orchestrator layout fix `cadc24f0`), test audit 4 and its fixes (P1042, P1043) plus a flake fix (`db803900`), and review 129 (P1041: finding 1 fixed by P1045, 2 and 3 recorded as limits, 4 and 5 fixed by P1044). `6986b14c` passed the full gate (448 files, 11,056 tests) and a clean history audit, and `9fb5bd17` was pushed at the owner's yes; CI run 50824682031 passed on Ubuntu and Windows. Both lanes are idle. The owner chose on 2026-12-22 to keep review 109 #3 as a limit (no chained failover). Still open: the recorded limits in `OPEN-FINDINGS-2026-12.md` and review 129.
- Pushed as `c052b6a6` (2026-12-22, at the owner's yes; CI run 51059097739 passed on Ubuntu and Windows): review 130 (P1046, 5 findings) and test audit 5 (P1047, 6 findings) with their fixes. P1048 keeps the Meters reads in order and was seen at 1280x800; P1049 fixes the record and message of an interrupt that meets a backup and gives a stop 30 seconds. All are fixed but test audit 5 finding 6, left on purpose. `3e1b63c5` passed the full gate (448 files, 11,075 tests, run as two halves with `npm test -- --shard=1/2` and `--shard=2/2` side by side, 7.3 minutes), the build, the pack check and a clean history audit. Both lanes are idle.
- Pushed as `045f70bb` (2026-12-22, at the owner's yes; CI run 51081081777 passed on Ubuntu and failed two tests on Windows that the push did not touch: npm's update notice, fixed by P1051, and a reply that never led to a continued run, cause not proven; P1051 hardened the stop retry and the lock write, and three interrupt tests now print the lane's state when they time out. Pushed on top as `0efd69d4` at the owner's yes; CI run 51096500284 passed on both runners, so if an interrupt test times out again, read the lane state it prints. Run the full suite in two halves, not three: three parts slowed the interrupt tests 2.3 times and one timed out): P1050. A live check found that a room started without a pairing value asked for the owner lists about 750 times a second; it now makes 6 owner requests while it loads and then none, counted in a live room. `53b08345` passed the full gate (448 files, 11,083 tests), the build, the pack check and a clean history audit. Waits on the owner: `Hud.jsx` opens Settings by itself after an owner refusal, also in a room with no unlock form. Lesson: check a view-only live room and count its requests, not only `?simulate`.
- 2026-12-23, at the owner's word before the room is used on another project: the Claude lanes, the orchestrator lane and the `opus` and `sonnet` names moved to Opus 5.6 and Sonnet 5.6 (5.5 stays in the list; Antigravity offers only 5.5). Settings stays closed in a room with nothing to unlock (P1052), a Claude lane uses its `--reasoning` level (P1055). Review 131 by Opus 5.6 (P1053): 3 findings, all fixed (P1056); the High one was the room's own `git status` leaving `.git/index.lock` behind. App audit 1 by Sonnet 5.6 (P1054): 22 findings, 20 fixed (P1057, P1058 and one by hand); 10 (repeated lane reports in the Main chat) and 15 (cards over agent names) wait on the owner. The Claude program must be signed in (`claude auth status`) before a Claude lane starts.
- Pushed as `3ca49a5e` (2026-12-26, at the owner's yes, after a clean full gate): the 2026-12-23 work above and the cause of the interrupt test timeouts since 2026-11-29. A stop left the dead run's project lock, Windows gave its pid to another program within two seconds, and the continuation was refused; `--stop` now removes that lock. Each of those test failures had also started a real Claude session, 13 in all; the interrupt tests now use a fake orchestrator. CI run 51902117699 failed one test on both runners (`git-untrusted-folder.test.js`), because GitHub's machines trust every folder in the system git config; the test now ignores the machine's git config, and that fix waits for a push. No lane runs.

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
- `claude` (Opus 5.6 High, `--mode auto`) reviews each merged batch as a numbered review before the owner is asked for a push, and you read each finding back against the code.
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

1. The sub orchestrator (`claude`, Opus 5.6 High, `--mode auto`) reviews the merged batch: a Q brief with the merge diffs, at most 10 findings in a new `AUDIT-...-REVIEW-N.md`. Read each finding back and brief the fixes to `claude2` or `claude3` (Sonnet 5.6 High).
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
- Give reviews, audits, brief decomposition and `Stage.jsx` / `App.jsx` work to `claude` (Opus 5.6 High, `--mode auto`), and parallel coding briefs to `claude2` / `claude3` (Sonnet 5.6 High, `--mode auto`). Join output-heavy commands with `| Select-Object -Last 5`: a passing check needs one line.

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
| Lead orchestrator (main checkout) | Claude Code, Opus 5.6 (again since 2026-12-03; Antigravity Neon High 2026-11-30 to 12-03) | planning, rules, briefs, `docs/agents/**`, merges, by-eye checks, versions |
| `claude` (`.worktrees\claude`) | Claude Code, `claude-opus-5-6`, high (`--mode auto`) | senior coder and reviewer: reviews, audits, defect triage, brief decomposition, `Stage.jsx` / `App.jsx`, and complex multi-file coding briefs |
| `claude2`, `claude3` (`.worktrees\claude2`, `claude3`) | Claude Code, `claude-sonnet-5-6`, high (`--mode auto`) | coders: parallel coding briefs, test fixes and audit implementation (`Stage.jsx` and `App.jsx` forbidden) |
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
