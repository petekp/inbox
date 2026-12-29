# Differences on purpose: the Herdr look's questions

Part of [the look map](../looks.md#differences-on-purpose).

This part of the Herdr look's table covers an open question's lines. Like [the rest of the table](differences-herdr.md), it compares the Herdr look with the Codex tab.

| Topic | Herdr look | Why | Where |
| --- | --- | --- | --- |
| Answers side by side before they first measure (`answers-side-by-side`) | A row whose answers may sit side by side draws them so while the buttons that have reported their widths fit the row. If they then do not fit, the next draw stacks them. Answers added to ones that did not fit, as "All N options" adds them, draw stacked at once. | gpui-kit reports a size only after a draw, and the Codex tab measures before its page paints. Short answers, the common case, draw in their final form at once. | `herdr/src/paint-tree.ts:isSideBySide` |
| A question's points (`question-points`) | Not drawn. A question with points shows as one without options, with Reply. The points stay in the agent's chat reply. | Each look gets its page in a pull request of its own, as [the plan](../plans/several-points.md) lists them. | `core/view/points-page.ts` |
