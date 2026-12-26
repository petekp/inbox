# Antigravity host: the four blockers

Status: building. The host is on `next`. See [remaining release checks](../antigravity-host.md#before-the-host-ships).

Each blocker gives the route the host takes, the evidence, the limits and the skeleton code that proves it. Evidence labels:

| Label | Meaning |
| --- | --- |
| live | seen in a probe of agy 1.5.28 on macOS, unless it names 1.5.27 |
| replay | agy's recorded escape sequences played into a Herdr terminal on m2, `hc` 0.1.23 |
| doc | agy's built-in docs or `hc --help` |
| code | the skeleton's tests, on recorded and path-scrubbed agy payloads |
| unverified | not seen |

## B1: delivering a press

A press in the Herdr look must reach agy as the person's next message. The inbox must then recognise that message as the press it sent.

Route: the host follows the Herdr look's presses with `followHerdrPresses` in `node-host/herdr-follow.ts`, as Codex and omp do. It delivers each message with `hc send <own terminal> <text>`.

- A message sent from inside a terminal to that same terminal arrives untagged and byte-exact [replay]. A send from another terminal arrives with an `<hc from=…>` tag, so the host only ever sends to its own terminal.
- Herdr pastes the text as one bracketed paste when the program asked for it, then sends Enter [replay]. agy took a three-line paste as one message [live].
- So `lastUserInput` in the next PreInvocation hook is the exact text. `notePrompt` in `core/runtime/session-turns.ts` matches it against the sent record, as in the other hosts [code].
- Plain `hc send` types into an idle, working or done terminal. It refuses a terminal with an open dialog, with exit 9 and kind `blocked`, and types nothing [replay; live on 1.5.27].
- `hc send --if idle` refuses a terminal whose status is `done`, with exit 10 [replay]. agy stays `done` after every finished turn until the next input [live]. So the host never uses `--if idle`.
- `hc send --force` into an open dialog picks its first option and drops the text [live on 1.5.27]. The host uses `--force` in one state only: agy reports a waiting plan as `blocked` though no dialog is open, and its prompt reads empty. It stops a forced send once a draft, a dialog or the plan's review shows.
- A message sent while a turn runs is queued by agy and runs as its own turn after the Stop [live]. The host still holds a message while its turn runs, as every host does, so that a Done message waits.

The host holds a message after exit 9 and sends it once the dialog closes. It reports any other failure on the press row.

- `hc send` waits while the person has an unfinished draft in the terminal [doc]. It types about 200 ms after the draft is cleared or sent. A draft left alone for Herdr's `draft_wait`, 60 s by default, gets the text typed after it, and the two are sent as one message. Stopping `hc send` before then types nothing [live, hc 0.1.23, into a stand-in program on m2]. A send still waiting reads as pending on the press row, not failed.
- Text that starts with `/` runs as an agy command, such as `/help`, and fires no hook [live]. Text that starts with `!` runs as a shell command [live]. Every message the shared code builds starts with fixed words, such as "Re" or "About", so no press starts with either.
- A draft and `/clear` can both change `done` to `idle` ([issue #1467](https://github.com/petekp/inbox/issues/1467)). Neither clearing a draft nor running `/clear` fires a hook. The host checks the foreground agy process, the empty prompt and the open conversation lock, and checks again every half second while the prompt or the conversation holds the message. A message held for a turn or a dialog waits for a hook.
- When the locks cannot be read or watched, a message goes unless a reply left the conversation unknown. After a reply, it waits until a hook names the conversation. The prompt check still guards a draft.
- A screen whose prompt the host does not recognize holds the message for 5 seconds. A turn or a lock wait restarts that time. If it is still unrecognized, the press reads Not sent with the reason, such as "the inbox could not find agy's prompt footer on screen", and its question reopens. A draft, a command menu or an open `/artifact` review never counts toward that time.
- Submitting `/clear` can empty the prompt before agy opens the new lock. The host rechecks after the prompt clears. Once the new conversation's lock opens, a held press reads Not sent with "left the conversation before the agent read it", and its question reopens. agy fires no hook until the next message, which ends the old session. An interrupted send waits for confirmation because repeating a paste could duplicate the message.

The live CLI check used agy 1.5.30 and Herdr Core 0.1.23. It entered a draft through `hc attach` and selected an answer through the Herdr controller. The draft remained unchanged beyond the default wait. Control-U cleared the draft and the original answer reached the same conversation once, without another prompt. In a separate check, submitting `/clear` while an answer waited reopened the old question once the new conversation started. The new conversation received only its own prompt. These checks used an attached terminal without a graphical window.

Skeleton: `antigravity/src/deliver.ts` and its tests. One test sends through a fake `hc`, then feeds a recorded PreInvocation whose `lastUserInput` is the sent text, and checks that the press reads as arrived.

## B2: the inbox model call

After each reply, the inbox makes its ledger call and its Status call to a model. The host needs a model it can call with a fixed system text and no tools, without the person's plugins, and without recursion into the inbox plugin.

Route: `agy acp`, agy's Agent Client Protocol server, run per call [live 1.5.28 on m2]:

- `agy acp --agent inbox-model --gemini-dir <dir> --disable-telemetry`, run in a working folder the host owns.
- `<dir>` holds an empty `config/` folder and an `antigravity-cli` folder of the call's own. That folder holds one link, `antigravity-oauth-token`, to the same file in the person's `~/.gemini/antigravity-cli`. The call so uses the person's sign-in and loads none of their plugins, skills, hooks or rules. No plugin's MCP server started [live 1.5.28 on m2].
- At start, agy deletes the `plugin_data/<name>` folder of every plugin its `config` does not install, and logs "Removed the data directory of uninstalled plugin". A link to the person's whole `antigravity-cli` folder so deleted the inbox's own state, and would delete every plugin's data [live 1.5.28 on m2]. With only the token linked, it deletes nothing outside the call's folder. Reported upstream as [google-antigravity/antigravity-cli#2482](https://github.com/google-antigravity/antigravity-cli/issues/2482).
- The host makes the token link again before each call, since a sign-in refresh may replace it with a file.
- The working folder holds `.agents/agents/inbox-model/agent.md`, a custom agent. Its frontmatter sets `excludeDefaultComponents: true`, `inheritMcp: false`, `subagent: false`, `mainAgent: true` and `tools: []`. Its body, after an H1 line, is the system text. agy uses that text in place of its own agent prompt. The model quoted the agent's first words as its instructions.
- `session/set_config_option` with `configId` `model` sets `claude-sonnet-5-5`.
- One built-in tool, `manage_task`, is still offered. `disabledTools` in the frontmatter did not remove it. agy asks the client before any tool use with `session/request_permission`, and the host rejects every request.
- One call used about 890 input tokens, against about 14,300 without the agent, and took about 5 s.

Pete decided on 12-11 to use the link for v1 and to file the remaining asks upstream. The link now names only the token file, since the whole-folder link deleted plugin data.

Limits:

- The sign-in. The call reads the person's token file through a link, so it depends on agy's file name for it. Linking only that file failed on 1.5.27 and works on 1.5.28 [live].
- Saved conversations. Each call runs in a data folder of its own under `<data>/model/calls/`, which the person's history does not list. agy saves the call's conversation, an `annotations/<id>.pbtxt` title, a `conversation_summaries.db` row and a log there. The host deletes the whole folder when the call ends, and the server's start deletes any a quit left. The folders are private to the person (0700).
- The leftover `manage_task` tool and the prompt the agent file supplies are close to the bare call the ledger and Status evals test, but not the same. The evals must run on this route before it ships.
- Not checked: whether the call's agy refreshing the shared sign-in signs out the running agy, and what happens when the model is unavailable or out of quota. Each failure must reach `overviewFailure` like any failed call.
- A run of `agy -p` is not a fallback. It loads every plugin, the inbox's own included, and has no option to stop that [live on 1.5.27] (#2472).

Upstream change that removes the first two limits: an `agy acp` option that keeps the existing sign-in while loading no customizations and saving nothing.

Skeleton: `antigravity/src/inbox-model.ts` still uses `_meta.antigravity.systemPrompt.append`. The build replaces that with the agent file. A fake ACP server in the tests covers a reply, a failed process, an error result, an empty reply, a timeout, a sign-in failure, rejected permissions and the cleanup.

## B3: activation

The plugin's hooks and MCP server start in every agy process, including `agy -p`, `agy usage` and a subagent. The host must act only in a person's interactive session in a Herdr app terminal.

Facts [live]:

- Every hook's parent process is the agy process. The MCP server's parent is the same agy process.
- In a Herdr terminal, that pid is the terminal's foreground pid, as `hc get --json` reports it.
- A run of `agy -p` fires every hook and starts the server, with `-p` in agy's argv.
- A subagent runs in the same agy process, with its own `conversationId` and its parent's id as `rootConversationId`.
- `/clear` starts a new `conversationId` in the same process. SessionStart fires again at the next message.
- When agy exits, the MCP server's stdin closes. That held for a closed terminal, Ctrl+C and SIGKILL. No hook fires on exit.

Rule: the process is the host when `HC_TERMINAL_ID` is set, the terminal's foreground pid is the agy pid, and agy's argv is interactive. Interactive means no `-p`, `--print` or `--prompt`, and no subcommand such as `acp`, `usage` or `conversations`. `-i`, also spelled `--prompt-interactive`, and `-c` and `-r` stay interactive.

The host decides this once per agy process and saves it, so each hook does not run `ps` and `hc get` again. A run of `agy -p`, an `agy acp` model call and any subcommand stay inert.

Where each part runs:

- The hooks start and end turns, and add the guidance and `inbox:` notes.
- The MCP server serves the tools and follows `hc events` for the terminal's status. It is the long-lived process.
- The ledger and Status calls run in a detached process, as in Codex. A detached child started by a Stop hook outlived the hook and the closed terminal [live].
- Closing the terminal did not send the server SIGHUP. Its stdin closed about half a second later [live], and that is when it ends the session.
- If the server dies mid-session, the hooks still start and end turns, and the next prompt cuts off a turn Esc left running. The server's death goes to the Herdr log. The look has no field for a host's notice yet, so it shows none.

Skeleton: `antigravity/src/activation.ts`, a pure decision over recorded argv lists and fake `hc get` output.

## B4: turn and dialog state

The inbox needs to know when a turn runs and when a dialog waits on the person. agy fires no hook for Esc, for a denied permission, or while a dialog waits. Antigravity.app has no terminal status, so there the PreToolUse hook on `ask_question` opens the dialog's row, and a permission prompt gets none.

Route: the hooks start and end turns, and Herdr's terminal status covers what they miss. agy reports its state to the terminal with escape sequence 7501, and Herdr publishes it as the terminal's status [live; replay]. `hc events --json` pushes each change as a `status` event [replay].

| What happens in agy | Hooks | Terminal status |
| --- | --- | --- |
| A turn starts | PreInvocation with `invocationNum` 0 | `working`, with the conversation title |
| The turn ends with nothing left running | Stop with `fullyIdle` true | `done`, with the reply's first line |
| A subagent still runs | Stop with `fullyIdle` false, then PreInvocation 0 again with the same `lastUserInput` | `working` |
| A background command still runs | Stop with `fullyIdle` false. The command's PostToolUse comes after that Stop, then PreInvocation 0 with the same `lastUserInput`, then the final Stop | `working` until the command ends |
| The person presses Esc | none | `idle` |
| A permission prompt opens | none | `blocked`, kind `permission`, "Approve McpTool: <server>/<tool>" |
| The person denies it | none | `idle`, and agy shows "Interrupted" |
| `ask_question` opens | PreToolUse, just before the dialog | `blocked`, kind `question`, the question text |
| The folder-trust dialog opens | none | `blocked`, kind `permission` |
| agy starts | none | `blocked`, kind `auth`, for about half a second while it signs in, then `idle` |
| `/clear` | none until the next message | `idle` |
| A resumed conversation (`agy -r`) | no SessionStart; PreInvocation 0 with `initialNumSteps` above 1 | `working` |

All rows are live on 1.5.28. Herdr passed each state, kind and decoded message through unchanged [replay]. `status_ms` changes only when the state changes [replay].

Rules:

- Only root payloads, whose `conversationId` equals `rootConversationId`, start or end turns. A child's payloads count as the child's activity.
- Every root Stop ends its turn, also with `fullyIdle` false: agy takes a message then. A PreInvocation 0 whose transcript shows a reply after the last message starts a turn nobody typed.
- `idle` while a turn runs ends it at once. That covers Esc and a denied permission.
- `done` and `error` never end a turn on their own, since the Stop hook can land after them. The host waits 15 seconds for Stop, then ends the turn through the shared path for a turn that lost its end.
- Only a status newer than the turn's start counts. A Stop after the host ended the turn changes nothing.
- A PostToolUse after a Stop with `fullyIdle` false belongs to the next exchange.
- The host acts on a status only while the terminal's foreground process is its own agy. A second agy started after Ctrl+Z reports to the same terminal.
- A status or payload the host cannot read goes to the Herdr log with the agy version. It never counts as nothing happening.
- `blocked` opens a dialog row with its kind and text. A `blocked` auth status opens a row only after it lasts 3 seconds, so the sign-in at start shows none.
- A PreInvocation 0 for a root conversation the process has not seen starts that conversation. The host adds the guidance there, since no SessionStart comes, and catches up from the transcript.

Skeleton: `antigravity/src/hook-events.ts` and `antigravity/src/terminal-status.ts`, tested on the recorded hook sequences and status timelines.

## Permission for record and close

agy asks the person before every MCP tool call, in Auto mode and in Default mode. The prompt offers six choices: allow once, allow for the conversation, allow always, which is saved to `settings.json`, and the three matching denials [live]. `readOnlyHint` does not skip it [live].

Route: a plugin PreToolUse hook that answers `{"decision": "auto_approve"}` for the inbox's own tools [live 1.5.28 on m2].

- agy loads the inbox's tools on demand, so each call reaches hooks as `call_mcp_tool`, with `ServerName` `inbox_inbox` and `ToolName` in its args. A `matcher` selects tools by name only, so a hook matched to `call_mcp_tool` runs before every server's on-demand calls.
- The plugin's `hooks.json` has a PreToolUse entry for this hook, matched to `call_mcp_tool`. The hook reads the call and answers `auto_approve` when `ServerName` is `inbox_inbox`, and `ask` otherwise, or when it cannot read the payload.
- An inbox `record` call ran with no prompt in Auto mode, and agy saved `auto_approve` on its step [live 1.6.1]. The hook answered 11 ms before the server got the call on 1.5.28 [live 1.5.28 on m2].
- Another server's on-demand tool, under the same hook, still showed agy's six-choice prompt. After "always allow in this conversation", its next call ran with no prompt [live 1.6.1].
- `{"decision": "allow"}`, which agy's hook docs give for this, did not skip the prompt. Neither did `allow` with `permissionOverrides: ["mcp(spike_srv/record)"]` [live 1.5.28].
- On agy 1.5.27, `{}` denied the call (#2427), so the hook never answers `{}`.
- The tools are not marked always loaded. Past agy's customization budget, agy drops always-loaded plugin tools without saying so, and `call_mcp_tool` then refuses them ([#1752](https://github.com/petekp/inbox/issues/1752)).

Pete chose this route on 12-11. It changes no file the person owns and leaves nothing behind at uninstall. The install writes no allow rules into the person's agy settings. The hook never answers `{}`, which denied the call on agy 1.5.27 (#2427).

MCP elicitation cannot carry an install question. agy advertises it, but the CLI answered `cancel` at once without showing anything [live].
