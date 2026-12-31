import type { Element } from 'gpui-kit'
import { div } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { LEAD_NAME_SHARE } from '../../core/view/layout'
import { ENTER_FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { isOpenRow, type RowBlock } from './blocks'
import { fadeEl } from './paint-parts'
import { CONTROL_GAP } from './paint-theme'
import type { Paint } from './paint-theme'
import { leadWordsColorOf } from './paint-title-tint'
import type { ProjectLead } from './project-block'

/**
 * The line of project `lead` on an empty tab, with `mark` in its column: the name, then what waits, cut at the line's end.
 * As row `r` opens, those words fade out while the row's whole title comes under the line, and the name then takes all
 * of it. They come back once the title has faded out.
 */
export function leadEl(r: RowBlock, lead: ProjectLead, mark: Element, p: Paint): Element {
  const isOpen = isOpenRow(r)
  const name = `lead words ${r.id}`
  const title = p.motion.get(r.id)?.title ?? null
  const fade = isOpen
    ? { duration: LEAVE_FADE_MS, startsAt: p.now }
    : { duration: ENTER_FADE_MS, startsAt: title === null ? p.now : title.fadesAt + LEAVE_FADE_MS }
  const words = fadeEl(div().id(name), name, isOpen ? 0 : 1, fade, p)
  const areWordsShown = !isOpen || p.fades.isSeen(name, p.now, 0)
  const nameRoom = areWordsShown ? p.rowTextRoom * LEAD_NAME_SHARE : p.rowTextRoom

  return h_flex()
    .id(`lead ${r.id}`)
    .items_start()
    .child(mark)
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .child(
          div()
            .flex_none()
            .max_w(nameRoom)
            .truncate()
            .font_medium()
            .text_color(r.isDim ? p.t.muted : p.t.foreground)
            .child(lead.name),
        )
        .child(words.flex_1().min_w(0).ml(CONTROL_GAP).truncate().text_color(leadWordsColorOf(r, p)).child(lead.words)),
    )
}
