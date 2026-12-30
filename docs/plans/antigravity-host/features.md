# Antigravity host: the 39 host-owned features

Status: building. The host is on `next`. See [remaining release checks](../antigravity-host.md#before-the-host-ships).

These are the 34 features `core/domain/clients-herdr.ts` marks `host`, and 5 that the Herdr look draws from data only a host supplies. The Herdr look draws them all, but the host must supply their events. Each row gives agy's entry, where agy supplies the events, and the test or live check that backs a `full` entry. The [blockers page](blockers.md) defines the evidence labels. Facts are from agy 1.5.28 and `hc` 0.1.23.

"Skeleton test" means a test in `antigravity/tests` on this branch. "Host test" means a test the host build adds. "Live Herdr run" means the run of real agy in a Herdr app terminal that the [top page](../antigravity-host.md#before-the-host-ships) lists.

## Sessions and turns

| Feature | agy | Where agy supplies it | Backed by |
| --- | --- | --- | --- |
| `turn-working` | full | Hooks start and end turns. The terminal status ends a turn that got no Stop, after Esc or a denied permission [live]. | Skeleton test; live Herdr run |
| `remote-resume` | full | A turn that ends on an error, by a Stop with an `error` or an `error` terminal status, is an `api-error` stop, which Resume answers. A turn cut off by Esc or a denial reads as cut off, with no Resume [live]. | Host test; live Herdr run |
| `catch-up` | full | A new conversation's first message fires SessionStart. A resumed one fires none: its first hook is PreInvocation 0 with `initialNumSteps` above 1 [live]. The host then reads `transcript_full.jsonl`. | Skeleton test for the resumed start; host test for the transcript read |
| `failed-update-recovery` | full | The shared `runUpdates`, with catch-up from the transcript. | Host test |
| `ledger-behind-state` | full | Same as catch-up. | Host test |
| `fork-ledger` | different | No hook runs at a fork and no payload names the parent [live]. The host finds it by the transcripts in `Antigravity.app`, when the side pane opens Inbox or at the first message, and by agy's log in `agy` CLI. | Host test; live run |
| `exchange-trigger` | different | No hook names where a prompt came from. A turn agy starts itself repeats the earlier `lastUserInput` [live]. The host tells it from a typed message by the transcript and reads its trigger as unknown, as in Codex and omp. | none |
| `session-summary` | full | The summary's pid is the agy process. It ends when the MCP server's stdin closes, on exit, SIGHUP or SIGKILL [live]. `/clear` starts a new conversation in the same process [live], and the summary moves to it. | Host test; live Herdr run |

## Dialogs

| Feature | agy | Where agy supplies it | Backed by |
| --- | --- | --- | --- |
| `dialog-outcome` | full | `ask_question`'s PostToolUse result reads "A1: <answer>" or "A1: User Skipped" [live]. A permission prompt's outcome comes from the status: back to `working` means allowed, `idle` means denied [live]. | Host test on recorded payloads |
| `dialog-answer` | different | agy's dialogs block the turn, and `hc send` refuses a terminal with an open dialog [replay]. The person answers in agy, as in omp. | none |
| `dialog-answer-closes-copy` | full | The answer arrives in PostToolUse when the dialog ends [live]. | Host test |
| `dialog-descriptions` | unsupported | `ask_question` options are plain strings with no description [live]. | none |

## Tool calls

| Feature | agy | Where agy supplies it | Backed by |
| --- | --- | --- | --- |
| `ran-call-activity` | full | PostToolUse fires only for a call that ran. A denied call fires none [live]. | Skeleton test |
| `ran-call-delegates` | full | `run_command`'s PostToolUse carries `CommandLine` and its output [live], so `herdr agent` commands are read as in the other hosts. | Host test |
| `tool-output-urls` | full | `run_command`'s result holds the command's output [live]. | Host test |
| `pr-link-from-output` | full | Same. | Host test |
| `tool-result-line` | unsupported | The CLI draws an MCP call as "Called 1 MCP tool (<server>/<tool>)" and expands it to the text the model reads [live]. A plugin cannot set a line for the person. | none |
| `host-task-list` | full | agy's task list tool is `update_steps`. Its PostToolUse sends the whole list, each step with a title and a status of `pending`, `in_progress` or `done` [live]. | Host test on the recorded payload |
| `status-mid-turn-refresh` | full | PostToolUse gives the main agent's tool calls. Hooks block agy's loop [doc], so the hook starts the Status call apart from itself, as Codex's hook does. | Host test |
| `status-call-records` | full | Shared. The host saves each call's record as the others do. | Host test |

## Children and delegates

| Feature | agy | Where agy supplies it | Backed by |
| --- | --- | --- | --- |
| `status-children` | different | Subagents from `invoke_subagent`, whose result names the child's conversation, and from the child's own hooks [live]. Herdr delegates from `run_command`. agy reports no workflow runs. | Host test |
| `child-names` | full | `invoke_subagent`'s `Role` argument, such as "Kiwi Replier" [live]. | Host test |
| `delegate-asks` | full | Shared. A `tools/call` carries `conversation_id` and `root_conversation_id` in its `_meta` [live on 1.5.27]. A call from a child was not seen [unverified]. | Host test |
| `compare-in-background` | different | The Compare message asks the agent to compare in its own turn, as in Codex. When a subagent ends, agy starts a turn of its own with the result [live]. | none |
| `compare-page` | full | Shared. The host writes the page and opens it. | Host test; live Herdr run |

## Records and answers

| Feature | agy | Where agy supplies it | Backed by |
| --- | --- | --- | --- |
| `question-back-stays-open` | full | Shared `close` tool. | Agent eval for agy |
| `record-earlier-answers` | full | Shared `record` tool. | Agent eval for agy |

agy loads `record`, `close` and `order_prs` on demand. Its prompt lists them by name under `inbox_inbox`, and the guidance names the call, `call_mcp_tool` with `ServerName` `inbox_inbox` and the tool's name as `ToolName`. The model reads the tool's schema, with its description and each argument's description, from `mcp/inbox_inbox/<tool>.json`, then calls it [live 1.6.1]. The tools are not marked always loaded: past agy's customization budget, agy drops always-loaded plugin tools without saying so ([#1752](https://github.com/petekp/inbox/issues/1752)). The agent eval must show the model calls the tools right.

## Herdr

| Feature | agy | Where agy supplies it | Backed by |
| --- | --- | --- | --- |
| `herdr-sidebar` | full | `hc label` from the host, through node-host as in Codex. | Live Herdr run |
| `herdr-look` | full | The session file node-host publishes. The terminal's claim names the session, written by the hooks, which know the conversation. | Live Herdr run |
| `herdr-open` | unsupported | An agy plugin adds skills, rules, hooks and MCP servers, and no command [doc]. A skill runs through the model. Catching a typed word in PreInvocation and ending the call there would work, but it is a workaround. Upstream change: plugin commands that run without a model call. | none |
| `herdr-install` | different | The question cannot show in agy: MCP elicitation is answered `cancel` without showing anything [live]. Running the agy installer is the yes: it installs the mod, but keeps a no another host saved, or a mod the person removed, unless run with `--herdr-mod`. | none |
| `remote-typed-reply-admission` | full | The node-host press follower, then `hc send` (B1). | Skeleton test for delivery; live Herdr run |
| `remote-draft-retention` | full | The node-host press follower, as in Codex and omp. | Live Herdr run |

## Look-drawn features that need host data

| Feature | agy | Where agy supplies it | Backed by |
| --- | --- | --- | --- |
| `open-dialog-asks` | full | The terminal status: `blocked` with its kind and text [live]. The host publishes it as the open dialog. | Skeleton test; live Herdr run |
| `fold-on-typed-message` | full | A root PreInvocation 0 whose `lastUserInput` matches no sent message is one the person typed [live]. | Host test |
| `band-and-stop-rows` | different | Copies the Herdr look's entry. The stop comes from Stop's `terminationReason` and `error`, or an `error` status. | Host test |
| `stopped-session-send` | different | The host holds a message only while a turn runs or a dialog is open, so it never refuses one after the person stops a turn, as in omp. | none |
| `stopping-questions-first` | full | The turn's end and `fullyIdle`, which says whether a command still runs. | Shared test |
| `hooks-need-trust` | unsupported | agy ran the plugin's hooks without asking anyone to trust them [live], as omp does. | none |

## Not agy's

| Feature | agy | Reason |
| --- | --- | --- |
| `codex-desktop-companion` | unsupported | The connection to the Codex desktop app. agy publishes through Herdr instead. |
