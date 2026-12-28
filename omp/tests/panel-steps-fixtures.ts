import { SETTLED_MS, NO_HOLDS } from '../../core/view/timing'
import { sessionView } from '../../core/view/session-view'
import { contractSessions } from '../../tests/view-contract-sessions'
import type { Session } from '../../types'
import { NOW, screenOf } from './panel-harness'

const screenFor = (session: Session) => screenOf({ view: sessionView(session, NOW, SETTLED_MS, NO_HOLDS) })

export function stoppedScreen() {
  const found = contractSessions(NOW, 'Claude').find(c => c.name.startsWith('agent stopped'))
  if (!found) throw new Error('no contract session has a stopped agent')

  return screenFor(found.session)
}

export const OPEN_FOLDS = ['since-you-left', 'steps-done', 'also-running', 'more-open']
