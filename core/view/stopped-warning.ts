import type { PressKind } from '../../types'
import { STOPPED_REASON } from './rows'

/**
 * The line Herdr draws on an open row or PR block above its buttons while Claude Code holds the inbox's messages after a
 * stop. A press there reaches the mod through a press file, which cannot carry the person's act through the hold.
 */
export const STOPPED_WARNING = 'Not sent until you write to Claude: you stopped this session.'

type Buttons = readonly { kind: PressKind }[]

const warningOf = (isSendHeld: boolean, sends: boolean, shown: string | null): string | null => {
  const isRefusalShown = shown?.includes(STOPPED_REASON) ?? false
  return isSendHeld && sends && !isRefusalShown ? STOPPED_WARNING : null
}

/**
 * The stopped warning for an open row with `buttons` and the press result `shown` on it, or null. It shows while
 * `isSendHeld`, when a button sends a message, and until the row reads the refusal itself. A row's Mark, such as an
 * answer, sends once its Cancel runs out.
 */
export const stoppedWarningOf = (isSendHeld: boolean, buttons: Buttons, shown: string | null): string | null =>
  warningOf(
    isSendHeld,
    buttons.some(b => b.kind === 'talk' || b.kind === 'handoff' || b.kind === 'mark'),
    shown,
  )

/** The stopped warning for a PR block, as `stoppedWarningOf` gives a row's. A PR's Mark, Dismiss, sends nothing. */
export const prStoppedWarningOf = (isSendHeld: boolean, buttons: Buttons, shown: string | null): string | null =>
  warningOf(
    isSendHeld,
    buttons.some(b => b.kind === 'talk' || b.kind === 'handoff'),
    shown,
  )
