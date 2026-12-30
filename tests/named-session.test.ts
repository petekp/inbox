import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { namedSession } from '../core/domain/named-session'

const ask = (id: string, title: string, kind = 'question') => ({ id, kind, title })
const garden = {
  key: 'garden',
  names: ['Garden Planner', 'Spring beds'],
  asks: [
    ask('q1', 'Should the invites go to every volunteer?'),
    ask('t1', 'Order the compost', 'task'),
    ask('p1', 'Bash: ls', 'permission'),
  ],
}
const kitchen = { key: 'kitchen', names: ['kitchen', null], asks: [ask('q2', 'Which oven?')] }
const sessions = [garden, kitchen]

describe('namedSession', () => {
  const sent: [string, string, string | null][] = [
    ['Answer Garden Planner tab: send invites to every volunteer?', 'garden', 'q1'],
    ["Answer the Garden Planner tab's question about invites", 'garden', 'q1'],
    ["Answer Garden Planner's question", 'garden', 'q1'],
    ['Answer the Garden Planner tab', 'garden', null],
    ['Garden Planner: 2 tasks wait in its tab.', 'garden', null],
    ['Needs you: kitchen: 1 question waits in its tab', 'kitchen', 'q2'],
    ['Needs you: kitchen: 5 tasks wait in its tab', 'kitchen', null],
    ['Two questions are waiting in the kitchen tab', 'kitchen', null],
    ["Order the compost? Answer in Garden Planner's tab.", 'garden', 't1'],
    ['Answer Spring beds tab: invites?', 'garden', 'q1'],
    ['Answer kitchen tab: repaint the ceiling?', 'kitchen', null],
    ['Answer Garden Planner tab: order compost?', 'garden', null],
    ['Garden Planner: 1 question and 1 task still wait in its tab', 'garden', null],
    ['Answer Garden Planner tab: 5 questions', 'garden', null],
    ['Answer the Garden Planner tab: invites and compost', 'garden', null],
    ['Answer the kitchen tab: which oven? Which tiles?', 'kitchen', null],
    ['Go to the kitchen tab and answer: which oven?', 'kitchen', 'q2'],
    ['The kitchen session is waiting on you: which oven?', 'kitchen', 'q2'],
    ['Answer the "kitchen" tab: which oven?', 'kitchen', 'q2'],
    ["Answer Spring beds' question about invites", 'garden', 'q1'],
  ]
  for (const [text, key, askId] of sent)
    test(text, () => {
      expect(namedSession(text, sessions)).toEqual({ key, askId })
    })

  const elsewhere = [
    'Merge the kitchen fix?',
    'Should kitchen wait for the paint?',
    'Close the kitchen tab',
    'Answer the bathroom tab: which tiles?',
    'Answer Garden Planner Archive tab: invites?',
    'Answer the reviewer: is the kitchen tab done?',
    'Reply to kitchen: can we ship Friday?',
    '2 decisions are open on kitchen',
    'Which dates work for Dana? Reply on kitchen.',
  ]
  for (const text of elsewhere)
    test(`names no session: ${text}`, () => {
      expect(namedSession(text, sessions)).toBe(null)
    })

  const plainWords: [string, string][] = [
    ['Release', 'Release needs your decision'],
    ['Release', 'Release: 3 decisions are open'],
    ['Review', 'Answer review questions'],
    ['Review', 'Answer the review: approve or hold?'],
    ['Inbox', 'Inbox needs an answer'],
  ]
  for (const [name, text] of plainWords)
    test(`reads "${name}" as a plain word: ${text}`, () => {
      expect(namedSession(text, [{ key: 'word', names: [name], asks: [ask('q1', 'Which logo?')] }])).toBe(null)
    })

  const both = [
    'Needs you: kitchen: 1 question waits in its tab, Garden Planner: 1 question waits in its tab',
    "Answer kitchen's question about the oven and Garden Planner's about invites",
    'Answer kitchen tab: which oven? Then answer Garden Planner tab: invites?',
    'Answer kitchen tab: which oven for Garden Planner?',
    'Answer the kitchen and Garden Planner tabs',
  ]
  for (const text of both)
    test(`names none of two sessions: ${text}`, () => {
      expect(namedSession(text, sessions)).toBe(null)
    })

  test('names none when two sessions share the name', () => {
    expect(namedSession('Answer kitchen tab: which oven?', [...sessions, { ...kitchen, key: 'other' }])).toBe(null)
  })

  const SHOP = { key: 'shop', names: ['Shop'], asks: [ask('q3', 'Retry the docs build?')] }
  const longer = [
    'Answer Shop - docs tab: retry the build?',
    'Shop - docs: 2 tasks wait in its tab',
    'Answer Shop: docs tab: retry the build?',
    'Answer Shop - docs: retry the build?',
  ]
  for (const text of longer)
    test(`does not take a running "Shop" for another session: ${text}`, () => {
      expect(namedSession(text, [SHOP])).toBe(null)
    })

  test('takes the whole of a name that holds another', () => {
    const docs = { key: 'docs', names: ['Shop - docs'], asks: [ask('q4', 'Which page?')] }
    expect(namedSession('Answer Shop - docs tab: which page?', [SHOP, docs])).toEqual({ key: 'docs', askId: 'q4' })
  })

  test('leaves out an ask with another number than the topic', () => {
    const prs = { key: 'prs', names: ['prs'], asks: [ask('q3', 'Merge PR #12 now?')] }
    expect(namedSession('Answer prs tab: merge PR #14?', [prs])).toEqual({ key: 'prs', askId: null })
    expect(namedSession('Answer prs tab: merge PR #12?', [prs])).toEqual({ key: 'prs', askId: 'q3' })
  })
})
