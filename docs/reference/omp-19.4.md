# omp 19.4

Checked on 2026-12-05 against `@oh-my-pi/pi-coding-agent` 19.4.4, installed from npm in a scratch folder, and live in tmux on 19.4.4. Each live check ran under `env -i` with a fresh `HOME` and a stand-in Messages API server. Source paths are under `pi-coding-agent/src/` in 19.4.4. Part of [omp.md](omp.md).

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
- **`ctx.cwd` follows the move [source and live 19.4.4].** It reads `sessionManager.getCwd()` (`extensibility/extensions/runner.ts`). The inbox saves the new folder, branch and GitHub repository as soon as any message ends in the new folder (`omp/src/host-turns.ts:followMove`). A `!cd` the person runs moves the session with no message, so the inbox saves the move at the next message or turn end [source 19.4.4].

## Tools

- **Independent tool calls run together [live 19.4.4].** Two bash calls in one reply both started before either ended, and the shorter one ended first. The inbox keys each call by `toolCallId`, and the exchange listed each command once.
- **Two `ask` calls in one reply [live 19.4.4].** Both start at once. omp shows their dialogs one after the other, in call order. The inbox keeps every open ask in that order and names the first as the open dialog (`omp/src/host-activity.ts`).
- **A tool run as a command inside `bash` raises no tool events [live and source 19.4.4].** `gh --help` inside a bash call ran omp's `gh` tool. Only the bash call raised tool events, and the inbox noted it once. omp runs the nested tool through `dispatchToolCommand`, which calls its `execute` directly (`tools/tool-commands.ts`). Only a tool marked `discoverable` becomes a command. `todo`, `yield`, `ask`, `grep` and `web_search` never do (`TOOL_COMMAND_KEEP_TOP_LEVEL`), and neither do `bash` or a tool marked `essential`, as the inbox's are.

## Panel

- **After a resume [live 19.4.4].** The band showed at start. `/inbox` opened the panel, and Escape closed it and brought the band back.
- **`ctx.ui.custom` still disposes no node view [source 19.4.4].** It disposes only a rows object (`modes/controllers/extension-ui-controller.ts:showHookCustom`). So `omp/src/host.ts:openPanelUi` still disposes the panel when the view closes.

## Evals

`evals/agent.ts` runs omp with `-p`. Waking for background jobs changes a case only when its agent starts one, and no case asks for that. The reply joins every assistant message, so a woken loop's text would join it. The evals keep omp's default.
