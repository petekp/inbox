import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { recorded } from '../core/runtime/session-presses'
import { sessionView } from '../core/view/session-view'
import { rowKeyPlan } from '../core/view/action-plan'
import { press, startPress, wakeAfterSettle, type PressHost } from '../core/runtime/host-press'
import { NO_HOLDS, QUEUED_AFTER_MS } from '../core/view/timing'
import { fakeHost } from './session-fake-host'
import { memoryCommandStore } from './memory-command-store'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { withTextArrived } from '../core/runtime/message-moves'
import { notePrompt } from '../core/runtime/session-turns'
import { emptySession } from '../core/view/session-files'
import type { Session } from '../types'

for (const isDeliveryHeldUntilRun of [false, true])
  test(`a refused Done message opens its task again, reading why, when delivery is held until run: ${isDeliveryHeldUntilRun}`, async () => {
    let clock = 1_000_000
    const scripted = fakeHost(async () => null).host
    const host = {
      ...scripted,
      now: () => clock,
      isDeliveryHeldUntilRun,
      deliver: async () => ({ state: 'rejected' as const, reason: 'queue refused' }),
    }
    const holds = { ...NO_HOLDS, shownSince: clock }
    await host.update(
      s => recorded(CLAUDE_CODE, s, 'record', { kind: 'task', ask: 'Sign in to npm' }, clock, TOOL_FIELDS, null).state,
    )
    const id = (await host.read()).ledger.items[0]!.id
    await press(host, { action: 'done', id }, false, holds)
    clock += host.settleWindowMs
    await wakeAfterSettle(host)
    const view = sessionView(await host.read(), clock, host.settleWindowMs, holds)

    const s = await host.read()

    expect(view.needsYou.tasks.map(r => [r.id, r.state.is])).toEqual([[id, 'open']])
    expect(s.ledger.closed).toEqual([])
    expect(s.lastActions[id]?.delivery).toMatchObject({ state: 'failed', reason: 'queue refused' })
  })

for (const isDeliveryHeldUntilRun of [false, true])
  test(`a Done message whose send throws folds its row, and its press and sent record read not confirmed, when delivery is held until run: ${isDeliveryHeldUntilRun}`, async () => {
    let clock = 1_000_000
    const scripted = fakeHost(async () => null).host
    const host = {
      ...scripted,
      now: () => clock,
      isDeliveryHeldUntilRun,
      deliver: async () => {
        throw new Error('the session went away')
      },
    }
    const holds = { ...NO_HOLDS, shownSince: clock }
    await host.update(
      s => recorded(CLAUDE_CODE, s, 'record', { kind: 'task', ask: 'Sign in to npm' }, clock, TOOL_FIELDS, null).state,
    )
    const id = (await host.read()).ledger.items[0]!.id
    await press(host, { action: 'done', id }, false, holds)
    clock += host.settleWindowMs
    await wakeAfterSettle(host)
    const s = await host.read()
    const view = sessionView(s, clock, host.settleWindowMs, holds)

    expect(view.needsYou.tasks.map(r => r.id)).toEqual([])
    expect(s.ledger.closed.map(c => c.id)).toEqual([id])
    expect(s.lastActions[id]?.delivery?.state).toBe('unconfirmed')
    expect(s.sent.map(x => x.phase)).toEqual(['uncertain'])
  })

const QUESTION = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] }

async function explainOn<S extends Session>(host: PressHost<S>, during: { isSending: boolean }) {
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', QUESTION, 1_000_000, TOOL_FIELDS, null).state)
  const [item] = (await host.read()).ledger.items
  if (!item) throw new Error('the question was not recorded')
  const started = await startPress(host, { action: 'explain', id: item.id }, false, NO_HOLDS)
  during.isSending = true
  const outcome = await started.finish()
  during.isSending = false
  return { id: item.id, outcome, after: await host.read() }
}

test('an Explain message whose send throws in its deliver ends its sent record as uncertain, so the press is no longer on its way', async () => {
  const scripted = fakeHost(async () => null).host
  const host = {
    ...scripted,
    now: () => 1_000_000,
    deliver: async () => {
      throw new Error('the session went away')
    },
  }
  const { outcome, after } = await explainOn(host, { isSending: false })

  expect(outcome.isUnconfirmed).toBe(true)
  expect(after.sent.map(x => x.phase)).toEqual(['uncertain'])
})

test('a wake marks uncertain an attempt whose sending process quit, and its queued row unconfirmed, and leaves one whose process still runs', async () => {
  const scripted = fakeHost(async () => null).host
  const quitting = { ...scripted, now: () => 1_000_000, commands: memoryCommandStore(), isDeliveryHeldUntilRun: true }
  await quitting.update(s => recorded(CLAUDE_CODE, s, 'record', QUESTION, 1_000_000, TOOL_FIELDS, null).state)
  const [item] = (await quitting.read()).ledger.items
  if (!item) throw new Error('the question was not recorded')
  await startPress(quitting, { action: 'explain', id: item.id }, false, NO_HOLDS)
  const phases = async (isSenderRunning: boolean) => {
    const commands = memoryCommandStore(runner => isSenderRunning && runner.id === 'this-process')
    await wakeAfterSettle({ ...quitting, commands })
    const s = await quitting.read()
    return { sent: s.sent.map(x => x.phase), row: s.lastActions[item.id]?.delivery?.state }
  }

  expect(await phases(true)).toEqual({ sent: ['attempting'], row: 'queued' })
  expect(await phases(false)).toEqual({ sent: ['uncertain'], row: 'unconfirmed' })
})

test('a wake marks uncertain an attempt an earlier build saved without naming its sending process', async () => {
  const scripted = fakeHost(async () => null).host
  const host = { ...scripted, now: () => 1_000_000, commands: memoryCommandStore(() => true) }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', QUESTION, 1_000_000, TOOL_FIELDS, null).state)
  const [item] = (await host.read()).ledger.items
  if (!item) throw new Error('the question was not recorded')
  await startPress({ ...host, commands: undefined }, { action: 'explain', id: item.id }, false, NO_HOLDS)

  await wakeAfterSettle(host)

  expect((await host.read()).sent.map(x => x.phase)).toEqual(['uncertain'])
})

test('an Explain message whose session cannot be read before its send reads Not sent, and leaves no sent record', async () => {
  const scripted = fakeHost(async () => null).host
  const during = { isSending: false }
  const delivered: string[] = []
  const host = {
    ...scripted,
    now: () => 1_000_000,
    read: async () => {
      if (during.isSending) throw new Error('the state file went away')
      return scripted.read()
    },
    deliver: async (_s: unknown, text: string) => {
      delivered.push(text)
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  const { id, outcome, after } = await explainOn(host, during)

  expect(delivered).toEqual([])
  expect(outcome.isUnconfirmed).toBe(false)
  expect(after.sent).toEqual([])
  expect(after.lastActions[id]?.delivery).toMatchObject({ state: 'failed', reason: 'the state file went away' })
})

test('an Explain message accepted while its result could not be saved reads arrived once Claude gets it', async () => {
  const scripted = fakeHost(async () => null).host
  const during = { isSending: false }
  let isWriteRefused = false
  const host = {
    ...scripted,
    now: () => 1_000_000,
    update: async (change: Parameters<typeof scripted.update>[0]) => {
      if (isWriteRefused) {
        isWriteRefused = false
        throw new Error('disk full')
      }
      return scripted.update(change)
    },
    deliver: async () => {
      isWriteRefused = true
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  const { id, outcome, after } = await explainOn(host, during)
  const [attempt] = after.sent
  if (!attempt) throw new Error('the attempt was not kept')
  const arrived = await host.update(s => withTextArrived(s, attempt.text).state)

  expect(outcome.isUnconfirmed).toBe(true)
  expect(arrived.lastActions[id]?.delivery?.state).toBe('arrived')
})

test('an arrival after an uncertain attempt with the same text settles both, and so does the next press’s arrival', () => {
  const record = (deliveryId: string, phase: 'uncertain' | 'accepted', at: number) => ({
    text: 'Continue',
    press: null,
    at,
    row: 'session',
    queuedId: null,
    pressedAt: at,
    deliveryId,
    phase,
  })
  const pressed = (deliveryId: string, at: number) => ({
    session: {
      kind: 'handoff' as const,
      action: 'resume',
      text: 'Resume',
      at,
      turnsStarted: 0,
      delivery: { state: 'queued' as const, message: 'Continue', id: deliveryId },
    },
  })
  const cutOff = { ...emptySession(), sent: [record('d1', 'uncertain', 1), record('d2', 'accepted', 2)] }
  const first = withTextArrived({ ...cutOff, lastActions: pressed('d2', 2) }, 'Continue').state
  const second = withTextArrived(
    { ...first, sent: [...first.sent, record('d3', 'accepted', 3)], lastActions: pressed('d3', 3) },
    'Continue',
  ).state

  expect(first.sent).toEqual([])
  expect(first.lastActions.session?.delivery?.state).toBe('arrived')
  expect(second.lastActions.session?.delivery?.state).toBe('arrived')
})

test('an answer held for Undo whose session cannot be read at its send reads Not sent, and leaves no sent record', async () => {
  let clock = 1_000_000
  const scripted = fakeHost(async () => null).host
  const delivered: string[] = []
  let isReadArmed = true
  const host = {
    ...scripted,
    now: () => clock,
    read: async () => {
      const s = await scripted.read()
      if (isReadArmed && s.sent.some(x => x.phase === 'attempting')) {
        isReadArmed = false
        throw new Error('the state file went away')
      }
      return s
    },
    deliver: async (_s: unknown, text: string) => {
      delivered.push(text)
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', QUESTION, clock, TOOL_FIELDS, null).state)
  const [item] = (await host.read()).ledger.items
  if (!item) throw new Error('the question was not recorded')
  await press(host, { action: 'answer', id: item.id, option: 'Redis' }, false, NO_HOLDS)
  clock += host.settleWindowMs
  await wakeAfterSettle(host)
  const after = await host.read()

  expect(delivered).toEqual([])
  expect(after.sent).toEqual([])
  expect(after.lastActions[item.id]?.delivery).toMatchObject({ state: 'failed', reason: 'the state file went away' })
})

test('a typed reply to a question while its answer is held for Undo sends the answer first, then the reply', async () => {
  let clock = 1_000_000
  const sent: string[] = []
  const scripted = fakeHost(async () => null).host
  const host = {
    ...scripted,
    now: () => clock,
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  const question = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', question, clock, TOOL_FIELDS, null).state)
  const id = (await host.read()).ledger.items[0]!.id
  await press(host, { action: 'answer', id, option: 'Redis' }, false, NO_HOLDS)
  expect(sent).toEqual([])
  await press(host, { action: 'type', id, text: 'and keep it warm' }, false, NO_HOLDS)
  clock += host.settleWindowMs
  await wakeAfterSettle(host)

  expect(sent).toHaveLength(2)
  expect(sent[0]).toContain('Redis')
  expect(sent[1]).toContain('and keep it warm')
})

test('a typed question back goes to the agent as a question about the ask, and the question stays open', async () => {
  let clock = 1_000_000
  const sent: string[] = []
  const scripted = fakeHost(async () => null).host
  const host = {
    ...scripted,
    now: () => clock,
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  const question = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', question, clock, TOOL_FIELDS, null).state)
  const id = (await host.read()).ledger.items[0]!.id
  await press(host, { action: 'type', id, text: 'Why not Redis?' }, false, NO_HOLDS)
  await press(host, { action: 'type', id, text: 'Redis?' }, false, NO_HOLDS)

  const task = { kind: 'task', ask: 'Sign in to staging' }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', task, clock, TOOL_FIELDS, null).state)
  const taskId = (await host.read()).ledger.items.find(i => i.kind === 'task')?.id ?? ''
  await press(host, { action: 'type', id: taskId, text: 'Where do I sign in?' }, false, NO_HOLDS)
  await press(host, { action: 'type', id: taskId, text: 'Signed in now' }, false, NO_HOLDS)
  clock += host.settleWindowMs
  await wakeAfterSettle(host)

  expect(sent).toEqual([
    'About this question you asked me:\n"Which cache should the API use?"\nOptions: Redis / In-memory\n\nMy question about it: Why not Redis?',
    'About this task you left for me:\n"Sign in to staging"\n\nMy question about it: Where do I sign in?',
    'Re "Which cache should the API use?": Redis?',
    'Re the task you left for me, "Sign in to staging": Signed in now',
  ])
  expect((await host.read()).ledger.items.map(i => i.id)).toEqual([id, taskId])
})

for (const isDeliveryHeldUntilRun of [false, true])
  test(`an answer held for Undo reads sending, not Queued, from its release until QUEUED_AFTER_MS later, when delivery is held until run: ${isDeliveryHeldUntilRun}`, async () => {
    let clock = 1_000_000
    const scripted = fakeHost(async () => null).host
    const host = {
      ...scripted,
      now: () => clock,
      isDeliveryHeldUntilRun,
      deliver: async () => ({ state: 'accepted' as const, queuedId: null, isInTurn: false }),
    }
    const holds = { ...NO_HOLDS, shownSince: clock }
    const question = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] }
    await host.update(s => recorded(CLAUDE_CODE, s, 'record', question, clock, TOOL_FIELDS, null).state)
    const id = (await host.read()).ledger.items[0]!.id
    await press(host, { action: 'answer', id, option: 'Redis' }, false, holds)
    clock += host.settleWindowMs
    await wakeAfterSettle(host)
    const deliveryAt = async (at: number) =>
      sessionView(await host.read(), at, host.settleWindowMs, holds).needsYou.questions.map(r =>
        r.state.is === 'settled' ? r.state.delivery : r.state.is,
      )

    expect(await deliveryAt(clock)).toEqual(['sending'])
    expect(await deliveryAt(clock + QUEUED_AFTER_MS - 1)).toEqual(['sending'])
    expect(await deliveryAt(clock + QUEUED_AFTER_MS)).toEqual(['queued'])
  })

test("a task's result press closes it and sends its result, after its steps take the place of Done in its buttons", async () => {
  let clock = 1_000_000
  const sent: string[] = []
  const scripted = fakeHost(async () => null).host
  const host = {
    ...scripted,
    now: () => clock,
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  const holds = { ...NO_HOLDS, shownSince: clock }
  const check = {
    kind: 'task',
    ask: 'Delete a card and press Cmd+Z: does it come back?',
    options: ['Comes back', 'Gone'],
    rec: 'Gone',
    steps: ['https://localhost:3000/stack'],
  }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', check, clock, TOOL_FIELDS, null).state)
  const open = sessionView(await host.read(), clock, host.settleWindowMs, holds).needsYou.tasks[0]
  if (!open) throw new Error('the task has no row')
  const plan = rowKeyPlan(open, false)

  expect(open.actions.map(a => [a.press.action, a.label, a.emphasis])).toEqual([
    ['step', 'Open localhost:3000', 'normal'],
    ['answer', 'Comes back', 'normal'],
    ['answer', 'Gone', 'normal'],
    ['type', 'Reply', 'quiet'],
    ['explain', 'Explain', 'quiet'],
    ['dismiss', 'Dismiss', 'quiet'],
  ])
  expect([plan.connector, plan.results.map(k => (k.slot === 'choice' ? k.action.label : k.slot))]).toEqual([
    'results',
    ['Open localhost:3000', 'Comes back', 'Gone'],
  ])
  expect([plan.options, plan.answerRow, plan.keys]).toEqual([[], null, []])

  await press(host, { action: 'answer', id: open.id, option: 'Gone' }, false, holds)
  clock += host.settleWindowMs
  await wakeAfterSettle(host)
  const s = await host.read()

  expect(sent).toEqual(['Re "Delete a card and press Cmd+Z: does it come back?": Gone'])
  expect([s.ledger.items, s.ledger.closed.map(c => [c.how, c.outcome])]).toEqual([[], [['answered', 'Gone']]])
})

const CACHE_QUESTION = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] }
const DB_QUESTION = { kind: 'question', ask: 'Which database?', options: ['Postgres', 'SQLite'] }
const BOTH_ANSWERS = 'Re "Which cache should the API use?": Redis\nRe "Which database?": Postgres'

test('answers pressed one after another go as one message, one line each, once none can still be undone', async () => {
  let clock = 1_000_000
  const sent: string[] = []
  const scripted = fakeHost(async () => null).host
  const host = {
    ...scripted,
    now: () => clock,
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  for (const question of [CACHE_QUESTION, DB_QUESTION])
    await host.update(s => recorded(CLAUDE_CODE, s, 'record', question, clock, TOOL_FIELDS, null).state)
  const [cache, db] = (await host.read()).ledger.items.map(i => i.id)
  if (!cache || !db) throw new Error('the questions were not recorded')
  await press(host, { action: 'answer', id: cache, option: 'Redis' }, false, NO_HOLDS)
  clock += 2_000
  await press(host, { action: 'answer', id: db, option: 'Postgres' }, false, NO_HOLDS)
  clock += host.settleWindowMs - 2_000
  await wakeAfterSettle(host)

  expect(sent).toEqual([])

  clock += 2_000
  await wakeAfterSettle(host)

  expect(sent).toEqual([BOTH_ANSWERS])
})

test('the inbox note leaves out an answer until the message that carries it arrives', async () => {
  let clock = 1_000_000
  const scripted = fakeHost(async () => null).host
  const host = {
    ...scripted,
    now: () => clock,
    isDeliveryHeldUntilRun: true,
    deliver: async () => ({ state: 'accepted' as const, queuedId: null }),
  }
  const arrives = async (text: string) => {
    let notes: string[] = []
    await host.update(s => {
      const r = notePrompt(CLAUDE_CODE, s, text, false, null)
      notes = r.notes
      return r.state
    })
    return notes.join('\n')
  }
  for (const question of [CACHE_QUESTION, DB_QUESTION])
    await host.update(s => recorded(CLAUDE_CODE, s, 'record', question, clock, TOOL_FIELDS, null).state)
  for (const [i, option] of [
    [0, 'Redis'],
    [1, 'Postgres'],
  ] as const) {
    const id = (await host.read()).ledger.items[0]?.id
    if (!id) throw new Error(`question ${i + 1} was not recorded`)
    await press(host, { action: 'answer', id, option }, false, NO_HOLDS)
  }

  expect(await arrives('What is left?')).not.toContain('Closed since')

  clock += host.settleWindowMs
  await wakeAfterSettle(host)

  expect(await arrives('Anything else?')).not.toContain('Closed since')
  expect(await arrives(BOTH_ANSWERS)).toContain(
    'Closed since you last read the inbox:\n- "Which cache should the API use?" → Redis\n- "Which database?" → Postgres',
  )
})
