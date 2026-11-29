# Differences on purpose: the Herdr look's message

Part of [the look map](../looks.md#differences-on-purpose).

This part of the Herdr look's table covers the message the look draws in place of an inbox. Like [the rest of the table](differences-herdr.md), it compares the Herdr look with the Codex tab.

| Topic | Herdr look | Why | Where |
| --- | --- | --- | --- |
| A terminal with no session | Draws a message in place of the tabs: no terminal in the tab, no inbox in the terminal with the program that runs there, or a session that ended. For a Codex CLI on the shared daemon, it says to start Codex with `codex --no-daemon`. A Codex terminal reads "Reading the inbox…" until `ps` has said whether its CLI runs there. When the message changes, its old text fades out, its box glides to the new height, and the new text fades in once the box is nearly there. | The followed terminal can be any program, and a session can end while its terminal stays open. | `herdr/src/screen.ts:screenOf`, `herdr/src/message-swap.ts:stepMessage` |
