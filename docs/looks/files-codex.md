# Files: Codex

Part of [the look map](../looks.md#files). The tab page's files are in [Files: the Codex tab page](files-codex-tab.md).

| File | Role |
| --- | --- |
| `codex/src/arrivals.ts` | Codex adapter. The group types the Asks and Finds tabs draw, and the tab each group belongs to. |
| `codex/src/settle.ts` | Codex adapter. The poll's interval, which settled rows the tab draws, and how long the tab offers Undo. |
| `codex/src/list-input.ts` | Codex adapter. Sends the controller the person's presses, keys, scrolls and pointer moves on the list, which hold a due fold, an arrival and an agent's close. |
| `codex/src/texts.ts` | Codex adapter. Texts only Codex reads, and the `CODEX` host. |
| `codex/src/core.ts` | Codex host. Codex bindings over `core/runtime/session-turns.ts`, `core/runtime/session-status.ts` and `core/view/session-view.ts`, the tab view and tab helpers. `viewWithPresses` builds the tab view again from the session the server sent with it, with presses applied. |
| `codex/src/data-dir.ts` | Codex host. The data folder and the dev build, which the loader reads. It imports no shared module, so a shared-module change leaves the loader's bundle unchanged. |
| `codex/src/state.ts` | Codex host. Codex's state shape: `SessionState` extends the shared `Session` from `types/index.d.ts`, with `emptyState` and `upgraded`. It binds the shared file store in `node-host/session-state.ts` and re-exports its `readState`, `updateState`, `saveTyped`, `pruneSessions`, `useQuestionHistory`, `recordMatchesNow`, `sessionStore` and `statePath`. |
| `codex/src/summary.ts` | Codex host. `summaryOnWrite`: writes the session summary after each state written, from the hook, update and server processes, under a lock beside the state file, and skips a session whose `SessionEnd` set `endedAt`. A SessionStart hook gives the Codex process above it as the summary's pid, and the server gives its Codex ancestor. `SessionEnd` removes it with `removeEndedSummary` from `node-host/summary-publish.ts`. `CODEX_REMOTE_ACTIONS` are the remote actions Codex takes. |
| `codex/src/host.ts` | Codex host. `herdrOnWrite`, Codex's fields for the Herdr publisher. |
| `codex/src/server.ts` | Codex host. The MCP server: `makeServer`, which takes `ServerDeps` and answers each JSON-RPC call. Its `settled` resolves once the PR fetches, their state updates, the prune and the delegate check it started have ended. |
| `codex/src/server-tools.ts` | Codex host. The tools and tab page the server lists, the tool fields of the last list it gave, and the readers of a call's session, turn and arguments. |
| `codex/src/server-herdr.ts` | Codex host. `startCodexInHerdrApp`: in a Herdr app terminal, keeps the inbox's mod in the app current and removes the published sessions no live terminal can show. `codexHerdrAsk`: the question the Codex tab asks before it installs the Herdr mod, and its answer. |
| `codex/src/resumed-chat.ts` | Codex host. `publishResumedChat`: publishes the chat `codex resume` opened in a Herdr app terminal, since Codex runs no hook until the chat's first prompt. The chat is the one the command names, if Codex holds it open, else the only one Codex holds open. It leaves a terminal alone while another chat runs there. |
| `codex/src/held-chat.ts` | Codex host. `heldChats`: the chats a Codex process holds open, or null when its files cannot be read. |
| `codex/src/codex-command.ts` | Codex host. What a `codex` command line does: `isResume` says whether it opens a saved chat, `resumedChatOf` gives the chat it names, and `isInExecResume` says whether a hook runs under `codex exec resume`, where the hooks do nothing. |
| `codex/src/ancestor-commands.ts` | Codex host. `commandsAbove`: the command lines of a process and its ancestors, nearest first. |
| `codex/src/server-host.ts` | Codex host. The bindings `core/runtime/session-host.ts` runs on for presses, opening, sending a press's message and the session's background PR fetch. Also the tab view each answer carries, with the session it was built from. |
| `codex/src/message-queue.ts` | Codex host. Codex's queue of messages for a chat: adds one with `codex queue`, and reads through the app-server when the person typed into it. |
| `codex/src/app-server.ts` | Codex host. Runs a short-lived `codex app-server` over stdio for a few calls. |
| `codex/src/kept.ts` | Codex host. The messages Inbox keeps for the agent: what each waits for, which can go now, and what happens to them after a stop. |
| `codex/src/handover.ts` | Codex host. Gives a running turn the messages Inbox keeps, and settles each by the chat's log: arrived or not confirmed. |
| `codex/src/hook-handover.ts` | Codex host. Binds `codex/src/handover.ts` to the hooks. |
| `codex/src/changed-prs.ts` | Codex host. Reads the pull requests again before a kept press on one goes to the agent, and refuses the press when it no longer applies. |
| `codex/src/waiting-mark.ts` | Codex host. Keeps the folder that tells the PostToolUse command whether to start Node. |
| `codex/src/server-trust.ts` | Codex host. Whether Codex runs the inbox's hooks in a chat's folder. The server asks Codex in the background and caches the answer. |
| `codex/src/server-catch-up.ts` | Codex host. When the inbox has not seen a chat, the chat's first view copies a fork's ledger and starts a catch-up. |
| `codex/src/server-demo.ts` | Codex host. The demo session and its presses. |
| `codex/src/server-main.ts` | Codex host. The loader that Codex starts. It passes each request to the handler it reloads. |
| `codex/src/server-handler.ts` | Codex host. The request handler the loader reloads. When Codex closes the server's input, it stops the Herdr press watcher and the watch on the saved sessions, so the process can end. |
| `codex/src/update.ts` | Codex host. Binds `core/runtime/session-host.ts` update flows to `codex exec`. Reports a failed call with its process, which the shared flow saves in `callFailures`. |
| `codex/src/diagnostics.ts` | Codex host. Keeps only the diagnostic lines of a `codex exec` call's stderr, its errors and warnings. |
| `codex/src/update-main.ts` | Codex host. Entry point for the update process. |
| `codex/src/hook.ts` | Codex host. The hook logic that changes session state. |
| `codex/src/host-app.ts` | Codex host. Which desktop app this server runs in, and whether another app covers it, from macOS's `lsappinfo`. |
| `codex/src/tab-views.ts` | Codex host. Whether each chat's Inbox tab is in view, or covered by another app, from what its page says. |
| `codex/src/hook-input.ts` | Codex host. The input Codex gives a hook. |
| `codex/src/hook-deps.ts` | Codex host. What a hook run gets from the process that runs it, such as the clock and the Herdr terminal. |
| `codex/src/shell-lines.ts` | Codex host. Takes a refused or unrun shell call's line out of the turn's activity. |
| `codex/src/beside-prompt.ts` | Codex host. Gives the presses still waiting for Cancel, and the messages Inbox keeps, beside a typed prompt when they fit. |
| `codex/src/inbox-command.ts` | Codex host. The skill mentions that open the inbox from UserPromptSubmit, the lines for a CLI outside Herdr or in the shared daemon, and the block that answers them. |
| `codex/src/hook-main.ts` | Codex host. Entry point for the hooks. |
| `codex/src/demo.ts` | Codex host. Turns the shared demo data into a session. |
| `codex/src/transcript.ts` | Codex host. Reads the Codex session transcript, which Codex calls the rollout. Finds a chat's rollout and reads its tail and history. |
| `codex/src/rollout-file.ts` | Codex host. Reads a rollout file's bytes: its start, or its end before an offset. Streams a rollout Codex compressed with zstd, and keeps the end of a few once read. |
| `codex/src/rollout-rows.ts` | Codex host. The rollout's row types and the readers of a row's payload and text. Also reads the first row, `session_meta`. |
| `codex/src/rollout-turns.ts` | Codex host. Finds the turns in the rollout's lines: a turn's dialogs, commands and plan, the conversation, and where each turn starts and ends. |
| `codex/src/lost-turn.ts` | Codex host. The Codex process that runs a turn, and whether a turn with no end in the rollout was lost with it. `chatReopened` ends the turn a chat was saved in, and that turn's helpers, as a new Codex opens the chat. |
| `codex/src/rollout-commands.ts` | Codex host. Reads the shell commands, patches and tool calls in rollout rows, and words them as activity lines. |
| `codex/src/rollout-unran.ts` | Codex host. Finds the tool calls of a turn that did not run, because the person declined them or a hook blocked them, and gives their activity lines and the delegates their herdr commands name. |
| `codex/src/rollout-arrivals.ts` | Codex host. Marks a press arrived when the rollout holds its message as a user message and no prompt hook matched it. A message `codex queue` puts into a running turn can arrive that way. |
| `codex/src/delegate-calls.ts` | Codex host. Keeps each `herdr agent` command's delegate rows as they were before the command, and puts them back when the command did not run. |
| `codex/src/shared-daemon.ts` | Codex host. `withoutSharedTerminal` removes `HC_TERMINAL_ID` from a hook's or server's environment when it runs under the Codex app server that no terminal owns, which every Codex CLI started without `--no-daemon` shares, as `core/remote/codex-daemon.ts:isSharedDaemon` tells it. The terminal the environment names is then the one that started the daemon, so the process reports to no terminal and logs why. |
| `codex/src/cli.ts` | Codex host. Finds the codex binary the app runs, and `ancestorCodex`, the Codex process above a hook, also one started by its name, which `ps` shows with no folder. The hooks, the server and the update process share it. |
| `codex/src/dialogs.ts` | Codex host. Notes the dialogs a Codex turn opened, words each as a line of the turn's activity, and closes a linked row when the person answers in the dialog. |
| `codex/src/dialog-taken.ts` | Codex host. Saves the questions of a dialog the agent is about to open as rows. Refuses the dialog while a look can show the rows, and otherwise links each row to its question. |
| `codex/src/dialog-reply.ts` | Codex host and adapter. The name of Codex's dialog tool, the dialog's reply form, the answers a reply in that form gives, and an inbox answer worded in it. It imports nothing from Node, so the tab bundles it to word an answer it draws applied. |
| `codex/src/history.ts` | Codex host. On the first sight of a session, takes a forked chat's ledger from its parent, or marks a session with earlier turns `behind`. At each later hook, marks it `behind` when the rollout holds turns that ended after `coveredTurn`, the newest turn the inbox covered. |
| `codex/src/hook-trust.ts` | Codex host. Whether Codex trusts the inbox's hooks, from the hooks Codex lists. |
| `codex/src/companion-listener.ts` | Codex host. Private socket, explicit chat scope and bounded requests. Codex runs a server for each chat, and one of them listens. It holds a lock until it stops, and a waiting one takes over within seconds once it ends, however it ended. |
| `codex/src/server-companion.ts` | Codex host. Companion access through the existing state and effects. |
