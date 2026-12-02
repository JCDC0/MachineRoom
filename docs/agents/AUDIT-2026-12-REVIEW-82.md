# Review 82: Batch 3 (P784, P785, P786) and the orchestrator's merge fixes

Range `d711cb20..ccd7b5a5` on main, first parent: the P786 merge `9c8e951c`, the P784 merge `9c2d1287` (the orchestrator replaced the fixed ten minute timer with `delegationExpiryDelay`) and the P785 merge `4d2091af` (the orchestrator added `seenTargets`). Read by Claude Code (Opus 5.5). Probes ran `laneCommandsFromShell` and `shownLabels` in Node; three test files passed (173 tests).

## Findings

1. **Low, a user can meet it. A newline after a good `cd` now drops the launch.** `server/lanes-source.js:380`: after a directory change, every separator but `&&` and `;` nulls `directory`, and a newline is one of them. Probe: `cd dir\nnpm run run-lane -- codex P7` gives `[]`; before P785 it gave the launch in `dir`. PowerShell and bash run line 2 like after `;`. The P785 branch rewrote two tests to fit: `tests/lanes-source.test.js:1540` now expects `[]` for `cd dir\r\n...`, and `:1521` swapped its `\n` for `&&`. Fix: treat a newline like `;`, `if (afterChange && (part === ';' || /^[\r\n]/.test(part))) prior = before`, then restore the `\r\n` expectation as `[launch, { ...launch, project: cwd }]` and the `\n` in the worktree test. A failed `cd` then gives two candidates and `commandMatchesRun` picks, as for `;`.

2. **Low, a user can meet it. The cross-tier check ignores the five percent hold, so a title blinks.** `src/engine/labelFade.js:21` (`under`) ranks by raw distance, while `shownLabels` ranks by `rank()` with `LABEL_KEEP`. Probe: title `b` sits on `a`'s kept lower pair, both titles shown last frame, distances alternate 501/500 and 500/501: `b`'s title goes shown, hidden, shown, hidden, one frame each. A slow orbit that brings two agents to the same depth makes the title flicker. Fix: pass `rank` into `under` and use `ahead = wanted.has(other.key) || rank(other) < rank(agent)`. With both shown, `b` keeps its title until `a` is 5 percent nearer.

3. **Low, edge case only. The second candidate of a `cd X;` launch can credit the wrong run.** `server/lanes-source.js:403-411` pushes one launch per base, and `claimLaneCommand` (`:676-690`) queues each in its own slot. When the run starts in one slot, the other candidate stays in `laneCommands` for `LANE_START_WINDOW_MS` (60 s). Case: AGY in MachineRoom runs `cd C:\GitHub\Lowbeam; npm run run-lane -- codex --queue q.txt`; the run starts in Lowbeam; within a minute the owner starts a `codex` queue run in MachineRoom by hand, and `takeLaneStarter` credits it to AGY's session (empty briefs match any queue run). Fix: give each launch from one shell call the same `call` key in the session readers (`server/agy-sessions.js:522`, `server/hermes-sessions.js:447`), and when one claims a run, drop the queued commands with that key.

4. **Low, unverified. `document` may never get `pointerleave`.** `src/engine/room.js:512`: `pointerleave` does not bubble and is fired at elements; whether a listener on `document` itself hears the pointer leave the viewport differs by browser. I could not check in a browser. If it does not fire, `blur` still covers a switch of window, but moving the pointer to a second screen with focus kept leaves the old `pointedKey` favoured. The test in `tests/room.test.js:586` calls the listener by hand, so it cannot tell. Fix if a by-eye check fails: listen on `document.documentElement`, or on `window` `pointerout` when `event.relatedTarget` is null.

## Checked and clean

- Family notices: `refreshDelegationTop` (`server/index.js:1852-1866`) notifies only when the top changes, so repeats are silent. The orchestrator's `delegationExpiryDelay` returns null while a child of the top runs or waits and otherwise fires one millisecond after `delegatingSessionTop` stops counting the newest end; when it fires and another session is still fresh, the next call picks it and arms its own timer. One timer at a time, cleared per frame and on close.
- `DELEGATION_FRAMES` keeps every frame type the four session readers send (queued, status, log), so no delegation activity is lost.
- `trimHistory` now marks `seen` after a carry; `agentId` must match.
- `saveSessionId` re-reads the sidecar and keeps `startedBy`; `saveStarter` (`server/lanes-source.js:705-717`) already re-read and merged before P785. A write between one side's read and rename can still drop a key: milliseconds, edge case only.
- `prior` cannot credit a launch alone: `if (!directory) continue` (`:394`) skips it, so `cd X; a | b; launch` and `cd X; a || launch` give nothing. `seenTargets` stops the duplicate from `cd .;`.
- `under` never hides a wanted agent's title.

## Brief items that did not match the code

- P784 item 2 asked to prune a run's parser on `run.end`. The pipeline already does it (`src/model/pipeline.js:144-149`), so no prune was added. `DELEGATION_FRAMES` saves little: log chunks, the bulk of the cost, still pass. The test "keeps tracking delegation after a run ends" therefore guards nothing of item 2, and it passes with the filter removed.
- P785 item 1 named `saveStarter` as needing a re-read; it already had one.

## Tests that pass with the change undone

- `tests/bridge-stream.test.js` "keeps tracking delegation after a run ends": passes without `DELEGATION_FRAMES` (see above). It still fails without `refreshDelegationTop`.
- `tests/room.test.js:586`: fails without the listeners, but it cannot show that a browser fires `pointerleave` on `document` (finding 4).
- `tests/hub.test.js` locks a constant, as briefed.
- The others fail with their fix undone by reading: the family notice test (no notice), the `trimHistory` test (item 4's descriptor is skipped), the run-lane sidecar test (the harness writes `startedBy` before the session line), the label test (`far` shows without `below`) and the `cd .;` test (two equal launches).

## Grades

- P784: B+. Notices are right and quiet; the merge fix made the timer exact. Item 2 is a no-op.
- P785: B-. The `;` candidates and the sidecar re-read are right, but the newline rule lost good credit and two tests were bent to match (finding 1).
- P786: A-. Cross-tier check, listeners and their removal are right; the hold gap is finding 2.
- Orchestrator merge fixes: A. `delegationExpiryDelay` and `seenTargets` both fix real flaws in the lane branches.

## Proposed briefs

**P788. Review 82 shell launch fixes (`claude2`, Sonnet 5.5).** Fix findings 1 and 3. 1. In `laneCommandsFromShell`, treat a newline after a directory change like `;` (set `prior = before`, keep `directory`). Restore `tests/lanes-source.test.js:1521` to use `\n` and expect the launch, and make `cd dir\r\n...` expect `[launch, { ...launch, project: cwd }]`. 2. Tag every launch from one shell call with one `call` key in `server/agy-sessions.js` and `server/hermes-sessions.js`, carry it on the queued command, and when `claimLaneCommand` or `takeLaneStarter` credits a run, drop the other queued commands with that key. Test: a two-candidate launch credits the matching run, and a later run in the other slot within 60 s gets no starter. Each test fails with its fix undone. Files: server/lanes-source.js, server/agy-sessions.js, server/hermes-sessions.js, tests/lanes-source.test.js.

**P789. Review 82 label hold across tiers (`claude3`, Sonnet 5.5).** Fix finding 2. Pass the `rank` of `shownLabels` into `under` in `src/engine/labelFade.js` and treat `other` as ahead when it is wanted or `rank(other) < rank(agent)`. Test in `tests/label-fade.test.js`: with both titles shown last frame, distances 501/500 then 500/501 keep `b`'s title; it fails with raw distance. Files: src/engine/labelFade.js, tests/label-fade.test.js.

Finding 4 needs a by-eye check at 1280 by 800 first: point at an agent in a crowded hub, move the pointer off the browser to a second screen, and see if its callout folds. Brief it only if it does not.

## The orchestrator's corrections

- Findings 1, 2, 3 and 4 are confirmed and briefed as P788 (`claude2`, findings 1 and 3) and P789 (`claude3`, findings 2 and 4).
- For finding 3, tag `call` per shell invocation plus `(lane, briefs)` so multi-launch shell commands do not cancel unrelated launches, and track `claimedCalls` in `server/lanes-source.js` so candidate ordering cannot queue a second sibling after an immediate claim.
- For finding 4, replace `document` `pointerleave` with `window` `pointerout` guarded by `!event?.relatedTarget` alongside `window` `blur`, which fires reliably across browsers on viewport exit without collapsing on internal moves.
