import { expect, test } from 'bun:test'

import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { SETTLED_MS } from '../../core/view/timing'
import type { SessionView } from '../../core/view/session-view'
import type { Delivery, LocalResult } from '../../types'
import type { SettledOutcome } from '../../core/view/ui-controller-types'
import type { LastPress } from '../../core/remote/herdr-read'
import { GIVE_UP_MS } from '../src/out'
import { PressQueue } from '../src/press-queue'
import { READ_LEASE_MS } from '../src/reads'
import { AGENT, NOW } from './fixtures'
import { NEVER, NO_TARGET, endedOf, fakeIo, open, opts, rowId, target, view } from './queue-fixtures'

test('a press is refused, with the reason on its row, when its own button has a press out or there is no session', () => {
  const queue = new PressQueue(fakeIo().io)
  expect(queue.send(target, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 1)).is).toBe('sent')
  const again = queue.send(target, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 2))
  expect(again.is).toBe('refused')
  expect(queue.lines[rowId]).toEqual({
    text: 'Not sent: the last press of this button has not finished.',
    tone: 'error',
    source: { is: 'notSent', reason: 'the last press of this button has not finished.', retry: null },
  })
  expect(queue.outs.length).toBe(1)
  expect(endedOf(queue)).toEqual([
    {
      uiPressId: 2,
      outcome: { error: 'the last press of this button has not finished.', note: null, isUnconfirmed: false },
    },
  ])
  const reply = queue.send(
    target,
    { action: 'type', id: rowId, text: 'hi' },
    { ...opts('Send', null, 3), reply: { text: 'hi' } },
  )
  expect(reply.is).toBe('sent')
  expect(queue.outs[1]?.behind).toBe(queue.outs[0]?.pressId)
  expect(new PressQueue(fakeIo().io).send(NO_TARGET, { action: 'done', id: rowId }, opts('Done', 'mark', 1)).is).toBe(
    'refused',
  )
})

test('while the session is not taking presses, a press is refused at once and writes nothing, and an open the look runs itself still runs', async () => {
  const { io, files, clock } = fakeIo()
  const queue = new PressQueue(io)
  const notTaking = { ...target, isNotTakingPresses: true }
  expect(queue.send(notTaking, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 1)).is).toBe('refused')
  expect(queue.lines[rowId]?.text).toBe(`Not sent: ${AGENT} isn't picking up what you press here.`)
  expect(files.size).toBe(0)
  endedOf(queue)
  const press = { action: 'done' as const, id: rowId }
  const opened = queue.send(notTaking, press, { ...opts('Open plan', 'local', 2), effects: open })
  if (opened.is !== 'sent') throw new Error('refused')
  await opened.finish(
    async (_effects, pending): Promise<LocalResult> => ({ ...pending, state: 'done' }),
    () => undefined,
  )
  expect(files.size).toBe(0)
  expect(queue.isAwaiting()).toBe(false)
  expect(queue.lines[rowId]?.source.is).toBe('local')
  expect(queue.lines[rowId]?.tone).toBe('muted')
  expect(endedOf(queue)).toEqual([{ uiPressId: 2, outcome: { error: null, note: null, isUnconfirmed: false } }])
  expect(queue.fadesAt()).toBe(NOW + SETTLED_MS)
  clock.now = NOW + SETTLED_MS
  queue.fade()
  expect(queue.lines[rowId]?.text).toBe(`Not sent: ${AGENT} isn't picking up what you press here.`)
  expect(queue.fadesAt()).toBeNull()
  expect(queue.send(notTaking, press, { ...opts('Open plan', 'local', 3), effects: open }).is).toBe('sent')
})

test('a read leaves an open that is still running out, so it ends once, with how it ran', async () => {
  const queue = new PressQueue(fakeIo().io)
  const notTaking = { ...target, isNotTakingPresses: true }
  const opened = queue.send(
    notTaking,
    { action: 'done', id: rowId },
    { ...opts('Open plan', 'local', 1), effects: open },
  )
  if (opened.is !== 'sent') throw new Error('refused')
  let release = () => {}
  const running = opened.finish(
    async (_effects, pending): Promise<LocalResult> => {
      await new Promise<void>(resolve => (release = resolve))
      return { ...pending, state: 'failed', parts: pending.parts.map(p => ({ ...p, error: 'No such file' })) }
    },
    () => undefined,
  )
  const answered = { ...view, needsYou: { ...view.needsYou, questions: view.needsYou.questions.slice(1) } }
  await queue.settle(answered, null, AGENT, NEVER)
  expect(endedOf(queue)).toEqual([])
  expect(queue.outs).toHaveLength(1)
  release()
  await running
  expect(endedOf(queue)).toEqual([
    { uiPressId: 1, outcome: { error: 'No such file', note: null, isUnconfirmed: false } },
  ])
  expect(queue.lines[rowId]?.tone).toBe('error')
})

test('an open still running at the give-up time ends with the next read, and ends nothing and writes nothing when it returns', async () => {
  const { io, files, clock } = fakeIo()
  const queue = new PressQueue(io)
  const opened = queue.send(target, { action: 'done', id: rowId }, { ...opts('Open plan', 'local', 1), effects: open })
  if (opened.is !== 'sent') throw new Error('refused')
  let release = () => {}
  const running = opened.finish(
    async (_effects, pending): Promise<LocalResult> => {
      await new Promise<void>(resolve => (release = resolve))
      return { ...pending, state: 'done' }
    },
    () => undefined,
  )
  const answered = { ...view, needsYou: { ...view.needsYou, questions: view.needsYou.questions.slice(1) } }
  clock.now = NOW + GIVE_UP_MS
  await queue.settle(answered, null, AGENT, NEVER)
  expect(queue.outs).toHaveLength(0)
  expect(endedOf(queue)).toHaveLength(1)
  release()
  await running
  expect([endedOf(queue), files.size, queue.outs.length]).toEqual([[], 0, 0])
})

test('a press whose end no one will take keeps none, while other presses keep theirs', async () => {
  const { io, files } = fakeIo()
  const queue = new PressQueue(io)
  const other = view.needsYou.questions[1]?.id
  if (other === undefined) throw new Error('the demo has one question')
  for (const [id, uiPressId] of [
    [rowId, 1],
    [other, 2],
  ] as const) {
    const sent = queue.send(target, { action: 'discuss', id }, opts('Discuss', 'talk', uiPressId))
    if (sent.is !== 'sent') throw new Error('refused')
    await sent.finish(
      async (_e, pending) => pending,
      () => undefined,
    )
  }
  queue.forget('session', 1)
  files.clear()
  const answered = { ...view, needsYou: { ...view.needsYou, questions: view.needsYou.questions.slice(2) } }
  const last = queue.outs.find(o => o.uiPressId === 2)
  if (last === undefined) throw new Error('the second press is not out')
  await queue.settle(answered, { id: last.pressId, outcome: 'applied' }, AGENT, NEVER)
  expect(endedOf(queue).map(e => e.uiPressId)).toEqual([2])
})

test('an open no host took by the give-up time ends with how it ran, and not as an error', async () => {
  const lost = fakeIo({ isGone: async () => false })
  const queue = new PressQueue(lost.io)
  const sent = queue.send(target, { action: 'done', id: rowId }, { ...opts('Open plan', 'local', 1), effects: open })
  if (sent.is !== 'sent') throw new Error('refused')
  await sent.finish(
    async (_effects, pending): Promise<LocalResult> => ({ ...pending, state: 'done' }),
    () => undefined,
  )
  lost.clock.now = NOW + GIVE_UP_MS
  await queue.settle(view, null, AGENT, NEVER)
  expect(queue.outs).toEqual([])
  expect(queue.lines[rowId]?.source.is).toBe('local')
  expect(endedOf(queue)).toEqual([{ uiPressId: 1, outcome: { error: null, note: null, isUnconfirmed: false } }])
})

test('a press shows its own opens’ result at once, then writes its file with it and wakes the session file’s terminal', async () => {
  const { io, files, woken, clock } = fakeIo()
  const queue = new PressQueue(io)
  const sent = queue.send(target, { action: 'done', id: rowId }, { ...opts('Open plan', 'local', 1), effects: open })
  if (sent.is !== 'sent') throw new Error('refused')
  const drawn: (string | undefined)[] = []
  await sent.finish(
    async (_effects, pending): Promise<LocalResult> => {
      clock.now = NOW + GIVE_UP_MS * 2
      return { ...pending, state: 'done' }
    },
    () => drawn.push(queue.outs[0]?.result?.state),
  )
  expect(drawn).toEqual(['done'])
  const [out] = queue.outs
  expect(out?.result?.state).toBe('done')
  const file = pressFile([...files.values()][0]!)
  expect(file.ok && isPressFile(file.file) && file.file.result).toEqual({
    error: null,
    parts: [{ kind: 'open', name: 'plan.md', isCommand: false }],
  })
  expect(woken).toEqual([['t9', out!.pressId]])
  await queue.settle(view, null, AGENT, NEVER)
  expect(queue.outs).toEqual([out!])
})

test('a settle that never ends holds the next one back only until its lease ends, and changes nothing if it ends after', async () => {
  const lost = fakeIo()
  let answerStuck: (isGone: boolean) => void = () => undefined
  let checks = 0
  const queue = new PressQueue({
    ...lost.io,
    isGone: path => ((checks += 1) === 1 ? new Promise(done => (answerStuck = done)) : lost.io.isGone(path)),
  })
  const bounds: { ms: number; fire: () => void }[] = []
  const timer = { after: (ms: number, fire: () => void) => (bounds.push({ ms, fire }), { cancel: () => undefined }) }
  const sent = queue.send(target, { action: 'done', id: rowId }, opts('Done', 'mark', 1))
  if (sent.is !== 'sent') throw new Error('refused')
  await sent.finish(
    async (_e, pending) => pending,
    () => undefined,
  )
  const stuck = queue.settle(view, null, AGENT, NEVER)
  await new Promise(resolve => setTimeout(resolve, 0))
  lost.clock.now = NOW + 1_000
  const next = queue.settle(view, null, AGENT, timer)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(bounds.map(b => b.ms)).toEqual([READ_LEASE_MS - 1_000])
  expect(endedOf(queue)).toEqual([])
  lost.clock.now = NOW + READ_LEASE_MS
  bounds.forEach(b => b.fire())
  await next
  expect(queue.outs).toEqual([])
  expect(endedOf(queue).map(e => e.uiPressId)).toEqual([1])
  answerStuck(false)
  await stuck
  expect(queue.outs).toEqual([])
  expect(endedOf(queue)).toEqual([])
})

test('a claim that returns after a newer read ended its press ends nothing more', async () => {
  const lost = fakeIo()
  let finishClaim: (isClaimed: boolean) => void = () => undefined
  let claims = 0
  const queue = new PressQueue({
    ...lost.io,
    claim: path => ((claims += 1) > 1 ? lost.io.claim(path) : new Promise(done => (finishClaim = done))),
  })
  const bounds: { fire: () => void }[] = []
  const timer = { after: (_ms: number, fire: () => void) => (bounds.push({ fire }), { cancel: () => undefined }) }
  const sent = queue.send(target, { action: 'done', id: rowId }, opts('Done', 'mark', 1))
  if (sent.is !== 'sent') throw new Error('refused')
  await sent.finish(
    async (_e, pending) => pending,
    () => undefined,
  )
  lost.clock.now = NOW + GIVE_UP_MS
  const slow = queue.settle(view, null, AGENT, NEVER)
  await new Promise(resolve => setTimeout(resolve, 0))
  lost.files.clear()
  lost.clock.now = NOW + GIVE_UP_MS + READ_LEASE_MS
  const next = queue.settle(view, null, AGENT, timer)
  await new Promise(resolve => setTimeout(resolve, 0))
  bounds.forEach(b => b.fire())
  await next
  finishClaim(true)
  await slow
  expect(endedOf(queue).map(e => e.uiPressId)).toEqual([1])
  expect(queue.lines[rowId]?.text).toBe('Not confirmed: Done')
})

test('a press whose file is not yet written is not taken and does not give up', async () => {
  const { io, clock } = fakeIo()
  const queue = new PressQueue(io)
  const sent = queue.send(target, { action: 'done', id: rowId }, { ...opts('Open plan', 'local', 1), effects: open })
  if (sent.is !== 'sent') throw new Error('refused')
  let finishOpen = () => undefined as void
  const finishing = sent.finish(
    (_effects, pending) => new Promise(done => (finishOpen = () => done({ ...pending, state: 'done' }))),
    () => undefined,
  )
  clock.now = NOW + GIVE_UP_MS * 2
  await queue.settle(view, null, AGENT, NEVER)
  expect(queue.outs.map(o => [o.isWritten, o.isTaken])).toEqual([[false, false]])
  finishOpen()
  await finishing
  expect(queue.outs[0]?.isWritten).toBe(true)
})

test('at the give-up time the look takes back a press no host took, and one a host took meanwhile waits as taken', async () => {
  const lost = fakeIo()
  const queue = new PressQueue(lost.io)
  const sent = queue.send(target, { action: 'done', id: rowId }, opts('Done', 'mark', 1))
  if (sent.is === 'sent')
    await sent.finish(
      async (_e, pending) => pending,
      () => undefined,
    )
  lost.clock.now = NOW + GIVE_UP_MS
  await queue.settle(view, null, AGENT, NEVER)
  expect(lost.files.size).toBe(0)
  expect(queue.outs).toEqual([])
  expect(queue.lines[rowId]?.text).toBe(`Not sent: ${AGENT} didn't pick this up within 15 seconds.`)
  expect(endedOf(queue).map(e => [e.uiPressId, e.outcome.error])).toEqual([
    [1, `${AGENT} didn't pick this up within 15 seconds.`],
  ])

  const raced = fakeIo({ isGone: async () => false, claim: async () => false })
  const held = new PressQueue(raced.io)
  const pressed = held.send(target, { action: 'done', id: rowId }, opts('Done', 'mark', 1))
  if (pressed.is === 'sent')
    await pressed.finish(
      async (_e, pending) => pending,
      () => undefined,
    )
  raced.clock.now = NOW + GIVE_UP_MS
  await held.settle(view, null, AGENT, NEVER)
  expect(held.outs.map(o => [o.isTaken, o.waitingSince])).toEqual([[true, NOW + GIVE_UP_MS]])
  expect(held.lines).toEqual({})
  expect(endedOf(held)).toEqual([])
})

test('a press written while its machine could not be reached waits its full time again once the machine answers', async () => {
  const { io, files, clock } = fakeIo()
  const queue = new PressQueue(io)
  const sent = queue.send(target, { action: 'done', id: rowId }, opts('Done', 'mark', 1))
  if (sent.is === 'sent')
    await sent.finish(
      async (_e, pending) => pending,
      () => undefined,
    )
  clock.now = NOW + GIVE_UP_MS * 4
  queue.restartWaits()
  await queue.settle(view, null, AGENT, NEVER)
  expect(files.size).toBe(1)
  expect(queue.outs.map(o => [o.isTaken, o.waitingSince])).toEqual([[false, NOW + GIVE_UP_MS * 4]])
  clock.now = NOW + GIVE_UP_MS * 5
  await queue.settle(view, null, AGENT, NEVER)
  expect(files.size).toBe(0)
  expect(queue.outs).toEqual([])
})

const REPLY = 'Call it hello'
const typed = { action: 'type' as const, id: rowId, text: REPLY }

async function sendReply(queue: PressQueue, uiPressId = 1) {
  const sent = queue.send(target, typed, { ...opts('Send', null, uiPressId), reply: { text: REPLY } })
  if (sent.is !== 'sent') throw new Error('refused')
  const pressId = queue.outs.at(-1)!.pressId
  await sent.finish(
    async (_e, pending) => pending,
    () => undefined,
  )
  return pressId
}

const replied = (delivery: Delivery): SessionView => ({
  ...view,
  lastActions: {
    ...view.lastActions,
    [rowId]: { kind: 'talk', action: 'type', text: 'Send', reply: REPLY, at: NOW + 50, delivery },
  },
})
const taken = () => fakeIo({ isGone: async () => true }).io

test('the host’s answer to a reply ends it as applied, stale or failed, for the shared controller', async () => {
  const answers: [SessionView, (pressId: string) => LastPress, SettledOutcome][] = [
    [
      replied({ state: 'arrived' }),
      id => ({ id, outcome: 'applied' }),
      { error: null, note: null, isUnconfirmed: false },
    ],
    [
      replied({ state: 'queued', message: REPLY }),
      id => ({ id, outcome: 'stale' }),
      { error: null, note: 'stale', isUnconfirmed: false },
    ],
    [
      replied({ state: 'failed', reason: 'the session refused it' }),
      id => ({ id, outcome: 'applied' }),
      { error: 'the session refused it', note: null, isUnconfirmed: false },
    ],
    [
      replied({ state: 'unconfirmed', message: REPLY }),
      id => ({ id, outcome: 'applied' }),
      { error: null, note: null, isUnconfirmed: true },
    ],
  ]
  for (const [shown, last, outcome] of answers) {
    const queue = new PressQueue(taken())
    const pressId = await sendReply(queue, 7)
    await queue.settle(shown, last(pressId), AGENT, NEVER)
    expect({ outs: queue.outs.length, ended: endedOf(queue) }).toEqual({
      outs: 0,
      ended: [{ uiPressId: 7, outcome }],
    })
  }
})

test('a reply whose file no host took waits, even once the host answers a later press', async () => {
  const queue = new PressQueue(fakeIo().io)
  const pressId = await sendReply(queue)
  await queue.settle(view, { id: `${pressId}~`, outcome: 'applied' }, AGENT, NEVER)
  expect({ outs: queue.outs.map(o => o.pressId), ended: endedOf(queue) }).toEqual({ outs: [pressId], ended: [] })
})

test('a reply whose file could not be written ends refused, with the reason on its row', async () => {
  const unwritten = new PressQueue(fakeIo({ write: async () => 'the disk is full' }).io)
  await sendReply(unwritten, 3)
  expect([unwritten.isAwaiting(), unwritten.holdsPresses()]).toEqual([false, true])
  const [ended] = endedOf(unwritten)
  expect(unwritten.holdsPresses()).toBe(false)
  expect({ id: ended?.uiPressId, isError: ended?.outcome.error !== null, line: unwritten.lines[rowId]?.tone }).toEqual({
    id: 3,
    isError: true,
    line: 'error',
  })
})

test('an open whose press file Herdr refuses to write ends refused, so its row takes presses again', async () => {
  const refusing = fakeIo({
    write: () => {
      throw new Error("a HostModule's async function exceeded the per-runtime outstanding host task limit of 1024")
    },
  })
  const queue = new PressQueue(refusing.io)
  const sent = queue.send(target, { action: 'done', id: rowId }, { ...opts('Open plan', 'local', 4), effects: open })
  if (sent.is !== 'sent') throw new Error('refused')
  await sent.finish(
    async (_effects, pending) => ({ ...pending, state: 'done' }),
    () => {},
  )
  expect(queue.outs).toEqual([])
  expect(endedOf(queue).map(e => e.uiPressId)).toEqual([4])
  expect(queue.lines[rowId]?.tone).toBe('error')
  expect(queue.send(target, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 5)).is).toBe('sent')
})

test('a press the host refused ends with the host’s reason on its row', async () => {
  const queue = new PressQueue(taken())
  const pressId = await sendReply(queue, 4)
  const why = 'This changed before your press. Nothing was sent.'
  await queue.settle(view, { id: pressId, outcome: 'refused', why }, AGENT, NEVER)
  expect({ line: queue.lines[rowId], ended: endedOf(queue) }).toEqual({
    line: { text: why, tone: 'error', source: { is: 'notSent', reason: why, retry: null } },
    ended: [{ uiPressId: 4, outcome: { error: why, note: null, isUnconfirmed: false } }],
  })
})

test('a press being claimed in settle blocks a second press of its button and keeps awaiting until claim settles', async () => {
  let resolveClaim!: (claimed: boolean) => void
  let claimCalls = 0
  const { io, clock } = fakeIo({
    claim: () => {
      claimCalls++
      return new Promise<boolean>(done => (resolveClaim = done))
    },
  })
  const queue = new PressQueue(io)
  const discuss = { action: 'discuss' as const, id: rowId }
  const sent = queue.send(target, discuss, opts('Discuss', 'talk', 10))
  if (sent.is !== 'sent') throw new Error('refused')
  await sent.finish(
    async (_e, pending) => pending,
    () => undefined,
  )
  clock.now = NOW + GIVE_UP_MS + 1
  const firstSettle = queue.settle(view, null, AGENT, NEVER)
  await Promise.resolve()
  await Promise.resolve()
  expect(claimCalls).toBe(1)
  expect(queue.isAwaiting()).toBe(true)
  expect(queue.holdsPresses()).toBe(true)
  const blocked = queue.send(target, discuss, opts('Discuss', 'talk', 11))
  expect(blocked.is).toBe('refused')
  const secondSettle = queue.settle(view, null, AGENT, NEVER)
  resolveClaim(true)
  await Promise.all([firstSettle, secondSettle])
  expect(claimCalls).toBe(1)
  expect(queue.isAwaiting()).toBe(false)
  expect(endedOf(queue).map(e => e.uiPressId)).toEqual([11, 10])
  expect(queue.holdsPresses()).toBe(false)
})
