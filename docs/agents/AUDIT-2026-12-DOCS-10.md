# Docs audit 10

Compared the named docs with local main at f6422dc19d9a93c80c07392fc64ebf5825779714, for the changes since 04681566. Findings are documentation issues, not new code reviews.

High: 0. Medium: 4. Low: 4.

## Findings

1. **Medium: The archive description promises no overwrite in a race.** `docs/agents/architecture/LIVE.md:23` says the archive moves files without overwriting existing targets. The copy path checks for a destination and then renames the stage in `server/storage.js:898`; another program can create that name between those operations. `docs/agents/architecture/LIMITS.md:24` already describes this exception. Qualify the promise and link the limit.

2. **Medium: A mode edit does not always stay pending across a harness change.** `docs/agents/architecture/ROOM.md:17` says edited setup fields stay pending until saved or the editor closes. `src/ui/FamilyTree.jsx:1284` drops a pending mode whenever another harness is picked, and line 1290 replaces its draft. A reader can otherwise believe an earlier mode choice will be saved. Describe this exception, including that a mode choice made on the final harness is saved after the harness unless its answer already has that mode (`src/ui/FamilyTree.jsx:1406`, `src/ui/FamilyTree.jsx:1428`). A failed mode write remains pending for retry.

3. **Medium: The Hermes rollback-journal limit overstates how long a lane is visible as the owner.** `docs/agents/architecture/LIMITS.md:22` says it shows as the owner's until it ends. A printed ID is saved as soon as it is read, even while the lane runs (`scripts/run-lane.mjs:2506`, `scripts/run-lane.mjs:2669`). The same sentence promises at most half a second before a tentative session, but the 500 ms timer is a polling interval, not a deadline: no candidate may exist at the first poll and scheduling can delay it (`scripts/run-lane.mjs:2535`, `scripts/run-lane.mjs:2678`). Describe the interval and the conditions, rather than a hard maximum or guaranteed duration.

4. **Medium: Credential recovery treats unreadable and malformed records differently.** `docs/agents/architecture/LIMITS.md:29` says an unreadable owner record older than 30 seconds is recovered. An actual read failure leaves `content` undefined and refuses recovery regardless of age (`server/family.js:162`, `server/family.js:166`); a readable but invalid record can be recovered after 30 seconds (`server/family.js:170`). Explain the distinction so an operator does not expect an inaccessible lock to clear itself.

5. **Low: Hermes ID timing is wrong.** `docs/agents/architecture/LIVE.md:31` says the runner records the printed ID at exit. It writes a valid printed ID as soon as its output line arrives (`scripts/run-lane.mjs:2506`); at exit it retries the printed ID or uses the usage ID (`scripts/run-lane.mjs:2744`). State both timings and keep the rule that a database guess is never final.

6. **Low: The credential lock recovery and staging scope are missing.** `docs/agents/architecture/LIVE.md:24` and `docs/agents/architecture/LIMITS.md:29` describe a single owner, but `server/family.js:154` through `server/family.js:179` can recover several validly named dead or expired owner records only after all are eligible. Unexpected names or unreadable records prevent recovery. The abandoned credential staging sweep runs once per runs folder per process, at the first lock use (`server/family.js:186`, `server/family.js:216`), and uses a 30 second age for a live staging owner (`server/family.js:167`). Add these boundaries so a later abandoned staging folder is not assumed to be swept on each write.

7. **Low: Archive recovery omits the internal-folder exclusion.** `docs/agents/architecture/LIVE.md:23` explains recovery but does not say how a moved month is found. `server/storage.js:1067` searches by directory device and inode in the runs and archive roots, excluding names beginning `.archive-` at line 1070. `docs/agents/architecture/LIMITS.md:25` should qualify its inode reuse example with that exclusion. This matters when diagnosing a pending publication and distinguishes the fixed claim-folder case from the remaining limit.

8. **Low: Queued interrupt and save-time recheck behaviour is absent.** `docs/agents/architecture/LIVE.md:25` describes stopping a run and starting a continuation but omits how a starting run waits for its log. `server/runs.js:1988` and `server/runs.js:2012` check locks every 20 ms, query open runs at most once per second, and stop waiting on close, stop or bridge shutdown. `scripts/run-lane.mjs:2882` passes the original start to the readiness retry on this main commit. Also, `docs/agents/architecture/ROOM.md:17` and `docs/GUIDE.md:123` do not explain that confirmation rechecks the pending setup fields against current state (`src/ui/FamilyTree.jsx:1353`, `src/ui/FamilyTree.jsx:1390`). These details explain a queued interrupt and why a pending save may no longer issue a write.

## Proposed briefs

### docs/agents/architecture/LIVE.md

Correct the archive overwrite qualification and Hermes ID timing. Describe the moved-month search, credential lock recovery and once-per-folder staging sweep, and interrupt waiting and retry matching. Keep the implementation and rare-case limits distinct.

Files: docs/agents/architecture/LIVE.md

### docs/agents/architecture/LIMITS.md

Correct Hermes visibility and poll timing, distinguish malformed from unreadable lock records, explain multi-owner recovery, and exclude `.archive-` folders from the inode reuse example.

Files: docs/agents/architecture/LIMITS.md

### docs/agents/architecture/ROOM.md and docs/GUIDE.md

Explain dropped mode edits, kept and default modes on a harness switch, mode write ordering and retry, and the confirmation recheck of pending fields. Keep the guide concise.

Files: docs/agents/architecture/ROOM.md, docs/GUIDE.md
