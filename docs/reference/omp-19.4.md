# omp 19.4

The sections up to "Evals" were checked on 2026-12-05 against `@oh-my-pi/pi-coding-agent` 19.4.4, installed from npm in a scratch folder, and live in tmux on 19.4.4. Each live check ran under `env -i` with a fresh `HOME` and a stand-in Messages API server. Source paths are under `pi-coding-agent/src/` in 19.4.4. Part of [omp.md](omp.md).

## Runs and turns

- **`/restart` during a turn [live 19.4.4].** omp sends `session_shutdown`, starts again in the same process with `--restore`, and sends `session_start`. It then retries the turn with `agent_start` and no `before_agent_start` (`task/restore.ts:restoreSession`). The inbox's start cuts off the saved running turn and keeps its prompt. It counts the retried run once, at `agent_start`. One ledger update ran, with the prompt and the retried reply.
- **A crash, then `--restore` [live 19.4.4].** Herdr restarts omp through OSC 7577 with the same `--restore` command (`utils/program-resume.ts`). After `kill -9` during a turn, `omp --restore <file>` sent `session_start`, then `agent_start` and `agent_end`. The turn counted once and no longer ran, and one ledger update ran. Not checked with Herdr itself, which needs the Herdr app.
- **Background results that arrive together start one turn [live 19.4.4].** Two background bash jobs ended within a second. omp sent one `async-result` message, which started one run. The inbox ran one ledger update for the turn that started the jobs and one for the turn their results started. That second exchange has no prompt and reads "started by: unknown", as "Turn with no prompt" in [differences-omp-host.md](../looks/differences-omp-host.md) says.
- **Print mode waits for background jobs [live 19.4.4].** With `async.printWake` on, its default, `omp -p` ended its loop with `willContinue` and `awaitingAsyncWork`, then ran another loop for the jobs' results. The session has no UI, so the inbox stays out of it: it wrote no state and called no model.
- **`/new` during a run sends no `agent_end` [live 19.4.4].** As on 19.2, the inbox cuts off the running turn of the session it leaves when the new one starts (`omp/src/host-turns.ts:start`). So the inbox never waits for that `agent_end`. omp 19.4.2 stops its status line when no `agent_end` arrives, and its notes name no case. This is likely one of them.
- **The terminal going away [live 19.4.4].** Killing the tmux session during a turn sent `session_shutdown`, and the inbox saved its state. No `agent_end` followed, so the saved turn still reads as running. Shutdown takes the session out of the registry and out of Herdr's published files, so no look shows that. The next start cuts the turn off.
- **Resuming a moved session [live 19.4.4].** `/move` and `/wt` move the session's file to the sessions folder of the new working folder. `omp --resume <id>` then opened the session with the same id. The inbox loaded its state, cut off the turn the last process left running, and drew the band and panel. Not checked: a session with two copies of its file, which omp 19.4.1's fix covers.

## `/move` and `/wt`

- **They end a running turn first [live 19.4.4].** Each aborts the run, which ends with a plain `agent_end` whose last message has `stopReason` `aborted`. Then omp moves the session (`modes/controllers/command-controller.ts:#relocateSession`) and adds a `session-move` custom message (`session/session-move-notice.ts`). That message starts no turn. No other extension event marks the move.
- **`ctx.cwd` follows the move [source and live 19.4.4].** It reads `sessionManager.getCwd()` (`extensibility/extensions/runner.ts`). The inbox saves the new folder, branch and GitHub repository as soon as any message ends in the new folder (`omp/src/session-folders.ts:sessionFolders`). A `!cd` the person runs moves the session with no message, so the inbox saves the move at the next message or turn end [source 19.4.4].

## Tools

- **Independent tool calls run together [live 19.4.4].** Two bash calls in one reply both started before either ended, and the shorter one ended first. The inbox keys each call by `toolCallId`, and the exchange listed each command once.
- **Two `ask` calls in one reply [live 19.4.4].** Both start at once. omp shows their dialogs one after the other, in call order. The inbox keeps every open ask in that order and names the first as the open dialog (`omp/src/host-activity.ts`).
- **A tool run as a command inside `bash` raises no tool events [live and source 19.4.4].** `gh --help` inside a bash call ran omp's `gh` tool. Only the bash call raised tool events, and the inbox noted it once. omp runs the nested tool through `dispatchToolCommand`, which calls its `execute` directly (`tools/tool-commands.ts`). Only a tool marked `discoverable` becomes a command. `todo`, `yield`, `ask`, `grep` and `web_search` never do (`TOOL_COMMAND_KEEP_TOP_LEVEL`), and neither do `bash` or a tool marked `essential`, as the inbox's are.

## Subagents

- **The `task` call carries no description [source 19.4.4].** Its input is `{context, tasks: [{task, solutionSpace, name?, agent?}]}`. omp writes a short label from the assignment with its tiny title model after the spawn (`task/label.ts:generateTaskLabel`). The label rides the first progress frame after it is ready, and the settled lifecycle frame. The `started` frame has `description` unset. The inbox names a new subagent's row by its id in words, as "Scout", and takes omp's label when a frame brings it (`omp/src/host-activity.ts`). Live, every row read "task", the frame's `agent`, before this. Not seen live: a label arriving, since the stand-in setup made no title-model request. A test in `omp/tests/host-turns.spec.ts` covers it.
- **Ids [source and live 19.4.4].** omp strips an own id to letters, digits, `-` and `_` (`task/name-generator.ts`), and numbers a repeated name, as "Scout-2". A nested subagent's id is `<parent id>.<own id>` (`task/output-manager.ts`). The inbox keys a row by the id and never parses it, except to tell a nested one by its dot.
- **Nested subagents [live 19.4.4, with `task.maxRecursionDepth: 2`].** The default depth is 1 since 19.4.0. A grandchild's frames go to its parent's session bus, not the main session's, so the main Status shows only the session's own subagents, as on 18.12.3. Each subagent session loads the extension too, but it is unattended and drops the frames it hears.
- **Restore [live 19.4.4].** After `kill -9` during a subagent's run, `omp --restore <file>` sent `session_start`, then revived each interrupted subagent as a background job (`task/restore.ts:restoreSession`). Its `started` frame has the same `id`, `agent` set to that id, and no description. The inbox's start had already cut the row off: omp awaits `session_start` handlers (`modes/runtime-init.ts`) before it restores (`main.ts`). The row then ran again under its old name and ended when the subagent ended. The parent got one "Background job completed" for it, with no `-2` copy. A restore revives nested subagents on the main session's bus as well. The inbox skips their frames, so the Status matches the live run.
- **Session files [source and live 19.4.4].** Approvals are saved as `custom` entries with `customType` `tool_approval_requested` or `tool_approval_resolved`, and a bash call's trace goes in its tool result's `details.trace`. The inbox reads only `message` entries and `user_todo_edit` entries (`omp/src/omp-messages.ts:conversationOf`, `core/domain/host-tasks.ts:ompTodoFromBranch`), so both pass by.
- **`before_subagent_spawn` [live 19.4.4].** It carries `agent`, `invocationKind`, `patterns`, `spawnKey`, `parentToolCallId` and `itemIndex`. It cannot replace the lifecycle frames: no event marks the end, and `spawnKey` is the name asked for, which differs from the id omp gives a repeated name ("Scout" for "Scout-2").
- **`agent_view_changed` [source 19.4.4].** It fires on the main session when the person opens a subagent's view, with `agentId`, `previousAgentId` and `sessionId`. The inbox does not use it.

## Panel

- **After a resume [live 19.4.4].** The band showed at start. `/inbox` opened the panel, and Escape closed it and brought the band back.
- **`ctx.ui.custom` still disposes no node view [source 19.4.4].** It disposes only a rows object (`modes/controllers/extension-ui-controller.ts:showHookCustom`). So `omp/src/host.ts:openPanelUi` still disposes the panel when the view closes.

## Evals

`evals/agent.ts` runs omp with `-p`. Waking for background jobs changes a case only when its agent starts one, and no case asks for that. The reply joins every assistant message, so a woken loop's text would join it. The evals keep omp's default.

## Config and install after omp 19.3

Checked on 2026-12-05 against 19.4.5, from npm in a scratch folder, and live in tmux on 19.4.5. Source paths are under `pi-coding-agent/src/` in 19.4.5.

omp 19.3.0 stopped reading other agents' user config. The inbox never relied on it: omp's own marketplace installs the extension under `~/.omp/plugins`.

- **The README's install and update commands work [live 19.4.5].** With a fresh `HOME`, `omp plugin marketplace add petekp/inbox`, `omp plugin install inbox@inbox-omp`, `omp plugin marketplace update inbox-omp` and `omp plugin upgrade inbox@inbox-omp` each exited 0. `omp plugin list` then listed `inbox@inbox-omp (0.9.1) (user)`. omp reads `.omp-plugin/marketplace.json` before `.claude-plugin/marketplace.json` (`extensibility/plugins/marketplace/fetcher.ts:CATALOG_RELATIVE_PATHS`).
- **The first-launch offer leaves the inbox alone [live and source 19.4.5].** omp makes the offer once, at an interactive start, when the settings opted into another agent's config through `enabledProviders`, a legacy `skills` or `commands` toggle, or `CLAUDE_CONFIG_DIR` (`modes/foreign-config-migration.ts`). Keeping links or copies context, skills, commands, prompts and rules into `~/.omp/agent`, and MCP servers into `mcp.json`. It only names plugins. Two homes had the inbox installed and a recorded question, then got `~/.claude` with a `CLAUDE.md`, a skill, a command and a plugin registry listing `inbox@inbox`. `omp -c` showed the offer, which read "Claude Code plugins are not loaded anymore: inbox@inbox". One home kept the config as links, the other kept nothing. In both, the band read "Asks 1" with the question from before, and `/extensions` listed one extension module, `host`. The file in `~/.omp/agent/inbox/sessions` was still there.
- **Nothing loads the inbox twice [source and live 19.4.5].** Plugins come only from omp's registry `~/.omp/plugins/installed_plugins.json`, the project's registry and `--plugin-dir` (`discovery/helpers.ts:listClaudePluginRoots`). Claude Code's `~/.claude/plugins/installed_plugins.json` is not read. Live sessions whose working folder sat inside this repo, which holds `.claude-plugin/`, listed one extension module.
- **`bash` takes no `cwd` [source 19.4.5].** Since 19.3.0 a command starts in the session's folder. No text the agent reads gives `bash` a `cwd`. The inbox runs its own commands through `pi.exec`, which still honours `options.cwd` (`extensibility/extensions/loader.ts:exec`), and `omp/src/host.ts` passes the session's folder.
- **Tool mount notices are off [source 19.4.5].** 19.3.0 hides "Tool commands: added …" unless `tools.commandNotices` is on. No test, snapshot or doc here expects it.
- **Prompt templates use Jinja-style syntax [source 19.4.5].** 19.4.0 changed system prompt overrides and command templates. The inbox ships neither: `omp/src/host.ts` registers `/inbox` in code, and no text the inbox gives omp holds `{{`.

## The facts in omp-19.md, on 19.4.5

Each fact in [omp-19.md](omp-19.md) still holds in 19.4.5's source.

- `ExtensionUiHost` has `requestRender()`, `size()` and `suspend(run)`, and `ExtensionRender` is `JSXNode | ExtensionRows` (`extensibility/extensions/render-types.ts`).
- pi-tui exports `jsx` and `signal`. A node's kind can be `canvas`, with `onKey` and `onPaste` (`pi-tui/src/node.ts`). `Theme` has `readonly dark: boolean` (`pi-tui/src/theme/contract.ts`).
- `session_clear` is the last event of `resetContext` (`session/agent-session.ts`).
- `#pauseLoop` sends `agent_end` with `willContinue`, and with `awaitingAsyncWork` when only outside work resumes the run. `#closeRun` still says a transition or dispose abandons a run that has no following `agent_end`.
- An extension's id is `extension-module:<name>`, and the setup version is 3.

## Live on 19.4.5

Each session ran the inbox from this repo's `omp/dist/host.js`, with an extension that logged omp's events.

- **`/clear` [live 19.4.5].** omp sent `session_clear` and printed "Context reset — 4 messages dropped; session continues". The band went from "Asks 1" to "Nothing needed".
- **`/fork` during a run [live 19.4.5].** omp aborted the run and printed "Operation aborted". It sent `agent_end`, then `session_switch` with reason `fork`. The fork's saved state kept the open question, and the old session saved its turn as not running.
- **A background `task` job [live 19.4.5].** The main loop ended with `agent_end` carrying `willContinue` and `awaitingAsyncWork`. The subagent's `started` and `completed` frames followed. Between them, the subagent's own session sent `session_start` and its run's events to its own copy of the extension, which drops them, as "Nested subagents" says. The job's result started a new loop with `agent_start` and no `before_agent_start`, which ended with a plain `agent_end`, as on 19.2.1.
- **The panel [live 19.4.5].** At 120 columns in the dark theme, `/inbox` opened on Asks and Tab moved through Finds, PRs and Status. In omp's light theme at 60 columns, `/inbox demo` drew the Asks and Status tabs in dark text on the light background, wrapped each row within the width, and drew the selected tab and button inverted.
- `ctx.getAsyncJobSnapshot()` lists the background jobs that run, each with its `command` when it is a shell command, and in `delivery` the results omp has yet to give the agent [source 18.18.5, not checked on 19.4.5]. omp stops a bash job at its deadline, 300 seconds by default. A call with `timeout: 0` has none, and its result says so in `details.timeoutDisabled` [source 18.18.5].
- Not checked on 19.4.5: the Herdr look on omp, which needs the Herdr app.

## Approvals, `clear_context` and approval keys

Checked on 2026-12-06 against 19.4.5, from npm in a scratch folder, and live in tmux on 19.4.5 under `env -i` with a fresh `HOME`, a stand-in Messages API server, `tools.approvalMode: always-ask` and a fake `herdr` on `PATH` that logged each `herdr pane report-metadata` call.

- **A tool approval raises two events [source and live 19.4.5].** The approval gate runs inside the tool's `execute`, after `tool_execution_start` (`extensibility/extensions/wrapper.ts`). `ApprovalBroker.request` (`tools/approval.ts`) sends `tool_approval_requested` with `toolCallId`, `toolName`, `approvalId` and the dialog's text, and awaits its handlers before the dialog opens. It sends `tool_approval_resolved` when the person approves or denies, when an extension answers and when the call aborts. Neither event carries the call's input, so the inbox takes it from the call's `tool_execution_start` (`omp/src/host-activity.ts:onToolApprovalRequested`). An approval answered in an ACP client raises both events too, with `answerable` false (`session/session-tools.ts`).
- **The inbox shows the approval as the permission row [live 19.4.5].** A bash call waited on approval. The band read "omp is waiting for your permission", and the sidebar line read "Allow echo approval-check?". Both went when the person approved with Enter, and again when they denied with Escape.
- **`clear_context` clears the rows [source and live 19.4.5].** The RPC command calls `resetSessionContext`, whose last step sends `session_clear`, as `/clear` does (`modes/rpc/rpc-mode.ts`, `session/agent-session.ts`). Over `omp --mode rpc`, a turn recorded a question, and the saved session held it. After `clear_context` the saved session held no items. The session id stayed the same. Not seen live: a Status cleared this way, since the stand-in gave the inbox model no answer it could read. `omp/tests/host-turns.spec.ts` covers a Status at `session_clear`.
- **No press relies on Enter in an approval prompt [source 19.4.5].** `tools.approvalKeys: strict` makes the prompt ignore Enter and the arrows (`tools/settings.ts`, `ui/overlays/panels/approval-dialog.tsx`). Every press reaches the agent through `sendUserMessage` (`omp/src/host-send.ts`). No look sends keys to omp's terminal.
- **Not adopted.** `agent_view_changed` (19.4.0): the panel shows the main session's inbox, and a subagent has no inbox of its own. `ctx.cancelAsyncJob` (19.3.0): the inbox starts no background job. `ctx.hideSkill` and `ctx.unhideSkill` (19.4.3): the omp inbox ships one skill, `inbox-report`, and never hides it. `ctx.ui.composer.vimState()` (19.4.3): noted only. Whether the panel's keys should defer to the composer's Vim mode was not checked.
