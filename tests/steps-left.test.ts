import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { NEW_HOLD_MS, TINT_MS } from '../core/view/arrivals'
import { AWAY_MS, stepsAt } from '../core/domain/presence'
import { withChild } from '../core/domain/status-children'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { applied, endTurn, startTurn, turnEnded, turnStarted } from '../core/runtime/session-turns'
import { demoSession } from '../core/view/demo'
import { emptySession, upgradeSession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { GOAL_KEYS_ID } from '../core/view/status-keys'
import { CONTINUE_KEYS_ID, stepsKeyRows, stepsSelected } from '../core/view/steps-keys'
import { SETTLED_MS } from '../core/view/timing'
import { NO_SYNC_INPUTS, PR_FRESH_MS } from '../core/view/sync-state'
import type { Child, Milestone, PrView, Session, SessionStatus, Subject } from '../types'
import { askItem } from './status-helpers'
import { LOOK, openOn, read, send } from './ui-controller-helpers'

const NOW = 1_800_000_000_000
const LEFT = NOW - 2 * AWAY_MS
const REF = 'acme/visor#31'
const NO_CHANGE = { closed: [], added: [], helped: [], updated: [], asked: [], todos: [] }

type Step = [name: string, status: Milestone['status']]

const statusOf = (steps: Step[], changedAt = LEFT - 1000): SessionStatus => ({
  ...EMPTY_SESSION_STATUS,
  goal: {
    text: 'Publish 2.4',
    setAt: 1,
    metAt: null,
    was: null,
    isAwaitingMilestones: false,
    source: 'inferred',
  },
  milestones: steps.map(([name, status], n) => ({
    id: `m${n + 1}`,
    name,
    status,
    text: '',
    was: null,
    changedAt,
    closedAt: status === 'done' || status === 'dropped' ? changedAt : null,
  })),
})

const sessionOf = (now: SessionStatus, then: SessionStatus | null = null): Session => {
  const s = emptySession()
  const lastHere = then && stepsAt(then, LEFT)

  return {
    ...s,
    ledger: { ...s.ledger, overview: now },
    presence: {
      ...s.presence,
      turnsStarted: 2,
      turnsApplied: 2,
      isDelegate: false,
      lastReplyAt: LEFT + 1000,
      lastHere,
    },
  }
}

const stepsOf = (s: Session) => sessionView(s, NOW, SETTLED_MS).steps

const changedAfter = (then: Step[], now: Step[]) =>
  stepsOf(sessionOf(statusOf(now, LEFT + 1000), statusOf(then))).note?.changed ?? null

const withWork = (s: Session, work: Pick<Subject, 'name' | 'status' | 'text'>, step = 'm1'): Session => {
  const o = s.ledger.overview
  if (o === null) throw new Error('the session has no Status')
  const closedAt = work.status === 'done' ? NOW : null
  const subject = { ...work, id: 's1', was: null, merged: null, into: null, createdAt: LEFT, changedAt: LEFT, closedAt }

  return { ...s, ledger: { ...s.ledger, overview: { ...o, subjects: [subject], serves: { s1: step } } } }
}

const START: Step[] = [
  ['Fix sync', 'done'],
  ['Test the upgrade', 'working'],
  ['Photo import', 'queued'],
  ['Check on phone', 'queued'],
  ['Publish', 'queued'],
]

const with_ = (changes: Record<string, Milestone['status']>, added: Step[] = []): Step[] => [
  ...START.map(([name, status]): Step => [name, changes[name] ?? status]),
  ...added,
]

describe('the note of what changed', () => {
  test('a step finished, dropped, added, opened again, or both added and finished is named as such', () => {
    expect(changedAfter(START, with_({ 'Test the upgrade': 'done', 'Photo import': 'dropped' }))).toBe(
      'Finished: Test the upgrade. Dropped: Photo import.',
    )
    expect(changedAfter(START, with_({ 'Fix sync': 'working' }, [['Write the notes', 'queued']]))).toBe(
      'Added: Write the notes. Opened again: Fix sync.',
    )
    expect(changedAfter(START, with_({}, [['Write the notes', 'done']]))).toBe('Added and finished: Write the notes.')
  })

  test('the named changes account for each step that is open now and was not, or was and is not', () => {
    const statuses: Milestone['status'][] = ['queued', 'done', 'dropped']
    const countIn = (changed: string | null, label: string) => {
      const list = (changed ?? '').split('. ').find(x => x.startsWith(`${label}: `))
      return list ? list.split(', ').length : 0
    }
    const isOpen = (status: string) => status === 'queued'
    for (const a of statuses)
      for (const b of statuses)
        for (const c of statuses)
          for (const d of statuses)
            for (const added of [null, ...statuses]) {
              const then: Step[] = [
                ['A', a],
                ['B', b],
                ['Last', 'queued'],
              ]
              const now: Step[] = [['A', c], ['B', d], ['Last', 'queued'], ...(added ? [['New', added] as Step] : [])]
              const changed = changedAfter(then, now)
              const left =
                then.filter(x => isOpen(x[1])).length -
                countIn(changed, 'Finished') -
                countIn(changed, 'Dropped') +
                countIn(changed, 'Added') +
                countIn(changed, 'Opened again')
              expect(left).toBe(now.filter(x => isOpen(x[1])).length)
            }
  })

  test('after another goal was set, or since a time an earlier build saved, it names what finished since', () => {
    const after = statusOf(with_({ 'Test the upgrade': 'done' }), LEFT + 1000)
    const closedLongAgo = after.milestones.map(m => (m.name === 'Fix sync' ? { ...m, closedAt: LEFT - 1000 } : m))
    const now = { ...after, milestones: closedLongAgo }
    const moved = { ...now, goal: now.goal && { ...now.goal, setAt: 2 } }
    const old = sessionOf(now)
    const older = { ...old, presence: { ...old.presence, lastTypedMessageAt: LEFT } }
    for (const page of [stepsOf(sessionOf(moved, statusOf(START))), stepsOf(older)])
      expect(page.note?.changed).toBe('Finished: Test the upgrade.')
  })

  test('once read, the note keeps what it said', () => {
    const read = statusOf(with_({ 'Test the upgrade': 'done' }), LEFT + 1000)
    const later = statusOf(with_({ 'Test the upgrade': 'done', 'Photo import': 'done' }), LEFT + 1000)
    const s = sessionOf(later)
    const back = { ...stepsAt(statusOf(START), LEFT), read: stepsAt(read, NOW - 1000) }
    const page = stepsOf({ ...s, presence: { ...s.presence, lastHere: stepsAt(later, NOW), back } })

    expect(page.note).toMatchObject({ isOpenAtFirst: false, changed: 'Finished: Test the upgrade.' })
  })
})

describe('what holds up a step no agent works on', () => {
  const held = (over: Partial<PrView>, status: Milestone['status'] = 'waits-on-other'): Session => {
    const demo = demoSession(NOW, 'Claude').prViews
    const [view] = Object.values(demo.views)
    if (view === undefined) throw new Error('the demo has no PR')
    const pr: PrView = {
      ...view,
      ref: REF,
      number: 31,
      title: 'Fix export dates',
      isDraft: false,
      state: 'OPEN',
      base: 'main',
      mergeable: 'MERGEABLE',
      reviewDecision: '',
      checks: [],
      threads: [],
      fetchedAt: NOW,
      ...over,
    }
    const overview = {
      ...statusOf([
        ['Show right dates', 'done'],
        ['Merge the fix', status],
      ]),
      prSubjects: { [REF]: ['m2'] },
    }
    const s = sessionOf(overview)

    return { ...s, prViews: { ...demo, branchRef: REF, views: { [REF]: pr } } }
  }
  const summaryOf = (s: Session) => stepsOf(s).summary

  test('a PR in the way shows on its row, and the summary neither repeats it nor says nothing is needed', () => {
    const cases: [Session, string][] = [
      [held({ mergeable: 'CONFLICTING' }), 'conflicts with main'],
      [held({ mergeable: 'CONFLICTING' }, 'queued'), 'conflicts with main'],
      [held({ reviewDecision: 'REVIEW_REQUIRED' }), 'needs approval'],
      [held({ isDraft: true }), 'draft'],
    ]
    for (const [s, state] of cases) {
      const page = stepsOf(s)
      const row = page.steps[0]?.rows[0]
      expect(row?.kind === 'link' && row.state?.text.toLowerCase()).toContain(state)
      expect(page.summary).toBeNull()
    }
  })

  test('a step that waits on someone else with no PR names the step', () => {
    const s = sessionOf(statusOf([['Get the signature', 'waits-on-other']]))
    expect(summaryOf(s)).toBe('“Get the signature” waits on someone else.')
  })

  test('work that waits on someone else is named under its step, whatever the step itself is saved as', () => {
    for (const status of ['waits-on-other', 'working', 'queued'] as const) {
      const s = withWork(sessionOf(statusOf([['Get the signature', status]])), {
        name: 'Contract with the printer',
        status: 'waits-on-other',
        text: 'Sent to their lawyer',
      })
      const page = stepsOf(s)
      expect(page.steps[0]?.rows).toMatchObject([
        { kind: 'child', name: 'Contract with the printer', text: 'Sent to their lawyer' },
      ])
      expect(page.summary).toBeNull()
    }
  })

  test('an open PR that finished work left behind stays under the step it serves', () => {
    const s = held({ reviewDecision: 'REVIEW_REQUIRED' }, 'queued')
    const worked = withWork(s, { name: 'Fix the export', status: 'done', text: '' }, 'm2')
    const o = worked.ledger.overview
    const linked = {
      ...worked,
      ledger: { ...worked.ledger, overview: o && { ...o, prSubjects: { [REF]: ['s1'] } } },
    }
    const page = stepsOf(linked)
    expect(page.steps[0]?.rows[0]).toMatchObject({
      kind: 'link',
      to: { tab: 'prs', id: expect.stringContaining('31') },
    })
    expect(page.summary).toBeNull()
  })

  test('a step nothing holds up reads as one nobody moves', () => {
    expect(summaryOf(sessionOf(statusOf([['Publish', 'queued']])))).toBe(
      'Nothing needs you now. Nothing is moving on the goal.',
    )
  })

  test('a running turn, and an ask that holds up the step, say what happens instead', () => {
    const s = held({ mergeable: 'CONFLICTING' })
    const running = { ...s, presence: { ...s.presence, isTurnRunning: true, turnsStarted: 3 } }
    expect(summaryOf(running)).toBe('The agent is working.')
    const overview = s.ledger.overview && { ...s.ledger.overview, askSubjects: { i1: ['m2'] } }
    const asked = { ...s, ledger: { ...s.ledger, overview, items: [askItem('i1')] } }
    expect(summaryOf(asked)).toBe('The work waits for you.')
  })
})

describe('"Nothing needs you now" shows only while the page knows that nothing does', () => {
  const idle = sessionOf(statusOf([['Publish', 'queued']]))
  const PROMISE = 'Nothing needs you now.'
  const summaryWith = (s: Session, inputs: Partial<typeof NO_SYNC_INPUTS> = {}) =>
    sessionView(s, NOW, SETTLED_MS, undefined, undefined, undefined, { ...NO_SYNC_INPUTS, ...inputs }).steps.summary

  test('with all read and nothing open it does', () => {
    expect(summaryWith(idle)).toContain(PROMISE)
  })

  test("the agent's own dialog is named instead, also with no goal and during a turn", () => {
    const running = { ...idle, presence: { ...idle.presence, isTurnRunning: true, turnsStarted: 3 } }
    for (const s of [idle, running, emptySession()]) {
      expect(summaryWith(s, { openDialog: 'permission' })).toBe('The agent waits for your permission.')
      expect(summaryWith(s, { openDialog: 'question' })).toBe('The agent waits for your answer.')
    }
  })

  test('an update that failed, is behind, or could not be read leaves it out', () => {
    const failed: Session = { ...idle, overviewFailure: { at: NOW - 1000, error: 'overloaded' } as never }
    const behind = { ...idle, presence: { ...idle.presence, ledgerState: 'behind' as const } }
    for (const summary of [summaryWith(failed), summaryWith(behind), summaryWith(idle, { isReadFailed: true })])
      expect(summary ?? '').not.toContain(PROMISE)
  })

  test('a reply leaves it out from the moment its turn ends until the inbox model has read it', () => {
    const running = turnStarted(startTurn(idle), NOW - 60_000)
    const turnOver = turnEnded(running, NOW - 5000)
    const waiting = endTurn(CLAUDE_CODE, turnOver, 'Delete the old table?', false)
    const beingRead = { ...waiting, presence: { ...waiting.presence, isUpdating: true } }
    const failedOnce = applied(waiting, null, NOW, NOW, false)
    for (const unread of [turnOver, waiting, beingRead, failedOnce])
      expect(summaryWith(unread) ?? '').not.toContain(PROMISE)

    const nextTurn = endTurn(CLAUDE_CODE, startTurn(failedOnce), 'The table stays.', false)
    const readOne = applied(nextTurn, NO_CHANGE, NOW, NOW, false)
    expect(summaryWith(readOne) ?? '').not.toContain(PROMISE)
    expect(summaryWith(applied(readOne, NO_CHANGE, NOW, NOW, false))).toContain(PROMISE)
  })

  test('a PR read too long ago leaves it out, and a merged one does not', () => {
    const { prViews } = demoSession(NOW, 'Claude')
    const open = Object.values(prViews.views)[0]
    if (!open) throw new Error('the demo has no PR')
    const withPr = (changes: Partial<PrView>): Session => ({
      ...idle,
      ledger: { ...idle.ledger, prs: [REF] },
      prViews: {
        ...idle.prViews,
        views: { [REF]: { ...open, ref: REF, mergeable: 'MERGEABLE', checks: [], threads: [], ...changes } },
      },
    })
    const readAt = NOW - PR_FRESH_MS
    expect(summaryWith(withPr({ fetchedAt: readAt + 1 }))).toContain(PROMISE)
    expect(summaryWith(withPr({ fetchedAt: readAt })) ?? '').not.toContain(PROMISE)
    expect(summaryWith(withPr({ fetchedAt: readAt, state: 'MERGED' }))).toContain(PROMISE)
  })

  test('a session that has a delegate, also one that finished, leaves it out', () => {
    const child = { ref: 'pane-2', name: 'Docs', startedAt: LEFT, lastActivityAt: LEFT } as const
    const withHelper = (changes: Pick<Child, 'kind' | 'endedAt'> & Partial<Child>) =>
      sessionOf(withChild(statusOf([['Publish', 'queued']]), { ...child, ...changes }, NOW))
    for (const delegate of [
      { kind: 'delegate', endedAt: null, delegateState: 'working' },
      { kind: 'delegate', endedAt: NOW - 1000, delegateState: 'finished' },
    ] as const)
      expect(summaryWith(withHelper(delegate)) ?? '').not.toContain(PROMISE)
    expect(summaryWith(withHelper({ kind: 'subagent', endedAt: NOW - 1000 }))).toContain(PROMISE)
  })

  test('a delegate leaves it out once an update knows it is one, and so does a session an older Inbox saved until its next update', () => {
    const waiting = endTurn(CLAUDE_CODE, startTurn(idle), 'Delete the old table?', false)
    expect(summaryWith(applied(waiting, NO_CHANGE, NOW, NOW, true)) ?? '').not.toContain(PROMISE)

    const { isDelegate: _, ...presence } = idle.presence
    const older = upgradeSession({ ...idle, presence })
    expect(summaryWith(older) ?? '').not.toContain(PROMISE)
    const replied = endTurn(CLAUDE_CODE, startTurn(older), 'Done.', false)
    expect(summaryWith(applied(replied, NO_CHANGE, NOW, NOW, false))).toContain(PROMISE)
  })

  test('a PR that waits on the person leaves it out, whether or not a turn runs', () => {
    const { prViews } = demoSession(NOW, 'Claude')
    const s = { ...idle, prViews }
    const running = { ...s, presence: { ...s.presence, isTurnRunning: true, turnsStarted: 3 } }
    for (const x of [s, running]) {
      expect(sessionView(x, NOW, SETTLED_MS).prs.count).toBeGreaterThan(0)
      expect(summaryWith(x) ?? '').not.toContain(PROMISE)
    }
  })
})

describe('what the summary leaves to the page', () => {
  const at = (steps: Step[], isTurnRunning: boolean): Session => {
    const s = sessionOf(statusOf(steps))
    return isTurnRunning ? { ...s, presence: { ...s.presence, isTurnRunning, turnsStarted: 3 } } : s
  }

  test('it counts no steps and does not name the one that shows "Agent" beside it', () => {
    const page = sessionView(at(START, true), NOW, SETTLED_MS).steps
    expect(page.steps.find(x => x.name === 'Test the upgrade')?.owner?.text).toBe('Agent')
    expect(page.summary).toBe('Nothing needs you now.')
  })

  test('it names the work under way behind a fold', () => {
    const s = at([['Publish', 'queued']], true)
    const o = s.ledger.overview
    if (o === null) throw new Error('the session has no Status')
    const x = {
      id: 's1',
      name: 'Fix the site',
      status: 'working',
      text: '',
      was: null,
      merged: null,
      into: null,
    } as const
    const overview: SessionStatus = { ...o, subjects: [{ ...x, createdAt: NOW, changedAt: NOW, closedAt: null }] }
    const page = stepsOf({ ...s, ledger: { ...s.ledger, overview } })
    expect(page.summary).toBe('Nothing needs you now. The agent is on “Fix the site”.')
  })

  test('with nothing left to say it is null', () => {
    const s = at(START, true)
    expect(stepsOf({ ...s, ledger: { ...s.ledger, items: [askItem('i1')] } }).summary).toBeNull()
  })
})

test('the keys go to Tell the agent to continue first, then to the ask, and never onto a step with no press', () => {
  const s = sessionOf(statusOf(START))
  const asked = { ...s, ledger: { ...s.ledger, items: [askItem('i1')] } }
  const stop = { kind: 'api-error', apiError: null, detail: 'server_error', resets: null, at: NOW - 1000 } as const
  const stopped = { ...asked, stop }
  const targetsOf = (x: Session, canContinue = true) =>
    stepsKeyRows(sessionView(x, NOW, SETTLED_MS), () => false, canContinue)
  const ask = expect.stringMatching(/i1$/)

  expect(targetsOf(stopped).map(t => t.id)).toEqual([GOAL_KEYS_ID, CONTINUE_KEYS_ID, 'steps-done', ask])
  expect(stepsSelected(targetsOf(stopped), null)?.id).toBe(CONTINUE_KEYS_ID)
  expect(stepsSelected(targetsOf(stopped, false), null)?.id).toEqual(ask)
  expect(stepsSelected(targetsOf(asked), 'steps-done')?.id).toBe('steps-done')
})

test('a step that changed while the person was away is tinted once, from when they first see it on the Status', () => {
  const s = sessionOf(statusOf(with_({ 'Test the upgrade': 'waits-on-other' }), LEFT + 1000), statusOf(START))
  const elsewhere = openOn(s, NOW, 'findings', { ...LOOK, titleTint: 'steps' })
  const shown = send(elsewhere.ui, s, { type: 'show-tab', tab: 'overview' }, NOW + 5000)
  const later = read(shown.ui, s, NOW + 5000 + TINT_MS)
  const clocks = [elsewhere, shown, later].map(run => new Set(Object.values(run.ui.closedSeen)))

  expect(clocks).toEqual([new Set(), new Set([NOW + 5000]), new Set([NOW + 5000])])
  expect([shown.nextWakeAt, later.nextWakeAt]).toEqual([NOW + 5000 + NEW_HOLD_MS, null])
})
