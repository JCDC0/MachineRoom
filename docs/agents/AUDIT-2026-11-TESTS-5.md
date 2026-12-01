# Test audit 5, November 2026

This is a partial audit. It does not establish that the unchecked fixes are covered.

## Method and scope decisions

The range is the first-parent merges in `cba0af8c..b66142a4`. I treated P749b and P752a and P752b as separate merges. P743, P754 and P761 are report merges and were excluded. P746 is included because it changes source and tests, although it is not a review fix. I did not check whether any of the remaining merges changed only docs or CSS; that decision remains for the next pass.

For P762 and P759 I ran the test files changed by each merge on the current checkout, then undid one source or test-helper change at a time and ran the same files. Each file was restored from `git show HEAD:<path>`. P759's roster diff undo removed the use of `edited`, leaving its declaration in place. The P762 thread folder undo restored the directory expression but left the now unused import. These are narrower than whole-hunk reversals. P759's agent model update block was rewritten later and was not reversed. Other hunks were not sampled. The final combined baseline passed after restoration.

Limits: A failed load or runtime error proves only that the test reached the broken code, not that an assertion checked the behavior. A moved block can have two linked hunks, so a green half alone may not prove a gap. Later changes can make a hunk stale or change its meaning. Only the named tests and selected changes ran. A green result does not prove correctness, and this partial sample cannot establish coverage for a whole brief. No full suite or browser check ran. No baseline failed in the files tested.

## Green undos

One row is due for each tested undo that stays green. None of the six undos below stayed green.

| Id | Brief | Test file and name | Source lines undone | What the test checks instead | Fix to the test |
| --- | --- | --- | --- | --- | --- |

## Results

| Brief | Merge | Baseline | Undo results |
| --- | --- | --- | --- |
| P762 | `a8bb39c1` | `tests/temp-root.test.js`: 8 passed | The stale-folder PID parsing undo failed `checks thread folders by process id` (7 passed, 1 failed). The thread folder expression undo failed `gives each worker thread a different runs folder` and raised ENOENT in `puts the folder under the root in the process and thread folder` (6 passed, 2 failed). |
| P759 | `b968661e` | `tests/agent-label-sprite.test.js`, `tests/agent-label.test.js`, `tests/live.test.js`: 68 passed | Removing the edited roster signal failed two assertions (66 passed, 2 failed). Restoring the old `agent.model` assignment failed the reported model assertion (67 passed, 1 failed). Restoring the old lane number pattern failed the lane number assertion (67 passed, 1 failed). Restoring the old model label choice failed the reported model assertion (67 passed, 1 failed). |

The final run of those four test files passed 76 tests. The original P759 source hunks were not all tried. In particular, later work rewrote `addAgents`, so this report makes no claim about that hunk.

## Merges not reached

P746 (`8bbe4cb3`), P747 (`20f78fd2`), P748 (`005e25f1`), P749 (`afbbac7f`), P749b (`4bdec498`), P750 (`4f374a37`), P751 (`ee89afaa`), P752a (`483d0200`), P752b (`9c1b3a6c`), P753 (`4cd8caa0`), P755 (`c3c1f635`), P756 (`923cf513`), P757 (`783eda4a`), P758 (`a6c193cf`) and P760 (`2c4ec056`).

## Second part

The baseline is the current HEAD. I ran the changed test files on their current versions, with two workers. One combined baseline of 24 files passed 754 tests. The P752b files passed separately. Each undo below ran the complete set of test files changed by that merge. I restored each changed source file from `git show HEAD:<path>` before the next undo. No baseline failed. The samples are not exhaustive. Later tests can cover a hunk that its merge's original tests did not. A failure can also come from a later dependent change. The shorter reversals below retain the surrounding later code.

### Green undos

| Id | Brief | Test file and name | Source lines undone | What the test checks instead | Fix to the test |
| --- | --- | --- | --- | --- | --- |
| T5-757-1 | P757 | `tests/bridge-stream.test.js`, `applies the first frames of a configured lane before the roster refresh` and its discovered lane case; `tests/room-roster.test.js` | `src/model/pipeline.js:190`, spread of `entry.agentDescriptor` on parser flush | The first-frame tests apply ordinary pushed activities. The room roster tests supply a descriptor directly. Neither checks descriptor propagation on flush. | Flush a parser with a pending activity for an unknown lane, then assert its descriptor and apply it to a state without that lane. |
| T5-756-1 | P756 | `tests/satellites.test.js`, `does not blank or re-trace a satellite already revealed under reduced motion or without a view` | `src/engine/satellites.js:231`, the still-mode assignment to `browserTraced` | The test checks visible reveal and no repeat trace. Later code also refuses a trace whenever `browserReveal >= 1`, so this assignment appears redundant for that path. | No extra assertion is needed for the equivalent guarded behavior; reassess if reveal can fall below one. |

### Results

| Brief | Merge | Baseline | Undo results |
| --- | --- | --- | --- |
| P746 | `8bbe4cb3` | 161 passed in `hermes-parser`, `online`, `parsers` and `satellites` | Removing `chrome` from the new browser classifier failed 1 assertion (160 passed). Restoring the old JSON tool classification in Hermes, leaving its later label code in place, failed 3 (158 passed). |
| P747 | `20f78fd2` | 161 passed in `active-lanes`, `agents-lines`, `bridge` and `family` | Using `state.latest` instead of the live clock for the lane starter failed 1 (160 passed). The original active-lane filter was rewritten into `roomLaneVisible` later. |
| P748 | `005e25f1` | 132 passed in `bridge-stream` and `lanes-source` | Removing descriptor application in state, which later work generalized, failed 2 (130 passed). The original pipeline condition was rewritten by P757 and later work. |
| P749 | `afbbac7f` | 78 passed in `family` and `lane-starter` | Allowing a missing or empty session set as before failed 2 (76 passed). This preserves later key validation. |
| P749b | `4bdec498` | 167 passed in `agy-sessions`, `hermes-sessions` and `lanes-source` | Removing the `run.starter` state case failed 2 (165 passed). Later work changed the frame path that feeds this case. |
| P750 | `4f374a37` | 73 passed in `parsers` | The original `entry.ended = false` hunk was replaced by P760's respawn path. No clean original undo was possible. |
| P751 | `ee89afaa` | 143 passed in `cards`, `room-sound`, `room-stars` and `sound-engine` | Restoring the old held-card and held-row clearing failed 1 (142 passed). |
| P752a | `483d0200` | 30 passed in `labels` and `room-stars` | Removing label anchor following failed 1 (29 passed). Removing waypoint following failed 1 (29 passed). Each leaves the surrounding setup in place. |
| P752b | `9c1b3a6c` | 72 passed in `e2e-room` and `ring` | Removing drift from the gap floor failed 6 (66 passed). Removing the overflow angle from the current expression failed 2 (70 passed); later work moved that expression. |
| P753 | `4cd8caa0` | 78 passed in `native-reply-final` and `parsers` | Removing `item.failed` from completion detection failed 3 (75 passed). Later work expanded this path to other item types. The native reply hunk was rewritten later. |
| P755 | `c3c1f635` | 43 passed in `opencode-sessions` and `sound-engine` | Removing the session from the OpenCode base payload failed 1 (42 passed). The hidden sound guard was rewritten later. |
| P756 | `923cf513` | 30 passed in `room-sound`, `room-web` and `satellites` | Restoring the old fault-gap update failed 1 (29 passed). Reverting still-mode browser trace marking stayed green (30 passed), T5-756-1. |
| P757 | `783eda4a` | 43 passed in `bridge-stream` and `room-roster` | Removing the descriptor spread from parser flush stayed green (43 passed), T5-757-1. Other descriptor hunks were rewritten later. |
| P758 | `a6c193cf` | 33 passed in `ring` | The original deepest-child overflow radius hunk was replaced by P769a's scan of all placed descendants. No clean original undo was possible. |
| P760 | `2c4ec056` | 111 passed in `hermes-parser`, `mr-agent-inbox`, `native-reply-final`, `parsers` and `stage-family-top` | Restoring the old child-end reset instead of respawning failed 1 (110 passed). |

All 15 merges reached a baseline. P750 and P758 have no undo result because their sampled source hunks were replaced later. Other hunks beyond the samples above were not checked. This does not establish coverage of a whole merge. The complete suite and visual checks were not run.


## The orchestrator's corrections

Read back against `main` on 2026-12-01.

- `T5-757-1` (`src/model/pipeline.js:190`, spread of `entry.agentDescriptor` on parser flush) is a real test gap: the existing first-frame and room-roster tests do not cover flush descriptor propagation for an unknown lane. Folded into brief P780.
- `T5-756-1` (`src/engine/satellites.js:233`, still-mode `browserTraced = true`) is guarded by `browserReveal >= 1` in `claimBrowserTrace` (`src/engine/satellites.js:240`), so no test change is needed.
