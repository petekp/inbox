import { setSystemTime } from 'bun:test'

import type { Page, PageWork } from '../src/paint-page'
import { NOW } from './fixtures'
import { appModules } from './gpui-stand-in'
import { HostTasks } from './host-tasks'

const div = appModules['gpui-kit'].div as () => never
const { PaneSteps } = await import('../src/paint-steps')
const { PaneSight } = await import('../src/pane-sight')

const CUT_MS = 500

type Context = Parameters<InstanceType<typeof PaneSteps>['render']>[0]
type Entity = Parameters<Page['screen']>[0][number]
type View = { render(cx: unknown): unknown }

export function paneOn(clock: HostTasks) {
  const pane = {
    pages: [] as { at: number; isShort: boolean; isCut: boolean }[],
    rowDraws: [] as number[],
    cutsLeft: { page: 0, prepare: 0, row: 0, pane: 0, shown: 0 },
    liveViews: 0,
    viewsMade: 0,
    releasedOnScreen: 0,
    keyOfPage: (_page: number): string => 'row',
    leavesOut: false,
    hasRow: false,
    nextAt: null as number | null,
    facts: 'as they were',
    focused: 't1',
    partMs: [] as number[],
    calls: [] as string[],
    isAtRest: false,
    heldUntil: null as number | null,
    isChecking: false,
    isPlaced: true,
    sight: new PaneSight(),
    drawnPages: [] as { page: number; isAtRest: boolean; isSortedAfresh: boolean }[],
  }
  let isHidden = false
  let isDrawAsked = false
  let onScreen: unknown[] = []
  let inDraw: unknown[] = []
  const cut = (part: keyof typeof pane.cutsLeft, ms = CUT_MS) => {
    if (pane.cutsLeft[part] === 0) return
    pane.cutsLeft[part] -= 1
    clock.now += ms
    throw new Error('interrupted')
  }
  const workOut = function* (_cx: unknown, isShort: boolean): PageWork {
    const sight = pane.sight.pageBegins(NOW + clock.now, null)
    pane.pages.push({ at: clock.now, isShort, isCut: pane.cutsLeft.page > 0 })
    const drawn = { page: pane.pages.length, isAtRest: sight.isAtRest, isSortedAfresh: sight.isSortedAfresh }
    pane.calls.push('page')
    for (const ms of pane.partMs) {
      pane.calls.push(`part at ${clock.now}`)
      clock.now += ms
      setTime()
      yield
    }
    cut('page')
    const draw = () => {
      pane.rowDraws.push(clock.now)
      cut('row', 50)
      return div()
    }

    const again = function* (): PageWork {
      pane.calls.push('rows picked again')
      yield
      return page
    }
    const page: Page = {
      rows: pane.hasRow ? [{ key: pane.keyOfPage(pane.pages.length), draw }] : [],
      memory: {} as never,
      isShort: isShort && pane.leavesOut,
      pickedAgain: () => (pane.isAtRest ? again() : null),
      heldUntil: () => pane.heldUntil,
      picksAgainAt: () => null,
      screen: rows => (cut('pane', 50), (inDraw = rows), rows.forEach(drawRow), div()),
      leaving: { rows: [], els: () => [], memory: {} as never },
      rest: () => {},
      shown: () => {
        pane.calls.push('shown')
        cut('shown', 50)
        pane.drawnPages.push(drawn)
        sight.shown()
      },
      drawnAgain: () => {},
      drew: () => {
        const { nextAt } = pane
        pane.nextAt = null
        return nextAt
      },
    }

    return page
  }
  const steps = new PaneSteps({
    prepare: () => (cut('prepare'), false),
    workOut,
    facts: () => pane.facts,
    focused: () => pane.focused,
    isPlaced: () => pane.isPlaced,
    isChecking: () => pane.isChecking,
    sight: pane.sight,
    hide: () => void pane.calls.push('hidden'),
    cameBack: () => void pane.calls.push('came back'),
  })
  const drawRow = (row: Entity) => {
    try {
      ;(row as unknown as View).render(cx)
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'interrupted') throw error
    }
  }
  const setTime = () => setSystemTime(new Date(NOW + clock.now))
  const draw = () => {
    if (isHidden || !isDrawAsked) return
    isDrawAsked = false
    setTime()
    try {
      steps.render(cx)
      onScreen = inDraw
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'interrupted') throw error
    }
  }
  const cx = {
    notify: () => {
      if (!isDrawAsked) clock.after(null, 0, draw)
      isDrawAsked = true
    },
    timer: {
      after: (ms: number, fn: (own: unknown) => void) => clock.after(null, ms, () => (setTime(), fn(cx))),
      every: (ms: number, fn: (own: unknown) => void) => {
        const again = () => void clock.after(null, ms, () => (setTime(), fn(cx), again()))
        again()
      },
    },
    spawn: (body: (own: unknown) => unknown) => clock.spawn(cx, body),
    new: (Class: new () => View & { init(props: unknown, cx: unknown): void }, props: unknown) => {
      const view = new Class()
      view.init(props, cx)
      pane.liveViews += 1
      pane.viewsMade += 1
      const made = Object.assign(view, {
        release: () => {
          pane.liveViews -= 1
          if (onScreen.includes(made)) pane.releasedOnScreen += 1
        },
      })
      return made
    },
  } as unknown as Context

  return Object.assign(pane, {
    steps,
    open: async () => {
      setTime()
      steps.init(cx)
      await clock.advance(0)
      pane.pages.length = 0
      pane.rowDraws.length = 0
    },
    ask: () => (setTime(), steps.contextOf(cx).notify()),
    press: () => (setTime(), steps.inputContextOf(cx).notify()),
    scroll: () => (setTime(), steps.scrollContextOf(cx).notify()),
    keyAt: (ms: number, run: () => void) => clock.after(null, ms, () => (pane.calls.push('key'), run())),
    startHanded: () => (setTime(), steps.startHanded(steps.contextOf(cx))),
    redraw: () => cx.notify(),
    show: (isShown: boolean) => {
      isHidden = !isShown
      draw()
    },
  })
}

export async function opened(clock = new HostTasks(false)) {
  const pane = paneOn(clock)
  await pane.open()
  return { clock, pane }
}
