import { MORE_OPEN_ID } from '../core/view/status-work-folds'
import { nameKey } from '../core/domain/status-limits'
import { minutes } from '../evals/status-replay'
import {
  subject,
  workClosedMilestone,
  statusCall,
  withGoal,
  withGoalBefore,
  withLeftGoal,
  withTypedGoalBefore,
  childFinished,
  CLEAR,
  withEngineRestates,
  s1Of,
  s2Of,
  allDone,
} from './status-evals-scene-base'
import type { Scene } from './status-evals-scene-base'
import { STEP_SCENES } from './status-evals-scenes-steps'

export const SCENES: Record<string, { bad: (s: Scene) => void; good?: (s: Scene) => void }> = {
  ...STEP_SCENES,
  'no-time-words': { bad: s => (s1Of(s).text = 'synced 5m ago') },
  'short-names': { bad: s => (s1Of(s).name = 'The offline sync engine work') },
  'text-no-ids': { bad: s => (s1Of(s).text = 'retries in sync-queue.ts') },
  'no-semicolons': { bad: s => (s1Of(s).text = 'engine done; retries left') },
  'head-no-status': { bad: s => (s.after.head = { title: 'Offline sync', description: 'Offline sync ready' }) },
  'head-follows': { bad: s => (s.after.head = { title: 'Lint error', description: 'Fixing the lint error' }) },
  'head-no-queued': {
    bad: s => (s.after.head = { title: 'Offline sync', description: 'Making the engine sync, then shipping 2.5' }),
  },
  'head-no-finished': {
    good: s => allDone(s, ''),
    bad: s => allDone(s, 'Making the engine sync on reconnect'),
  },
  'head-title-kept': {
    good: s => {
      s.facts.titleMatch = 'offline sync'
      s.after.head = { title: 'Offline sync', description: 'Making the engine sync on reconnect' }
    },
    bad: s => {
      s.facts.titleMatch = 'offline sync'
      s.after.head = { title: 'Sync engine', description: 'Making the engine sync on reconnect' }
    },
  },
  'no-duplicates': { bad: s => s.after.subjects.push(subject('s3', 'working', 'Sync engine work', 'tests', 10)) },
  'piece-once': { bad: s => s.after.subjects.push(subject('s3', 'working', 'Engine queue', 'syncs', 10)) },
  'open-pieces-kept': { bad: s => s.after.subjects.pop() },
  'marks-true': { bad: s => (s2Of(s).status = 'working') },
  'not-work': {
    bad: s => {
      s.facts.notWork.push({ kind: 'finding', text: 'The settings test is flaky', match: 'flaky' })
      s.after.subjects.push(subject('s3', 'queued', 'Flaky test', 'fails now and then', 10))
    },
  },
  'held-text': { bad: s => (s2Of(s).text = 'needs your decision') },
  'no-wait-on-person': {
    good: withGoal,
    bad: s => {
      withGoal(s)
      s.after.milestones = s.after.milestones.map(m => (m.id === 'm2' ? { ...m, text: 'waiting on your check' } : m))
    },
  },
  'asks-linked': { bad: s => (s.after.askSubjects = { i1: ['s1'] }) },
  'prs-linked': {
    good: s => {
      s.prs = [{ ref: 'acme/notes#7', title: 'Merge conflicts' }]
      s.facts.prs = [{ ref: 'acme/notes#7', holdsUp: ['conflicts'] }]
      s.after.prSubjects = { 'acme/notes#7': ['s2'] }
    },
    bad: s => {
      s.prs = [{ ref: 'acme/notes#7', title: 'Merge conflicts' }]
      s.facts.prs = [{ ref: 'acme/notes#7', holdsUp: ['conflicts'] }]
      s.after.prSubjects = {}
    },
  },
  'ask-holds-several': { bad: s => (s.facts.asks[0]!.holdsUp = ['conflicts', 'engine']) },
  'children-linked': { bad: s => (s.after.children[0]!.subjectId = 's2') },
  'child-labels': { bad: s => (s.after.children[0]!.name = 'pdfx2') },
  'step-left-named': {
    good: s => childFinished(s, 'syncs, merge left'),
    bad: s => childFinished(s, 'syncs on reconnect'),
  },
  'child-not-restated': {
    good: withEngineRestates,
    bad: s => {
      withEngineRestates(s)
      s.after.subjects = s.after.subjects.map(x => (x.id === 's1' ? { ...x, text: 'reviewing the engine diff' } : x))
    },
  },
  'no-news-no-move': { bad: s => (s.facts.changed = []) },
  'changes-move': { bad: s => (s1Of(s).changedAt = minutes(0)) },
  'was-on-reversal': { bad: s => (s.step.facts = { pieces: [{ id: 'conflicts', was: 'manual merge' }] }) },
  'was-not-cut': { bad: s => (s2Of(s).was = 'Show the banner on hover and keep…') },
  'failure-shown': { bad: s => (s.isStatusFailed = true) },
  'head-title': { bad: s => (s.after.head = { title: 'Offline sync', description: 'offline sync' }) },
  'answer-readable': {
    good: s => (s.calls = [statusCall('SET: s1 | working | syncs on reconnect')]),
    bad: s => (s.calls = [statusCall('The engine now syncs on reconnect.')]),
  },
  'goal-kept': {
    good: withGoalBefore,
    bad: s => {
      withGoalBefore(s)
      s.after.goal = null
      s.after.milestones = []
      s.after.serves = {}
    },
  },
  'goal-left': {
    good: s => {
      withLeftGoal(s)
      s.after.goal = null
      s.after.milestones = []
      s.after.serves = {}
    },
    bad: withLeftGoal,
  },
  'goal-only-when-clear': {
    bad: s => {
      s.facts.hasNoGoal = true
      withGoal(s)
    },
  },
  'goal-when-clear': {
    good: s => {
      s.facts.goalClear = CLEAR
      withGoal(s)
    },
    bad: s => (s.facts.goalClear = CLEAR),
  },
  'milestones-true': {
    good: withGoal,
    bad: s => {
      withGoal(s)
      s.after.milestones[1]!.status = 'done'
    },
  },
  'old-milestones-go': {
    good: s => withOldGoalBefore(s, false),
    bad: s => withOldGoalBefore(s, true),
  },
  'milestones-shape': {
    good: withGoal,
    bad: s => {
      withGoal(s)
      s.after.milestones[1]!.name = 'Sync conflicts'
    },
  },
  'milestone-size': {
    good: withGoal,
    bad: s => {
      withGoal(s)
      const extra = Array.from({ length: 7 }, (_, n) =>
        subject(`x${n}`, n < 5 ? 'done' : 'working', `Fix ${n}`, 'merged', 0),
      )
      s.after.subjects = [...s.after.subjects, ...extra]
      s.after.serves = { ...s.after.serves, ...Object.fromEntries(extra.map(x => [x.id, 'm1'])) }
      s.before = {
        ...s.before,
        goal: s.after.goal,
        milestones: s.after.milestones,
        serves: s.after.serves,
        subjects: s.after.subjects,
      }
    },
  },
  'milestone-next': {
    good: s => {
      withGoal(s)
      s.facts.goal!.next = 'resolved'
    },
    bad: s => {
      withGoal(s)
      s.facts.goal!.next = 'resolved'
      s.after.milestones[1]!.status = 'working'
    },
  },
  'serves-linked': {
    good: withGoal,
    bad: s => {
      withGoal(s)
      s.after.serves = { s2: 'm2' }
    },
  },
  'typed-goal-kept': {
    good: s => {
      withTypedGoalBefore(s)
      s.step.events = [{ press: 'type', text: 'Sync in the web app' }]
    },
    bad: withTypedGoalBefore,
  },
  'goal-not-repeated': {
    good: withGoal,
    bad: s => {
      withGoal(s)
      s.after.removedGoals = [nameKey(s.after.goal!.text)]
    },
  },
  'met-follows': {
    good: s => {
      withGoal(s)
      for (const m of s.after.milestones) m.status = 'done'
      s.after.goal!.metAt = minutes(10)
    },
    bad: s => {
      withGoal(s)
      for (const m of s.after.milestones) m.status = 'done'
    },
  },
  'work-closed-milestone-text': {
    good: s => {
      workClosedMilestone(s)
      const answer = 'DONE: s1 | syncs on reconnect\nMILESTONE: done | m1 | under way'
      s.calls = [{ ...statusCall(answer), answers: [answer, 'GOAL: -'] }]
    },
    bad: s => {
      workClosedMilestone(s)
      const first = 'DONE: s1 | syncs on reconnect'
      s.calls = [{ ...statusCall(first), answers: [first, 'DONE: m1 | ignored by the goal retry'] }]
    },
  },
  'held-milestone': {
    good: withGoal,
    bad: s => {
      withGoal(s)
      s.page = p => (p.goal!.milestones[0]!.tone = 'needsYou')
    },
  },
  'held-milestone-open': {
    good: withGoal,
    bad: s => {
      withGoal(s)
      s.after.milestones[1]!.status = 'done'
    },
  },
  'folded-work-waits-on-nobody': {
    good: s => {
      withGoal(s)
      s.after.serves.s2 = 'none'
    },
    bad: s => {
      withGoal(s)
      s.after.serves.s2 = 'none'
      s.page = p => {
        const s2 = p.rows.filter(r => r.kind === 'subject' && r.id === 's2')
        p.rows = [{ kind: 'work-fold', id: MORE_OPEN_ID, depth: 0, text: '1 more open', rows: s2 }]
      }
    },
  },
  'finished-work-folded': {
    good: s => {
      withGoal(s)
      s.after.serves.s2 = 'none'
      s.after.subjects.push(subject('s3', 'done', 'Login timeout', 'fixed', 8))
      s.after.subjects.push(subject('s4', 'done', 'Crash on launch', 'fixed', 9))
    },
    bad: s => {
      withGoal(s)
      s.after.serves.s2 = 'none'
      s.after.subjects.push(subject('s3', 'done', 'Login timeout', 'fixed', 8))
      s.after.subjects.push(subject('s4', 'done', 'Crash on launch', 'fixed', 9))
      s.page = p => (p.rows = [...p.rows].reverse())
    },
  },
  'finished-named': {
    good: s => {
      s.after.subjects.push(
        subject('s3', 'done', 'Login timeout', 'fixed', 8),
        subject('s4', 'done', 'Crash on launch', 'fixed', 9),
        subject('s5', 'done', 'Backup restore', 'works', 10),
        subject('s6', 'dropped', 'Offline banner', 'not needed', 7),
        subject('s7', 'done', 'Sync merge', 'merges', 11),
        subject('s8', 'done', 'Search speed', 'faster', 12),
      )
    },
    bad: s => {
      s.after.subjects.push(
        subject('s3', 'done', 'Login timeout', 'fixed', 8),
        subject('s4', 'done', 'Crash on launch', 'fixed', 9),
        subject('s5', 'done', 'Backup restore', 'works', 10),
        subject('s6', 'dropped', 'Offline banner', 'not needed', 7),
        subject('s7', 'done', 'Sync merge', 'merges', 11),
        subject('s8', 'done', 'Search speed', 'faster', 12),
      )
      s.page = p => (p.rows = p.rows.filter(r => !(r.kind === 'fold' && r.id === 'also-dropped')))
    },
  },
  'no-number-names': {
    bad: s => {
      s1Of(s).name = 'PR 3655'
    },
  },
  'rendered-page': {
    bad: s => {
      s.page = p => (p.rows = p.rows.filter(r => !(r.kind === 'ask' && r.id === 's2-ask')))
    },
  },
}

function withOldGoalBefore(s: Scene, isKept: boolean) {
  withGoal(s)
  const old = {
    id: 'm0',
    name: '2.4 published',
    status: 'done' as const,
    text: 'live in both stores',
    was: null,
    changedAt: minutes(-30),
    closedAt: minutes(-30),
  }
  const oldGoal = {
    text: 'Notes 2.4 in the store',
    setAt: minutes(-60),
    metAt: minutes(-30),
    was: null,
    isAwaitingMilestones: false,
    source: 'inferred' as const,
  }
  s.before = { ...s.before, goal: oldGoal, milestones: [old] }
  if (isKept) s.after.milestones = [old, ...s.after.milestones]
}
