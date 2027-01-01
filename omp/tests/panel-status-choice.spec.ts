import { expect, test } from 'bun:test'

import { choiceId } from '../../core/domain/choices'
import { LOOK_MIN_MS } from '../../core/domain/status-children'
import { DECIDED_ID } from '../../core/view/decided-line'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { FIXES, NOT_SENT, withFailedFixes } from '../../tests/failed-fix-session'
import { REVIEW_LINE, withLateReview } from '../../tests/review-ask-session'
import { sessionOf, START, statusOf } from '../../tests/steps-helpers'
import { FIX_REF } from '../../tests/session-helpers'
import { contractSessions } from '../../tests/view-contract-sessions'
import { flush, open } from './controller-harness'
import { keyed, keys, NOW, onPage, screenOf, text, withCursorOn } from './panel-harness'

const withOpen = (...statusUnfolded: string[]) => ({ ...onPage, statusUnfolded })

function choiceSession() {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  const [choice] = found?.session.ledger.overview?.decided ?? []
  if (!found || !choice) throw new Error('no contract session has a choice made alone')

  return { session: found.session, id: choiceId(choice) }
}

test('the line that counts the choices opens to one line each, and a choice opens to its reason and Change this', () => {
  const { session, id } = choiceSession()
  const screen = screenOf({ view: sessionView(session, NOW, SETTLED_MS, NO_HOLDS) })
  const shut = withCursorOn(onPage, DECIDED_ID)
  expect(text(screen, shut)).toContain('2 decided without you')
  expect(text(screen, shut)).not.toContain('Photos stay out of glances')

  const open = withCursorOn(keys(screen, shut, 'enter'), id)
  expect(text(screen, open)).toContain('Photos stay out of glances')
  expect(text(screen, open)).not.toContain('They slowed the fade')
  const opened = text(screen, keys(screen, open, 'enter'))
  expect(opened).toContain('They slowed the fade')
  expect(opened).toContain('Change this')
})

test('c on a choice the agent made alone opens a field under it, and Enter sends what was typed', () => {
  const { session, id } = choiceSession()
  const screen = screenOf({ view: sessionView(session, NOW, SETTLED_MS, NO_HOLDS) })
  const on = withCursorOn(withOpen(DECIDED_ID, id), id)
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

test('a on a PR whose review is a day late asks for the review again', () => {
  const session = withLateReview(emptySession(), NOW)
  const screen = screenOf({ view: sessionView(session, NOW, SETTLED_MS, NO_HOLDS) })
  const on = withCursorOn(onPage, REVIEW_LINE)

  expect(text(screen, on)).toContain('Waiting on a reviewer · 1d')
  expect(text(screen, on)).toContain('Ask again')
  expect(keyed(screen, on, 'a').press).toEqual({ action: 'pr-ask-review', ref: FIX_REF })
})

test('a Fix that was not sent is drawn under its own step’s text, and f presses it', () => {
  const session = withFailedFixes(emptySession(), NOW)
  const screen = screenOf({ view: sessionView(session, NOW, SETTLED_MS, NO_HOLDS) })
  for (const { line, press } of FIXES) {
    const on = withCursorOn(onPage, line)
    const shown = text(screen, on)

    expect(shown).toContain(NOT_SENT)
    expect(shown.match(/\bFix\b/g)).toHaveLength(FIXES.length)
    expect(keyed(screen, on, 'f').press).toEqual(press)
  }
})

test('the panel tells its host a choice was read only once its line was in the window for long enough', async () => {
  const choices = Array.from({ length: 8 }, (_, n) => ({ at: NOW - 10 + n, what: `Choice ${n + 1} stays`, why: '' }))
  const s = sessionOf({ ...statusOf(START), decided: choices })
  const told: string[] = []
  const { panel, runFor } = open(
    {
      screen: async holds => screenOf({ view: sessionView(s, NOW, SETTLED_MS, holds) }),
      savedUi: async () => ({ ...onPage, statusUnfolded: [DECIDED_ID] }),
      listedChoices: ids => void told.push(...ids),
    },
    14,
  )
  await panel.start()
  await flush()
  panel.render(80)
  await runFor(LOOK_MIN_MS - 1)
  expect(told).toEqual([])
  await runFor(1)

  const read = choices.filter(c => told.includes(choiceId(c))).map(c => c.what)
  expect(read).toContain('Choice 8 stays')
  expect(read).not.toContain('Choice 1 stays')
})
