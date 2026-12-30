import type { Child, Finding, GoalSource, Item, Milestone, SessionStatus, Subject, SubjectStatus } from '../../types'
import type { Facts, Piece } from '../status-facts'
import { createdBeforeClosing } from '../../core/domain/status-upgrade'
import { minutes } from '../status-replay'

export function subject(id: string, status: SubjectStatus, name: string, text: string, changedAt: number): Subject {
  const isClosed = status === 'done' || status === 'dropped'
  const at = minutes(changedAt)
  const createdAt = isClosed ? createdBeforeClosing(at) : at

  return {
    id,
    name,
    status,
    text,
    was: null,
    merged: null,
    createdAt,
    changedAt: at,
    closedAt: isClosed ? at : null,
    into: null,
  }
}

export function milestone(id: string, status: SubjectStatus, name: string, text: string, changedAt: number): Milestone {
  const at = minutes(changedAt)

  return {
    id,
    name,
    status,
    text,
    was: null,
    changedAt: at,
    closedAt: status === 'done' ? at : null,
  }
}

/** A goal set at `setAt`, by the Status call unless `source` says who else set it, with its milestones written. */
export function goal(text: string, setAt: number, source: GoalSource = 'inferred'): NonNullable<SessionStatus['goal']> {
  const at = minutes(setAt)
  const plan = source === 'agent' ? { agentSetAt: at } : {}

  return { text, setAt: at, metAt: null, was: null, isAwaitingMilestones: false, source, ...plan }
}

/** A delegate Herdr runs as `handle`, named `name` from its session's focus. */
export function delegate(id: string, handle: string, name: string, subjectId: string, startedAt: number): Child {
  return {
    id,
    ref: `herdr:${handle}`,
    kind: 'delegate',
    name,
    subjectId,
    startedAt: minutes(startedAt),
    endedAt: null,
    lastActivityAt: minutes(-5),
    delegateState: 'working',
  }
}

export function question(id: string, ask: string, at: number): Item {
  return {
    id,
    kind: 'question',
    label: null,
    ask,
    options: [],
    rec: null,
    helps: [],
    turn: 1,
    at: minutes(at),
    from: 'record',
  }
}

export function finding(id: string, title: string, detail: string, at: number): Finding {
  return { id, kind: 'issue', title, detail, path: null, at: minutes(at) }
}

export function overview(o: Pick<SessionStatus, 'head' | 'subjects'> & Partial<SessionStatus>): SessionStatus {
  return {
    children: [],
    askSubjects: {},
    prSubjects: {},
    nextId: o.subjects.length + 1,
    nextChildId: (o.children?.length ?? 0) + 1,
    lastLookAt: null,
    missedInLastLook: {},
    look: null,
    lastCallReadAt: null,
    goal: null,
    removedGoals: [],
    goalRemoved: null,
    milestones: [],
    nextMilestoneId: 1,
    serves: {},
    goalRefused: null,
    changedAt: null,
    quietCalls: 0,
    ...o,
  }
}

export const piece = (p: Piece) => p

export const NO_FACTS: Facts = {
  focus: '',
  focusMatch: '.',
  pieces: [],
  asks: [],
  notWork: [],
  children: [],
  changed: [],
}
