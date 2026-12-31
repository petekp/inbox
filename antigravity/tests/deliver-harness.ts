import { jest } from 'bun:test'

import { agyDelivery, HC_BLOCKED_EXIT, LEFT_REASON } from '../src/deliver'
import type { PromptReading } from '../src/terminal-status'
import { withTerminalStatus } from '../src/session'
import { emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'
import { refusedUnread, unreadIds } from '../src/unread'

const deliveries = new Set<() => void>()
let usingClock = false

export function stopDeliveries() {
  for (const stop of deliveries) stop()
  deliveries.clear()
  if (usingClock) jest.useRealTimers()
  usingClock = false
}

export function deliveryClock() {
  jest.useFakeTimers()
  usingClock = true
  if (!('advanceTimersByTime' in jest) || typeof jest.advanceTimersByTime !== 'function')
    throw new Error('This test needs Bun with timer control')
  const advance = jest.advanceTimersByTime.bind(jest)
  return async (ms: number) => {
    await new Promise<void>(resolve => setImmediate(resolve))
    for (let elapsed = 0; elapsed < ms; elapsed += 5) {
      advance(Math.min(5, ms - elapsed))
      await new Promise<void>(resolve => setImmediate(resolve))
    }
  }
}

type Exit = { code: number; stdout: string; stderr: string }

const PRESSED_AT = 900

const ABORTED: Exit = { code: -1, stdout: '', stderr: 'aborted' }

export type Conversations = {
  open: readonly string[] | null
  canWatch?: boolean
  lockSettleMs?: number
  draft?: boolean
  prompt?: PromptReading
  unrecognizedPromptMs?: number
  recheckMs?: number
  onRead?: () => void | Promise<void>
  notifyBeforeReturn?: boolean
  failRemoval?: boolean
}

export function harness(
  exits: (number | 'until-aborted')[],
  arrivalWaitMs = 1000,
  hc: string | null = 'hc',
  conversations?: Conversations,
  refusalOf?: (message: { deliveryId: string }) => Promise<string | null>,
) {
  let state: AgyState = emptyAgyState('root')
  const lockWatchers = new Set<(id: string | null) => void>()
  const firstSend = Promise.withResolvers<void>()
  const calls: string[][] = []
  const refused: string[][] = []
  const aborted: string[] = []
  const exec = async (args: string[], signal: AbortSignal): Promise<Exit> => {
    calls.push(args)
    firstSend.resolve()
    const next = exits.shift() ?? 0
    if (next === 'until-aborted')
      return new Promise(resolve =>
        signal.addEventListener('abort', () => {
          aborted.push(args[3] ?? '')
          resolve(ABORTED)
        }),
      )
    return { code: next, stdout: '', stderr: next === 0 || next === HC_BLOCKED_EXIT ? '' : 'no terminal t31' }
  }
  const delivery = agyDelivery<AgyState>({
    exec,
    hc: () => hc,
    terminal: 't31',
    read: async () => state,
    update: async (change): Promise<AgyState> => {
      const before = state
      const next = change(state)
      if (conversations?.failRemoval && before.held.length > next.held.length) {
        conversations.failRemoval = false
        throw new Error('save interrupted')
      }
      state = next
      if (conversations?.notifyBeforeReturn && before.held.length > state.held.length) await delivery.onSaved(state)
      return state
    },
    refuse: async (ids, reason) => {
      refused.push(ids)
      state = refusedUnread(state, ids, reason)
    },
    log: () => undefined,
    ...(conversations
      ? {
          conversations: async () => {
            const { open } = conversations
            await conversations.onRead?.()
            return open
          },
          watchLocks: (changed: (id: string | null) => void) => {
            if (conversations.canWatch === false) return null
            lockWatchers.add(changed)
            return () => void lockWatchers.delete(changed)
          },
          lockSettleMs: conversations.lockSettleMs ?? 0,
          readPrompt: async (): Promise<PromptReading> =>
            conversations.prompt ?? (conversations.draft ? { is: 'draft' } : { is: 'empty' }),
          recheckMs: conversations.recheckMs ?? 500,
          ...(conversations.unrecognizedPromptMs === undefined
            ? {}
            : { unrecognizedPromptMs: conversations.unrecognizedPromptMs }),
        }
      : {}),
    ...(refusalOf ? { refusalOf } : {}),
    arrivalWaitMs,
  })
  deliveries.add(delivery.stop)
  const lockCreated = (id: string | null) => {
    for (const changed of [...lockWatchers]) changed(id)
  }
  const save = (change: (s: AgyState) => AgyState) => delivery.onSaved((state = change(state)))
  const pressed = (deliveryId: string, row: string, message: string) => {
    state = {
      ...state,
      sent: [
        ...state.sent,
        { text: message, press: null, at: PRESSED_AT, row, queuedId: null, pressedAt: PRESSED_AT, deliveryId },
      ],
      lastActions: {
        ...state.lastActions,
        [row]: {
          kind: 'talk',
          action: 'answer',
          text: 'Answer',
          at: PRESSED_AT,
          delivery: { state: 'queued', message, id: deliveryId },
        },
      },
    }
  }
  const press = (deliveryId: string, message: string) => {
    pressed(deliveryId, `row-${deliveryId}`, message)
    return delivery.deliver(state, message, deliveryId)
  }
  const arrived = (deliveryId: string) =>
    save(s => ({
      ...s,
      sent: s.sent.filter(x => x.deliveryId !== deliveryId),
      presence: { ...s.presence, isTurnRunning: true },
    }))
  const turnEnded = () => save(s => ({ ...s, presence: { ...s.presence, isTurnRunning: false } }))
  const settled = async <T>(p: Promise<T>) => Promise.race([p, new Promise(r => setTimeout(() => r('pending'), 5))])
  const sessionEnded = () => save(s => ({ ...refusedUnread(s, unreadIds(s), LEFT_REASON), endedAt: 2000 }))

  return {
    delivery,
    sent: firstSend.promise,
    calls,
    refused,
    aborted,
    press,
    arrived,
    turnEnded,
    save,
    sessionEnded,
    settled,
    lockCreated,
    state: () => state,
  }
}

export const afterReplyThenIdle = (s: AgyState) =>
  withTerminalStatus(
    withTerminalStatus(s, { reading: { state: 'done' }, changedAt: 1000 }, { now: 1000, agyPid: 1, foregroundPid: 1 }),
    { reading: { state: 'idle' }, changedAt: 1001 },
    { now: 1001, agyPid: 1, foregroundPid: 1 },
  )

export const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
