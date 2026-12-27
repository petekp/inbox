import { desktopLines, desktopTextPt } from './desktop-metrics'
import { cellWidth, cutAtWord, cutForEllipsis, cutLine, cutToCells, graphemesOf } from '../../core/domain/text'
import {
  DESKTOP_CELL_PT,
  DESKTOP_MARK_CELLS,
  DESKTOP_SIDE_CELLS,
  FRAME_INSET_PT,
  ROW_COLUMNS,
  UNDO_CELLS,
} from './pane-sizes'
import { UNDO_KEY } from '../../core/view/help'
import { COLLAPSED_TITLE_LINES } from '../../core/view/row-parts'
import { DOT, ROW_COPY, settledLabel, type SettledState, type UndoLabel } from '../../core/view/rows'
import { RESPONSE_LEAD_PT } from '../../core/view/layout'
import { responseLeadCells, responseWords } from '../../core/view/response'
import { SETTLED_RESULT_MIN_CELLS, settledLine } from '../../core/view/settled-line'
import { RESULT_MARK_CELLS } from './desktop-svg'
import { drawnSpans, type DrawnSpan } from '../../core/view/inline'
import { spanLines } from '../../core/view/span-lines'
import type { NameLevel, StatusAskRow } from '../../core/view/status-page-parts'

/**
 * `spans` cut to what desktop draws in `limit` lines `widthPt` wide, with an ellipsis when cut. With `isCutAtWord`, the
 * cut falls between words, and inside a word only when no word of the last line fits beside the ellipsis.
 */
export function desktopSpanLines(
  spans: TerminalSpan[],
  widthPt: number,
  limit: number,
  { isCutAtWord = false } = {},
): TerminalSpan[] {
  const words = spans.map(s => ({ ...s, text: s.text.replace(/[^\S\u00a0]+/g, ' ') }))
  const text = words.map(s => s.text).join('')
  const lines = desktopLines(text, widthPt)
  if (lines.length <= limit) return words
  const fits = (withEllipsis: string) => desktopTextPt(withEllipsis) <= widthPt
  const lastLine = lines[limit - 1]!
  const last = (isCutAtWord ? cutAtWord(lastLine, fits) : null) ?? cutForEllipsis(lastLine, fits)
  let shownEnd = 0
  for (const line of lines.slice(0, limit - 1)) shownEnd = text.indexOf(line, shownEnd) + line.length
  let room = text.indexOf(lines[limit - 1]!, shownEnd) + last.length
  const kept: TerminalSpan[] = []
  for (const s of words) {
    if (room <= 0) break
    kept.push({ ...s, text: s.text.slice(0, room) })
    room -= s.text.length
  }
  const { isMuted, isFaint, isOnSelection } = kept.at(-1) ?? {}

  return [
    ...kept,
    {
      text: '…',
      ...(isMuted ? { isMuted } : {}),
      ...(isFaint ? { isFaint } : {}),
      ...(isOnSelection ? { isOnSelection } : {}),
    },
  ]
}
export const LEADING_DOT = new RegExp(`^${DOT}`)
export type TreePos = 'mid' | 'last' | 'pass'
const TREE_DEPTH = 200
export const SELECTION_BAR = Array<string>(TREE_DEPTH).fill('▌').join('\n')
const treeTexts = new Map<string, string>()

export function treeText(pos: TreePos, lead: number): string {
  const key = `${pos}:${lead}`
  const cached = treeTexts.get(key)
  if (cached !== undefined) return cached
  const text = [
    ...Array<string>(lead).fill('│'),
    pos === 'last' ? '└─' : pos === 'mid' ? '├─' : '│',
    ...Array<string>(TREE_DEPTH).fill(pos === 'last' ? ' ' : '│'),
  ].join('\n')
  treeTexts.set(key, text)

  return text
}

export function lineCount(text: string, width: number): number {
  return wrapped(text, width).length
}

export type TerminalSpan = DrawnSpan & {
  isMuted?: true
  isFaint?: true
  /** The span sits on the selection color, so faint text takes the palette's `selectionFaint`. */
  isOnSelection?: true
  isNeedsYou?: true
  isTasks?: true
  isUnbroken?: true
}

/** An ask's words under the work it holds up, in the tone of the ask's kind. */
export const askSpan = (a: Pick<StatusAskRow, 'text' | 'tone'>): TerminalSpan =>
  a.tone === 'tasks' ? { text: a.text, isTasks: true } : { text: a.text, isNeedsYou: true }

export function terminalTextLines(text: string, width: number, limit = Infinity): TerminalSpan[][] {
  if (!text) return []
  return terminalSpanLines(drawnSpans(text), width, limit)
}

function ellipsisAfter(last: TerminalSpan | undefined): TerminalSpan {
  const { isMuted, isFaint, isOnSelection } = last ?? {}

  return {
    text: '…',
    ...(isMuted ? { isMuted } : {}),
    ...(isFaint ? { isFaint } : {}),
    ...(isOnSelection ? { isOnSelection } : {}),
  }
}

/** `spans` wrapped at word breaks to `width` cells, cut after `limit` lines with an ellipsis. */
export function terminalSpanLines(spans: TerminalSpan[], width: number, limit = Infinity): TerminalSpan[][] {
  return spanLines(spans, width, limit, ellipsisAfter, cellWidth)
}

/**
 * `text` wrapped at spaces to lines of `width` cells, as Claude Code's terminal wraps it. A word wider than a line
 * splits between graphemes. It starts on the line before it, unless a line of its own would break it fewer times.
 */
export function wrapped(text: string, width: number): string[] {
  const size = Math.max(1, width)
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const cells = cellWidth(word)
    const room = size - cellWidth(line) - 1
    const breaksFromHere = 1 + Math.floor((cells - room - 1) / size)
    const breaksFromNextLine = Math.floor((cells - 1) / size)
    const startsHere = cells <= room || (cells > size && breaksFromHere <= breaksFromNextLine)
    if (line && startsHere) line += ' '
    else if (line) {
      lines.push(line)
      line = ''
    }
    for (const grapheme of graphemesOf(word)) {
      if (line && cellWidth(line + grapheme) > size) {
        lines.push(line.trimEnd())
        line = ''
      }
      line += grapheme
    }
  }
  if (line) lines.push(line)

  return lines
}

/** `text` wrapped as `wrapped` does, with the lines of what the person sent lined up after its arrow. */
export function wrappedResult(text: string, width: number): string[] {
  const lead = responseLeadCells(text)
  if (lead === 0) return wrapped(text, width)

  return wrapped(text.slice(lead), width - lead).map(
    (l, n) => `${n === 0 ? text.slice(0, lead) : ' '.repeat(lead)}${l}`,
  )
}

export const glued = (after: string) => after.replace(/(?<=.)[ \u2002]/gs, c => (c === ' ' ? '\u00a0' : '\u2007'))

/**
 * A status drawn after a title, `after`, which starts with DOT. It stays beside the title when the title and the whole
 * status fit on one line. Otherwise it starts a line of its own under the title, without the DOT, since no line starts
 * or ends in a separator. There it wraps between words when it is too long for one line, as the Codex tab's does, and
 * a status of several DOT-joined parts takes `partedLines`, one line feed between lines.
 */
export function statusAfterTitle(
  after: string,
  title: string,
  fits: (text: string) => boolean,
): { text: string; isUnder: boolean } {
  if (fits(title + after)) return { text: glued(after), isUnder: false }
  const rest = after.replace(LEADING_DOT, '')
  const firstBreak = rest.indexOf(' ')
  if (rest.includes(DOT)) return { text: partedLines(rest.split(DOT), fits).join('\n'), isUnder: true }
  const text = fits(rest) || firstBreak < 0 ? glued(rest) : glued(rest.slice(0, firstBreak)) + rest.slice(firstBreak)

  return { text, isUnder: true }
}

/**
 * `parts` set in lines that `fits`, joined by DOT within a line. A part that does not fit beside the line before it
 * starts a new line without DOT, so no line starts or ends in a separator. A part longer than a line wraps by itself.
 */
export function partedLines(parts: string[], fits: (text: string) => boolean): string[] {
  const separator = glued(DOT)

  return parts.reduce<string[]>((lines, part) => {
    const joined = `${lines.at(-1)}${separator}${part}`
    return lines.length > 0 && fits(joined) ? [...lines.slice(0, -1), joined] : [...lines, part]
  }, [])
}

/** `text` whole when it takes at most `cells`, or else cut to them with an ellipsis. */
export const clipToCells = (text: string, cells: number): string =>
  cellWidth(text) <= cells ? text : `${cutToCells(text, cells - 1)}…`

/** A word wider than a line in a script that puts no space between words, as Japanese: it can break at any character. */
const breaksAnywhere = (word: string, width: number) => cellWidth(word) > Math.max(width, word.length)

/**
 * `text`, whose words are one space apart, split after its last word that fits in `width` cells, or where `wrapped`
 * breaks it when the next word `breaksAnywhere`. Null when no word fits and the first cannot break.
 */
function firstLineSplit(text: string, width: number): [string, string] | null {
  let at = text.lastIndexOf(' ')
  while (at > 0 && cellWidth(text.slice(0, at)) > width) at = text.lastIndexOf(' ', at - 1)
  const next = text.slice(at + 1).split(' ', 1)[0] ?? ''
  if (breaksAnywhere(next, width)) {
    const head = wrapped(text, width)[0] ?? ''
    return [head, text.slice(head.length).trimStart()]
  }

  return at > 0 ? [text.slice(0, at), text.slice(at + 1)] : null
}

/** What ends the name before a row's title, as the workflow a check is part of. */
export const LEAD_END = ' / '

/**
 * The name before a collapsed terminal row's title, `before`, which ends in LEAD_END. It stays whole while the title fits
 * beside it on a line of `width` cells. Otherwise it is cut to take at most half the line, and less when that lets the
 * whole title show on its two lines.
 */
export function collapsedRowLead(before: string, title: string, width: number): string {
  const isWhole = cellWidth(before + title.trim()) <= width
  if (before === '' || isWhole) return before
  const name = before.slice(0, -LEAD_END.length)
  const cutTo = (cells: number) => clipToCells(name, cells) + LEAD_END
  const showsTitle = (lead: string) => wrapped(title, width - cellWidth(lead)).length <= COLLAPSED_TITLE_LINES
  const most = Math.floor(width / 2) - cellWidth(LEAD_END)
  const leads = Array.from({ length: Math.max(0, most - 1) }, (_, i) => cutTo(most - i))

  return leads.find(showsTitle) ?? leads[0] ?? ''
}

/**
 * A collapsed terminal row's title, on one line or two, and its status, `after`: `beside` the title when the two fit on
 * one line, else on lines `under` it. A part of the status longer than a line is left whole for the caller to wrap.
 */
export function collapsedRowText(
  title: string,
  after: string | undefined,
  width: number,
): { title: string[]; beside: string | null; under: string[] } {
  const fits = (text: string) => cellWidth(text) <= width
  const text = title.trim().replace(/\s+/g, ' ')
  const isBeside = after !== undefined && LEADING_DOT.test(after) && fits(text + after)
  const split = fits(text) ? null : firstLineSplit(text, width)

  return {
    title: split ? [split[0], cutLine(split[1], fits)] : [clipToCells(text, width)],
    beside: isBeside ? after : null,
    under: after && !isBeside ? partedLines(after.replace(LEADING_DOT, '').split(DOT), fits) : [],
  }
}

/** The narrowest result a desktop settled row draws beside its button. */
const DESKTOP_RESULT_MIN_PT = 80

/**
 * A desktop settled row's title and result, each cut at a word to one line (`cutLine`). They share a line when both fit
 * beside the button's place, or beside the ages column on a row with no button. Otherwise the title keeps the width it
 * has beside the ages column on an open row, and the result a line under it, which `settledLine` shares with the button.
 */
export function desktopSettledLine(title: string, state: SettledState, listColumns: number) {
  const textPtBeside = (cells: number) =>
    (listColumns - DESKTOP_MARK_CELLS - cells) * DESKTOP_CELL_PT - 2 * FRAME_INSET_PT
  const rowPt = textPtBeside(1)
  const sidePt = (state.offersUndo ? UNDO_CELLS : DESKTOP_SIDE_CELLS) * DESKTOP_CELL_PT
  const fitsIn = (widthPt: number) => (text: string) => desktopTextPt(text) <= widthPt
  const line = settledLabel(state)
  const words = responseWords(line)
  const isResponse = words !== null
  const label = words ?? line
  const arrowPt = isResponse ? RESPONSE_LEAD_PT : 0
  const beside = statusAfterTitle(`${DOT}${label}`, title, fitsIn(rowPt - sidePt - arrowPt))
  if (!beside.isUnder)
    return {
      title,
      result: isResponse ? glued(label) : beside.text,
      isResponse,
      isResultUnder: false,
      isButtonUnder: false,
    }
  const { isButtonUnder, resultRoom } = settledLine(rowPt, {
    button: sidePt,
    gap: DESKTOP_CELL_PT,
    minResult: DESKTOP_RESULT_MIN_PT,
  })
  const resultPt = (state.offersUndo ? resultRoom : rowPt) - arrowPt

  return {
    title: cutLine(title, fitsIn(textPtBeside(DESKTOP_SIDE_CELLS))),
    result: glued(cutLine(label, fitsIn(resultPt))),
    isResponse,
    isResultUnder: true,
    isButtonUnder: state.offersUndo && isButtonUnder,
  }
}

/** A terminal settled title cut at a word to one line of `textCells` (`cutLine`). */
export function terminalSettledTitle(title: string, textCells: number): string {
  return cutLine(title, text => cellWidth(text) <= textCells)
}

/** The cells a terminal settled row's text has, right of its mark column, less the cell its row keeps at the right edge. */
export const terminalSettledCells = (listColumns: number): number => listColumns - 1 - ROW_COLUMNS.tree.textAt

/** What the button that takes a press back draws: ↺ before Undo, and the word alone for Cancel. */
export const undoText = (label: UndoLabel): string => (label === ROW_COPY.undo ? `↺ ${label}` : label)
/** The same button in the terminal, which names its key. */
export const terminalUndoText = (label: UndoLabel): string =>
  label === ROW_COPY.undo ? ` ↺ ${UNDO_KEY}: ${label} ` : ` ${UNDO_KEY}: ${label} `
/** The cells Claude Code's terminal draws around a Button's label, as `[ Cancel ]`. */
const BUTTON_FRAME_CELLS = 4
/** The cells a terminal settled row keeps for its Undo or Cancel, so the one that gives way to the other keeps its place. */
export const SETTLED_BUTTON_CELLS =
  Math.max(cellWidth(terminalUndoText(ROW_COPY.undo)), cellWidth(terminalUndoText(ROW_COPY.cancel))) +
  BUTTON_FRAME_CELLS
/** The columns between a terminal settled row's result and its button. */
const SETTLED_LINE_GAP = 2

/** `label` cut to `fits` as `cutLine` cuts it, or at any character of a next word that `breaksAnywhere` in `cells`. */
function cutLabel(label: string, cells: number, fits: (text: string) => boolean): string {
  const cut = cutLine(label, fits)
  const rest = label.slice(cut.length - 1).replace(/^[\s.,;:]+/, '')
  const isNextBreakable = breaksAnywhere(rest.split(' ', 1)[0] ?? '', cells)

  return cut !== label && isNextBreakable ? `${cutForEllipsis(label, fits)}…` : cut
}

/**
 * A terminal settled row's result as its lines, cut by `cutLabel`, and whether its button goes on a line of its own under
 * them, as `settledLine` places it. The result takes one line beside the button, or on a row with no button. Over
 * the button it takes up to two.
 */
export function terminalSettledLabel(
  label: string,
  textCells: number,
  { hasMark, hasButton }: { hasMark: boolean; hasButton: boolean },
): { lines: string[]; isButtonUnder: boolean } {
  const lineCells = textCells - (hasMark ? RESULT_MARK_CELLS : 0)
  const { isButtonUnder, resultRoom } = hasButton
    ? settledLine(lineCells, {
        button: SETTLED_BUTTON_CELLS,
        gap: SETTLED_LINE_GAP,
        minResult: SETTLED_RESULT_MIN_CELLS,
      })
    : { isButtonUnder: false, resultRoom: lineCells }
  const mostLines = isButtonUnder ? 2 : 1
  const cut = cutLabel(label, resultRoom, text => wrappedResult(text, resultRoom).length <= mostLines)

  return { lines: wrappedResult(cut, resultRoom), isButtonUnder }
}

/** A Status name or line as one span at its level: plain, muted or faint, on the selection color when `isOnSelection`. */
export const levelSpan = (text: string, level: NameLevel, isOnSelection = false): TerminalSpan =>
  level === 'faint'
    ? { text, isFaint: true, ...(isOnSelection ? { isOnSelection: true as const } : {}) }
    : level === 'muted'
      ? { text, isMuted: true }
      : { text }
