import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { AskBelow } from '../core/domain/ask-match'
import { EMPTY } from '../core/domain/ledger'
import { closeFinding, closeItem } from '../core/domain/ledger-close'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { toolAnswer } from '../core/runtime/tools'
import type { Ledger } from '../types'

const record = (
  ledger: Ledger,
  input: Record<string, unknown>,
  { below = [], parent = null }: { below?: readonly AskBelow[]; parent?: string | null } = {},
) =>
  toolAnswer(
    CLAUDE_CODE,
    ledger,
    { views: {}, branchRef: null },
    'record',
    input,
    1000,
    { lastActions: {}, turnStartedAt: null },
    TOOL_FIELDS,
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

  test('is not opened again by a delegate, whose questions go to its coordinator', () => {
    const ledger = dismissed(license)
    const r = record(ledger, { id: 'i1' }, { parent: 't5' })
    expect(r.ledger).toBe(ledger)
    expect(r.result).toContain('t5')
  })
})
