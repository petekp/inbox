import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { NEW_HOLD_MS, TINT_MS } from '../core/view/arrivals'
import { stepsAt } from '../core/domain/presence'
import { LOOK_MIN_MS, withChild } from '../core/domain/status-children'
import { noteShown } from '../core/runtime/session-presence'
import { demoSession } from '../core/view/demo'
import { REVIEW_WAIT_MS } from '../core/view/review-wait'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { GOAL_KEYS_ID, statusKeyPlan } from '../core/view/status-keys'
import { CONTINUE_KEYS_ID, stepsKeyRows, stepsSelected } from '../core/view/steps-keys'
import type { StepsPage } from '../core/view/steps-left'
import { SETTLED_MS } from '../core/view/timing'
import { NO_SYNC_INPUTS } from '../core/view/sync-state'
import type { Child, LastAction, Milestone, PrView, Session, SessionStatus, TurnEnd } from '../types'
import { askItem } from './status-helpers'
import { LOOK, openOn, read, send } from './ui-controller-helpers'
import { LEFT, NOW, sessionOf, START, statusOf, stepsOf, with_, withWork } from './steps-helpers'
import type { Step } from './steps-helpers'

const REF = 'acme/visor#31'

const changesIn = (page: StepsPage) =>
  (page.note?.changes ?? []).map(c => (c.word === null ? c.name : `${c.name}, ${c.word}`))

const changedAfter = (then: Step[], now: Step[]) =>
  changesIn(stepsOf(sessionOf(statusOf(now, LEFT + 1000), statusOf(then))))

describe('the note of what changed', () => {
  test('a step finished, dropped, added, opened again, or both added and finished has a line of its own', () => {
    expect(changedAfter(START, with_({ 'Test the upgrade': 'done', 'Photo import': 'dropped' }))).toEqual([
      'Test the upgrade',
      'Photo import, dropped',
    ])
    expect(changedAfter(START, with_({ 'Fix sync': 'working' }, [['Write the notes', 'queued']]))).toEqual([
      'Write the notes, added',
      'Fix sync, reopened',
    ])
    expect(changedAfter(START, with_({}, [['Write the notes', 'done']]))).toEqual(['Write the notes'])
  })

  test('the named changes account for each step that is open now and was not, or was and is not', () => {
    const statuses: Milestone['status'][] = ['queued', 'done', 'dropped']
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
              const isClosed = (name: string) => changed.includes(name) || changed.includes(`${name}, dropped`)
              const left =
                then.filter(x => isOpen(x[1])).length -
                then.filter(([name, was]) => isOpen(was) && isClosed(name)).length +
                changed.filter(x => x.endsWith(', added')).length +
                changed.filter(x => x.endsWith(', reopened')).length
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
      expect(changesIn(page)).toEqual(['Test the upgrade'])
  })

  test('once read, the note keeps what it said', () => {
    const read = statusOf(with_({ 'Test the upgrade': 'done' }), LEFT + 1000)
    const later = statusOf(with_({ 'Test the upgrade': 'done', 'Photo import': 'done' }), LEFT + 1000)
    const s = sessionOf(later)
    const back = { ...stepsAt(statusOf(START), LEFT), read: stepsAt(read, NOW - 1000) }
    const page = stepsOf({ ...s, presence: { ...s.presence, lastHere: stepsAt(later, NOW), back } })

    expect(page.note?.isOpenAtFirst).toBe(false)
    expect(changesIn(page)).toEqual(['Test the upgrade'])

    const reopened = sessionOf(statusOf(with_({ 'Test the upgrade': 'working' }), NOW - 500))
    const after = stepsOf({ ...reopened, presence: { ...reopened.presence, lastHere: stepsAt(later, NOW), back } })
    expect(after.note?.changes).toEqual(page.note?.changes)
  })

  test('work with the name of its step is listed once, and still listed when only the work changed', () => {
    const before = statusOf(START)
    const withPhotoImport = (steps: Step[], status: 'done' | 'dropped') =>
      changesIn(
        stepsOf(
          withWork(sessionOf(statusOf(steps, LEFT + 1000), before), { name: 'Photo import', status, text: '' }, 'm3'),
        ),
      )

    expect(withPhotoImport(with_({ 'Photo import': 'dropped' }), 'dropped')).toEqual(['Photo import, dropped'])
    expect(withPhotoImport(with_({ 'Photo import': 'done' }), 'done')).toEqual(['Photo import'])
    expect(withPhotoImport(START, 'done')).toEqual(['Photo import'])
  })
})

const STOPPED_AND_WAITS = /^The work stopped at .+ and waits for you\.$/

const ended = (s: Session, how: TurnEnd['how'] = 'finished'): Session => {
  const { turnsStarted, lastReplyAt } = s.presence
  if (lastReplyAt === null) throw new Error('the session has no reply')
  return { ...s, presence: { ...s.presence, lastTurnEnd: { turn: turnsStarted, at: lastReplyAt, how } } }
}

const askedAbout = (s: Session, step: string): Session => {
  const overview = s.ledger.overview && { ...s.ledger.overview, askSubjects: { i1: [step] } }
  return { ...s, ledger: { ...s.ledger, overview, items: [askItem('i1')] } }
}

const summaryWith = (s: Session, inputs: Partial<typeof NO_SYNC_INPUTS> = {}) =>
  sessionView(s, NOW, SETTLED_MS, undefined, undefined, undefined, { ...NO_SYNC_INPUTS, ...inputs }).steps.summary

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

  test('a PR in the way shows on its row, and the summary does not repeat it', () => {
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

  const asked = (over: Partial<PrView> = {}, status?: Milestone['status']) =>
    held({ reviewDecision: 'REVIEW_REQUIRED', reviewRequestedAt: NOW - REVIEW_WAIT_MS, ...over, isYours: true }, status)
  const reviewStep = (s: Session) => {
    const [step] = stepsOf(s).steps
    const row = step?.rows.find(r => r.kind === 'link')
    if (!step || !row) throw new Error('the page draws no PR line')

    return { owner: step.owner?.text ?? null, state: row.state?.text, keys: statusKeyPlan(row).map(k => k.label) }
  }

  test('a step whose PR waits for a review is the reviewer’s, and offers Ask again after View PR once a day has passed', () => {
    const s = asked()
    expect(reviewStep(s)).toEqual({
      owner: 'Waits on reviewer',
      state: 'No review for 1 day',
      keys: ['View PR', 'Ask again'],
    })
    expect(reviewStep(noteShown(s, NOW, NOW + LOOK_MIN_MS + 1))).toEqual(reviewStep(s))
    expect(reviewStep(asked({ reviewRequestedAt: NOW - 1 }))).toEqual({
      owner: 'Waits on reviewer',
      state: 'Waiting for a reviewer',
      keys: ['View PR'],
    })
    expect(reviewStep(asked({ reviewRequestedAt: undefined }))).toMatchObject({ owner: null, keys: ['View PR'] })
  })

  test('a step whose PR waits for a review stays with whoever else has it', () => {
    const s = asked()
    const o = s.ledger.overview
    const step = { who: ['Printer'], work: 'Merge the fix', next: 'The printer signs', at: NOW }
    const milestones = o?.milestones.map(m => (m.id === 'm2' ? { ...m, step } : m)) ?? []
    const named = { ...s, ledger: { ...s.ledger, overview: o && { ...o, milestones } } }
    expect(reviewStep(named).owner).toBe('Waits on Printer')
    expect(reviewStep(askedAbout(s, 'm2')).owner).toBe('Needs you')
    const working = asked({}, 'working')
    const presence = { ...working.presence, isTurnRunning: true, turnsStarted: 3 }
    expect(reviewStep({ ...working, presence }).owner).toBeNull()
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

  test('a goal nothing visibly moves, with nothing asked, gets no sentence', () => {
    expect(summaryOf(ended(sessionOf(statusOf([['Publish', 'queued']]))))).toBeNull()
  })

  test("a running turn, the agent's own dialog and a step that waits on the person each say what is known", () => {
    const s = held({ mergeable: 'CONFLICTING' })
    const running = { ...s, presence: { ...s.presence, isTurnRunning: true, turnsStarted: 3 } }
    expect(summaryOf(running)).toBe('The agent is working.')
    expect(summaryOf(ended(askedAbout(s, 'm2')))).toMatch(STOPPED_AND_WAITS)
    for (const x of [s, running, emptySession()]) {
      expect(summaryWith(x, { openDialog: 'permission' })).toBe('The agent waits for your permission.')
      expect(summaryWith(x, { openDialog: 'question' })).toBe('The agent waits for your answer.')
    }
  })
})

describe('the summary says that the work stopped only once every end was reported', () => {
  const asked = askedAbout(sessionOf(statusOf([['Publish', 'queued']])), 'm1')
  const withHelper = (s: Session, endedAt: number | null, delegateState: Child['delegateState']): Session => {
    const child = { kind: 'delegate', ref: 'pane-2', name: 'Docs', startedAt: LEFT, lastActivityAt: LEFT } as const
    const overview = withChild(s.ledger.overview, { ...child, endedAt, delegateState }, NOW)
    return { ...s, ledger: { ...s.ledger, overview } }
  }
  const stop = { kind: 'api-error', apiError: null, detail: 'server_error', resets: null, at: NOW - 1000 } as const
  const NOTHING_MOVES = 'Nothing moves until you tell it to continue.'

  test('a turn whose end was not saved, was cancelled, or can no longer be read leaves it out', () => {
    expect(summaryWith(ended(asked))).toMatch(STOPPED_AND_WAITS)
    expect(summaryWith(asked)).toBeNull()
    expect(summaryWith(ended(asked, 'cancelled'))).toBeNull()
    const running = { ...asked, presence: { ...asked.presence, isTurnRunning: true, turnsStarted: 3 } }
    expect(summaryWith(ended(running), { turnReadFailedAt: NOW - 1000 })).toBeNull()
  })

  test('a delegate that only looks idle leaves it out, and one that ended does not', () => {
    expect(summaryWith(withHelper(ended(asked), null, null))).toBeNull()
    expect(summaryWith(withHelper(ended(asked), NOW - 1000, 'finished'))).toMatch(STOPPED_AND_WAITS)
  })

  test('a stopped agent says that nothing moves only while no delegate may still work', () => {
    const stopped = { ...ended(asked, 'failed'), stop }
    expect(summaryWith(stopped)).toContain(NOTHING_MOVES)
    const beside = summaryWith(withHelper(stopped, null, null))
    expect(beside).toContain('The agent stopped at')
    expect(beside).not.toContain(NOTHING_MOVES)
  })
})

test('the agent has an answer pressed in the inbox once its message arrived', () => {
  const s = sessionOf(statusOf([['Publish', 'queued']]))
  const at = NOW - 1000
  const answeredWith = (delivery: LastAction['delivery']): Session => ({
    ...s,
    ledger: {
      ...s.ledger,
      closed: [{ id: 'i1', kind: 'question', ask: 'Which?', how: 'answered', outcome: 'Blue', at }],
    },
    lastActions: { i1: { kind: 'mark', action: 'answer', text: 'Blue', at, delivery } },
  })
  const message = 'Blue'
  for (const delivery of [
    { state: 'held', message, until: NOW + 1000, by: null },
    { state: 'queued', message },
    { state: 'unconfirmed', message },
    { state: 'failed', reason: 'gone' },
  ] as const)
    expect(stepsOf(answeredWith(delivery)).summary).toBeNull()
  expect(stepsOf(answeredWith({ state: 'arrived' })).summary).toBe('The agent has your answer.')
})

describe('what the summary leaves to the page', () => {
  const at = (steps: Step[], isTurnRunning: boolean): Session => {
    const s = sessionOf(statusOf(steps))
    return isTurnRunning ? { ...s, presence: { ...s.presence, isTurnRunning, turnsStarted: 3 } } : s
  }

  test('it counts no steps and does not name the one the agent is on', () => {
    const page = sessionView(at(START, true), NOW, SETTLED_MS).steps
    expect(page.steps.find(x => x.name === 'Test the upgrade')?.owner).toBeNull()
    expect(page.summary).toBeNull()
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
    expect(page.summary).toBe('The agent is on “Fix the site”.')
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
