import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { EMPTY } from '../core/domain/ledger'
import { MAX_CLOSED } from '../core/domain/ledger-close'
import { applyUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { parseStatus } from '../core/domain/status'
import { applyStatus } from '../core/domain/status-ops'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { emptySession, upgradeSession } from '../core/view/session-files'
import { notePrompt, startContext, turnEnded, turnStarted } from '../core/runtime/session-turns'
import { appliedCatchUp, forkedFrom, hasLedger, isUnseen } from '../core/runtime/session-status'
import { pruned, recorded } from '../core/runtime/session-presses'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { sessionView } from '../core/view/session-view'
import type { Item, Session } from '../types'
import { allRows } from '../core/view/rows'
import { NO_HOLDS } from '../core/view/timing'
import { prMarkId } from '../core/view/pr-rows'
import { DISMISSED_VIEW_KEPT_MS } from '../core/view/pr-views'
import { demoSession, demoView, isDemoCopy } from '../core/view/demo'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { sessionSummaryOf } from '../core/remote/summary'
import { sessionKeyOf } from '../core/domain/session-tree'
import { answer, finishTurn } from './session-helpers'
import { fakeHost } from './session-fake-host'

const ITEM: Item = {
  id: 'i1',
  kind: 'question',
  label: null,
  ask: 'Use Node or Python?',
  options: ['Node', 'Python'],
  rec: 'Node',
  helps: [],
  turn: 1,
  at: null,
  from: 'record',
}

test('the Status page draws each status with its mark and tone, and an open ask hangs on its own row under the subject it holds up, whose Asks row names it until the subject closes', () => {
  const statuses = ['working', 'queued', 'waits-on-other', 'queued'] as const
  const asks = new Set([ITEM.id])
  const opened = applyStatus(
    null,
    parseStatus([...statuses.map((st, n) => `NEW: ${st} | Part ${n} | step`), `LINK: ${ITEM.id} | s4`].join('\n'))!,
    1000,
    asks,
  )
  const closed = applyStatus(opened, parseStatus('DONE: s1 | built')!, 2000, asks)
  const held = { ...emptySession(), ledger: { ...EMPTY, items: [ITEM], overview: closed } }
  const rows = sessionView(held, 3000, 1000, NO_HOLDS).statusPage.rows.flatMap(r =>
    r.kind === 'subject' ? [[r.name, r.mark, r.tone]] : [],
  )

  expect(rows).toEqual([
    ['Part 3', '○', 'needsYou'],
    ['Part 2', '◌', null],
    ['Part 1', '○', null],
    ['Part 0', '✓', null],
  ])
  expect(allRows(sessionView(held, 3000, 1000, NO_HOLDS)).find(r => r.id === ITEM.id)?.holdsUpLine).toBe(
    'Holds up Part 3',
  )
  const heldDone = {
    ...held,
    ledger: { ...held.ledger, overview: applyStatus(closed, parseStatus('DONE: s4 | built')!, 2500, asks) },
  }
  expect(allRows(sessionView(heldDone, 3000, 1000, NO_HOLDS)).find(r => r.id === ITEM.id)?.holdsUpLine).toBeNull()
})

test('one ask linked to two subjects keeps both marks and hangs under each, and its Asks row names each open one', () => {
  const asks = new Set([ITEM.id])
  const linked = applyStatus(
    null,
    parseStatus(
      [
        'NEW: working | 2.4 release | build signed',
        'NEW: working | Hotfix release | build signed',
        `LINK: ${ITEM.id} | 2.4 release`,
        `LINK: ${ITEM.id} | Hotfix release`,
      ].join('\n'),
    )!,
    1000,
    asks,
  )
  const sessionOf = (overview: typeof linked) => ({ ...emptySession(), ledger: { ...EMPTY, items: [ITEM], overview } })
  const view = sessionView(sessionOf(linked), 3000, 1000, NO_HOLDS)
  const oneDone = sessionView(
    sessionOf(applyStatus(linked, parseStatus('DONE: s1 | shipped')!, 2000, asks)),
    3000,
    1000,
    NO_HOLDS,
  )

  expect(view.statusPage.rows.flatMap(r => (r.kind === 'subject' ? [[r.name, r.mark]] : []))).toEqual([
    ['2.4 release', '◐'],
    ['Hotfix release', '◐'],
  ])
  expect(view.statusPage.rows.filter(r => r.kind === 'ask').map(r => r.id)).toEqual(['s1-ask', 's2-ask'])
  expect(allRows(view).find(r => r.id === ITEM.id)?.holdsUpLine).toBe('Holds up 2.4 release, Hotfix release')
  expect(allRows(oneDone).find(r => r.id === ITEM.id)?.holdsUpLine).toBe('Holds up Hotfix release')
})

test('a session saved by the Progress trial build loads without its results, subagents and stated step', () => {
  const saved = {
    ...emptySession(),
    overviewFailure: undefined,
    ledger: { ...EMPTY, milestones: [{ id: 'm1', source: 'done', text: 'Reducer built' }] },
    subagents: [{ id: 'a1', task: 'Find the handler' }],
    presence: { turnsStarted: 2, isTurnRunning: true, statedStep: 'Reading x' },
  } as never
  const loaded = upgradeSession(saved) as unknown as Record<string, unknown>

  expect(loaded).not.toHaveProperty('subagents')
  expect(loaded.ledger).not.toHaveProperty('milestones')
  expect(loaded.presence).not.toHaveProperty('statedStep')
  expect(loaded.presence).toMatchObject({ turnsStarted: 2, isTurnRunning: true })
  expect(loaded.overviewFailure).toBeNull()
})

test('a session saved before sessions kept their tool fields, or with fields that are not lists of names, loads knowing none of them, and one saved with them keeps them', () => {
  const saved = (toolFields: unknown) => upgradeSession({ ...emptySession(), toolFields } as never).toolFields

  expect(upgradeSession({}).toolFields).toBeNull()
  expect(saved({ record: 'kind,ask', close: [], order_prs: [] })).toBeNull()
  expect(saved({ record: [1], close: [], order_prs: [] })).toBeNull()
  expect(saved({ record: ['kind'], close: [] })).toBeNull()
  expect(saved(TOOL_FIELDS)).toEqual(TOOL_FIELDS)
})

test('a sample saved without a Status is replaced, and the sample session carries its own', () => {
  const old = demoView(1_000_000, 'Claude')

  expect(isDemoCopy(old)).toBe(true)
  expect(isDemoCopy({ ...old, presence: { isTurnRunning: false } })).toBe(true)
  expect(isDemoCopy({ ...old, ledger: { ...old.ledger, overview: undefined } })).toBe(false)
  const page = sessionView(demoSession(1_000_000, 'Claude'), 1_000_000, 1000, NO_HOLDS).statusPage
  expect(page.head?.title).toBe('Pinch to dismiss')
  expect(page.goal?.milestones.map(m => m.rows.map(r => r.kind))).toEqual([
    ['subject', 'link', 'child', 'child'],
    ['subject'],
    ['subject', 'ask'],
  ])
  expect(page.goal?.milestones.map(m => m.place)).toEqual(['now', 'now', 'next'])
  expect(page.rows.map(r => r.kind)).toEqual(['subject', 'ask', 'child', 'work-fold'])
})

test('a conversation start carries the head and where each open subject stands, not on a resume the guidance, and nothing for an empty session', () => {
  const described = emptySession()
  const ledger = { ...described.ledger, overview: applyStatus(null, answer, 1000, new Set()) }
  const carried = startContext(CLAUDE_CODE, { ...described, ledger }, 'resume')
  expect(carried).toContain('Working on: Work offline: Letting the app work without a connection')
  expect(carried).toContain('- Offline mode: queue built (working)')
  expect(startContext(CLAUDE_CODE, { ...described, ledger }, 'startup')).toContain('Working on: Work offline')
  expect(startContext(CLAUDE_CODE, described, 'resume')).toBeNull()
})

test('an applied model answer that changes nothing still makes the session seen, and a fork takes the parent task list', () => {
  const begun = { ...emptySession(), presence: { ...emptySession().presence, turnsStarted: 1 } }
  const prompted = { ...begun, ledger: { ...begun.ledger, turn: 1 } }
  expect(hasLedger(prompted)).toBe(false)
  const nothing = { closed: [], added: [], helped: [], updated: [], asked: [], todos: [] }
  const none = appliedCatchUp(prompted, prompted, { update: nothing, conversation: null, askedAt: 5 }, 5, false)
  expect(hasLedger(none)).toBe(true)
  expect(isUnseen(none)).toBe(false)

  const parent = { ...none, hostTasks: [{ id: '1', text: 'Fix it', status: 'pending' as const }] }
  expect(forkedFrom(emptySession(), parent).hostTasks).toEqual(parent.hostTasks)
})

test('a prune keeps the closed records of held rows and of rows closed since the showing began, a linked PR’s view, and a dismissed PR’s view while the showing that dismissed it lasts or for a minute after the Dismiss', () => {
  const tasks = Array.from({ length: 14 }, (_, n) => `NEW: do | - | Task ${n} of the export | - | -`).join('\n')
  const opened = applyUpdate(EMPTY, parseReply(tasks)!, 10, 1)
  const ids = opened.items.map(i => i.id)
  const closes = (some: string[]) => parseReply(some.map(id => `CLOSED: ${id} | done`).join('\n'))!
  const ledger = applyUpdate(applyUpdate(opened, closes(ids.slice(0, 2)), 20, 2), closes(ids.slice(2)), 50, 3)
  const demo = demoView(0, 'Claude')
  const [ref, linked] = Object.keys(demo.prViews.views) as [string, string]
  const s = {
    ...emptySession(),
    ledger: { ...ledger, prs: [linked] },
    prViews: { ...demo.prViews, branchRef: null },
    lastActions: { [prMarkId(ref)]: { kind: 'mark' as const, action: 'pr-dismiss', text: 'Dismissed', at: 30 } },
  }
  const closedIds = (x: Session) => x.ledger.closed.map(c => c.id)

  const shownEarly = pruned({ ...s, shownSince: 20 })
  expect(closedIds(shownEarly)).toEqual(ids)
  expect(Object.keys(shownEarly.prViews.views).sort()).toEqual([ref, linked].sort())
  expect(closedIds(pruned({ ...s, shownSince: 50, heldRows: [ids[0]!] }))).toEqual([ids[0], ...ids.slice(2)])
  const unshown = { ...s, shownSince: null }
  expect(Object.keys(pruned(unshown, 30 + DISMISSED_VIEW_KEPT_MS - 1).prViews.views).sort()).toEqual(
    [ref, linked].sort(),
  )
  const left = pruned(unshown, 30 + DISMISSED_VIEW_KEPT_MS)
  expect(closedIds(left)).toEqual(ids.slice(2))
  expect(Object.keys(left.prViews.views)).toEqual([linked])

  const delivery = { state: 'unconfirmed' as const, message: 'Done: Task 0 of the export' }
  const pressed = { kind: 'mark' as const, action: 'done', text: 'Done', at: 20, turnsStarted: 1, delivery }
  const after = (turnsApplied: number) =>
    pruned({
      ...unshown,
      presence: { ...s.presence, turnsStarted: 2, turnsApplied },
      lastActions: { [ids[0] ?? '']: pressed },
    })
  expect(closedIds(after(1))).toEqual([ids[0], ...ids.slice(2)])
  expect(closedIds(after(2))).toEqual(ids.slice(2))
})

const TASK_COUNT = 14

test('Done on more tasks than a save keeps closed records for tells the agent about each one, and a later save drops the extra records', async () => {
  let clock = 1_000_000
  const sent: string[] = []
  const scripted = fakeHost(async () => null).host
  const host = {
    ...scripted,
    now: () => clock,
    update: (change: Parameters<typeof scripted.update>[0]) =>
      scripted.update(async s => pruned(await change(s), clock)),
    deliver: async (_s: unknown, text: string) => {
      sent.push(text)
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  const record = async (name: string) => {
    const asks = Array.from({ length: TASK_COUNT }, (_, n) => `${name} ${n + 1}.`)
    for (const ask of asks)
      await host.update(s => recorded(CLAUDE_CODE, s, 'record', { kind: 'task', ask }, clock, TOOL_FIELDS, null).state)
    return asks
  }
  const doneAll = async () => {
    for (const { id } of (await host.read()).ledger.items) await press(host, { action: 'done', id }, false, NO_HOLDS)
  }
  const prompt = async (text: string) => {
    let notes: string[] = []
    await host.update(s => {
      const noted = notePrompt(CLAUDE_CODE, s, text, false, null)
      notes = noted.notes
      return turnStarted(noted.state, clock)
    })
    return notes.join('\n')
  }
  const handedOff = async () => {
    const session = await host.read()
    return sessionSummaryOf({
      ...{ sessionKey: sessionKeyOf('local', 'local', 's'), sessionId: 's', provider: 'local', client: 'claude-code' },
      ...{ host: 'local', name: 's', project: null, agent: 'Claude', writtenAt: clock, session },
      view: sessionView(session, clock, host.settleWindowMs, NO_HOLDS),
    }).handedOff
  }
  const missingFrom = (text: string | undefined, asks: string[]) => asks.filter(ask => !text?.includes(ask))
  const closedCount = async () => (await host.read()).ledger.closed.length

  await prompt('go')
  const exports = await record('Check export')
  await doneAll()
  await host.update(s => turnEnded(s, clock))
  clock += host.settleWindowMs
  await wakeAfterSettle(host)
  expect(sent).toHaveLength(1)
  expect(missingFrom(sent[0], exports)).toEqual([])
  expect(await handedOff()).toHaveLength(TASK_COUNT)

  await prompt(sent[0] ?? '')
  const keys = await record('Rotate key')
  await host.update(s => finishTurn(s, 'ok'))
  expect(await closedCount()).toBe(MAX_CLOSED)

  await prompt('Now the keys')
  await host.update(s => turnEnded(s, clock))
  await doneAll()
  expect(missingFrom(await prompt('Go on'), keys)).toEqual([])
  await host.update(s => s)
  expect(await closedCount()).toBe(MAX_CLOSED)
  expect(sent).toHaveLength(1)
})
