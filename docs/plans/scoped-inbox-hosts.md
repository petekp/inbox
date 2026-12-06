# Scoped inbox: summary writers and press handlers

Status: built. The scoped-inbox owner approved the direction on 12-06. It describes the host side of Package 3 of the scoped inbox, which `docs/plans/scoped-inbox.md` describes.

A scoped inbox is a view across sessions, such as Exact's `All` scope on a phone. Exact lists a session from a small summary file that its host writes. It acts on a session by writing a press file, which the host applies. This plan says how the Claude Code mod, Codex and omp write their summaries and apply those presses.

## Who reads the summaries

Exact's bridge is the only reader. It lists local summaries through `createBridgeLocalProvider` (`exact/bridge/local-sessions.ts`). It skips any summary whose session id Herdr or the Codex desktop companion already lists (`exact/bridge/federation.ts`). Herdr's scope bar reads only Herdr publishes, through `HerdrProvider`. So the summary is how Exact sees a session that runs outside a Herdr app terminal and is not shared with the companion. A host cannot tell whether another reader already has its session, so every host writes its summary for every session.

## The contract

- The summary is a `SessionSummary` (`core/domain/session-tree.ts`), built by `sessionSummaryOf` (`core/remote/summary.ts`).
- `writeLocalSummary` (`core/remote/local-provider.ts`) writes it to `<state>/summaries/<client>-<sessionId>.json`. `<state>` is `localStateFolder(env)`: `$XDG_STATE_HOME/inbox`, else `~/.local/state/inbox`. It writes a temporary file and renames it over the summary. It skips the write when only `writtenAt` changed.
- The reader's `apply` writes a press to `<state>/presses/<sessionId>/<pressId>.json`. The file is a format-1 press file, as `pressFile` reads it, with `NO_HOLDS`. Its `when` holds a row-version check and an `expires-at` two minutes out (`withRemoteExpiry`).
- Exact reads each press's outcome from the summary's `pressOutcomes`. A press file that vanished with no outcome reads as unconfirmed, never confirmed. A file still there after two minutes reads as expired. `reconcileLocalPressReceipt` (`exact/bridge/local-sessions.ts`) reads them this way.
- The reader drops a summary whose `pid` no longer runs, and `apply` refuses a press, as `not-taken`, for such a summary. It falls back to the session registry entry, `<state>/registry/<host>-<id>.json`, for a session with no summary.

Each host fills the summary's fields this way:

- `provider` and `host` are both `'local'`, so `sessionKey` is `sessionKeyOf('local', 'local', id)`. `registryToSummary` gives a registry entry the same key, so a session keeps its key when its host starts writing summaries.
- `client` is the host's `ClientId`: `claude-code`, `codex` or `omp`. The file name and the reader's merge with registry entries both key on it.
- `name` is the project folder's last part, else the agent, as `registryToSummary` does.
- `role` and `explicitParentKey` come from `topologyFromEnv(env)`. `nativeParentKey` is null, since only Herdr knows a terminal's parent.
- `pid` is the process whose exit ends the session.
- `capabilities.remoteActions` is the list the host's Herdr envelope sends: `REMOTE_ACTIONS`, without `resume` in Codex. `canFocus` is false. `openDialog` is the agent's open dialog.
- `pressOutcomes` holds the outcomes of the session's recent local presses, keyed by press id: `applied`, `stale`, `refused` or `expired`, with `at` and an optional `reason`. The host keeps the newest 16 in a local outcome map, `pressOutcomeMap`, apart from `lastHerdrPress`, so a local press never replaces a Herdr press's outcome. Each write merges them with the outcomes the saved summary carries, so a summary written by any of a session's processes keeps them.

## One writer

Each host writes the summary in place of the session registry entry that earlier builds wrote. A summary holds every registry field a reader in this repo used: the counts, `isTurnRunning`, `pid`, the project folder and the agent. Two files per session, with the same fields and written at the same moments, would be two paths.

`core/remote/session-summary.ts` holds the writer. It sits in `core/remote` because `sessionSummaryOf` and `writeLocalSummary` live there, and `core/runtime` cannot import `core/remote`. `writeSessionSummary` builds the summary with `sessionSummaryOf` and writes it with `writeLocalSummary`. It keeps the saved pid when given null, and writes nothing when there is none. Only the Codex update process passes null; the mod writes nothing when it finds no pid of its own. After a write it removes the same client's summaries whose pid has ended, and none when the host cannot tell which processes run. It writes nothing while a press taken from the session's folder under two minutes ago has no outcome. A summary written then would show the press file gone with no outcome, which reads as unconfirmed. `removeSessionSummary` removes the summary only while it still names the caller's pid. So when two processes run one conversation, the one that ends leaves the live one's summary in place. It also removes the session's registry entry, if an earlier build left one.

`core/runtime/session-registry.ts` keeps only `RegistryEntry` and `RegistryFiles`, which `local-provider.ts` reads for a session an older host wrote. No reader in this repo reads the registry except the provider's fallback. `claude-code-setup`, `~/.claude/skills` and `~/.agents` have no reader either. Readers elsewhere are unverified.

## When each host writes

Every host writes on every state write. A write that changes nothing but `writtenAt` reads the saved summary and lists the session's press folder. It writes nothing and prunes nothing.

| Host | Writes on | Removes on |
| --- | --- | --- |
| Claude Code mod | `publishStatus` (`hooks/mod/mod-publish.ts`), through `writeModSummary` (`hooks/mod/mod-summary.ts`) in its queue. That runs on each session write, turn start and end, dialog open and close, conversation load and command receipt. | `session.end`, including `/clear` and `/resume`, which go on in the same process. The `ended` guard in `mod-summary.ts` stops a late publish from writing it again. |
| Codex | Each process's `onWrite`, through `summaryOnWrite` (`codex/src/summary.ts`): hooks, the update process and the MCP server. The update process only updates a summary that exists. | The `SessionEnd` hook. It fires when a chat is archived or deleted, when Codex closes, and after 30 idle minutes with no client open (`docs/reference/codex-plugins/hooks-events-and-io.md`). |
| omp | `reportCounts` (`omp/src/host-sessions.ts`). | Switching away from a session, and shutdown (`reportEnded`). |

Codex needs three changes the others do not:

- Hooks, updates and the server are separate processes, so two writes could land out of order. Codex writes the summary under a `.summary` lock beside the state file and reads the state inside it, as `herdrOnWrite` does with its `.herdr` lock.
- `codex/plugin/.mcp.json` passes the server only the variables in its `env_vars`. The list holds `XDG_STATE_HOME`, `INBOX_PARENT` and `INBOX_ROLE`, so the server writes to the hooks' state folder and places the session in the same fleet.
- After `SessionEnd`, the server's next write would bring the summary back with the app server's live pid. `SessionEnd` saves `endedAt` in the Codex session state. The writer writes nothing while it is set, and the next `SessionStart` clears it. This is a new `SessionState` field, with a default in `upgraded`. The hook gets 3 seconds, so the removal waits at most one second for the `.summary` lock, and removes the summary without the lock when it stays busy. A write that finds `endedAt` set, before or after writing, also removes the summary. So a write that lands after the hook, or a hook killed after it saved `endedAt`, leaves no summary once the next write runs.

The pid also needs one rule in Codex. Hooks write the pid `ancestorCodex` finds at `SessionStart`, and the server writes `process.ppid`. Under Codex 0.169 the CLI runs threads in a daemon that outlives it, so the two can differ. Both processes take `ancestorCodex`'s pid, which the server reads once at start.

## Picking up presses

All three hosts already apply the Herdr look's press files, and the local files share their format. `pressDrainer` (`core/remote/herdr-app.ts`) lists a folder and asks `owns(sessionId)` first. It takes each format-1 file by renaming it, applies the files in press order and removes each one. It logs and removes a file `pressFile` refuses. `startHerdrFile` applies a press through `startPress`, which runs `applyPress` or `applyPrPress` and checks `when`. It saves the outcome as `lastHerdrPress`, and the next state write rewrites the summary.

The local folder uses that path, through `localPressDrainer` and `startLocalPress` (`core/remote/local-press.ts`).

- `pressDrainer` takes the folder to read. The Herdr caller passes `pressFolder(appHome, id)`, and the local caller passes `<state>/presses/<id>`.
- `isSummaryHere(read, state, client, id, pid)` is the local `owns` check, as `isPublishedHere` is for Herdr. It says whether the session's summary names this client and pid.
- `startLocalPress` admits a file the way `startRemoteCommand` admits a phone's command. It refuses a look, collapse or viewer file, and a press with `result`, since `result` skips every `when` check. It records `expired` for a press past `expires-at`. It then refuses a press `remotePressProblem` (`core/remote/remote-commands.ts`) refuses through `supportsRemotePress` and `isAgentStep`, so a `step` that would open a page or file on the desk is refused.
- Codex and omp read press files through `pressFiles` and `watchedPresses` in `node-host/press-files.ts`, for the Herdr folder and the local one. Exact's writer makes press folders owner-only, as hosts make summary folders.
- A local press saves its outcome in the local outcome map, not in `lastHerdrPress`. A press that applies records `applied`. A failed `when` check records `stale`, a file the drainer or the admission check refuses records `refused`, and a press past `expires-at` records `expired`. A message that may or may not have reached the agent records nothing, which reads as unconfirmed. The host writes the summary after each press is applied and before its taken file is removed, so another process's write cannot find the press gone with no outcome. It writes again after a drain that took a file.

Each host finds and claims a press this way.

| Host | Applies in | Hears of a press by | Owns a session when |
| --- | --- | --- | --- |
| Claude Code mod | The Claude Code process | Reading the folder every `PRESS_POLL_MS` (10 s), at turn end through `wakeLocalPresses` and at mod start, since the engine has no file watch. A press can wait 10 s, well inside its two minutes. | The summary names this conversation and this pid. |
| Codex | The MCP server, in or out of Herdr (`codex/src/server-local-presses.ts`). | A recursive watch on `<state>/presses`, plus the 10 s poll. | The summary's pid is the server's `ancestorCodex` pid. A server then applies other chats' presses through `codex queue --thread` or a steer. Delivery to a chat the server did not start is untested (`docs/reference/codex-plugins/sessions-and-presses.md`). |
| omp | The omp process | A watch on the shown session's folder, plus the 10 s poll, in `ompPresses.follow`. | The session is the one omp shows, and the summary names its pid. |

The mod keeps the local follower's stop function as `stopLocalPresses`, beside `stopHerdrPresses`, so a hot reload stops the old one.

The rename gives each file to one process. Each drainer runs one drain of a folder at a time, but several processes can pass `owns`: two Claude Code processes on one conversation, or every Codex server under one app server. Press order across those processes is not kept.

## Failure cases

- A crash mid-write. Both sides write a temporary file and rename it. A crash leaves the temporary file behind, which no reader lists. Each host's start runs one shared sweep. It removes summary temporaries over 60 seconds old, and press temporaries and `.taken` files over two minutes old.
- A crash mid-apply. The drainer renames a file to `.taken` before it applies it, so a host that dies first leaves no file and no outcome. The press is lost, and Exact shows it unconfirmed.
- A stale summary. The reader drops a summary whose pid has ended, and the next writer of that client prunes it. A chat under the Codex app or the Codex daemon carries a pid that outlives the chat, so it reads as live until `SessionEnd` fires.
- A session that ends. The host removes its summary only. It leaves the press folder, so a press nobody applied reads as expired, not unconfirmed. Each press expires after two minutes, and the start sweep removes a folder whose files are all ten minutes old or more and whose session has no live summary.
- A press after the end. Exact's cached summary can still route a press there. `apply` sees that the summary's pid has ended and reports `not-taken`.
- A press held for the turn's end. `expires-at` is checked when the press starts. A press whose message the host holds until the turn ends records `applied` once the message is queued, and the message is sent when the turn ends, even past two minutes.
- The mod with no pid. `sessionPid` needs exactly one Claude Code process that names the conversation. Without one, the mod writes no summary and owns no presses.
- The mod at exit. `session.end` work shares a 1.5-second limit, and the exit path does not wait for the removal. A summary left behind names the exiting pid, so the reader drops it once the process is gone.
- An older host. It writes a registry entry and no summary. The reader falls back to the entry, which has no asks and no `remoteActions`, so Exact offers no press for that session.
- No state folder. With neither `XDG_STATE_HOME` nor `HOME`, a host writes nothing and follows nothing.

## What it replaced

- `writeSessionSummary` and `removeSessionSummary` replaced the registry writer. `hooks/mod/mod-summary.ts` keeps the mod's pid lookup, queue and `ended` guard. The shared sweep also removes the temporary registry files earlier builds left.
- The FeatureId `session-summary` replaced `session-registry`.
- The Herdr envelope and Herdr press folder stay. The envelope holds the whole session the Herdr look draws, and the Herdr look writes presses under its app home, on this machine and others. Both press folders share one drainer.

## Feature record

Add `session-summary` to `FeatureId` in `core/domain/client-features.ts`. It means the host writes its session's summary and applies the presses a scoped inbox writes.

- `clients-claude-code.ts` and `clients-omp.ts`: `full`.
- `clients-codex.ts`: `different`, with a row in `docs/looks/differences-hosts.md`. Its reason is that a chat under the Codex app or the Codex daemon carries a pid that outlives it, so a closed chat reads as live until `SessionEnd` fires.
- `clients-herdr.ts`, `clients-exact-web.ts` and `clients-exact-ios.ts`: `host`. Herdr reads its own publishes, and Exact reads summaries and writes presses.

The branch's `scoped-inbox` feature stays as it is. It records drawing the scopes.

## Settled with the scoped-inbox owner (12-06)

The owner approved this direction and settled seven questions.

1. Press outcomes go in the summary's `pressOutcomes`, as above. Exact maps `applied` to confirmed and the other three to their own states. A vanished file with no outcome reads as unconfirmed. The field and `reconcileLocalPressReceipt` landed with the scoped inbox.
2. `client` is the host's `ClientId`, and `host` is always `'local'` in a local summary.
3. Codex writes a summary for every session, Codex app chats included. Exact skips one the companion already lists, and the `endedAt` guard and the `different` row cover the pid that outlives a chat.
4. `apply` refuses a press, as `not-taken`, when the summary's pid has ended.
5. `registryToSummary` stays for one release after this ships, so older hosts stay readable. A later PR removes it and `session-registry.ts`.
6. `SummaryAsk.at` takes `row.at`, `stop.at` or `lastReplyAt`, else 0, never `writtenAt`.
7. Hosts do not set `INBOX_PARENT` in this work. `topologyFromEnv` serves callers that set it themselves, such as a coordinator. Passing the parent along automatically is a later change.
