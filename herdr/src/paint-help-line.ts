import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import type { StatusLine } from './blocks'
import { EDGE, HELP_COLUMN, HELP_INDENT, LIST_GAP, helpColumnOf, helpNameKey, helpWordKey } from './paint-theme'
import type { Paint } from './paint-theme'
import { markEl } from './paint-parts'
import { widthCopyEl } from './paint-width-copy'

/**
 * Where a Help column's words go: `under` their keys, where they keep the whole line, when the column's widest word
 * would not fit beside the column, so the text layout would break it inside itself, else `beside` the keys. Until
 * every name and word in the column has measured, `measuring`.
 */
function wordsFitOf(column: NonNullable<StatusLine['helpColumn']>, p: Paint) {
  const names = column.fitsNames ? column.lines.map(id => p.heights.widthOf(helpNameKey(id))) : []
  const words = column.lines.map(id => p.heights.widthOf(helpWordKey(id)))
  const keyWidth = column.fitsNames ? helpColumnOf(names) : HELP_COLUMN
  const isMeasured = [...names, ...words].every(w => w !== undefined)
  const widestWord = Math.max(0, ...words.map(w => w ?? 0))
  const fit = !isMeasured ? 'measuring' : widestWord > p.rowTextRoom - keyWidth + 0.5 ? 'under' : 'beside'

  return { keyWidth, fit }
}

/**
 * A Help line: a key or a mark in the left column, then its words. A line in a column that `fitsNames` draws its name
 * on one line and measures it, and the column takes the widest name its lines measured. A hidden copy of the words
 * measures the widest word, and the words of the whole column move under their keys when one would not fit beside
 * them (`wordsFitOf`). The line waits unseen until the column has measured, so its words never show broken inside a
 * word or over a name the column is still too narrow for, and its key never shows where the words' form would move it.
 */
export function helpLineEl(s: StatusLine, does: string, p: Paint): Element {
  const { t } = p
  const column = s.helpColumn ?? { lines: [s.id], fitsNames: false }
  const { keyWidth, fit } = wordsFitOf(column, p)
  const isUnder = fit === 'under'
  const isMeasuring = fit === 'measuring'
  const key = helpNameKey(s.id)
  const name = column.fitsNames
    ? div()
        .id(key)
        .flex_none()
        .whitespace_nowrap()
        .font_semibold()
        .on_size_change((size, cx) => p.measure(key, size, cx, true))
        .child(s.name)
    : div().font_semibold().child(s.name)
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
        .when(!isUnder, e => e.w(keyWidth))
        .when(isMeasuring, e => e.opacity(0))
        .child(s.mark ? markEl(s.mark, t) : name),
    )
    .child(words)
    .child(widthCopyEl(`help word ${s.id}`, helpWordKey(s.id), does.split(/\s+/).join('\n'), p))
}
