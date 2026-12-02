# Test suite health audit

High: 0. Medium: 4. Low: 1.

## Findings

1. **Medium: Two packaged-start checks can silently disappear.** `tests/pack-start.test.js:68` skips setup when `dist/index.html` is absent, and `:78` also skips on a pack timeout or signal. Both tests at `:99` and `:138` then skip. On a clean CI checkout, `.github/workflows/ci.yml:32` runs the suite before the build at `:34`, so these two checks cannot exercise the packaged viewer in that run. `npm run pack-check` checks package contents, not the two runtime scenarios. A prior local build can change the result. These are a plausible pair behind the brief's two skips, not an identification of an unprovided full-suite result. Fix: build before the CI test step, make a missing build and pack timeout fail in the CI path, and keep both runtime assertions.

2. **Medium: A real integration test can hide an implementation failure as a skip.** `tests/lane-env.test.js:245` catches every exception from `commandFor` at `:247` and skips at `:250`. A regression in command construction therefore looks like an unavailable OpenCode installation. Missing executable handling is already separate at `:260`. Fix: fail on unexpected construction errors and skip only a positively identified missing optional program, with a reason. Keep deterministic command and environment tests independent of the installed CLI.

3. **Medium: Lane cleanup can miss a late child and silently retain files.** `tests/lane-send.test.jsx:72` snapshots PIDs once at `:74`; a fake runner that starts after that snapshot is not checked for exit. The five-second wait at `:77` can fail under load, after which later cleanup still removes the temp directories. `tests/helpers/tempRoot.js:42` suppresses all removal errors, including Windows file locks, so leftovers can go unreported. Fix: track all started runner processes through a stable lifecycle, release and await them before bridge and directory cleanup, and surface exhausted removal failures. Keep the integration assertions and bounded timeouts.

4. **Medium: Timing windows do not prove ordering under load.** `tests/lane-send.test.jsx:442` and `:519` use 150 ms and 300 ms sleeps before checking non-interruption. A delayed restart can happen after the assertion, or a loaded worker can produce different ordering. `tests/lane-replies-setting.test.js:249` and `:254` similarly depend on an 800 ms versus 300 ms race. Fix: use explicit fake-runner and response gates, acknowledge the relevant event, and release each side in the intended order. For negative assertions, observe a defined completion or barrier, not just a delay. Retain an actual process and bridge integration path.

5. **Low: Packaged-start coverage and speed depend on local state.** `tests/pack-start.test.js:78` makes a real package and unpacks it once for both scenarios. This is valuable coverage, but a slow pack can skip both instead of reporting a timeout. The `dist` check also makes a clean run and a previously built run exercise different tests. Fix: use one explicit build prerequisite in CI and reuse the single package across the two tests. Measure durations before further optimization; do not drop the pack or child-process checks.

## Skip and isolation notes

There is no universal fixed count of two skipped tests. `tests/process-tree.test.js:330` is Linux-only, while `tests/run-lane.test.js:1368` tests Windows exit-code preservation and skips on other systems. Those cover distinct OS behavior and should run in their respective CI matrix jobs. `tests/file-index.test.js:445` skips the recordings comparison when no recorded commands exist, but fixture commands at `:436` and seeded commands at `:454` still run. The optional recordings comparison is a real-data coverage gap, not an unconditional failure. `tests/hermes-sessions.test.js:471` can skip when file symlinks cannot be created, leaving that particular escape check unexercised on such a Windows host. The actual full-suite skip names and counts were not captured for this audit.

Most inspected servers bind port 0, for example `tests/helpers/bridge.js:44` and `tests/search.test.js:45`, avoiding a fixed-port collision. The `SPARE_PORT` in `tests/candidate.test.js:14` is passed to a fake child with an injected port check in the inspected cases, so it is not evidence of an actual bind collision. `tests/helpers/uiDom.js:477` restores its global replacements in nested `finally` blocks at `:500`; no global-patch leak is established from that helper. `scripts/test.mjs:21` hides the child window and retries only the crash status selected by `nextTestStep`; no general failed-test retry was found. These observations do not prove every test has safe cleanup or isolation.

## Proposed briefs

- Build before tests in CI and make packaged-start prerequisites and pack failures explicit. Files: `.github/workflows/ci.yml`, `tests/pack-start.test.js`.
- Narrow optional OpenCode skips and preserve deterministic environment coverage. Files: `tests/lane-env.test.js`.
- Make lane runner cleanup deterministic and report failed temp removal. Files: `tests/lane-send.test.jsx`, `tests/helpers/tempRoot.js`, relevant helper tests.
- Replace timing races with handshakes while retaining process integration coverage. Files: `tests/lane-send.test.jsx`, `tests/lane-replies-setting.test.js`.

## The orchestrator's corrections

Verified against `.github/workflows/ci.yml`, `tests/pack-start.test.js`, `tests/lane-env.test.js` and the Ubuntu CI failure logs from run `46877100572`:

- Findings 1, 2 and 5 (`npm run build` before `npm test` in CI so packaged-start tests run without skipping, and narrowing the OpenCode skip catch in `tests/lane-env.test.js`) are briefed together with the two Ubuntu CI fixes as **P821** on `codex`.
- Findings 3 and 4 (`tests/lane-send.test.jsx`, `tests/lane-replies-setting.test.js`, and `tests/helpers/tempRoot.js` deterministic handshakes and temp-removal reporting) are queued for Wave 4.
