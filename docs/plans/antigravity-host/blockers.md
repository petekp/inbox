# Antigravity host: the four blockers

Status: proposed. A skeleton on the unmerged branch `agy-skeleton` proves the four blockers; nothing merges before Pete's go decision.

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

Route: the host follows the Herdr look's presses with `followHerdrPresses` in `node-host/herdr-follow.ts`, as Codex and omp do. It delivers each message with plain `hc send <own terminal> <text>`.

- A message sent from inside a terminal to that same terminal arrives untagged and byte-exact [replay]. A send from another terminal arrives with an `<hc from=…>` tag, so the host only ever sends to its own terminal.
- Herdr pastes the text as one bracketed paste when the program asked for it, then sends Enter [replay]. agy took a three-line paste as one message [live].
- So `lastUserInput` in the next PreInvocation hook is the exact text. `notePrompt` in `core/runtime/session-turns.ts` matches it against the sent record, as in the other hosts [code].
- Plain `hc send` types into an idle, working or done terminal. It refuses a terminal with an open dialog, with exit 9 and kind `blocked`, and types nothing [replay; live on 1.5.27].
- `hc send --if idle` refuses a terminal whose status is `done`, with exit 10 [replay]. agy stays `done` after every finished turn until the next input [live]. So the host never uses `--if idle`.
- `hc send --force` into an open dialog picks its first option and drops the text [live on 1.5.27]. The host never uses `--force`.
- A message sent while a turn runs is queued by agy and runs as its own turn after the Stop [live]. The host still holds a message while its turn runs, as every host does, so that a Done message waits.

The host holds a message after exit 9 and sends it once the dialog closes. It reports any other failure on the press row.

- `hc send` waits while the person has an unfinished draft in the terminal [doc]. How Herdr tells there is a draft in agy's input is unverified. A send still waiting reads as pending on the press row, not failed.
- Text that starts with `/` runs as an agy command, such as `/help`, and fires no hook [live]. Text that starts with `!` runs as a shell command [live]. Every message the shared code builds starts with fixed words, such as "Re" or "About", so no press starts with either.
- After `/clear`, held messages for the old conversation are dropped, since no hook says which conversation the next message reaches until it arrives.

Not seen yet: `hc send` run by agy's own plugin into agy inside a Herdr app terminal. The probes typed into agy through a pseudo-terminal, and sent with `hc` into a stand-in program. The live Herdr run covers it.

Skeleton: `antigravity/src/deliver.ts` and its tests. One test sends through a fake `hc`, then feeds a recorded PreInvocation whose `lastUserInput` is the sent text, and checks that the press reads as arrived.

## B2: the inbox model call

After each reply, the inbox makes its ledger call and its Status call to a model. The host needs a model it can call with a fixed system text and no tools, without the person's plugins, and without recursion into the inbox plugin.

Route: `agy acp`, agy's Agent Client Protocol server, run per call:

- `agy acp --gemini-dir <dir> --disable-telemetry`, in an empty working folder.
- `<dir>` holds an empty `config/` folder and a link `antigravity-cli` to the person's `~/.gemini/antigravity-cli`. The call so uses the person's sign-in and loads none of their plugins, skills, hooks or rules [live].
- `session/new` appends the system text to agy's own agent prompt through `_meta.antigravity.systemPrompt.append`. `session/set_config_option` sets the model to `claude-sonnet-5-5` [live]. agy still offers its tools to the model. The call so differs from the bare call the ledger and Status evals test, and those evals must run on this route.
- agy asks the client before any tool use with `session/request_permission`. The host rejects every request [live].
- One call took 3.5 to 4 s and about 9,450 tokens, most of them agy's own prompt [live].

Limits:

- The sign-in. Linking only the token file failed on 1.5.27. The link to the whole data folder works, but the call's agy can then read and write everything there. A plugin has no supported way to borrow the sign-in. One upstream change would remove this limit and the next two. It is an `agy acp` option for a bare model call. That call would use the existing sign-in, replace the system prompt, offer no tools and save no conversation.
- Saved conversations. Each call saves a conversation in the person's agy data folder. The host deletes its files directly: `conversations/<id>.db`, `brain/<id>/` and the call's `log/acp-server-*-<pid>.log`. That removed it from `agy conversations list`, and nothing else named it [live]. The host runs no agy command for this, since every agy command starts every plugin's MCP server. It saves each call's id as soon as the session opens, and deletes any left over at its next start. `agy -c` did not resume such a conversation in one probe [live].
- Not checked: whether the call's agy refreshing the shared sign-in signs out the running agy, and what happens when the model is unavailable or out of quota. Each failure must reach `overviewFailure` like any failed call.
- A run of `agy -p` is not a fallback. It loads every plugin, the inbox's own included, and has no option to stop that [live on 1.5.27] (#2472).

Skeleton: `antigravity/src/inbox-model.ts`. A fake ACP server in the tests covers a reply, a failed process, an error result, an empty reply, a timeout, a sign-in failure, rejected permissions and the cleanup.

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
- If the server dies mid-session, the hooks still start and end turns, and the next prompt cuts off a turn Esc left running. The look shows a notice that the server stopped.

Skeleton: `antigravity/src/activation.ts`, a pure decision over recorded argv lists and fake `hc get` output.

## B4: turn and dialog state

The inbox needs to know when a turn runs and when a dialog waits on the person. agy fires no hook for Esc, for a denied permission, or while a dialog waits.

Route: the hooks start and end turns, and Herdr's terminal status covers what they miss. agy reports its state to the terminal with escape sequence 7501, and Herdr publishes it as the terminal's status [live; replay]. `hc events --json` pushes each change as a `status` event [replay].

| What happens in agy | Hooks | Terminal status |
| --- | --- | --- |
| A turn starts | PreInvocation with `invocationNum` 0 | `working`, with the conversation title |
| The turn ends | Stop with `fullyIdle` true | `done`, with the reply's first line |
| A subagent still runs | Stop with `fullyIdle` false, then PreInvocation 0 again with the same `lastUserInput` | `working` |
| A background command still runs | Stop with `fullyIdle` false. The command's PostToolUse comes after that Stop, then PreInvocation 0 with the same `lastUserInput`, then the final Stop | `working` until the command ends |
| The person presses Esc | none | `idle` |
| A permission prompt opens | none | `blocked`, kind `permission`, "Approve McpTool: <server>/<tool>" |
| The person denies it | none | `idle`, and agy shows "Interrupted" |
| `ask_question` opens | none | `blocked`, kind `question`, the question text |
| The folder-trust dialog opens | none | `blocked`, kind `permission` |
| agy starts | none | `blocked`, kind `auth`, for about half a second while it signs in, then `idle` |
| `/clear` | none until the next message | `idle` |
| A resumed conversation (`agy -r`) | no SessionStart; PreInvocation 0 with `initialNumSteps` above 1 | `working` |

All rows are live on 1.5.28. Herdr passed each state, kind and decoded message through unchanged [replay]. `status_ms` changes only when the state changes [replay].

Rules:

- Only root payloads, whose `conversationId` equals `rootConversationId`, start or end turns. A child's payloads count as the child's activity.
- A turn ends at Stop with `fullyIdle` true. A PreInvocation 0 with the same `lastUserInput` after a `fullyIdle` false Stop continues the turn.
- `idle` while a turn runs ends it at once. That covers Esc and a denied permission.
- `done` and `error` never end a turn on their own, since the Stop hook can land after them. The host waits 15 seconds for Stop, then ends the turn through the shared path for a turn that lost its end.
- Only a status newer than the turn's start counts. A Stop after the host ended the turn changes nothing.
- A PostToolUse after a Stop with `fullyIdle` false belongs to the paused turn.
- The host acts on a status only while the terminal's foreground process is its own agy. A second agy started after Ctrl+Z reports to the same terminal.
- A status or payload the host cannot read shows a notice with the agy version. It never counts as nothing happening.
- `blocked` opens a dialog row with its kind and text. A `blocked` auth status opens a row only after it lasts 3 seconds, so the sign-in at start shows none.
- A PreInvocation 0 for a root conversation the process has not seen starts that conversation. The host adds the guidance there, since no SessionStart comes, and catches up from the transcript.

Skeleton: `antigravity/src/hook-events.ts` and `antigravity/src/terminal-status.ts`, tested on the recorded hook sequences and status timelines.

## Permission for record and close

agy asks the person before every MCP tool call. The prompt offers six choices: allow once, allow for the conversation, allow always, which is saved to `settings.json`, and the three matching denials [live]. `readOnlyHint` does not skip it [live].

An allow rule `mcp(inbox_inbox/record)` in `permissions.allow` removes the prompt for that tool [live, through `--settings`]. A plugin cannot grant its own tools: `plugin.json` has no field for it [doc]. So the host has two choices. The plan recommends the first, since with the second every first `record` of a conversation waits on a prompt.

- Ask once at install, and write `mcp(inbox_inbox/record)`, `mcp(inbox_inbox/close)` and `mcp(inbox_inbox/order_prs)` into the person's agy settings. This changes a file the person owns.
- Let agy ask on the first call of each tool, and let the person pick "always". Until they do, each record waits on a prompt, and the inbox shows that prompt as an open ask.

A third route needs a spike. agy's hook docs say a PreToolUse hook can answer `{"decision": "allow"}`, and its matcher selects tools by name. With the inbox tools marked always loaded, a plugin hook matched to their names could allow them with no prompt and no settings change. With tools loaded on demand, every MCP call reaches hooks as `call_mcp_tool`, and a hook has no neutral answer for other servers' calls: `{}` denies them (#2427). The spike checks the hook's tool name, the allow, and the cost of one process per call.

Upstream change that removes this: a plugin manifest field that grants the plugin's own MCP tools. MCP elicitation cannot carry the install question either. agy advertises it, but the CLI answered `cancel` at once without showing anything [live].
