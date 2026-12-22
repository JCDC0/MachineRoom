# Review 131: a normal day on another project

Findings: 3. Highest severity: High.
High: 1. Medium: 1. Low: 1.

Read-only review for P1053 at `e1f0c7f9`, by Claude Code (Opus 5.6). Part 1 is `git diff c052b6a6 HEAD -- src server scripts`, and it gave no finding. Part 2 follows a normal day on a project that is not MachineRoom. All three findings are older than the diff. What `architecture/LIMITS.md`, `OPEN-FINDINGS-2026-12.md` and reviews 129 and 130 already hold is not repeated.

Findings 1 and 2 have the same cause and one fix, but they fail in different ways, so they are listed apart.

## Findings

1. **High: a repository read that passes 10 seconds can leave `.git/index.lock` behind, and then every git write in the owner's project fails until the file is deleted by hand.**
   Status: fixed by P1056.
   `server/git.js:224` (the `git status` of `GET /api/git`), `server/git.js:87-114` (`defaultGitRunner`, the timeout and the environment), `server/git.js:7` (`GIT_TIMEOUT_MS`, 10 seconds), `server/programPath.js:48` (`gitEnv`).
   A plain `git status` takes `.git/index.lock` for its last part, so that it can save the refreshed index. Git calls this an optional lock and has a switch that turns it off for background readers (`--no-optional-locks`, or `GIT_OPTIONAL_LOCKS=0`). The bridge never sets it. On Windows a timeout in `execFile` ends git at once, so git cannot remove its lock.
   Failing sequence:
   1. The owner opens the room on a very large project, or on a large one that is not in the disk cache yet, such as after a restart.
   2. The page asks for `/api/git`, and `git status` takes more than 10 seconds. The page asks again every 60 seconds and at each run end.
   3. One of the timeouts ends git while it holds the lock. The room says `Could not check for uncommitted changes.`
   4. The owner, a session or a lane runs `git add`, `git commit` or `git switch` in the project. It fails with `Unable to create '.git/index.lock': File exists.` It keeps failing after the room is closed.

   What the owner sees: their own git stops working in their project, and nothing in the room says why.
   Confirmed on small repositories with a shorter limit: scripts in the temp folder called the shipped `readGitState` and `defaultGitRunner` with only the status timeout lowered. On 30,000 files in 3,000 folders a status took 137 ms and held the lock for 10 ms of it, and 4 of 43 timeouts left the lock behind. In a separate run on 30,000 files in 300 folders, 1 of 41 tries left it, and the next `git add -A` failed with the message above. The real 10 second limit was not reached in a test. A project whose status is always under 10 seconds is not affected.
   Fix: set `GIT_OPTIONAL_LOCKS: '0'` in the environment of `defaultGitRunner` in `server/git.js`. Git still takes the locks that a switch or a new branch needs, because those are not optional. `server/runs.js:192`, `server/orchestrators.js:176` and the status reads in `server/reviews.js` run a plain `git status` with the same environment, so setting it in `gitEnv` covers them all. A test can assert the environment.

2. **Medium: the room's background repository read makes the owner's own `git add` or `git commit` fail now and then.**
   Status: fixed by P1056, with the panel polls paused in a hidden tab.
   `server/git.js:224`, `src/Stage.jsx:1050` (every 60 seconds while the page is visible, and on each `git` notice), `src/ui/RepositoryPanel.jsx:76` (every 60 seconds, also in a hidden tab), `src/ui/Inspector.jsx:318` (every 10 seconds while the git card is selected, also in a hidden tab).
   This is the lock of finding 1, with no timeout needed. The answer is cached for one second only (`server/git.js:9`), so reads that do not fall together each start a `git status`, and a second tab adds its own.
   Failing sequence:
   1. The owner leaves the room open and works in a terminal, or a session commits in the project.
   2. A poll or a run end starts `git status`, which holds `.git/index.lock` for a moment.
   3. The commit starts in that moment and fails with `Unable to create '.git/index.lock': File exists.`

   What the owner sees: a git command that fails for no clear reason and works on the next try. An agent may take the message for a stale lock and delete the file.
   Confirmed: on a repository of 20,000 small files the bridge's status command held the lock for 7 ms on average, and 1 of 25 `git add` runs started beside it failed with that message. With `GIT_OPTIONAL_LOCKS=0` the lock was never seen and none of 25 failed. The runs were timed to overlap, so on a normal day it is much rarer, and a small project will hardly show it.
   Fix: the same line as finding 1. Pausing the two panel polls in a hidden tab with `pollWhileVisible` is a separate, smaller gain.

3. **Low: a repository that belongs to another Windows account opens as an empty room, and the messages give a wrong reason.**
   Status: fixed by P1056; the message shows the command with `$HOME` so it runs in PowerShell.
   `server/index.js:193-197` (`isGitNotRepoError`), `server/index.js:304-309` (`readTree`), `server/doctor.js:292-298`, `server/git.js:143-158` and `server/runs.js:142-145` (both `isGitCheckout`), `server/runs.js:1079`.
   Git refuses such a folder with `detected dubious ownership in repository`, for example when another account made the project. The tree read sees a git error that is not `not a git repository`, so it neither lists the files nor walks the folder, and it drops git's own reason.
   Failing sequence:
   1. The owner runs `machineroom FOLDER` on such a project.
   2. The doctor prints `FAIL The project could not be read: The folder could not be listed.` The room opens anyway with no files, and the bridge health says `Could not read the git file list.`
   3. `/api/git` answers that the folder is not a git repository. A lane started with its own worktree is refused with `is not a git folder`.

   What the owner sees: an empty room, and messages that point at the folder or at a missing repository. The real fix is one `git config --global --add safe.directory` line, which git prints and the bridge throws away.
   Confirmed with git's own test switch, `GIT_TEST_ASSUME_DIFFERENT_OWNER=1`: `readTree` threw `Could not read the git file list.`, `readGitState` answered `git: false` and `readProjectLine` gave the doctor text above. Without the switch the same folder read well. The lane refusal follows from the code and was not run.
   Fix: match `dubious ownership` in the git error, and have the doctor and the tree error say that git does not trust the folder and which command allows it. Do not add the setting for the owner.

## Not verified

- No live Claude Code or Antigravity session, lane or paired room was run, and no session text was opened. The session readers were checked by reading only.
- `server/agy-sessions.js:871` skips an idle conversation whose stamp did not change. If Antigravity ever writes its last transcript line after its last stamp, that line would show late. Whether it does could not be checked without a session, so it is not a finding.
- A real sleep of the PC, a real 10 second `git status` and a folder of hundreds of thousands of files were not tried.
- Not every map in the bridge was followed. A few small ones, such as `closedLaneStarts` in `server/lanes-source.js`, are cleared only when the source stops. Their entries are tiny, so they were not followed further.

## Checked and found sound

"Read" means the code was followed by eye. "Run" means a script or a test ran.

### Part 1, the diff

- **P1050 and P1052 (read, and their tests run).** One owner refusal causes one status read in `useOwnerRead`, because only a newly required refusal reads again. The status route itself is not gated, so its answer cannot start another round. `Hud.jsx` keeps one read in flight, and Settings opens only in a room that has a pairing value, or when the status cannot be read. `select` clears the refusal when the page moves to another bridge.
- **P1051 (read, and its lock test run).** `writeRunLock` writes a temp file and renames it, tries for about 100 ms, then writes in place, and removes the temp file each time. The lock readers only take names that end in `.lock`, so the temp file is never read as a lane. The wider retry pattern for a stop cannot match the message for a different run, which is tested first.
- **The move to Opus 5.6 and Sonnet 5.6 (read).** The aliases `opus` and `sonnet` point at the new models, and the 5.5 rows remain. The context window comes from the run's own log and not from a table. The mock still uses 5.5 for its sample lanes, which is harmless.

### Request loops, the kind P1050 fixed (read)

- No GET route was found that sends a notice for a topic whose listener calls that route again. Notices come from writes, run ends and real changes of state.
- The owner-only GET routes found are the file preview, the models of a harness, the models of an endpoint and the MCP list. Their callers wait for `useOwnerRead`, and the endpoint models are read on a click. So a locked room does not poll a route that refuses it, and Settings does not open again after the owner closes it.
- The bridge watches the project's git `index` file, and its own `git status` may write that file. This ends after an extra tree read: the tree read uses `ls-files` and `diff-files`, which do not write the index, and it does not start a repository read.

### Opening another folder

- Run on small folders with a space in the path: a git repository, a subfolder of one and a plain folder all listed their files. None had `docs/agents`.
- Read: a folder that fails the doctor still opens (`bin/machine-room.mjs`), so the doctor's 10 second read limit does not shut out a project that the bridge's 20 second limit allows.
- Read: in a plain folder every change leads to a full walk, and `dist`, `build`, `target` and `.venv` are watched although the walk skips them. The reads are paced by the length of the last read (`treeReadDue`), so a busy build does not start them back to back. The cost was not measured.
- Read: `git init` in an open plain folder is found by the recheck timer.

### The first lane (read)

- A task on a folder without git may run in place. It is refused only when it asks for its own worktree or a queue. Codex has `--skip-git-repo-check`.
- A project worktree starts from the project's `HEAD`, so a repository whose branch is `master` works. `refs/heads/main` is used only for MachineRoom's own briefs.
- The bridge refuses this checkout, a lane worktree, the user profile, the temp folder, the runs folder and uncommitted changes before it starts a run.

### Pairing (read, and the owner session tests run)

- Without a value, a refused owner action does not open Settings, and the refused reads stop after the first.
- With a value, a credential that ends after 12 hours or during sleep is dropped at the next use, because the time is checked and not only the timer.
- A bridge that restarts with or without a value while the page stays open locks the page. The next refused action, or opening Settings, reads the status again.

### A long day, sleep, a restart and a second tab (read)

- The timers and subscriptions read in `Stage.jsx`, `Hud.jsx`, `Inspector.jsx`, `OrchestratorChat.jsx`, `LaneConversation.jsx`, `DispatchPanel.jsx`, `FamilyTree.jsx`, `HarnessesSettings.jsx`, `Sidebar.jsx` and `RepositoryPanel.jsx` stop on unmount.
- After a lost stream the page reopens with a growing wait and asks for every topic in `RECONNECT_TOPICS` again.
- The Claude Code and Antigravity readers cap or prune the sessions they keep, and the finished-run, approval and lane message maps of the orchestrators have limits.
