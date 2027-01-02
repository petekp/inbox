import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { ENTER_FADE_MS, FAINT_OPACITY, LEAVE_FADE_MS } from '../../core/view/row-motion'
import type { RowMotion } from './motion'
import { panelFadeOf } from './paint-panel-fade'
import { fadeEl, fadedLabel } from './paint-parts'
import { CONTROL_GAP } from './paint-theme'
import type { Paint } from './paint-theme'
import { settledLabelId } from './settled-label'
import { clippedHeightOf, isTitleOpen, shortTitleOf, titleCopiesOf, wrappedTitleOf } from './title-cut'
import type { ShortTitle, TitledBlock } from './title-cut'
import type { TitleMotion } from './title-motion'

/**
 * A row's title text: wrapped whole while the row is open, else in its short form (`shortTitleOf`), with the hidden
 * copies that measure it. While its title moves, the title draws in two parts, so no draw shows two forms of the same
 * words. The tall form's lines under the short form fade, in flow, so the title measures its tall height. The lines the
 * short form covers take their other form in one draw: the tall form's as the lower lines come and until they show under
 * `FAINT_OPACITY` as they go, or while the short form is taller than the form the title leaves, as an answered row's
 * one line is, else the short form's.
 */
export function titleTextEl(r: TitledBlock, p: Paint, color: Color): Element {
  const m = p.motion.get(r.id)
  const g = m?.title ?? null
  const text = div()
    .id(`title words ${r.id}`)
    .flex_1()
    .min_w(0)
    .relative()
    .text_color(color)
    .children(titleCopiesOf(r, p.heights).map(c => copyEl(c.key, c.text, p)))
  const whole = () => div().child(wrappedTitleOf(r, p.heights))
  const closed = () => {
    const answer = answerLineEl(r, p)
    return answer ?? shortTitleEl(shortTitleOf(r, p.heights), r)
  }
  if (g === null) return text.child(isTitleOpen(r) ? whole() : closed())
  const lowerId = `lower ${r.id}`
  const fade = lowerFadeOf(r, m, g, p)
  const lower = fadeEl(v_flex().id(lowerId).pt(g.low), lowerId, fade.opacity, fade, p).child(
    v_flex().overflow_hidden().child(div().mt(-g.low).child(whole())),
  )
  const isLowerShown = fade.opacity > 0 && p.fades.handedOf(lowerId) === fade.opacity
  const isLowerSeen = isLowerShown || p.fades.isSeen(lowerId, p.now, FAINT_OPACITY)
  const isShortTaller = (shortTitleOf(r, p.heights).height ?? 0) > g.low + 0.5
  const upper =
    isLowerSeen || isShortTaller
      ? div().id(`tall ${r.id}`).max_h(g.low).overflow_hidden().child(whole())
      : div().id(`short ${r.id}`).child(closed())

  return text.child(lower).child(upper.absolute().top(0).left(0).w_full())
}

/**
 * The fade of a moving title's lower lines. They come once the title's box is nearly open, and as the row opens no
 * sooner than its panel. In a row that turns back open they take the panel's fade, which stays faint until the box is
 * nearly open (`turnBackFades`). They always go over `LEAVE_FADE_MS`, also when a press takes the panel to faint at once.
 */
function lowerFadeOf(r: TitledBlock, m: RowMotion | undefined, g: TitleMotion, p: Paint) {
  const comesWithPanel = g.isTaller && (m?.swap ?? null) === null
  const panelFade = comesWithPanel && r.kind === 'row' ? panelFadeOf(r, m, p) : null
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

/** How much of an answered row's line the answer takes at most, so some of the question after it can still be read. */
const LONGEST_ANSWER_SHARE = '66%'

/**
 * An answered row's line: what the person chose, then, muted and cut where the line ends, what the row asked. While what
 * they chose reads another step of its message's way, the words fade from the one to the other. Null for any other row.
 */
function answerLineEl(r: TitledBlock, p: Paint): Element | null {
  const settled = r.kind === 'row' ? r.settled : null
  if (!settled || settled.asked === undefined) return null
  const { label, asked } = settled
  const change = p.motion.get(r.id)?.label ?? null
  const name = settledLabelId(r.id)
  const words = div()
    .truncate()
    .child(change?.line ?? label)
  const answer = div()
    .flex_none()
    .max_w(asked === null ? '100%' : LONGEST_ANSWER_SHARE)
    .child(change ? fadedLabel(words, name, change, p) : words)
  const question =
    asked === null ? [] : [div().flex_1().min_w(0).pl(CONTROL_GAP).truncate().text_color(p.t.muted).child(asked)]

  return h_flex().min_w(0).overflow_hidden().child(answer).children(question)
}

/** A short title's text: on one line with an ellipsis, on a line and a cut line, clipped to its lines, or wrapped. */
function shortTitleEl(s: ShortTitle, r: TitledBlock): Element {
  if (s.isOneLine) return div().truncate().child(s.text)
  if (s.secondLine !== undefined) return div().child(div().child(s.text)).child(div().truncate().child(s.secondLine))

  return div()
    .when(s.isClipped, e => e.max_h(clippedHeightOf(r)).overflow_hidden())
    .child(s.text)
}
