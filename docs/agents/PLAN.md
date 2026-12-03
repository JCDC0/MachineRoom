# Plan

## Next, as of 2026-12-03 Wave 3, Wave 4 and Review 88

Landed `P815`, 5 December deep audits (`P816` to `P820`), Wave 3 (`P821` to `P826`), Dual Review 87 (`P827`, `P828`), Wave 4 (`P829` to `P831`), Review 87 fixes (`P832` to `P834`), Review 88 (`P835`), and Review 88 fixes (`0.1.424`). Visual check of Wave 3 UI passed on `127.0.0.1:5193` with 0 console errors.

Next, in order:

1. Pass the full push gate (`node scripts/test.mjs`, `npm run build`, `npm run pack-check`, `npm run history-audit -- --from origin/main`), push `main` to `origin`, and verify both Ubuntu and Windows CI pass.
2. Next session: remaining deferred audit items (`P817` Finding 1 owner auth credential design with owner approval, `P817` Findings 4/9/13, and `P818` Findings 5/7 touching `Stage.jsx`).

## Next, as of 2026-12-02 Review 86 and Push

Reviews 84A/84B (`P805`, `P806`), fixes (`P807` to `P810`), Review 85 (`P811`), Review 85 fixes (`P812`, `P813`), and Review 86 (`P814`, 0 High, 0 Medium, 1 Low edge) all landed cleanly on `main`.

Next, in order:

1. Pass the full push gate (`node scripts/test.mjs`, `npm run build`, `npm run pack-check`, `npm run history-audit -- --from origin/main`), push `main` to `origin`, and verify CI (`gh run list`).
2. Start the next autonomous Claude + GPT work wave: clear expiry error via `run.start` on reopened expired runs (Review 86 Low) plus remaining non-regression items and roadmap work.

## Next, as of 2026-12-02 Dual Review 84

Wave 1 (`P795` to `P800`), `P801`, and Wave 2 (`P802` to `P804`) all merged cleanly at `85496325`. Dual cross-model Review 84 runs (`P805` on `claude` Opus covering backend/core/runner, `P806` on `codex3` Sol covering engine/Stage/App/UI) alongside a 1536 by 864 browser verification.

Next, in order:

1. Land Review 84 (`P805`, `P806`) and fix any user-meetable findings before push.
2. Run full push gate (`node scripts/test.mjs`, `npm run build`, `npm run pack-check`, `npm run history-audit -- --from origin/main`), push `main` to `origin`, and verify CI (`gh run list`).

## Next, as of 2026-12-02 evening

Owner confirmed continuing with both Claude (3 lanes: `claude` Opus, `claude2`/`claude3` Sonnet) and GPT (3 lanes: `codex`/`codex3` GPT-6.2 Sol, `codex2` GPT-6.1 Terra), with explicit permission required before any large file downloads. Launched 6-lane parallel wave (`P794` Review 83 on `claude`, `P795` to `P799` fixing all 3 Highs plus core/backend/engine Mediums and flakes).

Next, in order:

1. Land Review 83 (`P794`), then send `Stage.jsx` and `App.jsx` fixes (`P791` findings 3, 5, 8) to `claude` Opus.
2. Merge `P795` to `P799` as they complete, dispatch the remaining December audit briefs (`P790` Q2/Q4/Q5, `P791` UI, `P792` parsers/CLI, `P793` flakes/deadcode), run Review 84 + full push gate, and push `main` when network permits.

## Next, as of 2026-12-02 soft-stop (wifi)

Batch 4 (`P789`, `P788`) and all 4 December deep audits (`P793`, `P790`, `P791`, `P792`) are merged cleanly on `main` at `62d0f294`. Zero lanes are running and all 6 worktrees (`claude`, `claude2`, `claude3`, `codex`, `codex2`, `codex3`) are clean and detached while waiting for wifi connectivity to stabilize. Nothing is pushed yet.

Next when wifi is back:

1. Run Review 83 on `claude` Opus covering `ccd7b5a5..HEAD`, pass the full push gate (`node scripts/test.mjs`, `npm run build`, `npm run pack-check`, `npm run history-audit -- --from origin/main`), push `main` to `origin`, and verify CI.
2. Triage, brief, and dispatch fixes from the 4 December deep audits across all 6 Claude + GPT lanes (starting with the 3 Highs: Windows lock-check freeze in `server/lanes-source.js`, worktree top-level validation in `scripts/run-lane.mjs`, and `merge-lane --finish` changelog-only staging in `scripts/merge-lane.mjs`, plus `P794`–`P796` flake/dead-code fixes).

## Next, as of 2026-12-02 afternoon

Review 82 (`P787`, `claude` Opus) landed at `904bca65` (0 High, 0 Medium, 4 Low). Owner restored both Claude (`claude`, `claude2`, `claude3`) and GPT (`codex`, `codex2`, `codex3`) with restarted usage and no timer restrictions. Briefed a 6-lane parallel wave (`P788` `claude2`, `P789` `claude3` for Review 82 findings 1 to 4; `P790` `claude`, `P791` `codex`, `P792` `codex3`, `P793` `codex2` for a 4-way December deep audit). Nothing is pushed yet; standing push permission after full push gate.

Next, in order:

1. Merge Batch 4 (`P788`, `P789`), run Review 83 on `claude` Opus, pass the full push gate (`node scripts/test.mjs`, `npm run build`, `npm run pack-check`, `npm run history-audit -- --from origin/main`), push `main` to `origin`, and verify CI.
2. Land the 4 December deep audits (`P790` to `P793`), triage findings, dispatch fix batches across Claude and Codex, review, gate, push, and verify CI.

## Next, as of 2026-12-01 night

Batch 3 (`P786`, `P784`, `P785`) merged at `4d2091af`, closing all Review 81 findings. Visual check at 1536 by 864 (`scenario-i`) passed with 0 console errors. Review 82 (`P787`, `d711cb20..HEAD`) runs on `claude` (Opus 5.5, `--mode auto`). Nothing is pushed; standing push permission is active for tonight's session after the full push gate.

Next, in order:

1. Land Review 82 (`claude` Opus) and fix any new findings.
2. Run the full suite (`node scripts/test.mjs`), `npm run build`, `npm run pack-check`, and `npm run history-audit -- --from origin/main`.
3. Push `main` to `origin` and verify CI (`gh run list`).

## Next, as of 2026-12-01

The team since 2026-12-01 (the owner's word): Antigravity (Gemini 4 Neon High) is the lead orchestrator in the main checkout. Replacing Codex, Claude Code Opus 5.5 High (`claude`, `--mode auto`, may edit `src/Stage.jsx` and `src/App.jsx`) is the sub orchestrator and senior coder (reviews, audits, brief decomposition, complex coding), and Claude Code Sonnet 5.5 High (`claude2`, `claude3`, `--mode auto`) are the coders. Batch 1 (P778, P774b, P777) and P780 + P779 are merged; P782 is running on `claude`. Nothing is pushed.

Next, in order:

1. Merge P782 (`claude` Opus).
2. Run Review 81 (`af8bd1eb..HEAD`) on `claude` (Opus 5.5, sub orchestrator) while checking P775b by eye at 1536 by 864 with four or more live lanes and retaking `docs/images/team.jpg`.
3. Dispatch any Review 81 fixes to `claude2` / `claude3` (Sonnet 5.5, `--mode auto`).
4. Run the full suite, build, pack-check, history audit and ask the owner before pushing.

## Next, as of 2026-11-24 21:10

Pushed after P723 and P724 (full suite 9317 green). The owner asked for the room to show their own Antigravity, OpenCode and Hermes sessions on a project, watching only: P726 (Antigravity transcripts and the conversation summaries DB, subagents under their orchestrator) and P727 (the Hermes state DB) run on `native2` in turn. P725 (orchestrators follow the message setting) is planned, not started. Review 76 follows.

## Next, as of 2026-11-24

Pushed `f4814ab8` (CI green on both runners after one Windows rerun). The owner asked for folder cards that open and shut in a wave from the root, and a chain from the root to a folder an agent touches (P723), and to plan for one native lane while every other lane's usage is down. P723 runs on `native2` (DeepSeek V4.1 Flash on OpenRouter), the only native lane, then P724 (the message delivery setting), then review 76 of `c9771c4c` to the P724 merge on the same lane.

## Next, as of 2026-11-23 20:20

Both AGY lanes are out of credits until next week's reset, at the owner's word. Pushed `3fc8ca05` (full suite 9300 green, audit clean) with P722. Neon made step 1 of P721 (the tunnel keeps its last working target, `a2b1f846`) before its credits ran out; the orchestrator did steps 2 and 3 by hand: the R74-3 test now fails with its change undone, and the card plan key is the sorted set of focus paths, so 459 layouts across the ten fixtures are skipped (275 before) and none of them is stale; every plan digest held and the six layout digests changed. Every review 75 finding is fixed. Next, when credits return: review 76 of `c9771c4c` to the P721 merge, toward the stop rule (two clean reviews in a row). The stop rule is not met: reviews 72 to 75 each had Highs.

## Next, as of 2026-11-23 19:50

AGY credits refilled. Review 75 (P720) found 3 High, 2 Medium and 1 Low, nearly all in forced idle: Idle hidden below 900 pixels (R75-1), wheel, `/`, open panels and Tab breaking it (R75-2), a dropped bridge locking keys (R75-3), the tunnel jumping on a call end (R75-4), tests that pass undone (R75-5) and extra layouts (R75-6). The Stage part is done by hand (`80bac196`: forced idle only at 900 pixels and wider, it scrolls to the top, ends on a dropped bridge or a narrow resize, and the room ignores picks while it holds). P721 (Argon: tunnel, test, dedupe) and P722 (Neon: Hud panels, Assistant, scroll lock, CSS scoping, tests) run now. The stop rule is not met.

## Next, as of 2026-11-23 02:30

Pushed `c9771c4c` (full suite 9287 green, audit clean). Both AGY lanes ran out of credits (Argon at 23:00, Neon at 01:43 during P718); the orchestrator finished P718 from Neon's partial work (`166bc968`, the six replay layout digests changed, every plan digest held) and did P719 by hand (`c9771c4c`). Every review 74 finding is fixed. Next: review 75 of `7189db1d..c9771c4c` on the first lane with credits, toward the stop rule (two clean reviews in a row).

## Next, as of 2026-11-23 01:45

Pushed `7189db1d` (CI green on both runners). Review 74 (P717) found 2 High, 2 Medium and 2 Low: stale agent focus (R74-1), forced idle broken by room keys, the Help backdrop and reduced motion (R74-2), the tunnel aiming at an old file (R74-3), forced idle below 900 pixels and while disconnected (R74-4), the gyro rings in phase (R74-5) and untested hand commits (R74-6). The Stage parts of R74-2, R74-4 and R74-6 are done by hand (`5d769a4f`); P718 (focus, tunnel, gyro, callout click) runs on Neon, then P719 (camera spin, Hud keys, forced idle CSS and the lens pointer block). The stop rule is not met: review 74 had user-meetable Highs. Argon (`agy-6`) is still out of usage.

## Next, as of 2026-11-22 23:10

Argon (`agy-6`) is out of usage: its review 73 run was stopped after it wrote the report, and the orchestrator committed it (P709). Neon (`agy-5`) takes every brief until Argon is back. Review 73 found 2 High, 2 Medium and 1 Low: R73-1 (callout box still took the pointer) is fixed by hand (`2a221601`); P712 (R73-2, R73-4, folders), P713 (R73-3, one source for open calls, with Stage lines by the orchestrator) and P714 (R73-5) run on Neon in that order, then P711 (dead code). P710 merged a short README with fresh screenshots; the detail moved to `docs/GUIDE.md`. The stop rule is not met yet: review 73 had user-meetable Highs.

## Earlier, as of 2026-11-22 17:45

Unpushed since `a5480146`: P695 to P698 with their merges, the Stage wiring of P698's settings (`65763930`), the lens corner brackets removed (`2583ded8`) and briefs P699 to P701. Run the full suite, the history audit and push, then read CI.

The team since 2026-11-22 17:35 (the owner's word): this session orchestrates (Claude Opus 5.5, Extra). Two AGY coders: `agy-5` "Neon" (Gemini 4 Neon XHigh) and `agy-6` "Argon" (Gemini 4 Argon High), custom lanes with worktrees `.worktrees/agy-5` and `agy-6`. The Neon sub left the bench ladder, and `agy-4` "Hydrogen" and `native2` are off. A lane's worktree must be merged before its next run starts.

### The owner's design issues, 2026-11-22

| Issue | Brief | State |
| --- | --- | --- |
| The top buttons stay bowed after the page scrolls; they should ease straight once it leaves the top | P697 | merged |
| A setting to show folder contents, a second to open a folder an agent touches; with contents off a folder is a closed rectangle that opens with an animation on a click and closes when unfocused | P698 | merged, wired in Stage.jsx; check by eye |
| An agent's shape keeps its own colour; an always-on ring tells its state (red failed, white thinking with loops, yellow running a command, green finished) | P699 | merged, seen in the bench |
| The `ORCHESTRATOR` and `NEON` words beside the hub look like random text (sector name labels) | P700 | merged, pushed |
| A lane shows two boxes over its head (callout and `CONSOLE`) that clip; one box, beside the agent, away from the hub centre | P701 | merged, seen in a replay |
| Small corner brackets at the lens edges | by hand, `2583ded8` | done, pushed |
| Found while switching the fleet: the live room's overview sat far out and Center did not bring it back until a reload. P702 showed the ladder is not the cause; later reloads drift out too | P702b | merged: a path outside the project (an absolute path such as a scratchpad file) no longer becomes a top-level card. Cost: a replay no longer draws a top-level folder its recorded tree lacks; the live room gets one from the bridge's `tree` events |
| Item 6 below: a lower subagent depth hides a ring that holds agents with no confirm | P703 | merged; try the card in the bench after its restart |
| Thinking rings that move: a flip top to side in 0.5 s, a slow 2 s drift, a rise upright, then a gyro, a burst and a settle, per agent out of step | P715 | merged (`9070d58c`), seen moving in a replay |
| Center moves under the agents chip, with an Idle button beside it that forces idle until pressed again | P716 | merged with the Stage wiring (`f757d307`), checked by eye: idle holds through mouse movement and the button ends it |
| Review 72 of P694 to P703: 1 High (R72-1, rings stay yellow after the first tool call), 4 Medium, 2 Low | P704 | merged; fixes P705 (Argon: ring state, crowded callouts, callout clicks), P706 (Neon: folders open and shut), P707 (next: depth confirm). R72-2's double click and DOM contract fixed by hand (`81915cb8`) |
| R72-2's other half: from the overview a callout can sit behind a nearer folder card or the hub | P708 | merged (`bd138b89`): callouts draw on a second CSS3D layer above the cards; seen in a replay |
| Reviews 73 to 75 of the design changes: 2, 2 and 3 Highs, mostly forced idle, open-call focus and the tunnel | P712 to P714, P718, P719, P721, P722 | merged; P719 and most of P718 and P721 finished by hand when AGY credits ran out; forced idle checked by eye at 1280 pixels |
| Toggling `Show folder contents` pops every card at once; each card should open or shut on its own timeline, in a wave from the root outward, and with contents off an agent touch should pulse from the root to the folder, leaving only the folder open (owner corrected from the whole chain staying open) | P723 | merged (`4d9ab51d`), finished by hand: the room's sync after a toggle kept snapping, and a pulse on a card with no rows stuck; seen live: the toggle runs outward level by level, and a touch on `src/ui` opened the root, `src`, then `src/ui`, and only `src/ui` stayed open |
| One setting decides whether a message from the owner or any agent to a working agent interrupts it now or reaches it after its current action, and the native harness follows it | P724 | merged (`417788c8`): each lane message carries the choice made when it was sent, the native agent watches its inbox through every model call and aborts only for a message marked interrupt; orchestrators still take a message after their current turn (owner asked whether they should follow it too) |
| Messages to a working orchestrator follow the same setting (owner: yes, 2026-11-24, plan only, no code yet) | P725 | planned, not started; open point: CLI orchestrators wait for the turn end or stop at the next tool result |
| The native lane cannot show which OpenRouter provider served a call or what was cached; the owner changed providers for DeepSeek V4.1 Flash 1017 and fears lost prompt cache | P730 | merged (`0b83e0f1`): the run record and Inspector show each call's provider and cached share, and a lane can pin a provider the owner names |
| The thinking rings always return to the same angle before each loop; they should orbit slowly so each agent's loop starts from its own changing angle (owner, 2026-11-25) | P731 | merged (`031e6742`) |
| The rings orbit slowly in every state, idle, working and finished included, so they are never upright and still; P731 orbits them only while thinking (owner, 2026-11-26) | P737 | merged (`6b0343f9`) |
| The owner's Antigravity session on MoguMoguOnaraNook started claude and codex lanes from its own lanes file; the room showed neither, kept an idle ORCHESTRATOR on top, and could not seat Antigravity (the owner's report, 2026-11-26) | P738 (lane runs from metas), P739 (every session harness leads, started-by for Antigravity and Hermes), P740 (no idle orchestrator on top, pinned main; takes over P736) | P738, P737, P739 steps 1 to 3, P739b and P734 merged; P740 finished by hand after its run stopped with the bench room; then P741, then P735, one at a time on codex3 |
| Review 76 (P729, Codex, GPT-6.2 Sol) of c9771c4c to 41f12f10: 15 findings, 6 High, mostly the outside-session readers and parsers; P726 graded D+ | P732 (readers), P733 (messages and lane ids), P734 (child agents and seat), one at a time on codex3 after P731 (owner, 2026-11-26: at most two Codex lanes, one at best); R76-4 fixed by hand (`1a8ff0aa`, the lens is inert in forced idle); P735 (R76-5, the deep touch hold) follows; R76-15 moved from P736 into P740 | briefed; the stop rule is not met |
| The owner's word (2026-11-26): the beeps are underwhelming; they want a stereo sound system with folder wooshes and clicks, a sparkle for each star flight, an 8-bit beep for each touch label and a whir from each thinking agent | P741 (one stereo bus, one-shots, held voices that follow the star and the agent, the room calls them; the orchestrator edits Stage.jsx by hand) | P741 merged (`f8562511`); the owner then tuned it: quieter folders and whir, a woosh with glitter for stars (`b1b47b1f`) |
| The owner's word (2026-11-26): the folders should orbit subtly instead of staying in one place, sit far apart whatever they hold, and have a distance slider; they chose both a slow turn of the whole ring and a small drift for each folder | P742 (spacing from count and setting only, ring turn and per-card drift as a drawn offset, every reader of a card place follows it, a Folder spacing slider; the orchestrator edits Stage.jsx by hand) | briefed; runs on codex3 after P735 |
| Review 77 (P743, Codex, GPT-6.2 Sol) of ba016db9 to cba0af8c: the review 76 fixes, discovered lanes and session tops, the hidden idle main and the pin, the stereo and serious sound, the orbiting folders and their spacing, the light traces and the agent labels | P743 (report only) | merged (`685302f7`): 18 findings, three high; the stop rule is not met |
| Review 77 fixes: Main and the seat clock (1, 7), discovered lanes and old logs (2, 5), starter matching (3, 4, 6), Hermes workers and resumed Antigravity children (10, 11), seek and reset effects and creation traces (12, 15, 18), moving cards and the smallest spacing (13, 14), the native last step and failed Codex MCP calls (9, 17) | P747, P748, P749 (after P748), P750 (finding 11 only; 10 is deferred until Hermes records which delegation started a worker), P751 (merged `ee89afaa`), P752 split into P752a and P752b (merged `9c1b3a6c`), P753; findings 16 (`6a6a7379`), 8 and the hidden-tab beeps of 12 (`9f41b514`) by the orchestrator | merged: P747 (`20f78fd2`), P748 (`005e25f1`), P750 (`4f374a37`, finding 11), P751 (`ee89afaa`), P752a (`483d0200`), P752b (`9c1b3a6c`), P753 (`4cd8caa0`); P749 finding 6 done, findings 3 and 4 moved to P749b with the files they need; finding 10 deferred |
| Review 78 (P754, Antigravity, Gemini 4 Neon) of cba0af8c to a14b3b74: the browser and MCP satellites, the review 77 fixes, the hand fixes and the fault tone | P754 (report only) | merged (`b05ab68d`): 14 findings, four high; the stop rule is not met |
| Review 78 fixes: OpenCode starters and hidden-tab voices (2, 6), web beam, satellite reveal and fault gap (3, 8, 13), first frames and seeded sessions (1, 4), the overflow band (5), roster edits and reported models (7), parser and native edge cases (9 to 12, 14) | P755, P756, P757 (after P749b, P756 and P760), P758, P759 (after P757), P760 (after P756) | merged P755 (`c3c1f635`), P756 (`923cf513`), P757 (`783eda4a`, with the orchestrator's Stage hand-off of `sessionIds`; every lane frame now carries its agent descriptor, a few hundred bytes each), P758 (`a6c193cf`), P759 (`b968661e`, with a follow-up: an entry that leaves its model out keeps it), P760 (`2c4ec056`); review 78 fixes done |
| Tests that fail under load: about a dozen files failed beside a running lane and passed alone on 2026-11-27 and 28 | P761 (report only) | merged (`7f1ec119`): worker threads share one temp runs folder, short caps for slow git and spawns, two code notes |
| Flake fixes: a temp folder per worker thread (H3), helpers and the rows (H1, H2, H4), the cached git timeout and the stop settle | P762, P763 (after P762), P764 (after P757 and P763) | merged P762, P763 (`4f6bbdb5`), P764 (`31d5a76d`, with its doc lines by the orchestrator) |
| Review 79 (P765, Codex, GPT-6.2 Sol) of a14b3b74 to b66142a4: the review 78 fixes, P749b, the per-thread temp folders and the hand commits | P765 (report only) | merged (`035edde2`): 16 findings, two high; the stop rule is not met |
| Review 79 fixes: hidden lanes and the descriptor (1, 15), shell folders, refused launches and late starters (2 to 4), one top rule after a restart (5), the overflow band from all descendants (6), satellite blink, MCP eviction and hidden-tab voices (7 to 9), edited harness parsers and omitted models (10, 11), stopped Codex calls, native replies and Hermes tool lists (12 to 14), worker temp teardown (16) | P766, P767 (after P766), P768 (after P767), P769a, P769b (after P766), P770 (after P767 and P771), P771, P772 | merged P766 (`df5c42b9`, with the orchestrator's Stage `keepRoster` hand-off), P767 (findings 2 and 3; 4 moves to P767b, after P768 and P770), P768 (merged), P769a (`8d720e79`), P770 (with a recording test follow-up), P769b (`22df092e`), P771 (`66c4307c`, committed by the orchestrator after the lane stalled at the time limit), P772b (`5ee49745`, the global setup's teardown removes the run's own folders); P772 set aside for P772b (its 6,959 count came from a worktree run, which collects the same tests as main but counts fewer), P767b (`c58eb75a`, with the orchestrator's Antigravity test follow-up); review 80 (P776) reads them |
| Review 80 (P776) of b66142a4 to af8bd1eb, docs audit 7 (P773) and test audit 5 (P774, P774b) | P773, P774, P774b, P776 | P773 merged (`9ff23bc5`, committed by the orchestrator after the lane stalled on its last subagent): 21 contradicted sentences, fixes not yet briefed; P774 merged as a partial (six undos, all caught); P776 stopped at the Codex usage limit but had written review 80, recovered from `.worktrees/codex3` and landed on 2026-12-01 with corrections (`AUDIT-2026-11-REVIEW-80.md`); P774b runs next session |
| The owner's word (2026-11-29): agent titles cover each other on the hub; fade cluttered labels instead, show an agent's labels when the owner focuses or hovers it, and make the hub ring larger | P775 (reverted), P775b | P775 merged and reverted (`2f946e11`): it lifted whole label blocks and sent the farther titles off the lens; P775b merged (`d2435aa4`, built by the orchestrator at the owner's word while every lane was out of quota): labels that would cover each other fade, the focused or pointed agent keeps its labels, and the hub radius is 450; not yet seen with four or more live lanes |
| The open December audit findings: P818 5 and 7 (parser indexes, seek roster) and P817 4, 9 and 13 (endpoint key origin, SSE replay bytes, archive destination); P817 1 waits on the owner | P836 (`codex3`), P837 and P837b (`codex2`) | P837 merged `6715177b`, P837b merged `5a063405`, P836 merged `7e240f29`; review 89 (P838, `9bce8826`): 1 High, 8 Medium, 2 Low; fixes P839 to P842 |
| The owner's word (2026-12-03): Claude Code (Opus 5.5) orchestrates again, since AGY used too much of its usage as orchestrator; AGY as a lane through its own CLI is fine, only proxies or its models outside the Antigravity app or CLI risk the account | handback | done: `ORCHESTRATOR.md`, `ARCHITECTURE.md` and `HOUSE-RULES.md` name the roles; 0.1.428 fixes the version AGY's merges left at 0.1.401 |
| The owner's word (2026-11-30): AGY run as a lane under another orchestrator risks the owner's account, so Antigravity (Gemini 4 Neon High) becomes the orchestrator and Claude Code (Opus 5.5) the coder lane `claude` | handoff | done: `ORCHESTRATOR.md` names the new roles, the fleet and the next steps; the `claude` lane runs `claude-opus-5-5` |
| The owner's word (2026-11-26): serious sounds (done by hand: computer beeps, a cold falling star tone, quieter folders), a lower spacing cap that spreads the inner folders too, a light-trail draw-in for created files and folders, and a browser and MCP servers floating by the internet | P744 (spacing range and inner folders), P745 (the light trace), P746 (browser and MCP satellites, using P745) | merged: P744 (`e031c950`, Terra, with the orchestrator's floor fix), P745 (`f25f907f`, Hydrogen), P746 (`8bbe4cb3`, Hydrogen, with a Hermes boxed-line fix); the owner's harness titles over the agents by hand (`cba0af8c`) |
| The owner's word (2026-11-27): a demo team for the README screenshots, the orchestrator (Claude, this session) on top, Neon (AGY) and Sol (Codex) as sub orchestrators, Hydrogen (AGY), Terra (Codex, `codex2` now on `gpt-6.1-terra`) and native DS Flash as coders, with music for the pulse; names over the shapes and models under them | labels by hand (`ea556cce`); P746a (Codex MCP calls, for native); P744 to Terra, P745 to Hydrogen; then screenshots and the README | P745 merged (`f25f907f`); P746a merged (`0e212292`, finished by hand after native failed on an OpenRouter answer that was not JSON); README and screenshots `f4ea8414`; Terra on P744 and Hydrogen on P746; the subs were removed after the screenshots, since a sub woken by a run end wakes the main orchestrator (about $1.10 a time) |
| The owner's own Antigravity work (an orchestrator such as Carbon Medium with Hydrogen subagents), OpenCode CLI and Hermes sessions show in the room when it is open on that project; the room only watches | P726 (Antigravity), P726b, P727 (Hermes, merged `de1643c2`; a run stays open while a call is open, by hand); OpenCode already shows since S7b | P726 merged (`2877029a`); a live check on the owner's data found every top conversation undecided (an orchestrator that only delegates never names a path), a run that ends while the orchestrator waits on its swarm, and a stat of every transcript each second, so P726b ran next and is merged (`4b560dcd`): a replay of the owner's real Carbon tree was decided on the first tick, linked 4 workers, opened and closed every call and ended on idle; then P728, then P727 |
| An outside orchestrator that leads subagents (the owner's Carbon conversation) takes the top seat on its own (owner: "Yes, seat it"); the owner's family tree choice still wins | P728 | merged (`dd0af533`). Seen by eye on 2026-11-24 in a watch-only room fed a replay of the owner's real Carbon tree: the live page first showed no calls at all (the page ignored the row's `parser`) and a late page named workers `subagent N`, fixed by hand in `541773ba`; then the Antigravity session sat in the top seat with the room's orchestrator beneath, its workers as named children with their own calls, and read and write counts on the files they touched |

Findings per review: 64 had 12, 65 had 10, 66 had 8, 67 had 4, 68 had 3, 69 had 3, 70 had 4. Since review 69 they are mostly edge cases (node flags no runner uses, five-deep rings, a log that keeps growing with no meta).

1. Review 71 (P692, on `agy-4`) found nothing to fix now; R71-1 (seat counts near, not over, each other) is accepted. Next: review 72 on Argon once the design briefs above are merged, toward the stop rule.
2. The stop rule: two reviews in a row with no High and no Medium a real user hits, plus the live room by eye at desktop size. Ask the owner whether edge-case Mediums count.
3. Decide with the owner what Chat opens on the bench, where the orchestrator is the Claude Code session.
5. The orchestrator by-eye checks from `AUDIT-2026-11-LATER-CHECK.md`, at desktop size on 2026-11-22: `/` scrolls to the chat and focuses it, the corner counter reads `Working N / M` with its bar, and Settings and the Event Log read cleanly. Still to see: keys behind the Control drawer, dialog focus in a confirm card, the waiting card, subagent fading in `?replay&fixture=scenario-e` at 8x, and the chat error banner.
6. Found by hand on 2026-11-22: Settings, Subagents, a lower subagent depth takes effect at once with no confirm, even when a sub stands on a ring past the new depth; the ring and its sub vanish from the Agents tree until the depth is raised again. Ask before a lower depth hides a ring that holds agents.
4. Known and accepted: a local process can send any `Origin` header and count as the owner; a foreign Origin from a browser gets 403 and the Host check blocks DNS rebinding.

## Where we are

The fixes and features left over from the November 2026 audits are listed under Later work in `AUDIT-2026-11-SUMMARY.md`.

Version 0.1.401. The room follows its own sources: lane runs, task queues and the owner's Claude Code and OpenCode sessions. Paperclip is gone. The app is a lens over a dock, and the bridge can run an orchestrator and a ladder of sub orchestrators.

What works:

- Live lane runs with `--lanes`: OpenCode and Claude Code, on a brief or on another project (`run-lane --project`), with one run per project and lanes in their own worktrees side by side.
- Task queues with `run-lane --queue` and Dispatch: one commit per task on a `machineroom/queue-<lane>-<stamp>` branch, tests after each task, and a stop at the first failure. The Dispatch project section can give each of several tasks its own idle lane and worktree. A single task with `--worktree` runs as a queue of one, and the record carries the queue branch in `branch` and `queue` (U78).
- A lane stop that is real: `npm run run-lane -- --stop LANE` stops the run, its harness and every process left in its worktree, and a new run refuses a live child or leftover (U75).
- A brief starts only in its own lane worktree under `.worktrees`, and its `Files:` list is checked before anything starts (U77). The runs folder, the room and the doctor follow `MACHINEROOM_RUNS` (U76).
- The owner's own Claude Code and OpenCode sessions with `--sessions`, read only, tool calls and results only.
- The orchestrator chat on `/` or ORCHESTRATOR: Claude Code or OpenCode, confirm cards for Start and Stop, recovery after a restart, Markdown replies, the project folder named, a tab per orchestrator, and its context use with an Autocompact switch that summarises a session at 80 percent.
- Sub orchestrators: `readLadder` and the ladder routes, ring sectors and sub shapes, chat tabs and Attach, and the live ladder from `client.orchestrators()`. Lanes in no sector stay with the main orchestrator. `?replay&fixture=scenario-i` plays two subs and their lanes working.
- The page: the lens with its corner labels, the lower half with the sidebar, the conversation and the right dock (selected agent context, Meters, Reviews and Tasks), the dock below 900 pixels with the agent list, selected agent context, panels and Settings when open, the guide, and a short agent list with one idle row. With a ladder the list groups by sector.
- The room's latest pass: a cyan `CONSOLE` above an agent that runs a command, up to three folder backs behind a card, a click on a card that holds the camera and a park on `Escape`, `0` or a double click, an aberration map centred on the park ring (U67 to U70), a conversation column that keeps its room below 1100 pixels (U86), sector names and the root card clear of each other (U87), and the main orchestrator's name clear of a sub's shape (U88).
- Reviews and merges from the drawer, including lanes that work in worktrees beside another project.
- `npm run worktrees` lists the lane worktrees a project leaves and cleans only the clean merged ones.
- The harness registry: steps H1 to H4 are merged as H5, H6, H7 and H8, so a harness brings a browser descriptor and, when it has sessions, a Node reader. The `acp` harness runs any Agent Client Protocol agent through `scripts/acp-run.mjs`. Hermes stays supported and retired in `lanes.json`; in `lanes.json` AGY lanes own backend paths and UI briefs moved from Codex (`src/ui/**`, `src/styles.css`), while `eligibleLanes` in `server/active-lanes.js` still omits built-in AGY lanes unless the owner creates one.
- The family tree in the Agents tab: Build a team makes 1 to 4 sub orchestrators with 1 to 3 coders each in one step, a row per node with its state and a chat button, and the owner's labels on the chips (U79 to U82, V42). The orchestrators know each other (O18), and when one talks to another the room sends packets between them (O17, V41). Each lane has its line to the orchestrator that leads it (V40).
- A project starts with no lanes on, and the recent projects list holds only real projects (O19, O20). Tests never write the owner's runs folder (T25).
- Claude Code and OpenCode lanes and the orchestrator turns get MCP servers through per-run config files, and ACP (`session/new`) and MachineRoom (`mcp_list_tools` and `mcp_call_tool`) get the enabled servers from `<runs>/mcp.json`, for both lane runs and orchestrator turns (H16). The console's address opens in a new tab (U83).
- The Direct API in Settings, Direct API: one key form behind a confirm card, a row per endpoint with Refresh models, Replace key and Delete, and the Agents tab picks only from those endpoint models (U85, H17).
- Stars and camera brackets (U152 to U157, 2026-11-05 to 2026-11-08): each agent has its own colour, a grey tunnel runs to the card it touches, a star in its colour flies the lines for each touch, lane start, spawn, message and web call, camera brackets in its colour mark the folder and file it touches, and stars, labels and flashes follow the replay speed. The owner settled the four design questions of the star review on 2026-11-07.
- Replays and recordings, and a test suite that is about 40 percent faster than before T1.

What was checked live:

- A real team on 2026-10-29: the main orchestrator and two subs on OpenCode (`opencode-go/glm-5.3-flash`) with one OpenCode coder lane each (`opencode-go/deepseek-v4.1-flash`) on a scratch git project. The main split one task in two, each sub started its lane in its own worktree, the lanes committed, each sub fast forwarded main and reported, and the main confirmed `npm test`. The run found four bugs, fixed on the day: the program of a changed harness, a sub that did not start on an order, a resumed OpenCode session with a dead token, and the run route reading the wrong runs folder. The free OpenCode models ran out of quota during the test.
- An AGY-only team the same day: the main orchestrator, two subs and two owner-made coder lanes all on AGY (`gemini-3.8-flash-high`), the same two tasks. The lanes committed, the subs merged by fast forward and reported, the main confirmed `npm test` (4 pass). It found that a room message never woke an orchestrator on a harness that runs fresh each turn, since it has no session id, so the lane ends were lost until the owner nudged the main; fixed on the day. The AGY main also spent its first 7 minutes reading the bridge's command line, the owner's scripts and MachineRoom's source before it acted, so the guide now keeps an orchestrator to the project.
- A Claude Code-only team the same day: the main, two subs and two owner-made coder lanes all on `claude-haiku-5-5`, the same two tasks. Both landed on the project's main and `npm test` passed 4 of 4 in about 3 minutes, for 0.24 USD at API prices over 13 turns. The main started the coder lanes itself, so their ends woke the main instead of the subs that hold them (the bridge refuses a `startedBy` other than the caller, though the guide says to send one), and 9 of the 13 turns were corrections and acknowledgments; brief O24.
- A Direct API team the same day, on the owner's OpenRouter key through the new Settings section: the main and two subs on `z-ai/glm-5.3-flash`, two coder lanes on `deepseek/deepseek-v4.1-flash-1017`. Both changes landed and `npm test` passed 12 of 12, for 0.018 USD over 10 turns and runs. It found that an orchestrator turn on the Direct API never reached its endpoint (no `--endpoint`, and `MACHINEROOM_RUNS` dropped from the child), and that a sub whose lane the main started never woke; all fixed on the day. Before it, the owner found the key and endpoint setup too hard, which U85 and H17 moved into one Settings section.
- A mixed team the same day: the main on Claude Code (`claude-haiku-5-5`), Team 1 on OpenCode Go (`glm-5.3-flash`) leading a Direct API coder (DeepSeek V4.1 Flash on OpenRouter), Team 2 on AGY (`gemini-3.8-flash-high`) leading an OpenCode Go coder (DeepSeek V4.1 Flash). Each sub got its goal, each lane end woke its own sub, both merged by fast forward and reported, and the main confirmed `npm test` 4 of 4, in about 7 minutes and about 0.12 USD at API prices. Each sub reported twice, a cheap echo, and the Direct API lane recorded no cost, fixed on the day.
- A real queue on ulolTris through the room: `machine-room up --lanes --sessions` from that folder, four tasks in Dispatch, one OpenCode lane, 43 minutes, each task committed after `npm test` passed, main untouched, nothing pushed. The room showed each task live and turned green.
- The LowBeam milestone too. The owner's two projects have now run through the room.
- OpenCode, Claude Code and AGY each ran for real through `run-lane --project` on a scratch git project and showed in the room.
- A task typed in Dispatch ran on OpenCode 2 on a scratch project and made the change there.
- Three OpenCode lanes worked at once with `--lanes`, with their strips and active rows right.
- A real Claude Code run showed its `Explore` subagent in the room.
- A lane using an MCP server on 2026-10-30: a probe lane on OpenCode with `opencode-go/deepseek-v4.1-flash` on a scratch git project under `%TEMP%`, with a tiny stdio MCP server configured in `mcp.json`. The agent called the tool `write_marker`, the marker file existed, and the run log showed the tool call.
- A real ACP agent the same day: a probe lane on the `acp` harness running `opencode acp` with `opencode-go/deepseek-v4.1-flash` on a scratch git project. The harness handled protocol initialization, session creation, and model option configuration; the agent wrote the requested file, and the run log parsed into 3 tool calls with 1 file written.
- A real compaction on 2026-10-30: an OpenCode orchestrator (`opencode-go/deepseek-v4.1-flash`) in a scratch git project under `%TEMP%` with autocompact set to tokens mode at 1000. Turn 1 reported context tokens (10570), triggered an automatic compact turn, printed the room notice, and the next turn opened a fresh session starting from the summary.
- A real OpenCode session the same day: the bridge running with `--sessions` followed `opencode run` on DeepSeek V4.1 Flash in a scratch git project under `%TEMP%`. The `/events?history=1` stream emitted `agent-opencode-session` status frames and tool call logs to completion.

Not checked live yet:

- The room by eye: checked on 2026-10-30 at 1280 by 800, 900 by 700 and 768 by 1024 on the demo ladder replay, with the narrow window lens fixed at once; a live room at those sizes is still to see.
- The owner's Claude Code sessions with `--sessions`. The reader is tested, but left unchecked live to save Claude quota.

## Next

Phones are out of scope: the bridge accepts pages only from localhost, so a phone cannot open a live room.

Open now:

1. The owner's P4: the public release. The licence is MIT (2026-11-04) and `src/engine/sprites.js` was rewritten (U151); the names are still to decide in G2, and the push is G6. The six design changes of `AUDIT-2026-11-SUMMARY.md` were approved on 2026-11-04 and run as U146 to U150.
2. The room by eye in a live room, at 1280 by 800, 900 by 700 and 768 by 1024, including the U86 conversation column and the U87 and U88 placements. The replay was checked on 2026-10-30; the live room has not been. A lane cannot see the screen, so the orchestrator checks it in a browser.
3. The audits, by what each still leaves open:
   - The October audit (`AUDIT-2026-10.md`): N5 and N12 are accepted as the audit says, and N6 is fixed by S42. N16 stays open: an all-zero cost reads as not reported, a design question for the cost board.
   - The version 3 audit (`AUDIT-2026-10-V3.md`): V3 is held by the owner's choice. V16 was fixed at its merge, and Q3a to Q3d fixed the rest.
   - The version 6 audit (`AUDIT-2026-10-V6.md`): W1 to W12 are fixed by Q6a to Q6c, R3 and R4.
   - The version 7 audit (`AUDIT-2026-10-V7.md`): X1 to X13 are fixed by Q12a to Q12h, Q13a, Q13b and S41. The sector gate stays advisory until each sub has its own token.
   - The UI audit (`AUDIT-2026-10-UI.md`): all 20 findings are fixed, the 10 at the time and N1 to N10 by U6 to U12, U14 and U19.
   - The delta audit (`AUDIT-2026-10-DELTA.md`): D1 to D8 are fixed by Q1a to Q1f.
   - Reviews 13 and 15 to 18: every blocking finding is fixed by P102 to P123. Review 16's smaller finding on the merge check is fixed by P124 and P145. Reviews 19 to 23 are closed: their findings are fixed by P125 to P163.
   - The version 9 audit's Y4 and Y7 stay as they are: Y4 is the rule O24 chose and Y7 is H17's design.
4. Daily use (`AUDIT-2026-11-READINESS.md`, P164) and first-use fixes (P166): P167 through P172 merged the readiness items, Quick start rewrite, connect-screen copy and review merge guards; only the three suggested features wait for the owner.

S20, U92 and U93, the project's branches and the git tree above the INTERNET sphere, were checked in a browser on 2026-10-30: the section, Switch, New branch, Show the tree and `0`, at 1280 by 800 only.

## History: the plan from 0.1.37

Written 2026-10-18. The task briefs are in `TASKS.md`, the design is in `CONTROL-PLANE.md`. This was the plan from 0.1.37.

### Where we were

Built and merged: the 3D room with strings, travelling agents and follow modes; the bridge to Paperclip with truncation restore; four recorded scenarios (failing test then fix, edit across three files, rename on three agents, tool error); first-run screens; the control client contract and a mock; the control drawer (dispatch, tasks, approvals, meters) running on the mock; the assistant core (rules, action list, key guard). 306 tests pass.

Not built: nothing writes to the real Paperclip yet (C2), the assistant has no terminal (A2), no review and merge, no worktrees, no subagent recordings, no cost board in the room, no licence, a 20 line README, and the repository has no remote, so the whole project lives on one disk.

### The aim: stop being the messenger

Today you ask Claude, Claude writes a brief, you paste it into OpenCode or AGY, they report, and you paste the report back. The aim is that you type a goal in MachineRoom, a planner splits it, cheap workers do it in their own worktrees, you read the reports and the diffs in the room, and you merge with one click. Claude stays for design work and for long chats about many files at once. Once M3 below is reached, MachineRoom builds MachineRoom this way.

One rule until worktrees are on: no agent works inside `C:\GitHub\MachineRoom` itself. Without isolation an agent edits your checkout directly. Agents keep working in their own worktrees (as OpenCode and AGY do now) or in the sandbox.

### Milestones

| | Name | Exit test |
| --- | --- | --- |
| M1 | Control without copy and paste | From the drawer, create a task for Hermes on DeepSeek V4.1 Flash. Watch it move in the room. Read its comment back in the thread. Nothing else open. |
| M2 | Review and merge in the room | The branch of that task shows its diff and test result in MachineRoom. One click merges it locally. The backup age is visible. Nothing is pushed. |
| M3 | MachineRoom builds MachineRoom | A goal typed in MachineRoom is split by the planner into issues, built by cheap workers in worktrees, reviewed and merged in the room. A candidate build runs next to the stable one. |
| M4 | Public | Licence, clean README, CI, one command install, a compatibility check against Paperclip, and the repository on GitHub. |

The repository goes to GitHub as a private backup before M4 (G6 below). It goes public only at M4.

### Order of work

Each line is one brief in `TASKS.md`. Lines that start together can run at the same time, because they touch different files.

**The owner's target (2026-10-22): the app finished by Saturday 2026-10-24.** First the big-repository briefs, run together: **P12** (shell names from an index, OpenCode, merged as 0.1.172; 11 minutes, no fixes), **P13** (a smaller first file list, OpenCode 2, merged as 0.1.171; 9 minutes, no fixes) and **V10** (the room at 200,000 files in the browser, AGY, merged as 0.1.173; 44 minutes, 5 fixes). Then **P14** (no two folder cards overlap, even at 200,000 files, OpenCode; rejected: the room jumped) and **P14b** (repair only the cards that overlap, OpenCode 2, merged as 0.1.176; 75 minutes, 1 fix). What else lands by then turns on the owner's open items: C0 stage 2, a live run on a big checkout, and G2. On 2026-10-23 three OpenCode lanes and AGY run at once: **P15** (the bridge on a real 200,000 file checkout, OpenCode, merged as 0.1.180; 47 minutes, 1 fix), **P16** (remove the collapse plan and the whole-tree layout, OpenCode 2, merged as 0.1.178; 7 minutes, no fixes), **G3e** (README for big repositories, OpenCode 3, merged as 0.1.179; 8 minutes, 1 fix), and **V11** (frame time at 200,000 files, AGY, merged as 0.1.185; about 127 minutes, no fixes). **G4b** (fresh screenshots) is held for the room, version 3.

**The room, version 3 (the owner's redesign, 2026-10-23).** The folder cards on a sphere, an always-present tree with a depth slider, agents parked on the hub with the orchestrator on top, a yellow strip and corner brackets to the touched file, straight lines that meet in the centre, the camera on the touched card with the rest dimmed, subagents, and a Settings panel with the screen effects. Now: **V12** (the folder sphere layout, OpenCode, merged as 0.1.184; 49 minutes, 2 fixes), **V13** (the plan for an always-present tree, OpenCode 2, merged as 0.1.182; 9 minutes, no fixes) and **S2c** (subagents in the state, OpenCode 3, merged as 0.1.183; 15 minutes, no fixes). After V11: **V16** (wire the sphere, straight lines and the fade in; merged as 0.1.187, OpenCode, 20 minutes, 1 fix), **V14** (parked agents, the orchestrator on top, the strip; merged as 0.1.186, OpenCode 2) and **V17** (Settings and the screen effects, AGY; merged as 0.1.190, 71 minutes, 3 fixes). Then **V15** (the camera on the touched card, the rest dims; merged as 0.1.189, OpenCode, 15 minutes, 1 fix) and **S2d** (subagents beside their parent; merged as 0.1.188, OpenCode 2, 12 minutes, no fixes). Then **G4b** and **G3f**. After the redesign: **V18** (the cost board and the sphere's overview, OpenCode; merged as 0.1.194, 1 fix), **P17** (remove what the redesign left unused, OpenCode 2; merged as 0.1.192, 8 minutes, no fixes) and **G3f** (OpenCode 3; merged as 0.1.193, 1 fix), beside AGY's **G4b**. After V18: **V19** (the cost board as a screen panel, OpenCode; merged as 0.1.196, 2 fixes), **S2e** (a replay with an orchestrator and subagents, OpenCode 2; merged as 0.1.197, no fixes) and **V20** (the depth plane covers the tab and the faint folders, OpenCode 3; merged as 0.1.199, no fixes). Then **S2f** (keep a subagent in view long enough to see, OpenCode; merged as 0.1.200, no fixes). Before Saturday: **S2g** (the orchestrator and subagents through the fake Paperclip, OpenCode; merged as 0.1.204, no fixes), **Q2** (reduced motion across the room, version 3, OpenCode 2; merged as 0.1.207, no fixes) and **Q3** (read what the redesign changed, OpenCode 3; merged as 0.1.210, 16 findings, fixed by **Q3a** to **Q3d** on four OpenCode lanes). Then the owner's sketch: **V21** (the cabinet sphere, OpenCode, merged as 0.1.218) and **V22** (packets on the lines, OpenCode 2, merged as 0.1.217), after Q3a to Q3d. Then the finish line before Saturday, on the five OpenCode lanes at once: **F1** (README against the app, OpenCode 3), **F2** (ARCHITECTURE against the app, OpenCode 4), **F3** (the other user docs, OpenCode 5), **F4** (the room, version 3, end to end against the fake Paperclip, OpenCode) and **F5** (the one-port room against the fake Paperclip, OpenCode 2). On Saturday, the owner's harness test (one main agent and a subagent working at once, from AGY): **S4** (a subagent that works beside its parent, OpenCode 5), with **Q4** (audit what changed since Q3, OpenCode) and **F7** (two gaps F3 found, OpenCode 2); the real AGY run (2026-10-24, run `ffd660e6`) showed a different shape from S4's rule, so **S5** (AGY's real subagents and file tools, OpenCode 5) reads it. Q4's audit (`AUDIT-2026-10-V4.md`, W1 to W6) is fixed by **Q4a** (the open set, the mask and follow focus, OpenCode) and **Q4b** (packets, the strip and keys behind a dialog, OpenCode 2). The owner chose run-lane as the room's live source (`SOURCES.md`): **S6a** (the live lane source, OpenCode 3) first, with **S6e** (a probe of OpenCode over ACP, OpenCode 5), **F8** (the fixture builder masks across chunks, OpenCode 2) and **P18** (the scale probe lays out what the room draws, OpenCode 4) beside it., beside AGY's **G4b** (merged as 0.1.203, 186 minutes; three of its images predate V19 and the straight strip). Then **G4c** (retake those three on the current room, AGY) and **G3g** (the known limits and numbers in `ARCHITECTURE.md`, OpenCode 4). This is more than the Saturday target holds; what lands by then is V12, V13, S2c and, if V11 lands early, V16, V14 and V17.

**Now, four lanes at once** (done so far: A1 to A3, C2, C3a to C3c, A4, D1, P6)

- OpenCode (Argon until 0.1.41, MiMo V2.6 Pro from C2b on, DeepSeek V4.1 Flash 1017 at max from 0.1.58, the owner's choices): **U4** (reject a foreign Host header), then **T1a** (briefs routes and client methods), then **C2b** (hire and update routes). Then **T5** (start a lane from the bridge, merged as 0.1.49) and **W3a** (read the lane branches, merged as 0.1.52). Then **B6** (late join replay, agent roles, unique keys, merged as 0.1.57). Then **U1** (route list and doctor, merged as 0.1.61; the first run on DeepSeek V4.1 Flash at max, 13 minutes, 12 cents) and **U2a** (Paperclip version and route check in the health answer, merged as 0.1.64; 12 minutes, 7 cents). Then **P1a** (the bridge serves the built viewer on one port, merged as 0.1.69; 25 minutes, 10 cents). Then **U2c** (the unreadable counter in the health answer, merged as 0.1.72; 13 minutes, 9 cents). Then **W2b** (backup age and back up now through the bridge, merged as 0.1.73; 5 minutes, 4 cents). Then **W1a** (machine-room doctor, with the backup age check, merged as 0.1.76; 7 minutes, 4 cents). Then **T13b** (lane run totals through the bridge, merged as 0.1.77; 4 minutes, 3 cents). Then **D2** (decide route in the bridge, merged as 0.1.78; 14 minutes, 11 cents; tested only against a fake, it waits for your key and the D1 results before the app uses it). Then **P1b** (pack check, merged as 0.1.80; 5 minutes, 3 cents). Then **U2d** (switch off only the feature whose routes changed, merged as 0.1.81; 7 minutes, 6 cents). Then **W1b** (machine-room up, which attaches and never starts Paperclip, merged as 0.1.84; 10 minutes, 4 cents). Then **W3b** (merge a lane branch with a confirm step, merged as 0.1.88; 20 minutes, 9 cents; W3a, reading the branches, was merged as 0.1.52). Then **U3a** (try a lane's build beside the stable room, merged as 0.1.91; 12 minutes, 6 cents). Then **C6a** (outcome log, merged as 0.1.94; 7 minutes, 6 cents). Then **C6b** (cost per merge from decided runs, `--outcomes`, merged as 0.1.97; 7 minutes, 4 cents). From the October audit (`AUDIT-2026-10.md`, merged as 0.1.102): **U5a** (name the pages the bridge allows, confirm a lane run, merged as 0.1.104; 12 minutes, 7 cents). **C6e** (records for AGY's hand-run tasks, merged as 0.1.106; 7 minutes, 5 cents). **C4b** (route suggestion through the bridge, merged as 0.1.108; 9 minutes, 6 cents). **U5c** (mask keys in the frames, merged as 0.1.110; 12 minutes, 6 cents). **C5b** (ask the planner through Paperclip, merged as 0.1.113; 10 minutes, 8 cents). **C6d** (policy proposal as a patch, merged as 0.1.115; 8 minutes, 4 cents). **U5d** (three small fixes the audit left open, merged as 0.1.116; 8 minutes, 4 cents). **U5e** (review worktrees of the tests under the test temp folder, merged as 0.1.119). From the UI audit (merged as 0.1.121): **U6** (the review diff names its head, merged as 0.1.123; 6 minutes, 2 cents). **U8** (the control client opens its change stream again, merged as 0.1.124). Then, moved from AGY and run one after another: **U7**, **U9**, **U6a** and **U10a** (merged as 0.1.129 to 0.1.132; 20 minutes and 14 cents for all four). **C5d** (add a plan's briefs to TASKS.md, merged as 0.1.136; 11 minutes, 9 cents), then **C4e** (the mock's sample briefs name their files, merged as 0.1.137; 5 minutes, 2 cents). **V8** (strands keep up with longer strings, merged as 0.1.140; 8 minutes, 2 cents), then **A5c** (make room for the cost board, merged as 0.1.142; 26 minutes, 9 cents). Then **U12** (the card plan key without a walk over every file, merged as 0.1.146; 15 minutes, 5 cents). Then **U13** (the bridge reads the file tree without blocking, merged as 0.1.149; 31 minutes, 12 cents). Then **U15** (a quoted `>` is not a write, and the longer path wins) and **U16** (the control client gives up on a request that never answers), in one run, merged as 0.1.154 (31 minutes, 1 fix). Then **G3d** (the README for the room as it is now, merged as 0.1.156; 23 minutes, no fixes). Then **U19** (the proxy route masks keys too, merged as 0.1.160; 12 minutes, no fixes). Then **Q1b** (the planner's briefs are written as the owner read them, merged as 0.1.162; 13 minutes, 2 fixes). Then **U20** (confirm cards for budgets, approvals and the agent builder, the owner's choice, merged as 0.1.168; 7 minutes, no fixes).
- AGY (Argon for C3e and T1b, Flash for small things): **C3e** (HUD polish, checked by eye), then **T1b** (briefs menu in the dispatch panel), then **C3d** (agent builder form, against the mock), then **T7** (run a brief from the dispatch panel, after T5 is merged). Then **V5b** (terminal buttons in the HUD, merged as 0.1.67), then **U2b** (health chip in the HUD, merged as 0.1.83). Then **W2c** (backup age and Back up now, merged as 0.1.98). Then **V7a** (panels in the owner's concept style, on Gemini 4 Argon High, merged as 0.1.101). AGY runs on Gemini 3.8 Flash High from here, as Argon is used up. Then **W3c** (review and merge panel, merged as 0.1.109; 12 minutes). Then **V7b** (concept details in the room, merged as 0.1.120; 21 minutes). Then **M1a** (models offered per agent in the dispatch form, merged as 0.1.127; 29 minutes). Then, from the October audit: **C4c** (merged as 0.1.134; 20 minutes) and **S2b** (held after S1a); C5c, U7, U9, U6a and U10a moved to OpenCode. Then **A5b** (cost board in the room, merged as 0.1.138; 29 minutes). Then **C5e** (from the Plan tab to Dispatch, merged as 0.1.143). Then **W6b** (the room names the task each agent runs, merged as 0.1.151; 42 minutes). Then **V9** (reduced motion across the room, merged as 0.1.158; 3 fixes). Then **Q1e** (the cost board and the task line keep the newest answer, merged as 0.1.166; 15 minutes, 1 fix).
- Hermes (DeepSeek V4.1 Flash 1017, own worktree): **G5** (CI file), **P5** (recover cut tool lines), then **G3** (README draft). From the UI audit: **U10** (show hidden direction and control characters, merged as 0.1.122; 4 minutes, 2 cents). **P11** (name an OpenCode subagent call by its task, merged as 0.1.125; 5 minutes, 2 cents). **S2a** and **S3a** are held after **S1a**. **T18** (prompts name `refs/heads/main`, merged as 0.1.135; 11 minutes, 2 cents). Then **U11** (two small fixes the UI audit left open, merged as 0.1.145; 11 minutes, 5 cents). Then **T19** (the fixture builder starts git by its path and lists with `-z`, merged as 0.1.147; 9 minutes, 6 cents). Then **T20** (the review checker's temp test looks only at its own folder, merged as 0.1.148; 11 minutes, 5 cents). Hermes is retired from 2026-10-22 (the owner moved to subscriptions); a second OpenCode lane, `opencode2`, takes its kind of work, starting with **C4f** (Hermes leaves the routing policy, merged as 0.1.153; 11 minutes), then **U17** (a retired lane does not start, and runs go to a free OpenCode lane, merged as 0.1.155; 15 minutes, 1 fix), then **U18** (one runner replaces a stale lock, and nothing starts by its bare name, merged as 0.1.159; 20 minutes, no fixes). Then **Q1a** (the fixture builder refuses every key the audit knows, merged as 0.1.161; 8 minutes, 1 fix). Then **Q1d** (tree events only on request, and the scale probe's folder) and **G8** (CI actions on Node 24), in one run, merged as 0.1.164 (18 minutes, no fixes). Then **Q1f** (one plan accept at a time, and a planner's tests stay in `tests/`, merged as 0.1.169; 16 minutes, no fixes).
- Orchestrator: Claude until 0.1.90, then Hermes (see `ORCHESTRATOR.md`). **M1** passed as 0.1.97. **C0 stage 2**, **D1** and **G6** wait on the owner; **S1** was recorded for Hermes and OpenCode on their CLIs as **S1a**. **G1** goes to Hermes as **G1a**, **U3** to OpenCode as **U3a**, and the engine to AGY (**V7b**, then **A5**).

**Getting off the terminals.** The aim is that nobody opens three harness windows and pastes prompts. T1a and T1b are the first step: the bridge builds the full prompt for any brief from `HOUSE-RULES.md`, `lanes.json` and `TASKS.md`, and the dispatch panel shows it with a Copy button. That removes Claude from writing prompts. The next steps remove the pasting: M1 sends a task to Hermes through Paperclip and reads the report back in the thread, C0 stage 2 gives each agent its own worktree through Paperclip so a task can run without a harness window, and W3 shows the diff and merges it. agy still needs a launcher that reads its issue through the API, so it is last.

**Then M1 check.** The real client is wired in Stage. Run the exit test with Hermes on DeepSeek V4.1 Flash, fix what breaks.

**The room, version 2 (the owner's redesign, 2026-10-19).** **V1** (folder view plan, Hermes, after T9), then **V2** to **V5** (Claude: the void, folders as folders, agents and the hub ring, terminals on demand, merged as 0.1.55) and the V5 buttons (**V5b**, AGY, merged as 0.1.67). Then **V6** (folders close after the work ends, Hermes, merged as 0.1.59). The owner chose Paperclip's Orchestrator agent as the orchestrator, and V2 records the portfolio look.

**Next, for M2**

- **C0 stage 2** (worktrees, needs your yes), **W3** (review and merge, OpenCode for the bridge and AGY for the panel), **W2** (backups), **W1** (supervisor and doctor), **T1** (load a brief into the dispatch form).

**Next, for M3**

- **D2** (decide route in the bridge, OpenCode), **D3** to **D5** (assistant fallback, routing policy and queue proposals through the decision model), **C4** (routing policy), **C5** (planner and orchestrator agents), **C6** (outcome log), **S2 and S3** (subagents in the room, after S1), **U3** (candidate build beside the stable one), the protected files list in `CONTROL-PLANE.md`.

**Next, for M4**

- **P1** (npx install), **P3** (scale), **P4** and **G2** (your decisions), **G4** (fresh screenshots), **G5** (CI), **G6** (publish).

### The decision model

A decision model returns typed answers (a choice, a yes probability, a score) instead of text. It is cheap and fast enough to sit between our rules and the big models: it can tell the orchestrator which tier a task needs, whether subagents are worth it, how risky a wrong result would be, and whether a typed request should become a queued routine. The thresholds and the floors stay in our code, and it is off by default. Which one to use is decided by measuring on our own cases (D1), not by the published rankings, which disagree. The provisional choice is `typesafe/jev-1.14`, with Perplexity Decider and Strands Decider as challenger and offline option. Full design in `CONTROL-PLANE.md`.

### Hermes on DeepSeek V4.1 Flash (H1, you)

You are setting Hermes to DeepSeek V4.1 Flash. Pick the model id from what Hermes itself lists, because the id differs between OpenRouter and the DeepSeek API, and a wrong id fails the run. Paperclip reports no usage for Hermes, so the cost board will say "not reported" for it. Watch the provider's own dashboard for its spend. Known limits of its output, for the parsers: a read shows only a file name, a bundle of commands shows only the first command and one exit code (a failure inside the bundle reads as ok), and long lines are wrapped at about 79 columns.

Use Hermes for cheap work with clear files: docs, small refactors, README text. The first goal worth giving it once worktrees are on is "draft the README from the docs", because a doc change is easy to review and the README is on the list anyway.

### Staying current while Paperclip moves on its own

Paperclip will change its API and its event stream without asking us. The rules that keep MachineRoom working:

1. **Unmodified and pinned.** We run an unmodified Paperclip at a recorded version. `PAPERCLIP-API.md` says which version it was checked against (2026.1012.0 today). We never edit its files.
2. **One door.** Only the bridge (`server/`) and `src/control/` talk to Paperclip. Everything else uses the client contract and the activity schema. When a route changes, one file changes.
3. **A list of the routes we use.** U1 adds `server/surface.js`: every Paperclip route we call, with the fields we read. `machine-room doctor` fetches `/api/openapi.json` from the running instance and compares it with that list. It reports only routes we use.
4. **The recordings are the tests for the event stream.** The four scenarios replay through the parsers on every `npm test`. After a Paperclip or harness upgrade, record the scenarios again with `frames-from-runs` and compare the activities. A harness CLI can change its output as well, so each parser is under the same check.
5. **Say so when it breaks.** U2 counts frames the parsers could not read and exposes the count, the Paperclip version and the route check at `/api/health`. The HUD shows a chip, for example "Paperclip changed: dispatch is off". Only the failing feature switches off. The room keeps drawing as long as frames parse, and unknown frame types are skipped already.
6. **Upgrade in this order.** Back up the database (W2). Install the new Paperclip into a separate folder on another port. Run `doctor` and the recorded scenarios against it with the free model. Switch only if both pass. Keep the old install for rollback.

### Building on itself safely

- Agents change MachineRoom only on a branch in a worktree. `main` moves only when you merge in the review panel (W3). Nothing is ever pushed by an agent.
- The merge button appears only when the worktree's `npm test` and `npm run build` have passed. The bridge runs them and stores the result on the issue.
- Some files need a second look. A diff that touches them is marked in the review panel: the bridge's host and origin checks, the assistant's key guard and confirmed action set (`src/assistant/intent.js`, `actions.js`), anything that reads or writes keys, anything that starts a process. The list lives in `CONTROL-PLANE.md`.
- The stable copy keeps running while a candidate runs. U3 starts the candidate from a worktree on another port (stable on 5174, candidate on 5175). Promote means merge, rebuild and restart through the supervisor (W1). A bad candidate costs nothing.
- Releases are tags on `main`. After G6 the app shows a "new version" chip from the GitHub tags and never updates itself without a click.

### Publishing to GitHub

You said: publish it with a clean README. Pushing leaves your machine, so nothing here happens without your yes, and Claude never pushes.

- **G1 (Claude).** Audit the full history for keys, e-mail addresses, your Windows profile name and local paths. Report what to scrub before anything goes out.
- **G2 (you).** The licence is MIT, chosen on 2026-11-04 (`LICENSE`). `src/engine/sprites.js`, copied from your graded portfolio, is rewritten for the room (U151). Still to decide: the repository and package name, and whether to name Paperclip and the show at all (recommended: name Paperclip as the thing it controls, state that MachineRoom is not affiliated, and do not use the show's name, logo or imagery).
- **G3 (Claude, Hermes drafts).** The README. Plain words, no em dashes, no emoji. Sections: what it is in two lines; a screenshot and a short loop; what you need (Node, Paperclip at the pinned version, at least one harness); three command quick start; demo mode that needs no Paperclip; how it works in five lines; supported harnesses and what each shows, with the known limits; what it does not do; the safety note (loopback only, keys never go through the assistant); where the plan lives; how agents contribute (`docs/agents/`); licence and credits.
- **G4 (AGY).** Fresh screenshots after the drawer and assistant exist: overview, close-up, control drawer, assistant, cost board.
- **G5 (OpenCode).** GitHub Actions: Node 24, `npm ci`, `npm test`, `npm run build`. Keep `package-lock.json` in sync.
- **G6 (you, with Claude's commands).** Create the repository as private first, push `main` and tags only (not the `feat/*` branches), check that the README renders and CI is green, then switch it to public. Claude gives the exact commands and runs nothing that pushes.

### Open questions for you

1. Worktrees (`enableIsolatedWorkspaces`): say yes when C2 is merged, and Claude will list the exact setting changes first.
2. Private GitHub repository now, as a backup? Recommended.
3. The names in G2.
4. D1 needs your OpenRouter key in the environment of the shell that runs it, so it can try the decision models on our probe set. It costs cents. Say yes and run it yourself, or tell Claude to run it.
