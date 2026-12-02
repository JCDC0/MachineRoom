# Review 88 of P829 to P834

P835, Claude Code (Opus 5.5), 2026-12-03. Read-only review of `a788d1f6..7c07f5c9`: P829 (`7037eb66`), P830 (`39308b8c`), P831 (`8e15a759`), P832 (`8e7fbc89`), P833 (`81a9c9b8`) and P834 (`ec121280`).

Severity counts are 0 High, 1 Medium and 4 Low.

| Merge | Grade | Result |
| --- | --- | --- |
| P829 | B+ | Child env allowlist, upstream reply caps, fixed RPC detail, async project checks, PowerShell quoting in the storage command and one shared `writeFileAtomic` all hold. The new secret masking replaces every env value, however short (Finding 1). A failed rename now throws instead of writing in place (Finding 4). |
| P830 | A- | Queued-only runs now end on the idle sweep, sessions cap at 200 with the newest kept, a partial line over 1 MiB is dropped up to its newline, and Claude and Hermes prune finished child markers. A queue wait past 30 minutes of feed time marks the run failed before it starts (Finding 3). |
| P831 | A | Test-only. The lane-send and lane-replies handshakes are explicit, and `removeTempDir` warns with the folder's base name only, so no home path reaches the log. |
| P832 | A | Closes Review 87A Findings 1, 4, 5 and 6. `core.fsmonitor=false` is in `defaultGitRunner` (`server/reviews.js:112`) and `gitText` (`server/orchestrators.js:118`). Every bare `decodeURIComponent` left in `server/` sits in a try (`server/mcp.js:811`, `server/reviews.js:1142`, `:1179`, `server/music.js:254`). The stdin error maps to `MCP_STOPPED_PROBLEM`. |
| P833 | A | Closes Review 87A Findings 2 and 3. The popover has `tabIndex={-1}` (`src/ui/ModelPicker.jsx:449`), and `src/ui/dialogFocus.js:24` pushes only trapping containers; the cleanup's `lastIndexOf` guard keeps a non-pushed container from removing another entry. |
| P834 | A- | Delete markers bind to the file object and retire when the state holds a different one, `run.resume` keeps the run identity and starter, and `touchLife` is capped. The cap evicts by first insertion, not by age (Finding 2). |

## Findings

1. **Medium. MCP results mask every env value as a secret, even short plain ones. A user can meet it.** `secretValues` (`server/mcp.js:148-152`) takes every non-empty string in the server's `env`, and `maskSecrets` (`server/mcp.js:133-137`) splits on each one. A common config such as `{"DEBUG": "1"}` or `{"NODE_ENV": "production"}` turns every `1` or `production` in tool names, descriptions, keys and call results into `[key]` (`server/mcp.js:650`, `:664`), so `file1.txt` reads `file[key].txt`. The values are already the owner's own config, so this is corruption, not a leak. Smallest fix: mask only values of a minimum length (for example 8) or only under names that look secret (`KEY`, `TOKEN`, `SECRET`, `PASSWORD`), with a test that `DEBUG: "1"` leaves `file1.txt` alone.

2. **Low. The `touchLife` cap can drop a live long hold. Edge-only.** `src/engine/cards.js:1330` deletes the first inserted key. `touchLife.set` on an existing key (`:1329`) does not move it to the end, so a folder touched first and still held can go before a newer, shorter one. Needs more than 48 folders touched inside one hold window.

3. **Low. A queued run that waits more than 30 minutes shows failed, then working. Edge-only.** `src/model/pipeline.js:75-78` ends a queued-only run with `Run expired after inactivity.` once its last frame is older than `RUN_IDLE_MS`. The run is not added to `ended`, so a later `running` frame starts it as normal. A lane held in a long queue flashes red first.

4. **Low. A failed rename now answers 500 instead of writing in place. Edge-only.** `writeFileAtomic` (`server/family.js:106-120`) removes its temp file and throws. Before P829 each save fell back to a direct write. On Windows a transient `EPERM` from a scanner holding the target now fails the save; most callers (for example `server/family.js:757`, `server/endpoints.js:391`) do not catch, so the bridge's generic 500 answers. The old file stays whole, which is the point of the change; the test at `tests/endpoints.test.js` asserts it.

5. **Low. The MCP child env drops proxy and Node settings. Edge-only.** `MCP_RUNTIME_ENV` (`server/mcp.js:45-48`) leaves out `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS` and `SystemDrive`. An `npx` MCP server behind a corporate proxy now fails to start unless the owner copies those into the server's `env`. This is the intended hardening; the docs could say so.

## Checks

- `fetchEndpointModelList` reads at most 4 MiB through the body reader and drops any model entry that holds the key (`server/endpoints.js:270-313`).
- The stdio reader checks each line and the partial buffer against the 8 MiB cap and stops the child (`server/mcp.js`, `tooLarge`). HTTP reads go through the capped reader whenever a body reader exists.
- `createProjectsApi` renames its injected `stat` to `laneStat`, so the async `stat` from `node:fs/promises` is the one used for the path check.
- `run.resume` in `src/model/state.js` acts only when the run is still the agent's current run.
- Hermes `pruneAwaiting` gives the same match as the old skip and frees ended entries.

## Test evidence

`npx vitest run tests/mcp-server.test.js tests/endpoints.test.js tests/projects.test.js tests/storage.test.js tests/live.test.js tests/room.test.js tests/model-picker.test.js tests/dialog-focus-ui.test.js tests/bridge-reviews.test.js tests/orchestrators.test.js` passed 10 files and 388 tests. No test changed, so the count is the same before and after this review. `npm run build` passed. Not verified: undo-the-fix runs for each new test, Finding 1 against a real MCP server, and P831's tests (not in the brief's list).

## The orchestrator's corrections

Verified Findings 1 to 5 against `main`:

- Finding 1 (Medium: `secretValues` masking short/plain env values like `DEBUG="1"`) and Finding 2 (Low: `touchLife` LRU refresh on re-touch) plus adding `SystemDrive` to `MCP_RUNTIME_ENV` (Finding 5) are fixed immediately by the orchestrator (small focused fix before push gate, `OWNER.md` rule 5).
- Findings 3 and 4 are accepted as expected trade-offs (queue-only expiry clears stale queued state and recovers on `running`; `writeFileAtomic` refuses unsafe fallback overwrite).
