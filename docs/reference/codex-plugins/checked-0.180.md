# Checked against Codex 0.180.0

Part of [Codex plugins and the Codex app](../codex-plugins.md).

Checked on 2026-12-30 against codex-cli 0.180.0-alpha.5.1, the one the ChatGPT desktop app bundles. The live checks ran `codex exec` with an empty `HOME` and `CODEX_HOME`, a stand-in stdio MCP server that lists `record`, and a local server in place of the model. No model was called. Source paths are under `codex-rs/` in `openai/codex`.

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
