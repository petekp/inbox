# Antigravity CLI (agy) plugins

Checked on 2026-12-10 against agy 1.5.27 on macOS.

An Antigravity host for the inbox would be an agy plugin. A plugin packages lifecycle hooks (commands agy runs at fixed points in a turn) and a local MCP server (a process that serves tools over the Model Context Protocol). This file records what agy does, where each fact comes from, and which facts this repo checked live.

Versions this file was checked against:

| What | Version |
| --- | --- |
| `agy` on the test Mac | 1.5.27 (live) |
| agy's built-in customization docs, shipped with the CLI under `antigravity-cli/builtin/skills/agy-customizations/docs/` | 1.5.27 |
| Public CLI reference, settings and headless pages | read 2026-12-10 |

## The facts that most constrain the inbox

Each fact is one line. The labels are defined in "How to read the citations".

1. No hook fires while a permission prompt or ask_question dialog waits, so a hook cannot show a pending question or approval [live] (#2001).
2. No hook fires at the idle start, on exit or on cancel. SessionStart arrives with the first prompt, and Stop does not run after Esc [live] (#2365, #1829, #1348).
3. Nothing in a hook payload says whether the person typed the prompt. A turn agy starts after a background task repeats the previous `lastUserInput` [live] (#2136).
4. Stop carries the stop reason but no reply text. The transcript already holds the reply when Stop runs [live].
5. The model reaches every plugin MCP tool through one built-in tool, `call_mcp_tool`, with the server named `<plugin>_<server>` [live].
6. The CLI ignores `_meta.ui.visibility: ["app"]`, so the model can call app-only tools [live] (#2391).
7. `agy -p` loads plugins, hooks, MCP servers and workspace rules, and saves its conversation. No per-call option turns these off [live] (#2472).
8. A plugin PreToolUse hook that prints `{}` denies the tool call [live] (#2427, #2136).

## How to read the citations

| Label | Meaning |
| --- | --- |
| [doc] | agy's built-in docs: `hooks.md`, `plugins.md`, `mcp_servers.md` and `json_configs.md` |
| [web] | the public pages `antigravity.google/docs/cli/reference`, `/docs/settings?tab=cli` and `/docs/cli/headless` |
| [live] | seen in a probe run on 1.5.27, as described in "How the live checks ran" |
| [inference] | follows from [live] evidence but was not observed directly |
| [unknown] | not checked |
| #n | an issue in `google-antigravity/antigravity-cli` |

## Plugin layout

- A plugin is a folder in `~/.gemini/config/plugins/<name>/` or `<workspace>/.agents/plugins/<name>/` [doc].
- It may hold `plugin.json`, `hooks.json` and `mcp_config.json` at its root [doc].
- `agy plugin validate <dir> --strict` checks a plugin; it warns when `plugin.json` has no version [live].
- agy has no flag or variable for its home on the main command. `--gemini-dir` and `--app-data-dir` exist only on `agy acp` [live] (#1784). `HOME=<folder>` moves everything under `~/.gemini` [live].

## Hooks

- A hook gets one JSON payload on stdin and must print JSON on stdout [doc]. agy runs it as a child process with `PLUGIN_ROOT` and `PLUGIN_DATA` set [live].
- Events: SessionStart, PreInvocation, PostInvocation, PreToolUse, PostToolUse and Stop [doc; live]. There is no SessionEnd, UserPromptSubmit or dialog event [doc; live].
- Every payload carries `conversationId`, `rootConversationId`, `workspacePaths`, `transcriptPath`, `artifactDirectoryPath`, `modelName`, `lastUserInput`, `hookEventName` and `cwd` [live]. The docs omit `rootConversationId` [doc].
- `transcriptPath` points at `transcript_full.jsonl` [live]. The docs' example names `transcript.jsonl` [doc].
- PreInvocation and PostInvocation add `invocationNum` and `initialNumSteps` [live].
- PreToolUse and PostToolUse add `toolCall{id,name,args}` and `stepIdx`; PostToolUse adds `error` [live].
- Stop adds `executionNum`, `terminationReason`, `error`, `fullyIdle` and `continuationActive` [live].
- `fullyIdle` is false while a background task still runs [live].
- SessionStart fires with the first prompt, never at the idle start [live] (#2365).
- After Esc, neither PostInvocation nor Stop runs [live] (#1348).
- On exit no hook runs [live].
- While a permission prompt waits, no hook runs. PostToolUse runs after the prompt is answered and the call runs [live] (#2001).
- `lastUserInput` is the raw prompt text. A turn agy starts on its own, after a background task ends, repeats the previous `lastUserInput` [live].
- A plugin PreToolUse hook printing `{}` denied the call, despite the docs saying user and workspace hooks fail open [live; doc] (#2427).
- Hooks saw the launching terminal's `HC_TERMINAL_ID`, and agy's `ANTIGRAVITY_CONVERSATION_ID` [live]. Only those variables were logged.

## Transcript

- Each conversation's logs live at `~/.gemini/antigravity-cli/brain/<conversation id>/.system_generated/logs/`, as `transcript.jsonl` and `transcript_full.jsonl` [live]. The format is not documented [unknown] (#2473).
- When Stop runs, `transcript_full.jsonl` already holds the final PLANNER_RESPONSE with the reply in `content` [live].
- Record keys: `step_index`, `source` (USER_EXPLICIT, MODEL, SYSTEM), `type` (USER_INPUT, PLANNER_RESPONSE, GENERIC, SYSTEM_MESSAGE), `status` (DONE, ERROR), `created_at`, `content`, `error`, `model`, token counts, `thinking` and `tool_calls[{name,args}]` [live].
- Each `args` value is itself a JSON-encoded string [live].
- A USER_INPUT `content` wraps the prompt in `<USER_REQUEST>` and adds `<ADDITIONAL_METADATA>` [live].
- While ask_question waits, the last record is a PLANNER_RESPONSE whose `tool_calls` holds the question and its options [live]. The answer arrives as a GENERIC step, such as "A1: red" or "A1: User Skipped" [live].
- After Esc, the transcript ends at the USER_INPUT step [live].

## MCP servers

- agy starts one server process per agy process, as its child. Every agy command starts it, `agy usage` included. The server's cwd is the plugin folder [live]. The docs do not say when a server starts or stops (#2473).
- agy closes the server's stdin when it exits [live]. That is the only exit signal a plugin gets [inference].
- The handshake sends `server/discover` (protocol `2026-07-28`) before `initialize` (protocol `2025-11-25`, with elicitation and roots). The probe server refused `server/discover`, and agy carried on [live].
- `notifications/roots/list_changed` arrives at the start of each turn [live].
- `tools/call` `_meta` carries `antigravity.google/conversation_id`, `antigravity.google/root_conversation_id`, `antigravity.google/artifacts_dir` and `progressToken` [live].
- The model calls `call_mcp_tool` with `ServerName` `<plugin>_<server>`, `ToolName` and `Arguments`. Hooks see the tool name `call_mcp_tool`, and the TUI labels the call `<plugin>_<server>/<tool>` [live].
- Each MCP tool call asks permission by default, with an option to save the rule [live].
- The server saw the launching terminal's `HC_TERMINAL_ID`. It did not get `ANTIGRAVITY_CONVERSATION_ID` [live].
- A tool with `_meta.ui.visibility: ["app"]` is listed to the model and callable [live] (#2391).

## Headless runs (`agy -p`)

- `--output-format json` returns `conversation_id`, `status`, `response`, `duration_seconds`, `num_turns` and `usage` [live].
- Plugins, hooks and MCP servers load in `-p` [live]. In a run where `toolPermission: "strict"` denied a tool, Stop did not fire [live].
- `--settings` accepts only documented CLI keys and refuses unknown ones [live]. None of the accepted keys turns off plugins, hooks, MCP servers or rules [web; live] (#2472).
- `--settings '{"toolPermission":"strict"}'` makes every tool that needs approval fail in `-p`. The run still exits 0, with a response naming the denied permission [live].
- An `AGENTS.md` in the working folder applies [live]. Global rules were not checked [unknown].
- Every run saves a conversation. `agy conversations clean --yes <id>` deletes it afterward [live].
- An empty home exits 1 with "Authentication required" [live]. The sign-in appears to live in `~/.gemini/antigravity-cli/antigravity-oauth-token`, so each home needs its own sign-in [inference]. This differs from #2276, which describes one shared OS credential entry.
- `HOME=<folder>` also moves the home of every tool agy starts. A Node version shim run by a hook created its own folder in the scratch home [live] (#1784).

## `hc send` into the agy TUI

- A multi-line message arrives as one message [live].
- A message sent during a turn is queued and runs as its own turn afterward [live].
- With a permission prompt or ask_question open, `hc send` refuses with exit 9, `kind: "blocked"`. `hc get --json` reports the dialog's kind and question [live].
- `hc send --force` into an open dialog picks option 1 and drops the text [live].
- `hc interrupt` sends Esc, which stops the turn [live].

## How the live checks ran

A probe plugin with hooks for every event and a two-tool MCP server logged each payload and message. agy ran under `HOME=<scratch folder>`, with model `gemini-4-neon-low`, in a throwaway Herdr terminal. Prompts went in with `hc send`. Headless runs used `agy -p --output-format json` in the same home.
