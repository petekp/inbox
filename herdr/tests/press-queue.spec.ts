import { expect, test } from 'bun:test'

import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { NO_HOLDS } from '../../core/view/timing'
import type { SessionView } from '../../core/view/session-view'
import type { Delivery, LocalResult, PressKind } from '../../types'
import type { SettledOutcome } from '../../core/view/ui-controller-types'
import type { LastPress } from '../../core/remote/herdr-read'
import { GIVE_UP_MS } from '../src/out'
import { PressQueue } from '../src/press-queue'
import { HERDR_LOOK, keptQueues } from '../src/controller'
import { MAX_KEPT_UI, freshUi } from '../../core/view/ui-controller-types'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { readSession } from '../../core/remote/herdr-read'
import { emptySession } from '../../core/view/session-files'
import { READ_LEASE_MS } from '../src/reads'
import type { PressTarget, QueueIo } from '../src/press-queue'
import { AGENT, NOW, demoScreen } from './fixtures'

function fakeIo(overrides: Partial<QueueIo> = {}) {
  const files = new Map<string, string>()
  const woken: [string, string][] = []
  const clock = { now: NOW }
  const io: QueueIo = {
    now: () => clock.now,
    random: () => 0.5,
    write: async (path, text) => (files.set(path, text), null),
    isGone: async path => !files.has(path),
    claim: async path => files.delete(path),
    wake: async (terminal, pressId) => void woken.push([terminal, pressId]),
    ...overrides,
  }
  return { io, files, woken, clock }
}

const { view } = demoScreen()
const rowId = view.needsYou.questions[0]!.id
const target: PressTarget = {
  appHome: '/app',
  sessionId: 's1',
  terminal: 't9',
  view,
  holds: NO_HOLDS,
  projectFolder: '/w',
  machine: null,
  when: [],
  agent: AGENT,
  isNotTakingPresses: false,
}
const open = [{ kind: 'open' as const, target: '/w/plan.md', name: 'plan.md' }]
const opts = (label: string, kind: PressKind | null, uiPressId: number) => ({ effects: [], label, kind, uiPressId })

const NEVER = { after: () => ({ cancel: () => undefined }) }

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
  expect(queue.takeEnded()).toEqual([
    {
      uiPressId: 2,
      outcome: { error: 'the last press of this button has not finished.', note: null, isUnconfirmed: false },
    },
  ])
  const reply = queue.send(target, { action: 'type', id: rowId, text: 'hi' }, { ...opts('Send', null, 3), reply: 'hi' })
  expect(reply.is).toBe('sent')
  expect(queue.outs[1]?.behind).toBe(queue.outs[0]?.pressId)
  expect(new PressQueue(fakeIo().io).send(null, { action: 'done', id: rowId }, opts('Done', 'mark', 1)).is).toBe(
    'refused',
  )
})

test('while the session is not taking presses, a press is refused at once and writes nothing, and an open the look runs itself still runs', async () => {
  const { io, files } = fakeIo()
  const queue = new PressQueue(io)
  const notTaking = { ...target, isNotTakingPresses: true }
  expect(queue.send(notTaking, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 1)).is).toBe('refused')
  expect(queue.lines[rowId]?.text).toBe(`Not sent: ${AGENT} isn't picking up what you press here.`)
  expect(files.size).toBe(0)
  const opened = queue.send(
    notTaking,
    { action: 'done', id: rowId },
    { ...opts('Open plan', 'local', 2), effects: open },
  )
  expect(opened.is).toBe('sent')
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
  expect(queue.takeEnded()).toEqual([])
  lost.clock.now = NOW + READ_LEASE_MS
  bounds.forEach(b => b.fire())
  await next
  expect(queue.outs).toEqual([])
  expect(queue.takeEnded().map(e => e.uiPressId)).toEqual([1])
  answerStuck(false)
  await stuck
  expect(queue.outs).toEqual([])
  expect(queue.takeEnded()).toEqual([])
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
  expect(queue.takeEnded().map(e => [e.uiPressId, e.outcome.error])).toEqual([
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
  expect(held.takeEnded()).toEqual([])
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
  const sent = queue.send(target, typed, { ...opts('Send', null, uiPressId), reply: REPLY })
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
    expect({ outs: queue.outs.length, ended: queue.takeEnded() }).toEqual({
      outs: 0,
      ended: [{ uiPressId: 7, outcome }],
    })
  }
})

test('a reply whose file no host took waits, even once the host answers a later press', async () => {
  const queue = new PressQueue(fakeIo().io)
  const pressId = await sendReply(queue)
  await queue.settle(view, { id: `${pressId}~`, outcome: 'applied' }, AGENT, NEVER)
  expect({ outs: queue.outs.map(o => o.pressId), ended: queue.takeEnded() }).toEqual({ outs: [pressId], ended: [] })
})

test('a reply whose file could not be written ends refused, with the reason on its row', async () => {
  const unwritten = new PressQueue(fakeIo({ write: async () => 'the disk is full' }).io)
  await sendReply(unwritten, 3)
  expect([unwritten.isAwaiting(), unwritten.holdsPresses()]).toEqual([false, true])
  const [ended] = unwritten.takeEnded()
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
  expect(queue.takeEnded().map(e => e.uiPressId)).toEqual([4])
  expect(queue.lines[rowId]?.tone).toBe('error')
  expect(queue.send(target, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 5)).is).toBe('sent')
})

test('a press the host refused ends with the host’s reason on its row', async () => {
  const queue = new PressQueue(taken())
  const pressId = await sendReply(queue, 4)
  const why = 'This changed before your press. Nothing was sent.'
  await queue.settle(view, { id: pressId, outcome: 'refused', why }, AGENT, NEVER)
  expect({ line: queue.lines[rowId], ended: queue.takeEnded() }).toEqual({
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
  await sendReply(queue, 10)
  clock.now = NOW + GIVE_UP_MS + 1
  const firstSettle = queue.settle(view, null, AGENT, NEVER)
  await Promise.resolve()
  await Promise.resolve()
  expect(claimCalls).toBe(1)
  expect(queue.isAwaiting()).toBe(true)
  expect(queue.holdsPresses()).toBe(true)
  const blocked = queue.send(target, { action: 'type', id: rowId, text: 'again' }, opts('Send', null, 11))
  expect(blocked.is).toBe('refused')
  const secondSettle = queue.settle(view, null, AGENT, NEVER)
  resolveClaim(true)
  await Promise.all([firstSettle, secondSettle])
  expect(claimCalls).toBe(1)
  expect(queue.isAwaiting()).toBe(false)
  expect(queue.takeEnded().map(e => e.uiPressId)).toEqual([11, 10])
  expect(queue.holdsPresses()).toBe(false)
})

test('a left session keeps its queue while a Copy result waits for its banner, among the sessions shown most recently, until a read says its host takes presses', () => {
  const copied = (id: string) => {
    const queue = new PressQueue(fakeIo().io)
    queue.copies.copy(
      { is: 'copy', id, text: `claude --resume ${id}`, name: 'the command' },
      { write_to_clipboard: () => undefined, notify: () => undefined },
    )
    return queue
  }
  const leftAt = (shownAt: number) => ({ ui: freshUi(HERDR_LOOK), shownAt })
  const s1 = copied('s1')
  const recent = Array.from({ length: MAX_KEPT_UI }, (_, i) => `r${i}`)
  const queues = { s1, ...Object.fromEntries(recent.map(id => [id, copied(id)])) }

  expect(Object.keys(keptQueues(queues, { s1: leftAt(NOW) }))).toContain('s1')
  const shownSince = Object.fromEntries(recent.map((id, i) => [id, leftAt(NOW + i + 1)]))
  expect(Object.keys(keptQueues(queues, { s1: leftAt(NOW), ...shownSince }))).not.toContain('s1')

  const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW }
  s1.copies.took(readSession(JSON.stringify(herdrEnvelope(source, emptySession()))))
  expect(Object.keys(keptQueues({ s1 }, { s1: leftAt(NOW) }))).toEqual([])
})
