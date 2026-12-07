# Review 112: browser changes since 2026-12-01

Reviewed the browser tree recovery and model paths on main through `b3717cc3`. The scenario assumes one live room kept open while the project changes. This is a partial review: the remaining named browser paths and all December audits were not checked in full.

| High | Medium | Low |
| ---: | ---: | ---: |
| 0 | 1 | 0 |

## Medium

1. **A full tree recovery keeps touched files that are no longer in that tree.** `src/Stage.jsx:1340`, `src/Stage.jsx:1343`, `src/live/livePlayer.js:97`, `src/live/livePlayer.js:102`. A lane reads `old/a.js`, then the file is removed while the page is disconnected. A full tree recovery supplies a snapshot without it. The player keeps the file because it has a read count, while the parser index is replaced by the snapshot. The room can still show the old file and its folder even though a fresh page with the same tree does not. Repeated gaps and recoveries with distinct touched files can retain more stale entries. This can occur during an ordinary disconnect followed by a full recovery, though it requires a touched file to disappear during the gap. The player's retention rule predates December, but the December recovery path uses full snapshots at historical tree boundaries. A direct player probe retained both `old/a.js` and `new/b.js` after replacing the tree with only `new/b.js`. The visual result was not checked in a browser.

## Proposed briefs

- **Reconcile the live room with full tree snapshots (1).** Remove paths absent from the authoritative snapshot once active work no longer holds them, and retain any desired historical counts separately from the displayed tree. Check a touched and then removed file across a disconnected full recovery, a file held by active work, and a returned file. Compare the recovered room with a fresh room at the same tree. Files: `src/live/livePlayer.js`, its focused tests, and `docs/agents/architecture/LIVE.md` if its contract needs clarification. Does not require `src/Stage.jsx` or `src/App.jsx`.
