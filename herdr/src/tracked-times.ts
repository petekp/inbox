import { moveMs, isMoving } from '../../core/view/row-motion'
import { blockSwapTimes } from './block-swap'
import { countLeftTimes } from './count-left'
import { fieldTimes } from './field-wait'
import { swapTimes } from './form-swap'
import { prTailTimes } from './pr-status'
import { choiceTitleHeldUntil, titleTimes } from './title-motion'
import type { Tracked } from './tracks'
import { underTimes } from './under-line'
import { undoLeftTimes } from './undo-left'

/**
 * When a tracked block next changes how it draws: its move ends, its box opens, shuts or comes to rest, a line of it
 * starts or ends a fade, or a step of its panel's fade starts or ends.
 */
export const trackedTimes = (t: Tracked): number[] => [
  ...(isMoving(t.track.state) ? [t.track.since + moveMs(t.track)] : []),
  ...(t.glide ? [t.glide.endsAt, t.glide.opensAt ?? 0, t.glide.shutAt ?? 0, t.glide.fadeStopsUntil ?? 0] : []),
  ...titleTimes(t.title),
  choiceTitleHeldUntil(t.block, t.block, t.title, t.track.since),
  ...underTimes(t.under),
  ...underTimes(t.status),
  ...underTimes(t.label),
  ...prTailTimes(t.prTail),
  ...underTimes(t.warning),
  ...swapTimes(t.swap),
  ...fieldTimes(t.fieldWait),
  ...blockSwapTimes(t.blockSwap),
  ...countLeftTimes(t.countLeft),
  ...undoLeftTimes(t.undoLeft),
  t.panelHeldUntil,
  ...(t.panelSteps ?? []).flatMap(step => [step.at, step.at + step.ms]),
]
