import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import type { StatusLine } from './blocks'
import { EDGE, HELP_COLUMN, HELP_INDENT, LIST_GAP, helpWordKey } from './paint-theme'
import type { Paint } from './paint-theme'
import { markEl } from './paint-parts'
import { widthCopyEl } from './paint-width-copy'

/**
 * Where a Help column's words go: `under` their keys, where they keep the whole line, when the column's widest word
 * would not fit beside the column, so the text layout would break it inside itself, else `beside` the keys. Until
 * every word in the column has measured, `measuring`.
 */
function wordsFitOf(column: readonly string[], p: Paint) {
  const words = column.map(id => p.heights.widthOf(helpWordKey(id)))
  const isMeasured = words.every(w => w !== undefined)
  const widestWord = Math.max(0, ...words.map(w => w ?? 0))
  if (!isMeasured) return 'measuring'

  return widestWord > p.rowTextRoom - HELP_COLUMN + 0.5 ? 'under' : 'beside'
}

/**
 * A Help line: a key or a mark in the left column, then its words. A hidden copy of the words measures the widest word,
 * and the words of the whole column move under their keys when one would not fit beside them (`wordsFitOf`). The line
 * waits unseen until the column has measured, so its words never show broken inside a word, and its key never shows
 * where the words' form would move it.
 */
export function helpLineEl(s: StatusLine, does: string, p: Paint): Element {
  const { t } = p
  const fit = wordsFitOf(s.helpColumn ?? [s.id], p)
  const isUnder = fit === 'under'
  const isMeasuring = fit === 'measuring'
  const words = div()
    .when(!isUnder, e => e.flex_1())
    .min_w(0)
    .whitespace_normal()
    .text_color(t.muted)
    .when(isMeasuring, e => e.opacity(0))
    .child(does)

  return (isUnder ? v_flex() : h_flex().items_start())
    .relative()
    .pl(EDGE + HELP_INDENT)
    .pr(EDGE)
    .pb(LIST_GAP)
    .child(
      h_flex()
        .flex_none()
        .when(!isUnder, e => e.w(HELP_COLUMN))
        .when(isMeasuring, e => e.opacity(0))
        .child(s.mark ? markEl(s.mark, t) : div().font_semibold().child(s.name)),
    )
    .child(words)
    .child(widthCopyEl(`help word ${s.id}`, helpWordKey(s.id), does.split(/\s+/).join('\n'), p))
}
