# Review 114: browser and cleanup merges

Reviewed P940, P943, P942 and P948 against the current tree at `b8852e65`. The scenario is one live room receiving a reset and retained history. Reviews 112 and 113 and the known limits were excluded from findings.

| High | Medium | Low |
| ---: | ---: | ---: |
| 0 | 1 | 0 |

## Medium

1. **The player keeps the old clock when the pipeline resets.** `src/Stage.jsx:490`, `src/live/livePlayer.js:130`, `src/model/state.js:282`, `src/model/state.js:165`. P943 resets the pipeline clock, but `resetLive` leaves `state.latest` at the newest pre-reset activity. If a reset replays a file touch from more than 90 seconds before that activity, `freshRecent` compares the original touch time with the old clock and excludes the file from the recent folder plan. A fresh player processing the same history includes it. The same retained clock can prune a replayed child immediately after it ends instead of allowing its 7.5-second lifetime (`src/model/state.js:239`). This requires a reset with sufficiently old retained history, a normal recovery case. An in-memory player probe confirmed the recent-file difference. The visual result was not checked.

## Coverage and limits

Traced both tree update calls in Stage, full snapshots and deltas, deferred removal on agent completion, folder pruning, and the player and pipeline reset clocks. Checked the removed CSS selectors against source class names including constructed classes, and checked the removed imports and parameters and their callers. P942 intentionally left `resolveContextWindow` and its callers unchanged because its callers extend beyond the listed files. Read the two P948 tests against their fixes. The requested `npx.cmd vitest run tests/live.test.js` passed 76 tests. The other tests and a browser visual check were not run.

## Proposed briefs

- **Reconcile the player clock on stream reset (1).** Reset or rebase the player state clock with replacement history while preserving the live clock's intended behavior. Test recent file selection and child retention against a fresh player after a reset, including ordered history. Files: `src/Stage.jsx`, `src/live/livePlayer.js`, `src/model/state.js`, focused tests.
