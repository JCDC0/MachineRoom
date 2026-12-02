# December 2026 audit of the core runner

P792 at `63d87f1a`. MachineRoom starts coding lanes and displays their activity. Scope covers Windows, parallel lanes, and long-running room sessions. Review 82 findings 1 to 4 are excluded.

## High

1. **An ordinary folder passes as a lane worktree** (a user can meet it). `scripts/run-lane.mjs:683-695, 819-836, 1331-1338`. With an empty `.worktrees/codex` directory, run a project task with `--worktree`. Git walks up to the enclosing checkout, so the common directory matches and status is clean. The runner detaches the enclosing checkout and can switch it to the queue branch. Read-only Git calls confirmed the folder lookup. Verify the candidate is the top level of a linked worktree before reusing it.

2. **Merge finish stages unrelated edits made after checks** (a user can meet it). `scripts/merge-lane.mjs:539-551, 647-665`. Prepare a merge, then edit a tracked file or create a note under `docs/agents/` before `--finish`. The finish step stages both kinds of work and commits them even though the changed-file list and tests came from the earlier index. Stage only the changelog the command writes. Require deliberate staging and review of any index changes made after the checks, and surface all staging failures.

## Medium

3. **A killed harness can record exit zero** (a user can meet it). `scripts/run-lane.mjs:2604-2605, 2621-2642, 2658-2669, 2826-2828, 2926-2932`. On a signal exit Node reports a null code. The runner converts it to zero. An externally killed harness can pass the project checks and be recorded as successful. A timed-out brief can also exit zero with a killed record. Preserve the signal and return nonzero on stops. In the close watchdog, require a zero exit or a successful final result before recording success.

4. **A failed kill can leave the timeout waiting forever** (edge case only). `scripts/run-lane.mjs:998-1026, 2535-2545, 2587-2605, 2623-2642`. If a Windows project check's tree kill fails, its timer sets `killed` and waits forever for `close`. The harness timer also waits if the harness exits only on a successful kill and has sent no result. Reuse `runCheck`'s bounded wait for checks and arm a cleanup deadline for the harness. Retain process tracking and report the lane busy when cleanup fails.

5. **Runner commit failure stays green** (a user can meet it). `scripts/run-lane.mjs:674-679, 2690-2709, 2826-2828, 2929-2932`. A harness edits a listed file and exits zero, then a pre-commit hook rejects the runner's commit. The note records the error, but the result and shell exit still say zero. Use a nonzero final status for failed runner commits and preserve the original harness status for failover decisions. The existing failed-commit test passes and only checks the note, log, and dirty file.

6. **A configured Windows batch shim cannot start** (a user can meet it). `scripts/run-lane.mjs:1180-1182, 1210-1219, 2483`. A lane configured with an npm-installed harness's explicit `.cmd` path passes that path directly to `spawn`. The Windows probe returned `EINVAL` for the existing `fake-claude.cmd` fixture with this launch mode. Resolve supported shims to their native executable or Node entry point before spawning. For other batch files, explain up front which executable path to use.

7. **A failed worktree setup is skipped on retry** (a user can meet it). `scripts/run-lane.mjs:806-842, 1786`. A first-use setup command exits before installing dependencies and leaves a clean worktree behind. The next attempt sees an existing worktree and launches the lane without setup. The same gap follows a partial copy failure. Record setup completion only after copies, setup and linking succeed. Retry an incomplete setup on a clean worktree, or report why the incomplete worktree needs attention.

8. **The merge check rejects an identical tree** (edge case only). `scripts/merge-lane.mjs:287-303, 323-329, 367-372`. A lane has two commits that add and revert a file. It is ahead, and Git can stage a merge whose tree equals main. The runner calls `vitest related --run` with zero paths and rejects Vitest's `No changed files found`, aborting the merge. Check the Git diff result explicitly. For a successful empty diff, skip the related test check and keep the build.

9. **Concurrent sessions mix writes under one agent** (a user can meet it). `src/model/state.js:294-307, 313-328, 361-383`. OpenCode emits root sessions under one agent ID (`server/opencode-sessions.js:272-315`). A writes a file, B starts, A writes another file, and B finishes. B's start clears A's first write and B's finish claims A's second write. Track calls and writes by run ID. Use the selected run for the agent's status.

10. **Idle eviction forgets calls while a run is still open** (a user can meet it). `src/model/pipeline.js:52-60, 85, 159-175`. Claude starts a long Bash call. Another lane sends a frame after 30 minutes. The sweep drops Claude's parser. Claude's later tool result has no matching start, so the call stays on the card until the run ends. The same applies to a split line whose tail arrives after eviction. Keep parser state for runs known to be open and align stale eviction with an actual run expiry. If a run is evicted, close its visible calls and discard their buffered fragments together.

11. **Replay cannot find a file learned live** (a user can meet it). `src/model/pipeline.js:204-212, 234-240`. Claude creates `new.txt`, then runs `cat new.txt`. With the initial tree and those frames, live learns the touched file after Write. Replay never learns it, so the shell activity has no touch. Reuse `pipeline.learn` after each replay frame, or move learning into the common frame path.

12. **Copilot starts twice and emits a success for a failed run** (a user can meet it). `src/model/parsers/copilot.js:30-46, 175-189`, `src/model/pipeline.js:139-153`. Send a running status, a Copilot edit start and a failed status. The edit emits a second run start. Flush reports tool and run success before the pipeline reports failure. Use the outer run lifecycle and pass its terminal status to Copilot's tool flush. This extends November core finding 11.

13. **AGY shows a worker whose launch failed** (a user can meet it). `src/model/parsers/agy.js:159-179, 198-223`. An `invoke_subagent` goes from `ACTIVE` to `ERROR` with no conversation ID. The parser still runs `finishInvoke`, spawns a child, and leaves it working because future idle lists have no ID to match. On failed invocation, drop the pending entry and fail the child if it was already shown. Only finalize a successful launch through `finishInvoke`.

14. **Codex loses paths supplied on completion** (edge case only). `src/model/parsers/codex.js:74-105`. A `file_change` start for item `f` has an empty changes list. Its completion has the same ID and lists `a.txt`. The first event opens a call with no touches, and the completion skips reading the changes because the call is open. Defer the start for an empty file-change event until paths arrive. On completion emit a matched pair and keep the completion outcome.

15. **OpenCode closes a running task early** (edge case only). `src/model/parsers/opencode.js:62-65, 114-124`. Feed a `tool_use` for a running `subagent`, then the error update for the same part ID. The first frame shows a successful tool and child. The second creates and fails a different child. The OpenCode session reader filters to terminal parts, so this needs a nonterminal line in a lane log or replay. Skip explicit pending and running parts until the terminal update, retaining completion-only logs.

16. **Hermes labels an outside path as the project file** (a user can meet it). `src/model/parsers/hermes.js:294-303`, `src/model/paths.js:92-99`. A boxed read names `C:/elsewhere/build.js`. The project has one file with that basename, `src/build.js`. The parser resolves the basename before checking the root and shows a read of the local file. Restrict Hermes basename inference to bare names and send explicit paths straight to `fileTouch`.

17. **Hermes recordings lose all tools if export fails** (a user can meet it). `scripts/run-lane.mjs:2723-2729`, `src/briefs/recording.js:84-110, 119-126`. A lane prints usable boxed activity but the session export is unavailable. The recording builder selects the empty export path and ignores the available lane log, yielding only run status frames. Fall back to the harness's boxed-line reader when the export yields no entries.

18. **The native agent's context cap cannot shrink old turns away** (a user can meet it). `scripts/mr-agent.mjs:1331-1431, 1618-1624`. With a 5,000-character cap, 100 short read/reply pairs stay over budget after every trimming pass because each old pair keeps its JSON structure. The request still sends the oversized context. Evict the oldest complete turns as a final step, keeping the system prompt, brief, and newest tool turn intact. If those alone exceed the cap, report it before sending.

## Low

19. **Claude search can light a different project with the same name** (a user can meet it). `src/model/parsers/claude.js:75-79, 115-120`. With root `C:/work/room`, Grep of `C:/other/room/src` lights the local `src` card because the private folder helper only uses the root name. Claude file tools already use the full root. Reuse the shared `folderTouch(ctx, raw)` helper.

20. **An environment flag overrides `--no-sessions`** (a user can meet it). `bin/machine-room.mjs:129-136, 166-174, 218-224`, `server/index.js:795-803`. Run `machine-room up --no-sessions` with `MACHINEROOM_SESSIONS=1`. The CLI passes false, but the bridge still activates the session source because the environment flag is set. Pass explicit false only for `--no-sessions`, let an omitted source option use the environment, and give explicit false precedence in the bridge. Apply the same option on project switch.

Fix the worktree and merge finish checks first. Both can change work outside the lane's intended checkout or merge.

Checks used in-memory probes, read-only Git calls, a Windows shim spawn and four focused tests. The merge index, kill, setup retry and session opt-out findings rely on code tracing. Live harnesses, real process tree kills and the main checkout merge were outside verification. Seven smaller probe results are omitted.

## Proposed briefs

**Validate worktrees and runner outcomes (1, 3–7).** Test worktree reuse, Windows launch, setup retry, and failures at shutdown and commit. Files: `scripts/run-lane.mjs`, `tests/run-lane.test.js`, `tests/run-lane-stop.test.js`.

**Limit merge finish to reviewed changes (2, 8).** Cover unrelated modifications between prepare and finish and a merge with an identical tree. Files: `scripts/merge-lane.mjs`, `tests/merge-lane.test.js`.

**Keep run state consistent (9–12).** Test overlapping sessions, long calls, file learning and a failed Copilot run. Files: `src/model/state.js`, `src/model/pipeline.js`, `src/model/parsers/copilot.js`, `tests/state-runs.test.js`, `tests/live.test.js`, `tests/copilot-harness.test.js`.

**Fix parser event attribution (13–16, 19).** Test the failing launch, completion, status and path inputs above. Files: `src/model/parsers/agy.js`, `src/model/parsers/codex.js`, `src/model/parsers/opencode.js`, `src/model/parsers/hermes.js`, `src/model/parsers/claude.js`, `tests/parsers.test.js`, `tests/hermes-parser.test.js`.

**Use the Hermes log if export is empty (17).** Replay a boxed tool call without a session export. Files: `src/briefs/recording.js`, `tests/recording.test.js`.

**Make the native context cap hold (18).** Bound a long history of short tool turns before sending it. Files: `scripts/mr-agent.mjs`, `tests/mr-agent.test.js`.

**Honor the session opt-out (20).** Cover a set environment flag at startup and after project switch. Files: `bin/machine-room.mjs`, `server/index.js`, `tests/launcher.test.js`.
