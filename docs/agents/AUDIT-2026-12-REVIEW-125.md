# Review 125

Findings: 2
High: 0. Medium: 1. Low: 1.

1. **Medium: A completed project run in the MachineRoom checkout loses its conversation** (`server/runs.js:2600`). Open the room on a MachineRoom checkout, start a project or queue run on that checkout, and open its conversation after it finishes: the record has a `project` path, but `matchesRoom` rejects every such record when `isThisRepo()` is true, so the route returns 404 after the live run disappears. Fix the conversation lookup to include project records belonging to the room's checkout and its lane worktrees while still rejecting other projects. **Fixed by P1027:** `matchesRoom` now checks `resolvedRoot` and `worktreeFor(resolvedRoot, lane)` by real path even when `isThisRepo()` is true, and still rejects other projects.

2. **Low: Replay repeatedly reads a live conversation without new log entries** (`src/ui/Hud.jsx:773`). Connect to a room with a running lane, open its conversation, and play a replay: each replay position creates a new log array even between entries, so the changed `tick` causes a conversation request whenever the read gap expires, where the old length stayed fixed. Fix the tick to change only when the visible replay entries change while retaining an append-sensitive tick for the capped live log.

## Proposed briefs

### Conversation records for the room

Files: server/runs.js, tests/bridge-routes.test.js

Keep the room boundary for conversation reads, and include completed project and queue records for the MachineRoom checkout and its lane worktrees. Cover both a matching record and another project's record.

### Conversation refresh in replay

Files: src/ui/Hud.jsx, tests/lane-conversation.test.js

Keep refreshing a running conversation after the live log fills, but do not refresh just because replay time advances between log entries. Cover live and replay behavior.

## Orchestrator's grading

Read back against main at `1e1257c8`.

- Finding 1 is Low, and older than P961. `matchesRoom` in `server/runs.js` drops every record with a `project` path when the room is this checkout, and `GET /api/control/runs` already used the same `roomRecords` filter, so the run never appeared in the room's run list or picker. P961 made the conversation route follow the list, as its brief asked. Listed in `architecture/LIMITS.md`.
- Finding 2 is Low: in a replay, the log array changes with the play position, so an open running conversation reads again when its read gap allows. Listed in `architecture/LIMITS.md`.
