import { expect, mock, spyOn, test } from 'bun:test'
import type { UiEvent } from '../../core/view/ui-controller-types'
import { openPanel } from './gpui-stand-in'

const screen = await import('../src/screen')
const { undrawableReadView } = screen
const { NOW } = await import('./fixtures')
const { FRAME_MS } = await import('./frame-grid')

let isDrawing = false
const builds = { inDraws: 0, outside: 0 }

mock.module('../src/screen', () => ({
  ...screen,
  undrawableReadView: (...args: Parameters<typeof undrawableReadView>) => {
    if (isDrawing) builds.inDraws += 1
    else builds.outside += 1
    return undrawableReadView(...args)
  },
}))

const RUN_MS = 30_000

test('draws while only the clock moves never build the session view, past the times the clock changes it', async () => {
  let clock = NOW
  const now = spyOn(Date, 'now').mockImplementation(() => clock)
  try {
    const { paint, drawOnce } = await openPanel()
    const draw = () => {
      paint()
      isDrawing = true
      try {
        drawOnce()
      } finally {
        isDrawing = false
      }
    }
    draw()
    Object.assign(builds, { inDraws: 0, outside: 0 })
    for (; clock < NOW + RUN_MS; clock += FRAME_MS) draw()

    expect({ inDraws: builds.inDraws, isBuiltInSteps: builds.outside > 0 }).toEqual({
      inDraws: 0,
      isBuiltInSteps: true,
    })
  } finally {
    now.mockRestore()
  }
})

const buildsIn = (run: () => void) => {
  const before = builds.inDraws + builds.outside
  run()
  return builds.inDraws + builds.outside - before
}

test('a tab, a selection, a fold or a scroll builds no view, from the first one on', async () => {
  const now = spyOn(Date, 'now').mockImplementation(() => NOW + 60_000)
  try {
    const { paint, run } = await openPanel()
    paint()
    const moves: Record<string, UiEvent> = {
      tab: { type: 'show-tab', tab: 'findings' },
      tabBack: { type: 'show-tab', tab: 'needsYou' },
      select: { type: 'select', tab: 'needsYou', id: 'd12', by: 'key' },
      fold: { type: 'fold', fold: 'question', isOpen: true },
      foldAll: { type: 'fold-all', isOpening: null },
      scroll: { type: 'list-input' },
      help: { type: 'show-help', isShown: true },
    }
    const counted = Object.entries(moves).map(([name, event]) => [name, buildsIn(() => (run([event]), paint()))])

    expect(counted).toEqual(Object.keys(moves).map(name => [name, 0]))
  } finally {
    now.mockRestore()
  }
})

test('a check of an unchanged file builds and draws nothing in the look', async () => {
  const { panel, paint, settle, cx } = await openPanel()
  paint()
  await settle()
  const [notified, built] = [cx.notifies, builds.inDraws + builds.outside]
  panel.page.load(cx as never, true)
  await settle()

  expect([cx.notifies, builds.inDraws + builds.outside]).toEqual([notified, built])
})
