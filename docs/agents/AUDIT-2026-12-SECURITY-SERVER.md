# P817. Server and CLI security audit

Reviewed `e6ca8b8d` for one operator running MachineRoom on loopback with local agents, optional model endpoints and optional MCP servers. The review treats a downloaded project, an upstream reply and a local client with fewer privileges than the operator as separate trust boundaries.

**3 High, 12 Medium, 4 Low.** High covers execution as the bridge user or moving data outside the intended source boundary. Medium covers conditional secret exposure, data loss or bridge failure. Low covers narrower failures and misleading errors.

The brief names `server/keys.js`, which is absent. The key routes and store are in `server/family.js:135-205` and `server/family.js:681-766`. The other seven named files were reviewed. Direct dependencies were followed where they implement a boundary or consume its output.

## High

### 1. Local clients can be treated as the owner

- **Path.** The bridge validates the spelling of `Host` and the supplied `Origin`, then routes the request. Owner gates accept a present Origin and take confirmation from the JSON body. MCP can save stdio commands and starts enabled commands during tool discovery. A local client that controls its own HTTP headers can reach those operations with the bridge account's permissions. `server/index.js:46-74`, `server/index.js:654-666`, `server/index.js:1941-1958`, `server/mcp.js:46-51`, `server/mcp.js:387-393`, `server/mcp.js:694-730`, `server/mcp.js:765-771`.
- **Reach.** A process, including a scoped agent, can meet this if its sandbox allows loopback HTTP. In dev, a different local page served on an allowed origin can also meet it. The bridge listens on `127.0.0.1` and rejects ordinary foreign browser Origins. `server/index.js:2183-2193`.
- **Fix brief.** Require an owner credential provisioned to the trusted UI outside the public listener, alongside Origin checks. Apply it to MCP discovery and other privileged actions. Keep actor credentials scoped to their existing permissions.

### 2. A project Git scan can run a configured hook

- **Path.** Opening a project starts a tree read. The deleted-file scan calls `git diff-files`, which refreshes Git's filesystem monitor. With a repository-configured monitor hook and saved monitor state, Git can run the hook as the bridge user. The flags for external diff and text conversion cover different Git features. `server/index.js:144-162`, `server/index.js:253-287`, `server/index.js:1545-1553`, `server/index.js:2175-2181`. [Git configuration](https://git-scm.com/docs/git-config#Documentation/git-config.txt-corefsmonitor), [Git diff source](https://github.com/git/git/blob/v2.56.0/diff-lib.c#L102-L119), [Git monitor source](https://github.com/git/git/blob/v2.56.0/fsmonitor.c#L536-L556).
- **Reach.** An operator can meet this by opening a locally owned repository that arrived with its Git metadata intact. A typical clone with fresh local config lacks that prerequisite.
- **Fix brief.** Disable repository-defined monitor commands for inspection, starting with the bridge's full and partial Git reads. Check the doctor and other read-only Git entry points that run during project opening for the same dependency.

### 3. Archive can move files out of a linked recordings folder

- **Path.** The scanner opens `<project>/public/recordings` directly and filters links among its entries. A junction or symbolic link in the directory path is still followed. The move checks the leaf and the archive destination, then unlinks through the original source path. An ordinary file in the linked directory can be moved out of another project or folder. `server/storage.js:319-325`, `server/storage.js:437-443`, `server/storage.js:472-492`, `server/storage.js:813-835`, `server/storage.js:859-872`.
- **Reach.** An operator can meet this with a shared or redirected recordings folder when confirming an archive of old, unindexed files. A request-supplied filename alone cannot leave the preview's candidate set.
- **Fix brief.** Verify the real recordings root against the real project before listing it and at move time. Pin or revalidate both the source parent and file identity before unlinking. Treat an explicitly configured recordings root as its own approved boundary.

## Medium

### 4. A saved key slot can be sent to a different service

- **Path.** A Custom endpoint can pair a new origin with any existing slot name. On model discovery or background refresh, the bridge retrieves that slot and sends it as a bearer credential. Custom also accepts plaintext HTTP on loopback, where the listener can be a different local service. Once an endpoint is saved, the model GET can start a provider request with no page Origin. `server/endpoints.js:69-104`, `server/endpoints.js:268-272`, `server/endpoints.js:290-298`, `server/endpoints.js:393-419`, `server/endpoints.js:447-487`, `server/endpoints.js:630-655`, `server/index.js:1941-1951`.
- **Reach.** An operator can mispair an existing slot and a Custom address using normal settings. Finding 1 removes the owner prerequisite for a local client.
- **Fix brief.** Bind stored credentials to approved origins. When editing the address or choosing a slot already used elsewhere, require explicit approval of the new destination. Check the owner session before an HTTP route starts a credentialed fetch.

### 5. MCP children inherit unrelated secrets and the bridge working directory

- **Path.** The stdio launcher gives every tool the whole bridge environment, then overlays the saved MCP settings. It leaves `cwd` implicit. The CLI changes the displayed project by passing `projectRoot` to the next bridge, so a tool using relative paths can still work in the original process directory. `server/mcp.js:387-393`, `bin/machine-room.mjs:128-155`.
- **Reach.** Any operator with a stdio tool and credentials in the bridge environment can meet the first case. A tool that relies on its working directory can meet the second after opening a project, including immediately on a CLI launch from another folder.
- **Fix brief.** Pass the runtime variables needed to launch the tool plus its explicitly configured environment. Make the intended working directory explicit and use the same rule for listing and calls.

### 6. Secret masking misses parts of MCP and model replies

- **Path.** MCP masks string leaves using pattern matching, keeps object keys as supplied, and publishes command arguments, URLs, tool output and RPC error text. A private value in an unlabeled argument, a URL component or a JSON field name can survive. The endpoint model route sends upstream model strings directly, so an upstream service that echoes a credential in model metadata can put it in a browser reply or saved metadata. `server/mcp.js:114-135`, `server/mcp.js:240-255`, `server/mcp.js:373-378`, `server/mcp.js:765-786`, `src/briefs/audit.js:170-205`, `server/endpoints.js:290-310`, `server/endpoints.js:320-354`, `server/endpoints.js:375-388`, `server/endpoints.js:642-655`.
- **Reach.** An operator can meet this with an MCP server that uses arguments or URLs for credentials, or an integration that echoes private values. Normal key listing projects each entry to its name. `server/family.js:681-685`.
- **Fix brief.** Keep credential fields out of MCP public settings. Redact known configured values from result keys and values before returning or caching them. Use a fixed public RPC error when upstream text cannot be safely shown. Drop endpoint metadata that contains the request credential.

### 7. An MCP redirect can send tool data to another origin

- **Path.** MCP HTTP requests follow Fetch's default redirect policy. A redirect that preserves the POST can carry the tool arguments and the existing custom session header to a different origin. The configured URL check only validates the initial scheme. `server/mcp.js:63-71`, `server/mcp.js:453-487`, `server/mcp.js:546-551`, `server/mcp.js:601-611`. [Fetch redirect rules](https://fetch.spec.whatwg.org/#http-redirect-fetch).
- **Reach.** An operator can meet this with a configured HTTP MCP service that redirects after a migration or proxy change. The risk requires a redirect to a different origin.
- **Fix brief.** Refuse redirects from MCP HTTP requests. If existing integrations require them, permit same-origin redirects with a small hop limit.

### 8. MCP and model discovery accumulate upstream data before validation

- **Path.** MCP stdio accumulates a line until it sees a newline. HTTP MCP reads an entire reply, and the progress reader keeps the full stream until it ends. Endpoint discovery calls `response.json()` before applying its model count limit. A fast or broken upstream can allocate a large amount of memory within the timeouts. Tool discovery also fans out to every enabled MCP server at once and retains successful lists in a cache. `server/mcp.js:404-423`, `server/mcp.js:499-543`, `server/mcp.js:615-634`, `server/mcp.js:637-672`, `server/endpoints.js:290-310`, `server/endpoints.js:336-354`.
- **Reach.** A user with a configured service can meet this even when requests to the bridge are small.
- **Fix brief.** Cap decoded bytes before parsing upstream replies and cancel or kill the producer at the cap. Parse progress events incrementally and retain only the answer. Bound parallel MCP discovery and retained tool-list size.

### 9. SSE connect replay can exceed the live byte budget

- **Path.** History has a 500-frame count cap, but stores serialized frames without a total byte cap. The writer skips its limit for reconnect history and initial tree data. It then adds the resulting backlog to the client's write allowance, which remains elevated even after the socket drains. The live path checks pending bytes before the next write and can overshoot by one message. `server/index.js:76-77`, `server/index.js:538-572`, `server/index.js:595-603`, `server/index.js:1754-1769`, `server/index.js:2076-2150`.
- **Reach.** A user can meet this when reconnecting to a large project or verbose session. Several stalled clients multiply the buffered data. An existing test documents the connect exemption. `tests/bridge-stream.test.js:783-797`.
- **Fix brief.** Bound history by bytes as well as frames. Pace initial delivery with `drain` and enforce a hard cap on queued bytes and a reasonable count of active streams. Use the existing reconnect and tree-fetch routes for catch-up.

### 10. A broken MCP pipe can end the bridge or leave helpers running

- **Path.** The code catches synchronous writes and listens for errors on the child object, but has no error listener on `child.stdin`. A child that closes input during a write can emit an asynchronous pipe error. The cleanup timer is canceled when the parent exits, even if it left a helper running. On Windows, `killTree` deliberately refuses to act on an exited parent PID. `server/mcp.js:284-295`, `server/mcp.js:356-361`, `server/mcp.js:387-420`, `server/processTree.js:379-395`.
- **Reach.** An operator can meet this with an enabled MCP command that starts and exits early, such as a failed install or a wrapper that exits before its helper.
- **Fix brief.** Handle pipe errors through the session failure path. Track the process group or tree while the parent is alive and clean it up on every exit path without targeting reused PIDs.

### 11. Overlapping project opens can orphan a bridge

- **Path.** The project route records success and schedules its reopen after the response, with no in-flight guard. Two callbacks can await the same old bridge, then each replace the shared `bridge` pointer and start on the same port. A failed start can start a fallback on that port while the successful bridge keeps running. Bridge startup starts sources and watchers before binding. `server/projects.js:391-425`, `bin/machine-room.mjs:128-169`, `server/index.js:2169-2194`.
- **Reach.** An operator can meet this from two tabs. A process taking the port during a single switch can also trigger the failed-start cleanup gap.
- **Fix brief.** Reserve the switch before returning success, refuse or serialize a second switch, and stop every failed candidate. Keep the active bridge reference until a replacement has bound successfully.

### 12. Shutdown can wait on clients that keep sockets open

- **Path.** Shutdown asks SSE responses to end and waits for `server.close()`. A stalled SSE response can still have data to flush. Ordinary active HTTP sockets and in-flight MCP work have no shutdown deadline in the bridge. The CLI waits for `stop()` during a switch and exits from its signal handler only after that wait. `server/index.js:2198-2238`, `server/mcp.js:774-786`, `bin/machine-room.mjs:146-153`, `bin/machine-room.mjs:199-215`.
- **Reach.** An operator can meet this with a stalled stream, slow request or active MCP call while switching or pressing Ctrl+C.
- **Fix brief.** Give active responses a bounded drain period, then destroy remaining sockets. Abort in-flight MCP work and terminate its children when stopping.

### 13. Archive destination checks leave a race around the move

- **Path.** Archive verifies destination directories before entering the move loop. The link or exclusive copy uses a pathname first and checks its real destination afterward. A directory replacement can briefly place data outside the archive. If the directory is replaced again, pathname-based cleanup can miss the file or refer to a different one. The final check accepts any descendant of the archive root, which also permits redirection to a different month inside it. `server/storage.js:218-236`, `server/storage.js:788-799`, `server/storage.js:818-839`, `server/storage.js:852-884`.
- **Reach.** Requires a second process able to alter archive directories during an archive. Existing tests cover a single junction swap and cleanup, which narrows the usual failure path. `tests/storage.test.js:952-1059`.
- **Fix brief.** Bind the operation to the verified destination directory identity, including the month. Bind cleanup to the file identity created by the move and retain the source whenever that identity cannot be verified.

### 14. State files use shared temp paths and fall back to direct overwrite

- **Path.** The key store, MCP config, endpoints, pins and recent projects write a predictable sibling temp file. A second bridge using the same runs directory can overwrite or remove another writer's temp file. If the temp path is a link, the initial write follows it. On rename failure the direct overwrite follows the final path as well and can expose partial data. New MCP files use default permissions. The key store's `0o600` applies on creation on POSIX and cannot set a private Windows ACL. `server/family.js:169-205`, `server/mcp.js:159-176`, `server/endpoints.js:185-199`, `server/endpoints.js:245-259`, `server/projects.js:163-178`.
- **Reach.** Two room instances sharing a runs folder can meet the write race. The link case needs write access to that folder, and credential exposure through file permissions depends on who can read it.
- **Fix brief.** Use exclusive, private, unique temp files and atomic replacement. Serialize the shared read-modify-write path if multiple instances use it. Keep the old file on failure and preserve private permissions on the parent directory and replacements.

### 15. The suggested storage command is unsafe to paste for some paths

- **Path.** Storage builds a shell command by concatenating the project path. Its quote test misses command metacharacters, and JSON double quoting leaves shell expansion active in some shells. The UI displays this string for manual cleanup. `server/storage.js:82-87`, `server/storage.js:537-539`, `server/storage.js:575-585`, `src/ui/StorageSettings.jsx:219-222`.
- **Reach.** An operator must paste the displayed command into a shell. A valid Windows folder name with shell metacharacters can meet this during ordinary use.
- **Fix brief.** Show a fixed cleanup command to run from the project directory, or render a command quoted for the specific supported shell.

## Low

### 16. A root value can consume the next CLI flag

- **Path.** The argument parser consumes the next token as a value without checking whether it is another option. Standalone `serve` passes that root to the bridge without the `up` doctor checks. A missing root value followed by a session or browser flag can silently change both the selected folder and launch behavior. `bin/machine-room.mjs:50-81`, `bin/machine-room.mjs:171-185`, `bin/machine-room.mjs:218-235`.
- **Reach.** An operator can meet this with a typo or an empty value in a wrapper script.
- **Fix brief.** Refuse a following recognized flag as a value. Keep the equals form for intentional values beginning with a dash.

### 17. Invalid path encoding becomes an internal server error

- **Path.** Endpoint models and delete, and key delete, call `decodeURIComponent` directly. Bad percent encoding throws and produces a generic 500 through the bridge catch. MCP delete and the control budget route already handle decoding failures. `server/endpoints.js:630-636`, `server/endpoints.js:659-669`, `server/family.js:732-743`, `server/mcp.js:745-750`, `server/control.js:33-39`, `server/control.js:270-275`, `server/index.js:2159-2166`.
- **Reach.** A local client with a malformed or truncated URL can meet this. The bridge catches the exception and keeps serving.
- **Fix brief.** Return 400 or 404 for invalid names using the same guard as the control route.

### 18. Direct bridge startup leaves a rejected promise unhandled

- **Path.** The direct `server/index.js` entry point attaches only success handlers to startup and shutdown promises. A port already in use rejects startup. The CLI catches startup failure on its normal path. `server/index.js:2183-2195`, `server/index.js:2244-2254`, `bin/machine-room.mjs:171-185`.
- **Reach.** An operator launching the direct bridge when its port is busy can meet this.
- **Fix brief.** Catch startup and shutdown failures at the direct entry point, stop partial startup, and print a short error with a nonzero exit status.

### 19. Windows network folders can block the bridge during project checks

- **Path.** Project opening accepts native absolute network paths and synchronously checks existence and type. The recent list also synchronously stats each saved path. An unavailable share can block unrelated bridge requests while Windows resolves the path or reconnects. `server/projects.js:269-289`, `server/projects.js:337-346`, `server/projects.js:370-388`.
- **Reach.** An operator can meet this after opening a project on a share or mapped drive and then disconnecting from it.
- **Fix brief.** Move project path checks to asynchronous filesystem calls and keep unavailable recent entries out of the critical path for the current project.

## Other checks

- The shared JSON reader caps input at 64 KiB by default, rejects non-JSON media types and closes an oversized request. The connection and upstream limits in findings 8, 9 and 12 are separate. `server/index.js:46-49`, `server/index.js:458-505`.
- Static serving rejects lexical parent segments, decoded backslashes and drive or stream separators, and checks the real target under its real root. Archive input names are basenames selected against a fresh preview. The linked source and mutable destination issues remain in findings 3 and 13. `server/static.js:20-47`, `server/static.js:86-114`, `server/storage.js:63-79`, `server/storage.js:842-857`.
- Tree and MCP launchers use argument arrays. Git appends `--` before watcher-derived names, and the CLI browser opener receives a generated loopback URL. No direct shell interpretation was identified in those launch calls. `server/index.js:144-162`, `server/index.js:253-270`, `server/index.js:300-307`, `server/mcp.js:387-393`, `bin/machine-room.mjs:188-197`, `server/doctor.js:332-345`, `server/doctor.js:348-366`.
- No bridge WebSocket upgrade handler was found. Vite's development server is outside the reviewed transport. The control module's comment, approval and budget paths refuse writes or return empty lists, and its agent response selects fields instead of serializing adapter config. `server/index.js:2076-2167`, `server/control.js:107-126`, `server/control.js:240-280`.

Fix owner authorization, Git inspection and archive source containment first. The findings come from source review and existing test inspection. Live boundary cases, native Windows timing and filesystem races were not reproduced.

## The orchestrator's corrections

Verified and triaged against `main` (`e6ca8b8d`):

- Findings 2, 3, 7, 10, 11, 12, 16, 17, 18 are briefed immediately as **P822** on `claude2`.
- Finding 1 (loopback owner credential beyond Host/Origin) is deferred for explicit design and owner approval, since adding an owner auth handshake affects every UI/CLI entry point.
- Remaining Medium/Low items (Findings 4, 5, 6, 8, 9, 13, 14, 15, 19) are queued for Wave 4 after `P822` lands.
