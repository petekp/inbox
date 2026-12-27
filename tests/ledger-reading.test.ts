import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { idsInSaved, savedReadAgain } from '../core/domain/ledger-reading'
import { closedByAgent, finding, question, sessionWith, T0 } from './ui-controller-helpers'

const saved = { ...sessionWith({ items: [question('i1')], findings: [finding('f2')] }).ledger, nextId: 3, turn: 4 }

test('rows added while the saved ledger could not be read come along under ids it has not used', () => {
  const asked = sessionWith({ items: [question('i1'), question('i3')], findings: [finding('f2')] })
  const meanwhile = { ...closedByAgent(asked, 'i3', T0).ledger, turn: 2, personTurns: [1, 2] }
  const newIds = idsInSaved(saved, ['i1', 'i3', 'f2', 'goal', 'acme/app#12'])
  expect(newIds).toEqual({ i1: 'i3', i3: 'i4', f2: 'f5' })
  const read = savedReadAgain(saved, meanwhile, newIds)
  expect(read.items.map(i => [i.id, i.turn])).toEqual([
    ['i1', 1],
    ['i3', 5],
  ])
  expect(read.closed.map(c => [c.id, c.item?.id ?? 'i4'])).toEqual([['i4', 'i4']])
  expect(read.findings.map(f => f.id)).toEqual(['f2', 'f5'])
  expect([read.nextId, read.turn, read.personTurns.slice(-2)]).toEqual([6, 6, [5, 6]])
})

test('a row nobody typed on stays out, and a distinct id survives even when its row is gone', () => {
  const meanwhile = { ...sessionWith({ items: [question('i1')] }).ledger, turn: 1 }
  expect(savedReadAgain(saved, meanwhile, {}).items.map(i => i.id)).toEqual(['i1'])
  expect(idsInSaved(saved, ['i9'])).toEqual({ i9: 'i9' })
})
