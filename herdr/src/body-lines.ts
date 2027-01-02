import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { isOpenRow } from './blocks'
import type { Block, BodyLine, Button, RowBlock } from './blocks'
import { HOLD_MS, NEXT_FRAME_MS } from './block-glide'
import { addedId, addedLinesId, droppedId, droppedLinesId } from './heights'
import type { Sizes } from './heights'

/**
 * A run of body lines a row added, by `bodyKey`, and when. `later` says the run grew at its end while its box opened,
 * as when Explain follows "Something else" at once: how many lines it had before, and when it grew. `cameAtRowEnd` says
 * the body ended the row in the draw before, with no status or text field under it.
 */
export type AddedLines = {
  keys: string[]
  at: number
  cameAt: number
  cameAtRowEnd: boolean
  later?: { from: number; cameAt: number }
}

const comesUntil = (a: AddedLines): number => (a.later?.cameAt ?? a.cameAt) + LINE_COMES_MS

/**
 * A run of body lines a row dropped, where they were in its body, the buttons they draw, the keys of the lines it kept,
 * and when. `wasOpening` says the box they opened as they were added had not rested yet, so they leave in that box.
 */
export type DroppedLines = {
  lines: BodyLine[]
  buttons: Button[]
  at: number
  keys: string[]
  leftAt: number
  wasOpening: boolean
}

/** The names of the box a run of dropped lines leaves in, and of the lines in it. */
export const droppedBox = (d: DroppedLines, id: string): { box: string; lines: string } =>
  d.wasOpening ? { box: addedId(id), lines: addedLinesId(id) } : { box: droppedId(id), lines: droppedLinesId(id) }

/** An open row's body as a draw leaves it for the next one to compare with. `endsRow` says the row has no status or text field under it. */
export type DrawnBody = Pick<RowBlock, 'body' | 'buttons'> & { hasField: boolean; endsRow: boolean }

/** How long a status that comes above a row's buttons takes to come: its box opening, then the line fading in. */
export const LINE_COMES_MS = NEXT_FRAME_MS + HEIGHT_SETTLE_MS

/** How long lines a row dropped stay drawn: their fade, then their box shutting. */
const DROPPED_MS = HOLD_MS + HEIGHT_SETTLE_MS

/** Whether a row draws actions: buttons, or a field. */
export const hasActions = (r: RowBlock): boolean => r.buttons.length > 0 || r.field !== null

/** A body line as an open row's draws compare it: its part, and the option it draws or its words. */
export const bodyKey = (l: BodyLine): string => `${l.part} ${l.optionIds?.join(' ') ?? l.text}`

/**
 * Where the lines a row added start in `keys`: the place they were added at, or -1 once the lines there changed. An
 * earlier line with the same key is not the added one.
 */
export function addedAt(keys: string[], added: AddedLines): number {
  const isThere = added.keys.length > 0 && added.keys.every((k, i) => keys[added.at + i] === k)

  return isThere ? added.at : -1
}

/**
 * The lines an open row added to its body at `now`, after `was`, given the keys of the body lines it drew last, `last`,
 * and now, `keys`: one run of new lines between the lines it kept, as the lines "Something else" adds or the context
 * a question asked again adds, while their box opens. A draw that takes heights at once draws them at rest.
 */
function stepAdded(
  was: AddedLines | undefined,
  lastBody: DrawnBody | undefined,
  keys: string[],
  now: number,
  isAtOnce: boolean,
): AddedLines | null {
  if (isAtOnce) return null
  const last = lastBody?.body.map(bodyKey)
  const isOpening = was !== undefined && now < comesUntil(was) && addedAt(keys, was) >= 0
  const isLonger = last !== undefined && keys.length > last.length
  if (isOpening && !isLonger) return was
  if (!isLonger) return null
  let head = 0
  while (head < last.length && keys[head] === last[head]) head++
  let tail = 0
  while (tail < last.length - head && keys[keys.length - 1 - tail] === last[last.length - 1 - tail]) tail++

  if (head + tail < last.length) return isOpening ? was : null
  const run = {
    keys: keys.slice(head, keys.length - tail),
    at: head,
    cameAt: now,
    cameAtRowEnd: lastBody?.endsRow === true,
  }
  if (!isOpening) return run
  const isAtEnd = head === was.at + was.keys.length

  return isAtEnd
    ? { ...was, keys: [...was.keys, ...run.keys], later: { from: was.later?.from ?? was.keys.length, cameAt: now } }
    : was
}

/**
 * The lines an open row dropped from its body at `now`, after `was`, given the body lines it drew last, `last`, and
 * the keys of its lines now, `keys`: one run of lines between the lines it kept, as the line a question holds up that
 * goes when the agent closes it while its Reply field is open, or the lines "Show less" folds. A draw that takes heights
 * at once draws none. `opening` is the run the row added last, while its box opens.
 */
function stepDropped(
  was: DroppedLines | undefined,
  opening: AddedLines | undefined,
  last: DrawnBody | undefined,
  keys: string[],
  now: number,
  isAtOnce: boolean,
): DroppedLines | null {
  if (isAtOnce) return null
  if (was && now < was.leftAt + DROPPED_MS && was.keys.join('\n') === keys.join('\n')) return was
  if (last === undefined || keys.length >= last.body.length) return null
  const lastKeys = last.body.map(bodyKey)
  let head = 0
  while (head < keys.length && keys[head] === lastKeys[head]) head++
  let tail = 0
  while (tail < keys.length - head && keys[keys.length - 1 - tail] === lastKeys[lastKeys.length - 1 - tail]) tail++

  if (head + tail < keys.length) return null
  const lines = last.body.slice(head, last.body.length - tail)

  const wasOpening =
    opening !== undefined && now < comesUntil(opening) && lines.map(bodyKey).join('\n') === opening.keys.join('\n')

  return { lines, buttons: last.buttons, at: head, keys, leftAt: now, wasOpening }
}

/**
 * The blocks with the lines each open row added or dropped, as `stepAdded` and `stepDropped` give them, and each open
 * row's body lines to compare the next draw with. Added lines open a box of their own, so the buttons under them glide
 * down as the row's box grows. Dropped lines fade out while their box holds, then the box shuts, so the lines under
 * them glide up. Lines that come or go with the text field, which takes the place of a line of buttons, do so at once.
 */
export function stepBodies(
  blocks: Block[],
  last: Bodies,
  now: number,
  isAtOnce: boolean,
  isStatusUnder: (r: RowBlock) => boolean,
) {
  const bodies = new Map<string, DrawnBody>()
  const added = new Map<string, AddedLines>()
  const dropped = new Map<string, DroppedLines>()
  const shown = blocks.map((b): Block => {
    if (b.kind !== 'row' || !isOpenRow(b) || !hasActions(b)) return b
    const keys = b.body.map(bodyKey)
    const lastBody = last.bodies.get(b.id)
    const hasField = b.field !== null
    bodies.set(b.id, { body: b.body, buttons: b.buttons, hasField, endsRow: !hasField && !isStatusUnder(b) })
    const comesAtOnce = isAtOnce || (lastBody !== undefined && lastBody.hasField !== hasField)
    const d = stepDropped(last.dropped.get(b.id), last.added.get(b.id), lastBody, keys, now, comesAtOnce)
    if (d) return (dropped.set(b.id, d), { ...b, droppedLines: d })
    const a = stepAdded(last.added.get(b.id), lastBody, keys, now, comesAtOnce)
    if (a) added.set(b.id, a)
    return a ? { ...b, addedLines: a } : b
  })
  const ends = [
    ...[...added.values()].flatMap(a => [(a.later ?? a).cameAt + NEXT_FRAME_MS, comesUntil(a)]),
    ...[...dropped.values()].flatMap(d => [d.leftAt + NEXT_FRAME_MS, d.leftAt + HOLD_MS, d.leftAt + DROPPED_MS]),
  ]

  return { blocks: shown, bodies, added, dropped, ends: ends.filter(at => at > now) }
}

/** As `lineRise`, for the box of the lines an open row added. */
export const addedRise = (r: RowBlock, now: number, heights: Sizes): number =>
  r.addedLines === undefined || now === r.addedLines.cameAt
    ? 0
    : Math.max(0, (heights.get(addedLinesId(r.id)) ?? 0) - (heights.get(addedId(r.id)) ?? 0))

/** How far a row's measured rest is over the height it moves to while the box of the lines it dropped shuts. */
export const droppedDrop = (r: RowBlock, now: number, heights: Sizes): number =>
  r.droppedLines !== undefined && now >= r.droppedLines.leftAt + HOLD_MS
    ? (heights.get(droppedBox(r.droppedLines, r.id).box) ?? 0)
    : 0

/** The body lines an open row draws: its own, with the lines it dropped where they were, while they leave. */
export function withDropped(r: RowBlock, lines: BodyLine[]): BodyLine[] {
  const d = r.droppedLines
  const isThere = d !== undefined && lines.map(bodyKey).join('\n') === d.keys.join('\n')
  if (!isThere) return lines

  return [...lines.slice(0, d.at), ...d.lines, ...lines.slice(d.at)]
}

/** What `stepBodies` steps from: each open row's body lines as last drawn, and the lines it added or dropped. */
type Bodies = {
  bodies: ReadonlyMap<string, DrawnBody>
  added: ReadonlyMap<string, AddedLines>
  dropped: ReadonlyMap<string, DroppedLines>
}
