# Review 113: browser changes since 2026-12-01

Reviewed the named browser changes through `e0e86e3b`, assuming one live room can remain open for hours and recover after a disconnect. Review 112 covers full-tree retention and is not repeated here. The December engine, UI and focus audits and the limits were checked for prior findings.

| High | Medium | Low |
| ---: | ---: | ---: |
| 0 | 1 | 1 |

## Medium

1. **A stream reset gives old history the time of the last activity before the reset.** `src/model/pipeline.js:98`, `src/model/pipeline.js:102`, `src/model/pipeline.js:247`, `src/Stage.jsx:490`, `src/live/livePlayer.js:130`, `src/model/laneStarter.js:93`. `pipeline.reset()` clears its feed clock but leaves `lastTime` in place. A gap or bridge restart can reset a live room and replay retained frames older than the last frame the page saw. `finalise` clamps those historical activities to the old `lastTime`, so their distinct times collapse. For example, a lane that really ended more than ten minutes before the last pre-reset activity can look recently finished and keep its starter session eligible for the top seat. A fresh page processes the same retained frames at their original times. This can happen after an ordinary gap when retained history includes older completed work. An in-memory probe set the last activity to 12:00, reset, and saw an 11:00 frame emitted at 12:00. The actual seat was not checked in a browser. `ROOM.md:30` says a lane starter stays eligible for ten minutes after its lane ends, which this path can contradict.

## Low

2. **The roster documentation omits the in-flight poll guard.** `docs/agents/architecture/ROOM.md:30`, `src/Stage.jsx:1125`, `src/Stage.jsx:1132`, `src/engine/room.js:1963`. ROOM says every roster poll drops a frame-made view absent from the list. When the view was made after that poll started, the revision guard deliberately keeps it until a later poll. A reader using the sentence to reason about roster recovery gets the wrong result. This is a documentation error in a normal poll and frame ordering, with no separate runtime failure established.

## Coverage and limits

Finished the December changes in `src/model/pipeline.js`, `src/model/state.js`, `src/model/fileIndex.js`, `src/engine/room.js`, `src/engine/cards.js`, `src/engine/agents.js`, `src/engine/labelFade.js`, `src/engine/camera.js`, `src/live/bridge.js`, `src/ui/FamilyTree.jsx`, `src/ui/ModelPicker.jsx` and `src/ui/dialogFocus.js`. Traced their relevant callers and cleanup, reset, focus and stream paths. Checked the relevant contracts in `ROOM.md` and `LIVE.md`. This was a source review, not an exhaustive browser or GPU measurement. No test suite or visual check was run.

## Proposed briefs

- **Reset the pipeline's activity clock (1).** Clear or rebase the activity time when a stream reset begins, while preserving ordering within the replacement history. Check an old completed lane, a newer pre-reset frame and the resulting starter eligibility against a fresh pipeline and room state. Add a focused regression test that fails before the fix. Files: `src/model/pipeline.js`, `tests/live.test.js`. Does not require `src/Stage.jsx` or `src/App.jsx`.
- **Correct the roster poll sentence (2).** Say that a poll drops absent frame-made views that existed when that poll began, while a later frame-made view survives that answer. Files: `docs/agents/architecture/ROOM.md`. Does not touch `src/Stage.jsx` or `src/App.jsx`.
