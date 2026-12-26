# Changelog

## Unreleased

- Keep the untrusted folder test off the machine's git config, because GitHub's runners trust every folder there and the test failed on both.
- Remove the stopped run's `project-<hash>.lock` in `--stop`, because Windows can reuse the dead run's pid within the two seconds the lock check allows, which refused the continuation after an interrupt with `Another run is already going on`, and give the interrupt tests a fake orchestrator so a refused run cannot start the real Claude Code.
- Keep reading a lane conversation while its run starts and offer Stop, show why a refused run was refused, describe the run that made the commit on the Merge card, count a merge made from the room in Lane results without orchestrator turns, and print local times (P1057, app audit 1).
- Put the unlock field inside the first-run dialog, leave the dialog out of a room started without a pairing value, say there how to start one with it, show why a project switch was refused, let a served page use its own address after a saved preference, and fix the age, working count and overlaps app audit 1 found (P1058).
- Stop the room's own git reads from taking the optional index lock (`GIT_OPTIONAL_LOCKS=0` in `gitEnv` and the runner scripts), which could leave `.git/index.lock` behind after a timeout or make the owner's `git add` fail, pause the repository and Inspector polls in a hidden tab, and say so with the `safe.directory` command when git does not trust a folder (P1056, review 131).
- Pass `--effort LEVEL` on Claude Code lane runs from `reasoning ?? cli.effort`, refuse levels outside `low`, `medium`, `high`, `xhigh` and `max` before starting (including continued runs and backups), mark `agy` with `efforts: []` so dry runs print a notice and unused levels are not recorded, and record the effective reasoning level (P1055).
- Move the Claude lanes, the orchestrator lane and the `opus` and `sonnet` names to `claude-opus-5-6` and `claude-sonnet-5-6`, and keep 5.5 in the model list so a saved choice still works. Antigravity lists only 5.5, so its entries stay.
- Read `client.ownerStatus()` in `Hud.jsx` after an owner refusal and open Settings only when `pairing` is `true`, the read fails, or `ownerStatus` is absent, deduplicating concurrent refusals and ignoring results after an unlock, unmount or client change (P1052).
- Pass `npm_config_update_notifier` in `LANE_ENV_NAMES` (without a wider `npm_` rule), write `writeRunLock` atomically via temp file and rename (20 short tries, then in place, because Windows refuses to replace a file that is being read), retry transient `could not stop:` interrupt failures while the run stays alive, and add masked timeout diagnostics to the two interrupt chain tests (P1051).

- Keep `useOwnerRead` closed after an owner 401 even when `GET /api/owner/status` answers `{ pairing: false }`, stopping view-only rooms from asking for owner lists in a loop until unlock or a new client, and forget the refusal when another bridge is selected (P1050).
- Record a primary whose interrupt met its backup as stopped after it moved to the backup lane, on the primary's own branch, say in the refusal that both runs were stopped and a new run is needed, and give a stop 30 seconds (`LIST_TIMEOUT_MS` plus `KILL_TIMEOUT_MS`) so a slow process listing no longer has it killed halfway (P1049, review 130 findings 3 and 4, test audit 5 findings 3 to 5).
- Keep the Meters reads in order: the newest costs or lane results read owns the loading line, the error and the numbers, a failed background read keeps the lane results on screen with the error above them, and `Refresh` reloads both (P1048, review 130 findings 1, 2 and 5, test audit 5 findings 1 and 2).
- Refuse to continue a primary interrupt when `stopRunningItem` finds a shared backup (`sharedBackup` or `sharedBackupAfter`): record the backup as stopped instead of interrupted, write no interrupt file, start no continuation, notify the lane head to send the reply again, record review 129 findings 2 and 3 in `docs/agents/architecture/LIMITS.md`, and mark findings 1 to 5 in `docs/agents/AUDIT-2026-12-REVIEW-129.md` (P1045, review 129 finding 1).

- Recount untracked folders in `pruneDirs` when removing a tree file leaves only untracked files under a folder so pruning the last one drops the folder from `state.dirs` without scanning `state.files`, and clear `untrackedPruneBlocked` when `tool.start` replaces an open call id or when `addFile` or `dropFile` shrinks `untrackedFiles` to or below `UNTRACKED_FILE_LIMIT` (P1044, review 129 findings 4 and 5).
- Add a Lane results section to `MetersPanel` after Lane spend, reading `client.outcomes()` on open and on `runs` notices only (never `costs` or a timer), reusing the exported `outcome*` formatters from `src/briefs/run.js` via `outcomeRowText` in `src/ui/panels/format.js` (P1040).
- Fix weak tests from test audit 4 in `tests/lane-costs.test.js`, `tests/run-failover.test.js`, `tests/stage-family-top.test.js`, `tests/lane-interrupt.test.js` and `tests/state-focus.test.js`, and record each finding status in `docs/agents/AUDIT-2026-12-TESTS-4.md` (P1043).

- Fix the bridge and runner docs drift from docs audit 16 in `LIVE.md`, `COMMANDS.md`, `LIMITS.md`, and the `server/` and `scripts/` lines of `CODE.md`, and record each finding's status in `AUDIT-2026-12-DOCS-16.md` (P1038).

- Fix the 25 docs drift findings from `docs/agents/AUDIT-2026-12-DOCS-17.md` in `ROOM.md`, `ACTIVITIES.md`, `ARCHITECTURE.md`, `CODE.md` (`src/` and `tests/` lines only) and `README.md`, and mark each finding fixed with its code check (P1039).
- Mark reported untracked files as existing (lowering `missingFiles` and bumping `fileVersion`) in `src/live/livePlayer.js`, track per-folder untracked counts and skip repeated empty `pruneUntracked` passes in `ensureFile` in `src/model/state.js`, and record Hermes `retiredFloorTime` and OpenCode `evictedSeq` and `sent` bounds in `docs/agents/architecture/LIMITS.md` (P1034, review 128 findings 2 to 5).
- Recheck `sharedBackupForStop` after `runStopCommand` returns in `stopRunningItem` in `server/runs.js` (keeping the pre-stop primary lock snapshot when the primary lock was removed) so a shared backup that started while a primary stop ran gets one stopped row and completion wake while keeping P1031's shutdown guard intact (P1032, review 109 finding 4).

- Report a lane stop attempt in `stopLane` only after the kill loop finishes with no failed kill and no unseen run (still before descendants and leftovers), so a failed runner kill or unseen run prints no success report and exits 1 (P1030b, review 108 finding 4).
- Return `'The bridge stopped.'` and write no run record when `stopAll()` stops the bridge during `waitForItemClose` in `stopRunningItem` in `server/runs.js`, keeping review 104 L1 part two as a recorded limit (P1031).

- Pause the ladder, family, git, network, roster and costs reads of `src/Stage.jsx` while the tab is hidden with `pollWhileVisible` in `src/ui/pageVisibility.js`, reading once on return (P1029, review 122 finding 3 part two).
- Add `src/ui/pageVisibility.js` (`pageHidden`, `onPageVisible`) and pause hidden-tab timer and notice reads in `src/ui/useBridgeHealth.js` and `src/ui/OrchestratorChat.jsx`, reading once on return (P1028, review 122 finding 3 part one).

- Refuse to start a failover backup when the bridge rejects `/api/orchestrator/failover` (releasing the backup lock and leaving the run failed while keeping no-bridge, no-ticket and network-failure failover unchanged), and carry a continuation's `interruptText` into the backup prompt without passing `continueFrom` or resuming the session (P1026, review 108 finding 5 and review 109 finding 5).
- Accept finished project and queue records for the room's own checkout and its lane worktrees by real path in `matchesRoom` when `isThisRepo()` is true, and record `continues` and `interruptedBy` in `recordRefusal` only from a queue task's own `meta.continues` in `server/runs.js` (P1027, review 125 finding 1 and review 110 finding 3).

- Cap untracked touched files outside the current tree at 2,000 oldest first in `src/model/state.js` (keeping tree files, files held by open calls, and non-empty folders) and split spare room evenly across cut replies in `boundNewInbox` in `scripts/mr-agent.mjs` (P1024, review 120 finding 6 and review 119 finding 3).

- Reuse the capped 50-file partial touched list in `touchedForLog`, pass the configured runs folder to `createControlApi` and include `lanesSource.folder` for `createRunsApi`, reject `task` mixed with `briefs` on `POST /api/control/runs`, and make `laneStartProblem` use `recordsDir()` and saved active lanes when helpers are omitted (P1025, review 116 findings 3 to 6).
- Key ACP parser calls by session and tool id (keeping single-session parent ids unchanged and prefixing non-parent ids with `<session>:`) and cap retained ended AGY child conversations at 200 oldest first while keeping active and recent ended children resumable (P1023, review 118 finding 4 and review 120 finding 7).
- Bound OpenCode message `handled` and tool `sent` caches at 200 entries (pruning timestamps below `info.since` and tracking `evictedSeq` at the current timestamp), and retire idle Hermes sessions and children past `retentionMs` (default 60 minutes) into a 200-entry `retired` map with message id and time floors so resumed sessions emit only new messages (P1022, review 117 findings 1 and 2).

- Detect replaced transcript files by `dev`, `ino` and birthtime (where usable) in `server/claude-sessions.js` and `server/agy-sessions.js`, and confine Claude child transcript paths with `realpathSync.native` to the session's `subagents` folder (P1021, review 117 findings 3 and 4).

- Send the mode shown on the Family Tree confirm card with implicit harness changes and refuse a stale or mismatched mode with 409 `The mode changed while the card was open. Open it again.` on `POST /api/orchestrator/harness` (P1019, review 100 finding 3).

- Check all 87 numbered findings from December 2026 reviews 100 to 127 against `main` in `docs/agents/OPEN-FINDINGS-2026-12.md`: 63 fixed (58 by brief, 5 without a brief), 24 open (3 Medium including 1 by design, 21 Low) (P1018).
- Return `false` from `inRoomRepo` in `server/lanes-source.js` when a log's `meta.project` is not a git checkout, so it settles after one scan instead of rereading meta and retrying git every 60 s; keep `null` and the 60 s retry for timeouts (P1017, backend audit finding 7).

- Check all 61 findings from the four December 2026 deep audits against `main` in `docs/agents/OPEN-FINDINGS-2026-12.md`: 60 fixed, 1 Low open (P1016).
- Folder cards say `1 item` and `1 folder`, not `1 items` and `1 folders`.
- Test Retry recovery and repeated failure for Subagents, Direct API and the team builder, and update `readError` instead of `actionError` when a team builder retry fails (P1015).

- Join Hermes worker calls to their `delegate_task` child by delegation id or declared child id when present, keeping arrival order only when no join id is carried (P1012, review 77 finding 10).
- Record why P1013 stopped with no code change on review 77 finding 10: installed Hermes lets one `delegate_task` call spawn multiple children via `tasks=[...]` and omits delegation call ids from `sessions`.

- UI wording group 1 (owner-approved audit text): the follow badge reads `Following: NAME`, a failure row's accessible name carries its error text and age, and a missing bridge says `No Bridge URL is saved. Enter one and connect.`
- Update onboarding, empty room, waiting, guide, launcher, setup, health notice and replay wording from the UI text audit while keeping `MachineRoom` as one word (P1005).
- Update HUD, transport, dock and compact card wording and aria-labels from the UI text audit, including `Overview`, `Event Log`, `Projects & Chat`, `Help and shortcuts`, `Main`, `Separate worktree`, `Context not reported`, `this month`, `ago` on finished and failed ages, and next steps on errors (P1006).
- Update orchestrator chat, lane conversation, composer, autocompact, model picker and slash command wording, Retry controls, next steps on errors and aria-labels from the UI text audit (P1007).
- Update sidebar, repository, inspector and assistant wording, Retry controls, next steps on errors and aria-labels from the UI text audit (P1008).
- Update Settings panels and music player wording, Retry buttons, next steps on errors and aria-labels from the UI text audit (P1011).
- Update Agents tree and team builder wording, Retry controls, next steps on errors and aria-labels from the UI text audit (P1009).
- Update Work drawer panel wording, confirm action labels, error next steps and IssueThread heading from the UI text audit while keeping `MachineRoom` as one word (P1010).

- Orchestrators follow `Messages to a working agent`: interrupt cuts and resumes the same session (native via `GET /api/orchestrator/inbox` and saved transcript), CLI orchestrators stop at the next tool result, compaction turns are never cut, waiting `ask` approvals are denied first, and interrupts are capped at 3 per turn chain (P725).
- Distrust folder and meta file stamps read within two seconds (or unreadable) via `server/folder-stamp.js` in the Claude, Antigravity, Hermes, Codex and Copilot session readers (P1003).
- Bound `projectSessionIds` in `server/index.js` to `PROJECT_SESSION_LIMIT` (500) ids per session key, moving refreshed ids to the newest end and dropping the oldest (P1002).
- The Codex session reader lists a folder again when its last listing came within two seconds of the folder's change, so a rollout added in the same clock tick is not missed (the Windows CI failure on `7e51799c`).
- Close open runs, clear held lines and pending calls on late-skipped Antigravity conversations, and clear pending calls when a tree ends (P1001).
- Fix Codex and Copilot live lane skip races, bounded retention, UUIDv7 and 1 MB header meta parsing, and unconditional env-home and config-exclusion tests (P1000).
- Read the owner's GitHub Copilot CLI sessions from `.copilot/session-state` and register `copilot-session` in `--sessions` (P998).
- Read the owner's Codex sessions from `CODEX_HOME/sessions` and register `codex-session` in `--sessions` (P996).
- Read Antigravity CLI sessions from `<home>/.gemini/antigravity-cli` beside `<home>/.gemini/antigravity` in `server/agy-sessions.js` with per-home ids and shared `skippedSessions` checks (P997).
- Align `LIVE.md`, `OWNER-AUTH.md`, `ORCHESTRATOR-AGENT.md`, `FREE-HIERARCHY.md` and `HIERARCHY.md` with P988 owner credentials and actor limits (P995).
- Find the packaged Windows Codex CLI under `%ProgramFiles%\WindowsApps` (with AppModel registry and `CODEX_APP_DIR` fallbacks) and prefer it over older `%LOCALAPPDATA%\OpenAI\Codex\bin` copies (P994).
- Align `ROOM.md`, `CODE.md`, `OWNER-AUTH.md`, `ARCHITECTURE.md` and `README.md` with owner credential pairing and view-only modes (P991).
- Lock the owner session on a bridge replacement and recover the unlock control after a failed status read (P992); the unlock control waits for the status read, so a room with pairing off never flashes it.
- Require owner credentials for the remaining controls and reserve custom checks and Bypass starts for the owner (P988).
- Test held owner reads and the Settings unlock control (P986d).
- Place owner unlock inside Settings and hold private discovery and previews until unlocked (P986c).
- Require a paired owner credential for private bridge reads and settings changes (P987c).
- Add an in-memory owner unlock control to settings and the project launcher (P986).
- Bound checkout lookups and scope warnings, and discard retired conversation compaction cutoffs (P984b).
- Add masked owner pairing in the launcher and short-lived owner credentials in the bridge (P985).
- Bound sent lane messages, stop polling settled statuses and refresh conversations only for new log entries (P983).
- Open only the touched folder card when an agent touches a file or folder (P981).
- Mask keys and home paths in live run text and keep run conversations in the room's project (P961).
- Keep an open running lane conversation refreshing after the live log reaches its 200-entry cap (P977).
- Keep Claude child keys distinct across runs and skip malformed Codex file change entries (P971).
- Make the Hermes live holder test stub the platform and the mr-agent inbox trim test add history turns so both catch an undone change off Windows and on short temp paths (P974).
- Clear `firstRunByAgent` on pipeline reset and keep an expired open run's writes across resume until its real end (P972).
- Keep the checkout branch on stopped primary queue tasks so replies resume after an earlier task fails over (P957).
- Start a kindless ACP call on its first in_progress update, so a long MCP or custom tool shows while it runs (P966).
- Reject once, not cancel, when Plan or Auto is offered only an always allow beside a one-time reject (P967).
- Start ACP orchestrators through the ACP client with the selected mode and full prompt (P964).
- Keep restricted ACP approvals one-time and wait for late call kinds and file locations before starting a touch (P963).
- Read a Claude child conversation only for an agent id of letters, digits, `_` and `-`, so a crafted id cannot reach a file outside the session folder (review 117).
- Keep every new inbox reply whole or visibly cut, and leave the batch pending if its marked replies cannot fit (P954b).
- Keep a detached backup brief's branch suffix when it continues or recovers after a lost run (P956).
- Reset the room state clock with the stream so replayed history keeps its recent files and child lifetimes (review 114).
- Fix the UI text bugs for singular file and seat counts, repeated `on` in seat grant confirmation, trailing periods in `RoomBoundary`, unknown context windows in `AgentDock` and `agentContext`, `Could not start the run.` in `LaneConversation`, and formatted token limits in `autocompact` (P949).
- Reset the pipeline activity clock with the stream so replayed history keeps its time (P943).
- Remove dead code audit 2's unused imports, unused `slug` helper and `requireApproval` option in `src/control/mock.js`, 15 unused CSS rules in `src/styles.css` and unread `review` and `label` parameters (P942, partial; `resolveContextWindow` left untouched because unlisted callers need edits).
- Reconcile full tree recovery with the live room, deferring removal only while active work holds a file (P940).
- Keep the primary lane's brief ownership and the saved branch when a backup resumes. Give the interrupt reply and `continues` field only to the resumed queue task (P934).
- Deliver a reply addressed to the primary during a live failover to the backup and send its interrupt to the backup attempt, as before P931, instead of refusing it.
- Route replies and interrupts to the live failover backup and save its stopped record whichever lane stops the shared runner (P931).
- Record the live worktree branch when saving a stopped failover backup so queue and brief continuations stay on their branch (P930).
- Save a stopped failover backup's record and tie backup messages, interrupts and sector Stop to the live attempt (P928).
- Report the attempt on the first successful stop kill, keep cleanup warnings, and keep naturally ended runs from restarting on an interrupt (P927).
- Update `COMMANDS.md` and `LIVE.md` for Docs Audit 11: stop start matching, stop route answers, stop report line and ticket copies (P926).
- Copy laneTicketsFor entries so callers cannot mutate the bridge's tickets, and test that a pre-log refusal during a stop or interrupt wakes the starter orchestrator once (P922).
- A stop that finds the lock gone after its process list treats the run as ended, not as a different or newer run, and a failure before the log during a stop that was not carried out wakes its starter again (review 105 Medium Findings 1 and 2).
- A stop skips the runner only when its own readiness retry wrote the new lock, so a newer run on another runner no longer saves the stopped run's runner (P913 broke `tests/run-lane-stop.test.js`), and a stop that was not carried out no longer wakes the head twice for one failure.
- Stop a bridge run whose lock does not exist yet, keep a closed run's own exit record with 409 on stop, treat a deleted lock at the end of a stop as ended, and answer 409 when a stop finds a different run (P920).
- Return a copy of the lane ticket again, with the active lane and the attempt matcher the orchestrators need, so callers cannot change the bridge's ticket (review 104 High Finding 1).
- Retry an interrupt's lane stop on transient process list failures and give the Windows sampler test a slowMs timeout (P917).
- Give the lane process tests that timed out in a loaded full suite more room: the queue runner's child limit is 50 seconds inside its 60-second tests, and the OpenCode config and runner commit tests have 60 seconds (P916).
- Wait for bridge history trimming and check the replayed pinned start and newest log frames in `tests/lanes-source.test.js` (P918).
- Strengthen the credential deadline and check timeout regression tests (P914).
- Check the retained bridge history frames in `tests/soak.test.js` and wait for startup past the browser decision before draining stdout in `tests/machine-up.test.js` (P915).
- Bind deferred interrupts to their dispatch and keep continuation and history on the stopped attempt (P913).
- Update LIVE.md and LIMITS.md for Docs Audit 10 Findings 1, 3, 4, 5, 6, 7 and 8 (P905).
- Release the Hermes session test harness after the needed metadata and a controlled polling cycle (P911).
- Replace the wall-time and short first-turn polling waits in the tree, slash command, sub effort and saved program tests with controlled completion signals and bounded waits (P908).
- Keep frame and startup waits inside their test timeouts in `tests/lanes-source.test.js`, `tests/machine-up.test.js` and `tests/soak.test.js` (P910).
- Make lock deadline, held tail and check timeout tests independent of machine speed (P909).
- Document Family Tree mode edits across harness switches, mode write ordering and retry, and Save confirmation rechecks in ROOM.md and GUIDE.md (P906).
- Give readiness retries their own timing and keep them interruptible under the original bridge start (P903).
- Keep readiness retries interruptible with the original run start time (P901).
- Limit queued interrupt open-run checks to once a second during startup (P899).
- Drop a Family Tree mode edit when another harness is chosen (P897), and show the mode the bridge will keep: the saved mode when the new harness lists it and it is not Bypass, else the default.
- Save only reported Hermes lane session IDs and cache stale tentative lock checks (P896).
- Keep queued lane interrupts while a starting run waits to name its log (P895).
- Release tentative Hermes session exclusions after a run ends and avoid promoting a pre-existing session guess (P893); the reader checks the runner with a cheap process check.
- Archive recovery skips its own `.archive-` folders when it looks for a moved month, so a claim folder that reuses a removed month's inode on Linux is not taken for it (CI on 93b97d46).
- Save explicit Family Tree modes against the harness setter's returned mode and retry failed mode writes (P891).
- Recover staged archive copies on the same bridge, tolerate overlapping staging sweeps, and keep stage names short (P892).

- Recover credential locks with abandoned owners and scan staging once per runs folder (P889).

- Recover interrupted archive copies and clear abandoned archive staging entries (P886).
- Hide tentative Hermes lane sessions from the owner feed, stop live database reads after the first match, and prefer reported IDs at exit (P888).

- Keep chosen Family Tree modes across harness switches and recheck pending edits when confirming a save (P887).

- Correct live setup, credential, search, session, archive and reconnect details against the code (P884).

- Report the saved endpoint after a failed Quick setup restore or model list write, protect slots rewritten by older bridges, and retry cleanup when the write marks are unreadable (P879).
- Document Family Tree setup saves, Quick setup fields and the pack check for pre-script files (P883).
- Keep Hermes database session candidates tentative until exit and reset bare tree cursors for fetch streams (P880).
- Check credential lock ownership before writing, respect fresh locks from older bridges, clear abandoned staging, and check keyed search settings twice on read-only folders (P878).
- Give each archive file one owner through publication and recovery. Find interrupted links before the preview hides them, and say what to check when a publication is missing or its source was replaced (P876). A claim whose owner started more than 30 minutes ago is taken over even when its process id is alive, so a reused process id cannot block a file for good (P876 review fix).
- Save Family Tree edits once and check the harness before a model-only change.

- Keep Hermes lane session attribution clear when database matches are ambiguous (P873). The session id in Hermes' own usage report for the run is still recorded, since it is not a database guess (P873 review fix).

- Send the full tree after a legacy reset with a bare version (P872).
- Restore the previous endpoint when Quick setup cannot save a reused key, and limit cleanup retries to slots the failed setup still owns (P874). The write marks live in `.keys-marks.json`, so `keys.json` stays the plain name to value map that older bridges read (P874 review fix).

- Keep Family Tree setup edits separate from outside changes, including permission mode (P871).

- Keep Codex network access on the configured lane, ship and check the Node preflight, and name the scale probe median worst statistic (P870).

- Read the web search provider and key together, keep credential locks with their live owners, and return 503 when the store is busy (P869). A lock whose owner started more than 10 minutes ago is recovered even when its process id is alive, since Windows reuses process ids, and web search reads without the lock from a runs folder it cannot write and answers a busy store as a tool error (P869 review fix).
- Keep uncertain archive publications safe to clean up on retry (P868). A marker that names no created file, left by a crash before the move recorded it, is cleared, so it no longer blocks that file's archive for good (P868 review fix).
- Make the archive swap test detect the swap, read a live Hermes session only from a WAL database and a rollback-journal one after the harness exits, and wait for lane registration before interrupting (P866).
- The scale probe warms the pipeline's index before it times Hermes and shell lines and reports the warm-up as its own load row (about 63 ms at 40,000 files), so the worst line (about 1 to 2 ms) no longer carries the one-time index build that made it miss its 90 ms budget at random (P866 review fix).
- Scan new SSE chunks for event boundaries so the oversized legacy reconnect test passes on Linux (P865).
- A Codex lane with `cli.network: true` runs its workspace-write sandbox with network on, so Codex lanes on Linux can run the bridge tests; Plan and Bypass are unchanged.
- `bin/machineroom.mjs` is executable in git, so `machineroom` works after `npm link` on Linux, where npm links the file itself instead of making a Windows `.cmd` shim.
- Run on Linux Mint: the doctor and a check before `npm run dev`, `build`, `test` and `serve` name a Node older than 24 and how to install Node 24 with nvm, `.npmrc` sets `engine-strict`, and the README says Mint 22's apt Node 18 is too old.
- The credential store lock waits up to 2 seconds for another writer and clears a lock older than 30 seconds, so a bridge that died mid-write cannot block every later key save; a busy store refuses with `EBUSY` (P862 review fix).
- Keep Family Tree orchestrator rows and source read errors current (review 94 Findings 7 and 8; task P864).

- Send the latest tree after legacy resumes and resets without a tree cursor (review 94 Finding 6; task P863).
- Keep Quick setup credentials safe during failed saves and concurrent writes, and keep older endpoint rows intact (review 94 Findings 1 to 5 and 9, P862).

- Limit Family Tree reads to changed topics and keep newer results on screen (review 93 Finding 4; task P860).

- Keep Quick setup keys and endpoint saves in agreement when reads or writes fail (review 93 Findings 1, 2 and 6; task P858).
- Keep legacy streams on the latest tree during replay and cap retained older tree answers at 16 MiB (review 93 Findings 3 and 5, P859).

- Batch family and harness reads after reconnect notices (review 92 Finding 4; task P856).

- Keep agent totals and terminal lines stable when activities replay after a reset (review 92 Finding 3; task P855).

- Keep the old key slot until Quick setup saves an endpoint with a new origin (review 92 Finding 1; task P853).
- Replay retained live frames with the tree in effect at each frame, reset when a needed tree expires, and share older tree builds across tabs (review 92 Findings 2 and 5, P854).
- Rebuild run state from replayed activities without counting file reads and writes twice (review 91 Finding 5; task P851).
- After a reset, Stage marks each frame at or before the last stream position it applied as replayed: it rebuilds run state but adds nothing to the recording, the failure tray or the live log; after a reconnect `openBridge` sends one notice per stream topic so the dock, roster and run lists read again (review 91 Finding 5, review 90 Finding 4).
- Count folder children during path index warmup instead of room setup and full tree replacement (review 91 Finding 8; task P850).
- Keep Quick setup off slots reserved by search and check the approved origin before Direct API reads a key (review 91 Findings 1 and 2; task P848).
- Read large trees at the version named in the stream, finish a tree read when the frame hold fills, and leave room for history when choosing how to send the tree (review 91 Findings 3, 4, 6 and 7, P849).
- A large tree read from `/api/tree` now has a deadline and retries, the page holds frames that arrive meanwhile and applies them after the tree, tree events are encoded once per version, and only pages that ask `treeFetch=1` get `tree-fetch` (review 90 Findings 2, 3, 5 and 9; task P845b).
- Each folder in the parser's list keeps a count of its direct children, so evicting a learned path or removing a file walks only its own parents instead of the whole tree (review 90 Finding 8; task P846).
- Quick setup writes a new key to a free numbered slot when its slot is shared with another endpoint, and a file that returns in a tree update cancels its pending removal (review 90 Findings 1 and 7; task P844).
- The parser's file and folder lists are indexed sets: a partial tree update adds and removes files through `pipeline.applyDelta`, so delta files survive a reset and touch churn and removed files stop matching; evicting a learned path no longer rebuilds the base index; folder use counts are built only when a removal needs them; and a live reset no longer re-adds a lane the roster removed (P842b, P842c).
- Review 89 fixes: a tree over 8 MB goes out as `tree-fetch` and the page reads it from `/api/tree`, a dropped slow stream resumes from its own cursor and keeps its run state, dropped queues and timers clear on close, and history bytes are counted once per frame (P839); the endpoint editor asks to approve a new origin and endpoints that share an approved key slot save again (P840); the archive takes the month folder's identity during verification and removes a created link by identity after a month rename (P841).
- A full tree snapshot now replaces the live parser's file list, so deleted paths no longer resolve, and paths learned between snapshots cap at 2,000; a replay seek removes a lane found from a frame when it goes back before that frame and adds it when it jumps past (P818 Findings 5 and 7; task P836).
- Cap the bridge's event history at 4 MiB, pinned frames included; pace the connect replay through `drain` under the same 8 MB cap as live writes, ending a slow stream with a reset and destroying it 2 seconds later; send an endpoint's key only to the origin approved for its slot (a new origin needs `approveOrigin: true`); and bind an archive move to the month folder's and the created file's identity (P817 Findings 4, 9 and 13; tasks P837 and P837b).
- Add review 88 of P829 to P834 with orchestrator corrections (task P835).
- Cap card touchLife folder holds at 48, tie room delete markers to file objects so file replacement retires stale markers, and emit run.resume on reopened expired runs so starter and active run selection stay intact (task P834).
- Disable core.fsmonitor on review and orchestrator Git reads, use decodePathPart across harness-models/orchestrators/teams routes, map MCP stdin errors to MCP_STOPPED_PROBLEM, assert bridge stderr redaction, and document P822 and P829 hardening in CODE.md and LIVE.md (task P832).
- Add tabIndex=-1 to ModelPicker popover so interior clicks keep focus inside the picker and push only trap:true dialogs onto dialogFocus openDialogs stack (task P833).
- Track fake runner lifecycles and replace timing sleeps with explicit handshakes in lane-send and lane-replies-setting tests, and warn when temp-dir cleanup exhausts retries (task P831).
- Restrict stdio MCP child env to minimal runtime vars plus server.env, redact configured MCP secrets and fix public RPC error text, cap MCP and endpoint reply bytes, use exclusive atomic temp files for state writes, safely quote storage cleanup paths, and make project path checks async (task P829).
- Add review 87A of Wave 3 fixes with orchestrator corrections (task P827).
- Expire queue-only runs cleanly to release workByRun, cap agent sessions at 200, cap partial-line tails at 1 MiB, and prune/bound Hermes and Claude completed child bookkeeping (task P830).
- Add review 87B of P815, P823 and P822 adjustments with orchestrator corrections (task P828).
- Disable core.fsmonitor on bridge Git reads, verify recordings realpath containment on archive, handle MCP stdin errors and refuse redirects with explicit cwd and stop cleanup, serialize project switches, bound stop socket drain, return 400 on malformed percent encoding, guard CLI flags and update --sessions help copy (task P822).
- Close ModelPicker on outside click and focusout without focus theft and revert failed pin saves, add useDialogFocus to mobile Sessions modal and RepositoryPanel confirm, stack dialogFocus Tab traps, fix Notice and Guide Escape/focus handling, and remove confirmed dead CSS selectors (task P824).
- Update GUIDE.md, HOUSE-RULES.md, OWNER.md and ARCHITECTURE.md for Docs Audit 8 Findings 1 to 23 (task P825).
- Dispose replaced agent trail geometries, guard Bloom context creation and teardown, cap suspended-tab touch animations, release card/folderView caches on dispose, and tighten room marker and viewport dimension guards (task P823).
- Use win32 path helpers in resolveBatchShim, configure repo-local git identity in run-failover tests, run npm run build before npm test in CI, and narrow the optional OpenCode skip guard in lane-env tests (task P821).
- Update CODE.md, LIVE.md, LIMITS.md, COMMANDS.md, ROOM.md and ACTIVITIES.md to match current code for Docs Audit 8 Findings 24 to 44 (task P826).
- Add deep test suite health audit with orchestrator triage (task P820).
- Add deep UI accessibility, focus and dead-CSS audit with orchestrator triage (task P819).
- Add deep engine and model resource-leak audit with orchestrator triage (task P818).
- Add deep security and boundary audit of server/ and bin/ with orchestrator triage (task P817).
- Add docs audit 8 covering GUIDE.md, ARCHITECTURE.md, HOUSE-RULES.md, OWNER.md and architecture docs (task P816).
- Emit run.start before parsing returning stdout on an expired open run so the prior expiry error clears even on text-only logs (task P815).
- Add review 86 of P812 and P813 with orchestrator corrections (task P814).
- Advance performance.now past the hover throttle in tests/room.test.js and cover bottom virtual-row bounds in tests/cards-virtual.test.js (task P813).
- Prevent arriving stdout logs from self-expiring quiet open runs, allow expired open runs to resume on returning logs while keeping real ends dropped, flush parsers and emit failed run.end for start-only open runs on expiry, and cap ended and expired run sets at 1000 (task P812).
- Add review 85 of P807 to P810 with orchestrator corrections (task P811).
- Delete the fixture query parameter in modeQuery when switching to Live and cover it in tests/startup.test.js (task P810).
- Disable pointer events on card items at opacity zero, drop scrolled rows whose centre leaves the card, exclude .lens-failures from room hover, allow same-pointer camera restart after a lost pointerup, and fix the room overlay hover test (task P809).
- Expire open pipeline runs after 4 * RUN_IDLE_MS of quiet, list plain-folder skipped directories in LIVE.md, and note the 2 second MCP kill window in LIMITS.md (task P808).
- Refuse unstaged tracked edits in merge-lane --finish with their filenames while leaving untracked files untouched, and document staged-only finish behavior in COMMANDS.md (task P807).
- Add review 84B of Wave 1 and Wave 2 engine, Stage, App and UI merges with orchestrator corrections (task P806).
- Add review 84A of Wave 1 and Wave 2 backend, runner and core merges with orchestrator corrections (task P805).
- Fix AGY failed subagent cleanup, Codex empty file_change deferral, OpenCode non-terminal skip, Hermes explicit-path touch and log fallback, Claude shared folderTouch, and row-scoped Hermes launch call keys (task P802).
- Evict oldest complete turns when mr-agent exceeds its context budget while warning on required overages, and claim matching shell launch calls even when a run already names startedBy (task P804).
- Preserve newer lane drafts on send completion, guard Assistant slash and delayed focus against open modals, consume Escape in the Agents list with focus restore, and harden lane-send and orchestrator test cleanup (task P803).
- Read only appended bytes for live lane log summaries, guard keys and labels files against BOM and parse overwrites, drop ended ticket inbox maps, walk plain folders async, defer MCP process tree kills, honor --no-sessions over env, and remove unused readTop and folderName helpers (task P801).
- Stage only the written changelog in merge-lane --finish, skip vitest related on empty staged diffs, scope calls and writes per runId in state, keep open run parsers during sweep, learn created paths during replay, and flush Copilot with outer run status (task P797).
- Raycast agent hover over the empty lens surface, unify card scroll geometry with off-window fallback and zero-opacity hit-test disable, pause star audio at speed zero, stop room audio on dispose, harden camera pointer drag, and dispose gitTree geometries before clearing (task P799).
- Verify linked worktree top level before reuse, preserve signal and commit-failure exit status, bound tree-kill cleanup waits, resolve Windows npm .cmd shims, and retry unfinished worktree setup (task P796).
- Throttle quiet-lane lock checks to every 30 seconds and refresh lastGrowth when alive, cache null git timeouts, prune unseen waitingMeta entries, cache Codex rollout paths, read exact stat.size bytes on full records reread, and use explicit ticks in partial-line test (task P795).
- Hold Claude session runs open for 30 minutes while tool calls are open, compare win32 project slugs case-insensitively, cap OpenCode replay after forgotten eviction, bound outside AGY memory, and make claude-sessions tests deterministic (task P798).
- Reset the room on live bridge reset, key Stage path caches on fileVersion, drop replay query selectors when switching to Live, and keep the 5 percent cross-tier label hold when both titles were shown (task P800).
- Add review 83 of Batch 4 (P788 and P789) with orchestrator corrections (task P794).
- Add December 2026 deep audit of the lane runner, merge-lane, CLI, pipeline and parsers (task P792).
- Add December 2026 deep audit of the 3D engine, Stage, UI, CSS and sound (task P791).
- Add December 2026 deep backend audit across server routes, lanes, sessions and orchestrators (task P790).
- Add December 2026 test flake and dead code audit covering mtime cache flakes, lane-send cleanup and unused helpers (task P793).
- Treat a newline after a directory change like semicolon and tag shell launch candidates by call so sibling candidates clear on first claim (task P788).
- Apply the 5 percent label hold across tiers in shownLabels and collapse crowded callouts on window pointerout with null relatedTarget (task P789).
- Add review 82 of Batch 3 (P784 to P786) and orchestrator merge fixes with orchestrator corrections (task P787).
- Preserve startedBy when run-lane saves sessionId and handle newline and PowerShell semicolon separators after cd in shell launch matching (task P785).
- Notify the family tree when the delegating session top changes or expires, filter delegation frames, and fix trimHistory descriptor carry (task P784).
- Fade farther agent titles that touch nearer kept lower label pairs, clear the pointed agent on pointer leave and blur, and lock the fixed hub radius at 450 in tests (task P786).
- Add review 81 of P775b, P774b and P777 to P782 with orchestrator corrections (task P783).
- Track delegating outside sessions on the bridge for family top agreement, carry recorded run parser to the browser pipeline, and fade overlapping agent titles and lower label pairs independently (task P782).
- Skip hidden finished lanes when seating the room top, guard frame-made views against stale roster polls, preserve roster model on omitted updates, and keep a 13th id-less MCP node on open (task P779).
- Preserve run agent descriptors across history trims, refresh OpenCode verified sessions after delayed primes, match id-less Codex MCP calls by server and tool, read Hermes mcp__ tool object names, tighten readJsonLines and check globalSetup registration (task P780).
- Drop busy shell launches, honour failed directory changes, emit and persist late quiet starters, parse reopened logs by recorded harness, back off deleted worktree git checks, and bound async stop-tree process queries (task P777).
- Finish test audit 5 across the remaining 15 merges from P746 to P760, finding one test gap on pipeline flush descriptors (task P774b).
- Align the architecture docs, DESIGN-PANELS and README with current code, covering all 21 docs audit 7 findings and 12 undocumented behaviors since P625 (task P778).
- Agent labels that would cover each other fade instead, the focused or pointed agent always shows its labels, and the hub ring's radius is 450 instead of 300 (P775b, the owner's word; P775's lifted labels were reverted).
- Test runs remove their own worker temp folders once at teardown (P772b).
- Satellites at full reveal skip delayed traces and never lower their reveal, MCP nodes with open calls survive eviction and absent beam anchors are skipped instead of deleted, and hiding the tab stops room sounds at once (P769b).
- A late starter reaches new viewers and leaves the run and its open calls in place (P767b).
- Edited lane harnesses update recordings and new run parsers, and omitted roster models keep their stored values (P770).
- The family tree and room agree on the top lane starter, and verified OpenCode session IDs survive a bridge restart (P768).

- Shell launches use literal directory changes and can only credit the first run that starts in their lane and project (P767).

- Hidden and expired lanes stay out of the room during history replay, and lane frames carry their agent only on queued and running frames and the first log after a quiet reopen (P766).

- Overflow folders clear every descendant of the ring tops (P769a).

- Stopped Codex runs end open calls failed and pair id-less items by type and order, native replies survive failed requests in `pendingReplies` without triggering failover, and the Hermes session reader forwards MCP server names from structured tool results (P771).
- A slow or failed git check no longer hides a project run in another worktree until a restart, and Main's stop waits up to five seconds for its lanes to go before it reports one still running (P764).
- Roster edits refresh agent titles and models, and decimal model numbers no longer hide lane numbers (P759).
- Test helpers raise default spawn, HTTP and end-to-end waits, add safe JSONL line reading and isolated git env, and slow tests use explicit readiness waits and retried temp cleanup (P763).
- Test workers use separate temporary folders, and cleanup checks thread folders by process ID (P762).
- Lane frames carry their agent so the room can draw the first touch, and project session IDs keep the starter seat after history trims (P757).

- Resumed Antigravity children respawn after retirement, Codex item.failed and error lines fail all tool kinds, mr-agent reports held inbox replies on every exit, Hermes boxed MCP requires an mcp verb with local URLs and known underscore server names kept, and the Stage family-top test mounts Stage (P760).

- Overflow folders fan out beyond the ring tops and their children (review 78, finding 5).

- OpenCode session frames carry their root session ID, and hidden tabs start no held sounds (review 78, findings 2 and 6).

- The web beam tracks each agent's open web, browser and MCP calls in order, satellites revealed in full are not traced again, and the fault tone gap counts only heard tones (P756).
- Shell calls match lane runs by project and briefs, and late Antigravity matches update the open run (review 77, findings 3 and 4).
- A call that fails on a file or folder plays a low, cold fault tone at that card, at most once every 0.6 second.
- The family tree and room match lane starters to exact project session IDs (review 77, finding 6).

- Native lanes report replies pending at the step limit, and Codex MCP calls end on failure with the known turn outcome at flush (review 77, findings 9 and 17).

- Discovered lanes keep their first frames, and finished logs leave current shell matches for live runs (P748).
- Touch labels and star waypoints follow moving cards (review 77, finding 13).
- A resumed Antigravity child ends again when it next goes idle (review 77, finding 11).

- Default cards leave room for drift, and overflow folders fan out between ring slots (review 77, finding 14).

- A reset stops room sounds and reveals held cards and rows, and creation traces wait for their rows (review 77, findings 12, 15 and 18).
- Main stays in the bridge roster so saved chat keeps it visible, and both ten-minute seat rules follow the live clock (P747).
- A failed family refresh keeps the last answer, so a pin holds, and a hidden tab plays no message beeps (review 77, findings 8 and 12).
- An agent's title keeps its lane number when its label holds another number and follows roster changes, and its model line prefers the model the transcript names (review 77, finding 16).
- The label over each agent names its harness with its name and lane number, such as Antigravity Hydrogen 4, and a session shows its name, not its key.
- Folder spacing now ranges from 600 to 2000 and spreads inner folders as well as the top ring (P744).

- A wireframe browser floats beside the internet sphere and up to 12 MCP server nodes orbit it, each drawn with a light trace on its first call, while browser MCP calls no longer light the sphere and Hermes reports `mcp_` calls (P746).
- A star that creates a file or folder traces its outline like a light trail while the card or row fades in behind it, following moving cards (P745).
- Folder cards keep their spacing as contents change, turn around the hub, drift on their own, and have a Folder spacing slider (P742).
- Codex MCP calls show in the room as MCP calls, `mcp SERVER TOOL` (P746a).
- The room lists GPT-6.2 Sol for Codex, so a sub orchestrator can be made on it.
- Each agent shows its name over its shape and its model with the effort under it; a Claude session shows the model its transcript names.
- The sounds are serious now: soft old-computer beeps for touches and messages, a cold falling transfer tone for each star, and quieter folder wooshes; the whir stays.

- A deep folder touch keeps its full hold while it waits for the opening wave (P735, R76-5).
- The room plays stereo folder wooshes, star sparkles, 8-bit touch blips and thinking whirs (P741).
- The owner tuned the sounds: quieter, subtler folder wooshes and clicks, a whir at a third of its level, and each star now a soft woosh with glitter instead of an 8-bit arpeggio.
- The room hides an unused main orchestrator when another agent is present and lets the owner pin or clear the top seat (P740).
- Antigravity and Hermes runs keep their own workers when sessions overlap (P734, R76-9).
- Antigravity workers wait for the reader's idle signal and grandchildren sit under their own parents (P734, R76-8).
- Hermes credits a worker session's calls to its delegate child (P734, R76-13).
- The session that leads workers keeps the top seat for ten minutes after the last worker ends, even in a quiet room (P734, R76-14).
- The room credits Antigravity and Hermes sessions for lane runs they start from their shells and shows the parent in the family tree (P739b).
- Any session harness can take the top seat, and `run-lane` can record an explicit session starter (P739).
- The status rings keep orbiting and wobbling in every state, including through the thinking blend (P737).
- The room shows live runs on its project from lanes outside its own lane list, using the harness and model saved by `run-lane` (P738).
- An agent's beat ring is a ring again: it was scaled on the flat axis of its rotated circle, so each beat drew a straight line under the agent instead of a ring (found by the owner with music playing; done by hand).
- The native lane merges held and fresh inbox replies by ID at each step and checks again before finishing (P733).
- Ordinary Send follows the saved reply choice. The lane message menu can override it in either direction (P733).
- CLI replies included in a restart prompt keep the `prompted` status and stay out of the inbox (P733).
- Antigravity and Hermes runs save their app session IDs so outside-session readers skip the room's own lanes (P733).
- Antigravity uses the tree's path majority to choose its room and skips unchanged idle transcripts. Hermes keeps the first resumed turn and waits for descendant activity. Both readers confine their data paths and cache lane meta checks (P732).
- Thinking rings orbit and wobble slowly, with a loop length and orbit speed set by each agent's key (P731).
- The native lane records serving providers and cached prompt tokens, shows the latest run's totals in the Inspector, and can pin OpenRouter providers with `providerOrder` (P730).
- A live page reads an Antigravity session at all: the page now takes the parser a session reader names in its agent row, and each Antigravity step carries its top conversation and, for a subagent, its name, so a page that joins mid-run keeps the orchestrator on top and names every worker (found by the orchestrator's check by eye; done by hand).
- The room shows the owner's own Hermes sessions: the bridge reads only `state.db` in the Hermes home, follows the sessions in the project, sends their tool calls and results to the Hermes parser and makes a child agent per child session (P727).
- An outside session that leads subagents takes the top seat on its own, below the owner's chosen top and the room's working orchestrator (P728).
- The Antigravity reader decides a conversation's project from a path in any call of its tree, joins a running conversation from up to the last 512 KB of its existing transcript, never marks one outside, keeps a run open while any conversation in its tree runs, and stats only the transcripts a tick needs (P726b).
- The room shows the owner's own Antigravity sessions and their subagents: the bridge reads the Antigravity summaries database and each conversation's transcript, keeps the conversations that touch the project, sends their tool calls as AGY steps and makes one child agent per subagent conversation (P726).
- Messages to a working agent: the bridge writes the `next-turn` or `interrupt` choice on each lane message when it is sent and the inbox answers it, the native lane polls its inbox through every model call and aborts only for a message that asks to interrupt, holds the rest to the top of its next step, and Settings names the choice `Messages to a working agent` (P724).
- Folder cards open and shut in a wave from the root, each card starting once its parent is 70 percent of the way, and with contents off an agent touch pulses the cards from the root to the folder and keeps only that folder open (P723).
- Review 75 fixes: forced idle works only at 900 pixels and wider, scrolls to the top, closes the HUD panels and the assistant, locks the page scroll, hides its hidden controls from Tab and ends on a dropped bridge or a narrow resize; the tunnel keeps its last working target through the fade and the run end; the card plan skips a layout when the set of focus paths is unchanged (P721, P722).
- Review 74 fixes: an agent's focus follows its open calls, the tunnel aims at the newest open call with touches, the gyro rings precess half a turn apart, and forced idle holds against room keys, reduced motion and the backdrops (P718, P719).
- Center and an Idle button sit under the agents chip; Idle forces the idle view until it is pressed again (P716).
- The thinking rings move through an 8 second loop: a quick flip, a slow drift, a rise, a gyro spin, a burst and a settle (P715).
- Unused exports, `MenuIcon.jsx` and six unused imports are removed (P711).
- The README is short, with fresh screenshots; the detail moves to the guide (P710).
- Review 73 fixes: a callout takes the pointer only on its title and link, one source holds open calls for the ring, callout, tunnel and snapshots, a touched folder shuts when its call ends, and the depth confirm counts only the rings a drop newly hides (P712 to P714).
- Callouts draw on their own layer above the folder cards (P708).
- Review 72 fixes: rings return to white after a tool call, folders open and shut at the right time, and the depth confirm counts active agents on every ring it hides (P705 to P707).
- The room asks before a lower subagent depth hides a ring that holds agents (P703).
- Paths outside the project no longer widen the live overview (P702b).
- Each agent has one box beside it, away from the hub, in place of a callout and a console (P701).
- An agent's shape keeps its colour, and an always-on ring tells its state (P699).
- The hub draws no sector name labels (P700), and the lens has no corner brackets.
- Settings show folder contents and open a folder an agent touches (P698).
- The top buttons ease straight once the page leaves the top (P697).
- The folder strings keep their unchanged strands on a rebuild and share one material per colour, so a link change no longer rebuilds every strand; they look up their card anchors only when a card was added, removed, moved or resized (P696, engine findings E6 and E11). The 15 unused class rules left in styles.css are gone (P695). Both run by the Neon team.
- A brief run started through the bridge keeps the lane's saved effort and the model the caller chose, as a project run does; the native lanes save effort xhigh, so an orchestrator can start them at xhigh. Before, a brief run dropped both (P694; run by the Neon team).
- Review 70 fixes: the runner match reads only the node program and its script, skipping node flags that take a value, and never reads a long prompt; a seat label drops at most 40% of the gap to the ring below, so it stays clear of it with five rings; a log with no meta is given up 10 seconds after it was first seen, even while it grows (P691, R70-1 to R70-4; run by the Neon team).
- The ring seat labels sit 70 below their ring line, where no name stands, so ring 1's label no longer lands on a sector name (P689; run by the Neon team).
- Review 69 fixes: the leftover check counts a process as a runner only when node runs run-lane.mjs as its script, so an orchestrator turn whose prompt names run-lane.mjs is still spared; each ring's seat label stands at one fixed spot, the ring's right edge as seen from the overview camera, 160 units out, so it no longer jumps when lanes come or go; a log written a moment before its meta is adopted once the meta appears (P688, R69-1 to R69-3; run by the Neon team).
- Review 68 fixes: a ring seat label keeps clear of the agents on its ring as well as the sector names; the leftover check no longer spares a live lane child whose parent chain passes through run-lane; the stop path's bridge pid is tested. The refused-run test's fake runner writes its meta before its log, as run-lane does, which was the cause of its CI failures (P686, R68-1 to R68-3; run by the Neon team).
- The ring seat labels stand in the widest gap between that ring's sector names, so they no longer sit on a name, and are larger (scale 1.5, opacity 0.8 when not full) so they read at overview distance (P684; run by the Neon team).
- Review 67 fixes: the leftover check ignores a spared ancestor of 1 or less (a POSIX orphan under pid 1 is caught), the bridge passes its pid to the runner (MACHINEROOM_BRIDGE_PID) and spares its own live turns in its check; the connection probe runs agy with the updater switch; a prompt too long to fit replies and starts the next queued turn (P683, R67-2 to R67-4; run by the Neon team).
- One click on a folder card's head no longer lifts it: the card head's own click listener is gone, so only a double click lifts or drops a card, and a double click on a fresh folder now lifts it instead of lifting and dropping it in one go (P682, R67-1; run by the Neon team).
- One click on a folder card's head now selects it, so the whole card lights yellow, the same as a double click; the camera stays still on one click. Every sub shows its name and status under its shape again (it hid when its name matched its sector's). P680 step 2, which lit every pinned card whole, was left out at the merge: pinned also means kept open or lifted, so several cards would stay yellow at once; a kept-open card keeps its yellow tab (P680; run by the Neon team).
- A sub orchestrator takes its own place on its arc (the place the ring size already counted), so it never stands inside its middle lane; the owner saw Neon drawn inside Hydrogen. A sub with an even number of lanes stays in the middle (P679, R64-7; run by the Neon team).
- A run the runner refuses before it writes a log now wakes the orchestrator that started it with one room message, `Run on lane LANE was refused before it started: NOTE`; before, Neon waited 40 minutes on a refused P679 (P681; run by the Neon team).
- An orchestrator turn on a harness that takes its prompt on the command line keeps the prompt under 20,000 characters: it drops the oldest history first, then the summary, and never cuts the instruction or the new message; when those alone are too long it stops without starting. A turn that fails to start names why (too long, program not found, or the error code). This was why Neon's turns stopped from 20:05 on 2026-11-21 (P677; run by the Neon team).
- An orchestrator that makes a lane, turns a lane on or off, or adds a sub with its own grant leaves one chat-only room line in its own conversation with the ring and seats after the change, so the Team tab shows it; the owner's calls and refused calls leave none (P676, seat S4; run by the Neon team).
- The mock counts a top-level sub and its lanes on ring 1, as the bridge does; the issues route reads no main subjects or briefs when it serves another project; the build test checks again that the vendor chunks import nothing, and the client test checks that setActiveLanes sends overRing (P675, R66-2, R66-7, R66-8; run by the Neon team).
- The owner's ladder save refuses a sub past the subagent depth; a new lane under a sub asks about the sub's full ring, not ring 0, and can go past it; made by names the Orchestrator when it is hidden; the seats route has its own refusal texts (P674, R66-1, R66-4, R66-6; run by the Neon team).
- A new lane past a full ring also asks before it is made, and the full-ring confirm keeps its own card open (P639d).
- Every agy that MachineRoom starts runs with AGY_CLI_DISABLE_AUTO_UPDATE=true, unless the owner set another value (agy reads only true: with 1 the updater still ran and the pop-ups went on until 23:15 on 2026-11-21; a 1 left by an older MachineRoom is raised to true): AGY's background updater ran agy --version in a visible console window, which was the terminal pop-up the owner saw (caught by a window watcher at 17:43 on 2026-11-21). A lane's or orchestrator's child environment and the model list's agy calls set it too, and so does the test setup, since the tests spawn the real agy --version and agy models.
- The Agents tree shows each ring's seats (Ring N · X of Y seats, yellow when full) with a Seats field and Save, saved through POST /api/family/seats; agents an orchestrator made say made by NAME; Turn on past a full ring asks before it goes on (P639a, P639c).
- The room's engine and model build into their own chunk, which imports nothing from the main chunk, so the main chunk dropped from 821 to 644 kB and the size guard is 970 kB again (P671).
- The room re-reads its roster when a lane's five-minute linger ends, Tasks reads main at most every 30 seconds, and a merge subject that names several briefs marks each one done (P669, R65-7, R64-10).
- The room draws sub rings only down to the subagent depth less one, as the seats allow, and the owner's ladder save refuses a sub past the depth (P668, R64-5).
- Seat notices from /grant and /revoke wait quietly: they no longer block New, Open or Branch or start a turn after a restart; the Revoke card puts Cancel first, and the grant notice no longer promises a delete no route allows (P666, R65-8, R65-9).
- The bottom agents button agrees with the room: a working built-in orchestrator and queued lanes count, a finished or failed lane stays listed only for the five minutes the room keeps it, idle subs leave the list, and a room with no orchestrator still shows the button (P665, R65-5).
- Orbiting top agents stand on the reader ring between the lanes instead of on a parked lane, and the status line under an agent says queued or thinking instead of an old command (P667, R64-2, R64-4).
- An orchestrator needs a grant to turn a lane or sub off; Start offers only the active, shown lanes of the project, reads them again on a change and says to pick lanes in Agents when there are none; the Tasks count adds an open part so it sums to the list (P663, R64-1, R64-3, R64-8).
- The owner's copy uses today's names (Chat, Work, Start, Cost, Merge), an agent message with no recipient plays no sound, and a new run clears the last command from the status line (P664, R64-9, R64-11, R64-4).
- Fleet AGY rows in the Agents tree offer no Delete, Remove, selection or sub checklist, which the bridge would refuse; the header plus adds a lane and the session top offers Put Orchestrator at the top while the idle orchestrator is hidden; the row meta line keeps its tooltip (P662, R65-2, R65-3).
- Seat checks always see the orchestrator and never count the fleet AGY lanes, so the owner can add a lane under a session top; the room re-reads its roster when the top changes, keeps the orchestrator while its lane run is open, and an OpenCode session top shows working in the tree (P661, R65-2, R65-4, R65-6, R65-7).
- A lane that starts after the page opens works in the room: the page hands each new roster to the pipeline, the live player and the logger, so its frames are no longer dropped (P660, R65-1).
- The Agents header in the sidebar counts every agent in the tree, the session at the top, the orchestrator and subs included, so it reads `3 of 7 working` while the session and two lanes work (P657).
- Every row in the Agents tree shows its whole name on up to two lines, with the status word on the meta line, as the head rows already did, so lane names no longer cut to `MachineRo…` (P655).
- The agents button under the lens counts a working session reader (the Claude Code or OpenCode session at the top) and lists it first, so the session and its lanes add up (P656).
- The Agents tree lists the fleet's built-in AGY lanes as fixed rows: always on, with Delete but no on or off switch and no Make sub, since an orchestrator cannot start them (P654).
- With a session as the chosen top and the built-in orchestrator idle, the Agents tree leaves the orchestrator out and hangs its subs and lanes under the session, as the room does (P652).
- The agents button under the lens reads Agents · N working, or Agents · none working, and its list leaves out idle lanes instead of counting every lane in the config (P653).
- Agent seats S3: the owner types /seats, /agents, /grant LANES [SUBS] and /revoke in an orchestrator chat; /grant and /revoke ask on a confirm card, write the grant atomically and post one notice the orchestrator reads on its next turn, and only the owner's page reaches them, since a message from an orchestrator stays plain text (P638).
- The Agents tree puts a family box status word on the meta line so the name gets the full width and wraps to two lines, and the top session reads working while its conversation is open (`sessionWorking` in `server/sessions-source.js`, P643b).
- The chosen top session stands alone above the hub when no orchestrator is drawn, and the lanes keep the park ring below it; the room leaves out the idle built-in orchestrator while a session is the chosen top (`topRingSeats` with `withOrchestrator`, `entryRan`, `hideOrchestrator`).
- The room shows only the lanes at work: a lane appears when its run starts and leaves 5 minutes after it ends, whatever lanes are on, so idle lanes no longer crowd the hub (`roomLaneAgents`, `recentLanes`).
- agy2 runs on Gemini 4 Neon High beside agy3, and the waiting card and the task refusal name Work, then Start instead of Dispatch.
- A failed task whose briefs are all running again on another lane drops out of Tasks, so the open run stands for it and the failed count stays true (P651).
- The Start lane picker lists only the lanes that are on for the project, plus any lane running now (P650).
- The Control drawer has plain names: the menu button says Work, and its tabs are Start, Tasks, Cost, Team and Merge. Tasks counts running, failed and done instead of every task, folds the done tasks, and says failed for a blocked task. The startup line says Press C for Work, then Start (P648).
- A failed lane task whose brief was later merged into main by hand (`Merge PNNN` in a main commit subject) shows as done instead of blocked (P649).
- Every packet makes a sound: file touches, folder lists and agent messages, from the nearest drawn card or the agent, about four times louder, and quietly to one side when off screen (P647).
- The menu row says Chat instead of Orchestrator, Settings picks its section from one dropdown, Help names Chat and Control, and the Control button says what it holds on hover (P646).
- Each agent shows a small status line under its name, its command while it works and else idle, finished or failed; the floating status chip and its line stay hidden until the chip opens (P645).
- Seats are enforced: an orchestrator with a grant creates lanes under itself, turns its own lanes on and off, and adds subs under itself on its own harness, within its grant and the free seats of its rings; each turn tells it its grant (P637).
- The room puts the owner's chosen top above the hub: a chosen session stands at the top whatever the lane starter says, the top ring follows the one, two and more rule, and the park rings are capped at the subagent depth (P644).
- The hub stacks one park ring per level of the agent tree, from the owner's drawing: each sub level gets its own ring beneath, the subs on its edge and their lanes in their arcs, spaced to stay above the git tree start (P635).
- The lens height setting is gone with its rail, helpers and saved value: the lens always fills the first screen, which also ends the canvas resize lag a smaller lens caused (P641).
- The Agents family tree reads as a family tree: each orchestrator is a bordered box, its lanes hang indented under it, sibling subs sit side by side with visible connectors, and the top session shows when it works (P642).
- The Agents list is a family tree with a chosen top: the owner can put the Claude Code or OpenCode session above the Orchestrator, and a sub can sit under another sub (P634).
- `server/seats.js` holds the agent seat model: seats per park ring, grants per orchestrator, and one check for every seat rule; no route uses it yet (P636).
- The floor lattice spans two 2000 unit blocks each way instead of four, at the owner's word (P633).
- The candidate tests take an injected port check, so a test that is not about the port no longer fails when another test takes its free port (P632).
- Hover cards read their details when they open and across midnight, a spawned subagent takes its parent's chat colour, only the block after an agent dot is inline, and the Orchestrator button focuses the visible composer (P629).
- A lane view keeps its times current across midnight with one daily timer, selects a run that finished fast after a start, never shows a finished tool as active, and keeps the jump chip's focus ring whole (P628).
- The architecture files, the plan, the design spec and README match the code again: docs audit 6 fixed, apart from D6-19 and D6-25 in P630 (P631).
- Docs audit 6 lists 29 findings: stale doc sentences, files the code map misses, and lower-panel controls that still break the design spec (P625).
- The mock control client builds into its own chunk, so the main bundle drops from 973 kB to 808 kB under the 970 kB warning (P627).
- Review 63 reads P620 to P624, closes most of review 62 and finds 8 smaller issues (P626).
- A chat dot for an agent the room does not draw takes a stable colour from the room palette (P624).
- Chat dots take each roster agent's room colour again, built from the whole roster the way the room builds it (P623).
- A sub chosen from a lane view keeps the message, both chat views share one live lane list, the band names the open view, chat dots use the room colours inline, and each band click focuses the visible composer (P620).
- merge-lane counts only a changelog bullet as the lane's entry and keeps an exact line once (P622).
- Review 62 fixes: a new lane run is selected after a start, a failed tool call shows red, run times refresh at midnight and when the picker opens, and the Jump chip shares the log's gutter (P621).
- Review 62 reads P606 to P618 and finds 11 issues, the worst a sub chosen from a lane view that sends to Main (P619).
- Jump to newest is a shared chip on the conversation column, a finished run shows its time once, and the model line gets the room the hidden actions left (P618).
- Test audit 4's bridge cache and run-end notice rows get tests that fail when their fix is undone (P616).
- Design review 3 finds D2-1 to D2-11 fixed, every surface ready to ship, and three low findings (P614).
- Test audit 4's Settings, transport, lane chat and composer rows get tests that fail when their fix is undone (P617).
- Test audit 4 fixes for the runner and process tests: a continued run, its retry and its sidecar lookup, the live sampler and the final sweep, the Linux process snapshot, the retry wait abort, the error body and the isolated test folders (P615).
- Test audit 4 lists 33 fix hunks whose tests stay green when the hunk is undone (P608).
- merge-lane skips its changelog line when the merge already adds an Unreleased line for the same brief (P613).
- The model list names Gemini 4 Neon Low, Medium, High and XHigh for AGY (P611).
- A lane conversation's run times read in the owner's local time, with a short date when the run did not start today (P612).
- The chat keeps an even rhythm, the composer reads clearly, and a lane opened from its row gets the same composer and Worktree switch as one chosen in To (P606).
- The menu band shows the open conversation's name as plain text that scrolls the chat into view, and chat and lane names are white with a round dot in the agent's colour (P609).
- The band name scrolls to the chat and focuses its input in the wide layout, and a lane's conversation drops Claude `tool_progress`, `tool_use_summary`, `keep_alive`, `auth_status`, `prompt_suggestion` and control lines instead of printing them as JSON (P610).
- Agents rows keep one action width, the hover card closes when a chat opens, a lane's menu says Make sub from this lane, and the select bar sits on the row surface (P607).
- Review 61 of P602 and P603: ten findings, the four cache ones fixed by P605 (P604).
- The run and task routes notice a git init, a moved or recreated folder and a restored run log, and their path caches expire and stay bounded (P605).
- The control routes stay fast on a large run log (P602).
- Review 60 fixes: a lane switch keeps sent messages, Retry and a failed read say so (P595).
- Review 60 fixes: Needs you shows each open failure, Tasks masks its titles (P594).
- Review 60 fixes: the marker chooser opens at its marker (P596).
- The Agents list: quiet rows, actions on hover, slide to select (P599).
- The chat and a lane's conversation share one clean composer (P598).
- Review 60: the review 59 fix batch P588 to P592 (P593).
- Review 59 fixes: Tasks and Needs you agree on a failed run (P588).
- Review 59 fixes: Open, Settings retry and the Direct API link (P589).
- Review 59 fixes: seek markers stop catching the slider (P590).
- Docs audit 5 fixes in DOCUMENTS.md and ARCHITECTURE.md (P587).
- Review 59 fix: a run subject keeps its semicolons (P592).
- Docs audit 5 fixes in CODE.md and LIMITS.md (P586).
- Docs audit 5 fixes in LIVE.md (P585).
- Docs audit 5 fixes in ROOM.md (P584).
- Review 59 fix: a filter keeps Show all (P591).
- Review 59 by GPT-6.2 Sol: the UI batch P567 to P570, P576 and P577 (P583).
- Docs audit 5, the architecture files against the code of 2026-11-18 (P582).
- Tests never write recordings into the repo (P581).
- Review 58 fixes: the runner never stops a process it did not start (P580).
- Review 57b by GPT-6.2 Sol, read blind (P575).
- Review 58 of the runner batch, seven findings (P579).
- Review 57b fixes: a plan does not clear a failed edit, Open selects the run asked for, lane settings wait for their read, the Direct API link fires once (P577).
- Four more small buttons get 24 pixel hit areas (P576).
- A Plan mode success no longer clears a failed edit, Open selects the run asked for, lane settings wait for their first read, and the Direct API link fires once (P577, review 57b).
- Each native request gets its own timeout (P574).
- A continued run on a Claude lane resumes its session (P561).
- Test audit 3 fixes: the bridge and source tests (P571).
- Test audit 3 fixes: the stylesheet tests (P572).
- The runner stops every process its lane started, even one that lost its parent (P562).
- Test audit 3 fixes for the room and lane chat tests (P573).
- Review 57 fixes: dismiss keys, rows that stay in Reviews, drafts that survive a tab switch (P565).
- The interrupt test waits scale with CI (P560).
- Test audit 3, thirteen fixes that their tests do not catch (P558).
- Tasks reads a failed run as done once a later run fixed it (P570).
- A run stopped hard can still be continued (P566).
- Six small controls get a 24 pixel hit area from the shared rule (P568).
- The branch list shows twenty branches until asked for more (P567).
- Cut text in the chat shows in full on hover (P569).
- Needs you dismisses by lane, start time and text, Reviews keeps a lane that is selected or mid-action visible, and Settings tabs keep their drafts (P565, review 57).
- Review 57 of the Sonnet batch, grade B, seven findings (P564).
- The interrupt test waits scale with CI and the cap test's fake CLI writes its call line before any git spawn (P560).

- Reviews says 1 lane has nothing to review for one folded lane (P563).
- Settings opens on one section at a time behind tabs, with the lane settings under Lanes (P559).
- Reviews reads `1 lane has nothing to review` for one folded lane (P563).
- Needs you drops fixed failures, rows read the same with Open and Dismiss, and briefs list newest first (P556).
- Settings opens on one section at a time behind a row of tabs that remembers the open one, and the four lane settings sit under Lanes (P559).
- Reviews folds lanes with nothing to review and Team names the harness (P557).
- Reviews lists only lanes with commits ahead, changes or a read error and folds the rest under one line; Team names each lane by its harness and model (P557).
- The Teams alert sits outside the fold; family action rows are at least 24 px high; CODE.md names the Repository order.
- Three findings, R56-1 to R56-3; fixed by P555.
- Small controls get a 24 px hit area through one shared rule; the lane checkbox is 24 px.
- Needs you leads Dispatch; projects lead the Projects tab; the dock reads Open address; the console is white.
- D4-1 to D4-21 fixed in LIVE, ROOM, CODE and ACTIVITIES; the repeated chat block removed.
- Tab dots in the room colours; the row pin button is gone (Pin stays in the menu); Fork reads Branch; the stopped-runner notice says to restart.
- Twenty-one contradicted doc sentences, D4-1 to D4-21; fixed by P553.
- Eleven findings, UI3-1 to UI3-11; nine briefed as P550 to P552, UI3-3 and UI3-8 held for the owner.
- Three findings, R55-1 to R55-3; fixes briefed as P549.
- The list is placed from its button, 8 px above it; state words take the room colours; finished and failed rows show their age.
- FamilyTree first; Teams is one head with its count, closed by default and remembered; Build a team after it.
- findRunLog refuses a name another lane could claim unless the record or lane lock names it.
- The window reader matches the reported model or a single modelUsage entry; live context prefers the newest assistant usage.
- Sends carry the selected start time; the bridge answers 409 for a stale run; live context fields survive the merge of running options.
- A detail counts only with a positive window; a partial or omitted model waits the retry delay per model.
- Seven findings, R54-1 to R54-7; fixes briefed as P540 to P543.
- One formatCount for the strip, context, meters and cost board: 12k, 30.2M, 1M.
- roomNoticeSummary reads run-end room lines; the chat shows lane, briefs, status and subject with a Details toggle.
- The lattice ceiling is the globe top, its floor follows the git tree bottom, 4 blocks each way.
- LensRail takes inner; ruler marks every quarter and twentieth; the left rail stays hidden.
- conversationFromLog reads a machineroom log with the Claude reader; unknown harnesses keep raw lines.
- A run log counts as inside the runs folder by its real path, or by its plain path when no link or junction sits between, so lane conversations open inside a packaged app too.
- A run record with no log finds its log by lane, briefs and local start stamp inside the runs folder, and a bridge-written record keeps the log path.
- An orchestrator fetches missing model details when it loads and after a model or harness change, so the window shows before the first turn.
- The window comes from the owner's setting, the harness's own report, or the endpoint's model details fetched once in the background; with none known the line shows tokens only.
- The lane view asks the bridge for its own lane's runs and always has its newest one, the empty lane says No runs yet, and the footer list scrolls inside the lens.
- The chat status sits on one line under the composer, agent messages is a toggle, modes read on one line, and To: a lane opens that lane's window.
- The footer drops the live badge and orchestrator text and folds the chips and lane pills into one readable agents list.
- A session reader parks in a gap between the main ring lane slots, so a new lane is never hidden behind it.
- The parent sends a pen line to the new agent's place and its shape draws segment by segment.
- Runs with a session or no starter keep their chat note and start no turn.
- Fixes R53-3 and R53-4.
- Fixes R53-1 and R53-5.
- Fixes R53-2 and R53-6.
- Six findings: R53-1 to R53-6.
- Harnesses tracks edited fields; a background reload or another save keeps unsaved drafts.
- The Harnesses settings keep the owner's unsaved edits when a background notice reloads; saving one field clears only its own draft.

- merge-lane and review-lane share runCheck, which stops the tree at the time limit and settles as failed within 5 seconds even without close.
- A check's time limit stops the process tree, including descendants of an exited child, and settles the check as failed within 5 seconds even if the child never closes; merge-lane and review-lane share one helper.
- MCP server details, tool results and problems, run history free text and review diffs are masked for display; saved values and record paths stay whole.
- Static and music requests resolve real paths and answer 404 outside their roots; music serves only audio names.
- Quick connect re-reads the endpoint list after its model fetch and answers 409 when the entry changed; the probe frees its slot when its temp folder fails.
- Quick connect keeps newer endpoint edits after loading models, and a failed probe folder no longer locks connection tests.
- Static and music files resolve real paths inside their roots, and music serves audio extensions only.
- Mask keys and profile paths in MCP replies, run history and review patches.

- Sweep S1 (Sol): six bridge findings, one P1 (static and music follow links outside their roots).
- Lane conversation reads take a sequence number and Reviews lists use latestOnly, so a slow older answer is dropped.
- Hermes tool lines and child credentials are masked in run logs, --continue-from checks lane, briefs, kind and branch, torn record tails stay apart, and stale port lock takeover is guarded.
- Lane conversations and Reviews keep the newest response when reads overlap.
- Assistant reads storage through the guarded helper; the Log, Inspector and Settings have their own boundaries, and the whole room has a Reload fallback.
- Denied storage keeps the room open, and render faults stay in their HUD part or show a room reload.

- Sweep S2 (Sol): four page findings, one high (denied storage blanks the room).
- Lane logs and Hermes exports mask child credentials and native key assignments.
- Continuations check the saved lane, briefs, project kind and branch before starting.
- Run record appends lock the file and separate a torn tail from the next record.
- Stale port locks are claimed under a takeover guard before removal.
- Sweep S3 (Sol): six findings in the lane runner, three high.
- Tests now fail if the Control count leaves the lens seam selector or rule.
- Port offsets are saved per lane in the runs folder, given lowest-free first, and never move.
- Reviews caches each lane's entry on its head, base, status, brief, runs and the git cache generation.
- Lane port offsets stay saved in the runs folder and new lanes take the lowest free offset.

- Reviews asks for rewind state only for lanes with commits ahead or an open diff.
- Review 51 (Sol): port offsets can still collide or move, and the badge seam fix has no guard test.
- Cache each lane's review until its inputs or the Git cache change (P502).

- Conversations sort from one Sort by select, and pinned conversations show a pin toggle and sit under Pinned.
- The menu badges sit inside their buttons, and the transport orchestrator title keeps its full width.
- The Harnesses confirm card has its own id, and the dialog focus lookup can no longer throw.
- Harnesses confirm cards keep the room open and return focus to their opener (P498).
- The Control count sits inside its button border, and the transport keeps the orchestrator title clear of lane chips (P499). The count rides the lens seam with its button, so it no longer floats above it.
- The conversation list has a Sort by select and visible pin toggles, with Pinned and Recent labels when both groups are shown (P500).

- Review 50 fixes: listed lanes get distinct port offsets, a failed exclude write removes the copy, rewind refusals say what happened.
- Review 50 fixes (P497): a lane in the lanes file takes its port offset from its sorted place so none share ports, a copy that fails after writing is removed and the ignore check runs in the worktree, a rewind answers 409 for unrecorded commits, 409 `This run was already rewound.` and 500 for a lock error that is not a live run, `touchedPartial` is also true when the list was cut at 50, and the worktree setup help line sits under its own field.
- Review 50: eight findings on the rewind, copies, port offset and touched list.
- The worktree copy ignore line is written once and only after a copy, Codex input no longer counts cached tokens twice, the Direct API and OpenCode probes get a model and Plan, a shell-editing lane is flagged as maybe editing, and the review scope reads the brief from the base ref.
- Worktree copies write the shared exclude line only after the copy works, once, and not when the main checkout already ignores the path; Codex input counts were high by the cached amount before (`inputTokens` is now `input_tokens` alone); the Direct API probe uses a lane or endpoint model and says `Set a Direct API model first.` without one; the OpenCode probe has a title and the Plan config; a lane with shell calls the parser cannot place carries `touchedPartial` and the overlap card says it may be editing by shell; the review scope reads TASKS.md from the lanes folder or the base ref, never the worktree's copy (P495).
- The rewind takes the lane's run lock, lane runs record commits since their checkpoint, the recovery ref is never replaced and names keep lane keys apart, late notices cannot turn a done rewind into a failure, and the port offset is a stable hash of the lane key.
- The rewind takes the lane's run lock, refuses commits from before the last run (a lane run now records `checkpoint.head..HEAD`), answers 200 once the reset is done, never replaces a recovery ref, and MACHINEROOM_PORT_OFFSET comes from a hash of the lane key (P494).
- Ten findings: the rewind lock, recorded commits and late errors, worktree copy excludes, the Codex cache share, the Direct API and OpenCode probes, unknown touched lists, the brief source and the port offset.
- Reviews previews and, on the owner's confirm with the head read, moves a lane back to its last run's checkpoint only when it is clean, idle, on the same branch and every dropped commit is that run's, after writing a recovery ref.
- Reviews offers Rewind last run: `GET` and `POST /api/control/reviews/LANE/rewind` move a lane back to its last run's checkpoint only when the lane is idle, clean and on the run's branch and every dropped commit is the run's, after writing a recovery ref.
- Owner-listed files are copied into a new worktree only, checked against links and never overwritten or committed, and each run gets MACHINEROOM_PORT_OFFSET.
- Each running entry carries the paths its live log has written, cached per log, and the confirm card says Now editing in LANE beside the declared-file warning.
- A compaction puts a block of running lanes, unmerged review branches and sub scopes, read from the room with a 5 second limit, above the model's summary, and the next session gets it fresh.
- Claude, OpenCode and Codex usage report cache reads and writes where they exist, unknown stays null, runs and lane costs keep them, and Meters shows the cache share of the reporting runs.
- Settings can copy exact opt-in files into new worktrees, exclude them from commits and give each lane a port offset.
- A test setup defaults every child_process call to windowsHide and passes it to node children through NODE_OPTIONS, four scripts hide their windows, and an audit test fails on any call in server, scripts or bin without it.
- Checks hide child process windows on Windows, including processes started by tests.
- Usage summaries and lane run records keep cache read and write counts when reported, laneCosts sums them per lane, and Meters shows the cache share over reporting runs only (P489).
- A compaction puts the room's own running lanes, review branches and sub scopes above the summary, read from the room and not the model, and the next session adds a fresh `Room state now:` block when it differs (P490). The reader may be async with a 5 second limit, the sub scopes come from the ladder and the review branches from git (P490).
- Running entries in GET /api/control/runs carry touched paths from live logs, and Dispatch confirms warn with Now editing in LANE: FILES without blocking starts (P488).
- LaneConversation shows Edit from this plan on a finished exit-0 Plan run, and a confirm card with the editable plan text and a non-Plan mode starts one run only when the owner presses Start.
- POST /api/harnesses/KEY/probe runs one hidden, time-limited prompt in an empty folder and answers reached, failed or unknown, and Settings asks before it runs.
- The run summary finds five or more consecutive failed identical calls from an exact call key the parsers keep for the summary only, the record keeps tool and count, and Needs you shows it.
- Harnesses in Settings gain Test connection, which sends one short prompt through the harness and shows reached, failed or unknown (P487).
- Each lane review carries fileGroups, largeDiff above 400 lines and outsideBrief from the brief's Files list, null when unknown, and Reviews shows one line for them.
- A lane review groups its files by risk, lists files outside the newest run's brief Files list (or says Scope unknown) and flags a diff over 400 lines (P486).
- Run summaries record repeated identical failing calls and show them in Needs you.
- P485: LaneConversation shows Edit from this plan for a finished exit-0 Plan run, opening a confirm card with the report text, a non-Plan mode select, Start and Cancel.
- The test checks that recent holds its project, not that it is first, since test files in one process share the runs folder.
- Every stopLane test with fake pids gets an alive stub from its own process list, so a Linux runner's real pids cannot change the result.
- A progress notice resets the timer only as a notification with a numeric progress for this call, and the HTTP stream is read as whole events with LF or CRLF.
- Auto refuses any location with a .. component before resolving, and the docs say a saved ACP choice lane starts in Auto.
- Each split pair on a Plan-capable lane starts in Plan when the project setting is on, and a lane without Plan shows the warning.
- P480: Split project runs honour `Start new runs in Plan` by sending `mode: 'plan'` for Plan-capable lanes, keeping the usual mode with no `mode` override for lanes without Plan, and showing `This lane has no Plan mode.` once per such lane on the confirm card.
- ACP Auto refuses location paths with a `..` component before resolving paths.
- A saved ACP lane with mode `choice` now starts in Auto, and `cli.mode: "bypass"` keeps the old behaviour.
- P478: MCP progress counts only a notification with no id and a numeric progress, and an HTTP stream is read as whole events with LF or CRLF separators.
- Five findings: malformed and CRLF MCP progress, a link plus .. escape in ACP Auto, split tasks that skip Plan by default, and the ACP choice default.
- The page sends to lane:KEY as owner with a per-message interrupt choice, and LaneConversation shows Send, Send and interrupt and each message's status.
- P475: The owner page can send to a running lane with per-message interrupt override, and LaneConversation shows Send, Send and interrupt and live message status.
- acp-run takes --mode; Plan allows reads, Auto also allows edits inside the project, Bypass approves all, and refusals are logged.
- Project settings keep planByDefault, and Dispatch starts a Plan-capable lane's run in Plan when it is on, with a Start new runs in Plan checkbox.
- An MCP tool call sends a progress token; matching progress resets the 15 second idle limit, and a ten minute ceiling ends it.
- P473: An MCP tool call sends a progress token, and a progress notice with it resets the 15 second inactivity limit, up to a 10 minute ceiling.
- P474: Project settings save `planByDefault` (false by default), Dispatch shows a `Start new runs in Plan` checkbox saved on change, and `Mode for this run` starts in Plan for Plan-capable lanes while lanes without Plan keep their usual mode and show `This lane has no Plan mode.` on the confirm card.
- P476: ACP lanes offer Plan, Auto and Bypass, enforce request kinds and project paths in the runner, and describe each mode in the Inspector; saved lanes without a mode keep Bypass.
- When the process list cannot be read, Stop sector reports its lanes as still running, and a review's runs and totals include retries and earlier repair runs on the task branch.
- The interrupt test's repository sets its own user.name and user.email, so CI runners with no global identity pass it.
- Replies are marked interrupted only after the continuation starts, and a Stop sector or Stop everything cancels interrupts in progress inside its target.
- P468: A failed interrupt keeps its replies queued for the next one, and Stop sector cancels an interrupt that is still waiting to restart its lane.
- When a native model call ends with a final answer while a reply is held, the agent delivers the reply and makes one more call.
- The interrupt test gives its temporary repository a local Git identity so lane commits work without a global identity.
- An interrupted backup restarts with its own saved model and mode in the interrupted run's worktree and branch, and the three-interrupt limit holds across a failover.
- P469: A native final answer no longer drops a reply read at the same time; the agent delivers it and makes one more model call.
- P470: `stopSectorLanes` reports unchecked lanes in `stillRunning` when the process list cannot be read, and review `linkedRuns` includes retries and earlier plain repair runs on the same lane and task branch.
- A removed lane with unknown cost keeps its row and Meters shows ? and (partial), and the MCP tool list cache key hashes the whole server config.
- P471: A removed lane with unknown costs keeps its row and marks spend partial, and the MCP list cache key hashes the whole server configuration, environment values included, and the Meters panel shows ? and (partial) for unknown costs.
- Continuations use saved worktree metadata when the bridge records an interrupted run against the project root.
- Interrupted backups continue with their saved settings and recorded worktree, and the interrupt limit carries across failover.
- Backup continuation dry runs show the recorded backup branch; three regressions cover settings, partial work and the interrupt limit.
- Review 47 (GPT-6.1 Sol) lists ten findings in the interrupts, failover, stop-tree, review totals, removed-lane costs and the MCP cache.
- GET /api/orchestrator/messages/status answers a lane message's status to its sender or the page, and 404 to anyone else.
- Dispatch shows Needs you for lanes whose newest run failed, could not start or stopped on five repeated failures, and native loop stops exit 4 with a stop reason.
- A lane message sender and the page can read its retained status without exposing it to other senders.
- A checkpoint counts untracked files apart, writes a recovery ref only when a tracked file changed, and the Inspector row says what was not kept.
- Each lane inbox entry gets an id and a queued, fetched or interrupted status, and a lane message answers its id.
- P461: Each lane inbox message carries a stable id and a status of queued, fetched or interrupted, and both lane message replies answer that id.
- P465: Native repeated-failure loop stops exit 4 with `stopReason: 'repeated failure'`, `GET /api/control/runs` adds `attention`, and Dispatch shows `Needs you` with up to five items above recent runs.
- A compaction lists only the turn logs written since the previous one, the ten newest, then how many earlier.
- The stop confirm adds Stop with its lanes, or Stop everything for Main, and reports the lanes the server stopped and any still running.
- A Reviews row shows the head its checks ran on, the agent's own words under their own heading, and the linked runs with totals that say what they do not know.
- Settings keep a worktree setup command that runs once in each new lane worktree, with its time and exit code in the run log.
- P462b: A checkpoint records untrackedCount, skips stash create when only untracked files exist, and Inspector shows tracked and untracked counts without a doubled label.
- A run record keeps the worktree's head, branch and changed files at start, with a stash-create recovery commit for dirty work, and Inspector shows it.
- P462: Each lane run records its worktree checkpoint, and a dirty start also keeps a recovery commit made with git stash create.
- P463: A Reviews row shows the checked head and its result apart from what the agent said, plus its linked runs and an honest total.
- P464: The orchestrator Stop confirm adds `Stop everything` on Main and `Stop with its lanes` on a sub tab via `stopTree`, showing the stopped lane count and any `stillRunning` lanes.
- Dispatch offers a First task card in Plan for a project with no runs, and Connect and the README say records stay on this computer.
- P458: Dispatch shows a First task card in Plan mode for a project with no runs when a ready lane offers Plan, and Connect and the README note that records stay local while agents send code to their model providers.
- Run records gain finishedAt, and the outcome table and --outcomes show repair runs and review wait, with ? for unknown.
- P460: Every new run record carries `finishedAt`, the ISO time the run ended, and older records stay unknown.
- P460: The outcome table counts extra plain runs before a merge as `repairRuns` and the median wait from the last run to the merge commit as `reviewWaitMinutes`.
- P460: `run-lane --outcomes` prints repair runs and review wait, with `?` when a time is unknown.
- The compaction message and the kept summary name the turn logs and the retention limits.
- P459: Settings keep one worktree setup command, run once in a new lane worktree and written to the run log.
- Dispatch's confirm card names lanes that declared the same files, says when overlap is unknown, and can warn above a set lane count.
- A continuation's own record carries continues and interruptedBy; no earlier line of runs.jsonl is changed.
- POST /api/orchestrator/stop-tree stops an orchestrator's sector, or the whole tree, refusing new work there until it answers.
- P450: Add `POST /api/orchestrator/stop-tree` to stop a sector or the whole tree in one call while gating dispatches into the stopping sector and checking the process tree for `stillRunning`.
- The Inspector shows each lane's Sandbox line from its harness and effective mode, and an ACP run says its requests are approved automatically.
- Meters labels a lane total with its unreported runs, shows failed or stopped spend, and shows when a quota window was seen and resets.
- A lane review keeps the checks run on its head apart from the agent's report and lists every run of the task by its failover and continuation links.
- An interrupt never rewrites runs.jsonl; the continuation record carries continues and interruptedBy.
- With Replies set to interrupt, a reply stops a working CLI lane run and continues it on the same branch, worktree, ticket and inbox, at most three times.
- P456: Dispatch warns when another running lane declares the same files, says when the overlap is unknown, and can warn above a set lane count.
- Ready says it means the program was found, and doctor warns when the project has no AGENTS.md, CLAUDE.md or GEMINI.md.
- P457b: A compaction names only the turn logs written since the previous compaction, at most the ten newest, then "and N earlier" when there are more.
- P457: A compaction names the chat file, the turn logs in the runs folder and the limits, and the saved summary starts with those log names.
- Each MCP server's tool list is kept 60 seconds per runs folder and config, failures are not kept, and parallel lists share one request.
- The native agent adds a warning after a tool call fails the same way three times and ends the run on the fifth.
- A page opens one /events stream and the control client takes its notices from it, so six tabs fit before the browser's connection limit.
- The native agent warns on the third identical failing call and ends the run on the fifth; a success or a different call resets the count.
- P455: MCP tool lists are cached for 60 seconds per runs folder and server config, two calls at once share one request, and a failure is not cached.
- P453: Ready says it means only that the program was found, in Settings and in doctor.
- P453: doctor warns when the project has no AGENTS.md, CLAUDE.md or GEMINI.md, and names the one it found.
- A reply to a working CLI lane stops and continues it on the same branch and worktree when Settings choose interrupt, up to three times per run.
- P451: A lane review shows its evidence for the checked head apart from the agent's claims, and lists every run of the task with an honest total.
- P452: A lane cost row counts the runs with no cost and the spend of runs that failed or were stopped.
- P452: The costs answer keeps those counts and the quota for the page, so the cost board now shows the quota rows it used to leave out.
- P452: Meters labels a lane total with its unreported runs, shows failed or stopped spend and the quota's seen and reset times.
- P449: Show each agent's effective Sandbox line in the Inspector via `sandboxSummary(harness, mode)` and log ACP's automatic permission approval at run start.
- The native agent keeps a reply its inbox watch read as the model call ended, and gives it to the next call.
- A sub's harness change also changes its program, and a ladder save that gives a sub's model and effort keeps them over the saved chat file.
- A sub's harness route change updates its live program override, and a ladder recreation keeps given model and effort values over the saved chat file.
- The native agent keeps a reply read as its model call ends and hands it to the next call.
- P448: A page opens one `/events` stream, and the control client takes its notices from the live bridge's stream, so six tabs fit before the browser's connection limit stalls the room.
- Add sub and the sub editor in Agents offer a Mode select, saved with the sub and kept across ladder saves.
- Sol reviews the research plan against the surveys and the code, narrows each item's first step and reorders the plan.
- A lane ticket can take over only its own lane's backup, once, and a lane's own run gets its messages first.
- Settings choose whether a reply to a working lane waits for its next turn or interrupts it; the native agent aborts its model call for a new reply.
- Every OpenCode lane run that is not Bypass denies writes outside the project (external_directory deny), and the mode lines say where writes may go.
- P440: An OpenCode lane that is not Bypass denies writes outside the project, and more mode lines say where writes go.
- P439b: A lane ticket can take over only its own lane's fallback, only once, and a lane's own run gets its messages first.
- Argon drafts PLAN-RESEARCH.md, one ranked plan of 15 items from the three harness surveys.
- A failover backup sends as its own lane and keeps the primary's inbox and send count.
- A sub's task or queue start passes its allowed lanes to the runner, and a failover to a backup outside them is refused before it touches the backup.
- A failover that refuses to carry Bypass gives the backup its harness default mode, so Claude, AGY and native backups do not get their skip-permissions flags.
- Draft the merged research plan in docs/agents/PLAN-RESEARCH.md from the Claude, Sol and Argon harness surveys (P443).
- A sub orchestrator's lane:KEY message to a lane outside its sector is refused with 403.
- A reply to a working lane waits for its next turn or interrupts the native agent's model call, as Settings say.
- Argon's survey of coding agent harnesses and what their users want (P442c).
- P445: A sub token's prefixed lane message is refused outside its sector before it reaches the lane.
- P444: A failover that drops Bypass gives the backup its harness default mode, so a Claude, AGY or native backup runs in Auto instead of its skip-permissions flags.
- P446: A sub's failover stays in its sector: the runner receives the sub's allowed lanes and refuses a backup outside them before it takes the backup's lock or branch.
- Review 46 (GPT-6.1 Sol) finds five gaps in the sector gates, the failover mode and the sub settings saves.
- P439: A failover backup messages as lane:BACKUP, keeps the primary's replies in its inbox, takes a reply sent to either lane name, and shares the primary's four sends.
- Add sub and the sub editor in Agents offer a Mode select from modesFor and save and keep the sub's mode across later ladder saves.
- A sub's harness, model or effort change is saved to the ladder and its config, so a later ladder save keeps it and does not close the sub's running turn.
- A Bypass run that fails over never passes Bypass to a backup lane not saved as Bypass; the backup runs at its own mode or its harness default.
- Sub harness, model and effort changes update the saved ladder and keep unchanged working turns alive.
- The ladder end-to-end tests allow 120 seconds, more than their own waits add up to.
- A sub orchestrator's token can start, stop or merge only the lanes in its own sector and stop only itself; its lane messages show it as the sender.
- P435: Both ladder end-to-end tests allow 120 seconds, more than their waits add up to.
- An orchestrator's ladder save refuses to move an existing sub to another harness, as it refuses a new one.
- The turn-end scope check lists both paths of a renamed file, so a move out of a restricted sub's scope is warned about.
- Sub tokens can start, stop and merge only lanes in their sector, and can stop only their own orchestrator.
- P430b: A failover never passes Bypass to a backup lane that is not saved as Bypass, so the backup runs at its own saved mode or its harness default.
- A lane proposal is refused for a harness turned off in Settings, and a program path saved there counts as available.
- Argon lists eight free hierarchy gaps to fix next (PLAN-NEXT-ARGON-2.md).
- Every server git call drops GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and GIT_COMMON_DIR through one helper, gitEnv.
- Server git calls ignore inherited repository variables so they use the selected project.
- P434: Lane proposals read the saved harness settings, so a harness turned off in Settings is refused and a program path saved there counts.
- The turn-end scope check lists both sides of a rename, so a moved file is checked at its old and new path.
- P433: An orchestrator's ladder save refuses to move an existing sub to another harness, so only the page can make that change.
- Review 45 (GPT-6.1 Sol) finds git calls that keep a parent's repository variables.
- Two slow tests wait for their own timeout instead of a fixed ten seconds, and git calls in mainCheckoutOf and the lane source tests ignore a parent GIT_DIR.
- Only Main itself takes Main's live harness and model in the inspector and dock, so a lane or sub named like an orchestrator keeps its own.
- FREE-HIERARCHY.md says the orchestrator above a restricted sub is told only when its lane changed files outside the scope; a failed read refuses with no message.
- P426: FREE-HIERARCHY.md says the parent is told once per branch head only for files outside the sub's scope, so a refused merge on an unread file list sends no message and Merge anyway still allows it.
- A lane or sub named like an orchestrator keeps its own harness and model in the inspector and dock, and only Main takes Main's live harness and model.
- Review 44 (Sol) of P415 to P422: two P2 findings, Main's harness shown for a lane or sub named like an orchestrator, and a doc promising a message a failed read never sends.
- P423: Test helpers and mainCheckoutOf run git without a parent's GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE or GIT_COMMON_DIR, so X15 reads the test's own repository inside a merge.
- P423: The git notice and file tree waits follow the test's own timeout, and the slow tests allow 60 seconds, so a busy machine no longer cuts them at 10 seconds.
- A restricted sub's merge refused because its changed files could not be read now offers Merge anyway in Reviews, with no file list.
- The sub restore test keeps the old harness's saved conversation on disk until the restore, so it fails if P413's guards are undone.
- A harness's model list command comes only from an indented subcommand line of its help, so Codex's --model option no longer runs codex model, and no list command is no error.
- The inbox cut in boundMessages is 32 lines instead of 44, with the same rule and every test unchanged.
- ROOM.md, LIVE.md and FREE-HIERARCHY.md describe the lane Mode select, sub Scope and Restricted, Merge anyway, Separate worktree, Codex Edits and Bypass, and same-harness agents.
- Codex's Edits mode line says it can run commands inside its workspace sandbox, since Codex has no edits-only mode.
- The sub scope box and the chat's Separate worktree box take their look from CSS classes instead of inline styles.
- Review 43 (Sol): all six review 42 findings are fixed; two P2 findings remain, a failed scope read with no Merge anyway and a sub restore test that cannot fail.
- P421: A failed changed-file read carries outside true and no files, so Reviews offers Merge anyway and lists no files.
- The inspector shows the orchestrator's live harness and model, and Harness default for an empty model, instead of the lane config's.
- P419: The inspector shows the orchestrator's live harness and model, and Harness default when the live model is empty.
- P416: The sub Scope box and the chat's Separate worktree box use classes instead of inline styles.
- P417: Codex Edits says it can run commands inside its workspace sandbox, since Codex has no edits-only mode.
- P415: ROOM.md, FREE-HIERARCHY.md and LIVE.md describe lane modes, sub scope and restricted merges, Separate worktree, Codex Edits and Bypass, same-harness agent additions and ladder model checks.
- P418: The inbox cut in boundMessages is shorter and still keeps the heading, the newest reply's sender, [start cut] and a whole word.
- A sub made with a harness keeps it when an old saved conversation of that id names another harness, and drops that conversation's sessions and mode.
- Switching an orchestrator to another harness keeps its saved mode unless that is Bypass or only implied, so a switch never turns on Codex Bypass.
- A restricted sub's merge is refused when the bridge cannot read its changed files, and a moved file names both paths.
- A failover backup with a fixed saved mode runs in that mode, and Orchestrator's choice is refused for a harness with no modes.
- P412: Failover keeps a backup lane's fixed mode, and choice requires a harness with modes on lane saves and run-lane.
- P410: The scope gate reads changed files with --no-renames, so a moved file names both its old and new path.
- P410: A restricted sub's lane merge answers 409 when the bridge cannot read its changed files, unless allowOutside is allowed.
- A harness switch keeps the owner's saved mode when the new harness offers it and it is not Bypass, so a switch to Codex never turns on Bypass on its own.
- P413: A new sub keeps the harness and model it was added with and drops a saved session, mode and model from another harness.
- Review 42 (Sol) of P395 to P408: four P1 and two P2 findings in the scope gate, Codex Bypass, failover modes, sub restore and choice.
- Lane mode pickers and lane saves leave out Ask, which a headless lane run cannot use.
- The control client sends a lane chat's Separate worktree choice to the bridge, so the box takes effect.
- An orchestrator may propose a lane or add a sub only on its own harness, with any model that harness lists; the owner may make any agent.
- A restricted sub's lane that changed files outside its scope is not merged until the owner or the orchestrator above the sub allows it, and that orchestrator is told once.
- P408: The real control client sends a lane message's Separate worktree choice to the bridge.
- P407: Lane mode pickers leave out Ask, and saving a lane with Ask answers 400.
- A chat message sent to a lane and a split run carry a Separate worktree choice, and no run uses a worktree outside a git checkout.
- Codex lanes and orchestrators offer Edits and Bypass: Edits writes in Codex's workspace sandbox like Auto, and Bypass runs with no sandbox or approvals.
- Add child, the lane editor and Dispatch pick a lane's mode, and a lane set to Orchestrator's choice lets the agent above choose the mode for each run.
- The sub orchestrator form and editor set a Scope (one glob a line) and Restricted, saved through the ladder.
- P404: An orchestrator may propose or add a new agent only on its own harness; the owner may still make any agent.
- The ladder route refuses a new or changed sub whose model its harness does not list, or a Direct API sub with no model; saved, unchanged subs are not checked.
- The sub orchestrator form and editor in Agents let you set Scope and Restricted, saving trimmed globs or `**` when empty and showing the saved values on reopen.
- Agents and Dispatch offer lane modes, including an orchestrator choice for each run.
- P401: Codex offers Edits in its workspace sandbox and Bypass with --dangerously-bypass-approvals-and-sandbox, and Plan and Auto keep their flags.
- P406: A lane task sent from the chat and a split run carry a Separate worktree choice, and a worktree is never used outside a git checkout.
- P402: A restricted sub's lane merge answers 409 with the files outside its scope and waits for the owner or the orchestrator above the sub, which is told once per branch head, and Reviews offers Merge anyway.
- The scale probe retries a .git rename up to 10 times when Windows still holds the folder, so the scale-live test no longer fails on a lock.
- The replay scrubber's max and value stay finite before a recording loads, so the NaN attribute warnings are gone.
- A cut inbox reply keeps its sender's name even when the name has spaces.
- A model picker shows the saved model's name while its list loads, fails or lacks that model, instead of Harness default.
- LIMITS.md names the browser's six connections to a host and the two event streams a live room page holds.
- P399: LIMITS.md names the browser's six connections to a host, the two event streams a live room page holds and how to avoid the stall.
- P396: The model picker shows a saved model's name when its list holds no row for it, including while the list loads.
- P397: A cut inbox reply keeps a sender name with spaces.
- P400: The replay scrubber's max and value are always finite, and a non-finite duration or position counts as 0.
- P398: The scale probe retries the .git folder rename on EPERM, EBUSY or EACCES up to 10 times, 100 milliseconds apart.
- The ladder route refuses a new or changed sub whose model its harness does not list, and a Direct API sub with no model.
- When the newest inbox reply must be cut, it keeps its sender, starts on a whole word and says [start cut].
- An orchestrator saved at Harness default keeps it after a restart, and a new sub at Harness default no longer takes a lane's model.
- The orchestrator and lane editors' model pickers show and offer Harness default for every harness but Direct API.
- P394: The orchestrator and custom lane editor pickers offer Harness default for every harness but Direct API.
- Harness default survives an orchestrator restart and stays empty for a new sub.
- P393: A cut inbox reply keeps its sender, marks [start cut] and begins at a word boundary within the bound (R41-3).
- Review 41 (Sol) of P386 and P388 to P390: three P2 findings, a restart that loses Harness default, a sub given a lane model, and an inbox tail cut mid-word.
- Switching the orchestrator to another harness at Harness default saves with no model instead of answering 400; Direct API still needs a model.
- The runner's leftover recheck refuses for any process in the second list that names the lane's worktree, so a leftover that hands off to a worker still blocks the lane.
- When one inbox batch is over the native agent's context bound, its oldest replies go first and the newest reply stays, or its ending if it alone is too long.
- P390: The orchestrator takes a harness at Harness default and saves an empty model for every harness but Direct API, which still needs a known model.
- Choosing a harness in Add child, a sub or the orchestrator editor keeps Harness default, and a CLI harness with no model list still saves at Harness default.
- P389: An oversized inbox batch keeps its newest reply and trims the oldest replies first (R40-2).
- P388: The leftover recheck refuses any process in the second list that names the lane's worktree or folder and names its pid and program (R40-1).
- Review 40 (Sol) of P382, P384 and P385: two P2 findings, a replacement leftover and an oversized inbox batch.
- P386: The child, sub and orchestrator harness pickers keep Harness default, Direct API keeps its first model, and the orchestrator setup saves an empty model as Harness default.
- P386: The add child and sub forms accept an empty model for a CLI harness with no models or a failed model list; Direct API and a chosen model still need a known one.
- P385: The chat's model picker is disabled while a save waits, and the native agent drops its oldest inbox batches first when it trims to its context limit (R39-2, R39-3).
- P384: Lane creation and update accept an empty model for a CLI harness, Direct API and endpoints still need one, and Claude, OpenCode and Hermes leave the model flag out when it is empty (R39-1).
- P382: The runner lists processes again after 500 ms and refuses a lane only for a leftover with the same pid and command line, and names its program.
- P384: CLI lanes can save and run with the harness default model; Direct API and endpoints still require a known model.
- P385: The chat model picker stays disabled while a model save waits and re-enables only on the tab that started it (R39-2).
- P385: The native agent drops the oldest lane inbox messages when bounding context so the initial task and newest inbox batch stay within MR_AGENT_CONTEXT_CHARS (R39-3).
- P383: Review 39 by GPT-6.1 Sol of P376 to P381b: one P1 (Harness default cannot create a code agent) and two P2, for P384 and P385.
- P381b: A failover backup keeps the primary's lane ticket, bridge address and message paragraph, so it messages under the primary's name and reads its inbox.
- P382: The runner rechecks worktree leftovers after 500 milliseconds and refuses only a process with the same pid and command line, naming its masked program.
- P380: The native agent reads its lane inbox before each model call after the first and adds unseen replies as one user message; the ticket is never printed.
- P381b: A failover backup keeps the primary lane's ticket and message prompt, sharing its inbox and send limit.
- P378: The add-agent, sub and team forms start with no model and offer Harness default first; Direct API still needs a model; family rows name models from the harness list.
- P380: The native agent reads unseen lane inbox replies from the bridge once before each model call after the first without printing or logging the ticket.
- P375: Gemini 4 Argon ranks the next eight briefs toward the free hierarchy in PLAN-NEXT-ARGON.md; two need no design call, six wait for the owner.
- P379: A finished label write updates only the same open draft, and a not-ready reason shows outside the program details, Direct API included (R38-1, R38-4).
- P377: The chat's ModelPicker reads Model: NAME inline and opens upward, closing returns focus to its trigger, and a model or effort reply after a tab switch changes nothing (R38-2, R38-3).
- P376: An OpenCode lane run in plan or edits gets the permission config the orchestrator writes for OpenCode turns, merged with any MCP servers, so the refusal is gone.
- P377: The chat model picker sits inline and opens upward, late model and effort saves stay with their agent, and closing a model picker restores focus.
- P379: A finished label write reaches only the agent and the submitted label still open (R38-1).
- P379: A Not ready Direct API row shows its reason outside the program details (R38-4).
- P374: Review 38 by GPT-6.1 Sol of P370 to P373 lists four P2 findings, for P377 and P379.
- P376: OpenCode lane runs in plan or edits mode get the permission config (merged with enabled MCP servers) as OPENCODE_CONFIG with mode 0o600 and removed on finish.
- P378: The add-agent, sub and team forms start at Harness default with Harness default first in non-Direct model lists, and family tree rows name models from the harness model list.
- P370: Settings lists Harnesses, Direct API, Keys and Lanes first, and a Ready harness folds its version, path and Program field under Program details.
- P371: A sub's Agents checklist shows each agent's current parent in place of its id, and Save label saves a valid changed label at once.
- P373: The Build a team Model field is the shared ModelPicker, with search, Current, pins and refresh; what the team saves does not change.
- P372: The chat's model control is the shared ModelPicker, and picking a different model or effort applies it at once; picking the current one closes the list.
- P372: The chat uses the shared model picker and applies model and effort changes when picked.
- P373: Build a team uses the shared ModelPicker with search, sort, pins and refresh while saving the same team plan.
- P371: A sub's Agents checklist names each agent's current team, and Save label saves a valid changed label in one click.
- P370: Settings lists Harnesses, Direct API, Keys and Lanes first, then the other sections as before.
- P370: A Ready harness row folds its version, program path and Program field under Program details, while a Not ready row keeps them open.
- P368: The main orchestrator and subs start the saved harness program unless a lane names its own, the sub harness list sees saved programs, and an effort-only ladder save changes the idle sub's effort.
- P367: The harness version line is masked for keys and the home folder before it reaches Settings or the doctor, and the Program field starts empty with Save off until a path is typed.
- P369: A harness settings write or check sends a notice the family tree and team form reload on, and a lane run or failover onto a turned-off harness starts nothing.
- P369: Harness settings changes refresh the family forms, and failover refuses a backup on a turned-off harness before taking its lock.
- P367: The Program field starts empty with the masked saved path as text beside it, and Save stays off until a path is typed.
- P367: The harness version line has its home folder and keys masked before it is cut to 80 characters, so Settings and the doctor show the masked value.
- P368: Chat and each sub start the program saved for their harness, and a lane's own custom program still wins.
- P368: The orchestrator's harness list checks availability with the runs folder, so a harness ready only through a saved program is listed.
- P368: A ladder save that changes only a sub's effort applies it to the idle sub through its effort setter, and is refused while that sub works.
- P363: Opening an orchestrator's tab sets To to it, the start card names the mode in place of full permissions, and no Effort control shows for a harness without levels.
- P359: No written-in opus or OpenCode default: an unset model starts the harness with no --model and reads Harness default, and a saved opus, sonnet or haiku reads as its full Claude id.
- P364: A new sub keeps its chosen effort, a lanes.json lane shows its setup as text, a failed Direct API read shows its error and Retry, the team shortage says what to do, and no Effort select shows without levels.
- P362: CODE, ROOM, LIVE, COMMANDS, FREE-HIERARCHY, HARNESSES and DOCUMENTS match the code for lane messages, modes, outside paths and the harness settings.
- P363: The chat sends to the orchestrator whose tab it opens, names the current mode and its rule in the start card for the main and a sub, and leaves out the Effort control when the harness lists no effort levels.
- P360: Pickers, family rows, the Model button and the Inspector show a model's name only; a repeated name adds its first id segment; an empty model reads Harness default.
- A Direct API with nothing saved still shows the key sentence and Open Settings, while a failed model read shows its error and Retry (P364).
- An orchestrator on a harness with no effort levels shows no Effort select, and its saved effort is left alone (P364).
- Build a team now says how many agents it needs outside existing teams and offers the two useful steps (P364).
- When a Direct API model read fails, the form shows that error and Retry instead of the missing-key sentence (P364).
- A lane from lanes.json shows its harness, model, effort and backup lane as plain text and points at the file, and keeps its Label and Remove action (P364).
- A sub orchestrator made with an effort keeps that effort in the ladder, and an empty effort stays unset (P364).
- P357: The add-agent, sub, team and orchestrator pickers offer only ready, enabled harnesses; a node keeps its own harness marked (not ready); an empty picker points to Settings.
- P365: The custom endpoint form offers model refresh only for a saved endpoint, and a failed lanes read no longer says the list is empty.
- The custom endpoint form offers model refresh only for a saved endpoint and explains how to refresh a new one (P365).
- A failed lanes read no longer says the list is empty (P365).
- P358: The runner starts a harness's saved program, refuses a harness turned off in Settings, and the doctor prints one line per harness.
- The runner starts the program saved for a lane's harness when the lane's bin is missing or the harness default, and refuses a lane on a harness turned off in Settings before it makes a folder, lock or worktree (P358).
- The doctor prints one line per harness: ready with its version, not ready with its reason, or turned off in Settings (P358).
- The add-agent pills, the sub form, Build a team and an orchestrator's harness select offer only a harness the bridge names ready and not turned off, keep a node's own harness marked `(not ready)`, and say `No harness is ready. Add one in Settings, under Harnesses.` when there is nothing to offer (P357).
- The room names a model without its provider path in the chat menu, the Model button, the family rows, the child form and the Inspector, a repeated name adds the first segment of its id, and an empty model reads `Harness default`; the model picker of the family forms and Direct API does the same, drops the `Provider: ` prefix of an endpoint model name and keeps the full id in each row's title (P360).
- Brought CODE.md, DOCUMENTS.md, FREE-HIERARCHY.md, HARNESSES.md, ROOM.md, LIVE.md and COMMANDS.md in line with the bridge, runner and UI code up to P356 (P362).
- No model is filled in that the owner did not choose: a fresh orchestrator or sub starts with an empty model, the harness runs with no `--model` flag, and a lane or ladder saved with an alias reads and saves the full model id (P359).
- The bridge runs each harness with --version once in 10 minutes and lists it as ready or not with a reason, keeps a saved program and an on or off choice per harness, and refuses a new lane or sub on a harness turned off (P355, P355b).
- Settings has a Harnesses section above Direct API: each harness shows Ready, Not ready with its reason, or Off, with its version and program, an Offer in forms switch and a Program field, and Check again checks them all (P356).
- A ladder save keeps the effort it names on a sub and its first turn takes it, an effort the harness lacks is refused, and the chat's Effort menu offers the levels the bridge lists for that harness (P353).
- Settings now has a Harnesses section before Direct API to check readiness, save or clear programs, and toggle Offer in forms (P356).
- The bridge checks each harness with `--version`, keeps the answer for 10 minutes, masks the home folder in the program path, and keeps saved programs and turned-off harnesses in `harnesses.json`, so Settings can add a program and the forms offer only a ready harness (P355, P355b).
- The model list finds a harness at its default program, through the Codex app, or through a lane made in the family tree, so the forms no longer say the program was not found (P352).
- The add-agent form accepts its default effort and saves the lane with no effort, so the harness uses its own default (P354).
- The add-agent form accepts the effort it offers as `default` and saves the lane with no effort (P354).
- The model list finds OpenCode and Codex the way the runner does, at the descriptor's default program, the Codex app program or a lane made in the family tree, so a room with no lane for that harness still lists its models (P352).
- The chat's Effort menu lists the levels the bridge names for the orchestrator's harness, so a Codex orchestrator offers low, medium, high and xhigh (P353).
- A ladder save keeps the effort it names on a sub orchestrator, the sub's first turn takes it, and an effort the sub's harness does not take is refused at the save (P353).
- A conversation preview in the sidebar reads the lanes, so a lane's message shows the lane's name there too (P351, R36-7).
- A saved message from a lane survives a bridge restart, in the conversation, a saved session and the waiting list, and a harness change clears an effort the new harness does not take (P350, R36-5 and R36-6).
- A failover backup gets neither the failed lane's ticket nor the message paragraph, and runs in the failed run's mode or not at all (P349, R36-2 and R36-3).
- The bridge and the lane log mask a run's ticket, and the key masker knows the X-MachineRoom-Lane header and MACHINEROOM_LANE_TICKET (P348, R36-1).
- The Inspector's `Outside the project` list now reaches the screen: both players' snapshots carry an agent's outside paths, and a new one redraws the Inspector (found by eye after P346).
- The bridge masks a run's own ticket in its runner output, the tail and a failed start's note, split chunks included (P348).
- `maskKeys` masks the value after `X-MachineRoom-Lane:` and `MACHINEROOM_LANE_TICKET=`, and the lane log drops the bare ticket too (P348).
- A failover run keeps the failed run's mode and gives the backup neither the failed lane's ticket nor its message paragraph (P349).
- An orchestrator restores a saved message from a known lane in the current conversation, an archived session and the waiting list, and a harness change drops an effort the new harness does not take (P350).
- The sidebar's conversation preview reads the lane list, so a lane message shows its lane's name and an unknown lane shows its key (P351).
- A read, write or edit of an absolute path outside the project and its lane worktrees is marked on the activity, kept per agent and listed in the agent's Inspector under Outside the project, with the home folder masked (P339, P346).
- Lane modes are tested per harness and written in COMMANDS.md, and a harness with no modes refuses one with a plain sentence (P344).
- A run start request may name a mode: the bridge checks it with the runner's own check and passes --mode to the runner (P343).
- A lane's prompt says how to read its replies and message another lane, and a sub's instructions say how to answer a lane while it runs (P342).
- An orchestrator or a running lane may message a running lane, and the lane reads its inbox with its ticket, so a lane gets replies while it works (P341).
- A turn on Codex, the native harness or another harness with a command descriptor passes the orchestrator's effort, and each harness takes its own effort levels, so a Codex sub on high or xhigh runs that way (P345).
- Codex and native orchestrator turns pass their saved effort to the harness, and Codex accepts xhigh (P345).
- `fileTouch` and each harness parser mark absolute outside-project file touches through `toolStart` with `maskProfilePaths` in `src/model/paths.js` and no second reader in `src/model/pipeline.js`, state keeps per-agent counts and the last 20 distinct paths newest first, and the agent Inspector lists them under Outside the project (P339, P346).
- The owner's test tree (a Codex sub over two AGY lanes, a native sub over three OpenCode lanes) is proven in tests/owner-tree.test.js, and FREE-HIERARCHY.md says what the free hierarchy does today and how to build the tree in the room (P340).
- A lane run takes a permission mode with --mode or the lane's cli.mode: Claude lanes get plan, edits, auto or bypass, Codex and AGY lanes pass theirs, and a mode the harness lacks is refused before anything starts (P338).
- A lane run takes messages from an orchestrator, a sub or another lane, and reads them mid-run with its ticket, oldest first, the newest 20 kept (P341).
- A lane run from the room may name a permission mode, and the bridge checks it against the lane's harness, adds --mode, refuses ask and other modes with 400 (P343).
- A lane run the bridge started may message the orchestrator that started it, or any orchestrator, with its run's ticket: at most 4 per run, shown in the Team view (P335).
- A lane is told to read its replies mid-run and how to message another running lane, and a sub is told how to answer one (P342).
- A lane run the bridge started gets its ticket and the bridge address, and its prompt says how to message its coordinator (P336).
- A lane's message shows the lane's name in the chat and in a conversation preview, or its key when the lane is unknown (P337).
- The runner hands a lane its ticket and the bridge address, and its prompt says how to message the coordinator without printing the ticket (P336).
- A lane run the bridge started may message its coordinator mid-run with its run's ticket, at most 4 times, and receives nothing back (P335).
- Added the owner's test tree end-to-end test in `tests/owner-tree.test.js` and the `docs/agents/FREE-HIERARCHY.md` runbook (P340).
- Any orchestrator may message any other with its token, capped at 6 messages per 10 minutes per sender, shown in the Team view; a sub's added instructions get the real bridge address (P333).
- The sub form offers every harness the room can start, the room draws each sub with its own harness, and a ladder naming an unavailable harness is refused (P331).
- A brief run masks keys and profile paths in its commit text before the record is written, and a refused backup keeps the failed run's head (P328).
- A ladder end to end test runs main, a Codex sub, its lanes and the sub's report to main, and refuses a lane outside the sector (P334).
- A Codex orchestrator offers Plan (read-only sandbox) and Auto (workspace-write), with no Bypass, so it keeps its sandbox (P332).
- The room lists GPT-6.1 Terra for the codex harness, so a lane or orchestrator can pick it (P329).
- A stop keeps the lane lock when a non-empty process list misses a run pid that is still alive (P330).
- A stop keeps the lock when a non-empty process list misses a live run holder, and says so (P330).
- The harness model list names GPT-6.1 Terra for Codex with Sol's tier, so the room accepts the lane's model (P329).
- Codex orchestrators offer Plan with a read-only sandbox and Auto with a workspace-write sandbox (P332).
- Add the non-Claude ladder test covering a main orchestrator, a codex sub turn, lane wake, sub:ID reply and 403 sector refusal (P334).
- A brief run masks a key or a profile path in each lane commit subject before it is saved (P328).
- A refused backup keeps the failed run's captured head, so a backup commit cannot replace it (P328).
- Any harness the room can start can lead a sub orchestrator in the sub forms, ladder save checks and agent roster, refusing unavailable harnesses with 400 (P331).
- Any orchestrator may message any other orchestrator with its token, up to 6 times in 10 minutes, and the Team view records each message (P333).
- Review 35 confirms every review 34 fix has a test that fails with it undone, and finds four more: R35-1 to R35-4 (P324).
- The queue dispatch test waits on the bridge's run end notice instead of a ten second poll (P323).
- After a failover a queue expects the task's start branch with -on-BACKUP and fails a task that ends on another branch (P321).
- When the play worktree stays, Reviews names the commit play is on, not the old main (P320).
- OPENCODE-RETIREMENT.md maps every fleet, doc and product dependency on OpenCode and gives a nine-step order that retires it from the fleet and keeps product support (P325).
- LADDER-READINESS.md finds the ladder a no-go on Lowbeam until sub turns leave the main checkout and sector branches reach Reviews, and lists the bugs that need no feature yes (P327).
- A stop counts a leftover only when it killed it; a gone or reused pid prints its own line (P322).
- P322: a stop counts only the leftovers it killed, so a gone pid prints `leftover: PID had already ended` and a reused pid prints `stale: PID was not this run` with `stopped` at 0.
- P320: the play worktree's `dirty` and `not detached` answers carry `playHead`, play's own head, and the Reviews play line names it instead of the destination's old head.
- P320: ROOM.md and LIVE.md say the play line names the play worktree's own head and falls back to the sentence with no SHA.
- P321: after a failover a queue expects the backup's branch `BEFORE-on-BACKUP` and fails the task when the backup ends elsewhere.
- The queue dispatch test waits on the bridge's run end notice instead of polling the runs route for ten seconds, and five runs in a row passed 51 of 51 (P323).
- The docs match review 34: lane commits during a task, the check limits, refused backups, two new limits, the Lowbeam trial ran, and the codex lane on GPT-6.1 Terra high (P319).
- A refused backup keeps the failed run's branch and commits, a queue signs each task with the lane and model that did it, and a lane that leaves the queue branch fails its task (P314).
- Commit subjects on a run record are masked for keys and profile paths when saved and again in the runs response (P316).
- The play move keeps ignored local files, and the Codex app lookup skips linked folders, linked programs and paths outside its bin folder (P318).
- A stop takes leftover processes only from the list it took before the lock check, matched by pid and start time, so a newer run in the same worktree is left alone (P313).
- A bare carriage return ends a check line, so it counts toward the four commands (P317).
- A refused backup reads as one that could not start in --list and the Inspector (P315).
- P315: `--list` prints ` | backup BACKUP could not start (KIND)` and the Inspector prints `Backup BACKUP could not start: KIND` for a refused backup, and a started move reads as before.
- P317: a bare carriage return ends a check line in the saved setting, `--test` and the mock, so a quoted argument cannot hide a second command.
- P313: a stop takes its leftover targets only from the process list read before its lock check, so a newer run's harness stays alive, and says so in one line when that list is missing.
- P313: a stop matches each leftover by pid and creation time, so a reused pid is not killed, and the stop test covers a newer run that takes the lock inside the leftover list.
- P318: codexAppProgram skips symbolic links and junctions for the bin folder, hash folders and codex.exe, and skips programs resolving outside OpenAI\Codex\bin.
- P318: the play worktree move runs checkout with `--no-overwrite-ignore` so an ignored local file stays intact and answers failed on collision.
- P316: `projectRunGit` masks a key or a profile path in each commit subject before a run record stores it.
- P316: GET /api/control/runs masks the commits of every record it returns, including records written before the change.
- P314: a failed-over project run whose backup is refused or throws after making its branch keeps the branch and commits captured before the backup started, and its deferred writer keeps them.
- P314: a queue picks the commit author for each task from the run that succeeded for it, so a task that failed over is signed with the backup lane's harness and model.
- P314: after each task a queue checks the worktree is still on the queue branch and fails the task and stops when the lane left it.
- P319: the codex lane runs gpt-6.1-terra at high effort, with a hint that the owner chose GPT-6.1 Terra at high effort on 2026-11-13.
- P319: ARCHITECTURE.md adds reviews 32 to 34 to the closed list, with P285 to P288, P302 to P305 and P313 to P319 as their fixes.
- P319: TRIAL-LOWBEAM.md says the trial ran, the six October worktrees were removed with their branches kept, the first task merged as f3255a3 (0.12.56), and Reviews moves the play worktree itself since P309.
- P319: LIMITS.md records the accepted R34-4 rollout race and says a Windows check line starts only a real program or npm or npx, so a pnpm or yarn shim fails to start.
- P319: LIVE.md and CONTROL-CLIENT.md say a check holds up to 4 non-empty commands and 500 characters in all, a refused backup's note says it could not start, and the first read of the records posts no note for old failovers.
- P319: COMMANDS.md, ROOM.md and the Dispatch check hint say a lane may commit during its task and only the queue's own commit waits for every check to pass.
- Review 34 lists nine findings in the batch since review 33 and seventeen doc sentences the code contradicts (P312).
- The doctor and every orchestrator find the Codex app's codex.exe when codex is not on PATH, as lanes already did (P311).
- P311: `codexProgramFor` answers the Codex app's newest program for a bare `codex` bin when codex is not on PATH, and run-lane uses it.
- P311: the doctor prints an ok line for a Codex lane that starts from the app's program.
- P311: a Codex orchestrator or sub orchestrator starts the app's program when codex is not on PATH.
- P311: COMMANDS.md and LIVE.md say the doctor and the orchestrators find the Codex app's program.
- Test helpers that read a child's output resolve on close, not exit, so stdout is complete on Linux (P310).
- P310: the test helpers that collect a child's stdout and stderr resolve on `close`, so they read the whole output on Ubuntu CI.
- P309: after a Reviews merge, a clean detached .worktrees/play moves to the merged commit with hooks still off, and Reviews says whether it moved.
- P309: a successful Reviews merge moves a clean detached `.worktrees/play` worktree to the merged commit with hooks off and answers play moved, dirty, not detached or failed.
- P309: Reviews shows what happened to the play worktree under the merged line.
- P309: LIVE.md and ROOM.md say what a Reviews merge does to the play worktree.
- P307: the Dispatch check box is a text area of two to four rows, one command per line, and the confirm card names each command in order.
- P307: the Dispatch check box is a text area of two to four rows, one command per line, with a hint that says so.
- P307: projectCheckLine names multiple check lines in order as Check: A, then B. and keeps today's wording for one line or none.
- P306: a saved check holds up to 4 commands, one per line; the bridge sends one --test per line, and the runner runs them in order, stops at the first failure and names each command passed or failed.
- P308: a queue task where the lane committed keeps those commits and records the newest sha, and the queue's own commit ends with a Co-Authored-By trailer for the lane's harness and model.
- The history audit allows any `noreply@` or `no-reply@` address, which co-author trailers use, beside the Anthropic and GitHub ones.
- P308: a queue keeps the commits its lane made when the tree is clean and signs its own queue commits with the harness `Co-Authored-By` trailer.
- P306: a saved check holds up to 4 commands, one per line, and the settings field and the mock refuse a fifth.
- P306: --test may repeat in both parsers, and the bridge sends one --test per line of a saved check.
- P306: the runner runs a check's commands in order, stops at the first that fails, and names each one passed or failed in its log and summary.
- P306: COMMANDS.md and LIVE.md say a check holds up to four commands, one per line, run in order, and the bridge sends one --test per line.
- P306: CONTROL-CLIENT.md says checkCommand reaches run-lane as one --test per line and the mock takes up to four commands.
- P304: the failed record is written once when the backup throws, a refused backup records refused: true, and the room note says the backup could not start.
- P304: a deferred project run writes its failed record once when the backup throws, and its queue writes no generic record.
- P304: a refused backup records `refused: true` and its room note says the backup could not start, so only a started backup reads as a move.
- P300: a project run that fails over reads its branch and commits before the backup starts and keeps them on its failed record.
- P302: a lane lock names its run's log, and the lanes source takes the lock's start time only for that log, so a Stop on an old log names no live run.
- P305: readCodexQuota opens the rollout without following a link where the platform allows, and answers null when the opened file is not the one it checked.
- P301: the poll test runs a bridge with a watcher and a poll timer at once, through a test-only pollBesideWatcher option, so it fails when the poll guard is taken out.
- P303: a stop reads the lane lock again before its worktree leftover search and skips it when a newer run holds the lock.
- P299: the full suite on main at 8652616e passed on the first try: 287 files, 5294 passed, 4 skipped, in 226 seconds.
- P303: a stop reads the lane lock again before it searches the worktree for leftovers, so a newer run that took the lock keeps its processes and its lock.
- P305: readCodexQuota checks fstatSync against pre-open lstatSync dev and ino with bigint, opens with O_NOFOLLOW where supported, and closes the descriptor and returns null on a mismatch or symbolic link.
- P302: a lane lock also names the log of its run, and the runner writes it beside the start time.
- P302: the lanes source takes a run's start time from the lock only when the lock names that log, so an old log found after a newer run keeps now and a Stop from the room cannot name the newer run.
- P302: LIVE.md says the lane lock's start time applies only to the log it names.
- P298: review 33 reads P285 to P297 and lists five findings; R33-1 to R33-3 block the push.
- P301: the folder tree poll test runs a working watcher and a poll timer at once, so dropping `pollTimer` from `folderTreeReuseAllowed` makes it fail.
- P294: a project run refuses to reuse .worktrees/LANE when it is on a named branch with commits not in the project, naming the branch and the count; a detached worktree keeps its check.
- P300: a failed-over project run writes the branch and commits the failed run had on its failed record, taken before the backup starts, and the backup starts from that branch.- P294: a project run refuses to reuse .worktrees/LANE when it is on a named branch with commits not in the project, naming the branch and the count; a detached worktree keeps its check.
- P297: ROOM.md, LIVE.md and COMMANDS.md say what the lane conversation, the cost board, failover, quota and the tree reuse do now, and the audit table records each row's status.
- P262: the family tree editor sets a lane's backup lane, Dispatch can choose a model for one project run and names the backup lane, and a failover adds one room note and shows on both lanes.
- P295: eleven tests assert literal text or the real call instead of the imported constant, and the git watcher test proves a failed rewatch reads again; row 2 needs a product change.
- P294: a reused worktree on a named branch with commits not in the project's HEAD refuses with `The LANE worktree is on BRANCH with N commits not in the project yet. Merge or remove it first.`, and a detached worktree keeps its check.
- P293: with Own worktree the confirm card names .worktrees/LANE inside the project and the branch the project has checked out, and drops beside the project and never on main.
- P290: the candidate build test retries on a fresh port when another process takes it, the subfolder session test waits up to 15 seconds, and the stop test keeps its grandchild alive until the stop lists it.
- P288: a conversation line that parses as JSON is masked whatever its type, so a string, number or array line shows no profile name.
- P286: a queue task whose backup is refused keeps its failed record and the queue ends without throwing; a Codex rollout outside the sessions folder or a link gives no quota; a quota read error answers null.
- P296: TRIAL-LOWBEAM.md plans Lowbeam's move to MachineRoom lanes and Reviews, with the six old worktrees, the guide rules to replace, three first tasks and the room's limits, each checked against the code.
- P285: a lane lock names its run start, and a stop with --started-at refuses a different run; the bridge passes the confirmed start time, and the lanes source takes it from the lock.
- P297: ROOM.md, LIVE.md and COMMANDS.md carry the corrected sentences from AUDIT-2026-11-DOCS-3.md rows 1 to 14 and 18, and the audit table has a Status column.
- P282: AUDIT-2026-11-DOCS-3.md lists 14 doc sentences this week's code contradicts, with corrections; every new route, flag and record field is named.
- P293: DispatchPanel confirm cards name .worktrees/LANE inside the project and the checked-out branch from gitState(), dropping beside the project and never on main.
- P295: 11 of 12 weak tests in AUDIT-2026-11-TESTS-2.md now assert real checks and fail when undone; the polling-with-watcher row is blocked without a server change.
- P283: AUDIT-2026-11-TESTS-2.md lists 12 tests since 12c25524 that pass with their change undone, nine proved in a scratch copy.
- P291: AUDIT-2026-11-TRIAL-PLAN.md finds six of eight plan claims true and lists nine steps the room cannot do today on another project.
- P292: README.md names the lane conversation view with Stop, a lane's backup lane and the moved marks in run-lane --list.
- P292: README.md adds lane conversations from Agents or Inspector with Stop, backup lanes via fallback and run-lane --list failover marks.
- P286: a Codex quota read error answers null and the run record is still written.
- P286: a Codex rollout outside the sessions folder or a symbolic link gives no quota.
- P286: a queue keeps the failed record when its backup is refused, and reports the failed task without an exception.
- P288: every parsed JSON line in a lane conversation is masked before it is serialized, so a string, number or array line shows no profile name.
- P290: the stop test keeps its fake grandchild alive for 30 seconds and waits until it is alive and listed under the harness before the stop.
- P290: the subfolder session test ticks the reader until the session appears, with a 15 second bound.
- P290: the candidate build test asks for a new free port and retries when another process takes the port before the check.
- P289: CODE.md gains a line for each file under src, server, scripts, bin and tests that it did not name.
- P280: TRIAL-ULOLTRIS.md gives the command, the check command, worktree mode, three candidate tasks from ulolTris's own next steps and what would count as a room failure.
- P279: a secret-named field is masked only when it holds a string, so token counts show and keys stay hidden.
- P285: a lane lock carries the run's start time, and `--stop LANE --started-at ISO` refuses with `The LANE lane is running a different run now, so nothing was stopped.` and exit 1 when the lock names another run or no start time.
- P285: the bridge passes the confirmed start time when it starts a run and when it stops one, so a stop ends only the run it names.
- P278: RUN-2026-11-14-SUITE.md at d54e3a38: 5263 tests passed, one load flake in run-lane-stop that passes alone.
- P284: run-lane --list adds 'moved to LANE (KIND)' to a run that failed over and 'taken over from LANE' to the backup's run.
- P289: CODE.md adds one line for each of the 314 unnamed files across src, server, scripts and tests, with zero lines removed.
- P287: a late conversation answer for another run is ignored, and choosing a run clears the view, so Stop never shows for a run that is not selected.
- P281: ARCHITECTURE.md's Open work names reviews 29 to 31, the docs and test audits, failover, Codex quota and the conversation view; DOCUMENTS.md lists 31 files it had missed.
- P287: the lane conversation clears on a run change and ignores answers and errors for another lane or run.
- P277: AUDIT-2026-11-REVIEW-32.md confirms the review 31 fixes and lists six findings; R32-1, R32-2, R32-3 and R32-6 block a push.
- P281: ARCHITECTURE.md's Open work now names reviews 29 to 31 and their fixes, the docs and test audits, lane failover, Codex quota readings and the per-lane conversation view.
- P281: DOCUMENTS.md now lists all 31 newer audits, reviews and run reports in docs/agents.
- P284: the run list marks a run that moved with `| moved to LANE (KIND)` and a run that took over another lane with `| taken over from LANE`.
- P279: a conversation masks only a text value in a key, token, secret, password or authorization field, so a count such as `input_tokens` keeps its number.
- P262: a lane's editor offers a Backup lane select of the other active lanes, saved as fallback, and refuses the lane itself, the orchestrator or an unknown lane.
- P262: Dispatch offers a model for one project run, sends it as --model, and names the model and the backup lane on the confirm card.
- P262: a failover record adds one room note to the lane's head, and the Inspector shows Moved to or Taken over from with the kind.
- P273: a backup lane passes the brief worktree check, a retry keeps the backup prompt, a project failover returns the backup's record and branch, and a spawn error counts as a failed start.
- P272: a raw JSON line in a lane conversation is parsed and masked field by field, so escaped home paths and named secrets never reach the route.
- P250: a lane's tree row and its Inspector open its conversation in the lower half, with a run picker, folded tool calls, live reads and Stop; the route reads live runs too.
- P275: folder-shaped tree reuse also waits for clean git metadata and every expected git metadata watcher, so an index or exclude change is read again.
- P267: scale-live, scale-probe, screenshots, hand-run, history-audit, agy-prompt and run-recording answer --help and -h with their usage and exit 0 before any work; COMMANDS.md names them and the empty cases.
- P274: a second empty reply after the nudge ends the native run with exit 1 and 'The agent stopped without a final answer.'
- P271: a codex run's record carries the rate-limit windows from Codex's rollout file, found by thread id; lane costs answer the newest live reading so routing can skip codex.
- P274: a native run fails when a second empty reply follows its nudge, instead of reporting an earlier message as a final answer.
- P275: a folder-shaped /api/tree stops reusing the last tree while git metadata is dirty or a git metadata watcher is missing, so it reads again.
- P272: a JSON line kept as a raw conversation entry is masked as data, so an escaped profile path and a key, token or secret field show no value.
- P273: a backup lane whose worktree is the main checkout or another lane's is refused with the problem, and the run stays failed.
- P273: a project task or queue that fails over returns the backup's record, start head and branch, so its check and bookkeeping use the backup's run.
- P273: a harness program that cannot start counts as a failed start, so the run moves to its backup lane and its record says why.
- P273: a readiness retry keeps the backup prompt builder, so a failover after the retry gives the backup its own worktree and branch.
- P268: the git write test's request bound matches the client's write limit, and the bridge and tree waits under 10 seconds are raised to 10.
- P269: AUDIT-2026-11-REVIEW-31.md lists seven findings in P249, P254, P260 and P263; R31-1 to R31-5 block a push.
- P270: doctor with both a folder and --root prints only its refusal sentence and exits 1, without the usage block.
- P270: the doctor's double-folder refusal prints only its one sentence and exits 1, with no usage block.
- P268: the git write tests allow 30 seconds for a read and 140 seconds for a switch or a new branch, and the bridge and tree waits allow 10 seconds, so heavy load no longer aborts them.
- P271: Codex's descriptor reads the primary and secondary quota windows from a rollout `token_count` line.
- P271: a codex run record carries the newest rollout reading from the last 64 KB as `quota: { windows, at }`.
- P271: lane costs answer the newest codex quota reading and leave out a window past its reset, so chooseRoute skips codex above `quotaSkipPercent`.
- P267: scale-live, scale-probe, screenshots, hand-run, history-audit, agy-prompt and run-recording answer --help and -h with one usage line, and COMMANDS.md records their help forms and three missing empty or refusal cases.
- P250: a lane's family tree row and its Inspector open a conversation view in the chat's place, with the run picker, folded prompt and tool calls, live reads and Stop.
- P250: the conversation route reads a live run from the lanes source when it has no record, answers its log entries with running: true, and stops that run through the same route.
- P260: a lane may name fallback; a brief run or project task that fails on a quota, rate limit, overload or failed start runs once on the backup lane on a -on-LANE branch.
- P265: the chat's lane start passes the project's saved check command, and each AgentDock gets the full orchestrator list, so sub and sector rows show.
- P264: ROOM.md, LIVE.md and COMMANDS.md take the 15 corrected sentences from the docs audit; rows 1 and 6 wait for P265.
- P258: RUN-2026-11-13-COMMANDS.md runs each command's help form; seven lack --help and four doc lines miss an empty or refusal case.
- P266: storage, dispatch and doctor tests assert the partial archive, the queue's --test parse, both notice sentences and the literal %TEMP% mask.
- P263: an empty reply gets one nudge before it ends the run, a provider error exits 1, and the result is the agent's last message.
- P249: GET /api/control/runs/conversation turns a lane run's log into prompt, agent, tool and result entries, masked, from the runs folder only.
- P265: the agent dock receives the full orchestrator list, so a sub shows its lanes, scope and restriction and a lane shows its sector.
- P265: a lane task sent from chat passes the project's saved check command to the runner as --test.
- P254: a folder-shaped /api/tree answers from the last tree while the watcher is armed, the last full read was clean and no read is due.
- P263: the native agent nudges an empty or reasoning-only reply once, reports a provider error in an answer as a failure, and uses the last message as its result text.
- P266: The four weak tests in storage, project-dispatch and machine-doctor now fail when their behaviour is undone, proved in `%TEMP%` scratch copies.
- P264: ROOM.md, LIVE.md and COMMANDS.md correct 15 audited claims against the code, and AUDIT-2026-11-DOCS-2.md records each row's status.
- P255: AUDIT-2026-11-TESTS.md lists four tests that pass with their change undone, each proved in a scratch copy.
- P252: AUDIT-2026-11-DOCS-2.md lists 17 doc sentences the code contradicts, with corrections; no route, flag or panel is unnamed.
- P260: each harness descriptor answers `quota`, `rate-limit`, `overloaded` or `''` from the error lines it prints, and the runner refuses a fallback that is unknown, retired, the lane itself or the orchestrator.
- P260: a brief run or a single project task that fails, hits a quota or rate limit, or fails to start moves once to its lane's `fallback` on a `-on-` branch, and both records carry `failover` and `failoverFrom`; a busy backup lane leaves the run failed.
- P259: README.md describes what each command prints, the up flags, the default sources, the runs folder and how to stop the room.
- P253: the session timer, orchestrator room turn, tree retry and storage refresh tests wait for their condition instead of a fixed sleep.
- P251: the waiting card counts working agents and names the session readers on a Watching line, and the Inspector says waiting for you when the transport does, through one shared rule.
- P259: README.md fixes all 10 fresh-clone gaps, covering command output, the expected build warning, up flags, default sources, Ctrl+C stop, MACHINEROOM_RUNS, npm link, session agents and PowerShell syntax.
- P257: a fresh clone installs, builds, passes the doctor and serves the room; README.md has 10 gaps to fix.
- P251: the inspector's main orchestrator reads WAITING FOR YOU when the transport says waiting for you, while lanes and subs keep their state words.
- P251: the waiting card counts only the orchestrators and lanes as ready and names the session readers on their own line.
- P253: the tree retry, sessions timer, storage archive refresh and four orchestrator room turn tests wait for their condition with a ten second bound instead of sleeping a fixed time.
- P254: a folder-shaped tree answer reuses the last tree while the watcher is armed, the last full read was clean and no read is due; the plain answer keeps the one-second rule.
- P249: `src/model/conversation.js` turns a Claude, OpenCode, Codex or AGY log into prompt, agent, tool and result entries, masks keys and home paths, keeps the last 2,000 entries and cuts each text to 4,000 characters.
- P249: `GET /api/control/runs/conversation` answers a run's conversation from its record and log, refuses a log outside the runs folder with 400 and an unknown run with 404, and reads only the last 8 MB with `cut: true`.
- P249: `runConversation({ lane, startedAt })` reads that route on the control client and the mock, with contract tests.
- P248: the full suite passes at a01af28f, 5,189 passed and 4 skipped in 281 files.
- P247: the check command keeps escaped quotes and refuses an unclosed one, and the bridge refuses shell syntax when the command is saved or a run starts.
- P246: the archive checks the new file's real path lies in the archive folder before removing the source, and otherwise removes the copy and skips the file.
- P247: the bridge refuses shell syntax and an unclosed quote when the check command is saved or a Dispatch start uses it, with the runner's sentence.
- P247: the check command keeps an escaped double quote and a doubled backslash, and refuses an unclosed quote.
- P243: a queue record's remaining tasks and the recovery message mask profile and home paths with a browser-safe masker.
- P246: storage archive checks each destination realpath stays inside the real runs archive folder before removing the source, removing the destination and skipping the file when it changed.
- P245: review 30 confirms five review 29 fixes, two partly, and finds an archive parent race and a quote-splitting gap.
- P240: the archive refuses a junction or link at the archive or month folder, never overwrites a destination, and moves only the previewed files that are still eligible.
- P243: a queue record's remaining tasks and the recovery message mask profile and home paths as well as keys.
- P241: the check command is split into a program and arguments and run with shell false (npm through its own script on Windows), shell syntax is refused, a single task accepts --test and runs the check, and a crashed queue task records queueStatus.
- P242: readActor refuses a runs start or stop with no Origin and no registry, closing the no-lanes bypass (review 29 finding 3).
- P244: a failed or partial full tree read retries after 5 seconds, doubling to 60, until a clean read; the folder answer follows the same one-second reuse rule.
- The transport's side groups keep their own width, so at 1280 pixels the state word shrinks instead of the spend overlapping it (seen at 1280 by 800 after P232).
- P235: one to four top folders sit on a wider ring turned clear of the orchestrator, and git labels that would overlap merge into one naming the count.
- P228: the tree answer carries rootPath, and a live room places an absolute path only when it lies under it, case-insensitive on Windows; replays keep the name rule.

- P244: a failed full tree read reads again after 5 seconds, doubling to at most 60, until a full read with no unreadable folders, and the folder-shaped tree answer follows the plain one's age rule.
- `readActor` in `server/runs.js` refuses no-Origin requests without an orchestrator registry with 403 and `NO_TOKEN_PROBLEM` on run start and stop (P242).
- P241: the check command splits into a program and its arguments, starts without a shell, uses Node and npm's own JavaScript entry point for npm and npx on Windows, and refuses shell syntax before a run.
- P241: `--test` works on a single project task with or without `--worktree`, and the check runs after the task.
- P241: a queue task whose harness fails or is stopped records `queueStatus: failed` or `stopped` with `queueRemaining`.
- P240: keep storage archive and month folders inside the real runs folder without overwriting existing files, and move only previewed `files` while reporting skipped entries.
- P239: review 29 lists six push blockers and two smaller findings in P216 to P230.
- P237: a change to .git/index or info/exclude, or a worktree's own, reads the tree through the existing reader; other .git writes stay ignored.
- P238: Claude and OpenCode session run ids carry a token made per reader, so a restarted reader never merges two runs in a replay (D4).
- P236: storage usage stats files with at most 64 lstat calls in flight and measures worktrees side by side, 3.4 s to 0.6 s on 51,000 files.
- P233: every path the doctor prints goes through printedRunsFolder; the checks still use the real paths.
- P234: Dispatch says why it has no project form, and a replay inside a live room points to Live instead of Connect.
- P234: Dispatch says why it cannot show the project form, naming `--lanes` or a missing code lane.
- P234: a replay with a live bridge says to switch to Live and shows no Connect button.
- P233: the doctor masks every path it prints, including the project folder, the runs folder, the built viewer, the lane file and each lane program, with `%TEMP%`, `%LOCALAPPDATA%`, `%APPDATA%`, `%USERPROFILE%` or `~`.
- P236: storage usage reads folder entries with at most 64 lstat calls in flight across the whole scan and measures worktree folders side by side.
- P238: a session reader's run id carries a token made when the reader is created, so a replay of two reader lifetimes keeps both runs' tool calls.
- P237: changes to .git/index or .git/info/exclude (including a worktree's git folder) trigger a full tree read through the existing reader while other .git writes stay ignored.
- P228: the bridge's tree answer carries the project's full root path, and a live absolute touch is inside only under that path, so another folder named like the project is never drawn on its card.
- P235: a project of one to four folders starts its card ring off the camera axis, turns each child card off its parent's line, and backs the overview off until no card is drawn more than twice another's size.
- P235: git labels whose screen positions would overlap merge into one label, `main +4`, with every branch name in its title and every branch counted.

- P230: an unreadable root is an error and an unreadable folder keeps its last files with a problem line; a failed git read keeps the git tree, and a plain tree checks for git every 60 seconds. The .git/index watch is still open.
- P232: the transport state word shrinks clear of the spend, panel Refresh buttons match Team, and Days to keep stays on one line.
- P229: session discovery reads the root slug's folder and its subfolder slugs, and the cwd check still drops sibling projects.
- P226: Dispatch keeps each project's task, lane and check command for the page's life, with Discard draft.
- P232: the transport's state word ends in an ellipsis with its full text in its title, and keeps 8 pixels from the spend.
- P232: Meters, Reviews and Tasks put Refresh at the Team button's size and type from one `.panel-toolbar > button` rule.
- P232: the Settings Storage `Days to keep` label stays on one line beside its number box.
- P231: chromePath names an unreadable Playwright folder, masked, with its error code.
- The screenshot helper says when it could not read the Playwright folder, names the folder masked with the error code, and keeps the no Chromium sentence only when the folder was read (P231).
- Dispatch keeps a task, lane and check command draft for each project for the life of the page, clears it after a successful start, and offers Discard draft with one confirm (P226).
- Claude sessions started in a subfolder of the room's project are shown, and a sibling project whose slug only shares the root's prefix stays hidden (P229).
- Dispatch has a Check command field saved per project; a project run or queue passes it to run-lane as --test, and the confirm card names the check it will use.
- Dispatch's running rows and the Inspector offer Stop with a confirm card; the bridge stops a matching run with --stop and tells the lane's sub orchestrator, else Main, as a note its next turn reads first.
- Settings has a Storage section with sizes by kind, a preview of finished run logs and old recordings older than N days, and Archive, which moves exactly those into runs/archive/YYYY-MM and deletes nothing.
- Repository has a branch filter and shows at most 200 rows, the current branch first, with Showing N of M branches.
- A database that appears after the OpenCode reader starts is read from the start time, so the first conversation on a new install becomes frames; an existing database still skips its old history.
- A failed status, branch or log read carries its own sentence, counts stay null, and Repository and the inspector show the sentence instead of a clean state.
- Queue task records carry queueSize, and the record where a queue stopped carries queueRemaining, masked; Ask for recovery now lists those tasks.
- Dispatch keeps a project check command, shows it on the confirm card, and passes it to the runner as --test.
- The hands-on check was blocked: Codex's sandbox cannot read the Playwright browser folder, and the screenshot helper reports access denied as a missing browser.
- A reported 0 reads as $0.00, a lane with no runs reads 0, and not reported appears only when runs gave no number (N16, the owner's word).
- Repository filters its branch list by a case-insensitive text search, shows at most 200 rows with the current branch first and a `Showing N of M branches.` line, and the switch and create cards keep the branch picked (P225).
- Reviews offers Ask to prepare on a refused fast forward or a branch ahead of a destination that moved on, and sends Main the lane, branch, full head and destination after a confirm.
- An OpenCode database that first appears after the bridge starts is read from the startup time, so the first conversation is shown (P222).
- A health answer with ok true and source problems shows a red chip, A source looks stopped, with one sentence per problem, and the room stays connected.
- Every queue task's record carries `queueSize`, and the record where a queue stops carries `queueRemaining`, the masked text of each later task cut to 200 characters (P223).
- A stopped or failed queue row offers Ask for recovery, which sends Main the branch, the failed task and what the record holds, asking it to inspect before continuing.
- A source that stops, such as a failed tree read or a stopped OpenCode session reader, shows its sentence in the health chip while the bridge stays connected (P220).
- A conversation's menu has Export (E), which saves its title, project, summary and saved messages as one Markdown file.
- The fourth readiness pass lists eight live-room problems on another project, among them outside files matched by folder name and failed git reads shown as clean.
- A failed git status read leaves the change count unknown and shows its sentence in the Repository section and Source control, and a failed branch or log read shows its own sentence (P221).
- A conversation's `...` menu exports its saved title, project, start time, summary and messages as a Markdown file, and E runs it while the menu is open (P218).
- Dispatch offers Ask for recovery on a stopped or failed queue row, and Confirm sends the failed task, the tasks that did not run and the record's missing parts to Main (P216).
- Reviews offers Ask to prepare on a refused fast forward or a branch with its own commits whose destination moved on (reviews now carry `behind`), and sends the lane, branch, full head and destination to Main after a confirm (P215).
- Costs show what each lane reported: no runs or a reported 0 reads as $0.00 and 0 tokens, and not reported appears only when its runs gave no number (P214).
- Storage in Settings shows counts and byte sizes by kind, lists clean merged worktrees with their cleanup command, previews archive candidates older than 1 to 365 days and moves confirmed files into month folders under `<runs>/archive` (P217).
- POST /api/control/runs/stop stops a running lane by matching start time through the runner, tells the lane's sector orchestrator or Main with a saved room note carried on its next turn, and Dispatch running rows and the Inspector add Stop with a confirm card (P219).
- Lane Update and Delete read the request body before the saved configuration, so a lane created meanwhile and its key count are kept.
- The Removed lanes row sums each removed lane's rounded cents, so deleting lanes never moves the total.
- Removed lanes adds each removed lane's rounded cents for the month and today, so deleting lanes no longer changes the total (P212).
- An update or delete reads the saved lane configuration after its request body, so a lane created while that body is held open is kept and its key is not reused (P211).
- Review 28 finds overlapping lane writes can lose a new lane and reuse its key, and removed lanes round their spend differently.
- The full suite passes at 31f73519: 5026 passed, 4 skipped, no failure.
- Add MCP server sends create, and the bridge and the mock refuse a saved name with one sentence and change nothing; on and off still updates.
- The runs list answers only the room's own project, and a finished row keeps a project run's task and a failed run's note and queue or test status.
- Replace key saves to the clicked endpoint's own key slot and names it on the card, and a row it cannot serve shows the button disabled with the reason.
- The agent configuration keeps the highest lane number handed out per harness, seeded from its entries and the run records, so a new lane never takes a deleted lane's key and its records.
- Runs of lanes no longer in the roster, deleted or retired, count in the totals and show as one Removed lanes row.
- Add MCP server sends create: true through the control client, the bridge (409) and the mock refuse an existing server name with one sentence naming it, and toggling on or off still updates (P208).
- Auto routes every queued task and previews the highest tier's lane, Confirm sends that lane, and a lane taken meanwhile asks for a fresh preview instead of starting another.
- Dispatch scopes GET /api/control/runs to the room's project and shows each project run's first task line, failure note, queue status and test status on finished rows.
- The late-session meta test moves the runs folder time forward, as P165 did for the test above it, so Windows CI rereads the meta.
- The runs folder is listed only when its change time moves or once a minute, and a finished log quiet for an hour leaves the ten-second check until it grows.
- Retry under a reply sends to the conversation on screen, whatever To says now, so a sub's retry never goes to Main.
- Retry under a reply sends the prompt to the conversation that owns that reply, so a changed To selection no longer redirects it and a sub's retry never goes to Main (P200).
- Auto previews every task in the queue and Confirm starts the lane its card names, so a taken lane shows a refusal and needs a fresh preview (P201).
- Spent this month and today keep a deleted lane's spend, shown as one Removed lanes row after the other lanes (P203).
- Lane key allocation keeps the highest number handed out for each harness in agents.json, starts an older file from its entries and kept run records, and never reuses a deleted lane key (P202).
- Replace key saves the key to the endpoint row it was clicked on and names that endpoint on the card, and a row with no provider preset shows the button disabled with its reason (P204).
- The third readiness pass lists seven panel problems, among them Retry and Auto acting on a target other than the one shown, and two features for the owner.
- The queue branch and its log names carry milliseconds, so a second queue run started in the same second no longer stops on an existing branch.
- runs.jsonl deltas are read in 4 MB chunks, and every caller gets the same frozen records instead of a copy on each read.
- Review 27 finds nothing open in the P194 merge: a dropped client is destroyed and a late joiner keeps its history.
- The shared `runs.jsonl` cache reads unread deltas in 4 MB chunks and carries cut lines across chunks instead of allocating one buffer for the whole unread file, and hands every caller the same frozen records instead of a copy of the whole history on each read (P195).
- A queue branch name carries milliseconds, so two queue runs of one lane started in the same second no longer collide and the second records its lane's exit code (P199).
- The lane source lists the runs folder only when its change time moves or after 60 seconds, and drops finished startup logs unchanged for an hour from its 10 second checks while picking them up on the next list if they grow (P196).
- A client dropped for its backlog is destroyed so its queued output is let go, and the writes made while a client connects are not held against the cap (P194).
- A bridge stream client dropped for its backlog is destroyed, so its queued output is freed (P194).
- A client may hold the backlog it connected with plus 8 MB, so a late joiner that reads all twelve kept one-MiB frames is not cut (P194).
- Review 26 confirms review 25's six findings fixed and finds two in the stream cap, briefed as P194 (P193).
- The full suite passed on the review 25 fixes: 275 files, 4989 tests passed, 4 skipped (P192).
- Review checks keep the newest passed or failed result for a head across untested runs, and a failed queue task with uncommitted edits records no head, so a good earlier commit stays mergeable (P188).
- A reconnect resets when any frame between its cursor and the newest is missing, and a reset replays the kept history once in order, so a running agent is not left queued (P191).
- A forgotten Claude session keeps its run number, so an append after it was forgotten reaches the room as a new run (P190).
- A lane log that cannot be written and a run record that cannot be saved each print one sentence, the runner exits non-zero for a lost record, and the chat says when its run record was not saved (P184).
- A reconnect resets when any frame between its cursor and the latest one is missing, and a reset replays the kept history once in sequence order (P191).
- The session recorder clears each dropped slot, so a frame trimmed for time or size is freed at once (P189).
- Every bridge stream write goes through one helper that ends a client whose pending output already passed 8 MB; one large write to a client that keeps up is not cut (P185).
- The session recorder clears each dropped slot, so a trimmed frame is freed at once while the batched compaction stays (P189).
- A forgotten Claude session keeps its run number, so an append after eviction continues at the next run and the live pipeline shows its new tool call (P190).
- Review checks keep the newest passed or failed result across untested runs, and both merge paths keep refusing a failed head (P188).
- Failed queue tasks whose working tree differs from HEAD keep `tests: 'failed'` and omit `head`, so discarding their edits leaves the prior passing commit mergeable (P188).
- Review 25 reads the readiness merges: six findings, briefed as P188 to P191 (P187).
- The full suite passed on the readiness merges: 275 files, 4976 tests passed, 4 skipped (P186).
- Every bridge stream write checks the response's pending bytes, and a client past 8 MB is ended and dropped while the other clients keep their frames (P185).
- A lane log that cannot be written says so once with the masked log and error code, the run still writes its record, and a failed record write says so and exits non-zero (P184).
- A chat run record that cannot be saved adds one room message with the error code instead of being swallowed (P184).
- Live event ids carry the bridge's start, and a reconnect with a cursor from another bridge or past the kept history gets a reset and the live runs first, so a finished run is no longer left working (P181).
- A chat turn saves its exact log name with the conversation, and recovery after a restart records only that log, never another project's (P180).
- New, open and fork refuse with one sentence when the saved list is full of pinned conversations, and keep the current conversation (P179).
- The Claude sessions reader keeps the read position of a session file it forgot, so an unchanged old file is not replayed and an append reads only the new lines (P182).
- The session recorder keeps at most 20,000 frames and about 20 MB of payload text beside its time window, and marks a replay it trimmed for size (P183).
- Project run records carry the head they ended on and whether tests passed, failed or found none; each project's reviews read only its own runs, show the check state, and refuse a failed head (P177).
- The session recorder keeps at most 20,000 frames and about 20 MB of payload text beside its time window, trims the oldest first and marks a size-trimmed replay truncated (P183).
- A forgotten idle Claude session file keeps its read position, so old tool calls are not replayed and an append reads only the new lines (P182).
- A full saved list of pinned conversations answers 409 to a new, open or branch request and keeps the current conversation and its messages (P179).
- Chat turns save their exact log name so restart recovery writes a stopped record only for that project's turn and skips ambiguous pre-change matches (P180).
- A reconnect whose cursor comes from another bridge or sits before a hole in the kept frames gets a reset with the current start of each live run, and the page clears its seen ids and run state, so a missed finish no longer leaves an agent working (P181).
- The second readiness review lists 8 problems after days of use and 2 suggested features (P178).
- A broken package.json stops a queue task with one masked sentence instead of a stand-in test command (P176).
- A broken package.json stops a queue task with one masked sentence and no node command, and a dry run prints that sentence on its tests line (P176).
- Project run records store `head` and `tests` (`passed`, `failed` or `none`) when tests ran, and omit `tests` otherwise (P177).
- Review `lastRun` matches the reviewed project and limits brief runs to MachineRoom (P177).
- Review rows, confirm cards, mock reviews and merges carry per-head check states, warn on unchecked heads and refuse failed heads (P177).
- A dry run prints only the prompt's length, a broken package.json stops a queue task, --help inside a value stays that value, and README's up fallback adds --open (P175).
- Review 24 reads the merges since the last push: four findings, briefed as P175 (P174).
- A dry run prints the command and `Dry run, nothing started.` without the prompt's first line (P175).
- A queue fails a task when its existing package.json cannot be read or parsed instead of committing it without a test run (P175).
- run-lane reads --help and -h only where an option is expected, so a value taken by --task stays task text (P175).
- README's npm run serve fallback passes --open, so the room opens in the browser as it says (P175).
- A review merge sends its destination branch and head, and the bridge refuses it when the project switched branch or that branch moved; a fast forward asks for no message (P169).
- README says lanes are made in the Agents tab and how to use npm.cmd when PowerShell refuses npm, and run-lane's missing-lane sentence points to the Agents tab (P173).
- A queue keeps an explicit --test, and otherwise reads the test command from its worktree after each task, so a test script a task adds is run (P172).
- README's Lanes section says a lane is made in the Agents tab from the family tree, and Settings only shows or removes lanes (P173).
- README's First run block tells Windows PowerShell to use npm.cmd and npm.cmd link when the script policy refuses npm (P173).
- run-lane's missing-lane line sends the owner to the room's Agents tab (P173).
- run-lane has --help, lists the lane file and its lanes when a lane is missing, says where --list looked, and ends a dry run with Dry run, nothing started (P167).
- doctor takes a folder, counts warnings in its last line and stops at a missing folder; pack-check has a usage line and says what it read; README has a First run block (P168).
- The connect screen's replay card names the replay of this visit with no fixed length, and its recovery line leads with machineroom YOUR-PROJECT (P171).
- The connect screen describes the replay as what this page has seen since the first conversation, with no fixed length, and keeps the tour as the sample (P171).
- The connect screen's recovery line leads with machineroom YOUR-PROJECT and says to run the npm form in the MachineRoom folder (P171).
- A queue keeps an explicit --test and otherwise reads the test command from the prepared worktree after each task, so a test script a task adds or one on the project head is run (P172).
- Review merges carry the destination branch and head so a stale or switched branch refuses before any write, and fast-forward confirms hide the commit message field (P169).
- The readiness review lists 3 blockers, 5 bug patches and 3 suggested features on the owner's path to daily use (P164).
- machine-room doctor takes a folder first as --root and refuses both forms in one sentence (P168).
- Doctor counts warnings in its summary line and stops after a failed project folder, so the one FAIL line is last (P168).
- pack-check prints a usage line for --help and says in one line what a passing check read (P168).
- README's Quick start has a First run block with the line each command prints when all is well (P168).
- run-lane prints a usage block for --help and -h and for a bare run, names the lanes in the lane file when one is missing, says where --list looked, and ends a dry run with the prompt's first line and `Dry run, nothing started.` (P167).
- The claude sessions meta test moves the runs folder time after writing the meta file, so the reader re-lists it on Windows (P165).
- A first-use run of the setup commands lists where a new owner gets stuck (P166).
- The claude sessions test moves the runs folder time after writing a lane meta file, so the reader re-lists the folder and the test no longer races the file system's folder time (P165).
- Compaction rules are masked when saved, and the chat masker replaces profile prefixes before it scans paths, so a profile folder with a space is masked (P161).
- Project refusals in run-lane print the project masked, and ~ and $XDG_STATE_HOME label only posix paths, so a Windows path keeps its Windows label (P162).
- A stop checks each descendant's current row and creation time before killing it, so a pid Windows reused for another process is skipped (P163).
- A lane stop skips killing a captured descendant whose pid is gone or whose creation time changed, counting it as stopped from one shared process list (P163).
- run-lane's project and queue refusals print a dirty project folder with profile folders masked (P162).
- printedRunsFolder offers $XDG_STATE_HOME and ~ only to posix paths, so a Windows path below a longer Windows HOME keeps %USERPROFILE% (P162).
- A profile folder whose name holds a space is masked in chat text too, because each known profile prefix is replaced with its label before path tokens are scanned (P161).
- Compaction rules are masked for keys and profile paths when the owner saves them, so the answer and the chat file hold the masked rules (P161).
- Review 23 reads today's merges: five findings, briefed as P161 to P163 (P160).
- The full suite passed on today's merges: 274 files, 4917 tests passed, 4 skipped (P159).
- The current conversation carries a stable id that changes only on new, open and fork, so the 200-message cap no longer closes its menu (P157).
- The merge check passes changed files to vitest related without a double dash, and fails when vitest finds no changed files, so the check runs tests again (P158).
- A stop counts a process that already exited as stopped, so a run that ends after its harness dies no longer fails the stop (P156).
- `--stop` counts a process that is already gone when the kill runs as stopped, so a run that finishes after its harness dies no longer makes the stop exit 1 (P156).

- The merge check passes the changed files to vitest related without a double dash, passes a leading dash as ./NAME and fails when vitest reports no changed files (P158).
- The live conversation carries a persistent session id across the 200-message cap so its sidebar menu stays open until new, open, or fork (P157).
- Renamed titles, restored titles, compact rules and summaries, and a compaction report are masked before they are capped or saved (P151).
- printedRunsFolder masks a posix path with ~ even when USERPROFILE is set, so the masked log line test runs on Linux again (P154).
- The detail docs describe P143 to P148 and the Windows-only masked log test (P155).
- run-lane's missing, non-folder and non-git project errors and a finished queue's worktree summary print the project with profile folders masked (P152).
- printedRunsFolder masks a posix path with ~ even when USERPROFILE is set, because the Windows labels apply only to Windows paths (P154).
- The masked log and record line test runs on Linux again, with a case for USERPROFILE on a posix path, and two test files no longer import printedRunsFolder unused (P154).
- Chat titles on rename, restored titles, compact rules, both summaries and compaction reports are masked for keys and profile paths before any cut (P151).
- printedRunsFolder lives in server/printed-path.js, so the bridge no longer loads the runner script to mask a path (P148).
- The room's check for a merge in progress runs git asynchronously, one at a time, so a slow git never freezes the bridge (P124, P145).
- A brief's file list ignores Files markers only inside code fences and inline code, so prose apostrophes never hide it (P143).
- The tree-partial and git concurrency tests wait for the state they need rather than a fixed time (P129, P146).
- The detail docs describe lane lock liveness, masked run-lane paths, the brief file list rules and the conversation menu's row checks (P147).
- run-lane's project lock refusals and queue or worktree dry runs name the project with profile folders masked (P144).
- Saved chat messages, their work steps and agent names are masked for keys and profile paths before they are cut, and unknown senders are dropped on load (P132).
- The conversation menu closes when the current conversation changes, even though the bridge names it current each time (P142).
- The lane source and the runs route count a lane lock as live only when its holder or child started before the lock (P138).
- The conversation menu keeps its row's start time and title, so a conversation switch closes it and its keys never reach the new conversation (P142).
- Project-lock refusals and queue or worktree dry runs print the project with the profile folder masked (P144).
- briefFileList masks only fenced code blocks and inline backticks so prose apostrophes and quotes never hide a brief's file list (P143).
- A check of reviews 13, 15 and 16 found every non-blocking finding fixed but the merge check, which P124 holds (P137).
- A Files marker inside backticks or quotes no longer hides a brief's real file list (P133).
- Dry runs and lock refusals print their paths with the profile folders masked, and a lane's stale child lock no longer refuses a start (P140).
- The file-index test's reference walk has its own write rules again, with a test that proves it can fail (P139).
- Reviews 13, 15 and 16 have no open finding left that this lane may fix; the merge check in server/orchestrator.js is P124, held by another lane (P137).
- The lane source and lane state checks read both runner and child lock holders through isHolderAlive, so a reused Windows pid no longer holds an orphan run open or marks a lane busy (P138).
- ROOM.md, LIVE.md, COMMANDS.md and CODE.md describe the chat's lane tasks, the conversation menu, the runner's commit rules and the AGY models (P127).
- The conversation menu closes when its row leaves the list or stops being current, so a key never acts on another conversation (P134).
- PLAN.md, ARCHITECTURE.md and DOCUMENTS.md name what the audits and reviews leave open (P130).
- A project switch counts a lane lock as live only when its holder started before the lock, like the runner (P125).
- briefFileList ignores Files: markers inside backticks or quotes before taking the last real one (P133).
- Saved chat work steps mask the whole tool and target before shortening (P132).
- Saved agent fields mask the whole string before the length cap (P132).
- Chat messages mask profile, home, local app data and temp folder paths (P132).
- A saved sub or agent sender is kept only when its identity exists (P132).
- startProjectTask and the chat's lane dispatch have their own tests (P131).
- The file-index test walks write targets on its own again and strips heredocs (P139).
- A file-index test fails when the reference write walk is coupled back to commands.js (P139).
- Direct tests for `startProjectTask` and chat lane dispatch cover worktree, non-git, dirty, repository, inactive or unknown lane, running 409, and `--started-by orchestrator` (P131).
- Project switch checks lane lock holder start times through `isHolderAlive` for both the runner pid and child pid, so a reused Windows pid no longer blocks switching (P125).
- The tenth-partial tree test queues each next name before the read ends, so the first ten reads are partial and the eleventh is full (P129).
- The concurrent git write test waits for the first switch to reach the runner instead of a fixed 50 ms wait (P129).
- The bridge's merge check runs git without blocking, shares one check between waiting turns, and still starts a room turn when the check fails or times out (P124).
- The slow git merge check test counts timer ticks while the check runs, so it proves the check does not block the bridge (P145).
- run-lane prints its log, record and runs folder paths with the profile, home and state folders masked (P123).
- Run output masks HOME, USERPROFILE and XDG_STATE_HOME alongside TEMP and LOCALAPPDATA, longest prefix first, on printed log, record and recovery lines (P123).
- Agent messages are masked before they are stored, survive a restart and a fork, and a failed setup leaves no session id (P120).
- A brief's Files list ends at its paragraph, and with a cost limit a fetch with no answer stops the native agent (P121).
- Fork reads the conversation's live length before it branches, and every menu key is consumed while the menu is open (P122).
- Fork reads the conversation's current message count from the bridge or the live chat, and the list's counts refresh when a chat turn ends (P122).
- With the conversation menu open, every menu key is consumed even when its item is disabled, and only an enabled item acts (P122).
- P121: a brief file list ends with its paragraph, and a cost limit stops the native agent before retry on a lost connection.

- P120: agent messages mask their stored text and sender names, saved sessions and forks keep agent messages and lane replies, and a failed setup clears the provisional session id.
- The runner commits only the brief's listed paths, reads a brief's whole body, and allows the files of every brief in a run (P116).
- A branch's carried transcript is cleared only once the agent has started, so a failed start keeps the history (P118).
- Each conversation row has one menu: Pin, Rename, Fork, Mark as unread, Archive and Delete, with keys, a search box and a kept sort (P93, P115).
- With a cost limit, a damaged answer stops the native agent before a second paid request; Copilot replies keep prose lines (P117).
- The chat's To choice sends a task to a lane through the runner's own checks (P82, P113).
- P113: a lane task from the orchestrator chat goes through the runner's own lane, active, task, project and dirty guards, and starts a worktree run without forcing allowDirty.
- P117: with a cost limit set, the native agent stops before any retry on a damaged 200 answer, and Copilot reply extraction keeps ordinary prose beginning with Running, Reading, Writing or Editing.

- P116: the runner commits only the brief's selected paths, so a file the lane staged itself stays out, a brief keeps every line down to the next heading, and a run of several briefs commits every brief's allowed files.
- P112: run-lane passes a native lane its minute limit as MR_AGENT_MINUTES, and each tool result tells the agent the minutes used, with one warning to write its file at 60 percent.
- P105: a branched conversation saves and restores its quoted transcript and clears it only once a turn that carried it starts; an endpoint edit or refresh keeps the model details of the ids it keeps.
- P118: a branch keeps its quoted transcript when its first turn fails to start, clears the provisional session id, and clears the transcript only once the child starts.
- P108: a model named ENDPOINT/ID takes its window only from that endpoint's details, a suffix match counts only when it is the only one, and a sub orchestrator resolves its window again on a model change.
- P102: a lane the owner made starts through run-lane and candidate, the runner commits only the brief's files and never a key, log or build path, names what it left out, logs a failed commit, and takes its version from package.json.
- P100: a brief run started from the room reads its lanes from the room's lane file and its made lanes, never docs/agents/lanes.json unless MACHINEROOM_LANES_DIR names it.
- P103: a project switch waits while a lane lock names a live process, a page that reconnects to a restarted bridge gets a full file list, and the Codex program search takes only 16-hex version folders.
- P109: the native agent retries a damaged 200 answer at most once per step, keeps the retries for refused statuses, and reports damagedAnswers in its result.
- P106: ROOM.md, LIVE.md, COMMANDS.md and CODE.md now describe tonight's merges P77 to P99.
- P111: a plain Copilot reply is cut only at lines its parser reads as tool calls, so a two-paragraph answer or a line starting with Run is kept.
- P110: a heredoc's opener line keeps its redirect, a redirect marks only its own operand as written, and the model picker's pin buttons wait for the saved pins.
- P104: with a cost limit set, the native agent stops before its next request when an answer reports no dollar cost; a reported cost of 0 still counts as 0.
- P91: a doc audit of the P70 to P76 merges finds three lines to correct in GUIDE.md and COMMANDS.md; the rest match the code.
- P107: review 16 of eight late merges finds three push blockers (repeated paid retries, a context size from the wrong endpoint, and a frozen sub orchestrator window) and five smaller findings, each probed.
- P83: a turn leaves only the owner's message and the final answer in the chat; its tool steps fold into one Working or Worked line under the message, and the chat stays at the bottom with a Jump to newest button.
- P99: the review and merge git commands run with hooks pointed at a folder that does not exist and without GIT_DIR, GIT_WORK_TREE or GIT_INDEX_FILE from the bridge's environment.
- P78: one model picker replaces the plain model lists: search by name and id, six sort orders, pinned models first, and each row with its context, price and date.
- P101: review 15 of seven of tonight's merges finds two push blockers (a cost limit that never fires without a dollar cost, and a branch that loses its context when reopened) and two smaller findings.
- P92: the context window comes from the lane's own window, then the endpoint's saved model details, then the known list; the chat marks a default window as (assumed).
- P94: a room's orchestrator waits while the project has a merge, rebase or cherry-pick in progress, and its rules say never to abort, reset or finish one it did not start.
- P96: the native agent retries an answer whose body is not JSON or has no choices, like a 502, and names the status and the start of the body after the last try.
- P85: run-lane records the Claude Code or OpenCode session that started it, and the room puts that session in the orchestrator's place at the top and in the Agents tab, with lane-start stars leaving from it.
- P86: the command parser drops bash heredoc bodies, marks only a redirect's target as written, and counts files inside inline programs as reads, so a brief written with cat and a heredoc no longer lights the files it names.
- P80: review 13 of the P70 to P75 merges finds two push blockers (a made lane cannot start through run-lane, and the runner commit stages every file) and six smaller findings.
- P98: an audit of every path that picks a room's lanes and runs folder finds the owner's room safe, with one route that still reads docs/agents/lanes.json when it decides a brief run.
- P95: the runner makes the runs folder again when it was deleted during a run, says so once with the folder masked, and still writes its record.
- P89: MR_AGENT_MAX_COST_USD stops the native agent before its next request once its counted cost reaches the limit, and it reaches only a machineroom lane.
- P81: each chat message shows Copy and Branch on hover and focus, and the newest reply and each stopped line show Retry; Branch starts a new conversation from that message and keeps the old one in the list.
- P77: the bridge keeps each endpoint model's name, context length, prices and date in endpoints.json, answers them with the model list, and saves model pins in model-pins.json.
- P88: a machineroom lane's run log becomes a recording, so native runs replay like the others.
- P90: Codex writes a ranked plan of ten next briefs, C1 to C10, with file:line for each claim and which can run together.
- P87: an audit finds that an OpenCode command without --standalone started the OpenCode service, which resumed an old P70 session that switched the worktree; the guide now says to pass --standalone.
- P79: the docked chat drops its z-index, so it no longer paints over the Settings panel and takes its clicks when the page is scrolled down.
- P84: a closed agent chip is a 98 pixel box with its state; the name moves to its aria label and stays in the label under the agent.
- The runs folder defaults to %LOCALAPPDATA%\MachineRoom\runs on Windows and ~/.local/state/machineroom/runs elsewhere, every caller asks runsFolder, and an old %TEMP%\machineroom-runs is copied there once and never deleted (P76, after a disk cleanup emptied %TEMP%).
- Settings and the lower half keep their clicks with the page scrolled down, since the inline orchestrator chat no longer stacks above the fixed Settings dropdown (P79).
- A lane with cli.commits runner, such as the codex lane, has its changes put on the brief's branch and committed by the runner after a run that ends with exit code 0 (P75).
- A codex lane whose program is plain codex, with no codex on PATH, starts the newest codex.exe of the Codex app under %LOCALAPPDATA%\OpenAI\Codex\bin, and the harness check finds it too; the fleet's codex lane now names plain codex (P73, the first brief written by the codex lane).
- Every tree event carries its version, the page reconnects from the newest one it applied, and a version the bridge no longer holds gets one full list, so files added or deleted while the page was away show after a reconnect (P72, from GPT 6.1 Sol's review).
- A Codex lane passes --add-dir for each folder in cli.addDirs, so the codex lane can write the main checkout's .git, and a Codex run becomes a recording (P74).
- Opening another project is refused while the lane source holds a run open, since the project route now gets the live lane source and not its settings (P71, from GPT 6.1 Sol's review).
- The CLI review and merge find a lane the owner made, reviews read made lanes of a bridge started with a lanes folder, a failed tree list walks at once, the stop reads the harness children before it kills the harness, and scale-live refuses --server with no folder (P70).
- CI fixes: the stop test waits for the harness grandchild to die only on Windows, where the runner can reach it, and the sessions test moves the runs folder's time itself instead of hoping two writes a few milliseconds apart move it.
- Review 12 reads the merges of P65 to P68: eight findings, two fixed by the orchestrator (the deleted names from git diff-files, the scale probe's quiet default), four briefed as P70, one left as it is (P69).
- The deleted names come from `git diff-files --relative`, which never writes the index and names a file from the project folder as the list does (review 12, findings 2 and 3).
- A tree read gets the deleted names from git diff with --diff-filter=D in place of git ls-files --deleted, so a full read at 40,000 files takes 608 ms against 1769 ms and 1993 ms at 200,000 (P68).
- The scale probe times each tree read and takes --tree-only and --server, and AUDIT-2026-11-TREE-COST.md records that the deleted-file list of P51 makes a full tree read about five times as long: 470 to 2645 ms at 40,000 files and 2749 to 14339 ms at 200,000 (P67).
- The run-lane stop tests wait until the harness grandchild and the helper processes are in the process list before the stop, and wait for the grandchild to be gone in place of fixed sleeps (P66).
- Reviews and the doctor read the room's lanes with the lanes the owner made, the routing policy is read from the folder the lanes come from, and lane script errors name the file read (P65).
- A brief runs on a lane the owner made with its harness, the brief prompt route reads the room's lanes and names them when it refuses, a policy patch names the file the room reads, and Auto says when the policy sends a tier to the owner (P64).
- A lane made on a project with no active choice becomes its first active lane, Dispatch no longer offers the orchestrator, a team saved before any choice keeps the visible lanes, and the Team tab says lanes are made in the family tree (P63).
- A plain folder is walked with no git process once a read finds it is not a git work tree, and the 30 second quiet full read follows only a partial read (P62).
- AUDIT-2026-11-OWNER-ROOM.md walks the owner's room with config lanes and one made lane: 10 findings, 8 proved; P54 fixed the first, P60, P63 and P64 fix the rest (P56).
- Each harness descriptor names the lane name and default program a made lane takes when the room has no lane of that harness, so an OpenCode or AGY lane made in the owner's room starts its real program (P54).
- The native agent never removes a result of its newest turn when it trims: older turns go first, and the newest results are only cut to 2,000 characters (P61).
- A startup move of the old removed lanes that cannot write prints one line and the bridge keeps starting, and tests always use their own runs folder, never the one the shell names (P57).
- Review 11 (AUDIT-2026-11-REVIEW-11.md) reads P49 to P52: 8 findings, 2 proved; the broken link escape is fixed, the rest go to P60 to P62 (P53).
- The README says a new room has the orchestrator and the owner makes one lane per subscription, and the guide no longer names the development lanes (P58).
- A room reads its lanes and policy from the lanes folder: MACHINEROOM_LANES_DIR when set, else config/, which holds only the orchestrator and routes every tier to the owner; the orchestrator's fleet in docs/agents loads only in its testbench (P49).
- The native agent checks real paths so a junction or link that leads out is refused, reads only the asked line window, refuses a file over 50 MB with no limit, and lists only the start folder for search and glob_files (P52).
- The bridge leaves out files deleted from the disk, listed beside the read, and runs one full read 30 seconds after the last partial read so a missed watcher event is corrected (P51).
- The native agent trims old assistant text and old write_file and edit_file arguments, then the newest six messages, so a request stays under MR_AGENT_CONTEXT_CHARS (P50).
- Review 10 (AUDIT-2026-11-REVIEW-10.md) reads P44 to P47 and P36b: 7 findings, 4 proved, fixed by P50 to P52 (P48).
- Removing a lanes.json lane hides it in this project only, the bridge moves an old removed list into the project's hidden lanes, and Settings says Remove from project or Delete everywhere (P47).
- A new file reaches the room six to ten times sooner on a large project: when the watcher names at most 50 paths, the bridge lists only those with git ls-files instead of the whole project, so one new file takes about 160 ms at 200,000 files where it took 1.6 seconds; a burst still runs full reads as before (task P36b).
- An agent's beat ring reads as white: it draws at up to 0.8 opacity, and at least 0.35 of that on a weak beat, where it used the hub's 0.32 times the beat and showed as a faint grey loop under the agent (task P46).
- The native agent works like Claude Code over a whole run: it reads the project's AGENTS.md or CLAUDE.md and knows its system, shell and date, retries a rate limit or a server error up to 4 times, keeps a long run under 400,000 characters by clearing old tool output, runs up to 200 steps and reports its peak context; on DeepSeek V4.1 Flash it fixed two bugs and added a coupon, a formatter and their tests in 23 seconds for under a cent (task P45).
- The native agent's tools work like Claude Code's: it reads a file 2000 numbered lines at a time, runs commands in Git Bash on Windows instead of cmd.exe, keeps the end of a long command's output and its exit code, skips gitignored files when it searches, and gains glob_files and replace_all; on a scripted run the request after reading a 1.36 MB file fell from 1.4 MB to 85 KB (task P44).
- A file deleted from the project leaves the room: the bridge's tree events name the paths that left the list, the page drops the file's row and a folder card left with no file, and a file an agent is working on stays until its run ends; a whole list from the bridge drops only files no agent touched, so a written file git does not list stays (task P43).
- The Auto lane route and a routed start read the same lanes, owner-made ones included, the same runs folder for the locks and the spend, and the same lane choice, so the preview cannot name a lane the start refuses; a project with no lane choice answers Pick the lanes for this project first. on both (task P41).
- The readers at rest: the OpenCode reader no longer misses a session row written in the same millisecond as the newest one, reads every row once a minute and forgets the sessions the database dropped, and the lane source checks a finished log's size on a watcher event or the 2 second scan, not five times a second (task P42).
- npm run policy-propose counts a run that main merged with no outcome row as merged, as run-lane --outcomes does, and npm run merge-lane passes the changed files after -- and refuses a subject or trailer with an em dash or a line break (task P40).
- An OpenCode lane reviewed the merges from P24 to P35 in AUDIT-2026-11-REVIEW-9.md: the policy proposer still reads the outcome table without the merges on main, the lane route can read another lanes file and runs folder than the run it starts, the OpenCode reader's row map only grows, and a deleted file never leaves the room; the orchestrator's corrections say which hold (task P38).
- A resting card costs the frame nothing: each card keeps a move stamp, its tab anchor is computed once per move and a string is rewritten only when one of its ends moved; in Node, 1,000 frames over 171 cards took 38 ms where they took 335 (task P37).
- ARCHITECTURE.md is a 12 KB core where it was 204 KB: the room, the commands, the code layout, live mode, the activity schema, the known limits and the Documents list moved unchanged into docs/agents/architecture/, the core says when to read each, and a lane's prompt tells it to read the core and then only the detail file its work touches; the pack lists src/policy/profile.js, which the bridge has needed since P31 (task P34).
- A task typed in Dispatch gets its tier from its text: small at 300 characters and 2 named paths or fewer, medium at 1500 characters and 6 paths or fewer, large beyond that or when it names a secrets, deploy or data path or says it needs the owner's yes; a queue takes the largest tier among its tasks (task P39).
- Dispatch picks the lane: the lane picker has Auto first, the route walks the policy's tier and skips a lane that is retired, turned off or busy, the line under the picker and the confirm card say which lane and why, a run started with no lane is routed and answers 409 when none is free, and policy.json names the lanes that exist; a project with no policy file uses MachineRoom's own (task P31).
- A run record carries peakTokens, the largest context one step of a Claude Code or OpenCode run held; run-lane --list prints it and --stats prints each lane's median, largest and the count at or over 450,000, so the 500,000 autocompact rule can be checked against real runs (task P32).
- A bridge at rest does less: the lane source lists the runs folder on a watcher event and every 2 seconds where it listed it five times a second, reads the lanes only when lanes.json or agents.json changes, the Claude session reader lists the meta files only when the runs folder changes, and the OpenCode reader asks only for the session rows that moved, every 5 seconds at rest (task P30).
- npm run merge-lane does the mechanical part of a lane merge: it refuses a dirty checkout, a live lane or a branch with nothing ahead, merges the branch's sha without a commit, runs the related tests, the build and the pack check, aborts when one fails, and with --finish writes the changelog line, the commit and the outcome row; it never pushes and never deletes a branch (task P33).
- The briefs from before 2026-11-09 moved unchanged to docs/agents/history/TASKS-ARCHIVE.md, so TASKS.md is 60 KB where it was 1.1 MB; an id stays unique across both files, and the Tasks tab still finds an older run's title (task P35).
- The outcome table counts a run as merged, not graded, when main has its merge commit and no outcome was recorded, so the lane opencode reads 49 merged of 50 where it read 13 of 48; a lane that reports no cost reads not reported, an older run on a branch no longer raises the cost of a merge, and npm run policy-propose joins Gemini 3.8 Flash (High) to gemini-3.8-flash-high and prints each join (task P29).
- A live page builds its file indexes after the first frame, not before it (273 ms and 25 MB less before the first draw at 200,000 files), learns only the paths a frame touched, keeps only created paths for the sound check, and builds the assistant's path list when a command is first read (task P26).
- The bridge lists the project once at start: up hands it the list the doctor read, it listens before its first read ends, a folder answer comes from the last read with its packed and gzipped body built once per version, a page at the current version gets no tree event, and the bridge keeps one file list plus the paths each of its last 4 versions added (task P25).
- A folder card holds at most 2,000 items, the touched ones first and a + N more row for the rest, and a folder's plan is keyed by its version, not by a walk of its content, so a touch beside a folder of 50,000 files plans in 0.08 ms where it took 16 ms; a card no longer joins every path into a key on each change (task P24).
- A replay keeps its speed when frames are slow: the player gets the real time since the last frame, up to 1 second, while the room's own animations keep their 0.1 second cap. A dust layer that is hidden or empty does no work, and dust colours are written only while Pulse is on (task P27).
- An OpenCode lane hunted how lanes are given work in AUDIT-2026-11-LANES.md: a lane waits a median of 33 to 88 minutes for its next brief and runs for 13, five lanes at once make a run 27 percent longer, 166 merged runs show as pending because no outcome was recorded, and nothing in the room calls the routing policy (task P28).
- An OpenCode lane hunted the room's cost in a headless Chromium in AUDIT-2026-11-LIGHT-BROWSER.md: the frame loop draws at full rate while nothing moves, a slow frame loses replay time, bloom halves the frames and dust runs its drift even when hidden; the orchestrator added Brave numbers with a hardware GPU, 12 ms a frame paused and 206 ms at play at 200,000 files (task P23).
- npm run scale-live also times the doctor's read, the git state clean and dirty, a lane worktree made and reused, the reviews list and a lane diff, and a read of the folder without its .git, prints the free space and each row as it goes, and ran at 40,000, 200,000 and 500,000 files: a worktree takes 54 to 245 seconds to make, and the bridge holds 422 MB at 500,000 files (task P19).
- An OpenCode lane hunted the bridge on a 200,000 file project in AUDIT-2026-11-LIGHT-BRIDGE.md: the project is listed three times before a page draws, every watcher event lists it again, four full file lists stay in memory (about 90 MB), and the idle bridge rescans the runs folder five times a second (task P20).
- An OpenCode lane hunted heavy folders in AUDIT-2026-11-LIGHT-FOLDERS.md: a folder of 50,000 files is drawn even at the lowest depth, builds every item on each plan and costs 15 to 50 ms a touch, a bulk name does not keep its list out, and a cap of 2,000 items keeps a touch under 2 ms (task P22).
- An OpenCode lane hunted the page's start on a big project in AUDIT-2026-11-LIGHT-START.md: at 200,000 files the steps before the first card plan take about 1.2 seconds and keep about 81 MB, with the tree build, the folder index and the pipeline's indexes the largest; one finding was corrected (task P21).
- The native agent refuses a tool its permission mode does not offer, whatever the model asks for, and Auto's guard also catches split rm flags, rd and erase, git options before or among its words, and shutdown, format and mkfs inside a quoted or -c command (U168).
- The transport's orchestrator state reads waiting for you while any sub orchestrator holds an approval, and that sub's chip title says so (U169).
- An OpenCode lane reviewed U166, U167, S47 and S48 in AUDIT-2026-11-REVIEW-8.md; all three findings held and became U168 and U169 (task Q44).
- S48: Ask mode. Claude Code asks the owner through the mr-approve MCP prompt tool, the native agent asks before a write or command, and the bridge holds each approval until Allow, Deny, Stop, the turn's end or 4 minutes. The guide now describes the permission modes.
- Each orchestrator has a permission mode, saved in its chat file and set with POST /api/orchestrator/mode: Plan, Edits, Auto and Bypass for Claude Code, Plan, Edits and Auto for OpenCode, Plan, Edits, Auto and Bypass for AGY, and all of them for the native harness, which narrows its tools or refuses risky commands; a new chat starts in Auto, an existing one keeps today's flags, and lane runs are unchanged (task S47).
- The orchestrator chat has a Mode picker beside Model and Effort with a confirm card for Bypass, the conversation takes a frame by mode (dashed white Plan, white Ask, yellow Edits, glowing yellow Auto, glowing red Bypass with faint bands) with the mode in the breadcrumb, and a waiting approval shows as a card with Allow and Deny while the transport reads waiting for you (task U167).
- Applying or copying a team replaces the ladder whole, keeping none of the old sub's hidden lanes, and the music clock shows a playing track's time before its length is known (task U166).
- agy3 reviewed S46, U164 and U165 in AUDIT-2026-11-REVIEW-7.md; two of its five findings held and became U166 (task Q43).
- A ladder save keeps each sub's lanes that are hidden in this project, a sub's prompt leaves hidden lanes out, applying a team or copying a project with no lane in this project answers 409 and writes nothing, and a later result line with no iterations keeps the orchestrator's last context count (task S46).
- A failed call from a child whose view is not built yet drops its queued touch with no white star, a run end or child end also drops its queued spawns, open calls and web calls, a touch inside a leaving ancestor card labels and marks that card, and the Teams panel and the first-run card show a ladder the bridge refused after Applied NAME. and read the teams again on a family notice (task U164).
- The music time bar shows the elapsed time at the slider's position, reads the time only from the track the queue has loaded, so a playlist switch while paused no longer shows the old track, and a seek waits until the track length is known (task U165).
- agy3 reviewed U158 to U163, S44, S45 and T38 in AUDIT-2026-11-REVIEW-6.md; the orchestrator confirmed eight of its twelve findings and briefed S46, U164 and U165 (task Q42).
- The review list on another project reads the room's lanes when git fails at the bridge start and the project has no lanes file, a failed checkout read is not cached for the rest of the process, and paths compare through realpath (task T38).
- At 900 pixels and wider the menu row is black, so the transport scrolls under it instead of showing through its buttons.
- The Agents tab shows this project's lanes with an N more lanes row, its trash hides a lane in this project only, a Teams panel applies, saves and copies a team, Settings has a Lanes section that shows a hidden lane again or deletes one everywhere, and the first visit offers the saved teams beside Start fresh (task U162).
- A touch on a leaving card flashes and labels that card, a failed folder also marks its nearest card red, a run end or a child end cancels its stars with no white flash, removing an agent cancels the stars to or from it, reduced-motion touches land after the frame's cards, the replay tail is 3 seconds and a speed that is not a number at or above 0 counts as 1 (task U163).
- agy3 on Argon reviews each merged batch as a sub-orchestrator; its first review, AUDIT-2026-11-REVIEW-5.md, found nine faults in U156, U157 and T37 (task Q41).
- A lane can be hidden in one project with /api/lanes/KEY/hide and shown again, leaving the room's lists there and staying in other projects, and up to 20 saved teams (/api/teams) hold a project's active lanes, labels and ladder to apply to another project or copy from one; a ladder the bridge refuses comes back as ladderError (task S45).
- The music player lists its tracks, then a time bar that shows the elapsed and total time and seeks the track, then its buttons, then a Volume row with the slider, its percent and a mute button saved as sound.musicMuted (task U161).
- A Claude Code orchestrator's context is its last top-level model call, not the result line's sum over the turn, so a 13-call turn reads 67,491 tokens instead of 725,456 and autocompact no longer fires early (task S44).
- The room moves to any music: while the beat is not locked every clear onset sends a beat scaled by its rise, and the sway lifts up to 16 units and grows 5 percent (task U160).
- The main orchestrator is yellow and every other agent keeps one colour counted without it, and a working agent shows that colour on its status ring, hub slot, chip, callout, stars and camera brackets (task U159).
- At 900 pixels and wider the menu, lens and transport fill the first screen and the page scrolls to the lower half, one window high less the menu, so the conversation has its own area again; the Height rail runs from 30 percent to the full first screen (task U158).
- The review list on another project keeps its own lanes when a git read at the bridge start fails, so it no longer falls back to the room's lanes (task T37).
- The README shows the idle view, the lens in the full window, in docs/images/full-lens.png.
- The guide, the user guide and the README describe the grey tunnels, the stars, the agent colours, the camera brackets and the replay-time labels instead of the yellow stripes and packets, and the plan drops the version 7 findings S41 fixed.
- U157: A working tunnel is grey and its star carries the agent colour, a touch flashes only the file row, labels and flashes run on replay time, and the agents take seven clearer colours.
- U156: a failed call no longer turns white when its star lands, no star lands after its run ends or its agent leaves, the touch star follows the tunnel's route, the label rises from the tab where the star lands, no spawn star moves under reduced motion, a star stays on a moving card, and no web star flies while offline; the guide no longer speaks of yellow tunnels and packets.
- U155: a review of the stars, the agent colours and the replay, in AUDIT-2026-11-STARS.md, with ten findings.
- U154: the folder an agent works in shows corner brackets in that agent's colour, and the file it touches shows small camera brackets around its name in the same colour; the yellow diagonal stripes are gone.
- U153: a star now flies between two agents when one orders, reports to, wakes or dispatches the other, or spawns a child, chosen by the pure agentStar; the scenario-i replay carries ten message frames and a Claude Task call, so each kind shows.
- The specks are gone: no packets on the tunnels or the web beam, no message packets between agents, no pulses from the hub centre or towards a touched card, and the folder strands stand still. In their place one star leaves the centre of an agent, travels the lines and lands on the touched card, where the row flashes and the read or write label shows; a lane start sends one from its orchestrator, a subagent from its parent and a web call along the beam. Each agent has its own colour from AGENT_COLORS, the tunnel is dimmer (0.45) and starts at the agent centre and ends on the card tab, and stars follow the replay speed, hold on pause and clear on a seek (task U152).
- New screenshots of the room in docs/images, taken from the built viewer by `npm run screenshots` (scripts/screenshots.mjs, a dev tool left out of the pack): overview, close up, the control drawer, the connect screen and a scale room (task D21).
- `docs/GUIDE.md` holds the user manual that left the README, checked against the code, with the sidebar, the transport, the inspector and every Settings section added (task D19).
- `CONTRIBUTING.md` holds the developer guide that left the README: setup, checks, the house rules for a change, lane runs, reviews, recordings and the big repository numbers (task D20).
- The README is a short page for users: what MachineRoom is, what you can do with it, a quick start, three images, links to the guides and the agents it is made with (task D18).
- A git write gets 120 seconds and a git read keeps 10, so a merge, its fast forward, a merge abort, a switch and a new branch are not cut at 10 seconds on a big checkout, and a timed-out write says it took too long and where the checkout stands (task S42).
- The tree watcher starts the next read after a burst read once the rest of the 3 second last-file budget is left, so the last file of a 2000 file burst reaches the page in 2.2 seconds at 40,000 files instead of 4.2 to 4.5 (task S43).
- `opencode6` and `opencode7` return as experiment lanes that try Crouton Alpha Free (`opencode/crouton-alpha-free`) at high reasoning on ordinary briefs, and the OpenCode model list names that model.
- The history audit reads the private folder names to look for from `MACHINEROOM_AUDIT_PRIVATE` instead of naming one in the code, and treats `someuser` as a placeholder user folder.
- At 900 pixels and wider the right column of the lower half holds one inspector in place of the in-lens inspector and the Overview card, at rest it shows `AgentDock` above the cost board, and the transport spend click scrolls that board into view (task U150).
- The room writes its own sprites module: its five colours, the seeded random numbers that keep a room repeatable, the easing helpers, the shared reduced motion reading, the glow texture, the Space Mono 400 text sprite and the additive line material (task U151).
- A closed terminal chip is one line with its state dot, label and state word, and a long label is cut by an ellipsis (task U149).
- A finished terminal chip is black with a 1 pixel green border and green text, with no fill or glow (task U149).
- At 900 pixels and wider the menu, lens, transport and lower half stack in one window-high frame with no page scroll, and the lower half takes the height left and scrolls in its three columns (task U146).
- The Height rail defaults to 56 percent and runs to 85 percent, every lens height is capped so the transport stays on screen, and the split is saved as `lensSplit` (task U146).
- Idle grows the lens to the full window over 0.8 seconds and returns it over 0.3 seconds on wake (task U146).
- The Height and Zoom rails fade to 0.18 opacity with no label or multiplier until the pointer comes within 64 pixels of their lens edge, a drag, a second after a wheel turn or keyboard focus, over 0.2 seconds and at once under reduced motion (task U148).
- The bottom lens edge keeps only its bowed line, its corner brackets and its `+` lubber mark, with no ticks and no labels (task U147).
- The top lens edge keeps its small ticks and shows a taller tick and the letter alone, `N` to `NW`, every 45 degrees (task U147).
- The lens drops its duplicate top middle `/NAME` label, and the menu band keeps `/NAME` (task U147).
- The void drops its floating coordinate number sprites and keeps the lattice, its tick crosses and the dust (task U147).
- MachineRoom is released under the MIT licence: `LICENSE` and the `license` field in `package.json`.
- A lane run records its base commit and the scope check diffs the lane from it, and a sub orchestrator shows its own model instead of the first lane model of its harness (task S41).
- The tour also waits while the family tree, Build a team or the chat has a confirm card open.
- The page drops dead code: `keyFormProblem`, `groupSubPlan`, `removeSubPlan` and `assignSubLanesPlan` in `family.js`, `agentRows` in `agentList.js` with its re-export, the unused `dockOpen` setting and the dead `.backup-confirm-card` confirm class (task U145).
- The control client and its mock drop createIssue, hireAgent and updateAgent, the bridge drops the routes that only refused them, and the assistant drops the hireAgent check (task S40).
- The Reviews panel sets no state once it has closed, so a review read that ends after the drawer closes no longer throws.
- Tests across the suite import the constants and sentences they check instead of copies typed by hand, drop Paperclip-era options and fixtures, fix checks that could never fail, and lose duplicates (tasks T36a to T36g).
- Test runs use at most 4 worker threads (`maxWorkers` in `vite.config.js`), and lanes run only the tests for what they changed; the orchestrator runs the full suite once before each push.
- The music Refresh line says `1 track` and `1 playlist` for one, instead of `1 tracks` and `1 playlists`.
- A live room starts only through the bridge or the simulated feed: the Paperclip WebSocket and its `/api/companies` probe are gone, and a saved connection with no bridge opens the connect screen (task U144).
- The history audit treats `someone` as a placeholder user folder, like `user` and `owner`, so the sandbox fixture's masked home path passes.
- The stylesheet drops 115 rules for 99 unused class names, including `.plan-*`, `.dispatch-route-*`, most of `.strip-*`, `.mr-orch-*` and `.mr-side-*`, and keeps every rule that names a state class a run-time build may use (task U143).
- Music plays on with Settings closed: the queue, order, loop, shuffle and ended listener live for the page in `src/ui/musicQueue.js`, and a reopened player shows the same track and modes (task U142).
- `saveSettings` keeps the saved `music` playlist, loop and shuffle through an effect or sound change (task U142).
- The OpenCode session reader caps its forgotten map at 200 entries, dropping the oldest (task S39).
- History trimming clears pins on expired runs in a single pass without nested scans (task S39).

- A pulsing shape writes its vertices only when its music bands or its pulse scale changed since its last write, so a shape at rest uploads nothing (task Q39b).
- The tunnel path keeps its cumulative segment lengths and a packet samples them, and the packet and beam buffers upload only while a packet is drawn (task Q39b).
- The card row pass visits only the cards whose rows a flash or a run end marked, and `markRows()` marks them all (task Q39b).
- Material colours and opacities are written only when their value changes, in the agent shapes, the trails, the hub ring and its slots (task Q39b).
- The frame loop reuses its scratch objects for the callout list, the busy and ended lists, the focus pointer, the child orbit, the line ends, the working sectors and the callout input (task Q39b).
- The bloom screen pass and its blur draw at half the lens's pixel size and stretch back over the lens, and the bloom renderer has no antialias and a pixel ratio of 1 (task Q39a).
- An agent whose run is open with no tool call open shows a thinking spinner: two faint white rings at right angles with bright quarter arcs that sweep once a second out of phase, it appears after 250 ms and eases in and out, and the shape turns one turn in 4 seconds (task U141).
- The file tunnel's waypoints along the lit folder chain sit on the folder tabs, the same anchors the yellow strings use (task U141).
- The Beeps volume is a 0 to 100 range slider with its percent beside it and one dim line under the row (task U141).
- A spawned subagent draws at 0.35 of its parent's size and orbits it on a tilted circle in about 40 seconds, each sibling on its own phase, with its line to the parent following it (task U140).
- With a ladder, a second, fainter park ring of 0.6 the hub's radius sits 260 units below the hub, and a sub's code agents park on it inside their sector's arc while lanes in no sub stay on the main ring (task U140).
- The room reads `client.agentDepth?.()` at start and on an `agents` notice and draws spawned subagents only to that depth, 3 without the method and 4 at most (task U140).
- A beat counts only when its rise is sharp, and the dance locks to the most common gap in the last 8 seconds, ignoring onsets more than 90 ms off its grid (task U138).
- While the music is not beat-locked the folder cards and agent shapes sway by up to 6 units and 2 percent of scale, each card by its ring angle, easing over about 1.5 seconds (task U138).
- On each beat the hub sends a flat ring out 400 units and each agent, sub orchestrator and the main sends a ring from its status ring, both from fixed pools (task U138).
- The file tunnel draws as a light trail with a 2 pixel core and a 9 pixel sheath in the strip's colour, eases in over 0.3 seconds and out over 0.6 seconds, and starts on the agent's shell (task U136).
- The payload packets ride only the tunnel, each with a tail of 3 fainter points, and none shows under 30 percent of its opacity (task U136).
- The blue web beam draws as the same light trail with a thinner core, and the tunnel leaves out the root card when the touched folder's chain does not pass through its link (task U136).
- The music player's controls are inline SVG icon buttons with a saved shuffle and loop mode, and a track list starts the track clicked (task U134).
- Loop stops after the last track when off, wraps when all and repeats the track when one, and Refresh keeps the playing track and shows the track and playlist counts (task U134).
- `POST /api/music/open` needs a page Origin, makes the music folder and starts the system file manager with an argument array and no shell, answering 204 or 501 (task U134).
- The music folder opener is tested with a fake opener, and the player's loop modes, shuffle order and autoplay are tested (task U134).

- The dance hears a low group (kick and bass) and a high group (snare and hats), each with its own rise and its own 160 ms rest (task U135).
- Every dance motion rises over 90 ms and settles over 420 ms, and a second beat starts from where the motion is (task U135).
- Folder strings leave from the folder tabs and stay on their cards while a card jumps, glides or pops (task U137).
- A subagent depth limit of 2 by default lives in `<runs>/agent-depth.json` with its route, an owner-only unlock for 3 and 4 behind a cost warning, the sentence in every lane and orchestrator prompt, and a Subagents section in Settings (task U139).
- A shared byte-offset cache on runs.jsonl serves run records, issues, stats, costs and reviews (task S38).
- The Claude session reader caches meta files by mtime and forgets removed meta files (task S38).

- The session recorder drops old frames with a head index and compacts its list in chunks, not on every push (task U132).
- The event log's open call labels are capped at 2000, the oldest dropped first (task U132).
- The pipeline forgets a run and its parser after 30 minutes of feed time with no frame, and a later frame starts a new parser (task U132).
- The Claude and AGY parsers forget a call once its end is emitted (task U132).
- A child agent's shape goes back to the spare list when its view is removed (task U132).
- The orchestrator chat drops the messages, tickets and loaded marks of a sub that left the list (task U132).
- Settings lists a Bloom screen effect over the room's WebGL layer on a second canvas inside the lens clip, saved in `effects.bloom` (task U133).
- A beat lifts one folder card at a time in ring order, the root last, on top of each card's own glide and pop, and pulses the hub ring (tasks U131 and U135).
- A new Pulse switch beside Dance makes each agent's wireframe shape move with five music bands, and puts the shape back when it is off or the music stops (task U131).
- The music player picks a playlist or Loose tracks, plays it in order and loops, and saves `music.playlist` (task U130).
- `GET /api/music` lists one playlist per subfolder and serves `GET /music/PLAYLIST/NAME`, with every part checked (task U130).
- The bridge drops agents that left the roster from the parser index (task S37).
- The completed runs list keeps at most the newest 200 entries (task S37).
- A pinned run with no frame for 2 hours is unpinned in event history (task S37).
- A finished turn or a failed run's wake reads only the last 64 KB of its log (task S37).
- A run end reads runs.jsonl once for all orchestrators from where the last read stopped (task S37).
- The lane source checks an old log only when the watcher names it or every 10 seconds (task S37).
- The orchestrator list's read error shows in the chat beside the status line (task U128).
- A record time typed just before Settings closes reaches the live room, not only storage (task U128).
- The MCP server switches and Remove buttons are disabled while the Remove card is open (task U128).
- Test autocompact at 500,000 tokens across main and sub orchestrators and verify lanes and fresh harnesses compact themselves (task S34).

- The bridge lists an orchestrator's slash commands from the harness, the project and the user folders without starting a turn, and expands a custom command or skill before a turn (task U125).
- A `/` at the start of the chat draft opens its command list, with the arrow keys, Enter, Tab, a click and Escape (task U125).
- The chat handles `/compact [keep]`, `/new`, `/clear`, `/stop` and `/help` itself, never as a turn, and the `/` key that opens the chat leaves the box empty (task U125).
- The packed start test runs a lane dry-run and loads mr-agent from the unpacked pack (task S36).
- Evicted Claude sessions keep only resume fields, the map is capped at 200, and finished subagent buffers are dropped (task S36).
- Forgotten OpenCode sessions are dropped from the scan until reopened (task S36).

- An AGY tool call that ends with an error shows the end's label and error in the event log and the agent's callout (task U129).
- A folder keeps its cached card view until that folder's own content, drawn children or item ranks change, and a stale recent touch no longer forces a plan rebuild (task U129).
- This month's spend starts at local midnight on the first, as today's spend does (task U129).
- The camera's pointer drift reads the surface rect again after a page scroll, and still not on every pointer move (task U129).
- The callout crowd counts every working or queued agent, including one with no label (task U129).
- The AGY parser forgets a call's label once it has emitted that call's end (task U129).
- A failed lane pill reads that lane's newest record, not only the newest 20 records (task U129).
- The CONTROL count is a button of its own, so the keyboard reaches it and it opens Reviews (task U129).
- A click on the spend opens the Costs drawer and leaves an open one open (task U129).
- The empty room line goes away while any agent works, before its first run ends (task U129).
- On a reconnect the page asks the bridge for the tree since the newest version it holds (task U126).
- A failed manual Refresh in Reviews shows its sentence (task U126).
- A dialog holds Tab even when focus starts outside it or it has no focusable child (task U126).
- Changing the project or leaving the page stops a running `One lane per task` loop, and closing the Control drawer keeps it going (task U126).
- The Projects tab and the folder picker say `Not a git repository. Run git init here.` under a folder whose `git` is false, with a Copy button that copies `git init` (task S35).
- `doctor` and `up` read the project once with the reader `/api/tree` uses and print its file and folder count, or a failed-read sentence (task S35).
- An empty live room says why it is empty above the waiting card, and a replay never shows the line (task U124).
- Settings lists the saved key names with a delete card, and never shows a value (task U124).
- `opencode4` and `opencode5` are live lanes again, on the same DeepSeek V4.1 Flash model as the other OpenCode lanes.
- The MCP server list sends each server's env names and never their values, and a save or toggle that leaves env out keeps the saved values (task U121).
- Run tool asks on a card naming the server, the tool and its arguments, and the control client no longer confirms an MCP tool call by default (task U121).
- Escape closes a confirm card inside Settings without closing Settings (task U121).
- Escape closes the chat's model, effort or Compact card before it closes the chat (task U121).
- Confirm cards in Settings, the family tree, Build a team and the chat take focus and trap Tab through the shared dialog focus (task U121).
- Stopping a sub orchestrator re-reads that sub's chat at once, so its Stop button goes away (task U121).
- `up` stops with exit 1 when the project folder does not exist (task S33).
- `doctor` fails when the built viewer is missing and names `npm run build` (task S33).
- `doctor` warns when the project is not a git repository and says Source control stays empty (task S33).
- A passing `doctor` and `up` print `All checks passed.` and the next step to start a lane (task S33).
- The `up` block names the room's process id and port (task S33).
- `machine-room up` takes `--no-open`, and `machineroom --help` prints its own usage with the folder argument (task S33).
- `/api/health` lists `problems` for a missing root, a missing built viewer, the last tree read error and a stopped session source, and `ok` is false when there is one (task S33).
- The OpenCode session reader keeps its last error and `/api/health` names it as a problem (task S33).
- The architecture no longer promises a Detach button and its unused styles are gone (task U122).
- SearchSettings uses the page's client and is left out in a replay (task U122).
- Every effect, Beeps and Dance switch has an accessible name (task U122).
- The inspector keeps only the newest network answer and lets an offline event win (task U122).
- The lane editor offers Save only on a lane the owner made and says why otherwise (task U122).
- A failed family read shows the bridge's sentence and a failed count line (task U122).
- The inspector's folder list draws at most 200 rows and says how many more (task U122).
- The inspector says how many rows the folder card still holds and points at the folder card (task U127).
- A key saved by the quick form appears in the custom form's slot list at once (task U122).
- The music list read stops when the panel closes (task U122).
- A failed music start says which track could not play (task U122).
- Reopened Settings shows the track that is still playing (task U122).
- A lane row without a saved label shows the lane's own name (task U122).
- The confirm card for a lane move names every other sub that loses lanes or goes away (task U122).
- Drop the lock deletion clause from the room lock error sentence to match stale lock handling (task S31).

- A failed orchestrator chat save removes its temporary file instead of leaving it on disk (task S31).

- Remove the unused stopping flag and treat a turn with a successful exit and report as completed (task S31).

- A run started by a removed sub wakes the main orchestrator with a line naming the removed sub (task S31).

- A message from the main orchestrator to a paused sub clears the pause and starts a turn (task S31).

- Queued messages that exceed the prompt limit run oldest first and leave newer messages for the next turn (task S31).

- Changing sibling sub orchestrators leaves a running sub running and passes the new siblings without restarting (task S31).

- Sibling folders in the project list omit the current folder (task S32).
- The Claude session reader notices lane meta files written after the session file (task S32).
- The recent projects list omits skipped folders when read (task S32).
- The projects route reports git: true for a folder inside a repository (task S32).
- Record the failure when a queue throws before its first task starts (task S32).
- A runner that fails to start or dies by a signal writes a failed record (task S32).
- The pack holds runner scripts and pack-check verifies spawned scripts (task S32).
- A run that retries after the readiness sentence records the first run as retried (task S32).
- A lane merge from Reviews sends the git notice to open pages, as the git routes do.
- Give Claude subagent Task calls the task kind (task S29).

- A file read that names a directory emits a folder touch instead of a file touch (task S29).

- Send unparsed plain log lines as an error event when a run fails (task S29).

- AGY tool calls for MCP, tasks and schedules get distinct kinds and descriptive labels (task S29).

- OpenCode search tools touch their target folder and name it in the label (task S29).

- Raise the live lane source partial line limit to 8 MB (task S29).

- Anchor every branch of the parser failure pattern to a line start (task S29).

- An AGY step that ends ERROR ends its call as failed with the error in its label (task S29).
- A closed music response destroys its file stream.

- Recording files are written through temporary files and renamed atomically.

- Lane reviews run concurrently up to a small bound while keeping their order.

- Quiet OpenCode sessions are queried less often unless their session row moves.

- The assistant starts OpenCode with a detached process group off Windows so its time limit stops child processes too.

- A new file appends to the cached file list and rebuilds only its own folder's card plan, so one new file at 200,000 files costs a few milliseconds.
- The card frame loop walks its map in place and builds a class string only when a card's class inputs change.
- Folder strings reuse each link's cached endpoints until a card moves.
- The pointer hover reads the lens rectangle once per resize instead of on every move.
- `layoutRing` walks its folder queue with an index instead of shifting it, so a deep folder chain lays out in one pass.
- `makeTree` builds its folders by walking the sorted prefixes of the file list, so a 200,000-file tree costs less to load.
- A red tray in the live lens keeps this page session's failed runs and tool calls, newest first, until Clear or the lane ends a run well, and a click inspects the agent (task U119).
- A yellow count on the Control button shows lane branches with commits ahead and opens Control on Reviews, and the Orchestrator button counts pending proposals plus orchestrators that wait for the owner (task U119).
- The live transport shows today's and this month's spend just left of the context ring, summed over the lanes, and `lane-costs` now sums each lane's spend by the local calendar day (task U120).
- The live transport shows a compact pill per lane that is working, queued or failed in its last run, with its task, minutes and queue step, and a click focuses and inspects that lane (task U120).
- A new branch whose name differs from an existing one only by case is refused on every platform, not only on Windows.
- Reviews read each lane's last run from the bridge's own runs folder, not the default one.
- A hunt that ran 464 real run logs through the parsers (task Q30).
- `mr-agent`'s shell tool stops the whole tree on Linux too, since `exec` dropped its process group.
- The history audit no longer reads punctuation after a key name as a key.
- List the fixes and features left for later under Later work in `AUDIT-2026-11-SUMMARY.md`.
- A compact that fails keeps the session, its summary and its context use and says `The compact failed. The session is still open.` (task S26).
- A lane run that ends while the orchestrator is paused keeps its room message and runs when the room resumes (task S26).
- The last 200 reported run ends survive a restart, and a repeated end adds no second chat line (task S26).
- A long queued turn keeps the messages that do not fit in its prompt and runs them in the next turn instead of dropping them (task S26).
- Deleting the open conversation clears its messages, its waiting queue, its session and its summary (task S26).
- A stop that lands after a turn's child has exited well keeps the reply and records the run as not killed (task S26).
- A sub removed during its turn is stopped, saved idle and restores idle when it is added back (task S26).
- A model or effort change is refused while a turn runs, so the turn keeps the model it started with (task S26).
- A new or opened session is refused while messages wait, and a conversation with no owner line is archived rather than destroyed (task S26).
- A sub is rebuilt when its list of siblings changes, so its instructions name the other subs (task S26).
- A room turn held by the 30 turns an hour cap starts when the oldest turns fall out of the hour (task S26).
- An approved proposal whose ladder write fails removes the new lane again and keeps the proposal (task S26).
- A chat file that could not be written reports its error in the chat answer and the message response, and the next save retries it (task S26).
- The Chat tab says its conversation list is unavailable when the bridge refuses the read, instead of loading forever (task U117).
- F, T, 0, [ and ] no longer reach the room while the Control drawer or another panel is open (task U117).
- The player no longer writes a music flag that nothing reads, and the saved sound settings drop it (task U117).
- The web search key hint says the slot is empty until this form saves a key in it (task U117).
- The live tour points at the Settings button in the menu row, and the replay guide no longer names Attach (task U117).
- The folder picker keeps Close and Escape from cancelling the reload while a folder is opening (task U117).
- The autocompact save card says whether it is turning autocompact on or off (task U117).
- The plus on a lane adds it to the checked lanes, so the sub orchestrator card keeps the whole selection (task U117).
- Meters, Team and Tasks say when a manual Refresh failed instead of leaving the old numbers on screen (task U117).
- Record time saves on Enter and when Settings closes without a blur, so a typed value is kept (task U117).
- An endpoint save, delete, model refresh or quick key that lands but cannot reload the list says so, apart from a refused write (task U117).
- The custom endpoint form is locked while its Save card is up, so the card and the call carry the same values (task U117).
- Remove on an MCP server asks first, on a card that names the server and says its command and settings are lost (task U117).
- The Build a team card and Add sub orchestrator stop with a sentence when the ladder changed while the card was open, instead of creating a different team (task U117).
- A chat read keeps the newest answer, so an older poll that answers last cannot drop the message the owner just sent (task U117).
- The control client drops its two backup methods and their request limit, since the bridge has no backup route (task S28).
- The kept history stays at 500 frames even when every frame is a run start, and a pinned start survives while an unpinned frame can go (task S28).
- A lane run that starts or ends from a terminal sends the runs notice, so Reviews and Dispatch reload (task S28).
- The Agents list carries each lane's model, so the Agents tab shows it (task S28).
- A file added between the page's tree read and its stream connect reaches the page at connect, and a reconnect resumes after the last frame the page saw instead of replaying the history (task S28).
- A key after a dash or an underscore is masked whole, and the split masker holds the same key head the mask looks for (task S28).
- `worktrees --clean` treats a lane as running while either the run or its harness child is alive, and keeps a worktree that holds an ignored file besides `node_modules` (task S27).
- `worktrees` reads the runs folder from `MACHINEROOM_RUNS`, as the bridge and the lane source do (task S27).
- `--stop` keeps a lane's lock when a process could not be stopped or a newer run took it, and a project run's lock names its project folder so its stop no longer touches the lane worktree (task S27).
- A run's normal end stops only its own descendants, so an editor opened on the lane worktree survives (task S27).
- `prepareWorktree` refuses a detached worktree with commits the project's head does not have, instead of stranding them (task S27).
- A queue checks the lane's command line before it makes its branch, goes back to the start branch with a failed record when it throws, and records `exitCode: 1` and `queueStatus: failed: tests` for a task whose tests fail (task S27).
- A harness that fails before its first tool call in under a minute prints its failure sentence and marks the record `startFailed`; one that printed the readiness sentence is retried once (task S27).
- The git switch, branch and review merge take one repo-wide write lock, and a merge invalidates the git state (task S27).
- A lane name must be one safe path component, so `../escape` and a name with a space are refused before a worktree or a branch is made (task S27).
- `bump` writes the three version files through temporary files and puts back what it wrote when a later write fails (task S27).
- `review-lane` reads the branch as one commit sha for every check and the merge, refuses only a name git refuses, and fails when the branch moved (task S27).
- A lane's last run in the reviews answer is found in every record, and a branch create whose name differs only by case answers `That branch already exists` (task S27).
- Four more bug hunts of the panels, the orchestrator, the runner and the page against the bridge (tasks Q27, Q28, Q29 and Q31).
- The page commits a snapshot only when a field it reads changes, so a paused replay makes no render and a quiet live room commits once a second for its clock, while a new log line and a status change still show (task U115).
- The ORCHESTRATOR button and `/` scroll to the conversation and focus its input at 900 pixels and wider (task U115).
- The waiting card names where the conversation is at 900 pixels and wider (task U115).
- The working count in the lens corner counts every top-level agent, the orchestrator and each sub included (task U115).
- The room's orchestrator list serves the HUD and the chat, which no longer poll separately, and the target brief effect has its dependency list (task U115).
- The room and HUD key handlers return at once when another control already handled the key, so a drawer tab keeps its arrows and a key on a review row's Merge stays there (task U114).
- A `One lane per task` split run stops from a Stop button on its card, or on the progress line after the card closes, before the next task starts, and the card says how many started while the runs already started keep running (task U114).
- Help, the setup card, the folder picker and the sidebar confirm move focus in on opening, hold Tab and Shift+Tab inside, and give focus back on closing through the drawer's shared `useDialogFocus` helper (task U114).
- The event log follows a new line only while it was already at the bottom (task U114).
- The health popover is a group rather than a dialog, so the room's keys keep working while it is open (task U114).
- The review row's expand action is its own button beside Merge, so a key on Merge no longer opens or closes the diff (task U114).
- A test checks that the Settings button's `aria-controls` names the settings panel it opens; the id was already on `Settings.jsx` (task U114).
- A folder card of any size lists every item by scrolling, with no spread that overflows the call stack at 200,000 items (task U116).
- A card keeps a path to index map, so the strip and the camera hold find a row without a scan per frame (task U116).
- Folder links are built when the layout changes and the parent map is reused, not rebuilt for every working agent on every frame (task U116).
- The touch log keeps at most 2000 paths with 50 touches each and drops the least recently touched path (task U116).
- A finished subagent leaves the state 7.5 seconds after it ends on replay time, so a seek draws the same room, and `retired` holds no finished child (task U116).
- A card that leaves forgets its home, so `homes` holds only the drawn cards (task U116).
- The internet sphere computes its phases and swings once and only reads them per frame (task U116).
- An equal ladder leaves the hub geometry and a run pulse alone, so the 60 second poll no longer cancels a glow (task U116).
- A subagent's home follows its parent's home when the ladder or roster moves it (task U116).
- A family label change redraws the name sprite above the agent as well as its callout (task U116).
- Delete `rowMark`, `rowNote`, `cards.onPath`, `cards.moving`, `agents.hubCenter`, `followFocus.end` and `cardClickEndsFollow` with their tests (task U116).
- The parser, file index, review and log checks resolve subagent lifecycles, clear finished labels, share unquoted brief paths and reject broken tool lines, while dead mock writes and the record-events script are removed (task Q26).

- The bridge's process, write and read faults (task S25): an orchestrator stop with no Origin needs its token; the assistant runs OpenCode with `--standalone` and stops its tree on a time limit; opening a project answers 409 while a lane run is open; every saved settings file goes through a temporary file that does not stay behind; reviews read `runs.jsonl` once a request and costs reuse the read until the file changes; idle Claude sessions leave the second by second check; OpenCode sessions forget their rows an hour after they go quiet and prepare their queries once; `mr-agent`'s shell tool stops the whole tree on its time limit; a closed music response stops its file stream.
- A full audit of the engine, the page, the bridge, the logic and the design, ranked and checked in `AUDIT-2026-11-SUMMARY.md` (tasks Q20, Q21, Q23, Q24 and Q25).
- The scrolled menu strip curves with the lens and no longer covers the top of the lower half.
- The architecture, README and guides agree with the code again: the layout lists every current file, the candidate and recording steps name the real commands, the probe counts match, and the finished plan items are gone (task Q22).
- A replaced menu or transport and a control that grows wider schedule a seam measure from the `.hud` parent and the measured controls, while a clock tick writes no pose (task U113).
- The session eviction test allows 25 seconds for its turn and a `waitIdle` timeout names the state and the call count, since the one failure could not be reproduced and its cause is not known (task T32).

- A focused agent is forgotten when follow starts, on a click on empty space or a card head, and when the git tree is inspected, so an agent that later leaves the roster no longer resets the camera or ends a room-wide follow, and its row is cleared only when the inspector names it (task U112).
- A fit that moves the overview goal during the park turn rebases the turn's start, so the view stays continuous and ends at 2200 ms, and park fits the cards left after it clears the selection (task U112).
- A detached checkout draws its trunk from the commit it stands on and keeps that head yellow, a branch that forks from another branch starts beside that branch's commit, and leftover commits are placed oldest first (task U110).
- The idle view arms its 60 second timer again when the live link returns or the page becomes visible, so it starts without new input after a disconnect or a hidden page (task U109).
- Source control selects a folder when an uncommitted path ends in a slash, gitGraphRows joins an existing parent lane, trims trailing empty lanes and follows the rows, and mock gitState answers changes and changeCount (task S24).

- Review the U107, U108 and S22 audit fixes in `docs/agents/AUDIT-2026-11.md` (task Q19).
- A card with more than 60 items draws only the rows in its scroll window plus four on each side, between two spacers that keep the scrollbar's height and position, and redraws them on the list's scroll event, with every mark, flash and inspected row read from its path when drawn (task U111).
- At 900 pixels and wider the scrolled menu paints its black through a `::before` as tall as the menu plus `--lens-bow`, behind its children and with no pointer events (task U111).
- The seam effect observes the menu, the transport and the lens once each, measures at most once an animation frame, ignores changes inside the log dropdown, band list and health popover, and writes `--seam-y` and `--seam-r` only when a pose changes (task U108).
- The compass tapes keep their yaw and pitch in a memoised `LensCompass`, fed through a ref from `beforeFrame`, so a turn re-renders only the two tapes (task U108).
- The git route resolves its checkout root through git rev-parse, includes detached commits, guards concurrent writes and status failures with 409, and drops stale in-flight cache writes (task S22).
- The park return keeps its 2200 ms turn and its eased yaw and pitch when a fit changes the overview target or distance during it, and the rig eases to the new goal (task U107).
- The inspected row follows the inspector, a second click on it keeps it, a click on the git tree or another card clears the selected folder, and a lost card or a removed held agent releases the hold, clears the row and closes an inspector that named it (task U107).
- The ARCHITECTURE guide describes the horizontal git tree timeline and notes that only below 900 pixels does the transport border turn red while disconnected (task T31).

- The band outside the curved lens seam is plain black, with the vignette and grain clipped to the curve and the lens frame's inner glow gone, and at 900 pixels and wider the menu row and transport are transparent until the page scrolls under the menu (task U106).
- The lattice draws one layer above the hub at `+LATTICE_STEP` and one below at `-LATTICE_STEP`, with vertical lines that stop at them and no layer anywhere else (task U106).
- The camera's furthest zoom drops from 26000 to 8000 units, so the wheel, the Zoom rail and `fitView` stay inside the lattice (task U106).
- Add `docs/agents/AUDIT-2026-11.md`, the co-orchestrator review of the unpushed work from U96 to U105 and `server/git.js`, with three proposed backend briefs (task Q17).
- At 900 pixels and wider each menu row and transport control follows the bowed lens edge through the pure `seamPose` and the `--seam-y` and `--seam-r` set from its own centre, while the dropdowns, the scrubber and the lower half stay level (task U105).
- A folder card's name draws at the card's own font size and shrinks and grows with the card, with no 11 pixel minimum (task U104).
- After a minute with no input at 900 pixels and wider, the room turns slowly around the hub and the menu row, transport, rails and lens corner text slide away until the next pointer, wheel, key, scroll or touch (task U102).
- Returning to the room clears the inspected row, the selected folder, the pins and the popped folders, and closing the inspector clears the row and the folder but keeps the pins, the popped folders and the camera (task U99b).
- The faint lattice stops two floors under the hub, at `-LATTICE_STEP` and `-2 * LATTICE_STEP`, and draws nothing lower (task U103).
- A double click on a folder card holds the camera on that folder and opens its inspector, the selected folder carries a solid yellow border and glow, and an agent's folder and file carry faint yellow stripes instead of a dashed outline (task U99).
- The lens's top and bottom edges bow inward again, the room is clipped to the curve, the compass tapes follow it, and the top middle label, the waiting card and the clock move past the bow while the straight menu and transport borders go (task U101).
- The git tree runs horizontally under the root card as a timeline, oldest commit left and newest right, with other branches fanning out below the trunk and branch name labels above their tips (task U100).

- A drag or double click in the lens no longer selects text; the waiting card and the inspector stay selectable.
- A folder below the root draws at most 10 child folders as cards, the ones with the most files, and a clicked folder caps its children the same way, while the root keeps every folder (task U96).

- A clicked card row drops the old path line and carries a yellow highlight instead, and still opens the inspector (task U96).
- The park return from a double click, `0`, Escape and Center eases yaw, pitch, target and distance over 2200 ms (`PARK_EASE_MS`), takes the whole turn nearest the current yaw, ends on a drag or a zoom and still jumps under reduced motion (task U98).

- Chromatic aberration is centred on the middle of the lens, with a map square the size of the lens diagonal, so a low strength keeps a steady fringe however far the camera moves from the ring (task U98).
- The project's git tree hangs beneath the root project card with the newest commit at the top, follows the card's bottom as it grows or pops, and takes a single click or a double click through a hidden hit box (task U97).

- `GET /api/git` reads `git status --porcelain -z` into `changes`, at most 200, and `changeCount`, and `dirty` comes from the count (task U97).

- The inspector gains `Source control`, with the branch, `Changes N`, the changed paths and their status letters, and a commit graph drawn from `gitGraphRows`, read on open, every 10 seconds and on a `git` notice (task U97).

- `Show the tree` opens the Source control panel as well as holding the camera on the tree (task U97).

- The inspector clears the lens clock, follows the connection when the window goes offline, closes on Open chat, and below 900 pixels is opaque and hides the floating chat while it shows.

- `GET /api/file` serves a read-only preview inside the project root, with the page Origin check, the real path check, refused `.git`, `.worktrees`, `.env`, `.pem` and `.key` names, a binary answer, a 256 KB cut and masked keys (task S21).

- `GET /api/network` checks the connection over a cached TCP connection to 1.1.1.1, at most once every 30 seconds while pages ask, and sends a `network` notice on a change (task S21).

- The control client and the mock gain `fileInfo` and `network`, with the mock reading sample files (task S21).

- A click on an agent, a folder, a card row, a file or the INTERNET sphere, or the `machineroom:inspect` event, opens the inspector inside the lens at its right edge, or in the dock's column below 900 pixels, and holds the camera on the object like a card hold; it shows the agent rows from `agentContext`, the state word, the folder explorer from the whole file tree, a plain file preview with its touches, and the internet connection and agents on the web (task U94).

- `isOnlineCall` marks a web, shell or MCP tool call that reaches the network, every such call draws a steady blue `#2a9dff` hairline with a few small packets between the agent and the INTERNET sphere while the yellow file tunnel stays, and `room.setOnline(false)` turns the sphere red with `NO CONNECTION` and adds the DispatchPanel confirm line for a lane whose model is not on a local endpoint (task U95).

- The project's git tree stands above the INTERNET sphere from `client.gitState()`, with the current branch's first parent chain as the trunk, other branches leaning out in name order, the current head in `#e5ff00` and at most 12 branch name labels; `room.setGitState` rebuilds it only when the sha list or the current branch changes and `room.focusGitTree` holds the camera on it, with pure tests for the layout, the rebuild and dispose (task U93).

- The Projects tab opens with a Repository section that shows the current and local branches, switches a branch or makes one after a confirm card, marks the switch blocked by uncommitted changes or a worktree, and dispatches the git tree event (task U92).

- `GET /api/git`, `POST /api/git/switch` and `POST /api/git/branch` read the project's branches and commits, switch branch and make a branch, with the client methods and the mock (S20); AGY ran out of credits before committing, so the orchestrator finished it.

- The H20 test counts stopped leftovers only on Windows, since a Linux orphan has init as its parent and CI failed on it; the limit is named in ARCHITECTURE.

- One hand-made DOM, `tests/helpers/uiDom.js`, serves every UI test; `tests/helpers/handDom.js` and the copies inside the UI test files are gone, and every test moved to it without an assertion change (task T29).
- Room and lane locks treat a holder as stale when created after the lock file, and stopLane passes its injected list and kill down to stopDescendants and stopLeftovers (task Q16b, V11 Z5 and Z8).

- The orchestrator keeps waiting sub and room messages across restarts, ignores session reader runs, wakes the main orchestrator for runs from removed subs, deduplicates reopened runs, and retries failed state renames on EPERM or EBUSY (task Q16a, V11 Z3, Z4, Z6, Z7, Z9).

- A chat button or sub chip opens the orchestrator chat on a narrow window and closes the sessions overlay, from a listener in Hud, with `tests/chat-open-ui.test.js` (task U90, Z1).

- The conversation preview keeps the newest click by request ticket, so a slower answer or failure from an earlier conversation cannot replace it or clear it, with `tests/sidebar-preview-ui.test.js` (task U90, Z2).

- `AutocompactInput` keeps the fields the owner edited when a poll returns and takes the server values for the fields they did not edit, with `tests/autocompact-draft-ui.test.js` (task U90, Z5).

- The Team tab names a sub whose read failed instead of `Nothing said yet.`, and a synchronous read error becomes a shown error, with `tests/team-read-ui.test.js` (task U90, Z9).

- The issue thread drops a late answer for another issue, and TasksPanel keys it by the issue and checks the control target's ticket, with `tests/issue-thread-ui.test.js` (task U90, Z10).

- The Projects tab offers Open folder only in a live room, with `tests/sidebar-preview-ui.test.js` (task U90, Z12).

- The version 10 audit marks Z1, Z2, Z5, Z9, Z10 and Z12 fixed at 0.1.402, and the shared hand-made DOM helper is in `tests/helpers/uiDom.js` (task U90).

- The One lane per task run keeps its progress outside DispatchPanel, so closing or reopening the panel does not stop the confirmed runs, shows what is still starting, and refuses a second start (task U91, Z3).

- FamilyTree and FamilyTeam read the ladder again when the owner presses the confirm button, so a sub added while the card was open is kept (task U91, Z4).

- Assistant owns its drag listeners in an effect and ends the drag on Escape, so a closed terminal does not save a new position or follow the pointer (task U91, Z6).

- A change to the quick key field closes the Direct API confirm card, so the key that is saved is the one in the field (task U91, Z7).

- The MCP, web search and Direct API first reads turn a synchronous client throw into a rejection, so the section shows its error and leaves Loading (task U91, Z8).

- A client without the methods a drawer panel needs shows a plain sentence or hides its tab instead of a raw TypeError (task U91, Z11).

- The plan's Next section names what is open (the owner's P4, the live room by eye and the open audit findings), the README names the Settings section Direct API and sends the owner there for a key, and the orchestrator guide names the OpenCode service hazard that a killed session without `--standalone` leaves running (task D17).

- The version 10 audit reads every handler and effect in `src/ui` and `src/ui/panels` and records twelve findings, from a sub chat button that does nothing on a narrow window to a project queue that keeps starting runs after its panel closes (task A10).

- A lane whose harness has exited or printed its final result waits 30 seconds for close, then stops leftover processes, destroys pipes and finishes with the harness's exit code, killed false and a note on the record (task H20).

- Check a real compaction and a real OpenCode session on OpenCode with DeepSeek V4.1 Flash, verifying autocompaction and session stream events (task L8).

- `tests/run-lane-stop.test.js` checks that a stopped run is gone instead of that `--stop` names it, because a run can finish by itself once its harness dies (task T28).

- Ten full runs and 44 loaded run-throughs with a temporary kill and git log found no `taskkill` that named a `git` and no failed `git` beyond the tests' own expected exit 1 and 128, so the T26 failures remain unexplained (task T28).

- Audit the backend since version 9 across process trees, lane locks, orchestrator wakes, crash recovery and test seams (task A11).

- The orchestrator chat's start card names the orchestrator's harness, so an OpenCode or Direct API orchestrator no longer reads as Claude, and it says the Direct API uses no subscription (task T27).

- `tests/no-undefined-names.test.js` fails when a `src/ui/*.jsx` file calls a `setX` function it does not declare or import, the fault that left Send stuck on `Sending` (task T27).

- A one-time ESLint scan with only `no-undef` and `react/jsx-no-undef` over `src`, `server`, `scripts` and `bin` found no other undefined name (task T27).

- The prompt test skips its literal `undefined` check for the T27 brief, whose own text uses the word (task T27).

- The orchestrator chat clears `Sending` as soon as the bridge accepts the message, runs the chat and list reads after it without holding the button, and shows the existing error sentence when the send gives up; the leftover call to the removed `setProblems` no longer stops a send before it starts (task U89).

- The main orchestrator's chip and callout rise 240 units when a sub exists, so the main's name stays clear of a sub's shape from the overview at any heading (task U88).

- On Windows `stopLane` stops a lock's process id only when it was created no later than the lock file's last change plus 2 seconds, and `descendantProcesses` and `leftoverProcesses` ignore a parent created after its child (task H19).

- Check a lane using an MCP server and a real ACP agent on OpenCode with DeepSeek V4.1 Flash, verifying tool calls and file changes (task L6).

- The `git` helpers in `tests/run-queue.test.js` and `tests/run-lane.test.js` name the exit status and signal when stderr is empty, so a silent failure says what happened (task T26).

- The project review merge test names the bridge's answer when the status is not 409, and the branch changes test names a null result, so the next silent failure says what happened (task T26).

- `killTree` leaves an exited child alone on Windows, because `taskkill /T /F` on its old process id could stop an unrelated process that reused it, which failed a `git rev-parse` in another test thread with no error text.

- Endpoints lock preset providers to their base URL, quick endpoints repoint when their key slot is shared, and family readKeys reads both map and list shapes through a shared key reader (task Q15a).

- The run and wake fixes from the version 9 audit: an orchestrator token with no sector gets 403 on a lane run (Y2), a failed run's log is read only when it resolves inside the runs folder (Y3), a run the page starts with no `startedBy` on a lane a sub's sector holds is credited to that sub (Y5), and a Direct API lane or turn gets the bridge's `MACHINEROOM_API_KEY`, `OPENROUTER_API_KEY` and `MACHINEROOM_API_URL` only when its model names no saved endpoint (Y6) (task Q15b).

- OpenCode lane runs and orchestrator turns pass `--standalone` so their private server stops with the process tree when killed (task H18).

- A sub or main orchestrator reply of NO_REPORT shows in its chat as No new report., and a sub reply skips posting to the parent and waking it (task O26).

- Sector names sit outside the hub ring, just inside the start of their arc, clear of the parked agents from the overview (task U87).

- The root card sits 240 units below the hub plane, so the ring's projected front edge stays above its name row at the overview pitch (task U87).

- `docs/agents/CHANGELOG.md` groups every entry under the version its commit names, newest first, and keeps the lines since 0.1.401 under Unreleased (task D16).

- Audit the Direct API keys and the orchestrator wake rules at 0.1.401, finding key leakage risks on endpoint base URL spoofing, deleted sub sector bypass, path traversal in run logs, wake rules on uninitiated orchestrators, and key inheritance (task A9).

- The AI guides point to `docs/agents/ARCHITECTURE.md` as the one authority, its new Documents section lists every file in `docs/agents`, the Paperclip notes moved to `docs/agents/history/`, and the README and the lane facts in `ORCHESTRATOR.md` and `HOUSE-RULES.md` match the code (task D15).

- Below 1100 pixels the lower half's right column narrows to `clamp(200px, calc(40vw - 160px), 280px)`, from 200 pixels at 900 to 280 at 1100, while the sidebar keeps its U84 width, so the conversation keeps its room (task U86).

- At 900 pixels and wider a log line moves a file path to its own line before it breaks it, breaks a longer path after a `/` (a `<wbr>` after each slash in `EventLogBody`), and the agent column fits `CLAUDE CODE`, so a file name and an agent name stay whole (task U86).

- Between 641 and 899 pixels wide the lens is `max(360px, 58vh)` again, so on a 768 by 1024 tablet the dock gets its rows and the transport sits inside the window; 0.1.388 had set the root `--lens-h` to fill the window for 900 pixels and wider, and narrower screens took it too, leaving the dock 32 pixels with the transport half off screen (found in the eye check).

- A run record takes its cost from the harness whenever the harness reports one, so a Direct API lane records the `total_cost_usd` its result line carries instead of nothing; the report total stays the fallback (found in the mixed team test).

- A failed orchestrator turn with no reply now says `The orchestrator stopped: LINE` with the last non-empty line of the turn's stderr when the harness error finds none, masked with `maskKeys` and cut to 300 characters, instead of only `exit N`; the last 4 KB of stderr stay in memory and nothing more is stored, so a Direct API turn that could not reach its endpoint names it (O25).

- A lane run whose record names an orchestrator in `startedBy` wakes that orchestrator even before it has a goal, so a sub whose lane the main started (O24) still reviews and merges it; a run with no `startedBy` still waits for an orchestrator that has been given work. Found in the Direct API team test, where both subs stayed silent after their lanes committed.

- An orchestrator turn passes `MACHINEROOM_RUNS` with its own runs folder to its child, since `childEnvironment` drops it, so a Direct API turn finds the endpoints and keys of a room whose runs folder is not the default one.

- `scripts/mr-agent.mjs` uses the saved endpoint its model id names (`NAME/MODEL`) when no `--endpoint` is given, so an orchestrator turn on the Direct API reaches its endpoint and key; the first Direct API team turn stopped at once with `exit 1` because only lane runs passed `--endpoint`.

- `GET /api/harnesses` gives the Direct API the same model list as its model route, so the Add child form no longer starts on a built-in model the key never listed, and each endpoint model is labelled by its full `NAME/MODEL` id instead of `MODEL (NAME)`, which the pickers doubled (found checking U85 in the test room).

- The Direct API counts as available for Add child, the orchestrator ladder and a harness change once an endpoint is saved, an endpoint saves up to 1000 models, and `POST /api/endpoints/quick` saves a provider key and loads its endpoint models in one step (task H17).

- The machineroom model list is the saved endpoints' `NAME/MODEL` list once any endpoint exists; without one it falls back to the built-in models only with `MACHINEROOM_API_KEY` or `OPENROUTER_API_KEY`, and says `Add a Direct API key in Settings first.` otherwise (task H17).

- Settings gains a Direct API section with a quick provider key form behind one confirm card, a row per endpoint with Refresh models, Replace key and Delete, and the custom endpoint form folded under Custom endpoint (task U85).

- `client.quickEndpoint` posts `{ provider, key, confirmed }` to `/api/endpoints/quick`, and the mock saves the slot and endpoint and answers three models (task U85).

- The family tree's Direct API choice lists endpoint models as `NAME/MODEL` labelled `MODEL (NAME)`, drops the key slot and Add key form, offers Open Settings when no endpoint exists, and names the `machineroom` harness Direct API everywhere (task U85).

- Web search saves the Tavily and Brave keys in slots named after the provider through `client.setKey`, behind its own confirm card (task U85).

- `POST /api/control/runs` credits a lane that a sub's sector holds to that sub when the main orchestrator starts it, with or without `startedBy`, so its end wakes the sub; a sub's token may still name only itself (task O24).

- The orchestrator guide tells the main not to message a sub only to thank it or confirm a result, since every message starts a turn for the sub and its reply starts one for the main (task O24).

- A room message, a sub report or a lane wake starts a turn once the orchestrator has been given work (an owner message, or an order from the main for a sub), not only once it has a session id, so an orchestrator on a harness that runs fresh each turn (AGY, Hermes, ACP, the machineroom harness) and one whose session was just compacted still wake. Found in the live AGY team test.

- The orchestrator guide keeps the orchestrator to the project, its scratch folder and the run records; in the AGY team test the main orchestrator read the bridge's command line, the owner's test scripts and MachineRoom's source before it acted.

- An orchestrator's turn fills `{{SCRATCH}}` with `<runs>/scratch-<id>` and makes that folder before the turn, so its task, run, ladder and goal files no longer pile up beside `runs.jsonl` (task O23).

- A sub orchestrator's instructions say its reply is its report, ended with its turn, and never a POST to `/api/orchestrator/messages` (task O23).

- The orchestrator guide reads lanes from `{{BRIDGE}}/api/lanes`, starts only the active ones, and sends each goal to a sub once (task O23).

- `opencode4` to `opencode10` are retired in `docs/agents/lanes.json`: the owner cut OpenCode to three lanes to spend less.

- A project run records the folder's branch when it ended on another branch and the commits made during the run, from `git log --oneline START..HEAD`, and a queue task's record is written after its commit so the room names it (task L5).

- A failed turn with no reply says why and a failed lane run wake adds Error: MESSAGE when its log has one, from the pure failure helper on the OpenCode and Claude Code descriptors (task O22).

- `runsFile()` and `outcomesFile()` in `server/runs.js` follow `MACHINEROOM_RUNS`, so the run route, the costs, the tasks and the reviews read the same runs folder as the lane source. Before, a bridge with a custom runs folder refused its own owner-made lanes with `Choose a lane from the list.`; the tests that moved `TEMP` now set `MACHINEROOM_RUNS` too.

- After a restart, the first resumed OpenCode turn of an orchestrator carries its new bridge token. OpenCode gets the instructions only in its first message, so a resumed session kept the old token and every bridge call was refused.

- An order from the main orchestrator starts a sub's first turn. Before, a message that was not the owner's started a turn only when a session existed, so a new sub kept the order and never ran.

- An orchestrator runs the program of its current harness: after a harness change from Claude Code to OpenCode the main ran `claude` with OpenCode's arguments and stopped with exit 1; it now takes the program from the lane of that harness.

- The room passes the hub the keys of the agents working in its state, a sub orchestrator and its lanes included, and calls `setWorking` only when that set changes, so a sector's arc lights while its team works and returns over 1 second (task V44).

- The main orchestrator's and each sub's terminal chip sits on the side away from the hub centre on screen, with a small dead band, while lanes keep their side (task V45).

- The lower half gives the sidebar `clamp(280px, 22vw, 340px)`, so a family tree label has its own first line above the state word and `harness Â· model Â· effort` (task U84).

- The main orchestrator lists only the eligible active lanes it leads, leaving out retired lanes, lanes a sub claims, and every lane when no choice is made (task O21).

- The cyan console above an agent shows its address as a link in its label that opens in a new tab and leaves the agent unselected, and the dock offers `Open ADDRESS` when the console has one (task U83).

- Enabled MCP servers pass to Claude Code and OpenCode lane runs and orchestrator turns through temporary config files (task H16).

- A ladder save sends the `agents` and `family` notices, so a new or removed sub shows in the room, the family tree and the waiting card at once instead of after the next minute read, and the waiting card counts the refreshed live roster.

- The recent projects list skips temp folders, lane worktrees and runs folders, drops missing folders at most once a minute, and POST /api/projects/forget removes an entry (task O20).

- Vitest setup file `tests/helpers/isolate.js` isolates `MACHINEROOM_RUNS` under the test temp root so tests never write the owner runs folder (task T25).

- A project with no active lane choice starts with every lane off, `/api/lanes` answers `chosen: false`, `/api/agents` lists no worker lanes, and `POST /api/control/runs` refuses a lane run until lanes are picked (task O19).
- On a project with no lane choice, `/api/agents` still lists a lane while it has an open run, so a lane started from the command line shows in the room (task O19).

- `subPrompt` lists a sub's sibling subs by id and name and says to ask the parent to pass a message to another sub, while its lanes report when their run ends (task O18).
- The bridge passes the ladder to `subPrompt`, so each sub's instructions name its siblings (task O18).
- `ORCHESTRATOR-AGENT.md` has a `Talking to your subs` part, and `HIERARCHY.md` has a `Who talks to whom` table (task O18).
- A lane's faint grey line runs to its sub orchestrator when the ladder puts the lane in one, and `lineParentKey` picks that parent and falls back to the main, while `setLadder` re-aims the lines in place (task V40).
- The sidebar's Agents tab has `Build a team`, which previews `Team 1`, `Team 2` and their lanes, then saves the ladder and each new label after a confirm card (task U81).
- Packets fly in a straight line between two agents when one talks to another, white for orders, reports and wakes and yellow for a dispatch (task V41).
- The transport shows a compact chip per sub orchestrator after the main state word, with its name and a state dot, four at most and then `+N`, and a click opens that sub's chat tab in the conversation through the `machineroom:open-chat` window event (task U80).
- The terminal chip title, the callout title and the HUD agent list show the owner's family labels, with a sub's `sub-ID` key, and a child chip keeps `PARENT > NAME` with the parent's label (task V42).
- The orchestrator chat's Team tab merges every orchestrator's messages by time, tagged with where and who, opens an orchestrator's tab from a line, and marks a message from the main in a sub's chat (task U79).
- The bridge sends an `orchestrator.message` frame when the main orchestrator orders a sub, a sub reports back, an orchestrator dispatches a lane run or a run end wakes an orchestrator, and the room reads it as one dim `agent.message` log line (task O17).
- The family tree shows the main and each sub orchestrator's state word and a chat button that opens its chat, and a working lane shows its short task (task U82).
- A sector with one lane parks it at the middle of its arc under its sub, and two or more lanes spread evenly inside the arc with the same gap at each end; `sectorLaneAngles` is pure with tests for one lane, three lanes and an empty sector (task V43).
- The hub's `setWorking` brightens a sector's arc to full white while its sub or one of its lanes works and returns it over 1 second when none does, at once under reduced motion, and leaves the rest of the ring as it is (task V43).
- Above four agents at work, only the focused agent, the agent under the pointer and the two that started work most recently keep the full callout, and the rest show the name block alone (`fullCalloutKeys`, pure, with tests; task U123).
- A bulk folder such as `node_modules`, `dist` or `vendor` stays one closed card with no child cards until an agent touches a path inside it, a pin names it or the owner clicks it, and the child folders a card draws rank by focus, recent touches, changed files and then file count (task U123).
- P420: A harness's model list command comes only from an indented subcommand line, and a harness with no list command answers its static models without an error.

## 0.1.400

- The retired lane dry-run test passes `LOCALAPPDATA` to the runner, so the Hermes lane's `%LOCALAPPDATA%` program path expands on a Linux CI runner (task Q13).
- `run-lane` lists the harness's descendants before it stops the harness on a signal, the time limit or `--stop`, and stops them after it, so a detached grandchild on Linux cannot outlive the run (task Q13).
- `descendantProcesses` in `server/processTree.js` lists the processes whose parent chain reaches a root pid, with tests for the pure helper (task Q13).
- The two `run-lane` dry-run tests use a temp `MACHINEROOM_LANES_FILE` whose lanes sit under the checkout's own `.worktrees`, so they no longer depend on where the checkout lives (task Q13).
- The queue branch test gives its temp project a git identity in its own config, so the queue's commit works on a CI runner with no global `user.name` (task Q13).
- The `--stop` test accepts a null exit code for a run killed by a signal (task Q13).

## 0.1.398

- A single `--task` with `--worktree` runs as a queue of one, so its work is committed on the queue branch when the project's tests pass instead of left in a detached worktree, and `ORCHESTRATOR-AGENT.md` says so (task U78, A6).
- A queue run writes its branch to `branch` as well as `queue` in `runs.jsonl`, so `--list` and `npm run outcome` find it (task U78, A9).
- `formatQueueSummary` names the worktree and its branch when `--worktree` is on, and keeps the `git switch -` line for a project run (task U78, A12).

## 0.1.397

- A leftover's command line counts only when it names the lane worktree as a whole folder, so stopping `opencode` leaves `opencode2` to `opencode10` alone, and a project run without its own worktree finds leftovers by the harness's process tree only, so an editor or a bridge open on that project is never stopped (task U75, review fix).

## 0.1.394

- `run-lane`, the lane source and `doctor` read the runs folder through one helper in `server/lanes-source.js`, so `MACHINEROOM_RUNS` moves the room and the doctor to the folder the runner writes (task U76, A11).
- `candidate` checks the port again after the build and stops with `Port N is in use. Pass --port.` when another program took it while the build ran (task U76, A10).
- README says MachineRoom prints no key and puts none in the repository or `lanes.json`, that the Settings key slots are saved in `<runs>/keys.json` outside the repository with mode 0o600, and keeps the sentence about the masked lane log (task U76, A8).
- `run-lane` writes the harness child's pid into the lane lock beside its own as one JSON line, and an old plain pid lock is still read (task U75).
- The lane source and `npm run worktrees` read the new lane lock and an old plain pid lock (task U75).
- `run-lane` stops the harness tree on SIGINT, SIGTERM, SIGHUP, the time limit and its own exit (task U75).
- After the harness closes, `run-lane` lists the processes whose parent chain reaches it or whose command line names its worktree, stops each with `killTree`, and prints one line per process (task U75).
- A run record carries `stoppedLeftovers` with the count when the cleanup found any (task U75).
- `npm run run-lane -- --stop LANE` stops the run, its harness and the worktree leftovers, prints what it stopped and removes the lock; a new run refuses a live harness child or leftover with a sentence that names `--stop` (task U75).
- `ORCHESTRATOR.md` names `--stop` as the way to pause a lane, and `ARCHITECTURE.md` documents the lock, the leftovers and the record field (task U75).

## 0.1.393

- A brief run refuses a lane worktree that is the main checkout, another lane's worktree, the user profile, the OS temp folder, the runs folder or a folder outside `.worktrees` of this repository, and `--dry-run` refuses the same way (task U77, A4).
- `briefProblems` reads the brief's `Files:` list and refuses an absolute entry, one that holds `..` or one the lane's `forbidden` globs match, naming the entry (task U77, A7).
- `briefFileList` reads a backticked or plain `Files:` list, and `tests/briefs.test.js` and `tests/run-lane.test.js` cover both helpers and a real dry run with a temp lanes file whose lane points at the checkout (task U77).
- `run-lane` puts a lane's worktree back on a detached `refs/heads/main` before a brief starts and refuses a worktree whose branch has commits main does not have, and the run record and summary name the starting branch (task U74).
- `POST /api/control/reviews/LANE/merge` needs the page's `Origin` or a valid `X-MachineRoom-Orchestrator` token, and answers 403 `The caller is not the owner, so the lane was not merged.` otherwise (task U71).
- Every `/api/mcp` route needs the page's `Origin`, and `POST /api/mcp/call` needs `confirmed: true`, answering `The owner must confirm the tool call first.` without it (task U71).
- `POST /api/assistant`, `POST /api/decide` and `GET /api/harnesses/KEY/models` need the page's `Origin`, and the assistant and decide routes also need `confirmed: true`, with a sentence naming the owner's confirm (task U71).
- A page GET with no `Origin` passes the new gates only when it carries `Sec-Fetch-Site: same-origin`, because a browser sends no `Origin` on a GET, so the built room's model refresh and MCP tool list still work on one port (task U71).
- The control client's `callMcpTool` and `decide` send `confirmed: true`, so the Settings tool tester and the decide client keep working (task U71).

## 0.1.392

- A lane started by `run-lane` gets only an allow-list of the shell's names, so `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `GITHUB_TOKEN` and other secrets no longer reach it; the MachineRoom harness receives its own key names and Hermes receives `OPENROUTER_API_KEY` (task U72).
- The runner writes a lane's log through the bridge's split-key masker, so a key in the output, split across chunks or not, is `[key]` in the file under the runs folder (task U72).
- `tests/lane-env.test.js` covers the allow-list, the harness key exception, the masked log, a real `--dry-run` and the real OpenCode start; `scripts/mr-agent.mjs` gives its shell tool the same allow-list, and `scripts/acp-run.mjs` passes the environment it was given to its agent (task U72).
- README says which names a lane sees and which key each harness may get (task U72).
- `sync` releases the camera hold and refits when the held card leaves the plan, so a seek or a tree change cannot leave the camera on a card that is gone, and `park()` still works (task U73, W1).
- `refit` records the fresh fit while a card is held without moving the camera, so a resize or a Content files change leaves the park fit right (task U73, W2).
- The wheel and the Zoom rail change the distance of a held card while its point stays the target (task U73, W3).
- A focus on an agent the room has no view for stops the follow instead of tracking the last agent (task U73, W4).
- `occluderParts` sizes the depth blocker from `cardBaseWidth` plus the face border, so it covers a card with a long name (task U73, W5).
- `review-lane` puts its merged-result worktree in `MachineRoom-review-*` beside the checkout instead of the OS temp folder, so the temp-folder test passes in review (task U73).

## 0.1.391

- The aberration map's square is sized from the park ring's projected radius with full strength at 2.5 ring radii, never smaller than the lens-covering square and never more than twice the lens diagonal, and its centre is pulled back toward the lens only as far as covering it needs, so the fringes keep their strength while a card or an agent holds the camera (task U70).
- `parkScreen()` answers the ring's projected radius beside its centre, and `mapPlacement` takes it, so an anchored card gets a square at the 2,658 pixel cap for a 1,247 by 460 lens instead of growing without limit (task U70).
- `src/Stage.jsx` passes the ring radius into `mapPlacement` and writes the park point again when the radius moves 2 pixels, as it does for the centre (task U70).

## 0.1.390

- An agent that runs a command shows a cyan `CONSOLE` above its head with the last five log lines while its latest tool call is `shell` or `other`, holds for 6 seconds after the call ends, fades with the agent, and a click selects the agent (task U68).
- The console's title is the first address in its lines and it carries `is-address`, and `consoleRows` and `addressIn` are pure and tested (task U68).
- The screen filter's aberration map sits on the projected centre of the park ring, so its neutral centre stays on the ring while the camera orbits, zooms or follows an agent (task U69).
- `AUDIT-2026-10-V8.md` audits the folder blocks and the camera hold at 0.1.389 and lists five findings, W1 to W5 (task A7).

## 0.1.389

- Folder cards stack up to three full folder blocks behind the face, each the face's size with a tab on its top edge, stepped 12 pixels left, and `backOffsets` places them the same way for the paint and the occluder (task V39).
- A click on a folder card body holds the camera on that card, or its nearest drawn ancestor, at `ANCHOR_DIST` and turns agent follow off (task U67).
- A double click on empty space, Escape with no panel open and the `0` key call `room.park()`, which drops the folder hold and returns to the park ring (task U67).
- Picking a wide agent frames the midpoint of the agent and the file or folder it last touched instead of its chip (task U67).
- The wheel over a folder card scrolls its rows while they overflow, including over the card face beside the rows, without scrolling the page or zooming the camera (task U67).

## 0.1.388

- The Settings panel has a `Content files` range from 4 to 20, 6 by default, saved as `maxFiles` and passed to the room so a folder card can show more than three files (task U66).
- `planFolderView` takes `limitItems`, and with `false` a card keeps every folder and file item it holds with `hiddenItems: 0` (task V38).
- Folder cards show up to `maxFiles` rows, 6 by default and 4 to 20, and scroll the rest of the list inside the card; a wheel over a scrollable list no longer zooms the camera (task V38).
- `cardRows` counts the `maxFiles` cap, `cardPlan` and `createCards` take `maxFiles`, and the cards' `setOptions` accepts both `alwaysDepth` and `maxFiles` (task V38).
- Far dust and fine dust motes each drift, wander and pulse in their own three directions with no group rotation, and each mote breathes on its own phase and rate through its vertex colour (task V35).
- A live room turns its borders red while the feed is reconnecting or disconnected or the health answer is `ok: false`: the stage and the HUD carry `is-disconnected`, so the lens edge lines, ticks, corners, cross and labels, the menu's bottom border, the transport border, the dock's top border and the sidebar's right border use `var(--red)` (task U61).
- The menu no longer repeats `The bridge is not answering` or `A source failed` beside `LIVE // RECONNECTING` and `The live feed dropped`; `healthNotice` returns null for both and keeps `The runner looks stopped` for a stale runner when `health.ok !== false` (task U61).
- The empty replay notice offers `Back to live` and `Connection settings`, and Escape leaves it, so a page with nothing recorded is never stuck (task U62).
- The base ring holds at most 12 top-level folders, and overflow and child folders spray outward in a square-like 2D shotgun grid that widens with each row (task V36).
- A folder with unexpanded child folders shows one to three unexpanded folder outlines behind its top right, empty or holding files, and its card counts the hidden folders beside the items, as in `3 items  2 folders` (task V37).
- The bridge keeps MCP servers in `<runs>/mcp.json`, lists and calls their tools over JSON-RPC on stdio or http, and serves `/api/mcp/servers`, `/api/mcp/tools` and `/api/mcp/call` (task H14).
- `scripts/mcp-bridge.mjs` reads the MCP servers in `<runs>/mcp.json` and lists and calls their tools over stdio or http without the HTTP bridge (task H15).
- `scripts/mr-agent.mjs` has `mcp_list_tools` and `mcp_call_tool` tools and writes a `path` or `file` argument as `path` in the tool use record (task H15).
- `scripts/acp-run.mjs` sends the enabled MCP servers in `session/new.mcpServers` in place of an empty list (task H15).
- The Claude and OpenCode parsers read `mcp__*`, `mcp_call_tool` and `mcp_list_tools` as tool `mcp`, and a `path` or `file` argument becomes a read touch (task H15).
- The control client and its mock manage MCP servers and tools with `mcpServers`, `saveMcpServer`, `deleteMcpServer`, `mcpTools` and `callMcpTool`, and a server change sends an `mcp` notice (task U63).
- The Settings modal has an `MCP tools` section that lists each configured MCP server with its transport, command or URL, an on/off switch and Remove, adds a stdio or http server behind a confirmation, lists tools behind Refresh tools, and runs one tool with JSON arguments and shows its result (task U64).
- The Waiting popup has a close X button at the right end of its header that hides it until the feed status changes (task U65).
- A plain `?replay` plays the frames this page recorded while live, sized by `recordMinutes`, and says `Nothing recorded yet. Replay starts with the first conversation.` before the first one, while `?recording`, `?fixture`, `?tour` and `?scale` still load their fixtures (task V34).
- The Settings Replay section has a `Record time` row in minutes, 1 to 240 and 10 by default, saved as `recordMinutes` in `machineroom.settings` (task V33).
- `src/model/sessionRecorder.js` keeps a rolling log of live frames from the first run or conversation frame, back at most 1 to 240 minutes (10 by default), and `recorderToReplay` turns it into a replay with time from 0 (task V32).
- Far dust specks and fine dust motes drift on their own seeded slow paths and soft-bounce inside their shells, updated every second frame and frozen in place under reduced motion (task V31).
- An agent's yellow strip and its specks run from the agent to the root card and down each lit folder link to the card holding the file, so a speck never cuts straight to the file and stays on the drawn line as cards move (task V30).
- The root project folder card sits directly beneath the hub circle at 0, 0, with its top edge 40 units below the hub plane, so the folder strings start from the centre of the ring (task V29).
- The live transport shows a `Center` button beside the live link tag in place of the `Live feed` text, and a click returns the camera to the overview (task U60).
- `tests/camera.test.js` covers `rig.pitch()` beside `rig.yaw()`: the starting `OVERVIEW` angle, a pointer drag on both axes, pitch clamped to `[0.08, 1.45]` and the reset on `rig.overview()` (task U57).
- The five other fixture `layouts` digests in `tests/scenario-e.test.js` follow the lower root card, while their activity and plan digests stay the same (task U59).
- A root card with ten file rows keeps its top edge below the hub plane in `tests/cards.test.js` (task U59).
- The sidebar has no Settings footer and no Attach sub orchestrator block, `LadderAttach.jsx` is gone, and the Agents tab holds only the family tree (task U51).
- The root project folder card sits 340 units in front of the hub with its top edge 40 units below the hub plane, so a taller root grows downward and never reaches the hub circle (task V28).
- `createCameraRig` and `createRoom` expose `pitch()` beside `yaw()`, read from the camera's current pitch (task U52).
- Both lens compasses update inside the room's `beforeFrame` callback when the yaw or the pitch moves more than 0.0005 radians, so they scroll at the camera's frame rate instead of the old 120 ms poll at about 8 fps (task U52).
- The bottom lens edge is its own compass, opposite the top one: `compassBottomHeading(yaw)` centres the near rim on `S 180` when the top reads `N 000`, its ticks run the other way and its labels read `180 S`, `135 SE`, `165Â°` and `150Â°` (task U52).
- The add agent and sub orchestrator form starts on OpenCode, with `opencode-go/deepseek-v4.1-flash` as its model and `max` as its effort when the harness lists them (task U53).
- Grouping code agents under a new sub orchestrator, removing a sub orchestrator and moving agents onto one are pure plans in `family.js`: the chosen agents leave any other sub, an emptied sub is dropped, and a removed sub's agents return to the root (task U53).
- Every lane row in the Agents family tree has a selection checkbox; one or more checked lanes show a compact bar with `N selected`, Add sub orchestrator and Clear, and the form saves a sub orchestrator over those lanes through the ladder without creating a lane (task U54).
- A sub orchestrator row has a trash button and its editor has Remove, both behind `Remove "LABEL"? Its agents return to the orchestrator.`, and the sub editor lists every code agent in an Agents checklist saved through the ladder (task U54).
- `+` on a lane row opens the sub orchestrator form with that lane checked instead of creating a child (task U54).
- A lane on the `agy` harness is left out of the eligible worker lanes, `/api/lanes` and the family tree, unless the lane is owner-made (task U55).
- The mock control client lists no `agy` lane by default, checks a new ladder against every known lane key and sends an `orchestrator` and a `family` notice (task U55).
- A sub orchestrator takes a custom label from `POST /api/family/label` before its ladder name and `Sub orchestrator`, and its family node carries `custom: true` while that label holds, so the owner renames it like a lane or the root (task U56).
- The family tree groups lanes under a sub orchestrator through the ladder save and returns them to `orchestrator` when the sub is removed; both round trips are tested in `tests/family.test.js` (task U56).
- A component test suite renders the Agents family tree: the orchestrator, a sub and its lanes, a turned-off lane with an off dot, the lane selection checkboxes, the trash buttons on lane and sub rows, and an OpenCode-first child that never creates an `agy` lane (task U58).

- The lens edges are a compass tape centred on the camera's heading, with a tick every 5 degrees at 6 pixels per degree, a taller tick and a label (`N 000`, `NE 045`, `015` ...) every 15 degrees, the `+` lubber mark and the corner brackets kept, and the heading read from the new `yaw()` on the camera rig and the room (task U50).
- At its default and maximum height the lens fills the window from the menu to the transport, which sits at the bottom of the viewport with the lower half below the fold (task U50).
- The compass heading, the bearing labels and the edge ticks and labels are pure and tested (task U50).
- A turned-off lane stays in the Agents family tree with `active: false`, an off dot and its place under its parent, on the bridge and in the mock, while `/api/agents` and runs still leave it off (task U49).
- The owner can save an empty active lane list, written as `{ lanes: [] }`, so the last active lane can be turned off (task U49).
- Any lane except `orchestrator` can be deleted: an owner-made lane leaves `agents.json`, a `lanes.json` lane joins its `removed` list, and both leave the active lanes with `agents` and `family` notices (task U49).
- A lane's switch turns it on or off at once without a confirm card, and every lane row and lane editor has a trash button or Remove behind a danger confirm card (task U49).

- Every model picker has a shared circular `Refresh models` button that reads `client.harnessModels` when it opens, spins for a refresh, keeps a saved model that left the list and shows the answer's error, with a search field on the chat picker (task U47).
- Chromatic aberration splits each colour channel from the centre of the lens with a `feDisplacementMap` per channel over a radial map drawn once on a canvas, with no shift at the centre, red pushed outward and blue inward, and the strength scaling the displacement (task U48).
- Grain is crisp single pixel white noise on a 128 pixel tile, redrawn five times a second even under reduced motion, with its strength as the opacity (task U48).
- The radial map values, the channel scales and the noise frame are pure and tested (task U48).
- Live model lists per harness at GET /api/harnesses/KEY/models cached for 6 hours, with modelAllowed accepting cached models across lane and orchestrator routes (task H13).

- The folder cards lie flat on one ring around the hub, the first at 12 o'clock and the rest clockwise at equal angles on a radius from their count (never under 900 units), with the root card inside the ring in front of the hub, children branching 450 units outward per level and a clicked card popping up to spray its child folders (task V27).
- Every shown folder lists its own files, so the depth setting draws each level as a real card; the folder plans and replay digests changed on purpose, and the scale probe's covered, tallest and overview rows are updated for the flat ring.
- The lens has straight top and bottom edges with a tick every 40 pixels, a taller tick and a 9 pixel Space Mono coordinate label every 200, a `+` crosshair at the middle of each edge and a bracket at each corner, and its `mr-lens-clip` curve is gone (task U46).
- The live link tag moves out of the lens into the left end of the transport beside `Live feed`, in the same yellow and red, and the follow and toast badges stay in the lens (task U46).
- Fish eye is removed from Settings, `effectSettings` and `saveEffectSettings`, with its barrel map and `feDisplacementMap`; an old saved value is ignored and chromatic aberration keeps its `feOffset` filter (task U46).

## 0.1.387

- AGY lists its 13 models (Gemini 4 Argon, Gemini 3.8 Flash, Claude Opus and Sonnet 5.5 and GPT-OSS 120B, each at its levels, from `agy models`) in the model pickers instead of none.
- The fine dust holds up to 12000 specks between 400 and 6000 units from the hub, so the room fills at full strength, and the internet shape rests dim (0.08) and glows bright, with its label, only while an agent searches or fetches.
- The page loads again: the mock control client no longer reaches server code that reads files (a 0.1.386 regression that left a black page), the pure model list moved to `server/model-list.js`, and `tests/browser-imports.test.js` fails when the page entry reaches any Node module.

## 0.1.386

- The owner saves up to 20 OpenAI-compatible endpoints from provider presets in Settings, each with a base URL, a key slot and up to 50 models, and a machineroom lane can run on one through `mr-agent --endpoint` (task H10).
- The MachineRoom harness has `web_search` and `web_fetch` tools over SearXNG, Tavily, Brave or DuckDuckGo, with the provider saved in `<runs>/search.json`, address-checked page fetches capped at 1 MB and 20 seconds, a Web search section in Settings behind a confirm card, and the provider routes on the bridge (task H12).
- The codex and copilot harnesses add descriptors, models, efforts and parsers for OpenAI Codex CLI and GitHub Copilot CLI with fixture tests, using Codex CLI documentation from openai.com and codex-docs.com for event shapes and flags (task H11).

- A web search or fetch is tool `web` in the Claude, OpenCode, AGY and Hermes parsers, with its query or URL in the label and no file touches (task N4).
- A slowly breathing `INTERNET` wireframe sphere floats high above the orchestrator with a small label under it; a `web` call sends that agent's tunnel to it in blue with packets flying out, five fly back when the call ends, the agent keeps its last file focus and the shape glows while an agent is on the web (task N4).
- The tunnel end for a web call and the morph offsets from a seed are pure and tested (task N4).
- The left drawer is three tabs at its top, Chat, Projects and Agents, with a thin `#e5ff00` outline on the open one saved as `sidebarTab`, and the family tree keeps the sub orchestrator Attach form and each sub's Detach at its foot (task U45).
- A live room re-reads `/api/agents` on each `agents` notice and updates its roster in place, so a new lane gets a view, chip, callout and hub slot, a lane that is gone loses them, the slots re-space and the camera stays; a session reader takes no slot and draws nothing until its first run (task U44).
- The family tree on the bridge, key slots, agent proposals and labels (task O16).

- The sidebar's Agents roster is a family tree from `family()`: the root and its children indented 16 pixels a level with thin connectors, each row with its label, harness, model and effort, a state dot and a lane's active switch, a node editor and Add child behind confirm cards, and a Requests group with Approve and Decline (task U43).
- The live transport under the lens shows the orchestrator's state and a context ring beside the clock, and a click on either scrolls to the conversation and focuses the chat input (task U42).
- The MachineRoom harness runs a small agent on any OpenAI-compatible key through `scripts/mr-agent.mjs`, with read, write, edit, list, search and shell tools, stream-json lines the room and `summarizeRun` already read, the `machineroom` descriptor and two OpenRouter models (task H9).
- The orchestrator runs any harness, its window follows its model, and the bridge exposes /api/orchestrator/harness (task O15).

## 0.1.385

- The fine dust strength sets how many specks are drawn, up to 4000, instead of only their brightness, and a Pulse switch on its settings row makes them breathe in and out (still under reduced motion).
- A small hamburger icon (`MenuIcon.jsx`) marks each dropdown, the conversation switch in the top band and the model and effort pickers, in place of the letter V.
- The folder lines rest dimmer (0.1 instead of 0.22) and the root project card draws no faint folders behind it, since its folders already stand in the room.
- The overview camera aims at the hub centre and only fits its distance to the cards, so the ring sits in the middle of the lens instead of the middle of all the cards. The live badge sits inside the lens's bottom left corner at 900 pixels and wider, off the chat input.
- The roster tests point their lanes at Node's own program, so they pass on a computer without Claude Code or OpenCode, as CI is.

## 0.1.379

- The Compact card and the agent dock ask for autocompact with one plain number in percent or tokens, convert between them through the context window, show where it compacts, and keep the owner's compact rules or name the default ones (task U40).
- Compact by tokens or percent with autocompactMode, autocompactValue and default compactRules per orchestrator (task O14).

- The bridge lists the audio files in MachineRoom's `music` folder at `GET /api/music`, serves one at `GET /music/NAME` with its content type and byte ranges, refuses a path separator or `..` with 400 and a missing file with 404, and lets `MACHINEROOM_MUSIC` name another folder (task U41).
- Settings has a Sound section saved in `machineroom.settings`: beeps start on at a low volume, music starts off, and a small player with play and pause, previous and next, the track name, shuffle, repeat and a volume reads the bridge's music list (task U41).
- While music plays and Dance is on, an analyser reads the bass and each agent shape pulses its scale by at most 8 percent and turns a little on a beat, the orchestrator less, with no motion under reduced motion (task U41).
- Each read, write, created file and deleted file plays a short synthesized beep panned by the touched card's place in the lens, quieter with distance and capped at eight a second, after the first click or key (task U41).
- The pan, distance gain, beat detector, delete command test, sound rate limit and dance pulse are pure and tested (task U41).

## 0.1.378

- The sidebar's Agents roster sits at the top, open: the orchestrators and every lane with their harness, model, effort and autocompact percent, inline editors behind confirm cards, and Add agent from the harnesses on this computer (task U39).
- Log and Settings open from the menu as dropdowns under it, like Control, at every width; the Overview card keeps Agent and Costs, and the sidebar's Settings opens the same dropdown. The fine dust is soft round specks in three sizes that grow as the camera nears them, not 3 pixel points.
- The root card sits in the park space just under the hub ring, every top-level folder's string ends there, strings brighten only on a working agent's path, each lane has a faint grey line to the main orchestrator, and packets start at the agent's centre on its tunnel (task U38).

- The owner can make custom lanes from installed harnesses with /api/lanes/create, update and delete them, and run tasks on the room's project (task O13).

## 0.1.377

- At 900 pixels and wider the whole page scrolls: the lens keeps the height its rail sets and the lower half below it is as tall as the window under the menu (at least 520 pixels), so a taller lens pushes the lower half down instead of squeezing it. The wheel over the lens or a rail zooms or sizes without scrolling the page. Lanes may use their own harness's skills, tools and subagents (HOUSE-RULES).

## 0.1.376

- Two rails sit on the lens: Height on the left (900 pixels and wider) makes the lens taller or shorter, from 30 to 80 percent of the window, saved as `lensShare`, and Zoom on the right moves the camera closer or further on a log scale. Each has a faint label on top and a multiplier below (the height against the default, the zoom against the overview), and both follow a drag, the wheel over them and the arrow, Page and Home and End keys.

## 0.1.369

- A live room with no saved lane choice asks how many agents should work, starts at 2 and saves them from Start, and the live tour outlines the lens, the orchestrator chip and the strip controls one at a time, skipping any that are missing (task U33).
- A project picker shows on the first visit to a live room that is not a git checkout, and whenever the `machineroom:projects` event fires: the current folder first, then recent projects and the folders beside it with a `git` tag, and a box for any absolute folder path; a pick opens the folder, waits for the bridge and reloads the page (task U36).

- A left sidebar lists New conversation, the open project's conversations with pin, star, rename and delete, recent projects, the active agents and Settings, and opens as a full width overlay below 900 pixels (task U35).
- The owner can choose active lanes with /api/lanes and /api/lanes/active, inactive lanes are left off /api/agents, and runs for inactive lanes are refused (task O11).
- Open another project from the page: keep recent projects and folder siblings, refuse runs while a turn runs, and restart on the new root (task O12).
- Add sessions and reasoning effort for each orchestrator (task O10).
- At 900 pixels and wider the strip and the dock give way to a lower half with the conversation in the middle, Overview and its drawer on the right, and the model, effort and Compact controls under the input (task U34).

## 0.1.368

- The menu row and the info strip no longer draw a straight line along the lens, so only the curved edges show (the owner's sketch).

## 0.1.367

- MachineRoom's own lane worktrees moved from `C:\GitHub\MachineRoom-<lane>` into `.worktrees\<lane>` inside the checkout; `lanes.json` and its notes name the new paths, `.gitignore` lists `.worktrees/`, and the Vite dev server does not watch it.

## 0.1.366

- A lane worktree lives inside its project at `.worktrees/<lane>` instead of beside it as `<project>-mr-<lane>`, so a project's lanes stay in one folder; run-lane adds `/.worktrees/` to the project's `.git/info/exclude`, and the bridge's tree and watcher skip it.

## 0.1.365

- A `machineroom` command, linked once with `npm link`, starts the room on the folder it runs in (or the folder given), prints `MachineRoom is running.` with the address, and opens the browser; `--no-open` leaves it closed, and the build hint names the MachineRoom folder.

## 0.1.363

- The top band shows `/NAME` and the orchestrator conversation list at 900 pixels and wider, the lens moves its labels and shows the clock, brackets and the waiting card inside it, and the tour and guide texts say how the dock picks an agent and where `/` leads (task U30).

## 0.1.359

- The README names the five drawer tabs and the sample costs in a replay, ARCHITECTURE names the dock fallback and the tour's terminal chip, and TASKS marks its old path split as history (task D13).

- The guide tests click Take the tour and the help panel's Guide button in a DOM, the tour selectors are found in the rendered HUD, and the camera test fits a wide lens instead of the window (task T24).
- At 900 pixels and wider the dock starts closed under a 72 pixel strip that shows the agent, its model, its context or tokens and cost, Compact and its three newest log lines, and the strip's Expand control or Escape opens and closes the dock (task U29).
- A no-Origin run request without a token is refused when the bridge has orchestrators, and the assistant drops approvals, issue creation and agent and budget edits (task Q14).

## 0.1.358

- `?replay&ladder=none` no longer gets the demo ladder from the default fixture, and the OpenCode lane notes name all ten lanes and say Paperclip is gone (found by R14).

## 0.1.355

- Add compact now, an autocompact percent and a model route per orchestrator (task O9).

## 0.1.354

- The lens's top and bottom edges curve inward, as in the owner's sketch, with a thin edge line drawn on the same curve.

## 0.1.352

- The waiting card hides while the orchestrator chat is open, the chat has a solid background and at least 320 pixels below 1024 wide, and the waiting card counts the agents instead of naming more than four.

## 0.1.351

- The control drawer has a solid background, so the dock no longer shows through it, and the Team tab leaves out a lane's role when it has none instead of printing `NULL`.
- Sector names sit below the ring plane and further out, dimmer than the agents' names, and spread wider with each sector so four names never overlap (task U27).
- machine-room up prints a short block after its checks with the address to open, that the room fills when a lane or session works and the Ctrl+C line, and adds --open to open the default browser (task D12).

- A folder card shows its name in full up to 24 characters, widens to fit it, cuts only a longer name from the middle with the full path in its title, and the cards stacked behind it show no name (task U26).

## 0.1.350

- The connect screen names `npm run serve -- up --root YOUR-PROJECT` instead of the old `npm run bridge`.

## 0.1.342

- AGY, AGY 2 and AGY 3 are backend lanes on Flash, the OpenCode lanes may change App and Stage, and a lane prompt leaves out the forbidden paths line when the lane has none.
- Tests cover the history audit range audit with removed lines and the profile check when GITHUB_ACTIONS is true (task T23).
- The default replay and the demo play the scenario-i ladder run, and `?fixture=sandbox` keeps the old sandbox run reachable (task U21).

- The dock's context column shows the selected agent, else the first working agent, else the orchestrator, and leaves out rows with nothing to say (task U22).
- A replay and the demo label the cost board and the Meters tab `Sample costs`, with the dim line `These numbers are made up for the replay.`, while a live room through a bridge keeps its plain labels (task U23).
- The control drawer drops the issue form and Dispatch keeps only brief runs, project task runs and the runs list (task U25).
- The Plan tab and its panel are gone, so the drawer has Dispatch, Tasks, Meters, Team and Reviews (task U25).
- A task thread has no comment composer and Team lists the lanes read only, with no hire or edit controls (task U25).
- The route and model helpers that only the issue form used are deleted (task U25).
- The overview fits the lens viewport's own width and height and each card by its face, and can come closer than 1800 units, so the hub, the agents and the always-present cards fill more of the short lens (task U24).
- Each orchestrator gets an in-memory token, required in X-MachineRoom-Orchestrator for ladder changes, sub messages and lane runs (task O8).

- The connect screen opens with two short sentences and a `Take the tour` button focused on first boot; it opens `?replay&fixture=scenario-i&tour` at the start at 1x, draws a thin `#e5ff00` outline around the eight tour targets and places the card beside them, waits for a working tunnel with Next always available, and offers `Connect to my project` and `Keep watching` on the last step, while the Guide button opens the tour and a visit that is not a tour keeps the plain five step guide (task G9).

## 0.1.340

- `package-lock.json` carries the root `bin` entry, so `npm install` in a fresh clone leaves the tree clean (found by D11).

## 0.1.337

- The README says how to stop the room with Ctrl+C (task D11).
- The README shows `--dry-run` beside a project lane run (task D11).
- The README says the doctor finds the lane programs, not that it starts them (task D11).
- The README names the stop when another room is already running on the project (task D11).
- A room that cannot start prints `machine-room could not start:` and one sentence, including when another room holds the project, instead of a stack trace (task D11).

## 0.1.336

- The end to end orchestrator test now covers a restricted sub: the owner's ladder attach, a lane started with `startedBy`, an outside scope file, the wake in the sub and the main chat, and the sub's reply as `sub:<id>` (task T22).

- The scope check reads a lane worktree only from the lane file's own keys, so an inherited key cannot name a folder (task R13).
- The scope check runs its diff with external diff and textconv off, so a configured diff program is not run (task R13).
- The bridge reads the actor from the request: a page Origin is the owner and no Origin is an orchestrator, so a no-Origin ladder write as owner, owner message or main orchestrator run is refused with 403, while a page can still write the ladder, send a message and start a run (task Q13a).
- The project review tests copy a room and a project made once, so each test starts one git worktree instead of building two repositories (task T21).
- `worktreePlan` reads whether a folder is a checkout and its common git folder in one git command, so a `--worktree` check starts three git commands instead of five (task T21).
- The reviews route resolves this checkout once per process instead of once per bridge, and the review tests skip the tree read they do not use (task T21).
- The worktree reuse test leaves the clean reuse to `prepareWorktree` after the dirty refusal, so it starts fewer git commands under load (task T21).
- The lane lock tests use a process id that is never alive, so a Windows process that reused a dead test child's id cannot make a stale lock look live (task T21).
- The scope check reads uncommitted work too: untracked, modified, deleted and renamed paths from `git status` join the committed changes, relative to the project folder and with no duplicates (task Q13b).

## 0.1.335

- History audit: on GitHub Actions the profile check is off, since the runner's user name (`runner`) is not the owner's and is a word the docs use.

## 0.1.332

- The soak test reads the bridge history again after the run ends, since a page that joins mid-run gets the history and then live frames (CI failed on Ubuntu with 501 frames).

## 0.1.324

- A live page keeps the agent key the bridge sends and the sub orchestrator flag, so a sub is drawn above its sector instead of as a lane (task Q12g).
- `docs/agents/HIERARCHY.md` now says the ladder is built: O1 to O7 with their versions, the V23, V25, V26 and S10 changes, and the two points X1 and X3 that wait for the owner (task D10).
- `npm run worktrees -- --clean` removes a lane worktree's `node_modules` link before `git worktree remove`, so a worktree the runner made is removed without `--force` and the project's modules stay (task Q12f).
- The dock gets each lane's harness and model: the room state keeps the agent's id, harness and model, and both snapshot maps pass them on (task Q12h).

## 0.1.323

- The Dispatch project lane list leaves out sub orchestrators, and the lens counts lanes only, not the main or sub orchestrators (task Q12b).

- A closed orchestrator's killed turn writes its run record without adding a message, notice or turn, so a ladder change cannot overwrite a new sub's chat file (task Q12e).
- A sub orchestrator's report in the parent's chat carries a `Sub <id>` label, so it no longer reads as the main orchestrator's own message (task Q12c).
- The scope check diffs a lane against the project's current branch instead of `main`, lists paths relative to the project folder, ignores case on Windows, and tells the parent when git cannot be read (task Q12a).
- A sub orchestrator agent from `GET /api/agents` carries its harness and model, taken from the sub or from the first lane with that harness, so its dock no longer shows `claude_local` or `not reported` (task Q12d).

## 0.1.321

- History audit: a range audit (`--from`) leaves out removed lines, which were in the history before the range, so CI does not fail when a commit deletes a test that held a fake key.

## 0.1.314

- A sub orchestrator's shape drops its own name label when that name matches its sector's, so the sector label on the ring, the chip and the callout name it once (task V26).

## 0.1.313

- The dead Paperclip leftovers are gone: `src/ui/panels/agentForm.js` and `src/assistant/llm.js` with their tests, plus the unused exports `redact`, `resolveExplicit`, `finalizeModelAction`, `laneForBrief`, `pickAssignee`, `groupBriefs`, `ADAPTER_TO_HARNESS`, `timeUntil`, `approvalTypeLabel`, `runResultWord`, `formatMinutes`, `timeSince`, `formatRecordLine` and `runningLine` (task Q11).

## 0.1.312

- The agent dock shows a sub orchestrator's lanes, scope, restriction and who set them, and a lane in a sector shows the sector's name and rules, in the order the brief asks (task O7).

## 0.1.311

- `?replay&fixture=scenario-i` plays a two minute replay where the main orchestrator, the two demo sub orchestrators and their lanes work, the fixture sets the demo ladder by itself, and one lane run fails its test (task S10).
- The dock's agent list follows the ladder: the main orchestrator first, a header per sub with its name, its state word and its lane count, its lanes indented 16 pixels, then the lanes in no sub under a `Main` header, with the active order, the `N idle lanes` row and the number keys inside each group, and the flat list when there is no ladder (task V25).

## 0.1.309

- The Meters panel reads this month's spend and tokens per lane from the run records only: it has no budget editor, confirm card or save, and says budgets are not set there (task Q10).

## 0.1.308

- Read what changed from 0.1.276 to 0.1.307 and wrote `docs/agents/AUDIT-2026-10-V7.md`, with 13 findings, the sharpest about a ladder write that claims to be the owner and a scope check that reads no commits on a project without `main` (task Q9).

## 0.1.307

- The orchestrator reports its context use and window and compacts a session at 80 percent into a 40 line summary behind a switch in the agent dock, and `POST /api/orchestrator/autocompact` sets it (task O5).

- The orchestrator's chat masks a key in every message it stores, sends or restores, and the count joins the health `masked` total (task Q6b).
- The orchestrator writes its chat file through `<file>.tmp`, keeps a file that fails to parse as `<file>.bad`, refuses a second room on the same project with a lock, writes a failed record for a turn the room ended, and saves the room-started turn times (task Q6b).
- `docs/agents/ORCHESTRATOR-AGENT.md` says to always send `tasks`, and to run without `worktree` on a project with no `.git` (task Q6b).

## 0.1.305

- ARCHITECTURE, README and PLAN describe the lens and dock, the hub sectors and sub orchestrators, the grouped agent list, the ACP harness, the current commands and scripts, the current file layout and the order of work at 0.1.331 (task D9).
- Dispatch's project section can give each of several tasks its own idle lane and worktree, pairing them in picker order with `planLaneTasks`, refusing when there are too few idle lanes, and starting one run per task three seconds apart with each start's answer shown (task R11).
- The page holds at 900 by 700, 768 by 1024 and 375 by 812: the lens keeps at least 300 pixels, the dock stacks the agent list, the agent context, the settings and the costs in that order, the menu folds into one button below 900 pixels, and on a phone the transport stacks and the orchestrator chat is a full-width panel over the dock (task V24).
- CI runs `npm run pack-check` and `npm run history-audit` on Ubuntu and Windows, and the history step reads only the commits in the change from the base the event names, so the repository's older records do not fail every run (task Q8).
- A new `acp` harness runs any Agent Client Protocol agent through `scripts/acp-run.mjs`, maps each `tool_call` kind and location to touches and reads its reports and usage, tested on recorded `opencode acp` updates and a fake ACP agent (task H8, step H4 of HARNESSES.md).

## 0.1.300

- The lane agents from `GET /api/agents` carry the `harness` and `model` of their lane's `cli` block, and the page keeps both through `toAgents` (task I5).

## 0.1.299

- The hub's sector arcs are brighter and wider with a clear gap, their labels stay at 12 pixels or more on screen, and subs float further from the main orchestrator so their chips and callouts stay apart (task V23).
- The orchestrator loop is tested end to end through real processes: a fake Claude turn starts a fake lane through `POST /api/control/runs`, the lane commits once on its queue branch in `<project>-mr-<lane>`, the run end wakes a second turn with a room message that names the branch, and its reply reaches the chat; the runs route and the runner take a test lane file and runs folder (task Q7).

## 0.1.296

- A live room reads the sub orchestrator ladder from `client.orchestrators()` at start, every 60 seconds and on an `orchestrator` notice, and the hub draws a sub's sector arc from its lanes even before the sub's `sub-<id>` agent is in the roster (task O6).

## 0.1.295

- The dock's middle column reads a lane's cost, tokens and task from the cost board, the live runs and the issues, and joins a room lane to its control id, so Cost, Tokens and Task no longer read `not reported` or `none` (task I4).
- The first visit guide names the lens, the dock and its three columns, the tunnel and the colours, the chat with its tabs, and the keys, and the waiting card points at the chat at the bottom right (task N3).
- A new `server/harnesses/` holds one Node descriptor per harness with a session reader, and `server/sessions-source.js` ticks the readers the registry lists instead of naming Claude Code and OpenCode (task H7, step H3 of HARNESSES.md).
- The parser maps and the UI lane lists read the harness registry and the agent list instead of fixed arrays: the live source and Dispatch model list, the valid brief lanes, the project run lanes and the route picker (task H6).

## 0.1.292

- The orchestrator chat names the project folder: the header shows its base name beside the model and the first-message card gives the full path (task Q6c).

## 0.1.289

- Folder card names stay at 11 pixels or more on screen in the lens overview, the dock legend has its own row, and the lens bow and its black bars are clear (task I3).
- `run-lane` holds `<runs>/project-<hash>.lock` with its pid for every `--project` run, or the worktree folder with `--worktree`, so a second run on one project stops with one sentence and lanes in their own worktrees still run side by side; the queue branch is `machineroom/queue-<lane>-<stamp>` (task Q6a).
- The bridge refuses a brief run on a room rooted in another repository with `Briefs run in this repository. Use a task or a queue on another project.` (task Q6a).
- The bridge refuses a queue or a `worktree: true` run on a folder that is not a git checkout with the sentence `run-lane` prints, before it writes the queue file or starts the runner (task Q6a).
- The bridge allows the Vite origin `http://localhost:5173` and its 127.0.0.1 form only when it has no `staticDir`, so a served room accepts its own port and the named origins only (task Q6a).

## 0.1.287

- The dock's middle column shows the selected agent's context (I2's `AgentDock`), or the orchestrator's when none is selected, with styles for its rows, log and buttons.
- The orchestrator chat has a tab per orchestrator, an Attach form that saves the whole ladder and lists the bridge's problems, and Detach behind a confirm card, with the ladder form helpers and the client and mock routes behind them (task O4).
- A new `src/harnesses/` holds one browser-safe descriptor per harness for its command line, parser, line reader, report, reply and usage, and the runner, the recording builder, the parser picker, the agent order and the brief owners read the registry instead of naming harnesses (task H5).
- `npm run worktrees -- --project FOLDER` lists a project's lane worktrees with their branch, commits ahead of the project's current branch, uncommitted changes and merge state, and `--clean` removes only the clean merged ones without deleting a branch or touching a lane whose lock file names a live process (task W7).
- The git-heavy test files copy a repository made once instead of building one for every test, and the static viewer tests share one bridge, so a full test run is faster with all 2151 tests still running (task T1).

## 0.1.284

- The bridge runs a ladder of sub orchestrators beside the main one: their own chats, logs and instructions, the ladder route with the owner's settings protected, `startedBy` routing for lanes, the restricted scope warning, `sub:` reports that wake the parent, and `sub-<id>` agents in the lane source (task O2).
- The npm pack holds `src/model/hierarchy.js`, which the bridge now imports.
- The hub ring splits into named sector arcs when a ladder has subs, each lane parks inside its sector, and a sub orchestrator floats above its arc at 0.7 of the main orchestrator's size on the armillary shape, with `?ladder=demo` for a replay check (task O3).

## 0.1.283

- The orchestrator's reply reaches the chat whole; it was cut to its first 20 lines (`replyText` in `src/briefs/run.js`).

## 0.1.281

- The Reviews tab follows lanes on the room's project: when the room's root is another repository it lists the worktrees beside the project, compares each lane against the project's current branch and fast-forwards that branch after a confirm, and the panel names the branch (task R10).

## 0.1.279

- A new `src/model/hierarchy.js` reads and checks sub orchestrator ladders, glob scopes, sector arcs and sub prompts, with tests (task O1).
- The agent context helper and `AgentDock` show a selected lane or the orchestrator in plain rows: harness and model, status, task, current command, this month's cost and tokens, the last 12 log lines and, for the orchestrator, its context share (task I2).

- The page is a fixed menu row, the room in a curved lens viewport with the project name, the working lanes and the newest log line at its corners, and a dock that scrolls below it with the agent list, the empty context column and the settings above the cost board; the orchestrator chat stays fixed at the bottom right (task I1).
- README: a first-time user's guide to starting the room on their own project, with the orchestrator, Dispatch, replay, the runs folder and five common problems (task B2).

## 0.1.277

- OpenCode run records carry input and output tokens: the summary sums the tokens of every `step_finish` line, both cache counts as input and reasoning as output, so the cost board no longer reads `? in / ? out` for them (task R2).
- An agent that has not run in this room yet draws smaller and fainter with no chip, callout or chip line, grows to full size and opacity when first queued or working, and its hub slot marker is dim until then (task R9).
- The Dispatch panel starts a project lane in its own worktree, on by default, with the allow-uncommitted switch hidden while it is on, and it marks a running lane so it cannot be picked (task R5).
- The orchestrator recovers after a room restart: a running turn is killed and its state saved when the bridge stops, a saved `working` state reopens as `idle` with a room message, and an owner message that waited behind the turn starts a turn after the restart (task R4).
- The orchestrator can run on OpenCode as well as Claude Code: the lane's `cli.harness` picks `claude -p` or `opencode run --format json` with its saved session, the first OpenCode turn carries the filled instructions, and the reply, cost and tokens come from the turn's own log (task R3).
- The pack now holds the agent docs the room reads at run time, `docs/agents/lanes.json`, `TASKS.md`, `HOUSE-RULES.md`, `policy.json` and `ORCHESTRATOR-AGENT.md`, and `npm run pack-check` names any of them the pack leaves out (task R1).
- The orchestrator chat draws a reply's Markdown as paragraphs, headings, lists, code blocks and inline code, with bold and italic markers dropped, and the state line names the current command while a turn runs (task R8).
- Read what changed on 2026-10-24 from 0.1.255 to 0.1.276 and wrote `docs/agents/AUDIT-2026-10-V6.md`, with 12 findings, the sharpest about two lanes working in one project checkout and a brief run that checks one project and edits another (task R6).
- The queue and review tests copy a prepared repository instead of rebuilding one, open a fresh connection per request, give each review test its own runs folder and git config, and allow 30 seconds only for the git-heavy suites, so they hold while other lanes run their suites (task R7).

## 0.1.276

- The doctor, up and worktree dry-run tests put fake lane programs on the PATH, so they pass on a CI runner that has neither OpenCode nor Claude Code installed, nor an APPDATA folder on Linux.
- The HUD agent list puts the orchestrator first, shows working, queued, failed and finished lanes above one collapsible idle row, scrolls above the open orchestrator chat, and the waiting card sits beside the chat at 1280 by 800 and 900 by 700 (task N2).

## 0.1.275

- The orchestrator's wake message for a queue task names the queue branch and says the runner commits it only after the project's tests pass, a little after the message (the first live run on ulolTris showed `branch no branch`).
- Paperclip is out of the README, the architecture guide and the agent guides, its four notes move to `docs/agents/history/`, and its last code leftovers are gone (`server/surface.js`, the unused company and project ids, the backup mock, the old runner adapter and `scripts/frames-from-runs.mjs`) (task Y3).

## 0.1.271

- The orchestrator chat says why a turn stopped when Claude gave a reason (the first live try on ulolTris hit the subscription's session limit and the chat only said `exit 1`).

## 0.1.269

- Review fixes on K1: the orchestrator starts its lanes through the bridge (`POST /api/control/runs` with `worktree: true`, which passes `--worktree` to run-lane), so they keep running after its `claude -p` turn exits; its instructions get the bridge address as `{{BRIDGE}}`; `claude` is looked up on PATH so Windows never runs one from the project folder; the run route refuses the orchestrator lane.
- The bridge tests Y1 dropped are back on the lane bridge: the agent list, SSE replay, key masking, the unreadable counter, the assistant, briefs, run and decide routes, with the cases whose subject is gone left out (task Y1c).

## 0.1.267

- The room greets a first visit with a five step guide card (Next and Skip, Done at the end), a Guide button in the help panel opens it again, and the legend adds the line from an agent to the file it is working on (task N1).

## 0.1.266

- The room has an orchestrator chat: a bottom left panel with the conversation, the state line, the message box and the confirm cards, opened by an ORCHESTRATOR button beside CONTROL or by `/`, and the waiting card points a beginner at it (task K2).
- A lane run on another project takes `--worktree` to run in a git worktree beside the project at `<parent>/<project>-mr-<lane>`, made from the project's HEAD when missing and reused when clean, with a `node_modules` link and a refusal that names a dirty worktree; a queue makes its branch there and `--dry-run` prints the path and whether it would be made (task K3).
- `docs/agents/ORCHESTRATOR-AGENT.md` gives the orchestrator lane its system prompt: find out what the owner wants, plan tasks that touch different files, start lanes in worktrees, check their branches, merge what passes with a straight-line history and report (task K3).
- The bridge follows lane runs and sessions only: the Paperclip socket, its reconnect, the company agent lookup, the truncated chunk restore, the spec and version checks, the feature switches, the backup routes and the Paperclip health fields are gone, and the tests that needed a fake Paperclip are deleted or moved onto a lane log (task Y1).
- The bridge runs the room's orchestrator on the lane `orchestrator`: `GET /api/orchestrator` holds the chat, `POST /api/orchestrator/messages` starts a Claude Code turn on the project and `POST /api/orchestrator/stop` kills it and pauses; each lane run that ends wakes it with the record, at most 30 times an hour, and a restart keeps the chat and resumes the same session (task K1).
- Paperclip is out of the drawer routes, the doctor and the command: issues, live runs, agents and costs come from the lane records, comments and approvals are empty, task and agent writes answer 409, the doctor checks the project folder, git, the runs folder and the lane programs, `up` starts the lane and session sources by default with `--no-sessions` to turn sessions off, and `--paperclip` and `--company` are gone (task Y1b).
- The page connects only through the bridge: the connect screen has one address and no Paperclip or company choice, the proxy route and its saved choice are gone, the health chip names sources rather than Paperclip, the drawer has no Approvals tab, no Backups section and no hire form, and a replay's cost board reads the machine's lanes (task Y2).

## 0.1.265

- Four more OpenCode lanes, `opencode7` to `opencode10`, with their worktrees (the owner gave ten lanes for the push to Monday), and the briefs for an orchestrator inside the room (K1 to K3) and for taking Paperclip out of the app (Y1, Y1b, Y2, Y3).

## 0.1.264

- The owner found the room confusing (a beginner could not tell what points where): each working agent now has one solid tunnel from its own centre to the file it touches, with the packets running along it, instead of a faint line with dashes that started above the agent; the callout line is white, so the tunnel is the only coloured line; the root card no longer has a line through the middle of the hub, and the hub centre carries the project name below the agent ring, so the folder lines read as the project branching out.

## 0.1.263

- A room started on a project now shows the project runs and queues working in its other git worktrees, on the root's paths, so six lanes in six worktrees of LowBeam show in one room (S9, `server/lanes-source.js`, tested). A run in an unrelated folder is still skipped.
- A sixth OpenCode lane, `opencode6`, with its worktree `C:\GitHub\MachineRoom-opencode6` (the owner's choice for LowBeam: six OpenCode agents at once).

## 0.1.262

- The owner's first milestone passed: Claude used the room as a user would on ulolTris. It started `machine-room up --lanes --sessions` from the ulolTris folder (the room picked the folder by itself), gave four tasks in Dispatch separated by `---`, and confirmed. The OpenCode lane ran them in order on `machineroom/queue-20261024-192349` in 43 minutes for about 0.37 USD, each committed after ulolTris's `npm test` passed, with main untouched and nothing pushed, while the room showed each task live and turned green. Claude then played the built game: the Classic high score list records a game and marks it NEW #1; a held key moves Classic's piece 1 cell where Casual's slides 4 with the same default handling; Classic at phone width hides the hold and hard drop buttons that Casual shows; R restarts a game in play and on the game over screen (5 of 6 presses in play restarted; the one miss did not come back). Left for the owner: the Classic pause screen still lists hard drop and hold among the controls, and at phone width the Classic next box sits under the settings button.

## 0.1.261

- `machine-room up` with `--lanes` or `--sessions` and no Paperclip no longer prints `FAIL Paperclip does not answer` and the start-Paperclip advice: it prints `Paperclip is not running, and the lane and session sources do not need it.` and opens the room. Claude found the alarming line when starting the room from the ulolTris folder as a user would.

## 0.1.260

- Review note on D6: one fix. ARCHITECTURE and ORCHESTRATOR said OpenCode orchestrated up to 0.1.259; Claude took the role back earlier, so both now say OpenCode held it from 0.1.163 until Claude took it back. The README's opening, quick start, harness table and colour key were checked against the code and the live ulolTris run.
- README: the opening names the room's sources, a quick start on a project comes first, the harness table and a separate Paperclip section are new, and the stale lane, recording and hand-run lines are gone (task D6).
- ARCHITECTURE: the first paragraphs and Open work name the lane runner, queues, sessions and the optional Paperclip source, and Claude in Claude Code as the orchestrator; stale lines about the task label, recordings, hand-run and the child fade are fixed (task D6).
- HOUSE-RULES: the About paragraph says the room follows the lane runner, queues and sessions, and that Claude in Claude Code orchestrates (task D6).
- PLAN: a new Where we are and Next section, with the old plan from 0.1.37 kept below as history (task D6).
- ORCHESTRATOR: Claude in Claude Code orchestrates, the live lanes are `opencode` to `opencode5` and `claude`, `hermes` and `agy` are retired, and the state, loop and owner list are current (task D6).
- SOURCES: the owner's own Claude Code and OpenCode sessions are a built source (S7a and S7b), and the lane and queue status is current (task D6).
- README-DRAFT.md is deleted after its WebGL note, the contributor rules and the licence line move into README.md (task D6).
- AGENTS.md and GEMINI.md add the one-port serve command (task D6).

## 0.1.259

- Review note on S8b: no fixes in the branch. Claude renamed its own docs brief from D1 to D6, since D1 was taken and the brief parser test caught the repeat. Its tests also pass with TEMP set to an 8.3 short path. The `--replay` digests did not change. Full suite on the merge: 129 files, 2466 tests.

## 0.1.258

- Review note on S8: no fixes. The queue holds the lane lock for the whole queue and each task runs through `startLane`, which takes no lock of its own; queue logs start with `<lane>-`, so the lane source shows each task live. A dry run on ulolTris parsed its four tasks and found `npm test`. Its tests also pass with TEMP set to an 8.3 short path and with no APPDATA. The `--replay` digests did not change. Full suite on the merge: 129 files, 2451 tests.
- The Dispatch panel starts a queue on the room's project: several tasks in the box, separated by a line of `---`, run as `run-lane --project --queue`, which writes the queue file, refuses an uncommitted project or an allow-dirty switch, and carries `queue` and the task count in the runs list (task S8b).

- `npm run run-lane -- <lane> --project <folder> --queue <file> [--test "<command>"] [--minutes N]` runs the tasks in a plain text queue one after another on a new `machineroom/queue-<stamp>` branch, runs the project's tests after each task, commits each task that ends well and passes, stops at the first failed task or test with its changes left uncommitted, never touches main or pushes, and prints the branch and one line per task (task S8).

## 0.1.257

- TASKS.md has S8: `run-lane --queue` runs a list of tasks on a project one after another, runs the project's tests after each, commits each passing task on a new `machineroom/queue-<stamp>` branch and stops at the first failure, never touching main or pushing. The owner's milestone runs it on ulolTris, then LowBeam.

## 0.1.256

- Review note on S7b: one fix and the wiring. The reader imported `node:sqlite` at the top, so every bridge would have loaded SQLite and printed Node's experimental warning once the sessions source imported it; it now loads it with `process.getBuiltinModule` when it first opens the database. Claude added the reader to `createSessionsSource`'s default readers, so `--sessions` follows Claude Code and OpenCode sessions, and named OpenCode in the flag's usage line, the README and ARCHITECTURE. The `--replay` digests did not change.

## 0.1.255

- Review note on S7a: no fixes. The reader sends only `tool_use` and `tool_result` items, so a prompt or the assistant's prose never leaves the session file; frames still pass the bridge's key masking. Its tests also pass with TEMP set to an 8.3 short path, as on the Windows runner. The `--replay` digests did not change. Full suite on the merge: 127 files, 2410 tests.

## 0.1.254

- `docs/agents/HARNESSES.md` plans pluggable harnesses at the owner's request: where a harness is named today, one descriptor per harness in a browser-safe half and a Node half, a registry the pipeline, runner, recorder, bridge and panels read, `retired` in `lanes.json` as the on and off switch, and a generic ACP harness. Planned only; TASKS.md lists H1 to H4 as not dispatched.
- The room follows your own Claude Code sessions on its project with `--sessions` (or `MACHINEROOM_SESSIONS=1`): it reads each session file from where it starts, shows prompts and tool calls as runs, follows a subagent through its own file, skips the sessions `run-lane` starts (`--session-id`), and lists a `claude-session` agent beside the lane agents (task S7a).
- The OpenCode session reader follows the owner's OpenCode sessions on the room's project from `opencode.db`: it reads only the two session tables, sends one log line for each finished tool call, keeps a child session's calls in its parent's run, skips run-lane sessions, and ends a turn on idle or quiet (task S7b).

## 0.1.253

- AGY is retired in `docs/agents/lanes.json` for now, by the owner's choice (too slow): the room leaves it out and `run-lane` refuses it. The lane source tests that check AGY's lane shape use a copy with it brought back. TASKS.md has S7a and S7b: the room follows the owner's own Claude Code and OpenCode sessions on its project, read-only, with the owner's yes to reading their files under the home folder.

## 0.1.252

- `tests/temp-root.test.js` compares the folder `makeTempDir` returns with the resolved process folder, the one test 0.1.251 missed on the Windows runner. The full suite passes on this machine with TEMP set to an 8.3 short path.

## 0.1.251

- CI failed on 0.1.248 to 0.1.250 in tests from Q5a and Q5b. On the Windows runner TEMP is an 8.3 short path (`RUNNER~1`) and the project checks resolve the long one, so `makeTempDir` in `tests/helpers/tempRoot.js` now returns the folder through `realpathSync.native`; the 7 failures came back on this machine with TEMP set to a short path and pass with the fix. On the Ubuntu runner the checkout sits under the home folder, so `--project` on home is refused as holding this checkout before the profile rule, and the test now accepts either.

## 0.1.250

- `run-lane` prints the Claude lane's reply after a run, from the last top-level `result` line of its stream (`claudeReport` in `src/briefs/run.js`), where it printed `report: none`. Claude found it in a smoke run on a scratch project after Q5: OpenCode and Claude Code project runs both showed live, turned green and wrote what the task asked. TASKS.md no longer holds a real home path in W2a.

## 0.1.249

- Review note on Q5b: one fix, which the lane found and named. The source reopens a run it ended for quiet when its log grows again, but `createPipeline` dropped the second `running` status (its dedupe key) and every later line (the ended set), so the room still showed the run failed. A `running` status for an ended run now clears both, so the room shows the run again and reads its later lines and its real end; a test fails without the fix. Health's `unparsed` stays 0 in lane mode, since unreadable lines no longer become frames (X6). The `--replay` digests did not change. Full suite on the merge: 126 files, 2389 tests.

## 0.1.248

- Review note on Q5a and Q5c: one fix. Both were cherry-picked onto main, since their branches grew from the audit commit that still held the owner's user name; the audit rows they marked were joined by hand and masked again. Q5c's new Claude label tests used the owner's real user name in their example paths; they now use `someone`. Claude dry-ran the project checks after the merge: a project under `C:\GitHub` and the scratch project under temp are allowed, `C:\GitHub` and the profile folder are refused. The `--replay` digests did not change. Full suite on the merge: 126 files, 2376 tests.
- A project run resolves the project, this checkout, the main checkout and every lane worktree before its checks, refuses the user profile and folders that hold it, the OS temp folder and the runs folder, starts the harness with `PWD` set and `OLDPWD` and `INIT_CWD` removed, masks keys in the recording log and the stored task, and records Claude Code runs (task Q5a).
- A `run.end` for a run that is not the agent's current run no longer ends that agent; it ends only the working children of that run, so two runs of one lane cannot show the lane finished while the newer one works (X7).
- The lane fallbacks answer the agents, tasks, live runs, approvals, comments and costs reads from the lane runs at once when the bridge's last Paperclip probe is down. They fall back only when the source has a lane agent, and a Paperclip error goes through when it has none (X8).
- The Claude parser hears a child from any line that carries its call, not only a tool line, and keeps an `Agent` or `Task` with `run_in_background: true` open at its result (X9).
- A `Glob`, `Grep` or `LS` label for a folder outside the project shows its base name, and a stream-json `Bash` label shortens an absolute path under the user profile folder to its base name (X10).
- The lane source marks a log seen only when it adopts it, reopens a run ended for quiet when its log grows, waits for the lane lock, sends the held last line and only lines the reader marks read, keeps a run's start in the bridge history, reads `runs.jsonl` only when it changed, caps the held line at 1 MB, shows worktree runs from the repository's main checkout, and registers the lane parsers at bridge start (task Q5b).

## 0.1.247

- Briefs Q5a, Q5b and Q5c: the V5 audit's findings X1 to X17, in three parts that touch separate files.

- Read what changed on 2026-10-24 from 0.1.228 to 0.1.243 and wrote `docs/agents/AUDIT-2026-10-V5.md`, with 18 findings, the sharpest about a lane run that can work in the wrong folder.

## 0.1.246

- Two fixes from the first browser check of L3: the lane fallback of `/api/control/agents` gave lane agents the role `general`, so Dispatch's `Run on this project` section, which lists only agents with no Paperclip role, never showed; lane agents now answer with `role: null`, with a test. The waiting overlay no longer tells the owner to assign an issue in Paperclip: it names Dispatch and `npm run run-lane` first, and its titles say the live feed instead of Paperclip. A task typed in Dispatch then ran on OpenCode 2 on a scratch project and made its change there.

## 0.1.245

- Review note on L3: no fixes. `POST /api/control/runs` with a task and no briefs starts `run-lane --project` on the bridge's root, still behind `confirmed: true`, with the project checks and the dirty check on the server; it spawns `node` with `shell: false`, so the task text is one argument. `GET /api/control/runs` now carries the project folder's name for the confirm card. Full suite on the merge: 125 files, 2343 tests.

## 0.1.244

- Review note on L4: one fix. Claude Code's `usage` on the result line covers only the last turn (82 output tokens on the real scratch run), while `modelUsage` holds the run's totals per model (738); the summary now sums `modelUsage` and falls back to `usage`, with a test. On the real run the summary reads $0.289, 240,877 input and 738 output tokens. Full suite on the merge: 124 files, 2330 tests.
- The Dispatch panel starts a run on the room's own project when the lane source is on: `POST /api/control/runs` takes a lane and a task and runs `run-lane --project` with `--task`, the same project checks refuse this checkout, a lane worktree and a dirty folder, and the panel shows a confirm card with a switch for uncommitted changes (task L3).
- Claude Code runs record the cost of their last result line and both Claude Code and AGY record their input and output tokens, the lane costs sum those tokens for the board, and the Meters tab reads lane mode from the bridge health answer (task L4).

## 0.1.243

- Briefs L3 (start a project run from the drawer), L4 (costs and tokens for Claude Code and AGY, and the Meters check) and Q5 (read what changed on 2026-10-24).
- Review note on L2: no fixes. With the lane source on and Paperclip down, issues, live runs, comments and approvals come from the lane runs; writes to a lane task answer 409. Run queued and status frames now also send an `issues` notice (not log frames, so a few per run). The control client gained `health()` so the Approvals tab can tell lane mode apart. Full suite on the merge: 124 files, 2324 tests.

## 0.1.242

- Review note on L1: no fixes. With the lane source on and Paperclip down, `/api/control/costs` and the agents' spend come from `runs.jsonl` (this UTC month, per lane). The Meters tab tells lane mode apart by a failed backup read whose error is `Paperclip did not answer.` while costs loaded; a health flag passed down would be more direct, outside the brief's files. A lane with spend and no tokens shows `? in / ? out` on the board. `tests/candidate.test.js` failed once in the full run while L2 ran its own suite and passed alone. Full suite on the merge: 123 files, 2313 tests.
- The drawer and the cost board read the lanes' spend from the run records when Paperclip does not answer: `/api/control/costs` and the spend of `/api/control/agents` fall back to `server/lane-costs.js`, the board shows this month's spend with no budget and null tokens, and the Meters tab says backups belong to Paperclip (task L1).
- Lane mode reads its Tasks and Approvals from the lane runs: each open or recent run is a task with its briefs, a live run marks a working lane, the callout names its brief id, a task or comment write is refused, and a run start or end sends an `issues` notice too (task L2).

## 0.1.241

- Briefs L1 (costs and meters from the lane records) and L2 (tasks, approvals and the callout from the lane runs).

- CI on 0.1.240 failed on Linux in two of S6f's tests: their dry runs read the real `lanes.json`, whose OpenCode binary sits under `%APPDATA%`, which Linux does not set. The test helper now falls back to the file's fake `APPDATA` and `LOCALAPPDATA` beneath the real environment; the tests pass with both unset.

## 0.1.240

- `run-lane` sets `PWD` to the run's folder when it starts a harness. OpenCode takes its folder from `PWD`, so a project run started from a shell in this checkout worked in this checkout instead of the project (found on a scratch project: OpenCode read this repository's files, found no target and stopped without a change). `--standalone` did not change it. With the fix, OpenCode, AGY and Claude Code each made their change in the scratch project and nowhere else.

## 0.1.239

- A real Claude Code run (Sonnet, through `run-lane -- claude --project` on a scratch git project) confirmed the stream shapes S6g read from the docs, with one difference: this Claude Code's `Agent` tool answers at once and runs the subagent in the background, so the parser ended the child before its first line. A good `Agent` or `Task` result that comes before any line of its child now leaves the child open until the parent's run ends; a failed one still ends it, and a child heard from first still ends at its result. In the room the run showed Claude Code and its `Explore` subagent (`claude~1`) working at once, the child listed under its parent, and the parent's read and write of `src/math.js` beside the child's read of `src/strings.js`.

## 0.1.238

- Review note on S6g: two fixes. Its Claude command ran in `lane.worktree`, so it now takes the project folder like the others. A room served on another project still showed this repository's lane worktree runs, with their files mapped onto that project's tree (found by eye on a scratch project while S6g ran); the lane source now shows a run with no meta file only when the room's root is this repository, with a test. Claude ran AGY end to end on a scratch git project through `run-lane -- agy --project`: 1.4 minutes, the two asked changes and nothing else, the model `gemini-3.8-flash-high` accepted, the record carrying `project`, and the room on that project showing AGY working, then finished in green. Not yet checked: a real Claude Code headless run, so the hand-written `scenario-h` shapes (`parent_tool_use_id`, where a `Task` result lands) are unconfirmed. Full suite on the merge: 122 files, 2304 tests.

## 0.1.237

- Review note on S6b: one fix. Its AGY command ran in `lane.worktree`, which S6f had just changed to an optional project folder, so `run-lane -- agy --project` would have run AGY in its worktree; it now uses the same folder as the other harnesses. The README's two AGY lines now say AGY runs through `run-lane`. The lane also fixed AGY recordings, whose untimed lines sorted before the running frame, and added `src/model/parsers/agy.js` to the pack list. Not yet checked: a real AGY run through `run-lane`, and the model id `gemini-3.8-flash-high`. Full suite on the merge: 121 files, 2290 tests.

## 0.1.236

- Review note on S6f: two fixes. `projectProblems` refused a folder inside this checkout but not one that holds it, so `--project C:\GitHub` would have handed an agent every repository there; a folder that holds this checkout or a lane worktree is now refused, with a test. `run-lane` wrote the meta file just after opening the log; it now writes it first, so the lane source never sees a project log without its meta. Full suite on the merge: 121 files, 2279 tests.

## 0.1.235

- The HUD no longer shows "Paperclip is not connected" while the lane source is on: `/api/health` carries `lanes`, and Paperclip is optional then. Claude found it in the first browser check of a live lane room (three OpenCode lanes working at once, strips and active rows right).

## 0.1.234

- Review note on F8, P18 and S6e: no fixes. They were cherry-picked onto main, since their branches grew from the first version of the brief commit, which held profile-name fragments. F8 masks each run's joined text and also joins AGY's `text_delta` steps, where `scenario-g`'s split was; rebuilt from the raw run, the fixture matches the committed one byte for byte. P18 shares the room's card chain with the probe as `cardPlan`; 4 of 8 fixture layout digests changed (the others never fill a stack), and the seeded rows moved (tallest 5,601 at 40,000 files and 11,743 at 200,000). S6e found that `opencode acp` takes its model through `session/set_config_option`, sends a file call's path only in its first `tool_call_update`, asked for no permission, and shows a subagent inside the parent session rather than as its own. Full suite on the merge: 120 files, 2252 tests.
- AGY is a lane: `docs/agents/lanes.json` gives it a command line, `run.js` builds `agy --print PROMPT --output-format stream-json --model MODEL --dangerously-skip-permissions` in its worktree and summarizes its tool steps, `recording.js` maps `agy` to the `process` adapter and reads its log with the AGY parser, the lane source lists it, and `npm run hand-run` no longer takes an AGY run (task S6b).
- Claude Code runs headless as a lane: its stream-json parser reads the file, search and Bash tools, a `Task` or `Agent` call gives the child its own tool calls and strip until its result ends it, and the `claude` lane runs `claude -p ... --output-format stream-json` (task S6g).
- `run-lane --project FOLDER` with `--task` or `--task-file` runs a lane on another folder, refuses this checkout, a lane worktree and a dirty git folder unless `--allow-dirty`, writes `project` and `task` to the run record, and leaves a meta file beside the log (task S6f).
- The lane source reads `lanes.json` from this repository, shows a meta-file run for the room's root with its paths kept, and skips one for another folder (task S6f).
- README and `ARCHITECTURE.md` describe runs on another project and OpenAI-compatible models in a lane's `cli.model` (task S6f).

## 0.1.233

- Briefs S6f (a lane run on another project), S6b (AGY as a lane) and S6g (Claude Code as a lane), for the Sunday target.
- Review note on S6a: one fix. The source polled `runs.jsonl` (61 KB here) five times a second even with no lane running; it now reads the records only while a run is open. The README's run section now starts from `npm run serve -- up --lanes`, with Paperclip as the optional second source. The lane found that the page recomputes agent keys from adapter and name, so lanes `opencode2` to `opencode5` show as `opencode-2` to `opencode-5`; matching goes by `agentId`, so it was left. Not checked: a real lane run seen live in a browser. The `--replay` digests did not change. Full suite on the merge: 120 files, 2238 tests.
- The fixture builder masks a profile name or e-mail address split across chunks of one run, including two text deltas of one step, and refuses a key split across chunks (task F8).
- The scale probe now lays cards out through the same chain as the room, stacks included, so its layout digests and its covered and tallest rows describe what is drawn (task P18).
- A probe of OpenCode over ACP (`scripts/acp-probe.mjs`): the model is a session config option, tool calls start empty and fill in absolute locations, and a subagent arrives as a `subagent` tool call with its child calls tagged by `_meta` (task S6e).

## 0.1.232

- Briefs F8 (the fixture builder masks across chunks), P18 (the scale probe lays out what the room draws) and S6e (a probe of OpenCode over ACP).
- Review note on S5: no code fixes. The AGY parser reads the real run: the three renamed file tools, the `invoke_subagent` start (held from `ACTIVE` to its `DONE` so the label carries the prompt), the end at the first `manage_subagents` list that shows the child not running, and no open tool call. `scenario-g` is the real run; Claude checked it again for the profile name, user paths and e-mail addresses and found none (the one transcript path is masked to `C:/Users/user`). The lane found that `scripts/build-fixtures.mjs` masks per frame, so a profile name split across two chunks slipped through as two prefixes, and repaired them in the fixture by hand; the builder itself still has the gap. `ARCHITECTURE.md` describes the real shape at the merge. The `--replay` digests are the same apart from the new `scenario-g` line. Full suite on the merge: 119 files, 2227 tests.

## 0.1.231

- Review note on Q4a: no fixes. W1 (`planOpenSet`: every plan view that is open or lists files is open for the stacks and the layout, so a recent touch's folder is never stacked away), W4 (the working mask and the row key are rebuilt only on a real change) and W5 (follow's end clears the room's focus) are fixed, each with a test. The `--replay` digests did not change, and the lane found why: `scripts/scale-probe.mjs` lays out from `openChain` and never calls `stackOverflow`, so the probe does not see the room's stacks; a gap to close in the probe. Full suite on the merge: 119 files, 2219 tests.

## 0.1.230

- Paperclip is uninstalled from the owner's machine (its data folder is kept), and the README and `ARCHITECTURE.md` say that MachineRoom grew out of Paperclip and now runs its agents through its own lane runner; the Paperclip code stays as an optional source until each part has a replacement.

## 0.1.229

- Review note on Q4b: no fixes. W2 (packets only while the agent works; the touch burst stays), W3 (the strip reuses its two points and recomputes the dash distances only when an end moved) and W6 (any open `[role="dialog"]` blocks the HUD and room keys) are fixed, each with a test that fails on the old code. Escape still closes a dialog, since it is handled before the block; `?` no longer closes help while it is open. The `--replay` digests are the same before and after the merge. Full suite on the merge: 119 files, 2210 tests.
- The bridge shows lane runs live from the `run-lane` logs with `--lanes` or `MACHINEROOM_LANES=1`: it watches `%TEMP%\machineroom-runs`, sends each complete line as a frame through `accept()`, lists the lane agents in `/api/agents`, and ends a run on its record or after 10 quiet minutes (task S6a).
- The strip sends no packets after a run ends and still sends the burst at each touch (task Q4b).
- The strip reuses its two points and recomputes the dashed distances only when an end moves (task Q4b).
- The HUD and the room ignore their keys while a dialog is open, even when focus stays on the button that opened it (task Q4b).
- The folder layout takes its open set from the plan's open and files views plus the focus chain and the pins, so a recent touch's folder is never stacked or hidden (task Q4a, W1).
- The room keeps its working mask, and a card keeps its row frame key, until the activity, an agent, a focus array, the mask, a flash or a row changes (task Q4a, W4).
- Ending follow clears the room's focused agent, and a focus that names no agent view clears it too, so the room and the HUD agree (task Q4a, W5).

## 0.1.228

- Brief S6a: the bridge shows lane runs live from the `run-lane` logs, the owner's choice of run-lane as a service.
- `docs/agents/SOURCES.md`: what Paperclip costs the room, and a plan for a direct live source from `run-lane` (S6a to S6d), AGY's children from their transcripts, Claude Code hooks, and an ACP probe; a design note for after Saturday.
- Review note on Q4: no fixes. Six findings from 0.1.201 to 0.1.222, W1 (Medium: a recent touch's folder can be stacked and hidden while its parent is drawn open) and W2 to W6 (Low), each with its check; W5 and W6 are marked unproved. Briefs Q4a and Q4b fix them.
- AGY's real subagent: `invoke_subagent` spawns `PARENT~N` with the role and prompt, `manage_subagents` ends it at the first state other than running, the `subagent` DONE closes the call, and `read_file`, `write_file` and `edit_file` are known file tools; `scenario-g` replays the recorded run (task S5).

## 0.1.227

- A real AGY run through Paperclip with a subagent (run `ffd660e6`): the child appears as an `invoke_subagent` tool step and in `manage_subagents` states, its own steps are not in the parent's output, and this AGY's file tools are `read_file`, `write_file` and `edit_file`, which the parser does not know yet. Brief S5 reads it.
- Review note on S4: no fixes. The AGY parser turns a second `conversation_id` in a run into a subagent that works beside its parent, with its own key, focus, strip, packets, callout and chip (`agy > NAME`); the state and the engine needed no change, which the lane checked with a scratch test. The pipeline already passes `agentKey` to the parser at its one call site. The `--replay` digests are the same before and after the merge apart from the new `scenario-f` line. Not checked by eye: the browser pane was hidden, so the room did not render. Not checked against the real AGY: its subagent output has not been seen, so the rule may change once a real run is recorded. Full suite on the merge: 119 files, 2199 tests, in parallel on the first try.

## 0.1.226

- Review note on F7: no fixes. The fixture script writes `agents.json` for the default name (`fixtureNames`), which kept the change to one code file; a rename would also have needed `src/live/simulated.js`, a reader the brief missed. The mock reports a rejected hire as `error`, as the real client does, and still refuses to update it or give it a task. Full suite, build and pack check pass on the merge.

## 0.1.225

- Review note on F2: no fixes. Each change names its proof; spot checks hold (a chip shows a status word from `.mr-term::after`, not a ring, and a failed run turns the agent and chip red but leaves its files as they were). Every file under `src/` and `server/` is now in the code layout, the Replay and Live switch is described as `syncUrl` does it, and the DOM contract gains `.is-targeted`, `.is-lit` and `.is-dim`. The lane left the Version line, Known limits and Open work alone as asked. Full suite on the merge passed.

## 0.1.224

- The bridge checks that the project folder exists before it arms the file watcher, and a watcher that reports an error later drops back to polling. On Linux, Node's recursive `fs.watch` does not throw on a missing folder, so Q3d's fallback never ran there and CI failed its two watcher tests after the 0.1.222 push; the bridge would have stopped seeing new files. Found by CI, fixed by Claude.

## 0.1.223

- Review note on F1: two fixes at the merge. The README said the bridge needs no key of its own, but the optional decision route reads `OPENROUTER_API_KEY`; and its warm start line described the old sphere, where V21 keeps every card whose role did not change. The rest checks against the code: the cabinet sphere, packets, travelling strands, motes, the flat board, the lanes, the 6 second subagent hold and the probe rows. The lane noted that the HUD help says `F` follows the working agent while the room follows the touched card, and that `README-DRAFT.md` is now only history. Full suite on the merge passed.
- An AGY run's other conversations become subagents that work beside their parent, from `conversation_id` alone: the parser spawns `PARENT~N` at the conversation's first step, credits its calls to the child and ends it when the parent acts again, and `scenario-f` plays it through the fake Paperclip (task S4).
- Audit of the room, version 4 (task Q4): 6 findings in `docs/agents/AUDIT-2026-10-V4.md`, no code changed.
- The fixture builder writes the default agent list as `public/fixtures/agents.json`, the file the default replay reads, and a test compares the two (task F7).
- The mock control client reports a terminated agent as `error` like the real client, while both still refuse it a task and a settings change (task F7).

## 0.1.222

- Briefs S4 (a subagent that works beside its parent, read from AGY's conversations), Q4 (audit what changed since Q3) and F7 (the fixture name and the mock's terminated status).
- Review note on F3: no fixes. Each changed line names the code that proves it, `PAPERCLIP-API.md` was left alone with a reason, and the new `.env.example` lines hold only empty values or comments; every reader treats an empty value as unset, and the history audit finds nothing in it. Two gaps the lane found and left, both outside its files: `npm run fixtures` with no name writes `sandbox-agents.json` while the default replay reads `agents.json`, and the mock control client can report `terminated` while the real one reports `error`. Full suite on the merge: 118 files, 2183 tests, in parallel on the first try.

## 0.1.221

- Review note on F4: no fixes. `tests/e2e-room.test.js` runs a task for each of the five fake agents at once and, after every activity, the room's pure layers (`viewInput`, `planFolderView` at depth 2, `openChain`, `stackOverflow`, `cardSize`, a warm `layoutSphere`, `stripPoints`, `packetSpots`), with the checks the brief named and a second play that gives the same layouts; it takes about 6 seconds. The sandbox tree draws at most 4 cards, so the stack limit holds there without being pressed; `tests/sphere.test.js` covers full stacks. The lane noted that a subagent's `runs` stays 0 in `state.js`, since it reports only a spawn and an end. `roomInputs` and `playFrames` moved to `tests/helpers/loop.js`. Full suite on the merge: 118 files, 2181 tests, in parallel on the first try.

## 0.1.220

- Review note on F5: no fixes. `tests/serve-fake.test.js` starts the fake Paperclip and `bin/machine-room.mjs` on free ports with a temporary `agent-sandbox` and dist, checks the address, the page, health, agents, tree, a Hermes task whose reads land on the sandbox paths, `doctor` (0 against the fake, 1 against port 1) and `up`, and stops every child with `killTree()`. The steps in `ARCHITECTURE.md` for the fake worked as written, and no defect was found. The lane noted that `POST /api/control/issues` does not read `confirmed`; the docs name only a lane run, a merge and a backup as needing it. Full suite on the merge: 117 files, 2180 tests, in parallel on the first try.
- End to end room test (task F4): five fake Paperclip agents play through the bridge into `createPipeline` and `apply`, and every activity runs the folder plan, the warm sphere layout, the strips and the packet pool.
- README brought up to 0.1.219 (task F1): the cabinet sphere and stacked folders, the packets on the strip, the travelling strands, the flat cost board and the dust motes, the subagent hold, the scale probe rows, the lanes and the key note.
- Read ARCHITECTURE.md against 0.1.219: the packed folder plan and its stack limit, the packets and travelling strands, the command flags, the code layout, the hub, strip and card class lines, and the Replay and Live switch.
- `tests/serve-fake.test.js` starts the fake Paperclip and the one-port room together and checks the viewer, health, agents, tree, a Hermes task's reads, doctor and up (task F5).
- The control client doc names the real client beside the mock, drops the C2b wait notes, says where reasoning effort and subagents are kept and how a terminated agent is reported (task F3).
- The candidate doc lists `--help` (task F3).
- The recording doc covers `npm run run-recording`, counts socket events rather than frames, and names `PAPERCLIP_API_KEY` and `sandbox-agents.json` (task F3).
- The backup doc says the bridge sends no token, so the backup routes work only in `local_trusted` mode (task F3).
- The plugin page doc names `Hud.jsx` for the C, L and `?` keys and the model list in `server/models.js` (task F3).
- `.env.example` adds the project and workspace ids, the briefs folder, the settings file, the assistant and decision settings and the Paperclip token (task F3).

## 0.1.219

- Briefs F1 to F5, the finish line before Saturday: the README, ARCHITECTURE and the other user docs read against the app, and two end to end checks against the fake Paperclip (the room's engine layers, and the one-port room).
- Review note on G4c: no fixes, 31 minutes. The three images show the flat cost board, the straight striped strips, the corner brackets and the drawer on Dispatch, each 1280 by 800, under 170 KB, with no text chunks and nothing private. They were taken at 0.1.208, before V21 and V22, so the folders sit on the old sphere and the strips carry no packets; a retake waits until the owner has looked at the cabinet sphere.

## 0.1.218

- Review note on V21: no code fixes. The activity and plan digests are the same before and after the merge, and every layout digest changes, as the brief expected. The lane went past the brief's file list in three test files whose assertions the new scales, the probe row and the digests broke, and said so; it dropped the probe's move rows, since a card that changes role now moves on purpose. `ARCHITECTURE.md` was brought up to the cabinet sphere at the merge (the sphere line, the card layout, the overview and layout numbers). Not checked by eye: the browser pane was hidden. Full suite on the merge: 116 files, 2173 tests, in parallel on the first try.

## 0.1.217

- Review note on V22: one fix at the merge. The 5 packets of a burst were all sent at the same moment, so they travelled stacked as one point; they now leave 30 ms apart. The lane found that the scatter came from a second path (`fillStrandDirect` and its offsets) as well as `strandPoints`, and fixed both. `ARCHITECTURE.md` describes the packets and the travelling strands. The `--replay` digests are the same before and after the merge. Not checked by eye: the browser pane scales an emulated viewport, so 3 pixel points cannot be judged there. Full suite on the merge: 116 files, 2163 tests, in parallel on the first try.
- The strand points sit on their line and travel along it at 2000 units a second when the folder is on a working agent's path (task V22).
- Each agent's strip sends yellow packets every 90 ms and a burst of five at each tool.start, green after a good run and red after a failure, from a fixed pool of 24 points (task V22).

## 0.1.216

- Review note on Q3d: no fixes. V6 (one glow texture for every strand, freed once at teardown; a build clears without freeing it), V7 (a strand writes its colour and opacity only when its yellow, lit or dim level moved) and V12 (the bridge stays on its poll when the watcher cannot be armed, after a burst and at start) are fixed, each with a test that fails on the old code. The startup half of V12 went past the brief's wording, and the lane said so. The `--replay` digests are the same before and after the merge. Not checked by eye. Full suite on the merge: 116 files, 2156 tests, in parallel on the first try. The first run of Q3d ended with `provider.content-filter` before any change; the second run did the work.

## 0.1.215

- Review note on Q3c: no fixes. A seek clears the follow timers, the pending card and the held card and aims again from the newest touch; ending follow (a click on empty space, a card head or a row, `focusPath`) tells Stage through `onPick(null)`, which clears the badge (`focus(null)` returns early); the HUD keys skip inputs, selects and dialogs. The `--replay` digests are the same before and after the merge. Not checked by eye. Full suite on the merge: 116 files, 2152 tests, in parallel on the first try.

## 0.1.214

- The owner chose to keep an agent's focus on its last file during a tool call that names no file (audit finding V3); `ARCHITECTURE.md` says so under Known limits.
- Review note on G3g: no fixes. Two lines changed, each with the code that proves it (the obstacle gap is the half diagonal plus the radius plus 60, and the layout numbers are measured again on the sphere, dated 2026-10-23); the brief's other examples were already right or fixed by Q3, and the lane said so rather than rewriting true lines. V21 will change the sphere's numbers again.
- The cabinet sphere (task V21): top-level folders sit on a packed first shell sized by their count, closed children stack behind their folder four deep with the rest counted on the back, and the open path steps out 650 units per level with its siblings fanned; cards are smaller and near uniform, and the scale probe's overlap row is now a covered row.

## 0.1.213

- Review note on Q3a: no fixes. V1 (the depth mesh starts at its card's place, so the root's no longer sits at the hub centre), V2 (a seek clears each row's cached file and counts) and V10 (the row loop is skipped while the newest activity, the mask, the flashes, the fades, the dimming and a row revision are unchanged) are fixed, with tests that a flash, its end, a fade and a new activity each still repaint. The `--replay` digests are the same before and after the merge. Not checked by eye. Full suite on the merge: 114 files, 2137 tests, in parallel on the first try.

## 0.1.212

- Review note on Q3b: no fixes. V5 (red stripes when the last call failed), V8 (a subagent's chip is removed with its view, queued when a seek removes it), V9 (every chip, a subagent's too, takes the click) and V11 (a line's buffer is written only when an end moved) are fixed, each with a test. The `--replay` digests are the same before and after the merge. Not checked by eye. Full suite on the merge: 113 files, 2131 tests, in parallel on the first try.

## 0.1.211

- Briefs V21 (the cabinet sphere: a packed first layer of top-level folders, subfolders stacked behind their folder, the working path stepping outward) and V22 (packets on the lines), from the owner's sketch.
- The strip turns red when a working agent's last tool call failed, before the working yellow (task Q3b, V5).
- A subagent's chip is removed with its view, element, CSS3D object and map entry (task Q3b, V8).
- Every terminal chip, including one made later, gets the room's pick handler (task Q3b, V9).
- Each agent's link line and callout line are written only when an end moved (task Q3b, V11).
- The depth mesh of a card starts at the card's position, rows drop the old state's file after a seek, and a paused replay skips the row loop when nothing changed (task Q3a).
- Follow mode resets on a seek and ends on a card head, a card row or empty space, a seek drops the label timers `focusPath` set, and the HUD keys ignore a target inside a dialog (task Q3c).
- The strands share one glow texture and skip colour and opacity writes that change nothing, and the bridge keeps polling when its watcher cannot be armed again (task Q3d).

## 0.1.210

- Review note on Q3: no fixes. 16 findings, each with a file and line, six proven by a Node check; V1 (the root card's depth mesh left at the hub centre) checked here against `cards.js`. V16 fixed at the merge. V3 held for the owner. Briefs Q3a to Q3d take the rest.
- Bring the room lines of `ARCHITECTURE.md` up to date for the sphere layout: the warm and cold layout times, 222 cards, 0 overlapping layouts, a 12,819 unit tallest layout, 0 moves over 150 units and a 33 unit worst move from `npm run scale-probe` on 2026-10-23, the frame times marked as measured before the redesign, and the obstacle clearance.

## 0.1.209

- Retake three README screenshots (task G4c): overview with two working agents, follow mode close up, and control drawer, showing the bottom right cost board, straight striped strips and default motes with no grain.

- Brief G3g (bring the known limits and the numbers in `ARCHITECTURE.md` up to date).

## 0.1.208

- Brief G4c (retake the three README screenshots that show the old cost board and strip).

## 0.1.207

- Review note on Q2: no fixes. Its table found every reduced motion rule in `ARCHITECTURE.md` in place but one (a closing list's ghost still faded; now it goes at once), and the camera and strands now share one media query listener. The `--replay` digests are the same before and after the merge. Not checked by eye. Full suite on the merge: 112 files, 2118 tests, in parallel on the first try.

## 0.1.206

- Two more OpenCode lanes, `opencode4` and `opencode5`, at the owner's request (DeepSeek V4.1 Flash runs slowly enough that more lanes help): `lanes.json`, their worktrees and `VALID_LANES` in `src/ui/panels/briefs.js`. Each OpenCode lane's notes name the other four.

## 0.1.205

- The fine dust is motes in the 3D void now, at the owner's request: it was 600 points of size 4 packed within 2300 units of the hub at 0.09 opacity, too small and faint to see from the overview, while the grain overlay read as white noise on the screen. Now 1400 motes fill the volume from 400 to 9000 units, each a crisp 3 pixel point (`sizeAttenuation: false`) at an opacity of 0.25 plus 0.75 of the strength, and grain starts off (a browser that saved grain on keeps it until it is switched off in Settings). Checked in replay at 40,000 files: small specks across the space around the room. Full suite: 112 files, 2115 tests.

## 0.1.204

- Review note on S2g: no fixes. The scenario-e agent keys did not match the fake's `urlKey`s except for `orchestrator` and `hermes`, and a plain match would have given Hermes the one line delegate run; the lane mapped `orchestrator` and `opencode` to the fake agents instead and said so. The live path now carries an orchestrator and subagents end to end in `tests/e2e-loop.test.js`. Full suite on the merge: 111 files, 2108 tests, in parallel on the first try.

## 0.1.203

- Review note on G4b: no fixes. Five images at 1280 by 800, each under 400 KB, holding only image chunks (no text or metadata), with no paths, e-mail addresses, keys or imagery from the show; `drawer.png` and `scale.png` are new, so the README's links now all resolve. AGY branched at 0.1.191, so `overview.png`, `closeup.png` and `drawer.png` show the old cost board floating below the hub and the bright yellow strip with its bends, which V19 (0.1.196) and 0.1.202 replaced; `connect.png` and `scale.png` still match. It ran 186 minutes by hand, much of it stalled until the owner asked for a status report.

## 0.1.202

- The strip from a working agent to its file is one straight line now, faint white with yellow stripes, at the owner's request: it was two parallel bright yellow lines with additive blending at 0.9 opacity, bent through a rise and a level run, so it glared and met the card at a sharp angle. `stripPoints` gives the two ends; the band helpers are gone. Checked in replay at 40,000 files: each working agent's strip runs straight down to its card as a faint dashed line. The `--replay` digests are the same.
- Reduced motion reads one shared media query that follows a change event and is removed when the room is disposed (task Q2).
- Under reduced motion a closing list fades out at once, and a test holds the fine dust near the camera still (task Q2).
- Audit of the room, version 3 and what followed it (task Q3): 16 findings in `docs/agents/AUDIT-2026-10-V3.md`, no code changed.
- A fifth fake Paperclip agent, the Orchestrator, and per-agent scripts so it and OpenCode Go play the scenario-e runs while Claude, Hermes and agy keep the sandbox runs (task S2g).

## 0.1.201

- Briefs S2g (the orchestrator and subagents through the fake Paperclip), Q2 (reduced motion across the room, version 3) and Q3 (read what the redesign changed).

## 0.1.200

- Review note on S2f: no fixes. The `--replay` digests are the same before and after the merge. The look was not checked: with the preview pane hidden the room's animation frames do not run, so the replay clock stayed at 00:00 and no chip was drawn; the hold rests on the tests of `childFade` and `childEndIsFresh`. Full suite on the merge: 111 files, 2106 tests, in parallel on the first try.

## 0.1.199

- Review note on V20: no fixes. Its sums match `src/styles.css` (the face is 2 px taller than `cardHeight` for its border, the tab sits 8 px above the face, each back is shifted 12 px right and up), the `--replay` digests are the same before and after the merge, and the lane's sphere rows did not change. The look was not checked: the hidden preview pane renders too slowly for the close-up camera to reach a card. The merge also fixes a V19 overlap seen in that check: the follow, live and toast badges sat at the bottom right over the new cost board, and from 900 px wide, where the board shows, they now sit 16 px to its left (`.stage-badge`). Full suite on the merge: 111 files, 2098 tests, in parallel on the first try.
- Hold an ended subagent at full opacity for 6 seconds, then fade it over 1.5 seconds on wall time at any replay speed, and keep the hold when the parent's run ends (task S2f).

## 0.1.198

- Brief S2f (keep a subagent in view long enough to see). The hub line of `ARCHITECTURE.md` still said agents park only between runs; it now says they stay parked.

## 0.1.197

- Review note on S2e: no fixes. The `--replay` digests of the other fixtures and recordings are the same, and `fixtures/scenario-e` is added (34 activities, 9 layouts). Checked in replay at `/?replay&fixture=scenario-e`: the orchestrator floats above the hub in its armillary shape, and the room shows the three subagents (`OpenCode Go > Count the exported functions`, `OpenCode Go > Check the test names`, `Hermes > Review the release notes`), each with a chip and an indented HUD row; the chips have faded to nothing by the end of the run. This is the first time either was seen. The fade runs on wall time and lasts 1.5 seconds, so no screenshot caught a subagent. Full suite on the merge: 110 files, 2084 tests, in parallel on the first try.

## 0.1.196

- Review note on V19: two fixes. (1) The brief put the board inside the element that carries the screen effects filter, and in the browser fish eye at full strength bent it into a trapezoid with blurred text; the board is a panel to read, like the HUD, so it now hangs on the surface element outside the filter, with `z-index: 2` above the vignette and grain overlay (the control drawer still opens over it). (2) A press or a wheel on the board reached the camera, so dragging on it orbited the room and scrolling its rows zoomed; `camera.js` now skips `.mr-board` as it skips the HUD and the cards. Checked in replay at 40,000 files and 1280 by 800: the board sits 16 px from the right and 18 px above the transport bar, flat with fish eye on, and hidden at 860 px wide. The `--replay` digests are the same before and after the merge. Full suite on the merge: 109 files, 2074 tests, in parallel on the first try.
- A replay with an orchestrator and subagents (task S2e): `?replay&fixture=scenario-e` loads four runs, three subagents and one failed Claude run from `public/fixtures/scenario-e-*`.
- The depth plane of each card now covers its face, tab and faint folders, with the sizes and offsets from the stylesheet in a pure helper; the replay digests and the probe's sphere rows are unchanged (task V20).
- The cost board is a fixed 280 px screen panel at the bottom right, above the transport bar, with scrollable rows, and it takes no part in the card layout or the overview fit (task V19).

## 0.1.195

- Briefs V19 (the cost board as a screen panel), S2e (a replay with an orchestrator and subagents) and V20 (the depth plane covers the tab and the faint folders).

## 0.1.194

- Review note on V18: one fix. The obstacle clearance used half of `CARD_CLEARANCE` (20) where the brief says 40; it is 40 now. The `--replay` digests of every fixture and local recording are the same before and after the merge. Checked in replay at 40,000 files and 1280 by 800: the overview is closer (median card width 32 px), and the board still has 3 cards over it on screen, one of them the root, which the brief keeps in place and which always meets the board's ball. Moving the board beside the hub put 13 cards over it and below and right of the root 7, so it stays where it was; a clearance in 3D cannot keep a panel clear on screen in the sphere room. Full suite on the merge: 109 files, 2070 tests, in parallel on the first try.

## 0.1.193

- Review note on G3f: one fix, which the lane found. Follow mode was meant to stay still when the next card already sits in the middle two thirds of the frame, but `room.js` passed the card's screen box where `followTarget` expects `{ width, height, card }`, so the check never held and the camera always moved after the 4 second hold; the room now wraps the box. The merge also brings the agent lines of `ARCHITECTURE.md` up to date (agents stay parked; the strip and brackets replaced the dashed trace). The README links `drawer.png` and `scale.png`, which wait for AGY's G4b. It ran on OpenCode 3. Full suite on the merge: 109 files, 2064 tests, in parallel on the first try.

## 0.1.192

- Review note on P17: no fixes. 165 lines removed and 13 added; the `--replay` digests of every fixture and local recording (102 lines) are the same before and after the merge, and `npm run pack-check` passed in the lane. `dirname` is slower than the old `parentPath` (239 ms against 6 ms over 200,000 paths) but the room calls it only on focus paths and drawn cards. It ran 8 minutes and 3 cents. Full suite on the merge: 109 files, 2064 tests, in parallel on the first try.
- Remove what the redesign left unused (task P17): `route.js`, `layout.js` and `fastPath.js` are gone with their tests, `curvePoint`, `SAG` and `SAG_MAX` are out of `strings.js`, and `dirname` from `paths.js` is now the one path helper because it normalises Windows separators and repeated slashes.
- README for the room, version 3 (task G3f): the folder sphere, the parked agents and the orchestrator above the hub, the strip and corner brackets, follow mode on the touched card, the always-present tree, and the Settings panel with its depth slider and five screen effects.
- The sphere layout keeps cards clear of the cost board while it is shown, the overview fits only the hub, the board, the root and the pinned cards, and the probe prints the overview distance (task V18).

## 0.1.191

- Briefs V18 (the cost board and the sphere's overview) and P17 (remove what the redesign left unused); G3f runs beside G4b.
- Fresh screenshots for version 3 of the room (task G4b): overview with two working agents, follow mode close up on one working agent, connect screen, control drawer open on Dispatch, and a seeded room at 40,000 files, each under 400 KB.

## 0.1.190

- Review note on V17: three fixes. (1) The fish eye's barrel map was a base64 PNG written into `Stage.jsx`, and it does not decode: after the header its next chunk has a garbage type and a length of 3.8 billion. With no map, `feDisplacementMap` only shifts the picture, so the fish eye never bent anything, and its timing was taken that way. `src/ui/barrel.js` now draws the map (128 by 128, each point pulled toward the centre by r - 1, the centre and the rim still) on a canvas at load, with a test; the filter uses `color-interpolation-filters: sRGB` so 128 means no shift, and the scale is 240 at full strength (the map moves a pixel at most a quarter of the scale), not 40, which moved about 5 pixels. Checked in replay: the map decodes at 128 by 128 and the picture visibly bulges at full strength. (2) The key handler skipped every key whose target was a button, so after clicking any HUD button, `F`, `0`, `T` and the rest did nothing until the room was clicked; it now skips only Space and Enter on a button, and every key inside the Settings dialog. The fish eye's cost was not measured again with the working map. It ran 71 minutes. Full suite on the merge: 111 files, 2075 tests, in parallel on the first try.

## 0.1.189

- Review note on V15: one fix, a merge. V15 removed V14's bracket code from `agents.js` while S2d added the child views there, so the merge kept S2d's code and dropped `syncTargets`, `BRACKETS` and `wantedTargets`. Checked in replay: the touched card keeps full opacity and its four brackets while the cards off the path fade to 0.25 over about a second, and after `F` the touched card grew from 81 to 229 px wide as the camera closed in. It ran 15 minutes and 9 cents. Full suite on the merge: 111 files, 2064 tests, in parallel on the first try.

## 0.1.188

- Review note on S2d: no fixes. No fixture or recording reports a child, so the room was not checked by eye; the tests build a child view, fade it and check the chip title and the HUD rows. The number keys stay on top agents because `Stage.jsx` maps them to the roster. It ran 12 minutes and 10 cents. Full suite on the merge with V16: 110 files, 2053 tests, in parallel on the first try.
- Follow mode (task V15) now follows the folder card that holds the touched file, wide with its parent or close alone, holding each card 4 seconds, staying still when the next card is already in the middle two thirds, and easing over 1.2 seconds; cards off a working agent's path dim to 0.25 with their lines and strands while the path cards and lines glow, the V14 brackets move into `cards.js`, and `tests/follow-card.test.js` covers the hold and the middle rule.

## 0.1.187

- Review note on V16: one fix. The probe's tallest row read 17,674 units at 40,000 files and 18,809 at 200,000: a folder at depth d sat 1700 + (d - 1) x 1000 units out, so a touched path 9 to 12 levels deep went past 10,000 units, the overview fit all of it, and in the browser the 157 cards of the 40,000 file replay had a median width of 14 px. The shells now step 1000 units to depth 3 (`FULL_SHELLS`) and 400 beyond (`DEEP_STEP`): the row reads 9,703 at 40,000 files, the cards still never overlap, and no layout moves over 150 units. The sphere in the overview is still small at that size, and the hidden browser pane here could not judge its look; V15's follow mode is the next step. The cost board is no longer an obstacle for the cards (the sphere layout has none). It ran 20 minutes and 16 cents. Full suite on the merge: 109 files, 2039 tests, in parallel on the first try.
- Subagents drawn beside their parked parent (task S2d): a child takes the next spare shape at 0.6 of its parent's size, joins it with a short line, shows a chip titled PARENT > NAME, fades out over 1.5 seconds after it ends, and the HUD puts it under its parent with a subagent tag.

## 0.1.186

- Add Settings panel in the HUD with always-shown folder depth slider, screen effects switches and strength sliders, pure effectSettings with persistence in machineroom.settings, vignette and grain CSS overlay, fine dust WebGL point field in void.js, and chromatic aberration and fish eye SVG filter (task V17).

- Review note on V14: no fixes. Checked in replay: the agents stay on the ring, the strips run to the cards and the brackets are `#e5ff00`, 14 px corners on one or two targeted cards while agents work. The brackets are added from `agents.js` by finding the card's element through `data-path` and re-adding `is-targeted` each frame, because `cards.js` was not in the brief and rewrites the class name; V15 moves them into `cards.js`. `createHub` now takes the agents, so the orchestrator has no slot. No recording holds an orchestrator, so its place above the hub was not seen. Full suite on the merge: 111 files, 2054 tests, in parallel on the first try.
- Agents stay parked at their hub slots with the orchestrator above the centre, and the dashed trace is now a two-line strip that runs to the touched file row with four corner brackets on its card (task V14).
- Wire the folder sphere into the room (task V16): cards are placed by `layoutSphere`, the plan keeps every folder to depth 2 by default through `room.setOptions`, every string is a straight line from the centre or its parent, new cards and opened item lists fade over 0.4 seconds, `layoutCards` and its tests are gone, and the probe chain rows use `layoutSphere` with 0 overlaps.

## 0.1.185

- Review note on V11: no fixes. The plan skip in `cards.js` is complete: `state.js` always replaces an agent's `focus` array, never changes it in place, so the identity check sees every new touch; recent touches age with `state.latest`; a pin, a seek (`sync`) and a new obstacle bump `pinnedVersion`; a child agent from S2c changes the agent count. Checked in replay by seeking: the cards and rows still follow the run. The p95 target of 33 ms was met at 40,000 files and missed by 3 ms at 200,000. `fastPath.parentPath` repeats `dirname` without its checks, and `strandPoints` now repeats the curve's sag formula; V16 replaces the curves with straight lines. It ran about 127 minutes. Full suite on the merge: 110 files, 2047 tests, in parallel on the first try.

## 0.1.184

- Review note on V12: two fixes. (1) The probe rows timed 39 cards, but with V13's `alwaysDepth` the room can draw 300, and there the cold layout took about 1.2 seconds (370 ms for the 158 cards of the 200,000 file tree at depth 3): `settleDirections` ran all 600 passes, because the pull toward each card's starting direction keeps a crowded cone from getting under its stop of 0.15 units. It now also stops at 2 units (the 10 unit margin stays) and when the worst overlap has not improved by 1 percent in 25 passes, and the repair after it handles the rest: 300 cards in 110 ms and the 158 in 91 ms, no overlap, warm adds unchanged (about 1 ms, nothing else moves). (2) The places carried their card size as hidden, non-enumerable properties for the next warm start, which a copy of the values lost; they are plain properties now. The shells are 1700 and 1000 apart, not 1400 and 700, so the 300 folder and 80 child tests do not overlap. It ran 49 minutes and 20 cents. Full suite on the merge: 109 files, 2043 tests, in parallel on the first try.

## 0.1.183

- Review note on S2c: no fixes. No fixture or local recording holds a `subagent` or `delegate` line, so the `--replay` digests are the same for all 95 (the parser tests use the line shapes S1a quotes). The engine and the event log skip the two new types; until S2d a child appears only in the HUD agent list, and `src/live/livePlayer.js` still gives no `parent` or `depth` in its snapshot (S2d). It ran 15 minutes and 9 cents. Full suite on the merge: 108 files, 2031 tests, in parallel on the first try.

## 0.1.182

- Review note on V13: no fixes. With `alwaysDepth` 0 the `--replay` plans digests are the same before and after for all 94 fixtures and local recordings (the lane's worktree has only the 5 fixtures). The cap of 300 counts the root, and parents share it breadth first in name order; `pinned` is only ever `true`, so V16 reads `view.pinned === true`. Full suite on the merge: 107 files, 2020 tests, in parallel on the first try.
- The folder plan keeps every folder down to a chosen depth in the room, closed and pinned, capped at 300 with the rest in back layers, while only the paths agents touch now or recently open and list items (task V13).
- Subagents in the state (task S2c): the OpenCode and Hermes parsers emit `agent.spawn` and `agent.end` beside the existing `other` tool call, `state.js` adds children with parent and depth up to 3 and closes them on the parent's run end, `player.snapshot()` gives parent and depth, and 9 tests cover the children and both parser lines; every fixture and local recording replays to the same activities as before.
- The folder sphere layout (task V12): `src/engine/sphere.js` puts the root 1000 below the hub centre, every folder on a shell by depth (1700 for the first shell and 1000 between shells), spreads top-level folders by a Fibonacci spiral inside a 25 degree cap at each pole, keeps every pair of cards at least their half diagonals plus 40 apart and every card clear of the hub, and holds warm places still while moving only a crowded family; `scripts/scale-probe.mjs` times the 200,000 file tree cold and warm and counts 0 overlapping chain layouts, and `tests/sphere.test.js` covers 300 folders, 80 siblings, shells and the root.

## 0.1.181

- Briefs for the room, version 3 (the owner's redesign): V12 (the folder sphere layout), V13 (the plan for an always-present tree), S2c (subagents in the state, replacing S2a and S3a), V16 (wire the sphere, straight lines and the fade in), V14 (agents parked on the hub, the orchestrator on top, a yellow strip and corner brackets), V17 (Settings: the depth slider and the screen effects), V15 (the camera on the touched card, the rest dims), S2d (subagents beside their parent, replacing S2b) and G3f. G4b waits for V17.

## 0.1.180

- Review note on P15: one fix. The lane met the CPU budget by closing the watcher on a burst and polling, but it polled with reads back to back, and the brief's CPU row counted only the bridge. Each `git ls-files` keeps about one core busy (measured 0.36 to 0.45 seconds of CPU in 0.4 seconds at 40,000 files), so at 40,000 files the burst started 24 reads, about 74 percent of a core in git on top of the bridge's 8, against 66 percent for the bridge alone on main. The poll now starts a read only when three times the last read's length has passed since it ended: at 40,000 files the burst starts 6 reads (git about 18 percent, the bridge 2), and the last file still arrives in 1.5 seconds; at 200,000 files 4 reads, the bridge 7 percent, the last file in 1.7 seconds, a new file in 1.8, every budget met. It ran 47 minutes and 13 cents. Full suite on the merge: 107 files, 2010 tests, in parallel on the first try.

## 0.1.179

- Review note on G3e: one fix, from the brief. Its check, every command and number in the README must appear in `ARCHITECTURE.md`, led the lane to remove `paperclipai run` (twice), the speed clamp of 0.25 to 64, the 5 second arrow seek and the seven drawer tabs, all true in the code; they are back. The links to `drawer.png` and `scale.png` stay broken until AGY's G4b. Full suite on the merge: 106 files, 2007 tests, in parallel on the first try.

## 0.1.178

- Review note on P16: no fixes. 661 lines out, 5 in. The `--replay` digests of the activities, folder plans and layouts are the same before and after for all 91 fixtures and local recordings (the lane's worktree has only the 5 fixtures). `treeFromState` in `layout.js` now has a caller only in `tests/live.test.js`; it stays, as the brief asked. Full suite on the merge: 106 files, 2005 tests, in parallel on the first try.
- Remove the collapse plan and the whole-tree layout (task P16): `src/model/collapse.js` and its tests are gone, `layoutTree` and the helpers and constants only it used are out of `src/engine/layout.js`, and the scale probe no longer times a collapse or hashes one, while the activities, plans and layouts digests stay the same.
- README for big repositories (task G3e): a Big repositories section with the measured numbers at 40000 and 200000 files, `scale` and `fps` among the query parameters, and a Screenshots section for the four images, which replaces the placeholder line.
- Brief P15 (the bridge on a real 200,000 file checkout): `scripts/scale-live.mjs` and `npm run scale-live` build a seeded git checkout under `%TEMP%\machineroom-scale\FILES-SEED` (reused, a 2 GB free check, batch writes with bounded open files, the scale author), start `createBridge` in a child process on the dead port 3999 and print the live rows; `tests/scale-live.test.js` runs it at 2,000 files with bursts of 200 and checks the new file and that no ignored file is sent.
- The bridge drops its recursive watcher when a burst starts and polls until two quiet seconds, and a folder-shaped `GET /api/tree` reuses a tree read in the last second: at 200,000 files the folder gzip row falls from 2113 to 307 ms, the new file row from 2187 to 1751 ms and the two CPU shares from 70.35 and 69.85 to 10.85 and 8.19 percent (task P15).
- Cut per-frame costs in cards and strings at 200,000 files (task V11): parentPath helper, bail out on unchanged card view inputs, skip redundant card DOM and transform writes, and cache string scatter offsets.

## 0.1.177

- A third OpenCode lane, `opencode3`, in `docs/agents/lanes.json`, with its own worktree; the dispatch panel lists it and maps every `opencodeN` lane to the OpenCode agent. Briefs P15, P16, G3e, V11 and G4b for Saturday.

## 0.1.176

- Review note on P14b: one fix. In `repairCards`, a pair with the root card goes to the nearest free place before the pair code runs, so the four root branches in it could never run; they are out, and the numbers are the same. Measured with the review's own chain (the room's warm started chain, the move of a layout being the mean distance the cards it shares with the layout before moved): over every fixture and recording (3251 layouts) 0 overlapping layouts (main 11), 88 moves over 150 units (main 86) and a worst move of 404 (main 404); at 200,000 files (399 layouts) 0 overlapping (main 308), 82 moves (main 52; the lane's probe chain, with other activities, gives 55 against 47) and a worst move of 322 (main 335), the layout 4875 units tall (main 3796); `layoutCards` p95 17.5 ms against 17.1. The lane changed P14's test of 40 tall cards to check no overlap only, since a card that does not overlap now stays where the relaxation put it. It ran 75 minutes and 32 cents. Full suite on the merge: 107 files, 2028 tests, in parallel on the first try.
- Brief P14b (repair only the cards that overlap, and keep the room still, for OpenCode 2): the repair separates only the cards in an overlapping pair and returns the repaired places; over every fixture and recording 0 layouts overlap, 74 move over 150 units (target 90) and the worst move is 404 (target 600), and in the seeded 200,000 file chain 0 overlap, 55 move (target 80), the worst move is 312 (target 1000) and `layoutCards` p95 is 0.5 to 0.9 ms above main's (target 2).

## 0.1.175

- P14 rejected (OpenCode, 31 minutes, 8 cents): it left no overlap in any layout, but `packCards` repacked every card into columns by depth whenever one overlap remained, and the next warm start began from the places before the repair, so the room jumped between two arrangements: at 200,000 files the cards moved over 150 units on average in 253 of 399 layouts (main 52) and up to 7605 units (main 335), and over the recordings up to 2468 (main 404). The brief had no bound on movement. Brief P14b keeps its `cardOverlaps`, probe row and tests, repairs only the cards that overlap, and sets limits on movement.
- Brief P14: `cardOverlaps` lists crossing cards and cards on the hub or an obstacle, and a layout the relaxation leaves with an overlap is packed into columns on the same side; the scale probe counts overlapping layouts and reports none (0.1.175).

## 0.1.174

- Brief P14 (no two folder cards overlap, even at 200,000 files, for OpenCode): over every fixture and recording 11 of 3027 layouts end with an overlap, and in the seeded replay at 200,000 files 308 of 399, because `CARD_V` clamps a crowded column; the new step acts only when the relaxation leaves an overlap, so a clean layout keeps every place.

## 0.1.173

- Review note on V10: five fixes. (1) `relaxCards`: the shorter warm passes (30 instead of 260, the parent pull only for fresh cards) left 45 overlapping pairs over the 3027 layouts of every fixture and recording, where main left 12, and the skip of every pair on opposite sides of x=0 could hide two wide cards overlapping near the middle. Both are out; a warm layout now only stops as soon as nothing overlaps, which leaves 11 pairs (worst 92 units, main 149) and is a third faster on the recordings; at 200,000 files it is as fast as before. (2) The layout key in `cards.js` held the path, state and item counts, but a card's size also changes with its faint folders and its `+ N more` line, and `setObstacles` did not clear it, so a grown card or a new cost board box skipped the layout; the key is now each card's width and height, and `setObstacles` clears it. (3) `Stage.jsx` kept every frame time in `window.__ALL_DELTAS__` for as long as the page ran, and set `window.__FIRST_FRAME_MS__` and `window.__FPS_STATS__`; they are out, and only the 120 frame ring is kept. It also emptied the assistant's path list above 20,000 files, which breaks `focusPath` on a big repo and cost nothing per frame, since the list is built only when the counts change; that is back. A `speed` parameter for the replay, which the brief did not ask for, is out. (4) `scaleSize` read plain objects and numbers too; it now reads the query only. (5) The frame line was in capitals at 0.85 white, because `.hud-title p` outranks `.hud-fps-line`; the rule is now `.hud-title .hud-fps-line`. Kept: the strand and line updates only for strings whose ends moved, the cached file list in `viewInput`, the scale replay and the frame line. Checked by eye at 1280 by 800 and 1024 by 768: `?replay&scale=40000&fps` and `scale=200000` load and draw, the frame line reads `frame N ms, p95 N ms` in lowercase at 0.7 white, and the plain replay shows no line. Frame times were not measured again: the browser pane was hidden, which runs about one frame a second. Full suite on the merge: 106 files, 2015 tests, in parallel on the first try.

## 0.1.172

- Review note on P12: no fixes. The lookup checks the same boundaries as the old pattern, character by character, and sorts the matches by their place in the list, so the touches come out in the same order; it even keeps a duplicate entry twice in the base name matches, as `files.filter` did. Its two files outside the brief were needed: `pipeline.js` builds the index when the pipeline starts, so the first line does not pay for it, and `package.json` packs the new module (`npm run pack-check` passed, 70 files). The comparison with the old walk passed on every shell command in the 80 local recordings too, which the lane's worktree does not have (they are not in git). With P12 and P13 in, the probe at 200,000 files gives the shell and read line 0.53 ms mean and 8.18 ms worst (14 and 33 before), the gzip folder answer 568 KB and the first event with `since` 100 bytes; still over are the plain size rows, which a page older than P13 gets, and `planCollapse`, which the room does not use. Full suite on the merge: 105 files, 2007 tests, in parallel on the first try.

## 0.1.171

- Review note on P13: no fixes. Checked by hand on a bridge with the dead Paperclip port: the gzip answer unpacks to the same JSON as the plain one (711 against 4199 bytes on 300 files), and after a new file the first `tree` event of a stream opened with `since` held only that file. Checked in the page with the fake Paperclip: Chrome read the gzip answer (303 files, `version` 1) and opened `/events?history=1&tree=folders&since=1`. The version always matches the list it names, since `startTreeRead` runs `publishTree` before it answers; a stream that opens again keeps its first `since`, which at worst sends files the page already has. The page keeps the version per bridge address in `src/live/tree.js`, because `Stage.jsx` is not the lane's file. The proxy route reads the version but has no tree stream to send it on, as the lane said. Full suite on the merge: 104 files, 2000 tests, in parallel on the first try.
- Brief P13 (a smaller first file list, for OpenCode 2): `GET /api/tree` answers gzipped when the request names gzip, the folder answer carries a `version`, and a stream opened with `since` gets only the files added since that version. The scale probe adds a gzip row and a first-event-with-since row.
- Shell names are looked up from a file index, so the Hermes read and shell line at 200,000 files takes 0.45 ms mean and 6.00 ms worst against 16 ms (task P12).
- Seeded scale replay under /?replay&scale=N, HUD frame timing with &fps, and room layout and strings updates optimized for large trees (task V10): scaleTree moves to pure model, scaleSize validates N from 1000 to 500000, Hud shows rolling median and p95 frame timing, relaxCards and strings skip unchanged elements, and tests in tests/scale-tree.test.js.

## 0.1.170

- Briefs P12 (shell names looked up from an index, for OpenCode), P13 (a smaller first file list, for OpenCode 2) and V10 (the room at 200,000 files in the browser, for AGY), from the scale probe at 200,000 files in 20,000 folders: the shell and read line pipeline took 14 ms mean and 33 ms worst, and the first file list 3.1 MB, sent twice. The owner's target is the app finished by Saturday 2026-10-24 (in `PLAN.md`). On Node 24.22.1 three full parallel runs passed with no retry; Known limits says so.

## 0.1.169

- Review note on Q1f: no fixes. The accept queue chains each call on the last one whether it failed or not, and `upstream` keeps its timeout, so a slow Paperclip holds the queue for at most that long. Its race test fails on the old `server/plans.js`, as the lane checked. The merge kept main's D4 row (fixed in Q1c) beside the lane's D5 row. D1 to D8 of the delta review are now all fixed. Full suite on the merge: 104 files, 1991 tests, on one worker after Node crashed on all 3 parallel tries.

## 0.1.168

- Review note on U20: no fixes. The texts, classes and buttons match the brief, and each panel gained `initial*` props so a server render can reach loaded data, as the lane said. Checked by eye with the mock at 1280 by 800 and 1024 by 768: Request changes on one approval and then Reject on the other leaves one card open, a note adds ` Your note goes with it.`, the card's Reject decides it (2 pending became 1); Set budget opens `Set Claude Code's monthly budget to $12.50 in Paperclip?` with the amount box locked, and the card's button saves it; Hire agent opens the hire card, Cancel writes nothing (5 agents before and after), and Save on an edited agent asks first and then shows `Claude Code updated.` The hire card names the adapter key (`on process`), as the brief's HARNESS reads. Full suite on the merge: 104 files, 1988 tests, in parallel on the first try.
- CI on 0.1.166 failed on Windows only: `tests/bridge-reviews.test.js` could not remove its temp folder (EPERM), the same error OpenCode 2 saw once in `tests/bridge.test.js`. Every test that removes a temp folder now passes `maxRetries: 5, retryDelay: 100` to `rmSync`, which retries on EPERM and EBUSY. The v7 actions themselves ran: the Ubuntu job passed.

## 0.1.167

- Both OpenCode lanes get a note in `lanes.json`: their shell may start in the owner's checkout, so each command begins with `cd` to the lane's worktree in forward slashes, nothing is written or run in `C:\GitHub\MachineRoom`, and unwanted output goes to `/dev/null`. U20's first command had left a file named `nul` in the main checkout. Two review lessons in `ORCHESTRATOR.md`.
- Budget Save, Approve, Request changes and Reject, and the agent builder's Hire agent and Save open a confirm card before they write to Paperclip (task U20); Post on a comment stays one click.

## 0.1.166

- Brief U20 (confirm cards for Budget Save, Approve, Request changes and Reject, and the agent builder's Hire and Save, for OpenCode). The owner chose these on 2026-10-22; comment Post stays one click. The owner also chose to upgrade Node 24 on this machine, after which the 0xC0000409 crash and the one-worker workaround are checked again.
- Review note on Q1e: one fix. `latestOnly` came with aliases (`next`, `start`, `isLatest`, `current`, `valueOf`) and a lookup by id that nothing calls; it is now a closure of five lines that answers a check per read, which is all `Stage.jsx` uses, and the first test and the test of two separate helpers read only that. The behaviour tests (an older answer dropped, an older error that does not clear a newer board, the newest error that does) are kept. Full suite on the merge, on one worker: 102 files, 1969 tests.

## 0.1.165

- Review note on Q1c: no fixes. It touched `src/live/source.js` and `tests/live.test.js` beyond its list, as the owner allowed: the proxy route calls `reset()` on a reconnect, and the proxy test helper numbers `seq` per run. Its rule assumes Paperclip numbers `seq` per run across stdout and stderr; over the 83 recorded runs here, 5641 log chunks all carry a `seq`, none has a gap, and 11 places switch stream inside a run, so the rule never splits a real recording. The masker and live tests pass with the recordings here (229 tests). Full suite on the merge, on one worker: 102 files, 1963 tests.
- Brief Q1f (D5): the plan reader refuses a test path outside `tests/` with `Brief ID names a test outside tests/: PATH.`, and the bridge runs plan accepts one after another, so two accepts that start together both land in `TASKS.md`.

## 0.1.164

- Brief Q1f (one plan accept at a time, and a planner's tests stay in `tests/`, for OpenCode 2).
- Review note on Q1d and G8: no fixes. `src/live/bridge.js` already opened `/events?tree=folders`, so the page keeps its tree events; a page older than 0.1.141 (P3d) opened `/events` with no parameter and now gets its file list only from `GET /api/tree`, which is fine since the page and the bridge ship together. It changed `tests/tree-format.test.js`, which the brief did not name, because that test asked for the old behaviour, and said so. G8: it read the v4 to v7 release notes of both actions and found no break for this file's inputs. Full suite on the merge, on one worker: 102 files, 1953 tests. CI is checked after the push.

## 0.1.163

- The orchestrator is an interactive OpenCode session in the main checkout from 0.1.163, on the owner's subscription, since Claude's and the cloud session's usage runs out. `ORCHESTRATOR.md` says how to start it, that the two OpenCode lanes stay the workers, how AGY checks a UI branch by eye for it, that a push needs the owner's yes and a clean history audit, how to read CI after a push, the one-worker test run for when Node crashes three times, and how to merge the cloud's last report (Q1c).

## 0.1.162

- Review note on Q1b: two fixes. `briefMarkdown` compared the title it read back with the raw title, so a planner title with two spaces or a tab came back as an empty text, and the accept route wrote that empty line to `TASKS.md` and still answered that the brief was added. It now compares with the folded title, `parsePlan` reports `Brief ID cannot be written as one line of the brief list.` for any brief it cannot write, and the accept route answers 400 `Could not write TASKS.md.` instead of writing an empty line; a test in `tests/plan.test.js`. The brief text's colour was an inline style because the brief left out `src/styles.css`; it is now the `.plan-brief-text` rule there. D5's refusal of a test path outside `tests/` was not in the brief and is not built. Checked by eye at 1280 by 800 with the mock: after Ask, each brief shows its text below its files and tests, in Space Mono at 11 pixels and white 0.7. Full suite on the merge, on one worker: 102 files, 1950 tests.
- CI uses `actions/checkout@v7` and `actions/setup-node@v7`, both on Node 24, with no input changes: the checkout fork guard covers `pull_request_target` and `workflow_run`, setup-node keeps explicit `cache: npm`, and neither step publishes (task G8).
- The bridge sends `tree` events only to a page that opened `/events` with a `tree` parameter, so the control client's stream gets none, and the scale probe reads a fresh `mkdtempSync` folder and removes it (task Q1d).

## 0.1.161

- CI on Linux failed from 0.1.155 on: U17's test that a retired lane runs with `--force` started the runner without `LOCALAPPDATA`, which Hermes's binary path needs and Linux does not set, so the dry run exited 1. The test now passes its own `LOCALAPPDATA` and `APPDATA`, as the other run-lane tests do. Windows has the variable, so the suite passed here. Brief G8 (CI actions on Node 24, for OpenCode 2), and Q1d no longer waits for Q1c: it keeps to `publishTree` and puts its bridge tests beside the tree event tests.
- Review note on Q1a: one fix. Its new test starts the fixture builder with the default output name, so if the key check ever failed, `npm test` would overwrite the committed `public/fixtures/sandbox-run.jsonl`; the test now passes the name `mr-test-refused`, checks that no such file was written and removes it if one was. `findLeaks` covers the `sk-`, `AIza` and `ghp_` cases that left `SECRET`, at the lengths real keys have. The five committed fixtures pass the new check. The OpenCode process exited 1 after it had written its final report; the work was complete. Full suite on the merge: 102 files, 1944 tests, on one worker.

## 0.1.160

- Review note on U19: no fixes. One masker serves a whole `openStream`, so frames held when the socket closes are flushed before the new socket's first frame, and `close()` clears the hold timer. When Q1c adds `reset()` to the masker, `openStream` must call it on a reconnect too, or the proxy route keeps the false join D4 describes. Full suite on the merge on one worker, since the default run crashed inside Node on all three tries twice while both lanes ran their own suites: 102 files, 1931 tests.
- The fixture builder refuses every key shape the audit knows before it writes (task Q1a): `fixtureLeak` runs `findLeaks` over each frame line and stops with `possible key in frame N; fixture not written` and exit code 2, while `SECRET` keeps the bearer, JWT, Slack and e-mail cases.
- Brief Q1b (the planner's briefs are written as the owner read them, for OpenCode): the plan reader refuses a title that can break the brief head and checks test paths, the brief writer returns an empty line when the brief list would read another owner, the bridge pins an accept to the planner comment the owner read and answers 409 when a newer one exists, the client and the mock send that plan id, and the Plan tab shows each brief's text through `visibleText`.

## 0.1.159

- The cost board and the task line keep the newest answer (task Q1e): pure latestOnly in src/ui/panels/notices.js numbers reads and tells whether an answer is still the newest one started, used in Stage.jsx updateCosts and updateTasks for the answer and error paths so an older read or error never replaces newer state; tests in tests/panels-notices.test.js.
- Review note on U18: no fixes. Two runners that read the same dead holder: the second either fails to take the takeover file and is refused while the first is alive, or takes it after the first finished and sees the first one's process in the lock. A takeover file left by a dead start costs one refused start. `buildCommand`'s new refusal is printed by the candidate's own error handler, after the worktree checks and before any build. On this machine `resolveOpencodeBinary` still finds the real `opencode.exe` through the shim search. Full suite on the merge: 102 files, 1924 tests. A first run failed one test whose name the kept output did not show; the rerun passed, and U18's three test files passed five runs in a row.

## 0.1.158

- The split masker starts a new line after a gap (Q1c, D4 of the delta review): `createSplitMasker` keeps the last `seq` of each run and, when a chunk's `seq` is not that number plus one, releases what the run holds and drops its kept lines; a chunk still marked `truncated` does the same for its stream; the new `reset()` releases everything and drops every kept line, and the bridge calls it when the Paperclip socket opens, in order behind frames that wait for a restore. A key at the start of a chunk after missed text is masked again, as in 0.1.151. `push`, `due`, `nextDue` and `flush` are unchanged. The proxy route (`openStream` in `src/live/source.js`) calls `reset()` instead of `flush()` when its socket closes, so the next socket starts a new line too, and `tests/live.test.js` numbers `seq` per run as Paperclip does.
- Review note on V9: three fixes. `reducedMotion` answered a function that also carried `still` and `mql`, and `sprites.js` exported it twice more as `motionHelper` and `createMotionHelper`, which nothing used; it now answers `{ mql, still }` and the aliases are gone. `camera.js` and `strings.js` imported `still` and never used it. Terminal chips still glided after their agent while the agent jumped, because the brief left `terminals.js` out; the chip now follows with `easeRate` too. Checked by eye at 1280 by 800 in the replay with reduced motion emulated through `MediaQueryList.prototype.matches`: after `1` the camera moved in the first frame and then held still, with the setting off the same key eased over several frames, turning the setting on and off applied without a reload, and after a seek the chips moved in one frame and held. Full suite on the merge: 102 files, 1916 tests.

## 0.1.157

- Briefs Q1a to Q1e from the delta review. Q1a (D1, the fixture builder's key check) goes to OpenCode, since Hermes is retired. D7 is in `src/Stage.jsx`, which is AGY's, so it left Q1d and became Q1e for AGY. Q1d waits for Q1c, since both change `server/index.js` and `tests/bridge.test.js`. Q1c is the cloud session's.
- Review note on Q1: no fixes. D1 checked on main: none of the seven key shapes, built from pieces, matches `SECRET` in `scripts/build-fixtures.mjs`, and the history audit names no key in the tracked fixtures today. D2 checked on main: `parseBriefs` reads the review's title as owned by Claude and done.
- The proxy route masks keys too (task U19): `openStream` in `src/live/source.js` runs one `createSplitMasker` per stream, holds a chunk whose tail could still grow into a key for at most 1 second, releases held frames on one timer, drops them on close and flushes them before a reconnect; tests in `tests/live.test.js`, and the README, the architecture's Known limits and the audit's N6 row say so.

## 0.1.156

- Brief U19 (the proxy route masks keys too, for OpenCode). The UI audit table now records the fixes for N1 to N5 (U6 to U10a, 0.1.122 to 0.1.132).
- Review note on G3d: no fixes. Every key, flag, default port and folder, query parameter, drawer tab and confirm card it names was checked against `src/ui/Hud.jsx`, `src/Stage.jsx`, `bin/machine-room.mjs`, `server/index.js` and the panels. It declined the brief's `never spends money without a confirm card`, because Start task creates a Paperclip task that can wake its agent with no card, and wrote that exception instead. It removed seven claims the code no longer backs, among them `--port` on `doctor`, a key check in `pack-check` and a lane run drawn live in the room.
- A runner replaces a stale lane lock only under `LANE.lock.takeover`, and a takeover file left by a dead start is cleared with `Another start of the LANE lane stopped half way. Start it again.` (task U18, N9).
- `npm run candidate` refuses with `npm was not found. Run this as npm run candidate.` when neither `npm_execpath` nor `npm-cli.js` beside Node exists, instead of running npm through a shell (task U18, N10).
- The assistant finds `opencode` by its absolute path with `programPath` after `OPENCODE_BIN` and the shim search, and starts nothing when it is missing (task U18, N11).

## 0.1.155

- Brief U18 (one runner replaces a stale lock, and nothing starts by its bare name, for OpenCode 2). The audit table now records that N7, N8 and N9 were fixed in 0.1.116 (U5d), and that a narrower race is left of N9.
- Review note on U17: one fix. The mock client had no `opencode2` lane, so in the demo Run brief on a second OpenCode brief failed with `Choose a lane from the list.`; `SAMPLE_LANES` in `src/control/mock.js` now has it. Checked by eye at 1280 by 800 in the replay with the mock: with the mock's `opencode` run going, the confirm card for U4 reads `Lane: opencode2`, and with no run it reads `Lane: opencode`. Full suite on the merge: 101 files, 1902 tests.
- README for the room as it is now (task G3d): the agent callouts, the cost board below the hub, the drawer tab by tab, the lane run and recording path, the Reviews merge after a confirm card, the Plan and Route rows, `npm run serve -- doctor` and `up`, and the key masking in the bridge.

## 0.1.154

- Brief G3d (the README for the room as it is now, OpenCode).
- Review note on U15 and U16: one fix. U16 set the review list's limit to 160 seconds from three lanes of five git calls at 10 seconds each, read one lane after another in `server/reviews.js`; with `opencode2` there are four lanes, so it is now 210 seconds. U15 changed one activity over the 74 recorded runs, the one it meant to: `grep -o '<title>[^<]*</title>' dist/index.html` in `hermes-P1c` now reads `index.html` instead of writing it. Full suite on the merge: 101 files, 1893 tests.
- A retired lane is refused before it starts: `npm run run-lane` and `POST /api/control/runs` answer `The hermes lane is retired.` unless the runner gets `--force`, and Run brief picks a free lane of the same harness (`runLaneFor` in `src/ui/panels/briefs.js`), with the confirm card naming the lane it will use.

## 0.1.153

- Brief U17 (a retired lane does not start, and Run brief picks the free OpenCode lane, for OpenCode 2).
- Review note on C4f: no fixes. The first run of the second OpenCode lane, beside the first lane's U15 and U16. It also changed one expectation in `tests/control-contract.test.js`, which reads the mock policy and which the brief failed to name, and said so. It ran only the policy, route and contract tests, so the full suite and the build ran at merge: 100 files, 1881 tests. The tiers now read small `opencode2` then `agy`, medium `opencode` then `agy`, large `agy` then the owner.
- Small work routes to `opencode2` and medium work to `opencode`, each on `opencode-go/deepseek-v4.1-flash` at `max` with `agy` on `Gemini 3.8 Flash (High)` at `high` on another provider when OpenCode's quota is over, and Hermes leaves the policy but keeps its lane (C4f).
- Security review of what changed since the two October audits (Q1, report only): `docs/agents/AUDIT-2026-10-DELTA.md` lists 8 findings (1 High: the fixture builder's key check misses OpenRouter, Anthropic and other key shapes; 3 Medium: a planner title can change a brief's owner in `TASKS.md`, the Plan tab adds briefs whose text the owner never saw, and the split masker joins a chunk across a gap and lets a key through; 4 Low) with briefs Q1a to Q1d, and what was checked and found sound.

## 0.1.152

- Hermes is retired (the owner, 2026-10-22: subscriptions instead of OpenRouter credits), and a second OpenCode lane runs beside the first: `opencode2` in `docs/agents/lanes.json` with its own worktree, told not to start the real Paperclip and to touch only its brief's files. `briefProblems` in `src/briefs/run.js` lets a lane named with a number take its harness's briefs (`opencode2` takes OpenCode's); a test in `tests/run-lane.test.js`. Brief C4f takes Hermes out of the routing policy.
- Brief Q1 (a security review of what changed since the two October audits, report only, for the cloud session).
- Review note on U14: no fixes. On Windows `tests/mask-split.test.js` ran 168 tests, the 30 of the cloud plus the recording cases over the 69 recordings in `public/recordings` that its VM lacked, and all passed. Over the 74 recorded runs (4934 log chunks, recordings and fixtures as recorded) no chunk was held. The bridge test that a held tail goes out in under 2 seconds passed in the full suite while OpenCode ran its own. Full suite on the merge: 100 files, 1876 tests.
- The control client gives up on a request that never answers (task U16): every request gets an `AbortController` whose abort is scheduled through the injected `setTimer` and cleared through `clearTimer`, passed to `fetchImpl` as `signal` and kept until the body is read, with 30 seconds by default and a longer limit for the routes the bridge can take longer over, so a panel no longer stays on its loading state for ever; tests in `tests/client-timeout.test.js`.
- A quoted `>` no longer turns a read into a write, and a known path inside a longer known path is no longer touched twice (task U15): `touchesForCommand` looks for the write operator outside quoted text but keeps a quoted command string after PowerShell, pwsh, bash, sh or cmd, and keeps only the longest match when one known path lies inside another; tests in `tests/commands.test.js`.
- The bridge masks a key that Paperclip splits across two or more chunks of a run (U14): `createSplitMasker` in `src/briefs/audit.js` holds a chunk whose last line could still grow into a key, with every later frame, until the next chunk on that run and stream, the run's end or 1 second, and keeps the number, ids, `seq` and order of frames. `tests/mask-split.test.js` cuts every recording at seeded points.
- Reduced motion across the room (task V9): pure easeRate and the reducedMotion helper in src/engine/sprites.js answer still() from prefers-reduced-motion; the camera, folder cards, agents and pulses jump, shapes, the dash ring and dust stop turning, labels fade without rising, and tests in tests/motion.test.js cover easeRate and the helper with matchMedia stubs.

## 0.1.151

- Briefs U15 (a quoted `>` is not a write, and the longer path wins; the security audit's N13) and U16 (the control client gives up on a request that never answers; N15), both for OpenCode in one run.
- Briefs U14 (mask a key that Paperclip splits across two chunks, the cloud session) and V9 (reduced motion across the room, AGY). The owner kept the separate app and skipped the plugin page; `PLUGIN-PAGE.md` records the decision.
- Review note on W6b: no fixes. `agentTasks` also falls back to a task's `title` when it has no identifier and reads a few more time fields than the brief asked for; harmless, left as written. Checked in the browser with the mock in replay mode at 1280 by 800: seeking to a third and to two thirds, OpenCode Go's callout read `JC-19` under its name in Space Mono 400 at white 0.7, and the callouts of Claude Code, Hermes and agy had an empty task line hidden by `:empty`. The mock's live run stays `running` after the replay's OpenCode run fails, so the failed callout keeps `JC-19`; in live mode the line follows Paperclip. Full suite on the merge: 99 files, 1705 tests.

## 0.1.150

- Review note on E2a: no fixes. Spot-checked in the installed 2026.1012.0: a plugin worker starts through `fork` in `plugin-worker-manager.js`, `listPluginLocalFolderEntries` caps at 5000 entries, the UI folder is served at `/_plugins/:pluginId/ui/*`, and nothing outside its own file imports `plugin-runtime-sandbox.js`. Briefs E2b to E2d stay in `PLUGIN-PAGE.md` until the owner decides whether a plugin page is worth it.

## 0.1.149

- Review note on U13: no fixes. `start()` now waits for the first tree read before it listens, so a page never sees an empty `lastFiles`; it already returned a promise and every caller awaits it. Checked on Windows with a bridge on this checkout and Paperclip on the dead port 3999: `GET /api/health` answered in 111 ms while the `GET /api/tree` read beside it took 320 ms (294 files), and a file created in the folder reached an open `/events` page as a `tree` event. `npm run scale-probe -- --replay` printed the same 72 lines before and after. Full suite on the merge: 98 files, 1698 tests.

## 0.1.148

- Review note on T20: no fixes. Hermes proved the check still bites: with `tempRoot` dropped from one call and the folder kept, the file failed naming `machineroom-review-xfAqWa` under its own folder. Full suite on the merge: 97 files, 1694 tests.
- The review checker's temp test reads a folder of its own (task T20): `tests/review-lane.test.js` points `TEMP` and `TMP` at a fresh `makeTempDir` folder before anything reads `tmpdir()`, puts them back and removes the folder in `afterAll`, and the check looks for `machineroom-review-*` in that folder only, so a review run elsewhere on the machine no longer fails it while a call without `tempRoot` still does.

## 0.1.147

- Review note on T19: no fixes. `node scripts/build-fixtures.mjs` with no arguments prints the usage line and exits 1, so the entry point guard works when run directly. Full suite on the merge: 97 files, 1693 tests. Hermes lost two full runs to `tests/review-lane.test.js`, whose last test reads the shared system temp folder; brief T20 points it at its own folder.
- Brief T20 (the review checker's temp test looks only at its own folder, Hermes).
- The fixture builder starts git through `gitPath()` and lists with `-z` (task T19): the new exported `sandboxFiles(sandbox)` in `scripts/build-fixtures.mjs` runs `ls-files`, `rev-list` and `ls-tree` by the absolute path from `server/programPath.js` and splits the `ls-files` and `ls-tree` output on `\0`, so a name such as `donnÃ©es/Ã©tÃ©.md` arrives as it is; the script's work runs only when it is the entry point, so a test can import it; tests in `tests/build-fixtures.test.js`.

- The bridge reads the file tree without blocking (task U13): `readTree` answers a promise from `execFile` and falls back to `walkFiles`, the bridge keeps one read in flight and marks the tree dirty for one more read, `GET /api/tree` shares the read in flight, the first read finishes before the bridge listens, and `createBridge` takes a `readTree` option for tests.

## 0.1.146

- Briefs T19 (the fixture builder starts git by its path and lists with `-z`, Hermes) and U13 (the bridge reads the file tree without blocking, from the security audit's N14, OpenCode).
- Review note on U12: no fixes. `existingFiles` is a getter over `files.size - missingFiles`, so the live player's `addFiles`, which adds tree files with `exists` true outside `ensureFile` and skips a path already in the state, keeps it right without a change; nothing copies the state object, which would freeze the getter. The report left out the after-change digest and the timing the brief asked for, so they were measured at review: `npm run scale-probe -- --replay` printed the same 72 lines before and after the merge (the 5 fixtures and the 63 recordings in `public/recordings`, which a lane worktree lacks), and on a 40000 file state 1000 calls of the old key took 573 ms against 0.7 ms for `viewKey`, so about 0.57 ms a frame is gone. Full suite on the merge: 96 files, 1692 tests, after one run where Node crashed three times.

## 0.1.145

- Review note on U11: no fixes. The review checker failed its paths check because `src/App.jsx` and `src/ui/Assistant.jsx` are AGY's; the brief gave them to Hermes on purpose, since both fixes are small and stay clear of W6b's files. Every other `setEntries` call in the assistant replaces an entry, so nothing else grows the log. Full suite on the merge: 96 files, 1683 tests. One of Hermes's three full runs lost a `tests/bridge-reviews.test.js` test while OpenCode ran its own suite; the next two passed.
- `?simulate&speed=` is clamped (task U11): pure `simulatedSpeed` in `src/live/simulated.js` answers 1 for a value that is not a finite number above 0 and clamps anything else to 0.25 through 64, and `loadSimulated` in `src/App.jsx` uses it, so a negative speed or one such as `1e-300` no longer plays every frame at once; tests in `tests/simulated.test.js` cover `'3'`, `'0'`, `'-2'`, `'abc'`, `'1e-300'`, `'1e9'`, `''` and `null`.
- The assistant's log keeps its newest 200 entries (task U11): `MAX_ENTRIES` and pure `appendEntries(list, ...items)` in `src/ui/Assistant.jsx` add the items and drop the oldest past 200, every append to the log goes through it, and the calls that map `prev` to replace one entry stay as they were; tests in `tests/assistant-ui.test.js` cover the order kept, the oldest dropped and the list passed in left unchanged.
- Research for brief E2a in the new `docs/agents/PLUGIN-PAGE.md`: what a Paperclip 2026.1012.0 plugin page is (the manifest, slots, launchers, the UI static route, the worker and its limits, install and removal), whether each part of the room could run there, what stays with the bridge (lane runs, reviews, merges, briefs, run records, the decision model), and a recommendation: keep the separate app and add a thin plugin whose page holds the built room in a same-origin iframe. It ends with three proposed briefs, E2b to E2d. Read from the installed package only; the package ships no example plugin, so no Paperclip was started.
- The room names the task each agent runs (task W6b): pure agentTasks in src/model/liveTasks.js maps room agent keys to the task identifier from running live runs, cut to 16 characters and filtered through visibleText; Stage reads live runs, issues and agents on notices and hands the map to room.setTasks, which passes it to agents; callouts show .mr-callout-task under the title, hidden when empty via CSS; tests in tests/live-tasks.test.js.

- The card plan key reads a maintained file count instead of walking every file (task U12): `state.existingFiles` follows the files that exist, `viewKey` builds the old key from it, the focus and the recent paths, and `recompute` calls `viewInput` only when the key changes; 1000 keys on 40000 files take 1.1 ms instead of 624 ms, and the 5 fixture replays keep their digests.

## 0.1.144

- Briefs W6b (the room names the task each agent runs, AGY), E2a (can the room ship as a Paperclip plugin page, the cloud session), U11 (UI audit N7 and N10, Hermes) and U12 (N9, OpenCode). The UI audit's N8 was fixed in 0.1.127; its row now says so.
- Review note on W6a: no fixes. Read Paperclip's two live-runs handlers in the installed 2026.1012.0: the defaults match the report (`minCount` 0, `limit` 50 and at most 50, only queued and running runs, newest first), and the runtime status decorator adds fields but never changes `status`, so the bridge's filter drops nothing live. The issue route adds nothing the company route lacks, so W6 is done; `PAPERCLIP-API.md` now notes both routes. Checked in the browser with the mock in replay mode at 1280 by 800: JC-19 reads `running OpenCode Go` in yellow beside `in progress`; at 880 the mark fits its row. Full suite on the merge: 96 files, 1675 tests.
- Show which task is running now (task W6a): the bridge answers `GET /api/control/live-runs` under the tasks feature with `{ runs }`, the queued and running runs from Paperclip's `GET /api/companies/:id/live-runs?limit=50`, newest first, at most 50, each mapped to `runId`, `agentId`, `agentName`, `adapterType`, `status`, `issueId`, `startedAt` and `lastOutputAt` with null for a field Paperclip leaves out. `changeEvents` sends `{ topic: 'liveRuns' }` on `heartbeat.run.queued` and `heartbeat.run.status`, but not on the log, event and progress frames, which arrive many times a second. `liveRuns()` is in the client, the mock (one running run, plus one for the lane's agent while its sample run lasts) and `CONTROL-CLIENT.md`; the fake Paperclip serves the route from its own runs with Paperclip's `minCount` and `limit`. The Tasks panel reads it on open and on each notice and marks a task with a live run `running AGENT` or `queued AGENT` in yellow beside its status; a failed read shows nothing. Tests in `tests/live-runs.test.js` and `tests/control-contract.test.js`. Checked in Chromium against the fake Paperclip: the mark read `queued Hermes`, then `running Hermes`, and went away when the run ended.

## 0.1.143

- Handoff in ORCHESTRATOR.md for the next session: W6a runs in the cloud, the other lanes are idle, AGY's model.
- Review fix on C5e: `briefMarkdown` dropped a planner brief's `tests`, so a brief added from the Plan tab whose text named no test file read as unclear in `TASKS.md` and routed to the large tier (C7a showed the small tier in the Plan tab and the large tier in Dispatch), and its Files list left out the test file. It now adds `Tests in ...` when the text names none and lists the tests and `docs/agents/CHANGELOG.md` in the Files list; tests in `tests/plan.test.js` and `tests/plans.test.js`. Checked in the browser with the mock at 1280 by 800: ask, add C7a, `Dispatch C7a` opens Dispatch with C7a picked, its title, the OpenCode agent and the same route as the Plan tab. The review checker's merged result failed only from the Node crash; the full suite passed on the merge.

## 0.1.142

- Brief W6a (which task is running now, for the cloud session).
- Review note on A5c: no fixes. It also changed `src/engine/cards.js`, the only caller of `layoutCards`, which the brief failed to name. Checked in the browser with the mock, two minutes into the replay: at 1280 by 800 the board sits under the hub and reads, and no card overlaps it; at 1024 by 768 no card overlaps it and its bottom comes close to the transport bar; at 880 it is hidden and the cards stay.

## 0.1.141

- Review fix on P3d (the cloud's option A): `openBridge` opens `/events?history=1&tree=folders`, so a page gets its first tree event in the folder shape; the two expected URLs in `tests/bridge-client.test.js` follow. Checked on Windows: Chromium sends the `Accept` value from port 5179 to a bridge on 5174 with no preflight, and the 67 replay digests from before P3d are unchanged.
- Fix found in the P3d review: `readTree` lists a git project with `git ls-files -z`, so a name such as `donnÃ©es/Ã©tÃ©.md` no longer arrives as `"donn/303/251es//303/251t/303/251.md"` (git quoted it, and the backslash rule turned the escapes into slashes); a test in `tests/tree.test.js`. `scripts/build-fixtures.mjs` still lists without `-z`.
- Send the file list in a folder shape (task P3d): `packTree` in `server/index.js` names each folder once as its parent and its name and each file as a run of names in its folder, in the list's own order, and falls back to the list of paths when a path would not read back the same. `GET /api/tree` uses it when the page sends `Accept: application/json; shape=folders`, and the first `tree` event uses it for a page that opens `/events?tree=folders`; later events stay a short list of paths. `readFileList` in the new `src/live/tree.js` reads both shapes for `discoverBridge`, the `tree` event and `loadTree`, refuses anything else with a sentence and never throws, so a page and a bridge of different versions still agree. Tests in `tests/tree-format.test.js`.
- The probe (task P3d) times `packTree` and measures the first `tree` event and `GET /api/tree` in the folder shape against 1 MB: 613597 bytes each for 40000 files, down from 2415832. The 5 fixtures replay to the same digests.
- Make room for the cost board (task A5c): it sits below the hub at scale 2.4, exports its view-plane box, and `layoutCards` keeps cards clear of optional obstacle boxes while the overview fit includes the board only while it is shown; tests in `tests/layout.test.js` and `tests/cost-board.test.js`.
- C5e: the Plan tab shows a `Dispatch C7a` button for each added brief. It opens Dispatch with that brief picked (title, agent, model, prompt, Route row), or says in red that the brief is not in the list.

## 0.1.140

- Brief C5e (from the Plan tab to Dispatch) for AGY.
- Review note on V8: no fixes.

## 0.1.139

- Brief P3d (a smaller file list, for the cloud session).
- Review note on P3c (Claude in the cloud): no fixes. On Windows, `npm run scale-probe -- --replay` gives identical digests on main and on the merge for all 68 replays (5 fixtures and 63 recordings); the probe passes every budget but the first tree event (2.4 MB), with the warm layout at 13.8 ms; the full suite passed twice while a lane ran its own. The planCollapse shortcut was compared with the old code on odd paths (trailing slash, `./`, leading slash, `..`, a space) and matches.
- Strands keep up with longer strings (task V8): `fillStrand` in `src/engine/strings.js` replaces a strand's geometry when its point count changes and reuses it when the count is the same, so a growing string no longer prints `Buffer size too small` or stops short; tests in `tests/strings.test.js` cover growth, disposal and a same-size update.

## 0.1.138

- Review fix on A5b: the quota rows' provider, label and error come from Paperclip, so `boardLines` shows them through `visibleText`; a test in `tests/cost-board.test.js` covers U+202E. Checked in the browser with the mock at 1280 by 800: the numbers match the Meters tab, but the board is about 110 by 150 pixels at the overview and cannot be read, and at scale 2.4 it covers right-hand folder cards and chips. Brief A5c moves it below the hub and makes the layout keep cards clear of it. Also found: strands print thousands of `Buffer size too small` warnings in a replay and stop short when a string grows (brief V8).

## 0.1.137

- Review note on C4e: no fixes. The review checker's merged result failed only from the Node crash; the full suite passed on the merge (1601). Its brief warning came from the brief's own wording, which names a `Files:` list before the real one, and `briefFiles` reads the first.

## 0.1.136

- Review fix on C5d: `briefMarkdown` writes each brief as one line. A planner brief whose text held a blank line and a `**Z9. ... (Hermes).**` paragraph passed `parsePlan` and became a second, unchecked brief in `TASKS.md`; a test in `tests/plan.test.js` covers it. Checked in the browser with the mock at 1280 by 800: ask, the ready brief ticked, `Add to TASKS.md` off with none ticked, the confirm sentence for 1 brief, `Added C7a.`, a second add refused in red, and C7a in the Dispatch brief menu.

## 0.1.135

- Review note on T18: no fixes.
- Prompts name main by its ref (task T18): `buildPrompt` in `src/briefs/briefs.js` writes `git switch -c BRANCH refs/heads/main`, so a tag named `main` cannot stand in for the branch; `scripts/agy-prompt.mjs` starts git through `gitPath()` from `server/programPath.js` and prints `Tell AGY: Read agy-ID-prompt.txt in your worktree root and do the task.` before the hand-run line; tests in `tests/briefs.test.js` expect both changed branches and that no prompt line ends in ` main`.
- Add a plan's briefs to TASKS.md (task C5d): `POST /api/control/plans/:issueId/accept` writes the chosen briefs under one heading and keeps the line endings, and the Plan tab ticks the briefs and confirms before adding them; tests in `tests/plans.test.js`, `tests/plan-panel.test.js` and `tests/control-contract.test.js`.
- The mock's sample briefs name their files and a test (task C4e), so replay mode routes them to the small, medium and large tiers instead of the large tier for every one; tests in `tests/control-mock-briefs.test.js`.
- Cost board in the room (task A5b): pure `boardLines` and `createCostBoard` in `src/engine/board.js` show room costs and provider quotas on a CSS3D billboard panel beside the hub ring, hidden under 900px width, with click to focus an agent; wired in `src/engine/room.js` and `src/Stage.jsx` with costs notices, styles in `src/styles.css`, tests in `tests/cost-board.test.js` (8).
- Add `npm run scale-probe` (task P3c, `scripts/scale-probe.mjs`): it builds a seeded tree (40000 files in 4000 folders, up to 12 deep, with `--files`, `--folders` and `--seed`) and prints the time or size of each stage, from `readTree` with a fake `listDir` to the Hermes pipeline, against 16 ms for work per frame or activity, 1 second for work at load and 2 MB for a `tree` event; `--replay` prints a digest of the activities, folder plans, layouts and collapse plans of each fixture and each `public/recordings/*-run.jsonl`, to compare two versions. Tests in `tests/scale.test.js`.
- The bridge sends a page the whole file list in its first `tree` event and only the files that page has not had in each later one (task P3c), so a new file in a 40000 file project sends about 100 bytes instead of 2.4 MB; the page only adds files, so it ends with the same list.
- Make the room fast on a large project (task P3c): `planFolderView` keeps an index of the file list and adds new files to it, so a plan over 40000 files takes about 2 ms instead of 800; `layoutCards` reads positions from arrays in its pair loop (31 ms to about 11 for 122 cards); `planCollapse` builds its tree with a parent walk and sorts once (25 ms to about 10); `touchesForCommand` and `resolveKnown` test for the plain text before they build a regular expression or split a path (137 ms to about 2 a Hermes line). The 5 fixtures replay to the same activities, folder plans and layouts as before.

## 0.1.134

- Briefs C5d (add a plan's briefs to TASKS.md) and C4e (the mock's sample briefs name their files) for OpenCode, and T18 (prompts name `refs/heads/main`) for Hermes.
- Briefs A5b (the cost board in the room, AGY) and P3c (a large project pass, Claude in the cloud).
- Review note on C4c: no fixes. Checked in the browser with the mock at 1280 by 800 and 1024 by 768: the Route row under Agent, `Use` sets agy and keeps the default model with the yellow note, and the row goes with no brief. Every mock brief routes to the large tier because the mock's sample briefs have no `Files:` list, so `profileFromBrief` calls them unclear; real briefs carry one.

## 0.1.133

- Review fix on C5c: `routeLine` reads a brief's route with `Object.hasOwn`, since the id comes from the planner's text, and the count reads `1 brief`. Checked in the browser with the mock at 1280 by 800: the empty tab, the confirm sentence, `Waiting for PLANNER.`, the ready brief with its route, the problem in red. Copy shows `Copy failed.` there because the built-in pane denies clipboard writes, as it does for the dispatch prompt copy.
- Add the Plan tab to the control drawer (task C5c): a goal of 1 to 2000 characters, a confirm card, `Waiting for PLANNER.` while the plan task runs, the briefs with their size, files, tests and route, the problems in red, and `Copy as Markdown` with the copied sentence; pure helpers in `src/ui/panels/plan.js`, tests in `tests/plan-panel.test.js` (10).

## 0.1.132

- C5c moved from AGY to OpenCode, so it runs beside AGY's C4c.
- Review note on U10a: no fixes; its test and U6a's met at the end of `tests/reviews-panel.test.js`, and both were kept. The four moved briefs were checked in the browser where the brief asked (the Reviews card shows the open diff's short head).

## 0.1.131

- Review fix on U6a: `handleOpenConfirm` calls `clearMoved` instead of a copy of it.

## 0.1.130

- Review note on U9: no fixes.

## 0.1.129

- Review note on U7: no code fixes. It branched before 0.1.127 fixed `tests/plan.test.js` and fixed it again its own way; main's copy was kept and its changelog line dropped.
- Use `visibleText` in the cards and the Reviews panel (task U10a): card names, row names, the inspected detail, the failure band, diff file paths and every patch line mark direction and control characters, while the merge message stays as typed; tests in `tests/reviews-panel.test.js` cover U+202E in a patch line.

## 0.1.128

- Merged the bridge follow-up from the cloud session (branch `claude/bridge-pair-and-404`, 4 commits on 0.1.127, about 2 dollars). No fixes. The late-chunk drop was checked on Windows against every recording here: 56 lane recordings and 5 fixtures replay to the same activities as before.
- Long agent names stay short in the room (task U9): pure `nameLabel` in `src/engine/agents.js` uppercases a text name, keeps 32 characters and cuts a longer one to 31 plus `~`, answers empty text for a name that is not text, and the label under each agent uses it; `min-width: 0` on `.mr-term-title` lets the grid item shrink so the chip title's existing CSS ellipsis cuts at the chip width; tests in `tests/agent-label.test.js` cover a short name, exactly 32 characters, a 60 character name and `null`.
- Merge the head whose diff the owner read (task U6a): `mergeHead` in `src/ui/panels/reviews.js` keeps the list head with no diff or another lane's diff, uses the diff's head when it matches, and answers the moved branch sentence when they differ; the Reviews confirm card shows the diff's short head, and the row shows that sentence in the error style and does not open a card.
- Suggest a lane and a model in the dispatch form (task C4c): pure agentForLane and routeFields in src/ui/panels/route.js map lanes to agents and route choices to fields with notes, and DispatchPanel shows a Route row with policy suggestion and Use button; tests in tests/dispatch-route.test.js.

## 0.1.127

- C4c brief: `useRoute` renamed `routeFields` (it is not a hook), and the by-eye check picks any two briefs of different lanes, since C6b and M1a are merged.
- The model list names the models the lanes run: `server/models.js` and the mock client's copy add `deepseek/deepseek-v4.1-flash-1017` (DeepSeek v4.1 Flash (OpenRouter), Hermes) and `opencode-go/deepseek-v4.1-flash` (DeepSeek v4.1 Flash (Go), OpenCode), both tier medium and not free, and keep the other six; no test counted the list, so the contract suite now checks both entries on both clients and `tests/dispatch-models.test.js` checks that the dispatch form offers each only to its own harness.
- A log chunk that arrives after its run ended no longer opens the run again: it did, like the late error event fixed in 0.1.126, and worse, since `createPipeline` made a new parser for the run, kept it and its time for the whole session, and drew any tool call in the chunk after `run.end`, so a finished agent showed as working. The pipeline in `src/model/pipeline.js` now keeps the ids of the last 1000 ended runs (`ENDED_LIMIT`) and drops their log chunks; a run it joined after the start is still read. `remembered()` also reports the open parsers. Tests in `tests/live.test.js` (50 runs with a late chunk each, which failed before the fix, and a joined run); no recording in `public/fixtures` has such a chunk, so the replays are unchanged.
- A cut chunk whose run log answers 404 goes through at once: `pullLog` in `server/index.js` returns the answer's status and `fullChunk` stops after a 404 instead of trying 3 times with a wait between, so frames behind it are no longer held for `logRetries` times `logRetryMs`. The fake Paperclip keeps the requests it answered (`requests()`), and a test in `tests/e2e-loop.test.js` sends a cut frame for a run the fake does not know and checks one log read, the frame unchanged and the next frame in order within 1.5 seconds (it read the log 3 times before the fix).
- The bridge reads Paperclip's version and spec as one pair: `checkSurface` in `server/index.js` reads `/api/health` before and after `/api/openapi.json` and keeps the result only when both versions match, trying 3 times before it reports `Paperclip changed while the bridge read its spec. The bridge checks again when its socket opens.`; before, a check that read the old spec could take the new version, so `/api/health` named the new version with the old surface. Two tests in `tests/bridge.test.js` (an upgrade that lands right after the spec read, which failed before the fix, and a version that changes on every read), and the reconnect test no longer needs the extra wait added in 0.1.126 (40 of 40 runs passed without it).
- Review note on M1a: no fixes. Checked in the browser at 1280 by 800: with no agent only `Default model`, Claude Code and the Orchestrator get the three Claude models, Hermes MiMo, OpenCode its two, agy only the default, each default labelled with the agent's model or `set in the harness`. It shows that `server/models.js` is stale: it lacks the DeepSeek V4.1 Flash 1017 models Hermes and OpenCode run. Left in: a string form in `normalizeAgent` and an `Other` group no listed model falls into.
- Fix for 0.1.126: `tests/plan.test.js` still pinned OpenCode out of `src/ui/**`; it now checks `src/Stage.jsx`.
- One broken panel no longer blanks the room (task U7): `PanelBoundary` wraps the active control drawer panel, keyed by the tab so a switch starts clean, and shows one red line with the error's message cut to 120 characters; `panelStoppedText` is pure, and tests in `tests/panel-boundary.test.js` cover the sentence, the error state and every drawer tab on the mock client.

## 0.1.126

- U7, U9, U6a and U10a moved from AGY to OpenCode at the owner's word: OpenCode may now change `src/ui/**`, `src/styles.css` and `src/engine/**`, and leaves the by-eye checks to the orchestrator.
- Merged the fake Paperclip, the end-to-end loop test and the soak test from a cloud Claude Opus 5.5 session (branch `claude/inspiring-hopper-onh5my`, 7 commits on 0.1.124, about 8 dollars). No fixes; the suite passed on Windows (1513 tests) on the second full run. The first run crashed once in Node and then failed `gains no machineroom-review-* folder` in `tests/review-lane.test.js`, which passed alone; a process left by the crashed try is the likely cause. Its bridge findings (the spec and version read apart, retries after a 404) go back to the same cloud session.

## 0.1.125

- Review note on P11: no fixes.
- Name an OpenCode subagent call by its task (task P11): `opencode.js` labels a `subagent` tool call `subagent: DESCRIPTION` from `part.state.input.description` cut with `shorten`, or `subagent` when there is none, keeps the tool kind `other`, touches no file (the `prompt` names files but is not read) and keeps the same start and end times; tests in `tests/parsers.test.js` cover the recorded line, an error status and no description.

## 0.1.124

- S1a: subagent runs recorded for Hermes and OpenCode on their CLIs. Both name a child only once it has ended and never show its calls, so S2a, S3a and S2b are held. New brief: P11 (name an OpenCode subagent call by its task, Hermes).
- A fake Paperclip for checks without the owner's one: `npm run fake-paperclip -- [--port 3999] [--speed 4] [--missing ROUTE,...] [--slow ROUTE,...] [--fail ROUTE,...]` in `scripts/fake-paperclip.mjs` (a dev tool, outside the pack, on the `ws` dev dependency) serves every route in `server/surface.js` with answers shaped like Paperclip's, `/api/health` with version `0.0.0-fake` and a backup block, and `/api/openapi.json` built from `surface.js`; it keeps one company and four agents (Claude Code, Hermes, OpenCode Go, agy) in memory with fixed ids; a task for an agent queues a run that plays the first succeeded run of that harness in `public/fixtures` (all four come from `sandbox-run.jsonl`, or a short built-in script when none fits) on the socket, cuts a chunk over 8192 characters as Paperclip does and keeps the whole one in `/api/heartbeat-runs/:id/log`, then books a cost and adds a reply comment; approvals, hires, budgets, pause and resume, costs, quota windows and backups (each POST a new `paperclip-YYYYMMDD-HHMMSS.sql.gz` name) work in memory; `--missing` leaves a route out of the spec and answers 404, `--slow` never answers, `--fail` answers 500; it prints the company id and the `npm run serve` line; tests in `tests/fake-paperclip.test.js`.
- The whole loop in one test (`tests/e2e-loop.test.js`): the fake on port 0 and a bridge pointed at it, used only through the bridge's routes: health ok with every feature on, a Hermes task created with `confirmed`, its frames from `/events` run through `createPipeline` and the room state (started, read 4 project files, wrote `docs/hermes-summary.md`, finished green), the reply in the thread, costs, a backup with `confirmed`, an approval decided twice, a budget, a hire, every `npm run serve -- doctor` check, a cut chunk restored, approvals off with 503 while the room still streams under `--missing`, and 504 within the limit under `--slow` on the agents route; `tests/helpers/loop.js` holds the start and the event stream reader.
- A soak test (`tests/soak.test.js`): 18 copies of the sandbox recording with fresh ids (252 runs) through the simulated feed and the live player with fake timers, checking at each copy that the live log stays at 200 lines, each terminal at 80 lines, the calls, the recent paths, the pipeline memory and the folder plan's limits (3 folders, 3 back layers, 10 items) hold and the file and folder counts do not grow; and the same frames through the fake into a bridge, whose history keeps exactly the last 500.
- The soak test found a leak, now fixed: `createPipeline` in `src/model/pipeline.js` reopened a run in its memory when a `heartbeat.run.event` error arrived after the run's end status (10 of the 14 recorded runs do this), so the map of open runs grew by about one per run for the whole session; an error event now updates only a run that is still open and is still shown; test in `tests/live.test.js`.
- `appendLiveLog(previous, added, limit)` and `LIVE_LOG_LIMIT` (200) move from `src/Stage.jsx` to `src/model/log.js`, so the soak test checks the same trim the HUD uses.
- ARCHITECTURE.md lists `npm run fake-paperclip` with the way to look at it by eye, and `tests/helpers/loop.js`; the way to look adds `--root` on a folder with the sandbox files, checked by eye in headless Chromium: Hermes worked, wrote `docs/hermes-summary.md` under the yellow outline and finished green.
- A race in `tests/bridge.test.js` ("checks the spec again when the Paperclip socket reopens"), which failed about 1 run in 8 on its own: a surface check that read the old spec could finish after the spec changed and take the new version from `/api/health`, so the wait ended on the new version while the surface still read ok; the test now waits for the surface to read `ok: false` as well.
- Models offered per agent in the dispatch form (task M1a): pure modelsFor in src/ui/panels/dispatchModels.js filters options by adapterType and harness (claude_local to claude, hermes_local to hermes, opencode_local to opencode, process to agy), shows Default model (MODEL) or Default model (set in the harness), and falls back to Default model when no agent is chosen or the model no longer fits; tests in tests/dispatch-models.test.js.
- Review note on U8: no fixes. The run was cut by a shutdown after its commit, so it has no run record; the files were checked against the brief by hand.
- The control client opens its change stream again (task U8): `createClient` in `src/control/client.js` drops a stream the browser gave up on (`readyState` 2) and opens a new one after 1 second, doubling up to 15 seconds and back to 1 second after an `open` event, only while a listener is subscribed; the last unsubscribe cancels a waiting reopen; `setTimer` and `clearTimer` join its options, and tests in `tests/control-client-stream.test.js` cover the delays, the reset, no listener and the cancel.

## 0.1.123

- Handoff: ORCHESTRATOR.md gains `Where things stand`, with the cut U8 run and how to start it again, AGY's queue and what is not pushed.
- Review note on U6: no fixes. Its race test accepts either head, since the read can land before or after the commit; the first test pins the case that matters. U6a (AGY) can start.

## 0.1.122

- Review note on U10: no code fixes; a blank line after its changelog entry removed. `visibleText` marks a line feed too, as the brief asks, so U10a must pass it one patch line or one name at a time, never a whole patch.
- Hidden direction and control characters in names and diff lines (task U10): `visibleText(text)` in `src/model/paths.js` replaces U+200E, U+200F, U+202A to U+202E, U+2066 to U+2069 and the C0 controls except tab with `[U+XXXX]` in upper-case hex, and returns other text unchanged; no panel calls it yet, since the brief keeps the change to the pure helper; tests in `tests/paths.test.js` cover each listed character, a kept tab, plain and non-Latin text, an unlisted character and a mixed line.
- The review diff names the head it shows (task U6): `laneDiff` in `server/reviews.js` reads the lane's `HEAD` first and diffs `refs/heads/main...SHA` with `--no-ext-diff --no-textconv`, so a commit made after the read is not in the patch; the answer carries `head`, the mock's `reviewDiff` answers it, and `ReviewDiff` in CONTROL-CLIENT.md names it; tests in `tests/bridge-reviews.test.js` and the contract suite on both clients.

## 0.1.121

- Merged the UI audit from a cloud Claude Opus 5.5 session (branch `claude/dreamy-cannon-svjbvc`, 12 commits on 0.1.112, no duplicates, so a normal merge). Fixed at merge: `agents.js` had a `dispose` from both sides, now one that also frees V7b's callout and its line; the fake `document` in `tests/engine-dispose.test.js` gains `style`, `append`, `setAttribute` and `remove`, since a callout is a CSS3D div. Read on Windows: the link check, the confirm flag reaching the dispatcher only from the card, the reopen of the bridge stream and the Meters guards.

## 0.1.120

- Review note on V7b (fixed at merge): every callout stayed on screen once shown, idle and parked agents included, because the CSS3D renderer sets each element's `display` on every frame; callouts now hide through the object's `visible`. A failed run's red callout stayed up until the next run; it now lasts 5 seconds like the green one. The callouts reached the CSS scene through the first terminal chip's parent and their `dispose` was never called; `createAgents` now takes the CSS scene and the room disposes the agents. `strings.js` read the active path from a module-level set in `cards.js`; the room now passes `cards.onPath` to `createStrings`, which reads reduced motion once instead of per strand per frame. Checked by eye at 1280 by 800 and 1024 by 768 in replay: callouts while working, the done and failed callouts clearing after 5 seconds, and the failure band (forced on with a style, as the hidden pane crawled). The strands are about 2 pixels at the overview distance, too small to judge in the pane.
- Concept details in the room itself (task V7b): pure strandPoints in src/engine/strings.js generates deterministic scattered points along each curved string between folders and turns active strands yellow for 1.5 seconds; working agent tags become CSS3D callouts with thin connecting lines, yellow working borders, red failure bands, and green completion states; failed cards display a red FAILED NAME band across the card face for 2.6 seconds over faint scanlines; tests in tests/strands.test.js.

## 0.1.119

- Review note on U5e: no fixes. The first branch reviewed with `npm run review-lane`: 10 PASS in 81 seconds, the merged suite 1441 passed; the diff was read by hand as the checker says.
- Review worktrees of the tests under the test temp folder (task U5e): `reviewLane` and `main` take a `tempRoot` option (default `tmpdir()`), so the merged-result worktree is made there; `tests/review-lane.test.js` passes a `makeTempDir` folder, checks it is empty afterwards and checks the system temp folder gains no `machineroom-review-*` folder.

## 0.1.118

- New brief: U5e (review worktrees of the tests under the test temp folder, OpenCode). The leftover folder held no `node_modules` link and was removed by hand.

## 0.1.117

- Merged the review checker and `npm run bump` from a cloud Claude Opus 5.5 session (branch `claude/admiring-brahmagupta-ged1ep`), squashed into one commit so its two copies of audit commits stay out of the history. Checked on Windows in a scratch clone with its own `node_modules` and a fake Hermes lane one commit ahead: `node scripts/review-lane.mjs hermes` took 82 seconds, made the `node_modules` junction in a temporary worktree of main, ran the merged suite and the build there, then removed the junction, the worktree and the temporary folder; the scratch `node_modules` kept every file (the run added its vitest and Vite caches), the real one was never linked, and `git worktree list` was back as before. It found npm through `npm-cli.js` beside `node.exe`. That run caught a real failure: G1b, merged after the branch started, skips example e-mail domains, so the test's `someone@example.com` no longer counted; the test now uses another domain. This version was set with `npm run bump -- 0.1.117`, which also refused 0.1.117 again and `1.2`.
- Review checker: `npm run review-lane -- LANE [--json] [--keep]` in `scripts/review-lane.mjs` reads the lane's worktree and branch against `refs/heads/main` and prints PASS, WARN or FAIL for commits ahead and nothing uncommitted, forbidden paths (`pathAllowed`), the brief's `Files:` list from the newest run record, em dashes, keys, user paths and e-mail addresses (FAIL) and emoji and bold (WARN) in added lines, new dependencies, heuristics for bare `git`, `main` refs, `git diff` flags, fetch without a signal and lookups without `Object.hasOwn`, the changelog line, commit prefixes and `TASKS.md` ids, then runs `npm test` and `npm run build` on the merge in a temporary worktree of main with `node_modules` linked and keys left out (`laneEnv`), and removes it; the checks are pure in `src/briefs/review.js`; tests in `tests/review-lane.test.js` with temporary git repositories.
- Version bump: `npm run bump -- X.Y.Z` in `scripts/bump.mjs` sets `package.json`, the two version lines of `package-lock.json` and the `Version` line of ARCHITECTURE.md, keeps line endings, prints each change, and refuses a version that is not three whole numbers or not higher than the current one, writing nothing; tests in `tests/bump.test.js`.
- ORCHESTRATOR.md has a `Review checker` section (run review-lane first, read every FAIL and WARN, then the diff, odd input and UI by eye; a PASS is not a review), step 3 names `refs/heads/main` and the diff flags, and step 5 uses `npm run bump`. ARCHITECTURE.md lists both commands.

## 0.1.116

- Review note on U5d: no fixes. `scripts/run-lane.mjs` was checked for the imports it dropped, and a dry run loads the new `scripts/lane-lock.mjs`.
- Three small fixes from the audit (task U5d): the bridge accepts a JSON body only when the media type before the first semicolon is `application/json` in any case and with spaces ignored, and its 413 now sends `Connection: close` and destroys the request so it stops reading a large body at once; the lane lock lives in `scripts/lane-lock.mjs` and replaces a stale lock by deleting it and taking it again with the `wx` flag, refusing with the running lane sentence when another runner takes it between the two tries; tests in `tests/bridge.test.js` and `tests/lane-lock.test.js`.

## 0.1.115

- Review note on C6d: no fixes. Run on the real records it proposed nothing (Hermes 11 and OpenCode 10 decided runs, both 100% merged), and a bad `--min` and a bad `--since` printed their sentences and exit 1. New brief: U5d (three small fixes the audit left open, OpenCode).

## 0.1.114

- Review note on G1b: no code fixes. The audit of the repository went from 184 findings to 70 (46 key shapes, all test fakes, 11 e-mail addresses, 4 user paths, 1 profile, 8 mentions of the graded folder). Removed a stray blank line from its changelog entry, a habit Hermes has.
- Write a policy proposal as a patch to review (task C6d): `npm run policy-propose -- [--since YYYY-MM-DD] [--min N]` reads the run and outcome records, keeps the runs since the date, builds `outcomeTable`, reads `docs/agents/policy.json` with `readPolicy` and calls `proposePolicy`; it prints each change and note, writes `policy-YYYYMMDD-HHMMSS.patch` in the runs folder when there is a change and prints the `git apply` line for the main checkout, refuses a bad date or `--min`, never writes the policy file, and tests in `tests/policy-propose.test.js` check a swap patch with `git apply --check`, no change, both bad values and the real file left alone.

## 0.1.113

- Review note on C5b: no fixes. Not tried against the real Paperclip: it needs an agent with the role `pm`, and a try writes a task and spends the planner's budget, so it waits on the owner's yes. The suite now allows 20 seconds a test and a hook (`vite.config.js`), in place of the 20 second limit that 0.1.110 gave only `tests/bridge-reviews.test.js`: tests that start git or a bridge took 5 to 11 seconds while a lane ran its suite beside them, in the candidate, contract, hand-run and review files. Main was pushed to GitHub at 0.1.112 with the owner's yes.
- Placeholders left out of the history audit (task G1b): `findLeaks` in `src/briefs/audit.js` skips a user path whose user folder is `user`, `owner`, `name`, `you`, `me`, `example`, `username`, `%USERNAME%`, `$env:USERNAME` or `<user>` in any case, and an e-mail address at `example.com`, `example.org`, `example.net` or a domain ending in `.example`, `.invalid`, `.test` or `.localhost`; the path pattern reads those folder shapes, so `$env:USERNAME` and `<user>` are matched and then left out; keys, the profile name, the graded paths and any other folder or domain are still found; tests in `tests/history-audit.test.js` cover each placeholder folder, each kept domain, a real-looking folder and domain, and both on one line; on this repository the audit went from 88 user paths and 41 addresses to 4 and 11.

## 0.1.112

- UI audit (`docs/agents/AUDIT-2026-10-UI.md`): the browser code read as an attacker and a reviewer, 10 findings fixed with a test each, 10 found and not fixed with the reason, and what could not be checked. New briefs in TASKS.md under `Briefs from the UI audit`: U6 (OpenCode), U6a (AGY), U7 (AGY), U8 (OpenCode), U9 (AGY), U10 (Hermes), U10a (AGY).
- UI audit follow-up: with `forceContextLoss()` in `room.dispose()`, the room's own `webglcontextlost` handler printed `machine-room: WebGL context lost` on every switch between Replay and Live. The room now removes its two context handlers before it releases the context, so the warning still means a real loss. Checked in headless Chromium over 20 switches: one canvas, no errors and no warnings.
- UI audit fix: `apply` in `src/model/state.js` kept the touches of every tool call of a run until the run ended, and a live run that lasts hours or loses its end frame never ends. Each agent now keeps its newest 500 calls (`CALL_LIMIT`), which is all the room needs to mark the file of a failed call; test in `tests/state-focus.test.js`.
- UI audit fix: `discover` and `socketUrl` in `src/live/source.js` put the company id from `?company=` into the Paperclip path as it came, so `?live&company=../../api/...` sent the page's first request to another Paperclip route and read its answer as the agent list. Both now encode the id; test in `tests/live.test.js`.
- UI audit fix: seven tables in the browser code were read by text from Paperclip or a brief with a plain lookup, so `constructor`, `toString` or `__proto__` read a function: `statusLabel` and `approvalTypeLabel` (React drops a function child, so the status vanished), the backup warning words, the brief owner labels, the open task order in `TasksPanel.jsx` (a function in the sort, now `openRank`), `parserFor` and `toAgents` in `src/live/source.js` (an agent with such an adapter type got a function as its key, which the room then printed into `data-agent`), and `shapesFor` and the shape builders. Each now uses `Object.hasOwn`; tests in `tests/text-keys.test.js`.
- UI audit fix: the Meters panel put Paperclip's `utilizationPercent` and `usedPercent` into the bar width and text as they came (`5000%`, `-30%`, `NaN%`), and threw on a `byAgent`, `quota`, `windows` or agent list that was not an array, on a `null` entry, and on a name, role, label or error that was an object. The app has no error boundary, so one such answer unmounted the whole page, room included. `clampPercent`, `listOf` and `textOf` in `src/ui/panels/format.js` now guard every number, list and text field the panel shows, and `formatCents` shows a cost that is not finite as `$0.00`; tests in `tests/panels-format.test.js`.
- UI audit fix: `room.dispose()` left every agent's shape, rings, name label, command tag, link, trace and tether (geometries, materials and canvas textures), the 32 pulse sprites, the shared glow texture and the WebGL context behind, and a `focusPath` label timer could fire after it. Each switch between Replay and Live and each retry built a new room on top. `createAgents` in `src/engine/agents.js` now has `dispose()`, and the room frees the pulses and the texture, clears its timers and calls `renderer.forceContextLoss()`; test in `tests/engine-dispose.test.js` (the room itself needs WebGL, which the Node suite has not).
- UI audit fix: when the bridge's `/events` answered anything but a 200 event stream (a bridge restarting behind another server, a proxy error), the browser closed the EventSource for good and `openBridge` never opened another, so a room left running for hours showed `disconnected` until a reload. `openBridge` in `src/live/bridge.js` now opens the stream again after 1 second, doubling up to 15 seconds and back to 1 second once it is open; tests in `tests/bridge-client.test.js`.
- UI audit fix: the live pipeline kept a key for every frame id, log sequence and run status it had seen, and the time of every run, for as long as the page was open, about two keys a frame. `createPipeline` in `src/model/pipeline.js` now keeps the newest 20,000 keys (`SEEN_LIMIT`, far more than the 500 frames a history replay resends) and forgets a run's time when it ends; `remembered()` reports both sizes; test in `tests/live.test.js`.
- UI audit fix: in live mode `Stage.jsx` gives the pipeline the whole file list each time a file appears and on each `tree` event, and `learn()` checked each path with `Array.includes`, so the work grew with the square of the project size: on a 40,000 file project four calls took 24 seconds, about 6 seconds of frozen page for each new file. `learn()` in `src/model/pipeline.js` now keeps sets beside the arrays the parsers read; the same calls take a few milliseconds; test in `tests/live.test.js`.
- UI audit fix: `Stage.jsx` ran every assistant action with `confirmed: true`, and `Assistant.jsx` ran an `action` or `blocked` answer at once, so a write that came back as `kind: 'action'` (a model reply, or a later intent rule) skipped the confirm card and the dispatcher's own check. `cardFirst` in `src/assistant/actions.js` turns such a write into a card with `That changes a task, a budget or an agent. Confirm to go on.` and drops a write that rides on any other answer; only the card's Confirm passes `{ confirmed: true }`, through `createAssistantRunner` in `src/assistant/dispatch.js`; tests in `tests/assistant.test.js` and `tests/dispatch.test.js`.
- UI audit fix: a link such as `/?bridge=http://other-host` opened a live room fed by that host with no question, showed its agents, tasks and reviews as the owner's, and sent the owner's task titles, comments and merge messages there; `?paperclip=//other-host` and `?tree=` did the same. A link address must now be on this computer or the page's origin (`linkAddressAllowed` in `src/startup.js`), any other opens the connect screen with a notice, and a replay keeps the saved connection; tests in `tests/startup.test.js`.
- New brief: G1b (placeholders the history audit should not count, Hermes). The fixtures' 76 user paths are the placeholder `C:\Users\user`, not the owner's profile.

## 0.1.111

- Review note on C6c: no fixes. Probed on the real `docs/agents/policy.json` with 12 decided runs a side: it moved Hermes ahead of OpenCode in the medium tier with the brief's sentence, left the owner choice and the free small-tier model alone with their notes, and wrote a patch that swaps only the two blocks.
- Ask the planner through Paperclip (task C5b): `POST /api/control/plans` in `server/plans.js` refuses an unconfirmed request, a goal outside 1 to 2000 characters, no planner, more than one planner and a waiting or terminated planner, builds `planPrompt` from the brief files and creates a medium priority task for the `pm` agent; `GET /api/control/plans/:issueId` answers `waiting` until a comment from the planner holds a `{`, then `ready` with `parsePlan`; `askPlanner(goal)` and `plan(issueId)` join the client and the mock, `PlanAnswer` joins CONTROL-CLIENT.md, `src/briefs/plan.js` joins the pack list, and tests in `tests/plans.test.js` and `tests/control-contract.test.js`.

## 0.1.110

- Review note on U5c: no code fixes. Both ways a frame arrives, a normal one and a long chunk restored from the log, pass `accept()`, so both are masked before the history and the pages see them. ARCHITECTURE.md now names the `masked` health field and the limit: a key split across two chunks is not masked, and the proxy route masks nothing. `tests/bridge-reviews.test.js` now allows 20 seconds a test: alone its tests take 1 to 4 seconds, but in a full run on this machine git starts slow and two of them passed the 5 second default.

## 0.1.109

- Review fixes on W3c, checked by eye in replay at 1280 by 800 and 1024 by 768 (AGY could not open a browser): with six tabs the drawer's tab strip was 6 pixels wider than the drawer and cut `Reviews` at the edge (the tabs now have 4 pixel side padding and wrap if a seventh comes); the confirm card stayed open after a merge with Merge still enabled (it now closes and the card shows `Merged as COMMIT7.`); `1 commits ahead` now reads `1 commit ahead`; and the real client dropped the conflicting files from a merge refusal, which AGY's report found (`request()` now keeps `files` on the error, with a test). Checked: the rows, a diff (hunk headers yellow, added lines white), the confirm card with the prefilled message, `Merging` while it runs, the merge, and `Nothing to merge.` on a second try. AGY's run is the first recorded with `npm run hand-run` (12 minutes, from its reflog).
- Keys in the frames the bridge keeps and sends (task U5c): `accept()` in `server/index.js` runs `maskKeys` on `payload.chunk`, `payload.message` and `payload.error` after `countUnreadable`, for live frames and restored long chunks, so `/events`, `/events?history=1` and a `Last-Event-ID` replay carry `[key]`; `/api/health` adds `masked: { total, since }`; `src/briefs/audit.js` joins the pack; tests in `tests/bridge.test.js`, and `npm run pack-check` passes. The proxy route has no bridge and still shows an unmasked chunk.
- Policy changes proposed from the outcome table (task C6c): `proposePolicy` in `src/policy/proposals.js` swaps at most one pair of choices in a tier when the later choice merges at least 15 points more often over at least 10 decided runs at no higher cost a merge, never moves the owner choice and leaves `limits` and `quotaSkipPercent` alone, with one sentence per change and per reason a tier kept its order; `policyText` writes the policy back with one newline, `policyDiff` writes a unified diff with three lines of context that `git apply` takes, and tests in `tests/policy-proposals.test.js`.

## 0.1.108

- Review note on C4b: no fixes. `npm run pack-check` passes with `src/policy/route.js` in the pack (66 files, 750.6 kB).

## 0.1.107

- Review fixes on C5a: the forbidden-path check let a planner through with `src/model/../../server/index.js`, `Server/index.js` or an absolute path, and with a `Files:` list written into the brief's own text, which `briefMarkdown` then kept unchecked. `pathAllowed` now folds `.` and `..`, compares without case, and refuses a path that climbs out of the project or is absolute; the paths after `Files:` in the text are checked too. Two tests. Hermes committed the work, then its run ended with exit 2 when OpenRouter refused the next call (the workspace's $1.00 daily budget), so it wrote no report; the suite was run here.
- Route suggestion through the bridge (task C4b): `POST /api/control/route` in `server/policy.js` reads `docs/agents/policy.json` from the briefs folder, checks it with `readPolicy` and answers `{ tier, choice, reason }` from `chooseRoute`, with the `quota` list from Paperclip's `costs/quota-windows` and `{ companyMonthlyUsd }` from `costs/summary` (`spendCents` over 100), or adds ` Quota and spend were not read.` when the meters are off or either call fails; it refuses a missing file with 404, a bad file with the `readPolicy` sentence, a profile that is not an object with `Describe the task first.` and failures outside 0 to 5 with `Failures must be a whole number from 0 to 5.`; `suggestRoute(profile, { failures })` joins the control client and the mock, which holds a copy of the policy, `RouteSuggestion` joins CONTROL-CLIENT.md, `src/policy/route.js` joins the pack list, and tests in `tests/policy-route.test.js` and `tests/control-contract.test.js`; `npm run pack-check` passes.

## 0.1.106

- Planner prompt and plan reader (task C5a): `planPrompt` in `src/briefs/plan.js` builds the planner's prompt from the goal, the house rules, each lane's key, name, role and forbidden paths, the ids already used and the JSON answer format; `parsePlan` reads the first JSON object in the answer and keeps only the briefs with no problem, with one sentence for each fault (not JSON, no briefs, more than 8, a bad id, a taken or repeated id, an owner that is not a lane, a size that is not small, medium or large, no files, a forbidden path, no test, an em dash, a dependency that is not in the plan, a loop); `pathAllowed` checks a path against a lane's forbidden list and `briefMarkdown` writes a brief back as a TASKS.md line; tests in `tests/plan.test.js`.

## 0.1.105

- Review fix on C4d: `touchesSecrets`, `touchesDeploy` and `touchesData` came from every path a brief names, so a brief that only reads recordings (P5, T11, T12, P10, S2a) went to the large tier as if it changed data. They now come from the paths after `Files:`. Of the 123 briefs in TASKS.md, 95 read as large, 13 medium and 15 small; most large ones are older briefs with no `Files:` list.
- Hand-run records for AGY (task C6e): `npm run hand-run -- LANE ID --minutes N [--model TEXT] [--branch NAME] [--exit CODE]` appends a run record with `source: 'hand'`, the lane's current branch and the commits from `refs/heads/main..HEAD`, so `npm run outcome` accepts AGY's branches; it refuses an unknown lane, a lane with a command line, a brief the lane cannot take, minutes outside 1 to 600, `main` and a branch that already has a record; `npm run agy-prompt` prints the command to run when AGY is done; tests in `tests/hand-run.test.js`.

## 0.1.104

- Review note on U5a: a protected check, so it was probed on a running bridge on Windows: its own port on both host names, 5173 and a listed origin answered 200 with the CORS header; the listed origin under the other host name, port 3000, https, `http://localhost:5173.evil.test`, `null` and `[::1]` answered 403; three bad list entries each printed their skipped line; a run without `confirmed` answered 400. The run button in the dispatch panel already sits behind a confirm card. The known limit in ARCHITECTURE.md and the `startRun` row in CONTROL-CLIENT.md now say this. OpenCode's own full run hit the 0xC0000409 crash on all three tries once.
- A task profile read from a brief (task C4d): `profileFromBrief(brief)` in `src/policy/profile.js` reads a brief from `parseBriefs` and answers the backticked paths after `Files:` (without `docs/agents/CHANGELOG.md` and `tests/`), `hasTests`, `newTest`, `clarity`, `reversible`, `touchesSecrets`, `touchesDeploy`, `touchesData` and `kind` (`design` for AGY work checked by eye); `tierFor` in `src/policy/route.js` keeps a brief that needs a new test out of small and sends design work and data to large; tests in `tests/policy-profile.test.js`, including C6b, M1a, U4 and C6a from the real `TASKS.md`, and `tests/policy.test.js`.

## 0.1.103

- Review fixes on U5b: a key inside a JSON-escaped command (`$env:OPENROUTER_API_KEY=\"sk-...\"` in a tool call line) lost its escaping backslash, so the masked line no longer parsed and the parser would miss the call; a setting's value now leaves trailing backslashes alone. Two key shapes that overlap (`sk-ghp_...`) cut the rest of the line off and counted twice; overlapping matches now merge into one `[key]`. Two tests.
- A key masker for text that leaves the bridge (task U5b): `maskKeys(text)` in `src/briefs/audit.js` replaces each key that `findLeaks` reports as `key` with `[key]`, and for a key setting it keeps the name and masks only the value, so `OPENROUTER_API_KEY=...` becomes `OPENROUTER_API_KEY=[key]`; it answers `{ text, count }`, leaves a 40 character git sha, a UUID and a placeholder alone, keeps the line endings, and masking twice gives the same text; tests in `tests/history-audit.test.js`.
- Bridge origin allowlist and confirmed lane runs (task U5a): `isAllowed` in `server/index.js` allows only the bridge's own port (the real port after `listen`, also with `--port 0`), Vite 5173 and each origin in `MACHINEROOM_ORIGINS`, prints `MACHINEROOM_ORIGINS: skipped TEXT.` for each entry it ignores, and answers 403 to every other Origin; `POST /api/control/runs` needs `confirmed: true` (400 `Confirm the run first.`), which `startRun` in the control client sends and the mock checks; `.env.example` names the new variable; tests in `tests/bridge.test.js` and `tests/control-contract.test.js`.

## 0.1.102

- Merged the October audit from a cloud Claude Opus 5.5 session (branch `claude/confident-wright-z9081g`, 23 commits on 0.1.98): the suite passes on Linux, 19 findings fixed with a test each, `docs/agents/AUDIT-2026-10.md`, and 15 new briefs. Checked on Windows at merge: 68 files and 1242 tests pass, the crash retry test included, which Linux skips. Finding 1 was checked by hand: with `NoDefaultCurrentDirectoryInExePath` unset, as it is in the owner's user and machine environment, a bare `git` started in a folder holding a planted `git.exe` ran the planted program, and `gitPath()` ran the real git; the planted-git test fails against the old `server/reviews.js`. S2b no longer asks for Gemini 4 Argon, which is used up.
- Review and merge panel (task W3c): `src/ui/panels/reviews.js` adds pure helpers `reviewRow(review)`, `canMerge(review)`, `defaultMergeMessage(review)` and `patchLines(patch)`, `ControlDrawer.jsx` adds the `Reviews` tab, and `ReviewsPanel.jsx` lists each lane with its branch, commits ahead, file counts, dirty warning, last run or error, opens the diff from `reviewDiff(lane)` on click with truncation notice and styled patch lines, and offers a `Merge` confirm card on clean ahead lanes that calls `mergeReview(lane, { head, message })` once, shows `Merged as COMMIT7.`, refreshes the list, and displays refusals and conflict files in red; tests in `tests/reviews-panel.test.js`.

## 0.1.101

- Review fixes on V7a, checked by eye at 1280 by 800 and 1024 by 768 in replay: the legend cut `FINISHED` off at the title box's edge (it now wraps), and the control drawer's Close button was black text on the black fill every button gets (it is now transparent on the white strip). The room drew nothing when the page started while its window had no size: `room.js` divided 0 by 0 for the camera's aspect and the NaN spread into the scene; it now starts at 1 by 1 and skips a resize to 0, and the next real resize sets the size. That bug was older than V7a. AGY ran V7a on Gemini 4 Argon High; Argon is used up, so W3c and V7b run on Gemini 3.8 Flash High.

## 0.1.100

- Review fix on G3c: the README said a merge goes through the room; it now says the bridge can merge and the Reviews panel (W3c) is still to come.
- README for the room as it is now (task G3c): `Run it` leads with `paperclipai run`, `npm run build` and `npm run serve -- up`, lists what each check means and says machine-room never starts Paperclip, keeps the replay and the simulated feed for a try without Paperclip, a new `Working with lanes` section covers a task from the drawer, the thread, `npm run candidate` and a merge only after a confirm and never a push, `Checks` adds `npm run history-audit` and `npm run pack-check`, `Keys` says no key is printed or stored, and `Screenshots come with G4.` marks where the images go.
- The room's panels in the owner's concept style (task V7a): panels, drawers and folder cards use 2px corners, thin CSS corner ticks (`--corner-ticks`), inverted header strips (`.hud-header-strip`) and uppercase titles with `0.04em` letter spacing; agent rows in `Hud.jsx` and terminal chips in `styles.css` render a top name block with lane and status sub-tags below; `MetersPanel` and `backupAgePercent` in `src/ui/panels/backup.js` render outlined `.meter-bar` tracks with right-aligned `.meter-percent` numbers for budgets, quotas and backup age; error states on chips, refusals and the red health chip use a solid red band with white uppercase text, while failed file rows and `.is-flash-red` cards get faint red horizontal scanlines (`--scanlines-red`); the help overlay uses a numbered index list (`ol.hud-index-list`) with a `â”‚` rule, `Assistant.jsx` adds an outlined `EXEC` submit button to its black command bar, and `Waiting.jsx` adds a blinking underscore after its title; tests in `tests/hud-style.test.js`.

## 0.1.99

- New brief: G3c (README for the room as it is now, Hermes). OpenCode waits while the cloud audit session works on `server/**`.

## 0.1.98

- New briefs under `Briefs from the October audit` in TASKS.md: C4b, C4d and C4c (a route suggestion from the policy in the dispatch form), C5a, C5b and C5c (a planner that splits a goal into briefs), C6c and C6d (policy changes from the outcome log as a patch to review), C6e (run records for AGY's hand-run tasks), S2a, S3a and S2b (subagents once S1 has recorded them), U5a (named origins and a confirmed lane run), U5b and U5c (keys masked in the frames the bridge sends).
- Audit report: `docs/agents/AUDIT-2026-10.md` lists the 19 findings fixed on this branch with severity, file, line, what an attacker or bad input does and the fix commit, what Part 0 changed for Linux, and 17 findings left open with the reason for each.
- Audit fix: `relativeTo` in `src/model/paths.js` folds `.` and `..` folders and answers `null` for a path that climbs out of the project, so a lane reading `../MachineRoom/docs/agents/TASKS.md` no longer draws a `..` folder inside the room; `.` is the project root, a trailing slash is dropped, and a project with no name yet no longer reads every path that ends in a slash as the root; the four recorded scenarios replay unchanged; tests in `tests/paths.test.js`.
- Audit fix: the pipeline gives an activity whose frame time does not parse (`createdAt` or a chunk's `ts`) the time of the activity before it; before, one `NaN` time made every later replay stamp `NaN`, so nothing after that frame ever played and the scrubber had no length; test in `tests/live.test.js`.
- Audit fix: the Hermes, OpenCode and agy parsers and `createParser` read their tool and parser tables with `Object.hasOwn`, so a tool named `toString` or `__proto__` in agy output no longer throws while the destructuring runs (which stopped a recording from loading), and Hermes and OpenCode read such names as `other` instead of a function or an object; tests in `tests/parsers.test.js`.
- Audit fix: the recording writer behind `npm run run-lane` and `npm run run-recording` reads the lane's file list with `gitPath()` too, the last bare `git` that ran in a lane worktree.
- Audit fix: the mock's `comments(issueId)` and `postComment` read the thread with `Object.hasOwn`, so `comments('constructor')` answers `[]` as the bridge does instead of a function the thread panel cannot list; a contract test runs on both.
- Audit fix: the bridge, the lane runner, the candidate script and the history audit start git by the absolute path `gitPath()` in `server/programPath.js` finds in the absolute PATH folders; before, Node on Windows looked for `git.com` and `git.exe` in the child's working folder first, so a lane that committed its own `git.com` had it run with the owner's environment the moment the Reviews panel listed the lanes (and on any system whose PATH holds `.`); tests in `tests/program-path.test.js`, including a planted git in a real lane worktree.
- Audit fix: `commandFor` in `src/briefs/run.js` refuses a lane with no worktree (`The lane NAME has no worktree, so the runner cannot start it.`); before, a lane in `lanes.json` without `worktree` started its harness in the folder the runner was started from, which is the main checkout; test in `tests/run-lane.test.js`.
- Audit fix: `npm run candidate` builds and serves a lane's unmerged code with `laneEnv(env)`, the owner's environment without the variables whose names end in `_KEY`, `_TOKEN`, `_SECRET` or `_PASSWORD` or hold `API_KEY`, so a lane's `vite.config.js` or `bin/machine-room.mjs` can no longer read `OPENROUTER_API_KEY` or a GitHub token from the shell; CANDIDATE.md says so; tests in `tests/candidate.test.js`.
- Audit fix: `outcomeTable` in `server/outcomes.js` counts an outcome once per branch, on the newest run that names it, and an older run on that branch adds only its cost; before, a failed or killed rerun that ended on the lane's last merged branch counted as a second merge, which raised the merge rate and halved the cost per merge; `OutcomeRow` in CONTROL-CLIENT.md says so; tests in `tests/outcomes.test.js`.
- Audit fix: `POST /api/decide` refuses a model that is not an id (`The model must be a name.`) and a question without a short name or a type of noul, choice or score (`Each question needs a short name and a type of noul, choice or score.`) before it spends the key, so request text can no longer write its own lines into the bridge log; `parseAnswers` reads the parser with `Object.hasOwn`, so a question typed `constructor` cannot pass an unchecked answer through; tests in `tests/bridge.test.js` and `tests/decider-wire.test.js`.
- Audit fix: an approval or agent id that is not a valid percent-escape (`%E0%A4%A`) in the decide and budget routes answers 404 with the not-found sentence instead of throwing, and the bridge's last-resort 500 answer carries the CORS headers, so the page shows `The bridge could not answer that.` instead of `The bridge is not reachable.`; tests in `tests/bridge-safety.test.js`.
- Audit fix: `readTree` in `server/index.js` skips a folder it cannot read during the walk it falls back to without git, so a folder that is locked or removed mid-walk no longer throws from the watcher timer and ends the bridge process; `git ls-files` gets a 64 MB buffer and a 20 second limit, so a project whose list is over 1 MB keeps its ignored files out instead of falling back to the walk; the walk builds paths from the names, so a drive root keeps every letter; tests in `tests/tree.test.js`.
- Audit fix: every Paperclip call behind `/api/control/*` and `/api/agents` stops after 15 seconds (`upstreamTimeoutMs` in `createBridge`), and a control route answers 504 `Paperclip did not answer in time.`; before, a Paperclip that took the request and never answered held each page request open, and six of them filled the browser's connections to the bridge; test in `tests/bridge-safety.test.js`.
- Audit fix: `POST /api/control/agents/:id/budget` and the mock's `setAgentBudget` take the agent form's limit, so a budget over 1,000,000 cents (or `1e300`, which `Number.isInteger` accepts) is refused with `The budget must be a whole number of cents, from 0 to 1,000,000.` instead of being sent to Paperclip.
- Audit fix: a task draft is checked by `taskDraftProblem(draft)` in `src/control/agents.js` in the bridge and the mock, so turns over 200, a time limit over 7200 seconds, a model that is not short text, subagents that are not yes or no and a priority outside critical, high, medium and low are refused with the agent form's sentences instead of reaching Paperclip as overrides; the bridge now refuses a task for a waiting or terminated agent with `That agent cannot take tasks yet.` as the mock already did; `IssueDraft` in CONTROL-CLIENT.md names the limits.
- Audit fix: the approval decision in `server/control.js` and in the mock reads the decision with `Object.hasOwn`, so `constructor`, `toString` or `__proto__` answer `Unknown decision: NAME` instead of posting to a made-up Paperclip route (the bridge) or writing a function into the approval status (the mock); a contract test runs on both.
- Audit fix: the review list, the diff and the merge check in `server/reviews.js`, the lane runner's commit list and `npm run history-audit` name the branch as `refs/heads/main`, so a tag called `main` no longer hides a lane's commits from the review, refuses a merge as `Nothing to merge.` or keeps commits on main out of the audit (git reads a tag before a branch of the same name); tests in `tests/bridge-reviews.test.js` and `tests/history-audit.test.js`.
- Green on Linux: `killTree(child)` in `server/processTree.js` stops a process and every process it started, with `taskkill /T /F` on Windows and a kill of the process group elsewhere, and the bridge's run route, the lane runner's time limit and the candidate build use it, so `bridge.stop()` now ends a lane run on Linux too (it called only `taskkill` before); `resolveOpencodeBinary` reads a Windows PATH with `path.win32`; the crash retry test in `tests/run-lane.test.js` runs only on Windows, because Linux keeps the low 8 bits of an exit code; tests in `tests/process-tree.test.js`, including a real grandchild process.
- Review note on W2c: checked by eye against the mock in replay (the red `Newest backup 2 days ago` with its warning line, the confirm card, a backup that answered `Backed up as paperclip-â€¦sql.gz, 778 kB.`, the title after it). AGY's report gave test counts that did not match its branch point; the merged suite was run here. `main` was pushed to a new private GitHub repository, `JCDC0/MachineRoom`, with the owner's yes (main only, no `feat/` branches).

## 0.1.97

- M1 passed on 2026-10-20 (0.1.97) with the owner's yes: `machine-room up` against the real Paperclip 2026.1012.0 (every route check ok, the backup 68 hours old), a task JC-24 created from the drawer for Hermes in the sandbox (low priority, 15 turns, 300 seconds), the run drawn in the room (Hermes left the hub, the sandbox card opened, `package.json` read once, Hermes green at the end), and its correct reply read in the thread, 58 seconds in all. Found: Hermes in Paperclip has no model set and runs on its own default, `xiaomi/mimo-v2.6-pro` at xhigh (the owner's choice whether to set one); the Hermes adapter reports no spend, so the meters show 0 cents for it; the dispatch form offers every model to every agent (M1a); posting the reply is three shell calls through `PAPERCLIP_API_URL`, even when the task says to run no command; with five agents parked, the hub is crowded in the overview; and JC-16 (agy, in progress) and JC-1 (Orchestrator, to do) are old open tasks in Paperclip. New brief: M1a.

## 0.1.96

- Cost per merge from decided runs and the outcome table in the lane runner (task C6b): `outcomeTable` counts only the merged and rejected runs in `costPerMerge` and adds `decidedCostUsd` beside `costUsd`, so a run with no outcome no longer raises the cost of a merge; `npm run run-lane -- --outcomes` (with `--since YYYY-MM-DD`) prints one line per lane and model from `formatOutcomes(rows)` in `src/briefs/run.js` and `No runs yet.` with no rows; `OutcomeRow` in CONTROL-CLIENT.md and the contract test carry the new field.

## 0.1.95

- New brief: C6b (cost per merge from decided runs, and `--outcomes` in the lane runner, OpenCode).

## 0.1.94

- Review note on C6a: the outcomes of the eight lane branches merged on 2026-10-20 are recorded (grades A to B+). `costPerMerge` divides the cost of every run in a row, pending ones too, by the merges, so it reads high while older runs have no outcome (Hermes 37 cents, OpenCode 19 cents today); C6b should count only decided runs.
- Routing policy, version 1 (task C4a): `docs/agents/policy.json` holds the three tiers filled from `lanes.json` (small is Hermes on `deepseek/deepseek-v4.1-flash-1017` at xhigh, then Hermes on `minimax/minimax-m3.1-flash:free` at high; medium is OpenCode on `opencode-go/deepseek-v4.1-flash` at max, then Hermes on DeepSeek; large is AGY on Gemini 4 Argon (Medium), then the owner), the four money limits (0.25, 1, 10 and 30 dollars), 200 turns, 3600 seconds and a quota skip at 90 percent; `src/policy/route.js` adds `readPolicy`, which checks the schema and throws a plain sentence naming the first bad field, `tierFor`, `escalate` and `chooseRoute`, which takes the first choice of the tier whose provider is not above its quota and answers no choice with the spend sentence when a limit is reached; tests in `tests/policy.test.js`, including the real policy file. Nothing calls it yet.

## 0.1.93

- Review fixes on G1a: the email, path, profile and graded samples printed the raw line, so a key on the same line showed in full; every key on a line is now masked before the other kinds are read. The `sk-` pattern missed keys with hyphens (`sk-ant-api03-â€¦`, `sk-proj-â€¦`) and Google keys (`AIzaâ€¦`) were not looked for; both are found now. On the real history the audit finds 20 keys, all fakes in tests (the key guard cases in `tests/assistant.test.js`, a variable in `tests/bridge.test.js`, the audit's own tests), 31 e-mail addresses (test fixtures and docs), 84 Windows user paths (mostly the recorded fixtures in `public/fixtures/`), 1 profile name and 5 mentions of the coursework folder in the docs. No real key. These need a decision before G6: scrub the fixtures' paths, or allow them.
- Outcome log (task C6a): `npm run outcome -- BRANCH merged|rejected [--grade A-] [--fixes N] [--note TEXT]` appends `{ branch, outcome, grade, fixes, note, version, recordedAt }` to `outcomes.jsonl` beside `runs.jsonl`, refuses a branch no run made and a bad outcome, grade, fixes or note before writing, and lets the newest outcome for a branch win; `outcomeTable(runs, outcomes)` in `server/outcomes.js` counts merged, rejected and pending runs per lane and model with the merge rate, average fixes and cost per merge, `GET /api/control/runs/outcomes` answers `{ rows }`, `outcomes()` joins the control client and its mock, and `OutcomeRow` joins CONTROL-CLIENT.md.

## 0.1.92

- New briefs: C6a (outcome log, OpenCode) and C4a (routing policy version 1, Hermes).

## 0.1.91

- Review note on U3a: a real run built OpenCode's worktree, served it on 5176 with `/` answering 200, and stopping the script left no process on the port. `ORCHESTRATOR.md` now names the orchestrator's model (Hermes on `deepseek/deepseek-v4.1-flash-1017` at xhigh), a free second opinion from AGY on Gemini 4 Argon before merging a route that writes, and `minimax/minimax-m3.1-flash:free` as the fallback for routine merges.
- Try a lane's build beside the stable room (task U3a): `npm run candidate -- LANE` reads the lane's worktree, refuses a lane with no worktree, a worktree with uncommitted changes and a port in use before it does anything else, then builds that worktree and starts its own `bin/machine-room.mjs` on port 5175 or `--port` with `--paperclip`, `--company` and `--root` passed through, prints the branch, the short sha and the address, and stops the child on Ctrl+C; `MACHINEROOM_BUILD_COMMAND` (a JSON array) replaces the build command in tests, and `docs/agents/CANDIDATE.md` gives the try, merge and restart steps.
- History audit before anything is published (task G1a): `findLeaks(text, { profileName })` in `src/briefs/audit.js` returns `{ kind, line, sample }` for key-shaped tokens, key settings that are not placeholders, email addresses except the two allowed ones, user paths, the profile name and paths into the graded folder, where a key shows only its first four characters and its length and every other kind shows the line cut to 80 characters around the match; `npm run history-audit` reads `git log -p --no-color --no-ext-diff --no-textconv main --tags` as a stream and the tracked files under 2 MB, prints the findings grouped by kind with the commit, file and line and then the count per kind, takes `--json`, exits 1 when it found anything and writes nothing; tests in `tests/history-audit.test.js`, including a throwaway repo where a fake key is added and then removed.
- Backup age and Back up now in the meters panel (task W2c): `backupNotice(status)` in `src/ui/panels/backup.js` formats the newest backup age in hours or days and maps warning codes to plain sentences, `formatBytes(n)` formats sizes in kB or MB, and `MetersPanel` adds a Backups section with a confirm card that runs `client.backupNow()` and updates the status; tests in `tests/backup-notice.test.js`.

## 0.1.90

- Handoff: Hermes becomes the orchestrator after 0.1.90 and works from the new `docs/agents/ORCHESTRATOR.md` (the owner's standing rules, the review and merge loop, ownership, the review lessons, what waits on the owner). `scripts/agy-prompt.mjs` writes AGY's prompt file for a brief after the same checks the lane runner makes. `lanes.json` moves `src/engine/**`, `src/Stage.jsx` and `src/App.jsx` to AGY and `src/control/**`, `src/assistant/**` and `src/decider/**` to OpenCode, and V7a and V7b run on Gemini 4 Argon. `Concepts/`, the owner's reference stills, stays out of git. New briefs: G1a, U3a, V7a, W3c and V7b.

## 0.1.88

- The lane runner refuses a brief it cannot run (task T17): `briefProblems({ briefs, ids, laneKey, branchExists, force })` in `src/briefs/run.js` returns the sentences for an id that is not there, an id that appears more than once (ids compared without case), a brief marked done (with its `ownerText` as written), a brief owned by other lanes (`owners` joined with `and`) and a brief whose `branchFor(brief)` already exists, in that order, and `--force` drops only the done and owner sentences; `parseRunArgs` takes `--force`, and `scripts/run-lane.mjs` runs the check before the prompt, the lock or the log, prints each sentence and exits 1 for a real run and for `--dry-run`, with `branchExists` running `git rev-parse --verify --quiet refs/heads/NAME` in the main checkout with an argument list; tests in `tests/run-lane.test.js` cover each sentence, the fixed order, the id compared without case, `--force`, and the bin on a merged brief from the real `TASKS.md`.

## 0.1.87

- Review note on P1c: an unpacked real pack holds the same 61 files as `npm pack --dry-run` lists, none empty. 0.1.85 had a red `tests/briefs.test.js` (two briefs with the id W3a) because the suite ran before the briefs were written; Hermes found it and 0.1.86 had already fixed it.
- Pack, unpack and start the room (task P1c): `packTo(root, destination, budgetMs)` in `scripts/pack-check.mjs` runs `npm pack --json --pack-destination` the way `runPack` runs the dry run, with the same timeout, and returns `{ status, error, signal, file }` with the full path of the `.tgz` read from npm's JSON; `untar(gzipBuffer, destination)` in `scripts/untar.mjs` gunzips with `node:zlib` and writes the regular files of the 512-byte tar blocks (name, size, type, and the `prefix` joined in front of the name when set) under the destination, making their folders and skipping other types, stops at the first all-zero block and throws `Unsafe path in the pack: NAME` for an absolute name or one with a `..` part, so no shell `tar` is needed; `tests/pack-start.test.js` packs into a `makeTempDir` folder, unpacks it, starts `package/bin/machine-room.mjs --port 0` with `PAPERCLIP_URL`, `PAPERCLIP_COMPANY_ID`, `PROJECT_ROOT` and `PORT` removed from its environment, and checks that `/` answers 200 with the same `<title>` as `dist/index.html`, that `/api/health` answers `paperclip: false` and that the unpacked folder has no `node_modules`, skipping without `dist/index.html` or when the pack runs past its budget; `tests/untar.test.js` covers a file in a folder, a long name split with `prefix`, a skipped folder entry and both unsafe names.
- Merge a lane branch with a confirm step (task W3b): `GET /api/control/reviews` adds the full `head` sha of each lane, `POST /api/control/reviews/:lane/merge` takes `{ confirmed: true, head, message }`, checks the lane, the confirm, the head and message, one merge at a time, a clean `main`, the lane head and a clean lane, merges that sha with `--no-ff` and a set editor, aborts a conflict and leaves `main` as it was with the conflicted paths, writes nothing before a refusal, and never pushes; `mergeReview(lane, { head, message })` joins the control client and the mock, `head` and `MergeResult` join CONTROL-CLIENT.md, and the throwaway repository tests cover every refusal, a conflict, a union changelog merge and two merges at once.

## 0.1.86

- `docs/agents/CHANGELOG.md` merges with git's union driver (`.gitattributes`), so the line each branch adds under `Unreleased` no longer conflicts with the lines main added. The second W3a brief written in 0.1.85 repeated a merged task under the same id; OpenCode found W3a merged as 0.1.52 and stopped, and the brief is replaced by W3b.

## 0.1.85

- Review fix on T16: `tests/machine-up.test.js` (W1b, merged after T16 started) makes its temp folders with `makeTempDir` too. Two full runs after the merge left one empty folder of a finished run under `machineroom-tests`, which the next run deletes.

## 0.1.83

- One root for the tests' temp folders (task T16): `makeTempDir(prefix)` in `tests/helpers/tempRoot.js` makes each test's folder under `%TEMP%\machineroom-tests\<process id>\` (the process folder is made on first use) and the ten test files that called `mkdtempSync(join(tmpdir(), ...))` now call it, each keeping its own cleanup; `tests/helpers/cleanTemp.js` is the vitest `globalSetup` and at the start of a run deletes only the `<process id>` folders under that root whose process is no longer alive (`process.kill(pid, 0)` in a try block, with `EPERM` counted as alive), keeping the folders of live processes and unparseable names, so the folders a killed run leaves go at the start of the next run and nothing outside `machineroom-tests` is touched; `staleFolders(names, isAlive)` and `cleanTempRoot(root, alive)` are exported for tests in `tests/temp-root.test.js`.
- `machine-room up` (task W1b): `npm run serve -- up` takes the serve flags, runs the doctor checks and prints their `ok` or `FAIL` lines, then starts the bridge and the built viewer and prints the address; a failed check adds `Some checks failed. The room opens anyway; features whose routes changed stay off.`, a Paperclip that does not answer adds `Paperclip is not running. Start it yourself with paperclipai run; machine-room never starts it.` and the room still serves its replay, a missing build exits 1 with the serve sentence, and it never starts, stops or changes Paperclip; tests in `tests/machine-up.test.js` with a fake Paperclip and a temp dist folder.
- Review fix on U2b: `Stage.jsx` calls `useBridgeHealth` with the live bridge address (never in replay or the simulated feed) and passes `health` to the HUD. Checked against a bridge on a fake Paperclip that served the real spec without the approvals route: the chip read `Paperclip changed: 1 route (Paperclip 2026.1012.0)` and listed the route, and after the fake Paperclip stopped it read `Paperclip is not connected`.

## 0.1.81

- Review fix on U2d: reading the agent list (`GET /api/control/agents`) no longer checks `team`, because it uses the agent list and the spend routes, not the hire and update routes; a changed hire route now stops a hire and leaves the list.
- Feature switches (task U2d): each route in `server/surface.js` names its feature, `GET /api/health` adds `features` with every name true until a surface check marks one false, and the tasks, approvals, meters and team control routes plus both `/api/backup` methods answer 503 with the feature sentence before they call Paperclip, while the room routes keep working; tests in `tests/bridge.test.js` and `tests/doctor.test.js`.

## 0.1.80

- The tests run again when Node crashes (task T15b): `npm test` runs `scripts/test.mjs`, which starts `node node_modules/vitest/vitest.mjs run` with any extra arguments passed through and the output shown live, and when the child exits with 3221226505 or -1073740791 (`0xC0000409`) it says the test worker crashed inside Node rather than a test and runs the suite again, at most three attempts, then exits 1 with a pointer to Known limits; `nextTestStep(status, tries)` in `src/briefs/run.js` makes that call, a status that is not the crash is kept as it is, a missing exit code counts as 1, and `MACHINEROOM_TEST_COMMAND` (a JSON array of the command and its arguments) replaces the vitest command for tests.
- Review fix on P1b: Vite copies `public/` into `dist/`, so a pack held 76 local lane recordings from `dist/recordings/` (agent output and local paths). The `files` list now leaves out `dist/recordings/` and the check forbids it; a pack is 61 files and 737 kB.

## 0.1.79

- Pack check (task P1b): `package.json` lists only the files the one-port command needs, and `npm run pack-check` reads `npm pack --dry-run --json` to fail when an imported file is missing from the pack or a secret, test, recording, module or log file is in it.

## 0.1.78

- Review fixes on D2: the mock client and the contract have `decide`, and the mock answers like a bridge with no key.
- Decide route in the bridge (task D2): `POST /api/decide` is local pages only, takes `state`, `questions` and an optional `model` with a 32 KB limit, calls `decide()` with `OPENROUTER_API_KEY` and the model from the body, `DECISION_MODEL` or `typesafe/jev-1.14`, answers the model, answers, usage, milliseconds and attempts, maps a missing key to 404 and a rate limit to 429 and any other failure to 502, logs only the model, the question names, the result kind and the milliseconds, and `decide({ state, questions, model })` joins the control client; tests in `tests/bridge.test.js` use a fake Decisions server.

## 0.1.77

- Review fixes on T13b: `readRunRecords` reads through `readAllRunRecords` instead of a second copy of the loop, the bridge takes the bad day sentence from `src/briefs/run.js` (`SINCE_PROBLEM`, now exported), and the mock client and the contract have `runStats`.
- Lane run totals through the bridge (task T13b): `GET /api/control/runs/stats` answers `laneStats` over every record in `runs.jsonl`, with an optional `?since=YYYY-MM-DD` that uses the same date check as `parseRunArgs` and a 400 with its sentence for a bad day, a missing or empty file gives the empty result, `readAllRunRecords` sits beside the last-20 reader, and `runStats({ since })` joins the control client; tests in `tests/bridge.test.js`.

## 0.1.76

- The native test crash found (task T15): a full run dies about half the time with exit code 0xC0000409 inside `node.exe` 24.15.0 at a fixed offset, always while `tests/bridge.test.js` is in flight (7 of 12 full runs, and 7 of 20 runs of that file alone), with `tests/control-contract.test.js` and `tests/bridge-reviews.test.js` in flight too and `tests/run-recording.test.js` sometimes; `--pool=forks` does not stop it (6 of 12) and one worker does (6 of 6) but takes 34 seconds a run against 9, so `vite.config.js` is unchanged.
- Review fixes on W1a: a Paperclip that answers `/api/health` with 503 and its version (its database is down) gets `Paperclip answers but says it is unhealthy (database_unreachable). Check its database.` instead of `does not answer`, and the backup hint says `Make one with paperclipai db:backup while Paperclip runs.` until the room has a backup button. Checked with a fake server serving the spec that Paperclip 2026.1012.0 builds itself: every one of the 23 routes passes, and this machine's newest backup (56 hours old) fails loudly.

## 0.1.75

- Machine-room doctor (task W1a): `npm run serve -- doctor` starts neither the bridge nor the viewer and prints one `ok` or `FAIL` line for Paperclip's health and version, the routes in its spec, the company, the project folder, and the age of its newest database backup, which fails when backups are off, none exists, or the newest is over 24 hours old, names Paperclip's warning codes and ends failed backup lines with the `paperclipai db:backup` hint; the checks live in `server/doctor.js`, and the spec reader moved to `server/surface.js` so `npm run doctor` and the machine doctor share it. Tests in `tests/machine-doctor.test.js`.
- Labels for the recordings list (task T14): `describeRecording(entry)` in `src/model/replay.js` gives `{ name, title, detail, when }` for one `parseRecordingIndex` entry, where `title` is the lane and the briefs joined by spaces (`run` when the lane is empty, the lane alone when there are no briefs), `detail` joins with `, ` the minutes rounded to whole minutes (`under 1 min` below one), the tool calls (`1 tool call`, else `N tool calls`) and `finished` or `failed`, leaving out any part whose number is null, and `when` is the start as `YYYY-MM-DD HH:MM` in the local time or an empty string for a start that is not a time; `filterRecordings(entries, { lane, text })` keeps the order and returns the entries of one lane and the entries whose name, lane, briefs or model contain the text ignoring case, where a blank lane or text filters nothing and junk input gives an empty list. Tests in `tests/replay.test.js`. It is not wired into a picker yet.

## 0.1.74

- Review fix on T13: the totals say `1 run` instead of `1 runs`.

## 0.1.73

- Review fixes on W2b: the mock client has `backupStatus` and `backupNow` (a backup 49.5 hours old to start with, a refusal while one runs) and the contract lists both with their shapes. The route list names the exact health fields the bridge reads (`version`, `databaseBackup.enabled`, `status`, `latestBackup.mtime`, `latestBackup.ageHours`, `warnings[].code`). Checked against the spec that Paperclip 2026.1012.0's own `buildOpenApiDocument()` builds, offline: all 749 routes load and every route and field the bridge uses is there. That check showed the spec's `info.version` is a fixed `1.0.0`, so `paperclipVersion` in the health answer now comes from Paperclip's `GET /api/health` `version` (the package version on an npm install).
- Backup age and back up now through the bridge (task W2b): `server/surface.js` lists Paperclip's `GET /api/health` and `POST /api/instance/database-backups`; `GET /api/backup` answers `{ enabled, status, latestAt, ageHours, warnings, checkedAt }` from the health block (disabled with null times when the block is missing) and `POST /api/backup` with `{ confirmed: true }` makes a backup and answers `{ ok, name, sizeBytes, prunedCount, finishedAt }` with the bare file name, mapping 409, 403, any other failure and a dead Paperclip to plain answers, and `backupStatus()` and `backupNow()` join the control client. Tests in `tests/bridge.test.js`.

## 0.1.72

- Lane run totals (task T13): `npm run run-lane -- --stats` prints one line per lane and model from `runs.jsonl` with the runs, the finished, killed and failed counts, the total and median minutes and the cost over the runs that reported one, then an `all` line, and `--since YYYY-MM-DD` keeps only the runs started on or after that day in UTC; `parseRunArgs` takes `--stats` without a lane or a brief and `--since` with a real day, `laneStats(records, { since })` in `src/briefs/run.js` builds the rows and the total, and `formatStats(stats)` returns the lines to print or `No runs recorded.`

## 0.1.71

- The README brought up to date (task G3b): it now describes the room as `docs/agents/ARCHITECTURE.md` has it (the hub ring, the agent shapes, the terminal chips, the folder cards and the four colours), the connect screen and its addresses, the one port run with `npm run serve` and its flags, the keys from `SHORTCUTS` in `src/ui/Hud.jsx`, the recordings that `npm run run-lane` writes, and the three checks; the three image lines are unchanged.

## 0.1.70

- The unreadable counter in the health answer (task U2c): the bridge feeds one `createUnreadableCounter` in `accept`, with an agent id to parser map filled at start, when the Paperclip socket opens and whenever `/api/agents` is asked (a frame from an unknown agent asks for that list at most once every 30 seconds, and a failed fetch keeps the old map), ends a run's tail on `succeeded`, `failed`, `cancelled` or `timed_out`, and `GET /api/health` adds `unparsed: { total, byParser, since }` beside the old fields. Tests in `tests/bridge.test.js`.

## 0.1.69

- Paperclip's backup routes, read from its code (task W2a): `docs/agents/BACKUPS.md` records the one backup route (`POST /api/instance/database-backups`, instance admin only, no request body, 201 with the file path, size, pruned count, folder, retention and times), the file name `<prefix>-YYYYMMDD-HHMMSS.sql.gz` in the backup folder, the hourly timer and the settings that control it, the `databaseBackup` block of `/api/health` as the only way to read the time of the last backup, and the restore steps the code shows, with a file and line for each fact and `not found in the code` where the code is silent. No code was changed.

## 0.1.68

- Health chip in the HUD (task U2b): `healthNotice(health)` in `src/ui/healthNotice.js` returns null or the notice tone, title and lines, `useBridgeHealth(bridge)` in `src/ui/useBridgeHealth.js` polls `${bridge}/api/health`, and `Hud` renders the chip under the mode switch, opening the lines list with Close on click and closing on Escape.
- Review fix on A5a: a cost row with no `agentId` is skipped, so it can never match a roster agent that has no id.

## 0.1.67

- Cost board rows (task A5a): `costBoard(costs, roster)` in `src/model/costs.js` joins the control client's `Costs` with the room's agents and returns `{ summary, rows, quota }`, with a row per roster agent in roster order and then the `byAgent` rows no roster agent covers (dearest first, then by name), a `reported` flag that is false when a harness reports no cost and no tokens, shares of the reported cost rounded to 3 decimals, the percent from `utilizationPercent` or from spend over budget, an `over` flag, one quota row per window and one error row per failed provider; junk input gives empty parts and never throws. Tests in `tests/costs.test.js`. It is not wired into the panels or the room yet.
- Review fix on V5b: the HUD's left column is 288px instead of 240px, so the Log buttons no longer cut the agent names short (checked by eye at 1280 by 800 and 1024 by 768).

## 0.1.66

- Review fix on P10: when a line grows past the tail limit, the counter skips the rest of that line in the next chunks instead of counting its end as a new line.
- Count unreadable lines across chunks (task P10): `createUnreadableCounter({ tailLimit = 65536 })` in `src/model/parsers/unreadable.js` returns `{ push, end, counts, reset }`, puts the kept tail of a run in front of the next chunk before counting its complete lines with `unreadableLines`, keeps the text after the last line break as the new tail, drops a tail longer than the limit without counting it, counts a run's tail as one last line at `end` and forgets the run, keeps tails for at most 50 runs and drops the oldest first, and counts nothing and keeps no tail for an unknown parser; `counts()` gives a fresh `{ total, byParser: { claude, hermes, opencode, agy } }`. Tests in `tests/unreadable.test.js`, including the sandbox fixture at a total of 0. It is not wired into the pipeline.

## 0.1.65

- The bridge serves the built viewer (task P1a): `createBridge({ staticDir })` answers GET and HEAD for the files under that folder, gives `index.html` at `/` and for a deep link with no file extension, sets a content type from the extension, refuses traversal outside the folder, and leaves API paths and the JSON 404 as they were; `bin/machine-room.mjs` starts it with `--paperclip`, `--company`, `--root`, `--port`, `--dist` and `--help`, prints the one line to open, and `npm run serve` runs it.
- Review fixes on P9: Hermes' progress lines (`â”Š ðŸ’» preparing terminalâ€¦` and `â”Š review diff`) hold no call and no longer count, which the Paperclip sandbox recording showed (18 false counts, now 0; every lane recording also counts 0). The runs panel test waits for the mock run to finish instead of a fixed 40 ms, so a busy machine no longer fails it.

## 0.1.64

- Lines that look like tool calls but no parser read (task P9): `unreadableLines(parser, text)` in `src/model/parsers/unreadable.js` returns the lines of one log chunk that are shaped like a tool call for `claude`, `hermes`, `opencode` or `agy` but that parser could not read, and nothing for another parser name, plain text, blank lines or a good call; `hermes.js` exports its line pattern as `LINE` and `opencode.js` exports `recoverCall`, so an OpenCode masked line the recovery reads does not count. Tests in `tests/unreadable.test.js`. It is not wired into the bridge or the pipeline.

## 0.1.63

- Review fix on T12: `loadRecordingIndex` gives an empty list when the answer is an HTML page, because the Vite dev server answers a missing `recordings/index.json` with its own page and a 200, and a fresh checkout has no index yet.
- Read the recordings index (task T12): `parseRecordingIndex(raw)` in `src/model/replay.js` turns the parsed `recordings/index.json` into a clean list of `{ name, lane, briefs, model, start, minutes, exitCode, frames, toolCalls }`, dropping anything that is not a plain object with a name that matches `RECORDING_NAME`, keeping the first of a repeated name, cutting the list at 50 and leaving the order as given, and `loadRecordingIndex({ base, fetchImpl })` fetches `${base}recordings/index.json`, answers an empty list on a 404 and throws the plain sentence `The list of recordings could not be read.` for another failed answer or a body that is not JSON. Tests in `tests/replay.test.js`. It is not wired into the HUD yet.

## 0.1.62

- Paperclip version and route check in the health answer (task U2a): the bridge fetches `/api/openapi.json` at start, when its socket opens and every 15 minutes (`surfaceEveryMs` shortens that for a test), and `GET /api/health` now carries `paperclipVersion` and `surface` (ok, the missing and changed routes, or a plain sentence when the spec cannot be read) beside the old fields.

## 0.1.61

- An index of the recordings (task T11): `writeRecording` in `scripts/recording-files.mjs` keeps `public/recordings/index.json` as an array of `{ name, lane, briefs, model, start, minutes, exitCode, frames, toolCalls }`, newest first and at most 50, drops entries whose `-run.jsonl` is gone, and writes the file through a temporary file and a rename, while the pure `recordingIndex(entries, entry, limit)` in `src/briefs/recording.js` puts the new entry first, replaces an older entry with the same name, drops anything without a plain name and cuts the list to the limit; a failed index write leaves the recording in place and returns `indexError`, which `scripts/run-lane.mjs` prints as `index: not updated (<the sentence>)`.
- Review fixes on U1: the doctor matches a route whose path parameter Paperclip renamed (`{id}` and `{agentId}` count as the same place), so only a real change in a path reports it missing, and the route list also holds `GET /api/companies`, which the browser reads on the proxy route to find the company.

## 0.1.60

- Review fix on P8: the Hermes parser uses the last folder only for a bare file name. A line that carries a path, such as the full paths in session tool lines, still resolves by that path, so a read of `C:\...\test\index.js` after work in `src/` stays in `test/`.
- Resolve a bare Hermes file name from the agent's last folder (task P8): `resolveKnown(name, files, near)` in `src/model/paths.js` takes an optional folder path and, when several files share the name, picks the one in that folder, else the one that shares the longest leading folder path with it counted in whole folder names, else keeps the bare name, and `src/model/parsers/hermes.js` remembers the folder of the last read, write or edit that was a known file or had a folder and passes it as `near`.

## 0.1.59

- Terminal buttons in the HUD (task V5b): each agent row has a Log button that toggles its chip and shows its log state, Overview gains a Show all or Hide all button, and T is added to the shortcut help list.
- Paperclip route list and doctor (task U1): `server/surface.js` lists every Paperclip route the bridge calls, with the answer fields it reads and the request fields it sends, and `npm run doctor` fetches `/api/openapi.json` from a running Paperclip and prints a plain sentence for each route, method or field the spec does not list.
- The folder cards open only for recent touches from the last 90 seconds of run time: `viewInput` in `src/engine/cards.js` uses `freshRecent(state)` for the focus and keeps the full recent list for ranking.
- Folders close after the work ends (task V6): `src/model/state.js` keeps `state.latest` (the largest activity time applied so far, 0 in a new state) and `state.recentAt` (a map from each path in `state.recent` to the time of the touch that last added it, kept in step with `state.recent`), and exports `RECENT_KEEP_MS` (90000) and `freshRecent(state, keepMs)`, which returns the paths of `state.recent` in the same order whose last touch is at most `keepMs` before `state.latest`. It reads activity times, not `state.now`, so a replay and a seek give the same answer. Claude wires it into the cards.

## 0.1.58

- `Stage.jsx` passes `openTerminals`, `onToggleTerminal(key)` and `onShowTerminals(open)` to the HUD and keeps the open chips in step with the `T` key and the assistant. New briefs V5b (terminal buttons in the HUD, AGY) and V6 (folders close after the work ends, Hermes).
- OpenCode's lane runs DeepSeek V4.1 Flash 1017 at `max` (`opencode-go/deepseek-v4.1-flash#max`), the owner's choice on 2026-10-20, now that OpenCode serves the 1017 version. OpenCode accepts `max` and `high` for this model and refuses `xhigh`. Hermes keeps the same model at `xhigh`.

## 0.1.55

- Record every lane run (task T10): `scripts/run-lane.mjs` writes the recording itself right after it appends the run record, so `npm run run-recording` is no longer needed by hand, and it prints `room: /?recording=<name>` so the owner can open it. The work lives in `writeRecording({ record, lanes, root, env })` in `scripts/recording-files.mjs`, which returns the three paths and the frame and tool call counts or throws a plain sentence; `run-recording` calls the same function and prints what it printed before. A failed recording prints `room: not recorded (<the sentence>)` and the run keeps its exit code. `--dry-run` and `--list` write nothing.
- The room, version 2 (tasks V2 to V5, after the owner's sketch). The Machine and the terminal wall are gone. The middle is a flat hub ring (`src/engine/hub.js`, radius 300) where each agent parks at its own slot between runs. Each agent has its own wireframe shape (`src/engine/shapes.js`), and Paperclip's Orchestrator gets an armillary with a second ring. Space is black with a faint lattice in all three axes, coordinate labels and far dust (`src/engine/void.js`), and the camera looks across the room and drifts a little with the pointer.
- Folders are cards (`src/engine/cards.js`, replacing `clusters.js`): `planFolderView` picks them, closed cards are small, open cards larger with up to 3 faint folders behind, and the folder that holds a touched file lists up to 10 items with read and write counts. A head click pins a folder open, and a row click shows the full path and flies to it. `layoutCards` in `layout.js` lays the cards out in the overview camera's view plane around the hub, with deeper folders nearer the camera, and `fitView` in `camera.js` frames the hub and the cards (replacing `fitDistance`).
- The WebGL canvas now sits over the CSS3D layer with a clear background, and each card has an invisible depth plane, so agents and lines in front of a card show over it and those behind it are hidden.
- Terminals are chips beside their agents with a status ring. `T` opens the focused agent's chip to show its log, or every chip when no agent is focused. A working agent stands on the hub side of its card with its chip between them and a dashed trace from the chip to the file row.
- Finished work is green (`#2aff80`): an agent, its chip, the files it wrote in a good run, its hub slot, the scrubber's finished markers and the HUD legend. Yellow now means active: the card and file an agent works on carry a dashed yellow outline. `state.js` keeps each agent's current `focus` paths and the 8 most `recent` touches for the folder plan.

## 0.1.54

- Late join replay (task B6): `/events` sends the kept history to a client that connects without `Last-Event-ID` when it asks with `?history=1`, and the bridge client asks on its first connect, while a reconnect that sends `Last-Event-ID` still resumes after that id.
- Unique agent keys and the Paperclip role (task B6): the agent list carries each agent's `role` (`ceo`, `engineer` and so on, or null) in `mapAgent` and in `toAgents`, and keys stay unique in list order, where the first agent with a known adapter keeps the adapter key and any later agent whose key is taken gets the slug of its name, with a number when that is taken too, in both places.
- Review fix on V1: in a folder that lists its files, a child folder on another focus path ranks with the focused file, so two agents working in `a/` and `a/sub/` both keep their path on screen.

## 0.1.52

- A folder view plan (task V1): `src/model/folderView.js` exports `planFolderView({ files, focus, touched, maxFolders, maxItems, backLayers })`, a pure function that keeps the root drawn, opens every folder on the way to a focus path, shows at most three child folders per open folder (focus paths first, then touched, then by name) with up to three faint folders behind for the rest, and gives the folder that holds a focused file a list of at most ten items with at most three folders, the focused file first. Paths are cleaned like `paths.js`, nothing is random, and `tests/folder-view.test.js` covers a deep path, a hundred child folders, forty files, two agents on two branches, a folder focus, the root alone and input order. It is not wired into the room yet.
- Review fixes on W3a: every `git diff` the reviews routes run passes `--no-ext-diff --no-textconv`, so a diff driver or text filter set in the shared git config never runs from the bridge.

## 0.1.51

- The OpenCode report and the model in run lists (task T9): the summary of an OpenCode run now takes the text of the last `text` line in the log as its report and prints it after the OpenCode lines as `report: first N lines` (or `report: none`), the way the Hermes summary does, and `npm run run-lane -- --list` names the model right after the lane, so runs on different models tell each other apart.

## 0.1.50

- Run a brief from the dispatch panel (task T7): when client.startRun is a function and the chosen brief has a lane, add a Run now button beside Copy prompt that opens an in-panel confirm card (lane, model, brief id, spend warning) and runs the brief; add the runs list under the brief section when client.runs exists (running entries with time ago and last lines in Space Mono dim, recent records with lane, briefs, result, cost or cost unknown, minutes, start time; no log path), with pure helpers in src/ui/panels/runs.js and tests in tests/panels-runs.test.js.
- Read the lane branches from the bridge (task W3a): `GET /api/control/reviews` lists one entry per lane with a worktree (branch, commits on top of `main`, dirty flag, diff totals and the newest run record from `runs.jsonl`, or `{ lane, worktree, error }` when the worktree is missing or is not a git repository) and `GET /api/control/reviews/:lane/diff` answers the files and the patch of `git diff main...HEAD`, cut at 400 KB (`createBridge({ patchLimit })` makes the cut smaller for a test). Both routes only read: git runs as an argument list in the lane's own worktree from `lanes.json`. `reviews()` and `reviewDiff(lane)` join the control client, the mock and the shared contract tests.
- `npm run run-lane` takes `--model <id>` and `--reasoning <level>` for one run, without changing `lanes.json`. The prompt, the command and the run record all use the override.
- `/?recording=<name>` replays a lane run: it opens the replay with `public/recordings/<name>-run.jsonl`, `-agents.json` and `-tree.json` instead of the sandbox fixtures. The name must be a plain file name (letters, digits, `-`, `_` and single dots inside), and a missing recording says how to make one.
- Review fixes on T8: `agentsFile` and the recording script look a lane up with `Object.hasOwn`, and the script refuses a commit or branch name from the run record that is not a plain ref (one starting with `-` would reach `git ls-tree` as an option).

## 0.1.49

- Replay a lane run in the room (task T8): `src/briefs/recording.js` turns a finished run into the frames, agent list and file tree the replay loads, `npm run run-recording -- <n>` writes them under `public/recordings/` (ignored by git, because they hold real commands), and the Hermes parser reads ` [error]` at the end of a tool line as a failed call.
- One run per lane, whoever starts it: `scripts/run-lane.mjs` takes `%TEMP%\machineroom-runs\<lane>.lock` (holding its process id) before it checks the worktree, refuses with a plain sentence while the process in the lock is alive, takes over a lock whose process is gone, and removes its own lock when it ends. The bridge's `409` only knew the runs the bridge started, so a run from the command line and one from the panel could share a worktree.
- Review fixes on T5: the mock's fake run lasts `runMs` (50 times `latencyMs` by default, so 6 seconds in the app and no time in tests), long enough to see it running and to be refused a second run on the same lane. CONTROL-CLIENT.md lists `runs` among the change notice topics.

## 0.1.47

- Start a lane from the bridge (task T5): `GET /api/control/runs` lists the runs this bridge started that have not ended with their last five output lines, and the last 20 records from `%TEMP%\machineroom-runs\runs.jsonl`, newest first; `POST /api/control/runs` with `{ lane, briefs }` starts `node scripts/run-lane.mjs <lane> <ids>` from the project root as a child process (argument list, `shell: false`), one run per lane, and `bridge.stop()` kills the running children with `taskkill /T /F /PID`. A `runs` change notice goes out when a run starts and when it ends. `runs()` and `startRun(lane, briefs)` join the control client and the mock, where a fake run ends and adds a record.
- Tool lines from Hermes runs (task T6): one-shot mode prints only the final report, so the runner now reads back the session Hermes keeps for that run (`hermes sessions export --session-id <id> --format jsonl -`, the id comes from the usage file), turns its tool calls into the `â”Š` lines that `src/model/parsers/hermes.js` reads, and appends them to the run log. `summarizeRun` for hermes now reports the tool calls, the failed calls and the files read and written relative to the worktree, then the first 20 lines of the report, and the script prints how many tool lines it captured.
- The assistant knows the Agents tab: `open_panel` accepts `agents`, and asking for an agent's general, model or subagent settings opens that tab when the connection offers the agent builder. A refused hire or save now moves focus to the first field with a problem, so its message is in view.

## 0.1.46

- OpenCode's lane runs MiMo V2.6 Pro at its default level. OpenCode refuses every level name for that model (`max`, `high`, `xhigh` and `thinking` all answer "Variant unavailable" before any model call), so the lane has no `reasoning` and the runner passes no `#` part.

## 0.1.45

- Review fixes on C2b: pausing and resuming an agent go through Paperclip's own `/pause` and `/resume` routes (pause also cancels its active runs, resume checks its reporting chain) instead of writing `status` in a PATCH, and an agent id that is not valid percent encoding answers `404` instead of `500`. PAPERCLIP-API.md records the effort keys per harness, the missing subagent field, and the instructions bundle.
- OpenCode costs and a smaller Hermes toolset (task T4): `summarizeRun` adds up the `cost` on every `step_finish` part of an `opencode run --format json` log as `costUsd` (null when no step carries a number), the summary prints it as `estimated cost`, and the run record uses it for opencode runs, so `--list` shows a cost for both harnesses. The Hermes lane now passes `-t file,terminal`, so an unattended run gets only the file and terminal tools, with no browser, web, messaging, desktop or delegation tools.

## 0.1.44

- Run records and summaries (task T3): the OpenCode lane now passes `--format json` right after `run`, each run ends with a summary from the pure `summarizeRun` (tool calls, failed calls and the files read and written for OpenCode; the first 20 lines of the report for Hermes), and each run appends a record to `%TEMP%\machineroom-runs\runs.jsonl` with the lane, briefs, model, reasoning, start time, minutes, exit code, kill flag, cost, log, branch and commits. `npm run run-lane -- --list` prints the last 10 records, newest first.

## 0.1.43

- A lane runner (task T2): `npm run run-lane -- <lane> <briefId...>` builds the prompt from the briefs, the house rules and the lane, starts Hermes or OpenCode with the lane's model and reasoning, writes all output to `%TEMP%\machineroom-runs\<lane>-<briefs>-<time>.log`, and kills the process tree with `taskkill` after `--minutes` (100 by default). `--dry-run` prints the file, the args and the cwd without starting anything. `src/briefs/run.js` holds the pure `commandFor` and `parseRunArgs` with tests, `buildPrompt` now adds the reasoning level to its first line, and `lanes.json` gives Hermes and OpenCode their command lines.

## 0.1.42

- The owner's model table (2026-10-19). Coding: AGY on Gemini 3.8 Flash (High) or Gemini 4 Argon (Medium), OpenCode on MiMo V2.6 Pro at max, Hermes on DeepSeek V4.1 Flash 1017 at xhigh. Live tests in MachineRoom: AGY on Gemini 3.8 Flash at medium only, OpenCode and Hermes on MiniMax M3.1 Flash Free at high, Claude Code on Haiku 5.5 at medium (in the M1 brief). New brief T2 for a lane runner that starts Hermes and OpenCode from the command line.
- A folder collapse plan (task P3a): `src/model/collapse.js` exports `planCollapse({ folders, fileCounts, hot, maxTiles })`, a pure function that adds missing ancestors, keeps the root, every hot folder and every hot ancestor open, then opens the rest breadth first while the tile count stays within `maxTiles` (400 by default). It returns the sorted open folders, one `{ path, folders, files }` entry per collapsed folder with subtree counts, and an `overBudget` flag. `tests/collapse.test.js` covers the fit, the over-budget split, a hot chain, input order, an oversized hot set, a missing parent and 10,000 folders under 200 ms. It is not wired into the room yet.
- The Node version is pinned (task G7): `engines.node` in `package.json` is `>=24`, `.nvmrc` holds `24`, and the README draft says where the version is pinned. `package-lock.json` gains the same `engines` field, and `npm ci --dry-run` still matches.
- Hire and update routes in the bridge (task C2b): `POST /api/control/agents` and `PATCH /api/control/agents/:id` run on `cleanAgentDraft` and `cleanAgentPatch`, so a bad request is refused with the same sentence as the mock. Model, turn limit and time limit go in `adapterConfig`, reasoning effort goes to the harness field (`effort`, `modelReasoningEffort`, `variant`, `thinking`) where the harness has one and to `metadata.reasoningEffort` where it has not, subagents go to `metadata.subagents = { allowed, depth }` because no harness has a field for them, and a budget in a patch goes through `PATCH /api/agents/:id/budgets`. A hire answers `{ agent, approval }` from the company flag `requireBoardApprovalForNewAgents` and the agent's `hire_agent` approval. `hireAgent` and `updateAgent` join the real control client and `CLIENT_METHODS`. An update that changes the instructions is refused with a plain sentence, because Paperclip edits instructions through its own bundle routes and not through the agent patch.

## 0.1.41

- OpenCode's lane now names MiMo V2.6 Pro (`opencode-go/mimo-v2.6-pro`) in its prompts instead of Gemini 4 Argon, the owner's choice from C2b on.
- New briefs G7 (pin Node) and P3a (folder collapse plan) for Hermes. The M1 brief records the models for live tests that spend money: MiniMax M3.1 Flash Free for Hermes and OpenCode with DeepSeek V4.1 Flash as the fallback, Haiku 5.5 for Claude Code, Gemini 3.8 Flash for agy.
- Agent builder form in the control drawer (task C3d): add the Agents tab when `client.hireAgent` exists, with a form to hire a new agent or edit an existing one from the list below (`src/ui/panels/AgentBuilder.jsx`), pure form helpers (`src/ui/panels/agentForm.js`) and tests (`tests/panels-agent-form.test.js`).

## 0.1.40

- `src/control/agents.js` exports `LIMITS` and `TEXT_LIMITS` (the numbers the checks use) and `fieldProblem(key, value)`, so a form can show a refusal under the field it names without copying a number. C3d now asks for this.
- A first draft of the public README in `docs/agents/README-DRAFT.md` (task G3). It covers the replay and demo quick starts, live mode through the proxy or the bridge, the four harnesses with their known limits, what is not built yet, the safety rules of the bridge and the assistant, where the plan lives, how agents contribute, and a licence line that is still to be chosen. `README.md` is untouched; the owner moves the draft over at G6.
- The body of a PowerShell here-string no longer counts as a file touch (task P7). Text from `@'` or `@"` up to the matching `'@` or `"@` is blanked before the command is split into segments, and a body whose closing mark never comes is blanked to the end. Text after the closing mark still counts, so a report piped into `Set-Content` still writes its file. A single quoted `'@'` and an email address such as `me@site.com` are not here-strings. Four scenario lines now expect no touches.

## 0.1.39

- A lane name such as `__proto__`, `constructor` or `toString` no longer crashes the briefs route. Lane lookups in the bridge, `buildPrompt` and the mock use `Object.hasOwn`, so these names get a `400` like any unknown lane. The bridge also answers a `500` with a plain sentence when a route throws, instead of leaving the request hanging (`tests/bridge-safety.test.js`).

## 0.1.37

- Hire and update an agent (task C3c): `hireAgent(draft)` and `updateAgent(id, patch)` in the control client contract and the mock, with the checks in `src/control/agents.js` (Paperclip roles and harnesses, limits, plain-words refusals). With approval required a hire makes a `pending_approval` agent and a pending `hire_agent` approval, approving it makes the agent ready and rejecting it terminates it, and a waiting or terminated agent cannot take a task. Agents carry effort, limits, subagent settings and instructions. The dispatcher can now change the subagent setting through the mock. New brief C2b for the real routes and a fuller C3d for the builder form.
- Recover the tool calls that Paperclip's `***REDACTED***` mask used to drop (task P5). When a stored OpenCode line fails to parse and the mask is the cause, the parser now takes the tool name and the command up to the mask, or a complete path, and builds the same call it builds for a good line. It still drops a line with no tool name or no command or path. The four recorded scenarios now show the six calls they used to lose. The Hermes `grep` line counts as a search.

- CI on GitHub (task G5): `.github/workflows/ci.yml` runs `npm ci`, `npm test` and `npm run build` on Ubuntu and Windows for a push to `main` and for every pull request. The token is read only and an older run of the same branch is cancelled. The workflow is untested until it runs on GitHub.

- Read-only briefs routes (`GET /api/control/briefs`, `GET /api/control/brief-prompt`) in `server/briefs.js` and `briefs()` and `briefPrompt(ids, lane)` on the real control client, tested in the shared contract suite (task T1a).
- The bridge rejects requests whose `Host` header is not `localhost`, `127.0.0.1` or `[::1]` (with any port) with `403`, blocking DNS rebinding reads (task U4).
- Briefs menu in the dispatch panel (task T1b): list open briefs grouped by owner above Title when `client.briefs` exists, fill Title and Assignee on selection, load the agent prompt into a read-only box with `Copy prompt` and `Use as description`, and add pure brief helpers (`src/ui/panels/briefs.js`) with tests (`tests/panels-briefs.test.js`).
- HUD polish (task C3e): move the assistant terminal default position above the transport bar on the right while keeping saved positions, fix the top-right action bar clipping and control drawer spacing, and subscribe the control drawer to approval notices for the tab badge count.

## 0.1.36

- Prompts come from the repository (task T1): `docs/agents/HOUSE-RULES.md` holds the rules every agent follows, `docs/agents/lanes.json` holds each agent's worktree, model and forbidden paths, and `src/briefs/briefs.js` parses the briefs in `TASKS.md` and builds the full prompt for one or more briefs and one lane. The mock client serves sample briefs through `briefs()` and `briefPrompt(ids, lane)`. TASKS.md loses its old rules and branch table. New briefs: T1a (routes), T1b (panel), G5 (CI), and a sharper P5.

## 0.1.35

- Stage passes the real control client to the HUD when the viewer is connected through the bridge (`createClient({ baseUrl })`), so the drawer, the assistant and its confirmed writes talk to Paperclip. Demo and replay still use the mock. PAPERCLIP-API.md gains the approval, comment order and cost event findings from C2. New briefs U4 (reject a foreign Host header), C3e (HUD polish) and the M1 exit test.

## 0.1.33

- Real control client (`src/control/client.js`), bridge control routes (`/api/control/*`), SSE `change` notices on `/events`, assistant model fallback route (`POST /api/assistant`), and shared contract test suite (`tests/control-contract.test.js`).

## 0.1.32

- Hermes P6: the value of a commit message or a request body (`-m`, `--message`, `-d`, `--data`, `--data-raw`, `--data-binary`, quoted with `"`, `'` or `\"`) no longer counts as a file touch. A cut message with no closing quote is blanked to the end. A quoted path that is an ordinary argument still counts. Four scenario lines that pinned the old behaviour now expect no touches.
- Change notices in the panels and drawer opening from outside (task C3b): panels subscribe to change notices with pure 100 ms batching, and Hud accepts controlTarget to open tabs and task threads.

## 0.1.31

- The assistant now acts (task A3). `src/assistant/dispatch.js` runs each validated action against a host: it moves the camera to an agent, a terminal, a folder or a file, controls the overview, follow and replay, and creates a task or sets a budget through the control client after the confirm card. The room gains `focusTerminal` and `focusPath`. `Stage.jsx` passes the paths of the project, the action handler and a `controlTarget` to the HUD, and shows results in a toast. The control plane agent is matched by the room's agent id, then by key, then by name.

## 0.1.27

- Decision model comparison tool (task D1): `src/decider/` (Decisions API request and answer shapes, `decide()` with a time limit, retries and key scrubbing, the fixed assistant and routing questions, stats, baselines, runner), `npm run decide-eval` and 138 probes in `tests/probes/` (98 assistant phrases, 40 coding tasks). It makes no call without `--run`, reads the key only from your environment, and sends it only over https or to this machine. Tests use a fake Decisions server. `rankPaths` in the assistant narrows the path options. The assistant test now takes its phrases from `tests/probes/`.

## 0.1.26

- The decision model: design, rules for acting on its answers, what is sent, a comparison of 27 listed models (Jev 1.14, Perplexity Decider, Clef, Mercury Decide, Microsoft-Decision-1 and local open ones), and tasks D1 to D5. The choice is to be measured on our own probe set.

## 0.1.25

- Floating assistant terminal (task A2): draggable terminal in the style of wall terminals, opened with / and closed with Escape, history ring of 20 lines, position remembered in settings and clamped to the window, bottom docked under 900px, proposal confirmations, and secret blocking.

## 0.1.24

- The control client contract gains `subscribe` (change notices) and an `overrides` field on issues. The mock sends a notice after each write and keeps the dispatch limits on the issue. Tests run in the threads pool, because the forks pool crashed on Windows in `tests/bridge.test.js` about once in eight full runs (exit code 3221226505); 40 runs in a row pass now.

## 0.1.23

- Next plan (`docs/agents/PLAN.md`): milestones M1 to M4, the order of work for OpenCode, AGY and Claude, rules for staying current while Paperclip changes by itself, rules for MachineRoom building on itself, and the steps to publish on GitHub.
- Merged OpenCode's four recorded scenarios and the stored-run frame tool, and AGY's control drawer (dispatch, tasks, approvals, meters on the mock). Removed a debug line that put the client on `window`.

## 0.1.20

- Assistant core (`src/assistant/`): a closed list of 14 actions with a validator, rule based intent with agent and path resolution, a guard that stops keys before they go anywhere, and a parser for a cheap fallback model. Tests in `tests/assistant.test.js`. The plan and the cost board are in `docs/agents/CONTROL-PLANE.md` and tasks A1 to A6.

## 0.1.19

- Fix keyboard handling, agent spend mapping, and typography in the control drawer panels.
- Control drawer with dispatch form, tasks list and thread, approvals queue and spend and quota meters against the control client.

## 0.1.18

- Control client contract (`docs/agents/CONTROL-CLIENT.md`) and a mock (`src/control/mock.js`) with tests, so the dispatch, thread, approvals and meter panels can be built before the real client exists. The demo and replay pass the mock to the HUD as `client`.

## 0.1.17

- First run: a connect screen (bridge, Paperclip directly, demo, replay) opens on the first visit, remembers the choice and the replay speed, and comes back with a clear message when a live connection fails. A waiting overlay explains an empty or dropped live room. The start-up choice is a tested pure module.
- Merged AGY's first-run components, settings module and README images.

## 0.1.13

- Add `src/ui/brand.js`, `src/ui/settings.js` with `tests/settings.test.js`, `src/ui/Connect.jsx`, `src/ui/Waiting.jsx` and improved `src/ui/Notice.jsx` with retry support.
- Add overview, close-up and connect screen screenshots under `docs/images/` and link them in `README.md`.

## 0.1.11

- Fold the colour legend into the title block so the HUD clears the terminal wall at narrow widths, and align the event log columns.

## 0.1.10

- Folders float in 3D space at different heights and are joined by sagging strings. The layout is a fixed-pass relaxation, so it is deterministic, keeps tiles apart and out of the core, and a growing live tree keeps existing folders in place while tiles glide to new positions.
- Agents travel along the strings from folder to folder and hover above the exact file they touch, with a tether and a floating tag with the current command.
- Follow mode on `F` now cycles wide, close up and off.
- The overview camera centers on the bounding sphere of the room, so deep folders stay in view.
- Four recorded scenarios under `public/fixtures/` (failing test then fix, edit across three files, rename on three agents, tool error) with parser tests that pin the files, modes and results of every tool call.
- A shell command that renames or deletes files now touches them as writes, so a `git mv` or `rm` shows on both names.
- Fixture building scrubs email addresses along with the Windows profile name, and still refuses to write when a frame looks like it holds a key.
- `scripts/frames-from-runs.mjs` rebuilds a frame file from Paperclip's stored run data, so a recording is complete even where the live socket truncates large log chunks. The frame building is unit tested with fake API answers.
- `npm run fixtures` also takes plain frame files and an optional output name, so one fixture set per recording can live under `public/fixtures/`.

## 0.1.9

- The bridge restores truncated log frames from Paperclip's run log, so large tool calls are no longer lost in live mode. Frames keep their order and the restored chunk is replayed after a reconnect.

## 0.1.8

- Merged OpenCode's bridge (`server/index.js`, `npm run bridge`) and `createPipeline`. The viewer's own copy is gone: `createPipeline` also carries `learn` and `context`.
- Merged AGY's HUD: run markers, event log drawer on `L`, mode switch, help overlay on `?`, caret and glow on terminals.
- Viewer connects through the bridge with `/?live&bridge=URL`, and adds files when the bridge reports them.
- Replay and Live switch in the HUD without a page refresh. Live mode shows a feed clock instead of the scrubber.
- Log lines and run markers come from `src/model/log.js`.
- The bridge accepts any `localhost` or `127.0.0.1` page, not only port 5173.

## 0.1.4

- Simulated live feed: `/?live&simulate&speed=3` plays the recording through the live path, with a Demo badge.
- Layout rewrite: folders no longer overlap, big folders use a dense grid and the overview camera fits the room.
- Follow mode on `F`: the camera tracks the agent that is working.
- File name labels for reads, writes and failures. Clusters recolour only the planes that changed.

## 0.1.3

- Live mode: the viewer follows a running Paperclip over its WebSocket, with agent discovery, reconnect, an incremental pipeline and a live player. Open `/?live`.
- The scene rebuilds its folders when the file list grows, so a live room can start empty.
- Agents get their own key, so two agents with the same adapter no longer collide. Terminal wall gains rows.
- Vite proxies `/paperclip` to Paperclip for REST calls.

## 0.1.0

- Scaffold: Vite, React 19 and three.js, with vitest.
- Model: path cleanup, command to file mapping, parsers for Claude Code, Hermes, OpenCode and agy, event pipeline, room state and a replay player with idle compression.
- Engine: deterministic folder layout, folder tiles with file planes, agent shapes that move over their folder, terminal wall, the Machine core, orbit camera with agent focus. Copied `sprites.js` from the portfolio void engine.
- HUD: agent list, colour legend and transport with speed.
- Recording: one 5 minute run of four agents in a sandbox repo, with the file tree and agent list.
