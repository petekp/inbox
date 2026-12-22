import { expect, mock, spyOn, test } from 'bun:test'
import type { UiEvent } from '../../core/view/ui-controller-types'
import { openPanel } from './gpui-stand-in'

const screen = await import('../src/screen')
const { readView } = screen
const { NOW } = await import('./fixtures')
const { FRAME_MS } = await import('./frame-grid')

let isDrawing = false
const builds = { inDraws: 0, outside: 0 }

mock.module('../src/screen', () => ({
  ...screen,
  readView: (...args: Parameters<typeof readView>) => {
    if (isDrawing) builds.inDraws += 1
    else builds.outside += 1
    return readView(...args)
  },
}))

const RUN_MS = 30_000

test('draws while only the clock moves never build the session view, past the times the clock changes it', async () => {
  let clock = NOW
  const now = spyOn(Date, 'now').mockImplementation(() => clock)
  try {
    const { panel, paint, cx } = await openPanel()
    const draw = () => {
      isDrawing = true
      try {
        paint()
      } finally {
        isDrawing = false
      }
    }
    draw()
    builds.inDraws = 0
    for (; clock < NOW + RUN_MS; clock += FRAME_MS) draw()
    builds.outside = 0
    panel.page.viewCache.prepare(cx as never)

    expect({ inDraws: builds.inDraws, isExpired: builds.outside > 0 }).toEqual({ inDraws: 0, isExpired: true })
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
