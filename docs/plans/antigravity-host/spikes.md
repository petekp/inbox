# Antigravity host: spikes

Status: building. The host is on `next`. See [remaining release checks](../antigravity-host.md#before-the-host-ships).

Each design point in this plan was seen in a disposable probe before it was written down. This page lists the probes, the versions they ran on and what they showed. Where only a workaround exists, it says so and names the upstream change that would remove it. The [blockers page](blockers.md) defines the evidence labels.

## How the probes ran

- agy 1.5.28 on macOS, under a scratch `HOME` that held a probe plugin and a link to the signed-in agy data folder. The model was `gemini-4-neon-low`.
- The 12-11 probes ran on m2, in an agy home made for them and signed in by Pete, from a Herdr terminal started with `AGY_CLI_DISABLE_AUTO_UPDATE=1`. The model was `gemini-4-neon-low` in the CLI and `claude-sonnet-5-5` over ACP.
- The probe plugin had hooks for SessionStart, PreInvocation, PostInvocation, PostToolUse and Stop, with no PreToolUse, since a PreToolUse hook that prints `{}` denies the call. Its MCP server served `record`, `close` and `ask`. Both logged every payload and message, with the process chain.
- A pseudo-terminal driver typed bracketed pastes and keys into the agy TUI, logged agy's escape sequence 7501 and closed the terminal with SIGHUP or SIGKILL.
- Herdr checks ran on m2 with `hc` 0.1.23. A stand-in program played agy's recorded escape sequences into a Herdr terminal, and `hc get --json` and `hc events --json` read them back. agy is not installed on m2.
- Every conversation a probe made was deleted afterward, with its history lines and brain folder.

## Results

| Question | Version | Result |
| --- | --- | --- |
| Does a self-sent `hc send` arrive untagged? | hc 0.1.23 | Yes, byte-exact, as one bracketed paste and then Enter. |
| Which `hc send` options fit agy? | hc 0.1.23 | Plain `hc send` only. `--if idle` refuses agy's `done` status with exit 10. `--force` answers a dialog. A blocked terminal gives exit 9. |
| What does agy report to the terminal? | agy 1.5.28 | `idle`, `working`, `blocked` with kind `permission`, `question` or `auth`, `done` and `error`, each with an optional message. |
| Does Herdr pass that through? | hc 0.1.23 | Yes. `hc get --json` shows state, kind and decoded message. `hc events --json` pushes one `status` event per change. |
| What happens after Esc, and after a denied permission? | agy 1.5.28 | No Stop and no PostInvocation. The status goes `idle`. |
| Does a message typed mid-turn get lost? | agy 1.5.28 | No. agy queues it and runs it as its own turn after the Stop. |
| How do subagents show in hooks? | agy 1.5.28 | Same process, own `conversationId`, parent's id as `rootConversationId`. The parent gets Stop with `fullyIdle` false, then PreInvocation 0 with the same `lastUserInput`, then a final Stop. |
| What does `/clear` do? | agy 1.5.28 | A new conversation in the same process. SessionStart fires at the next message. |
| What does resuming with `agy -r` fire? | agy 1.5.28 | No SessionStart. PreInvocation 0 with `initialNumSteps` 5. |
| Which process is the host? | agy 1.5.28 | Hooks and the MCP server are children of the agy process, which is the terminal's foreground process. `agy -p` fires every hook too. |
| How does the plugin learn that agy exited? | agy 1.5.28 | The MCP server's stdin closes on exit, SIGHUP and SIGKILL. No hook fires. |
| Do the guidance and `inbox:` notes reach the model? | agy 1.5.28 | Yes. A SessionStart `injectSteps` system message and a PreInvocation 0 one both did. |
| Do `record` and `close` prompt for permission? | agy 1.5.28 | Yes, both, with six choices. `readOnlyHint` changes nothing. An allow rule `mcp(<server>/<tool>)` removes the prompt for that tool. |
| Can the plugin ask the person a question itself? | agy 1.5.28 | No. agy advertises MCP elicitation but answered `cancel` at once without showing anything. |
| Can a model call run without the person's plugins? | agy 1.5.28 | Yes, through `agy acp` with a separate `--gemini-dir` that links the data folder. It saves a conversation the host must delete. |
| Does `agy -c` pick up such a conversation? | agy 1.5.28 | Not in one probe: it resumed the newest CLI conversation instead, even one from another folder. |
| What is agy's task list? | agy 1.5.28 | The `update_steps` tool, with the whole list in each call. |
| What happens while a background command runs? | agy 1.5.28 | Stop with `fullyIdle` false at once, status still `working`. The command's PostToolUse comes after that Stop, then the turn goes on and ends with a final Stop. |
| What do `/` and `!` at the start of a message do? | agy 1.5.28 | `/help` ran as an agy command and fired no hook. `!echo` ran as a shell command, with the usual hooks. |
| Can the model see an MCP tool's description? | agy 1.5.28 | Not for a tool loaded on demand. Asked to quote it without calling a tool, it said it could not. |
| Does `antigravity/alwaysLoad` show the description? | agy 1.5.28, m2 | Yes. The model quoted the tool's description and its argument's description word for word, and named the tool `mcp_spike_srv_record`. A tool without the mark stayed hidden. |
| Can a plugin hook skip the permission prompt for its own tool? | agy 1.5.28, m2 | Yes, with `{"decision": "auto_approve"}` from a PreToolUse hook matched to the tool's exact name, in Auto and Default modes. `allow`, with or without `permissionOverrides`, still prompted. An unmatched tool still prompted, and its call never reached the hook. |
| Does a custom agent give a bare model call over ACP? | agy 1.5.28, m2 | Nearly. `agy acp --agent` with a workspace agent that sets `excludeDefaultComponents: true` replaced agy's prompt with the agent's text. Input fell from about 14,300 tokens to about 890. One built-in tool, `manage_task`, was still offered. With `--gemini-dir` and its link, no plugin loaded. |
| What does an MCP server get with a call? | agy 1.5.28, m2 | The declared arguments only, plus `_meta` with the conversation id, the root conversation id and the artifacts folder. agy sends `server/discover` before `initialize`, and a method-not-found error to it is fine. |
| Does closing the terminal signal the MCP server? | agy 1.5.28 | No SIGHUP reached it. Its stdin closed about half a second later. |
| Does a detached child of a hook survive? | agy 1.5.28 | Yes, past the hook's end and the terminal's close. |
| Can the host delete a model call's conversation without running agy? | agy 1.5.28 | Yes. Deleting its `.db` file and brain folder removed it from `agy conversations list`. Only the call's `acp-server` log still named it, and that log held no prompt text. |
| Did hook payloads change between versions? | 1.5.27 to 1.5.28 | No. Every event carried the same fields. |
| Does the Antigravity desktop app load these plugins? | app 2.39.0 | Not checked live. Its data folder holds plugin data for the same plugin names, which suggests it does. Launching it would take over Pete's screen. |

## Workarounds and the upstream changes that would remove them

| Workaround | Upstream change |
| --- | --- |
| The model call signs in through a link to the person's agy token file, and the host deletes each call's saved conversation. | An `agy acp` option that keeps the existing sign-in while loading no customizations and saving nothing. |
| The model call is offered agy's `manage_task` tool, which the host refuses. | A custom agent setting that removes every built-in tool. |
| A PreToolUse hook answers `auto_approve` for the inbox's own tools. It matches every `call_mcp_tool` call, so it costs one process for each on-demand MCP call of any server, and `auto_approve` is not in agy's hook docs. | A plugin manifest field that grants the plugin's own MCP tools. |
| The host ends turns from Herdr's status, since Esc and a denial fire no hook. | A hook for a turn that ends without Stop, which #1348 asks for. Herdr's status stays a sound route without it. |
| Opening the Herdr look from agy is left out. Catching a typed word in PreInvocation would work but is a workaround. | Plugin commands that run without a model call. |
| The install question is asked by the installer, not in agy. | MCP elicitation shown in the CLI. |

No upstream issues were filed for this plan. Drafts wait for Pete's yes to their exact text.
