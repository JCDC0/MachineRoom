# Review 115: scripts changed since 2026-12-01

High: 0. Medium: 1. Low: 0.

Reviewed the changes in `bin/machineroom.mjs`, `bin/machine-room.mjs`, `scripts/check-node.mjs`, `scripts/lane-lock.mjs`, `scripts/merge-lane.mjs`, `scripts/mr-agent.mjs`, `scripts/pack-check.mjs`, `scripts/scale-probe.mjs`, `scripts/screenshots.mjs` and `scripts/worktrees.mjs`. `scripts/run-lane.mjs` was excluded as requested. Existing December audit findings and known limits are not repeated. This is a review of the changes and their connected paths, not a proof that every command is free of defects.

1. **Medium: A new inbox batch can lose replies while the run reports success.** `scripts/mr-agent.mjs:1409-1415`, `scripts/mr-agent.mjs:1650-1657`, `scripts/mr-agent.mjs:1702-1704`. When two replies arrive together near the context cap, `boundMessages` can remove the first reply to make the batch fit. The new P804 check sees the remaining inbox heading and accepts it, then a successful answer removes the entire batch from `heldLines`. The first instruction never reaches the model or the pending-replies result. A single reply can also be cut while still passing that check. An in-memory probe with two replies confirmed the first was removed while the remaining message fit. This is plausible in a long native run near its cap, especially with a lower configured cap. Review 84 says replies that cannot fit end the run, but the check only detects removal of the entire inbox message. Preserve the new batch intact, or end with all unsent replies pending when it cannot fit.

## Proposed briefs

1. Keep new native lane inbox replies intact through context bounding. Add a test with multiple newly received replies near the cap and a test with one reply that would be cut. Check that each reaches the provider intact or remains pending on a failed run. Keep the existing trimming of older, already delivered history.

   Files: scripts/mr-agent.mjs, tests/mr-agent.test.js, docs/agents/CHANGELOG.md
