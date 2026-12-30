import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { HELD_STEP_LINES } from '../../core/view/projects-page'
import { padOf } from './paint-gaps'
import { markEl } from './paint-parts'
import { pressLayers } from './paint-press-layers'
import { partsOf } from './paint-status-line'
import { stepLineEl } from './paint-step-line'
import { CONTROL_GAP, INSET, LINE_HEIGHT, MARK_W } from './paint-theme'
import type { Paint } from './paint-theme'
import type { ListedBlock, ProjectLead } from './project-block'

/**
 * The first line of a project's row on an empty tab: `mark` in its column, the name on one line, and the line for its
 * goal's steps at the end. `part` fades the name and the owner of a row that changes them in place.
 */
export function leadEl(
  id: string,
  { name, owner, line }: ProjectLead,
  mark: Element,
  isQuiet: boolean,
  p: Paint,
  part: (is: 'name' | 'owner', el: Element) => Element = (_, el) => el,
): Element {
  const { t } = p
  const nameEl = div()
    .min_w(0)
    .truncate()
    .when(isQuiet, e => e.text_color(t.muted))
    .when(!isQuiet, e => e.font_medium())
    .child(name)
  const ownerEl = div()
    .min_w(0)
    .truncate()
    .text_color(t.muted)
    .when(owner !== null, e => e.ml(CONTROL_GAP).child(owner ?? ''))

  return h_flex()
    .id(`lead ${id}`)
    .items_start()
    .child(mark)
    .child(h_flex().flex_1().min_w(0).child(part('name', nameEl)).child(part('owner', ownerEl)))
    .children(line === null ? [] : [stepLineEl(`lead ${id}`, line, isQuiet, p).ml(INSET)])
}

/** A project with no open question, on an empty tab. A press opens its page, or the question that waits in it. */
export function listedEl(b: ListedBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { does, words } = b
  const { partEl } = partsOf('listed', b.id, b.mark, p)
  const wordsEl = div()
    .whitespace_normal()
    .max_h(HELD_STEP_LINES * LINE_HEIGHT)
    .overflow_hidden()
    .text_color(t.muted)
    .child(words ?? '')
  const line = v_flex()
    .pl(p.edge)
    .pr(p.edge)
    .py(padOf(b))
    .child(leadEl(b.id, b, partEl('mark', markEl(b.mark, t)), b.isQuiet, p, partEl))
    .when(words !== null, e => e.child(div().pl(MARK_W).pr(INSET).child(partEl('under', wordsEl))))
  if (does === null) return line
  const press = (cx: Context) => {
    if (does.is === 'open') p.open(does.key, cx, b.id)
    else if (does.is === 'status') p.pick('overview', cx)
    else p.turnRow(does.id, { isOpen: false, isAll: false }, cx)
  }
  const isCameFrom = does.is === 'open' && p.leftKey === does.key
  const turns = does.is === 'row' ? does.id : null
  const layers = pressLayers({ b, label: b.label, press, turns, isSelected: b.isSelected, isCameFrom }, [], p, isInert)

  return div().relative().child(layers.under).child(line)
}
