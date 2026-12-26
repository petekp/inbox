# agy transcripts and stopped turns

Facts about what `agy` and `Antigravity.app` write as a conversation runs, is forked or is stopped, part of [the agy reference](antigravity.md), which says how to read the citations.

## Records, forks and stops

- Each conversation's logs live at `~/.gemini/antigravity-cli/brain/<conversation id>/.system_generated/logs/`, as `transcript.jsonl` and `transcript_full.jsonl` [live]. The format is not documented [unknown] (#2473).
- No hook runs when a conversation is forked. The fork's first hook is PreInvocation, its `initialNumSteps` counts the parent's steps, and no payload names the parent [live 1.6.4; live 2.43.1].
- In `Antigravity.app`, a fork's `transcript_full.jsonl` starts as a copy of its parent's, written as the fork is made. The copy is byte for byte, except that a step naming a background task, `task id: <conversation id>/task-12`, names the fork's own id [live 2.43.1]. In `agy` CLI, it holds only the fork's own steps, and its first `step_index` is one more than the parent's last [live 1.6.4].
- `Antigravity.app` creates a fork's transcript file when the fork is made, so the file is newer than its first step. An original's is created within 2 seconds of its first step [live 2.43.1].
- agy CLI writes `Forked conversation <parent id> -> <fork id>` to `~/.gemini/antigravity-cli/log/cli-<start time>.log` as the fork is made [live 1.6.4]. The app logs no such line [live 2.43.1].
- When Stop runs, `transcript_full.jsonl` already holds the final PLANNER_RESPONSE with the reply in `content` [live].
- Record keys: `step_index`, `source` (USER_EXPLICIT, MODEL, SYSTEM), `type` (USER_INPUT, PLANNER_RESPONSE, GENERIC, SYSTEM_MESSAGE), `status` (DONE, ERROR, CANCELED), `created_at`, `content`, `error`, `model`, token counts, `thinking` and `tool_calls[{name,args}]` [live; live 2.43.1].
- On 1.5.27 each `args` value was itself a JSON-encoded string [live]. On 1.5.28 `args` held plain JSON values [live 1.5.28]. A reader should accept both.
- A USER_INPUT `content` wraps the prompt in `<USER_REQUEST>` and adds `<ADDITIONAL_METADATA>` [live].
- While ask_question waits, the last record is a PLANNER_RESPONSE whose `tool_calls` holds the question and its options [live]. The answer arrives as a GENERIC step, such as "A1: red" or "A1: User Skipped" [live].
- After Esc in `agy` CLI, the transcript ends at the USER_INPUT step [live]. In `Antigravity.app` 2.43.1, cancelling a turn writes no `Stop` hook, and the last transcript step has `status` `CANCELED`: `type` `GENERIC` with `content` ending in `"Step was canceled"` when a tool ran, or `type` `PLANNER_RESPONSE` with no `content` when the model was writing [live 2.43.1]. A turn stopped while the agent was thinking leaves no step [live 2.43.1].
- `Antigravity.app` logs each stop to `~/Library/Logs/Antigravity/language_server.log`, within 0.3 s, as `Cancel requested for cascade <conversation id>` after a stamp such as `I1226 19:37:55.561903`. In one session of 20 minutes it came at each of four stops and at no other time, slow turns and messages sent during a turn included. The stamp is in the Mac's local time, with no year or zone: with the Mac on Pacific time, a stop at 20:20:23 UTC logged 12:20:23. Not tried: a change of zone while the app runs. The app starts the file afresh when it starts [live 2.43.1].
- A message sent to `Antigravity.app` during a turn does not stop it. The same turn reads it at its next step [live 2.43.1]. The PreInvocation hook before that step still gives the earlier message as `lastUserInput`, and the hooks after the step give the new one. The transcript holds the new message as a USER_INPUT step, with its `created_at` in whole seconds [live 2.43.1].
