# Review 100 of the Review 99 fixes

P898, 2026-12-06. Reviewed main at `ee31aace` (0.1.463). The range `f3e547d2..ee31aace` contains P896, P897 and the Family Tree follow-up. P895 and the archive follow-up were already in the base. I reviewed both commits separately. The review assumes one owner who can run several lanes and use the room at the same time.

**High 0, Medium 3, Low 0.** Review 99 Findings 1, 2 and 4 are fixed for the reported cases. The remaining issues affect bridge work during a long startup, Hermes attribution when no trusted ID is available yet, and the accuracy of a Family Tree confirmation.

| Brief or follow-up | Grade | Result |
| --- | --- | --- |
| P895 (`208bf9a1`) | B | The queued interrupt survives the five-second mark. The wait can keep reading unrelated Codex logs throughout worktree setup. |
| P896 (`972d26d9`) | B- | A database guess cannot become a final ID, and stale sidecars no longer cause lock reads on each tick. A guess can still leave the wrong session in the owner feed. |
| P897 (`78c380d7`) | A | Choosing another harness clears the preceding mode edit. An edit made on the final harness still goes through the normal save and retry path. |
| Family Tree follow-up (`76cff4a9`) | B | With current settings, the editor predicts the bridge's keep-or-default rule. The confirmation can still show an old prediction. |
| Archive follow-up (`1456b2ba`) | A | Recovery skips `.archive-` directories and still checks other moved folders by device and inode. The test supplies a matching identity directly on both supported platforms. |

## Review 99 findings

| Prior finding | Result |
| --- | --- |
| 1. A guessed Hermes ID permanently hides the owner | Fixed for newly written sidecars. Finalization writes the printed ID first, then a valid usage report ID, or clears the tentative field and leaves the final ID unset. The test starts the owner after spawn and checks that the reader follows it after exit and after a bridge restart. See `scripts/run-lane.mjs:2475`, `scripts/run-lane.mjs:2743` and `tests/run-lane.test.js:3604`. |
| 2. A mode choice carries over after a second harness pick | Fixed for the reported sequence. Claude Plan to OpenCode Edits to Codex shows Plan and sends no mode setter call. The bridge keeps Plan, which Codex supports. A saved Bypass falls back to the destination default on a harness change. See `src/ui/FamilyTree.jsx:134`, `src/ui/FamilyTree.jsx:1280`, `server/orchestrator.js:2650`, `server/orchestrator.js:2668` and `tests/family-tree-ui.test.js:349`. |
| 4. Stale tentative sidecars add lock reads on every tick | Fixed. The reader groups candidates by lock path. With 100 stale sidecars for one lane, an unchanged tick makes one lock stat and zero lock content reads. A changed lock is read once, and a matching live runner is still checked for exit. See `server/hermes-sessions.js:280`, `server/hermes-sessions.js:294` and `tests/hermes-sessions.test.js:356`. |

Review 99 Finding 3 and the earlier narrow cases remain in `docs/agents/architecture/LIMITS.md:16` and `docs/agents/architecture/LIMITS.md:21`.

The message route queues the interrupt in the background and returns HTTP 202 while the runner starts. One waiter per ticket collects queued messages before it starts a continuation. The waiter exits when the runner closes, starts stopping, or the bridge stops. See `server/orchestrators.js:954`, `server/orchestrators.js:972`, `server/runs.js:2011`, `server/runs.js:2035` and `server/runs.js:2071`.

## Medium

1. **A starting lane can make the bridge reread other runs' logs.** `server/runs.js:1988`, `server/runs.js:2011`, `server/lanes-source.js:1340`, `server/codex-rollout.js:7`, `server/codex-rollout.js:85`, `scripts/run-lane.mjs:1813`, `scripts/run-lane.mjs:1831`. Send an interrupt while a new worktree is running its setup command and the lock still has no log name. Every 20 ms the fallback builds the full open-runs view. Each open Codex run with a rollout file does a synchronous tail read and JSON parsing, even if it belongs to a different lane. At the 64 KiB cap and 50 polls per second, one waiting interrupt can ask for about 3 MiB/s per unrelated Codex run, plus parsing and file operations. The previous cap confined this work to five seconds. A fresh worktree with a dependency install and other active lanes is normal parallel use. The byte rate is calculated from the code. Bridge latency was unmeasured.

2. **A Hermes guess can leave a lane in the owner feed.** `scripts/run-lane.mjs:1462`, `scripts/run-lane.mjs:2475`, `scripts/run-lane.mjs:2493`, `scripts/run-lane.mjs:2535`, `scripts/run-lane.mjs:2743`, `server/hermes-sessions.js:336`, `server/hermes-sessions.js:437`, `server/hermes-sessions.js:521`. Start a Hermes project lane in the project folder. If the owner opens a Hermes session there while the lane is starting and that row is visible first, the first poll can save the owner's ID and stop polling. When the lane's database row appears, the reader can hide the owner and follow the lane for its whole turn if the only trusted ID comes from the usage report at exit. This needs one overlapping same-folder launch during harness startup. Even with no overlap, a correctly guessed lane that exits without a printed or usage ID becomes eligible for the owner feed when the tentative field is cleared. A bridge that was already following the database can then read the completed lane's messages from its startup cursor. Early exits and stops can leave a database row without a usable report. The permanent exclusion fix is correct. These misattributions occur while ownership is still unknown.

3. **The Family Tree can confirm one mode and save another.** Fixed by P1019. `askSetup` in `src/ui/FamilyTree.jsx` sends the shown mode with implicit harness changes (`setOrchestratorHarness` in `src/control/client.js` and `src/control/mock.js`), and `server/orchestrator.js` answers 409 (`The mode changed while the card was open. Open it again.`) when the change would leave the agent in a different mode. Requests with no mode keep the old behaviour. Original lines: `src/ui/FamilyTree.jsx:747`, `src/ui/FamilyTree.jsx:991`, `src/ui/FamilyTree.jsx:1290`, `src/ui/FamilyTree.jsx:1382`, `src/ui/FamilyTree.jsx:1407`, `server/orchestrator.js:2650`, `server/orchestrator.js:2668`. Open the confirmation for a Claude Plan to Codex switch. Change the sub's mode to Edits in Orchestrator Chat in another tab, then accept the original confirmation. The draft can refresh while the confirmation still says Plan. Its harness request leaves the bridge free to keep Edits, which lets Codex issue sandboxed commands. If the orchestrators read is delayed or fails, the editor can predict Auto while the bridge keeps Plan. This needs a single settings change while a dialog is open, or a stale read.

## Proposed briefs

### Keep interrupt waits cheap during worktree setup

Finding 1. Use the lock and a cheap lookup of active lane names and start times. Keep the full open-runs view for callers that need quota and context. Test a delayed start alongside an unrelated Codex rollout. Check that the interrupt reaches one continuation and the wait does not read that rollout.

Files: `server/runs.js`, `server/lanes-source.js`, `tests/lane-interrupt.test.js`.

### Use a trusted Hermes ID as soon as the harness supplies it

Finding 2. Check whether the supported Hermes launcher can supply the real ID before exit. Use a printed ID or a report as soon as one is available. While awaiting proof, drop a tentative exclusion if another matching session appears. Keep the final ID rule. Test a same-folder owner row followed by the lane row, and a lane that stops without reporting an ID. Cover how the feed handles messages already written by an unconfirmed lane without permanently excluding an owner session.

Files: `scripts/run-lane.mjs`, `server/hermes-sessions.js`, `tests/run-lane.test.js`, `tests/hermes-sessions.test.js`.

### Confirm the mode the bridge will keep

Finding 3. Pass the predicted kept mode with an implicit-mode harness switch and compare it with the bridge's current result before changing settings. If it changed, refresh the editor and ask for a new confirmation. Keep explicit mode saves and retries. Test a settings change after the confirmation opens and a failed or delayed orchestrators read.

Files: `src/ui/FamilyTree.jsx`, `src/control/client.js`, `src/control/mock.js`, `server/orchestrator.js`, `tests/family-tree-ui.test.js`.
