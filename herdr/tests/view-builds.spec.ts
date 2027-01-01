import { expect, mock, spyOn, test } from 'bun:test'
import { CHOICE_KEPT_MS } from '../../core/domain/choices'
import { closeItem } from '../../core/domain/ledger-close'
import { demoSession } from '../../core/view/demo'
import type { UiEvent } from '../../core/view/ui-controller-types'
import { hostTasks, openPanel } from './gpui-stand-in'

const screen = await import('../src/screen')
const { undrawableReadView } = screen
const { AGENT, NOW } = await import('./fixtures')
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
      fold: { type: 'status-fold', id: 'finished-work', isOpen: true },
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

test('a scroll builds no view while an unread choice waits for its last day to end, and the choice leaves as the day ends', async () => {
  let clock = NOW + 60_000
  const now = spyOn(Date, 'now').mockImplementation(() => clock)
  try {
    const { panel, paint, run, publish } = await openPanel()
    const demo = demoSession(NOW, AGENT)
    const { overview } = demo.ledger
    if (!overview) throw new Error('the demo session has no Status')
    const choice = { at: NOW - 2_000, what: 'Photos stay out', why: '', lineSeenAt: NOW - 1_000 }
    await publish({ ...demo, ledger: { ...demo.ledger, overview: { ...overview, decided: [choice] } } })
    run([{ type: 'show-tab', tab: 'overview' }])
    paint()
    paint()
    const isCounted = () => panel.blocks.some(b => b.kind === 'fold' && b.text === '1 decided without you')
    expect(isCounted()).toBe(true)
    const scrolled = buildsIn(() => {
      for (let step = 0; step < 20; step += 1, clock += 100) {
        run([{ type: 'list-input' }])
        paint()
      }
    })
    expect(scrolled).toBe(0)

    clock = choice.lineSeenAt + CHOICE_KEPT_MS - 1_000
    paint()
    paint()
    expect(isCounted()).toBe(true)
    clock = choice.lineSeenAt + CHOICE_KEPT_MS + 60_000
    paint()
    paint()
    expect(isCounted()).toBe(false)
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

test('a page with an open draft shows files that land faster than its view builds, and the last one once they stop', async () => {
  let clock = NOW + 60_000
  const now = spyOn(Date, 'now').mockImplementation(() => clock)
  try {
    const { panel, paint, drawAsked, publish, run, cx } = await openPanel()
    paint()
    run([
      { type: 'open-field', id: 'd13' },
      { type: 'edit-draft', id: 'd13', text: 'Ship it' },
    ])
    paint()
    const demo = demoSession(NOW, AGENT)
    const without = (id: string) => ({
      ...demo,
      ledger: closeItem(demo.ledger, id, { how: 'claude', outcome: 'handled' }, NOW),
    })
    const land = async (closed: string) => {
      await publish(without(closed))
      panel.steps.contextOf(cx as never).notify()
    }
    const isShown = (id: string) => panel.blocks.some(b => b.id === id)
    expect([isShown('d11'), isShown('d12')]).toEqual([true, true])
    const tasks = hostTasks()
    tasks.roundsPerDraw = 1
    for (let call = 0; call < 12; call += 1, clock += 100) {
      await land('d12')
      drawAsked()
    }
    expect([isShown('d11'), isShown('d12')]).toEqual([true, false])
    const drawAll = () => {
      tasks.roundsPerDraw = Infinity
      for (let draw = 0; draw < 4; draw += 1, clock += 500) drawAsked()
    }
    drawAll()
    tasks.roundsPerDraw = 1
    await land('d12')
    drawAsked()
    await land('d11')
    drawAll()
    expect([isShown('d11'), isShown('d12')]).toEqual([false, true])
    tasks.roundsPerDraw = 0
    await land('d12')
    await land('d11')
    tasks.roundsPerDraw = 1
    for (let draw = 0; draw < 12; draw += 1, clock += 100) {
      drawAsked()
      expect(isShown('d11')).toBe(false)
    }
  } finally {
    now.mockRestore()
  }
})
