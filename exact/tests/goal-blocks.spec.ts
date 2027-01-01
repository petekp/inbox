import { expect, test } from 'bun:test'
import { emptySnapshot } from '../bridge/view'
import { line } from '../bridge/steps-view'
import { drawGoals } from '../client-goal-blocks'
import type { Result } from '../app.contract'

type Inbox = Result<'loadInbox'>

const STEPS = ['Layout saved', 'Layout restored']
const EMPTY = { ...emptySnapshot(), rowVersion: '', connectionState: 'active', key: 'k', readOnly: false }
const page = (values: Partial<Inbox>): Inbox => Object.assign({ ...EMPTY }, values)
const goal = (title: string, steps = STEPS, first = 1) =>
  page({
    statusHasGoal: true,
    statusTitle: title,
    statusRows: [
      ...steps.map((name, n) => line(`m${first + n}`, name, { kind: 'step' })),
      line('part', 'Also needs you', { kind: 'part' }),
      line('i1', 'Layout saved', { kind: 'step' }),
    ],
  })
const suggested = (text: string, steps = STEPS) =>
  page({
    statusSuggested: {
      ...emptySnapshot().statusSuggested,
      text,
      steps: steps.map((name, n) => line(`suggested step ${n}`, name, { kind: 'step' })),
    },
  })

function drawnIds(...pages: Inbox[]) {
  let drawn: ReturnType<typeof drawGoals> | undefined
  return pages.map(next => {
    drawn = drawGoals(drawn, next)
    const { statusGoalId, statusSuggested, statusRows, statusHasGoal } = drawn.page
    const steps = statusHasGoal ? statusRows.filter(r => r.kind === 'step' && r.id !== 'i1') : statusSuggested.steps
    return { block: statusHasGoal ? statusGoalId : statusSuggested.id, steps: steps.map(s => s.id) }
  })
}

test('a started suggestion keeps its block and its steps, and so does its Undo', () => {
  const [before, started, reread, undone, restarted] = drawnIds(
    suggested('Ship it'),
    goal('Ship it'),
    goal('Ship it'),
    suggested('Ship it'),
    goal('Ship it', STEPS, 3),
  )
  expect(started).toEqual(before)
  expect(reread).toEqual(before)
  expect(undone).toEqual(before)
  expect(restarted).toEqual(before)
})

test('a goal edited from a suggestion keeps its block and its steps under the new words', () => {
  const [before, set] = drawnIds(suggested('Ship it'), goal('Ship it today'))
  expect(set).toEqual(before)
})

test('the name fades only when its words change, and not when another suggestion is picked', () => {
  let drawn: ReturnType<typeof drawGoals> | undefined
  const names = [suggested('Ship it'), suggested('Fix the bar'), goal('Fix the bar'), goal('Fix the bar today')].map(
    next => {
      drawn = drawGoals(drawn, next)
      return drawn.page.statusHasGoal ? drawn.page.statusNameId : drawn.page.statusSuggested.nameId
    },
  )
  expect(new Set(names.slice(0, 3)).size).toBe(1)
  expect(new Set(names).size).toBe(2)
})

test('a goal unlike the suggestion gets a block and steps of its own', () => {
  const [before, set] = drawnIds(suggested('Ship it'), goal('Fix the bar', ['Bar measured', 'Bar drawn']))
  expect([before?.block, set?.block]).toEqual(['suggested', 'goal'])
  expect(before?.steps.filter(id => set?.steps.includes(id))).toEqual([])
})

test('a step that is reworded or added keeps the others in place', () => {
  const [, started, changed] = drawnIds(
    suggested('Ship it'),
    goal('Ship it'),
    goal('Ship it', ['Layout saved twice', 'Layout restored', 'Layout shown']),
  )
  expect(changed?.steps.slice(0, 2)).toEqual(started?.steps ?? [])
  expect(new Set(changed?.steps).size).toBe(3)
})

test('two steps with one name keep ids of their own', () => {
  const [, set] = drawnIds(suggested('Ship it', ['Check']), goal('Ship it', ['Check', 'Check']))
  expect(new Set(set?.steps).size).toBe(2)
})

test('a met goal keeps its name and its block while suggestions come and go beside it', () => {
  const met = goal('Ship it')
  const beside = { ...met, statusSuggested: suggested('Fix the bar').statusSuggested }
  let drawn: ReturnType<typeof drawGoals> | undefined
  const goals = [met, beside, met].map(next => {
    drawn = drawGoals(drawn, next)
    return [drawn.page.statusGoalId, drawn.page.statusNameId]
  })
  expect(goals[1]).toEqual(goals[0] ?? [])
  expect(goals[2]).toEqual(goals[0] ?? [])
})

test('a met goal keeps its block until another goal, or none, takes its place', () => {
  const met = { ...goal('Ship it'), statusMark: '✓' }
  const none = page({ statusTitle: 'No goal yet.' })
  let drawn: ReturnType<typeof drawGoals> | undefined
  const blocks = [goal('Ship it'), met, none, none, met].map(next => {
    drawn = drawGoals(drawn, next)
    return drawn.page.statusGoalId
  })
  expect(blocks[1]).toBe(blocks[0] ?? '')
  expect(blocks[3]).toBe(blocks[2] ?? '')
  expect(new Set(blocks).size).toBe(3)
})

test('a suggestion keeps its block when a met goal that shares a step with it leaves', () => {
  const lead = suggested('Fix the bar')
  const both = drawGoals(undefined, { ...goal('Ship it'), statusSuggested: lead.statusSuggested })
  const alone = drawGoals(both, lead)
  expect(alone.page.statusSuggested.id).toBe(both.page.statusSuggested.id)
  expect(alone.page.statusSuggested.nameId).toBe(both.page.statusSuggested.nameId)
})
