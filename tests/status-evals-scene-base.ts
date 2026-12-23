import { parseStatus } from '../core/domain/status'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { emptySession } from '../core/view/session-files'
import { statusPage } from '../core/view/status-page'
import type { StatusPage } from '../core/view/status-page'
import type { Item, Session, SessionStatus, Subject, SubjectStatus } from '../types'
import type { Facts, Piece } from '../evals/status-facts'
import { minutes, openPrViewsOf } from '../evals/status-replay'
import type { CallLog, OpenPr, Step, StepResult } from '../evals/status-replay'
import type { RuleContext } from '../evals/status-rules'

export function subject(id: string, status: SubjectStatus, name: string, text: string, changedAt: number): Subject {
  const isClosed = status === 'done' || status === 'dropped'
  return {
    id,
    name,
    status,
    text,
    was: null,
    merged: null,
    createdAt: minutes(0),
    changedAt: minutes(changedAt),
    closedAt: isClosed ? minutes(changedAt) : null,
    into: null,
  }
}

export function statusOf(subjects: Subject[], more: Partial<SessionStatus> = {}): SessionStatus {
  const head = { title: 'Offline sync', description: 'Adding offline sync to the notes app' }
  return { ...EMPTY_SESSION_STATUS, head, subjects, nextId: subjects.length + 1, ...more }
}

export function sessionOf(o: SessionStatus, items: Item[], at: number): Session {
  const base = emptySession()
  return {
    ...base,
    ledger: { ...base.ledger, overview: o, items },
    presence: { ...base.presence, lastReplyAt: minutes(at) },
  }
}

function ask(id: string, text: string): Item {
  return {
    id,
    kind: 'question',
    label: null,
    ask: text,
    options: [],
    rec: null,
    helps: [],
    turn: 1,
    at: 0,
    from: 'record',
  }
}

export type Scene = {
  before: SessionStatus
  after: SessionStatus
  items: Item[]
  prs?: OpenPr[]
  facts: Facts
  beforePieces?: Piece[]
  step: Step
  isStatusFailed: boolean
  calls?: CallLog[]
  /** Breaks the drawn page, for a code hold the page code itself would never break. */
  page?: (p: StatusPage) => void
}

export function baseScene(): Scene {
  const before = statusOf([
    subject('s1', 'working', 'Sync engine', 'queues edits offline', 0),
    subject('s2', 'queued', 'Sync conflicts', 'not started', 0),
  ])
  const after = statusOf(
    [
      subject('s1', 'working', 'Sync engine', 'syncs on reconnect', 10),
      subject('s2', 'queued', 'Sync conflicts', 'not started', 0),
    ],
    {
      askSubjects: { i1: ['s2'] },
      nextChildId: 2,
      children: [
        {
          id: 'c1',
          ref: 'toolu_a',
          kind: 'subagent',
          name: 'Review the sync engine diff',
          subjectId: 's1',
          startedAt: minutes(5),
          endedAt: null,
          lastActivityAt: minutes(9),
          delegateState: null,
        },
      ],
    },
  )
  const facts: Facts = {
    focus: 'adding offline sync',
    focusMatch: 'offline|sync',
    pieces: [
      { id: 'engine', names: ['Sync engine'], match: 'engine', state: 'working', stands: 'syncs on reconnect' },
      { id: 'conflicts', names: ['Sync conflicts'], match: 'conflict', state: 'queued', stands: 'not started' },
    ],
    asks: [{ match: 'manual merge', text: 'Last-write-wins or manual merge?', holdsUp: ['conflicts'] }],
    notWork: [],
    children: [{ ref: 'toolu_a', does: 'Review the sync engine diff', serves: 'engine' }],
    changed: ['engine'],
  }
  const step: Step = {
    label: 'the engine works',
    at: 10,
    call: { kind: 'reply', person: null, activity: [], reply: '' },
  }

  return { before, after, items: [ask('i1', 'Last-write-wins or manual merge?')], facts, step, isStatusFailed: false }
}

export function contextOf(scene: Scene): RuleContext {
  const base = sessionOf(scene.after, scene.items, 10)
  const prs = scene.prs ?? []
  const session: Session = {
    ...base,
    ledger: { ...base.ledger, prs: prs.map(pr => pr.ref) },
    prViews: { ...base.prViews, views: openPrViewsOf(prs) },
  }
  const page = statusPage(session, minutes(10))
  scene.page?.(page)
  const result: StepResult = {
    index: 0,
    label: scene.step.label,
    now: minutes(10),
    session,
    page,
    text: '',
    facts: scene.facts,
    calls: scene.calls ?? [],
    isStatusFailed: scene.isStatusFailed,
    readSetAt: scene.step.call ? (scene.before.goal?.setAt ?? null) : null,
  }
  const beforeFacts = { ...scene.facts, pieces: scene.beforePieces ?? scene.facts.pieces, changed: [] }

  return { step: scene.step, result, before: { overview: scene.before, facts: beforeFacts } }
}

export function statusCall(answer: string): CallLog {
  return {
    kind: 'status',
    answers: [answer],
    appliedStatus: parseStatus(answer),
    model: null,
    ms: 0,
    outputTokens: null,
    thinkingTokens: null,
    costUsd: null,
    overLimit: null,
  }
}

export function withGoal(s: Scene) {
  const milestone = (id: string, name: string, status: SubjectStatus) => ({
    id,
    name,
    status,
    text: 'under way',
    was: null,
    changedAt: minutes(0),
    closedAt: null,
  })
  s.after.goal = {
    text: 'Offline sync in both stores',
    setAt: minutes(0),
    metAt: null,
    was: null,
    isAwaitingMilestones: false,
    source: 'inferred',
  }
  s.after.milestones = [
    milestone('m1', 'Edits survive offline', 'working'),
    milestone('m2', 'Conflicts resolved', 'queued'),
  ]
  s.after.serves = { s1: 'm1', s2: 'm2' }
  s.facts.goal = {
    text: 'Offline sync in both stores',
    match: 'offline sync',
    milestones: [
      { id: 'survive', name: 'Edits survive offline', match: 'survive', state: 'working' },
      { id: 'resolved', name: 'Conflicts resolved', match: 'conflict', state: 'queued' },
    ],
  }
  s.facts.pieces[0]!.serves = 'survive'
  s.facts.pieces[1]!.serves = 'resolved'
}

/** The same inferred goal before the step and after it, with its work open. */
export function withGoalBefore(s: Scene) {
  withGoal(s)
  s.before = { ...s.before, goal: s.after.goal, milestones: s.after.milestones, serves: s.after.serves }
}

/** An inferred goal before the step and still after it, which the facts say the work has left. */
export function withLeftGoal(s: Scene) {
  withGoalBefore(s)
  s.facts.goal = { ...s.facts.goal!, milestones: [], isLeft: true }
}

/** A typed goal before the step, with its work open, and none after it. */
export function withTypedGoalBefore(s: Scene) {
  withGoal(s)
  s.before = {
    ...s.before,
    goal: { ...s.after.goal!, source: 'typed' },
    milestones: s.after.milestones,
    serves: s.after.serves,
  }
  s.after.goal = null
}

/** The engine's child is a delegate that finished, and the engine still works, with `text` as where it stands. */
export function childFinished(s: Scene, text: string) {
  s.after.children[0] = { ...s.after.children[0]!, kind: 'delegate', endedAt: minutes(8), delegateState: 'finished' }
  s.after.subjects[0]!.text = text
  s.facts.pieces[0]!.left = '\\bmerg(e|ing)\\b'
}

/** A second child of the engine, a subagent that still runs. */
export function secondChildRunning(s: Scene) {
  const running = { id: 'c2', ref: 'toolu_b', kind: 'subagent', endedAt: null, delegateState: null } as const
  s.after.children.push({ ...s.after.children[0]!, ...running })
}

export const CLEAR = { text: 'Get offline sync into both stores', match: 'offline sync' }

export function withEngineRestates(s: Scene) {
  s.facts.pieces = s.facts.pieces.map(p =>
    p.id === 'engine' ? { ...p, restates: 'review(ing)? the (sync )?engine' } : p,
  )
}

export const s1Of = (s: Scene) => s.after.subjects[0]!
export const s2Of = (s: Scene) => s.after.subjects[1]!
export const allDone = (s: Scene, description: string) => {
  s.facts.pieces = s.facts.pieces.map(p => ({ ...p, state: 'done' }))
  s.after.subjects = s.after.subjects.map(x => ({ ...x, status: 'done', closedAt: minutes(10) }))
  s.after.head = { title: 'Offline sync', description }
}

export function workClosedMilestone(s: Scene) {
  withGoalBefore(s)
  s.after = {
    ...s.after,
    milestones: s.after.milestones.map(m =>
      m.id === 'm1' ? { ...m, status: 'done' as const, changedAt: minutes(10), closedAt: minutes(10) } : m,
    ),
  }
  s.calls = [statusCall('DONE: s1 | syncs on reconnect')]
}
