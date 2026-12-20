# Open findings from the December 2026 deep audits and reviews 100 to 127

Deep audits checked against `main` at `d397d4cd` (version 0.1.463, P1016; backend finding 7 fixed by P1017 at `50c1b0a9`). Reviews 100 to 127 checked against `main` at `d566da08` (version 0.1.463, P1018). No code, audit or review files were edited.

| Audit or review | Findings | Fixed | Open | Cannot tell |
| --- | ---: | ---: | ---: | ---: |
| `AUDIT-2026-12-BACKEND.md` (P790) | 13 | 13 | 0 | 0 |
| `AUDIT-2026-12-CORE-RUNNER.md` (P792) | 20 | 20 | 0 | 0 |
| `AUDIT-2026-12-ENGINE-LEAKS.md` (P818) | 14 | 14 | 0 | 0 |
| `AUDIT-2026-12-ENGINE-UI.md` (P791) | 14 | 14 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-100.md` (P898) | 3 | 2 | 1 | 0 |
| `AUDIT-2026-12-REVIEW-101.md` (P900) | 1 | 1 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-102.md` (P902) | 3 | 3 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-103.md` (P912) | 8 | 8 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-104.md` (P919) | 4 | 3 | 1 | 0 |
| `AUDIT-2026-12-REVIEW-105.md` (P921) | 3 | 3 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-106.md` (P923) | 1 | 1 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-107.md` (P924) | 4 | 4 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-108.md` (P929) | 5 | 3 | 2 | 0 |
| `AUDIT-2026-12-REVIEW-109.md` (P933) | 5 | 2 | 3 | 0 |
| `AUDIT-2026-12-REVIEW-110.md` (P944) | 3 | 2 | 1 | 0 |
| `AUDIT-2026-12-REVIEW-111.md` (P935) | 1 | 1 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-112.md` (P938) | 1 | 1 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-113.md` (P941) | 2 | 2 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-114.md` (P950) | 1 | 1 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-115.md` (P953) | 1 | 1 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-116.md` (P959) | 6 | 2 | 4 | 0 |
| `AUDIT-2026-12-REVIEW-117.md` (P960) | 4 | 0 | 4 | 0 |
| `AUDIT-2026-12-REVIEW-118.md` (P962) | 4 | 3 | 1 | 0 |
| `AUDIT-2026-12-REVIEW-119.md` (P965) | 3 | 2 | 1 | 0 |
| `AUDIT-2026-12-REVIEW-120.md` (P968) | 7 | 4 | 3 | 0 |
| `AUDIT-2026-12-REVIEW-121.md` (P975) | 0 | 0 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-122.md` (P976) | 3 | 2 | 1 | 0 |
| `AUDIT-2026-12-REVIEW-123.md` (P978) | 4 | 4 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-124.md` (P979) | 0 | 0 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-125.md` (P980) | 2 | 1 | 1 | 0 |
| `AUDIT-2026-12-REVIEW-126.md` (P989) | 2 | 2 | 0 | 0 |
| `AUDIT-2026-12-REVIEW-127.md` (P999) | 6 | 6 | 0 | 0 |
| Total | 148 | 125 | 23 | 0 |

## `AUDIT-2026-12-BACKEND.md` (P790)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| 1 | High | Quiet lane freezes the bridge on Windows | fixed by P795 | `server/lanes-source.js:33, 1239-1244` throttles lock checks to 30 s and moves `lastGrowth` when alive. |
| 2 | Medium | Long tool call ends a Claude session run | fixed by P798 | `server/claude-sessions.js:18, 244, 416-417, 553` keeps open `tool_use` ids and uses a 30-minute quiet window while any are open. |
| 3 | Medium | OpenCode replays old sessions every hour | fixed by P798 | `server/opencode-sessions.js:161, 468, 475, 507-516` preserves `resumeSince` from `time_updated + 1` when an id leaves `forgotten`. |
| 4 | Medium | `GET /api/control/runs` rereads live logs whole | fixed by P801 | `server/runs.js:1134-1212` caches byte offset and summary for growing logs; caveat: line 1163 (`!cached.cut`) falls back to reading from 0 once a run writes 50 or more distinct files (Review 116 Low Finding 3, listed in `LIMITS.md`). |
| 5 | Medium | AGY holds outside conversations in memory | fixed by P798 | `server/agy-sessions.js:14, 16, 493-496, 559-598, 839` caps held `content` at 2,000 chars and marks a root `outside` after 20 paths with no majority, clearing `held`. |
| 6 | Medium | Bad keys or labels file is wiped on next write | fixed by P801 | `server/family.js:82-97, 287-306, 363-369, 809-813, 893-902` strips a leading BOM and uses strict reads before writes; caveat: valid non-object JSON such as `[]` or `null` in labels still reads as `{}`. |
| 7 | Low | Scans rerun git and meta reads forever | fixed by P795 and P1017 | `server/lanes-source.js:630-638, 843-853, 971-973`. P795 cached timeout nulls for 60 s and pruned deleted logs from `waitingMeta`. P1017 returns `false` from `inRoomRepo` when `checkoutOf` returns `false`, so a non-git `meta.project` settles after one scan without rereading meta or retrying git, while timeouts still return `null` and retry after 60 s. |
| 8 | Low | Codex rollouts are searched on every call | fixed by P795 | `server/lanes-source.js:1348-1349` caches `run.rolloutFile` on the run. |
| 9 | Low | Full reread of `runs.jsonl` can lose a record | fixed by P795 | `server/lanes-source.js:280-299` reads exact `stat.size` bytes through an fd on full reread. |
| 10 | Low | Lower-case project path finds no Claude sessions | fixed by P798 | `server/claude-sessions.js:102-104, 165-166` compares project slugs case-insensitively on `win32`. |
| 11 | Low | Lane message maps only grow | fixed by P801 | `server/orchestrators.js:83, 793-796, 997-1012, 1047` and `server/runs.js:1286-1291` drop `laneSent` and `laneBackups` when a ticket ends and remove inbox ids after 10 minutes. |
| 12 | Low | Plain folder is walked synchronously on every save | fixed by P801 | `server/index.js:5, 101, 126-157, 296, 307, 1555` makes `walkFiles` async and skips `.venv`, `target` and `build`. |
| 13 | Low | Each MCP session ends in a synchronous `taskkill` | fixed by P801 | `server/mcp.js:16, 298-314` defers `killTree` by 2 s on an unref'd timer cleared on exit; P808 noted the exit window in `LIMITS.md` and P822 added `stop()` cleanup. |

## `AUDIT-2026-12-CORE-RUNNER.md` (P792)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| 1 | High | Ordinary folder passes as lane worktree | fixed by P796 | `scripts/run-lane.mjs:709-712` verifies `rev-parse --show-toplevel` matches the candidate path and `.git` is a file. |
| 2 | High | Merge finish stages unrelated edits after checks | fixed by P797 | `scripts/merge-lane.mjs:520-525, 530-544, 565-575`. P807 added refusal of unstaged tracked edits; only the written changelog is staged and staging errors are surfaced. Caveat: already-staged index edits made between prepare and finish are not checked against a saved index tree hash. |
| 3 | Medium | Killed harness can record exit zero | fixed by P796 | `scripts/run-lane.mjs:2714, 2776-2783, 2838` maps null exit to 1 and forces `finalCode = 1` when killed; caveat: `record.exitCode` at `:2892, 2908, 2956` still stores raw `result.code` alongside `killed`. |
| 4 | Medium | Failed kill leaves timeout waiting forever | fixed by P796 | `scripts/run-lane.mjs:342-379, 1025-1059, 2733-2745, 2806-2809` bounds check and harness cleanup waits and retains process tracking when cleanup fails. |
| 5 | Medium | Runner commit failure stays green | fixed by P796 | `scripts/run-lane.mjs:2838, 2986, 3042-3061` forces `finalCode = 1` on failed commit while keeping `result.code` for `failoverKind`. |
| 6 | Medium | Configured Windows batch shim cannot start | fixed by P796 | `scripts/run-lane.mjs:1222-1234, 2499` resolves npm JS `.cmd`/`.bat` shims via `process.execPath` and throws on other batch files; P821 switched path helpers to `win32`. |
| 7 | Medium | Failed worktree setup skipped on retry | fixed by P796 | `scripts/run-lane.mjs:859-867` writes `machineroom-setup-pending` until copy, setup and linking succeed, then retries while it exists. |
| 8 | Medium | Merge check rejects identical tree | fixed by P797 | `scripts/merge-lane.mjs:296-302, 322-331` skips `vitest related` on an empty diff while keeping the build. |
| 9 | Medium | Concurrent sessions mix writes under one agent | fixed by P797 | `src/model/state.js:49-65, 275-279, 344-420` tracks calls and writes per `runId` via `workByRun`. |
| 10 | Medium | Idle eviction forgets calls while run is open | fixed by P797 | `src/model/pipeline.js:36-37, 65-95, 198-201` keeps open-run parsers for `4 * RUN_IDLE_MS`, flushes open calls and emits failed `run.end` on expiry (refined by P808, P812, P815, P830, P834 and P972). |
| 11 | Medium | Replay cannot find a file learned live | fixed by P797 | `src/model/pipeline.js:370-383` calls `pipeline.learn` on `tool.start` file touches during replay. |
| 12 | Medium | Copilot starts twice and emits success for failed run | fixed by P797 | `src/model/pipeline.js:76, 186, 213` and `src/model/parsers/copilot.js:30-40, 181-188` use `outerRunLifecycle: true` and pass terminal status into `flush`. |
| 13 | Medium | AGY shows a worker whose launch failed | fixed by P802 | `src/model/parsers/agy.js:179-185, 224-228` calls `failInvoke` on `step.state === 'ERROR'`; caveat: line 226 checks `step.state === 'ERROR'` rather than `!ok`, so a `DONE` call carrying `tool_info.error` would still call `finishInvoke`. |
| 14 | Medium | Codex loses paths supplied on completion | fixed by P802 | `src/model/parsers/codex.js:79-107` defers empty non-complete `file_change` events until completion supplies paths. |
| 15 | Medium | OpenCode closes a running task early | fixed by P802 | `src/model/parsers/opencode.js:65` skips JSON `tool_use` parts with status `pending` or `running`. |
| 16 | Medium | Hermes labels outside path as project file | fixed by P802 | `src/model/parsers/hermes.js:353-356` restricts basename matching to bare names with no slash. |
| 17 | Medium | Hermes recordings lose all tools if export fails | fixed by P802 | `src/briefs/recording.js:123-124` falls back to `logEntries(harness, log)` when `hermesEntries(session)` is empty. |
| 18 | Medium | Native agent context cap cannot shrink old turns away | fixed by P804 | `scripts/mr-agent.mjs:1443-1451, 1776-1779` evicts oldest complete turns and warns on stderr if required context still exceeds the cap. |
| 19 | Low | Claude search can light different project with same name | fixed by P802 | `src/model/parsers/claude.js:2, 113-118` reuses shared `folderTouch(ctx, raw)`. |
| 20 | Low | Environment flag overrides `--no-sessions` | fixed by P801 | `bin/machine-room.mjs:126-129, 203, 234, 240, 253, 306` and `server/index.js:909-912` give explicit `false` precedence over `MACHINEROOM_SESSIONS=1` on startup and project switch. |

## `AUDIT-2026-12-ENGINE-LEAKS.md` (P818)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| 1 | Medium | Trail buffers left without disposal on length change | fixed by P823 | `src/engine/agents.js:884-908` reuses matching buffers and disposes the old `LineGeometry` before rebinding. |
| 2 | Medium | Bloom off leaves renderer disposal callbacks on room scene | fixed by P823 | `src/engine/bloom.js:56-129` and `src/engine/room.js:1810-1820, 1985-1986` track and remove `'dispose'` listeners registered during Bloom renders before disposing. |
| 3 | Medium | Bloom context failure strands main room | fixed by P823 | `src/engine/bloom.js:133-160` and `src/engine/room.js:1825-1834` roll back partial setup and return `null` without throwing out of `Stage`. |
| 4 | Medium | Background tab accumulates touch animation backlog | fixed by P823 | `src/engine/room.js:1069-1080, 1232-1237` caps `pendingTouches` at `STAR_POOL` (48) and releases dropped holds; P834 also capped card `touchLife` at 48. |
| 5 | Medium | Live parser keeps removed paths in file and folder indexes | fixed by P836 | `src/model/pipeline.js:35, 244-255, 300-347`, `src/model/fileIndex.js:49-85` and `src/Stage.jsx:1340-1346` cap learned paths at 2,000, apply deltas and replace snapshots (refined by P842b, P842c and P846). |
| 6 | Medium | Last project-sized card caches survive room teardown | fixed by P823 | `src/engine/cards.js:1799-1806`, `src/model/folderView.js:161-163` and `src/engine/room.js:1994` clear module caches in `cards.dispose()`. |
| 7 | Medium | Seek leaves frame-discovered agent views in wrong lifetime | fixed by P836 | `src/model/state.js:284-288`, `src/engine/room.js:628-631, 1596-1613` and `src/model/player.js:36-47` store `frameDescriptor` and reconcile frame views on seek (refined by P842b). |
| 8 | Low | Expired queue-only runs leave state entries behind | fixed by P830 | `src/model/pipeline.js:49, 76-85, 158, 176, 189, 250` and `src/model/state.js:409-416` emit `run.end` for expired queue-only origins and delete `workByRun`. |
| 9 | Low | Model holds old session IDs for page lifetime | fixed by P830 | `src/model/state.js:138-146` caps stored session IDs at `SESSION_LIMIT` (200). |
| 10 | Low | Delete markers survive removal of their files | fixed by P823 | `src/engine/room.js:31, 328-332, 1422-1428, 1500-1505` caps delete markers at 512; P834 tied them to file objects so replacements retire stale markers. |
| 11 | Low | Partial line grows for life of active parser | fixed by P830 | `src/model/parsers/common.js:15-43` caps partial tails at `LINE_TAIL_LIMIT` (1 MiB) and skips until the next newline. |
| 12 | Low | Finished or unmatched worker IDs linger in active parsers | fixed by P830 | `src/model/parsers/hermes.js:174-182, 195, 281` prunes expired `awaitingWorker` records (extended by P1012) and `src/model/parsers/claude.js:38, 159-167` caps finished children at 200. |
| 13 | Low | Viewport guards allow zero drawing buffer or non-finite size | fixed by P823 | `src/engine/camera.js:129-145`, `src/engine/bloom.js:12-22, 102-108` and `src/engine/room.js:33-36, 287-300, 1614-1628` guard finite positive sizes and keep at least one backing pixel per axis. |
| 14 | Low | Removed sub orchestrators leave terminal side entries | fixed by P823 | `src/engine/room.js:333, 340-341` and `src/engine/agents.js:1576-1596, 1618, 1752, 1759` delete `chipSides` on view removal. |

## `AUDIT-2026-12-ENGINE-UI.md` (P791)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| 1 | Medium | Pointing at an agent's shape never favours its labels | fixed by P799 | `src/engine/room.js:489` raycasts over the empty lens surface while keeping the canvas pointer-transparent; P809 added `.lens-failures` to the exclusion list. |
| 2 | Medium | Traces and touch stars aim at the wrong row after scroll | fixed by P799 | `src/engine/cards.js:183-185, 1143-1149, 1230-1244` unifies scroll-adjusted row math across list sizes; P809 tightened bounds to `slot < -0.5 || slot > rows - 0.5`. |
| 3 | Medium | Live reset leaves old calls glowing in the room | fixed by P800 | `src/Stage.jsx:491-496, 1320` calls `room?.reset(player.state)` after clearing parser and player state before replacement frames. |
| 4 | Medium | Lane send can erase the next draft | fixed by P803 | `src/ui/LaneConversation.jsx:254, 438-441, 623-629` clears a running-lane draft only when selection and trimmed draft still match. |
| 5 | Medium | Refreshing Live can reopen the recording just left | fixed by P800 | `src/App.jsx:61-67, 70-72, 171-175` deletes `replay`, `recording`, `tour`, `scale` and (via P810) `fixture` when switching to Live. |
| 6 | Medium | Pausing a flying star leaves its tone playing | fixed by P799 | `src/engine/stars.js:248-249, 306-312` stops flight audio at speed 0 while keeping the star drawn and resumes with finite duration. |
| 7 | Medium | Right click picks, interrupted drag keeps turning camera | fixed by P799 | `src/engine/camera.js:233-264, 279-286, 483-492` requires primary pointer, tracks `pointerId`, cancels on `pointercancel` and `blur` (P809 allows same-pointer restart). |
| 8 | Medium | Folder rename leaves old path in Inspector and assistant | fixed by P800 | `src/Stage.jsx:498-500, 770-791` keys both caches on `fileVersion` as well as counts; `dropFile` increments `fileVersion`. |
| 9 | Low | Hidden card still blocks clicks and cuts holes | fixed by P799 | `src/engine/cards.js:897-906, 1010-1030` disables `occluder.visible` and pointer events at opacity 0; P809 also disabled `card.items.style.pointerEvents`. |
| 10 | Low | Large-folder overflow count cannot scroll into view | fixed by P799 | `src/engine/cards.js:766-778` adds the 22 px overflow footer height to the scroll clamp and keeps it out of row indexing. |
| 11 | Low | Clearing Git tree discards buffers before freeing them | fixed by P799 | `src/engine/gitTree.js:447-454` disposes `lineGeometry` and `pointGeometry` before replacing attributes in `empty()`. |
| 12 | Low | Assistant can take focus away from a modal | fixed by P803 | `src/ui/Assistant.jsx:106, 133-137` guards `/` against `[role="dialog"]` and checks `[role="dialog"][aria-modal="true"]` before delayed focus. |
| 13 | Low | Escape from Agents list also clears room selection | fixed by P803 | `src/ui/Transport.jsx:250-258, 332-333` consumes `Escape` on `document` when focus is inside the list and returns focus to the toggle. |
| 14 | Low | Disposed room can finish scheduled notes on next screen | fixed by P799 | `src/engine/room.js:1979-1982` calls `sound?.stopRoom?.()` in `dispose()`. |

## `AUDIT-2026-12-REVIEW-100.md` (P898)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| 1 | Medium | Starting lane rereads other runs' logs on every interrupt poll | fixed by P899 | `server/runs.js:2103-2129` checks `readLockState(lane)` first and gates `currentOpenRuns()` to once per 1000 ms while polling locks every 20 ms (`tests/lane-interrupt.test.js:1325-1379`). |
| 2 | Medium | Hermes database guess can leave a lane in the owner feed | open | `scripts/run-lane.mjs:2548, 2560, 2590-2598, 2800-2803` and `server/hermes-sessions.js:310-337`: `refreshSession` saves the first `tentativeSessionId` and stops polling, and exiting without a printed or usage ID clears it so the session is no longer excluded from the owner feed (listed in `LIMITS.md:41`). It stays open as a recorded limit: P1020 kept the guess after exit, which brings back review 99 finding 1 (an owner session hidden for good), so it was not merged. |
| 3 | Medium | Family Tree confirmation can show one mode and save another | fixed by P1019 | `src/ui/FamilyTree.jsx`, `src/control/client.js`, `src/control/mock.js` and `server/orchestrator.js`: `askSetup` sends the shown `mode` on implicit-mode harness changes, and `setHarness` answers 409 `The mode changed while the card was open. Open it again.` when the resulting mode does not match. Requests without `mode` keep the old behaviour. |

## `AUDIT-2026-12-REVIEW-101.md` (P900)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| 1 | Medium | Interrupt can wait out a whole readiness retry | fixed by P901 | `scripts/run-lane.mjs:2601-2603, 2938-2946`, `server/runs.js:2093-2112` and `server/lanes-source.js:813, 1360-1361` preserve `bridgeStartedAt` on readiness retries and match on either `bridgeStartedAt` or attempt start (refined by P903, tested at `tests/lane-interrupt.test.js:1220-1324`). |

## `AUDIT-2026-12-REVIEW-102.md` (P902)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| 1 | Medium | Conversation shows failed attempt while retry is live | fixed by P903 | `server/runs.js:2636-2642, 2686` checks `currentOpenRuns()` when `!record || record.retried === true`, requires `item.attemptStartedAt` for retried records, and returns the retry start (`tests/lane-interrupt.test.js:1295-1324`). |
| 2 | Medium | Retry counts first attempt's time and can miss its backup | fixed by P903 | `scripts/run-lane.mjs:2841, 2885, 2944-2945` gives the retry `startedAt: Math.max(Date.now(), startedAt + 1)` while keeping `bridgeStartedAt: lockStart`, and measures `minutes` and `startFailed` from the attempt start (`tests/run-lane.test.js:2270-2312`). |
| 3 | Medium | Successful retry leaves first attempt blocked in task list | fixed by P903 | `scripts/run-lane.mjs:2944` and `server/lane-tasks.js:125-190` give the retry a strictly later `startedAt` so `buildRecoveryIndex` and `succeededLaterIndexed` clear the blocked first attempt (`tests/lane-tasks.test.js:632-662`). |

## `AUDIT-2026-12-REVIEW-103.md` (P912)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| 1 | Medium | Deferred interrupt can pick up a newer dispatch on same lane | fixed by P913 | `server/orchestrators.js:979-993` captures `held` and `startedAt` before `setImmediate`, and `server/runs.js:2162-2167` requires matching `acceptedStart` and `inbox` identity (`tests/lane-interrupt.test.js:585-615`). |
| 2 | Medium | Interrupt can stop retry and continue from failed first log | fixed by P913 | `scripts/run-lane.mjs:427-430, 488-489` reports `lane stop result:`, `server/runs.js:1867-1872` retries once on `changed` or a matching retry lock, and `server/runs.js:2218` uses `logRunName(stopResult.logPath)` (`tests/lane-interrupt.test.js:616-648`). |
| 3 | Medium | Stopping retry can leave only first attempt's record | fixed by P913 | `server/runs.js:1362-1373` keys `hasRecordForLaneSince` by log run name when `logPath` is supplied, and lines `1420, 1899` use `meta?.startedAt` or `item.stoppedAttemptStart` (`tests/lane-interrupt.test.js:972-982`). |
| 4 | Medium | Route-specific retry match paths lacked test coverage | fixed by P913 | Lock-only touched files (`server/runs.js:1216-1225`), refusal log lookup (`1392`), owner Stop matching (`1943-1955`), and source metadata fallback (`server/lanes-source.js:813`) are tested at `tests/lane-interrupt.test.js:964-982` and `tests/lanes-source.test.js:2070-2085`. |
| 5 | Medium | Credential deadline test can hang if wait call is skipped | fixed by P914 | `tests/credential-lock.test.js:341-355` increments `now++` on every `performance.now()` read and checks `wait` received `25` ms delays (`fb264fd9`). |
| 6 | Medium | Check timeout test can pass without stopping the child | fixed by P914 | `tests/check-timeout.test.js:53-86` stubs `list: () => []` and asserts `kill(child)`, `child` exit at 20 ms, pending at 20 ms and 79 ms, and resolution at 80 ms. |
| 7 | Medium | History tests can pass with wrong retained frames | fixed by P915 | Soak test fixed by P915 (`tests/soak.test.js:159-175`); open-run history test fixed by P918 (`tests/lanes-source.test.js:765-801`), waiting for `seq === 505` before reopening `/events`. |
| 8 | Medium | No-open check can pass before browser decision | fixed by P915 | `tests/machine-up.test.js:233-246` fetches `/api/health` after startup passes the browser decision and waits for child close to drain stdout before checking output. |

## `AUDIT-2026-12-REVIEW-104.md` (P919)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| H1 | High | `laneTicket` exposes live ticket record and breaks `project-dispatch.test.js` | fixed, brief not found | Orchestrator commit `aaf0324e`: `copyLaneTicket` (`server/runs.js:3033-3040`) returns a shallow copy omitting `interruptCount` for `laneTicket` (`3053-3058`), passing `tests/project-dispatch.test.js:1637-1657`. |
| M1 | Medium | Stop returning `attempt: null` answers 200 while leaving run alive or marking failure owner-stopped | fixed by P920 | `server/runs.js:1876-1926` calls `releaseUnstopped()` and returns 409 when `ended` or `result.attempt === null && !enteredKill`, and kills live pre-lock `item.child` (`tests/lane-interrupt.test.js:649-700`). |
| M2 | Medium | Deleted lock at end of stop reports `{ changed: true }`, and mismatch returns 500 instead of 409 | fixed by P920 | `scripts/run-lane.mjs:519, 548, 559` guards `afterKill.trim() !== ''` and `afterFinal.trim() !== ''`, and `server/runs.js:1766-1768` maps mismatch output to HTTP 409 `STOP_MISMATCH_PROBLEM` (`tests/lane-interrupt.test.js:919-962`). |
| L1 | Low | Shutdown during `waitForItemClose` still writes a record, and retry overwrite before `holder.pid` kill reports first log | open | `server/runs.js:1903-1925` has no `if (stopped)` guard after `waitForItemClose` before calling `recordRefusal`, and `scripts/run-lane.mjs:476-489, 518-522` still reports `checked` if a retry overwrites the lock between lines 476 and 486 (listed in `LIMITS.md:27`). |

## `AUDIT-2026-12-REVIEW-105.md` (P921)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Missing `notifyRefusal` in `releaseUnstopped` drops pre-log refusal wakeup | fixed, brief not found | Orchestrator commit `3c75c78e`, tested by P922: `releaseUnstopped` (`server/runs.js:1876-1886`) calls `recordRefusal` then `notifyRefusal` (`tests/lane-interrupt.test.js:885-918`). |
| M2 | Medium | `stopLane` treats lock deleted during `list()` as different or newer run | fixed, brief not found | Orchestrator commit `3c75c78e`: `scripts/run-lane.mjs:455-459` returns `reportStop(null)` with exit 0 when `before && checked.trim() === ''` (`tests/run-lane-stop.test.js:1026-1064`). |
| L1 | Low | `laneTicketsFor` still returns raw `laneTickets` entries | fixed by P922 | `server/runs.js:3059-3067` returns `copyLaneTicket(held)` with the shared `inbox` array and without `interruptCount` (`tests/project-dispatch.test.js:1661-1690`). |

## `AUDIT-2026-12-REVIEW-106.md` (P923)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| L1 | Low | Interrupting failover backup during deferred `projectCheck` kills primary and continues finished backup | fixed by P928 | `matchesBackupAttempt` (`server/runs.js:2097-2101`), `liveBackup` (`server/orchestrators.js:924-934`), `backupHeld` (`940-950`) and `interruptLane` (`server/runs.js:2172-2175`) reject backup interrupts once `<backup>.lock` is released at `scripts/run-lane.mjs:2344`; docs audit 12 (`239a7911`) dropped this from `LIMITS.md`. Caveat: a narrower race remains if the lock disappears between `stillSelected()` and `runStopCommand`. |

## `AUDIT-2026-12-REVIEW-107.md` (P924)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Cleanup failure after runner kill loses the interrupt | fixed by P927 | `scripts/run-lane.mjs:486-490` calls `reportStop(attempt)` on the first successful kill before cleanup, and `server/runs.js:1758-1760` accepts `attempt.log` even on non-zero exit or timeout. |
| M2 | Medium | Natural exit during kill phase can return 200 and restart finished attempt | fixed by P927 | `scripts/run-lane.mjs:506-510` emits `reportStop({ ended: true })` when `triedKill && !attempt && failed === 0`, and `server/runs.js:1758, 1888-1892` return HTTP 409 without restarting. |
| M3 | Medium | Stopping a live failover backup misses the backup's stop record | fixed by P928 | `server/runs.js:1459-1489` (`recordStoppedBackup`) writes the stopped backup row from metadata, called at `1919-1921` when `!item || targetLane !== item.entry.lane` (primary stops later covered by P931, branch by P930). |
| M4 | Medium | Finished backup claim accepts messages and blocks later primary interrupts | fixed by P928 | `liveBackup` (`server/orchestrators.js:926-934`), `matchesBackupAttempt` (`server/runs.js:2097-2101`), `stillSelected` (`2174-2182`), `stopSectorLanes` (`2021-2027`) and `laneTicketsFor` (`3064`) end stale backup claims. |

## `AUDIT-2026-12-REVIEW-108.md` (P929)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Stopped queue/brief backup cannot continue from its recorded branch | fixed by P930 | `server/runs.js:1469-1485` reads the live worktree branch separately from `meta.queue` and sets `record.branch = branch` after `runRecord(...)` (brief ownership/suffix later covered by P934 and P956). |
| M2 | Medium | Interrupt addressed to finished primary can kill live backup | fixed by P931 | P931 (`08092f53`) and `4c5255a2` (no brief): `receiveLaneMessage` (`server/orchestrators.js:957-995`) routes primary replies to the live backup, `stillSelected` (`server/runs.js:2174-2176`) rejects primary interrupts while `hasLiveBackup` (`server/orchestrators.js:1927`) is true. |
| M3 | Medium | Stopping the shared runner can leave the backup with no stop record | fixed by P931 | `sharedBackupForStop` (`server/runs.js:1843-1865`) snapshots a live backup sharing the primary runner PID before `runStopCommand`, and line `1922` calls `recordStoppedBackup`. |
| M4 | Low | Harness kill reports success while runner still owns the lane | open | Orchestrator graded Low (Medium in review). `scripts/run-lane.mjs:486-498, 552` prints `reportStop(attempt)` on the first successful kill even when killing the runner fails, and `server/runs.js:1758-1760` accepts `attempt.log` without verifying the runner exited (listed in `LIMITS.md:28`). |
| M5 | Low | Runner starts a backup after sector Stop refuses its claim | open | Orchestrator graded Low (Medium in review). `server/orchestrators.js:1082-1084` returns HTTP 409 from `takeOver`, but `scripts/run-lane.mjs:2319-2320` ignores the boolean return value of `claimBackupTicket` and enters `startLane` (listed in `LIMITS.md:28`). |

## `AUDIT-2026-12-REVIEW-109.md` (P933)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Brief backup can be refused on owner check or finish on primary branch | fixed by P934 | `continuedBriefPrimaryLane` (`scripts/run-lane.mjs:1653-1666`) lets `briefProblems` validate against `primaryLane || options.lane` (`2174`), while `buildPrompt` (`src/briefs/briefs.js:201-203`), `startLane` (`scripts/run-lane.mjs:2409-2411`) and `runnerCommit` (`685`) keep the continued branch. |
| M2 | Medium | Resumed queue delivers the same reply to later tasks | fixed by P934 | `scripts/run-lane.mjs:1923` passes `continueFrom: ''` to later tasks in `runQueue`'s callback so only the resumed task reads the interrupt file. Caveat: bridge-written rows in `recordRefusal` still read dispatch-wide `item.continueFrom` (Review 110 L3). |
| M3 | Low | Continued backup's own failover leaves replies aimed at its ended attempt | open | Orchestrator graded Low (Medium in review). `server/orchestrators.js:1077-1081` validates `takeOver` against `allLanes[held.lane]?.fallback` rather than the active lane, and `server/runs.js:2165-2177` looks up only `running.get(lane)` or `running.get(held.lane)` (listed in `LIMITS.md:29`). |
| M4 | Low | Primary stop can miss a backup that starts while the stop command runs | open | Orchestrator graded Low (Medium in review). `server/runs.js:1865-1866` snapshots `sharedBackupForStop` before `runStopCommand`, and `scripts/run-lane.mjs:486-492` only reports the target lane's lock log and start (listed in `LIMITS.md:29`). |
| M5 | Low | Reply disappears if continuation fails over before its harness reads it | open | Orchestrator graded Low (Medium in review). `scripts/run-lane.mjs:2321, 2325` clears `continueFrom: ''` on failover and rebuilds the prompt without `interruptText` (listed in `LIMITS.md:29`). |

## `AUDIT-2026-12-REVIEW-110.md` (P944)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Detached brief backup can continue on the primary's feature branch | fixed by P956 | `scripts/run-lane.mjs:1653-1666, 2170, 2187, 2215, 2403, 685` recovers `primaryLane` from failover history and carries `branchSuffix` through prompt, `startLane`, detached lost-run check and `runnerCommit`. |
| M2 | Medium | Later primary queue task cannot resume after an earlier task failed over | fixed by P957 | `server/runs.js:1402, 1453` reads the live branch and preserves `record.branch = branch` on killed queue rows after `runRecord(...)`. |
| L3 | Low | Later stopped queue task inherits an earlier task's continuation link | open | `server/runs.js:1430-1432, 1450-1451` inside `recordRefusal` still read dispatch-wide `item.continueFrom` and `item.interruptedBy` instead of the stopped task's own metadata (listed in `LIMITS.md:30`). |

## `AUDIT-2026-12-REVIEW-111.md` (P935)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| L1 | Low | Failed checkout lookups remain in `checkoutMisses` after logs are removed | fixed by P1017 | `server/lanes-source.js:632-635` deletes the key from `checkoutMisses` when `checkoutOf(project)` returns `false` (non-git or missing path). Caveat: transient `null` (timeout) and `''` results at line `637` remain uncapped and are not pruned during scans (`971-979`), only cleared in `stop()` (`1327`); `LIMITS.md:31` still carries the older note. |

## `AUDIT-2026-12-REVIEW-112.md` (P938)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Full tree recovery keeps touched files no longer in the snapshot | fixed by P940 | `src/live/livePlayer.js:97-105` (`replaceFiles`) passes every path in `state.files.keys()` missing from the snapshot to `removeFiles(gone)` regardless of read/write/failed counts, while still deferring paths held by working agents. |

## `AUDIT-2026-12-REVIEW-113.md` (P941)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Stream reset leaves pipeline `lastTime` at pre-reset activity | fixed by P943 | `src/model/pipeline.js:262` clears `lastTime = 0` inside `reset()`. |
| L2 | Low | Roster documentation omits the in-flight poll guard | fixed, brief not found | Orchestrator commit `b170d29b`: `docs/agents/architecture/ROOM.md:30` states that `room.keepRoster(list)` drops an absent frame-made view that existed when the poll began and keeps one made after it began until a later poll. |

## `AUDIT-2026-12-REVIEW-114.md` (P950)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Player keeps old `state.latest` clock when pipeline resets | fixed, brief not found | Orchestrator commit `1e0b79b3`: `src/Stage.jsx:459, 493` sets `state.latest = 0` inside `resetRunState(state)`, called by `resetLive`. Caveat: `eventAt` and `receivedAt` in `src/live/livePlayer.js:10-14, 135-138` are not reset by `resetLive`. |

## `AUDIT-2026-12-REVIEW-115.md` (P953)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | New native inbox batch can lose replies while reporting success | fixed by P954b | `scripts/mr-agent.mjs:1457-1509, 1769-1775` (`boundNewInbox`) keeps all new replies intact when possible or marks each cut reply with `[start cut]`, and ends with all replies pending if even prefixes cannot fit. Caveat: see Review 119 L3 (`LIMITS.md:35`). |

## `AUDIT-2026-12-REVIEW-116.md` (P959)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Live `running[i].task` and `running[i].lastLines` unmasked | fixed by P961 | `server/runs.js:1273, 1279, 1375-1379, 1644` masks `taskLabel` and `lastLines` via `maskRunText`, which runs `maskKeys`, ticket masking and `maskProfilePaths`. |
| M2 | Medium | `GET /api/control/runs/conversation` searches all projects | fixed by P961 | `server/runs.js:2621` filters with `await roomRecords(readAllRunRecords(recordsPath()))`. |
| L3 | Low | `touchedForLog` re-reads from byte 0 after 50 written files | open | `server/runs.js:1164` sets `const grow = same && !cached.cut && ...`, so once `cached.cut` is true every poll with changed size or mtime resets `offset` to 0 and re-summarizes the log (listed in `LIMITS.md:32`). |
| L4 | Low | `createControlApi` reads `defaultRunsFolder()` instead of configured runs folder | open | `server/control.js:175, 188-194` accepts no `runsFolder` option and calls `readLaneCosts({ agents })`; `server/index.js:822-826` passes none and line `789` omits `lanesSourceObject.folder` when building `createRunsApi` (listed in `LIMITS.md:32`). |
| L5 | Low | `POST /api/control/runs` ignores `task` when sent alongside `briefs` | open | `server/runs.js:2765-2769` only rejects `hasTasks && (body.task !== undefined || body.briefs !== undefined)`, so `task` plus `briefs` without `tasks` starts a brief run and drops `task` (listed in `LIMITS.md:32`). |
| L6 | Low | `laneStartProblem` defaults `laneActive` to `true` and skips `recordsDir()` | open | `server/runs.js:1004-1020` reads raw `runsFolder` at lines `1006, 1012` instead of `recordsDir()` and defaults `laneActive = true` at line `1019` when `isLaneActive` and `activeHelper.isLaneActive` are omitted (listed in `LIMITS.md:32`). |

## `AUDIT-2026-12-REVIEW-117.md` (P960)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| L1 | Low | OpenCode keeps every message and tool ID during a long active session | open | `server/opencode-sessions.js:378-383, 428-431, 499-501` retain every tool ID in `sent` and every message ID in `info.handled` until the session closes and passes `retentionMs` in `forgetFinished` (listed in `LIMITS.md:33`). |
| L2 | Low | Hermes keeps ended sessions until the database row disappears | open | `server/hermes-sessions.js:439-448, 459-465` call `dropSession` only when the DB row disappears or enters `skipped`, so ended entries remain in `sessions` (listed in `LIMITS.md:33`). |
| L3 | Low | Replacement or fast truncation can skip transcript data | open | `server/claude-sessions.js:304` and `server/agy-sessions.js:739` reset only when `size < stream.offset`, with no inode or continuity check for same-size/larger replacement or truncate-and-regrow (listed in `LIMITS.md:33`). |
| L4 | Low | Malformed Claude child ID can point outside the session folder | open | Partially fixed: orchestrator commit `1f50b11b` checks `/^[\w-]{1,128}$/` on `agentId` at `server/claude-sessions.js:377` (`tests/claude-sessions.test.js:316, 332`). The symlink half stays open because lines `381` and `304` do not confine the resolved path with realpath (listed in `LIMITS.md:33`). |

## `AUDIT-2026-12-REVIEW-118.md` (P962)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | ACP orchestrator starts raw agent without ACP client | fixed by P964 | `server/orchestrator.js:2329-2334, 2379` wraps `cmd` with `acpRunCommand` and pipes `freshPrompt` on stdin. |
| M2 | Medium | Restricted ACP permission can become a lasting approval | fixed by P963 | `scripts/acp-run.mjs:230-235` never selects `allow_always` outside `bypass` mode, picking `allow_once`, `reject_once` (P967) or `cancelled`. |
| M3 | Medium | ACP call described in a later update loses its file touch | fixed by P963 | `src/harnesses/acp.js:218-237` tracks `call.kindKnown` and holds `startCall` until `ready` is true (refined by P966 for `in_progress`). |
| L4 | Low | ACP calls with the same ID in two sessions collide | open | `src/harnesses/acp.js:195-215, 240-241` still key `calls` by `toolCallId` alone and emit `call.id`, while `scripts/acp-run.mjs:244-249` keys by session and tool ID (listed in `LIMITS.md:34`). |

## `AUDIT-2026-12-REVIEW-119.md` (P965)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| L1 | Low | Kindless ACP call starts only when it ends | fixed by P966 | `src/harnesses/acp.js:236-237` includes `call.status === 'in_progress' && !call.kindKnown` in `ready`. Caveat: a kindless call that stays `pending` without `in_progress` still waits until end. |
| L2 | Low | Cancelled permission answer may end the whole prompt turn | fixed by P967 | `scripts/acp-run.mjs:229-236` picks `reject_once` when `allow_once` is absent outside `bypass`, using `cancelled` only when no `reject_once` option is offered. |
| L3 | Low | Later replies in a cut batch drop to a bare mark | open | `scripts/mr-agent.mjs:1486-1510` (`boundNewInbox`) restores replies in order and gives the first overflowing reply the longest tail that fits, leaving later replies as `sender: [start cut]` (listed in `LIMITS.md:35`). |

## `AUDIT-2026-12-REVIEW-120.md` (P968)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Concurrent Claude runs share child keys | fixed by P971 | `src/model/parsers/claude.js:84-85` includes `ctx.runToken` in the child prefix when `call.owner === parentKey`. |
| M2 | Medium | Lane worktrees outside the project lose file touches | open | By design: `src/model/parsers/common.js:84-90` omits `outsidePath` and returns `{ relative, touches: [] }` for paths matching `inWorktree(ctx, rawPath)`, as asserted in `tests/outside-paths.test.js:264-305` (listed in `LIMITS.md:36`). |
| M3 | Medium | Malformed Codex file changes stop frame processing | fixed by P971 | `src/model/parsers/codex.js:88` skips entries where `!change || typeof change !== 'object'`. |
| M4 | Medium | Reset retains the previous first run | fixed by P972 | `src/model/pipeline.js:261` calls `firstRunByAgent.clear()` inside `reset()`. |
| M5 | Medium | Expired run forgets earlier writes when it resumes | fixed by P972 | `src/model/pipeline.js:84, 92, 205` emits `expired: true` and tracks `expiredOpenRuns`; `src/model/state.js:407, 414-418, 433` preserves `workByRun` and `agent.runWrites` on expiry while clearing `openCalls`. |
| L6 | Low | Touched files outside the tree can accumulate without a bound | open | `src/model/state.js:171-181` (`ensureFile`) still inserts every unknown touched file and its ancestor directories into `state.files` and `state.dirs` with no cap or pruning (listed in `LIMITS.md:36`). |
| L7 | Low | AGY retains every child conversation for an open run | open | `src/model/parsers/agy.js:129-133, 154, 176`: `endChild` sets `child.ended = true` and emits `agent.end` without removing the entry from `conversations` (listed in `LIMITS.md:36`). |

## `AUDIT-2026-12-REVIEW-121.md` (P975)

No findings.

## `AUDIT-2026-12-REVIEW-122.md` (P976)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Full live log stops lane conversation from refreshing | fixed by P977 | P977 switched `tick={log.length}` to `tick={log}`, and P983 refined it to `logRevision.current.value` at `src/ui/Hud.jsx:191-199, 788, 1236, 1409` so refreshes continue past `LIVE_LOG_LIMIT` (200). |
| L2 | Low | Sent lane messages accumulate and finished statuses are polled again | fixed by P983 | `src/ui/LaneConversation.jsx:22-23, 37-45, 352, 559, 633` caps retained messages at `SENT_MESSAGE_LIMIT` (200) and skips polling statuses in `FINAL_MESSAGE_STATUSES` (`'fetched'`, `'prompted'`). Caveat: `'interrupted'` (line `30`) is not in `FINAL_MESSAGE_STATUSES`. |
| L3 | Low | Hidden room keeps making periodic and notice-driven requests | open | `src/Stage.jsx:975, 1017, 1052, 1090, 1144, 1241`, `src/ui/OrchestratorChat.jsx:346, 452, 524` and `src/ui/useBridgeHealth.js:39` do not check `visibilityState` or `document.hidden` (listed in `LIMITS.md:38`). |

## `AUDIT-2026-12-REVIEW-123.md` (P978)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| L1 | Low | Project session IDs remain after the source forgets them | fixed by P1002 | `server/index.js:89, 870, 2017-2025` caps each key's Set in `projectSessionIds` at `PROJECT_SESSION_LIMIT` (500), refreshing re-seen IDs and dropping the oldest. `LIMITS.md:39` still carries the older note. |
| L2 | Low | Successful checkout lookups are never evicted | fixed by P984b | `server/lanes-source.js:502, 641-642, 1326` evicts the oldest key when `sameRepo.size >= 1024` before inserting and clears on stop. |
| L3 | Low | Scope warning keys accumulate across review heads | fixed by P984b | `server/reviews.js:331, 352-353` stores only the latest `head` per `lane` in a Map. Caveat: a deleted lane keeps its single entry. |
| L4 | Low | Old conversation compaction cutoffs remain in memory | fixed by P984b | `server/orchestrator.js:1121, 2958, 2980, 3004` deletes `compactionCutoffs.get(currentConversationId)` on `branchSession`, `newSession` and `openSession`. |

## `AUDIT-2026-12-REVIEW-124.md` (P979)

No findings.

## `AUDIT-2026-12-REVIEW-125.md` (P980)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Low | Completed project run in the MachineRoom checkout loses its conversation | open | Orchestrator graded Low (Medium in review). `server/runs.js:2405-2409` (`matchesRoom`) returns `false` whenever `raw !== ''` and `thisRepo` is true, excluding project/queue records from both `GET /api/control/runs` and `/conversation` (listed in `LIMITS.md:40`). |
| L2 | Low | Replay repeatedly reads a live conversation without new log entries | fixed by P983 | `src/ui/Hud.jsx:191-199, 788, 1236, 1409` tracks `logRevision.current.value` by the `log.at(-1)` reference, and `entriesUpTo` (`src/model/log.js:79-87`) slices existing objects without cloning, so advancing replay between entries does not change `tick`. |

## `AUDIT-2026-12-REVIEW-126.md` (P989)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Low | Page stays unlocked and sends the old credential after bridge replacement on same address | fixed by P992 | Orchestrator graded Low (Medium in review). `src/live/bridge.js:6, 12-18, 57, 147, 162, 213, 293, 318` tracks `bridgeStarts` per URL and calls `ownerSession.lock()` when `start` changes. Caveat: `bridgeStarts` keys on the stripped URL string rather than normalized `new URL(...)`. |
| L2 | Low | `OwnerUnlock` and `useOwnerRead` stay stuck after an initial `ownerStatus` failure | fixed by P992 | `src/ui/ModelRefresh.jsx:10-44` and `src/ui/OwnerUnlock.jsx:13-35` re-read `ownerStatus()` on `ownerSession.subscribe` when `ownerRequired()` is true and fall back to `required()` on reject. Caveat: `OwnerUnlock` resets `pairing` to `false` on client change (line `26`) until the retry settles. |

Note: Review 126's unnumbered "Known gaps left for P988" section was merged in P988 (`91eccfed`).

## `AUDIT-2026-12-REVIEW-127.md` (P999)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| M1 | Medium | Codex and Copilot live lane skip races and sticky empty log probes | fixed by P1000 | Added `sessionIdFromLine` (`src/harnesses/codex.js:126-136`, `src/harnesses/copilot.js:52-63`), keyed probe caches on `logMtimeMs` and `logSize` (`server/codex-sessions.js:289-294`, `server/copilot-sessions.js:329-334`), stopped probing ended runs (`344`, `387`), inspected log tails (`server/copilot-sessions.js:335-337`) and delayed new sessions while an active lane is unresolved (`server/codex-sessions.js:1157, 1289-1303`, `server/copilot-sessions.js:1060, 1204-1219`). |
| M2 | Medium | `agy-sessions.js` does not close an open run when marked skipped after priming | fixed by P1001 | `markSkipped` (`server/agy-sessions.js:413-432`, called at `832`) clears `held`, deletes `pending`, updates `root.run.openCalls` and calls `endRun(entry, 'succeeded')` if open. |
| M3 | Medium | Outside/skipped sessions never evicted and `forgotten` unbounded in Codex and Copilot | fixed by P1000 | Eviction runs outside the active-stream skip check (`server/codex-sessions.js:1287-1311`, `server/copilot-sessions.js:1198-1228`), and `forgotten` is capped at `MAX_FORGOTTEN` (200) with `forgottenFloorMtimeMs` (`server/codex-sessions.js:18, 245, 1137, 1214-1221`, `server/copilot-sessions.js:17, 285, 1033, 1123-1130`). |
| L4 | Low | `held`, `pendingCalls`, `pending`, `dirCache`, and `verifiedSessionIds` retain stale or unclipped data | fixed by P1000 and P1001 | `clipHeld` (`server/codex-sessions.js:74-97, 1020`, `server/copilot-sessions.js:229-256, 889`), `markPendingCompleted` (`server/codex-sessions.js:658-664`), `clearTreePending` (`server/agy-sessions.js:406-411, 438`), `dirCache` pruning (`server/codex-sessions.js:481-482`) and `dropVerifiedId` (`server/codex-sessions.js:548-550, 1191, 1275`, `server/copilot-sessions.js:599-601, 831, 835, 844, 1094, 1186`). |
| L5 | Low | `threadIdFromName` truncates digit-leading UUIDv7 IDs and `readHeaderMeta` caps at 64 KB | fixed by P1000 | `server/codex-sessions.js:48-58` matches UUIDs first and uses lazy `[\d-]+?`; lines `500-525` read up to `MAX_PARTIAL` in `readHeaderMeta`; `insideProject` requires `isAbsolute` (`server/codex-sessions.js:487-498`, `server/copilot-sessions.js:515-525`). |
| L6 | Low | Symlink tests skip `CODEX_HOME`, `COPILOT_HOME`, and config-exclusion assertions on `EPERM` | fixed by P1000 | `tests/codex-sessions.test.js:376-399` and `tests/copilot-sessions.test.js:381-409` run env-home and config-exclusion checks without early return, and directory symlinks use `'junction'` on Windows (`409`, `418`). Caveat: the file-symlink test at `tests/codex-sessions.test.js:422-425` still returns early on `EPERM`. |

## Open findings

No findings from the four December 2026 deep audits remain open. Across reviews 100 to 127, 24 findings remain open (3 Medium including 1 by design, 21 Low).

### Medium

1. **Review 100 #2 (Medium):** Hermes database guess can leave a lane in the owner feed (`scripts/run-lane.mjs:2548, 2560, 2590-2598, 2800-2803`, `server/hermes-sessions.js:310-337`). `refreshSession` saves the first `tentativeSessionId` and stops polling, and exiting without a printed or usage ID clears it so the session can reappear in the owner feed. A recorded limit: recording the guess instead would bring back review 99 finding 1, so P1020 was not merged.
2. **Review 100 #3 (Medium):** Family Tree confirmation can show one mode and save another (`src/ui/FamilyTree.jsx:134-137, 989-991, 1289, 1376-1435`, `server/orchestrator.js:2835-2869`). `askSetup` computes `modeLabel` when opening the dialog and calls `setOrchestratorHarness` without passing a predicted mode to verify on the bridge.
3. **Review 120 #2 (Medium, by design):** Lane worktrees outside the project lose file touches (`src/model/parsers/common.js:84-90`, `tests/outside-paths.test.js:264-305`). Paths matching `inWorktree(ctx, rawPath)` omit `outsidePath` and return no touches by design.

### Low

4. **Review 104 L1 (Low):** Shutdown during `waitForItemClose` still writes a record, and retry overwrite before `holder.pid` kill reports first log (`server/runs.js:1903-1925`, `scripts/run-lane.mjs:476-489, 518-522`). `stopRunningItem` has no `if (stopped)` guard after `waitForItemClose`, and `stopLane` reports `checked` if a retry overwrites the lock right before `holder.pid` is killed.
5. **Review 108 #4 (Low, Medium in review):** Harness kill reports success while runner still owns the lane (`scripts/run-lane.mjs:486-498, 552`, `server/runs.js:1758-1760`). `stopLane` prints `reportStop(attempt)` on the first successful kill even if killing the runner fails, and the bridge accepts `attempt.log` without confirming the runner exited.
6. **Review 108 #5 (Low, Medium in review):** Runner starts a backup after sector Stop refuses its claim (`server/orchestrators.js:1082-1084`, `scripts/run-lane.mjs:2319-2320`). `run-lane.mjs` ignores the boolean return value of `claimBackupTicket` when `takeOver` returns HTTP 409.
7. **Review 109 #3 (Low, Medium in review):** Continued backup's own failover leaves replies aimed at its ended attempt (`server/orchestrators.js:1077-1081`, `server/runs.js:2165-2177`). `takeOver` validates against `allLanes[held.lane]?.fallback` rather than the active lane, and `interruptLane` checks only `running.get(lane)` or `running.get(held.lane)`.
8. **Review 109 #4 (Low, Medium in review):** Primary stop can miss a backup that starts while the stop command runs (`server/runs.js:1865-1866`, `scripts/run-lane.mjs:486-492`). `sharedBackupForStop` runs before `runStopCommand`, and `stopLane` reports only the target lane's lock.
9. **Review 109 #5 (Low, Medium in review):** Reply disappears if continuation fails over before its harness reads it (`scripts/run-lane.mjs:2321, 2325`). Failover clears `continueFrom: ''` and rebuilds the prompt without `interruptText`.
10. **Review 110 #3 (Low):** Later stopped queue task inherits an earlier task's continuation link (`server/runs.js:1430-1432, 1450-1451`). `recordRefusal` still reads dispatch-wide `item.continueFrom` and `item.interruptedBy`.
11. **Review 116 #3 (Low):** `touchedForLog` re-reads from byte 0 after 50 written files (`server/runs.js:1164`). `grow` requires `!cached.cut`, so polls after the cap reset `offset` to 0 and re-summarize the log.
12. **Review 116 #4 (Low):** `createControlApi` reads `defaultRunsFolder()` instead of the configured runs folder (`server/control.js:175, 188-194`, `server/index.js:789, 822-826, 872`). `createControlApi` takes no `runsFolder` option and `createRunsApi` omits `lanesSourceObject.folder`.
13. **Review 116 #5 (Low):** `POST /api/control/runs` ignores `task` when sent alongside `briefs` (`server/runs.js:2765-2769`). Validation rejects `tasks` mixed with `task` or `briefs`, but not `task` mixed with `briefs`.
14. **Review 116 #6 (Low):** `laneStartProblem` defaults `laneActive` to `true` and skips `recordsDir()` (`server/runs.js:1004-1020`). Direct callers omitting `isLaneActive` read raw `runsFolder` and default the lane active.
15. **Review 117 #1 (Low):** OpenCode keeps every message and tool ID during a long active session (`server/opencode-sessions.js:378-383, 428-431, 499-501`). `sent` and `info.handled` are cleared only after the session closes and passes `retentionMs`.
16. **Review 117 #2 (Low):** Hermes keeps ended sessions until the database row disappears (`server/hermes-sessions.js:439-448, 459-465`). `dropSession` runs only when the row vanishes or enters `skipped`.
17. **Review 117 #3 (Low):** Replacement or fast truncation can skip transcript data (`server/claude-sessions.js:304`, `server/agy-sessions.js:739`). Both readers reset only when `size < stream.offset`.
18. **Review 117 #4 (Low):** Symlink escape half of Claude child ID finding (`server/claude-sessions.js:304, 381`). Agent IDs are validated at line `377` (`1f50b11b`), but the resolved child path is not confined with realpath.
19. **Review 118 #4 (Low):** ACP calls with the same ID in two sessions collide (`src/harnesses/acp.js:195-215, 240-241`). `calls` is keyed by `toolCallId` alone instead of session and tool ID.
20. **Review 119 #3 (Low):** Later replies in a cut batch drop to a bare mark (`scripts/mr-agent.mjs:1486-1510`). `boundNewInbox` gives the first overflowing reply the longest tail that fits, leaving later replies at `sender: [start cut]`.
21. **Review 120 #6 (Low):** Touched files outside the tree can accumulate without a bound (`src/model/state.js:171-181`). `ensureFile` inserts every unknown touched file and its ancestor directories with no cap or pruning.
22. **Review 120 #7 (Low):** AGY retains every child conversation for an open run (`src/model/parsers/agy.js:129-133, 154, 176`). `endChild` marks `child.ended = true` without deleting the entry from `conversations`.
23. **Review 122 #3 (Low):** Hidden room keeps making periodic and notice-driven requests (`src/Stage.jsx:975, 1017, 1052, 1090, 1144, 1241`, `src/ui/OrchestratorChat.jsx:346, 452, 524`, `src/ui/useBridgeHealth.js:39`). Timers do not check `visibilityState` or `document.hidden`.
24. **Review 125 #1 (Low, Medium in review):** Completed project run in the MachineRoom checkout loses its conversation (`server/runs.js:2405-2409`). `matchesRoom` returns `false` whenever `raw !== ''` and `thisRepo` is true, excluding project and queue records from both the run list and conversation route.

## Not verified

This check read source files, tests, git history, `docs/agents/TASKS.md`, `docs/agents/CHANGELOG.md`, `docs/agents/architecture/LIMITS.md` and December review docs. It did not run tests, builds, runtime probes, browser checks or long-running memory measurements. Review 126's unnumbered "Known gaps left for P988" route list was not re-audited route by route beyond confirming merge commit `91eccfed`.
