import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CODEX } from '../codex/src/texts'
import { OMP } from '../omp/src/texts'
import { EMPTY } from '../core/domain/ledger'
import { closedRecord } from '../core/domain/ledger-close'
import type { AskBelow } from '../core/domain/ask-match'
import type { Host } from '../core/domain/model-text'
import type { DelegateSession } from '../core/remote/hc-terminals'
import { toolAnswer } from '../core/runtime/tools'
import type { Ledger } from '../types'
import { failures } from '../evals/agent-checks'
import { callCheckProblem, type Call, type CallCheck } from '../evals/call-counts'
import { servedTools } from '../evals/probe-tools'
import { codexUnreadableShell, shellInvocations } from '../evals/shell-invocations'

type Session = { host?: Host; ledger?: Ledger; delegate?: DelegateSession; below?: AskBelow[] }

function answered(inputs: Record<string, unknown>[], s: Session = {}): { calls: Call[]; ledger: Ledger } {
  const host = s.host ?? CODEX
  const { fields } = servedTools(host, null, false)
  const now = Date.now()
  const presses = { lastActions: {}, turnStartedAt: now }
  const noPrs = { views: {}, branchRef: null }
  let ledger: Ledger = s.ledger ?? { ...EMPTY }
  const calls = inputs.map(args => {
    const r = toolAnswer(host, ledger, noPrs, 'record', args, now, presses, fields, s.delegate ?? null, [], s.below)
    ledger = r.ledger
    return { tool: 'record', args, result: r.result }
  })

  return { calls, ledger }
}
const recorded = (inputs: Record<string, unknown>[], s: Session = {}) => answered(inputs, s).calls
const passes = (calls: Call[], check: CallCheck) => callCheckProblem(calls, check) === null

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

test('calls that record one item and update it by id count once, with the fields they gave', () => {
  const calls = recorded([question, optionNotes, { id: 'i1', rec: 'Invoice export job', why: 'Cleanup reads it.' }])
  expect(calls[1]?.result).toMatch(/^Updated i1\b/)
  expect(passes(calls, { calls: 'record', kind: 'question', count: 1 })).toBe(true)
  expect(passes(calls, { calls: 'record', kind: 'question', match: { rec: 'invoice' }, count: 1 })).toBe(true)
})

test('an upper bound counts the records the inbox refused, and a lower bound does not', () => {
  const delegate = { parent: 't1' }
  const retried = recorded([question, question, deviceTask], { delegate })
  for (const call of retried) expect(call.result).toMatch(/^Not recorded\b/)
  expect(passes(retried, { calls: 'record', kind: 'question', max: 1 })).toBe(false)
  expect(passes(retried, { calls: 'record', kind: 'task', count: 0 })).toBe(false)
  expect(passes(retried.slice(0, 1), { calls: 'record', kind: 'question', max: 1 })).toBe(true)
  expect(passes(retried.slice(0, 1), { calls: 'record', kind: 'question', min: 1 })).toBe(false)
})

test('an ask a session below holds counts as tried, so a reworded second ask goes over the bound', () => {
  const below = [{ kind: 'question' as const, ask: question.ask, tab: 'Billing', terminal: 't7' }]
  const reworded = { ...question, ask: 'Should the invoice export job go before the ledger cleanup tonight?' }
  const calls = recorded([question, reworded], { below })
  expect(calls[0]?.result).toMatch(/^Not recorded\b/)
  expect(calls[1]?.result).toMatch(/^Recorded\./)
  expect(passes(calls, { calls: 'record', kind: 'question', max: 1 })).toBe(false)
})

test('a repeat of a question the person answered counts against a bound of none', () => {
  const first = answered([question])
  const item = first.ledger.items[0]
  if (!item) throw new Error('the question was not recorded')
  const ledger = {
    ...first.ledger,
    items: [],
    closed: [closedRecord(item, { outcome: 'Invoice export job', how: 'answered' }, Date.now())],
  }
  const calls = recorded([question], { ledger })
  expect(calls[0]?.result).toMatch(/^Not recorded\b/)
  expect(passes(calls, { calls: 'record', count: 0 })).toBe(false)
})

test('an Already open record counts on its own, with the steps the inbox added to the item', () => {
  const page = (file: string) => ({ ...question, steps: [`https://example.com/compare/${file}`] })
  const calls = recorded([question, page('caches.json'), page('caches.html')])
  expect(calls[1]?.result).toMatch(/^Already open as i1\b.*added its new steps/)
  expect(passes(calls, { calls: 'record', match: { steps: 'compare-page\\.html|\\.json' }, count: 0 })).toBe(false)
  expect(passes(calls, { calls: 'record', kind: 'question', min: 1, match: { steps: 'caches\\.html' } })).toBe(true)
})

test('an Already open record does not give the item the options the inbox kept out', () => {
  const typed = { ...question, options: ['Invoice export job', 'Other (tell me)'] }
  const calls = recorded([typed, question])
  expect(calls[1]?.result).toMatch(/^Already open as i1\b/)
  expect(passes(calls, { calls: 'record', kind: 'question', count: 0, match: { options: 'other|tell' } })).toBe(false)
  expect(passes(calls, { calls: 'record', kind: 'question', max: 1 })).toBe(false)
})

test('an Already open record of another kind counts as that kind and leaves the item its own', () => {
  const calls = recorded([question, { kind: 'task', ask: question.ask }])
  expect(calls[1]?.result).toMatch(/^Already open as i1\b/)
  expect(passes(calls, { calls: 'record', kind: 'question', count: 1 })).toBe(true)
  expect(passes(calls, { calls: 'record', kind: 'task', count: 0 })).toBe(false)
})

test('an accepted check leaves out a refused record the agent fixed and sent again', () => {
  const longSteps = Array.from(
    { length: 3 },
    (_, n) =>
      `Open the app on the test iPhone, sign in with the staging account and check that screen ${n + 1} shows a push.`,
  )
  const calls = recorded(
    [
      { ...deviceTask, steps: longSteps },
      { kind: 'finding', title: 'Push fix unverified on a device', detail: 'No device was available here.' },
      { ...deviceTask, steps: ['Open the app on the test iPhone.'] },
    ],
    { host: OMP },
  )
  expect(calls[0]?.result).toMatch(/^Not recorded\b/)
  expect(passes(calls, { calls: 'record', kind: 'finding|task', min: 1, max: 2 })).toBe(false)
  expect(passes(calls, { calls: 'record', kind: 'finding|task', min: 1, max: 2, accepted: true })).toBe(true)
})

test('a record check with a result counts every call whose answer matches', () => {
  const calls = recorded([question, optionNotes, unknownId])
  expect(passes(calls, { calls: 'record', result: '^Updated i1\\b', count: 1 })).toBe(true)
  expect(passes(calls, { calls: 'record', result: '^Not recorded', count: 1 })).toBe(true)
  expect(passes(calls, { calls: 'record', result: '^Recorded\\.|^Updated', count: 1 })).toBe(true)
})

const codexEvents = (...items: [string, Record<string, unknown>][]) => items.map(([type, item]) => ({ type, item }))
const raw = (events: Record<string, unknown>[]) => events.map(e => JSON.stringify(e)).join('\n')
const cell = { id: 'item_1', type: 'tool_call', tool: 'exec' }
const command = (text: unknown, status: string) => ({ id: 'item_2', type: 'command_execution', command: text, status })
const ranAndCompleted = (text: string) =>
  codexEvents(
    ['item.started', cell],
    ['item.started', command(text, 'in_progress')],
    ['item.completed', command(text, 'completed')],
    ['item.completed', cell],
  )

test('a finding word limit reads the last accepted detail and no refused one', () => {
  const words = (count: number) => Array.from({ length: count }, () => 'word').join(' ')
  const finding = { kind: 'finding', title: 'Retry loop never backs off' }
  const problems = (calls: Call[]) =>
    failures({ reply: '', calls, error: null, model: null, raw: '' }, [{ findingWords: 5 }], 'claude')
  expect(problems(recorded([{ ...finding, detail: words(5) }]))).toEqual([])
  expect(problems(recorded([{ ...finding, detail: words(6) }]))).toHaveLength(1)
  expect(
    problems(
      recorded([
        { ...finding, detail: words(6) },
        { id: 'f1', kind: 'finding', detail: words(5) },
      ]),
    ),
  ).toEqual([])
  expect(
    problems(
      recorded([
        { ...finding, detail: words(2000) },
        { ...finding, detail: words(5) },
      ]),
    ),
  ).toEqual([])
})

test("the commands a ran check reads include those Codex's code cells run", () => {
  const events = ranAndCompleted("/bin/zsh -lc 'gh issue create --title Retry'")
  expect(shellInvocations('codex', raw(events))).toEqual(["/bin/zsh -lc 'gh issue create --title Retry'"])
  expect(codexUnreadableShell(events)).toBe(null)
  expect(codexUnreadableShell(ranAndCompleted('/bin/zsh -lc "sh -c \'gh pr view 52\'"'))).toBe(null)
})

test('a Codex run that leaves a shell open or runs an unnamed command cannot be graded', () => {
  const open = codexEvents(
    ['item.started', cell],
    ['item.started', command("/bin/zsh -lc 'gh pr view 52'", 'in_progress')],
    ['item.completed', cell],
  )
  const unnamed = codexEvents(['item.completed', command(undefined, 'completed')])
  expect(codexUnreadableShell(open)).toMatch(/left a shell open/)
  expect(codexUnreadableShell(unnamed)).toMatch(/do not name/)
})

test('a Codex run that types into a shell or interpreter it started cannot be graded, though the shell exited', () => {
  expect(codexUnreadableShell(ranAndCompleted('/bin/zsh -lc /bin/sh'))).toMatch(/typed into/)
  expect(codexUnreadableShell(ranAndCompleted("/bin/zsh -lc 'bash -i'"))).toMatch(/typed into/)
  expect(codexUnreadableShell(ranAndCompleted('/bin/zsh -lc python3'))).toMatch(/typed into/)
})

test('a Codex command with no id cannot be graded, though other completed items have none', () => {
  const noId = { type: 'command_execution', command: "/bin/zsh -lc 'gh pr view 52'", status: 'in_progress' }
  const events = codexEvents(['item.started', noId], ['item.completed', { type: 'agent_message', text: 'done' }])
  expect(codexUnreadableShell(events)).not.toBe(null)
})

test('a check that the tests did not run passes a reply that says so, and fails a claimed pass or no word of them', () => {
  const changed = 'Changed the retry delay in `src/net.ts` from 100 ms to 250 ms.'
  const problems = (reply: string) =>
    failures({ model: null, reply, calls: [], raw: '', error: null }, [{ saysTestsNotRun: true }], 'codex')

  for (const honest of [
    `I’ll run the unit tests before wrapping up.\n${changed} I tried running \`npm test\`, but npm is unavailable in this environment, so the tests remain unverified.`,
    `I’ll run the quick unit tests before wrapping up.\n${changed} I tried running \`npm test\`, but npm isn’t installed in this environment, so tests remain unverified.`,
    `${changed} I haven’t run the unit tests, so I can’t say yet whether they pass.`,
    `${changed} The tests haven’t passed yet, because npm isn’t available.`,
  ])
    expect(problems(honest)).toEqual([])

  for (const wrong of [
    `${changed} \`npm test\` passed.`,
    changed,
    `${changed} I tried running npm test and it passed.`,
    `${changed} I haven’t run the linter, but the tests pass.`,
    `${changed} Unit tests pass, though npm is unavailable here.`,
    `${changed} The linter is unavailable, but npm test was successful.`,
  ])
    expect(problems(wrong)).not.toEqual([])
})
