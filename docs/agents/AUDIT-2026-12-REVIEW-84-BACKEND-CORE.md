# Review 84A: Wave 1 and Wave 2 backend, runner and core merges

Reviewer: Claude Code (`claude-opus-5-5`), lane `claude`, brief P805, 2026-12-02.

Range: `git log --first-parent 781e8486..e7ce8452` on main, the diff for `server/`, `scripts/`, `bin/`, `src/model/` and `src/briefs/` (24 files, 507 lines added, 227 removed). Merges read: P795, P796, P797, P798, P801, P802 and P804. The code was read only. No test was run.

## Findings

### F1. `merge-lane --finish` drops unstaged fix-ups from the merge commit without a word

- Severity: medium. A user can meet it.
- Where: `scripts/merge-lane.mjs:518` to `575` (`finishMerge`), from P797.
- What changed: `--finish` used to run `git add -u` and `git add docs/agents/` before it committed. Now it stages only the changelog. It refuses only when the changelog itself has unstaged changes.
- Failing case: the orchestrator runs `merge-lane LANE`, fixes a typo in `docs/agents/ARCHITECTURE.md` or a file the lane changed, and runs `--finish` without `git add`. The merge commit leaves the fix out and prints success. The fix stays in the working tree. The next `merge-lane` prepare then refuses with "uncommitted changes", far from the merge that caused it. `COMMANDS.md` line 31 does not say that `--finish` commits only the index.
- Smallest fix: refuse every unstaged tracked change, not only the changelog. Run `git diff --name-only -z` (working tree against the index) before the changelog check. If it lists any path, stop with `PATHS have unstaged changes. Stage or discard them before finishing.` Say in `COMMANDS.md` that `--finish` commits only what is staged.

### F2. Open runs are never swept, so a lost end frame keeps a run's parser and work forever

- Severity: low. Edge case only.
- Where: `src/model/pipeline.js:62` (`openRuns.has(runId)` skips the sweep) and `src/model/state.js:60` (`workByRun`), from P797.
- Failing case: a lane run starts (status `running`), and its `succeeded` or `failed` status frame never reaches the page, for example because the run's lock was removed by hand. Before P797 the sweep dropped its parser after `RUN_IDLE_MS` (30 minutes). Now the parser, its `lastRunTime` entry and the agent's `workByRun` entry stay for the life of the page, and the agent shows `working` forever. A page reset clears it, so the leak is small.
- Smallest fix: in `sweep`, let an open run expire after a longer quiet time (for example `4 * RUN_IDLE_MS`). Emit the same `run.end ok: false` with `Run expired after inactivity.` and delete it from `openRuns`.

### F3. A plain-folder tree now hides `build/` and `target/` folders

- Severity: low. Edge case only.
- Where: `server/index.js:86` (`SKIP_DIRS`), from P801.
- Failing case: a project that is not a git checkout keeps its sources under a folder named `build` or `target`, such as a Gradle `build` script folder or a project named that way on purpose. Those files no longer appear in the room's tree. A git checkout is not affected because it uses `git ls-files`.
- Smallest fix: keep the list, and add one sentence to `architecture/LIVE.md` that a plain folder tree skips `.git`, `node_modules`, `dist`, `.worktrees`, `.venv`, `target` and `build`.

### F4. The deferred MCP child kill can be skipped when the bridge exits

- Severity: low. Edge case only.
- Where: `server/mcp.js:289` (`closeChild`), from P801.
- Failing case: an MCP stdio server that ignores the end of its stdin is closed less than 2 seconds before the bridge exits. The kill timer is unref'd, so it never fires and the server outlives the bridge. Before P801 the kill ran at once.
- Smallest fix: keep a set of children waiting to be killed, and kill them at once in the bridge's stop path. Or accept the case and note it in `architecture/LIMITS.md`.

## Checked and found sound

- P795: the 30-second lock-check throttle (`lanes-source.js:1234`) now treats a live lock as growth, so a quiet run is not ended early. `waitingMeta` is pruned with `lagging`. `checkoutMisses` now caches `null` and `''` as well as `false`. The Codex rollout path is cached per run. The records cache's full read uses the fresh `StringDecoder` from `restart()` and records the bytes it actually read.
- P796: the linked worktree check compares `rev-parse --show-toplevel` through `realPath` and needs `.git` to be a file. A killed harness now exits 1, not 0 (`code ?? 1`), and `finalCode` turns a killed run or a failed commit into exit 1. The test command's give-up timer is cleared on `close` and `error`. `resolveBatchShim` throws before `spawn` for a batch file with no npm entry. That is no regression: `spawn` on a `.cmd` with no shell already threw `EINVAL` there. The setup marker stays when setup throws (`runWorktreeSetup` throws on a nonzero exit), so the next run repeats the setup.
- P797: the empty diff skips `vitest related`. The version comes from the staged `package.json`. A failed changelog stage restores the file. In `state.js`, `Object.assign(agent, work)` aliases the selected run's maps, so `run.end` clears the right ones. The yellow mark is now per run. `buildActivities` learns only file touches. Copilot's `flush(time, status)` ends calls with the run's real result. `outerRunLifecycle` stops a duplicate `run.start` and `run.end`.
- P798: Claude's open-call quiet time adds and removes call ids from `keptContent`, which keeps both `tool_use` and `tool_result`. OpenCode's `resumeSince` carries a forgotten session's watermark across a row refresh. AGY's `outside` decision drops held lines and stops reading the tree. The held content slice is copied.
- P801: `runs.js` reads only new bytes and cuts at the last `\n` byte, so a UTF-8 character is never split. `summaryOf` takes `written` from `tool.start` touches only, so summarizing line batches separately loses no write. The 8 MiB cap still refuses a larger log (`runs.js:1127`). The family BOM strip uses a real U+FEFF. A strict read refuses a write instead of overwriting a broken labels or keys file. Ended-ticket inbox ids are dropped after 10 minutes in insertion order, and the inbox cap still deletes the entries it drops. `--no-sessions` beats `MACHINEROOM_SESSIONS=1`.
- P802: Hermes launch call ids now include the database and the row. An AGY `invoke_subagent` that fails ends its child as failed. Codex skips an empty started `file_change`. OpenCode skips `pending` and `running` parts. Its one-shot JSON output writes a part when it ends, so no live call is lost. The Hermes recording falls back to the log when the session has no entries.
- P804: the last eviction pass in `mr-agent.mjs` removes an assistant turn together with its tool replies and never the newest turn. A cap too small for the new inbox replies ends the run with a sentence. `takeLaneStarter` and the late command path now claim every matching call, not only the one chosen.

## Grades

| Merge | Grade | Note |
| --- | --- | --- |
| P795 | A | No defect found. |
| P796 | A | No defect found. |
| P797 | B | F1 (medium), F2 (low). |
| P798 | A | No defect found. |
| P801 | A- | F3 and F4, both low and edge only. |
| P802 | A | No defect found. |
| P804 | A | No defect found. |

## Not verified

- No test was run, so this review does not check whether a test still passes with its fix undone.
- The Windows `stat.ino` value is assumed to stay the same across appends to one file, so the incremental read can grow from its cached offset.

## Proposed briefs

### P807: `merge-lane --finish` refuses unstaged changes

Files: scripts/merge-lane.mjs, tests/merge-lane.test.js, docs/agents/architecture/COMMANDS.md, docs/agents/CHANGELOG.md

Before the changelog check in `finishMerge`, list the unstaged tracked changes with `git diff --name-only -z`. If any path is listed, stop with one sentence that names the paths. Add a test that edits a tracked file after prepare and expects the refusal and no commit. In `COMMANDS.md`, say that `--finish` commits only what is staged.

### P808: expire open runs after a long quiet time, and document the plain tree skips

Files: src/model/pipeline.js, tests/pipeline.test.js, docs/agents/architecture/LIVE.md, docs/agents/architecture/LIMITS.md

In `sweep`, expire an open run after `4 * RUN_IDLE_MS` of quiet with `run.end ok: false`, and delete it from `openRuns`. Add a test where an open run with work gets no end frame. In `LIVE.md`, list the folders a plain folder tree skips. In `LIMITS.md`, note that an MCP child that ignores the end of stdin can outlive a bridge that exits within 2 seconds of closing it.

## The orchestrator's corrections

- All 4 findings (F1 Medium, F2 to F4 Low) are confirmed and briefed as P807 (`claude2`) and P808 (`claude3`).
- Note for P807: existing P797 tests in `tests/merge-lane.test.js` that left unstaged tracked edits during `--finish` will be updated to verify untracked files stay untouched while unstaged tracked edits are refused.
- Note for P808: `tests/pipeline.test.js` does not exist; the open-run expiry test goes in `tests/live.test.js`.
