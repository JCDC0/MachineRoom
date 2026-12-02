# Review 87A of P821, P822, P824, P825 and P826

P827, Claude Code (Opus 5.5), 2026-12-03. Reviewed the Wave 3 merges in `1d3338d2..a02a8145`: `261bd028` (P821), `19870211` (P822), `fa2d780b` (P824), `a66110fb` (P825) and `2e8ba7d4` (P826). P823 is left to Review 87B.

Severity counts are 0 High, 2 Medium and 4 Low.

| Merge | Grade | Result |
| --- | --- | --- |
| P821 | A | All four items match the brief. `resolveBatchShim` uses `win32.join` and `win32.dirname`, `makeRepo` sets a local identity, CI builds before `npm test`, and the OpenCode case now skips only on `ENOENT` and throws any other spawn error. Not run on Ubuntu here. |
| P822 | A- | Every item in the brief is done and each new test fails with its file undone. Finding 1 below is a gap the brief's file list left open, not a defect in the merge. Findings 4 and 6 are small. |
| P824 | B+ | Every item is done and each test fails with its file undone. The focusout close in ModelPicker can close the picker on a click inside it (Finding 2), and a non-trapping dialog on the stack turns off the trap of the modal around it (Finding 3). |
| P825 | A | The four files hold zero em dashes. Spot checks hold: the ORCHESTRATOR.md section names, the two-hour open-run expiry (`4 * RUN_IDLE_MS`), the 1,000 caps and the recorder's 20,000 frames and 20 MiB. |
| P826 | A | The six files hold zero em dashes. Spot checks hold: 12 idle MCP nodes, the 30-minute open-call hold and 30-second quiet close in `server/claude-sessions.js`, the 30-second lock check in `server/lanes-source.js`, the exported `modeQuery` and its test, the 400,000 context cap in `scripts/mr-agent.mjs` and one `label-fade.test.js` line. |

## Findings

1. **Medium. Review reads still let a repository's fsmonitor hook run. A user can meet it.** P822 disabled `core.fsmonitor` only in `server/index.js` (`:52`, `:162`, `:203`, `:257`), as its brief said. `GET /api/control/reviews` still runs `git status --porcelain` in every lane worktree with no `-c core.fsmonitor=false` (`server/reviews.js:775`, through `defaultGitRunner` at `server/reviews.js:107`), and so do the merge checks (`server/reviews.js:145`, `:206`, `:761`, `:851`, `:871`, `:964`, `:984`) and the restricted sub scope check (`server/orchestrators.js:185`). Lane worktrees share the main repository's config, so the hook from Security Finding 2 runs as soon as the owner opens Reviews on such a project. The scripts already pass the flag (`scripts/review-lane.mjs:54`, `scripts/merge-lane.mjs:102`, `scripts/worktrees.mjs:196`). Same reach as the audit: a locally owned repository that arrived with its `.git/config` intact.

2. **Medium. ModelPicker can close on a click inside its own popover. A user can meet it; not seen in a browser.** The new `onBlur` at `src/ui/ModelPicker.jsx:417` closes when `relatedTarget` is outside the root. Nothing between the search input and the root is focusable except the buttons: the group label (`:502`), the `No models found.` note, the row padding around the buttons and the popover itself (`:449`) are not. A mouse down there moves focus to the body, so `relatedTarget` is null and the picker closes. Safari on macOS does not focus a button on click at all, so a row click there closes the picker before `pick` runs. The jsdom tests cannot show this, because jsdom moves no focus on a mouse down. Smallest fix: `tabIndex={-1}` on the popover so a click inside it keeps focus in the root, with a test that blurs the input to the popover and expects it to stay open.

3. **Low. A non-trapping dialog on the stack turns off the trap of the modal it sits in. Narrow width only.** `src/ui/dialogFocus.js:24` pushes every container, including `trap: false` ones, and `:48` lets only the top one trap Tab. RepositoryPanel's confirm (`src/ui/RepositoryPanel.jsx:40`) uses `trap: false` and lives in the Sidebar, which the mobile Sessions modal renders (`src/ui/Hud.jsx:1303`). While that confirm is open, Tab leaves the `aria-modal` Sessions overlay. The confirm's capture Escape handler (`src/ui/RepositoryPanel.jsx:42-50`) also stops every Escape on the page while it shows, even when focus has moved on. Smallest fix: push only trapping containers, or have the Tab check skip `trap: false` entries.

4. **Low. Other path routes still answer 500 on bad percent encoding. Edge-only.** P822 guarded endpoints and family, which the audit named. `server/harness-models.js:491`, `server/orchestrators.js:1746`, `:1827`, `:1846`, `:1860`, and `server/teams.js:230` and `:322` still call `decodeURIComponent` bare, so `%E0` in the path gives the bridge's generic 500. `decodePathPart` (`server/family.js:27`) can cover them.

5. **Low. An MCP server that dies mid-call reports that it could not start. Edge-only.** `server/mcp.js:415` maps a `child.stdin` error to `MCP_START_PROBLEM` (`The MCP server could not be started.`). An `EPIPE` after a server exits during a session is a stop, which `MCP_STOPPED_PROBLEM` says.

6. **Low. The docs do not describe P822's new behaviour. Not user-facing.** No file under `docs/agents/architecture/` mentions that the bridge's Git reads turn off `core.fsmonitor`, that `stop()` destroys sockets after 2 seconds, that a second `POST /api/projects/open` answers 409 while a switch runs (`server/projects.js:417`), that a project is recorded only after the switch succeeds, that stdio MCP servers start in the project root and stop with the bridge, that MCP HTTP refuses redirects, or that archive checks the recordings folder's real path. `CODE.md:116` lists the projects route without the 409.

## Checks

- Each new test fails with its fix undone. With the file from before the merge restored: `server/storage.js` fails 4 storage tests, `server/mcp.js` 19 MCP tests, `server/projects.js` 1, `bin/machine-room.mjs` 5 launcher tests, `server/index.js` 4 bridge tests, `server/endpoints.js` with `server/family.js` 1, `src/ui/ModelPicker.jsx` 6, `src/ui/Hud.jsx` 1, `src/ui/dialogFocus.js` 1, `src/ui/RepositoryPanel.jsx` 2, `src/ui/Notice.jsx` 2, `src/ui/Guide.jsx` 2 and `src/styles.css` 1. Every file was restored after each run. P821's test-only changes were not undone.
- The project switch holds together. `start()` records the project only after `listen`, a failed candidate is stopped before the old root restarts on the same port, `stop()` is memoized so a second call waits on the first, and `shutdown` waits for a switch in flight.
- Archive verification checks the real recordings folder and the file's `dev` and `ino` again just before `unlink`. A swap between that check and the unlink is still possible, which needs a local writer racing the owner.
- The `switch` and `branch --` exceptions in `bridgeGitRunner` (`server/index.js:55`) are writes the owner asks for, and Git runs repository hooks on them anyway.
- The `detached` spawn on POSIX (`server/mcp.js:400`) was not in the brief; `killTree` needs it to stop the process group.
- Every removed CSS class has no use left in `src/`, and `.mr-side-switch*`, `.mr-family-vline` and `.mr-family-hline` remain.

## Test evidence

`npx vitest run` on the 17 files named by the P821, P822, P824 and P825 briefs passed 629 tests. No test file changed, so the count is the same before and after this review. `npm run build` passed. Not verified: CI on Ubuntu, and Finding 2 in a real browser.

## Proposed briefs

- **Turn off fsmonitor on the review and scope Git reads.** Prefix `-c core.fsmonitor=false` in `defaultGitRunner` of `server/reviews.js` and in `gitText` of `server/orchestrators.js`, and add one test each that checks the flag. Files: server/reviews.js, server/orchestrators.js, tests/reviews.test.js, tests/orchestrators.test.js.
- **Keep ModelPicker open on clicks inside it.** Give the popover `tabIndex={-1}` and add a test that a blur to the popover keeps it open. Files: src/ui/ModelPicker.jsx, tests/model-picker.test.js.
- **Leave non-trapping dialogs off the trap stack.** Push only `trap: true` containers in `useDialogFocus`, and add a test with a non-trapping dialog inside a trapping one. Files: src/ui/dialogFocus.js, tests/dialog-focus-ui.test.js.
- **Small server and doc follow-ups.** Use `decodePathPart` in the routes of Finding 4, map an MCP stdin error to `MCP_STOPPED_PROBLEM`, and add the P822 behaviour of Finding 6 to `CODE.md` and `LIVE.md`. Files: server/harness-models.js, server/orchestrators.js, server/teams.js, server/mcp.js, the matching tests, docs/agents/architecture/CODE.md, docs/agents/architecture/LIVE.md.

## The orchestrator's corrections

Verified Findings 1 to 6 against `main` and accepted all six items:

- Medium Findings 1 and 2 (`core.fsmonitor=false` in `server/reviews.js` and `server/orchestrators.js`; `ModelPicker.jsx` popover `tabIndex={-1}` so interior clicks keep focus inside root) plus Low Findings 3 to 6 (non-trapping dialogs off `dialogFocus` trap stack, `decodePathPart` across remaining routes, `child.stdin` error mapped to `MCP_STOPPED_PROBLEM`, and P822 behaviour documented in `CODE.md`/`LIVE.md`) are queued for the immediate Review 87 fix batch together with Review 87B Findings 1 to 5.
