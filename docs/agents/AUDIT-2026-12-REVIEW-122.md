# Review 122: browser UI over a long live session

| High | Medium | Low |
| ---: | ---: | ---: |
| 0 | 1 | 2 |

Reviewed the browser UI and live paths on main at `46cc076c`, excluding the known limits and reviews 112, 113 and 114. This is a source review; no tests or browser measurements were run.

## Medium

1. **A full live log stops the lane conversation from refreshing while a run continues.** `src/ui/Hud.jsx:773`, `src/ui/LaneConversation.jsx:527`, `src/Stage.jsx:1338`, `src/model/log.js:5`. Leave a busy room open until its live log reaches 200 entries, then open a running lane conversation and let the lane produce more output: the rolling log changes but its length stays 200, so the conversation effect sees no new `tick` and does not read the new output until another trigger such as the run ending or a selection change. Fix: pass a changing activity revision instead of the capped log length and test refresh after the log fills.

## Low

2. **Sent lane messages accumulate and finished statuses are polled again.** `src/ui/Hud.jsx:184`, `src/ui/LaneConversation.jsx:534`, `src/ui/LaneConversation.jsx:562`, `src/ui/LaneConversation.jsx:609`. Send messages to running lanes over many runs without reloading the room: each message and its text remains in the shared page state, and while a selected run is active every non-missing message for it gets a status request every five seconds even after its status has settled. Fix: bound retained messages and stop polling terminal statuses while keeping the visible history useful.

3. **A hidden room keeps making periodic and notice-driven requests.** `src/Stage.jsx:975`, `src/Stage.jsx:1017`, `src/Stage.jsx:1052`, `src/Stage.jsx:1090`, `src/Stage.jsx:1144`, `src/Stage.jsx:1241`, `src/ui/OrchestratorChat.jsx:450`, `src/ui/OrchestratorChat.jsx:521`, `src/ui/useBridgeHealth.js:39`. Open a live room with a conversation, hide its browser tab for hours and keep the project busy: these timers and notice callbacks still fetch room data and chat, including team reads, because they do not check visibility; browser timer throttling can reduce the frequency but does not stop the requests. Fix: pause background reads while hidden and refresh on visibility return, preserving stream recovery and the latest room state.

## Proposed briefs

- **Keep live lane conversations refreshing after the log fills (1).** Use an activity revision that changes after the log cap and test a running conversation across the cap. Files: `src/Stage.jsx`, `src/ui/Hud.jsx`, `src/ui/LaneConversation.jsx`, focused tests.
- **Bound sent messages and status reads (2).** Limit shared sent-message retention and poll only statuses that can still change, with focused tests across runs and settled messages. Files: `src/ui/Hud.jsx`, `src/ui/LaneConversation.jsx`, focused tests.
- **Pause hidden-tab polling (3).** Pause periodic and notice-driven reads when hidden, then refresh on return; test both the room and open conversation paths. Files: `src/Stage.jsx`, `src/ui/Hud.jsx`, `src/ui/OrchestratorChat.jsx`, `src/ui/LaneConversation.jsx`, `src/ui/Inspector.jsx`, `src/ui/RepositoryPanel.jsx`, `src/ui/useBridgeHealth.js`, focused tests.

## Orchestrator's grading

Read back against main at `46cc076c`.

- Finding 1 holds. `src/ui/Hud.jsx` passes `tick={log.length}` at three places, and `appendLiveLog` in `src/model/log.js` caps the log at `LIVE_LOG_LIMIT` (200), so once the log is full the length stops changing and the running conversation's refresh effect in `src/ui/LaneConversation.jsx` no longer fires on new activity. Medium, brief P977.
- Findings 2 and 3 are Low and listed in `architecture/LIMITS.md`.
- Part one of finding 3 is fixed by P1028: `src/ui/pageVisibility.js` adds `pageHidden` and `onPageVisible`, and `src/ui/useBridgeHealth.js` and the timer and notice reads of `src/ui/OrchestratorChat.jsx` (lines 346, 452 and 524 on main) skip reads while hidden and read once on return. Part two is fixed by P1029: `pollWhileVisible` in `src/ui/pageVisibility.js` runs the ladder, family, git, network, roster and costs reads in `src/Stage.jsx`, so their timers and notices make no request while hidden and each reads once on return. Finding 3 is fixed.
