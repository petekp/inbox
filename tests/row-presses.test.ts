import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { reviewAskedAt } from '../core/domain/last-actions'
import type { RowPress } from '../core/domain/presses'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { withTextArrived } from '../core/runtime/message-moves'
import { recorded } from '../core/runtime/session-presses'
import { feedbackOf } from '../core/view/feedback'
import { localLast, pendingResult } from '../core/view/pressed'
import { allRows } from '../core/view/rows'
import { upgradeSession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import type { LastAction, Session, Turns } from '../types'
import { fakeHost } from './session-fake-host'
import { readingIn, repliedTo, turnAnswered } from './session-pr-helpers'

async function recordedHost(...asks: Record<string, unknown>[]) {
  const clock = { now: 1_000_000 }
  const sent: string[] = []
  const host = {
    ...fakeHost(async () => null).host,
    now: () => clock.now,
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  for (const ask of asks)
    await host.update(s => recorded(CLAUDE_CODE, s, 'record', ask, clock.now, TOOL_FIELDS, null).state)

  const button = (s: Session, id: string, action: RowPress['action']) => {
    const row = allRows(sessionView(s, clock.now, host.settleWindowMs)).find(r => r.id === id)
    const found = row?.actions.find(a => a.press.action === action)
    return found && [found.label, found.isOut === true]
  }

  return { host, clock, sent, button }
}

const FINDING = { kind: 'finding', title: 'Retry delay is hardcoded', detail: 'The delay ignores the config.' }

test('Explain, Discuss and an open on one finding each stay out until their own work ends, also in a saved session', async () => {
  const { host, clock, sent, button } = await recordedHost(FINDING)
  const id = (await host.read()).ledger.findings[0]?.id ?? ''
  await press(host, { action: 'explain', id }, false, NO_HOLDS)
  clock.now += 1_000
  await press(host, { action: 'discuss', id }, false, NO_HOLDS)
  clock.now += 1_000
  const pressed = await host.read()
  const opening = localLast(
    pressed.lastActions[id],
    { action: 'step-0', text: 'Open' },
    pendingResult([], clock.now, 'open'),
  )
  const opened = { ...pressed, lastActions: { ...pressed.lastActions, [id]: opening } }
  const saved = upgradeSession(JSON.parse(JSON.stringify(opened)))
  for (const s of [pressed, opened, saved])
    expect([button(s, id, 'explain'), button(s, id, 'discuss')]).toEqual([
      ['Explain', true],
      ['Discuss', true],
    ])
  await press(host, { action: 'explain', id }, false, NO_HOLDS)
  expect(sent).toHaveLength(2)

  await host.update(s => repliedTo(s, sent[0] ?? '', clock.now))
  const explained = await host.read()
  expect([button(explained, id, 'explain'), button(explained, id, 'discuss')]).toEqual([
    ['Explain again', false],
    ['Discuss', true],
  ])

  await host.update(s => readingIn(s, sent[1] ?? '', clock.now))
  expect(button(await host.read(), id, 'discuss')).toEqual(['Discuss', true])
  await host.update(s => turnAnswered(s, clock.now))
  expect(button(await host.read(), id, 'discuss')).toEqual(['Discuss again', false])
})

test('a message pressed during a turn that enters that turn is answered as it ends', async () => {
  const { host, clock, sent, button } = await recordedHost(FINDING)
  const id = (await host.read()).ledger.findings[0]?.id ?? ''
  await host.update(s => readingIn(s, 'Look at the config', clock.now))
  await press(host, { action: 'explain', id }, false, NO_HOLDS)
  await host.update(s => withTextArrived(s, sent[0] ?? '').state)
  expect(button(await host.read(), id, 'explain')).toEqual(['Explain', true])

  await host.update(s => turnAnswered(s, clock.now))
  expect(button(await host.read(), id, 'explain')).toEqual(['Explain again', false])
})

test('a row says its earlier message is not confirmed once its latest press is over', () => {
  const turns = { turnsStarted: 2, turnsApplied: 2 }
  const lost = { state: 'unconfirmed' as const, message: 'Explain this', id: 'd1' }
  const explain: LastAction = {
    kind: 'talk',
    action: 'explain',
    text: 'Explain',
    at: 1,
    turnsStarted: 0,
    delivery: lost,
  }
  const discuss: LastAction = { kind: 'talk', action: 'discuss', text: 'Discuss', at: 2, turnsStarted: 1 }
  const shown = (last: LastAction, now: Turns) => feedbackOf('f1', last, undefined, now, 10_000)?.is

  expect(shown({ ...discuss, earlierPresses: [explain] }, turns)).toBe('unconfirmed')
  expect(shown({ ...discuss, earlierPresses: [explain] }, { turnsStarted: 2, turnsApplied: 1 })).toBe('working')
})

test('an Ask again that is refused after a later press on its PR does not count as asked', () => {
  const ask: LastAction = { kind: 'handoff', action: 'pr-ask-review', text: 'Ask again', at: 5, turnsStarted: 0 }
  const later: LastAction = { kind: 'talk', action: 'pr-rank-again', text: 'Rank again', at: 9, reviewAskedAt: 5 }
  const refused = { ...ask, delivery: { state: 'failed' as const, reason: 'the chat is closed' } }

  expect(reviewAskedAt({ ...later, earlierPresses: [ask] })).toBe(5)
  expect(reviewAskedAt({ ...later, earlierPresses: [refused] })).toBeNull()
  expect(reviewAskedAt({ ...later, reviewAskedAt: 2, earlierPresses: [refused] })).toBe(2)
})

test('a task the person replied on after Done gets no Done message, and another Done task still does', async () => {
  const { host, clock, sent } = await recordedHost(
    { kind: 'task', ask: 'Run the migration' },
    { kind: 'task', ask: 'Sign in to npm' },
  )
  const [failed = '', signedIn = ''] = (await host.read()).ledger.items.map(i => i.id)
  await press(host, { action: 'done', id: failed }, false, NO_HOLDS)
  await press(host, { action: 'done', id: signedIn }, false, NO_HOLDS)
  clock.now += 1_000
  await press(host, { action: 'type', id: failed, text: 'It failed' }, false, NO_HOLDS)
  clock.now += host.settleWindowMs
  await wakeAfterSettle(host)

  expect(sent).toHaveLength(2)
  expect(sent.find(text => text.startsWith('Done'))).toBe('Done: Sign in to npm')
  expect((await host.read()).lastActions[failed]?.reply).toBe('It failed')
})
