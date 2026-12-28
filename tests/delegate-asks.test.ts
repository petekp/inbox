import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { namesSubject } from '../core/domain/ask-subject'
import { UNSTARTABLE_CODE } from '../core/domain/gh'
import type { Run } from '../core/domain/gh'
import { delegateSession, delegatesInHc, readDelegateSession } from '../core/remote/hc-terminals'
import { herdrTarget } from '../core/remote/herdr'
import { EMPTY } from '../core/domain/ledger'
import { applyUpdate } from '../core/domain/ledger-update'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { parseReply } from '../core/domain/reply-parse'
import type { Update } from '../core/domain/reply-parse'
import { emptySession } from '../core/view/session-files'
import { recorded } from '../core/runtime/session-presses'
import { appliedCatchUp } from '../core/runtime/session-status'
import { applied, endTurn, notePrompt, turnEnded } from '../core/runtime/session-turns'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import type { Session } from '../types'

const TERMINAL = herdrTarget({ HC_TERMINAL_ID: 't9', HOME: '/home/person' })

const COORDINATOR = { address: 't1', state: 'live', status: { app: 'claude-code' }, labels: { 'inbox.session': 's1' } }

function hcList(terminals: object[] | string, code = 0): { run: Run; calls: string[] } {
  const calls: string[] = []
  const stdout =
    typeof terminals === 'string' ? terminals : JSON.stringify({ jsonrpc: '2.0', id: 1, result: { terminals } })
  const run: Run = async argv => {
    calls.push(argv.join(' '))
    return argv[0] === '/bin/sh' && argv[3] === 'hc'
      ? { code, stdout, stderr: '' }
      : { code: 1, stdout: '', stderr: '' }
  }

  return { run, calls }
}

function parsed(reply: string): Update {
  const update = parseReply(reply)
  if (!update) throw new Error(`no update in ${reply}`)
  return update
}

describe('namesSubject', () => {
  test('keeps asks from real sessions that name a PR, a file, a command, a quoted name or a thing of their own', () => {
    for (const ask of [
      'Merge #687?',
      'Mark draft PR #3880 ready for review?',
      'Run ./scripts/check.sh on the branch?',
      'Run check.sh on the bundle PR?',
      'Keep drafts through a send in every look?',
      'Approve the asset-delivery proposal?',
      'Can reps react on WhatsApp?',
      'Merge the release branch?',
      'Name the command "greet"?',
      'Open https://example.com/pr/12 in the browser?',
      'Close ENG-412?',
    ])
      expect([ask, namesSubject(ask)]).toEqual([ask, true])
  })

  test('drops asks from real sessions that name nothing the person could tell apart from another ask', () => {
    for (const ask of [
      'Proceed?',
      'Push / Not yet',
      'Go ahead and build the design?',
      'Fix problems 2, 3 and 4 in this branch?',
      'Commit the 5 files, push, and open draft PR?',
      'Push the branch and open a draft PR?',
      'Mark the draft PR ready for review?',
      'Which variant should I build: A, B, or C?',
      'Start now / Later, I’ll say when',
      'Deploy now?',
    ])
      expect([ask, namesSubject(ask)]).toEqual([ask, false])
  })
})

describe('applyUpdate', () => {
  test('adds no question or task for a NEW or TODO line whose ask names no subject, and adds the rest', () => {
    const update = parsed(
      [
        'NEW: decide | 1 | Proceed? | yes / no | yes',
        'NEW: decide | 2 | Use Redis for the session cache? | yes / no | yes',
        'NEW: do | - | Push the branch and open a draft PR? | - | -',
        'TODO: Start now',
        'TODO: Rename greet.mjs',
      ].join('\n'),
    )
    const ledger = applyUpdate({ ...EMPTY, turn: 1 }, update, 1000, 1)

    expect(ledger.items.map(i => i.ask)).toEqual([
      'Use Redis for the session cache?',
      'Ready to start on Rename greet.mjs?',
    ])
  })
})

describe('delegateSession', () => {
  test('reads a terminal with a parent label or fleet.domain and a running coordinator as a delegate’s, with its brief, and a coordinator’s or one only Herdr places as none', async () => {
    const cases: [object, unknown][] = [
      [{ address: 't9', parent: 't1', labels: { 'fleet.domain': 'inbox', 'fleet.task': 'asks' } }, { parent: 't1' }],
      [{ address: 't9', parent: 't1', labels: {} }, null],
      [{ address: 't9', parent: null, labels: { 'inbox.parent': 's1' } }, { parent: 't1' }],
      [
        { address: 't9', labels: { 'fleet.parent': 't1', 'fleet.brief': '/w/B.md\n' } },
        { parent: 't1', brief: '/w/B.md' },
      ],
      [{ address: 't9', parent: null, labels: { 'fleet.domain': 'inbox' } }, null],
      [{ address: 't9', parent: 't1', labels: { 'fleet.domain': 'inbox', 'fleet.role': 'coordinator' } }, null],
      [{ address: 't9', parent: 't1', labels: { 'inbox.role': 'meta-coordinator' } }, null],
      [{ address: 't9', parent: null, labels: { 'fleet.domain': ' ' } }, null],
      [{ address: 't9', labels: {} }, null],
    ]
    for (const [own, expected] of cases)
      expect([own, await delegateSession(TERMINAL, hcList([own, COORDINATOR]).run)]).toEqual([own, expected])
  })

  test('routes the asks of a delegate whose Herdr parent is an ended coordinator to the live one its inbox.parent label names, and gives them to the person when no claim names a running one', async () => {
    const ended = {
      address: 't1',
      state: 'live',
      status: null,
      labels: { 'inbox.session': 's1', 'fleet.role': 'coordinator' },
    }
    const live = { ...COORDINATOR, address: 't5', labels: { 'inbox.session': 's5', 'fleet.role': 'coordinator' } }
    const own = (labels: object) => ({ address: 't9', parent: 't1', labels: { 'fleet.domain': 'inbox', ...labels } })

    expect(await delegateSession(TERMINAL, hcList([own({ 'inbox.parent': 't5' }), ended, live]).run)).toEqual({
      parent: 't5',
    })
    expect(
      await delegateSession(TERMINAL, hcList([own({ 'inbox.parent': 't7', 'fleet.parent': 's5' }), ended, live]).run),
    ).toEqual({ parent: 't5' })
    expect(await delegateSession(TERMINAL, hcList([own({ 'inbox.parent': 't7' }), live]).run)).toBeNull()
  })

  test('skips a parent label that names a terminal back at its shell with its old inbox.session label, tries the next claim, and gives the asks to the person when none runs an agent', async () => {
    const shell = { address: 't1', state: 'live', status: null, labels: { 'inbox.session': 's1' } }
    const live = { ...COORDINATOR, address: 't5', labels: { 'inbox.session': 's5' } }
    const own = (labels: object) => ({ address: 't9', parent: null, labels })

    expect(await delegateSession(TERMINAL, hcList([own({ 'fleet.parent': 't1' }), shell]).run)).toBeNull()
    expect(
      await delegateSession(TERMINAL, hcList([own({ 'inbox.parent': 't1', 'fleet.parent': 't5' }), shell, live]).run),
    ).toEqual({ parent: 't5' })
  })

  test('routes a delegate on a connected machine, whose core lists its terminals bare, to a coordinator on another machine while hc get shows it running, and gives its asks to the person when that read fails', async () => {
    const own = (labels: object = { 'fleet.domain': 'inbox' }) => ({ address: 't9', parent: 'mac/t1', labels })
    const answers = (terminal: object, read: { code: number; stdout?: string; stderr?: string }) => {
      const reads: string[] = []
      const run: Run = async argv => {
        if (argv[0] === '/bin/sh')
          return {
            code: 0,
            stdout: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { terminals: [terminal] } }),
            stderr: '',
          }
        reads.push(argv.slice(1).join(' '))
        return { stdout: '', stderr: '', ...read }
      }

      return { run, reads }
    }
    const found = (coordinator: object) => ({ code: 0, stdout: JSON.stringify(coordinator) })
    const notFound = { code: 3, stderr: JSON.stringify({ error: { kind: 'not_found' } }) }
    const running = {
      address: 'mac/t1',
      state: 'live',
      status: { app: 'claude-code', state: 'working' },
      labels: { 'inbox.session': 's1' },
    }
    const fromLabel = answers(own({ 'fleet.parent': 't5' }), found({ ...running, address: 'mac/t5' }))
    const atShell = { ...running, address: 'mac/t3', status: null }
    const shown = [atShell, { ...running, address: 'mac/t5' }]
    const pastShell: Run = async argv =>
      argv[0] === '/bin/sh'
        ? {
            code: 0,
            stdout: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: { terminals: [own({ 'inbox.parent': 'mac/t3', 'fleet.parent': 'mac/t5' })] },
            }),
            stderr: '',
          }
        : { code: 0, stdout: JSON.stringify(shown.find(t => t.address === argv[2]) ?? null), stderr: '' }

    expect(await delegateSession(TERMINAL, answers(own(), found(running)).run)).toEqual({ parent: 'mac/t1' })
    expect(await delegateSession(TERMINAL, fromLabel.run)).toEqual({ parent: 'mac/t5' })
    expect(fromLabel.reads).toContain('get mac/t5 --json')
    expect(await delegateSession(TERMINAL, pastShell)).toEqual({ parent: 'mac/t5' })
    expect(await delegateSession(TERMINAL, answers(own(), found({ ...running, status: null })).run)).toBeNull()
    expect(await delegateSession(TERMINAL, answers(own(), found({ ...running, state: 'finished' })).run)).toBeNull()
    expect(await delegateSession(TERMINAL, answers(own(), found({ ...running, labels: {} })).run)).toBeNull()
    expect(await delegateSession(TERMINAL, answers(own(), notFound).run)).toBeNull()
    expect(await delegateSession(TERMINAL, answers(own(), { code: -2 }).run)).toBeNull()
    expect(await delegateSession(TERMINAL, answers(own(), { code: 1, stderr: 'unavailable' }).run)).toBeNull()
    expect(await delegateSession(TERMINAL, answers(own(), { code: 0, stdout: 'not json' }).run)).toBeNull()
    expect(await readDelegateSession(TERMINAL, answers(own(), notFound).run)).toBeNull()
    expect(await readDelegateSession(TERMINAL, answers(own(), { code: -2 }).run)).toBe('unread')
    expect(await readDelegateSession(TERMINAL, answers(own(), { code: 0, stdout: 'not json' }).run)).toBe('unread')
  })

  test('routes a delegate that names only its fleet.domain to the coordinator of that domain on its own machine while an agent runs there', async () => {
    const own = { address: 't9', parent: null, labels: { 'fleet.domain': 'inbox' } }
    const coordinator = (address: string, status: object | null, domain = 'inbox') => ({
      address,
      state: 'live',
      status,
      labels: { 'inbox.session': `s-${address}`, 'fleet.role': 'coordinator', 'fleet.domain': domain },
    })

    expect(
      await delegateSession(TERMINAL, hcList([own, coordinator('t5', { app: 'codex' }), coordinator('t6', null)]).run),
    ).toEqual({ parent: 't5' })
    expect(await delegateSession(TERMINAL, hcList([own, coordinator('t5', { app: 'codex' }, 'other')]).run)).toBeNull()
  })

  test('a delegate routes its asks to the coordinator whose running delegates list it, across two machines that share terminal names', async () => {
    type Machine = 'mac' | 'm2'
    type Terminal = { machine: Machine; id: string; parent: string | null; labels: object; status?: object | null }
    const agent = { app: 'claude-code', state: 'working' }
    const world: Terminal[] = [
      {
        machine: 'mac',
        id: 't1',
        parent: null,
        labels: { 'inbox.session': 'a1', 'fleet.role': 'coordinator' },
        status: null,
      },
      {
        machine: 'mac',
        id: 't5',
        parent: null,
        labels: { 'inbox.session': 'a5', 'fleet.role': 'coordinator', 'fleet.domain': 'inbox' },
      },
      { machine: 'mac', id: 't7', parent: null, labels: { 'inbox.session': 'a7', 'fleet.role': 'coordinator' } },
      { machine: 'mac', id: 't24', parent: null, labels: { 'inbox.session': 'a24', 'inbox.role': 'meta-coordinator' } },
      { machine: 'mac', id: 't3', parent: 'mac/t1', labels: { 'fleet.parent': 't5' } },
      { machine: 'mac', id: 't2', parent: null, labels: { 'fleet.parent': 't24' } },
      { machine: 'mac', id: 't4', parent: 'mac/t24', labels: { 'fleet.role': 'coordinator', 'fleet.parent': 't24' } },
      { machine: 'mac', id: 't6', parent: null, labels: { 'fleet.domain': 'inbox' } },
      { machine: 'm2', id: 't7', parent: null, labels: { 'inbox.session': 'b7' } },
      { machine: 'm2', id: 't9', parent: 'mac/t1', labels: { 'fleet.parent': 't5' } },
      { machine: 'm2', id: 't8', parent: 'mac/t1', labels: { 'inbox.parent': 't7' } },
      { machine: 'm2', id: 't6', parent: null, labels: { 'fleet.domain': 'inbox' } },
    ]
    const other = (m: Machine): Machine => (m === 'mac' ? 'm2' : 'mac')
    const nameIn = (view: Machine, key: string) => {
      const [machine, id] = key.split('/') as [Machine, string]
      return machine === view ? id : `${machine}/${id}`
    }
    const keyIn = (view: Machine, address: string) => (address.includes('/') ? address : `${view}/${address}`)
    const shown = (view: Machine, t: Terminal) => ({
      address: nameIn(view, `${t.machine}/${t.id}`),
      parent: t.parent && nameIn(view, t.parent),
      state: 'live',
      status: t.status === undefined ? agent : t.status,
      labels: t.labels,
    })
    const runOn =
      (view: Machine): Run =>
      async argv => {
        const listsAll = view === 'mac'
        const terminals = world.filter(t => listsAll || t.machine === view).map(t => shown(view, t))
        if (argv[0] === '/bin/sh')
          return { code: 0, stdout: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { terminals } }), stderr: '' }
        const read = world.find(t => t.machine === other(view) && nameIn(view, `${t.machine}/${t.id}`) === argv[2])
        return read
          ? { code: 0, stdout: JSON.stringify(shown(view, read)), stderr: '' }
          : { code: 3, stdout: '', stderr: JSON.stringify({ error: { kind: 'not_found' } }) }
      }
    const target = (t: Terminal) => {
      const at = herdrTarget({ HC_TERMINAL_ID: t.id, HOME: '/home/person' })
      if (at?.kind !== 'terminal') throw new Error('no terminal target')
      return at
    }
    const routes = new Map<string, string | null>()
    for (const t of world) {
      const session = await delegateSession(target(t), runOn(t.machine))
      routes.set(`${t.machine}/${t.id}`, session?.parent ? keyIn(t.machine, session.parent) : null)
    }
    const listed = new Map<string, string[]>()
    for (const t of world) {
      const children = await delegatesInHc(target(t), runOn(t.machine), () => true)
      listed.set(`${t.machine}/${t.id}`, [...(children?.keys() ?? [])].map(a => keyIn(t.machine, a)).sort())
    }
    const sees = (coordinator: string, delegate: string) => coordinator.startsWith('mac/') || delegate.startsWith('m2/')

    expect(Object.fromEntries([...routes].filter(([, parent]) => parent !== null))).toEqual({
      'mac/t3': 'mac/t5',
      'mac/t2': 'mac/t24',
      'mac/t6': 'mac/t5',
      'm2/t9': 'mac/t5',
      'm2/t8': 'm2/t7',
    })
    for (const [coordinator, children] of listed)
      for (const [delegate, parent] of routes)
        if (sees(coordinator, delegate))
          expect([coordinator, delegate, children.includes(delegate)]).toEqual([
            coordinator,
            delegate,
            parent === coordinator,
          ])
  })

  test('reads none outside a Herdr app terminal and counts a failed or unreadable hc as unread, and tries the next hc when one does not start', async () => {
    const own = { address: 't9', parent: 't1', labels: { 'fleet.domain': 'x' } }
    const pane = herdrTarget({ HERDR_PANE_ID: 'p1', HOME: '/home/person' })
    const outside = hcList([own, COORDINATOR])
    expect(await delegateSession(pane, outside.run)).toBeNull()
    expect(await delegateSession(null, outside.run)).toBeNull()
    expect(outside.calls).toEqual([])
    expect(await delegateSession(TERMINAL, hcList([own, COORDINATOR], 1).run)).toBeNull()
    expect(await delegateSession(TERMINAL, hcList('not json').run)).toBeNull()
    expect(await delegateSession(TERMINAL, hcList([COORDINATOR]).run)).toBeNull()
    expect(await readDelegateSession(null, outside.run)).toBeNull()
    expect(await readDelegateSession(TERMINAL, hcList([own, COORDINATOR], 1).run)).toBe('unread')
    expect(await readDelegateSession(TERMINAL, hcList('not json').run)).toBe('unread')
    expect(await readDelegateSession(TERMINAL, hcList([COORDINATOR]).run)).toBe('unread')
    expect(await readDelegateSession(TERMINAL, hcList([{ ...own, parent: null }, COORDINATOR]).run)).toBeNull()

    const tried: string[] = []
    const listed = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { terminals: [own, COORDINATOR] } })
    const second: Run = async argv => {
      tried.push(argv[3] ?? '')
      return tried.length === 1
        ? { code: UNSTARTABLE_CODE, stdout: '', stderr: 'not found' }
        : { code: 0, stdout: listed, stderr: '' }
    }
    expect(await delegateSession(TERMINAL, second)).toEqual({ parent: 't1' })
    expect(tried).toHaveLength(2)
  })
})

describe('a delegate session', () => {
  const delegate = { parent: 't1' }

  test('the record tool refuses a question or task, names the terminal that started it, and records a finding', () => {
    const s = emptySession()
    const question = recorded(
      CLAUDE_CODE,
      s,
      'record',
      { kind: 'question', ask: 'Use Redis?', options: ['Yes', 'No'] },
      1,
      TOOL_FIELDS,
      delegate,
    )
    const task = recorded(CLAUDE_CODE, s, 'record', { kind: 'task', ask: 'Sign in to npm' }, 1, TOOL_FIELDS, delegate)
    const unnamed = recorded(CLAUDE_CODE, s, 'record', { kind: 'task', ask: 'Sign in' }, 1, TOOL_FIELDS, {
      parent: null,
    })
    const finding = recorded(
      CLAUDE_CODE,
      s,
      'record',
      {
        kind: 'finding',
        title: 'The cache keys skip the tenant',
        detail: 'Two tenants can read each other.',
        finding_kind: 'issue',
      },
      1,
      TOOL_FIELDS,
      delegate,
    )

    expect(question.result).toContain('Send this one to the session in Herdr terminal t1, with `hc send t1`.')
    expect(task.result).toBe(question.result)
    expect(unnamed.result).toMatch(/^Not recorded: .*the session that started this one/)
    expect([question, task, unnamed].map(r => r.state.ledger.items)).toEqual([[], [], []])
    expect([question, task].map(r => r.personLine)).toEqual([null, null])
    expect(finding.state.ledger.findings.map(f => f.title)).toEqual(['The cache keys skip the tenant'])
  })

  test('a session that is no delegate records the same question', () => {
    const r = recorded(
      CLAUDE_CODE,
      emptySession(),
      'record',
      { kind: 'question', ask: 'Use Redis?', options: ['Yes', 'No'] },
      1,
      TOOL_FIELDS,
      null,
    )

    expect(r.state.ledger.items.map(i => i.ask)).toEqual(['Use Redis?'])
  })

  test('the per-reply update and the catch-up add no question or task, and still close an open one', () => {
    const asked = recorded(
      CLAUDE_CODE,
      emptySession(),
      'record',
      { kind: 'task', ask: 'Sign in to npm' },
      1,
      TOOL_FIELDS,
      null,
    )
    const ended = (s: Session) =>
      turnEnded(endTurn(CLAUDE_CODE, notePrompt(CLAUDE_CODE, s, 'go', false, null).state, 'Done.', false), 2)
    const answer = parsed('CLOSED: i1 | signed in\nNEW: decide | 1 | Use Redis for the session cache? | yes / no | yes')
    const asks = (s: Session) => [s.ledger.items.map(i => i.ask), s.ledger.closed.map(c => c.id)]

    expect(asks(applied(ended(asked.state), answer, 3, 3, true))).toEqual([[], ['i1']])
    expect(
      asks(appliedCatchUp(asked.state, asked.state, { update: answer, conversation: null, askedAt: 3 }, 3, true)),
    ).toEqual([[], ['i1']])
    expect(asks(applied(ended(asked.state), answer, 3, 3, false))).toEqual([
      ['Use Redis for the session cache?'],
      ['i1'],
    ])
  })
})
