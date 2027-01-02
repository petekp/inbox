import { drawsPanel, enterDelayMs, isMoving } from '../../core/view/row-motion'
import type { RowState, RowTrack } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { Block } from './blocks'
import { panelId, restId, titleId } from './heights'
import { titleRestOf } from './title-cut'
import type { Sizes } from './heights'
import { HOLD_MS, NEXT_FRAME_MS, glideOf, stopFade } from './block-glide'
import { aimSpace, spaceFadesAt } from './panel-space'
import { closingFormOf, isPanelFaint, panelFadeFromOf, panelOf, panelPressOf, stepPanel } from './panel-steps'
import { isReshaped } from './reshape-hold'
import { choiceTitleHeldUntil, stepTitle, titleGrowsMs, titleMotion } from './title-motion'
import { pushUnder, stepRowLabel, stepUnder, underFadesAt, underId, underMotion, underPushMs } from './under-line'
import { prTailMotion, stepPrStatus, stepPrTail } from './pr-status'
import {
  isReopenUnmeasured,
  leaveSwap,
  pressSwap,
  stepSwap,
  swapHoldsUntil,
  swapMotion,
  swapPanelSteps,
  takeSwap,
  waitSwap,
} from './form-swap'
import type { FormSwap } from './form-swap'
import { stepWarning } from './warning-line'
import { fieldOpening, stepFieldWait } from './field-wait'
import { isLineComeInClose } from './held-line'
import { blockSwapMotion } from './block-swap'
import type { BlockSwap } from './block-swap'
import { stepCountLeft } from './count-left'
import { stepUndoLeft } from './undo-left'
import type { Tracked, Tracks } from './tracks'
import type { RowMotion } from './block-motion'

const isFolding = (state: RowState | undefined): boolean => state === 'opening' || state === 'closing'

type StepBlockContext = {
  now: number
  isFirst: boolean
  isInput: boolean
  isPageForming: boolean
  isAnswer: boolean
  isFieldPressed: boolean
  isHolding: boolean
  isGliding: boolean
  isReopening: boolean
  holdsUntil: number
  closeHoldsUntil: number
  opensRow: boolean
  was: Tracks
  sizes: Sizes
  isInputTo: (id: string) => boolean
  isPanelShown: (t: Tracked, id: string) => boolean
  panelHolds: ReadonlyMap<string, number>
  swaps: ReadonlyMap<string, FormSwap | null>
  blockSwaps: ReadonlyMap<string, BlockSwap>
  reshapesTo: ReadonlyMap<string, Block>
}

/**
 * Computes the next `Tracked` entry and `RowMotion` view state for a single block during `moveRows`.
 * Extracted from `moveRows` so per-block motion accumulation stays separate from list-level leave and carry logic.
 */
export function stepTrackedBlock(
  ctx: StepBlockContext,
  block: Block,
  track: RowTrack,
  last: Tracked | undefined,
  springId: string | null = null,
): { tracked: Tracked; rowMotion: RowMotion; carriesReshape: boolean } {
  const { now, isFirst, isInput, isPageForming, isAnswer, isFieldPressed, isHolding, isGliding, isReopening } = ctx
  const {
    holdsUntil,
    closeHoldsUntil,
    opensRow,
    was,
    sizes,
    isInputTo,
    isPanelShown,
    panelHolds,
    swaps,
    blockSwaps,
    reshapesTo,
  } = ctx
  const heightOf = (key: string) => sizes.get(key)
  const isAtRest = last !== undefined && !isMoving(track.state)
  const reshapedFrom = !isAtRest
    ? null
    : isReshaped(last.block, block)
      ? last.block
      : isGliding
        ? last.reshapedFrom
        : null
  const carriesReshape = reshapedFrom !== null && reshapedFrom === last?.reshapedFrom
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
  const status = stepPrStatus(last?.status ?? null, block, now, isFirst)
  const prTail =
    block.kind === 'pr' ? stepPrTail(last?.prTail ?? null, block, now, isFirst, isInputTo(block.id), isAnswer) : null
  const warning = stepWarning(last?.warning ?? null, last?.block, block, now, isFirst, isInputTo(block.id), isAnswer)
  const panelHeight = heightOf(panelId(block.id))
  const wasClosing = last?.track.state === 'closing' && last.opened !== null && track.state === 'closed'
  const isHeldForLeave = isHolding && track.state === 'closing' && track.since >= holdsUntil - HOLD_MS && !isInputMove
  const rest = heightOf(restId(block.id))
  const swap = takeSwap(
    swaps.has(block.id)
      ? (swaps.get(block.id) ?? null)
      : leaveSwap(stepSwap(last?.swap ?? null, last?.block, block, now), now),
    block,
    now,
    rest,
  )
  const swapsSettledForm = swap?.from.settled != null && block.kind === 'row' && block.settled !== null
  const label = swapsSettledForm ? null : stepRowLabel(last?.label ?? null, last?.block, block, now)
  const holdsPanelStill = isCloseStart || (last?.panelSpace?.to ?? 0) > 0
  const isHeldForReopen = isReopening && holdsPanelStill
  const closeHeldUntil =
    closing === null
      ? 0
      : Math.max(isHeldForLeave ? holdsUntil : 0, isHeldForReopen ? now + NEXT_FRAME_MS : 0, panelHeldUntil)
  const heldUntil = Math.max(
    closeHeldUntil,
    swapHoldsUntil(swap, now),
    choiceTitleHeldUntil(last?.block, block, last?.title ?? null, now),
  )
  const isHeld = heldUntil > now
  const isLeftOut = closing !== null && !isHeld && (!isStart || isFolding(last?.track.state))
  const holdsPanel = drawsPanel(track) && !isLeftOut
  const isPanelLeftOut = isLeftOut || (wasClosing && block.kind === 'row')
  const leftOut = isPanelLeftOut ? (panelHeight ?? 0) : 0
  const restSpace = aimSpace(isPageForming ? null : (last?.restSpace ?? null), (rest ?? 0) - leftOut, now)
  const panelFadeFrom = panelFadeFromOf(track, last, restSpace, panelHeight ?? 0, was.drawnAt)
  const under = pushUnder(
    stepUnder(last?.under ?? null, block, now, isInputTo(block.id), heightOf(underId(block.id)), last?.block, isAnswer),
    underPushMs(last, block, restSpace),
    now,
  )
  const isShown = last !== undefined && isPanelShown(last, block.id)
  const press = panelPressOf(track, last, closing, block, under, now, isInputTo(block.id), isShown)
  const underAt = underFadesAt(under, heightOf(underId(block.id)))
  const title = last
    ? stepTitle(
        last.title,
        titleRestOf(last.block, sizes),
        titleRestOf(block, sizes),
        now,
        heightOf(titleId(block.id)),
        Math.max(0, heldUntil - now),
        isMoving(track.state),
      )
    : null
  const { steps: stepped, isPressed: isPanelPressed } = stepPanel(
    track,
    last,
    now,
    panelHeight,
    press,
    panelHeldUntil,
    underAt,
    isShown,
    title?.fadesAt ?? now,
  )
  const isPressedFaint = isPanelPressed && isPanelFaint({ track, panelSteps: stepped }, now)
  const isUnderWithPanel = isPressedFaint && (underAt === null || (stepped?.at(-1)?.at ?? now) >= underAt)
  const underNow = underMotion(under, now)
  const titleMs = swap?.isTitleSwapped ? titleGrowsMs(titleRestOf(swap.from, sizes), titleRestOf(block, sizes)) : 0
  const waited = pressSwap(waitSwap(swap, restSpace, rest, now, titleMs), isPressedFaint, now)
  const swapPanel = isPanelPressed ? null : swapPanelSteps(track, waited, now)
  const panelSteps = swapPanel?.steps ?? stepped
  const panelStep = panelSteps?.findLast(step => step.at <= now) ?? null
  const fieldWait = stepFieldWait(last, block, restSpace, now)
  const panelSpace = aimSpace(
    last?.panelSpace ?? null,
    holdsPanel ? (panelHeight ?? last?.panelSpace?.to ?? 0) : 0,
    now,
  )
  const countLeft = stepCountLeft(last?.countLeft ?? null, last?.block, block, now)
  const undoLeft = stepUndoLeft(last?.undoLeft ?? null, last?.block, block, now, waited !== null)

  const tracked: Tracked = {
    track,
    block,
    opened,
    glide,
    title,
    springId,
    isInputMove,
    under,
    label,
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
    undoLeft,
    reshapedFrom,
    isLineCome,
  }
  const rowMotion: RowMotion = {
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
    restFadesAt: spaceFadesAt(restSpace),
    title: titleMotion(title, now),
    isHeightHeld: isHeld,
    isReopenUnmeasured: isOpen && isReopenUnmeasured(swap, rest, now),
    springId,
    under: underNow && isUnderWithPanel ? { ...underNow, opacity: null } : underNow,
    status: underMotion(status, now),
    label: underMotion(label, now),
    prTail: prTail && prTailMotion(prTail, now),
    warning: underMotion(warning, now),
    former: last && last.block.kind !== block.kind ? last.block : null,
    reshapedFrom,
    reshapesTo: reshapesTo.get(block.id) ?? null,
    blockSwap: blockSwapMotion(blockSwaps.get(block.id) ?? null, now, heightOf),
    swap: swapMotion(waited, now),
    field: fieldOpening(fieldWait, now),
    countLeft,
    undoLeft,
  }

  return { tracked, rowMotion, carriesReshape }
}
