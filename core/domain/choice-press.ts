import type { LastAction, Ledger } from '../../types'
import type { PressResult } from '../view/press-reducer'
import { choiceOf } from './choices'
import { messages } from './press-messages'
import type { RowPress } from './presses'

/**
 * A reply to a choice the agent made alone. It is sent at once, with no Cancel: the choice takes no other press, and
 * its line stays where it is.
 */
export function choicePressed(
  ledger: Ledger,
  p: RowPress,
  record: (kind: LastAction['kind']) => LastAction,
): PressResult {
  const choice = choiceOf(ledger.overview, p.id)
  if (choice === null || p.action !== 'type') return { stale: true }
  const words = p.text.trim()
  if (words === '') return { ledger, last: null, effects: [] }

  return {
    ledger,
    last: record('talk'),
    effects: [{ kind: 'send', text: messages.choice(choice.what, words), by: null }],
  }
}
