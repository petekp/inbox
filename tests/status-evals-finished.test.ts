import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { StatusRow } from '../core/view/status-page'
import { gradeStep } from '../evals/status-grade'
import { minutes } from '../evals/status-replay'
import { baseScene, contextOf, subject } from './status-evals-scene-base'
import type { Scene } from './status-evals-scene-base'
import { SCENES } from './status-evals-scenes'

function failuresOf(rule: string, change?: (s: Scene) => void): string[] {
  const scene = baseScene()
  change?.(scene)
  const result = gradeStep(contextOf(scene)).find(r => r.rule === rule)
  if (!result) throw new Error(`no rule ${rule}`)
  return result.failures
}

function metGoal(s: Scene) {
  SCENES['held-milestone']!.good!(s)
  s.after.subjects = [
    subject('s1', 'done', 'Sync engine', 'syncs on reconnect', 10),
    subject('s2', 'done', 'Sync conflicts', 'merged by hand', 10),
  ]
  s.after.milestones = s.after.milestones.map(m => ({
    ...m,
    status: 'done' as const,
    changedAt: minutes(10),
    closedAt: minutes(10),
  }))
  s.after.goal = { ...s.after.goal!, metAt: minutes(10) }
  s.after.children = s.after.children.map(c => ({ ...c, endedAt: minutes(9) }))
  s.after.askSubjects = {}
  s.items = []
}

test('finished-named passes a met goal whose unseen pieces show, and fails a piece left off the page', () => {
  const scene = baseScene()
  metGoal(scene)

  expect(scene.after.lastLookAt).toBeNull()
  expect(contextOf(scene).result.page.goal?.milestonesLine).toBeNull()
  expect(failuresOf('finished-named', metGoal)).toEqual([])
  expect(
    failuresOf('finished-named', s => {
      metGoal(s)
      s.page = p => {
        for (const fold of p.rows)
          if (fold.kind === 'work-fold') fold.rows = fold.rows.filter(r => !(r.kind === 'subject' && r.id === 's1'))
      }
    }),
  ).not.toEqual([])
})

function fourFinishedAndADelegate(s: Scene) {
  s.after.subjects = ['Login timeout', 'Crash on launch', 'Backup restore', 'Search speed'].map((name, n) =>
    subject(`s${n + 1}`, 'done', name, 'fixed', 10 - n),
  )
  s.after.children = s.after.children.slice(0, 1).map(c => ({
    ...c,
    kind: 'delegate' as const,
    subjectId: null,
    endedAt: minutes(1),
    delegateState: 'finished' as const,
  }))
  s.after.askSubjects = {}
  s.items = []
}

test('finished-named counts finished delegates with finished tasks, and fails when one stands in for the other or a look would mark an unnamed piece seen', () => {
  const changeFold = (change: (fold: StatusRow & { kind: 'fold' }) => void) => (s: Scene) => {
    fourFinishedAndADelegate(s)
    s.page = p => {
      for (const r of p.rows) if (r.kind === 'fold') change(r)
    }
  }

  expect(failuresOf('finished-named', fourFinishedAndADelegate)).toEqual([])
  expect(
    failuresOf(
      'finished-named',
      changeFold(f => (f.text = f.text.replace(/, \+1 more$/, ''))),
    ),
  ).not.toEqual([])
  expect(
    failuresOf('finished-named', s => {
      fourFinishedAndADelegate(s)
      s.page = p => (p.rows = p.rows.filter(r => !(r.kind === 'subject' && r.id === 's1')))
    }),
  ).not.toEqual([])
  expect(
    failuresOf(
      'finished-named',
      changeFold(f => f.workIds.push('c1')),
    ),
  ).not.toEqual([])
})
