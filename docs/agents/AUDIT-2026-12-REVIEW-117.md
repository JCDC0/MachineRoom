# Review 117: Session readers

Reviewed at `475fdeb7`. High: 0. Medium: 0. Low: 4. These are code findings, not measurements from real sessions. No real session file or state database was opened.

1. **Low: OpenCode keeps every message and tool ID during a long active session.** `server/opencode-sessions.js:366`, `server/opencode-sessions.js:425`, `server/opencode-sessions.js:495`. `handled` retains one entry per message and `sent` retains one ID per completed tool. They are cleared when a session is forgotten, but an open root prevents that. A conversation kept active for a very long time grows both collections until it ends and passes the retention period. This is gradual and needs an unusually long conversation. Bound the deduplication state without losing updates at the current timestamp.

2. **Low: Hermes keeps ended sessions until the database row disappears.** `server/hermes-sessions.js:404`, `server/hermes-sessions.js:437`, `server/hermes-sessions.js:534`. Every qualifying root and child remains in `sessions` after its run ends; `dropSession` runs only when the row vanishes or is skipped. A bridge left running while many conversations are created retains an object, sets and row for each, and scans them on each tick. The cost grows slowly with use and ends when the bridge stops. Retire idle entries with a cursor that prevents old messages replaying when a session resumes.

3. **Low: Replacement or fast truncation can skip transcript data.** `server/claude-sessions.js:292`, `server/agy-sessions.js:636`. Both readers reset only when the observed size is below the prior offset. If a transcript is replaced, or truncated and regrown to at least that size between polls, the reader starts at the old offset in the new content. It can miss complete new lines or parse a fragment. This requires a rewrite or rotation between polls and is unlikely for ordinary append-only session logs. Detect file replacement and test same-size and larger replacements; a same-file truncate and regrow may need a separate continuity check.

4. **Low: A malformed Claude child ID can point outside the session folder.** `server/claude-sessions.js:370`, `server/claude-sessions.js:376`, `server/claude-sessions.js:292`. A crafted parent line with an in-project `cwd`, a tool result ID and an `agentId` containing path separators can make the constructed child path leave the subagent folder. A child path can also traverse a symlink. If the target is readable JSONL with a matching project `cwd` and tool records, its tool data can be emitted as frames. This needs a crafted local session record or filesystem change, not an ordinary generated ID. Validate the ID and confine the resolved child file to the session folder. Test traversal and a symlink escape using synthetic files.

## Proposed briefs

- Bound OpenCode message and tool deduplication for an active conversation. Test many updates at the same timestamp and an update to an existing message without duplicate frames. Files: `server/opencode-sessions.js`, `tests/opencode-sessions.test.js`.
- Retire ended Hermes entries while preserving their message cursors. Test many ended roots and a later resumed root without replay. Files: `server/hermes-sessions.js`, `tests/hermes-sessions.test.js`.
- Detect transcript replacement and guard Claude child paths. Test replacement with equal and greater sizes, traversal and symlink escape. Files: `server/claude-sessions.js`, `server/agy-sessions.js`, `tests/claude-sessions.test.js`, `tests/agy-sessions.test.js`.

## Coverage

The December audits were searched for related session reader findings; the entire audit collection was not read in full. The focused Claude test file passed. The other readers were inspected without running their tests. Rotation behavior and the security scenario were inferred from code, not reproduced. The reader and bridge code was reviewed without inspecting real session data.

## Orchestrator's grading

All four stay Low. The id half of Finding 4 was fixed at the merge: `registerChild` in `server/claude-sessions.js` reads a child only when the agent id is 1 to 128 letters, digits, `_` or `-`, and `tests/claude-sessions.test.js` checks that an id with path parts reads nothing (it fails without the check). Findings 1 and 2 are recorded in `docs/agents/architecture/LIMITS.md` and get no brief. Finding 3 (replaced transcripts) and the symlink half of Finding 4 were fixed by P1021: `server/claude-sessions.js` and `server/agy-sessions.js` detect replaced transcript files using `dev`, `ino` and birthtime (from the existing `stat`) and reset to offset 0, and `registerChild` in `server/claude-sessions.js` confines the session folder, `subagents` folder and child file with `realpathSync.native`. A same-file truncate and regrow between polls is left as-is.
