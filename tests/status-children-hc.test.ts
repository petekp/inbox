import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { delegatesRan, delegatesSettled, delegatesStarted } from '../core/domain/children'
import {
  childEnded,
  isDelegateSettled,
  lookEnded,
  lookStarted,
  LOOK_MIN_MS,
  withChild,
} from '../core/domain/status-children'
import { startHerdrFile } from '../core/remote/herdr-app'
import type { HerdrFileHost } from '../core/remote/herdr-app'
import { delegatesInHerdr, HERDR_FORMAT, herdrTarget } from '../core/remote/herdr'
import { emptySession } from '../core/view/session-files'
import type { Session } from '../types'
import type { Run } from '../core/domain/gh'
import type { SessionStatus } from '../types'
import { MIN, after, page, shape } from './status-helpers'

const HC_TARGET = herdrTarget({ HC_TERMINAL_ID: 't9', HOME: '/home/person' })
const OWN = {
  address: 't9',
  state: 'live',
  status: { app: 'claude-code', state: 'working' },
  labels: { 'inbox.session': 's9' },
}
const listAnswer = (terminals: object[]) =>
  JSON.stringify({ jsonrpc: '2.0', id: 1, result: { terminals: [OWN, ...terminals] } })
const isListCall = (argv: readonly string[]) => argv[0] === '/bin/sh' && String(argv.at(-1)).includes('terminal.list')
const agent = (address: string, state: string | null, more: object = {}) => ({
  address,
  parent: 't9',
  status: state === null ? null : { app: 'claude-code', state },
  labels: {},
  ...more,
})
const hcList = (terminals: object[]): Run => {
  const stdout = listAnswer(terminals)

  return async argv => (isListCall(argv) ? { code: 0, stdout, stderr: '' } : { code: 1, stdout: '', stderr: '' })
}

test('a terminal hc lists under this session starts a delegate row before the session ever sends to it, and a shell, another parent and a ready terminal start none', async () => {
  const o: SessionStatus | null = after(null, 'NEW: working | Export | layout next', 10 * MIN)
  const run = hcList([
    agent('t1', 'working', { name: 'pdf-layout' }),
    agent('t2', 'blocked'),
    agent('t3', 'error', { name: 'fixer' }),
    agent('t4', null, { name: 'shell' }),
    { address: 't8', labels: { 'inbox.session': 's8' } },
    agent('t5', 'working', { name: 'elsewhere', parent: 't8' }),
    agent('t6', 'idle', { name: 'spare' }),
  ])
  const agents = await delegatesInHerdr(o, run, HC_TARGET)
  const started = delegatesSettled(o, agents!, 30 * MIN)

  expect(started!.children.map(c => [c.ref, c.name, c.delegateState])).toEqual([
    ['herdr:pdf-layout', 'pdf layout', 'working'],
    ['herdr:t2', 't2', 'blocked'],
    ['herdr:fixer', 'fixer', 'blocked'],
  ])
  expect(delegatesSettled(started, agents!, 31 * MIN)).toBe(started)
  expect(
    page(started, 31 * MIN)
      .rows.filter(r => r.kind === 'child')
      .map(r => r.isRunning),
  ).toEqual([true, false, false])
})

test('a delegate listed under an hc terminal ends finished once hc shows it ready, and starts again when it works again', async () => {
  const o: SessionStatus | null = after(null, 'NEW: working | Export | layout next', 10 * MIN)
  const listed = (status: string) => hcList([agent('t1', status, { name: 'pdf' })])
  const at = async (x: SessionStatus | null, status: string, now: number) =>
    delegatesSettled(x, (await delegatesInHerdr(x, listed(status), HC_TARGET))!, now)

  const working = await at(o, 'working', 30 * MIN)
  const done = await at(working, 'done', 40 * MIN)
  expect(done!.children.map(c => [c.endedAt !== null, c.delegateState])).toEqual([[true, 'finished']])
  const again = await at(done, 'working', 50 * MIN)
  expect(again!.children.map(c => [c.endedAt === null, c.delegateState])).toEqual([[true, 'working']])
})

test('a finished delegate is settled only while Herdr shows it ready and its own inbox says that nothing needs the person, in an hc label or a Herdr pane token', async () => {
  const o = delegatesStarted(after(null, 'NEW: working | Export | layout next', 10), 'herdr agent start pdf', 20)
  const inPane = (agent_status: string, tokens: object): Run => {
    const stdout = JSON.stringify({ result: { agents: [{ name: 'pdf', agent_status, tokens }] } })

    return async () => ({ code: 0, stdout, stderr: '' })
  }
  const inTerminal = (state: string, labels: object) => hcList([agent('t1', state, { name: 'pdf', labels })])
  for (const [target, listed, name] of [
    [null, inPane, 'inbox-nothing-needed'],
    [HC_TARGET, inTerminal, 'inbox.nothing-needed'],
  ] as const) {
    const at = async (x: SessionStatus | null, run: Run, now: number) => {
      const agents = await delegatesInHerdr(x, run, target)
      if (!agents) throw new Error('Herdr was not asked')
      return delegatesSettled(x, agents, now)
    }
    const working = await at(o, listed('working', { [name]: 'yes' }), 30 * MIN)
    const isSettledAfter = async (status: string, value: string | null) => {
      const x = await at(working, listed('idle', { [name]: 'yes' }), 40 * MIN)
      const [c] = (await at(x, listed(status, value === null ? {} : { [name]: value }), 50 * MIN))?.children ?? []
      return c !== undefined && c.id === working?.children[0]?.id && isDelegateSettled(c, 50 * MIN)
    }

    expect(await isSettledAfter('idle', 'yes')).toBe(true)
    expect(await isSettledAfter('idle', `until ${51 * MIN}`)).toBe(true)
    expect(await isSettledAfter('idle', `until ${50 * MIN}`)).toBe(false)
    expect(await isSettledAfter('idle', null)).toBe(false)
    expect(await isSettledAfter('idle', 'soon')).toBe(false)
    expect(await isSettledAfter('working', 'yes')).toBe(false)
    expect(await isSettledAfter('blocked', 'yes')).toBe(false)
  }
})

test('a wait on a delegate that ended keeps its link whatever its subject says, and a new prompt keeps it only while its subject is working', () => {
  const started = delegatesStarted(after(null, 'NEW: working | Export | layout next', 10), 'herdr agent start pdf', 20)
  const waiting = after(
    delegatesRan(after(started, 'LINK: c1 | s1', 30), 'herdr agent wait pdf', 40),
    'SET: s1 | waits-on-other | with the reviewer',
    50,
  )
  const linkAfter = (command: string) => delegatesStarted(waiting, command, 60)?.children.map(c => c.subjectId)

  expect(linkAfter('herdr agent wait pdf --until idle')).toEqual(['s1'])
  expect(linkAfter('herdr agent prompt pdf "Fix the margins"')).toEqual([null])
})

test('a wait with a time limit leaves its delegate running, since it can return before the delegate stops', () => {
  const started = delegatesStarted(after(null, 'NEW: working | Export | layout next', 10), 'herdr agent start pdf', 20)
  const isRunningAfter = (command: string) => delegatesRan(started, command, 40)?.children.map(c => c.endedAt === null)

  expect(isRunningAfter('herdr agent wait pdf --until idle --timeout 60000')).toEqual([true])
  expect(isRunningAfter('herdr agent wait pdf --timeout=60000')).toEqual([true])
  expect(isRunningAfter('herdr agent wait pdf --until idle')).toEqual([false])
})

test('inside a Herdr app terminal, nothing asks herdr, and hc is asked while the Status holds no delegate', async () => {
  const asked: string[] = []
  const run: Run = async argv => {
    asked.push(argv.join(' '))

    return { code: 0, stdout: listAnswer([]), stderr: '' }
  }
  await delegatesInHerdr(null, run, HC_TARGET)
  expect(asked.map(a => a.split(' ')[0])).toEqual(['/bin/sh'])
})

test('a delegate whose inbox.parent names this restarted coordinator shows among its children, and leaves the ended one it was started under', async () => {
  const o: SessionStatus | null = after(null, 'NEW: working | Export | layout next', 10 * MIN)
  const terminals = [
    { address: 't3', state: 'live', status: null, labels: { 'inbox.session': 's3' } },
    agent('t1', 'working', { name: 'pdf', parent: 't3', labels: { 'inbox.parent': 't9' } }),
    agent('t2', 'working', { name: 'notes', parent: 't3' }),
  ]
  const agents = await delegatesInHerdr(o, hcList(terminals), HC_TARGET)
  const oldCoordinator = await delegatesInHerdr(
    o,
    async argv =>
      isListCall(argv) ? { code: 0, stdout: listAnswer(terminals), stderr: '' } : { code: 1, stdout: '', stderr: '' },
    herdrTarget({ HC_TERMINAL_ID: 't3', HOME: '/home/person' }),
  )

  expect([...(agents ?? [])].map(([name]) => name)).toEqual(['pdf'])
  expect([...(oldCoordinator ?? [])].map(([name]) => name)).toEqual(['notes'])
})

test('a lone finished delegate no subject holds draws as its own row with a line under its name until the person has seen it', () => {
  const now = 100 * MIN
  const base = after(null, 'NEW: working | Export | layout next', 10 * MIN)
  const started = withChild(
    base,
    {
      ref: 'd1',
      kind: 'delegate',
      name: 'pdf layout',
      startedAt: 20 * MIN,
      endedAt: null,
      lastActivityAt: null,
      delegateState: 'finished',
    },
    30 * MIN,
  )
  const finished = childEnded(started, 'd1', 40 * MIN)!
  const unseen = page({ ...finished, lastLookAt: 30 * MIN }, now).rows
  expect(shape(unseen)).toEqual(['◐ Export: layout next', '✓ pdf layout'])
  expect(unseen.flatMap(r => (r.kind === 'child' ? [[r.depth, r.text]] : []))).toEqual([
    [0, 'Ran 20m, finished 1h ago'],
  ])

  const looked = lookEnded(lookStarted(finished, 50 * MIN), 50 * MIN + LOOK_MIN_MS, 'all')
  expect(shape(page(looked, now).rows)).toEqual(['◐ Export: layout next'])
})

test("a running hc delegate takes its terminal's focus as its name and last note as its line, which stay once it finishes, from one list call each time", async () => {
  const o: SessionStatus | null = after(null, 'NEW: working | Export | layout next', 10 * MIN)
  const asked: string[] = []
  const at = async (x: SessionStatus | null, status: string) => {
    const run: Run = async argv => {
      asked.push(argv.join(' '))
      const terminals = [
        {
          ...agent('t1', status, { name: 'pdf' }),
          status: { app: 'claude-code', state: status, msg: 'PR #12 open' },
          labels: { 'inbox.focus': 'Fixing PDF page breaks' },
        },
      ]

      return isListCall(argv)
        ? { code: 0, stdout: listAnswer(terminals), stderr: '' }
        : { code: 1, stdout: '', stderr: '' }
    }

    return delegatesSettled(x, (await delegatesInHerdr(x, run, HC_TARGET))!, status === 'working' ? 30 * MIN : 40 * MIN)
  }

  const working = await at(o, 'working')
  const started = await at(working, 'working')
  const done = await at(started, 'done')
  const later = await at(done, 'done')

  expect(done!.children.map(c => [c.name, c.summary, c.delegateState])).toEqual([
    ['Fixing PDF page breaks', 'PR #12 open', 'finished'],
  ])
  expect(asked.filter(a => !a.startsWith('/bin/sh'))).toEqual([])
  expect(later).toBe(done)
  const row = page({ ...done!, lastLookAt: 35 * MIN }, 100 * MIN).rows.find(r => r.kind === 'child')
  expect(row?.kind === 'child' && row.text).toBe('PR #12 open')
})

test('a look file the Herdr look wrote sets the last look on the saved Status', async () => {
  let saved: Session = {
    ...emptySession(),
    ledger: { ...emptySession().ledger, overview: after(null, 'NEW: working | Export | layout next', 10 * MIN) },
  }
  const host = {
    update: async (change: (s: Session) => Session) => void (saved = change(saved)),
  } as unknown as HerdrFileHost<Session>
  const look = {
    startedAt: 20 * MIN,
    endedAt: 20 * MIN + LOOK_MIN_MS,
    shown: { s1: 20 * MIN + 1 },
    drawnWrittenAt: 21 * MIN,
  }

  await startHerdrFile(host, { format: HERDR_FORMAT, id: 'p1', look })

  expect(saved.ledger.overview?.lastLookAt).toBe(20 * MIN + LOOK_MIN_MS)
})
