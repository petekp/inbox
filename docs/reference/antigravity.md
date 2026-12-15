# Antigravity CLI (agy) plugins

Checked on 2026-12-10 against agy 1.5.27 and 1.5.28 on macOS, and Herdr's `hc` 0.1.23. Facts marked [live 1.5.30] were checked later, on 1.5.30.

An Antigravity host for the inbox would be an agy plugin. A plugin packages lifecycle hooks (commands agy runs at fixed points in a turn) and a local MCP server (a process that serves tools over the Model Context Protocol). This file records what agy does, where each fact comes from, and which facts this repo checked live.

Versions this file was checked against:

| What | Version |
| --- | --- |
| `agy` on the test Mac | 1.5.27 and 1.5.28 (live), and 1.5.30 for the facts marked [live 1.5.30] |
| `agy` on m2, for the agent eval's harness | 1.5.29 (live, no model call) |
| Herdr's `hc`, on m2 | 0.1.23 (live) |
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
8. On 1.5.27 a PreToolUse hook that printed `{}` denied the tool call [live] (#2427, #2136). On 1.5.30, in a `-p` run, a user hook and a plugin hook that each printed `{}` let the call run [live 1.5.30].

## How to read the citations

| Label | Meaning |
| --- | --- |
| [doc] | agy's built-in docs: `hooks.md`, `plugins.md`, `mcp_servers.md` and `json_configs.md` |
| [web] | the public pages `antigravity.google/docs/cli/reference`, `/docs/settings?tab=cli` and `/docs/cli/headless` |
| [live] | seen in a probe run on 1.5.27, as described in "How the live checks ran" |
| [live 1.5.28] | seen in a probe run on 1.5.28, as described in `docs/plans/antigravity-host/spikes.md` |
| [live 1.5.30] | seen in a run on 1.5.30 |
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
- SessionStart fires with the first prompt, never at the idle start [live] (#2365). A conversation resumed with `agy -r` fires no SessionStart: its first hook is PreInvocation 0 with `initialNumSteps` above 1 [live 1.5.28].
- `/clear` starts a new `conversationId` in the same process, and SessionStart fires again at the next message [live 1.5.28].
- agy holds `presence/<conversationId>.lock` in its data folder open for the conversation its terminal shows. `/clear` creates the new conversation's lock about 50 ms after Enter and holds it instead. The old lock file stays on disk [live 1.5.30]. `lsof -p <agy pid>` lists the held lock [live 1.5.30 on macOS].
- From idle, typing a draft, clearing it with Ctrl-U, or typing `/clear` without Enter fires no hook, reports no status and changes no file [live 1.5.30].
- A subagent fires every hook in the same agy process, with its own `conversationId` and its parent's id as `rootConversationId`. While it runs, the parent gets Stop with `fullyIdle` false, then PreInvocation 0 with the same `lastUserInput`, then a final Stop [live 1.5.28].
- Every hook's parent process is the agy process [live 1.5.28]. agy runs a hook's command with `sh -c` on Unix and `cmd /c` on Windows, in the folder that holds `hooks.json` [doc 1.5.31]. Debian's `dash` stays the parent of a lone `-c` command unless the command starts with `exec`, and macOS `sh` replaces itself with it [inference].
- SessionStart and PreInvocation accept `{"injectSteps":[{"systemMessage":{"systemMessage":"…"}}]}`, and both reached the model [live 1.5.28]. An unknown top-level key voids the whole output [doc].
- After Esc, neither PostInvocation nor Stop runs [live] (#1348). The same holds after the person denies a permission prompt: agy shows "Interrupted" [live 1.5.28].
- On exit no hook runs [live].
- While a permission prompt waits, no hook runs. PostToolUse runs after the prompt is answered and the call runs [live] (#2001).
- `lastUserInput` is the raw prompt text. A turn agy starts on its own, after a background task ends, repeats the previous `lastUserInput` [live].
- On 1.5.27 a plugin PreToolUse hook printing `{}` denied the call, despite the docs saying user and workspace hooks fail open [live; doc] (#2427). On 1.5.30, checked 2026-12-14, a `-p` run with `--dangerously-skip-permissions` had a user hook and a plugin hook on `PreToolUse`, each matched to `*` and printing `{}`. Both ran on the `run_command` call, and the command ran [live 1.5.30]. That run made no MCP call. Whether `{}` leaves a call to the TUI's permission prompt is not checked [unknown].
- Hooks saw the launching terminal's `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HC_SCOPE`, and agy's `ANTIGRAVITY_CONVERSATION_ID` [live 1.5.28].
- A plugin's MCP server gets `PLUGIN_ROOT`, `PLUGIN_DATA`, `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HC_SCOPE`, and runs with `PLUGIN_ROOT` as its working folder [live 1.5.28]. `PLUGIN_DATA` is `~/.gemini/antigravity-cli/plugin_data/<plugin name>` [live 1.5.28].

## Transcript

- Each conversation's logs live at `~/.gemini/antigravity-cli/brain/<conversation id>/.system_generated/logs/`, as `transcript.jsonl` and `transcript_full.jsonl` [live]. The format is not documented [unknown] (#2473).
- When Stop runs, `transcript_full.jsonl` already holds the final PLANNER_RESPONSE with the reply in `content` [live].
- Record keys: `step_index`, `source` (USER_EXPLICIT, MODEL, SYSTEM), `type` (USER_INPUT, PLANNER_RESPONSE, GENERIC, SYSTEM_MESSAGE), `status` (DONE, ERROR), `created_at`, `content`, `error`, `model`, token counts, `thinking` and `tool_calls[{name,args}]` [live].
- On 1.5.27 each `args` value was itself a JSON-encoded string [live]. On 1.5.28 `args` held plain JSON values [live 1.5.28]. A reader should accept both.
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
- Each MCP tool call asks permission by default, with an option to save the rule [live]. The prompt offers allow once, allow for the conversation, allow always (saved to `settings.json`), and the three matching denials. `annotations.readOnlyHint` does not skip it [live 1.5.28].
- `permissions.allow` with `mcp(<server>/<tool>)` removes the prompt for that tool; checked through `--settings` [live 1.5.28]. `plugin.json` has no field that grants a plugin's own tools [doc].
- agy advertises MCP elicitation (`form` and `url`). The CLI answered an `elicitation/create` with `cancel` at once and showed nothing [live 1.5.28].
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
- A sign-in file agy cannot read makes `agy -p` exit 1 with "authentication required" before it starts any plugin MCP server. Its JSON answer then has `status` `ERROR`, an `error` and `finished_reason` `error` [live 1.5.29].
- With `--dangerously-skip-permissions`, `-p` approves every tool permission, and `cli.log` says so [live 1.5.29].
- `agy plugin list --json` and `agy models` call no model. `plugin list` gives each plugin under `config/plugins` with `enabled`, `mcpServers` and `hooks`. `agy models` lists the models the sign-in offers, and exits 1 without a sign-in it can read [live 1.5.29].
- A new home gets agy's built-in skills and a `swarm` plugin under `antigravity-cli/builtin/` at the first command. `plugin list` does not list `swarm`, whose only part is a side panel for the app [live 1.5.29].
- `HOME=<folder>` also moves the home of every tool agy starts. A Node version shim run by a hook created its own folder in the scratch home [live] (#1784).

## `hc send` into the agy TUI

- A multi-line message arrives as one message [live].
- A message sent during a turn is queued and runs as its own turn afterward [live].
- With a permission prompt or ask_question open, `hc send` refuses with exit 9, `kind: "blocked"`. `hc get --json` reports the dialog's kind and question [live].
- `hc send --force` into an open dialog picks option 1 and drops the text [live].
- `hc interrupt` sends Esc, which stops the turn [live].

## Terminal status (escape sequence 7501)

- agy reports its state to the terminal as `ESC ] 7501 ; state=<s> : kind=<k> : app=antigravity : msg=<base64> BEL`, without the spaces [live 1.5.28]. `AGY_CLI_OSC7501=on` turns it on outside a terminal that asks for it [live 1.5.28].
- States: `idle`, `working`, `blocked` with kind `permission`, `question` or `auth`, `done` and `error` [live 1.5.28].
- `working` carries the conversation title. `done` carries the reply's first line and lasts until the next input. A permission prompt reads "Approve McpTool: <server>/<tool>", and a question carries its text [live 1.5.28].
- Esc, a denied permission and `/clear` report `idle` [live 1.5.28]. So does typing a draft after a reply ([issue #1467](https://github.com/petekp/inbox/issues/1467)) [live 1.5.30].
- In `hc read --lines 0 --json` with Herdr Core 0.1.23, the empty prompt appeared as a single `>` between horizontal rules above the shortcuts footer. A multiline draft occupied more lines [live 1.5.30].
- At 40 columns and under, the footer of an empty prompt reads only `? for shortcuts`. At 60 and wider it adds the mode and model on the right. While a draft shows, the footer drops `? for shortcuts` and keeps only the mode and model. Typing `/` opens a command menu below the box in place of the footer [live 1.5.30, tmux at 30, 40, 60, 80 and 120 columns].
- In a new home, the empty prompt first shows a hint as `> Auto mode: edits & safe commands …`, which reads like a draft. It went once a key was typed and cleared [live 1.5.30].
- At start, agy reports `blocked` with kind `auth` for about half a second while it signs in, then `idle` [live 1.5.28].
- Herdr shows the state, kind and decoded message as the terminal's `status` in `hc get --json`, and `hc events --json` pushes each change as a `status` event [live, hc 0.1.23, from recorded sequences].

## Model calls through `agy acp`

- `agy acp` is an Agent Client Protocol server over stdio. It takes `--gemini-dir`, `--app-data-dir` (relative paths only) and `--disable-telemetry` [live 1.5.28].
- `agy acp --agent <name>` runs a custom agent from `<workspace>/.agents/agents/<name>/agent.md`: YAML frontmatter, then an H1 line and the system text. With `excludeDefaultComponents: true` and `tools: []`, agy's own prompt is replaced and only `manage_task` stays offered. It works with `--gemini-dir` [live 1.5.28].
- `session/new` accepts `_meta.antigravity.systemPrompt.append`. `session/set_config_option` with `configId` `model` picks the model, such as `claude-sonnet-5-5` [live 1.5.28].
- A `--gemini-dir` with an empty `config/` and an `antigravity-cli` folder that holds only a link `antigravity-oauth-token` to the signed-in token file loads no plugins and keeps the sign-in [live 1.5.28 on m2]. Linking only the token file did not sign in on 1.5.27 [live].
- At start, `agy acp` deletes `<data folder>/plugin_data/<name>` for every plugin its `config` does not install, and logs "Removed the data directory of uninstalled plugin" [live 1.5.28 on m2]. A `--gemini-dir` whose `antigravity-cli` links to the person's data folder so deletes every plugin's data there. Reported as [google-antigravity/antigravity-cli#2482](https://github.com/google-antigravity/antigravity-cli/issues/2482).
- agy asks the client before tool use with `session/request_permission` [live 1.5.28].
- Each session is saved as a conversation in the `antigravity-cli` folder inside `--gemini-dir`. `agy conversations clean --yes <id>` deletes it but leaves its brain folder [live 1.5.28].

## Other agy facts

- A message that starts with `/` runs as an agy command, such as `/help`, and fires no hook. One that starts with `!` runs as a shell command, with the usual hooks [live 1.5.28].
- agy writes each MCP tool's schema to `mcp/<plugin>_<server>/<tool>.json` in its data folder. The file holds the tool's `name`, `description` and `parameters`, with each argument's description [live 1.5.30]. The model does not see tool descriptions in its context: it read that file before calling a tool, and when asked to quote a description without a tool call, it said it could not [live 1.5.28]. That holds for tools loaded on demand. A tool marked `_meta: {"antigravity/alwaysLoad": true}` in `tools/list` is declared to the model as `mcp_<plugin>_<server>_<tool>`, with its description and argument descriptions [live 1.5.28].
- A PreToolUse hook's docs list `allow`, `deny`, `ask` and `force_ask`, and its `matcher` selects tools by exact name [doc 1.5.28]. For an MCP tool, `allow` still showed the permission prompt, and `auto_approve` skipped it, in Auto and Default modes [live 1.5.28]. A call to a tool loaded on demand reaches hooks as `call_mcp_tool`, with `ServerName` and `ToolName` in its args [live 1.5.28].
- An MCP server's `tools/call` carries only the declared arguments, plus `_meta` with `antigravity.google/conversation_id`, `antigravity.google/root_conversation_id` and `antigravity.google/artifacts_dir`. The hook payload's args also hold agy's `toolSummary`. agy sends `server/discover` before `initialize`, with protocol version `2025-11-25` [live 1.5.28].
- New sessions start in Auto mode by default [live 1.5.28].
- During a background command, Stop fires with `fullyIdle` false and the status stays `working`. The command's PostToolUse arrives after that Stop [live 1.5.28].
- Closing the terminal sends the MCP server no SIGHUP. Its stdin closes about half a second later [live 1.5.28].
- A detached child that a Stop hook starts outlives the hook and the terminal [live 1.5.28].
- Deleting a conversation's `conversations/<id>.db` and `brain/<id>/` removes it from `agy conversations list` [live 1.5.28].
- Each `agy acp` run writes `log/acp-server-<time>-<pid>.log` (about 12 KB, no prompt text). Each TUI run writes `log/cli-<time>.log`, which holds the prompts [live 1.5.28].

- `update_steps` is agy's task list tool. Each call sends the whole list of `{title, status}` with status `pending`, `in_progress` or `done` [live 1.5.28].
- `ask_question` takes `questions[{question, options[], is_multi_select}]`. `invoke_subagent` takes `Prompt`, `Role` and `TypeName`, and its result names the child's conversation [live 1.5.28].
- `agy -c` resumes the newest CLI conversation, even one from another folder [live 1.5.28]. Never run it against a real agy home in a probe.
- Hook payload fields were the same on 1.5.27 and 1.5.28 [live 1.5.28].

## How the live checks ran

A probe plugin with hooks for every event and a two-tool MCP server logged each payload and message. agy ran under `HOME=<scratch folder>`, with model `gemini-4-neon-low`, in a throwaway Herdr terminal. Prompts went in with `hc send`. Headless runs used `agy -p --output-format json` in the same home.
