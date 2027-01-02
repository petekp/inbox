import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { CONTROL_REACH_PT, LINE_LEADING_PT } from '../../core/view/layout'
import { partPt } from '../../core/view/row-parts'
import type { RowPart } from '../../core/view/row-parts'
import { LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { Button, Field, RowBlock } from './blocks'
import { bodyKey, withDropped } from './body-lines'
import type { PanelPart } from './button-places'
import { panelId } from './heights'
import { isStatusUnder } from './held-line'
import type { RowMotion } from './motion'
import { bodyLineEl } from './paint-body-line'
import { controlsOpening, fieldEl } from './paint-field'
import { panelFadeEl } from './paint-panel-fade'
import { boxOpensAt, fadeEl } from './paint-parts'
import { addedEndFrom, addedLinesEls, droppedEndFrom } from './paint-row-lines'
import { openFromLineEl } from './paint-source-line'
import { padOf } from './paint-gaps'
import { fitEl } from './paint-space'
import { BOX_RADIUS, CONTROL_GAP } from './paint-theme'
import type { Paint } from './paint-theme'
import { resultTintOf } from './paint-title-tint'
import { controlLineEl, endSpaceOf } from './paint-control-lines'
import { ownPressEl } from './paint-guard'
import { isWarningDrawn, rowWarningEl, warningBoxEl } from './paint-warning'
import { contentWidth } from './row-columns'
import type { RowColumns } from './row-columns'
import { underId } from './under-line'

/**
 * The parts a row's panel draws, from its top down. Each reports its height, so `ButtonPlaces` can tell where a button
 * is. A part is named for what it draws, so it keeps its element, and a press on it, as parts come and go above it.
 */
class PanelParts {
  private readonly parts: PanelPart[] = []
  private readonly names: string[] = []

  constructor(
    private readonly rowId: string,
    private readonly p: Paint,
  ) {}

  el(name: string, els: Element[], { above, buttons }: { above: number; buttons: readonly Button[] } = NO_BUTTONS) {
    const twins = this.names.filter(other => other === name).length
    const key = `part ${this.rowId} ${name} ${twins}`
    this.names.push(name)
    this.parts.push({ key, above, buttonIds: buttons.map(b => b.id) })

    return v_flex().id(key).flex_none().on_size_change(this.p.partSize(key)).children(els)
  }

  /** Notes the parts as those of the open row, which has `pad` under its panel. */
  note(pad: number): void {
    this.p.notePanel({ id: this.rowId, parts: this.parts, pad })
  }
}

const NO_BUTTONS = { above: 0, buttons: [] }

/**
 * A row's body lines, each `partGap` under the part above, from `titleEnd`, the title's last part. The stopped
 * warning's box, from `warn`, goes above the first line of buttons. Returns the lines, the last part they draw and
 * whether they hold the warning's box. Each line is one of the panel's `parts`. `endGap` is the space under a line of
 * buttons that ends the row. The line above a run the row added or dropped at its end keeps that space under it, and the
 * run's first line sits that much closer, so the row's height ends where the run's box leaves it. Buttons that fade out
 * of a row that stays open, as `isStillOpen` says of `from`, take no press and keep it from the row. A last line of
 * buttons with a status under it goes in the box of `controlsKey`.
 */
function bodyEls(
  from: RowBlock,
  isSelected: boolean,
  p: Paint,
  x: RowColumns,
  isInert: boolean,
  isStillOpen: boolean,
  titleEnd: RowPart,
  warn: (gap: number, gapBelow: number) => Element | null,
  endGap: number | undefined,
  controlsKey: string | null,
  parts: PanelParts,
): { els: Element[]; end: RowPart; isWarned: boolean } {
  const shown = withDropped(from, from.body)
  const dropped = shown === from.body ? null : (from.droppedLines ?? null)
  const width = contentWidth(from, p)
  const runAt = dropped ? droppedEndFrom(dropped, shown) : addedEndFrom(from, shown)
  const isTrimmedByBox = dropped === null && runAt >= 0
  const endsInButtons = shown.at(-1)?.optionIds !== undefined
  const endTrim = endGap === undefined || !endsInButtons ? 0 : endGap - CONTROL_GAP
  const addedGap = from.addedLines?.cameAtRowEnd ? LINE_LEADING_PT : undefined
  const keptGap = isTrimmedByBox ? addedGap : endGap
  const place = { rowId: from.id, left: x.text, above: 0, width, endGap: keptGap }
  const keptEnd = shown[runAt - 1]
  const spaceOverRun = keptEnd ? endSpaceOf(keptEnd, from.buttons, place, p) : 0
  let end = titleEnd
  let isWarned = false
  const els = shown.map((l, n) => {
    const name = bodyKey(l)
    const isButtons = l.optionIds !== undefined
    const warning = isButtons && !isWarned ? warn(partPt(end, l.part), partPt('status', l.part)) : null
    const above = warning ? 0 : partPt(end, l.part) - (n === runAt ? spaceOverRun : 0)
    isWarned ||= isButtons
    end = l.part
    if (l.from) return [parts.el(name, [openFromLineEl(l.from, { above, left: x.text, room: width - x.text }, p)])]
    if (!isButtons) return [parts.el(name, [bodyLineEl(l, above, p, x, isSelected)])]
    const isDropped = dropped?.lines.includes(l) === true
    const buttons = isDropped ? dropped.buttons : from.buttons
    const isLast = n === shown.length - 1
    const isOverRun = n === runAt - 1
    const ownGap = isOverRun ? keptGap : isLast && !isTrimmedByBox ? endGap : undefined
    const isKeptFromRow = isInert ? isStillOpen : isDropped
    const line = (gap: number) => {
      const el = controlLineEl(l, buttons, { ...place, above: gap, endGap: ownGap }, p, isInert || isDropped)

      return isKeptFromRow ? ownPressEl(el, p) : el
    }
    const el = isLast && controlsKey !== null ? controlsBoxEl(controlsKey, above, line(0), p) : line(above)
    const ids = new Set([...(l.optionIds ?? []), l.endId])

    return [
      ...(warning ? [parts.el('warning', [warning])] : []),
      parts.el(name, [el], { above, buttons: isDropped ? [] : buttons.filter(b => ids.has(b.id)) }),
    ]
  })

  return { els: addedLinesEls(from, shown, els, p, isInert, endTrim), end, isWarned }
}

/**
 * The open row's text field, or the line of buttons it takes the place of, `above` under the part above, in one box
 * whose height springs between the two, so the status under them glides.
 */
const controlsBoxEl = (key: string, above: number, el: Element, p: Paint): Element =>
  div()
    .pt(above)
    .child(fitEl(key, p, v_flex().py(CONTROL_REACH_PT).child(el)).my(-CONTROL_REACH_PT))

function replyField(row: RowBlock, p: Paint, isInert: boolean) {
  const { field } = row
  const pending = row.feedback?.pendingReply
  if (!field || !pending || p.input(field.rowId, isInert)?.value().trim() !== pending) return field
  const buttons = field.buttons.map(b => (b.does.is === 'send' ? { ...b, isOut: true } : b))

  return { ...field, buttons }
}

/**
 * A row's panel: its body, with its lines of buttons, its text field, and a status under them, each `partGap` under
 * the part above. A closing row keeps the panel of its open form drawn, without clicks, while it fades, and a row that
 * changes form keeps the panel of the form it leaves, `shown`, while its lines fade. The panel's opacity glides as the
 * row opens or closes, and it reports its height, so a closing row's box can leave it out.
 */
export function panelEl(
  r: RowBlock,
  shown: RowBlock,
  m: RowMotion | undefined,
  p: Paint,
  x: RowColumns,
  isLeaving: boolean,
  titleEnd: RowPart,
): Element[] {
  const from = m?.closing ?? shown
  const isInert = isLeaving || from !== r
  const isStillOpen = !isLeaving && isOpenRow(r) && m?.closing == null
  const warn = (gap: number, gapBelow: number) => {
    if (!isWarningDrawn(from, m, p)) return null
    const line = (text: string) =>
      bodyLineEl({ part: 'status', text, tone: 'error' }, 0, p, x, r.isSelected).pb(gapBelow)

    return rowWarningEl(warningBoxEl(r.id, from.warning ?? null, p, line, from !== r), gap)
  }
  const parts = new PanelParts(r.id, p)
  const under = underOf(r, from, m, p)
  const endGap = under ? undefined : LINE_LEADING_PT
  const linesAbove = withDropped(from, from.body).length - (from.field ? 0 : 1)
  const controlsKey = `row controls ${r.id} ${linesAbove}`
  const buttonsKey = under && !from.field ? controlsKey : null
  const buttonsEndGap = from.field ? undefined : endGap
  const body = bodyEls(from, r.isSelected, p, x, isInert, isStillOpen, titleEnd, warn, buttonsEndGap, buttonsKey, parts)
  const warning = from.field && !body.isWarned ? warn(partPt(body.end, 'field'), partPt('status', 'field')) : null
  const field = replyField(from, p, isInert)
  const fieldGap = warning ? 0 : partPt(body.end, 'field')
  const fieldLine = (f: Field) => {
    const opening = controlsOpening(controlsKey, m?.field ?? null, p, isInert, under !== null)
    const drawn = fieldEl(f, p, x.text, isInert, opening, r.id, BOX_RADIUS)
    const el = isInert && isStillOpen ? ownPressEl(drawn, p) : drawn

    return under ? controlsBoxEl(controlsKey, fieldGap, el, p) : el.pt(fieldGap).mb(LINE_LEADING_PT)
  }
  const els = [
    ...body.els,
    ...(warning ? [parts.el('warning', [warning])] : []),
    ...(field ? [parts.el('controls', [fieldLine(field)], { above: fieldGap, buttons: [] })] : []),
    ...(under ? [parts.el('under', [underEl(r, under, p, x, field ? 'field' : body.end)])] : []),
  ]
  if (els.length === 0) return []
  if (isOpenRow(r) && !isInert) parts.note(padOf(r))
  const key = panelId(r.id)

  return [panelFadeEl(r, m, p, v_flex().id(key).on_size_change(p.sizeReport(key)).children(els))]
}

/**
 * The status under a row's buttons, such as "Sending…". It fades in once the row's box is nearly open, and out while
 * the box holds, as `underMotion` says. A row drawn with no motion, as a tab's first draw, shows it at rest. The form a
 * row leaves as it changes form, `from`, fades its status out from the opacity it shows, while the row's box holds its
 * height, so a status still fading in, as Undo's "Sending…" when the row comes back, never shows whole. A status at rest
 * there fades out with the form's lines.
 */
function underOf(r: RowBlock, from: RowBlock, m: RowMotion | undefined, p: Paint): ShownUnder | null {
  const line = isStatusUnder(from) ? from.feedback : null
  const atRest = line && { line, opacity: null, fadeMs: 0, startsAt: p.now, isNew: false }
  if (from === r) return shownUnder(m ? m.under : atRest)
  const isWithForm = m?.swap?.from === from && m.swap.isUnderAtRest

  return isWithForm ? atRest : line && { line, opacity: 0, fadeMs: LEAVE_FADE_MS, startsAt: p.now, isNew: false }
}

type Under = NonNullable<RowMotion['under']>
type ShownUnder = Under & { line: NonNullable<Under['line']> }

const shownUnder = (u: RowMotion['under']): ShownUnder | null => (u?.line ? { ...u, line: u.line } : null)

/** The line of the status `u`, under the part `above`. */
function underEl(r: RowBlock, u: ShownUnder, p: Paint, x: RowColumns, above: RowPart): Element {
  const key = underId(r.id)
  const height = p.heights.get(key)
  const startsAt = u.startsAt ?? boxOpensAt(p, key, height, enterDelayMs(height ?? 0))
  const color = resultTintOf(r.id, u.line, p)

  return bodyLineEl({ ...u.line, part: 'result', color }, partPt(above, 'result'), p, x, r.isSelected)
    .id(key)
    .on_size_change(p.sizeReport(key))
    .when(u.opacity !== null, e => fadeEl(e, key, u.opacity ?? 1, { duration: u.fadeMs, startsAt }, p))
}
