import { expect, test } from 'bun:test'

import type { RowPress } from '../../core/domain/presses'
import type { LocalResult } from '../../types'
import { NO_SESSION_PRS } from '../../core/domain/help-steps'
import { demoSession } from '../../core/view/demo'
import { pressed, savesLastAction } from '../../core/view/pressed'
import { GIVE_UP_MS } from '../src/out'
import { settleOuts } from '../src/settle-outs'
import { AGENT, NOW } from './fixtures'
import { PressQueue } from '../src/press-queue'
import { endedOf, fakeIo, NEVER, open, opts, outOn, rowId, target, view } from './queue-fixtures'

test('a press waits for a host to take its file, even once its row changed, and by the give-up time reads not confirmed if taken, else goes back', () => {
  const changed = outOn(rowId, { before: 'other' })
  expect(settleOuts([changed], view, null, NOW + 100)).toMatchObject({ outs: [changed], ended: [] })
  const changedTaken = settleOuts([outOn(rowId, { before: 'other', isTaken: true })], view, null, NOW + GIVE_UP_MS)
  expect(changedTaken.ended.map(e => e.outcome.isUnconfirmed)).toEqual([false])
  const unwritten = outOn(rowId, { isWritten: false, waitingSince: null, isTaken: true })
  expect(settleOuts([unwritten], view, null, NOW + GIVE_UP_MS * 2).outs).toEqual([unwritten])
  expect(settleOuts([outOn(rowId, { isTaken: true })], view, null, NOW + 100).outs.length).toBe(1)
  const taken = settleOuts([outOn(rowId, { isTaken: true })], view, null, NOW + GIVE_UP_MS)
  expect(taken.lines[rowId]?.text).toBe('Not confirmed: Discuss')
  expect(taken.ended).toEqual([
    { sender: 'session', uiPressId: 5, outcome: { error: null, note: null, isUnconfirmed: true } },
  ])
  const lost = settleOuts([outOn(rowId)], view, null, NOW + GIVE_UP_MS)
  expect(lost.outs).toEqual([])
  expect(lost.toClaim.map(o => o.rowId)).toEqual([rowId])
})

test('the host’s last press ends the press it names, and a taken press older than it reads not confirmed at once', () => {
  const out = outOn(rowId)
  const applied = settleOuts([out], view, { id: out.pressId, outcome: 'applied' }, NOW + 100)
  expect(applied).toEqual({
    outs: [],
    lines: {},
    ended: [{ sender: 'session', uiPressId: 5, outcome: { error: null, note: null, isUnconfirmed: false } }],
    toClaim: [],
  })
  const stale = settleOuts([out], view, { id: out.pressId, outcome: 'stale' }, NOW + 100)
  expect(stale.ended.map(e => e.outcome.note)).toEqual(['stale'])
  expect(settleOuts([out], view, { id: 'p6', outcome: 'applied' }, NOW + 100).outs).toEqual([out])
  const taken = outOn(rowId, { isTaken: true, reply: { text: 'Call it hello' } })
  expect(settleOuts([taken], view, { id: 'p4', outcome: 'applied' }, NOW + 100).outs).toEqual([taken])
  const passed = settleOuts([taken], view, { id: 'p6', outcome: 'applied' }, NOW + 100)
  expect(passed.outs).toEqual([])
  expect(passed.lines[rowId]?.text).toBe('↳ Not confirmed: Call it hello')
})

test('a press ends applied once the host applied a press that waited behind it on its row, though no read said its file was taken', () => {
  const answer = outOn(rowId, { action: 'answer', label: 'Yes' })
  const undo = outOn(rowId, { pressId: 'p6', uiPressId: 6, action: 'undo', label: 'Undo', behind: 'p5' })
  const settled = settleOuts([answer, undo], view, { id: 'p6', outcome: 'applied' }, NOW + 100)
  expect(settled.outs).toEqual([])
  expect(settled.lines).toEqual({})
  expect(settled.ended.map(e => [e.uiPressId, e.outcome.isUnconfirmed])).toEqual([
    [5, false],
    [6, false],
  ])
})

test('a press whose open here has finished does not end stale while its file is still being written', () => {
  const writing = outOn(rowId, {
    before: 'other',
    isWritten: false,
    result: { state: 'done', parts: [], at: NOW },
    waitingSince: NOW,
  })
  expect(settleOuts([writing], view, null, NOW + GIVE_UP_MS).outs).toEqual([writing])
})

test('an unreported press that saves a last action ends applied only when its row holds a new one named for it, and else reads not confirmed', () => {
  const lastAtPress = view.lastActions[rowId]?.at ?? null
  const answer = outOn(rowId, { action: 'answer', label: 'Yes', isTaken: true, lastAtPress })
  const passed = { id: 'p6', outcome: 'applied' as const }
  const refused = settleOuts([{ ...answer, before: 'other' }], view, passed, NOW + 100)
  expect(refused.ended.map(e => e.outcome.isUnconfirmed)).toEqual([true])
  const answered = { kind: 'mark' as const, action: 'answer', text: 'Yes', at: NOW + 1 }
  const saved = { ...view, lastActions: { ...view.lastActions, [rowId]: answered } }
  const applied = settleOuts([answer], saved, passed, NOW + 100)
  expect(applied.ended.map(e => e.outcome.isUnconfirmed)).toEqual([false])
  const other = { ...answered, action: 'explain' }
  const otherPress = settleOuts(
    [answer],
    { ...view, lastActions: { ...view.lastActions, [rowId]: other } },
    passed,
    NOW,
  )
  expect(otherPress.ended.map(e => e.outcome.isUnconfirmed)).toEqual([true])
})

test('each press the look checks by its row’s last action saves one named for it at the press’s time, and Done, Dismiss and Undo save none', () => {
  const s = demoSession(NOW, AGENT)
  const question = s.ledger.items.find(i => i.kind === 'question' && i.options.length > 0)
  const finding = s.ledger.findings[0]
  if (question === undefined || finding === undefined) throw new Error('the demo has no question or finding')
  const option = question.options[0] ?? ''
  const ctx = {
    now: NOW + 5,
    turnsStarted: 0,
    sessionPrs: NO_SESSION_PRS,
    holdMs: 0,
    comparePage: '',
    compareInBackground: false,
  }
  const presses: RowPress[] = [
    { action: 'answer', id: question.id, option },
    { action: 'type', id: question.id, text: 'Yes' },
    { action: 'explain', id: question.id },
    { action: 'compare', id: question.id },
    { action: 'discuss', id: finding.id },
    { action: 'address', id: finding.id },
    { action: 'issue', id: finding.id },
    { action: 'type', id: finding.id, text: 'Go' },
  ]
  for (const p of presses) {
    expect(savesLastAction(p)).toBe(true)
    const r = pressed(s.ledger, undefined, p, ctx)
    const last = 'last' in r ? r.last : null
    expect(last && { action: last.action, at: last.at }).toEqual({ action: p.action, at: ctx.now })
  }
  const marks: RowPress[] = [
    { action: 'done', id: question.id },
    { action: 'dismiss', id: question.id },
    { action: 'undo', id: question.id },
  ]
  expect(marks.map(savesLastAction)).toEqual([false, false, false])
})

test('a stalled file write ends uncertain and a late completion cannot settle or wake it again', async () => {
  const write = Promise.withResolvers<null>()
  const { io, clock, woken } = fakeIo({ write: () => write.promise })
  const queue = new PressQueue(io)
  const sent = queue.send(target, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 1))
  if (sent.is !== 'sent') throw new Error('Expected a started press')
  const finishing = sent.finish(
    async (_effects, pending) => pending,
    () => undefined,
  )
  expect(queue.nextCheckAt()).not.toBeNull()
  clock.now += GIVE_UP_MS
  await queue.settle(view, null, AGENT, NEVER)
  expect(endedOf(queue).map(e => e.outcome.isUnconfirmed)).toEqual([true])
  write.resolve(null)
  await finishing
  expect([queue.outs, endedOf(queue), woken]).toEqual([[], [], []])
})

const FETCH_MS = 60_000

function fetchingOpen() {
  const fake = fakeIo()
  const queue = new PressQueue(fake.io)
  const sent = queue.send(target, { action: 'done', id: rowId }, { ...opts('Open plan', 'local', 1), effects: open })
  if (sent.is !== 'sent') throw new Error('refused')
  const fetched = Promise.withResolvers<LocalResult['state']>()
  let stepStarts: (withinMs: number) => void = () => undefined
  const finishing = sent.finish(
    async (_effects, pending, stillRunning) => {
      stepStarts = stillRunning
      stillRunning(FETCH_MS)
      return { ...pending, state: await fetched.promise }
    },
    () => undefined,
  )
  const arrive = (state: LocalResult['state'] = 'done') => (fetched.resolve(state), finishing)

  return { ...fake, queue, arrive, stepStarts: () => stepStarts(FETCH_MS) }
}

const discussed = { kind: 'talk' as const, action: 'discuss', text: 'Discuss', at: NOW + 1 }
const changedView = { ...view, lastActions: { ...view.lastActions, [rowId]: discussed } }

test('an open that waits for its file stays out past the give-up time, whatever else its host applies on its row', async () => {
  const { queue, clock, files, arrive } = fetchingOpen()
  clock.now = NOW + 1
  const later = queue.send(target, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 2))
  if (later.is !== 'sent') throw new Error('refused')
  await later.finish(
    async (_effects, pending) => pending,
    () => undefined,
  )
  const id = queue.outs[1]?.pressId
  if (id === undefined) throw new Error('the second press is not out')
  clock.now = NOW + FETCH_MS
  await queue.settle(changedView, { id, outcome: 'applied' }, AGENT, NEVER)
  expect(endedOf(queue).map(e => e.uiPressId)).toEqual([2])
  expect(queue.outs.map(o => [o.uiPressId, o.result])).toEqual([[1, null]])
  files.clear()
  await arrive()
  expect(queue.outs.map(o => [o.result?.state, o.isWritten])).toEqual([['done', true]])
  expect(files.size).toBe(1)
})

test('an open whose file never comes ends as failed once its wait is over, and one that comes after that says so', async () => {
  const { queue, clock, files, arrive } = fetchingOpen()
  expect(queue.nextCheckAt()).toBe(NOW + FETCH_MS + GIVE_UP_MS)
  clock.now = NOW + FETCH_MS + GIVE_UP_MS
  await queue.settle(view, null, AGENT, NEVER)
  expect(queue.outs).toEqual([])
  expect(endedOf(queue).map(e => e.outcome.error)).toEqual(['it did not finish within 75 seconds'])
  expect(queue.lines[rowId]?.tone).toBe('error')
  await arrive()
  expect(queue.lines[rowId]?.tone).toBe('muted')
  expect([queue.outs.length, files.size]).toEqual([0, 0])
})

test('an open that failed ends with its press, though another file of the same page is still being fetched', async () => {
  const { queue, arrive, stepStarts } = fetchingOpen()
  await arrive('failed')
  const id = queue.outs[0]?.pressId
  if (id === undefined) throw new Error('the press is not out')
  stepStarts()
  expect(queue.outs.map(o => o.opensUntil)).toEqual([null])
  await queue.settle(changedView, { id, outcome: 'applied' }, AGENT, NEVER)
  expect(queue.outs).toEqual([])
})
