# Review 89 of P836, P837 and P837b

P838, 2026-12-03. Reviewed main at `fa57a313` against `8d180586` and read P837 separately against the first parent of `6715177b`. P837 is already in the requested range's base. The P836 room and pipeline merge is `7e240f29`. Its Stage wiring landed in `fa57a313`.

Severity counts are 1 High, 8 Medium and 2 Low.

| Brief | Grade | Result |
| --- | --- | --- |
| P836 | B- | Full snapshots replace the indexes used by active parsers. Replay seeks add and remove frame-discovered lane views. Partial tree updates can lose paths, sustained path churn rebuilds the whole index, and a live reset can restore a removed lane. |
| P837 | A- | The 4 MiB cap includes pinned frames and holds after descriptor repair. The history now counts every retained payload twice on the hot path. |
| P837b | D | Existing endpoint records inherit their saved origin. The edit and refresh flows have approval gaps, SSE can loop or resume with empty run state, and archive moves can pin a replacement month or leave a duplicate after retry. |

## Findings

1. **High. A large project can stay in an SSE reconnect loop.** `server/index.js:588`, `server/index.js:1201`, `server/index.js:2160`, `src/live/bridge.js:65`, `src/live/bridge.js:82`. When a bridge restart makes a page's tree cursor stale, `/events` sends a full tree as one write. The new cap rejects any single write over 8 MiB, even with an empty queue and a writable socket. Native EventSource reconnects to the same URL with the same stale tree cursor, so it receives another reset and falls off the live feed again. In a probe, a folder-shaped tree with 200,000 synthetic paths serialized to 11,288,993 bytes and the writer ended the response before writing the tree. The previous writer admitted a single large write.

2. **Medium. An overload reset can clear a run whose continuation is still in history.** `server/index.js:555`, `server/index.js:1061`, `server/index.js:2110`, `server/index.js:2128`, `src/live/bridge.js:92`, `src/Stage.jsx:476`. Suppose the page already received a lane's run start and an open tool call. It stalls while the bridge still holds a contiguous set of frames after its last received ID. The drop sends a reset event with no SSE `id` field. Stage clears the parser and run state. EventSource keeps its native last event ID and the bridge sends only frames after it. The page can show a still-running lane as idle and lose the open call. For example, the resumed tail may only finish that call, so it has no start frame to rebuild the run. The writer test checks receipt of the reset string and leaves this reconnect path uncovered.

3. **Medium. The endpoint editor cannot approve an address change.** `src/ui/EndpointsPanel.jsx:323`, `src/ui/EndpointsPanel.jsx:740`, `server/endpoints.js:482`. Edit a saved keyed Custom endpoint to a different HTTPS origin and confirm the new address. The form sends `confirmed: true`, so the bridge answers 400 asking for `approveOrigin: true`. The form has no way to give that approval. The old record and its key stay usable at the old address. An edit to the path on the same origin still works.

4. **Medium. Approving a slot for two origins blocks ordinary saves at both.** `server/endpoints.js:476`, `server/endpoints.js:484`, `src/ui/EndpointsPanel.jsx:449`. With two approved endpoints sharing a slot, the `some` check finds the other origin on every save, including one that keeps the endpoint's own approved origin and slot. Refresh Models can fetch its list successfully and then fail to save it. Upgraded records that already shared a slot across origins have the same problem. A probe using slot names alone got 200 for the first endpoint, 200 when the second was explicitly approved and 400 when the first was saved again with no connection changes.

5. **Medium. The archive can pin a different month from the one it verified.** `server/storage.js:224`, `server/storage.js:238`, `server/storage.js:313`, `server/storage.js:915`, `server/storage.js:875`. The month check returns a path and a later loop takes its identity. If the month is replaced by a link to another month between those steps, `stat` records the other month's identity. The later identity checks pass and containment only asks whether the file is somewhere inside the archive. The move can then remove the source and report success under the original month even though the file went into a different one. The current month-swap test changes the directory after the identity has already been saved.

6. **Medium. Renaming an archive month during a move can leave two archived entries after retry.** `server/storage.js:841`, `server/storage.js:869`, `server/storage.js:887`, `server/storage.js:945`. If the month is renamed just after the link is created and a fresh empty month takes its place, both verification and cleanup look at the now-empty path. The source stays, and the link in the renamed month stays too. The move is reported as skipped. Retrying archives the source in the fresh month, leaving two entries. A temporary-file probe reproduced `ENOENT` on the first move and the same inode under both month names after retry.

7. **Medium. Tree delta additions count against the learned-path limit.** `src/Stage.jsx:1303`, `src/Stage.jsx:1321`, `src/model/pipeline.js:248`, `src/model/pipeline.js:278`. A delta that adds `added/only-delta.js` puts it in the same list as paths inferred from tool touches. A stream reset drops that list. Enough later touches also evict the file while it is still on disk. The bridge can already be at the page's tree version, so it has no reason to send the file again. A bare `only-delta.js` then stops resolving to its real path. A probe confirmed resolution before reset and the bare name afterward. Delta removals also reach only the player, so a removed file can still win or make a basename lookup ambiguous until a full tree arrives.

8. **Medium. Each new learned path can rebuild the base index once the cap is full.** `src/model/pipeline.js:260`, `src/model/pipeline.js:271`, `src/model/fileIndex.js:47`. Once the tail reaches 2,000 entries, each new path slices both base arrays. `appendPaths` immediately indexes the new arrays, including every base file. This happens inside the live frame handler. With a synthetic 40,000-file base, 60 single-path additions took about 1.2 seconds in Node on this machine. A burst of tool output can keep the page busy rebuilding the same base index while frames and input wait.

9. **Medium. The first live reset can restore a lane the roster already removed.** `src/model/state.js:288`, `src/engine/room.js:628`, `src/engine/room.js:1605`, `src/engine/room.js:1963`, `src/Stage.jsx:457`, `src/Stage.jsx:1119`. A frame-discovered lane gets a descriptor on its state entry. A later authoritative roster refresh can remove the view while leaving that state entry. The first SSE reset reuses the live state object, sets the lane idle and runs the new reconciliation. It sees the old descriptor and creates a view for the omitted lane again, even when replayed frames no longer mark it visible. The next roster refresh can remove it again. Live mode has no seek (`src/live/livePlayer.js:127`). The two seek directions covered by the new tests use the replay player.

10. **Low. Dropping a stream can hold its discarded queue for two more seconds.** `server/index.js:555`, `server/index.js:562`, `server/index.js:585`. Removing the writer state from the WeakMap leaves the `drain` closure holding the pending strings. The destroy timer also keeps the response alive, even if the reset has already flushed and the connection has closed. Several slow tabs dropping together can keep nearly one queue cap per response until the timers run. The focused suite checks that a stalled response ends and manually destroys its test socket. It does not check the two-second deadline.

11. **Low. Each accepted frame can rescan most of the 4 MiB history twice.** `server/index.js:619`, `server/index.js:644`, `server/index.js:1794`. Once a large UTF-8 frame is retained, every small incoming frame counts its bytes during both the initial and final scans, even if no descriptor was added. A synthetic history near the cap took about 0.6 seconds for 500 calls to `trimHistory` in Node. The cap bounds memory, but repeated scans add bridge work during a busy burst.

## Proposed briefs

### Recover live streams without losing the tree or run state

Findings 1, 2, 10 and 11. Carry over the newest applied tree version on reconnect. Give an oversized tree a bounded recovery path using the existing tree endpoint. On overload, preserve the client's run state if its native frame cursor still allows a contiguous resume. Reset the run state when the server requires replay from the retained history. Release discarded queues and cancel the destroy timer after close. Count history bytes when each frame is added or repaired. Test a large folder snapshot, a stalled response whose deadline expires, a resumed run with an open call, and a descriptor repair that crosses the byte cap.

Files: `server/index.js`, `src/live/bridge.js`, `tests/bridge-stream.test.js`, `tests/live.test.js`.

### Make endpoint origin approval available in the editor

Finding 3. State which slot and origin the owner is approving and send the flag only after that confirmation. Cover an address change and an ordinary same-origin edit.

Files: `src/ui/EndpointsPanel.jsx`, `tests/endpoints-panel.test.js`.

### Keep ordinary endpoint saves working with an approved shared slot

Finding 4. Preserve an endpoint's existing approval for an unchanged slot and origin. Keep explicit approval for rebinding. Cover both upgraded shared slots and two endpoints with explicitly approved origins.

Files: `server/endpoints.js`, `tests/endpoints.test.js`.

### Keep archive destination checks and retries tied to the verified month

Findings 5 and 6. Capture the identity during month verification and carry it into the move. Keep the source when the target cannot be verified. Make a failed move recoverable without blindly removing a replacement path or creating another archive entry on retry. Cover both a swap during verification and a rename after publication.

Files: `server/storage.js`, `tests/storage.test.js`.

### Keep tree membership current without rebuilding the base index on every touch

Findings 7 and 8. Apply additions and removals to the parser's authoritative membership. Keep the capped touch paths independent of that membership and keep index eviction proportional to the paths evicted. Verify that a delta-added path survives a stream reset and touch churn, a removed path stops matching, and one learned-path eviction leaves the large base index in place. The Stage wiring needs the orchestrator or senior lane.

Files: `src/Stage.jsx`, `src/model/pipeline.js`, `src/model/fileIndex.js`, `tests/pipeline-index.test.js`, `tests/stage-live-files.test.js`.

### Keep live roster resets from undoing roster refreshes

Finding 9. Rebuild discovered lane views when the replay player replaces its state. Preserve the authoritative live roster during a feed reset. Cover a lane removed by the roster just before the first live reset and keep both replay seek tests.

Files: `src/engine/room.js`, `tests/room-roster.test.js`.
