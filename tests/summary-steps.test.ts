import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { sessionSummaryOf } from '../core/remote/summary'
import { demoSession } from '../core/view/demo'
import { sessionView } from '../core/view/session-view'
import type { Session, SessionStatus } from '../types'

const NOW = 100_000_000
const DEMO = demoSession(NOW, 'Claude')

const summaryOf = (session: Session) =>
  sessionSummaryOf({
    ...{ sessionKey: 'local:host-a:s1', sessionId: 's1', provider: 'local', client: 'claude-code', host: 'host-a' },
    ...{ name: 'Harbor', project: '/code/harbor', agent: 'Claude', writtenAt: NOW },
    session,
    view: sessionView(session, NOW, 5_000),
  })

function withStatus(change: (o: SessionStatus) => Partial<SessionStatus>): Session {
  const { overview } = DEMO.ledger
  if (!overview) throw new Error('the demo has no Status')

  return { ...DEMO, ledger: { ...DEMO.ledger, overview: { ...overview, ...change(overview) } } }
}

describe('the steps in a session summary', () => {
  test('list the goal in the order Status draws it, and leave out dropped steps', () => {
    const dropped = withStatus(({ milestones }) => ({
      milestones: milestones.map(m => (m.id === 'm5' ? { ...m, status: 'dropped' as const } : m)),
    }))

    expect(summaryOf(DEMO).steps).toEqual([
      { id: 'm4', name: 'Glances found by gaze', state: 'done', isRunning: false },
      { id: 'm1', name: 'Glances fade out', state: 'done', isRunning: false },
      { id: 'm2', name: 'Pinch dismisses reliably', state: 'under-way', isRunning: true },
      { id: 'm5', name: 'Beta build sent', state: 'under-way', isRunning: false },
      { id: 'm3', name: 'Flick decided', state: 'to-come', isRunning: false },
    ])
    expect(summaryOf(dropped).steps?.map(step => step.id)).toEqual(['m4', 'm1', 'm2', 'm3'])
  })

  test('have the name Status gives them: the work left in an open step, else its outcome', () => {
    const written = withStatus(({ milestones }) => ({
      milestones: milestones.map(m => ({ ...m, step: { who: ['agent'], work: `Finish ${m.id}`, next: '', at: NOW } })),
    }))
    const names = Object.fromEntries((summaryOf(written).steps ?? []).map(step => [step.id, step.name]))

    expect(names).toMatchObject({ m1: 'Glances fade out', m2: 'Finish m2', m3: 'Finish m3' })
  })

  test('name what an ask holds up, itself or through work that serves the step, and never a finished step', () => {
    const linked = withStatus(() => ({ askSubjects: { d11: ['s3'], d14: ['m5', 's1'], d17: ['s4'] } }))
    const steps = Object.fromEntries(summaryOf(linked).asks.map(ask => [ask.id, ask.steps]))

    expect(steps).toMatchObject({ d11: ['m3'], d14: ['m2', 'm5'], d17: [] })
  })

  test('name the unfinished step a helper works on, or null', () => {
    const steps = withStatus(({ children }) => ({
      children: children.map((child, n) => ({
        ...child,
        kind: 'delegate' as const,
        subjectId: ['s1', 's4', 'm5', null][n] ?? null,
      })),
    }))

    expect(
      summaryOf(steps)
        .delegates.slice(0, 4)
        .map(delegate => delegate.step),
    ).toEqual(['m2', null, 'm5', null])
  })

  test('are empty while the goal has none of its own yet', () => {
    const awaiting = withStatus(({ goal }) => ({ goal: goal && { ...goal, isAwaitingMilestones: true } }))

    expect(summaryOf(awaiting).steps).toEqual([])
    expect(summaryOf(awaiting).asks.flatMap(ask => ask.steps ?? [])).toEqual([])
  })
})

test('a session summary gives the repository of its folder, or null when none is known', () => {
  const placed = { ...DEMO, place: { folder: '/code/harbor', branch: 'main', repo: 'northpier/harbor' } }
  const unread = { ...DEMO, place: { folder: '/code/harbor', branch: 'main' } }

  expect([summaryOf(placed).repo, summaryOf(unread).repo]).toEqual(['northpier/harbor', null])
})
