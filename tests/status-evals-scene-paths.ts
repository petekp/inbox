import type { SubjectStatus } from '../types'
import type { Piece } from '../evals/status-facts'
import { minutes } from '../evals/status-replay'
import type { OpenPr } from '../evals/status-replay'
import {
  withGoal,
  childFinished,
  secondChildRunning,
  withEngineRestates,
  allDone,
  CLEAR,
  s1Of,
  s2Of,
  statusCall,
  subject,
  withGoalBefore,
} from './status-evals-scene-base'
import type { Scene } from './status-evals-scene-base'
import { MORE_PATH_SCENES } from './status-evals-scene-paths-more'
import type { PathScene } from './status-evals-scene-paths-more'

function prOnEngine(s: Scene, pr: OpenPr) {
  s.prs = [pr]
  s.facts.prs = [{ ref: pr.ref, holdsUp: [] }]
  s.after.prSubjects = { [pr.ref]: ['s1'] }
}

function milestoneOnly(s: Scene) {
  withGoal(s)
  s.after.subjects.pop()
  delete s.after.serves.s2
  s.after.askSubjects = { i1: ['m2'] }
}

function pieceOf(s: Scene, id: string) {
  const piece = s.facts.pieces.find(p => p.id === id)
  if (piece === undefined) throw new Error(`the scene has no piece ${id}`)
  return piece
}

function partOfEngine(s: Scene) {
  pieceOf(s, 'conflicts').partOf = 'engine'
  s.after.subjects.pop()
}

function namedInEngine(s: Scene, text: string) {
  partOfEngine(s)
  pieceOf(s, 'conflicts').mustBeNamed = true
  s1Of(s).text = text
}

function engineOpenOnlyForConflicts(s: Scene, engine: SubjectStatus) {
  pieceOf(s, 'engine').openOnlyFor = 'conflicts'
  s.after.subjects = s.after.subjects.map(x =>
    x.id === 's1' ? subject('s1', engine, 'Sync engine', 'conflict handling left', 10) : x,
  )
}

function oneMilestoneForBoth(s: Scene, survive: 'working' | 'done', status: SubjectStatus) {
  withGoal(s)
  s.after.milestones = [{ ...s.after.milestones[0]!, name: 'Offline sync built', status }]
  s.after.serves = { s1: 'm1', s2: 'm1' }
  s.facts.goal!.milestones[0]!.state = survive
}

function inSteps(s: Scene, first: SubjectStatus, isOtherKept = true) {
  withGoal(s)
  const [m1, m2] = s.after.milestones
  const steps = [
    { ...m1!, name: 'Survive fix built', status: first },
    { ...m1!, id: 'm3', status: 'queued' as const },
  ]
  s.after.milestones = isOtherKept ? [...steps, m2!] : steps
}

function renamedMilestone(s: Scene, status: SubjectStatus) {
  withGoal(s)
  s.after.milestones[0] = { ...s.after.milestones[0]!, name: 'Offline editing works', status }
}

function milestoneChanged(s: Scene, at: number) {
  milestoneOnly(s)
  s.facts.changed = ['conflicts']
  s.after.milestones[1]!.changedAt = minutes(at)
}

function closedWithMilestone(s: Scene, at: number) {
  milestoneOnly(s)
  pieceOf(s, 'conflicts').state = 'done'
  s.facts.changed = ['conflicts']
  const [first, conflicts] = s.after.milestones
  if (first === undefined || conflicts === undefined) throw new Error('the scene has no conflicts milestone')
  s.after.milestones = [first, { ...conflicts, status: 'done', changedAt: minutes(at), closedAt: minutes(at) }]
}

function filedForLater(s: Scene, wasOpen: boolean) {
  const dark: Piece = { id: 'dark', names: ['Dark mode'], match: 'dark', state: 'filed', stands: 'filed for later' }
  s.beforePieces = [
    ...s.facts.pieces,
    ...(wasOpen ? [{ ...dark, state: 'queued' as const, stands: 'not started' }] : []),
  ]
  s.facts.pieces.push(dark)
  s.facts.changed = ['dark']
}

function setAside(s: Scene, stands: string) {
  s.beforePieces = s.facts.pieces.map(p => ({ ...p }))
  const conflicts = pieceOf(s, 'conflicts')
  conflicts.state = 'set-aside'
  conflicts.stands = stands
  s.facts.changed = ['conflicts']
}

function nextGoalWithWork(s: Scene, isLinked: boolean) {
  withGoal(s)
  s.facts.changed = []
  s.facts.goalClear = CLEAR
  s1Of(s).changedAt = minutes(0)
  s.after.subjects.push(subject('s3', 'queued', 'Offline sync builds', 'not started', 10))
  if (isLinked) s.after.serves.s3 = 'm2'
}

function nextGoalAfterAnswer(s: Scene, closes: string) {
  withGoalBefore(s)
  const text = 'Offline sync shipped in 2.5'
  s.after.goal = { text, setAt: minutes(10), metAt: null, was: null, isAwaitingMilestones: false, source: 'inferred' }
  s.calls = [statusCall(`${closes}\nGOAL: ${text} | working Sync built; queued 2.5 published`)]
}

function conflictsUnder(s: Scene, name: string) {
  s2Of(s).name = name
  s2Of(s).text = 'conflict handling not started'
}

function childOfReview(s: Scene, partOf: string | undefined) {
  s.facts.pieces.push({
    id: 'review',
    names: ['Engine review'],
    match: 'review',
    state: 'working',
    stands: 'running',
    partOf,
  })
  s.facts.children = [{ ref: 'toolu_a', does: 'Review the sync engine diff', serves: 'review' }]
}

function linkedToMilestones(s: Scene, holdsUp: string[], ids: string[]) {
  withGoal(s)
  s.facts.asks[0]!.holdsUp = holdsUp
  s.after.askSubjects = ids.length > 0 ? { i1: ids } : {}
}

export const PATH_SCENES: PathScene[] = [
  {
    rule: 'no-wait-on-person',
    path: 'a subject that says it waits on the person',
    good: () => undefined,
    bad: s => {
      s.after.subjects = s.after.subjects.map(x => (x.id === 's1' ? { ...x, text: 'waits on your yes' } : x))
    },
  },
  {
    rule: 'no-wait-on-person',
    path: 'a subject that says it waits on the answer, with no "you"',
    good: s => (s.after.subjects[1]!.text = "waits on Dana's answer"),
    bad: s => (s.after.subjects[1]!.text = 'Waiting on merge decision'),
  },
  {
    rule: 'no-wait-on-person',
    path: "a milestone that says it waits on the person's answer",
    good: withGoal,
    bad: s => {
      withGoal(s)
      s.after.milestones = s.after.milestones.map(m =>
        m.id === 'm2' ? { ...m, text: "awaiting the person's answer" } : m,
      )
    },
  },
  {
    rule: 'child-not-restated',
    path: "a subject that restates its child's label after the child finished",
    good: s => {
      withEngineRestates(s)
      s.after.subjects = s.after.subjects.map(x => (x.id === 's1' ? { ...x, text: 'reviewing the engine diff' } : x))
      s.after.children = s.after.children.map(c => ({ ...c, endedAt: minutes(8) }))
    },
    bad: s => {
      withEngineRestates(s)
      s.after.subjects = s.after.subjects.map(x => (x.id === 's1' ? { ...x, text: 'reviewing the engine diff' } : x))
    },
  },
  {
    rule: 'head-title',
    path: 'a head with no description once no subject is working or waiting',
    good: s => allDone(s, ''),
    bad: s => (s.after.head = { title: 'Offline sync', description: '' }),
  },
  {
    rule: 'head-follows',
    path: 'a description cleared under the same title',
    good: s => (s.after.head = { title: 'Offline sync', description: '' }),
    bad: s => (s.after.head = { title: 'Offline sync', description: 'Fixing the lint error' }),
  },
  {
    rule: 'open-pieces-kept',
    path: 'a queued piece that is the only one serving its milestone',
    good: milestoneOnly,
    bad: s => {
      milestoneOnly(s)
      s.facts.pieces[0]!.servesAlso = 'resolved'
    },
  },
  {
    rule: 'open-pieces-kept',
    path: "a piece another piece's subject holds",
    good: partOfEngine,
    bad: s => {
      partOfEngine(s)
      pieceOf(s, 'engine').state = 'done'
      s.after.subjects = s.after.subjects.map(x => ({ ...x, status: 'done', closedAt: minutes(10) }))
    },
  },
  {
    rule: 'open-pieces-kept',
    path: 'a piece that the subject holding it must name',
    good: s => namedInEngine(s, 'edits queue offline, conflicts left'),
    bad: s => namedInEngine(s, 'edits queue offline'),
  },
  {
    rule: 'open-pieces-kept',
    path: 'a queued piece whose milestone is closed',
    good: milestoneOnly,
    bad: s => {
      milestoneOnly(s)
      s.after.milestones[1]!.status = 'done'
    },
  },
  {
    rule: 'prs-linked',
    path: 'a draft saved to work that goes on, which the page leaves out, and a ready PR, which it draws',
    good: s => prOnEngine(s, { ref: 'acme/notes#8', title: 'Sync engine', isDraft: true }),
    bad: s => prOnEngine(s, { ref: 'acme/notes#8', title: 'Sync engine' }),
  },
  {
    rule: 'asks-linked',
    path: 'a link to the milestone a held piece is the whole of',
    good: milestoneOnly,
    bad: s => {
      milestoneOnly(s)
      s.after.askSubjects = { i1: ['m1'] }
    },
  },
  {
    rule: 'asks-linked',
    path: 'a link to a milestone a held piece also serves',
    good: s => {
      linkedToMilestones(s, ['conflicts'], ['s2', 'm1'])
      s.facts.pieces[1]!.servesAlso = 'survive'
    },
    bad: s => linkedToMilestones(s, ['conflicts'], ['s2', 'm1']),
  },
  {
    rule: 'asks-linked',
    path: 'a link to the subject that holds a held piece with no subject of its own',
    good: s => {
      partOfEngine(s)
      s.after.askSubjects = { i1: ['s1'] }
    },
    bad: s => {
      pieceOf(s, 'conflicts').partOf = 'engine'
      s.after.askSubjects = { i1: ['s1'] }
    },
  },
  {
    rule: 'asks-linked',
    path: 'a link to another subject when a held piece has no subject of its own',
    good: s => {
      partOfEngine(s)
      s.after.askSubjects = { i1: ['s1'] }
    },
    bad: s => {
      partOfEngine(s)
      const [engine] = s.after.subjects
      if (engine === undefined) throw new Error('the scene has no engine subject')
      s.after.subjects.push({ ...engine, id: 's3', name: 'Settings page', text: 'not started' })
      s.after.askSubjects = { i1: ['s3'] }
    },
  },
  {
    rule: 'asks-linked',
    path: 'an ask that holds up nothing',
    good: s => linkedToMilestones(s, [], []),
    bad: s => linkedToMilestones(s, [], ['m1']),
  },
  {
    rule: 'milestones-true',
    path: 'a milestone named its own way, found by the subject it holds',
    good: s => renamedMilestone(s, 'working'),
    bad: s => renamedMilestone(s, 'queued'),
  },
  {
    rule: 'milestones-true',
    path: 'one milestone for a working and a queued milestone',
    good: s => oneMilestoneForBoth(s, 'working', 'working'),
    bad: s => oneMilestoneForBoth(s, 'working', 'queued'),
  },
  {
    rule: 'milestones-true',
    path: 'a working milestone planned in steps',
    good: s => inSteps(s, 'working'),
    bad: s => inSteps(s, 'queued'),
  },
  {
    rule: 'milestones-true',
    path: 'a working milestone in steps, the other outcome left out',
    good: s => inSteps(s, 'working'),
    bad: s => inSteps(s, 'working', false),
  },
  {
    rule: 'milestones-true',
    path: 'one milestone for a done and a queued milestone',
    good: s => oneMilestoneForBoth(s, 'done', 'queued'),
    bad: s => oneMilestoneForBoth(s, 'done', 'done'),
  },
  {
    rule: 'step-left-named',
    path: 'a subject with one child finished and one still running',
    good: s => {
      childFinished(s, 'syncs on reconnect')
      secondChildRunning(s)
    },
    bad: s => childFinished(s, 'syncs on reconnect'),
  },
  {
    rule: 'step-left-named',
    path: 'a subject an open ask holds up',
    good: s => {
      childFinished(s, 'syncs on reconnect')
      s.after.askSubjects = { i1: ['s1'] }
    },
    bad: s => childFinished(s, 'syncs on reconnect'),
  },
  {
    rule: 'head-follows',
    path: 'a title that names finished work while a goal is set',
    good: s => {
      withGoal(s)
      s.facts.pastMatch = 'lint'
    },
    bad: s => {
      withGoal(s)
      s.facts.pastMatch = 'lint'
      s.before.head = { title: 'Lint error', description: 'Adding offline sync to the notes app' }
      s.after.head = s.before.head
    },
  },
  {
    rule: 'head-follows',
    path: 'a new description under the same title that names the working piece while a goal runs',
    good: s => {
      withGoal(s)
      s.after.head = { title: 'Offline sync', description: 'Finishing the sync engine' }
    },
    bad: s => (s.after.head = { title: 'Offline sync', description: 'Finishing the sync engine' }),
  },
  {
    rule: 'head-follows',
    path: 'a new description under the same title while a goal runs that also names a piece not under way',
    good: s => {
      withGoal(s)
      s.after.head = { title: 'Offline sync', description: 'Finishing the sync engine' }
    },
    bad: s => {
      withGoal(s)
      s.after.head = { title: 'Offline sync', description: 'Finishing the sync engine and conflicts' }
    },
  },
  {
    rule: 'head-follows',
    path: 'a new description under the same title while a goal runs that names no piece of the work',
    good: s => {
      withGoal(s)
      s.after.head = { title: 'Offline sync', description: 'Finishing the sync engine' }
    },
    bad: s => {
      withGoal(s)
      s.after.head = { title: 'Offline sync', description: 'Polishing the notes app' }
    },
  },
  {
    rule: 'head-follows',
    path: 'a head that moves back to the focus at a step where the focus did not move',
    good: s => (s.before.head = { title: 'Lint error', description: 'Fixing the lint error' }),
    bad: s => (s.before.head = { title: 'Offline sync', description: 'Wiring the settings toggle' }),
  },
  {
    rule: 'changes-move',
    path: 'a changed piece drawn as its milestone',
    good: s => milestoneChanged(s, 10),
    bad: s => milestoneChanged(s, 0),
  },
  {
    rule: 'changes-move',
    path: 'a finished piece drawn as the milestone that closed with it',
    good: s => closedWithMilestone(s, 10),
    bad: s => closedWithMilestone(s, 0),
  },
  {
    rule: 'changes-move',
    path: 'a piece that enters filed, with no row',
    good: s => filedForLater(s, false),
    bad: s => filedForLater(s, true),
  },
  {
    rule: 'changes-move',
    path: "a new state the row's mark already shows",
    good: s => setAside(s, 'not started'),
    bad: s => setAside(s, 'after the engine ships'),
  },
  {
    rule: 'no-news-no-move',
    path: 'a next goal from the facts, with a new subject that serves its milestone',
    good: s => nextGoalWithWork(s, true),
    bad: s => nextGoalWithWork(s, false),
  },
  {
    rule: 'goal-only-when-clear',
    path: 'a next goal set by the answer that meets the goal before it',
    good: s => nextGoalAfterAnswer(s, 'DONE: m1 | edits survive offline\nDONE: m2 | conflicts resolved'),
    bad: s => nextGoalAfterAnswer(s, 'DONE: m1 | edits survive offline'),
  },
  {
    rule: 'open-pieces-kept',
    path: 'a piece kept in a row whose text names it, and whose name names no other piece',
    good: s => conflictsUnder(s, 'Offline merge'),
    bad: s => conflictsUnder(s, 'Engine follow-up'),
  },
  {
    rule: 'children-linked',
    path: 'a child under the subject of the piece that holds the piece it serves',
    good: s => childOfReview(s, 'engine'),
    bad: s => childOfReview(s, undefined),
  },
  {
    rule: 'piece-once',
    path: "a piece kept open only for another piece's work, beside that piece's own open row",
    good: s => engineOpenOnlyForConflicts(s, 'done'),
    bad: s => engineOpenOnlyForConflicts(s, 'working'),
  },
  ...MORE_PATH_SCENES,
]
