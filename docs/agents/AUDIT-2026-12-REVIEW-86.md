# Review 86 of P812 and P813

P814, Claude Code (Opus 5.5), 2026-12-02. Reviewed `07630a87..b51a0bea`: `src/model/pipeline.js`, `tests/live.test.js`, `tests/room.test.js` and `tests/cards-virtual.test.js`.

Severity counts are 0 High, 0 Medium and 1 Low.

| Merge | Grade | Result |
| --- | --- | --- |
| P812 | A- | Review 85 Findings 1 to 3 are fixed. A fresh stdout log keeps its own run from expiring, an expired open run resumes on stdout, a real end still drops late logs, expiry flushes the parser and ends a start-only run, and `ended` and `expiredOpenRuns` both stay at 1,000. `reset()` clears the new set. One Low below. |
| P813 | A | Review 85 Finding 4 is fixed. The controlled clock moves 101 ms before each pointer move, and the new row sits just below the list. |

## Findings

1. **Low. A resumed run keeps the error from its expiry. Edge-only.** `src/model/pipeline.js:190` reopens an expired run on stdout but emits no `run.start`, so `src/model/state.js:389-410` keeps the expiry `run.end` result. A tool call sets the agent back to `working` (`state.js:346`), but `agent.error` stays `Run expired after inactivity.` until the real end. If the first returning log holds only text, the agent stays in `error`. Reproduced with a start, a frame past `4 * RUN_IDLE_MS` and a returning log: text only gives `error`, a tool call gives `working` with the old error. Smallest fix: when `expiredOpenRuns.delete(runId)` succeeds, emit `run.start` for the run (or clear `agent.error` on `tool.start`), and add that case to the resume test in `tests/live.test.js`.

## Checks

- No leaks: `openRuns` entries leave with `lastRunTime` on expiry or a real end, `expiredOpenRuns` is capped and cleared on reset, and a resumed run is put back in `lastRunTime` by its log.
- A log with a seen `seq` or an `ended` run does not shield its run from the sweep, and the log branch still drops it.
- Each new test fails with its fix undone. With `pipeline.js` from `07630a87`, all five new `live.test.js` cases fail. Removing `.mr-card` or `.lens-failures` from `src/engine/room.js:489` fails the room test each time. Removing the bottom bound from `src/engine/cards.js:1166` or `:1253` fails the new `cards-virtual.test.js` case each time. Every source file was restored after each run.

## Test evidence

`npx vitest run tests/live.test.js tests/room.test.js tests/cards-virtual.test.js` passed 73 tests. The same files held 67 at `07630a87` (73 less the five new live cases and the one new card case; not run there). `npm run build` passed.

## Proposed briefs

- **Clear the expiry result when a run resumes.** In `src/model/pipeline.js`, emit `run.start` for a run reopened from `expiredOpenRuns`. In `tests/live.test.js`, extend the resume test to check that a text-only returning log puts the agent back to working with no error. Files: src/model/pipeline.js, tests/live.test.js.

## The orchestrator's corrections

Accepted Finding 1 (Low, edge-only: clearing the expiry error via `run.start` when a run reopens from `expiredOpenRuns`) and queued it as a small polish item for the post-push wave.
