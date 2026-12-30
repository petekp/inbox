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
  const sent: [string, string, string[]][] = [
    ['Answer Garden Planner tab: send invites to every volunteer?', 'garden', ['q1']],
    ["Answer the Garden Planner tab's question about invites", 'garden', ['q1']],
    ["Answer Garden Planner's question", 'garden', ['q1', 't1']],
    ['Garden Planner: 2 tasks wait in its tab.', 'garden', ['q1', 't1']],
    ['Needs you: kitchen: 1 question waits in its tab', 'kitchen', ['q2']],
    ['Two questions are waiting in the kitchen tab', 'kitchen', ['q2']],
    ["Order the compost? Answer in Garden Planner's tab.", 'garden', ['t1']],
    ['Answer Spring beds tab: invites?', 'garden', ['q1']],
    ['Answer kitchen tab: repaint the ceiling?', 'kitchen', []],
  ]
  for (const [text, key, askIds] of sent)
    test(text, () => {
      expect(namedSession(text, sessions)).toEqual({ key, askIds })
    })

  const elsewhere = [
    'Merge the kitchen fix?',
    'Should kitchen wait for the paint?',
    'Close the kitchen tab',
    'Answer the bathroom tab: which tiles?',
    'Answer Garden Planner Archive tab: invites?',
    'Answer the reviewer: is the kitchen tab done?',
  ]
  for (const text of elsewhere)
    test(`names no session: ${text}`, () => {
      expect(namedSession(text, sessions)).toBe(null)
    })

  test('names none when two sessions share the name', () => {
    expect(namedSession('Answer kitchen tab: which oven?', [...sessions, { ...kitchen, key: 'other' }])).toBe(null)
  })

  test('leaves out an ask with another number than the topic', () => {
    const prs = { key: 'prs', names: ['prs'], asks: [ask('q3', 'Merge PR #12 now?')] }
    expect(namedSession('Answer prs tab: merge PR #14?', [prs])).toEqual({ key: 'prs', askIds: [] })
    expect(namedSession('Answer prs tab: merge PR #12?', [prs])).toEqual({ key: 'prs', askIds: ['q3'] })
  })
})
