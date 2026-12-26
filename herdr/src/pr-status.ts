import { isDoneResult } from '../../core/view/feedback'
import { ROW_STATE_MS } from '../../core/view/row-motion'
import { shownResultOf } from './press-line'
import type { Block, Button, PrBlock } from './blocks'
import type { RowMotion } from './motion'
import type { Paint } from './paint-theme'
import { stepLine, underId, underMotion, underTimes } from './under-line'
import type { UnderLine, UnderMotion } from './under-line'

/** What a PR block's status line says: where the PR stands and the parts its list leaves out. */
export type PrLine = Pick<PrBlock, 'status' | 'unlisted'>

/** A PR block's press result, as "Merging…", at the block's foot. */
type PrResult = NonNullable<PrBlock['feedback']>

/**
 * The lines under a PR block's status line, each as it comes and goes: its error, its buttons and its press result.
 * `added` holds the buttons that came into a buttons line that stays, each named by what it does, as they fade in.
 */
export type PrTail = {
  error: UnderLine<string> | null
  buttons: UnderLine<Button[]> | null
  result: UnderLine<PrResult> | null
  added: UnderLine<string>[]
}

/** How each line under a PR block's status line draws, as `underMotion` says. */
export type PrTailMotion = {
  error: UnderMotion<string> | null
  buttons: UnderMotion<Button[]> | null
  result: UnderMotion<PrResult> | null
  added: UnderMotion<string>[]
}

export type PrTailPart = 'error' | 'buttons' | 'result'

const lineOf = (b: Block): PrLine | null =>
  b.kind === 'pr' && (b.status !== null || b.unlisted.length > 0) ? { status: b.status, unlisted: b.unlisted } : null

/**
 * A line of a PR block as it comes and goes, as `stepLine` steps a row's status under its buttons. A line that goes
 * stays drawn while it fades, then its space shuts. A line in a draw that shows the page at rest (`isFirst`), as a
 * newly shown tab, is at rest.
 */
function stepPrLine<L>(
  last: UnderLine<L> | null,
  line: L | null,
  b: Block,
  now: number,
  isFirst: boolean,
  isInput: boolean,
  isSameLine?: (a: L, b: L) => boolean,
  isAnswer = false,
) {
  if (isFirst) return line && { line, since: -Infinity, isLeaving: false, isInput: false }

  return stepLine(last, line, b.kind === 'pr', now, isInput, isSameLine, undefined, isAnswer)
}

const isDone = (r: PrResult) => isDoneResult(shownResultOf(r))

/** A press under way, a done press and a failed one draw as different lines, so "Refreshing PR #31…" and "Could not refresh PR #31" differ. */
const isSameResult = (a: PrResult, b: PrResult) => a.tone === b.tone && isDone(a) === isDone(b)

const partsOf = (l: PrLine): string[] => [...(l.status ? [l.status.text] : []), ...l.unlisted]

/**
 * A status line is the same while each of its parts keeps a place, so a count that changes, as "1 check running" turning
 * into "2 checks running", changes in place. A part that goes with nothing in its place, as "conflicts with main" when a
 * fetch finds the PR clean, fades the line whole.
 */
const isSameStatus = (a: PrLine, b: PrLine) => partsOf(b).length >= partsOf(a).length

/** What a button does, which names it across fetches, since its id follows its place in the line. */
export const doesOf = (b: Button): string => JSON.stringify(b.does)

/**
 * A buttons line is the same while its buttons do the same things in the same places, with any new ones after them, so
 * none of them moves. A press that relabels its button, as "Resolving conflicts…", keeps its place, and a fetch that
 * adds Dismiss at the end fades in only Dismiss. A fetch that takes "Resolve conflicts" away, or adds it before "Open
 * PR", fades the line whole.
 */
const isSameButtons = (a: Button[], b: Button[]) =>
  a.length <= b.length && a.every((x, i) => b[i] !== undefined && doesOf(x) === doesOf(b[i]))

/** The buttons that came into a buttons line that stays, as they fade in, after `last`. */
function stepAdded(last: PrTail | null, buttons: UnderLine<Button[]> | null, now: number): UnderLine<string>[] {
  const was = last?.buttons ?? null
  const isKept = buttons !== null && was !== null && buttons.since === was.since && !buttons.isLeaving
  if (!isKept || buttons.next !== undefined || was.next !== undefined) return []
  const has = buttons.line.map(doesOf)
  const had = was.line.map(doesOf)
  const still = (last?.added ?? []).filter(u => has.includes(u.line) && now < u.since + ROW_STATE_MS.entering)
  const came = has.filter(does => !had.includes(does))

  return [...still, ...came.map(line => ({ line, since: now, isLeaving: false, isInput: false }))]
}

/** A PR block's status line as it comes and goes. */
export const stepPrStatus = (last: UnderLine<PrLine> | null, b: Block, now: number, isFirst: boolean) =>
  stepPrLine(last, lineOf(b), b, now, isFirst, false, isSameStatus)

/**
 * The lines under a PR block's status line as they come and go. An error or press result that comes in a draw that
 * follows the person's input shows faint at once, as a row's status under its buttons does, and one the host's answer
 * to their press brings (`isAnswer`) waits for the line it replaces to fade out.
 */
export function stepPrTail(
  last: PrTail | null,
  b: Block,
  now: number,
  isFirst: boolean,
  isInput: boolean,
  isAnswer = false,
): PrTail {
  const pr = b.kind === 'pr' ? b : null
  const buttons = pr && pr.buttons.length > 0 ? pr.buttons : null

  const line = stepPrLine(last?.buttons ?? null, buttons, b, now, isFirst, false, isSameButtons)

  return {
    error: stepPrLine(last?.error ?? null, pr?.error ?? null, b, now, isFirst, isInput, undefined, isAnswer),
    buttons: line,
    result: stepPrLine(last?.result ?? null, pr?.feedback ?? null, b, now, isFirst, isInput, isSameResult, isAnswer),
    added: isFirst ? [] : stepAdded(last, line, now),
  }
}

/** The key a line under a PR block's status line is measured and faded under. */
export const prTailId = (part: PrTailPart, id: string): string => `status ${part} ${id}`

export const PR_TAIL_PARTS: PrTailPart[] = ['error', 'buttons', 'result']

export const prTailMotion = (t: PrTail, now: number): PrTailMotion => ({
  error: underMotion(t.error, now),
  buttons: underMotion(t.buttons, now),
  result: underMotion(t.result, now),
  added: (t.added ?? []).flatMap(u => underMotion(u, now) ?? []),
})

export const prTailTimes = (t: PrTail | null): number[] =>
  t
    ? [
        ...underTimes(t.error),
        ...underTimes(t.buttons),
        ...underTimes(t.result),
        ...(t.added ?? []).flatMap(underTimes),
      ]
    : []

/**
 * The height a line's box moves to, as a PR block's or a stopped warning's, or undefined when it takes its content's height: in a draw that takes
 * heights at once, or before the line has measured in a block the last draw left out. A line that comes holds no space in its first draw, so its box and the PR's box spring open together
 * from the next draw.
 */
export function lineHeight(
  key: string,
  s: UnderMotion<unknown> | null,
  m: RowMotion | undefined,
  p: Paint,
  wasLeftOut = false,
): number | undefined {
  if (!m || p.isAtOnce(key)) return undefined

  return s === null || s.isNew ? 0 : (p.heights.get(key) ?? (wasLeftOut ? undefined : 0))
}

/**
 * The height a PR block's status line box moves to, as `lineHeight` says. In a narrow pane the PR's number leads the
 * line, so it never comes or goes.
 */
export const prStatusHeight = (b: PrBlock, m: RowMotion | undefined, p: Paint): number | undefined =>
  p.isNarrow ? undefined : lineHeight(underId(b.id), m?.status ?? null, m, p, p.wasLeftOut(b.id))

/** The height the box of a line under a PR block's status line moves to, as `lineHeight` says. */
export const prTailHeight = (b: PrBlock, part: PrTailPart, m: RowMotion | undefined, p: Paint): number | undefined =>
  lineHeight(prTailId(part, b.id), m?.prTail?.[part] ?? null, m, p, p.wasLeftOut(b.id))
