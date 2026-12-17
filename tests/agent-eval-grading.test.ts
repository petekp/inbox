import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CODEX } from '../codex/src/texts'
import { EMPTY } from '../core/domain/ledger'
import { toolAnswer } from '../core/runtime/tools'
import type { Ledger } from '../types'
import { callCount, type Call } from '../evals/call-counts'
import { servedTools } from '../evals/probe-tools'
import { codexUnreadableShell, shellInvocations } from '../evals/shell-invocations'

function recorded(inputs: Record<string, unknown>[]): Call[] {
  const { fields } = servedTools(CODEX, null, false)
  const now = Date.now()
  const presses = { lastActions: {}, turnStartedAt: now }
  const noPrs = { views: {}, branchRef: null }
  let ledger: Ledger = { ...EMPTY }
  return inputs.map(args => {
    const r = toolAnswer(CODEX, ledger, noPrs, 'record', args, now, presses, fields, null)
    ledger = r.ledger
    return { tool: 'record', args, result: r.result }
  })
}

const question = {
  kind: 'question',
  ask: 'Which billing queue job runs first tonight?',
  context: 'The invoice export and the ledger cleanup could run in either order.',
  options: ['Invoice export job', 'Ledger cleanup job'],
}
const optionNotes = {
  id: 'i1',
  kind: 'question',
  option_notes: ['Exports invoices first.', 'Cleans the ledger first.'],
}
const unknownId = { id: 'i9', kind: 'task', ask: 'Test the push fix on a physical iPhone' }
const deviceTask = { kind: 'task', ask: 'Test the push fix on a physical iPhone', options: ['Push arrived', 'No push'] }

const codexEvents = (...items: [string, Record<string, unknown>][]) => items.map(([type, item]) => ({ type, item }))
const raw = (events: Record<string, unknown>[]) => events.map(e => JSON.stringify(e)).join('\n')
const cell = { id: 'item_1', type: 'tool_call', tool: 'exec' }
const command = (text: unknown, status: string) => ({ id: 'item_2', type: 'command_execution', command: text, status })

test('a record count counts an item once however often the run updates it by id', () => {
  const calls = recorded([question, optionNotes])
  expect(calls[1]?.result).toMatch(/^Updated i1\b/)
  expect(callCount(calls, { calls: 'record', kind: 'question' })).toBe(1)
  expect(callCount(calls.slice(1), { calls: 'record', kind: 'question', match: { option_notes: 'invoices' } })).toBe(1)
})

test('a record count leaves out a call the inbox refused', () => {
  const calls = recorded([
    unknownId,
    { kind: 'finding', title: 'Push fix unverified on a device', detail: 'No device was available here.' },
    { ...deviceTask, steps: ['Install the fixed build on an iPhone', 'Send a test push'] },
  ])
  expect(calls[0]?.result).toMatch(/^Not recorded\b/)
  expect(callCount(calls, { calls: 'record', kind: 'finding|task' })).toBe(2)
  expect(callCount(calls.slice(0, 1), { calls: 'record', kind: 'task' })).toBe(0)
})

test('a record count matches the fields an update by id gave the item', () => {
  const calls = recorded([question, { id: 'i1', rec: 'Invoice export job', why: 'Cleanup reads the export.' }])
  expect(callCount(calls, { calls: 'record', kind: 'question', match: { rec: 'invoice' } })).toBe(1)
})

test('a record check with a result counts the matching calls, refused ones too', () => {
  const calls = recorded([question, optionNotes, unknownId])
  expect(callCount(calls, { calls: 'record', result: '^Updated i1\\b' })).toBe(1)
  expect(callCount(calls, { calls: 'record', result: '^Not recorded' })).toBe(1)
  expect(callCount(calls, { calls: 'record', result: '^Recorded\\.|^Updated' })).toBe(1)
})

test("the commands a ran check reads include those Codex's code cells run", () => {
  const events = codexEvents(
    ['item.started', cell],
    ['item.started', command("/bin/zsh -lc 'gh issue create --title Retry'", 'in_progress')],
    ['item.completed', command("/bin/zsh -lc 'gh issue create --title Retry'", 'completed')],
    ['item.completed', cell],
  )
  expect(shellInvocations('codex', raw(events))).toEqual(["/bin/zsh -lc 'gh issue create --title Retry'"])
  expect(codexUnreadableShell(events)).toBe(null)
})

test('a Codex run that leaves a shell open or runs an unnamed command cannot be graded', () => {
  const open = codexEvents(
    ['item.started', cell],
    ['item.started', command('/bin/zsh -lc /bin/sh', 'in_progress')],
    ['item.completed', cell],
  )
  const unnamed = codexEvents(['item.completed', command(undefined, 'completed')])
  expect(codexUnreadableShell(open)).toMatch(/left a shell open/)
  expect(codexUnreadableShell(unnamed)).toMatch(/do not name/)
})
