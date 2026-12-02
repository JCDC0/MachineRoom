# Review 83: Batch 4 (P788, P789) and the December audit merges

Range `ccd7b5a5..eea70c1e` on main, first parent: the P789 merge `5a68215e`, the P788 merge `10347a48`, the four audit reports (P790 to P793) and two doc commits. The audit merges add reports only, so this review reads the code of P788 and P789. Read by Claude Code (Opus 5.5). Each new test was run with its fix undone, one site at a time; a `shownLabels` probe ran in Node.

## Findings

1. **Low, a user can meet it. With both titles shown, the cross-tier hold cancels out, so a title hides on a one unit crossing.** `src/engine/labelFade.js:21`: `under` ranks the lower pair with `rank(other)`, and `rank` reads `before`, the titles shown last frame. When `a`'s title and `b`'s title were both shown (the usual case: they do not touch), both sides get `LABEL_KEEP` and the order is raw distance again. Probe, `b`'s title on `a`'s kept lower pair, both shown: distances `a/b` 501/500 shows `b`, then 500/501 hides it. It does not flicker any more (once hidden, `b` needs to be 5 percent nearer to come back, 600/500 in the probe), so P789 fixed the blink, but the hold the brief asked for is missing: a slow orbit that moves `a` one unit nearer takes `b`'s title away. Brief P789 item 3a asked for exactly this case ("with both titles shown last frame"); the test at `tests/label-fade.test.js:46` passes `shown: new Set(['b'])` only, so it never covers it. Fix: give the lower pair no hold, since it is already kept this frame: `const ahead = wanted.has(other.key) || other.distance < rank(agent) || (other.distance === rank(agent) && other.key < agent.key)`. Then a shown `b` holds until `a` is 5 percent nearer, a hidden `b` comes back when it is nearer than `a`, and the current test still passes.

2. **Low, edge case only. A run that already names its starter does not claim the call, so the sibling candidate stays.** `server/lanes-source.js:676` claims only when `best` is set, and `best` needs `!run.startedBy` (`:671`); `:702` claims only when `!match.startedBy`. A launch with `--started-by agy:ID` (parsed by `scripts/run-lane.mjs` `startedByOption`) gives the run its starter from the sidecar, so neither path calls `claimCall`, and the `cd X;` sibling stays in `laneCommands` for 60 s. Case: AGY runs `cd C:\GitHub\Lowbeam; npm run run-lane -- codex --queue q.txt --started-by agy:ID` from MachineRoom; within a minute the owner starts a `codex` queue run in MachineRoom by hand, and `takeLaneStarter` credits it to AGY. Same as review 82 finding 3, now narrowed to runs with their own starter. Fix: claim on slot match whatever the starter: in `takeLaneStarter`, claim `command.call` for every command it drops that `commandMatchesRun` (not only `best`); in `rememberLaneCommand`, call `claimCall(command.call, at)` when `commandMatchesRun(command, match)` even if `match.startedBy` is set.

3. **Low, edge case only. A Hermes call id that repeats drops a real launch.** `server/hermes-sessions.js:450` keys on `call.id`, which some OpenAI-compatible local servers set to `call_0` on every turn. Two turns that each run `npm run run-lane -- codex P7` within 60 s give the same key, and the second launch is refused at `server/lanes-source.js:684` after the first claimed it. Needs the same lane and briefs twice inside a minute. Fix: put `row.id` in the key, `hermes:${info.id}:${row.id}:${id}:...`.

## Checked and clean

- `pointerout` on `window` hears the event bubble from the last element under the pointer; `relatedTarget` is null only when the pointer leaves the document, so moving between the canvas, a callout and the panels keeps `pointedKey`. `blur` and `pointerout` are both removed in `dispose()` (`src/engine/room.js:1952-1953`), with the same function objects.- The newline rule (`server/lanes-source.js:379`) treats `\n` and `\r\n` like `;`. `cd X || exit` still gives nothing (`||` after a change nulls `directory`), as before.
- `claimedCalls` is pruned with `laneCommands` in `expireLaneCommands` by the same 60 s window, so it cannot grow without bound. Two candidates of one shell call share one key (lane and briefs are the same; the project is not in the key), so the claim drops exactly the sibling. Two launches with different lanes or briefs in one call keep separate keys.
- The AGY key (`server/agy-sessions.js:525`) uses the conversation, step and call index, so a re-read of the same step gives the same key and cannot credit twice inside the window.

## Undo proofs

All run with the single test file, one fix undone at a time, then restored:

- P788 newline rule undone: "follows successive literal directory changes" and "credits a directory change only when..." fail.
- P788 `claimedCalls.has` early return undone: the "claimed by a live run" case fails.
- P788 `claimCall` in `takeLaneStarter` undone: the "queued before any run" case fails.
- P788 `claimCall` in `rememberLaneCommand` undone: the "claimed by a live run" case fails.
- P789 `rank` in `under` undone (raw distance): "holds a shown title against a lower pair that is barely nearer" fails.
- P789 `relatedTarget` guard undone: "collapses an expanded callout..." fails (the non-null `relatedTarget` step).
- The tests cannot show that a real browser fires `pointerout` with a null `relatedTarget` on leaving the window; that is the spec, not checked by eye here.

## Brief items that did not match the code

- P789 item 3a asked for the both-shown case; the test uses only `b` shown, because the code fails the both-shown case (finding 1).

## Grades

- P788: A-. Newline rule and call claims are right and every new test fails with its fix undone; finding 2 leaves one path unclaimed.
- P789: B+. The blink is gone and the listener swap is right, but the hold is missing in the common both-shown case and the test was bent around it.
- P790 to P793 merges: reports only, no code to grade.

## Proposed briefs

**P800. Review 83 label hold and starter claims (`claude2`, Sonnet 5.5).** Fix findings 1 and 2. 1. In `src/engine/labelFade.js` (`under`), compare the lower pair by `other.distance` against `rank(agent)` (wanted still wins). Test in `tests/label-fade.test.js`: both titles shown last frame, distances 501/500 then 500/501 keep `b`'s title, and 470/500 hides it; it fails with the current `rank(other)`. 2. In `server/lanes-source.js`, claim a command's `call` whenever it matches a run in its slot, even when the run already has `startedBy` (both `takeLaneStarter` and `rememberLaneCommand`). Test in `tests/lanes-source.test.js`: a two folder launch whose run has `startedBy` in its sidecar leaves the sibling folder's next run with no starter. Each test fails with its fix undone. Files: src/engine/labelFade.js, server/lanes-source.js, tests/label-fade.test.js, tests/lanes-source.test.js.

Finding 3 can wait: add `row.id` to the Hermes key the next time `server/hermes-sessions.js` is open.

## The orchestrator's corrections

- Finding 1 (`src/engine/labelFade.js` both-shown cross-tier hold) is confirmed and folded into `P800` on `claude` alongside `Stage.jsx` and `App.jsx` fixes.
- Findings 2 (`server/lanes-source.js` pre-started-by call claim) and 3 (`server/hermes-sessions.js` `row.id` in call key) are confirmed and queued for the next wave after `P795` lands.
