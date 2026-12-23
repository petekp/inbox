import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { EMPTY } from '../core/domain/ledger'
import { closeItem } from '../core/domain/ledger-close'
import { addAgentItem, applyUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'

const question = (ask: string) => ({ kind: 'question' as const, ask, options: [], rec: null, helps: [] })

const afterDismissing = (ask: string) => {
  const asked = addAgentItem({ ...EMPTY, turn: 1 }, question(ask), 1).ledger

  return { ...closeItem(asked, 'i1', { how: 'dismissed', outcome: 'dismissed' }, 4), turn: 2 }
}

describe('a question after the person dismissed one like it', () => {
  test('a dismissed question never hides one that asks for more', () => {
    for (const [first, wider] of [
      ['Deploy the API?', 'Deploy the API to production?'],
      ['Deploy the API to staging?', 'Deploy the API?'],
      ['Deploy the API to the EU?', 'Deploy the API to the US?'],
      ['Delete the old logs?', 'Delete the logs?'],
      ['Delete the logs?', 'Delete all the logs?'],
      ['Delete the logs after the backup?', 'Delete the logs?'],
      ['Run the migration?', 'Run the migration before the release and drop the old table?'],
      ['Copy staging to production?', 'Copy production to staging?'],
      ['Merge #5 into next?', 'Merge #5 into main?'],
      ['Merge #5?', 'Merge #5 into the release branch?'],
      ['Merge the login branch into next?', 'Merge the login branch?'],
      ['Deploy PR #5 to staging?', 'Deploy #5?'],
      ['Mark the PR as ready?', 'Mark the PR as blocked?'],
      ['Rewrite the tool in Go with tests?', 'Rewrite the tool with tests?'],
      ['Restart the API?', 'Restart the API after wiping the database?'],
      ['Restart the API?', 'Restart the API once the database is wiped?'],
      ['Restart the API?', 'Restart the API after we wipe the database?'],
      ['Restart the API?', 'Restart the API after we wipe the database once CI is green?'],
      ['Restart the API?', 'Restart the API once the old database is gone?'],
      ['Restart the API?', 'Restart the API now that we wipe the database?'],
      ['Merge PR #212?', 'Merge PR #212 before CI is green?'],
      ['Merge PR #212?', 'Merge PR #212 if CI is not green?'],
      ['Merge PR #212?', 'Merge PR #212 if no check is green?'],
      ['Merge PR #212?', 'Merge PR #212 if only lint is green?'],
      ['Merge PR #212?', 'Merge PR #212 if nothing is ready?'],
      ['Restart the API?', 'Restart the API after the wipe is ready?'],
      ['Archive the table?', 'Archive the table before dropping?'],
      ['Back up the database?', 'Back up the database before wiping?'],
      ['Drop the old table?', 'Drop the old table before migrating?'],
      ['Merge PR #212?', 'Merge PR #212 before deleting its branch?'],
      ['Bump the version?', 'Bump the version before publishing the package?'],
    ] as const) {
      const dismissed = afterDismissing(first)
      expect(addAgentItem(dismissed, question(wider), 5).is).toBe('added')
      expect(addAgentItem(dismissed, question(first), 5).is).toBe('closed')
      for (const promptAt of [3, 5]) {
        const added = (ask: string) =>
          applyUpdate(dismissed, parseReply(`NEW: decide | - | ${ask} | - | -`)!, 6, 2, promptAt).items.map(i => i.ask)
        expect(added(wider)).toEqual([wider])
        expect(added(first)).toEqual([])
      }
    }
  })

  test('stays hidden when it asks for the same thing in other words', () => {
    for (const [first, reworded] of [
      ['Should I refactor the auth module?', 'Shall I go ahead and refactor the auth module?'],
      ['Should I bump the version to 2.1.0?', 'Ready to bump the version to 2.1.0?'],
      ['Should I open a PR for this branch?', 'Want me to open a pull request for this branch?'],
      ['Merge PR #212 into main?', 'OK to merge #212?'],
      ['Merge pull request #90 now that CI is green?', 'Merge PR #90?'],
      ['Merge PR #212?', 'Merge PR #212 once CI is green?'],
      ['Merge PR #212?', 'Merge PR #212 now that CI is green?'],
      ['Bump the version?', 'Bump the version before merging?'],
      ['Can I spend up to $20 on GPU time?', 'Do I have your approval to spend up to $20 on GPU time?'],
      ['Go with Postgres for the job queue?', 'Use Postgres for the job queue?'],
    ] as const)
      expect(addAgentItem(afterDismissing(first), question(reworded), 5).is).toBe('closed')
  })

  test('shows when it is work the person put on their own list', () => {
    const todo = parseReply('TODO: refactor the auth module')
    if (!todo) throw new Error('the TODO line did not parse')
    const after = applyUpdate(afterDismissing('Refactor the auth module?'), todo, 6, 2, 5)
    expect(after.items.map(i => i.ask)).toEqual(['Ready to start on refactor the auth module?'])
  })
})
