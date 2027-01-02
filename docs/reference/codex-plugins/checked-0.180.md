# Checked against Codex 0.180.0

Part of [Codex plugins and the Codex app](../codex-plugins.md).

Checked on 2026-12-30 against codex-cli 0.180.0-alpha.5.1, the one the ChatGPT desktop app bundles. The live checks ran `codex exec` with an empty `HOME` and `CODEX_HOME`, a stand-in stdio MCP server that lists `record`, and a local server in place of the model. No model was called. Source paths are under `codex-rs/` in `openai/codex`.

## Which chat a Codex process has open

Checked on 2027-01-01 against codex-cli 0.180.0 from npm on macOS, with an empty `HOME` and `CODEX_HOME`, a local server in place of the model and a stand-in stdio MCP server that read its parent's open files with `lsof`. Every `codex` ran with `--no-daemon`.

- **Codex tells a server no chat at its start [live].** Its environment, `server/discover`, `initialize` and `tools/list` name none.
- **The process holds its chat's files open [live].** They are the chat's rollout and `$CODEX_HOME/thread-writer-locks/<thread id>.lock`. A new chat has only the lock until its first message.
- **A resumed chat is the only one held when the server starts [live].** That is so after `codex resume --last`, and after a choice in the list of `codex resume`. The server starts only after the choice. A chat that had run a subagent holds only its own files when it opens again.
- **Later chats add to it [live].** Just after `/new`, or `/resume` in an open chat, the process holds the files of both chats, and no second server starts. How long it keeps the first was not checked. A subagent adds its own files.
- **A native Codex started by its name shows in `ps` as `codex`, with no folder [live].** One started through npm shows its full path.

Codex 0.164.0 also opens the rollout of a chat as it resumes it, before its first message, by `RolloutRecorderParams::Resume` in `codex-rs/rollout/src/recorder.rs` (read, not run).

So `codex/src/resumed-chat.ts` takes a chat the command does not name only when the process holds no other. `/resume` in an open chat still gets no inbox until its first message.

## A tool schema over 5,000 bytes loses every field description

- **The limit [source].** Codex measures each MCP tool's input schema as compact JSON, in UTF-8 bytes. Above `DEFAULT_COMPACT_TOOL_SCHEMA_BYTES`, 5,000, it removes the `description` of every field. A schema still over the limit loses more. The code is in `tools/src/json_schema/compaction.rs` and `tools/src/json_schema.rs`. The value is the same at the tags `rust-v0.166.0`, `rust-v0.167.0-alpha.4.1`, `rust-v0.171.0-alpha.13.2`, `rust-v0.180.0-alpha.5.1` and `rust-v0.180.0`.
- **What the agent then sees [live].** With a `record` schema of 5,346 bytes, Codex listed each field with its name and type alone. With one of 4,725 bytes it listed every description. The tool's own description stays in both. Codex reports nothing.
- **A plugin can raise the limit [live].** `tool_input_schema_max_bytes` on a server in the plugin's `.mcp.json` sets the limit for its tools. With 16,000 there, the 5,346-byte schema kept its descriptions. The key is in `config/src/mcp_types.rs` at `rust-v0.158.0` and not at `rust-v0.155.0`. An older Codex keeps 5,000. The Inbox plugin does not set it.

`codex/tests/tool-schema-sizes.spec.ts` fails when a tool's schema passes 4,950 bytes. On 2026-12-30 the schemas took:

| Tool | Bytes |
| --- | --- |
| `record` | 4,921 |
| `set_milestones` | 1,359 |
| `order_prs` | 635 |
| `close` | 546 |
| `inbox_view` | 391 |
| `inbox_press` | 381 |
| `inbox` | 33 |
| `inbox_tab_page` | 33 |
