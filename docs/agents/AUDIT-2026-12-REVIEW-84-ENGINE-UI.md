# Review 84B: engine, Stage, App and UI merges (P799, P800, P803)

Range `781e8486..33f9a117` on main, first parent. Read: the diff of `src/engine/`, `src/Stage.jsx`, `src/App.jsx`, `src/ui/` and their tests. Reviewer: Claude Code (`claude-opus-5-5`), lane `claude`, brief P806.

Proof run on HEAD, no change: `npx vitest run` on `room`, `room-sound`, `cards-virtual`, `cards-frames`, `cards`, `camera`, `git-tree`, `label-fade`, `stage-snapshot`, `stage-live-files`, `startup`, `assistant-ui` and `transport-orchestrators`: 13 files, 322 tests, all pass. No source was changed to prove a finding; F4 is shown by reading the fake element.

## Findings

### F1. Low. Edge case only. A hidden held card still takes the pointer on its scroll list

`src/engine/cards.js:899-900` sets `pointer-events: none` on the card element at zero opacity. `src/styles.css:5567-5571` gives `.mr-card-items.is-scrollable` an explicit `pointer-events: auto`, which beats the inherited `none`. Failing case: a new folder card with more files than the file limit is held at opacity 0 while its star flies, and is open. The pointer over its invisible list hits `.mr-card`, so the lens hover clears (`room.js:489`), a drag does not start (`camera.js:225`) and the wheel scrolls the invisible card (`room.js:572-576`). It lasts one star flight. Smallest fix: in `paintCardOpacity` also set `card.items.style.pointerEvents = level > 0 ? '' : 'none'`, and assert it in the P799 test in `tests/cards-frames.test.js`.

### F2. Low. A user can meet it. A half-scrolled row draws its outline over the card head

`src/engine/cards.js:1163-1165` and `1250-1255` accept any slot in `(-1, rows)`. A row scrolled two thirds out of the top (slot -0.66) still gets an outline and brackets centred above the first row, so they cover the card head while the DOM row is clipped. The same holds past the last row, where the outline hangs over the footer. Failing case: scroll a card while an agent works on the top visible file. Smallest fix: keep the row only while its centre is inside the list, `slot < -0.5 || slot > rows - 0.5` returns the fallback (centre for `slotPosition`, null for `rowOutline`). The P799 test at `tests/cards-virtual.test.js:125-141` checks a half-row scroll (slot -0.5) and still holds at the edge if the bound is inclusive.

### F3. Low. Edge case only. The Failures panel lets hover reach agents behind it

`src/engine/room.js:489` excludes `.hud, .mr-term, .mr-card, .mr-board, .mr-inspector, .lens-rail` and form controls. `.lens-failures` (`src/Stage.jsx:1652`, `src/styles.css:749-761`, `pointer-events: auto`) sits inside the surface, so its head and the gaps between rows pass the `surface.contains` check and raycast the agents behind the panel. The rows and Clear are buttons and are excluded. Smallest fix: add `.lens-failures` to the selector.

### F4. Test gap. The overlay half of the P799 hover test passes with its fix undone

`tests/room.test.js:340-342` moves over `{ closest: () => {...} }`. The fake surface from `fakeElement` (`tests/room.test.js:86`) has no `contains`, so `surface.contains?.(target)` is undefined and the target is refused by the first clause. Deleting the whole `closest(...)` list in `room.js:489` keeps the test green. Smallest fix: make that target count as inside the lens, for example `roomSurface.contains = (node) => node === target` for the call, so only the selector refuses it.

### F5. Low. Edge case only. A lost pointerup swallows the next click

`src/engine/camera.js:224` now returns on `pointerdown` while `drag.active`. Before P799 a new down reset the drag. If a pointerup never reaches the window (a release outside the window without capture, or a pointerup with an unexpected `pointerId`) and no blur follows, the next down is ignored and its up ends the stale drag with `moved >= 6`, so the click does not pick. `pointercancel` and `blur` cover the common cases. Smallest fix: refuse only a second pointer, `drag.active && event.pointerId !== drag.pointerId`, so the same pointer restarts the drag. `isPrimary === false` already refuses a second finger.

### F6. Low. Edge case only. Live keeps `fixture` while Replay treats it as an explicit choice

`src/App.jsx:64` drops `replay`, `recording`, `tour` and `scale` on the way to Live, but not `fixture`. `src/model/replay.js:9` lists `fixture` in `EXPLICIT_REPLAY`. Failing case: open `?fixture=x&replay`, switch to Live, then back to Replay: the room loads the fixture again instead of the recorded live session (V34), and a reload of Live keeps the stale `fixture`. Smallest fix: add `'fixture'` to the list and one case to the `modeQuery` test in `tests/startup.test.js`.

### Checked and sound

- `stars.js:248-249, 306-312`: launch while paused stays quiet, the first paused frame stops a sounding star once, resume starts a new voice, and `dropAt` still stops on land or cancel. `room.js:1929` `stopRoom()` on dispose stops room voices and one-shots, not music; the room is rebuilt on `agents` change, which cuts at most a short beep.
- `cards.js:767` footer clamp: `.mr-card-more` is 22 px with only side margins, so the bound is the real scroll height.
- `gitTree.js:447-453`: disposing before swapping attributes frees the old GPU buffers; a second dispose in `dispose()` is harmless.
- `labelFade.js:21`: the held title gets the 5 percent band against the lower pair and no flicker remains at equal distance.
- `Stage.jsx:476-485, 1303`: `resetLive` clears the parser, then run state, then syncs the room before the notify. `pathsKey` changes on a rename because `dropFile` bumps `fileVersion`, and the live snapshot re-renders each second, so the folder Inspector refreshes.
- `LaneConversation.jsx:601-605`: a draft typed during the send is kept, and a lane switch still clears the draft (`:414-417`). By design, a send to a running run keeps the sent text if the owner picked another run of the same lane during the send.
- `Assistant.jsx:106, 134-135`: matches `hudKeyBlocked` in `Hud.jsx:93-94`.
- `Transport.jsx:250-258`: the document listener runs before the Stage window listener, so `stopPropagation` keeps Stage from also parking the room.
- Every other new test fails with its fix undone, by reading: camera (right button picks), cards-frames (occluder stays visible), cards-virtual (12 items ignore scroll; footer clamp), cards (old clamp to last row), git-tree (no dispose event), room-sound (voice while paused; no `stopRoom`), label-fade (`500/501`), stage-live-files, startup, assistant-ui and transport.

## Grades

- P799: B+. All six fixes are right; one test half is hollow (F4), and F1, F2, F3 and F5 are small edges around the new code.
- P800: A-. Correct and tested; misses `fixture` (F6).
- P803: A. Correct, matches the house patterns, tests fail with the fixes undone.

## Proposed briefs

**P809. Review 84B F1 to F5: card hit testing and outline bounds, Failures hover, camera restart and hover test (MachineRoom).** 1. F1: in `paintCardOpacity` also set `card.items.style.pointerEvents`; extend the held-card test in `tests/cards-frames.test.js`. 2. F2: in `slotPosition` and `rowOutline` drop a row whose centre is outside the list (`slot < -0.5 || slot > rows - 0.5`); add a case in `tests/cards-virtual.test.js` that scrolls two thirds of a row and expects the fallback. 3. F3: add `.lens-failures` to the hover selector in `src/engine/room.js:489`. 4. F4: in `tests/room.test.js` make the overlay target pass `surface.contains` so only the selector refuses it, and add a `.lens-failures` case. 5. F5: in `src/engine/camera.js` refuse a down only for another `pointerId` while dragging; add a case in `tests/camera.test.js` where a lost pointerup is followed by a down and up that picks. Each new assertion fails with its fix undone. Do not edit `docs/agents/CHANGELOG.md`. Run those four test files, `npx vitest related --run` on the changed sources and `npm run build`. Files: src/engine/cards.js, src/engine/room.js, src/engine/camera.js, tests/cards-frames.test.js, tests/cards-virtual.test.js, tests/room.test.js, tests/camera.test.js.

**P810. Review 84B F6: Live drops the fixture parameter (MachineRoom).** In `modeQuery` (`src/App.jsx:64`) also delete `fixture` on the way to Live, and add a case to the `modeQuery` test in `tests/startup.test.js` that fails with the fix undone. Do not edit `docs/agents/CHANGELOG.md`. Run `npx vitest run tests/startup.test.js`, `npx vitest related --run src/App.jsx` and `npm run build`. Files: src/App.jsx, tests/startup.test.js.

## The orchestrator's corrections

I verified F1 to F6 against the files on `main` and accept all six items:

- F1 to F5 (`cards.js` opacity pointer-events and virtual-row bounds, `room.js` `.lens-failures` hover exclusion and overlay `contains` test fix, `camera.js` same-pointer restart) are briefed as **P809** on `claude2`.
- F6 (`src/App.jsx` `modeQuery` deleting `fixture`) is briefed as **P810** on `claude` (the lane allowed to edit `src/App.jsx`).
