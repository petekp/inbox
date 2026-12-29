# Session ids and sending a press

Part of [Codex plugins and the Codex app](../codex-plugins.md).

## Session, thread and turn ids

A thread is Codex's stored conversation. A session id names the tree of
threads a root thread and its forks belong to. They differ after a fork.

- "`thread.sessionId` identifies the current live session tree root. Root
  threads use their own thread id as the session id; forked threads keep the
  session id of the root they came from. Clients should read the session id
  from `thread.sessionId` instead of deriving it from the thread id."
  (L/app-server#start-or-resume-a-thread)
  **A user fork has its own session id, unlike what the line above says.** [live 0.163.0-alpha.11]
  `thread/fork` returned a thread whose `sessionId` equals its own id, and `forkedFromId` the base thread's id. The
  fork's hooks (`session_id`) and the model's MCP calls (`x-codex-turn-metadata.session_id`) carried the fork's own id,
  and SessionStart ran with `source: "fork"`. Log: `step0/logs/r5.rpc.jsonl`, `r5.hooks.jsonl`, `r5.mcp.jsonl`. The
  source says the same (core/src/session/session.rs:928-950 [source 0.163.0]). The "root" in "root thread" is the
  thread the person started a chat in. A subagent takes its agent controller's session id, which is the root thread's (r7 shows this at depth 2). The `Thread` object also has
  `forkedFromId`, `parentThreadId` ("only be set if this thread is a
  subagent"), `ephemeral`, `section`, `projectId` [source]
  (GH/codex-rs/app-server-protocol/schema/typescript/v2/Thread.ts).
- **A fork's rollout names its parent.** [live] Codex 0.154.0, `thread/fork` on a rollout kept in a scratch
  `CODEX_HOME`: the fork's rollout starts with its own `session_meta` row, which has `forked_from_id` set to the
  parent's thread id, then the parent's rows including the parent's `session_meta`. A rollout that is not a fork has
  no `forked_from_id`; a subagent's has `parent_thread_id` instead. Every hook's `transcript_path` is that rollout,
  so the inbox reads the parent from the first row (`codex/src/rollout-rows.ts:forkedFromId`).
- **A rollout is found by thread id.** [live] On the test Mac, rollouts are
  `${CODEX_HOME:-~/.codex}/sessions/YYYY/MM/DD/rollout-<timestamp>-<thread id>.jsonl`, and the first row,
  `session_meta`, has `payload.id` equal to the thread id. Older files are compressed with zstd (`.jsonl.zst`)
  (`codex/src/transcript.ts:rolloutFor`). The inbox reads them on a Node that has `zlib.createZstdDecompress` (22.15
  and 23.8 on), streaming the file and keeping only the end it needs, and skips them on an older Node
  (`codex/src/rollout-file.ts`). Hooks, the server and the update run on `${CODEX_MCP_NODE_PATH:-node}`. The ChatGPT
  app 26.1027.51404 on the test Mac bundles one Node, v24.22.1, in `Contents/Resources/cua_node/bin/node`, and
  `@openai/codex` 0.164.0 from npm declares `node >=16`, so a CLI install uses whatever `node` is on the PATH. On the
  test Mac about nine in ten rollouts under `sessions/` are compressed too. The largest archived rollout, 143 MB
  compressed and 229 MB of text, streamed whole in 0.3 seconds. Finding it and reading its end through the inbox took
  0.8 seconds the first time and 1 ms after that. The MCP server's environment names no Codex home, so it uses
  `$CODEX_HOME`, else `~/.codex`.
- **Archiving a chat moves its rollout.** [live] Codex 0.164.0 on the test Mac: an archived chat's rollouts sit
  directly in `${CODEX_HOME:-~/.codex}/archived_sessions/`, with no date folders, their file names kept, reverted
  continuations included. Most there are compressed: 705 of 747 on the test Mac. The CLI has `codex archive` and
  `codex unarchive`, and the app-server has `thread/archive` and `thread/unarchive` [binary strings]. A move either
  way leaves the saved rollout path pointing at a file that is gone. So when the saved file is gone, the inbox looks
  the rollout up again by thread id under `sessions/`, then `archived_sessions/`, in the Codex home the saved path was
  in, and saves the path it finds (`codex/src/transcript.ts:withCurrentRollout`). The tab's turn check looks at most
  once a minute per chat, since a miss reads every day folder. Only a hook starts an update for a chat the inbox has
  seen, and an archived chat may run none, so the tab's view starts a catch-up for a chat whose ledger failed or fell
  behind. The session saves `openCatchUpKey`, so the view starts one only once until the ledger takes an answer or a
  turn starts, across the server processes Codex starts (`codex/src/server-catch-up.ts`).
- **The tab catches a chat up when it opens.** [live] The tab's `tools/call inbox_view` carries `_meta.thread_id`,
  which equals the hooks' `session_id`. For a chat the inbox has never heard from, the server finds the rollout by that
  id, copies a fork's parent ledger, marks the ledger `behind` when the rollout has earlier turns, and starts the update
  in a detached process (`codex/src/server.ts:makeServer`). In the Codex app on the test Mac, a resumed chat's rows
  appeared within a minute of opening its tab, with no message sent, and the server read `~/.codex/sessions`. A fork's
  tab sent the fork's own thread id, the one in its rollout's file name, and its state file took the parent's ledger.
  The first message after that ran the hooks and left the ledger as it was. A chat whose tab never opens waits for the
  hook of its next message.
- **Hooks.** `session_id` on hook input. "Subagent hooks use the parent
  session id." (L/hooks#common-input-fields) The SessionEnd example uses
  `"thr_123"`. [inference] The hook `session_id` is a thread id.
- **Three `_meta` shapes on MCP calls:**

  | Caller | Where the id is | Source |
  | --- | --- | --- |
  | The model | `_meta["x-codex-turn-metadata"]` with `session_id`, `thread_id`, `turn_id`, `turn_trigger`, `forked_from_thread_id`, `parent_thread_id`, `thread_source`, plus `_meta.callId` | [live] docs/plans/codex-plugin/step-0-and-results.md:60; [source] GH/codex-rs/core/src/mcp_tool_call.rs:1311-1344, turn_metadata.rs:275-312, :440-490, responses_metadata.rs:418-445 |
  | The desktop tab | `_meta.thread_id`, "equal to the hooks' `session_id`" | [live] docs/plans/codex-plugin/step-0-and-results.md:65 |
  | app-server `mcpServer/tool/call` | The caller's own `_meta` object with `threadId` added; `{threadId}` if the caller sent none; a non-object `_meta` passes unchanged. No `x-codex-turn-metadata`. | [source] GH/codex-rs/app-server/src/request_processors/mcp_processor.rs:16, :679-701, :715-737 |

- The model-call payload strips `agent_name`, `parent_turn_id` and
  `root_turn_id`, and adds `codex_version`. "Never serialize harness-owned tool
  inventory for external MCP servers." [source] (GH/codex-rs/core/src/turn_metadata.rs:275-312)
- **The inbox resolver.** `sessionOf` reads
  `x-codex-turn-metadata.session_id`, then `thread_id`, then `threadId`
  (codex/src/server-tools.ts:sessionOf). [live 0.163.0-alpha.11]
  In a user fork, `session_id` and `thread_id` are both the fork's own id, so reading `session_id` first keys state to
  the chat the person is in (`step0/logs/r5.mcp.jsonl`). Whether `codex queue --thread <session_id>` reaches that chat
  was not tested; see the Unknown table. The earlier inference that a fork sends the root's `session_id` was wrong. In
  a subagent, `session_id` is the controller's session id (the root's) and `thread_id` is the subagent's own.
- **Live transcripts on the test Mac** [live 2026-10-08, 60 most recent,
  metadata only]: 9 top-level threads had `id == session_id` and
  `thread_source: "user"`. 51 were subagent threads with
  `source: {subagent: …}` and `thread_source` `guardian_review` (45) or
  `subagent` (6); in all of them `id != session_id`, and in 28
  `session_id == parent_thread_id`. Whether plugin hooks fire in those
  threads: see "Subagents, guardians and hooks" (answered live 2026-10-21).
- A queued turn's `task_started` event in the rollout file has
  `turn_attribution.turn_trigger: "queue"`; the other turns had `null`
  [live 0.163.0]. Rollouts of the Codex app from
  0.163 to 0.180 also hold `composer`, `edit_user_message`, `remote_ios` and
  `automation_heartbeat_scheduled`, among others. A turn another agent
  started names it in `parent_turn_id` [rollouts read 2026-12-23]. In the CLI's
  own terminal a typed message has `user`. Codex writes the `task_started` row
  before it runs the prompt hook, about 80 ms before it writes the message, so
  the hook can read the trigger there [live 2026-12-29, 0.180.0-alpha.5.1,
  stand-in model]. The log also shows whether the person stopped the turn
  before, so the hook does not need the server to have seen the stop. `/compact`, and a
  prompt a hook blocks, as the inbox blocks `$inbox`, log a whole turn too, with
  no user message and `last_agent_message: null`. `/compact` names no trigger
  and runs no prompt hook [live 2026-12-29, 0.180.0-alpha.5.1]. In the app
  `composer` does not mean the message was just typed: one that waited in the
  app's own store starts its turn with `composer` too [live 2026-12-29, ChatGPT
  app 26.1218.51550]. The queue service starts the turn with
  `turn_trigger: Some("queue")` (ext/queue/src/service.rs:394, :441)
  [source 0.163.0]. That the model's MCP calls then carry it in
  `x-codex-turn-metadata` was not seen. [inference]

## Sending a press: `codex queue` and `thread/queue/*`

### What the code says [source]

- **No public doc mentions it.** The CLI overview lists 27 commands without
  `queue`; no fetched page or changelog entry contains "codex queue" or
  "thread/queue". (L/developer-commands?surface=cli#command-overview,
  L/app-server#api-overview, L/changelog)
- **Command.** "Queue a message for an existing session."
  (GH/codex-rs/cli/src/main.rs:209-210) `--thread <THREAD>` ("Session UUID or
  exact session name"), `--message <TEXT>` (non-empty), remote options and
  `-c` (GH/codex-rs/cli/src/queue_cmd.rs:12-27). "`codex queue` does not
  support image attachments" (queue_cmd.rs:45-47), although `--help` lists
  `-i/--image` [live 2026-10-08].
- **Path.** It sends `thread/queue/add` with one text input and a fresh
  UUIDv7 `clientUserMessageId` through a local or remote app-server
  (GH/codex-rs/tui/src/session_queue_commands.rs:1, :52, :111-126).
- **Daemon rule.** "--no-daemon cannot be used with codex queue. Queuing must
  discover the shared server to avoid writing through a separate server." It
  refuses to queue through an embedded server while a local daemon runs.
  (session_queue_commands.rs:32-50)
- **Name lookup.** A UUID goes straight to `thread/queue/add`. A name is
  looked up among active sessions only; a miss fails with "No active session
  found matching '{target}'." (session_queue_commands.rs:91-110)
- **Output.** "Queued message {id} for thread {thread_id}." (:78-81)
- **Old or gated servers.** "the {server} does not support thread/queue/add;
  update or restart the {server}", on method-not-found, an `experimentalApi`
  rejection, or "unknown variant `thread/queue/add`", through the implicit
  daemon or `--remote` only (:63-74, :130-142).
- **Methods.** `thread/queue/add`, `list`, `update`, `delete`, `reorder`,
  `start`, all `#[experimental]` (GH/codex-rs/app-server-protocol/src/protocol/common.rs:630-664).
  Notification `thread/queue/changed` with only `{ thread_id }`
  (common.rs:1960-1961; protocol/v2/thread.rs:2145-2147). It fires on add,
  update, reorder, delete and drain (GH/codex-rs/app-server/tests/suite/v2/thread_queue.rs:117-250).
- **Types.** `QueuedSubmission { id, input, clientUserMessageId }`. An update
  keeps `id` and `clientUserMessageId`. (protocol/v2/thread.rs:926-1027;
  thread_queue.rs:117-250)
- **Rejections** (GH/codex-rs/app-server/src/request_processors/thread_queue_processor.rs):
  - loaded ephemeral thread: "ephemeral thread does not support queued
    submissions" (:263-266);
  - unloaded archived thread: "session {id} is archived" (:284-287);
  - multi-agent-v2 sub-agents that cannot take direct input, and unloaded
    spawned sub-agents (:49-50, :296-313);
  - no service: "user message queue is unavailable" (:247-251);
  - bad image URLs and oversized input (:81, :325-329).
- **Cold threads.** `add` accepts a thread that is not loaded. `start` needs a
  loaded one, fails during an active turn, and fails while the server drains
  (:193-222, :253-292). A message added to an unloaded thread waits until the
  thread resumes. From 0.166.0, `codex queue --resume` resumes it; see
  "Checked against Codex 0.166.0".
- **Capacity.** "queue cannot contain more than 100 submissions"
  (thread_queue.rs:328-366).
- **Idle dispatch.** Adding to an idle thread starts the turn at once, with
  `"turn_trigger": "queue"` in the request's `x-codex-turn-metadata`
  (thread_queue.rs:369-428).
- **Durability.** A persisted queued item dispatches on cold resume.
  Interrupting a turn keeps the queue. (thread_queue.rs:430, :560, :864-948)
- **Daemon.** CLI 0.156.0 added `/daemon` and `--no-daemon`; 0.157.0
  "Enabled automatic background-server startup for eligible interactive
  sessions". (L/changelog)

### What this repo saw [live]

| Case | Result | Source |
| --- | --- | --- |
| Idle thread | Arrived as a plain user message; the model followed it; `UserPromptSubmit` fired with the exact text | docs/plans/codex-plugin/step-0-and-results.md:90 |
| Busy thread | Started its own turn 14 ms after the running turn ended | :358 |
| Hand-off | `codex queue` exits in about 0.2 s; a row appears in `~/.codex/queue_1.sqlite` | :359 |
| Server-started press | An app-server started the inbox server; `mcpServer/tool/call` pressed an answer; the server ran `codex queue`; the message started a turn | :398 |
| `codex exec resume` | Also reads the queue and delivered the message | :397 |
| Ephemeral thread | `codex queue` fails | :398 |

- **A running turn.** The queue starts an item only when the thread is idle. So
  while a turn runs, the inbox keeps the press itself (`codex/src/kept.ts`), and
  a hook gives the agent its text (`codex/src/handover.ts`): PostToolUse as
  `additionalContext`, or Stop with `decision: "block"` and the text as `reason`.
  - A Stop hook's block keeps the same turn going. The agent reads the reason as
    a user message inside `<hook_prompt>`, with its tags escaped [live
    2026-12-28, 0.180.0-alpha.5.1, stand-in model].
  - The inbox takes nothing out of Codex's queue. In the ChatGPT app it reads
    the queue with `thread/queue/list`, so an answer pressed after a message the
    person queued there does not go ahead of it. An item is
    `{id, input, clientUserMessageId}` with no time, but its id is a UUIDv7,
    whose first 48 bits hold the creation time in milliseconds.
  - With Follow-up behavior set to Queue, the app keeps a waiting message in
    that queue or in a private store of its own. A remote switch chooses which
    [live 2026-12-29, ChatGPT app 26.1218.51550]. The inbox does not read the
    private store, so an answer pressed after a message there can go ahead of it.
  - The CLI looks for a message another program queued about every 10 s, so an
    answer to an idle chat can start its turn up to 10 s later [live 2026-12-29,
    0.180.0-alpha.5.1].
  - `thread/queue/list` and `thread/queue/delete` are experimental, so a client
    sets `capabilities.experimentalApi`. Both are in 0.153.0 to 0.180.0 [source].
  - A message queued with Tab in the CLI is not in that list [live 2026-12-28].
  - A turn can end before the agent reads what a hook gave it. The inbox looks
    for the message's id in the chat's log, or for its words when it went beside
    a prompt. Without them, the row reads not confirmed, and the inbox never
    sends the message again.
- **After a stop.** Codex holds the queue when the person stops a turn, so a
  message queued then starts nothing. The app shows "Queue paused because you
  interrupted". In the CLI, the held message ran right after the turn of the
  next message the person typed, so it reached the agent last [live 2026-12-28,
  0.180.0-alpha.5.1, stand-in model]. So after a stop the inbox queues nothing.
  It holds the answer and gives it beside the person's next message. A turn that
  another agent's message starts gives nothing.
  - No other program can send `turn/steer` to a turn the ChatGPT app runs. The
    app runs its own app-server over a private connection.
- **Which binary.** The server uses the CLI path a hook saved, then
  `CODEX_CLI_PATH`, then `CODEX_APP_RUNTIME_CLI_PATH`, then its parent
  process if named `codex`, then `codex` (codex/src/cli.ts `findCli`,
  codex/src/message-queue.ts:queueMessage). The update process uses the same lookup.
- **`--resume`.** The server passes `--resume` when that binary's
  `queue --help` lists it, asked once per binary (codex/src/cli.ts
  `queueResumeCheck`). Older binaries reject the flag.
- A press from the tab in the desktop app is not yet confirmed end to end
  (docs/plans/codex-plugin.md:3-4).

### User-facing queue behavior [doc]

- "**Steer** adds the message to the current run… **Queue** saves the message
  for the next run." "Queued messages appear above the composer, where you can
  edit, reorder, send, or delete them." Follow-up behavior is a setting, with a
  shortcut for the other behavior on one message. (L/prompting#steering-and-queuing,
  L/reference/settings#general)
- CLI: "Press Tab while Codex is working to queue a follow-up". "Codex parses
  queued slash commands when they run." (L/developer-commands?surface=cli)
- iOS 1.2026.237 (2026-09-01): "Queued prompts now sync with the connected
  host, remain editable, and send even when the app is in the background."
  (L/changelog)
- [inference] A person can edit inbox-sent text before it runs, and an edit
  keeps the submission's ids. The UI should say "queued" until the turn
  starts.
