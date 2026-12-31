import type { RowTrack } from '../../core/view/row-motion'
import type { Block, RowBlock } from './blocks'
import type { Glide } from './block-glide'
import type { FieldWait } from './field-wait'
import type { FormSwap } from './form-swap'
import type { BlockSwap } from './block-swap'
import type { CountLeft } from './count-left'
import type { PanelSpace } from './panel-space'
import type { PanelStep } from './panel-steps'
import type { PrLine, PrTail } from './pr-status'
import type { RestingRow } from './resting-rows'
import type { TitleGlide } from './title-motion'
import type { UnderLine } from './under-line'
import type { UndoLeft } from './undo-left'

/**
 * A block's track, the block as last drawn, the open form a row last drew while it keeps its panel, and the box glide
 * its last enter or leave set, which runs on until `endsAt` even if the block's state moves on. `title` is the glide of
 * a row's title between its one-line and wrapped forms. `springId` names a block's boxes in place of its id: the new
 * boxes of a block that moved to another place, which start from no height, or the boxes the block had in its old place
 * for the copy it leaves there. It is null for a block that never moved. `isInputMove` says
 * the block's move started in a draw that followed the person's input. `under` is the status under a row's buttons as
 * it comes and goes, `status` a PR block's status line, `prTail` the lines under it, and `warning` the stopped warning.
 * `panelSpace` is the spring of the row's panel space, and `panelSteps` the steps an opening row's panel fades in, each
 * with its start, when the open turned a close back, or the steps a closing row's panel fades out in when the close
 * started while that panel still faded in, from the opacity it showed, or held faint (`faintCloseFades`), or the steps
 * a press set, which `isPanelPressed` marks
 * (`panelPressOf`). `panelHeldUntil` is when a closing row's panel has faded out, so its box lets go of the panel's
 * height. `panelFadeFrom` is when an opening row's panel starts to fade in without fade steps (`panelFadeFromOf`).
 * `restSpace` is the spring of the part of a row's box under its title, null after a draw that took it at once.
 * `fieldWait` is a row's reply field as its press brings it in, `blockSwap` the block's change of form, `countLeft` a
 * count that went, `undoLeft` the Undo or Cancel that left a row that stays, and `reshapedFrom` the Status line as drawn before its shape changed, as `RowMotion` says.
 * `isLineCome` says a status came above a closing row's buttons in its close (`isLineComeInClose`).
 */
export type Tracked = {
  track: RowTrack
  block: Block
  opened: RowBlock | null
  glide: Glide | null
  title: TitleGlide | null
  springId: string | null
  isInputMove: boolean
  under: UnderLine | null
  label: UnderLine<string> | null
  status: UnderLine<PrLine> | null
  prTail: PrTail | null
  warning: UnderLine<string> | null
  panelSpace: PanelSpace | null
  panelSteps: PanelStep[] | null
  isPanelPressed: boolean
  panelHeldUntil: number
  panelFadeFrom: number | null
  swap: FormSwap | null
  restSpace: PanelSpace | null
  fieldWait: FieldWait | null
  blockSwap: BlockSwap | null
  countLeft: CountLeft | null
  undoLeft: UndoLeft | null
  reshapedFrom: Block | null
  isLineCome: boolean
}

/**
 * Each block's track and the block as last drawn, the ids of every block the last draw showed, in order, when the last
 * draw was, and the blocks at rest in it (`RestingRow`).
 */
export type Tracks = {
  rows: ReadonlyMap<string, Tracked>
  order: readonly string[]
  drawnAt: number
  resting: ReadonlyMap<string, RestingRow>
}
export const NO_TRACKS: Tracks = { rows: new Map(), order: [], drawnAt: 0, resting: new Map() }
