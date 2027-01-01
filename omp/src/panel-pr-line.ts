import { cellWidth } from '../../core/domain/text'
import { OPENED_MARK, OPENS_MARK } from '../../core/view/marks'
import type { PrLine } from '../../core/view/pr-line'
import { prLineKeys } from '../../core/view/pr-line-parts'
import type { PrPart } from '../../core/view/pr-line-parts'
import { STATUS_TEXT_LINES } from '../../core/view/status-page'
import type { OtherPrs } from '../../core/view/steps-other'
import { faceLines } from './panel-draw'
import type { Draw } from './panel-draw'
import { keyFace, pageFocus } from './panel-lines'
import { indented, pageText } from './panel-text'

/** The cells before a number: the space that keeps it off the text, and the key that opens it while it is selected. */
const KEY_CELLS = 3
/** The cell a line leaves at the panel's edge. */
const EDGE_CELLS = 1

const numberText = ({ number, open, opening }: PrLine): string =>
  open === null ? number : `${number} ${opening === 'opened' ? OPENED_MARK : OPENS_MARK}`

/** The cells a PR's number takes at a line's end. They hold its key too, so selecting it moves nothing. */
export const numberCells = (pr: PrLine): number => KEY_CELLS + cellWidth(numberText(pr)) + EDGE_CELLS

/** Which of a selected PR's keys Enter presses, or -1 while it is not selected. */
const focusIn = (pr: PrLine, d: Draw, selectedId: string | null): number =>
  pr.id === selectedId ? pageFocus({ id: pr.id, keys: prLineKeys(pr) }, d.ui) : -1

/** A PR's number, `numberCells` wide. */
export function numberCell(pr: PrLine, d: Draw, selectedId: string | null): string {
  const { style: s } = d
  const { open } = pr
  const text = numberText(pr)
  const blank = ' '.repeat(KEY_CELLS)
  if (open === null || pr.id !== selectedId) return s.dim(`${blank}${text} `)
  if (open.isOut) return s.tint('muted', 1, `${blank}${text} `)
  const isFocused = prLineKeys(pr)[focusIn(pr, d, selectedId)] === open

  return isFocused ? s.inverse(s.bold(` ↵ ${text} `)) : ` ${s.bold(open.hotkey)} ${text} `
}

/** `line` with `end`, already painted and `cells` wide, at the panel's right edge. */
export const withEnd = (line: { text: string; cells: number }, end: { text: string; cells: number }, width: number) =>
  `${line.text}${' '.repeat(Math.max(0, width - line.cells - end.cells))}${end.text}`

/** The gray lines under a name at column `textAt`, each with its PR's number at its end and its button under it. */
export function prPartLines(
  parts: readonly PrPart[],
  prs: readonly PrLine[],
  textAt: number,
  d: Draw,
  selectedId: string | null,
): string[] {
  const { width, style: s } = d
  const at = ' '.repeat(textAt)

  return parts.flatMap(({ text, tone, number, button }) => {
    const paint = tone === 'error' ? (t: string) => s.tone('error', t) : s.dim
    const endCells = number === null ? EDGE_CELLS : numberCells(number)
    const wrapped =
      text === null ? [''] : pageText(text, Math.max(1, width - textAt - endCells), STATUS_TEXT_LINES, t => t)
    const drawn = wrapped.map((t, n) => {
      const line = `${at}${paint(t)}`
      if (n > 0 || number === null) return line
      const end = { text: numberCell(number, d, selectedId), cells: endCells }

      return withEnd({ text: line, cells: textAt + cellWidth(t) }, end, width)
    })
    const pr = prs.find(p => p.id === button?.prId)
    const buttons = () => {
      if (button === null || pr === undefined) return []
      const { key } = button
      const isFocused = prLineKeys(pr)[focusIn(pr, d, selectedId)] === key

      return faceLines([keyFace(key, pr.id === selectedId)], isFocused ? 0 : -1, textAt - 1, width, s)
    }

    return [...(text === null && number === null ? [] : drawn), ...buttons()]
  })
}

/** The open PRs that no step or work on the page has. Their numbers go under the label where they do not fit beside it. */
export function otherPrsLines({ text, prs }: OtherPrs, textAt: number, d: Draw, selectedId: string | null): string[] {
  const { width, style: s } = d
  const label = indented(text, textAt, width, STATUS_TEXT_LINES, s.dim)
  const labelCells = textAt + cellWidth(text)
  const room = width - textAt
  const lines: { text: string; cells: number }[] = []
  for (const pr of prs) {
    const cell = { text: numberCell(pr, d, selectedId), cells: numberCells(pr) }
    const last = lines.at(-1)
    if (last !== undefined && last.cells + cell.cells <= room) {
      last.text += cell.text
      last.cells += cell.cells
    } else lines.push(cell)
  }
  const [first, ...more] = lines
  const isBeside = first !== undefined && more.length === 0 && labelCells + first.cells <= width
  if (isBeside) return [withEnd({ text: label[0] ?? '', cells: labelCells }, first, width)]

  return [...label, ...lines.map(l => withEnd({ text: '', cells: 0 }, l, width))]
}
