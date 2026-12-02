# Review 85 of P807 to P810

P811, Codex 3, 2026-12-02. Reviewed `33f9a117..07630a87`. The worktree head adds the P811 brief on top of that range.

Severity counts are 0 High, 1 Medium and 3 Low.

| Merge | Grade | Result |
| --- | --- | --- |
| P807 | A | Finish refuses an ordinary unstaged tracked edit before it touches the changelog. Staged edits commit and untracked files stay untracked. `COMMANDS.md:31` matches those paths. |
| P808 | B | Expiry works for the tested case. It can lose resumed output, leave a silent run working and grow the ended-run set past its cap. The plain-folder skip list in `LIVE.md:23` and the MCP note in `LIMITS.md:40` match `server/index.js:86` and `server/mcp.js:284-294`. |
| P809 | A- | The opacity, upper row bound, Failures hover and camera checks catch their reversions. The card overlay and lower row bound still have gaps. |
| P810 | A | Switching to Live deletes `fixture` and keeps the bridge. A later switch back to Replay can use the live recording. |

## Findings

1. **Medium. A long quiet lane can lose its next log and all later logs. A user can meet it.** `src/model/pipeline.js:63-75`, `:105-106`, `:173-177`. A lane started with `--minutes 180` can stay open while its lock is live (`server/lanes-source.js:1233-1238`). After two quiet hours, the first new stdout frame can expire its own run. The same frame then hits `ended` and is dropped. If another frame already expired the run, the same drop happens when stdout returns. Later stdout is ignored until a fresh running status. A real end alone cannot recover the lost work. Reproduced with a start, a tool call, a two-hour gap and returning stdout.
2. **Low. Expiry leaves a run with no parsed work marked working. Edge-only.** `src/model/pipeline.js:66-75`, `:155-159` and `src/model/state.js:314-324`. If the room receives `running` but no tool or spawn before a lost end, expiry removes the bookkeeping and emits no `run.end`. The room stays working. Reproduced with a start and an unrelated frame past the limit. The expiry path also discards the parser without the flush used by real ends (`pipeline.js:160-164`). For example, Copilot's flush emits individual ends for its open calls (`src/model/parsers/copilot.js:181-187`). A synthetic `run.end` clears visible calls in room state when one is emitted.
3. **Low. Expiry bypasses the ended-run limit. Edge-only.** `src/model/pipeline.js:72-75`, `:168-169`. Only a real end trims `ended`. After 1,001 starts with missing ends expire, the oldest ended ID still blocks logs even though the set should hold at most 1,000. Reproduced without waiting on wall time.
4. **Low. Two P809 regressions can slip through green tests. Edge-only test gaps.** In `tests/room.test.js:338-347`, the bare lens move starts the 100 ms throttle (`src/engine/room.js:495-497`). The next card move can get suppressed by that timer even after `.mr-card` is removed from the guard. The Failures move resets the throttle for the final positive control. In `tests/cards-virtual.test.js:142-148`, both new assertions use a row leaving through the top. Restoring just the old bottom bounds in `src/engine/cards.js:1166` and `:1253` leaves the test green. Both mutations were checked independently.

## Test evidence

The same seven changed test files passed 211 tests with the base source and tests, and 215 with the merged changes. The build passed. The broader related run reported 5,347 passed, 42 failed and two skipped. Its failures included Windows permission errors, process lookup failures and timeouts. The direct and baseline reruns of the failing live touch test both stopped at Windows `os.userInfo()` with `ENOMEM`. The other related failures still need verification in a run with normal Windows access.

The source reversions were applied in memory with the Vitest module cache disabled. The following assertions failed as expected.

| Reverted behavior | Assertion that failed |
| --- | --- |
| Reject unstaged tracked edits | `tests/merge-lane.test.js:477` |
| Expire explicit open runs | `tests/live.test.js:431` |
| Disable pointer events on hidden card items | `tests/cards-frames.test.js:173` |
| Top bound in `slotPosition` | `tests/cards-virtual.test.js:147` |
| Top bound in `rowOutline` | `tests/cards-virtual.test.js:148` |
| Exclude the Failures panel from hover | `tests/room.test.js:345` |
| Let the same pointer restart a drag | `tests/camera.test.js:131` |
| Drop `fixture` when switching to Live | `tests/startup.test.js:159` |

Removing the test surface's fake containment failed the final positive control in `tests/room.test.js:347`. The separate card-selector and bottom-bound mutations passed, as described in finding 4. The two revised staged and untracked cases passed with P807 reverted. They cover behavior that predates the new refusal.

## Proposed briefs

- **Finish and resume quiet runs cleanly.** In `src/model/pipeline.js`, keep an arriving valid log from expiring its own run. Allow a run that ended only by expiry to resume on valid activity while preserving real end handling. Emit a failed end for an expired start even before the first tool call, flush any parser and bound the ended IDs on every path. In `tests/live.test.js`, cover start-only expiry, returning logs with and without an intervening frame, parser closure and the cap.
- **Prove both overlay and row bounds checks.** In `tests/room.test.js`, use a controlled clock so each overlay would raycast if its guard were absent. In `tests/cards-virtual.test.js`, put a row centre just below the viewport and check both position and outline. Run each guard reversion independently.

Browser checks for card hit testing, hover and pointer recovery are left to the orchestrator.

## The orchestrator's corrections

I verified Findings 1 to 4 against `src/model/pipeline.js`, `src/model/state.js`, `tests/room.test.js` and `tests/cards-virtual.test.js` and accept all four items:

- Findings 1 to 3 (quiet-run self-expiry/resume, start-only open-run expiry + parser flush, and bounded ended/expired sets in `src/model/pipeline.js`) are briefed as **P812** on `claude2`.
- Finding 4 (controlled clock in `tests/room.test.js` and bottom-bound coverage in `tests/cards-virtual.test.js`) is briefed as **P813** on `codex`.
- The 42 sandbox failures in `vitest related` (including `os.userInfo() ENOMEM`) reflect Windows sandbox process limits and will be verified by the full `node scripts/test.mjs` push gate in the main checkout.
