import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { emptySession } from '../core/view/session-files'
import { recorded } from '../core/runtime/session-presses'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { BLOCKED_PR } from './session-helpers'

test('the order_prs answer reads in the singular for one PR, names the PRs it counts and those the tab leaves out, and past 15 names the rest of the order instead', () => {
  const upTo = (count: number) => Array.from({ length: count }, (_, n) => n + 1)
  const refs = (numbers: number[]) => numbers.map(n => `acme/app#${n}`)
  const answer = (
    count: number,
    {
      linked = [],
      dismissed = [],
      marked = [],
      merged = [],
      closedUnmerged = [],
      others = [],
      branch = null,
    }: {
      linked?: number[]
      dismissed?: number[]
      marked?: number[]
      merged?: number[]
      closedUnmerged?: number[]
      others?: number[]
      branch?: number | null
    } = {},
  ) => {
    const views = Object.fromEntries(
      refs(others).map(ref => [ref, { ...BLOCKED_PR, ref, isYours: false, wasSeenOpen: true }]),
    )
    const marks = (numbers: number[], text: string) =>
      refs(numbers).map(ref => [
        `pr:${ref}`,
        { kind: 'mark' as const, action: 'pr-dismiss' as const, text, at: 0, turnsStarted: 0 },
      ])
    const lastActions = Object.fromEntries([
      ...marks(marked, 'Dismissed'),
      ...marks(merged, 'Merged'),
      ...marks(closedUnmerged, 'Closed'),
    ])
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
      {
        ...base,
        lastActions,
        prViews: { ...base.prViews, views, branchRef: branch === null ? null : `acme/app#${branch}` },
        ledger: { ...base.ledger, prs: refs(linked), prOrder: dismissed.length ? prOrder : null },
      },
      'order_prs',
      { repo: 'acme/app', numbers: upTo(count), label: 'Merge in this order', why: 'Smallest first.' },
      1_000_000,
      TOOL_FIELDS,
      null,
    ).result
  }

  expect(answer(1, { linked: [1] })).toMatch(/^Set\. This PR shows first in [^.]+\.$/)
  expect(answer(1, { branch: 1 })).toMatch(/^Set\. This PR shows first in [^.]+\.$/)
  expect(answer(3)).toContain('#1, #2 and #3 were not in the tab yet.')
  expect(answer(15)).toContain('#1, #2, #3, #4, #5, #6, #7, #8, #9, #10, #11, #12, #13, #14 and #15 were not')
  expect(answer(16)).toContain('None of the 16 was in the tab yet.')
  expect(answer(30, { linked: [1, 5], dismissed: [9] })).toContain(
    'The 27 PRs other than #1, #5 and #9 were not in the tab yet.',
  )
  expect(answer(3, { marked: [1, 3] })).toMatch(
    /^Set\. #2 shows first in [^.]+\. #2 was not .*#1 and #3 were dismissed from the tab and stay off it\. Their lines in the Closed list at the end of [^.]+ have Reopen, which brings them back if the user wants them, so they need no task\.$/,
  )
  expect(answer(2, { linked: [1, 2], others: [1] })).toMatch(
    /^Set\. #2 shows first in [^.]+\. #1 does not show in the tab, since it is someone else's, or was already merged or closed\.$/,
  )
  expect(answer(3, { others: [1, 3] })).toMatch(
    /^Set\. #2 shows first in [^.]+\. #2 was not [^.]+\.[^.]+\. #1 and #3 do not show in the tab, since each is/,
  )
  expect(answer(1, { linked: [1], others: [1] })).toMatch(
    /^Set\. No PR in this order shows in [^.]+\. #1 does not show/,
  )
  expect(answer(2, { linked: [1, 2], others: [1], branch: 1 })).toMatch(
    /^Set\. These 2 PRs show first in [^.]+, in this order\.$/,
  )
  expect(answer(2, { dismissed: [1], others: [1] })).not.toContain('does not show')
  expect(answer(2, { linked: [2], marked: [1], branch: 1 })).toMatch(
    /^Set\. These 2 PRs show first in [^.]+, in this order\.$/,
  )
  expect(answer(3, { linked: [2], dismissed: [2] })).toMatch(/^Set\. These 3 PRs show first/)
  expect(answer(3, { dismissed: [2] })).toMatch(/^Set\. #1 and #3 show first in [^.]+, in this order\./)
  expect(answer(20, { dismissed: upTo(18) })).toMatch(/^Set\. #19 and #20 show first/)
  expect(answer(20, { marked: upTo(18) })).toMatch(
    /The 18 PRs other than #19 and #20 were dismissed from the tab and stay off it\. Their lines in the Closed list at the end of [^.]+ have Reopen, which brings them back if the user wants them, so they need no task\.$/,
  )
  expect(answer(20, { dismissed: [9, 10] })).toMatch(/^Set\. The 18 PRs other than #9 and #10 show first/)
  expect(answer(3, { marked: [2] })).toMatch(/^Set\. #1 and #3 show first/)
  expect(answer(1, { dismissed: [1] })).toMatch(
    /^Set\. No PR in this order shows in [^.]+\. #1 was dismissed from the tab and stays off it\.$/,
  )
  expect(answer(3, { marked: [1], merged: [2], closedUnmerged: [3] })).toMatch(
    /^Set\. No PR in this order shows in [^.]+\. #1 was dismissed from the tab and stays off it\. Its line in the Closed list at the end of [^.]+ has Reopen, which brings it back if the user wants it, so it needs no task\. #2 was merged, so it stays off the tab and needs no task\. #3 was closed without a merge, so it stays off the tab and needs no task\.$/,
  )
  expect(answer(3, { merged: [1, 2] })).toMatch(/ #1 and #2 were merged, so they stay off the tab and need no task\.$/)
  expect(answer(2, { merged: [1, 2] })).not.toContain('Reopen')
  expect(answer(1, { marked: [1] })).toMatch(
    /^Set\. No PR in this order shows in [^.]+\. #1 was dismissed from the tab and stays off it\. Its line in the Closed list at the end of [^.]+ has Reopen, which brings it back if the user wants it, so it needs no task\.$/,
  )
  expect(answer(16, { marked: upTo(16) })).toMatch(
    /^Set\. No PR in this order shows in [^.]+\. All 16 were dismissed from the tab and stay off it\. Their lines in the Closed list at the end of [^.]+ have Reopen, which brings them back if the user wants them, so they need no task\.$/,
  )
})
