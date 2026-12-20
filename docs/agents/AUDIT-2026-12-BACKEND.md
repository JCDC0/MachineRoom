# December 2026 backend audit (P790)

Read at 0.1.405 (`63d87f1a`) by Claude Code (Opus 5.5): the 15 server files of the brief. The Hermes delegation link and review 82 findings 1 to 4 are left out. Proof: two `node -e` probes (a Windows `taskkill` took 113 ms; a sync walk of 20,000 files took 26 ms warm) and one probe of the OpenCode reader with 203 sessions. No test file was changed.

## Findings

1. **High, a user can meet it. A quiet lane freezes the bridge on Windows.** `server/lanes-source.js:1204-1207`. When a lane writes nothing to its log for `quietMs` (10 minutes: a long build or test run), every tick calls `createLaneLockCheck`, whose `isHolderAlive` (`scripts/lane-lock.mjs:46`) runs `listProcesses()` (`server/processTree.js:91`), a synchronous PowerShell process list of about 500 ms. Ticks run every 200 ms and `lastGrowth` does not move while the log is still, so the loop is blocked most of the time until the lane writes again: SSE, the room and every route stall. Fix: keep `run.lockCheckAt`, check at most every 30 s, and set `run.lastGrowth = now()` when the lock is alive.

2. **Medium, a user can meet it. A long tool call ends a Claude session run.** `server/claude-sessions.js:531`. A run ends as `succeeded` when the session file has not grown for 30 s (`DEFAULT_QUIET_MS`, `:16`), with no regard to open calls. A two minute `npm test` or a Task subagent writes nothing to the parent file in that time, so the agent shows idle; the later `tool_result` opens a new run (`:387`) and the first run's call is never closed. Fix: count open `tool_use` ids per run and use a 30 minute quiet time while any are open, as `agy-sessions.js:712` and `hermes-sessions.js:503` already do.

3. **Medium, a user can meet it. OpenCode replays old sessions every hour.** `server/opencode-sessions.js:505-508`. With more than 200 sessions (`MAX_FORGOTTEN`), `forgetFinished` cuts `forgotten` and the dropped ids leave no record, so the next `scan` adds them with `since = -1` and reads every old message again: a queued and running pair per old user row and old tool calls shown as live. Probe: 203 sessions gave 0 frames at prime and 6 frames one hour later. Fix: when an id leaves the cap, re-add it on scan with `since` from its row's `time_updated`, not -1.

4. **Medium, a user can meet it. `GET /api/control/runs` rereads live logs whole.** `server/runs.js:1112-1124` (`touchedForLog`). The cache key holds size and mtime, so a growing lane log misses on every call and is read with `readFileSync` (up to 8 MB) and summarized again. The Inspector, dispatch panel, family tree and Stage poll this route, so each poll blocks the loop while a lane runs. Not timed. Fix: keep the byte offset and summary in the cache and summarize only the appended part, or reuse a hit younger than 3 s.

5. **Medium, a user can meet it. AGY holds outside conversations in memory.** `server/agy-sessions.js:463-466` and `:489-491`. A conversation whose root never gets a project majority stays `decision: 'unknown'`, and `hold()` keeps up to 200 parsed lines each, with full tool output (`content` is not cut to `RESULT_LIMIT`). `conversations` entries are never removed, so memory grows with every AGY conversation in another project while the bridge runs. Read only, not measured. Fix: cut `content` to `RESULT_LIMIT` before holding, and mark a root `outside` and clear `held` after 20 paths with no majority.

6. **Medium, edge case only. A bad keys or labels file is wiped on the next write.** `server/family.js:79-91` and `:165-176` return `{}` on any read or parse error, and `writeKey` (`:207-211`), the label POST (`:667-670`) and the key delete (`:745-752`) then save `{}` plus one entry. A `keys.json` saved with a BOM by PowerShell 5.1 `Out-File` fails `JSON.parse`, so every other key is lost. Fix: strip a leading BOM, and answer 500 without writing when the file exists but does not parse.

7. **Low, edge case only. Scans rerun git and meta reads forever.** `server/lanes-source.js:612-621` (`inRoomRepo`) and `:808-815` (`adoptLog`). `mainCheckoutOf` returns `null` on a timeout (`:196`), which is not put in `checkoutMisses`, so every 2 s scan runs `execFileSync git rev-parse` (5 s timeout) again. A log whose `meta.project` is not a git folder stays in `waitingMeta`; its meta is reread each scan and is kept after the log is deleted. Fix: record `null` in `checkoutMisses` with a 60 s expiry, and drop `waitingMeta` keys a full scan does not see. Fixed by P795 and P1017: timeout nulls back off for 60 s, full scans prune deleted logs from `waitingMeta`, and non-git folders (`false`) return `false` from `inRoomRepo` so the log settles after one scan.

8. **Low, a user can meet it. Codex rollouts are searched on every call.** `server/lanes-source.js:1313` (`openRuns`). `findCodexRollout` reads the Codex month and day folders with `readdirSync` for each live Codex run every 2 s and on each live-runs and conversation request, though the path never changes for a thread. Fix: `run.rolloutFile ||= findCodexRollout(...)`.

9. **Low, edge case only. A full reread of `runs.jsonl` can lose a record.** `server/lanes-source.js:266-286` (`createRecordsCache`). `size` comes from the `stat`, but `readFileSync` may read bytes appended after it. If they end in a partial line, `tail` holds it and the next read starts at the old size, so the line is doubled, dropped, and the run ends 10 minutes later as `failed` with `no record`. Fix: read `stat.size` bytes through the fd, as `cachedRunRecords` in `server/runs.js` does.

10. **Low, a user can meet it. A lower-case project path finds no Claude sessions.** `server/claude-sessions.js:25` and `:159`. The slug is built from `resolve(projectRoot)`, which keeps the given case: `machineroom c:\github\machineroom` looks for `c--github-machineroom`, but the folder is `C--GitHub-MachineRoom`. No sessions appear and no problem is shown. Fix: on win32, compare `entry.name` and the slug in lower case.

11. **Low, a user can meet it. Lane message maps only grow.** `server/orchestrators.js:962-963`, `:1086` and `:1102`. `laneMessageEntries` loses entries only past `LANE_INBOX_LIMIT`, and neither it nor `laneSent` is cleared when a ticket ends, so every lane message text stays for the bridge's life. Fix: drop a ticket's inbox ids and `laneSent` key when the ticket ends.

12. **Low, a user can meet it. A plain folder is walked synchronously on every save.** `server/index.js:134` (`walkTree`, via `:291` and `:1351`). A project without git skips partial reads (`!treeNotGit`, `:1453`), so each watched change runs a recursive `readdirSync` walk on the event loop. Only `.git`, `node_modules`, `dist` and `.worktrees` are skipped, so a `.venv`, `target` or `build` folder is walked too. 20,000 files took 26 ms warm; a cold disk or a larger folder costs far more. Fix: make `walkFiles` async with `fs.promises.readdir` (the `listDir` option already exists for tests).

13. **Low, a user can meet it. Each MCP session ends in a synchronous `taskkill`.** `server/mcp.js:289` (`closeChild`) calls `killTree` (`server/processTree.js:385`, `spawnSync` with a 10 s timeout) right after `stdin.end()`, so every tool list and tool call blocks the loop about 110 ms on Windows, once per enabled server each minute the tools list is fetched. Fix: after `stdin.end()`, arm `setTimeout(() => killTree(child), 2000)` and clear it on `exit`; most stdio servers exit when stdin closes.

## Checked and clean

- Local origin: `handleRequest` (`server/index.js:1940-1950`) refuses a foreign Host (DNS rebinding) and any Origin not on the serving port, Vite or `MACHINEROOM_ORIGINS`; `Origin: null` is refused. Writes that run commands (project settings, MCP) also demand an Origin.
- SSE: `clients` lose a response on `close` and on a backlog drop (`createSseWriter`, `:539`); `stop()` clears the heartbeat, mask, delegation and tree timers and both watchers. `history` is capped at 500 with run pins released after two hours.
- Key masking: every lane and session frame passes `accept()` then `masker.push` (`:1889`); MCP answers and server configs go through `maskPublic`; conversation entries through `maskKeys` and `maskProfilePaths`.
- Session readers close every fd in a `finally`, keep a partial last line through a `StringDecoder`, reset on truncation and skip lines over 1 MB. `sessions-source.js` guards against a tick running inside another and stops each reader.
- The delegation state prunes ended children (`pruneChildren`, `src/model/state.js:224`); `network.js` stops its interval two minutes after the last ask.

## Not verified

Findings 4 and 5 are from reading, not measured. Finding 1's 500 ms is one machine's PowerShell list. I did not read `server/processTree.js`, the masker or the per-orchestrator spawn code beyond the lines named.

## Proposed briefs

P788 is open on `server/lanes-source.js` and `server/agy-sessions.js`: start Q1 and Q3 after it merges.

**Q1. Lane source tick cost (Codex).** Findings 1, 7, 8 and 9. Throttle the lock check to once per 30 s per run and move `lastGrowth` when the lock is alive; record `null` in `checkoutMisses` with an expiry and prune unseen `waitingMeta` keys; cache the Codex rollout path on the run; read `stat.size` bytes on a full records reread. Tests: a quiet run with a live lock calls the process list once across 10 ticks; a full reread racing an append keeps the record. Each fails with its fix undone. Files: server/lanes-source.js, tests/lanes-source.test.js.

**Q2. Claude reader runs and slug (Claude).** Findings 2 and 10. Track open `tool_use` ids per run and use 30 minutes of quiet while any are open; compare the slug in lower case on win32. Tests: a run with an open Bash call is still open after 60 s of quiet and ends after its result; `c:\github\x` finds `C--GitHub-X`. Files: server/claude-sessions.js, tests/claude-sessions.test.js.

**Q3. OpenCode and AGY reader memory (Codex).** Findings 3 and 5. Re-add a capped-out OpenCode id with `since` from `time_updated`; cut held AGY `content` to `RESULT_LIMIT` and mark a root `outside` after 20 paths with no majority. Tests: 203 OpenCode sessions send no frames one hour after prime; an outside AGY conversation holds no lines after 20 paths. Files: server/opencode-sessions.js, server/agy-sessions.js, tests/opencode-sessions.test.js, tests/agy-sessions.test.js.

**Q4. Runs summary cache and family files (Claude).** Findings 4 and 6. Summarize only the appended part of a live log in `touchedForLog`; strip a BOM in `readLabels` and `readKeys` and refuse a write when the file exists but does not parse. Tests: a growing log is read from its last offset; a `keys.json` with a BOM keeps its other keys after a new key is saved. Files: server/runs.js, server/family.js, tests/runs-cache.test.js, tests/family.test.js.

**Q5. Bridge loop blockers and lane messages (Claude).** Findings 11, 12 and 13. Clear an ended ticket's `laneMessageEntries` ids and `laneSent` key; make `walkFiles` async; defer the MCP `killTree` by 2 s and clear it on exit. Tests: a ticket's messages are gone after it ends; a stdio MCP child that exits on stdin close is never passed to `taskkill`. Files: server/orchestrators.js, server/index.js, server/mcp.js, tests/orchestrators.test.js, tests/bridge.test.js, tests/mcp-server.test.js.
