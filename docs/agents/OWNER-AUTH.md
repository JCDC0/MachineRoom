# P982. Owner credentials for the bridge

Decision for the owner. Use an explicit pairing step and keep the owner credential in memory. Keep the live view and actor calls available when the owner has not paired. Approve the boundaries below before implementation.

## Threat model

The bridge listens on IPv4 loopback. It checks Host and checks Origin when present. A browser uses those rules for cross-origin requests. A plain HTTP client can supply those headers itself. Some GET handlers also accept Fetch Metadata as a page signal. These checks do not establish who is calling. A JSON confirmation still belongs in the user flow, after authentication.

Stop a lower-privilege local process that can reach the listener but cannot read the owner's private input or access the paired browser. This includes another Windows account without access to the owner's files, and a sandboxed lane with only loopback access and its lane ticket. A web page on an allowed local origin has no owner rights until paired. The owner must pair only a viewer they trust.

A process with the same Windows identity and access to the same files can read a credential file protected only for that identity. A process that can change the viewer or bridge, access the owner's browser or terminal, or read their memory can act as the owner. A compromised owner account can also change settings and run commands directly. Pairing does not establish a boundary against those capabilities. Plain loopback HTTP also assumes the machine prevents other clients from observing or changing the traffic.

A worktree is a place to write files. Harness settings and the host decide the actual read, write and network limits. The Windows Codex workspace-write probe recorded in [Live mode](architecture/LIVE.md) reached the bridge. The Linux fleet notes say it needs its network setting for loopback. A lane that can connect can see the loopback views listed below. A bridge-started lane also gets a ticket for its run. A lane that can read the run settings can discover its configured MCP servers locally. A lane that can write trusted settings or code, or runs in Bypass, has more reach. Check these limits for each harness and sandbox before claiming isolation. [Windows access checks](https://learn.microsoft.com/en-us/windows/win32/SecAuthZ/how-dacls-control-access-to-an-object)

The [audit](AUDIT-2026-12-SECURITY-SERVER.md) cites earlier line numbers. All owner-only and shared routes, including `runs.js`, `reviews.js`, `family.js`, `active-lanes.js`, `agents-config.js` and `orchestrators.js` (P988), now require the owner credential instead of treating Origin as owner proof. The bridge MCP launcher already filters its child environment. The runner and the local MCP helper have separate child launch paths. Endpoint discovery now checks both the owner credential and the saved key's approved origin before starting a fetch.

## Callers today

| Caller | How it reaches the bridge |
| --- | --- |
| Room page | `src/Stage.jsx` creates the control client for the selected bridge. `src/control/client.js` sends settings, dispatch, reviews, chat, project and probe calls through one request function. `src/control/ownerSession.js` holds the in-memory credential and sends `X-MachineRoom-Owner` for `client.js` and `musicQueue.js`, `src/ui/OwnerUnlock.jsx` pairs in Settings and Launcher, and `useOwnerRead` in `src/ui/ModelRefresh.jsx` holds owner reads until unlocked. `src/live/bridge.js` and `src/live/source.js` read health, agents and trees and open the event stream. `src/ui/useBridgeHealth.js` probes health. `src/ui/musicQueue.js` lists music and opens its folder with a separate POST. |
| Launchers | `bin/machine-room.mjs` creates and starts the bridge in process, prints the room URL and can open it in the browser. A project change replaces the bridge on the same port, with a fallback on failure. `bin/machineroom.mjs` translates its arguments and imports that command. Neither launcher currently signs owner HTTP requests. The bare `server/index.js` entry point starts a bridge for a separate viewer. |
| Lane runner | `server/runs.js` gives a started run a bridge address and a lane ticket. `scripts/run-lane.mjs` retains that ticket for the backup claim and passes the scoped values to the harness. `src/briefs/run.js` tells the lane to send and read messages with its ticket. A hand-started run may have no bridge ticket. |
| Native agent and ACP | `scripts/mr-agent.mjs` reads the lane inbox with its ticket. In orchestrator Ask mode it opens an approval with the orchestrator token. `scripts/acp-run.mjs` has no MachineRoom HTTP client. It passes MCP server definitions to the ACP agent on session creation. |
| MCP for agents | `scripts/mcp-bridge.mjs` reads enabled settings and talks to configured stdio or HTTP MCP servers. The runner and orchestrator supply harness MCP config, and the native agent uses the helper for list and call. This path does not use the room's `/api/mcp/*` routes. `scripts/mr-approve.mjs` is the stdio approval tool for Claude Ask mode. It posts to the bridge with the orchestrator token. |
| Main and sub orchestrators | `server/orchestrator.js` gives each instance its own token and the room address. It supplies the replacement token after restart and gives the Ask helpers their scoped values. `server/orchestrators.js` resolves tokens to instance ids. `ORCHESTRATOR-AGENT.md`, the hierarchy prompt and the seat instructions describe calls for runs, messages, the ladder and seats. The bridge also calls runner and ladder methods in process. Those calls keep the authority of the validated request that led to them. |
| Candidate, screenshots and probes | `scripts/candidate.mjs` starts the candidate worktree's launcher on a separate port. `scripts/screenshots.mjs` reads health and opens replay and connection views in a fresh headless browser profile. The live scale probe uses read paths. |

## Route policy

Resolve one caller on each request. First enforce loopback Host and the browser Origin policy. Then verify the owner credential, orchestrator token or lane ticket. Reject duplicate or mixed credentials. An allowed Origin never changes the actor paired with a token. Keep each route's existing checks on confirmation, targets, grants, expected heads and run identity. Check authority before writes, spawns, Git changes and upstream calls. Same-origin GETs may arrive without Origin. They still need the credential where the table says owner. [Fetch Standard](https://fetch.spec.whatwg.org/#origin-header)

### Owner only

| Files | Routes that need the owner credential |
| --- | --- |
| `server/mcp.js` | All `/api/mcp/*` routes. GET servers reads settings. GET tools can start enabled stdio programs. Save, delete and call also require it. |
| `server/endpoints.js`, `server/search.js`, `server/family.js` | Endpoint save, Quick setup, delete and GET `/api/endpoints/:name/models`. PUT `/api/model-pins`. POST `/api/search-provider`. POST `/api/keys` and `/api/keys/:name/delete`. Keep the endpoint's approved key origin check. |
| `server/agents-config.js`, `server/harness-models.js`, `server/active-lanes.js` | POST `/api/harnesses/check`, `/settings` and `/:key/probe` under that prefix. GET `/api/harnesses/:key/models`, including cold cache reads. POST `/api/lanes/:key/update`, `/delete`, `/hide` and `/show` under the lane prefix. |
| `server/agent-depth.js`, `server/family.js`, `server/teams.js` | POST `/api/agent-depth`, `/api/family/{seats,top,label}` and `/api/family/proposals/:id/{approve,decline}`. All team writes, including `/api/teams/copy` and named team apply and delete. |
| `server/projects.js`, `server/project-settings.js`, `server/git.js`, `server/reviews.js` | POST `/api/projects/{open,forget}`, `/api/control/project-settings`, `/api/git/{switch,branch}` and `/api/control/reviews/:lane/rewind`. The rewind preview remains a read. |
| `server/orchestrators.js` | POST `/api/orchestrator/{compact,autocompact,model,harness,mode,effort}`. All session writes at `/api/orchestrator/sessions` and its child paths. Resolving an approval at `/api/orchestrator/approvals/:id`. Owner identities and interrupt overrides in messages, and owner ladder changes. This includes owner chat commands that change seat grants. |
| `server/files.js`, `server/storage.js`, `server/music.js` | GET `/api/file`, which reads metadata and a masked text preview. Keep its path and symlink checks. POST `/api/storage/archive` and `/api/music/open`. |
| `server/assistant.js`, `server/decide.js` | POST `/api/assistant` and `/api/decide`. The first can start a helper process. The second can call a model service. |

### Shared routes and actor routes

| Route | Rights to keep |
| --- | --- |
| POST `/api/control/runs` and `/api/control/runs/stop` | The owner can act as the owner. Orchestrator tokens keep dispatch and stop with their existing sector, saved mode and attempt checks. The main token keeps its existing dispatch on behalf of a sub. See the check-command decision below. |
| POST `/api/control/reviews/:lane/merge` | Owner or authorized orchestrator. A sub can merge its own sector's lane. An outside-scope override still requires the owner or the parent of the restricted sub. Keep the destination and head checks. |
| POST `/api/lanes/{create,active}`, `/api/orchestrator/ladder` and `/api/family/proposals` | Owner rights require the owner credential. Orchestrator tokens keep their current tree, grant, seat, harness and scope checks where applicable. Proposal approval stays owner only. |
| POST `/api/orchestrator/{stop,stop-tree}` | Owner or an orchestrator token with its current target and sector rules. A sub cannot stop the main or another sub. |
| POST `/api/orchestrator/messages`, GET `/api/orchestrator/messages/status` | Owner messages and owner status reads require the owner credential. Orchestrators keep actor messaging and status for their own sends. A run ticket keeps scoped messaging and status for its own sends. Keep rate limits and the live run checks. |
| GET `/api/orchestrator/messages` and POST `/api/orchestrator/failover` | Lane ticket only. Keep inbox ownership, configured backup, active attempt and stop checks. Owner credentials do not substitute for a ticket. |
| POST `/api/orchestrator/approvals` | Orchestrator token only, for its own instance. It can ask for approval. The owner answers at the separate id route. |

**Actor execution (decided in P988).** Only the owner can supply `checkCommand` on `POST /api/control/runs` (403 otherwise); orchestrator tokens use the saved project check or the default. Only the owner can create a lane in Bypass (`POST /api/lanes/create`) or start one in Bypass (`POST /api/control/runs` or a lane message on `POST /api/orchestrator/messages`), and orchestrator runs cannot fail over to a Bypass backup (`403` `Only the owner can start a lane in Bypass.`). An owner credential alone cannot constrain those approved execution paths or replace a sandbox for project checks and local MCP. Keep these changes explicit in the actor brief. Do not claim a tighter sandbox boundary if the owner keeps the current actor powers.

### Loopback views

Keep health, static assets, fixtures, music playback, agents, trees and `/events` available under the loopback and Origin checks. Keep passive control reads such as run history, roster, projects, reviews and settings summaries available as they are today. This lets actor clients list runs and lanes. Policy routing and storage preview use POST for inputs and return previews. They can stay available. The plan, legacy comment, budget and approval writes that currently refuse should keep refusing. Require a route policy before enabling any of them.

**Owner decision on read privacy.** The first change covers owner actions and the owner reads above. Loopback callers can still see run and session views, tree paths, project names, key slot names and other room metadata. If those must be private, decide which actor gets which views in a separate brief. Authenticate the stream in that brief too. The browser's current EventSource clients do not send custom headers. Never put an owner value in an event URL.

## Design A. Pair from a trusted terminal

The owner supplies a fresh, high-entropy pairing value at a masked input in the launcher. Use a value generated in a trusted password manager. Pass its verifier to the bridge in process. Do not use an argument, environment variable, pipe from a public service, or file. An ordinary headless start without owner input can serve views and actors.

The owner opens the clean room URL and enters the pairing value there. The bridge accepts it at a dedicated POST for the configured viewer origin. It returns a random per-tab owner credential after verifying the value. Limit pairing attempts, input size and the number of live credentials. Use `Cache-Control: no-store` and compare credential material in constant time. Revoke the credentials on bridge stop or replacement. Give each credential a bounded lifetime. The page keeps it in memory and sends `X-MachineRoom-Owner` on owner requests. The launcher can retain the pairing verifier in memory across a project reopen, so the owner can pair again. A new launcher start requires fresh input.

Ordinary HTML, JavaScript, health and discovery responses carry no pairing value or owner credential. The pairing POST always requires secret input. The page sends the owner header only to the exact paired bridge address and stops sending it on a base change. Reject redirects on requests with owner credentials. A stale session returns the page to its locked state. The page waits for the owner to try an action again after pairing. Never keep secrets in URLs, storage, cookies, logs, SSE, child environments, prompts or command lines.

The launch CLIs handle private input and pass the verifier in process. A future owner HTTP CLI can read the pairing value from a masked terminal, exchange it in memory and send the header to the selected bridge only. That addition would explicitly allow the same proof exchange without a browser Origin. The current launchers start the bridge in process. Lanes keep their tickets. The main and subs keep their actor tokens. MCP and ACP children receive no owner credential.

Bookmarks open the room in view mode. Reloads and second tabs require pairing. Port 5173 keeps read access. For owner controls in dev, require an explicit, exact dev origin and a trusted dev server, then pair from that page. Give only that origin the owner header in CORS preflight, alongside the bridge's own viewer origin where needed. `MACHINEROOM_ORIGINS` alone must not opt a page into pairing. A candidate has its own pairing and stays in view mode by default. Only pair a candidate whose code the owner trusts. Screenshots keep the health, replay and connect flow with no pairing or secret in the CDP session.

Work in the launchers, bridge auth and route owners, browser client and the direct music request. Tests that use only Origin or Fetch Metadata to stand in for the owner will need to pair. Add tests for the terminal handoff, browser state, stale sessions, candidate isolation and dev origin. Use only test-generated credentials and fake input. The briefs below list the file split.

## Design B. Use a private runtime file

On bridge start, write a fresh pairing value and the bridge address and start id to a runtime file under `%LOCALAPPDATA%\MachineRoom`. Use a private directory, restrictive Windows ACLs and exclusive creation. Use a distinct entry for each live room. Verify the ACL and fail closed if it cannot be established. Keep the file outside the worktree and run folders. Remove the bridge's own file on shutdown, and ignore stale entries after a crash. Do not treat a file mode alone as a Windows ACL. [Windows access checks](https://learn.microsoft.com/en-us/windows/win32/SecAuthZ/how-dacls-control-access-to-an-object)

An owner CLI can read the entry for the exact room and exchange its pairing value for an in-memory owner credential. The page can ask the owner to select that file with a file picker, then make the same exchange. It must check the address and start id before sending the pairing value. The resulting header and tab lifetime work as in Design A. A public file download, auto-fill from Vite or a static bootstrap response would expose the pairing value to local HTTP clients. Lanes and orchestrators keep their existing credentials and never receive the file through a launch path.

A bookmark, reload or second tab needs a new file selection for owner actions. The Vite viewer needs the same explicit origin pairing option as in Design A. The candidate gets its own entry only when deliberately enabled. The screenshot browser can stay unpaired. Existing owner fixtures need to pair. Add temporary file roots, denied access cases, stale-entry cleanup, parallel bridge instances and file selection tests.

Work in the bridge auth helper, launchers, a new owner runtime file module, the page unlock control and the owner routes. A Windows ACL test needs a separate, less privileged identity. Give POSIX installs a private user runtime directory with equivalent access checks. Approve the supported platforms before implementing this option. A same-user lane with read access to the file can pair, even if it cannot write the file. A user ACL cannot close that gap.

## Recommendation and decisions

Choose Design A. It avoids a credential file that a read-capable lane may share with the owner. The owner pays for that choice with an unlock on each tab or reload. Keep the ordinary viewer URL and the actor protocols. A plain local client that can read the web page still has to prove knowledge of the private pairing value.

The owner must approve the pairing and expiry experience, the view-only default for unattended starts and candidates, and whether to enable owner pairing on port 5173. The owner must also decide the actor execution limits and the read privacy policy above. If automatic CLI access matters more, choose Design B only after verifying that the targeted lower-privilege clients cannot read the runtime file. Stronger isolation from processes with full access to the owner's account needs separate OS identities and a trusted viewer and bridge.

## Migration briefs

Review these briefs as one rollout. Enable owner auth only with the new client and every owner gate ready. Ship the enforcement without a production Origin-only fallback. Keep the work off stable until the related tests and the combined suite pass. The files below are for future work.

1. **Issue and verify credentials.** Add the bridge's request identity resolver, pairing exchange and expiry. Keep Host and Origin checks. Keep all credential material out of health, HTML, event notices and child environments. Wire masked input for both launcher names and the direct dev bridge entry. The candidate can stay view-only through the default. Test rejected pairing, other-port isolation, credential lifecycle and project change and fallback.

   Files: `server/owner-auth.js`, `server/index.js`, `bin/machine-room.mjs`, `bin/machineroom.mjs`, `tests/owner-auth.test.js`, `tests/serve.test.js`, `tests/candidate.test.js`.

2. **Pair the viewer.** Add an unlock control to the HUD and pass pairing state through the real client. Use the same helper for the direct music POST. Keep the locked viewer, replay, bookmarks and screenshots usable. Defer automatic owner reads until unlocked. Make the lock state visible in settings and the project launcher. Show the lock on expiry or bridge replacement. Test same-origin reads without Origin, explicit dev pairing, address changes, redirects, reload, second tabs and the control mock. Check the flows in the browser during implementation.

   Files: `src/ui/Hud.jsx`, `src/ui/OwnerUnlock.jsx`, `src/ui/Launcher.jsx`, `src/ui/modelRefresh.js`, `src/control/client.js`, `src/control/ownerSession.js`, `src/ui/musicQueue.js`, `tests/owner-session.test.js`, `tests/control-client-stream.test.js`, `tests/launcher.test.js`, `tests/screenshots.test.js`.

3. **Require owner authority for private reads and settings.** Change the owner checks in the first route table. Test each owner-only path with no credential, the wrong credential, an actor credential and a valid owner credential. Check with fakes that a refused MCP discovery never starts a tool, a refused model discovery never fetches, and a refused write leaves state alone.

   Files: `server/mcp.js`, `server/endpoints.js`, `server/harness-models.js`, `server/search.js`, `server/agent-depth.js`, `server/teams.js`, `server/projects.js`, `server/project-settings.js`, `server/git.js`, `server/files.js`, `server/storage.js`, `server/music.js`, `server/assistant.js`, `server/decide.js`, `tests/owner-routes.test.js`.

4. **Keep actor authority narrow.** Replace page-header shortcuts in runs, reviews, family, lanes and orchestrator routes. Carry the verified caller through nested merge, message, approval and seat checks. Cover owner and actor starts and stops, merge scope and parent overrides, proposals, seat grants, approvals, lane status and failover. Implement the owner's decisions about run check overrides and Bypass. Test that an allowed Origin cannot change the actor's rights. Use the same actor credentials as the deployed lanes and subs.

   Files: `server/runs.js`, `server/reviews.js`, `server/family.js`, `server/active-lanes.js`, `server/agents-config.js`, `server/orchestrators.js`, `tests/owner-actors.test.js`.

5. **Update existing tests and publish the change together.** Add a test helper that pairs against an ephemeral bridge using injected test-only input. Keep negative Origin cases as negative tests. Convert existing owner fixtures that supply only Origin or Fetch Metadata, including tests that construct a bridge directly. Keep real token and ticket fixtures on their existing paths. Split the listed test files by route before assigning parallel work. Check remaining results from the Origin and Fetch Metadata search before finalizing each file list. Run targeted tests and the build in each implementation lane. The orchestrator runs the combined suite and checks live launch, project switch, dev, candidate and screenshots before release.

   Files: `tests/helpers/bridge.js`, `tests/bridge.test.js`, `tests/bridge-safety.test.js`, `tests/bridge-routes.test.js`, `tests/bridge-reviews.test.js`, `tests/run-lane-route.test.js`, `tests/run-mode-route.test.js`, `tests/lane-inbox.test.js`, `tests/lane-message-status.test.js`, `tests/lane-interrupt.test.js`, `tests/failover-mode.test.js`, `tests/approvals.test.js`, `tests/active-lanes.test.js`, `tests/agent-depth.test.js`, `tests/family.test.js`, `tests/agents-config.test.js`, `tests/orchestrators.test.js`, `tests/orchestrator-e2e.test.js`, `tests/owner-tree.test.js`, `tests/stop-tree.test.js`, `tests/reviews-scope.test.js`, `tests/reviews-rewind.test.js`, `tests/mcp-server.test.js`, `tests/endpoints.test.js`, `tests/endpoints-quick-race.test.js`, `tests/credential-lock.test.js`, `tests/harness-models.test.js`, `tests/harness-probe.test.js`, `tests/harness-settings.test.js`, `tests/files-network.test.js`, `tests/projects.test.js`, `tests/project-settings.test.js`, `tests/git.test.js`, `tests/teams.test.js`, `tests/storage.test.js`, `tests/music.test.js`, `tests/search-settings.test.js`, `tests/model-pins.test.js`, `tests/assistant-route.test.js`, `docs/agents/architecture/LIVE.md`, `docs/agents/CHANGELOG.md`.

## The owner's decisions (2026-12-12)

- Design A: pair from a trusted terminal.
- A tab's owner credential lasts 12 hours at most. A reload, a closed tab, a bridge stop or a project change that replaces the bridge ends it sooner.
- Unattended starts and candidates stay view only. Neither asks for a pairing value.
- Port 5173 stays view only. There is no dev-origin pairing flag.
- Only the owner may pass a custom `checkCommand` or start a lane in Bypass. Orchestrators and subs use the project's saved check and the modes below Bypass.
- Run views, tree paths, project names and key slot names stay readable on loopback for now. Read privacy is not planned.

## The contract between the bridge and the page

- `POST /api/owner/pair` with JSON `{ "value": "<pairing value>" }`, only from the bridge's own viewer origin. It answers `200 { "credential": "<random>", "expiresAt": "<ISO time>" }`, `401 { "error": "Pairing failed." }` for a wrong value, `409 { "error": "Pairing is off for this room." }` when the launcher took no value, and `429` after too many attempts. Every answer carries `Cache-Control: no-store`.
- `GET /api/owner/status` answers `{ "pairing": true|false }`, telling the page whether an unlock control can work. It never says whether a credential is valid.
- Owner requests carry `X-MachineRoom-Owner: <credential>`. A route that needs the owner and gets no valid credential answers `401 { "error": "Unlock the room to do this.", "owner": true }` when pairing is on, or `401 { "error": "Owner controls are off for this room. Start it from a terminal with machineroom and enter a pairing value.", "owner": true }` when pairing is off, so the page can show its lock.
- The pairing value is between 16 and 256 characters. At most 8 live credentials; the oldest goes first.
