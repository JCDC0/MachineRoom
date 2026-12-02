# P791. December 2026 engine and UI audit

MachineRoom puts live and recorded agent work into a 3D lens with a browser HUD. I reviewed the client paths at `63d87f1a` for a desktop room at 1280 by 800 or wider, including a long live session and large folder cards. Sound lives in `src/ui/sound.js` and the music modules under `src/ui/`. There is no `src/sound/` in this checkout.

## Medium

1. **Pointing at an agent's shape never favours its labels.** Medium, a user can meet it. `src/engine/room.js:465-503` accepts a shape hover only when the event targets the WebGL canvas. The canvas is in the overlay at `src/Stage.jsx:1609-1610`, and `src/styles.css:841-843` makes that layer and its canvas transparent to pointer events. Point at a lane whose callout has folded in a crowded hub. The browser targets a layer beneath the canvas and the room clears its hover. Pointing at an existing callout still works. Raycast over the empty lens surface and exclude interactive overlays. Keep the canvas transparent to input.

2. **Traces and touch stars aim at the wrong row after a scroll.** Medium, a user can meet it. `src/engine/cards.js:1152-1167,1242-1258` reads scroll only for virtual lists. A 12-file folder with four visible rows scrolls normally, but after scrolling four rows, the now visible fifth file still maps to the bottom row. Virtual lists also subtract fractional scroll from world Y, so a trackpad scroll moves the trace the opposite way until it jumps a full row. Use the same scroll-adjusted row position for both list sizes and both geometry queries. Map rows outside the visible window to the existing card fallback and skip their outlines.

3. **A live reset leaves old calls glowing in the room.** Medium, a user can meet it. `src/Stage.jsx:1292-1296` clears the parser and the player run state on a bridge reset. The room still holds its satellite call and animation state, which `src/engine/room.js:578-601` clears on a room reset. Disconnect during a browser or MCP call and reconnect after the finish fell out of the kept frames. If the replacement history has no end for that call, its satellite keeps glowing with no live work. Reset the room after clearing the player and before applying replacement frames.

4. **A lane send can erase the next draft.** Medium, a user can meet it. `src/ui/LaneConversation.jsx:589-605,881-896` leaves the text box editable during send and clears it when the earlier request succeeds. Send a message to a running lane and type the next one before the bridge answers. The second draft disappears. Use the same conditional clear as main chat at `src/ui/OrchestratorChat.jsx:737-745`. Clear only the draft that was sent and still belongs to that selection.

5. **Refreshing Live can reopen the recording the user just left.** Medium, a user can meet it. `src/App.jsx:61-67,167-171` removes `replay` when switching to Live but leaves `recording`, `tour` and `scale`. Startup treats those as replay selectors at `src/startup.js:64-67`. Open a named recording with a saved live bridge, click Live, then refresh. The recording opens again. Remove the replay selectors on the transition to Live while keeping the bridge address.

6. **Pausing a flying star leaves its tone playing.** Medium, a user can meet it. `src/engine/stars.js:298-305` holds the visual age at speed zero and still refreshes audio every frame. It also sends an infinite remaining duration. `src/ui/sound.js:610-620,875-900` keeps refreshing the already started voice. Enable Beeps and pause while an audible star is in flight. The stationary star can keep sounding until the replay resumes or the page hides. Stop the voice on pause and skip flight audio at zero speed while keeping the star. Start its voice again when playback resumes.

7. **Right click can pick, and an interrupted drag can keep turning the camera.** Medium, a user can meet it. `src/engine/camera.js:223-248,263-268` arms on any pointer down and only ends the drag on pointer up. Right click an agent and it opens the inspector along with the browser menu. If the OS or browser cancels a drag, the next pointer move can rotate the room with no button down. Accept only a primary press, track its pointer ID, and clear the drag without picking on cancellation or window blur. Remove those listeners on dispose.

8. **A folder rename leaves the old path in the Inspector and assistant.** Medium, a user can meet it. `src/Stage.jsx:743-765,1314-1318` keys both path caches on file and directory counts. Keep a folder Inspector open and rename an untouched file within that folder. A single tree update adds the new path and removes the old one with both counts unchanged. The Inspector still lists the old name, and the assistant can miss the new one if its cache was already built. Key both caches on tree changes and refresh the Inspector when a tree update changes paths with equal counts.

## Low

9. **A fully hidden card still blocks clicks and cuts holes in the scene.** Low, a user can meet it. `src/engine/cards.js:401,553-556,896-908,1038-1047` adds a depth-writing mesh and sets only the DOM opacity while a new card waits for its creation trace. `src/styles.css:5252-5258` leaves card hit testing enabled. If the new card projects in front of another object, that area can hide part of the object or intercept the click while the card is absent from view. Disable the depth mesh and DOM hit testing at zero opacity. Keep the card's position for the trace and restore both when it appears.

10. **The large-folder overflow count cannot be scrolled into view.** Low, a user can meet it. `src/engine/cards.js:742-769` appends the overflow footer but clamps `scrollTop` to the height of file rows alone. For 2,500 direct files, the card shows up to 2,000 and adds a `+ 500 more` footer. Scrolling to the bottom snaps back by the footer height, which `src/styles.css:5558-5564` sets to 22 pixels. Include the footer in the scroll limit and keep its position outside the row index.

11. **Clearing the Git tree discards live buffer references before freeing them.** Low, a user can meet it. `src/engine/gitTree.js:447-451,466-470` disposes geometry before replacing attributes in a rebuild, but `empty()` replaces the attributes first. Three's geometry disposal frees the attributes attached at disposal time. Open a live Git project, lose one Git read, then recover. Stage passes null on the failure at `src/Stage.jsx:1013-1022`. A rendered tree's old line and point buffers miss explicit release. Repeated outages can repeat the loss while the room is open. Dispose both geometries before swapping or clearing attributes in `empty()`.

12. **The assistant can take focus away from a modal.** Low, a user can meet it. `src/ui/Assistant.jsx:102-135` handles slash and schedules input focus without checking for an open dialog. In a replay, open Keyboard Shortcuts and press slash while its Guide or Close button has focus. The assistant opens and moves focus outside the Help dialog. Use the same dialog guard as the HUD and check again before the delayed focus.

13. **Escape from the Agents list also clears the room selection.** Low, a user can meet it. `src/ui/Transport.jsx:247-269` closes the list on Escape without consuming the key or restoring focus. Inspect a lane, open Agents, Tab into a lane row, then press Escape. The selected row unmounts, and the Stage Escape handler at `src/Stage.jsx:98-113` also closes the inspector or parks the room. Consume Escape when focus is in the list or on its toggle and return focus to the toggle.

14. **A disposed room can finish scheduled notes on the next screen.** Low, edge case only. `src/engine/room.js:1923-1958` stops whirs and disposes stars but omits the `stopRoom()` call it uses on reset. `src/ui/sound.js:858-872,902-916` schedules notes in a page-wide sound engine. Switch to Replay during a multi-note room effect. The trailing note can still play after the lens closes. Stop room audio on dispose. Leave the separate music output playing.

## Verification

The existing card, room sound and dialog focus test files passed, with 26 tests across three foreground runs. In-memory Node probes reproduced the non-virtual scroll mismatch, right-click picking, camera movement after `pointercancel`, Git attribute replacement before disposal, the recording URL reopening in replay, and repeated flight audio callbacks at speed zero. The Git probe checked disposal events. Measuring GPU use, checking real browser hit targets and focus, and listening to the sound remain for the orchestrator. The audit excluded Review 82 findings 1 to 4 and the settled design choices.

## Proposed briefs

**Room hover and audio.** Fix 1, 6 and 14. Test hover on the actual bare lens target, a paused star that stays drawn without sounding, and disposal while notes are pending. Check a crowded room by eye at 1280 by 800. Files: `src/engine/room.js`, `src/engine/stars.js`, `tests/room.test.js`, `tests/room-sound.test.js`.

**Folder card position and visibility.** Fix 2, 9 and 10. Test integer and fractional scroll in both list sizes, an unrevealed card, and the footer at the very bottom of a large folder. Files: `src/engine/cards.js`, `tests/cards-virtual.test.js`, `tests/cards-frames.test.js`.

**Live Stage reset and path caches.** Fix 3 and 8 in the Stage lane. Test a reset without a matching call end and a same-count path replacement with a warm cache. Files: `src/Stage.jsx`, `tests/stage-snapshot.test.js`, `tests/stage-live-files.test.js`.

**Lane draft during send.** Fix 4. Hold the reply open in a test and check that a new draft survives when it resolves. Files: `src/ui/LaneConversation.jsx`, `tests/lane-send.test.jsx`.

**Live URL when leaving replay.** Fix 5 in the App lane. Check that the updated URL chooses Live on reload after a named recording, the tour and a scale replay. Files: `src/App.jsx`, `tests/startup.test.js`.

**Camera pointer lifetime.** Fix 7. Test a right click, cancellation and a normal primary click. Files: `src/engine/camera.js`, `tests/camera.test.js`.

**Git tree buffer release.** Fix 11. Check that the disposal handler sees the old line and point attributes when the tree clears. Files: `src/engine/gitTree.js`, `tests/git-tree.test.js`.

**Assistant modal focus.** Fix 12. Open a modal and test slash with focus on one of its buttons, then check that slash still opens the assistant after it closes. Files: `src/ui/Assistant.jsx`, `tests/assistant-ui.test.js`.

**Agents list Escape.** Fix 13. Close from a focused row and check that focus returns to the toggle and the room's Escape action stays idle. Files: `src/ui/Transport.jsx`, `tests/transport-orchestrators.test.js`.
