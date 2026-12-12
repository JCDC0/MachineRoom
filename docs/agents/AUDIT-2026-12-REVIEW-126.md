# Review 126: The owner credential

Findings: 2. High: 0. Medium: 1. Low: 1.

Reviewed main at `02813349` (`aa894afa..HEAD`) across P985 (`server/owner-auth.js`, pairing routes and CORS in `server/index.js`, `bin/machine-room.mjs`, `bin/machineroom.mjs`, `scripts/candidate.mjs`), P986 to P986d (`src/control/ownerSession.js`, `src/control/client.js`, `src/ui/OwnerUnlock.jsx`, `src/ui/ModelRefresh.jsx`, `src/ui/EndpointsPanel.jsx`, `src/ui/McpSettings.jsx`, `src/ui/Inspector.jsx`, `src/ui/Hud.jsx`, `src/ui/Launcher.jsx`, `src/ui/musicQueue.js`) and P987c (the `server/` routes gated by `isOwnerRequest` and `sendOwnerRequired`). No test suite was run.

## Findings

1. **Medium: Page stays unlocked and sends the old credential after a bridge replacement on the same address.** `src/Stage.jsx:1319`, `src/live/bridge.js:267-278`, `src/control/ownerSession.js:14-26`.
   Sequence: Pair the page on `http://127.0.0.1:5174`, then stop that bridge and start a replacement bridge on the same port (with a new `treeStart`, either with another pairing value or with pairing off) without reloading the tab. `openBridge` reconnects to `/events`, receives `event: reset` carrying the new `start`, and calls `onReset(data)` (`src/Stage.jsx:1319`), which resets `pipeline`, `player` and `roomRef.current` without locking `ownerSession`. `ownerSession.unlocked()` stays `true`, `OwnerUnlock` keeps showing `Unlocked` (or hides itself if the new bridge has pairing off while `unlocked()` remains `true`), `useOwnerRead` stays `true`, and `client.js` and `musicQueue.js` keep sending the old `X-MachineRoom-Owner` credential to the replacement bridge until an owner-only route returns `401` with `owner: true`.
   Fix: Pass a `start` change from `openBridge` in `src/live/bridge.js` through `onReset` to `src/Stage.jsx` and call `client?.ownerSession?.lock()` when the replacement bridge connects, leaving same-bridge history resets unlocked.

2. **Low: `OwnerUnlock` and `useOwnerRead` stay stuck after an initial `ownerStatus` failure even when an owner `401` arrives.** `src/ui/ModelRefresh.jsx:15-26`, `src/ui/OwnerUnlock.jsx:14-19`, `src/control/ownerSession.js:50`.
   Sequence: Open Settings, Launcher, or a file in Inspector while the bridge is temporarily unreachable so `client.ownerStatus()` rejects; `OwnerUnlock` leaves `pairing` at `false` (rendering `null`) and `useOwnerRead` falls back to `pairing: false` (returning `true`). Once the bridge is back up with pairing on, a protected read or owner action returns `401` with `owner: true`, setting `ownerRequired` and opening Settings (`src/ui/Hud.jsx:178`). Neither `OwnerUnlock` nor `useOwnerRead` updates `pairing` or re-reads `ownerStatus` when `ownerSession` notifies, so the unlock control stays hidden and `useOwnerRead` keeps returning `true`.
   Fix: When `client.ownerSession.ownerRequired()` is `true` on an `ownerSession` update in `src/ui/ModelRefresh.jsx` and `src/ui/OwnerUnlock.jsx`, set pairing to `true` (or re-read `ownerStatus`) so the unlock form shows and protected reads pause until unlocked.

## What held up

- `server/owner-auth.js`: `createPairingVerifier` salts and HMAC-SHA256 hashes UTF-16LE bytes and compares with `timingSafeEqual`; `pair` limits attempts to 10 per 60 seconds and enforces 16 to 256 characters; `resolveOwner` rejects malformed headers and mixed actor headers, filters expired credentials at 12 hours, caps live credentials at 8 (oldest out), compares SHA-256 digests across all entries with `timingSafeEqual`, and clears everything on `stop()`.
- `server/index.js`, `bin/machine-room.mjs`, `scripts/candidate.mjs`: `POST /api/owner/pair` and `CORS` `Access-Control-Allow-Headers` restrict `X-MachineRoom-Owner` to the bridge's own built viewer origin outside port 5173, `Cache-Control: no-store` is set on both owner routes, `readPairingVerifier` runs only on a TTY and clears its input buffer without touching logs, env, args, HTML, health or `/events`, and `scripts/candidate.mjs` spawns with `stdin` ignored.
- P987c routes: all owner-only routes in `server/mcp.js`, `server/endpoints.js`, `server/harness-models.js`, `server/search.js`, `server/agent-depth.js`, `server/teams.js`, `server/projects.js`, `server/project-settings.js`, `server/git.js`, `server/files.js`, `server/storage.js`, `server/music.js`, `server/assistant.js` and `server/decide.js` check `isOwnerRequest(req, resolveOwner)` and return `401` (`owner: true`) via `sendOwnerRequired` before reading files, spawning commands, writing state or fetching upstream.

## Known gaps left for P988

- `server/family.js`: `POST /api/family/seats` (`715`), `POST /api/family/top` (`756`), `POST /api/family/label` (`797`), `POST /api/keys` (`848`), `POST /api/keys/:name/delete` (`897`), `POST /api/family/proposals` (`944`), `POST /api/family/proposals/:id/approve` (`1043`) and `POST /api/family/proposals/:id/decline` (`1150`) still trust `Origin` as the owner.
- `server/agents-config.js`: `POST /api/harnesses/check`, `/api/harnesses/settings` (`619`), `POST /api/harnesses/:key/probe` (`636`), `POST /api/lanes/create` (`673`), `POST /api/lanes/:key/update` (`729`) and `POST /api/lanes/:key/delete` (`856`) still trust `Origin` as the owner and allow actor-created lanes in Bypass.
- `server/active-lanes.js`: `POST /api/lanes/active` (`354`), `POST /api/lanes/:key/hide` (`479`) and `POST /api/lanes/:key/show` (`519`) still trust `Origin` as the owner.
- `server/orchestrators.js`: `POST /api/orchestrator/{compact,autocompact,model,harness,mode,effort}`, `POST /api/orchestrator/approvals/:id`, `/api/orchestrator/sessions/*` writes, `POST /api/orchestrator/stop`, `POST /api/orchestrator/stop-tree`, `POST /api/orchestrator/ladder`, `POST /api/orchestrator/messages` and `GET /api/orchestrator/messages/status` (`1246`, `1290`, `1521`, `1554`, `1562`, `1569`, `1585`, `1609`, `1615-1907`) still trust `Origin` as the owner and do not reject mixed credentials.
- `server/reviews.js`: `POST /api/control/reviews/:lane/rewind` (`1130`) and `POST /api/control/reviews/:lane/merge` (`344-348`, `389`, `1159`, `1183`) still trust `Origin` as the owner.
- `server/runs.js`: `POST /api/control/runs` (`799`, `2752`, `2908-2919`) and `POST /api/control/runs/stop` (`2578`) still trust `Origin` as the owner, do not reject mixed credentials, and allow an orchestrator token to pass `checkCommand` or start a lane in Bypass.

## Proposed briefs

### Lock the owner session on bridge replacement

Files: src/live/bridge.js, src/Stage.jsx, tests/bridge-client.test.js

Detect when `/events` reconnects to a replacement bridge with a new `start` id (without locking on same-bridge history resets) and lock `client.ownerSession` in `Stage.jsx` so the page stops sending the old credential and shows the lock right away. Add a test that checks `ownerSession` locks on a new `start` id and stays unlocked on a same-`start` reset.

### Recover unlock UI after a failed owner status read

Files: src/ui/ModelRefresh.jsx, src/ui/OwnerUnlock.jsx, tests/owner-reads.test.jsx

When `ownerSession.ownerRequired()` becomes `true` after a prior `ownerStatus()` failure, have `OwnerUnlock` show the unlock form and `useOwnerRead` pause protected reads until the session unlocks. Add a test with a rejected `ownerStatus()` followed by an owner `401` notification.

## Orchestrator's grading

- Finding 1 is graded Low, not Medium. The old credential goes only to the same address, where the replacement bridge does not hold it, so the first owner request answers the owner 401 and `ownerSession` locks itself. What is left is an `Unlocked` label until that request. P992 fixes it in `src/live/bridge.js`, with no change to `src/Stage.jsx`.
- Finding 2 is accepted as Low and fixed by P992.
- The known gaps are P988's.
