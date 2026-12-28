import { AWAY_MS, stepsAt } from '../core/domain/presence'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { SETTLED_MS } from '../core/view/timing'
import type { Milestone, Session, SessionStatus, Subject } from '../types'

export const NOW = 1_800_000_000_000
export const LEFT = NOW - 2 * AWAY_MS

export type Step = [name: string, status: Milestone['status']]

export const statusOf = (steps: Step[], changedAt = LEFT - 1000): SessionStatus => ({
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

export const sessionOf = (now: SessionStatus, then: SessionStatus | null = null): Session => {
  const s = emptySession()
  const lastHere = then && stepsAt(then, LEFT)

  return {
    ...s,
    ledger: { ...s.ledger, overview: now },
    presence: {
      ...s.presence,
      turnsStarted: 2,
      turnsApplied: 2,
      lastReplyAt: LEFT + 1000,
      lastHere,
    },
  }
}

export const stepsOf = (s: Session) => sessionView(s, NOW, SETTLED_MS).steps

export const withWork = (s: Session, work: Pick<Subject, 'name' | 'status' | 'text'>, step = 'm1'): Session => {
  const o = s.ledger.overview
  if (o === null) throw new Error('the session has no Status')
  const closedAt = work.status === 'done' || work.status === 'dropped' ? NOW : null
  const changedAt = closedAt ?? LEFT
  const subject = { ...work, id: 's1', was: null, merged: null, into: null, createdAt: LEFT, changedAt, closedAt }
  const isStepDropped = o.milestones.some(m => m.id === step && m.status === 'dropped')

  return {
    ...s,
    ledger: { ...s.ledger, overview: { ...o, subjects: [subject], serves: isStepDropped ? {} : { s1: step } } },
  }
}

export const START: Step[] = [
  ['Fix sync', 'done'],
  ['Test the upgrade', 'working'],
  ['Photo import', 'queued'],
  ['Check on phone', 'queued'],
  ['Publish', 'queued'],
]

export const with_ = (changes: Record<string, Milestone['status']>, added: Step[] = []): Step[] => [
  ...START.map(([name, status]): Step => [name, changes[name] ?? status]),
  ...added,
]
