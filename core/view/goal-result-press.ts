import type { SessionStatus } from '../../types'
import { resultOpening, shownResult } from '../domain/goal-result'
import { messages } from '../domain/press-messages'
import type { RowPress } from '../domain/presses'
import type { Effect } from './press-reducer'

/** What a press on the met goal's result runs on the session's own computer, or null once the goal shows none. */
export function resultPressEffect(
  o: SessionStatus | null,
  p: RowPress,
): Extract<Effect, { kind: 'send' | 'open' }> | null {
  const result = shownResult(o)
  if (result === null) return null
  if (p.action === 'open-result') return resultOpening(result, null)?.effect ?? null

  return p.action === 'start-result' ? { kind: 'send', text: messages.startResult(result.open), by: null } : null
}
