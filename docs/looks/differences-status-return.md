# Differences on purpose: coming back to the Status

Part of [the look map](../looks.md#differences-on-purpose). The rules are in [Coming back to the Status](owners-status-return.md).

| Topic | Terminal | Desktop | Codex | Why | Where |
| --- | --- | --- | --- | --- | --- |
| A turn that lost its end (`status-lost-turn`) | As a conversation loads, the Status says that the agent stopped when the process that ran the saved turn has ended on this machine. A turn that ran on another machine, or in a container that shares the folder, shows nothing. Escape, a reload, `/clear` and a switch to another session end the turn first, so none of them shows it. Quitting in the middle of a turn does. The omp panel does the same. | Same as terminal. | The Status names a crash, as the tab draws or the next hook runs. A quit reads as a cancel and shows nothing, and so does an API error. | Codex writes a `turn_aborted` row to its transcript at Escape and at a quit alike, and reports no API error to the inbox. | `hooks/mod/mod-runner.ts:isRunnerGone`, `omp/src/turn-recovery.ts:turnCutOff`, `codex/src/lost-turn.ts:turnNow` |
