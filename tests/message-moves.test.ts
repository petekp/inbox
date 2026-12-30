import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { broughtBack } from '../hooks/mod/mod-sessions'
import { CLAUDE_CODE } from '../core/domain/model-text'
import type { Host } from '../core/domain/model-text'
import { isRowOpen } from '../core/domain/ledger-reopen'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import {
  withMessageNotSent,
  withMessageWaiting,
  withQueueNotConfirmed,
  withTextArrived,
} from '../core/runtime/message-moves'
import { recorded } from '../core/runtime/session-presses'
import type { SendOutcome } from '../core/runtime/session-presses'
import { notePrompt } from '../core/runtime/session-turns'
import { emptySession } from '../core/view/session-files'
import { NO_HOLDS } from '../core/view/timing'
import type { Session } from '../types'
import { fakeHost } from './session-fake-host'

async function lostAnswer(isDeliveryHeldUntilRun: boolean) {
  let clock = 1_000_000
  const sent: string[] = []
  const outcomes: SendOutcome[] = []
  const fake = fakeHost(async () => null).host
  const host = {
    ...fake,
    now: () => clock,
    isDeliveryHeldUntilRun,
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)

      return outcomes.shift() ?? { state: 'accepted' as const, queuedId: null }
    },
  }
  for (const ask of ['Ship it?', 'Which port?'])
    await host.update(
      s =>
        recorded(CLAUDE_CODE, s, 'record', { kind: 'question', ask, options: ['Yes', 'No'] }, clock, TOOL_FIELDS, null)
          .state,
    )
  const answer = async (id: string) => {
    clock += 1
    await press(host, { action: 'answer', id, option: 'Yes' }, false, NO_HOLDS)
  }
  const settle = async () => {
    clock += host.settleWindowMs
    await wakeAfterSettle(host)
  }
  const reads = async (id: string) => {
    const s = await host.read()

    return { state: s.lastActions[id]?.delivery?.state, isOpen: isRowOpen(s.ledger, id) }
  }
  const arrive = async (text = sent[0]) => {
    if (text === undefined) throw new Error('no message was sent')
    await host.update(s => notePrompt(CLAUDE_CODE, s, text, false, null).state)
  }
  const change = (move: (s: Session) => Session) => host.update(move)
  await answer('i1')
  await settle()
  await change(withQueueNotConfirmed)

  return { host, sent, outcomes, answer, settle, reads, arrive, change, sentIds: async () => (await host.read()).sent }
}

for (const held of [true, false])
  describe(`an answer lost and tried again on a host that ${held ? 'holds sends until the run' : 'sends at once'}`, () => {
    test('reads queued by its own id, then arrived, and one arrival leaves nothing to match', async () => {
      const t = await lostAnswer(held)
      expect(await t.reads('i1')).toEqual({ state: 'unconfirmed', isOpen: true })

      await t.answer('i1')
      await t.settle()
      expect(t.sent[0]).toBe(t.sent[1] ?? '')
      expect(await t.reads('i1')).toEqual({ state: 'queued', isOpen: false })

      await t.arrive()
      expect(await t.reads('i1')).toEqual({ state: 'arrived', isOpen: false })
      expect(await t.sentIds()).toEqual([])
    })

    test('opens again each time it is lost or not sent', async () => {
      const t = await lostAnswer(held)
      await t.answer('i1')
      await t.settle()
      await t.change(withQueueNotConfirmed)
      expect(await t.reads('i1')).toEqual({ state: 'unconfirmed', isOpen: true })

      await t.answer('i1')
      await t.settle()
      const id = (await t.sentIds()).at(-1)?.deliveryId
      if (!id) throw new Error('the send has no id')
      await t.change(s => withMessageNotSent(s, id, 'refused'))
      expect(await t.reads('i1')).toEqual({ state: 'failed', isOpen: true })
    })

    test('opens again when its new send ends with no word of the message', async () => {
      const t = await lostAnswer(held)
      t.outcomes.push({ state: 'unconfirmed', reason: 'timed out' })
      await t.answer('i1')
      await t.settle()
      expect(await t.reads('i1')).toEqual({ state: 'unconfirmed', isOpen: true })
    })

    test('closes when the first message arrives before Try again', async () => {
      const t = await lostAnswer(held)
      await t.arrive()
      expect(await t.reads('i1')).toEqual({ state: 'arrived', isOpen: false })
      expect(await t.sentIds()).toEqual([])
    })
  })

test('one arrival settles the older of two messages with the same text on two rows', async () => {
  const t = await lostAnswer(true)
  await t.answer('i2')
  await t.settle()
  const [first] = t.sent
  await t.change(s => ({ ...s, sent: s.sent.map(x => ({ ...x, text: first ?? '' })) }))

  await t.arrive()
  expect(await t.reads('i1')).toEqual({ state: 'arrived', isOpen: false })
  expect(await t.reads('i2')).toEqual({ state: 'queued', isOpen: false })

  await t.arrive()
  expect(await t.reads('i2')).toEqual({ state: 'arrived', isOpen: false })
})

test('an arrival after an uncertain Address settles the Address all that sent the same text, and no Asks row', () => {
  const record = (row: string, phase: 'uncertain' | 'accepted', at: number) => ({
    text: 'Address the comment',
    press: null,
    at,
    row,
    queuedId: null,
    pressedAt: at,
    deliveryId: row,
    phase,
  })
  const oldest = record('acme/visor#29 thread t1', 'uncertain', 1)
  const [all, asked] = [record('pr:acme/visor#29', 'accepted', 2), record('i1', 'accepted', 3)]
  const left = (sent: Session['sent']) => withTextArrived({ ...emptySession(), sent }, 'Address the comment').state.sent

  expect(left([oldest, all, asked])).toEqual([asked])
  expect(left([{ ...oldest, phase: 'accepted' }, all])).toEqual([all])
})

const takeBack = async (t: Awaited<ReturnType<typeof lostAnswer>>) => {
  const id = (await t.sentIds()).at(-1)?.deliveryId
  if (!id) throw new Error('the send has no id')
  await t.change(s => withMessageWaiting(s, id, 'stopped'))
}

test('two answers taken back in one message each wait with their own, and Cancel takes back only its own', async () => {
  const t = await lostAnswer(true)
  await t.arrive()
  await t.host.update(
    s =>
      recorded(
        CLAUDE_CODE,
        s,
        'record',
        { kind: 'question', ask: 'Which host?', options: ['Yes', 'No'] },
        0,
        TOOL_FIELDS,
        null,
      ).state,
  )
  await t.answer('i2')
  await t.answer('i3')
  await t.settle()
  expect(t.sent.at(-1)).toContain('\n')
  await takeBack(t)
  const { lastActions, sent } = await t.host.read()
  expect(sent).toEqual([])
  expect(lastActions.i2?.delivery).toMatchObject({
    state: 'held',
    message: 'Re "Which port?": Yes',
    waitsForMessage: true,
  })
  expect(lastActions.i3?.delivery).toMatchObject({
    state: 'held',
    message: 'Re "Which host?": Yes',
    waitsForMessage: true,
  })

  await press(t.host, { action: 'undo', id: 'i2' }, false, NO_HOLDS)
  expect((await t.reads('i2')).isOpen).toBe(true)
  expect(await t.reads('i3')).toEqual({ state: 'held', isOpen: false })
})

test('an answer tried again and taken back waits, and Cancel leaves the first one not confirmed', async () => {
  const t = await lostAnswer(true)
  await t.answer('i1')
  await t.settle()
  await takeBack(t)
  expect(await t.reads('i1')).toEqual({ state: 'held', isOpen: false })

  await press(t.host, { action: 'undo', id: 'i1' }, false, NO_HOLDS)
  expect(await t.reads('i1')).toEqual({ state: 'unconfirmed', isOpen: true })
})

const told = async (names: Host, text: string) => {
  const t = await lostAnswer(true)
  let notes: string[] = []
  await t.host.update(s => {
    const r = notePrompt(names, s, text, false, null, true, 2_000_000)
    notes = r.notes

    return r.state
  })

  return {
    ...(await t.reads('i1')),
    isTold: notes.join('\n').includes('→ Yes. The user pressed this before the last message they typed.'),
  }
}

test('the next typed message tells the agent an answer nothing says arrived, and closes its question', async () => {
  expect(await told(CLAUDE_CODE, 'Go on')).toEqual({ state: 'arrived', isOpen: false, isTold: true })
  expect(await told(CLAUDE_CODE, '<hc from="t1">Go on</hc>')).toEqual({
    state: 'unconfirmed',
    isOpen: true,
    isTold: false,
  })
  expect(await told({ ...CLAUDE_CODE, tellsLostAnswers: false }, 'Go on')).toEqual({
    state: 'unconfirmed',
    isOpen: true,
    isTold: false,
  })
})

test('an answer that arrives late settles its question also after a restart, and other sends go with the old process', async () => {
  const t = await lostAnswer(true)
  await t.answer('i2')
  await t.settle()
  await t.arrive(t.sent[1])
  await t.change(s => broughtBack(s, s, false))
  expect((await t.sentIds()).map(x => x.row)).toEqual(['i1'])
  expect(await t.reads('i1')).toEqual({ state: 'unconfirmed', isOpen: true })

  await t.arrive()
  expect(await t.reads('i1')).toEqual({ state: 'arrived', isOpen: false })
  expect(await t.sentIds()).toEqual([])
})
