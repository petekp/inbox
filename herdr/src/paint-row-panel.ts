import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { ANSWER_REACH_PT, CONTROL_REACH_PT, LINE_LEADING_PT, OPEN_TRUNK_TOP_PT } from '../../core/view/layout'
import { partPt } from '../../core/view/row-parts'
import type { RowPart } from '../../core/view/row-parts'
import { LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { BodyLine, Button, Field, RowBlock } from './blocks'
import { bodyKey, withDropped } from './body-lines'
import type { PanelPart } from './button-places'
import { panelId } from './heights'
import { isStatusUnder } from './held-line'
import type { RowMotion } from './motion'
import { bodyLineEl } from './paint-body-line'
import { controlsOpening, fieldEl } from './paint-field'
import { panelFadeEl } from './paint-panel-fade'
import { boxOpensAt, buttonsEl, fadeEl } from './paint-parts'
import { addedLinesEls } from './paint-row-lines'
import { openFromLineEl } from './paint-source-line'
import { padOf } from './paint-gaps'
import { fitEl } from './paint-space'
import { BOX_RADIUS } from './paint-theme'
import type { Paint } from './paint-theme'
import { resultTintOf } from './paint-title-tint'
import {
  branchEls,
  branchLines,
  connectorColor,
  controlBranchEls,
  fieldBranchEl,
  isSideBySide,
  trunkEl,
} from './paint-tree'
import { isWarningDrawn, rowWarningEl, warningBoxEl } from './paint-warning'
import { contentWidth, partX } from './row-columns'
import type { RowColumns } from './row-columns'
import { underId } from './under-line'
import { undoOf } from './undo-left'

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
 * A row's body lines, each `partGap` under the part above, from `titleEnd`, the title's last part. Answers that
 * `isSideBySide` lets share the first answer's line, with the recommendation's reason on one line under them in place of
 * each answer's note. The stopped warning's box, from `warn`, goes above the answers. The connector starts
 * `OPEN_TRUNK_TOP_PT` under the text above the first of them, passes every line after it, and ends at the last branch
 * unless controls follow (`hasControls`). Returns the lines, the last part they draw and whether they hold the
 * warning's box. Each line is one of the panel's `parts`.
 */
function bodyEls(
  from: RowBlock,
  isSelected: boolean,
  p: Paint,
  x: RowColumns,
  isInert: boolean,
  titleEnd: RowPart,
  warn: (gap: number, gapBelow: number, isOverAnswers: boolean) => Element | null,
  hasControls: boolean,
  color: Color,
  parts: PanelParts,
): { els: Element[]; end: RowPart; isWarned: boolean } {
  const sideBySide = isSideBySide(from, p, x) ? from.sideBySide : null
  const first = from.body.find(l => l.optionIds)
  const shown: BodyLine[] = sideBySide
    ? from.body.flatMap((l): BodyLine[] => {
        if (l === first)
          return [
            { ...l, part: 'answers', optionIds: sideBySide.optionIds },
            ...(sideBySide.recLine
              ? [
                  {
                    part: 'reason' as const,
                    text: sideBySide.recLine,
                    tone: 'muted' as const,
                    isOptionNote: true as const,
                  },
                ]
              : []),
          ]

        return l.optionIds || l.isOptionNote ? [] : [l]
      })
    : withDropped(from, from.body)
  const connectorEnd = hasControls ? shown.length : shown.findLastIndex(l => l.optionIds)
  let end = titleEnd
  let isWarned = false
  const els = shown.map((l, n) => {
    const name = bodyKey(l)
    const { optionIds } = l
    const isFirstAnswer = !isWarned && optionIds !== undefined
    const isOnTrunk = isWarned && n < connectorEnd
    const warning = isFirstAnswer ? warn(partPt(end, l.part), partPt('status', l.part), true) : null
    const above = warning ? 0 : partPt(end, l.part)
    const trunkTop = isFirstAnswer && !warning ? OPEN_TRUNK_TOP_PT : 0
    isWarned ||= isFirstAnswer
    end = l.part
    if (l.from) {
      const left = partX(l.part, x)

      return [parts.el(name, [openFromLineEl(l.from, { above, left, room: contentWidth(from, p) - left }, p)])]
    }
    if (!optionIds) {
      const trunk = isOnTrunk ? trunkEl(x, color, 0, null) : null

      return [parts.el(name, [bodyLineEl({ ...l, trunk }, above, p, x, isSelected)])]
    }
    const buttons = from.buttons.filter(b => optionIds.includes(b.id))
    const lines = from.connector === 'results' ? branchLines(buttons, p, x) : [buttons]
    const place = {
      above,
      between: partPt('answers', 'answers'),
      trunkTop,
      isEnd: n === connectorEnd,
      color,
      isInert,
      reach: l.part === 'answer' ? ANSWER_REACH_PT : CONTROL_REACH_PT,
    }

    return [
      ...(warning ? [parts.el('warning', [warning])] : []),
      ...branchEls(lines, place, p, x).map((el, line) =>
        parts.el(name, [el], { above: line === 0 ? above : place.between, buttons: lines[line] ?? [] }),
      ),
    ]
  })

  return { els: addedLinesEls(from, shown, els, p, isInert), end, isWarned }
}

function replyField(row: RowBlock, p: Paint, isInert: boolean) {
  const { field } = row
  const pending = row.feedback?.pendingReply
  if (!field || !pending || p.input(field.rowId, isInert)?.value().trim() !== pending) return field
  const buttons = field.buttons.map(b => (b.does.is === 'send' ? { ...b, isOut: true } : b))

  return { ...field, buttons }
}

/**
 * A row's panel: its body, its buttons or text field, and a status its buttons put under them, each `partGap` under
 * the part above. A closing row keeps the panel of its open form drawn, without clicks, while it fades, and a row that
 * changes form keeps the panel of the form it leaves, `shown`, while its lines fade. The panel's opacity glides as the
 * row opens or closes, and it reports its height, so a closing row's box can leave it out.
 */
export function panelEl(
  r: RowBlock,
  shown: RowBlock,
  m: RowMotion | undefined,
  p: Paint,
  columns: RowColumns,
  isLeaving: boolean,
  titleEnd: RowPart,
): Element[] {
  const from = m?.closing ?? shown
  const x: RowColumns = { ...columns, connector: from.connector ?? null }
  const isConnected = x.connector !== null
  const color = connectorColor(p.t, r.isSelected)
  const controlsTrunkTop = from.body.some(l => l.optionIds) ? 0 : OPEN_TRUNK_TOP_PT
  const isInert = isLeaving || from !== r
  const actions = from.buttons.filter(b => !b.isOption && b !== undoOf(from))
  const warn = (gap: number, gapBelow: number, isOverAnswers: boolean) => {
    if (!isWarningDrawn(from, m, p)) return null
    const line = (text: string) =>
      bodyLineEl({ part: 'status', text, tone: 'error' }, 0, p, x, r.isSelected).pb(gapBelow)
    const box = warningBoxEl(r.id, from.warning ?? null, p, line, from !== r)
    return rowWarningEl(box, gap, isOverAnswers ? trunkEl(x, color, OPEN_TRUNK_TOP_PT, null) : null)
  }
  const hasControls = actions.length > 0 || from.field !== null
  const parts = new PanelParts(r.id, p)
  const body = bodyEls(from, r.isSelected, p, x, isInert, titleEnd, warn, hasControls, color, parts)
  const end: RowPart = from.field ? 'field' : actions.length > 0 ? 'buttons' : body.end
  const next = from.field ? 'field' : 'buttons'
  const warning =
    !body.isWarned && end !== body.end ? warn(partPt(body.end, next), partPt('status', next), false) : null
  const gapOf = (part: typeof next) => (warning ? 0 : partPt(body.end, part))
  const under = underEls(r, from, m, p, x, end)
  const controlsKey = `row controls ${r.id}`
  const opening = controlsOpening(controlsKey, m?.field ?? null, p, isInert, under.length > 0)
  const firstControl = actions.length ? 'buttons' : 'field'
  const innerGap = (part: typeof next) => (under.length && part === firstControl ? 0 : gapOf(part))
  const placeOf = (part: typeof next) => ({
    above: innerGap(part),
    trunkTop: under.length ? 0 : controlsTrunkTop,
    color,
  })
  const field = replyField(from, p, isInert)
  const endGap = under.length === 0 ? LINE_LEADING_PT : undefined
  const actionsEndGap = from.field ? undefined : endGap
  const isInOneBox = under.length > 0
  const controlEl = (el: Element, buttons: readonly Button[], above: number) =>
    isInOneBox ? el : parts.el('controls', [el], { above, buttons })
  const lines = isConnected ? branchLines(actions, p, x) : [actions]
  const buttonLines = () =>
    (isConnected
      ? controlBranchEls(lines, { ...placeOf('buttons'), endGap: actionsEndGap ?? 0 }, p, x, isInert)
      : [
          buttonsEl(
            actions,
            p,
            partX('buttons', x),
            isInert,
            innerGap('buttons'),
            undefined,
            contentWidth(r, p),
            actionsEndGap,
          ),
        ]
    ).map((el, line) =>
      controlEl(el, lines[line] ?? [], line === 0 ? innerGap('buttons') : partPt('buttons', 'buttons')),
    )
  const fieldLines = (f: Field) => {
    const el = fieldEl(f, p, partX('field', x), isInert, opening, r.id, BOX_RADIUS)

    return (isConnected ? fieldBranchEl(el, placeOf('field'), x) : el.pt(innerGap('field'))).mb(endGap ?? 0)
  }
  const warningEls = warning ? [parts.el('warning', [warning])] : []
  const controls = [
    ...(actions.length > 0 ? buttonLines() : []),
    ...(field ? [controlEl(fieldLines(field), [], 0)] : []),
  ]
  const controlsInOneBox = () =>
    div()
      .relative()
      .pt(gapOf(firstControl))
      .children(isConnected ? [trunkEl(x, color, controlsTrunkTop, gapOf(firstControl) - controlsTrunkTop)] : [])
      .child(fitEl(controlsKey, p, v_flex().py(CONTROL_REACH_PT).children(controls)).my(-CONTROL_REACH_PT))
  const controlEls =
    isInOneBox && controls.length > 0
      ? [parts.el('controls', [controlsInOneBox()], { above: gapOf(firstControl), buttons: actions })]
      : controls
  const underPart = isInOneBox ? [parts.el('under', under)] : []
  const els = [...body.els, ...warningEls, ...controlEls, ...underPart]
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
function underEls(
  r: RowBlock,
  from: RowBlock,
  m: RowMotion | undefined,
  p: Paint,
  x: RowColumns,
  above: RowPart,
): Element[] {
  const line = isStatusUnder(from) ? from.feedback : null
  const isLeftForm = from !== r
  const leaving = line && { line, opacity: 0, fadeMs: LEAVE_FADE_MS, startsAt: p.now }
  const atRest = line && { line, opacity: null, fadeMs: 0, startsAt: p.now }
  const isWithForm = m?.swap?.from === from && m.swap.isUnderAtRest
  const u = isLeftForm ? (isWithForm ? atRest : leaving) : m ? m.under : atRest
  if (!u?.line) return []
  const key = underId(r.id)
  const height = p.heights.get(key)
  const startsAt = u.startsAt ?? boxOpensAt(p, key, height, enterDelayMs(height ?? 0))

  const color = resultTintOf(r.id, u.line, p)

  return [
    bodyLineEl({ ...u.line, part: 'result', color }, partPt(above, 'result'), p, x, r.isSelected)
      .id(key)
      .on_size_change(p.sizeReport(key))
      .when(u.opacity !== null, e => fadeEl(e, key, u.opacity ?? 1, { duration: u.fadeMs, startsAt }, p)),
  ]
}
