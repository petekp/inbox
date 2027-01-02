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
import type { Holds } from '../core/view/timing'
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
const ANSWER: RowPress = { action: 'answer', id: 'i1', option: 'Yes' }

const REFUSED = 'Codex is not running'
const NEWER_GOES = 'That was for an earlier press, so the newer one still goes.'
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

test('a Cancel takes back only the press it was drawn for, also when a newer one is held on the row', async () => {
  const { host, clock, sent, cancel } = await pressed(REPLY)
  clock.now += 1000
  await press(host, CANCEL, false, NO_HOLDS)
  await press(host, { ...REPLY, text: 'Use Bun' }, false, NO_HOLDS)
  const { error, note } = await cancel()
  const held = (await host.read()).lastActions.i1?.delivery?.state
  clock.now += SETTLED_MS
  await wakeAfterSettle(host)

  expect([error, note, held]).toEqual([NEWER_GOES, null, 'held'])
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('Use Bun')
})

test('an Undo drawn before a newer reply leaves it held and says why, and one from a host that names no held press takes it back', async () => {
  const dismiss: RowPress = { action: 'dismiss', id: 'i1' }
  for (const isOlderHost of [false, true]) {
    const { host, clock } = await pressed(dismiss)
    const drawn = sessionView(await host.read(), T0 + 10, SETTLED_MS, { ...NO_HOLDS, shownSince: T0 - 9000 })
    const { held: _held, ...older } = drawn.drawnVersions
    const when = drawnPreconditions(isOlderHost ? { drawnVersions: older } : drawn, CANCEL)
    clock.now += 1000
    await press(host, CANCEL, false, NO_HOLDS)
    await press(host, REPLY, false, NO_HOLDS)
    const { error } = await press(host, CANCEL, false, NO_HOLDS, undefined, when)
    const held = (await host.read()).lastActions.i1?.delivery?.state

    expect([error, held]).toEqual(isOlderHost ? [null, undefined] : [NEWER_GOES, 'held'])
  }
})

test('an Undo of a Dismiss drawn while the first reply was on its way leaves a newer reply held', async () => {
  const { host, clock } = await pressed(REPLY)
  await host.update(s => ({
    ...s,
    lastActions: Object.fromEntries(
      Object.entries(s.lastActions).map(([id, last]) => [
        id,
        { ...last, delivery: { state: 'queued' as const, message: 'Use Node' } },
      ]),
    ),
  }))
  await press(host, { action: 'dismiss', id: 'i1' }, false, NO_HOLDS)
  const drawn = sessionView(await host.read(), T0 + 10, SETTLED_MS, { ...NO_HOLDS, shownSince: T0 - 9000 })
  const when = drawnPreconditions(drawn, CANCEL)
  clock.now += 1000
  await press(host, CANCEL, false, NO_HOLDS)
  await press(host, { ...REPLY, text: 'Use Bun' }, false, NO_HOLDS)
  const { error } = await press(host, CANCEL, false, NO_HOLDS, undefined, when)

  expect([error, (await host.read()).lastActions.i1?.delivery?.state]).toEqual([NEWER_GOES, 'held'])
})

test('a Cancel that comes after the reply or Fix left says it was sent', async () => {
  for (const p of [REPLY, FIX]) {
    const { host, clock, sent } = await pressed(p)
    clock.now += SETTLED_MS + 1
    await wakeAfterSettle(host)
    const { error, note } = await press(host, { action: 'undo', id: p.id }, false, NO_HOLDS)
    expect([error, note, sent.length]).toEqual(['Too late to cancel. The message was already sent.', null, 1])
  }
})

test('Cancel puts back what the row said before the held press', async () => {
  const { host, cancel } = await pressed(REPLY, { i1: EXPLAINED })
  await cancel()
  expect((await host.read()).lastActions).toEqual({ i1: EXPLAINED })
})

test('a row whose answer, reply or Fix is held keeps its Cancel on a tab the person saw only after the press until Cancel ends, and its place until the message is taken', async () => {
  type Sight = Pick<Holds, 'shownSince' | 'timesAway'>
  const shownAfter: Sight = { shownSince: T0 + 1000 }
  const awayAtPress: Sight = { shownSince: T0 - 9000, timesAway: [{ from: T0 - 500, to: T0 + 1000 }] }
  type Host = Awaited<ReturnType<typeof pressed>>['host']
  const cancelsAt = async (host: Host, sight: Sight, now: number, id: string) => {
    const view = sessionView(await host.read(), now, SETTLED_MS, { ...NO_HOLDS, ...sight })
    const row = allRows(view).find(r => r.id === id && isDrawnInPlace(r, sight.shownSince, sight.timesAway))
    return row?.actions.map(a => a.label) ?? 'gone'
  }
  for (const p of [ANSWER, REPLY, FIX])
    for (const isClosedByAgent of [false, true]) {
      const { host } = await pressed(p)
      const closing = { how: 'claude', outcome: 'handled' } as const
      if (isClosedByAgent)
        await host.update(s => ({
          ...s,
          ledger: closeFinding(closeItem(s.ledger, p.id, closing, T0 + 500), p.id, closing, T0 + 500),
        }))
      const isClosed = p === ANSWER || isClosedByAgent
      for (const sight of [shownAfter, awayAtPress]) {
        expect(await cancelsAt(host, sight, T0 + SETTLED_MS - 1, p.id)).toEqual(['Cancel'])
        if (isClosed) expect(await cancelsAt(host, sight, T0 + SETTLED_MS, p.id)).toEqual([])
      }
    }
})

async function drawnAfterRefusal(p: RowPress, closing: Pick<Closed, 'how' | 'outcome'>, askedAs?: string) {
  const { host, clock } = await pressed(p, {}, true)
  await host.update(s => ({
    ...s,
    told: promptNotes(CLAUDE_CODE, s.ledger, PROMPT, s.told).told,
    ledger: closeFinding(closeItem(s.ledger, p.id, closing, T0 + 1000), p.id, closing, T0 + 1000, askedAs),
  }))
  clock.now += SETTLED_MS + 1
  await wakeAfterSettle(host)
  const s = await host.read()
  const row = allRows(sessionView(s, clock.now, SETTLED_MS, NO_HOLDS)).find(r => r.id === p.id)
  const listed = promptNotes(CLAUDE_CODE, s.ledger, PROMPT, s.told).notes.join('\n')

  return row?.state.is === 'open' ? { ...row.feedback, isListed: listed.includes(`(close id: ${p.id})`) } : 'closed'
}

test('a refused message opens a row again that anything but the person closed since the press', async () => {
  const notSent = { is: 'notSent', reason: REFUSED }
  for (const p of [REPLY, FIX]) {
    expect(await drawnAfterRefusal(p, { how: 'claude', outcome: 'superseded' })).toMatchObject({
      ...notSent,
      isListed: true,
    })
    for (const how of ['update', 'expired'] as const)
      expect(await drawnAfterRefusal(p, { how, outcome: 'no longer applies: done' })).toMatchObject(notSent)
  }
  expect(await drawnAfterRefusal(FIX, { how: 'update', outcome: 'fixed in 1a2b3c' })).toMatchObject(notSent)
  expect(await drawnAfterRefusal(FIX, { how: 'update', outcome: 'asked as i1' }, 'i1')).toMatchObject(notSent)
})

test('a refused message leaves a row closed that the person answered, finished or dismissed since', async () => {
  for (const p of [REPLY, FIX])
    for (const how of ['dismissed', 'answered', 'done'] as const)
      expect(await drawnAfterRefusal(p, { how, outcome: 'superseded' })).toBe('closed')
  expect(await drawnAfterRefusal(REPLY, { how: 'update', outcome: 'Bun, not Node' })).toBe('closed')
})

test('a refused Discuss or Explain opens the row the agent closed during the send, and lists it to the agent', async () => {
  for (const action of ['discuss', 'explain'] as const) {
    const { host } = fakeHost(async () => null)
    await host.update(s => ({ ...s, ...sessionWith({ items: [question('i1')], findings: [] }) }))
    const deliver = async () => {
      await host.update(s => ({
        ...s,
        told: promptNotes(CLAUDE_CODE, s.ledger, PROMPT, s.told).told,
        ledger: closeItem(s.ledger, 'i1', { how: 'claude', outcome: 'closed by Claude: done' }, T0 + 1000),
      }))
      return { state: 'rejected' as const, reason: REFUSED }
    }
    await press({ ...host, now: () => T0, deliver }, { action, id: 'i1' }, false, NO_HOLDS)
    const s = await host.read()
    expect(s.ledger.items.map(i => i.id)).toEqual(['i1'])
    expect(promptNotes(CLAUDE_CODE, s.ledger, PROMPT, s.told).notes.join('\n')).toContain('(close id: i1)')
  }
})

test('a finding a refused Fix opened again, then dismissed, stays closed when its question lapses', async () => {
  const { host, clock } = await pressed(FIX, {}, true)
  await host.update(s => ({
    ...s,
    ledger: closeFinding(s.ledger, 'f1', { how: 'update', outcome: 'asked as i1' }, T0 + 1000, 'i1'),
  }))
  clock.now += SETTLED_MS + 1
  await wakeAfterSettle(host)
  await press(host, { action: 'dismiss', id: 'f1' }, false, NO_HOLDS)
  await press(host, { action: 'dismiss', id: 'i1' }, false, NO_HOLDS)
  expect((await host.read()).ledger.findings).toEqual([])
})

test('Undo on a row whose Explain was sent and that is open says the row changed', async () => {
  const { cancel } = await pressed({ action: 'explain', id: 'i1' })
  const { error, note } = await cancel()
  expect([error, note]).toEqual([null, 'stale'])
})
