# Open findings from the December 2026 deep audits

Checked against `main` at `d397d4cd` (version 0.1.463, P1016). No code or audit files were edited.

| Audit | Findings | Fixed | Open | Cannot tell |
| --- | ---: | ---: | ---: | ---: |
| `AUDIT-2026-12-BACKEND.md` (P790) | 13 | 12 | 1 | 0 |
| `AUDIT-2026-12-CORE-RUNNER.md` (P792) | 20 | 20 | 0 | 0 |
| `AUDIT-2026-12-ENGINE-LEAKS.md` (P818) | 14 | 14 | 0 | 0 |
| `AUDIT-2026-12-ENGINE-UI.md` (P791) | 14 | 14 | 0 | 0 |
| Total | 61 | 60 | 1 | 0 |

## `AUDIT-2026-12-BACKEND.md` (P790)

| # | Severity | Title | Status | File and line / note |
| ---: | --- | --- | --- | --- |
| 1 | High | Quiet lane freezes the bridge on Windows | fixed by P795 | `server/lanes-source.js:33, 1239-1244` throttles lock checks to 30 s and moves `lastGrowth` when alive. |
| 2 | Medium | Long tool call ends a Claude session run | fixed by P798 | `server/claude-sessions.js:18, 244, 416-417, 553` keeps open `tool_use` ids and uses a 30-minute quiet window while any are open. |
| 3 | Medium | OpenCode replays old sessions every hour | fixed by P798 | `server/opencode-sessions.js:161, 468, 475, 507-516` preserves `resumeSince` from `time_updated + 1` when an id leaves `forgotten`. |
| 4 | Medium | `GET /api/control/runs` rereads live logs whole | fixed by P801 | `server/runs.js:1134-1212` caches byte offset and summary for growing logs; caveat: line 1163 (`!cached.cut`) falls back to reading from 0 once a run writes 50 or more distinct files (Review 116 Low Finding 3, listed in `LIMITS.md`). |
| 5 | Medium | AGY holds outside conversations in memory | fixed by P798 | `server/agy-sessions.js:14, 16, 493-496, 559-598, 839` caps held `content` at 2,000 chars and marks a root `outside` after 20 paths with no majority, clearing `held`. |
| 6 | Medium | Bad keys or labels file is wiped on next write | fixed by P801 | `server/family.js:82-97, 287-306, 363-369, 809-813, 893-902` strips a leading BOM and uses strict reads before writes; caveat: valid non-object JSON such as `[]` or `null` in labels still reads as `{}`. |
| 7 | Low | Scans rerun git and meta reads forever | open | `server/lanes-source.js:197, 630-635, 843-847, 903`. P795 cached timeout nulls for 60 s and pruned deleted logs from `waitingMeta` (`:971-973`), but `inRoomRepo` still returns `null` instead of `false` when `checkoutOf` returns `false` for a non-git folder, so a live log with a non-git `meta.project` stays in `waitingMeta`, rereads its meta on every scan, and retries `git rev-parse` every 60 s. |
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

## Open findings

No Medium or High findings from these four audits remain open. One Low finding remains open:

- **Low, `AUDIT-2026-12-BACKEND.md` Finding 7 (`server/lanes-source.js:197, 630-635, 843-847, 903`).** `inRoomRepo` returns `null` rather than `false` when `checkoutOf` returns `false` for a non-git folder, so a live log whose `meta.project` is not a git folder stays in `waitingMeta`, rereads its meta file on every scan, and retries `git rev-parse` every 60 s.

## Not verified

This check read source files, git history, `docs/agents/TASKS.md`, `docs/agents/CHANGELOG.md` and December review docs. It did not run tests, runtime probes, browser checks or long-running memory measurements.
