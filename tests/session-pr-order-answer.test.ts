import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { emptySession } from '../core/view/session-files'
import { recorded } from '../core/runtime/session-presses'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'

test('the order_prs answer names the PRs not in the tab yet, counts the rest past ten, and says none of them was when every ranked PR is new', () => {
  const upTo = (count: number) => Array.from({ length: count }, (_, n) => n + 1)
  const answer = (numbers: number[], linked: string[] = []) => {
    const base = emptySession()

    return recorded(
      CLAUDE_CODE,
      { ...base, ledger: { ...base.ledger, prs: linked } },
      'order_prs',
      { repo: 'acme/app', numbers, label: 'Merge in this order', why: 'Smallest first.' },
      1_000_000,
      TOOL_FIELDS,
      null,
    ).result
  }

  expect(answer(upTo(3))).toContain('#1, #2 and #3 were not in the tab yet.')
  expect(answer(upTo(10))).toContain('#8, #9 and #10 were not in the tab yet.')
  expect(answer(upTo(12))).toContain('None of the 12 was in the tab yet.')
  expect(answer(upTo(13), ['acme/app#1'])).toContain('#9, #10 and 3 others were not in the tab yet.')
})
