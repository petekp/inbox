# Checked against Codex 0.172.0

Part of [Codex plugins and the Codex app](../codex-plugins.md).

Checked on 2026-11-26 against codex-cli 0.172.0, installed from npm in a scratch folder. The live checks ran `codex app-server` with an empty `HOME` and `CODEX_HOME`, no sign-in and a stand-in stdio MCP server that logs each start. No model was called. Source paths are in `openai/codex` at tag `rust-v0.172.0`.

## An optional MCP server can start at its first tool call

- **The feature is on [binary].** `codex features list` shows `mcp_lazy_stdio_startup  stable  true`. 0.164 has no such feature.
- **A second chat in the same app-server does not start an optional server [live].** Three `thread/start` calls in one app-server started the stand-in once, for the first chat. The other two sent no `mcpServer/startupStatus/updated`.
- **The server starts at the chat's first tool call [live].** `mcpServer/tool/call` on the second chat started a second process, which got `initialize`, `tools/list` and then the call.
- **`required = true` or turning the feature off starts it for every chat [live].** With either, each of the three chats started its own process.
- **The catalog cache lives in the app-server's process [source].** `codex-mcp/src/tool_catalog_cache.rs` keeps up to 32 catalogs for 30 minutes, in memory. So the first chat after an app-server starts always starts the server.
- **Why [source].** In `codex-mcp/src/connection_manager.rs`, a stdio server waits for its first call when the feature is on, the server is not `required` (or has `startup_readiness = "catalog"`), it is not a plugin the chat selected, and a cached catalog lists a tool its filter allows.

The inbox's `codex/plugin/.mcp.json` sets neither `required` nor `startup_readiness`, so its server is optional. In a second chat it starts when the agent or the tab first calls an inbox tool. A required server that fails makes `thread/start` fail ([MCP servers](mcp-servers.md)). In the Codex app, opening the tab is such a call, so the tab loads and its presses reach the agent before the agent calls an inbox tool. A `--no-daemon` CLI keeps its first chat's server for later chats. See [In the Codex app and a CLI](#in-the-codex-app-and-a-cli).

## Presses, hooks and the shared daemon

Read from the binary's `--help`, its generated app-server schema and the release notes for 0.168 to 0.172. Nothing here was run live.

- `codex queue` takes `--thread`, `--message` and `--resume`, as `codex/src/server-host.ts` sends them.
- The managed daemon still runs `app-server --listen unix://… --managed-daemon`, which `core/remote/codex-daemon.ts:isSharedDaemon` matches.
- `hooks/list` takes `cwds` or `threadId` and answers `data[]` of `{cwd, hooks[], errors[], warnings[]}`, each hook with `pluginId` and `trustStatus`, as `codex/src/hook-trust.ts` reads it.
- The release notes name no change to the rollout's `user_message` or `event_msg` lines.

## Untrusted context

- **`untrusted_as_tool_output` is on by default [binary].** It is stable and true in 0.172, and off in 0.164 and 0.166.
- **What it changes [source, PR 60487].** Untrusted context a client passes as `additionalContext` to `turn/start` or `turn/steer`, or an extension injects, reaches the model as a `function_call_output` item in the `agent` namespace instead of a user message. It does not touch MCP tool results. The inbox's presses pass `additionalContext: null` (`codex/src/app-steer.ts`).
- **Hooks keep their own path [source].** A hook's `additionalContext` becomes a `HookAdditionalContext` message recorded in the conversation (`core/src/hook_runtime.rs:record_additional_contexts`), as at [0.166](checked-0.166.md). The flag does not change it, so the guidance the inbox's hooks add reaches the model as before.

## In the Codex app and a CLI

Checked on 2026-11-29 in the inbox-ui VM: macOS 15.7.7, ChatGPT app 26.1120.50957 with its bundled codex-cli 0.171.0-alpha.13.2, and inbox 0.8.0 installed from the git marketplace. This is the CLI the app bundles, older than the 0.172 checks above. It lists `mcp_lazy_stdio_startup` as under development and off, so the check turned it on in `config.toml` under `[features]`, and `codex features list` then showed it true. The app steps then ran again with the feature off. A poller logged each inbox server process's start, end, parent and folder every 50 ms. Each server ran `./dist/server.mjs` from `~/.codex/plugins/cache/inbox/inbox/0.8.0`.

- **Opening the tab starts a server [live].** With the feature on, the first chat after the app started kept one server running. Then the check opened an earlier chat and sent nothing. That started only a server that ended within 2 seconds, while the app was calling `mcpServerStatus/list`. Which call started it was not checked. Clicking the Inbox tile on the side panel's New tab page started a server 1.3 seconds later. The app's log shows "Reading app resource" 50 ms after that, then "Calling app tool" for that chat. The tab drew the chat's open question within about 1.5 seconds of the click. So in this run the tab did not wait for the agent's first inbox tool call.
- **A press from the tab reaches the agent [live].** Pressing Explain on that question started a turn in the chat 6 seconds later. The chat's rollout, Codex's transcript file, shows the turn with `turn_trigger: "queue"` and the Explain message. The agent answered 5 seconds after that.
- **With the feature off, the app does the same [live].** Opening the earlier chat again started no server that stayed. Clicking the Inbox tile started one 1.2 seconds later and drew the question. So in the app, the feature made no difference this check could see.
- **A `--no-daemon` CLI keeps its first chat's server [live].** This ran in tmux, outside Herdr, with the feature on. The CLI started the inbox server at launch for its first chat. `/new` started no second server, and the first one was still running 31 minutes later with the CLI idle. No prompt was sent in either chat.
- **That server follows Herdr presses for later chats [source].** In a Herdr app terminal, the server applies presses for each Codex session published from that terminal that `runsHere` allows (`codex/src/server-herdr.ts:followCodexPresses`). The SessionStart hook publishes a new chat and moves the terminal's claim to it at the chat's first prompt. From then on, the chat's Herdr presses reach that server without an inbox tool call. No Herdr press was sent live, since the guest's Herdr app had no inbox mod loaded. A `codex` started without `--no-daemon` normally runs on the shared daemon, where the inbox follows no Herdr presses ([Hosts and Herdr](../../looks/differences-hosts-herdr.md)).
