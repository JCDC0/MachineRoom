# Review 123: The bridge over a long session

High: 0. Medium: 0. Low: 4.

Reviewed `server/` at `b1d6effc` for retained state and resource cleanup, excluding the session readers. These findings are from code tracing, not a measured long-running bridge.

## Findings

1. **Low: Project session IDs remain after the source forgets them. (Fixed in P1002.)** `server/index.js:856`, `server/index.js:1054`, `server/index.js:1987`, `server/index.js:2057`. Leave the bridge running while it observes many distinct project sessions, then let the readers forget their old sessions or remove their files: every observed ID remains in `projectSessionIds`, and each family request keeps handing the accumulated sets to the family API. Each ID is small, but memory and family lookup work grow with the number of sessions until the bridge stops. Prune IDs when their source no longer needs them, while preserving attribution for sessions that can still appear in the family view. Fixed by capping each key's Set at `PROJECT_SESSION_LIMIT` (500) in `rememberProjectSession`, moving re-seen IDs to the newest end and dropping the oldest (`server/index.js`, `tests/family.test.js`).

2. **Low: Successful checkout lookups are never evicted.** `server/lanes-source.js:502`, `server/lanes-source.js:625`, `server/lanes-source.js:635`, `server/lanes-source.js:970`. Feed the lane source logs naming many distinct existing project or worktree paths, then remove those logs and worktrees: `sameRepo` keeps each successful path and result until the source stops, even though the scan removes missing logs from `waitingMeta`. This is separate from review 111's failed lookup cache and grows slowly because it needs distinct checkout paths. Bound or prune successful lookup entries and recheck an evicted path when needed.

3. **Low: Scope warning keys accumulate across review heads.** `server/reviews.js:329`, `server/reviews.js:364`, `server/reviews.js:413`. Repeatedly attempt to merge out-of-scope changes from a sub's lane, advancing its branch head between attempts: each refusal adds a lane and head key to `scopeWarned`, and neither a later head nor removal of the lane clears it. Each entry is small and requires a refused merge, so growth is gradual. Bound the warning deduplication state while keeping repeated checks of the same head from sending duplicate warnings.

4. **Low: Old conversation compaction cutoffs remain in memory.** `server/orchestrator.js:1119`, `server/orchestrator.js:1361`, `server/orchestrator.js:2357`, `server/orchestrator.js:2773`. Compact a conversation, then start, branch or open another conversation and repeat: each successful compaction stores a cutoff under the old conversation ID, while each switch creates a new ID and no path deletes the old entry. Each entry is small and requires a successful compaction, so growth is gradual. Discard a cutoff when its conversation ID is retired, preserving the current conversation's log boundary.

## Proposed briefs

- Bound project session ID retention without losing family attribution for active or otherwise visible sessions; test many retired sessions and a session that remains visible. Files: `server/index.js`, `tests/bridge.test.js`.
- Bound successful checkout lookup retention and test many removed project paths plus a later lookup after eviction. Files: `server/lanes-source.js`, `tests/lanes-source.test.js`.
- Bound scope warning deduplication and test repeated checks of one head and many successive heads. Files: `server/reviews.js`, `tests/reviews-scope.test.js`.
- Retire old compaction cutoffs when switching conversations and test repeated compactions and switches without losing the current cutoff. Files: `server/orchestrator.js`, `tests/orchestrator.test.js`.

## Coverage

The counts cover findings established by this review, not a guarantee that every resource path is leak-free. No tests, build, live bridge or multi-day measurement was run.

## Orchestrator's grading

All four findings are Low: each needs a rare action repeated many times before it costs memory. They are listed in `architecture/LIMITS.md`. No brief.
