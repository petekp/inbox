import type { HeldFades } from './held-fades'
import { addedStatusId, statusLineId } from './heights'
import { isFailure, isStatusUnderActions } from '../../core/view/feedback'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { heldLineEndsAt, isPressUnderWay, stepHeldLine } from '../../core/view/held-line'
import type { HeldLine } from '../../core/view/held-line'
import type { Block, RowBlock, Tone } from './blocks'
import { agedText } from './press-line'
import type { Aged } from './press-line'
import { HOLD_MS, NEXT_FRAME_MS } from './block-glide'
import { aboveId, aboveLineId } from './heights'
import { LINE_COMES_MS, hasActions, stepBodies } from './body-lines'
import type { AddedLines, DrawnBody, DroppedLines } from './body-lines'
import type { Sizes } from './heights'
import type { RowState } from '../../core/view/row-motion'

/**
 * A row's status line that the panel draws on its own line between the row's title and its buttons. `aged` keeps a
 * status's age counting while the line is held. `kind` is what the status says, as `statusKindOf` reads it. `isAgain`
 * marks a line that came in place of a line of another kind, and `isSwapped` one that came in the space of a line that
 * faded out, so it starts hidden.
 */
type LineAbove = {
  text: string
  tone: Tone
  source: Status['source']
  ran?: Status['ran']
  kind: string | undefined
  aged?: Aged
  cameAt?: number
  isAgain?: true
  isSwapped?: true
}

type Status = NonNullable<RowBlock['feedback']>

/** What a status says, as a press under way or its outcome: an open or refresh that runs, and how it ended, differ. */
export const statusKindOf = (l: Status): string | undefined =>
  l.source?.is === 'local'
    ? `local ${l.source.result.state}`
    : l.source?.is === 'sending'
      ? `sending ${l.source.label}`
      : l.source?.is

/**
 * When a status came after the title of a row with no buttons, whether it came in place of one of another kind, and
 * whether it came in the space of a line that faded out.
 */
type Coming = { at: number; isAgain: boolean; isSwapped: boolean }

/**
 * What each row holds above its buttons, by row id: the line it last drew there, or the line after its title that lets
 * go, or null for a row that drew none there when its press went out, so its status stays under its buttons.
 * `lineless` names the rows that last drew their buttons with no line above them, and `bare` the rows that last drew no
 * buttons and no line after their title. `comes` gives when the status after the title of a row with no buttons came,
 * while its box opens, `afterTitle` the status each such row drew there, and `goes` the line after its title that
 * lets go. `bodies` gives each open row's body lines as last drawn, `added` the lines a row added while their box
 * opens, and `dropped` the lines it dropped while they fade out and their box shuts.
 */
export type LinesAbove = {
  held: ReadonlyMap<string, HeldLine<LineAbove> | null>
  lineless: ReadonlySet<string>
  bare: ReadonlySet<string>
  comes: ReadonlyMap<string, Coming>
  afterTitle: ReadonlyMap<string, LineAbove>
  goes: ReadonlyMap<string, HeldLine<LineAbove>>
  bodies: ReadonlyMap<string, DrawnBody>
  added: ReadonlyMap<string, AddedLines>
  dropped: ReadonlyMap<string, DroppedLines>
}

export const NO_LINES_ABOVE: LinesAbove = {
  held: new Map(),
  lineless: new Set(),
  bare: new Set(),
  comes: new Map(),
  afterTitle: new Map(),
  goes: new Map(),
  bodies: new Map(),
  added: new Map(),
  dropped: new Map(),
}

/** How long a line whose hold let go stays drawn: its fade, then its space closing. */
const HELD_LEAVE_MS = HOLD_MS + HEIGHT_SETTLE_MS

/** Undo takes the place of a settled row's buttons, so a settled row holds nothing from its open form. */
export const heldKey = (r: RowBlock): string => (r.settled ? `settled ${r.id}` : r.id)

/**
 * Whether a row's status goes under its buttons: where `isStatusUnderActions` places it, held there, or beside a
 * message above them that was not sent.
 */
export const isStatusUnder = (r: RowBlock): boolean => {
  if (r.feedback === null) return false
  const isBesideMessage = r.feedback.above !== undefined && hasActions(r)

  return r.isStatusHeldUnder === true || isBesideMessage || isStatusUnderActions(r.feedback.source, hasActions(r))
}

const lineOf = (f: Status, cameAt: number | undefined, isAgain: boolean, isSwapped = false): LineAbove => ({
  text: f.text,
  tone: f.tone,
  source: f.source,
  kind: statusKindOf(f),
  ...(f.ran ? { ran: f.ran } : {}),
  ...(f.aged ? { aged: f.aged } : {}),
  ...(cameAt === undefined ? {} : { cameAt }),
  ...(isAgain ? { isAgain: true as const } : {}),
  ...(isSwapped ? { isSwapped: true as const } : {}),
})

/** The block of a row whose status is still coming above its buttons, as `comingEl` draws it. */
const comingRow = (b: RowBlock, l: { cameAt: number; isAgain?: boolean; isSwapped?: boolean }): RowBlock => ({
  ...b,
  lineCameAt: l.cameAt,
  ...(l.isAgain ? { isLineAgain: true as const } : {}),
  ...(l.isSwapped ? { isLineSwapped: true as const } : {}),
})

/** Whether `f` is another line than `l`: another kind of status, in other words. */
const isOtherLine = (l: LineAbove, f: Status): boolean => l.kind !== statusKindOf(f) && l.text !== f.text

/** A line that lets go at `now`: it fades out while its space holds, then its space closes. */
const lettingGo = (line: LineAbove, now: number): HeldLine<LineAbove> => ({
  line,
  isFailure: false,
  isHidden: false,
  leftAt: now,
})

/** Whether a held line that let go still shows its words as it fades, so a status that comes waits for its space. */
const isFadingOut = (k: HeldLine<LineAbove> | null | undefined, now: number): k is HeldLine<LineAbove> =>
  k?.leftAt != null && !k.isHidden && now < k.leftAt + HOLD_MS

/** Whether a held line that let go is still drawn, as it fades or its space closes. */
const isLetGo = (k: HeldLine<LineAbove> | null | undefined, now: number): k is HeldLine<LineAbove> =>
  k?.leftAt != null && now < k.leftAt + HELD_LEAVE_MS

/**
 * Whether a status came above the buttons of a row that closes, as `holdLinesAbove` brings it (`lineCameAt`), in this
 * draw or an earlier one of the same close, `wasCome`. Once it has come, it keeps its own box until the close ends.
 */
export const isLineComeInClose = (state: RowState, wasCome: boolean, b: Block): boolean =>
  state === 'closing' && (wasCome || (b.kind === 'row' && b.lineCameAt !== undefined))

/** A row's held line as the panel draws it, its age counting. */
const heldLineOf = (d: { line: LineAbove; isHidden: boolean; leftAt: number | null }, now: number) => ({
  text: d.line.aged ? agedText(d.line.aged, now) : d.line.text,
  tone: d.line.tone,
  source: d.line.source,
  ...(d.line.ran ? { ran: d.line.ran } : {}),
  isHidden: d.isHidden,
  ...(d.leftAt === null ? {} : { leftAt: d.leftAt }),
})

const isComing = (l: LineAbove | undefined, now: number): l is LineAbove & { cameAt: number } =>
  l?.cameAt !== undefined && now < l.cameAt + LINE_COMES_MS

/**
 * The blocks with each row's held line, the lines to hold at the next draw, and when a held line next changes how it
 * draws. The panel draws a status that follows the title on its own line above the buttons, where the other looks put
 * it in the title's text. The line keeps its place while a press puts the row's status under the buttons, so they hold
 * their place, and lets go as `stepHeldLine` says. A line that lets go fades out while its space holds, then its space
 * closes.
 *
 * A row whose press went out with no line above keeps its status under its buttons, where the press under way read, as
 * with "✓ Explained". A row drawn without buttons during its press, such as one deselected, keeps what it holds for
 * when it shows them again, and the status it drew after its title meanwhile lets go as it shows them. A row that
 * settles or comes back from settled starts holding afresh.
 *
 * A status that comes above the buttons of a row that last drew them with no line above opens a box for itself, so the
 * buttons glide down (`lineCameAt`). So does a status that comes after the title of a row that last drew no buttons and
 * no line there, such as a folded row whose press is not applied, so the row's box grows with it. A row that shows its
 * buttons again, such as one selected, draws its line at rest, as does a draw that takes heights at once, `isAtOnce`.
 *
 * A status that turns into one of another kind, above the buttons or after the title, lets go of its line, which fades
 * out while its space holds. The new status waits, then comes in that space, hidden for a draw while its height is
 * measured, its box moving from the old line's height (`isLineAgain`, `isLineSwapped`). A status after the title
 * that goes, or that a row which shows its buttons puts under them, lets go the same way, then its space closes. In a
 * draw that follows the person's input, `isInput`, a status of another kind comes again from that draw instead, so a
 * press shows at once.
 */
export function holdLinesAbove(
  blocks: Block[],
  last: LinesAbove,
  now: number,
  isAtOnce = false,
  isInput = false,
  fades?: HeldFades,
): { blocks: Block[]; held: LinesAbove; nextAt: number | null } {
  const next = new Map<string, HeldLine<LineAbove> | null>()
  const lineless = new Set<string>()
  const bare = new Set<string>()
  const comes = new Map<string, Coming>()
  const afterTitle = new Map<string, LineAbove>()
  const goes = new Map<string, HeldLine<LineAbove>>()
  const isEased = !isAtOnce && !isInput
  const waiting = (b: RowBlock, k: HeldLine<LineAbove>): Block => ({
    ...b,
    heldLine: heldLineOf(k, now),
    isLineWaiting: true,
  })
  const bareRow = (b: RowBlock, key: string): Block => {
    const own = b.feedback !== null && !isStatusUnder(b) ? b.feedback : null
    const was = last.afterTitle.get(key)
    const n = b.settled ? 1 : 0
    const previousOpacity =
      fades?.shownOf(statusLineId(b.id, n), now) ?? fades?.shownOf(addedStatusId(b.id, n), now) ?? 1
    const isGone = isEased && was !== undefined && (own === null || (isOtherLine(was, own) && previousOpacity > 0))
    const going = isGone ? lettingGo(was, now) : last.goes.get(key)
    const letGo = isLetGo(going, now) ? going : undefined
    if (letGo && (own === null || isFadingOut(letGo, now))) {
      goes.set(key, letGo)
      return own === null ? { ...b, heldLine: heldLineOf(letGo, now) } : waiting(b, letGo)
    }
    if (own === null) return (bare.add(key), b)
    const prior = last.comes.get(key)
    const isNewKind = !isAtOnce && was !== undefined && isOtherLine(was, own)
    const come: Coming | undefined = letGo
      ? { at: now, isAgain: true, isSwapped: true }
      : isNewKind
        ? { at: now, isAgain: true, isSwapped: false }
        : prior !== undefined && now < prior.at + LINE_COMES_MS
          ? prior
          : !isAtOnce && last.bare.has(key)
            ? { at: now, isAgain: false, isSwapped: false }
            : undefined
    afterTitle.set(key, lineOf(own, come?.at, come?.isAgain === true))
    if (come === undefined) return b
    comes.set(key, come)
    return comingRow(b, { cameAt: come.at, isAgain: come.isAgain, isSwapped: come.isSwapped })
  }
  const shown = blocks.map((drawn): Block => {
    if (drawn.kind !== 'row') return drawn
    const above = drawn.feedback?.above
    const b = above && !hasActions(drawn) ? { ...drawn, feedback: { ...above, source: above.source ?? null } } : drawn
    const key = heldKey(b)
    const f = b.feedback
    const source = f?.source ?? null
    const isUnderWay = isPressUnderWay(source)
    if (!hasActions(b)) {
      const held = last.held.get(key)
      if (held !== undefined && isUnderWay) next.set(key, held)
      return bareRow(b, key)
    }
    const isUnder = isStatusUnder(b)
    const ownStatus = above ? { ...above, source: above.source ?? null } : f !== null && !isUnder ? f : null
    const wasAfter = last.afterTitle.get(key)
    const goingAfter = last.goes.get(key)
    const lastHeld = last.held.get(key)
    const held = above && lastHeld === null ? undefined : lastHeld
    const kept =
      held !== undefined
        ? held
        : !isAtOnce && wasAfter !== undefined && ownStatus === null
          ? lettingGo(wasAfter, now)
          : isLetGo(goingAfter, now)
            ? goingAfter
            : undefined
    const isStarting = kept === undefined && !above && f !== null && isUnder && (isUnderWay || source?.is === 'queued')
    if (kept === null || isStarting) {
      next.set(key, null)
      lineless.add(key)
      const isAfterTitleGone = kept === null && !isAtOnce && wasAfter !== undefined
      const going = isAfterTitleGone ? lettingGo(wasAfter, now) : goingAfter
      const row: RowBlock = kept === null && f !== null && !isUnder ? { ...b, isStatusHeldUnder: true } : b
      if (kept !== null || !isLetGo(going, now)) return row
      goes.set(key, going)
      return { ...row, heldLine: heldLineOf(going, now) }
    }
    const isOtherKind = ownStatus !== null && kept?.leftAt === null && isOtherLine(kept.line, ownStatus)
    const letGo = isEased && isOtherKind && !kept.isHidden ? lettingGo(kept.line, now) : kept
    if (ownStatus !== null && isEased && isFadingOut(letGo, now)) {
      next.set(key, letGo)
      return waiting(b, letGo)
    }
    const isAfterLeave = ownStatus !== null && isEased && isLetGo(kept, now)
    const isNewLine = kept === undefined && !isAtOnce && (last.lineless.has(key) || last.bare.has(key))
    const isDrawn = kept?.leftAt === null
    const isNewKind = !isAtOnce && isDrawn && isOtherKind
    const isComeAgain = isNewKind || isAfterLeave
    const isKeptComing = isDrawn && !isNewLine && !isComeAgain
    const cameAt = isNewLine || isComeAgain ? now : isDrawn ? kept.line.cameAt : undefined
    const isAgain = isComeAgain || (isKeptComing && kept.line.isAgain === true)
    const isSwapped = isAfterLeave || (isKeptComing && kept.line.isSwapped === true)
    const own = ownStatus !== null ? lineOf(ownStatus, cameAt, isAgain, isSwapped) : null
    const isOwnFailure = above !== undefined || (f !== null && isFailure(f.source))
    const step = stepHeldLine(
      kept,
      { own, isOwnFailure, isUnder: f !== null && isUnder, isPressUnderWay: isUnderWay },
      now,
      HELD_LEAVE_MS,
    )
    if (step.kept) next.set(key, step.kept)
    const d = step.drawn ?? (above && own ? { line: own, isHidden: false, leftAt: null } : null)
    if (!d && !own) lineless.add(key)
    if (!d) return own && isComing(own, now) ? comingRow(b, own) : b
    const withHeld = { ...b, heldLine: heldLineOf(d, now) }
    const line = d.line
    const isHeldOnly = d.leftAt !== null || d.isHidden

    return !isHeldOnly && isComing(line, now) ? comingRow(withHeld, line) : withHeld
  })
  const withAdded = stepBodies(shown, last, now, isAtOnce, isStatusUnder)
  const ends = [...next.values()].flatMap(k =>
    isComing(k?.line, now)
      ? [k.line.cameAt + NEXT_FRAME_MS, k.line.cameAt + LINE_COMES_MS].filter(at => at > now)
      : leaveEnds(k, now),
  )

  for (const { at } of comes.values()) ends.push(...[at + NEXT_FRAME_MS, at + LINE_COMES_MS].filter(t => t > now))
  for (const k of goes.values()) ends.push(...leaveEnds(k, now))
  ends.push(...withAdded.ends)
  const { bodies, added, dropped } = withAdded
  const held = { held: next, lineless, bare, comes, afterTitle, goes, bodies, added, dropped }

  return { blocks: withAdded.blocks, held, nextAt: ends.length === 0 ? null : Math.min(...ends) }
}

/** When a held line that let go next changes how it draws: as its fade starts, as its space starts to close, and as it ends. */
function leaveEnds(k: HeldLine<LineAbove> | null | undefined, now: number): number[] {
  const end = heldLineEndsAt(k, HELD_LEAVE_MS)
  return end === null || k?.leftAt == null
    ? []
    : [k.leftAt + NEXT_FRAME_MS, k.leftAt + HOLD_MS, end].filter(at => at > now)
}

/** Whether a row's held line that let go has faded, so its box shuts. */
const isHeldLineShutting = (r: RowBlock, now: number): boolean =>
  r.heldLine?.leftAt !== undefined && now >= r.heldLine.leftAt + HOLD_MS

/**
 * How far a row's measured rest is over the height it moves to while its held line's box shuts: the box's height as
 * last measured. The row's box then springs with the line's box, as one move.
 */
export const heldLineDrop = (r: RowBlock, now: number, heights: Sizes): number =>
  isHeldLineShutting(r, now) ? (heights.get(aboveId(r.id)) ?? 0) : 0

/**
 * How far a row's measured rest is under the height it moves to while the box of a status that came above its buttons
 * opens: the line's height less its box's, from the draw after it came. The row's box then springs with the line's box.
 * A line that came in place of a taller one shuts its box toward its own height, so the rise is then below none.
 */
export function lineRise(r: RowBlock, now: number, heights: Sizes): number {
  if (r.lineCameAt === undefined || now === r.lineCameAt) return 0
  const rise = (heights.get(aboveLineId(r.id)) ?? 0) - (heights.get(aboveId(r.id)) ?? 0)

  return r.isLineAgain ? rise : Math.max(0, rise)
}
