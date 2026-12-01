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
| `codex/src/state.ts` | Codex host. One JSON state file per session, under a lock. `SessionState` extends the shared `Session` from `types/index.d.ts`. |
| `codex/src/lock.ts` | Codex host. `withLock` and `tryWithLock`: a lock on a file path that the hook, update and MCP server processes share, which a lock of a process that ended gives up. |
| `codex/src/registry.ts` | Codex host. `registryOnWrite`: writes the session registry entry after each state written, from the hook, update and server processes. A SessionStart hook gives the Codex process above it as the entry's pid, and the server gives its parent. `eachOnWrite` runs it beside the Herdr report. |
| `codex/src/preview-pages.ts` | Codex host. `codexPreviewPages`: the previews pages through `core/runtime/preview-pages.ts` with Node's file calls, which the server writes after each inbox tool call. |
| `codex/src/pid.ts` | Codex host. `isPidRunning`, which the command log and the session registry use to tell whether a process runs. |
| `codex/src/command-log.ts` | Codex host. `codexCommandStore`: a session's command log, in `<id>.commands.json` beside its state, under the file's lock, since the hook, update and server processes can all change it. |
| `codex/src/herdr-terminal.ts` | Codex host. The Codex session that runs in each Herdr app terminal, in `herdr-terminals/` under the data folder. A SessionStart hook saves the session and its Codex process there and removes the files of the Codex sessions that ran in the terminal before. A SessionEnd hook marks the terminal as running no session, removes the session's file and clears the terminal's labels. `herdrOnWrite` publishes and reports only the session the terminal runs, and `followCodexPresses` applies presses only for it while its Codex process runs. |
| `codex/src/herdr-log.ts` | Codex host. `herdrLog`, the log in `herdr.log` of why a Herdr report, press or command log change failed. |
| `codex/src/viewers.ts` | Codex host. A session's viewer leases, in `<id>.viewers.json` beside its state, so a heartbeat leaves the state file alone. |
| `codex/src/question-history.ts` | Codex host. The question history's file calls through `node:fs`, and the sessions Codex keeps, which seed its first history files. Each entry point turns the history on with `useQuestionHistory`. |
| `codex/src/host.ts` | Codex host. `codexStore`, the Codex store that `core/runtime/session-host.ts` runs on. |
| `codex/src/server.ts` | Codex host. The MCP server: `makeServer`, which takes `ServerDeps` and answers each JSON-RPC call. Its `settled` resolves once the PR fetches, their state updates, the prune and the delegate check it started have ended. |
| `codex/src/background.ts` | Codex host. `makeBackground`, which tracks the work the server starts and does not wait for, such as a PR fetch's state update, so `settled` can wait for it. |
| `codex/src/server-tools.ts` | Codex host. The tools and tab page the server lists, the tool fields of the last list it gave, and the readers of a call's session, turn and arguments. |
| `codex/src/server-herdr.ts` | Codex host. `followCodexPresses`: in a Herdr app terminal, the MCP server watches the presses folder and applies the presses for the Codex session this terminal publishes and runs. `followCodexSaves`: there it also watches the saved sessions this terminal publishes. |
| `codex/src/server-pr-links.ts` | Codex host. `linkedPrReads`: reads the PRs when a saved state shows a PR on the tab that no fetch has tried, as after a hook linked one. |
| `codex/src/clipboard.ts` | Codex host. Puts a copy press's text on the clipboard of the machine the server runs on, through `core/runtime/clipboard-commands.ts`, since the tab's frame gets no clipboard permission. |
| `codex/src/server-host.ts` | Codex host. The bindings `core/runtime/session-host.ts` runs on for presses, opening, sending a press's message and the session's background PR fetch. Also the tab view each answer carries, with the session it was built from. |
| `codex/src/app-steer.ts` | Codex host. Puts a press's message into a turn the ChatGPT app runs, through the app's IPC socket. The only code that speaks that socket. |
| `codex/src/server-trust.ts` | Codex host. Whether Codex runs the inbox's hooks in a chat's folder. The server asks Codex in the background and caches the answer. |
| `codex/src/server-catch-up.ts` | Codex host. When the inbox has not seen a chat, the chat's first view copies a fork's ledger and starts a catch-up. |
| `codex/src/server-demo.ts` | Codex host. The demo session and its presses. |
| `codex/src/server-main.ts` | Codex host. The loader that Codex starts. It passes each request to the handler it reloads. |
| `codex/src/server-handler.ts` | Codex host. The request handler the loader reloads. When Codex closes the server's input, it stops the Herdr press watcher and the watch on the saved sessions, so the process can end. |
| `codex/src/update.ts` | Codex host. Binds `core/runtime/session-host.ts` update flows to `codex exec`. Reports a failed call with its process, which the shared flow saves in `callFailures`. |
| `codex/src/diagnostics.ts` | Codex host. Keeps only the diagnostic lines of a `codex exec` call's stderr, its errors and warnings. |
| `codex/src/update-main.ts` | Codex host. Entry point for the update process. |
| `codex/src/hook.ts` | Codex host. The hook logic that changes session state. |
| `codex/src/hook-main.ts` | Codex host. Entry point for the hooks. |
| `codex/src/demo.ts` | Codex host. Turns the shared demo data into a session. |
| `codex/src/transcript.ts` | Codex host. Reads the Codex session transcript, which Codex calls the rollout. Finds a chat's rollout and reads its tail and history. |
| `codex/src/rollout-file.ts` | Codex host. Reads a rollout file's bytes: its start, or its end before an offset. Streams a rollout Codex compressed with zstd, and keeps the end of a few once read. |
| `codex/src/rollout-rows.ts` | Codex host. The rollout's row types and the readers of a row's payload and text. Also reads the first row, `session_meta`. |
| `codex/src/rollout-turns.ts` | Codex host. Finds the turns in the rollout's lines: a turn's dialogs, commands and plan, the conversation, and where each turn starts and ends. |
| `codex/src/rollout-commands.ts` | Codex host. Reads the shell commands, patches and tool calls in rollout rows, and words them as activity lines. |
| `codex/src/rollout-unran.ts` | Codex host. Finds the tool calls of a turn that did not run, because the person declined them or a hook blocked them, and gives their activity lines and the delegates their herdr commands name. |
| `codex/src/rollout-arrivals.ts` | Codex host. Marks a press arrived when the rollout holds its message as a user message and no prompt hook matched it. A message `codex queue` puts into a running turn can arrive that way. |
| `codex/src/delegate-calls.ts` | Codex host. Keeps each `herdr agent` command's delegate rows as they were before the command, and puts them back when the command did not run. |
| `codex/src/run.ts` | Codex host. Runs a command with Node. |
| `codex/src/shared-daemon.ts` | Codex host. `withoutSharedTerminal` removes `HC_TERMINAL_ID` from a hook's or server's environment when it runs under the Codex app server that no terminal owns, which every Codex CLI started without `--no-daemon` shares, as `core/remote/codex-daemon.ts:isSharedDaemon` tells it. The terminal the environment names is then the one that started the daemon, so the process reports to no terminal and logs why. |
| `codex/src/cli.ts` | Codex host. Finds the codex binary the app runs, and `ancestorCodex`, the Codex process above a hook. The hooks, the server and the update process share it. |
| `codex/src/dialogs.ts` | Codex host. Notes the dialogs a Codex turn opened, and words each as a line of the turn's activity. |
| `codex/src/dialog-reply.ts` | Codex host and adapter. The name of Codex's dialog tool, the dialog's reply form, the answers a reply in that form gives, and an inbox answer worded in it. It imports nothing from Node, so the tab bundles it to word an answer it draws applied. |
| `codex/src/history.ts` | Codex host. On the first sight of a session, takes a forked chat's ledger from its parent, or marks a session with earlier turns `behind`. At each later hook, marks it `behind` when the rollout holds turns that ended after `coveredTurn`, the newest turn the inbox covered. |
| `codex/src/hook-trust.ts` | Codex host. Whether Codex trusts the inbox's hooks, from the hooks Codex lists. |
| `codex/src/detached-update.ts` | Codex host. Starts the update in a detached process, so a long model call still finishes. |
| `codex/src/companion-listener.ts` | Codex host. Private socket, explicit chat scope and bounded requests. |
| `codex/src/server-companion.ts` | Codex host. Companion access through the existing state and effects. |
