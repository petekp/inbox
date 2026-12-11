import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { press, wakeAfterSettle } from '../../core/runtime/host-press'
import { exclusiveKeys, runUpdates } from '../../core/runtime/session-host'
import type { SessionHost } from '../../core/runtime/session-host'
import { allRows } from '../../core/view/rows'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import { fakeHostWith, runSessionScript } from '../../tests/session-script'
import { agyDelivery } from '../src/deliver'
import { NO_TRACKER, parseHook, turnEvents } from '../src/hook-events'
import type { Tracker } from '../src/hook-events'
import { applyTurnEvent } from '../src/session'
import { agyStore, emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'
import { ANTIGRAVITY } from '../src/texts'
import { payloadsOf } from './replay'

const SETTLE_WINDOW_MS = 1000
const MODEL_ANSWER = 'NEW: decide | 1 | Use Node or Python? | Node / Python | Node'
const [sessionStart, preInvocation, stop] = payloadsOf('hooks-spike.json')

type Storage = Pick<SessionHost<AgyState>, 'read' | 'update' | 'exclusive'>

function withTempStore<T>(fn: (storage: Storage) => Promise<T>) {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-session-'))
  const root = String(sessionStart?.rootConversationId)
  const exclusive = exclusiveKeys()
  const storage: Storage = {
    read: () => agyStore.readState(dir, root),
    update: change => agyStore.updateState(dir, root, change),
    exclusive: f => exclusive.run(root, f),
  }

  return fn(storage).finally(() => rmSync(dir, { recursive: true, force: true }))
}

test('one scripted session runs through the agy session state store', () =>
  withTempStore(storage =>
    runSessionScript(fakeHostWith<AgyState>(storage), (actual, expected, label) =>
      expect(actual, label).toEqual(expected),
    ),
  ))

test('a press message hc send typed arrives as the exact prompt and reads arrived on its row', () =>
  withTempStore(async storage => {
    const sends: string[][] = []
    const exec = async (args: string[]) => {
      sends.push(args)
      return { code: 0, stdout: '', stderr: '' }
    }
    let clock = 1_000_000
    const now = () => (clock += 10)
    const delivery = agyDelivery<AgyState>({
      exec,
      hc: 'hc',
      terminal: 't31',
      read: storage.read,
      update: storage.update,
    })
    const host = {
      ...fakeHostWith<AgyState>(storage)(async () => MODEL_ANSWER).host,
      names: ANTIGRAVITY,
      now,
      deliver: delivery.deliver,
      isDeliveryHeldUntilRun: true,
    }
    let tracker: Tracker = NO_TRACKER
    const hook = async (payload: Record<string, unknown> | undefined, reply = '') => {
      const parsed = parseHook(JSON.stringify(payload))
      if (parsed.kind === 'unreadable') throw new Error(parsed.why)
      const r = turnEvents(tracker, parsed)
      tracker = r.tracker
      const sentBy: unknown[] = []
      for (const e of r.events)
        await host.update(s => {
          const applied = applyTurnEvent(s, e, { now: now(), isOpen: false, reply })
          if (e.kind === 'prompt') sentBy.push(applied.sentBy)
          return applied.state
        })
      return sentBy
    }
    const rowsNow = async () => {
      const view = sessionView(await host.read(), now(), SETTLE_WINDOW_MS, { ...NO_HOLDS, shownSince: 0 })
      return {
        rows: allRows(view).map(r => `${r.title}: ${r.state.is}`),
        deliveries: Object.values(view.lastActions).map(last => last.delivery?.state ?? null),
      }
    }

    await hook(sessionStart)
    expect(await hook({ ...preInvocation, lastUserInput: 'Add a greeting CLI' })).toEqual([null])
    const typedAt = (await host.read()).presence.lastTypedMessageAt
    await hook(stop, 'Plan written. Which runtime?')
    await runUpdates(host)
    const question = (await host.read()).ledger.items.find(i => i.kind === 'question')
    if (!question) throw new Error('the inbox model answer added no question')
    await press(host, { action: 'answer', id: question.id, option: 'Node' }, false, { ...NO_HOLDS, shownSince: 0 })
    const woken = wakeAfterSettle({ ...host, now: () => now() + SETTLE_WINDOW_MS })
    const message = 'Re "Use Node or Python?": Node'
    while (sends.length === 0) await new Promise(resolve => setTimeout(resolve, 1))
    expect(sends).toEqual([['hc', 'send', 't31', message]])
    expect((await rowsNow()).deliveries).toEqual(['queued'])

    const [sentBy] = await hook({ ...preInvocation, lastUserInput: message })
    await delivery.onSaved(await host.read())
    await woken
    expect(sentBy).toMatchObject({ press: { action: 'answer', id: question.id } })
    expect(await rowsNow()).toEqual({ rows: ['Use Node or Python?: settled'], deliveries: ['arrived'] })
    expect((await host.read()).presence.lastTypedMessageAt).toBe(typedAt)
  }))

test('a clear drops the messages held for the conversation it replaced', () => {
  const held = { ...emptyAgyState('root'), held: [{ text: 'answer', deliveryId: 'd1', waitsFor: 'turn' as const }] }
  const r = applyTurnEvent(
    held,
    { kind: 'cleared', session: 'root', next: 'other' },
    { now: 1, isOpen: false, reply: '' },
  )
  expect(r.state.held).toEqual([])
})

test('a resumed conversation gets the guidance and catches up', () => {
  const r = applyTurnEvent(
    emptyAgyState('root'),
    { kind: 'resumed', session: 'root' },
    { now: 1, isOpen: false, reply: '' },
  )
  expect(r.state.presence.ledgerState).toBe('behind')
  expect(r.notes[0]).toContain(ANTIGRAVITY.recordTool)
})
