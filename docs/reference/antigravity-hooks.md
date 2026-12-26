# agy hooks

Facts about agy's hooks, part of [the agy reference](antigravity.md), which says how to read the citations.

## Events, payloads and outputs

- A hook gets one JSON payload on stdin and must print JSON on stdout [doc]. agy runs it as a child process with `PLUGIN_ROOT` and `PLUGIN_DATA` set [live].
- Events: SessionStart, PreInvocation, PostInvocation, PreToolUse, PostToolUse and Stop [doc; live]. There is no SessionEnd, UserPromptSubmit or dialog event [doc; live].
- Every payload carries `conversationId`, `rootConversationId`, `workspacePaths`, `transcriptPath`, `artifactDirectoryPath`, `modelName`, `lastUserInput`, `hookEventName` and `cwd` [live]. The docs omit `rootConversationId` [doc].
- `transcriptPath` points at `transcript_full.jsonl` [live]. The docs' example names `transcript.jsonl` [doc].
- PreInvocation and PostInvocation add `invocationNum` and `initialNumSteps` [live].
- PreToolUse and PostToolUse add `toolCall{id,name,args}` and `stepIdx`; PostToolUse adds `error` [live].
- Stop adds `executionNum`, `terminationReason`, `error`, `fullyIdle` and `continuationActive` [live].
- `fullyIdle` is false while a background task or a subagent still runs [live]. agy takes a message then and answers it at once, in a turn with its own Stop [live 1.6.4].
- SessionStart fires with the first prompt, never at the idle start [live] (#2365). A conversation resumed with `agy -r` fires no SessionStart: its first hook is PreInvocation 0 with `initialNumSteps` above 1 [live 1.5.28].
- `/clear` starts a new `conversationId` in the same process, and SessionStart fires again at the next message [live 1.5.28].
- agy holds `presence/<conversationId>.lock` in its data folder open for the conversation its terminal shows. `/clear` creates the new conversation's lock about 50 ms after Enter and holds it instead. The old lock file stays on disk [live 1.5.30]. `lsof -p <agy pid>` lists the held lock [live 1.5.30 on macOS].
- `/resume` runs no hook until the next message [live 1.6.4].
- From idle, typing a draft, clearing it with Ctrl-U, or typing `/clear` without Enter fires no hook, reports no status and changes no file [live 1.5.30].
- A subagent fires every hook in the same agy process, with its own `conversationId` and its parent's id as `rootConversationId`. While it runs, the parent gets Stop with `fullyIdle` false, then PreInvocation 0 with the same `lastUserInput`, then a final Stop [live 1.5.28].
- Every hook's parent process is the agy process [live 1.5.28]. agy runs a hook's command with `sh -c` on Unix and `cmd /c` on Windows, in the folder that holds `hooks.json` [doc 1.5.31]. Debian's `dash` stays the parent of a lone `-c` command unless the command starts with `exec`, and macOS `sh` replaces itself with it [inference].
- SessionStart and PreInvocation accept `{"injectSteps":[{"systemMessage":{"systemMessage":"…"}}]}`, and both reached the model [live 1.5.28]. An unknown top-level key voids the whole output [doc].
- An injected system message is stored in `transcript_full.jsonl` as a `SYSTEM_MESSAGE` step: "The following is a <SYSTEM_MESSAGE> …", then the line "The following system message was injected by a PreInvocation hook:" (or `SessionStart`) and the hook's text [live; 1.6.1 binary strings]. agy's docs say it "persists in the conversation trajectory across turns". Every stored PreInvocation text found was one line and matched the hook's. No multi-line one was found [live].
- agy has `/compact` and compacts on its own. Each compaction writes a `CHECKPOINT` step whose content starts "# Resuming from a compaction" [live]. No plugin hook fires for it [doc].
- After Esc, neither PostInvocation nor Stop runs [live] (#1348). The same holds after the person denies a permission prompt: agy shows "Interrupted" [live 1.5.28].
- On exit no hook runs [live].
- While a permission prompt waits, no hook runs. PostToolUse runs after the prompt is answered and the call runs [live] (#2001).
- `lastUserInput` is the raw prompt text. A turn agy starts on its own, after a background task ends, repeats the previous `lastUserInput` [live]. No payload field tells the two apart. In the transcript, the step before `initialNumSteps` is the `USER_INPUT` for a typed message, and the last reply for a turn agy starts itself. That step was written before the hook ran in all 17 turns checked, recorded on 1.5.28 and 1.6.4 [live].
- On 1.5.27 a plugin PreToolUse hook printing `{}` denied the call, despite the docs saying user and workspace hooks fail open [live; doc] (#2427). On 1.5.30, checked 2026-12-14, a `-p` run with `--dangerously-skip-permissions` had a user hook and a plugin hook on `PreToolUse`, each matched to `*` and printing `{}`. Both ran on the `run_command` call, and the command ran [live 1.5.30]. That run made no MCP call. Whether `{}` leaves a call to the TUI's permission prompt is not checked [unknown]. A plugin hook matched to `ask_question` that printed `{}` let its dialog open [live 1.6.4; app 2.43.1].
- Hooks saw the launching terminal's `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HC_SCOPE`, and agy's `ANTIGRAVITY_CONVERSATION_ID` [live 1.5.28].
- A plugin's MCP server gets `PLUGIN_ROOT`, `PLUGIN_DATA`, `HC_TERMINAL_ID`, `HC_TERMINAL_SOCKET` and `HC_SCOPE`, and runs with `PLUGIN_ROOT` as its working folder [live 1.5.28]. `PLUGIN_DATA` is `~/.gemini/antigravity-cli/plugin_data/<plugin name>` [live 1.5.28].

## Ending a turn, and a plugin's skills

Checked with agy 1.6.1 on 2026-12-19, headless in tmux, with a probe plugin whose `PreInvocation` hook logged each payload and ended every turn.

- `PreInvocation` can answer `{"terminationBehavior":"terminate"}`. The turn then stops before the model call, and its Stop has `terminationReason` `TERMINAL_CUSTOM_HOOK` [live 1.6.1]. The transcript held no model reply [live 1.6.1].
- With `terminate`, `injectSteps` entry `{"errorMessage":{"userMessage":"…"}}` shows as one line, `⚠ <text>` [live 1.6.1]. A `systemMessage` with `metadata.user_markdown` showed nothing in the TUI, and `userMessage` shows as `> <text>`, as the person's own message does [live 1.6.1].
- A `terminate` with no `injectSteps` ends the turn, but the TUI keeps its spinner and reports `working` until Esc. The first turn of a conversation avoided it only because it carried the SessionStart note. One `systemMessage` step ends the spinner [live 1.6.1].
- A hook that times out or crashes fails open, and the model gets the turn [doc]. The inbox registers its hooks with a 30 s limit (`antigravity/src/hooks-registration.ts`).
- A plugin's skill shows in the `/` menu as `/<plugin>:<skill>` with its description. Enter on a match completes it into the prompt box, and a second Enter sends it [live 1.6.1].
- agy refuses a `/` word that names no command or skill. It shows "Unknown command: /<word>", runs no hook and starts no turn [live 1.6.1].
- Sending a skill gives `lastUserInput` as the raw text, such as `/probe:inbox` [live 1.6.1]. The transcript keeps a `USER_INPUT` step that wraps the skill's text in "You must strictly follow the instructions in this skill", so the model reads it at every later turn [live 1.6.1]. With the hooks removed, the model got the expanded text in its first step [live 1.6.1, print mode].
