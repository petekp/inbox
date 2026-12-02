import {
  LEAVE_FADE_MS,
  ROW_STATE_MS,
  drawsPanel,
  enterDelayMs,
  isMoving,
  placeAfter,
  stepRow,
} from '../../core/view/row-motion'
import type { RowState, RowTarget, RowTrack } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { Block } from './blocks'
import { MOVED_TO, NO_SIZES, copyIdOf, panelId, restId, titleId } from './heights'
import type { Sizes } from './heights'
import { titleRestOf } from './title-cut'
import { HOLD_MS, NEXT_FRAME_MS, glideOf, isShownAtOnce, stopFade } from './block-glide'
import { aimSpace } from './panel-space'
import {
  bringsStatusUnder,
  closingFormOf,
  isPanelFaint,
  panelOf,
  panelFadeFromOf,
  panelPressOf,
  panelShowsWhole,
} from './panel-steps'
import { panelShownOf, stepPanel } from './panel-steps'
import { holdsShape, isReshaped } from './reshape-hold'
import { stepTitle, titleMotion, titleTimes } from './title-motion'
import { pushUnder, stepUnder, underFadesAt, underId, underMotion, underPushMs, underTimes } from './under-line'
import { movedOf } from './moved-blocks'
import { prTailMotion, prTailTimes, stepPrStatus, stepPrTail } from './pr-status'
import { isTurnedBackOpen, stepSwap, swapHoldsUntil, swapMotion, swapTimes, swapWaitsUntil } from './form-swap'
import { closeAfterTurnBack, pressSwap, swapPanelSteps, takeSwap, waitSwap } from './form-swap'
import { heldForm } from './held-form'
import { stepWarning } from './warning-line'
import { fieldOpening, fieldTimes, stepFieldWait } from './field-wait'
import { NO_TRACKS } from './tracks'
import { isLineComeInClose } from './held-line'
import {
  blockSwapMotion,
  blockSwapTimes,
  isSwapStartable,
  stepBlockSwap,
  swapDrawn,
  waitsForBoxRest,
} from './block-swap'
import type { BlockSwap } from './block-swap'
import { countLeftTimes, stepCountLeft } from './count-left'
import { countLeavingLines } from './fold-count'
import type { Tracked, Tracks } from './tracks'
import type { RowMotion } from './block-motion'

export type { RowMotion } from './block-motion'

const NO_IDS: ReadonlySet<string> = new Set()

const targetOf = (b: Block): RowTarget =>
  b.kind !== 'row' ? 'closed' : b.settled ? 'settled' : isOpenRow(b) ? 'open' : 'closed'

const isFolding = (state: RowState | undefined): boolean => state === 'opening' || state === 'closing'

/**
 * Steps every block through the shared row states. A block the publish dropped stays drawn while it leaves, after the
 * nearest block that was above it and is still drawn. A block that takes a leaving block's id is that block in another
 * form, so it does not leave and the new one does not enter. A block that changes place leaves its old place as a copy
 * under its own id, in the boxes it had there, which is drawn as it was and leaves, and enters at its new place, so
 * both glide on the height spring. While a block that leaves holds its space, nothing that moves in a draw that did not
 * follow the person's input grows: a block that enters waits to open, a row that would open keeps its last form, and a row whose close
 * starts with or after the leave keeps its height while its panel fades. So the closing and the opening row start
 * together, as the leaving block's space starts to close. A Status line whose place in the tree changes keeps its last
 * form during the hold, so its connectors move once the leaving lines fade. A closing row whose panel shows keeps its
 * height while the panel fades, and until then a block that enters waits to open and a row that opens keeps its closed
 * form, drawn selected, the person's own moves included. That row opens a draw before the hold ends, since its first
 * draw only measures its open form, so the two rows start together. A row whose close is turned back drops its hold and
 * opens at once, as does one the person's Undo brings back while it settles from its closed form. The person's own moves do not wait for a leave. In a draw that follows their input (`isInput`), a
 * block a read changed in the same frame (`fetched`) still moves as a publish does. A row the selection opens waits
 * only for the panel of the row it closes to fade, and a field a press brings in shows at once. The opened row's panel
 * still fades in once its space is nearly open. When their input opens a row, a row whose close a publish began lets go
 * of its height, so both move together. A block that leaves in the draw a press's field enters, or comes back as it
 * leaves, is what the field replaces: it hides at once and shuts without holding anything. `isFirst` forgets the tracks
 * and draws every block at rest, as a newly shown tab does. `isPageForming` says the page still takes its heights at once
 * (`Heights.isForming`), so each row's space under its title takes its measured height rather than springing to it,
 * then and in the next draw. `sizes` gives the sizes the look measured, by key. `nextAt`
 * is when a move ends, a box opens or shuts, a box's glide comes to rest, or a step of a panel's fade starts or ends, so
 * the look draws again then.
 */
export function moveRows(
  blocks: Block[],
  last: Tracks,
  now: number,
  isFirst: boolean,
  isInput = false,
  sizes: Sizes = NO_SIZES,
  fetched: ReadonlySet<string> = NO_IDS,
  isPageForming = false,
): { blocks: Block[]; tracks: Tracks; motion: ReadonlyMap<string, RowMotion>; nextAt: number | null } {
  const heightOf = (key: string) => sizes.get(key)
  const isInputTo = (id: string) => isInput && !fetched.has(id)
  const was = isFirst ? NO_TRACKS : last
  const wasDrawn = new Set(was.order)
  const moved = movedOf(blocks, was)
  const copies = new Map([...moved].map(id => [id, copyIdOf(id, now)]))
  const isDrawn = new Set(blocks.map(b => b.id))
  const isFieldBack = (id: string) => !wasDrawn.has(id) || was.rows.get(id)?.track.state === 'leaving'
  const isFieldPressed = !isFirst && isInput && blocks.some(b => b.kind === 'field' && isFieldBack(b.id))
  const startsLeave = was.order.some(id => {
    const old = was.rows.get(id)
    const holdsSpace =
      old !== undefined &&
      old.track.state !== 'leaving' &&
      old.glide?.box !== 'shut' &&
      !isShownAtOnce(old.glide, now, heightOf(id))
    return holdsSpace && (copies.has(id) || !isDrawn.has(id))
  })
  const holdsUntil = startsLeave && !isFieldPressed ? now + HOLD_MS : was.holdsUntil
  const isHolding = holdsUntil > now
  const isPanelShown = (t: Tracked, id: string): boolean =>
    panelShowsWhole(t, heightOf(panelId(id)) ?? 0, (heightOf(titleId(id)) ?? 0) + (heightOf(restId(id)) ?? 0), now)
  const panelFadeWaitMs = (t: Tracked): number => (t.track.state === 'open' ? NEXT_FRAME_MS : 0)
  const panelHolds = new Map(
    blocks.flatMap(b => {
      const old = was.rows.get(b.id)
      const isClosing = b.kind === 'row' && !moved.has(b.id) && targetOf(b) === 'closed'
      return old && isClosing && isPanelShown(old, b.id) ? [[b.id, now + panelFadeWaitMs(old) + LEAVE_FADE_MS]] : []
    }),
  )
  const swaps = new Map(
    blocks.map(b => {
      const old = moved.has(b.id) ? undefined : was.rows.get(b.id)
      const shown = old ? panelShownOf(old, heightOf(panelId(b.id)) ?? 0, now) : 1
      const isUnderAtRest = underMotion(old?.under ?? null, now)?.opacity === null
      return [b.id, stepSwap(old?.swap ?? null, old?.block, b, now, shown, isUnderAtRest, isInputTo(b.id))] as const
    }),
  )
  const closeHoldsUntil = Math.max(
    0,
    ...[...swaps.values()].map(swapWaitsUntil),
    ...blocks.map(b => {
      const old = was.rows.get(b.id)
      const isStillClosing = old !== undefined && targetOf(b) === 'closed'
      return panelHolds.get(b.id) ?? (isStillClosing ? old.panelHeldUntil : 0)
    }),
  )
  const opensAfterClose = closeHoldsUntil - NEXT_FRAME_MS
  const opensRow = blocks.some(b => {
    const old = was.rows.get(b.id)
    return old !== undefined && targetOf(b) === 'open' && targetOf(old.block) !== 'open'
  })
  const waiting = new Map<string, Block>()
  const reshapesTo = new Map<string, Block>()
  const blockSwaps = new Map<string, BlockSwap>()
  const rows = new Map<string, Tracked>()
  const motion = new Map<string, RowMotion>()
  const isGliding = [...was.rows.values()].some(t => t.glide !== null && now < t.glide.endsAt)
  const carriesReshape = new Set<string>()
  const add = (block: Block, track: RowTrack, last: Tracked | undefined, springId: string | null = null) => {
    const isAtRest = last !== undefined && !isMoving(track.state)
    const reshapedFrom = !isAtRest
      ? null
      : isReshaped(last.block, block)
        ? last.block
        : isGliding
          ? last.reshapedFrom
          : null
    if (reshapedFrom !== null && reshapedFrom === last?.reshapedFrom) carriesReshape.add(block.id)
    const isOpen = block.kind === 'row' && isOpenRow(block)
    const opened = isOpen ? block : drawsPanel(track) && isMoving(track.state) ? (last?.opened ?? null) : null
    const isStart = track.since === now && isMoving(track.state)
    const isPressed = block.kind === 'field' && isInput
    const closing = closingFormOf(track.state, block, opened)
    const isLineCome = isLineComeInClose(track.state, last?.isLineCome === true, block)
    const isCloseStart = isStart && track.state === 'closing'
    const panelHeldUntil =
      closing === null ? 0 : isCloseStart ? (panelHolds.get(block.id) ?? now) : (last?.panelHeldUntil ?? 0)
    const isFormLeft = track.state === 'closing' || track.state === 'settling'
    const leftUntil = track.state === 'closing' ? panelHeldUntil : (swaps.get(block.id)?.showsAt ?? now)
    const isFadingIn = last?.glide != null && last.glide.shutAt === null && now < last.glide.endsAt
    const fadeStop =
      isStart && isFormLeft && isFadingIn ? leftUntil : isFormLeft ? (last?.glide?.fadeStopsUntil ?? null) : null
    const glideNow = glideOf(
      track,
      isStart,
      last?.glide ?? null,
      now,
      Math.max(holdsUntil, closeHoldsUntil),
      isPressed,
      isFieldPressed,
      heightOf(block.id),
    )
    const glide = stopFade(glideNow, fadeStop, now)
    const isReleased = isInputTo(block.id) && opensRow && track.state === 'closing'
    const isInputMove = isStart ? isInputTo(block.id) : (last?.isInputMove ?? false) || isReleased
    const status = stepPrStatus(last?.status ?? null, block, now, isFirst, heightOf)
    const prTail =
      block.kind === 'pr' ? stepPrTail(last?.prTail ?? null, block, now, isFirst, isInputTo(block.id), heightOf) : null
    const warning = stepWarning(last?.warning ?? null, last?.block, block, now, isFirst, isInputTo(block.id))
    const panelHeight = heightOf(panelId(block.id))
    const wasClosing = last?.track.state === 'closing' && last.opened !== null && track.state === 'closed'
    const isHeldForLeave = isHolding && track.state === 'closing' && track.since >= holdsUntil - HOLD_MS && !isInputMove
    const rest = heightOf(restId(block.id))
    const swap = takeSwap(
      swaps.has(block.id) ? (swaps.get(block.id) ?? null) : stepSwap(last?.swap ?? null, last?.block, block, now),
      block,
      now,
      rest,
    )
    const closeHeldUntil = closing === null ? 0 : Math.max(isHeldForLeave ? holdsUntil : 0, panelHeldUntil)
    const heldUntil = Math.max(closeHeldUntil, swapHoldsUntil(swap, now))
    const isHeld = heldUntil > now
    const isLeftOut = closing !== null && !isHeld && (!isStart || isFolding(last?.track.state))
    const holdsPanel = drawsPanel(track) && !isLeftOut
    const isPanelLeftOut = isLeftOut || (wasClosing && block.kind === 'row')
    const leftOut = isPanelLeftOut ? (panelHeight ?? 0) : 0
    const restSpace = aimSpace(isPageForming ? null : (last?.restSpace ?? null), (rest ?? 0) - leftOut, now)
    const panelFadeFrom = panelFadeFromOf(track, last, restSpace, panelHeight ?? 0, was.drawnAt)
    const under = pushUnder(
      stepUnder(last?.under ?? null, block, now, isInputTo(block.id), heightOf(underId(block.id)), last?.block),
      underPushMs(last, block, restSpace),
      now,
    )
    const isShown = last !== undefined && isPanelShown(last, block.id)
    const press = panelPressOf(track, last, closing, block, under, now, isInputTo(block.id), isShown)
    const underAt = underFadesAt(under, heightOf(underId(block.id)))
    const { steps: stepped, isPressed: isPanelPressed } = stepPanel(
      track,
      last,
      now,
      panelHeight,
      press,
      panelHeldUntil,
      underAt,
      isShown,
    )
    const isPressedFaint = isPanelPressed && isPanelFaint({ track, panelSteps: stepped }, now)
    const isPushedByField = block.kind === 'row' && block.field !== null
    const isUnderWithPanel =
      isPressedFaint && (!isPushedByField || underAt === null || (stepped?.at(-1)?.at ?? now) >= underAt)
    const underNow = underMotion(under, now)
    const waited = pressSwap(waitSwap(swap, restSpace, rest, now), isPressedFaint, now)
    const swapPanel = isPanelPressed ? null : swapPanelSteps(track, waited, now)
    const panelSteps = swapPanel?.steps ?? stepped
    const panelStep = panelSteps?.findLast(step => step.at <= now) ?? null
    const fieldWait = stepFieldWait(last, block, restSpace, now)
    const panelSpace = aimSpace(
      last?.panelSpace ?? null,
      holdsPanel ? (panelHeight ?? last?.panelSpace?.to ?? 0) : 0,
      now,
    )
    const title =
      block.kind === 'row' && last
        ? stepTitle(
            last.title,
            titleRestOf(last.block, last.swap, sizes),
            titleRestOf(block, swap, sizes),
            now,
            heightOf(titleId(block.id)),
            Math.max(0, heldUntil - now),
          )
        : null
    const countLeft = stepCountLeft(last?.countLeft ?? null, last?.block, block, now)
    rows.set(block.id, {
      track,
      block,
      opened,
      glide,
      title,
      springId,
      isInputMove,
      under,
      status,
      prTail,
      warning,
      panelSpace,
      panelSteps,
      isPanelPressed,
      panelHeldUntil,
      panelFadeFrom,
      swap: waited,
      restSpace: isPageForming ? null : restSpace,
      fieldWait,
      blockSwap: blockSwaps.get(block.id) ?? null,
      countLeft,
      reshapedFrom,
      isLineCome,
    })
    motion.set(block.id, {
      state: track.state,
      isStart,
      box: glide?.box ?? null,
      isShown: glide?.isShown ?? true,
      fadeMs: glide?.fadeMs ?? 0,
      waitsForSpace: glide?.waitsForSpace ?? false,
      shutForMs: glide?.shutForMs ?? null,
      fadeStopsUntil: glide?.fadeStopsUntil ?? null,
      panel: panelStep?.to ?? panelOf(track.state, isStart, last, closing, block),
      panelFadesAt: track.state === 'opening' ? track.since + NEXT_FRAME_MS + enterDelayMs(panelHeight ?? 0) : null,
      panelFadeMs: panelStep?.ms ?? null,
      isPanelEasedIn: panelStep?.isEasedIn === true,
      isPanelPressed,
      isPanelWithLines: swapPanel?.isWithLines === true,
      closing,
      isLineCome,
      isPanelLeftOut,
      restFadesAt: restSpace.at + Math.max(NEXT_FRAME_MS, enterDelayMs(restSpace.to, restSpace.box)),
      title: titleMotion(title, now),
      isHeightHeld: isHeld,
      springId,
      under: underNow && isUnderWithPanel ? { ...underNow, opacity: null } : underNow,
      status: underMotion(status, now),
      prTail: prTail && prTailMotion(prTail, now),
      warning: underMotion(warning, now),
      former: last && last.block.kind !== block.kind ? last.block : null,
      reshapedFrom,
      reshapesTo: reshapesTo.get(block.id) ?? null,
      blockSwap: blockSwapMotion(blockSwaps.get(block.id) ?? null, now, heightOf),
      swap: swapMotion(waited, now),
      field: fieldOpening(fieldWait, now),
      countLeft,
    })
  }
  for (const b of blocks) {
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
    const given = waitsForBox && old ? old.block : swapDrawn(blockSwap, b)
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
    if (track) add(drawn, track, old, isMoved ? `${b.id}${MOVED_TO}${now}` : (old?.springId ?? null))
  }
  const shown = blocks.map(b => waiting.get(b.id) ?? b)
  was.order.forEach((id, i) => {
    const old = was.rows.get(id)
    const copyId = copies.get(id)
    if (!old || (copyId === undefined && (isDrawn.has(id) || rows.has(id)))) return
    const isGliding = old.glide !== null && now < old.glide.endsAt
    const track = stepRow(old.track, 'gone', now) ?? (isGliding ? old.track : null)
    if (!track) return
    const block = copyId === undefined ? old.block : { ...old.block, id: copyId }
    add(block, track, old, old.springId ?? (copyId === undefined ? null : id))
    shown.splice(
      placeAfter(
        shown.map(b => b.id),
        was.order.slice(0, i).map(above => copies.get(above) ?? above),
      ),
      0,
      block,
    )
  })
  const isStarting = [...motion.values()].some(m => m.isStart)
  if (isStarting)
    for (const id of carriesReshape) {
      const row = rows.get(id)
      const m = motion.get(id)
      if (row) rows.set(id, { ...row, reshapedFrom: null })
      if (m) motion.set(id, { ...m, reshapedFrom: null })
    }
  const counted = countLeavingLines(shown, rows, motion)
  const drawn = isStarting ? counted.map(b => heldForm(b, was, motion)) : counted
  const ends = [...rows.values()]
    .flatMap(t => [
      ...(isMoving(t.track.state) ? [t.track.since + ROW_STATE_MS[t.track.state]] : []),
      ...(t.glide ? [t.glide.endsAt, t.glide.opensAt ?? 0, t.glide.shutAt ?? 0, t.glide.fadeStopsUntil ?? 0] : []),
      ...titleTimes(t.title),
      ...underTimes(t.under),
      ...underTimes(t.status),
      ...prTailTimes(t.prTail),
      ...underTimes(t.warning),
      ...swapTimes(t.swap),
      ...fieldTimes(t.fieldWait),
      ...blockSwapTimes(t.blockSwap),
      ...countLeftTimes(t.countLeft),
      holdsUntil,
      closeHoldsUntil,
      opensAfterClose,
      t.panelHeldUntil,
      ...(t.panelSteps ?? []).flatMap(step => [step.at, step.at + step.ms]),
    ])
    .filter(at => at > now)

  return {
    blocks: drawn,
    tracks: { rows, order: shown.map(b => b.id), holdsUntil, drawnAt: now },
    motion,
    nextAt: ends.length ? Math.min(...ends) : null,
  }
}
