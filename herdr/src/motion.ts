import { stepRow, withLeaving } from '../../core/view/row-motion'
import type { RowTarget, RowTrack } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { Block } from './blocks'
import { MOVED_TO, NO_SIZES, copyIdOf, panelId, restId, titleId } from './heights'
import type { Sizes } from './heights'
import { NEXT_FRAME_MS, isShownAtOnce, leaveHoldUntil } from './block-glide'
import { closeFadeMs, panelShownOf, panelShowsWhole, bringsStatusUnder } from './panel-steps'
import { holdsShape, reshapedAs } from './reshape-hold'
import { movedOf } from './moved-blocks'
import {
  closeAfterTurnBack,
  isReopenUnmeasured,
  isTurnedBackOpen,
  leaveSwap,
  stepSwap,
  swapWaitsUntil,
} from './form-swap'
import { heldForm } from './held-form'
import { trackedTimes } from './tracked-times'
import type { PageWork } from './paint-page'
import { NO_TRACKS } from './tracks'
import { isSwapStartable, stepBlockSwap, swapDrawn, waitsForBoxRest } from './block-swap'
import type { BlockSwap } from './block-swap'
import { underMotion } from './under-line'
import { stepTrackedBlock } from './motion-step'
import { notedSizes, restingRow, stillResting } from './resting-rows'
import type { RestingRow } from './resting-rows'
import type { Tracked, Tracks } from './tracks'
import type { RowMotion } from './block-motion'

export type { RowMotion } from './block-motion'

const NO_IDS: ReadonlySet<string> = new Set()

/** How many rows one part of a page's step moves. */
const ROWS_PER_PART = 20

export type MovedRows = {
  blocks: Block[]
  tracks: Tracks
  motion: ReadonlyMap<string, RowMotion>
  nextAt: number | null
}

const targetOf = (b: Block): RowTarget =>
  b.kind !== 'row' ? 'closed' : b.settled ? 'settled' : isOpenRow(b) ? 'open' : 'closed'

/**
 * Steps every block through the shared row states. A block the publish dropped stays drawn while it leaves, after the
 * nearest block that was above it and is still drawn. A block that takes a leaving block's id is that block in another
 * form, so it does not leave and the new one does not enter. A block that changes place leaves its old place as a copy
 * under its own id, in the boxes it had there, which is drawn as it was and leaves, and enters at its new place, so
 * both glide on the height spring. While a block that leaves holds its space, nothing that moves in a draw that did not
 * follow the person's input grows: a block that enters waits to open, a row that would open keeps its last form, and a
 * row whose close starts with or after the leave keeps its height while its panel fades. So the closing and the opening
 * row start together, as the leaving block's space starts to close. A Status line whose place in the tree changes keeps
 * its last form during the hold, so its connectors move once the leaving lines fade. A closing row whose panel shows
 * keeps its height while the panel fades, and until then a block that enters waits to open and a row that opens keeps
 * its closed form, drawn selected, the person's own moves included. That row opens a draw before the hold ends, since
 * its first draw only measures its open form, so the two rows start together. A row whose close is turned back drops
 * its hold and opens at once, as does one the person's Undo brings back while it settles from its closed form. The
 * person's own moves do not wait for a leave. In a draw that follows their input (`isInput`), a block a read changed in
 * the same frame (`fetched`) still moves as a publish does. `isAnswer` says that input is the host's answer to their
 * press, whose status of another kind waits for the one the press brought to fade out. A row the selection opens waits
 * only for the panel of the row it closes to fade, and a field a press brings in shows at once. The opened row's panel
 * still fades in once its space is nearly open. When their input opens a row, a row whose close a publish began lets go
 * of its height, so both move together. A block that leaves in the draw a press's field enters, or comes back as it
 * leaves, is what the field replaces: it hides at once and shuts without holding anything. `isFirst` forgets the tracks
 * and draws every block at rest, as a newly shown tab does. `isPageForming` says the page still takes its heights at
 * once (`Heights.isForming`), so each row's space under its title takes its measured height rather than springing to
 * it, then and in the next draw. `sizes` gives the sizes the look measured, by key. `nextAt` is when a move ends, a box
 * opens or shuts, a box's glide comes to rest, or a step of a panel's fade starts or ends, so the look draws again
 * then. Each `yield` is where a page's step may pause, every few rows of a long list.
 */
export function* moveRows(
  blocks: Block[],
  last: Tracks,
  now: number,
  isFirst: boolean,
  isInput = false,
  sizes: Sizes = NO_SIZES,
  fetched: ReadonlySet<string> = NO_IDS,
  isPageForming = false,
  isAnswer = false,
): PageWork<MovedRows> {
  const noted = notedSizes(sizes)
  const heightOf = (key: string) => noted.sizes.get(key)
  const isInputTo = (id: string) => isInput && !fetched.has(id)
  const was = isFirst ? NO_TRACKS : last
  const wasDrawn = new Set(was.order)
  const moved = movedOf(blocks, was)
  const copies = new Map([...moved].map(id => [id, copyIdOf(id, now)]))
  const isDrawn = new Set(blocks.map(b => b.id))
  const stillAtRest = stillResting(blocks, was, moved, sizes, isPageForming, now)
  const stepping = blocks.filter(b => !stillAtRest.has(b.id))
  yield
  const isFieldBack = (id: string) => !wasDrawn.has(id) || was.rows.get(id)?.track.state === 'leaving'
  const isFieldPressed = !isFirst && isInput && stepping.some(b => b.kind === 'field' && isFieldBack(b.id))
  const startsLeave = was.order.some(id => {
    const isLeft = copies.has(id) || !isDrawn.has(id)
    const old = was.rows.get(id)

    return (
      isLeft &&
      old !== undefined &&
      old.track.state !== 'leaving' &&
      old.glide?.box !== 'shut' &&
      !isShownAtOnce(old.glide, now, heightOf(id))
    )
  })
  const holdsUntil = leaveHoldUntil(was.rows, isDrawn, startsLeave, isFieldPressed, now)
  const isHolding = holdsUntil > now
  const isPanelShown = (t: Tracked, id: string): boolean =>
    panelShowsWhole(t, heightOf(panelId(id)) ?? 0, (heightOf(titleId(id)) ?? 0) + (heightOf(restId(id)) ?? 0), now)
  const panelFadeWaitMs = (t: Tracked): number => (t.track.state === 'open' ? NEXT_FRAME_MS : 0)
  const panelHolds = new Map(
    stepping.flatMap(b => {
      const old = was.rows.get(b.id)
      const isClosing = b.kind === 'row' && !moved.has(b.id) && targetOf(b) === 'closed'
      if (!old || !isClosing || !isPanelShown(old, b.id)) return []

      return [[b.id, now + panelFadeWaitMs(old) + closeFadeMs(old, heightOf(panelId(b.id)) ?? 0, now)]]
    }),
  )
  const swaps = new Map<string, ReturnType<typeof stepSwap>>()
  for (const [i, b] of stepping.entries()) {
    if (i % ROWS_PER_PART === 0) yield
    const old = moved.has(b.id) ? undefined : was.rows.get(b.id)
    const closingFrom = old?.track.state === 'closing' && old.panelHeldUntil > now ? old.opened : null
    const shown = closingFrom ? 0 : old ? panelShownOf(old, heightOf(panelId(b.id)) ?? 0, now) : 1
    const isUnderAtRest = underMotion(old?.under ?? null, now)?.opacity === null
    const from = closingFrom ?? old?.block
    swaps.set(b.id, leaveSwap(stepSwap(old?.swap ?? null, from, b, now, shown, isUnderAtRest, isInputTo(b.id)), now))
  }
  const isReopening = stepping.some(
    b => targetOf(b) === 'open' && isReopenUnmeasured(swaps.get(b.id) ?? null, heightOf(restId(b.id)), now),
  )
  const closeHoldsUntil = Math.max(
    0,
    ...[...swaps.values()].map(swapWaitsUntil),
    ...stepping.map(b => {
      const old = was.rows.get(b.id)
      const isStillClosing = old !== undefined && targetOf(b) === 'closed'
      return panelHolds.get(b.id) ?? (isStillClosing ? old.panelHeldUntil : 0)
    }),
  )
  const opensAfterClose = closeHoldsUntil - NEXT_FRAME_MS
  const opensRow = stepping.some(b => {
    const old = was.rows.get(b.id)
    return old !== undefined && targetOf(b) === 'open' && targetOf(old.block) !== 'open'
  })
  const waiting = new Map<string, Block>()
  const reshapesTo = new Map<string, Block>()
  const blockSwaps = new Map<string, BlockSwap>()
  const rows = new Map<string, Tracked>()
  const motion = new Map<string, RowMotion>()
  const resting = new Map<string, RestingRow>()
  const isGliding = [...was.rows.values()].some(t => t.glide !== null && now < t.glide.endsAt)
  const carriesReshape = new Set<string>()
  const stepCtx = {
    now,
    isFirst,
    isInput,
    isPageForming,
    isAnswer,
    isFieldPressed,
    isHolding,
    isGliding,
    isReopening,
    holdsUntil,
    closeHoldsUntil,
    opensRow,
    was,
    sizes: noted.sizes,
    isInputTo,
    isPanelShown,
    panelHolds,
    swaps,
    blockSwaps,
    reshapesTo,
  }
  const add = (block: Block, track: RowTrack, last: Tracked | undefined, springId: string | null = null) => {
    const res = stepTrackedBlock(stepCtx, block, track, last, springId)
    if (res.carriesReshape) carriesReshape.add(block.id)
    rows.set(block.id, res.tracked)
    motion.set(block.id, res.rowMotion)
    return res
  }
  for (const [i, b] of blocks.entries()) {
    if (i % ROWS_PER_PART === 0) yield
    noted.start()
    const rest = stillAtRest.get(b.id)
    if (rest) {
      rows.set(b.id, rest.tracked)
      motion.set(b.id, rest.motion)
      resting.set(b.id, rest)
      continue
    }
    const isMoved = moved.has(b.id)
    const old = isMoved ? undefined : was.rows.get(b.id)
    const isBoxAtRest = old !== undefined && (old.glide === null || now >= old.glide.endsAt)
    const blockSwap = isFirst
      ? null
      : stepBlockSwap(
          old?.blockSwap ?? null,
          old?.block,
          b,
          now,
          isSwapStartable(old, now, isInputTo(b.id)),
          isInputTo(b.id),
          heightOf(b.id),
        )
    if (blockSwap) blockSwaps.set(b.id, blockSwap)
    const waitsForBox =
      !isFirst &&
      !isBoxAtRest &&
      waitsForBoxRest(blockSwap, old?.block, b, old?.glide?.isShown === true, isInputTo(b.id))
    const given = waitsForBox && old ? reshapedAs(old.block, b) : swapDrawn(blockSwap, b)
    const opens = old !== undefined && targetOf(b) === 'open' && targetOf(old.block) !== 'open'
    const waitsForLeave = opens && !isInputTo(b.id) && isHolding
    const isClosedSettleUndone =
      old?.track.state === 'settling' &&
      old.swap !== null &&
      !isOpenRow(old.swap.from) &&
      b.kind === 'row' &&
      !b.settled &&
      isInputTo(b.id)
    const isTurningBack =
      (old?.track.state === 'closing' && old.swap?.inAt !== null) ||
      isTurnedBackOpen(swaps.get(b.id) ?? null) ||
      isClosedSettleUndone
    const isPressShown = isInputTo(b.id) && bringsStatusUnder(old?.block, b)
    const waitsForClose = opens && old.block.kind === 'row' && opensAfterClose > now && !isTurningBack && !isPressShown
    const waitsToReshape = old !== undefined && holdsShape(old.block, b, isHolding)
    const drawn =
      waitsForLeave || waitsToReshape
        ? old.block
        : waitsForClose
          ? { ...old.block, isSelected: true, isCollapsed: true as const }
          : given
    if (waitsForLeave || waitsToReshape || waitsForClose || given !== b) waiting.set(b.id, drawn)
    if (waitsToReshape) reshapesTo.set(b.id, b)
    const stepped = stepRow(old?.track, targetOf(drawn), now, isMoved || (!isFirst && !wasDrawn.has(b.id)))
    const track = closeAfterTurnBack(stepped, old, now)
    if (!track) continue
    const { tracked, rowMotion } = add(
      drawn,
      track,
      old,
      isMoved ? `${b.id}${MOVED_TO}${now}` : (old?.springId ?? null),
    )
    const nowResting = drawn === b ? restingRow(old, tracked, rowMotion, noted.reads(), now) : null
    if (nowResting) resting.set(b.id, nowResting)
  }
  yield
  noted.start()
  const lastDrawn: Block[] = []
  const leaving = new Set<string>()
  for (const [i, id] of was.order.entries()) {
    if (i > 0 && i % ROWS_PER_PART === 0) yield
    const old = was.rows.get(id)
    const copyId = copies.get(id)
    if (!old) continue
    const block = copyId === undefined ? old.block : { ...old.block, id: copyId }
    lastDrawn.push(block)
    if (copyId === undefined && (isDrawn.has(id) || rows.has(id))) continue
    const isGliding = old.glide !== null && now < old.glide.endsAt
    const track = stepRow(old.track, 'gone', now) ?? (isGliding ? old.track : null)
    if (!track) continue
    add(block, track, old, old.springId ?? (copyId === undefined ? null : id))
    leaving.add(block.id)
  }
  yield
  const listed = blocks.map(b => waiting.get(b.id) ?? b)
  const shown = withLeaving(
    listed,
    lastDrawn,
    b => b.id,
    b => leaving.has(b.id),
  )
  const isStarting = [...motion.values()].some(m => m.isStart)
  if (isStarting)
    for (const id of carriesReshape) {
      const row = rows.get(id)
      const m = motion.get(id)
      if (row) rows.set(id, { ...row, reshapedFrom: null })
      if (m) motion.set(id, { ...m, reshapedFrom: null })
    }
  yield
  const isUnchanged = (id: string) => stillAtRest.has(id) && stillAtRest.get(id)?.tracked === rows.get(id)
  const drawn = isStarting ? shown.map(b => (isUnchanged(b.id) ? b : heldForm(b, was, motion))) : shown
  const steppingTimes = [...rows].flatMap(([id, t]) => (stillAtRest.has(id) ? [] : trackedTimes(t)))
  const ends = [...steppingTimes, holdsUntil, closeHoldsUntil, opensAfterClose].filter(at => at > now)

  return {
    blocks: drawn,
    tracks: { rows, order: shown.map(b => b.id), drawnAt: now, resting },
    motion,
    nextAt: ends.length ? Math.min(...ends) : null,
  }
}
