import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { emptySession } from '../core/view/session-files'
import { recorded } from '../core/runtime/session-presses'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'

test('the order_prs answer reads in the singular for one PR, names the PRs it counts, and past 15 names the rest of the order instead', () => {
  const upTo = (count: number) => Array.from({ length: count }, (_, n) => n + 1)
  const refs = (numbers: number[]) => numbers.map(n => `acme/app#${n}`)
  const answer = (count: number, { linked = [], dismissed = [] }: { linked?: number[]; dismissed?: number[] } = {}) => {
    const base = emptySession()
    const prOrder = {
      refs: refs(dismissed),
      label: 'Merge in this order',
      why: 'Smallest first.',
      statuses: {},
      dismissed: refs(dismissed),
      by: 'Claude',
      at: 0,
    }

    return recorded(
      CLAUDE_CODE,
      { ...base, ledger: { ...base.ledger, prs: refs(linked), prOrder: dismissed.length ? prOrder : null } },
      'order_prs',
      { repo: 'acme/app', numbers: upTo(count), label: 'Merge in this order', why: 'Smallest first.' },
      1_000_000,
      TOOL_FIELDS,
      null,
    ).result
  }

  expect(answer(1, { linked: [1] })).toMatch(/^Set\. This PR shows first in [^.]+\.$/)
  expect(answer(3)).toContain('#1, #2 and #3 were not in the tab yet.')
  expect(answer(15)).toContain('#1, #2, #3, #4, #5, #6, #7, #8, #9, #10, #11, #12, #13, #14 and #15 were not')
  expect(answer(16)).toContain('None of the 16 was in the tab yet.')
  expect(answer(30, { linked: [1, 5], dismissed: [9] })).toContain(
    'The 27 PRs other than #1, #5 and #9 were not in the tab yet.',
  )
  expect(answer(3, { dismissed: [1, 3] })).toContain('#1 and #3 were dismissed from the tab and stay off it.')
  expect(answer(20, { dismissed: upTo(18) })).toContain(
    'The 18 PRs other than #19 and #20 were dismissed from the tab and stay off it.',
  )
  expect(answer(16, { dismissed: upTo(16) })).toContain('All 16 were dismissed from the tab and stay off it.')
})
