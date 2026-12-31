import { beforeEach, expect, mock, test } from 'bun:test'
import { allOf } from './gpui-stand-in'

const sessionView = await import('../../core/view/session-view')
const screen = await import('../src/screen')
const { coordinatorSteps } = sessionView
const { undrawableReadView } = screen

const builds = { steps: 0, views: 0 }

mock.module('../../core/view/session-view', () => ({
  ...sessionView,
  coordinatorSteps: (...args: Parameters<typeof coordinatorSteps>) => {
    builds.steps += 1
    return coordinatorSteps(...args)
  },
}))
mock.module('../src/screen', () => ({
  ...screen,
  undrawableReadView: (...args: Parameters<typeof undrawableReadView>) => {
    builds.views += 1
    return undrawableReadView(...args)
  },
}))

const { LEAD, later, openedOn, paintPage, reread, startedAfresh, toTab } = await import('./agents')
type Panel = Awaited<ReturnType<typeof openedOn>>

const MOVE_MS = 1_200
const FRAME_MS = 100

beforeEach(startedAfresh)

const counted = async (run: () => void | Promise<void>) => {
  const before = { ...builds }
  await run()
  return { steps: builds.steps - before.steps, views: builds.views - before.views }
}

const drawFor = (panel: Panel, ms: number) => {
  for (let past = 0; past < ms; past += FRAME_MS) {
    later(FRAME_MS)
    paintPage(panel)
  }
}

async function statusOfLead(): Promise<Panel> {
  const panel = await openedOn(LEAD)
  await reread(panel)
  toTab(panel, 'overview')
  drawFor(panel, MOVE_MS)
  return panel
}

const pressFold = (panel: Panel) => {
  const fold = allOf(paintPage(panel)).find(n => n.click !== null && n.id?.startsWith('fold press '))
  if (fold === undefined) throw new Error('no fold is drawn')
  panel.click(fold)
}

test("a fold on a coordinator's Status builds its view and step list at most once, over all its frames", async () => {
  const panel = await statusOfLead()
  const { steps, views } = await counted(() => {
    pressFold(panel)
    drawFor(panel, MOVE_MS)
  })

  expect(steps).toBeLessThanOrEqual(1)
  expect(views).toBeLessThanOrEqual(1)
})

test('a page that loads an unchanged file builds no view', async () => {
  const panel = await statusOfLead()

  expect(
    await counted(async () => {
      panel.panel.page.load(panel.cx as never)
      await panel.settle()
      paintPage(panel)
    }),
  ).toMatchObject({ views: 0 })
})
