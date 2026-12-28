import { cellWidth, cutForEllipsis } from '../../core/domain/text'
import { cellStep } from '../../core/view/layout'
import { statusKeyPlan } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import { STATUS_TEXT_LINES, WAS_PREFIX } from '../../core/view/status-page'
import { mergedLine, nameLevelOf, STALL_GAP } from '../../core/view/status-page-parts'
import { CHANGE_WORD_GAP } from '../../core/view/steps-note'
import type { NoteChange } from '../../core/view/steps-note'
import { nameBeforeStall } from '../../core/view/status-name-line'
import type { NameLine } from '../../core/view/status-name-line'
import type { StatusBranch, StatusRow, StatusStall } from '../../core/view/status-page'
import { faceLines, paintMark } from './panel-draw'
import type { Draw } from './panel-draw'
import { pageFocus } from './panel-lines'
import type { ButtonFace } from './panel-lines'
import { indented, wrapText } from './panel-text'
import { foldGlyph } from '../../core/view/fold-chevron'
import type { Style } from './panel'

/** Where a Status row's mark sits: in the head's column, so the list lines up with it. A subject's text starts at `PAGE_TEXT_AT`. */
export const PAGE_MARK_AT = 1
export const PAGE_TEXT_AT = PAGE_MARK_AT + 2
/** How far a subject steps in from the row it hangs from with no arm: a mark and its space. */
const PAGE_MARK_STEP = PAGE_TEXT_AT - PAGE_MARK_AT

/**
 * How far the Status rows step in on a panel `width` cells wide, with the rows' text ending a cell short of its edge.
 * The deepest row is one step in: a row under a step, or a delegate under a subject.
 */
export const pageStep = (width: number) => cellStep(width - 1 - PAGE_MARK_AT, PAGE_MARK_STEP, step => step)

const TREE_ARMS: Record<StatusBranch, { first: string; rest: string }> = {
  mid: { first: '├─', rest: '│' },
  last: { first: '└─', rest: ' ' },
}

/** The room for a Status text after a mark at `indent`. */
export const pageRoom = (indent: number, width: number) => Math.max(1, width - indent - 2 - 1)

/** `text` wrapped to `room` cells, at most `maxLines` lines and cut with an ellipsis past them, each line painted. */
export function pageText(text: string, room: number, maxLines: number, paint: (t: string) => string): string[] {
  const wrapped = wrapText(text, room)
  const lines = wrapped.slice(0, maxLines)
  if (wrapped.length > lines.length)
    lines[lines.length - 1] = `${cutForEllipsis(lines.at(-1)!, t => cellWidth(t) <= room)}…`

  return lines.map(l => paint(l))
}

/** Stands in for each space that joins a name's last word and the words after it, so a wrap never splits them. */
const GLUE = '\uE000'

/**
 * One row of the Status's list: a mark and its name wrapped after it, with its stall word after `STALL_GAP` in its
 * tone on the line of the name's last word. Then where it stands, dim.
 */
export function pageLine(
  d: Draw,
  indent: number,
  mark: string,
  name: string,
  namePaint: (t: string) => string,
  { stall = null, text = null }: { stall?: StatusStall | null; text?: string | null } = {},
): string[] {
  const { width, style: s } = d
  const textAt = indent + 2
  const room = pageRoom(indent, width)
  const names = stall
    ? stalledName(name, stall, room, namePaint, s)
    : pageText(name, room, STATUS_TEXT_LINES, namePaint)
  const seconds = text ? pageText(text, room, STATUS_TEXT_LINES, s.dim) : []

  return [
    `${' '.repeat(indent)}${mark} ${names[0] ?? ''}`,
    ...[...names.slice(1), ...seconds].map(l => ' '.repeat(textAt) + l),
  ]
}

/**
 * A name and its stall word wrapped to `room` cells, each part painted, the name cut and the stall word placed by
 * `nameBeforeStall`. `GLUE` holds the spaces inside a run that never breaks.
 */
function stalledName(
  name: string,
  stall: StatusStall,
  room: number,
  namePaint: (t: string) => string,
  s: Style,
): string[] {
  const whole = (run: string) => run.replaceAll(' ', GLUE)
  const tail = whole(`${STALL_GAP}${stall.text}`)
  const wrapped = (line: NameLine) => {
    const names = line.words.map(whole).join(' ')
    const paragraphs = line.place === 'after-name' ? [`${names}${tail}`] : [names, line.stallWords.map(whole).join(' ')]
    return paragraphs.map(p => wrapText(p, room))
  }
  const line = nameBeforeStall(name, stall.text, {
    width: room,
    textWidth: cellWidth,
    lineCount: l => wrapped(l).flat().length,
  })
  const [nameLines = [], stallLines = []] = wrapped(line)
  const stallPaint = (t: string) => (stall.tone === 'error' ? s.tone('error', t) : s.dim(t))
  const plain = (l: string) => l.replaceAll(GLUE, ' ')

  return [
    ...nameLines.map(l =>
      l.endsWith(tail)
        ? namePaint(plain(l.slice(0, -tail.length))) + s.dim(STALL_GAP) + stallPaint(stall.text)
        : namePaint(plain(l)),
    ),
    ...stallLines.map(l => stallPaint(plain(l))),
  ]
}

/** A change in the note about the person's absence: its mark, its name, and then its muted word. */
export function changeLines({ mark, tone, name, word }: NoteChange, d: Draw): string[] {
  const { width, now, style: s } = d
  const room = pageRoom(PAGE_MARK_AT, width)
  const tail = word === null ? '' : `${GLUE.repeat(CHANGE_WORD_GAP.length)}${word}`
  const lastWord = name.slice(name.lastIndexOf(' ') + 1)
  const isWordOnOwnLine = word !== null && cellWidth(`${lastWord}${tail}`) > room
  const nameLines = wrapText(isWordOnOwnLine ? name : `${name}${tail}`, room).map(l => {
    const isWordHere = tail !== '' && l.endsWith(tail)
    return isWordHere ? l.slice(0, -tail.length) + s.dim(tail.replaceAll(GLUE, ' ')) : l.replaceAll(GLUE, ' ')
  })
  const [first = '', ...rest] = isWordOnOwnLine ? [...nameLines, s.dim(word)] : nameLines

  return [
    `${' '.repeat(PAGE_MARK_AT)}${paintMark({ mark, tone, isRunning: false }, now, s)} ${first}`,
    ...rest.map(l => ' '.repeat(PAGE_TEXT_AT) + l),
  ]
}

/**
 * Where a row `depth` steps in draws its mark. Each step is a mark and its space, so a row sits under the text of the
 * row it hangs from.
 */
const markAt = (depth: number) => PAGE_MARK_AT + (PAGE_TEXT_AT - PAGE_MARK_AT) * depth

/**
 * Where a child under a subject at `depth` draws its mark: one step past the subject's mark, after the tree's arm, which
 * starts under the subject's mark.
 */
const childAt = (subjectDepth: number, d: Draw) => markAt(subjectDepth) + d.step

/**
 * A row's lines with the tree line at column `at`: `first` on its first line when given, and `rest` on each line
 * after.
 */
export function withTree(lines: string[], at: number, first: string | null, rest: string, s: Style): string[] {
  const drawn = (line: string, glyph: string) =>
    glyph.trim() === '' ? line : line.slice(0, at) + s.dim(glyph) + line.slice(at + glyph.length)

  return lines.map((l, n) => (n === 0 ? (first ? drawn(l, first) : l) : drawn(l, rest)))
}

/** The cells a Status rule spans: from the text column to the end of the row. */
export function pageRuleCells(width: number, textAt = PAGE_TEXT_AT): number {
  return Math.max(0, width - textAt - 1)
}

/**
 * A section's heading, such as Goal or "Also needs you": its name at `at`, the mark column, then a solid rule.
 * With no text, the rule alone.
 */
export function partHeading(text: string | null, width: number, s: Style, at = PAGE_MARK_AT, isTitle = false): string {
  const label = text === null ? '' : `${text} `
  const rule = '─'.repeat(Math.max(4, pageRuleCells(width, at) - cellWidth(label)))

  return `${' '.repeat(at)}${isTitle ? s.bold(label) + s.dim(rule) : s.dim(label + rule)}`
}

/**
 * A Status target's buttons from its plan, with their text at `textAt`. The selected target's focused button takes
 * Enter, and its other buttons their keys, so only that target draws them focused or with keys.
 */
export function pageButtonLines(
  target: { id: string; keys: StatusKey[] },
  d: Draw,
  isSelected: boolean,
  textAt = PAGE_TEXT_AT,
  between = '',
): string[] {
  const faces = target.keys.map((k): ButtonFace => ({
    label: k.label,
    key: isSelected ? k.hotkey : null,
    isRecommended: false,
    isFollowUp: false,
    ...(k.emphasis === 'quiet' ? { isQuiet: true } : {}),
    ...(k.isOut ? { isOut: true } : {}),
  }))
  const focus = isSelected ? pageFocus(target, d.ui) : -1
  const focused = focus < target.keys.length ? focus : -1

  return faces.length > 0 ? faceLines(faces, focused, textAt - 1, d.width, d.style, between) : []
}

/**
 * A line that folds what is under it: its text from column `at`, then its chevron. Selected, the text draws bold and the
 * chevron in the accent, since the line is the control and draws no button.
 */
export function foldLine(d: Draw, text: string, { isOpen, isSelected, at, paint }: FoldLine): string[] {
  const { width, style: s } = d
  const glyph = foldGlyph(isOpen)
  const room = Math.max(1, pageRoom(at - 2, width) - cellWidth(glyph) - 1)
  const lines = pageText(text, room, STATUS_TEXT_LINES, isSelected ? s.bold : paint)
  const chevron = isSelected ? s.tone('accent', glyph) : s.dim(glyph)

  return lines.map((line, i) => `${' '.repeat(at)}${line}${i === lines.length - 1 ? ` ${chevron}` : ''}`)
}

type FoldLine = { isOpen: boolean; isSelected: boolean; at: number; paint: (t: string) => string }

/** A line on the Status page, laid out as the shared row says. */
export function drawPageRow(row: StatusRow, d: Draw, isSelected = false): string[] {
  const { width, now, style: s } = d
  const at = markAt(row.depth)
  const textAt = at + PAGE_TEXT_AT - PAGE_MARK_AT
  if (row.kind === 'subject') {
    const mark = paintMark(row, now, s)
    const quiet = nameLevelOf(row, 'plain') === 'plain' ? (t: string) => t : s.dim
    const out = pageLine(d, at, mark, row.name, quiet, { stall: row.stall, text: row.text })
    const room = pageRoom(at, width)
    if (row.merged)
      out.push(
        ...indented(
          mergedLine(row.merged, t => cellWidth(t) <= room),
          textAt,
          width,
          STATUS_TEXT_LINES,
          s.dim,
        ),
      )
    if (row.was) out.push(...indented(`${WAS_PREFIX}${row.was}`, textAt, width, STATUS_TEXT_LINES, s.dim))

    const hasTreeDown = row.ask !== null || row.hasChildren

    return hasTreeDown ? withTree(out, at, null, '│', s) : out
  }
  if (row.kind === 'ask' || row.kind === 'link') {
    const mark = paintMark({ mark: row.mark || ' ', tone: row.tone, isRunning: false }, now, s)
    const textPaint = row.kind === 'ask' ? (t: string) => s.tone(row.tone, t) : s.dim
    const askAt = row.branch ? childAt(row.depth - 1, d) : at
    const out = [
      ...pageLine(d, askAt, mark, row.text, textPaint, { stall: row.kind === 'link' ? row.state : null }),
      ...pageButtonLines({ id: row.id, keys: statusKeyPlan(row) }, d, isSelected, askAt + PAGE_TEXT_AT - PAGE_MARK_AT),
    ]
    if (!row.branch) return out
    const arm = TREE_ARMS[row.branch]

    return withTree(out, markAt(row.depth - 1), arm.first, arm.rest, s)
  }
  if (row.kind === 'child') {
    const mark = paintMark(row, now, s)
    if (!row.branch) return pageLine(d, at, mark, row.name, s.dim, { text: row.text })
    const out = pageLine(d, childAt(row.depth - 1, d), mark, row.name, s.dim, { text: row.text })

    return withTree(out, markAt(row.depth - 1), TREE_ARMS[row.branch].first, TREE_ARMS[row.branch].rest, s)
  }
  if (row.kind === 'more') {
    if (!row.branch) return [' '.repeat(textAt) + s.dim(row.text)]
    const arm = TREE_ARMS[row.branch]
    const line = ' '.repeat(childAt(row.depth - 1, d) + 2) + s.dim(row.text)

    return withTree([line], markAt(row.depth - 1), arm.first, arm.rest, s)
  }
  return []
}
