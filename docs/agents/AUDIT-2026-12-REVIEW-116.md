# Review 116 of the run routes outside the stop paths

P959, 2026-12-08. Read-only review of `server/runs.js` and `server/control.js` on main (`fd278910`), excluding stop, interrupt, failover and continuation paths covered by reviews 103 to 110, the December audits and reviews, and the limits in `docs/agents/architecture/LIMITS.md`. Focused tests were run for `tests/public-masking.test.js`, `tests/runs-cache.test.js` and `tests/live-runs.test.js`; findings come from source inspection across the run start, `GET /api/control/runs`, `cachedRunRecords`, `GET /api/control/runs/conversation` and `server/control.js` paths.

**High 0, Medium 2, Low 4.**

## Medium

1. **`GET /api/control/runs` returns live `running[i].task` unmasked and leaves home paths unmasked in `running[i].lastLines`.** `server/runs.js:1248`, `server/runs.js:1252-1253`, `server/runs.js:1355-1359`, `server/runs.js:1622-1623`, `server/runs.js:2720`. `snapshot()` copies `item.task` (or `item.firstTask` for a single-task queue) into `out.task` without calling `maskKeys` or `maskProfilePaths`, and `take()` passes stdout/stderr lines into `entry.lastLines` through `maskRunText()`, which masks keys and the lane ticket but skips `maskProfilePaths`. Once the run ends, `recent`, `last` and `attention` in the same route pass through `maskRecordCommits()` (`server/runs.js:2542-2550`, `2721-2723`), which masks both keys and home paths. Failure scenario: start a project task whose prompt names a key setting or `C:\Users\<name>\...`, or run a lane that prints a home path on stdout or stderr; while the run is live, `GET /api/control/runs` returns the unmasked text. **Likelihood is Medium.** Live task prompts and runner output commonly carry local paths, and the room polls `GET /api/control/runs` throughout every run.

2. **`GET /api/control/runs/conversation` searches all projects in `runs.jsonl` instead of the room's project.** `server/runs.js:2603-2616`, `server/runs.js:2669`. Unlike `GET /api/control/issues` (`server/runs.js:2558`) and `GET /api/control/runs` (`server/runs.js:2713`), which filter `readAllRunRecords(recordsPath())` with `await roomRecords(records)`, the conversation route scans the unfiltered `runs.jsonl` array by `lane` and `startedAt`. Failure scenario: all projects share `runs.jsonl`; with the room open on Project B, requesting `/api/control/runs/conversation?lane=<lane>&startedAt=<Project A startedAt>` (from a direct client call or a stale tab during a project switch) returns Project A's run conversation instead of 404. If Project A's record was a brief run, line 2669 also resolves `record.briefs` against Project B's `TASKS.md` (`readText('TASKS.md')`). **Likelihood is Medium.** No race is needed because `runs.jsonl` is shared across projects by default, though the UI picker normally selects timestamps from the filtered `GET /api/control/runs` response.

## Low

3. **`touchedForLog` re-reads and re-summarizes a live log from byte 0 on every poll after 50 written files.** `server/runs.js:1143-1144`, `server/runs.js:1172-1192`. When a live run writes to `LIVE_TOUCH_LIMIT` (50) distinct files, `touchedCache` stores `cut: true` and `partial: true`. On every subsequent `GET /api/control/runs` poll while the log grows below 8 MB, `const grow = same && !cached.cut && ...` evaluates to `false`, resetting `offset` to `0` and re-reading and re-summarizing the entire log from the start even though `touched` is already capped at 50 and `partial` is already `true`. **Likelihood is Low.** It only affects runs that write 50 or more distinct files while staying under `CONVERSATION_LOG_BYTES`.

4. **`createControlApi` reads `defaultRunsFolder()` instead of the bridge's configured runs folder.** `server/control.js:188-194`, `server/index.js:780`, `server/index.js:811-815`, `server/index.js:858`. `server/index.js:858` resolves `bridgeRunsFolder` from `options.runsFolder ?? options.orchestratorFolder ?? lanesSourceObject.folder ?? runsFolder()`, and passes it to `reviews`, `policy`, `activeLanes`, `sessionsSource` and other APIs, but `createControlApi` accepts no `runsFolder` option and `server/index.js:811` passes none. `laneCosts()` therefore calls `readLaneCosts({ agents })` on `defaultRunsFolder()/runs.jsonl` for `GET /api/control/costs` and `GET /api/control/agents` (`spentMonthlyCents`). In addition, `server/index.js:780` omits `lanesSourceObject.folder` when setting `runsFolder` on `createRunsApi`. **Likelihood is Low.** `npm run serve` and `machineroom` do not pass `options.runsFolder` and rely on `MACHINEROOM_RUNS` or the default folder, so this only affects programmatic `createBridge` callers that pass a folder option without setting `MACHINEROOM_RUNS`.

5. **`POST /api/control/runs` ignores `task` when sent alongside `briefs`.** `server/runs.js:2741-2747`. Line 2742 only checks `if (hasTasks && (body.task !== undefined || body.briefs !== undefined))`. A request body containing both `task` and `briefs` without `tasks` bypasses `RUN_KIND_PROBLEM`, sets `projectRun` to `false`, and starts the brief run while dropping `task`. **Likelihood is Low.** The UI sends one run kind per request; only a malformed API call hits this.

6. **`laneStartProblem` defaults `laneActive` to `true` and skips `recordsDir()` when `activeLanes` is omitted.** `server/runs.js:1002-1021`, `server/runs.js:328-346`, `server/index.js:785`. When `createRunsApi` is called directly without `activeLanes` or `isLaneActive`, `laneStartProblem` checks raw `runsFolder` instead of `recordsDir()` at lines 1005 and 1011, and falls back to `laneActive = true` at line 1019 instead of checking `readActiveLanesChoice(activeLanesFileFor(projectRoot, folder))` as `laneStatesFor` does at line 345. **Likelihood is Low.** `server/index.js:785` always supplies `activeLanes: () => activeLanes` before serving requests, so the bridge is unaffected.

## Checked and clean

- `cachedRunRecords` (`server/runs.js:409-511`): checks `stat.ino`, `stat.size`, `stat.mtimeMs`, a 512-byte head sample and a 512-byte tail sample at the old offset, reads unread bytes in 4 MB chunks through the fd up to `stat.size`, carries incomplete lines across chunk boundaries with `StringDecoder`, and hands callers frozen arrays of frozen records.
- `roomRecords` and `runsViewFor` (`server/runs.js:2462-2540`): path caches expire at 30 seconds and clear at 1,024 keys, `cachedRoomFallbacks` caps at 1,024 paths, `cachedRunsViewByLane` caps at 64 entries and clears on source change, and `isAppendOnlyExtension` verifies reference identity on first and last prior elements.
- `GET /api/control/runs/conversation` masking (`server/runs.js:2669-2678`, `src/model/conversation.js:13-36`, `131-218`): prompt, agent text, tool labels, end text, unknown JSON events and raw fallback lines all pass through `maskKeys`, `maskProfilePaths` and `SECRET_FIELD` redaction before truncation to 4,000 characters, and `runLogInside` rejects log paths outside the runs folder.
- Active and hidden lane checks through `createBridge` (`server/runs.js:777`, `989-1022`, `2805`, `2883`, `server/active-lanes.js:309-327`): both explicit and `auto` starts through the bridge check `isLaneHidden`, `isChosen` and `isLaneActive` against the current project's saved files.

## Proposed briefs

### Mask live running task and output lines, and scope conversation reads to the room

Medium Findings 1 and 2. In `snapshot()` (`server/runs.js:1252-1253`), mask `out.task` with `maskProfilePaths(maskKeys(taskLabel).text)` to match `maskRecordCommits`. In `maskRunText()` (`server/runs.js:1355-1359`) or `take()` (`server/runs.js:1623`), apply `maskProfilePaths` so live `running[i].lastLines` mask home paths too. In `GET /api/control/runs/conversation` (`server/runs.js:2603`), filter `records` with `await roomRecords(readAllRunRecords(recordsPath()))` so another project's run is never returned. Add tests in `tests/public-masking.test.js` for live `running[0].task` and `running[0].lastLines` masking, and in `tests/bridge-routes.test.js` for refusing a foreign project's conversation with 404.

Files: `server/runs.js`, `tests/public-masking.test.js`, `tests/bridge-routes.test.js`.

### Reuse capped live-touch entries, reject mixed task and brief starts, and align `laneStartProblem` fallback

Optional cleanup for Low Findings 3, 5 and 6 (or record in `docs/agents/architecture/LIMITS.md` per `ORCHESTRATOR.md`). In `touchedForLog` (`server/runs.js:1140-1144`), return the cached 50-entry partial list when `same && cached.cut && info.size >= cached.size && info.mtimeMs >= cached.mtimeMs`. In `POST /api/control/runs` (`server/runs.js:2742`), also reject `body.task !== undefined && body.briefs !== undefined` with `RUN_KIND_PROBLEM`. In `laneStartProblem` (`server/runs.js:1002-1021`), use `recordsDir()` and read `readActiveLanesChoice` when `activeLanes` and `isLaneActive` are omitted. Add focused checks in `tests/runs-cache.test.js` and `tests/project-dispatch.test.js`.

Files: `server/runs.js`, `tests/runs-cache.test.js`, `tests/project-dispatch.test.js`.

### Pass `runsFolder` to `createControlApi` and `lanesSource.folder` to `createRunsApi`

Low Finding 4 (or record in `docs/agents/architecture/LIMITS.md`). Accept `runsFolder` in `createControlApi` (`server/control.js:175-194`) and pass it to `readLaneCosts({ agents, file })`; in `server/index.js:780` and `811-815`, pass `bridgeRunsFolder` (or include `lanesSourceObject.folder`). Test `createBridge({ lanesSource: { folder } })` without `MACHINEROOM_RUNS` on `/api/control/costs` and `/api/control/agents`.

Files: `server/control.js`, `server/index.js`, `tests/lane-costs.test.js`.

## Orchestrator's grading

Both Mediums hold on main: `snapshot()` copies the live task as is, `maskRunText` skips `maskProfilePaths`, and the conversation route reads `readAllRunRecords` with no `roomRecords` filter. P961 fixes both. Low Findings 3 to 6 are recorded in `docs/agents/architecture/LIMITS.md` and get no brief.
