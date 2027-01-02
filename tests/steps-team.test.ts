import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { SessionSummary } from '../core/domain/session-tree'
import { childEnded, withChild } from '../core/domain/status-children'
import { coordinatorPage } from '../core/view/coordinator-page'
import { buildScopedView } from '../core/view/scoped-view'
import { prMarkId } from '../core/view/pr-rows'
import { DOT } from '../core/view/rows'
import { REVIEW_WAIT_MS } from '../core/view/review-wait'
import { emptySession } from '../core/view/session-files'
import { coordinatorSteps, sessionView } from '../core/view/session-view'
import type { StepsPage } from '../core/view/steps-left'
import { prLinesOn } from '../core/view/steps-rows'
import { teamOf } from '../core/view/steps-team'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { DelegateState, Session } from '../types'
import { ask, helper, keyOf, session, terminal } from './scoped-sessions'
import { BLOCKED_PR } from './session-helpers'
import { after } from './status-helpers'

const NOW = 1_800_000_000_000
const ROOT = 'Harbor'
const STATUS = [
  'GOAL: The boat sails | queued Sails up; queued Launch',
  'NEW: working | Sewing | the first seams',
  'NEW: working | Website | two pages left',
  'SERVES: s1 | Sails up',
  'SERVES: s2 | none',
].join('\n')

type Changes = {
  helperState?: DelegateState
  laterLines?: string
  sailsEndedAt?: number
  unread?: string[]
  isMissingSome?: boolean
  isSailsBlocked?: boolean
  helpers?: string[]
  own?: Partial<Session>
}

const HOUR = 3_600_000

function coordinator({
  helperState = 'working',
  laterLines,
  sailsEndedAt,
  helpers: names = ['Sails', 'Website'],
  own = {},
}: Changes): Session {
  const helpers = names.reduce<Session['ledger']['overview']>(
    (o, name) =>
      withChild(
        o,
        {
          ref: name,
          kind: 'delegate',
          name: `tab ${name}`,
          startedAt: NOW,
          endedAt: null,
          lastActivityAt: NOW,
          delegateState: helperState,
        },
        NOW,
      ),
    after(null, STATUS, NOW),
  )
  const base = emptySession()

  const linked = after(helpers, 'LINK: c1 | s1\nLINK: c2 | s2', NOW)
  const later = laterLines === undefined ? linked : after(linked, laterLines, NOW + HOUR)
  const overview = sailsEndedAt === undefined ? later : childEnded(later, 'Sails', sailsEndedAt)

  return { ...base, ledger: { ...base.ledger, overview }, ...own }
}

function pageWith(under: SessionSummary[], changes: Changes = {}): StepsPage {
  const { helperState = 'working', unread = [], isMissingSome = false, isSailsBlocked = false } = changes
  const s = coordinator(changes)
  const summaries = [session(ROOT, null, { delegates: [helper('Sails', helperState)] }), ...under]
  const terminals = ['Sails', 'Website'].map(id =>
    terminal(id, summaries.some(x => x.sessionId === id) ? id : null, id === 'Sails' && isSailsBlocked),
  )
  const scoped = buildScopedView({
    summaries,
    scope: { kind: 'fleet', rootKey: keyOf(ROOT) },
    terminals,
    unreadSessionKeys: unread.map(keyOf),
  })
  const page = coordinatorPage(scoped, keyOf(ROOT), [])
  const team = teamOf(page, s.ledger.overview?.children ?? [], 'host-a', terminals, isMissingSome)

  return coordinatorSteps(sessionView(s, NOW, SETTLED_MS), s, NOW, team, NO_HOLDS)
}

const stepIn = (page: StepsPage, name: string) => {
  const step = page.steps.find(x => x.name === name)
  if (!step) throw new Error(`no step ${name}`)
  return { owner: step.owner?.text ?? null, rows: step.rows.map(r => (r.kind === 'ask' ? [r.text, r.from] : r.kind)) }
}

const runningIn = (page: StepsPage) =>
  page.other?.folds.find(f => f.text.startsWith('Also under way'))?.rows.map(r => ('name' in r ? r.name : r.kind)) ?? []

describe('the Status of a coordinator takes in what the sessions it runs hold', () => {
  test('a question at any depth under a helper hangs under the step its work serves, and that step is the person’s', () => {
    const page = pageWith([
      session('Sails', ROOT),
      session('Sail cloth', 'Sails', { asks: [ask('Linen or canvas?', NOW + 30)] }),
      session('Website', ROOT),
    ])

    expect(stepIn(page, 'Sails up')).toEqual({ owner: 'Needs you', rows: [['Linen or canvas?', 'Sail cloth']] })
    expect(page.needsYou).toBeNull()
  })

  test('a PR line of the coordinator’s own keeps what became of Ask again while it shows the sessions it runs', () => {
    const ref = 'acme/boat#31'
    const pr = {
      ...BLOCKED_PR,
      ref,
      number: 31,
      mergeable: 'MERGEABLE',
      reviewDecision: 'REVIEW_REQUIRED',
      checks: [],
      reviewRequestedAt: NOW - 2 * REVIEW_WAIT_MS,
    }
    const pageOf = (lastActions: Session['lastActions']) =>
      pageWith([session('Sails', ROOT), session('Website', ROOT)], {
        laterLines: 'NEW: working | Rope order | waits on #31\nSERVES: s3 | Launch',
        own: { prViews: { ...emptySession().prViews, branchRef: ref, views: { [ref]: pr } }, lastActions },
      })
    const lineIn = (page: StepsPage) => {
      const [line] = prLinesOn(page)
      return [line?.state?.text, line?.key?.label]
    }
    expect(lineIn(pageOf({}))).toEqual([`Waiting on a reviewer${DOT}2d`, 'Ask again'])
    const pressed = { kind: 'handoff', action: 'pr-ask-review', text: 'Ask again', at: NOW - 1 } as const
    expect(lineIn(pageOf({ [prMarkId(ref)]: { ...pressed, repliedAt: NOW } }))).toEqual([
      '✓ Told the agent to ask again',
      undefined,
    ])
    expect(lineIn(pageOf({ [prMarkId(ref)]: { ...pressed, turnsStarted: 0 } }))).toEqual([
      `Waiting on a reviewer${DOT}2d`,
      'Asking for a review…',
    ])
  })

  test('a question from a listed helper that another helper runs is about its own work', () => {
    const page = pageWith([
      session('Sails', ROOT),
      session('Website', 'Sails', { asks: [ask('Which photo?', NOW + 30)] }),
    ])

    expect(stepIn(page, 'Sails up').rows).toEqual([])
    expect(page.needsYou?.asks.map(a => [a.name, a.text])).toEqual([
      ['Which photo?', 'Website · Not part of this goal'],
    ])
  })

  test('a question from work outside the goal, or from no listed helper, sits under Also needs you with its session', () => {
    const page = pageWith([
      session('Sails', ROOT),
      session('Website', ROOT, { asks: [ask('Which photo?', NOW + 30)] }),
      session('Buoys', ROOT, { asks: [ask('Red or green?', NOW + 40)] }),
    ])

    expect(page.needsYou?.asks.map(a => [a.name, a.text])).toEqual(
      expect.arrayContaining([
        ['Which photo?', 'Website · Not part of this goal'],
        ['Red or green?', 'Buoys'],
      ]),
    )
  })

  test('a question asked in a turn that then ended stays under the step', () => {
    const page = pageWith([session('Sails', ROOT, { asks: [ask('Linen?', NOW + 30)] }), session('Website', ROOT)], {
      sailsEndedAt: NOW + 60,
    })

    expect(stepIn(page, 'Sails up')).toEqual({ owner: 'Needs you', rows: [['Linen?', 'Sails']] })
  })

  test('a question from before its helper took on the step’s work, or from after it ended, sits under no step', () => {
    const looseWith = (at: number, changes: Changes) => {
      const page = pageWith(
        [session('Sails', ROOT, { asks: [ask('Which rope?', at)] }), session('Website', ROOT)],
        changes,
      )
      expect(page.steps.flatMap(x => x.rows)).toEqual([])
      return page.needsYou?.asks.map(a => [a.name, a.text])
    }
    const loose = [['Which rope?', 'Sails']]

    expect(looseWith(NOW - 30, {})).toEqual(loose)
    expect(looseWith(NOW + 90, { sailsEndedAt: NOW + 60 })).toEqual(loose)
    expect(
      looseWith(NOW + 30, { laterLines: 'NEW: queued | Launch day | the crew\nSERVES: s3 | Launch\nLINK: c1 | s3' }),
    ).toEqual(loose)
  })

  test('a question from a helper whose work was merged into other work hangs under that work’s step', () => {
    const page = pageWith([session('Sails', ROOT, { asks: [ask('Linen?', NOW + 30)] }), session('Website', ROOT)], {
      laterLines: 'NEW: queued | Launch day | the crew\nSERVES: s3 | Launch\nDROP: s1 | merged | INTO s3',
    })

    expect(stepIn(page, 'Launch').rows).toEqual([['Linen?', 'Sails']])
  })

  test('a step’s segment of the bar has the tone of its mark, also while a helper works on it', () => {
    const page = pageWith([
      session('Sails', ROOT, { isTurnRunning: true, asks: [ask('Linen?', NOW + 30)] }),
      session('Website', ROOT),
    ])

    expect(page.goal?.bar?.segments.map(x => [x.state, x.tone])).toEqual([
      ['under-way', 'needsYou'],
      ['to-come', null],
    ])
    expect(page.steps.map(x => [x.isRunning, x.tone])).toEqual([
      [true, 'needsYou'],
      [false, null],
    ])
  })

  test('a step whose helper works on beside a question waits for the person, and no agent is said to be on it', () => {
    for (const kind of ['question', 'stop', 'permission'] as const) {
      const page = pageWith([
        session('Sails', ROOT, { asks: [ask('Linen?', NOW + 30, kind)] }),
        session('Website', ROOT),
      ])
      const step = stepIn(page, 'Sails up')
      expect(step.rows, kind).toContainEqual(kind === 'stop' ? ['Sails', 'Linen?'] : ['Linen?', 'Sails'])
      expect(page.summary, kind).toBe(kind === 'question' ? '“Sails up” waits for you.' : null)
    }
  })

  test('a helper its Status still calls blocked counts as working once nothing in its session waits', () => {
    const page = pageWith([session('Sails', ROOT), session('Website', ROOT)], { helperState: 'blocked' })

    expect(stepIn(page, 'Sails up')).toEqual({ owner: null, rows: [] })
  })

  test('a helper at a dialog in its own terminal, with no session to read, waits under its step', () => {
    const page = pageWith([session('Website', ROOT)], { helperState: 'blocked', isSailsBlocked: true })

    expect(stepIn(page, 'Sails up')).toEqual({ owner: 'Needs you', rows: [['Sails waits in its terminal', undefined]] })
  })

  test('a session that works and is no helper of the Status counts among what also runs', () => {
    const working = { isTurnRunning: true }

    expect(
      runningIn(pageWith([session('Sails', ROOT), session('Website', ROOT), session('Buoys', ROOT, working)])),
    ).toContain('Buoys')
  })

  test('a stopped coordinator says that nothing moves only while no session it runs may still work', () => {
    const stop = { kind: 'api-error', apiError: null, detail: 'server_error', resets: null, at: NOW } as const
    const summaryOf = (under: SessionSummary[], changes: Changes = {}) =>
      pageWith(under, { ...changes, helpers: [], own: { stop } }).summary
    const sails = session('Sails', ROOT)

    expect(summaryOf([])).toContain('Nothing moves until you tell it to continue.')
    for (const summary of [
      summaryOf([sails]),
      summaryOf([sails], { unread: ['Sails'] }),
      summaryOf([], { isMissingSome: true }),
    ]) {
      expect(summary).toContain('The agent stopped at')
      expect(summary).not.toContain('Nothing moves')
    }
  })
})
