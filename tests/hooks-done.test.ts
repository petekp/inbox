import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { PRESS_GUARD_MS, QUEUED_AFTER_MS, SETTLED_MS } from '../core/view/timing'
import { w, arrive, world } from './hooks-world'
import { PANE, selectRow, leaveAndReturn, promptIn } from './hooks-helpers'

test('Done on a task Claude just left tells Claude once Undo ends, and a task from an earlier reply or one already read stays silent', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  const reply = async (text: string, answer: string, turnId: string) => {
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    await $.turn.start({ text, turnId })
    await $.turn.complete({ answer, durationMs: 5, isAborted: false, turnId, reason: 'answer' })
    await clock.settle()
  }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  w.ledgerReply = 'NEW: do | - | Water the plants | - | -'
  await reply('plan the day', 'Water the plants when you can.', 't1')
  w.ledgerReply = ['NEW: do | - | Sign in to npm | - | -', 'NEW: do | - | Approve the v12 deploy | - | -'].join('\n')
  await reply('publish it', 'Sign in to npm and approve the deploy, then I publish.', 't2')
  const pane = await $.ui.mount(PANE)
  const done = async (id: string) => {
    await selectRow(pane, `${id}`)
    await clock.advance(PRESS_GUARD_MS)
    await pane.press({ key: `done-${id}` })
    await clock.settle()
  }

  await done('i2')
  await clock.advance(SETTLED_MS / 2)
  await done('i3')
  await clock.advance(SETTLED_MS / 2)
  expect(w.sent).toEqual([])
  expect(await pane.find({ key: 'undo-i3' })).toBeDefined()
  await clock.advance(SETTLED_MS / 2)
  expect(w.sent).toEqual(['Done:\n- Sign in to npm\n- Approve the v12 deploy'])

  await reply('thanks', 'Published.', 't3')
  await done('i1')
  await clock.advance(SETTLED_MS)
  expect(w.sent).toHaveLength(1)

  w.ledgerReply = 'NEW: do | - | Rotate the key | - | -'
  await reply('next', 'Rotate the key, then I redeploy.', 't4')
  await done('i4')
  await $.prompt.submit({ text: 'done, go ahead', wait: false, origin: { kind: 'composer' } })
  await clock.advance(SETTLED_MS)
  expect(w.sent).toHaveLength(1)
})

test('a Done message that waits for its prompt to run reads Queued instead of Not confirmed', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.ledgerReply = 'NEW: do | - | Sign in to npm | - | -'
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'publish it', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'publish it', turnId: 't1' })
  await $.turn.complete({
    answer: 'Sign in to npm, then I publish.',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await selectRow(pane, 'i1')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'done-i1' })
  await clock.settle()

  w.submitAnswer = 'hold'
  await clock.advance(SETTLED_MS)
  await clock.advance(QUEUED_AFTER_MS)
  expect(await pane.find({ text: /Not\s+confirmed/ })).toBeUndefined()
  expect(await pane.find({ text: /Queued/ })).toBeDefined()
  await leaveAndReturn(pane, clock, 'needsYou')
  await clock.advance(SETTLED_MS)
  expect(await pane.find({ text: /Queued/ })).toBeDefined()
  await arrive($)
})

const doneWakeAfterRewrite = async ($: Engine, on: On, isMatched: boolean) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let doneDelivery: string | undefined
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    doneDelivery = e.value?.lastActions.i2?.delivery?.state
    return next(e)
  })
  w.ledgerReply = ['NEW: decide | 1 | Ship v12? | yes / no | yes', 'NEW: do | - | Sign in to npm | - | -'].join('\n')
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'publish it', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'publish it', turnId: 't1' })
  await $.turn.complete({
    answer: 'Ship v12? And sign in to npm first.',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  if (isMatched) {
    w.submitAnswer = 'hold'
    w.inFlight.push(pane.press({ key: 'explain-i1-key' }))
    await clock.settle()
  }
  await selectRow(pane, 'i2')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'done-i2' })
  await clock.settle()
  w.submitAnswer = { rewrite: isMatched ? w.held[0]!.text : 'Rewritten by another plugin' }
  await clock.advance(SETTLED_MS)
  await clock.advance(QUEUED_AFTER_MS)
  await clock.settle()
  return { pane, doneDelivery: () => doneDelivery }
}

test('a Done message another plugin rewrote is saved as delivered once Claude runs it, not queued', async ($, on) => {
  const { pane, doneDelivery } = await doneWakeAfterRewrite($, on, false)
  expect(doneDelivery()).toBe('arrived')
  expect(await pane.find({ text: /Queued/ })).toBeUndefined()
})

test('a Done message another plugin rewrote to text a pending press also sent is saved as not confirmed, not queued', async ($, on) => {
  const { doneDelivery } = await doneWakeAfterRewrite($, on, true)
  expect(doneDelivery()).toBe('unconfirmed')
  await arrive($)
})

for (const switchAt of [null, 'before-submit', 'during-submit'] as const)
  test(`a refused Done batch stays recoverable after resume, with session switch during send: ${switchAt}`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.ledgerReply = ['NEW: do | - | Sign in to npm | - | -', 'NEW: do | - | Approve the v12 deploy | - | -'].join('\n')
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await $.prompt.submit({ text: 'publish it', wait: false, origin: { kind: 'composer' } })
    await $.turn.start({ text: 'publish it', turnId: 't1' })
    await $.turn.complete({
      answer: 'Sign in and approve the deploy.',
      durationMs: 5,
      isAborted: false,
      turnId: 't1',
      reason: 'answer',
    })
    await clock.settle()
    const pane = await $.ui.mount(PANE)
    for (const id of ['i1', 'i2']) {
      await selectRow(pane, `${id}`)
      await clock.advance(PRESS_GUARD_MS)
      await pane.press({ key: `done-${id}` })
      await clock.settle()
    }
    const switchSession = async () => {
      await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
      void promptIn($, 'session-2')
    }
    if (switchAt === 'before-submit')
      w.storeSetHold = async (_key, value) => {
        const saved = value as { ledger?: { closed: { doneNotification?: unknown }[] } }
        if (!saved.ledger?.closed.some(c => c.doneNotification)) return
        w.storeSetHold = undefined
        await switchSession()
      }
    w.submitAnswer = {
      drop: 'Notifications refused',
      beforeDrop: async () => {
        if (switchAt === 'during-submit') await switchSession()
      },
    }
    await clock.advance(SETTLED_MS)
    expect(w.sent).toHaveLength(switchAt === 'before-submit' ? 0 : 1)
    if (switchAt) {
      expect(await pane.find({ text: /Not sent:/ })).toBeUndefined()
      await $.session.end({ reason: 'resume', sessionId: 'session-2', resume: { id: 'session-2' } })
      await promptIn($, 'session-1')
      await clock.settle()
    }
    await leaveAndReturn(pane, clock, 'needsYou')
    const opensAgain = async (id: string) => {
      await selectRow(pane, id)
      return {
        refusalVisible: !!(await pane.find({ text: /Not sent/ })),
        offersDone: !!(await pane.find({ key: `done-${id}` })),
        offersUndo: !!(await pane.find({ key: `undo-${id}` })),
      }
    }
    const reopened = { refusalVisible: true, offersDone: true, offersUndo: false }
    expect(await opensAgain('i1')).toEqual(reopened)
    await clock.advance(SETTLED_MS * 2)
    expect(w.sent).toHaveLength(switchAt === 'before-submit' ? 0 : 1)
    await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
    await promptIn($, 'session-2')
    await $.session.end({ reason: 'resume', sessionId: 'session-2', resume: { id: 'session-2' } })
    await promptIn($, 'session-1')
    await clock.settle()
    await clock.advance(SETTLED_MS * 2)
    expect(w.sent).toHaveLength(switchAt === 'before-submit' ? 0 : 1)
    expect(await opensAgain('i2')).toEqual(reopened)
  })

for (const elapsed of [SETTLED_MS / 2, SETTLED_MS * 2])
  test(`unloading before Undo ends leaves one Done notification for a load after ${elapsed}ms`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.paneState = { isShown: true, isFocused: true }
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await $.tool.call({ tool: 'mcp__inbox__record', kind: 'task', ask: 'Check the preview' })
    await clock.settle()
    const pane = await $.ui.mount(PANE)
    await selectRow(pane, 'i1')
    await clock.advance(PRESS_GUARD_MS)
    await pane.press({ key: 'done-i1' })
    await clock.settle()
    expect(await pane.find({ key: 'undo-i1' })).toBeDefined()
    await $.session.end({ reason: 'unload', sessionId: 'session-1' } as never)
    await clock.advance(elapsed)
    expect(w.sent).toEqual([])
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await clock.settle()
    if (elapsed < SETTLED_MS) expect(w.sent).toEqual([])
    await clock.advance(SETTLED_MS * 2)
    expect(w.sent).toEqual(['Done: Check the preview'])
  })
