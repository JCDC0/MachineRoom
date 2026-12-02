# December 2026 test flake and dead code audit

P793. Static audit of timing, cleanup and unused-code candidates. One focused test ran in isolation. No full-suite or parallel-load run was made.

## Tests

1. `tests/claude-sessions.test.js:475-495`: the subfolder test primes the reader before creating the folder, then polls synchronous `tick()`. `server/claude-sessions.js:138-164` reuses the cached list until the projects root mtime changes. If both directory mutations have the same reported mtime, polling for 45 seconds cannot change that stamp. This is a plausible cause of the observed timeout, not a proven reproduction of that run. After creating the folder and file, set the projects root mtime to a known distinct value with `utimesSync`, as the adjacent tests at lines 520 and 552 do. Then call `reader.tick()` once and assert the frame. Preserve the initial tick so the test still checks discovery after priming. Keep a separate test for actual same-stamp cache behavior if that behavior needs coverage.

2. `tests/lane-send.test.jsx:70-75, 323-337`: `readLines` parses every nonempty fragment while another process appends to the file. A read during an incomplete append can throw instead of polling. Use `readJsonLines` from `tests/helpers/bridge.js`, which retains complete lines and ignores an incomplete tail, for every calls-file read. Assert the second invocation and prompted status as today. The Windows continuation timeout is not diagnosed by this alone: interrupt also waits for a real runner name and a real Windows stop command in `server/runs.js:1999-2057`. Keep one integration test, report the runner/stop failure and run state when it times out, and move the continuation sequencing assertion to an injected fake runner and stop seam with explicit started, stopped and continued acknowledgements. Do not claim that increasing the timeout fixes the cause. The Windows stop path still needs a real Windows CI check.

3. `tests/lane-send.test.jsx:31-36, 193-314, 349-501`: most fake runners wait for a release file, but only the interrupt test registers a release in cleanup. An assertion failure before the normal release can leave a child running; bridge stop is not a substitute for waiting for that child to exit. The interrupt cleanup can itself throw after five seconds, aborting the cleanup stack before bridge stop and temp removal. Register a release and bounded child-exit/stop cleanup immediately for each rig, including error paths. Run all cleanup callbacks even if one fails, then report the collected errors. Await actual process close before removing its folder; never silently suppress a cleanup failure.

4. `tests/claude-sessions.test.js:659-674`: the timer test waits for real 5 ms intervals and sleeps 30 ms after stop. Use Vitest fake timers in a `try/finally`, advance two intervals, assert the calls, stop, advance more intervals and assert no new calls, then restore real timers. This proves cancellation without scheduler timing.

5. `tests/lanes-source.test.js:445-462`: the partial-line test uses a 150 ms delay to establish absence of a second frame. Make the source tick explicitly after the partial write, assert one frame, append the newline, tick again and assert two. If the existing source helper starts a timer, expose or construct its manual tick in the test and stop it in cleanup. This checks the actual boundary rather than assuming a poll occurred during a sleep.

6. `tests/orchestrator-effort.test.js:9-13, 33-38`: waits up to 200 short timer turns for a spawned call, then sleeps 50 ms after close before deleting its folder. Resolve a promise from the injected `spawn` callback and await it for readiness. Retain the spawned child, await its `close` event after `orchestrator.close()`, then remove the folder. Apply the same pattern to `tests/orchestrator-lane-restore.test.js:16,65` after checking its close path.

7. `tests/lane-send.test.jsx:410,486`: the 150/300 ms waits cannot prove no delayed interrupt will happen. Inject an interrupt spy into the registry-level tests and assert after draining the scheduled immediate callback that it was not called; keep the integration assertions for inbox delivery and final invocation count after explicit release and exit. Do not replace a negative assertion with another fixed delay.

## Confirmed unused code

The search covered tracked repository text, including tests and package entrypoints, for each named symbol. Documentation references to `readTop` are historical descriptions, not code callers. The November inventory does not list either symbol. No file or CSS rule is claimed unused: dynamic names and external entrypoints need more review.

- `server/family.js:129-131`: `readTop` only delegates to `readTopChoice` and has no code caller or test. Remove the exported wrapper; retain `readTopChoice` and its callers.
- `scripts/worktrees.mjs:93-97`: `folderName` is a private function with no caller. Remove it. The `worktrees` package script remains an active entrypoint and must stay.

## Proposed briefs

1. Files: `tests/claude-sessions.test.js`. Set a distinct projects-root mtime and use one synchronous tick in the subfolder test. Replace the timer test's wall-clock sleeps with fake timers restored in `finally`.

2. Files: `tests/lane-send.test.jsx`. Use the partial-line-safe helper, make cleanup release and await every started child even on assertion failure, and add timeout diagnostics. Replace the short negative sleeps with a deterministic registry-level interrupt spy. Keep a real Windows continuation integration check; investigate its actual stop/runner failure before prescribing a product change. If an injection seam requires a source file, write a separate brief naming it after the cause is established.

3. Files: `tests/lanes-source.test.js`. Replace the partial-line sleep with explicit source ticks and retain cleanup.

4. Files: `tests/orchestrator-effort.test.js`, `tests/orchestrator-lane-restore.test.js`. Await spawn readiness and actual child close instead of polling and cleanup sleeps.

5. Files: `server/family.js`, `scripts/worktrees.mjs`. Remove the two unused functions. Run related tests and build.

## Verification and limits

`npx.cmd vitest run --configLoader runner tests/claude-sessions.test.js -t 'reads a session started in a subfolder of the project'`: passed, 1 test; 28 skipped. No tests were changed, so the count before and after is unchanged. The continuation test and other files were not run: real process termination and helpers are restricted in this sandbox. No Windows CI or 170-file load reproduction was performed. This is not an exhaustive proof that no other flakes, leaks, unused exports, files or CSS exist. The sandbox forbids git writes, so this report is left uncommitted for the runner.
