import { expect, test } from 'bun:test'
import { buildScopedView } from '../../core/view/scoped-view'
import { ask, session } from '../../tests/scoped-sessions'
import { askRowToInboxRow } from '../bridge/scoped-actions'

const WHY = 'Stopped: usage limit reached'

test('a stopped session’s row says which session it is and why it stopped, each once', () => {
  const linen = session('Linen', null, { asks: [{ ...ask('session', 10, 'stop'), title: WHY }] })
  const { asks } = buildScopedView({ summaries: [session('Sails', null), linen], scope: { kind: 'all' } })
  const [row] = asks
  if (!row) throw new Error('The view has no stopped row')
  const wordsOf = (where: Parameters<typeof askRowToInboxRow>[4]) => {
    const { title, holdsUpParts, fromName } = askRowToInboxRow(row, 'catalog', new Map(), 1_000, where)
    return [title, holdsUpParts.map(part => part.text).join(''), fromName.includes('Linen')]
  }

  expect(wordsOf({ group: { id: 'needs-you', title: 'Needs you now' } })).toEqual(['Linen', WHY, false])
  expect(wordsOf({ openLead: 'harbor' })).toEqual([WHY, '', true])
})
