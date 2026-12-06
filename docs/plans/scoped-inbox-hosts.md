# Scoped inbox: summary writers and press handlers

Status: direction approved by the scoped-inbox owner on 12-06. Nothing here is built. It designs the host side of Package 3 of the scoped inbox, which `docs/plans/scoped-inbox.md` on branch `pkp/scoped-inbox` describes.

A scoped inbox is a view across sessions, such as Exact's `All` scope on a phone. Exact lists a session from a small summary file that its host writes. It acts on a session by writing a press file, which the host applies. This plan says how the Claude Code mod, Codex and omp write their summaries and apply those presses. It targets the scoped-inbox contracts as they stand. Where a host cannot meet one, the gap is a question for the scoped-inbox owner at the end.

## Who reads the summaries

Exact's bridge is the only reader. It lists local summaries through `createBridgeLocalProvider` (`exact/bridge/local-sessions.ts`). It skips any summary whose session id Herdr or the Codex desktop companion already lists (`exact/bridge/federation.ts`). Herdr's scope bar reads only Herdr publishes, through `HerdrProvider`. So the summary is how Exact sees a session that runs outside a Herdr app terminal and is not shared with the companion. A host cannot tell whether another reader already has its session, so every host writes its summary for every session.

## The contract

- The summary is a `SessionSummary` (`core/domain/session-tree.ts`), built by `sessionSummaryOf` (`core/remote/summary.ts`).
- `writeLocalSummary` (`core/remote/local-provider.ts`) writes it to `<state>/summaries/<client>-<sessionId>.json`. `<state>` is `localStateFolder(env)`: `$XDG_STATE_HOME/inbox`, else `~/.local/state/inbox`. It writes a temporary file and renames it over the summary. It skips the write when only `writtenAt` changed.
- The reader's `apply` writes a press to `<state>/presses/<sessionId>/<pressId>.json`. The file is a format-1 press file, as `pressFile` reads it, with `NO_HOLDS`. Its `when` holds a row-version check and an `expires-at` two minutes out (`withRemoteExpiry`).
- Exact reads each press's outcome from the summary's `pressOutcomes`. A press file that vanished with no outcome reads as unconfirmed, never confirmed. A file still there after two minutes reads as expired. `reconcileLocalPressReceipt` changes to this on `pkp/scoped-inbox`.
- The reader drops a summary whose `pid` no longer runs, and `apply` refuses a press, as `not-taken`, for such a summary. It falls back to the session registry entry, `<state>/registry/<host>-<id>.json`, for a session with no summary.

Each host fills the summary's fields this way:

- `provider` and `host` are both `'local'`, so `sessionKey` is `sessionKeyOf('local', 'local', id)`. `registryToSummary` gives a registry entry the same key, so a session keeps its key when its host starts writing summaries.
- `client` is the host's `ClientId`: `claude-code`, `codex` or `omp`. The file name and the reader's merge with registry entries both key on it.
- `name` is the project folder's last part, else the agent, as `registryToSummary` does.
- `role` and `explicitParentKey` come from `topologyFromEnv(env)`. `nativeParentKey` is null, since only Herdr knows a terminal's parent.
- `pid` is the process whose exit ends the session, the same pid the registry entry holds now.
- `capabilities.remoteActions` is the list the host's Herdr envelope sends: `REMOTE_ACTIONS`, without `resume` in Codex. `canFocus` is false. `openDialog` is the agent's open dialog.
- `pressOutcomes` holds the outcomes of the session's recent local presses, keyed by press id: `applied`, `stale`, `refused` or `expired`, with `at` and an optional `reason`. The host keeps the newest 16 in a local outcome map, apart from `lastHerdrPress`, so a local press never replaces a Herdr press's outcome.

## One writer: the summary takes over from the registry entry

The session registry already does most of this in all three hosts. `writeRegistryEntry` (`core/runtime/session-registry.ts`) runs on every state write. It writes atomically and skips unchanged entries. It keeps the owning pid when a writer passes null, and it removes the same host's entries whose process has ended. A summary holds every registry field a reader in this repo uses: the counts, `isTurnRunning`, `pid`, the project folder and the agent.

So each host writes a summary in place of its registry entry. A new `core/runtime/session-summary.ts` holds the writer, beside the registry in the runtime layer. `writeSessionSummary` builds the summary with `sessionSummaryOf` and writes it with `writeLocalSummary`. It keeps the saved pid when given null, as the registry does, and prunes ended entries the same way. `removeSessionSummary` removes the summary only while it still names the caller's pid. So when two processes run one conversation, the one that ends leaves the live one's summary in place.

`session-registry.ts` keeps `RegistryEntry` and `RegistryFiles`, because `local-provider.ts` imports both. Its writer and `removeRegistryEntry` go. Two files per session, with the same fields and written at the same moments, would be two paths. No reader in this repo reads the registry except the provider's fallback. `claude-code-setup`, `~/.claude/skills` and `~/.agents` have no reader either. Readers elsewhere are unverified.

## When each host writes

Every host writes on every state write, as the registry does. A write that changes nothing but `writtenAt` costs one read.

| Host | Writes on | Removes on |
| --- | --- | --- |
| Claude Code mod | `publishStatus` (`hooks/mod/mod-publish.ts`), in place of `writeModRegistry`, in its queue. That runs on each session write, turn start and end, dialog open and close, conversation load and command receipt. | `session.end`, including `/clear` and `/resume`, which go on in the same process. The `ended` guard in `mod-registry.ts` stops a late publish from writing it again. |
| Codex | Each process's `onWrite`, in place of `registryOnWrite` (`codex/src/registry.ts`): hooks, the update process and the MCP server. | The `SessionEnd` hook. It fires when a chat is archived or deleted, when Codex closes, and after 30 idle minutes with no client open (`docs/reference/codex-plugins/hooks-events-and-io.md`). |
| omp | `reportCounts` (`omp/src/host-sessions.ts`), in place of `reportRegistry`. | Switching away from a session, and shutdown (`reportEnded`). |

Codex needs three changes the others do not:

- Hooks, updates and the server are separate processes. A registry write reads the newest state without a lock, so two writes can land out of order. Codex writes the summary under a `.summary` lock beside the state file and reads the state inside it, as `herdrOnWrite` does with its `.herdr` lock.
- `codex/plugin/.mcp.json` passes the server only the variables in its `env_vars`. That list lacks `XDG_STATE_HOME`, `INBOX_PARENT` and `INBOX_ROLE`. So today the server writes registry entries to `~/.local/state/inbox` while hooks honor `XDG_STATE_HOME`. The three variables join the list.
- After `SessionEnd`, the server's next write would bring the summary back with the app server's live pid. `SessionEnd` saves `endedAt` in the Codex session state. The writer writes nothing while it is set, and the next `SessionStart` clears it. This is a new `SessionState` field, with a default in `upgraded`. The hook gets 3 seconds, so the removal takes the `.summary` lock with a timeout.

The pid also needs one rule in Codex. Hooks write the pid `ancestorCodex` finds at `SessionStart`, and the server writes `process.ppid`. Under Codex 0.169 the CLI runs threads in a daemon that outlives it, so the two can differ. Both processes take `ancestorCodex`'s pid, which the server reads once at start.

## Picking up presses

All three hosts already apply the Herdr look's press files, and the local files share their format. `pressDrainer` (`core/remote/herdr-app.ts`) lists a folder and asks `owns(sessionId)` first. It takes each format-1 file by renaming it, applies the files in press order and removes each one. It logs and removes a file `pressFile` refuses. `startHerdrFile` applies a press through `startPress`, which runs `applyPress` or `applyPrPress` and checks `when`. It saves the outcome as `lastHerdrPress`, and the next state write rewrites the summary.

Five shared changes let the local folder use that path.

- `pressDrainer` takes the folder to read in place of `appHome`. The Herdr caller passes `pressFolder(appHome, id)`, and the local caller passes `<state>/presses/<id>`.
- A new `isSummaryHere(read, state, client, id, pid)` is the local `owns` check, as `isPublishedHere` is for Herdr. It says whether the session's summary names this client and pid.
- A local file is admitted the way `startRemoteCommand` admits a phone's command, through `supportsRemotePress` and `isAgentStep` (`core/remote/remote-commands.ts`). So a `step` that would open a page or file on the desk is refused. The drainer accepts only format-1 press files from the local folder. It refuses a file with `result`, since `result` skips every `when` check, and it refuses look, collapse, viewer and format-2 files.
- `codex/src/server-herdr.ts` and `omp/src/host-presses.ts` hold the same `pressFiles` and `startFiles` calls. Those move to `node-host/`, and the local followers use them too. Press folders are made owner-only, as summary folders are.
- A local press saves its outcome in the local outcome map, not in `lastHerdrPress`. A press that applies records `applied`. A failed `when` check records `stale`, a file the drainer or the admission check refuses records `refused`, and a press past `expires-at` records `expired`. The next summary write carries it.

Each host finds and claims a press this way.

| Host | Applies in | Hears of a press by | Owns a session when |
| --- | --- | --- | --- |
| Claude Code mod | The Claude Code process | Reading the folder every `PRESS_POLL_MS` (10 s), at turn end and at mod start, since the engine has no file watch. A press can wait 10 s, well inside its two minutes. | The summary names this conversation and this pid. |
| Codex | The MCP server, in or out of Herdr. Today it follows presses only in a Herdr terminal. | A recursive watch on `<state>/presses`, plus the 10 s poll. | The summary's pid is the server's `ancestorCodex` pid. A server then applies other chats' presses through `codex queue --thread` or a steer. Delivery to a chat the server did not start is untested (`docs/reference/codex-plugins/sessions-and-presses.md`). |
| omp | The omp process | A watch on the shown session's folder, plus the 10 s poll, in `ompPresses.follow`. | The session is the one omp shows, and the summary names its pid. |

The mod keeps the local follower's stop function beside `mod.stopHerdrPresses`, so a hot reload stops the old one.

The rename gives each file to one process. Each drainer runs one drain of a folder at a time, but several processes can pass `owns`: two Claude Code processes on one conversation, or every Codex server under one app server. Press order across those processes is not kept.

## Failure cases

- A crash mid-write. Both sides write a temporary file and rename it. A crash leaves the temporary file behind, which no reader lists. Each host's start runs one shared sweep. It removes summary temporaries over 60 seconds old, and press temporaries and `.taken` files over two minutes old.
- A crash mid-apply. The drainer renames a file to `.taken` before it applies it, so a host that dies first leaves no file and no outcome. The press is lost, and Exact shows it unconfirmed.
- A stale summary. The reader drops a summary whose pid has ended, and the next writer of that client prunes it. A chat under the Codex app or the Codex daemon carries a pid that outlives the chat, so it reads as live until `SessionEnd` fires.
- A session that ends. The host removes its summary only. It leaves the press folder, so a press nobody applied reads as expired, not unconfirmed. Each press expires after two minutes, and the start sweep removes folders whose presses have all expired and whose session has no live summary.
- A press after the end. Exact's cached summary can still route a press there. `apply` sees that the summary's pid has ended and reports `not-taken`.
- A press held for the turn's end. `expires-at` is checked when the press starts. A message held until the turn ends is sent later, even past two minutes. For local presses the host checks `expires-at` again before it sends a held message, drops it, and records `expired`.
- The mod with no pid. `sessionPid` needs exactly one Claude Code process that names the conversation. Without one, the mod writes no summary and owns no presses, as with the registry today.
- The mod at exit. `session.end` work shares a 1.5-second limit, and the exit path does not wait for the removal. A summary left behind names the exiting pid, so the reader drops it once the process is gone.
- An older host. It writes a registry entry and no summary. The reader falls back to the entry, which has no asks and no `remoteActions`, so Exact offers no press for that session.
- No state folder. With neither `XDG_STATE_HOME` nor `HOME`, a host writes nothing and follows nothing.

## What this deletes or merges

- `writeRegistryEntry` and `removeRegistryEntry` give way to `writeSessionSummary` and `removeSessionSummary`. `hooks/mod/mod-registry.ts` becomes `mod-summary.ts` and keeps its pid lookup, queue and `ended` guard. Its sweep of an earlier build's temporary names gives way to the shared sweep. `codex/src/registry.ts` and omp's `reportRegistry` call the new writer.
- The FeatureId `session-registry` gives way to `session-summary`. Its row in `docs/looks/differences-hosts.md` goes, and so do the registry's rows in `docs/looks.md`, `owners-ledger-and-sessions.md`, `files-mod-storage.md`, `files-codex.md`, `files-shared-herdr.md` and `files-node-host.md`.
- `pressDrainer` takes a folder in place of `appHome`.
- The Herdr envelope and Herdr press folder stay. The envelope holds the whole session the Herdr look draws, and the Herdr look writes presses under its app home, on this machine and others. Both press folders share one drainer.

## Feature record

Add `session-summary` to `FeatureId` in `core/domain/client-features.ts`. It means the host writes its session's summary and applies the presses a scoped inbox writes.

- `clients-claude-code.ts` and `clients-omp.ts`: `full`.
- `clients-codex.ts`: `different`, with a row in `docs/looks/differences-hosts.md`. Its reason is that a chat under the Codex app or the Codex daemon carries a pid that outlives it, so a closed chat reads as live until `SessionEnd` fires.
- `clients-herdr.ts`, `clients-exact-web.ts` and `clients-exact-ios.ts`: `host`, as for `session-registry` today. Herdr reads its own publishes, and Exact reads summaries and writes presses.

The branch's `scoped-inbox` feature stays as it is. It records drawing the scopes.

This work touches `core/remote/herdr-app.ts` and `core/remote/remote-commands.ts`, which `pkp/scoped-inbox` also changes. Build it after that branch lands on `next`.

## Settled with the scoped-inbox owner (12-06)

The owner approved this direction and answered the seven questions the first draft raised.

1. Press outcomes go in the summary's `pressOutcomes`, as above. Exact maps `applied` to confirmed and the other three to their own states. A vanished file with no outcome reads as unconfirmed. The owner adds the field and the new `reconcileLocalPressReceipt` on `pkp/scoped-inbox`.
2. `client` is the host's `ClientId`, and `host` is always `'local'` in a local summary. The owner fixes the `writeLocalSummary` comment.
3. Codex writes a summary for every session, Codex app chats included. Exact skips one the companion already lists, and the `endedAt` guard and the `different` row cover the pid that outlives a chat.
4. `apply` refuses a press, as `not-taken`, when the summary's pid has ended. The owner makes this change.
5. `registryToSummary` stays for one release after this ships, so older hosts stay readable. A later PR removes it and `session-registry.ts`.
6. `SummaryAsk.at` takes `row.at`, `stop.at` or `lastReplyAt`, else 0, never `writtenAt`. The owner changes `core/remote/summary.ts`.
7. Hosts do not set `INBOX_PARENT` in this work. `topologyFromEnv` serves callers that set it themselves, such as a coordinator. Passing the parent along automatically is a later change.
