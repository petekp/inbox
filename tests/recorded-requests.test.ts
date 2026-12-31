import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { NO_SESSION_PRS } from '../core/domain/help-steps'
import { EMPTY } from '../core/domain/ledger'
import { closeItem } from '../core/domain/ledger-close'
import { addAgentItem, applyCatchUp, applyExchangeUpdate, applyUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { bandCounts } from '../core/view/band'
import { applyPress } from '../core/view/press-reducer'
import { isPrPress } from '../core/view/pr-press'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import type { Exchange, Item, Ledger } from '../types'

const exchange = (person: string | null, reply: string): Exchange => ({
  person,
  trigger: null,
  activity: [],
  reply,
  turn: 2,
  press: null,
  screen: '',
  tasks: [],
})

function recorded(ask: string, options: string[], rec: string | null): Ledger {
  return addAgentItem({ ...EMPTY, turn: 1 }, { kind: 'question', ask, options, rec, helps: [] }, 1).ledger
}

const update = (text: string) => {
  const parsed = parseReply(text)
  if (!parsed) throw new Error(`not an update: ${text}`)
  return parsed
}

const only = (ledger: Ledger): Item => {
  const [item] = ledger.items
  if (!item) throw new Error('no open item')
  return item
}

describe('requests on a prompt where the agent recorded a question', () => {
  test('a dismissed region choice leaves a separate email approval answerable', () => {
    const original = 'Which region should the exports bucket live in?'
    const bucket = recorded(original, ['us-east-1', 'eu-west-1'], 'eu-west-1')
    const dismissed = closeItem(bucket, 'i1', { how: 'dismissed', outcome: 'dismissed' }, 3)
    const mail = 'May I email the release notes to the customer?'
    const lines = [
      'NEW: decide | - | Host exports in Ireland or US East? | Ireland / US East | Ireland',
      `NEW: decide | - | ${mail} | Send / Wait | -`,
    ].join('\n')
    const ex = { ...exchange('Set up exports', `Use US East or Ireland for exports? Separately, ${mail}`), turn: 1 }
    const open = applyExchangeUpdate(bucket, update(lines), ex, 5, 2)
    expect(open.items.map(i => i.ask)).toEqual([original, mail])
    expect(open.items[0]).toEqual(bucket.items[0])

    for (const promptAt of [2, 4]) {
      const after = applyExchangeUpdate(dismissed, update(lines), ex, 5, promptAt)
      expect(after.closed).toEqual(dismissed.closed)
      expect(only(after).ask).toBe(mail)
      const view = sessionView({ ...emptySession(), ledger: after }, 10000, 500)
      expect(bandCounts(view)).toEqual([{ id: 'needsYou', label: 'Asks', count: 1 }])
      const [row] = view.needsYou.questions
      if (!row) throw new Error('the email approval is missing')
      const choices = row.actions.filter(a => a.press.action === 'answer')
      expect(choices.map(a => a.label)).toEqual(['Send', 'Wait'])
      for (const choice of choices) {
        if (isPrPress(choice.press)) throw new Error('a question offers a PR press')
        const result = applyPress(after, undefined, choice.press, {
          now: 10001,
          turnsStarted: 1,
          sessionPrs: NO_SESSION_PRS,
          holdMs: 500,
          comparePage: '',
          compareInBackground: false,
        })
        if ('stale' in result || result.last?.delivery?.state !== 'held') throw new Error('no answer prepared')
        expect(result.last.delivery.message).toBe(`Re "${mail}": ${choice.label}`)
      }
    }
  })

  test('alternative names for the recorded places repeat the same choice only for the same target', () => {
    const base = recorded('Which region should the exports bucket live in?', ['us-east-1', 'eu-west-1'], null)
    for (const repeat of [
      'Where should we host the exports bucket?',
      'Where should the exports bucket be hosted?',
      'Use US East or Ireland for the exports bucket?',
      'Put the exports bucket in Ireland or US East?',
      'Should exports be stored in Ireland or US East?',
    ]) {
      const change = update(`NEW: decide | - | ${repeat} | Ireland / US East | -`)
      expect(applyUpdate(base, change, 6, 1).items).toEqual(base.items)
    }
    const other = update(
      'NEW: decide | - | Host logs in Ireland or US East? | Ireland / US East | -\nNEW: decide | - | Use Terraform or Pulumi for the exports bucket? | Terraform / Pulumi | -',
    )
    expect(applyUpdate(base, other, 6, 1).items.map(i => i.ask)).toEqual([
      base.items[0]?.ask,
      'Host logs in Ireland or US East?',
      'Use Terraform or Pulumi for the exports bucket?',
    ])
  })

  test('a catch-up keeps a separate request and an answer closes only its own question', () => {
    const base = recorded('May I email the release notes to the customer?', ['Send', 'Wait'], null)
    const duplicate = 'NEW: decide | - | Email the customer the release notes? | Send / Wait | -'
    const distinct = 'NEW: decide | - | Publish the release notes to the customer? | Publish / Wait | -'
    const change = update(['CLOSED: i1 | Send', duplicate, distinct].join('\n'))
    const after = applyCatchUp(
      base,
      change,
      [{ person: 'Send', reply: 'Also publish the release notes to the customer?' }],
      6,
      3,
    )
    expect(after.closed.map(c => c.ask)).toEqual([base.items[0]?.ask])
    expect(only(after).ask).toBe('Publish the release notes to the customer?')
  })

  test('matching a recorded request keeps its action, target and scope', () => {
    for (const [ask, repeat, distinct] of [
      ['Which region for the US bucket?', 'Which region should the US bucket use?', 'Which region for the EU bucket?'],
      [
        'Which project moves from staging to production?',
        'What project moves from staging to production?',
        'Which project moves from production to staging?',
      ],
      [
        "Edit the shared onboarding page's SSO section?",
        'Update the SSO section on the shared onboarding page?',
        'Edit the billing section on the shared onboarding page?',
      ],
      [
        'Email the release notes to the customer?',
        'Send the release notes to the customer via email?',
        'Email the release notes to support?',
      ],
      ['Deploy staging to production?', 'May I deploy staging to production?', 'Deploy production to staging?'],
      ['Merge PR #42 into PR #43?', 'Merge #42 into #43?', 'Merge PR #43 into PR #42?'],
      [
        'Which test runner should we pick?',
        'Which test runner should we choose?',
        'Which test reporter should we pick?',
      ],
      [
        'Which license should package.json use?',
        'Which license should we use in package.json?',
        'Which engines should package.json use?',
      ],
      ['Merge PR #42?', 'Should I merge PR 42 now?', 'Close PR #42?'],
      [
        'Deploy the billing service to staging?',
        'Deploy the billing service to staging now?',
        'Deploy the billing service to production?',
      ],
      [
        'Email the release notes to the customer?',
        'May I email the customer the release notes?',
        'Email the release notes to the reviewer?',
      ],
      [
        'Email the release notes to the customer?',
        'May I email the release notes to the customer?',
        'Publish the release notes to the customer?',
      ],
      [
        'Deploy the API before the worker?',
        'Should I deploy the API before the worker?',
        'Deploy the worker before the API?',
      ],
      ['Replace Redis with Postgres?', 'OK to replace Redis with Postgres?', 'Replace Postgres with Redis?'],
      ['Delete the staging database?', 'Remove the staging database?', 'Delete the staging database backups?'],
      ['Push the login fix?', 'Should I push the login fix?', 'Push the login fix and open a draft PR?'],
      [
        'Edit the shared onboarding page?',
        'Should I edit the shared onboarding page?',
        'Delete the shared onboarding page?',
      ],
      [
        'Which region should the exports bucket live in?',
        'Which region for the exports bucket?',
        'Which region for the logs bucket?',
      ],
    ] as const) {
      const base = recorded(ask, ['Yes', 'No'], null)
      const dismissed = closeItem(base, 'i1', { how: 'dismissed', outcome: 'dismissed' }, 3)
      const line = (text: string) => `NEW: decide | - | ${text} | Yes / No | -`
      const change = update([line(repeat), line(distinct)].join('\n'))
      expect(applyUpdate(base, change, 6, 1).items.map(i => i.ask)).toEqual([ask, distinct])
      expect(applyUpdate(dismissed, change, 6, 1, 2).items.map(i => i.ask)).toEqual([distinct])
      expect(applyUpdate(dismissed, change, 6, 1, 4).items.map(i => i.ask)).toEqual([distinct])
    }
  })

  test('a rewording that adds a condition or the choices, or leaves out a target, repeats the recorded request', () => {
    for (const [ask, options, repeat] of [
      [
        'Should I add a feature flag for the new cache?',
        ['Yes', 'No'],
        'Add a feature flag to the cache before merging?',
      ],
      ['Which test runner should we pick?', ['Vitest', 'Jest'], 'Should we pick Vitest or Jest as the test runner?'],
      ['Merge PR #42 into next?', ['Merge', 'Wait'], 'OK to merge #42 now that CI is green?'],
      ['Delete the old staging database?', ['Yes', 'No'], 'Should I go ahead and remove the staging database?'],
    ] as const) {
      const base = recorded(ask, [...options], null)
      const change = update(`NEW: decide | - | ${repeat} | ${options.join(' / ')} | -`)
      expect(applyUpdate(base, change, 6, 1).items.map(i => i.ask)).toEqual([ask])
    }
  })

  test('a request that differs by one telling word or a new target gets its own row', () => {
    const line = (ask: string) => `NEW: decide | - | ${ask} | Yes / No | -`
    for (const [ask, distinct] of [
      ['Delete the old API keys?', 'Delete the live API keys?'],
      ['Update existing rows?', 'Update all rows?'],
      ['Approve the vendor contract?', 'Send the vendor contract?'],
      ['Run the migration?', 'Run the migration on production?'],
      ['Share the report?', 'Share the report with the board?'],
    ] as const) {
      const base = recorded(ask, ['Yes', 'No'], null)
      const dismissed = closeItem(base, 'i1', { how: 'dismissed', outcome: 'dismissed' }, 3)
      expect(applyUpdate(base, update(line(distinct)), 6, 1).items.map(i => i.ask)).toEqual([ask, distinct])
      expect(applyUpdate(dismissed, update(line(distinct)), 6, 1, 2).items.map(i => i.ask)).toEqual([distinct])
    }

    const numbered = recorded('Merge PR #42?', ['Yes', 'No'], null)
    const sameNumber = update(line('Merge PR #42 into next?'))
    expect(applyUpdate(numbered, sameNumber, 6, 1).items).toEqual(numbered.items)
  })

  test('an answer to the recorded question leaves room for the next step on the same prompt', () => {
    const base = recorded('Merge PR #42?', ['Yes', 'No'], null)
    const next = update('NEW: decide | - | Merge PR #42 into main? | Yes / No | -')
    const answered = closeItem(base, 'i1', { how: 'answered', outcome: 'Yes' }, 3)
    const dismissed = closeItem(base, 'i1', { how: 'dismissed', outcome: 'dismissed' }, 3)
    expect(applyUpdate(answered, next, 6, 1, 4).items.map(i => i.ask)).toEqual(['Merge PR #42 into main?'])
    expect(applyUpdate(dismissed, next, 6, 1, 4).items).toEqual([])
  })

  test('a later prompt can record an edit after an update of the same thing was dismissed', () => {
    const base = recorded('Update the lodash patch?', ['Yes', 'No'], null)
    const dismissed = closeItem(base, 'i1', { how: 'dismissed', outcome: 'dismissed' }, 3)
    const edit = {
      kind: 'question' as const,
      ask: 'Edit the lodash patch?',
      options: ['Yes', 'No'],
      rec: null,
      helps: [],
    }
    expect(only(addAgentItem({ ...dismissed, turn: 2 }, edit, 6).ledger).ask).toBe(edit.ask)
  })
})
