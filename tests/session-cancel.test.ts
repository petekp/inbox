import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { closeFinding, closeItem } from '../core/domain/ledger-close'
import type { RowPress } from '../core/domain/presses'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { promptNotes } from '../core/domain/inbox-text'
import { drawnPreconditions } from '../core/view/press-preconditions'
import { allRows } from '../core/view/rows'
import { sessionView } from '../core/view/session-view'
import { isDrawnInPlace, NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { Closed, LastAction } from '../types'
import { fakeHost } from './session-fake-host'
import { finding, question, sessionWith, T0 } from './ui-controller-helpers'

const REPLY: RowPress = { action: 'type', id: 'i1', text: 'Use Node' }
const CANCEL: RowPress = { action: 'undo', id: 'i1' }
const EXPLAINED: LastAction = {
  kind: 'talk',
  action: 'explain',
  text: 'Explain',
  at: T0 - 9000,
  turnsStarted: 0,
  delivery: { state: 'arrived' },
}

const FIX: RowPress = { action: 'address', id: 'f1' }

const REFUSED = 'Codex is not running'
const PROMPT = { text: 'Go on', isPress: false, isOpen: false }

async function pressed(p: RowPress, before: Record<string, LastAction> = {}, isRefused = false) {
  const clock = { now: T0 }
  const sent: string[] = []
  const host = {
    ...fakeHost(async () => null).host,
    now: () => clock.now,
    settleWindowMs: SETTLED_MS,
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)
      return isRefused
        ? { state: 'rejected' as const, reason: REFUSED }
        : { state: 'accepted' as const, queuedId: null }
    },
  }
  await host.update(s => ({
    ...s,
    ...sessionWith({ items: [question('i1')], findings: [finding('f1')] }),
    lastActions: before,
  }))
  await press(host, p, false, NO_HOLDS)
  const drawn = sessionView(await host.read(), T0 + 10, SETTLED_MS, NO_HOLDS)
  const cancel = () => press(host, CANCEL, false, NO_HOLDS, undefined, drawnPreconditions(drawn, CANCEL))

  return { host, clock, sent, cancel }
}

test('Cancel takes back a held reply whose question the agent changed or closed since the row was drawn', async () => {
  for (const change of ['reworded', 'closed'] as const) {
    const { host, clock, sent, cancel } = await pressed(REPLY)
    await host.update(s => ({
      ...s,
      ledger:
        change === 'reworded'
          ? { ...s.ledger, items: s.ledger.items.map(i => ({ ...i, ask: 'Node or Bun?' })) }
          : { ...s.ledger, items: [] },
    }))
    clock.now += 2000
    const { error, note } = await cancel()
    clock.now += SETTLED_MS
    await wakeAfterSettle(host)
    expect([error, note, sent]).toEqual([null, null, []])
  }
})

test('a Cancel that comes after the reply left says it was sent', async () => {
  const { host, clock, sent, cancel } = await pressed(REPLY)
  clock.now += SETTLED_MS + 1
  await wakeAfterSettle(host)
  const { error, note } = await cancel()
  expect([error, note, sent.length]).toEqual(['Too late to cancel. The message was already sent.', null, 1])
})

test('Cancel puts back what the row said before the held press', async () => {
  const { host, cancel } = await pressed(REPLY, { i1: EXPLAINED })
  await cancel()
  expect((await host.read()).lastActions).toEqual({ i1: EXPLAINED })
})

test('a row whose reply or Fix is held keeps its place and its Cancel on a tab shown after the press', async () => {
  for (const p of [REPLY, FIX]) {
    const { host } = await pressed(p)
    const shownSince = T0 + 1000
    const view = sessionView(await host.read(), T0 + 2000, SETTLED_MS, { ...NO_HOLDS, shownSince })
    const drawn = allRows(view).filter(row => isDrawnInPlace(row, shownSince))
    expect(drawn.find(row => row.id === p.id)?.actions.map(a => a.label)).toEqual(['Cancel'])
  }
})

test('a refused message opens the row again only when the agent closed it while the message was held', async () => {
  const drawnAfter = async (p: RowPress, how: Closed['how'], closedAt: number) => {
    const { host, clock } = await pressed(p, {}, true)
    const closing = { how, outcome: 'superseded' }
    await host.update(s => ({
      ...s,
      told: promptNotes(CLAUDE_CODE, s.ledger, PROMPT, s.told).told,
      ledger: closeFinding(closeItem(s.ledger, p.id, closing, closedAt), p.id, closing, closedAt),
    }))
    clock.now += SETTLED_MS + 1
    await wakeAfterSettle(host)
    const s = await host.read()
    const row = allRows(sessionView(s, clock.now, SETTLED_MS, NO_HOLDS)).find(r => r.id === p.id)
    const listed = promptNotes(CLAUDE_CODE, s.ledger, PROMPT, s.told).notes.join('\n')

    return row?.state.is === 'open' ? { ...row.feedback, isListed: listed.includes(`(close id: ${p.id})`) } : 'closed'
  }
  for (const p of [REPLY, FIX]) {
    expect(await drawnAfter(p, 'claude', T0 + 1000)).toMatchObject({ is: 'notSent', reason: REFUSED, isListed: true })
    for (const how of ['dismissed', 'answered', 'done'] as const)
      expect(await drawnAfter(p, how, T0 + 1000)).toBe('closed')
  }
})
