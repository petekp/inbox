import type { LastAction } from '../../types'
import { UNDO_KEY } from './help'
import { ROW_COPY } from './rows'
import type { PrLinePress } from './pr-line'
import { isPrLinePress } from './status-keys'
import type { StatusKey } from './status-keys'

/** Takes back the message held on row `id`. */
export type CancelPress = { action: 'undo'; id: string }

/** Whether `press` is one a PR's line on the Status page has: its own, or Cancel of the message held on it. */
export const isPrKeyPress = (press: { action: string }): press is PrLinePress | CancelPress =>
  isPrLinePress(press) || press.action === 'undo'

/** Whether Cancel can still take back the message of `last`: for as long as it waits for the person's next message. */
export const isCancelOffered = ({ delivery }: LastAction, now: number): boolean =>
  delivery?.state === 'held' && (delivery.waitsForMessage === true || now < delivery.until)

/** The Cancel of the message held on row `id`, on a page that draws no settled row for it. */
export const cancelKey = (id: string): StatusKey & { press: CancelPress } => ({
  press: { action: 'undo', id },
  label: ROW_COPY.cancel,
  hotkey: UNDO_KEY,
  kind: 'view',
  emphasis: 'quiet',
})
