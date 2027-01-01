import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { threadRowText } from '../core/view/pr-rows'
import { allRows, rowResultMark } from '../core/view/rows'
import { sessionView } from '../core/view/session-view'
import { closeItem } from '../core/domain/ledger-close'
import { MERGE_ASKED_AFTER_MS } from '../core/domain/pr-ask'
import type { PrOrder } from '../types'
import { cleanPr, comment, failing, MINUTE, prAsksWorld, question } from './pr-asks-world'

const REF = 'acme/app#12'
const NEXT_REF = 'acme/app#13'
const ID = `pr:${REF}`
const ROW = `work ${ID}: Work 12`
const FIX_ASK = 'Should I fix the failing check on #12?'
const failed = (change = {}) => cleanPr(12, { checks: [failing], reviewDecision: '', ...change })

const asked = (ask = FIX_ASK, pr = failed(), options = ['Yes', 'No']) => {
  const w = prAsksWorld({ made: [REF] })
  w.start()
  w.record(question('q1', ask, { at: w.now(), options }))
  w.end()
  w.fetch([pr])
  expect(w.rows()).toEqual([])
  return w
}

type World = ReturnType<typeof prAsksWorld>

const delivered = async (w: World) => {
  w.wait(MINUTE)
  await w.sent()
  return w.delivered.join('\n')
}

const answered = async (w: World, option: string) => {
  await w.press({ action: 'answer', id: 'q1', option })
  expect(w.rows()).toEqual([])
  await delivered(w)
  expect(w.rows()).toEqual([])
  w.start(w.delivered.at(-1))
  w.end()
}

test('no row asks for work the person just said Yes to, until the agent has worked on it and it still stands', async () => {
  const w = asked()
  await answered(w, 'Yes')
  w.fetch([failed({ checks: [cleanPr(12).checks[0] ?? failing] })])
  expect(w.rows()).toEqual([])
  w.fetch([failed()])
  expect(w.rows()).toEqual([ROW])
})

test('a No to a question about the failed check keeps the row away until the pull request needs something new', async () => {
  const w = asked()
  await answered(w, 'No')
  w.fetch([failed()])
  expect(w.rows()).toEqual([])
  w.fetch([failed({ threads: [comment('r1')] })])
  expect(w.rows()).toEqual([ROW])
})

test('a No to a question about the check says nothing of a comment that already waited', async () => {
  const w = asked(FIX_ASK, failed({ threads: [comment('r1')] }))
  await answered(w, 'No')
  w.fetch([failed({ threads: [comment('r1')] })])
  expect(w.rows()).toEqual([ROW])
})

test('a check the person said No to raises the row when it passed and failed again', async () => {
  const w = asked()
  await answered(w, 'No')
  w.fetch([failed()])
  w.fetch([cleanPr(12, { reviewDecision: '' })])
  w.fetch([failed()])
  expect(w.rows()).toEqual([ROW])
})

const COMMENTS_ASK = 'Should I address the comments on #12?'
const both = failed({ threads: [comment('r1')] })

for (const [ask, reply] of [
  ['How should I fix the failing check on #12?', "Don't mock the server, run a real one"],
  [FIX_ASK, 'No need to ask, just do it'],
  ['Can I ignore the failing check on #12?', 'No'],
  ['Can you check #12 on your phone?', 'No'],
  ['Should I clean up the docs in #12?', 'No'],
  ['Should I fix the failing checks on #12 and #13?', 'No, only #13'],
  ['Should I fix the failing checks on #12 and #13?', 'No'],
  ['Should I fix the build check on #12?', 'No'],
] as const)
  test(`the row still asks after "${ask}" is answered "${reply}"`, async () => {
    const w = asked(ask, both, [reply, 'Yes'])
    await answered(w, reply)
    w.fetch([both])
    expect(w.rows()).toEqual([ROW])
    expect(w.read().ledger.items.flatMap(i => i.prAsk?.dismissed ?? [])).toEqual([])
  })

test('the row still asks after a question about the check is dismissed', async () => {
  const w = asked()
  await w.press({ action: 'dismiss', id: 'q1' })
  w.wait(MINUTE)
  w.fetch([failed()])
  expect(w.rows()).toEqual([ROW])
})

test('a No to "the lint check" leaves the other failed checks on the row', async () => {
  const pr = failed({ checks: [failing, { ...failing, name: 'lint' }] })
  const w = asked('Do you want me to fix the lint check on PR #12?', pr)
  await answered(w, 'No')
  w.fetch([pr])
  expect(w.rows()).toEqual([ROW])
  w.fetch([{ ...pr, checks: pr.checks.slice(1) }])
  expect(w.rows()).toEqual([])
})

test('a No to the comments says nothing of one that came later, though no fetch came between', async () => {
  const w = asked(COMMENTS_ASK, both)
  await answered(w, 'No')
  const later = failed({ checks: [], threads: [comment('r1'), comment('r2')] })
  w.fetch([later])
  expect(w.rows()).toEqual([ROW])
  await w.press({ action: 'dismiss', id: ID })
  w.fetch([later])
  expect(w.rows()).toEqual([])
})

test('a typed No says nothing of a check first read after it, though the agent closed the question later', async () => {
  const w = asked(FIX_ASK, failed({ checks: [], threads: [comment('r1')] }))
  await w.press({ action: 'type', id: 'q1', text: 'No' })
  w.start(await delivered(w))
  w.fetch([both])
  w.set(s => ({ ...s, ledger: closeItem(s.ledger, 'q1', { how: 'answered', outcome: 'No' }, w.now()) }))
  w.end()
  w.fetch([failed()])
  expect(w.rows()).toEqual([ROW])
})

test('a No says nothing of a check that no fetch had read when the person answered', async () => {
  const w = prAsksWorld({ made: [REF] })
  w.start()
  w.record(question('q1', FIX_ASK, { at: w.now() }))
  w.end()
  await answered(w, 'No')
  w.fetch([failed()])
  expect(w.rows()).toEqual([ROW])
})

const ORDER: PrOrder = {
  refs: [REF, NEXT_REF],
  label: null,
  why: null,
  statuses: null,
  dismissed: [],
  by: 'agent',
  at: 0,
}

const ordered = () => {
  const w = prAsksWorld({ made: [REF, NEXT_REF] })
  w.turn()
  w.set(s => ({ ...s, ledger: { ...s.ledger, prOrder: { ...ORDER, at: w.now() } } }))
  w.fetch([cleanPr(12), cleanPr(13)])
  w.wait(MERGE_ASKED_AFTER_MS)
  w.fetch([cleanPr(12), cleanPr(13)])
  expect(w.rows()).toHaveLength(1)
  return w
}

const mergesIn = (text: string): string[] =>
  [...text.matchAll(/^Merge .*#(\d+).* into /gm)].map(([, number = '']) => number)

test('Merge all sends nothing while the agent has one merge of its order', async () => {
  for (const [action, ref, number] of [
    ['pr-merge-first', REF, '12'],
    ['pr-merge', REF, '12'],
    ['pr-merge', NEXT_REF, '13'],
  ] as const) {
    const w = ordered()
    await w.press({ action, ref })
    await delivered(w)
    await w.press({ action: 'pr-merge-order', ref: REF })
    expect(mergesIn(await delivered(w))).toEqual([number])
  }
})

test('Merge all keeps its whole order in one message after the first merge was refused', async () => {
  const w = ordered()
  const { deliver } = w.host
  w.host.deliver = async () => ({ state: 'rejected', reason: 'the session is closed' })
  await w.press({ action: 'pr-merge-first', ref: REF })
  await delivered(w)
  w.host.deliver = deliver
  await w.press({ action: 'pr-merge-order', ref: REF })
  await delivered(w)
  expect(w.delivered.map(mergesIn)).toEqual([['12', '13']])
})

test('Merge on the PRs tab sends nothing while the agent has it from Merge all', async () => {
  const w = ordered()
  await w.press({ action: 'pr-merge-order', ref: REF })
  await delivered(w)
  await w.press({ action: 'pr-merge', ref: NEXT_REF })
  expect(mergesIn(await delivered(w))).toEqual(['12', '13'])
})

test('Resolve conflicts, Fix and Address all on the PRs tab send nothing while the agent has them from the row', async () => {
  const w = prAsksWorld({ made: [REF] })
  w.turn()
  w.fetch([failed({ mergeable: 'CONFLICTING', threads: [comment('r1')] })])
  expect(w.needs()).toHaveLength(3)
  await w.press({ action: 'pr-fix-all', ref: REF })
  await delivered(w)
  await w.press({ action: 'pr-conflicts', ref: REF })
  await w.press({ action: 'pr-address-all', ref: REF })
  await delivered(w)
  expect(w.delivered).toHaveLength(1)
})

test('no merge row comes in the middle of a turn, also after Merge on the PRs tab', async () => {
  const w = prAsksWorld({ made: [REF] })
  w.turn()
  w.fetch([cleanPr(12)])
  w.wait(MERGE_ASKED_AFTER_MS - 10 * MINUTE)
  await w.press({ action: 'pr-merge', ref: REF })
  await delivered(w)
  w.start(w.delivered[0])
  w.wait(20 * MINUTE)
  w.fetch([cleanPr(12)])
  expect(w.rows()).toEqual([])
  w.end()
  expect(w.rows()).toEqual([])
  w.fetch([cleanPr(12)])
  expect(w.rows()).toHaveLength(1)
})

test('no row for a merge order comes while a message about its second pull request is on its way', async () => {
  const w = prAsksWorld({ made: [REF, NEXT_REF] })
  w.turn()
  w.set(s => ({ ...s, ledger: { ...s.ledger, prOrder: { ...ORDER, at: w.now() } } }))
  w.fetch([cleanPr(12), cleanPr(13)])
  await w.press({ action: 'pr-merge', ref: NEXT_REF })
  await delivered(w)
  w.wait(MERGE_ASKED_AFTER_MS)
  w.fetch([cleanPr(12), cleanPr(13)])
  expect(w.rows()).toEqual([])
  w.start(w.delivered[0])
  w.end()
  w.fetch([cleanPr(12), cleanPr(13)])
  expect(w.rows()).toHaveLength(1)
})

test('no row for a merge order comes in the middle of a turn', () => {
  const w = prAsksWorld({ made: [REF, NEXT_REF] })
  w.turn()
  w.set(s => ({ ...s, ledger: { ...s.ledger, prOrder: { ...ORDER, at: w.now() } } }))
  w.fetch([cleanPr(12), cleanPr(13)])
  w.start()
  w.wait(MERGE_ASKED_AFTER_MS)
  w.fetch([cleanPr(12), cleanPr(13)])
  expect(w.rows()).toEqual([])
  w.end()
  w.fetch([cleanPr(12), cleanPr(13)])
  expect(w.rows()).toHaveLength(1)
})

test('under its row in Asks, a comment shows the state of its own press and not of the press on the row', async () => {
  const two = failed({ threads: [comment('r1'), comment('r2')] })
  const [thread] = two.threads
  if (!thread) throw new Error('the pull request has no comment')
  const w = prAsksWorld({ made: [REF] })
  w.turn()
  w.fetch([two])
  const lastUnderRow = () => threadRowText(two, thread, w.read().lastActions, w.now(), true).last
  await w.press({ action: 'thread-address', ref: REF, thread: 'r1' })
  expect(lastUnderRow()?.action).toBe('thread-address')
  const whole = prAsksWorld({ made: [REF] })
  whole.turn()
  whole.fetch([two])
  await whole.press({ action: 'pr-fix-all', ref: REF })
  const { lastActions } = whole.read()
  expect(threadRowText(two, thread, lastActions, whole.now(), true).last).toBe(undefined)
  expect(threadRowText(two, thread, lastActions, whole.now()).last?.action).toBe('thread-address')
})

test('the row reads "Addressing…" with the running mark while the agent works on Address all, and "Fixing…" after Fix', async () => {
  for (const [pr, label] of [
    [both, 'Addressing…'],
    [failed(), 'Fixing…'],
  ] as const) {
    const w = prAsksWorld({ made: [REF] })
    w.turn()
    w.fetch([pr])
    await w.press({ action: 'pr-fix-all', ref: REF })
    w.start(await delivered(w))
    const row = allRows(sessionView(w.read(), w.now(), 0)).find(r => r.id === ID)
    if (!row) throw new Error('the pull request has no row')
    expect(row.feedback).toMatchObject({ is: 'working', label })
    expect(rowResultMark(row)?.isRunning).toBe(true)
  }
})
