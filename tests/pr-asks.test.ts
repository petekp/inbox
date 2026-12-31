import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { closeItem } from '../core/domain/ledger-close'
import { cleanPr, comment, DAY, failing, MINUTE, passing, prAsksWorld, question } from './pr-asks-world'

const REF = 'acme/app#12'
const ROW = `work pr:${REF}: Work 12`
const MERGE_ROW = `merge pr:${REF}: Merge “Work 12”?`
const busy = (change = {}) =>
  cleanPr(12, { threads: [comment('r1'), comment('r2')], checks: [failing], reviewDecision: '', ...change })

const raised = () => {
  const w = prAsksWorld({ made: [REF] })
  w.turn()
  w.fetch([busy()])
  return w
}

test('two comments and a failed check make one row, once the agent has stopped and a fetch has read them since', () => {
  const w = prAsksWorld({ made: [REF] })
  w.start()
  w.fetch([busy()])
  expect(w.rows()).toEqual([])
  w.end()
  expect(w.rows()).toEqual([])
  w.fetch([busy()])
  expect(w.rows()).toEqual([ROW])
  expect(w.needs()).toHaveLength(3)
})

test('work the agent left running in the background holds the row back until it ends', () => {
  const w = prAsksWorld({ made: [REF] })
  w.start()
  w.end({ isWorkLeft: true })
  w.fetch([busy()])
  expect(w.rows()).toEqual([])
  w.turn()
  w.fetch([busy()])
  expect(w.rows()).toEqual([ROW])
})

test('a row that shows stays while the agent works, and leaves by itself once a fetch finds nothing left', () => {
  const w = raised()
  const { at } = w.read().ledger.items[0] ?? {}
  w.start()
  w.fetch([busy({ threads: [comment('r1')] })])
  expect(w.needs()).toHaveLength(3)
  w.end()
  w.fetch([busy({ threads: [comment('r1')] })])
  expect(w.needs()).toHaveLength(2)
  expect(w.read().ledger.items[0]?.at).toBe(at)
  w.fetch([cleanPr(12)])
  expect(w.rows()).toEqual([])
  expect(w.outcomes()).toEqual([`pr:${REF} update: Nothing left to do`])
})

test('a row leaves mid-turn when a fetch finds nothing left, and a comment on lines that changed since is nothing left', () => {
  const w = raised()
  w.start()
  w.fetch([busy({ checks: [passing], threads: [comment('r1', { isLinesChanged: true })] })])
  expect(w.rows()).toEqual([])
})

test('the PR of another person, one of another session, a draft and a closed one raise no row', () => {
  const w = prAsksWorld({ made: ['acme/app#3', 'acme/app#4'] })
  w.set(s => ({ ...s, ledger: { ...s.ledger, prs: [...s.ledger.prs, 'acme/app#1', 'acme/app#2'] } }))
  w.turn()
  w.fetch(
    [
      busy({ ref: 'acme/app#1', isYours: false }),
      busy({ ref: 'acme/app#2' }),
      busy({ ref: 'acme/app#3', isDraft: true }),
      busy({ ref: 'acme/app#4', state: 'CLOSED' }),
    ],
    'acme/app#1',
  )
  expect(w.rows()).toEqual([])
})

test('the PR of the branch raises a row though the session did not make it', () => {
  const w = prAsksWorld()
  w.turn()
  w.fetch([busy()], REF)
  expect(w.rows()).toEqual([ROW])
})

test('a dismissed row comes back only for something new, and then shows all that is left', async () => {
  const w = raised()
  await w.press({ id: `pr:${REF}`, action: 'dismiss' })
  expect(w.rows()).toEqual([])
  w.turn()
  w.fetch([busy()])
  expect(w.rows()).toEqual([])
  w.fetch([busy({ threads: [comment('r1'), comment('r2', { reply: comment('r3', { at: 9 }) })] })])
  expect(w.rows()).toEqual([ROW])
  expect(w.needs()).toHaveLength(3)
  w.fetch([busy({ threads: [comment('r1')] })])
  expect(w.rows()).toEqual([])
  expect(w.outcomes()).toEqual([`pr:${REF} dismissed: Dismissed`])
})

test('a dismissed check that passes and fails again is new, and one that only runs again is not', async () => {
  const w = prAsksWorld({ made: [REF] })
  const checked = (bucket: 'fail' | 'pending' | 'pass') => w.fetch([cleanPr(12, { checks: [{ ...failing, bucket }] })])
  w.turn()
  checked('fail')
  await w.press({ id: `pr:${REF}`, action: 'dismiss' })
  checked('pending')
  checked('fail')
  expect(w.rows()).toEqual([])
  checked('pass')
  checked('fail')
  expect(w.rows()).toEqual([ROW])
})

test('Undo brings a dismissed row back where it was', async () => {
  const w = raised()
  const before = w.read().ledger.items
  await w.press({ id: `pr:${REF}`, action: 'dismiss' })
  await w.press({ id: `pr:${REF}`, action: 'undo' })
  expect(w.read().ledger.items).toEqual(before)
})

test('a failed read keeps the row', () => {
  const w = raised()
  w.failRead(REF, 'gh failed')
  w.turn()
  w.failRead(REF, 'gh failed')
  expect(w.rows()).toEqual([ROW])
})

test('a PR ready to merge for a day asks for the merge, and a new commit starts the day again', () => {
  const w = prAsksWorld({ made: [REF] })
  w.turn()
  w.fetch([cleanPr(12)])
  w.wait(DAY - MINUTE)
  expect(w.rows()).toEqual([])
  w.fetch([cleanPr(12, { mergeable: 'UNKNOWN' })])
  w.wait(MINUTE)
  expect(w.rows()).toEqual([MERGE_ROW])
  w.fetch([cleanPr(12, { headSha: 'new' })])
  expect(w.rows()).toEqual([MERGE_ROW])
  w.fetch([cleanPr(12, { headSha: 'new', checks: [{ ...failing, bucket: 'pending' }] })])
  expect(w.rows()).toEqual([])
  w.fetch([cleanPr(12, { headSha: 'new' })])
  w.wait(DAY - MINUTE)
  expect(w.rows()).toEqual([])
  w.wait(MINUTE)
  expect(w.rows()).toEqual([MERGE_ROW])
  w.fetch([cleanPr(12, { state: 'MERGED' })])
  expect(w.rows()).toEqual([])
  expect(w.outcomes().at(-1)).toBe(`pr:${REF} update: Merged`)
})

test('an open question about the PR takes the place of its row, and its answer stands for that commit', () => {
  const w = prAsksWorld({ made: [REF] })
  w.turn()
  w.fetch([cleanPr(12)])
  w.wait(DAY)
  expect(w.rows()).toEqual([MERGE_ROW])
  w.record(question('i1', 'Merge #12 now?'))
  expect(w.rows()).toEqual([])
  expect(w.outcomes()).toEqual([`pr:${REF} update: Replaced by a question`])
  w.set(s => ({ ...s, ledger: closeItem(s.ledger, 'i1', { how: 'answered', outcome: 'No' }, w.now()) }))
  expect(w.rows()).toEqual([])
  w.fetch([busy()])
  expect(w.rows()).toEqual([ROW])
})

test('a question about another PR leaves the row, and so does an open task that names it unless only the merge is left', () => {
  const w = raised()
  w.record(question('i1', 'Merge #99 now?'))
  w.record(question('i2', 'Read PR #12', { kind: 'task', options: [] }))
  expect(w.rows()).toEqual([ROW])
  w.fetch([cleanPr(12)])
  w.wait(DAY)
  expect(w.rows()).toEqual([])
})

const ORDER = ['acme/app#1', 'acme/app#2', 'acme/app#3']
const ranked = (order = ORDER) => {
  const w = prAsksWorld({ made: ORDER })
  w.set(s => ({
    ...s,
    ledger: {
      ...s.ledger,
      prOrder: { refs: order, label: 'Merge in this order', why: '', statuses: {}, dismissed: [], by: 'Claude', at: 1 },
    },
  }))
  w.turn()
  w.fetch(order.map((_, n) => cleanPr(n + 1)))
  w.wait(DAY)
  return w
}

test('PRs with a merge order make one row, which keeps what is left as each merges', () => {
  const w = ranked()
  expect(w.rows()).toEqual(['order pr:merge-order: Merge these 3 PRs in this order?'])
  expect(w.read().ledger.items[0]?.prAsk?.refs).toEqual(ORDER)
  w.fetch([cleanPr(1, { state: 'MERGED' })])
  expect(w.rows()).toEqual(['order pr:merge-order: Merge these 2 PRs in this order?'])
  w.fetch([cleanPr(2, { state: 'MERGED' })])
  expect(w.rows()).toEqual(['order pr:merge-order: Merge “Work 3”?'])
  w.fetch([cleanPr(3, { state: 'MERGED' })])
  expect(w.rows()).toEqual([])
  expect(w.outcomes()).toEqual(['pr:merge-order update: Merged'])
})

test('a PR of a merge order that has a failed check gets its own row too, and holds the order back when it is first', () => {
  const w = ranked()
  w.fetch([cleanPr(2, { checks: [failing] })])
  expect(w.rows()).toEqual(['order pr:merge-order: Merge these 3 PRs in this order?', 'work pr:acme/app#2: Work 2'])
  w.fetch([cleanPr(1, { checks: [failing] })])
  expect(w.rows()).toEqual(['work pr:acme/app#2: Work 2', 'work pr:acme/app#1: Work 1'])
})

test('settling again changes nothing', () => {
  const w = raised()
  const { ledger } = w.read()
  w.wait(0)
  expect(w.read().ledger).toEqual(ledger)
})
