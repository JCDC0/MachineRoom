# Tests that fail under load (P761)

Each test passed alone and failed on 2026-11-27/28 in full or related runs beside a lane. `vite.config.js:38-41` runs 4 worker threads with a 20 s `testTimeout`. Under 4 workers plus a lane on Windows, real `git`, Node (`hide-windows.mjs`, `isolate.js:8`), and PowerShell spawns slow 3x-8x.

## Shared helpers (`tests/helpers/`)

- **H1 `timeout.js`**: Reuse `SLOW_TEST_TIMEOUT_MS` (60 s); add `SPAWN_WAIT_MS` (30 s), `E2E_WAIT_MS` (45 s).
- **H2 `bridge.js`**: Raise `getJson` (`:67`) and `waitFor` (`:76`) defaults from 10 s to 30 s; add `readJsonLines(file)` skipping partial lines (`orchestrator.test.js:216`); drop local `waitFor` (`orchestrator.test.js:200`, `stop-tree.test.js:114`, `owner-tree.test.js:380`).
- **H3 `tempRoot.js` + `isolate.js`**: `pool: 'threads'` shares `process.pid`, so `isolate.js:11` shares `%TEMP%\machineroom-tests\<pid>\runs`. Key `testRunsFolder()` by `worker_threads.threadId`; use `removeTempDir` (`:41`) over bare `rmSync`.
- **H4 `gitEnv.js`**: Export `testGitEnv()` and `TEST_GIT_ARGS` (`core.fsmonitor=false`, `core.autocrlf=false`, `commit.gpgsign=false`, `GIT_CONFIG_NOSYSTEM=1`, missing `GIT_CONFIG_GLOBAL`, `withoutRepoEnv()`).

## Findings

| Test (`tests/...`) | Timing assumption and code | Smallest fix | H |
| --- | --- | --- | --- |
| `orchestrator.test.js:4804` stderr key | Short spawn/test cap: `makeNoReplyRig` (`:4576`) spawns Node; `waitIdle` (`:333`, 15 s) and 20 s cap expire. | `SPAWN_WAIT_MS` in `waitIdle`, 60 s cap (or `emitterChild`, `:5012`). | H1,H2 |
| `orchestrator.test.js:5042` room note | `setTimeout` race + short caps: `stopRunner` (`:5084`) exits at 5 s -> 409 (`server/runs.js:1769`). `--stop` leaves runner 1 alive -> 2x `taskkill` (`server/runs.js:1747`). `:5136,:5178` wait 5 s; 6 spawns + 2 `taskkill` + 2 bridges in 20 s. | Release file in `stopRunner`; `SPAWN_WAIT_MS` at `:5136,:5178,:5166,:5213`; 60 s cap. | H1,H2,H3 |
| `orchestrator.test.js:2203` queued msgs | Short poll/test caps: `:2207` waits 5 s (spawn 1); `:2211` `waitIdle(rig, 3)` waits 15 s for 3 sequential spawns in 20 s cap. | `SPAWN_WAIT_MS` at `:2207` and `waitIdle`; 60 s cap (like `:2201`). | H1,H2 |
| `reviews-rewind.test.js:94,:168` | Short cap for slow git: ~22-23 git spawns/test (`setup` `:31-82` 9 + `createReviewsApi` 2-3 + `server/reviews.js:1040-1093` 10) in 20 s, no `NO_GIT_CONFIG` (`:23`). `:1092-1093` uses 10 s `GIT_TIMEOUT_MS`. | 60 s `describe` cap, `beforeAll` template, `testGitEnv`. | H1,H4 |
| `git.test.js:451` switch 409 | Short cap + watcher git + shared runs: `makeRepo` (8) + `startBridge` (`:93`, no `runsFolder`, 3 watcher git calls, `server/index.js:1508`) + 3 switch calls in 20 s; 10 s cap (`server/git.js:154,:394`) gives 400. | 60 s cap; stub `readTree`, unique `runsFolder`. | H1,H3 |
| `git.test.js:775` branch + tag | Short cap for heavy git: ~55 git spawns (`makeRepo` 10, watcher 4, `gitState` 8, `branch` 4, `createBranch` 14, `switchBranch` 14, check 1) in 20 s right after 60 s (`:773`). | 60 s cap; stub `readTree`, unique `runsFolder`. | H1,H3 |
| `merge-lane.test.js:305,:421,:561` | Short cap + shared runs: 22-25 sync git spawns/test in 20 s, no `NO_GIT_CONFIG` (`:33`). `:427,:438` omit `runsDir`/`runsPath` -> `scripts/merge-lane.mjs:465` reads shared `MACHINEROOM_RUNS`. | 60 s on git suites, `testGitEnv`, `runsDir` at `:427,:438`. | H1,H3,H4 |
| `tree-read.test.js:1047` `.git/logs/HEAD` | Watcher race + fixed sleeps + `waitGitMetaOnRead=false`: `:1063` sets `readTree` without `gitDir` (`server/index.js:607` skips `ensureGitMeta()`); past 1 s `TREE_REUSE_MS` (`:74,:1907`), `folderTreeReuseAllowed()` (`:1489`) fails -> read 2 (`:1074`). Late `fs.watch` from `:1052` commit or `null` name (`:1585-1591`) in `wait(100)`/`:1080` or `wait(250)`/`:1082` triggers read 2. | Pass `gitDir` (or await git watchers via `watchProject`), unique `runsFolder`, baseline counts after arming, 60 s cap. | H1,H3 |
| `lanes-source.test.js:837` S9 worktree | Short git/poll cap + fallback: `mainCheckoutOf` (`server/lanes-source.js:187`, 5 s sync) caches `false` (`:563`) and marks log `seen` (`:714`), hanging `waitFor` (`:855`, 10 s). `:47` keeps `scanMs: 2000`; 7 git calls in 20 s. | 30 s `waitFor`, `scanMs: 50`, 60 s cap, `testGitEnv`. (Code: do not cache timeout as `false`.) | H1,H2,H4 |
| `stop-tree.test.js:376` Main stops all | Short HTTP/poll/test caps + 50 ms settle: `:388,:393` wait 10 s (6 spawns); `:395` `getJson` (`bridge.js:67`, 10 s) spans 3 `taskkill`, 3 `--stop`, 2-3 sync PowerShell `Get-CimInstance` (`server/runs.js:1890,:1917,:1921`). `STOP_SETTLE_MS` (50 ms, `:55,:1920`) can leave lanes in `stillRunning` (`:399`). 20 s cap. | 60 s cap, 30 s `getJson`/`waitFor`. (Code: poll past 50 ms in `stopSectorLanes`.) | H1,H2 |
| `ladder-e2e.test.js:326` ladder e2e | Short inner waits under 120 s cap + JSONL race: `:345` 12 s (2 spawns+git), `:359` 15 s (`run-lane.mjs`+worktree+fake codex+~13 git+wake), `:373` 15 s (`getJson` 10 s). `:223` unguarded `JSON.parse`. | `E2E_WAIT_MS` (45 s) at `:345,:359,:373`; `readJsonLines`; `testGitEnv`. | H1,H2,H4 |
| `bridge-routes.test.js:768` no Origin | Short HTTP/test caps + `taskkill`: `:779` `--stop` leaves runner alive -> sync `taskkill` (`server/runs.js:1747`). `:819` (4 git+spawn) and `:839` (`--stop`+`taskkill`) sit under 10 s `getJson` (`bridge.js:67`) and 20 s cap. | 30 s `getJson`, stub `readTree` (`:783`), kill runner on `--stop`, 60 s cap. | H1,H2 |
| `project-reviews.test.js:894` checks | Short UI poll + 40 s cap (~75-80 git) + render race: `:924-930` caps `waitFor` at `400*settle(25)` (~10 s) while Merge+Refresh runs ~19 git; `:993` 40 s is tight. `:918-920` bumps `reviewsCount` before `ReviewsPanel.jsx:381` renders `setReviews`, racing `:958,:981`. | `vi.waitFor` (30 s) on `.review-checks` text (`unchecked`/`checks passed`); 90 s at `:993`. | H1 |
| `run-worktree.test.js:150` worktree | Short cap + junction bug: 17 sync git spawns (`initRepo`, `worktreePlan`, create+reuse `prepareWorktree`, checks) in 20 s, no `NO_GIT_CONFIG` (`:49`); `:314,:388` use 60 s. `:158` `unlinkSync` throws `EPERM` on win32 junction. | 60 s cap, `testGitEnv`, `rmdirSync` on win32 junction (`removeTempDir`). | H1,H3,H4 |
| `control-contract.test.js:1542` storage | Short cap + cleanup race: ~22 git spawns (6 setup, 4 watcher, 2x sync `collectWorktrees`, `scripts/worktrees.mjs:232`) in 20 s. `:1545` bare `rmSync` races unawaited watcher git children (`server/index.js:2091`). | 60 s cap, stub `readTree` (`:1566`), `removeTempDir` (`:1545`). | H1,H3 |
| `owner-tree.test.js:520,:640,:695` | Short inner waits under 90 s cap + JSONL race: `:560` 25 s (10-12 Node+~22 git), `:598` 20 s (`getJson` 10 s), `:664` 20 s (5 Node+~14 git), `:716` 12 s. `:135` (`readLog`) and `:369` (`readRecords`) use unguarded `JSON.parse`. | `E2E_WAIT_MS` (`:560,:598,:664`), `SPAWN_WAIT_MS` (`:716`), `readJsonLines`, `try/catch` in `readLog`, `testGitEnv`. | H1,H2,H4 |
| `reviews-scope.test.js:272` `allowOutside` | Tight 30 s cap for 38 git spawns + 10 s `scopeRefusal` cap: `makeRepo` (12) + `createReviewsApi` (2) + two `merge()` (22; `:274` omits `head`/`baseHead`, +4 `rev-parse`) + checks (2). 10 s cap (`server/reviews.js:393`) gives `files: []` (`:277`). | 60 s at `:255`, `beforeAll` template, pass `head`/`baseHead`, `testGitEnv`. | H1,H4 |

## Load checks (2 copies of `npx vitest run FILE`, one at a time)

Idle host (no other lane):
1. `tests/stop-tree.test.js`: both passed (6/6; 10.21 s, 10.15 s; target 2.07 s, 2.06 s).
2. `tests/tree-read.test.js`: both passed (33/33; 28.22 s, 28.60 s; target 759 ms, 736 ms).
3. `tests/owner-tree.test.js`: both passed (3/3; 10.57 s, 10.62 s; Test 1: 5.38 s, 5.39 s; Test 2: 4.26 s, 4.30 s; git logged CRLF warnings).

Two separate processes on an idle host did not trip the 4-worker + live-lane failures, though `owner-tree.test.js` Test 1 already took 5.4 s of its 25 s wait and `stop-tree.test.js` took 2.1 s of its 10 s `getJson` cap.
