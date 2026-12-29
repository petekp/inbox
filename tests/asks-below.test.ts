import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { AskBelow } from '../core/domain/ask-match'
import type { Run } from '../core/domain/gh'
import type { SummaryAsk, SessionSummary } from '../core/domain/session-tree'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { asksBelowReader, sessionsBelow } from '../core/remote/asks-below'
import { herdrTarget } from '../core/remote/herdr'
import { recorded } from '../core/runtime/session-presses'
import { runUpdates } from '../core/runtime/session-host'
import { emptySession } from '../core/view/session-files'
import { fakeHost } from './session-fake-host'
import { finishTurn } from './session-helpers'

const META = herdrTarget({ HC_TERMINAL_ID: 't9', HOME: '/home/person' })

const FOLDER = '/state/inbox/summaries'

function hcList(terminals: object[]): Run {
  const stdout = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { terminals } })

  return async argv =>
    argv[0] === '/bin/sh' && argv[3] === 'hc' ? { code: 0, stdout, stderr: '' } : { code: 1, stdout: '', stderr: '' }
}

function terminal(address: string, sessionId: string, labels: Record<string, string>, state = 'live') {
  return { address, state, status: { app: 'claude-code' }, labels: { 'inbox.session': sessionId, ...labels } }
}

function ask(kind: SummaryAsk['kind'], title: string): SummaryAsk {
  return {
    id: 'i1',
    kind,
    title,
    context: null,
    options: [],
    rec: null,
    recReason: null,
    isDesignChoice: false,
    desktopOnly: false,
    at: 1,
    holdsUp: [],
    actions: [],
  }
}

function summary(sessionId: string, asks: SummaryAsk[], pid = 1, repo?: string): SessionSummary {
  return {
    format: 1,
    sessionKey: `local:local:${sessionId}`,
    sessionId,
    provider: 'local',
    client: 'claude-code',
    host: 'local',
    name: sessionId,
    project: null,
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'waiting',
    writtenAt: 1,
    pid,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: asks.length, findings: 0, prs: 0 },
    asks,
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    ...(repo ? { repo } : {}),
    capabilities: { canFocus: false, remoteActions: [] },
  }
}

function summaryFiles(byName: Record<string, SessionSummary>) {
  return {
    list: async (folder: string) => (folder === FOLDER ? Object.keys(byName) : []),
    read: async (path: string) => {
      const s = byName[path.slice(FOLDER.length + 1)]
      return s ? JSON.stringify(s) : null
    },
    livePids: async (pids: number[]) => new Set(pids.filter(p => p === 1)),
  }
}

describe('sessionsBelow', () => {
  test("reads the open questions and tasks of every running session under this one, and none of another fleet's or of a terminal back at its shell", async () => {
    const run = hcList([
      terminal('t9', 's9', { 'fleet.role': 'meta-coordinator' }),
      terminal('t1', 's1', { 'fleet.parent': 't9', 'fleet.role': 'coordinator', 'inbox.title': 'Herdr Setup' }),
      terminal('t2', 's2', { 'fleet.parent': 't1', where: 'inbox / Fix pills' }),
      terminal('t3', 's3', { 'fleet.parent': 't9' }, 'finished'),
      terminal('t4', 's4', {}),
      terminal('t5', 's5', { 'fleet.parent': 't1' }),
      { ...terminal('t6', 's6', { 'fleet.parent': 't9' }), status: {} },
    ])
    const files = summaryFiles({
      'claude-code-s1.json': summary(
        's1',
        [ask('question', 'Merge PR 1480 into next?'), ask('permission', 'Allow rm?')],
        1,
        'acme/site',
      ),
      'codex-s2.json': summary('s2', [ask('task', 'Sign in to npm')], 1, 'acme/app'),
      'claude-code-s3.json': summary('s3', [ask('question', 'Ship it?')]),
      'claude-code-s4.json': summary('s4', [ask('question', 'Use Redis?')], 1, 'globex/other'),
      'claude-code-s5.json': summary('s5', [ask('question', 'Retry CI?')], 2, 'globex/ended'),
      'claude-code-s6.json': summary('s6', [ask('question', 'Drop the cache?')]),
    })

    const below = await sessionsBelow(META, run, files, '/state/inbox')
    expect(below.asks).toEqual([
      { kind: 'question', ask: 'Merge PR 1480 into next?', tab: 'Herdr Setup', terminal: 't1' },
      { kind: 'task', ask: 'Sign in to npm', tab: 'Fix pills', terminal: 't2' },
    ])
    expect(below.repos).toEqual(['acme/site', 'acme/app'])
    expect(await sessionsBelow(META, run, files, null)).toEqual({ asks: [], repos: [] })
    expect(await sessionsBelow(null, run, files, '/state/inbox')).toEqual({ asks: [], repos: [] })
  })
})

test('asks of a session that may have ended say so, when nothing could tell whether its process runs', async () => {
  const run = hcList([
    terminal('t9', 's9', { 'fleet.role': 'meta-coordinator' }),
    terminal('t1', 's1', { 'fleet.parent': 't9', 'inbox.title': 'Billing' }),
  ])
  const files = { ...summaryFiles({ 'claude-code-s1.json': summary('s1', [ask('question', 'Ship it?')]) }) }
  const read = async (livePids: typeof files.livePids | (() => Promise<null>)) =>
    (await sessionsBelow(META, run, { ...files, livePids }, '/state/inbox')).asks.map(b => b.mayHaveEnded)

  expect(await read(files.livePids)).toEqual([undefined])
  expect(await read(async () => null)).toEqual([true])
})

describe('the record tool under a coordinator', () => {
  const below = [
    {
      kind: 'question' as const,
      ask: 'Merge PR 1480 into next now that CI is green?',
      tab: 'Herdr Setup',
      terminal: 't1',
    },
  ]
  const record = (input: Record<string, unknown>) =>
    recorded(CLAUDE_CODE, emptySession(), 'record', input, 1, TOOL_FIELDS, null, [], below)

  test('refuses an ask a session under it has open, as either kind, naming its tab and ask, and records nothing', () => {
    const same = record({
      kind: 'question',
      ask: 'Merge PR 1480 into next now that CI is green?',
      options: ['Yes', 'No'],
    })
    const reworded = record({
      kind: 'question',
      ask: 'Herdr Setup asks whether to merge PR 1480 into next now',
      options: ['Yes', 'No'],
    })
    const asTask = record({ kind: 'task', ask: 'Merge PR 1480 into next' })
    const mayWe = record({ kind: 'question', ask: 'May we merge PR 1480 into next now?', options: ['Yes', 'No'] })
    const approve = record({ kind: 'question', ask: 'Approve merging PR 1480 into next now?', options: ['Yes', 'No'] })

    expect(same.result).toBe(
      'Not recorded: Herdr Setup (t1) already has this open: "Merge PR 1480 into next now that CI is green?". Name that tab in your reply.',
    )
    expect([reworded.result, asTask.result, mayWe.result, approve.result]).toEqual(Array(4).fill(same.result))
    expect([same, reworded, asTask, mayWe, approve].map(r => [r.state.ledger.items, r.personLine])).toEqual([
      [[], null],
      [[], null],
      [[], null],
      [[], null],
      [[], null],
    ])
  })

  test('refuses a long ask that the summary of the session under it cut', () => {
    const long = `Merge PR 1480 into next now that CI is green, the release notes are written, ${'and every reviewer approved it '.repeat(4)}with configuration checks`
    const cut = `${long.slice(0, 159)}…`
    const answer = recorded(
      CLAUDE_CODE,
      emptySession(),
      'record',
      { kind: 'question', ask: long },
      1,
      TOOL_FIELDS,
      null,
      [],
      [{ kind: 'question', ask: cut, tab: 'Herdr Setup', terminal: 't1' }],
    )

    expect(answer.state.ledger.items).toEqual([])
  })

  test('records another ask about the same PR that adds its own subject, and a finding', () => {
    const rebase = record({ kind: 'question', ask: 'Rebase PR 1480 onto next now?', options: ['Yes', 'No'] })
    const main = record({
      kind: 'question',
      ask: 'Merge PR 1480 into main instead of next now?',
      options: ['Yes', 'No'],
    })
    const approveRebase = record({
      kind: 'question',
      ask: 'Approve rebasing PR 1480 onto next now?',
      options: ['Yes', 'No'],
    })
    const finding = record({
      kind: 'finding',
      title: 'Merge PR 1480 into next now?',
      detail: 'It is green.',
      finding_kind: 'issue',
    })

    expect([rebase, main, approveRebase].flatMap(r => r.state.ledger.items.map(i => i.ask))).toEqual([
      'Rebase PR 1480 onto next now?',
      'Merge PR 1480 into main instead of next now?',
      'Approve rebasing PR 1480 onto next now?',
    ])
    expect(finding.state.ledger.findings).toHaveLength(1)
  })

  test('refuses a record by id with no kind that rewords an open question into an ask below, and reads the asks below for it', async () => {
    const open = record({ kind: 'question', ask: 'Rebase PR 1480 onto next now?', options: ['Yes', 'No'] }).state
    const byId = { id: 'i1', ask: 'Merge PR 1480 into next now that CI is green?' }
    const reworded = recorded(CLAUDE_CODE, open, 'record', byId, 2, TOOL_FIELDS, null, [], below)

    expect(reworded.result).toStartWith('Not recorded: Herdr Setup (t1) already has this open')
    expect(reworded.state.ledger.items.map(i => i.ask)).toEqual(['Rebase PR 1480 onto next now?'])
    const run = hcList([
      terminal('t9', 's9', {}),
      terminal('t1', 's1', { 'fleet.parent': 't9', 'inbox.title': 'Herdr Setup' }),
    ])
    const childAsk = 'Merge PR 1480 into next now that CI is green?'
    const files = summaryFiles({ 'claude-code-s1.json': summary('s1', [ask('question', childAsk)]) })
    const read = asksBelowReader(META, run, files, '/state/inbox')
    const reads = await Promise.all([byId, { kind: 'question' }, { kind: 'finding' }].map(read))
    expect(reads.map(asks => asks.map(a => a.ask))).toEqual([[childAsk], [childAsk], []])
  })

  test("refuses a delegate's record by id with no kind of a question it recorded before it was a delegate", () => {
    const open = record({ kind: 'question', ask: 'Rebase PR 1480 onto next now?', options: ['Yes', 'No'] }).state
    const edit = recorded(CLAUDE_CODE, open, 'record', { id: 'i1', ask: 'Rebase it now?' }, 2, TOOL_FIELDS, {
      parent: 't1',
    })

    expect(edit.result).toMatch(/^Not recorded: this is a delegate session/)
    expect(edit.state.ledger.items.map(i => i.ask)).toEqual(['Rebase PR 1480 onto next now?'])
  })
})

describe('a line the inbox model adds under a coordinator that points at an ask below', () => {
  const retry = 'Retry a failed payment after an hour or a day?'
  const billing = { kind: 'question' as const, ask: retry, tab: 'Billing', terminal: 't31' }
  const search = { kind: 'task' as const, ask: 'Sign in to the search console', tab: 'Search index', terminal: 't32' }
  const added = async (line: string, below: AskBelow[] = [billing, search]) => {
    const { host } = fakeHost(async () => line)
    await host.update(s => finishTurn(s, 'The export is done.'))
    await runUpdates({ ...host, sessionsBelow: async () => ({ asks: below, repos: [] }) })

    return (await host.read()).ledger.items.length > 0
  }
  const task = (ask: string) => `NEW: do | - | ${ask} | - | -`
  const pointer = "Answer the billing tab's question on how to retry"

  for (const ask of [
    pointer,
    "Answer the billing tab's question",
    "Reply to Billing's question about failed payments.",
    "Respond to the billing session's questions regarding retries",
  ])
    test(`adds none for "${ask}"`, async () => {
      expect(await added(task(ask))).toBe(false)
    })

  for (const [held, ask] of [
    ['another act', 'Approve the failed payment in the billing tab'],
    ['a second request', "Answer the billing tab's question on retries and approve the payment"],
    ['a second sentence', "Answer the billing tab's question on retries. Restart its worker"],
    ['a condition', "Answer the billing tab's question about retries only if the audit fails"],
    ['a deadline with no topic', "Answer the billing tab's question by Friday"],
    ['a number the question lacks', "Answer the billing tab's question about payment 1502"],
    ['another topic', "Answer the billing tab's question about the invoice footer"],
    ['part of a tab name', "Answer the search tab's question"],
    ['a session with only a task open', "Answer the search index tab's question"],
    ['a session with nothing open', "Answer the export tab's question"],
  ] as const)
    test(`adds one with ${held}`, async () => {
      expect(await added(task(ask))).toBe(true)
    })

  test("adds the person's own TODO line and a question with choices, in the same words", async () => {
    expect(await added(`TODO: ${pointer}`)).toBe(true)
    expect(await added(`NEW: decide | - | ${pointer} | An hour / A day | -`)).toBe(true)
  })

  test('adds a pointer when two sessions have that tab name, or its session may have ended', async () => {
    expect(await added(task(pointer), [billing, { ...billing, terminal: 't33' }])).toBe(true)
    expect(await added(task(pointer), [{ ...billing, mayHaveEnded: true }])).toBe(true)
  })
})

describe('the update under a coordinator', () => {
  const below = [
    {
      kind: 'question' as const,
      ask: 'Merge PR 1480 into next now that CI is green?',
      tab: 'Herdr Setup',
      terminal: 't1',
    },
  ]
  const answer = [
    'NEW: decide | 1 | Herdr Setup asks whether to merge PR 1480 into next | Yes / No | Yes',
    'NEW: decide | 2 | Use Redis for the session cache? | Yes / No | Yes',
    'TODO: Merge PR 1480 into next',
  ].join('\n')

  test('adds no question or task that repeats an ask a session under it has open, from a reply or a catch-up, and adds the rest', async () => {
    const replied = fakeHost(async () => answer).host
    await replied.update(s => finishTurn(s, 'Herdr Setup waits on the merge of PR 1480.'))
    await runUpdates({ ...replied, sessionsBelow: async () => ({ asks: below, repos: [] }) })

    const caughtUp = fakeHost(async () => null).host
    await caughtUp.update(s => ({ ...s, presence: { ...s.presence, ledgerState: 'behind' as const } }))
    await runUpdates({
      ...caughtUp,
      sessionsBelow: async () => ({ asks: below, repos: [] }),
      catchUp: async () => ({
        kind: 'reply',
        text: answer,
        source: null,
        conversation: null,
        statusCall: null,
        heard: null,
      }),
    })

    for (const host of [replied, caughtUp])
      expect((await host.read()).ledger.items.map(i => i.ask)).toEqual(['Use Redis for the session cache?'])
  })
})
