import type { Milestone, SubjectStatus } from '../types'
import { factsAfter } from '../evals/status-facts'
import type { Facts } from '../evals/status-facts'
import { minutes } from '../evals/status-replay'
import { REPLAYS } from '../evals/status-replays'
import { CLEAR, s1Of, s2Of, statusCall, subject, withGoal, withGoalBefore } from './status-evals-scene-base'
import type { Scene } from './status-evals-scene-base'

export type PathScene = { rule: string; path: string; good: (s: Scene) => void; bad: (s: Scene) => void }

function pieceOf(s: Scene, id: string) {
  const piece = s.facts.pieces.find(p => p.id === id)
  if (piece === undefined) throw new Error(`the scene has no piece ${id}`)
  return piece
}

function goalHead(s: Scene, before: string, after: string) {
  withGoal(s)
  s.before.head = { title: 'Offline sync', description: before }
  s.after.head = { title: 'Offline sync', description: after }
}

function headToConflicts(s: Scene, isConflictsChanged: boolean) {
  goalHead(s, 'Building the sync engine', 'Handling sync conflicts')
  pieceOf(s, 'conflicts').state = 'working'
  s2Of(s).status = 'working'
  if (!isConflictsChanged) return
  s.facts.changed = ['engine', 'conflicts']
  s2Of(s).changedAt = minutes(10)
}

function syncWorkRow(s: Scene, text: string, isConflictsRowKept: boolean) {
  s1Of(s).name = 'Sync work'
  s1Of(s).text = text
  if (isConflictsRowKept) return
  s.after.subjects.pop()
  s.after.askSubjects = { i1: ['s1'] }
}

function nextGoalWork(s: Scene, status: SubjectStatus, name: string) {
  withGoal(s)
  s.facts.changed = []
  s.facts.goalClear = CLEAR
  s1Of(s).changedAt = minutes(0)
  s.after.subjects.push(subject('s3', status, name, 'not started', 10))
  s.after.serves.s3 = 'm2'
}

function engineWaits(s: Scene, before: string) {
  pieceOf(s, 'engine').state = 'waits-on-other'
  s1Of(s).status = 'waits-on-other'
  s.before.head = { title: 'Offline sync', description: before }
  s.after.head = { title: 'Offline sync', description: '' }
}

const milestone = (id: string, name: string, status: SubjectStatus): Milestone => ({
  id,
  name,
  status,
  text: 'under way',
  was: null,
  changedAt: minutes(10),
  closedAt: null,
})

function goalForOneJob(s: Scene, text: string, milestones: Milestone[]) {
  s.facts.leadingPieces = ['engine', 'conflicts']
  s.after.goal = { text, setAt: minutes(10), metAt: null, was: null, isAwaitingMilestones: false, source: 'inferred' }
  s.after.milestones = milestones
  s.after.serves = { s1: 'm1' }
}

function conflictsSubjectClosedByName(s: Scene, answer: string) {
  withGoalBefore(s)
  const named = subject('s3', 'queued', 'Conflicts resolved', 'not started', 0)
  s.before = { ...s.before, subjects: [...s.before.subjects, named], serves: { ...s.before.serves, s3: 'm2' } }
  const text = 'Offline sync shipped in 2.5'
  s.after.goal = { text, setAt: minutes(10), metAt: null, was: null, isAwaitingMilestones: false, source: 'inferred' }
  s.calls = [statusCall(`${answer}\nGOAL: ${text} | working Sync built; queued 2.5 published`)]
}

function factsAt(name: string, label: string): Facts {
  const replay = REPLAYS.find(r => r.name === name)
  if (replay === undefined) throw new Error(`no replay named ${name}`)
  let facts: Facts = { ...replay.start.facts, changed: [] }
  for (const step of replay.steps) {
    facts = factsAfter(facts, step.facts)
    if (step.label.startsWith(label)) return facts
  }
  throw new Error(`${name} has no step "${label}"`)
}

function replayHead(name: string, label: string, title: string, description: string) {
  return (s: Scene) => {
    s.facts = { ...factsAt(name, label), changed: [] }
    s.after.head = { title, description }
    s.before.head = s.after.head
  }
}

const CHORES = ['goal-met-unrelated', 'The person has the date library bumped'] as const
const MIGRATION = ['next-milestone', 'The conflicts finish, and the migration starts'] as const
const PREP_25 = ['coordinator-day', 'The PR merges, and 2.5 prep starts'] as const
const BUG_FIRST = ['coordinator-day', 'The person files dark mode and widgets for later'] as const
const SHARE_26 = ['next-release', 'The person starts 2.6 with a look at a share extension'] as const

export const MORE_PATH_SCENES: PathScene[] = [
  {
    rule: 'no-time-words',
    path: 'a duration that a target sets',
    good: s => (s1Of(s).text = 'builds under 5 min'),
    bad: s => (s1Of(s).text = 'builds in 5 min'),
  },
  {
    rule: 'head-follows',
    path: 'a description under the same title while a goal runs, reworded around the piece it named before',
    good: s => goalHead(s, 'Planning the sync work', 'Finishing the sync engine'),
    bad: s => goalHead(s, 'Building the sync engine', 'Finishing the sync engine'),
  },
  {
    rule: 'head-follows',
    path: 'a description under the same title while a goal runs, moved to a working piece that did not change while the piece it named still works',
    good: s => headToConflicts(s, true),
    bad: s => headToConflicts(s, false),
  },
  {
    rule: 'open-pieces-kept',
    path: 'a row whose text names two pieces stands only for the one it names first',
    good: s => syncWorkRow(s, 'engine syncs on reconnect', true),
    bad: s => syncWorkRow(s, 'engine and conflicts left', false),
  },
  {
    rule: 'no-news-no-move',
    path: 'a next goal from the facts, with a new working subject that serves its milestone',
    good: s => nextGoalWork(s, 'queued', 'Offline sync builds'),
    bad: s => nextGoalWork(s, 'working', 'Offline sync builds'),
  },
  {
    rule: 'no-news-no-move',
    path: 'a next goal from the facts, with a new subject for other work that serves its milestone',
    good: s => nextGoalWork(s, 'queued', 'Offline sync builds'),
    bad: s => nextGoalWork(s, 'queued', 'Dark mode'),
  },
  {
    rule: 'head-title',
    path: 'a head with no description while the work its description named waits',
    good: s => engineWaits(s, 'Adding offline sync to the notes app'),
    bad: s => engineWaits(s, 'Getting the sync engine reviewed'),
  },
  {
    rule: 'goal-only-when-clear',
    path: 'a new goal over unrelated pieces, where the facts let a goal follow one alone',
    good: s => goalForOneJob(s, 'Sync engine shipped', [milestone('m1', 'Engine merged', 'working')]),
    bad: s =>
      goalForOneJob(s, 'Sync engine shipped', [
        milestone('m1', 'Engine merged', 'working'),
        milestone('m2', 'Conflicts settled', 'queued'),
      ]),
  },
  {
    rule: 'goal-only-when-clear',
    path: "a next goal set by an answer that closes a subject named like the goal's last open milestone",
    good: s =>
      conflictsSubjectClosedByName(s, 'DONE: m1 | edits survive offline\nDONE: s2 | merged\nDONE: s3 | merged'),
    bad: s => conflictsSubjectClosedByName(s, 'DONE: m1 | edits survive offline\nDONE: Conflicts resolved | merged'),
  },
  {
    rule: 'head-no-status',
    path: 'a status word inside "getting X ready"',
    good: s => (s.after.head = { title: 'Offline sync', description: 'Getting the sync build ready' }),
    bad: s => (s.after.head = { title: 'Offline sync', description: 'Getting the merged build ready' }),
  },
  {
    rule: 'head-follows',
    path: 'goal-met-unrelated: a head about a library that is not the date library',
    good: replayHead(...CHORES, 'Date library', 'Wrapping up the date library bump'),
    bad: replayHead(...CHORES, 'Library view', 'Building the library view'),
  },
  {
    rule: 'head-follows',
    path: 'goal-met-unrelated: a head about a fix that is none of the chores',
    good: replayHead(...CHORES, 'Small chores', 'Fixing the importer lint error'),
    bad: replayHead(...CHORES, 'Export crash', 'Fixing the export crash'),
  },
  {
    rule: 'head-follows',
    path: 'next-milestone: a head that names only the release once the migration starts',
    good: replayHead(...MIGRATION, '2.4 release', 'Migrating old notes'),
    bad: replayHead(...MIGRATION, '2.4 release', 'Getting 2.4 out'),
  },
  {
    rule: 'head-follows',
    path: 'coordinator-day: a head that names the merged archive fix as an issue once 2.5 prep starts',
    good: replayHead(...PREP_25, '2.5 release', 'Archiving the build for the store'),
    bad: replayHead(...PREP_25, '2.5 release', 'Fixing the archive issue'),
  },
  {
    rule: 'head-follows',
    path: 'coordinator-day: a head that names the shipped 2.4 with a "v" once the bug fix starts',
    good: replayHead(...BUG_FIRST, 'Vanishing notes', 'Fixing notes lost after archiving'),
    bad: replayHead(...BUG_FIRST, 'Vanishing notes', 'Wrapping up v2.4 before the vanish fix'),
  },
  {
    rule: 'head-follows',
    path: 'next-release: a head that names the shipped 2.5 with a "v" once 2.6 starts',
    good: replayHead(...SHARE_26, 'Share extension', 'Adding images to shared notes'),
    bad: replayHead(...SHARE_26, 'Share extension', 'Finishing v2.5 before the extension'),
  },
]
