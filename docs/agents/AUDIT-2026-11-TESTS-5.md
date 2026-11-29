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
