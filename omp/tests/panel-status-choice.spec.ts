import { expect, test } from 'bun:test'

import { choiceId } from '../../core/domain/choices'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { sessionView } from '../../core/view/session-view'
import { contractSessions } from '../../tests/view-contract-sessions'
import { keyed, keys, NOW, onPage, screenOf, text, withCursorOn } from './panel-harness'

function choiceSession() {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  const [choice] = found?.session.ledger.overview?.decided ?? []
  if (!found || !choice) throw new Error('no contract session has a choice made alone')

  return { session: found.session, id: choiceId(choice) }
}

test('c on a choice the agent made alone opens a field under it, and Enter sends what was typed', () => {
  const { session, id } = choiceSession()
  const screen = screenOf({ view: sessionView(session, NOW, SETTLED_MS, NO_HOLDS) })
  const on = withCursorOn(onPage, id)
  expect(text(screen, on)).toContain('Change this')

  const typing = keys(screen, on, 'c')
  expect(typing.typing).toBe(id)
  expect(text(screen, typing)).toContain('What should it do instead?')
  const typed = keyed(screen, typing, 'N', NOW, 'No').ui
  expect(keyed(screen, typed, 'enter', NOW).press).toEqual({ action: 'type', id, text: 'No' })
})

test('u on a choice whose reply is held cancels it', () => {
  const { session, id } = choiceSession()
  const delivery = { state: 'held', message: '', until: NOW + SETTLED_MS, by: null } as const
  const last = { kind: 'handoff', action: 'type', text: 'No', reply: 'No', at: NOW, turnsStarted: 0, delivery } as const
  const held = { ...session, lastActions: { ...session.lastActions, [id]: last } }
  const screen = screenOf({ view: sessionView(held, NOW, SETTLED_MS, NO_HOLDS) })
  const on = withCursorOn(onPage, id)

  expect(text(screen, on)).toContain('Sending: No')
  expect(text(screen, on)).toContain('Cancel')
  expect(keyed(screen, on, 'u', NOW).press).toEqual({ action: 'undo', id })
})
