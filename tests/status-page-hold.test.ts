import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { IDLE_MARK, SUBJECT_MARKS } from '../core/view/help'
import { emptySession } from '../core/view/session-files'
import { statusPage } from '../core/view/status-page'
import { goal, milestone, overview, subject } from '../evals/replays/builders'
import { renderedPageFailures } from '../evals/status-page-hold'
import { pageText } from '../evals/status-page-text'
import { minutes } from '../evals/status-replay'
import type { Child, Item, Session } from '../types'

const ask = (id: string, kind: Item['kind'], text: string, atMin: number): Item => ({
  id,
  kind,
  label: null,
  ask: text,
  options: [],
  rec: null,
  helps: [],
  turn: 1,
  at: minutes(atMin),
  from: 'record',
})

const child = (
  id: string,
  subjectId: string,
  name: string,
  startedMin: number,
  endedMin: number | null = null,
): Child => ({
  id,
  ref: `herdr:${id}`,
  kind: 'delegate',
  name,
  subjectId,
  startedAt: minutes(startedMin),
  endedAt: endedMin === null ? null : minutes(endedMin),
  lastActivityAt: minutes(endedMin ?? startedMin),
  delegateState: endedMin === null ? null : 'finished',
  summary: null,
})

function sessionWith(patch: {
  overview: Session['ledger']['overview']
  items?: Item[]
  isTurnRunning?: boolean
  overviewFailure?: Session['overviewFailure']
}): Session {
  const base = emptySession()
  return {
    ...base,
    ledger: { ...base.ledger, overview: patch.overview, items: patch.items ?? [] },
    presence: { ...base.presence, isTurnRunning: patch.isTurnRunning ?? false },
    overviewFailure: patch.overviewFailure ?? null,
  }
}

test('rendered-page hold: many-open-asks picks oldest question before newer question or older task', () => {
  const t0 = ask('i1', 'task', 'Run device check', 0)
  const q1 = ask('i2', 'question', 'Keep backup copies?', 5)
  const q2 = ask('i3', 'question', 'Show on web?', 10)
  const s = sessionWith({
    overview: overview({
      head: { title: 'Sync', description: 'Building sync' },
      subjects: [subject('s1', 'working', 'Sync engine', 'queue built', 0)],
      askSubjects: { i1: ['s1'], i2: ['s1'], i3: ['s1'] },
    }),
    items: [t0, q1, q2],
  })
  const now = minutes(15)
  const page = statusPage(s, now)
  expect(renderedPageFailures(s, page, now)).toEqual([])

  const bad = {
    ...page,
    rows: page.rows.map(r => (r.kind === 'ask' ? { ...r, ask: { id: 'i1', kind: 'task' as const } } : r)),
  }
  expect(renderedPageFailures(s, bad, now).some(m => m.includes('missing rendered ask row for i2'))).toBe(true)
})

test('rendered-page hold: ask-holds-two requires ask row on both open subjects', () => {
  const q = ask('i1', 'question', 'Ship beta today?', 2)
  const s = sessionWith({
    overview: overview({
      head: { title: 'Beta', description: 'Shipping beta' },
      subjects: [
        subject('s1', 'working', 'Sync engine', 'ready', 0),
        subject('s2', 'queued', 'Release notes', 'drafted', 0),
      ],
      askSubjects: { i1: ['s1', 's2'] },
    }),
    items: [q],
  })
  const now = minutes(10)
  const page = statusPage(s, now)
  expect(renderedPageFailures(s, page, now)).toEqual([])

  const missingSecond = {
    ...page,
    rows: page.rows.filter(r => !(r.kind === 'ask' && r.id === 's2-ask')),
  }
  expect(renderedPageFailures(s, missingSecond, now).some(m => m.includes('Release notes'))).toBe(true)
})

test('rendered-page hold: 3-child cap + more row catches missing more row', () => {
  const s = sessionWith({
    overview: overview({
      head: { title: 'Sync', description: 'Checking sync' },
      subjects: [subject('s1', 'working', 'Sync engine', 'running checks', 0)],
      children: [
        child('c1', 's1', 'Review queue code', 1),
        child('c2', 's1', 'Check iOS crash', 2),
        child('c3', 's1', 'Audit retry loop', 3),
        child('c4', 's1', 'Test offline merge', 4),
      ],
    }),
  })
  const now = minutes(10)
  const page = statusPage(s, now)
  expect(renderedPageFailures(s, page, now)).toEqual([])

  const droppedMore = { ...page, rows: page.rows.filter(r => r.kind !== 'more') }
  expect(renderedPageFailures(s, droppedMore, now).some(m => m.includes('+ 1 more'))).toBe(true)
})

test('rendered-page hold: subjectInPlaceOf catches mark drift', () => {
  const s = sessionWith({
    overview: overview({
      head: { title: 'Sync', description: 'Building sync' },
      goal: goal('Ship offline sync', 0),
      milestones: [milestone('m1', 'working', 'Sync engine', '', 0)],
      subjects: [subject('s1', 'working', 'Sync engine', 'queue built', 0)],
      serves: { s1: 'm1' },
    }),
    isTurnRunning: true,
  })
  const now = minutes(10)
  const page = statusPage(s, now)
  expect(page.goal?.milestones[0]?.subject?.id).toBe('s1')
  expect(renderedPageFailures(s, page, now)).toEqual([])

  const badMark = {
    ...page,
    goal: page.goal
      ? { ...page.goal, milestones: page.goal.milestones.map(m => ({ ...m, mark: IDLE_MARK.mark })) }
      : null,
  }
  expect(renderedPageFailures(s, badMark, now).some(m => m.includes('draws ◐, and work runs under it'))).toBe(true)
})

test('rendered-page hold & goalText(): idle marks, a met goal’s milestones line, and shownMilestones serialization', () => {
  const sIdle = sessionWith({
    overview: overview({
      head: { title: 'Sync', description: 'Sync work' },
      subjects: [subject('s1', 'working', 'Sync engine', 'paused between turns', 0)],
    }),
    isTurnRunning: false,
  })
  const now = minutes(10)
  const idlePage = statusPage(sIdle, now)
  expect(renderedPageFailures(sIdle, idlePage, now)).toEqual([])
  const badActive = {
    ...idlePage,
    rows: idlePage.rows.map(r =>
      r.kind === 'subject' ? { ...r, mark: SUBJECT_MARKS.working.mark, isRunning: true } : r,
    ),
  }
  expect(renderedPageFailures(sIdle, badActive, now).some(m => m.includes('mark/running mismatch'))).toBe(true)

  const sMet = sessionWith({
    overview: overview({
      head: { title: '2.5 release', description: '' },
      goal: { ...goal('Ship 2.5', 0), metAt: minutes(5) },
      milestones: [
        milestone('m1', 'done', 'Fixes merged', 'all in', 4),
        milestone('m2', 'done', '2.5 published', 'live', 5),
      ],
      subjects: [subject('s1', 'done', 'Archive bug', 'fixed', 4)],
      serves: { s1: 'm1' },
      lastLookAt: minutes(6),
    }),
  })
  const metPage = statusPage(sMet, now)
  expect(metPage.goal?.milestonesLine).toBe('Fixes merged, 2.5 published')
  expect(renderedPageFailures(sMet, metPage, now)).toEqual([])
  const text = pageText(metPage)
  expect(text).toContain('\nFixes merged, 2.5 published')
  expect(text).not.toContain('✓ Fixes merged')

  const unfoldedBad = { ...metPage, goal: metPage.goal ? { ...metPage.goal, milestonesLine: null } : null }
  expect(renderedPageFailures(sMet, unfoldedBad, now).some(m => m.includes('met goal milestones line'))).toBe(true)
})

test('rendered-page hold: each row keeps the mark, name and milestone the saved Status gives it', () => {
  const s = sessionWith({
    overview: overview({
      head: { title: 'Beta', description: 'Shipping beta' },
      goal: goal('Beta out', 0),
      milestones: [
        milestone('m1', 'working', 'Sync ready', '', 0),
        milestone('m2', 'queued', 'Testers invited', '', 0),
      ],
      subjects: [
        subject('s1', 'queued', 'Retry queue', 'not started', 0),
        subject('s2', 'queued', 'Conflict merge', 'design picked', 0),
      ],
      serves: { s1: 'm1', s2: 'm1' },
    }),
  })
  const now = minutes(10)
  const page = statusPage(s, now)
  const [first, second] = page.goal?.milestones ?? []
  if (!page.goal || !first || !second) throw new Error('expected two milestones')
  const failuresWith = (milestones: (typeof first)[]) =>
    renderedPageFailures(s, { ...page, goal: page.goal && { ...page.goal, milestones } }, now)
  const withRow = (patch: { mark?: string; name?: string }) => ({
    ...first,
    rows: first.rows.map(r => (r.kind === 'subject' && r.id === 's1' ? { ...r, ...patch } : r)),
  })
  expect(failuresWith([first, second])).toEqual([])
  expect(failuresWith([withRow({ mark: SUBJECT_MARKS.done.mark }), second])).toEqual([
    '"Retry queue" is queued and draws ✓',
  ])
  expect(failuresWith([withRow({ name: 'Search' }), second])).toEqual(['"Retry queue" is drawn as "Search"'])
  const moved = [
    { ...first, rows: first.rows.filter(r => r.id !== 's1') },
    { ...second, rows: first.rows.filter(r => r.id === 's1') },
  ]
  expect(failuresWith(moved)).toEqual(['"Retry queue" is drawn under m2, and serves m1'])
})
