import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { ENTER_FADE_MS, FAINT_OPACITY, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { RowBlock } from './blocks'
import type { RowMotion } from './motion'
import { panelFadeOf } from './paint-panel-fade'
import { fadeEl } from './paint-parts'
import type { Paint } from './paint-theme'
import { clippedHeightOf, cutTitleOf, oneLineTitleOf, shortTitleOf, titleCopiesOf, wrappedTitleOf } from './title-cut'
import type { ShortTitle } from './title-cut'
import type { TitleMotion } from './title-motion'

/**
 * A row's title text: wrapped whole while the row is open, else in its short form (`shortTitleOf`), with the hidden
 * copies that measure it. While its title moves, the title draws in two parts, so no draw shows two forms of the same
 * words. The tall form's lines under the short form fade, in flow, so the title measures its tall height. The lines the
 * short form covers take their other form in one draw: the tall form's as the lower lines come and until they show under
 * `FAINT_OPACITY` as they go, else the short form's. In a row that Undo brings back, they keep the tall form's until the
 * lower lines have gone, since the one line the row settled to is itself about to go.
 * The title of a project's row shows only while the row is open, so its short form has no lines and all of it fades.
 * A move between the open and the closed row has the whole title as its tall form. One between a settled row's one line
 * and a collapsed row's cut has the cut.
 */
export function titleTextEl(r: RowBlock, p: Paint, color: Color): Element {
  const m = p.motion.get(r.id)
  const g = m?.title ?? null
  const text = div()
    .flex_1()
    .min_w(0)
    .relative()
    .text_color(color)
    .children(titleCopiesOf(r, p.heights).map(c => copyEl(c.key, c.text, p)))
  const whole = () => div().child(wrappedTitleOf(r, p.heights))
  const closed = () => shortTitleEl(shortTitleOf(r, m?.swap?.from ?? null, p.heights), r)
  const isUnderLead = r.lead !== undefined
  if (g === null) return isOpenRow(r) ? text.child(whole()) : isUnderLead ? text : text.child(closed())
  const tall = () => (g.tallForm === 'cut' ? shortTitleEl(cutTitleOf(r, p.heights), r) : whole())
  const short = () => (g.isShortOneLine ? shortTitleEl(oneLineTitleOf(r, p.heights), r) : closed())
  const lowerId = `lower ${r.id}`
  const fade = lowerFadeOf(r, m, g, p)
  const lower = fadeEl(v_flex().id(lowerId).pt(g.low), lowerId, fade.opacity, fade, p).child(
    v_flex().overflow_hidden().child(div().mt(-g.low).child(tall())),
  )
  const isLowerShown = fade.opacity > 0 && p.fades.handedOf(lowerId) === fade.opacity
  const leftForm = m?.swap?.from ?? null
  const isOneLineLeaving = r.settled === null && leftForm !== null && leftForm.settled !== null
  const isLowerSeen = isLowerShown || p.fades.isSeen(lowerId, p.now, isOneLineLeaving ? 0 : FAINT_OPACITY)
  const upper = isLowerSeen
    ? div().id(`tall ${r.id}`).max_h(g.low).overflow_hidden().child(tall())
    : div().id(`short ${r.id}`).child(short())

  if (isUnderLead) return text.child(lower)

  return text.child(lower).child(upper.absolute().top(0).left(0).w_full())
}

/**
 * The fade of a moving title's lower lines. They come once the title's box is nearly open, and as the row opens no
 * sooner than its panel. In a row that turns back open they take the panel's fade, which stays faint until the box is
 * nearly open (`turnBackFades`). They always go over `LEAVE_FADE_MS`, also when a press takes the panel to faint at once.
 */
function lowerFadeOf(r: RowBlock, m: RowMotion | undefined, g: TitleMotion, p: Paint) {
  const comesWithPanel = g.isTaller && g.tallForm === 'whole' && (m?.swap ?? null) === null
  const panelFade = comesWithPanel ? panelFadeOf(r, m, p) : null
  const isTurnedBack = (m?.panelFadeMs ?? null) !== null
  if (panelFade !== null)
    return isTurnedBack ? panelFade : { ...panelFade, startsAt: Math.max(panelFade.startsAt, g.fadesAt) }

  return { opacity: g.lower, duration: g.isTaller ? ENTER_FADE_MS : LEAVE_FADE_MS, startsAt: g.fadesAt }
}

/**
 * A copy of a row's title, drawn hidden at the title's width, that reports its size under `key`. A change of its width
 * alone draws again, since the cut the title draws is chosen from copies measured at one width.
 */
const copyEl = (key: string, text: string, p: Paint): Element =>
  div()
    .id(`copy ${key}`)
    .absolute()
    .top(0)
    .left(0)
    .w_full()
    .opacity(0)
    .on_size_change(p.sizeReport(key, true))
    .child(text)

/** A short title's text: on one line with an ellipsis, on a line and a cut line, clipped to its lines, or wrapped. */
function shortTitleEl(s: ShortTitle, r: RowBlock): Element {
  if (s.isOneLine) return div().truncate().child(s.text)
  if (s.secondLine !== undefined) return div().child(div().child(s.text)).child(div().truncate().child(s.secondLine))

  return div()
    .when(s.isClipped, e => e.max_h(clippedHeightOf(r)).overflow_hidden())
    .child(s.text)
}
