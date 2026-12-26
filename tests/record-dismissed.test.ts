import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { AskBelow } from '../core/domain/ask-match'
import { EMPTY } from '../core/domain/ledger'
import { closeFinding, closeItem } from '../core/domain/ledger-close'
import { promptNotes, TOLD_NOTHING } from '../core/domain/inbox-text'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { recorded } from '../core/runtime/session-presses'
import { toolAnswer } from '../core/runtime/tools'
import { outcomeLabel } from '../core/view/rows'
import { emptySession } from '../core/view/session-files'
import type { Ledger, ToolFields } from '../types'

const record = (
  ledger: Ledger,
  input: Record<string, unknown>,
  {
    below = [],
    parent = null,
    fields = TOOL_FIELDS,
  }: { below?: readonly AskBelow[]; parent?: string | null; fields?: ToolFields } = {},
) =>
  toolAnswer(
    CLAUDE_CODE,
    ledger,
    { views: {}, branchRef: null },
    'record',
    input,
    1000,
    { lastActions: {}, turnStartedAt: null },
    fields,
    parent === null ? null : { parent },
    [],
    below,
  )

const license = {
  kind: 'question',
  ask: 'Which license should package.json use?',
  options: ['MIT', 'Apache-2.0'],
  rec: 'MIT',
  why: 'it is the shortest',
}
const signIn = { kind: 'task', ask: 'Sign in to the npm account', steps: ['npm login'] }
const logs = { kind: 'finding', title: 'Log rotation never deletes old files', detail: 'The disk fills in a month.' }

const DISMISSED = { how: 'dismissed', outcome: 'Dismissed' } as const

function dismissed(input: Record<string, unknown>): Ledger {
  const { ledger } = record({ ...EMPTY, turn: 1 }, input)

  return input.kind === 'finding'
    ? closeFinding(ledger, 'f1', DISMISSED, 2000)
    : closeItem(ledger, 'i1', DISMISSED, 2000)
}

const refusal = (id: string) =>
  `Not recorded: the user dismissed it. If they ask for it back, record it again with id ${id}.`

describe('a record of a row the user dismissed', () => {
  test('is refused with its id as a new record, and opens the row again as a record by that id', () => {
    for (const [input, id] of [
      [license, 'i1'],
      [signIn, 'i1'],
      [logs, 'f1'],
    ] as const) {
      const ledger = dismissed(input)
      const anew = record(ledger, input)
      expect(anew.ledger).toBe(ledger)
      expect(anew.result).toBe(refusal(id))

      const back = record(ledger, { ...input, id })
      expect(back.result).toStartWith('Reopened.')
      expect([...back.ledger.items, ...back.ledger.findings].map(row => row.id)).toEqual([id])
      expect([...back.ledger.closed, ...back.ledger.closedFindings]).toEqual([])
    }
  })

  test('takes the fields a record by its id gives and keeps the rest', () => {
    const r = record(dismissed(license), { id: 'i1', context: 'npm publish needs one' })
    expect(r.ledger.items[0]).toMatchObject({
      ...{ ask: license.ask, options: license.options, rec: 'MIT' },
      from: 'record',
    })
    expect(r.ledger.items[0]?.context).toBe('npm publish needs one')
    expect(r.personLine).toBe('Reopened: Which license should package.json use?')
  })

  test('opens again from a closed record saved without its open form', () => {
    const ledger = dismissed(license)
    const old: Ledger = { ...ledger, closed: ledger.closed.map(({ item: _item, ...c }) => c) }
    const r = record(old, { ...license, id: 'i1' })
    expect(r.result).toStartWith('Reopened.')
    expect(r.ledger.items[0]).toMatchObject({ ask: license.ask, options: license.options, rec: 'MIT' })
  })

  test('stays closed when the record has a fault, or an open row or a session below asks it by now', () => {
    const ledger = dismissed(license)
    const faulty = record(ledger, { id: 'i1', why: 'x'.repeat(121) })
    expect(faulty.result).toStartWith('Not recorded')
    expect(faulty.ledger).toBe(ledger)

    const other = record(ledger, {
      ...license,
      ask: 'Publish the release notes?',
      options: ['Yes', 'No'],
      rec: 'Yes',
    }).ledger
    const repeated = record(other, { id: 'i1', ask: 'Publish the release notes?' })
    expect(repeated.result).toBe('Not recorded: the open question i2, "Publish the release notes?", asks this.')
    expect(repeated.ledger).toBe(other)

    const below = [{ kind: 'question' as const, ask: license.ask, tab: 'Release', terminal: 'claude' }]
    expect(record(ledger, { id: 'i1' }, { below }).ledger).toBe(ledger)
  })

  test('recorded by its id as the other sort, puts a new row in its place', () => {
    const asQuestion = {
      kind: 'question',
      ask: 'Delete old log files after a month?',
      options: ['Yes', 'No'],
      rec: 'Yes',
    }
    const question = record(dismissed(logs), { ...asQuestion, id: 'f1' })
    expect(question.ledger.items).toMatchObject([{ kind: 'question', ask: asQuestion.ask }])
    expect([...question.ledger.findings, ...question.ledger.closedFindings]).toEqual([])

    const finding = record(dismissed(license), { ...logs, id: 'i1' })
    expect(finding.ledger.findings).toMatchObject([{ title: logs.title }])
    expect([...finding.ledger.items, ...finding.ledger.closed]).toEqual([])

    const ledger = dismissed(logs)
    expect(record(ledger, { kind: 'question', id: 'f1' }).ledger).toBe(ledger)
    expect(record(ledger, { ...asQuestion, id: 'f1' }, { parent: 't5' }).ledger).toBe(ledger)
  })

  test('takes new wordings after it is back, while the finding it had replaced, dismissed too, stays dismissed', () => {
    const missing = { kind: 'finding', title: 'Missing tests for the parser', detail: 'Only the lexer has any.' }
    const add = {
      kind: 'question',
      ask: 'Add the missing tests for the parser now?',
      options: ['Yes', 'No'],
      rec: 'Yes',
    }
    const reworded = { id: 'i2', ask: 'Add tests for the parser?' }
    const asked = record(record({ ...EMPTY, turn: 1 }, missing).ledger, add).ledger
    expect(asked.closedFindings).toMatchObject([{ id: 'f1', askedAs: 'i2' }])
    const both = closeFinding(closeItem(asked, 'i2', DISMISSED, 2000), 'f1', DISMISSED, 3000)

    const back = record(both, { id: 'i2' }).ledger
    expect([asked, back].map(l => l.closedFindings.map(outcomeLabel))).toEqual([
      ['Now a question in Asks'],
      ['Dismissed'],
    ])
    const overtaken = { how: 'claude', outcome: 'closed by Claude: no longer applies' } as const
    const closedByAgent = closeItem(back, 'i2', overtaken, 4000)
    const dismissedAgain = closeItem(back, 'i2', DISMISSED, 4000)
    for (const ledger of [both, back, dismissedAgain]) {
      const r = record(ledger, reworded)
      expect(r.ledger.items).toMatchObject([reworded])
      expect(r.ledger.closedFindings).toMatchObject([{ id: 'f1', how: 'dismissed' }])
    }
    for (const ledger of [closedByAgent, dismissedAgain]) {
      expect(ledger.findings).toEqual([])
      expect(ledger.closedFindings).toMatchObject([{ id: 'f1', how: 'dismissed' }])
    }
  })

  test('is refused with no id to a session whose record takes none', () => {
    const fields = { ...TOOL_FIELDS, record: TOOL_FIELDS.record.filter(f => f !== 'id') }
    for (const input of [license, logs])
      expect(record(dismissed(input), input, { fields }).result).toBe(
        'Not recorded: the user dismissed it. Do not record it again. If they bring it up, ask it in your reply.',
      )
  })

  test('is told to the agent again when the user dismisses it again before their next message', () => {
    const notes = (ledger: Ledger, told = TOLD_NOTHING) =>
      promptNotes(CLAUDE_CODE, ledger, { text: 'go on', isPress: false, isOpen: false }, told)
    const ledger = dismissed(license)
    const s = { ...emptySession(), ledger, told: notes(ledger).told }
    const { state } = recorded(CLAUDE_CODE, s, 'record', { id: 'i1' }, 3000, TOOL_FIELDS, null)
    const again = closeItem(state.ledger, 'i1', DISMISSED, 4000)
    expect(notes(again, state.told).notes.join('\n')).toContain(`"${license.ask}" → dismissed`)
  })

  test('is not opened again by a delegate, whose questions go to its coordinator', () => {
    const ledger = dismissed(license)
    const r = record(ledger, { id: 'i1' }, { parent: 't5' })
    expect(r.ledger).toBe(ledger)
    expect(r.result).toContain('t5')
  })

  test('is noted as a finding in its place by a delegate too', () => {
    const r = record(dismissed(license), { ...logs, id: 'i1' }, { parent: 't5' })
    expect(r.ledger.findings).toMatchObject([{ title: logs.title }])
  })
})
