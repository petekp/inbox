import type { BannerTone } from '../../core/view/tones'
import { ago, cellWidth, cutLine } from '../../core/domain/text'
import { actionLabel, fieldExit, replyHint, ROW_COPY } from '../../core/view/rows'
import { actionLines } from '../../core/view/action-plan'
import { isStatusUnderActions } from '../../core/view/feedback'
import { SENDING } from '../../core/view/unshown-press'
import { resultGlyph, runningMark } from '../../core/view/timing'
import { closedMarkClock, newRowIn, resultClock, steppedTitleTint, type NewRow } from '../../core/view/arrivals'
import { UNDO_KEY } from '../../core/view/help'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import { textMark } from '../../core/view/marks'
import { COLLAPSED_TITLE_LINES } from '../../core/view/row-parts'
import type { BannerView } from '../../core/view/banners'
import { HERDR_ASK_BUTTONS } from '../../core/remote/herdr-ask'
import type { ResultMark } from '../../core/view/rows'
import { SETTLED_RESULT_MIN_CELLS, settledLine } from '../../core/view/settled-line'
import { answerBranches, askTextLines, connectorLines, type Branch } from './panel-ask-tree'
import { AGENT, LEAD_AT, LEAD_CELLS, focusOf, isShut } from './panel-lines'
import type { ButtonFace, Lead, Line } from './panel-lines'
import { partsAt } from './panel-row-parts'
import {
  cutTitle,
  fieldKeysLine,
  fieldTextLines,
  fit,
  indented,
  inlineIndented,
  spread,
  titleLines,
  visibleLength,
  wrapResult,
  wrapText,
} from './panel-text'
import type { PanelScreen, PanelUi, Style, Tone } from './panel'

/** The tint a new row's title and lead, a settled row's mark, or a press result takes, at its strength now. */
type Tint = { tone: 'key' | 'done' | 'muted' | 'error'; share: number }

function tintOf(tone: Tint['tone'] | null, clock: NewRow | undefined, now: number): Tint | undefined {
  const share = steppedTitleTint(clock, now)
  return tone && share > 0 ? { tone, share } : undefined
}

/** `step` is how many cells the Status rows step in at the panel's width, which a row drawn narrower keeps. */
export type Draw = {
  screen: PanelScreen
  ui: PanelUi
  width: number
  now: number
  style: Style
  step: number
}

/** `inner` in a rounded box in the tone, filled with its tint. Each inner line fits `width - 4` cells. */
export function boxed(inner: string[], tone: BannerTone, width: number, s: Style): string[] {
  const room = width - 4
  const fill = (l: string) => s.banner(tone, 'fill', ` ${l}${' '.repeat(Math.max(0, room - visibleLength(l)))} `)
  const side = s.banner(tone, 'line', '│')

  return [
    s.banner(tone, 'line', `╭${'─'.repeat(width - 2)}╮`),
    ...inner.map(l => `${side}${fill(l)}${side}`),
    s.banner(tone, 'line', `╰${'─'.repeat(width - 2)}╯`),
  ]
}

/** The most lines a selected review thread's comment takes. */
const BODY_LINES = 8

const LEAD_TONES: Record<BannerTone, Tone> = { error: 'error', warning: 'needsYou', notice: 'key', ask: 'key' }

/** A banner's lines: its lead in bold, in the tone's color, then its body, wrapped inside the box, then `under`. */
export function bannerLines(b: BannerView, width: number, s: Style, under: string[] = []): string[] {
  const text = b.body ? `${b.lead} ${b.body}` : b.lead
  const lead = (w: string) => s.tone(LEAD_TONES[b.tone], s.bold(w))
  let leadWords = b.lead.split(/\s+/).length
  const lines = wrapText(text, width - 4).map(line =>
    line
      .split(' ')
      .map(w => (leadWords-- > 0 ? lead(w) : w))
      .join(' '),
  )

  return boxed([...lines, ...under], b.tone, width, s)
}

/**
 * The Herdr install question's answers as one line of keys, or one line each when they do not fit beside each other
 * inside a banner `width` wide. Install is underlined and marked, as omp marks a recommended answer.
 */
export function herdrAskKeyLines(width: number, s: Style): string[] {
  const room = width - 4
  const cells = HERDR_ASK_BUTTONS.map(a => {
    const face: ButtonFace = { label: a.label, key: a.hotkey, isRecommended: a.isYes, isFollowUp: false }
    const mark = a.isYes ? labelMark(face, room, s) : ''

    return buttonCell(face, false, s, mark).trimEnd()
  })
  const together = cells.join('  ')

  return visibleLength(together) <= room ? [together] : cells
}

/** Cells an unfocused button's label starts in from its cell's edge: a space, then its key and a space if it has one. */
const buttonLabelCells = (b: Pick<ButtonFace, 'key'>) => (b.key ? b.key.length + 2 : 1)
/** `buttonLabelCells` for an answer, whose key is one character. */
const KEYED_LABEL_CELLS = buttonLabelCells({ key: '1' })

function buttonCell(b: ButtonFace, isFocused: boolean, s: Style, mark = ''): string {
  return buttonCellLines(b, isFocused, s, mark, Infinity)[0]!
}

/** A button's cell as lines no wider than `room`. A label too long for one line wraps, each line after the first starting under the first. */
function buttonCellLines(b: ButtonFace, isFocused: boolean, s: Style, mark: string, room: number): string[] {
  const head = isFocused ? (b.isOut ? '   ' : ' ↵ ') : b.key ? ` ${b.key} ` : ' '
  const isQuiet = !isFocused && (b.isFollowUp || b.isQuiet)
  const text = isQuiet ? b.label : `${b.label}${mark}`
  const labelRoom = room - head.length - 1
  const lines = cellWidth(text) <= labelRoom ? [text] : wrapText(text, Math.max(1, labelRoom))
  const widest = Math.max(...lines.map(cellWidth))

  return lines.map((l, n) => {
    const lead = n === 0 ? head : ' '.repeat(head.length)
    const padded = `${l}${' '.repeat(widest - cellWidth(l))} `
    if (isFocused) return s.inverse(b.isOut ? s.dim(lead + padded) : s.bold(lead + padded))
    if (b.isOut) return s.dim(lead + padded)
    if (isQuiet) return lead + padded
    const markPart = n === lines.length - 1 && mark && l.endsWith(mark.trim()) ? mark.trim() : ''
    const labelPart = l.slice(0, l.length - markPart.length).trimEnd()
    const label = (b.isRecommended ? s.underline(labelPart) : labelPart) + l.slice(labelPart.length)
    const key = n === 0 && b.key ? ` ${s.bold(b.key)} ` : lead

    return `${key}${label}${' '.repeat(widest - cellWidth(l))} `
  })
}

/** What `actionLabel` adds to the label, measured on the focused cell, the widest form, alone on a line. */
function labelMark(b: ButtonFace, room: number, s: Style): string {
  const fits = (label: string) => visibleLength(buttonCell({ ...b, label }, true, s)) <= room

  return actionLabel({ label: b.label, isPrimary: b.isRecommended, isOut: b.isOut }, fits).slice(b.label.length)
}

/** The line's buttons from `from` up to `to`, laid out in `room`, with the one at `focused` in the line drawn focused. */
function buttonGroups(line: Line, focused: number, [from, to]: [number, number], room: number, s: Style): string[][] {
  const isFocusHere = focused >= from && focused < to

  return faceGroups(line.buttons.slice(from, to), isFocusHere ? focused - from : -1, room, s)
}

/** `faceGroups` from column `indent` of a panel `width` wide. */
export function faceLines(
  buttons: ButtonFace[],
  focused: number,
  indent: number,
  width: number,
  s: Style,
  between = '',
): string[] {
  return faceGroups(buttons, focused, width - indent, s, between)
    .flat()
    .map(l => ' '.repeat(indent) + l)
}

/**
 * Buttons laid out in lines of `room` cells, the one at `focused` drawn focused. -1 focuses none. A button whose label
 * wraps has a line of its own, given as the lines of its cell.
 */
function faceGroups(buttons: ButtonFace[], focused: number, room: number, s: Style, between = ''): string[][] {
  const cells = buttons.map((b, i) => buttonCellLines(b, i === focused, s, labelMark(b, Infinity, s), room))
  const sizes = cells.map(c => (c.length > 1 ? room : visibleLength(c[0]!)))
  const firstFollowUp = buttons.findIndex(b => b.isFollowUp)
  const keyCount = firstFollowUp < 0 ? cells.length : firstFollowUp
  const { lines } = actionLines(sizes.slice(0, keyCount), sizes.slice(keyCount), {
    width: room,
    gap: visibleLength(between),
    separator: 0,
  })

  return lines.map(at => {
    const [only, ...others] = at.map(i => cells[i] ?? [])

    return only && others.length === 0 ? only : [at.map(i => cells[i]?.[0] ?? '').join(between)]
  })
}

/** `text` in a lead's tone. */
function leadPaint(lead: Lead, text: string, s: Style): string {
  return lead.tone === 'dim' ? s.dim(text) : lead.tone ? s.tone(lead.tone, text) : text
}

/** A lead and the space after it, or nothing for a line with no lead. */
function leadText(lead: Lead | null, s: Style, tint?: Tint): string {
  if (lead === null) return ''
  const text = lead.text.padEnd(2)

  return `${tint ? s.tint(tint.tone, tint.share, text, lead.tone) : leadPaint(lead, text, s)} `
}

/** A result mark and the space after it. */
function markText(mark: ResultMark | null, now: number, s: Style, tint?: Tint): string {
  if (mark === null) return ''
  if (tint) return `${s.tint(tint.tone, tint.share, resultGlyph(mark, now), mark.tone ?? 'dim')} `

  return `${feedbackPaint(mark.tone ?? null, s)(resultGlyph(mark, now))} `
}

export function feedbackPaint(tone: Tone | null, s: Style) {
  return (text: string) => (tone ? s.tone(tone, text) : s.dim(text))
}

/** A press result's paint: its tint while that lasts, else its tone. */
const resultPaint = (tone: Tone | null, s: Style, tint: Tint | undefined) =>
  tint ? (text: string) => s.tint(tint.tone, tint.share, text, 'dim') : feedbackPaint(tone, s)

/** A Status row's or legend entry's mark. A running mark draws the frame at `now`. */
export function paintMark(m: { mark: string; tone: Tone | null; isRunning: boolean }, now: number, s: Style): string {
  return feedbackPaint(m.tone, s)(m.isRunning ? runningMark(now) : textMark(m.mark))
}

/** A collapsed row's feedback whole on its own lines at `indent`, its mark leading the first. */
function wholeStatus(
  text: string,
  mark: string,
  indent: number,
  room: number,
  paint: (text: string) => string,
): string[] {
  const markCells = visibleLength(mark)

  return wrapResult(text, Math.max(10, room - indent - markCells - 1)).map(
    (l, n) => ' '.repeat(indent) + (n === 0 ? mark : ' '.repeat(markCells)) + paint(l),
  )
}

/** The cells a settled row keeps for its Undo or Cancel, so the one that gives way to the other keeps its place. */
const SETTLED_BUTTON_CELLS = Math.max(cellWidth(ROW_COPY.undo), cellWidth(ROW_COPY.cancel)) + UNDO_KEY.length + 1
/** The columns between a settled row's result and its button. */
const SETTLED_LINE_GAP = 2

/**
 * The lines under a settled row's title, at its column `indent`: its result, with its button at the right edge of the
 * ages column, or under it as `settledLine` places it. The button's cells stay empty once it ends.
 */
function settledResultLines(
  settled: NonNullable<Line['settled']>,
  { mark, indent, room, s }: { mark: string; indent: number; room: number; s: Style },
): string[] {
  const at = indent + visibleLength(mark)
  const lineRoom = room - at - 1
  const { isButtonUnder, resultRoom } = settled.offersUndo
    ? settledLine(lineRoom, {
        button: SETTLED_BUTTON_CELLS,
        gap: SETTLED_LINE_GAP,
        minResult: SETTLED_RESULT_MIN_CELLS,
      })
    : { isButtonUnder: false, resultRoom: lineRoom }
  const mostLines = isButtonUnder ? 2 : 1
  const cut = cutLine(settled.label, text => wrapResult(text, resultRoom).length <= mostLines)
  const [first = '', ...rest] = wrapResult(cut, resultRoom)
  const result = `${' '.repeat(indent)}${mark}${s.dim(first)}`
  const button = settled.undo ? s.dim(`${UNDO_KEY} ${settled.undoLabel}`) : ''
  if (!isButtonUnder) return [button ? spread(result, `${button} `, room) : result]

  return [result, ...rest.map(l => ' '.repeat(at) + s.dim(l)), `${' '.repeat(at)}${button}`]
}

export function drawLine(line: Line, isSelected: boolean, d: Draw): string[] {
  const { ui, width, now, style: s } = d
  const seen = new Map(Object.entries(ui.closedSeen))
  const resultTint = tintOf('done', resultClock(seen, line.id, line.feedback?.source ?? null, now), now)
  const paintFeedback = resultPaint(line.feedback?.tone ?? null, s, resultTint)
  if (line.isTabButtons) {
    const cursor = isSelected ? s.tone('accent', '❯') : ' '
    const cells = line.buttons.map((b, i) => buttonCell(b, isSelected && i === focusOf(line, ui), s))
    const title = line.title ? `${line.title}  ` : ''
    const head = ` ${cursor} `
    const buttons = `${head}${title}${cells.join('')}`
    const status = line.feedback ? `  ${paintFeedback(line.feedback.text)}` : ''
    if (!status) return [fit(buttons, width)]
    const together = `${buttons}${status}`

    return visibleLength(together) <= width
      ? [together]
      : [fit(buttons, width), fit(`${' '.repeat(visibleLength(head))}${status}`, width)]
  }
  const isOpen = isSelected && line.isCollapsed !== true
  const isOnTree = line.tree === 'mid' || line.tree === 'last'
  const pad = isOnTree ? 0 : line.depth * 2
  const status = line.status
    ? `  ${line.status.tone ? s.tone(line.status.tone, line.status.text) : s.dim(line.status.text)}${s.dim(line.status.rest)}`
    : ''
  const source = line.feedback?.source ?? null
  const isFinishedLocal = source?.is === 'local' && source.result.state !== 'pending'
  const isLineItsOwnButton = line.buttons.length === 0
  const statusUnder =
    line.feedback &&
    line.settled === null &&
    !isShut(line, ui) &&
    isStatusUnderActions(source, isOpen) &&
    !(isLineItsOwnButton && isFinishedLocal)
      ? line.feedback
      : null
  const newRowTint = tintOf('key', line.isPrHead ? undefined : newRowIn(newRowsOf(ui), line.id, ui.tab), now)
  const settledMarkTint = line.settled
    ? tintOf(line.settled.markTint, closedMarkClock(seen, line.id, line.settled.at, now), now)
    : undefined
  const mark = markText(line.mark, now, s, line.settled ? settledMarkTint : resultTint)
  // omp marks a selected item with ❯, its `nav.cursor` symbol, and draws a fold's chevron as › and v.
  const cursor = isSelected ? s.tone('accent', '❯') : ' '
  // A row on its group's tree puts its arm under the heading's first letter, in the column the cursor takes on other lines, so
  // its cursor moves one cell left. The group's other lines move one cell right, to keep their place under its titles.
  const lead = leadText(line.lead, s, newRowTint ?? (line.lead?.isDone ? resultTint : undefined))
  const head = isOnTree
    ? `${cursor}${s.dim(line.tree === 'mid' ? '├─' : '└─')} ${lead}`
    : ` ${' '.repeat(pad)}${cursor} ${lead}`
  const age = line.isSending
    ? s.dim(SENDING)
    : line.age !== null && line.settled === null
      ? s.dim(ago(now - line.age))
      : ''
  const besideAge = age ? width - visibleLength(`  ${age} `) : width
  const after = line.feedback && !line.settled && !statusUnder ? `  ${mark}${paintFeedback(line.feedback.text)}` : ''
  const paintTitle = (text: string) => {
    const own = line.isDim ? s.dim(text) : isOpen ? s.bold(text) : text
    return newRowTint ? s.tint(newRowTint.tone, newRowTint.share, own) : own
  }
  // The lines under a row on the tree draw in the room right of its trunk, or of the space left of a last row's arm.
  const gutter = line.tree === 'mid' ? ` ${s.dim('│')} ` : line.tree === 'last' ? '   ' : ''
  const room = width - visibleLength(gutter)
  const leadAt = (isOnTree ? 4 : LEAD_AT + pad) - visibleLength(gutter)
  const indent = leadAt + (line.lead === null ? 0 : LEAD_CELLS)
  const titleRoom = besideAge - visibleLength(head)
  const isRowLine = line.row !== null && status === ''
  if (line.settled) {
    const openAgeAt = line.row?.openAgeAt ?? null
    const heldAge = openAgeAt === null ? '' : `  ${ago(now - openAgeAt)} `
    const space = Math.min(titleRoom > 0 ? titleRoom : width, width - visibleLength(head) - cellWidth(heldAge))
    const title = cutLine(line.title, text => cellWidth(text) <= space)
    const heading = head + paintTitle(title)
    const under = settledResultLines(line.settled, {
      mark,
      indent: visibleLength(head) - visibleLength(gutter),
      room,
      s,
    })

    const result = under.map(l => gutter + l)
    if (age && titleRoom < 1) return [heading, ...result, age]
    return [age ? spread(heading, `${age} `, width) : heading, ...result]
  }
  const wrapped =
    isRowLine && cellWidth(line.title) + visibleLength(after) > titleRoom
      ? titleLines(line.title, titleRoom, room - indent - 1, isOpen ? Infinity : COLLAPSED_TITLE_LINES)
      : null
  const shownTitle = line.mark
    ? cutTitle(line.title, titleRoom - visibleLength(status) - visibleLength(after))
    : line.title
  const first = wrapped
    ? spread(`${head}${paintTitle(wrapped[0]!)}`, `${age} `, width)
    : spread(fit(`${head}${paintTitle(shownTitle)}${status}${after}`, besideAge), `${age} `, width)
  const underTitle = wrapped
    ? [
        ...wrapped.slice(1).map(t => ' '.repeat(indent) + paintTitle(t)),
        ...(statusUnder || !line.feedback ? [] : wholeStatus(line.feedback.text, mark, indent, room, paintFeedback)),
      ]
    : []
  const lines = (rest: string[]) => [first, ...[...underTitle, ...rest].map(l => gutter + l)]
  if (isShut(line, ui)) return lines([])
  const out: string[] = []
  const holdsUp = line.row?.holdsUpLine
  const focused = ui.typing === line.id ? -1 : focusOf(line, ui)
  const answerCell = (b: ButtonFace, n: number, cellRoom: number) =>
    buttonCellLines(b, n === focused, s, labelMark(b, Infinity, s), cellRoom)
  const { connector } = line
  const partAt = partsAt(indent, room - indent - 1, KEYED_LABEL_CELLS, connector)
  if (isOpen) out.push(...askTextLines(line, partAt, room, s))
  else if (holdsUp) out.push(fit(`${' '.repeat(indent)}${s.dim(holdsUp)}`, room))
  if (line.body && isOpen) out.push(...inlineIndented(line.body, partAt('prText'), room, BODY_LINES, t => t, s))
  const isAgentDetail = line.row !== null
  const detailAt = partAt(isAgentDetail ? 'detail' : 'prText')
  if (line.detail && (isOpen || line.isDetailShown))
    out.push(
      ...(isAgentDetail
        ? inlineIndented(line.detail, detailAt, room, 4, s.dim, s)
        : indented(line.detail, detailAt, room, 4, s.dim)),
    )
  if (!isOpen) return lines(out)
  if (line.file) out.push(' '.repeat(partAt('file')) + s.tone('accent', line.file))
  const buttonRoom = room - partAt('buttons')
  const fieldLines = (): Branch => {
    const hint = line.row ? replyHint(line.row, AGENT) : 'Your reply'
    const text = ui.drafts[line.id]?.text ?? ''
    const leave = line.row ? ROW_COPY[fieldExit(line.row)] : ROW_COPY.cancel
    // After an arm, the field lines up with the text of a button's cell, which starts one space in.
    const at = connector === null ? 0 : 1

    return [
      ' '.repeat(at) + s.dim(`${hint}:`),
      ...fieldTextLines(text, at, buttonRoom, s),
      fieldKeysLine({ leave, submit: ROW_COPY.send }, at, buttonRoom, s),
    ]
  }
  const branched = line.buttons.filter(b => b.option || b.isResult).length
  const answers =
    connector === 'answers'
      ? answerBranches(line, Math.max(10, buttonRoom - 1), s, answerCell, buttonLabelCells)
      : buttonGroups(line, focused, [0, branched], buttonRoom, s)
  // As in the terminal, an open reply field replaces the row's other buttons: Enter sends, so no button reads as focused.
  const underAnswers =
    ui.typing === line.id ? [fieldLines()] : buttonGroups(line, focused, [branched, line.buttons.length], buttonRoom, s)
  const branches = [...answers, ...underAnswers]
  out.push(
    ...(connector === null
      ? branches.flat().map(l => ' '.repeat(partAt('buttons')) + l)
      : connectorLines(branches, partAt, s)),
  )
  if (statusUnder) {
    const resultAt = partAt('result')
    const markCells = mark ? 2 : 0
    const [top, ...under] = indented(statusUnder.text, resultAt + markCells, room, 4, paintFeedback)
    if (top !== undefined) out.push(' '.repeat(resultAt) + mark + top.slice(resultAt + markCells), ...under)
  }

  return lines(out)
}
