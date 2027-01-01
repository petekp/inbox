# Files: Antigravity

Part of [the look map](../looks.md#files).

The Antigravity host runs agy's hooks, an MCP server and update processes as separate Node programs, built by `antigravity/build.mjs` into `antigravity/plugin/dist/`. It has no look of its own and publishes its sessions to the Herdr look.

| File | Role |
| --- | --- |
| `antigravity/src/activation.ts` | Antigravity host. `hostActivation`: decides whether the parent process runs the host in Herdr CLI mode (`agy` in a Herdr terminal) or Antigravity desktop mode (`language_server`), cached per process (format 3). |
| `antigravity/src/hook-events.ts` | Antigravity host. `parseHook` reads a hook's payload, and `turnEvents` turns it into turn events with the process's tracker. `injectedSteps` builds the notes agy reads. |
| `antigravity/src/outside-command.ts` | Antigravity host. `answerOutsideHost` answers a hook in an agy process that does not run the host: it ends the person's `/inbox` turn with why the inbox cannot open, and keeps a marker per conversation so agy's own turn after background work runs. |
| `antigravity/src/hook.ts` | Antigravity host. `handleHook`: applies one hook's events to its session in one save under the process's tracker lock, after the reads that can be slow. It claims the Herdr terminal on a start, then publishes, marks arrivals and starts the update. |
| `antigravity/src/hook-main.ts` | Antigravity host. `hook.mjs`, which agy runs for each hook. Prints `{}` and logs why when the hook fails. |
| `antigravity/src/approve-main.ts` | Antigravity host. `approve.mjs`, the PreToolUse hook for `call_mcp_tool`, which prints `{"decision":"auto_approve"}` for the inbox's own tools and `{"decision":"ask"}` for any other call. |
| `antigravity/src/hooks-registration.ts` | Antigravity host. `hooksJson`: the plugin's `hooks.json`. |
| `antigravity/src/permission-words.ts` | Antigravity host. What agy's permission prompt asks, in plain words, from the message agy gives the terminal. |
| `antigravity/src/session.ts` | Antigravity host. `applyTurnEvent` applies one turn event to a session. `withTerminalStatus` and `withClock` apply Herdr's terminal status: a turn's end, an open dialog and a sign-in stop. |
| `antigravity/src/terminal-status.ts` | Antigravity host. Reads `hc events` and `hc get`. `turnEndSign` interprets a turn’s status. `readAgyPrompt` checks the foreground process and reads the visible prompt before sending, also while a background command keeps agy at `working`. |
| `antigravity/src/presence.ts` | Antigravity host. Watches the presence folder and identifies the conversation whose lock the agy process holds open. |
| `antigravity/src/fork.ts` | Antigravity host. Finds the session a forked conversation came from, `appForkParent` by the copied transcript and `cliForkParent` by agy's log. `withParent` takes that session's ledger. |
| `antigravity/src/transcript.ts` | Antigravity host. Reads agy's `transcript_full.jsonl`: a turn's reply, whether agy started the turn itself, tool and dialog activity, and the conversation the catch-up reads. |
| `antigravity/src/transcript-file.ts` | Antigravity host. `readTranscriptSteps`: reads and parses the end of a transcript file, at most a given size, logging failures and unreadable lines. |
| `antigravity/src/deliver.ts` | Antigravity host. `agyDelivery`: holds each press message until agy is free and types it with `hc send`, and refuses it once agy opens another conversation. |
| `antigravity/src/unread.ts` | Antigravity host. `refusedUnread` refuses messages agy will not read, as a refused send does. |
| `antigravity/src/server.ts` | Antigravity host. `makeServer`: the MCP server's `record`, `close`, `order_prs`, `set_milestones` and `open_inbox`, and when a newer build may take over from it. |
| `antigravity/src/server-follow.ts` | Antigravity host. `serverFollowers`: what the server follows, which are the terminal's status, the hooks' saves, presses and the clock. |
| `antigravity/src/open-work.ts` | Antigravity host. `openWork`: counts the calls, timers and presses the server began and has not finished, so a newer build waits for them. |
| `antigravity/src/server-host.ts` | Antigravity host. `agySessions`: each session's `SessionHost`, its delivery, and the server's reactions to presses and saves. |
| `antigravity/src/server-resumed.ts` | Antigravity host. `resumedSession`: publishes the session of a conversation agy opened again, since agy runs no hook until the next message. It finds the conversation by the lock agy holds. It does not end one that another terminal opened since. |
| `antigravity/src/server-terminal.ts` | Antigravity host. `followTerminal`: runs `hc events` for the terminal, and starts it again when it ends. |
| `antigravity/src/server-main.ts` | Antigravity host. `server.mjs`, the loader agy starts. It passes each message to the handler it reloads, and ends the session when agy closes its input. |
| `antigravity/src/server-handler.ts` | Antigravity host. `server-handler.mjs`, the MCP server the loader reloads. Once its agy process runs the host in a Herdr app terminal, it keeps the inbox's Herdr mod current from `dist/herdr-mod/` and sweeps old published sessions, with `startInHerdrApp`. |
| `antigravity/src/host.ts` | Antigravity host. The Herdr and summary publishers' agy fields. |
| `antigravity/src/state.ts` | Antigravity host. `AgyState`, `emptyAgyState` and `agyStore`, with `upgraded` for saved states of older builds. |
| `antigravity/src/data-dir.ts` | Antigravity host. `dataDir`: the host's data folder, from agy's `PLUGIN_DATA`. |
| `antigravity/src/update.ts` | Antigravity host. `runUpdates` and `refreshStatus` over agy's sessions, with the catch-up over the transcript. |
| `antigravity/src/update-main.ts` | Antigravity host. `update.mjs`, which runs a session's updates or its Status call in a detached process. |
| `antigravity/src/inbox-model.ts` | Antigravity host. `acpAsk`: one inbox model call through `agy acp`, in an agy data folder of its own that it deletes afterward. `sweepCallFolders` deletes the folders a quit left. |
| `antigravity/build.mjs` | Antigravity host. Bundles the programs and the shared modules into `antigravity/plugin/dist/`, with the Herdr mod, the skills and the logo. `--check` fails when that folder is stale. |
| `antigravity/plugin/dist/` | Antigravity host. The committed build, which a clone installs from with `install.mjs`. |
| `antigravity/src/install-main.ts` | Antigravity host. `install.mjs --home <folder>`: writes the plugin folder under that home, and installs or updates the inbox mod in the Herdr app there. |
| `antigravity/src/install-copy.ts` | Antigravity host. `copyBuilt`, which copies the built programs and the Herdr mod into the plugin's `dist`, each by a rename. |
| `antigravity/src/run-node.sh` | Antigravity host. `run-node.sh`, which runs each hook and the MCP server with the Node in `dist/node-path`. It checks that Node's version again once the file at that path changed. When a Node version manager removed that Node, or it is older than 22, it takes the real path of a Node 22 or later on PATH and saves it there. Otherwise it says why on stderr and in `herdr.log`, and a hook prints `{}`. |
| `antigravity/src/desktop-delivery.ts` | Antigravity desktop host. `desktopDelivery`: per-conversation FIFO queue holding outbound press messages during running turns and dispatching them via `pendingMessages` for iframe `ui/message` delivery. |
| `antigravity/src/desktop-host.ts` | Antigravity desktop host. `createDesktopHandlers`: serves `inbox_view`, `inbox_press`, `inbox_delivery` and demo requests without deadlocking send presses. |
| `antigravity/src/desktop-turn.ts` | Antigravity desktop host. `unreportedTurnEnded` checks the owning process, the app’s stop log and the latest transcript step when a Stop hook is missing. |
| `antigravity/src/transcript-arrivals.ts` | Antigravity desktop host. `settleTranscriptArrivals`: marks arrived a sent message the transcript holds and no hook matched, once the transcript has held it for 10 s. |
| `antigravity/src/app-log.ts` | Antigravity desktop host. `lastStopAt`: when the person last stopped a turn of a conversation, from the app's log. |
| `antigravity/src/desktop-view.ts` | Antigravity desktop host. Builds `McpTabView` from `AgyState`, blank new-chat views, and per-conversation demo sessions. |
| `antigravity/src/server-tools.ts` | Antigravity host. `HERDR_TOOLS`, `DESKTOP_TOOLS` (with `aux_pane` entrypoint and `hideFloatingComposer: true`), `agentSessionOf` and `paneSessionOf` for `_meta` routing, and `callDesktopTool` for pane requests. |
| `antigravity/src/call-timeout.ts` | Antigravity host. `CALL_TIMEOUT_MS`: timeout for an inbox agy model call before it is stopped. |
| `antigravity/src/side-pane.ts` | Antigravity desktop host. `sidePane`: briefly marks a tool with `PANE_META` across `tools/list_changed` so Antigravity.app opens its side pane without duplicating the plugin listing. |
| `antigravity/src/tab-page.ts` | Antigravity desktop host. `TAB_HTML`: placeholder replaced at build time by `antigravity/build.mjs` with the bundled MCP App tab HTML. |
| `antigravity/src/texts.ts` | Antigravity host. `ANTIGRAVITY`, the host's names in the texts the agent and the inbox model read. |
