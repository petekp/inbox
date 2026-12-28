import { expect, test } from 'bun:test'

import { choiceId } from '../../core/domain/choices'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { sessionView } from '../../core/view/session-view'
import { contractSessions } from '../../tests/view-contract-sessions'
import { keyed, keys, NOW, onPage, screenOf, text, withCursorOn } from './panel-harness'

test('c on a choice the agent made alone opens a field under it, and Enter sends what was typed', () => {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  const [choice] = found?.session.ledger.overview?.decided ?? []
  if (!found || !choice) throw new Error('no contract session has a choice made alone')
  const id = choiceId(choice)
  const screen = screenOf({ view: sessionView(found.session, NOW, SETTLED_MS, NO_HOLDS) })
  const on = withCursorOn(onPage, id)
  expect(text(screen, on)).toContain('Change this')

  const typing = keys(screen, on, 'c')
  expect(typing.typing).toBe(id)
  expect(text(screen, typing)).toContain('What should it do instead?')
  const typed = keyed(screen, typing, 'N', NOW, 'No').ui
  expect(keyed(screen, typed, 'enter', NOW).press).toEqual({ action: 'type', id, text: 'No' })
})
