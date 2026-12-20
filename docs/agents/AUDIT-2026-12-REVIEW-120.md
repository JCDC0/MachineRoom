# Review 120: pipeline, state and agent parsers

Findings: 7. High: 0. Medium: 5. Low: 2.
Reviewed main at 2c624c64. No test suite was run.

## Findings

1. **Medium: Concurrent Claude runs share child keys.** `src/model/parsers/claude.js:84` builds each parser's first child as `lane~1` even when `ctx.runToken` distinguishes runs. For example, two open Claude conversations for lane `lane` each emit a Task call and both spawn `lane~1`; the second spawn is ignored while the first is working, and one result can end the other conversation's child. Include the run token in Claude child keys, including nested children, and preserve the first run's existing key format.

2. **Medium: Lane worktrees outside the project lose file touches.** `src/model/parsers/common.js:84` detects an absolute file under `ctx.worktree` or `ctx.worktrees` but returns no touch instead of converting it to a worktree-relative path. With root `C:/project`, worktree `C:/other/lane` and an Edit of `C:/other/lane/src/a.js`, the result is `touches: []`, so the file never appears as edited. Resolve a path inside a recognized worktree relative to that worktree before creating the touch.

3. **Medium: Malformed Codex file changes stop frame processing.** `src/model/parsers/codex.js:88` dereferences each change without checking its type. The line `{"type":"item.completed","item":{"type":"file_change","changes":[null]}}` throws instead of being skipped, and a later line in the same chunk is lost when the line reader has already removed it from its buffer. Ignore malformed change entries and continue processing valid lines.

4. **Medium: Reset retains the previous first run.** `src/model/pipeline.js:247` clears the run maps but leaves `firstRunByAgent` intact. If a stream starts with Hermes run `old`, resets, and then starts with run `new`, its first child is `lane~r:new~1` instead of the fresh pipeline's `lane~1`, so replayed history can address different children after reset. Clear the first-run map on reset along with the other run state.

5. **Medium: An expired run forgets earlier writes when it resumes.** `src/model/state.js:413` deletes the run's write set on the synthetic inactivity failure, although `pipeline.js` can later emit `run.resume` for that same open run. A run that writes `a`, expires, resumes and then succeeds leaves `a` without the successful-write marker because the new work set is empty. Preserve the write set for an expired open run until its real end, while still clearing its open calls.

6. **Low: Touched files can accumulate without a bound.** `src/model/state.js:170` adds every unknown touched file and its ancestor directories to live state, and neither run completion nor the pipeline's 2,000 learned-path cap removes those entries. A long session that reads a different missing or untracked path on each call and receives no corresponding tree removal grows both maps for the lifetime of the page. Bound or prune untracked state entries when they are no longer held by an active call, while preserving files in the current tree.

7. **Low: AGY retains every child conversation for an open run.** `src/model/parsers/agy.js:155` adds each distinct child conversation to `conversations`, but `endChild` never removes it. A long AGY session that repeatedly creates and finishes children keeps one entry per child until the whole run ends, even after the room prunes the child. Retire ended conversation records with a bounded retention policy that still permits a child to resume.

## Proposed briefs

### Claude child identity

Fix Finding 1 and add concurrent-run coverage, including a nested child and completion in either order.

Files: src/model/parsers/claude.js, tests/parsers.test.js, docs/agents/CHANGELOG.md

### Worktree file paths

Fix Finding 2 and cover an external lane worktree as well as the existing nested-worktree case.

Files: src/model/parsers/common.js, tests/outside-paths.test.js, docs/agents/CHANGELOG.md

### Malformed Codex lines

Fix Finding 3 and check that a valid event after the malformed event in the same chunk is still emitted.

Files: src/model/parsers/codex.js, tests/parsers.test.js, docs/agents/CHANGELOG.md

### Reset identity

Fix Finding 4 and compare a reset pipeline with a fresh pipeline on the same history.

Files: src/model/pipeline.js, tests/live.test.js, docs/agents/CHANGELOG.md

### Expiry and resumed writes

Fix Finding 5 and cover a write before expiry followed by resume and success.

Files: src/model/pipeline.js, src/model/state.js, tests/live.test.js, tests/state-runs.test.js, docs/agents/CHANGELOG.md

### Live file retention

Fix Finding 6 and cover many untracked paths, an active call, and a current tree file.

Files: src/model/state.js, src/live/livePlayer.js, tests/state-runs.test.js, tests/live.test.js, docs/agents/CHANGELOG.md

### AGY child retention

Fix Finding 7 and cover many completed child conversations plus a later child resume.

Files: src/model/parsers/agy.js, tests/parsers.test.js, docs/agents/CHANGELOG.md

## Orchestrator's grading

Read back against main at `9ddc152a`.

- Finding 1 holds. `src/harnesses` AGY and Hermes parsers prefix children with `ctx.runToken` (`agy.js:48`, `hermes.js:142`); the Claude parser builds `${call.owner}~${number}` and never reads it (`claude.js:82`). Medium, brief P971.
- Finding 2 is by design. `tests/outside-paths.test.js:264` expects lane worktree paths outside the project to draw nothing. Listed in `architecture/LIMITS.md`.
- Finding 3 holds. `codex.js:88` reads `change.path` on a `null` entry and the throw leaves the line reader. Medium, brief P971.
- Finding 4 holds. `reset()` in `pipeline.js` clears every run map but `firstRunByAgent`. Medium, brief P972.
- Finding 5 holds. `state.js` deletes `workByRun` on any `run.end`, including the synthetic expiry, and `run.resume` starts from an empty set. Medium, brief P972.
- Finding 6 was fixed by P1024: `src/model/state.js` caps untracked touched files not in the current tree at `UNTRACKED_FILE_LIMIT` (2,000, oldest first), never drops tree files or files held by an open call, and drops an untracked folder only when nothing under it is left.
- Finding 7 was fixed by P1023: `src/model/parsers/agy.js` tracks ended child conversation ids and evicts the oldest once more than `ENDED_CONVERSATION_LIMIT` (200) have ended, while keeping active and recent ended children resumable under their original keys.
