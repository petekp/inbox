# Differences on purpose: the Herdr look's text

Part of [the look map](../looks.md#differences-on-purpose).

This part of the Herdr look's table covers how the look draws the agent's text and a scoped row's session. Like [the rest of the table](differences-herdr.md), it compares the Herdr look with the Codex tab.

| Topic | Herdr look | Why | Where |
| --- | --- | --- | --- |
| Inline Markdown | A row's detail, a review comment and its latest reply draw their inline Markdown as the Codex tab does: code in the theme's code font on a soft fill, italic, strikethrough, and a link as its underlined label with its address muted after it. Bold draws semibold. Each word is its own item of a wrapping row, so a line breaks only between words, and a code span stays whole on one line. Text with no Markdown styles draws as before, breaking between the parts its dots join. | gpui-kit draws no inline span, so a paragraph is a row of words, as `wordEls` draws plain text. Semibold is the weight the Herdr look gives strong text everywhere else. | `herdr/src/paint-text.ts:spanWordEls`, `herdr/src/draw.ts:rowBody`, `herdr/src/draw-prs.ts:threadRow` |
| A scoped row's session (`scoped-inbox`) | A row on Group or All names its session after its title, faint, before its age, as `scopedRowMeta` gives it. The session takes at most a third of the title's line and is cut in its middle. Under 280 px (`NARROW_PANE`), the session and the age go on a faint line under the title, so the title keeps its whole line. A row with no session keeps its age on the title's line. Under that width a session group's heading keeps its View button on its line, and cuts the group's name with an ellipsis. | Beside the title in a narrow pane, the session's third of the line left the title a word or two per line, and a long group name pushed View to a line of its own (issue #1521). | `herdr/src/paint-row.ts:sourceAgeEls`, `herdr/src/paint-status-line.ts:labelEl`, `herdr/src/draw-scoped.ts:drawScopedScreen` |
