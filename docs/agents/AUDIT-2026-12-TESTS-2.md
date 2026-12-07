# Test audit 2, December 2026

This is a partial audit. The requested history has 191 test-changing commits including merges. The changes examined below are not a review of every test in that history. No test or mutation was run. The conclusions are from reading the diffs and current code.

## Findings

1. **High confidence: The Bypass case passes with the original harness-switch behavior.** `tests/family-tree-ui.test.js:370` expects `auto` after switching from a saved Claude Bypass to Codex. Commit `76cff4a9` changed the switch at `src/ui/FamilyTree.jsx:1290` to use `keptSubMode`, whose Bypass rule is at `:134`. Before that commit, the switch always set the new harness default, which is also `auto` in this test. Thus this test passes if the whole switch change is undone. The separate Plan assertion in the preceding test does guard the ordinary mode preservation change. Fix: exercise the Bypass rule after the editor refreshes, where `keptSubMode` replaced `chosenSubMode`, or another path that would retain Bypass without the rule. Assert the shown mode before and after the refresh. Check that the proposed test fails with the Bypass rule removed.

2. **High confidence: The dead-holder test does not guard the cheap process check.** `tests/hermes-sessions.test.js:333`, especially `:345`, checks that a dead lock holder releases a tentative session. Commit `1faff697` replaced `isHolderAlive` with `processAlive` in `server/hermes-sessions.js` (the current check is at `:315`). The former calls `processAlive` first and returns false for a dead PID in `scripts/lane-lock.mjs:46`, so the dead-holder assertion also passes with the old call. It does not detect the Windows process listing that the change removed for a live holder. Fix: use a live holder and observe that repeated ticks do not invoke the process-list path, with a controlled seam or process-launch spy. Retain the dead-holder assertion for its separate behavior. Verify the new assertion fails with the old call restored.

## Proposed briefs

- Strengthen the saved Bypass harness-switch test to distinguish the Bypass rule from both the old default and an unguarded refresh. Files: `tests/family-tree-ui.test.js`, and `src/ui/FamilyTree.jsx` only if a test seam is needed.
- Prove a live tentative Hermes session does not list processes on repeated ticks, while retaining dead-holder coverage. Files: `tests/hermes-sessions.test.js`, and `server/hermes-sessions.js` only if a test seam is needed.

## Coverage limit

The diffs inspected include `defe8a47`, `3853aa40`, `4c5255a2`, `1456b2ba`, `0fb0b895`, `1faff697`, `76cff4a9`, `5d946482`, and parts of `8e7fbc89` and `6917de9e`. Other changes, including the continuation and stop tests, remain to be audited. These findings are reasoned, not mutation-proved.
