# agy MCP servers

Facts about the MCP servers a plugin brings, part of [the agy reference](antigravity.md), which says how to read the citations.

## Servers and tool calls

- agy starts one server process per agy process, as its child. Every agy command starts it, `agy usage` included. The server's cwd is the plugin folder [live]. The docs do not say when a server starts or stops (#2473).
- agy never starts that process again when the plugin's files change, so the inbox's server imports its own handler again (`node-host/handler-loader.ts`). One server process ran through six installs in Antigravity.app [live 2.43.1].
- agy closes the server's stdin when it exits [live]. That is the only exit signal a plugin gets [inference].
- The handshake sends `server/discover` (protocol `2026-07-28`) before `initialize` (protocol `2025-11-25`, with elicitation and roots). The probe server refused `server/discover`, and agy carried on [live].
- `notifications/roots/list_changed` arrives at the start of each turn [live].
- `tools/call` `_meta` carries `antigravity.google/conversation_id`, `antigravity.google/root_conversation_id`, `antigravity.google/artifacts_dir` and `progressToken` [live].
- The model calls `call_mcp_tool` with `ServerName` `<plugin>_<server>`, `ToolName` and `Arguments`. Hooks see the tool name `call_mcp_tool`, and the TUI labels the call `<plugin>_<server>/<tool>` [live].
- Each MCP tool call asks permission by default, with an option to save the rule [live]. The prompt offers allow once, allow for the conversation, allow always (saved to `settings.json`), and the three matching denials. `annotations.readOnlyHint` does not skip it [live 1.5.28].
- `permissions.allow` with `mcp(<server>/<tool>)` removes the prompt for that tool; checked through `--settings` [live 1.5.28]. `plugin.json` has no field that grants a plugin's own tools [doc].
- agy advertises MCP elicitation (`form` and `url`). The CLI answered an `elicitation/create` with `cancel` at once and showed nothing [live 1.5.28].
- The server saw the launching terminal's `HC_TERMINAL_ID`. It did not get `ANTIGRAVITY_CONVERSATION_ID` [live].
- A tool with `_meta.ui.visibility: ["app"]` is listed to the model and callable [live] (#2391).

## The side pane in Antigravity.app

- A tool names its side pane in `_meta`, as `com.google.antigravity/ui.entrypoints` with `type` `aux_pane` and `ui.resourceUri`. The app lists the pane under `+`, then Plugins, once for each tool that names one, also when they name the same page [live 2.43.1].
- When the agent calls such a tool, the app opens the pane as the answer arrives, and the prompt keeps the keys. It opens again at each call, also after the person closed it [live 2.43.1].
- The app reads `tools/list` again within 50 ms of `notifications/tools/list_changed`, also while a tool call runs [live 2.43.1]. It does not use the new list at once: an answer 1 ms after the read opened no pane, 3 of 3 times, and one 300 ms after it did [live 2.43.1].
- The app decides after the answer. A tool that named the pane only during the call opened nothing, and one that still named it 3 seconds after the answer opened it [live 2.43.1].
- `ui/initialize` answers with `hostContext`: `theme`, `platform` `web`, `displayMode` `inline`, `availableDisplayModes`, `locale`, `timeZone`, `toolInfo` and `styles.variables` [live 2.43.1]. The variables follow the app's own theme setting, not the one in macOS [live 2.43.1].
- `styles.variables` holds the `--color-background-*`, `--color-text-*`, `--color-border-*` and `--color-ring-*` colors and `--font-sans`. It has no `--font-mono`, and `styles` carries no font files [live 2.43.1]. `--font-sans` starts with Google Sans Flex, which the pane draws in the system font when the Mac lacks it [inference]. The inbox's page reads these colors:

  | Variable | Light | Dark |
  | --- | --- | --- |
  | `--color-background-primary` | `#FFFFFF` | `#070708` |
  | `--color-text-primary` | `#0A0A0C` | `#FFFFFF` |
  | `--color-text-secondary` | `#3F3F46` | `#BCBDC6` |

- `tools/list` names no conversation, and one server serves every conversation in the app [live 2.43.1].
