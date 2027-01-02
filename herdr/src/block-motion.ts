import type { RowState } from '../../core/view/row-motion'
import type { Block, RowBlock } from './blocks'
import type { BlockSwapMotion } from './block-swap'
import type { Glide } from './block-glide'
import type { FieldOpening } from './field-wait'
import type { SwapMotion } from './form-swap'
import type { CountLeft } from './count-left'
import type { PrLine, PrTailMotion } from './pr-status'
import type { TitleMotion } from './title-motion'
import type { UnderMotion } from './under-line'
import type { UndoLeft } from './undo-left'

/**
 * How a block moves in this draw. `isStart` marks the draw a move began. A block that enters or leaves draws in a box
 * whose height springs and whose content fades over `fadeMs`, once the box is nearly open if `waitsForSpace`: `box` is
 * `open` at the block's measured height, `shut` at none, and null at rest, and `isShown` says whether the content fades
 * to full opacity. `panel` is the opacity of a row's panel, its body and buttons, as it opens or closes or leaves while
 * it opens, and `closing` the open form whose panel a closing row keeps drawn. `isLineCome` says a status came above
 * that row's buttons in its close, so it keeps its own box until the close ends (`isLineComeInClose`). `panelFadesAt`
 * is when an opening row's panel fades in, once its space is nearly open, as an entering block's content does, the
 * person's own move included, and null for a panel that does not wait. A row that turns back from a close fades its
 * panel in at once instead, timed to its space and its title's (`turnBackFades`). `panelFadeMs` is the length of the step it is in, and `isPanelEasedIn` says
 * that step eases in. `isPanelPressed` says a press stepped the panel to faint (`panelPressOf`). `isPanelWithLines`
 * says the panel's steps are those of the open form's lines as the row takes that form (`swapPanelSteps`). `isPanelLeftOut` says the row's content box moves to its measured height less its panel's: through
 * a close once its panel has faded, through all of a close whose panel showed nothing yet, as one that turns an open
 * back before its panel faded in, and in the draw after a close, before the row measures without the panel.
 * `restFadesAt` is when the part of the row's box under its title is nearly at its height, as the look springs it, and
 * no sooner than the draw after the one that set its target. `title` is
 * how a row's title draws while it moves between its one-line and wrapped forms, null when it draws one. `isHeightHeld`
 * says a closing row keeps its open height, its title's and its panel's, while its panel fades, and while a leaving
 * block holds its space if the close starts in the draw that block starts to leave. `isReopenUnmeasured` says a row Undo
 * opens again has yet to measure its open form, so its title keeps its height until the rest of the row has its own. `shutForMs` is how long the box of
 * a block that turned back had been springing shut, and `fadeStopsUntil` when the content fade of a row that closes or
 * settles while that fade still rises goes on from where it stopped (`stopFade`). `springId` is what names the block's
 * boxes in place of its id: for a block that moved, new boxes that start from the height they are drawn at, and for its
 * copy, the boxes it had in its old place. `under` is how the status under a row's buttons draws as it comes and goes, `status` and `prTail` how a PR
 * block's lines do, and `warning` the stopped warning. `former` is the block's last form in the draw it changes kind,
 * as a PR's block does when it is dismissed, so its box keeps that form's height until the new form measures, and
 * `blockSwap` how its content fades from the one form to the other, as a Status line's parts do as they change. `field`
 * is how the buttons of a row's reply field draw while the field comes, null at rest, and `countLeft` a count that
 * went, a group heading's or a Status line's fold count. `undoLeft` is the Undo or Cancel that left the row while it
 * stays. `reshapedFrom` is a Status line at rest as it was drawn before
 * its depth, tree or path changed, kept while any box on the page still glides, and null once none does, the block
 * moves, or a later draw starts a move.
 * `reshapesTo` is the form a Status line takes once a leaving block stops holding its space, while the line keeps its
 * last form until then (`holdsShape`), and null otherwise.
 */
export type RowMotion = {
  state: RowState
  isStart: boolean
  box: Glide['box'] | null
  isShown: boolean
  fadeMs: number
  waitsForSpace: boolean
  shutForMs: number | null
  fadeStopsUntil: number | null
  panel: number | null
  panelFadesAt: number | null
  panelFadeMs: number | null
  isPanelEasedIn: boolean
  isPanelPressed: boolean
  isPanelWithLines: boolean
  closing: RowBlock | null
  isLineCome: boolean
  isPanelLeftOut: boolean
  restFadesAt: number
  title: TitleMotion | null
  isHeightHeld: boolean
  isReopenUnmeasured: boolean
  springId: string | null
  under: UnderMotion | null
  label: UnderMotion<string> | null
  status: UnderMotion<PrLine> | null
  prTail: PrTailMotion | null
  warning: UnderMotion<string> | null
  former: Block | null
  reshapedFrom: Block | null
  reshapesTo: Block | null
  blockSwap: BlockSwapMotion | null
  swap: SwapMotion | null
  field: FieldOpening | null
  countLeft: CountLeft | null
  undoLeft: UndoLeft | null
}
