import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { buildPrompt } from '../core/domain/ledger-prompt'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { ledgerRead } from '../core/domain/closed-answers'
import { MERGE_ASKED_AFTER_MS } from '../core/domain/pr-ask'
import { checkKey, prompts } from '../core/domain/prs'
import { isPrFetchDue } from '../core/runtime/host-prs'
import { notePrompt, startContext } from '../core/runtime/session-turns'
import { pruned } from '../core/runtime/session-presses'
import { collapsedRows, withCollapse } from '../core/view/collapse'
import { sessionView } from '../core/view/session-view'
import type { PrOrder, Session } from '../types'
import { cleanPr, comment, failing, MINUTE, prAsksWorld, question } from './pr-asks-world'

const REF = 'acme/app#12'
const ID = `pr:${REF}`
const busy = (change = {}) =>
  cleanPr(12, { threads: [comment('r1'), comment('r2')], checks: [failing], reviewDecision: '', ...change })

const raised = () => {
  const w = prAsksWorld({ made: [REF] })
  w.turn()
  w.record(question('q1', 'Which color should the header have?'))
  w.fetch([busy()])
  expect(w.needs()).toHaveLength(3)
  return w
}

const withoutPrRow = (s: Session): Session => ({
  ...s,
  ledger: { ...s.ledger, items: s.ledger.items.filter(i => i.prAsk === undefined) },
})

test('what the agent and the inbox model read is the same with and without the row of a PR', () => {
  const w = raised()
  const exchange = {
    person: 'Go on',
    trigger: null,
    reply: 'Done.',
    activity: [],
    turn: 2,
    press: null,
    screen: '',
    tasks: [],
  }
  const read = (s: Session) => ({
    prompt: notePrompt(CLAUDE_CODE, s, '1. Yes', false, null).notes,
    start: startContext(CLAUDE_CODE, s, 'startup'),
    model: buildPrompt(ledgerRead(s), exchange),
  })
  expect(read(w.read())).toEqual(read(withoutPrRow(w.read())))
  expect(read(w.read()).start).toContain('Which color')
})

test('the row of a PR leaves the Status page as it was', () => {
  const w = raised()
  const status = (s: Session) => sessionView(s, w.now(), 1000).steps
  expect(status(w.read())).toEqual(status(withoutPrRow(w.read())))
})

test('a need counts once: in Asks while its PR has a row there, else on the PRs tab', () => {
  const w = raised()
  const counts = (s: Session) => {
    const v = sessionView(s, w.now(), 1000)
    return { asks: v.needsYou.count, prs: v.prs.count }
  }
  expect(counts(w.read())).toEqual({ asks: 2, prs: 0 })
  expect(counts(withoutPrRow(w.read()))).toEqual({ asks: 1, prs: 1 })
})

test('a row the person folded opens again only for something new on its PR', () => {
  const w = raised()
  w.set(s => withCollapse(s, ID, true, w.now()))
  w.wait(MINUTE)
  w.fetch([busy({ threads: [comment('r1')] })])
  expect(w.needs()).toHaveLength(2)
  expect(collapsedRows(w.read())).toEqual([ID])
  w.fetch([busy({ threads: [comment('r1'), comment('r3', { at: 5 })] })])
  expect(collapsedRows(w.read())).toEqual([])
})

test('a PR with a row in Asks is read as often as while the PRs tab is shown', () => {
  const w = raised()
  const at = w.now()
  const isDue = (s: Session) => isPrFetchDue(s, at, at + 3 * MINUTE, false)
  expect(isDue(w.read())).toBe(true)
  expect(isDue(withoutPrRow(w.read()))).toBe(false)
})

test('one press hands the agent the comments and the failed check of a PR in one message', async () => {
  const w = raised()
  await w.press({ action: 'pr-fix-all', ref: REF })
  w.wait(MINUTE)
  await w.sent()
  const messages = w.delivered
  expect(messages).toHaveLength(1)
  expect(messages[0]).toContain('#r1')
  expect(messages[0]).toContain('#r2')
  expect(messages[0]).toContain('test')
})

test('the one press leaves out a check whose own Fix the agent has not finished', async () => {
  const w = raised()
  await w.press({ action: 'check-fix', ref: REF, check: checkKey(failing) })
  await w.press({ action: 'pr-fix-all', ref: REF })
  w.wait(MINUTE)
  await w.sent()
  const fixesOfCheck = w.delivered.join('\n').split(prompts.fixCheck(busy(), failing)).length - 1
  expect(fixesOfCheck).toBe(1)
  expect(w.delivered.join('\n')).toContain('#r2')
})

const ORDER: PrOrder = {
  refs: [REF, 'acme/app#13'],
  label: null,
  why: null,
  statuses: null,
  dismissed: [],
  by: 'agent',
  at: 0,
}

const ordered = async () => {
  const w = prAsksWorld({ made: [REF, 'acme/app#13'] })
  w.turn()
  w.set(s => ({
    ...s,
    ledger: { ...s.ledger, prOrder: { ...ORDER, at: w.now() } },
  }))
  w.fetch([cleanPr(12), cleanPr(13)])
  w.wait(MERGE_ASKED_AFTER_MS)
  w.fetch([cleanPr(12), cleanPr(13)])
  expect(w.rows()).toEqual(['order pr:merge-order: Merge these 2 PRs in this order?'])
  return w
}

test('the row of a merge order asks for every merge that is ready, in order, or for the first alone', async () => {
  const both = await ordered()
  await both.press({ action: 'pr-merge-order', ref: REF })
  both.wait(MINUTE)
  await both.sent()
  const [all] = both.delivered
  expect(all).toContain('sha12')
  expect(all).toContain('sha13')
  const first = await ordered()
  await first.press({ action: 'pr-merge-first', ref: REF })
  first.wait(MINUTE)
  await first.sent()
  const [one] = first.delivered
  expect(one).toContain('sha12')
  expect(one).not.toContain('sha13')
})

test('settling a session with a row of a PR a second time changes nothing', () => {
  const w = raised()
  expect(pruned(w.read(), w.now())).toEqual(w.read())
})

test('a check the person dismissed and later handed over with the rest is asked again when it still fails', async () => {
  const w = raised()
  await w.press({ action: 'dismiss', id: ID })
  w.wait(10 * MINUTE)
  const withNews = busy({ threads: [comment('r1'), comment('r3', { at: 9 })] })
  w.fetch([withNews])
  expect(w.needs()).toHaveLength(3)
  await w.press({ action: 'pr-fix-all', ref: REF })
  w.wait(MINUTE)
  await w.sent()
  w.start(w.delivered[0])
  w.end()
  w.fetch([withNews])
  expect(w.needs()).toHaveLength(1)
})
