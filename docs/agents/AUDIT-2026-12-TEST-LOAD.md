# Test load audit, December 2026

Ranked by likelihood on a busy two-core CI runner. These are risks found by reading the tests, not failures reproduced under load. The default test timeout is 20 seconds. A bounded wait still needs time for setup, subsequent assertions and cleanup.

1. `tests/tree.test.js:76`: The disk fallback must finish within 100 ms of wall time. Scheduling or disk contention can exceed that even when it does not wait for git. Hold `gitDeleted` on a controlled promise, await the disk result with a test-local bound, assert it finished before releasing that promise, and release it in cleanup. This keeps the ordering assertion without a speed threshold.

2. `tests/slash-commands.test.js:815`: The first turn gets only 40 polls of 10 ms before the test requires idle. On a busy runner the fake turn can still be finishing when the assertion runs. Wait for the idle state with the existing bounded `waitFor` helper, leaving room inside the 20-second test timeout.

3. `tests/sub-effort.test.js:75` and `tests/orchestrator-saved-program.test.js:100`: First turn startup gets only 2 or 3 seconds of polling. A delayed spawn or setup can leave the calls array empty. Resolve a promise from the fake spawn when it records the call, and bound that wait within the test timeout. The saved-program test also polls working and idle for 3 and 5 seconds at lines 200 and 213; wait for those state transitions with a bounded predicate.

4. `tests/credential-lock.test.js:334`: This test both stops denying access and requires the operation to finish within one second after the lock deadline. A pause at that boundary can let the write succeed instead of throwing, or fail the elapsed assertion. Keep denial active throughout the call and use a controlled clock or an injected deadline and wait to assert the retry stops at the deadline. Restore the clock before any asynchronous work.

5. `tests/bridge-stream.test.js:622`: The held tail must arrive in under two seconds of wall time. CPU or socket scheduling can delay delivery even if the release timer is correct. Test the release timer with a controlled clock at the timer seam and await the actual frame with a bounded real-time safety timeout, then assert the frame order and contents.

6. `tests/check-timeout.test.js:55`: The fake child has to settle in under two seconds of wall time, although its timers total 80 ms. A suspended worker can exceed that margin. Advance fake timers for this fake child and assert the result after the configured timeout and settle wait. Restore real timers in `finally`.

7. `tests/run-lane.test.js:3574`: The fake Hermes process gives up after 300 polls of 50 ms. The earlier Hermes fix lengthened the window, but a delayed metadata update can still make the child exit with code 1. Have the parent release the child after it observes the tentative id, with a bounded readiness wait and cleanup inside the test timeout. Preserve the check before changing the database. The separate negative observation at line 3627 is not a readiness wait and needs a controlled polling cycle rather than a longer sleep.

8. `tests/lanes-source.test.js:768`: The frame wait has a 20-second timeout inside a test with the same 20-second timeout, after bridge setup. Under load Vitest can time out first, hiding the wait's diagnostic and interrupting cleanup. Give the test an explicit larger timeout and keep the frame deadline plus setup and cleanup inside it, or shorten the inner deadline with adequate margin.

9. `tests/machine-up.test.js:223`: Two sequential waits each permit 20 seconds, while the test permits 30 seconds at line 229. A slow address followed by a slow diagnostic can exhaust the test before the second wait reports its error. Give both waits a shared deadline shorter than the test timeout, with time for teardown. The same helper defaults also merit checking at its other call sites.

10. `tests/soak.test.js:153`: Two sequential frame waits each permit 60 seconds inside a 90-second test. If the first is slow, the second can run beyond the test timeout. Use one shared deadline shorter than 90 seconds, leaving time for bridge shutdown, and keep both frame predicates.

The controlled `performance.now` mock in `tests/lane-interrupt.test.js:515` is held through the bridge request and continuation wait at line 540 in this checkout. P903 explicitly addresses this known case, so it is not ranked again. The audit did not establish another asynchronous log read race or another global timer mock held across a real process or bridge round trip. Absence from this list is not proof that a test is load safe.

## Proposed briefs

- Replace the wall-time and short turn waits in findings 1 to 3 with controlled completion signals. Files: `tests/tree.test.js`, `tests/slash-commands.test.js`, `tests/sub-effort.test.js`, `tests/orchestrator-saved-program.test.js`.
- Make the deadline assertions and Hermes handshake in findings 4 to 7 independent of scheduler speed. Preserve their existing behavioral checks. Files: `tests/credential-lock.test.js`, `tests/bridge-stream.test.js`, `tests/check-timeout.test.js`, `tests/run-lane.test.js`.
- Give the frame and startup waits in findings 8 to 10 a shared or smaller deadline within each test timeout, with cleanup time. Files: `tests/lanes-source.test.js`, `tests/machine-up.test.js`, `tests/soak.test.js`.

