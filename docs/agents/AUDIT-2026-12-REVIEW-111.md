# Review 111 of the bridge outside the stop paths

P935. Reviewed the named bridge files against the changes on main since 2026-12-01. This review assumes one owner and a long-running bridge that may follow runs from several projects.

**High 0, Medium 0, Low 1.**

## Low

1. **Failed checkout lookups remain in memory after their logs are removed.** `server/lanes-source.js:503`, `server/lanes-source.js:630`, `server/lanes-source.js:632`, `server/lanes-source.js:970`. When a log names a project that is no longer a Git checkout, the source records that project's path and time in `checkoutMisses`. A full scan removes the deleted log from `waitingMeta`, but does not remove its checkout miss. The expiry only permits another lookup; it does not evict the map entry. A long-running bridge that sees many distinct missing project paths retains one entry per path until it stops. This is Low: it takes many distinct missing projects to matter, and each entry is small. Review 81 and the December backend audit cover retry frequency and `waitingMeta`, not retention of the new miss cache.

## Proposed briefs

No fix brief is proposed for the Low finding. Record it in `docs/agents/architecture/LIMITS.md` if the orchestrator accepts it.

## Verification and limits

The finding is from code tracing. No tests, build, browser check, or live bridge were run. This pass did not fully inspect every changed line or every prior audit, so these counts are findings from the inspected paths, not a complete clearance of the requested range.
