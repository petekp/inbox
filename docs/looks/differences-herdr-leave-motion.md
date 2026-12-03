# Differences on purpose: the Herdr look's motion of a row that leaves mid-move

Part of [the look map](../looks.md#differences-on-purpose).

This part of the Herdr look's table covers how a row moves when it leaves while it still opens or closes, and how the copy a row that moves then leaves in its old place does. [The Herdr look's motion](differences-herdr-motion.md) covers the rest. Like [the rest of the table](differences-herdr.md), it compares the Herdr look with the Codex tab.

| Topic | Herdr look | Why | Where |
| --- | --- | --- | --- |
| Motion of a row that leaves mid-move | A row that leaves before its close ends, and the copy a row that moves then leaves in its old place, keep the panel of their open form drawn, without clicks, and left out as they fade, so their content and highlight stay where they are drawn. A row that leaves while it still opens, and the copy a row that moves while it opens leaves in its old place, keep the opacity their panel shows as the leave starts, none while it waits for its space, and fade out with their box from there. A row the agent settles while it still closes, as a question closed just after `w` folds it, keeps fading out the open form it closes from, and its settled form comes in as it would after a close, so the lines of the open form never go in one frame. | A leaving row's box keeps gliding on its spring from where it is drawn, and a box clips its content. A panel that showed whole while that box still grows would be cut through its letters. | `herdr/src/panel-steps.ts:closingFormOf`, `herdr/src/panel-steps.ts:stepPanel`, `herdr/src/panel-steps.ts:panelShownOf`, `herdr/src/motion.ts:moveRows` |
