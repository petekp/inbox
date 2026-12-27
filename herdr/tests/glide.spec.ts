import './gpui-stand-in'
import { expect, setDefaultTimeout, test } from 'bun:test'
import type { Block } from '../src/blocks'
import { demoSession } from '../../core/view/demo'
import { sessionView } from '../../core/view/session-view'
import { SLIDE_PX } from '../../core/view/row-motion'
import { SETTLED_MS } from '../../core/view/timing'

const { framesOf, jumpsOf } = await import('./frames')
type Step = import('./frames').Step
const { LINE_HEIGHT } = await import('../src/paint-theme')
const { tabBlocks } = await import('../src/draw')
const { AGENT, ALL, NOW, asks, demoScreen, uiOn } = await import('./fixtures')

setDefaultTimeout(60_000)

function asksIn(order: string[], selected: string | null = null, collapsed: string[] = []): Block[] {
  const screen = demoScreen()
  const view = screen.view
  const questions = order.flatMap(id => view.needsYou.questions.filter(r => r.id === id))

  return tabBlocks(
    { ...screen, view: { ...view, collapsed, needsYou: { ...view.needsYou, questions } } },
    uiOn('needsYou', { selected }),
  )
}

test('when the empty note leaves and the first question enters and opens in the same draw, nothing moves off its springs', () => {
  expect(
    jumpsOf([
      [0, asks([])],
      [0, asks(['d11'])],
    ]),
  ).toEqual([])
  expect(
    jumpsOf([
      [0, asks(['d11'])],
      [0, asks([])],
    ]),
  ).toEqual([])
})

test('a move that starts while another glides starts where every block is drawn', () => {
  const added = { from: 'd12', id: 'new' }
  const withoutNote = asks([]).filter(b => b.id !== 'empty question')
  const staggered: [string, [number, Block[]][]][] = [
    [
      'the top row leaves, then the next',
      [
        [0, asks(ALL)],
        [0, asks(ALL.slice(1))],
        [96, asks(ALL.slice(2))],
      ],
    ],
    [
      'the top row leaves, then a row enters at the top',
      [
        [0, asks(ALL)],
        [0, asks(ALL.slice(1))],
        [96, asks(ALL.slice(1), null, added)],
      ],
    ],
    [
      'a row enters at the top, then the old top leaves',
      [
        [0, asks(ALL)],
        [0, asks(ALL, null, added)],
        [96, asks(ALL.slice(1), null, added)],
      ],
    ],
    [
      'a row enters, then leaves before it has opened',
      [
        [0, asks(['d13'])],
        [0, asks(['d13'], null, added)],
        [160, asks(['d13'])],
      ],
    ],
    [
      'the empty note leaves, then the first question enters',
      [
        [0, asks([])],
        [0, withoutNote],
        [96, asks(['d11'])],
      ],
    ],
  ]
  for (const [name, steps] of staggered) expect({ name, jumps: jumpsOf(steps) }).toEqual({ name, jumps: [] })
})

type Overview = NonNullable<ReturnType<typeof demoSession>['ledger']['overview']>
type Milestone = Overview['milestones'][number]

function statusOf(
  change: (o: Overview) => Overview = o => o,
  statusUnfolded = ['steps-done', 'also-running'],
): Block[] {
  const s = demoSession(NOW, AGENT)
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  if (!s.ledger.overview) throw new Error('the demo has no Status')
  const ledger = { ...s.ledger, overview: change(s.ledger.overview) }
  const view = sessionView({ ...s, ledger }, NOW, SETTLED_MS, holds)

  return tabBlocks({ ...demoScreen(), view }, uiOn('overview', { statusUnfolded }))
}

const withMilestones =
  (f: (m: Milestone) => Milestone) =>
  (o: Overview): Overview => ({ ...o, milestones: o.milestones.map(f) })

function glideOf(from: Block[], to: Block[]) {
  const { jumps, gaps, cuts } = framesOf([
    [0, from],
    [0, to],
  ])

  return { jumps, gaps, cuts }
}

test('on the Status page, a row arriving under a step, a step getting an agent and a step finishing glide on their springs, with every connector joined across each gliding space', () => {
  const arrives = (o: Overview): Overview => ({
    ...o,
    children: o.children.flatMap(c =>
      c.id === 'c3' ? [c, { ...c, id: 'c9', ref: 'demo-sensor', name: 'Sensor' }] : [c],
    ),
  })
  const toNow = withMilestones(m =>
    m.id === 'm2' ? { ...m, status: 'done', closedAt: NOW } : m.id === 'm3' ? { ...m, status: 'working' } : m,
  )
  const moves: [string, Block[], Block[]][] = [
    ['a row arrives', statusOf(), statusOf(arrives)],
    ['the row leaves', statusOf(arrives), statusOf()],
    ['a step finishes and the next one starts', statusOf(), statusOf(toNow)],
    ['the finished step opens again', statusOf(toNow), statusOf()],
  ]
  expect(statusOf(arrives).length).toBe(statusOf().length + 1)
  for (const [name, from, to] of moves)
    expect({ name, ...glideOf(from, to) }).toEqual({ name, jumps: [], gaps: [], cuts: [] })
})

test('the fold of other running work shutting and opening glides on its springs', () => {
  const open = statusOf()
  const shut = statusOf(undefined, ['steps-done'])
  expect(shut.length).toBeLessThan(open.length)
  expect({ shuts: glideOf(open, shut).jumps, opens: glideOf(shut, open).jumps }).toEqual({ shuts: [], opens: [] })
})

test('a dropped step moves into the open fold of finished ones without the rows between its old and new place jumping', () => {
  const dropped = withMilestones(m => (m.id === 'm3' ? { ...m, status: 'dropped', closedAt: NOW } : m))
  expect(glideOf(statusOf(), statusOf(dropped))).toEqual({ jumps: [], gaps: [], cuts: [] })
})

test('a question that moves to another place in Asks glides there, and the list comes to rest at the new order’s height', () => {
  const moves: [string, Block[], Block[]][] = [
    ['a row moves up', asksIn(ALL), asksIn(['d13', 'd11', 'd12', 'd15'])],
    ['a row moves down past an open row', asksIn(ALL, 'd13'), asksIn(['d15', 'd11', 'd12', 'd13'], 'd13')],
  ]
  for (const [name, from, to] of moves) {
    const { jumps, gaps, heights } = framesOf(
      [
        [0, from],
        [0, to],
      ],
      1200,
    )
    const rest = framesOf([[0, to]]).heights.at(-1)
    expect({ name, jumps, gaps, end: Math.round(heights.at(-1) ?? NaN) }).toEqual({
      name,
      jumps: [],
      gaps: [],
      end: Math.round(rest ?? NaN),
    })
  }
})

const REST_PX = 2
const STALL_SHARE = 0.02

function stepsOf(heights: number[]): { start: number; end: number; stalled: number } {
  const start = heights[0] ?? 0
  const end = heights.at(-1) ?? 0
  const first = heights.findIndex(h => Math.abs(h - start) >= 0.5)
  const stalled = heights.filter((h, i) => {
    const before = heights[i - 1]
    if (first < 0 || i < first || before === undefined || Math.abs(h - end) < REST_PX) return false

    return Math.abs(h - before) < STALL_SHARE * Math.abs(h - end)
  }).length

  return { start, end, stalled }
}

test('folding the finished steps takes the list’s height down on every frame to the folded height, and opening them takes it up the same way', () => {
  const open = statusOf()
  const folded = statusOf(undefined, ['also-running'])
  const moveOf = (from: Block[], to: Block[]) =>
    stepsOf(
      framesOf(
        [
          [0, from],
          [0, to],
        ],
        1200,
      ).heights.slice(-76),
    )
  const fold = moveOf(open, folded)
  expect(fold.end).toBeLessThan(fold.start)
  expect(fold.stalled).toBe(0)
  const opens = moveOf(folded, open)
  expect(opens.end).toBeGreaterThan(opens.start)
  expect(opens.stalled).toBe(0)
})

const { allOf, openPanel, setZoom } = await import('./gpui-stand-in')
const { layout } = await import('./layout')

test.each([1, 0.9])(
  'at zoom %p, once the app reports sizes scaled by the zoom, every box in any tab is drawn at its content’s height',
  async zoom => {
    setZoom(zoom)
    const { paint, click, measure } = await openPanel()
    const laidOut = () => {
      const root = paint()
      const list = allOf(root).find(n => n.id === 'inbox-list')!
      const [chrome, inList] = [layout(root, () => undefined), layout(list, () => undefined, LINE_HEIGHT)]
      const placed = new Map([...chrome.placed, ...inList.placed])
      const floating = new Map([...chrome.floating, ...inList.floating].map(f => [f.node, f.height]))
      return { root, placed, floating, fits: [...chrome.fits, ...inList.fits] }
    }
    const misfitsIn = (tab: string) => {
      click(allOf(paint()).find(n => n.label?.startsWith(tab))!)
      for (let i = 0; i < 3; i++) {
        const { root, placed, floating } = laidOut()
        const heightOf = (n: Parameters<typeof placed.get>[0]) =>
          n.id === 'inbox-list' ? 100_000 : (placed.get(n)?.height ?? floating.get(n) ?? 0)
        measure(n => ({ width: 300 * zoom, height: heightOf(n) * zoom }), root)
      }
      const { fits } = laidOut()
      expect(fits.length).toBeGreaterThan(0)
      return fits.filter(f => Math.abs(f.height - f.content) > 0.5)
    }
    try {
      for (const tab of ['Asks', 'Status', 'Finds', 'PRs'])
        expect({ tab, misfits: misfitsIn(tab) }).toEqual({ tab, misfits: [] })
    } finally {
      setZoom(1)
    }
  },
)

test('a block that leaves slides its content up by the slide offset as it fades, and one that enters slides down from it', () => {
  const some = asks(['d11', 'd12'])
  const fewer = asks(['d11'])
  const offsets = (steps: [number, Block[]][]) => new Set(framesOf(steps, 800).slides.flat())
  expect(
    offsets([
      [0, some],
      [0, fewer],
    ]),
  ).toEqual(new Set([0, -SLIDE_PX]))
  expect(
    offsets([
      [0, fewer],
      [0, some],
    ]),
  ).toEqual(new Set([0, -SLIDE_PX]))
  expect(offsets([[0, some]])).toEqual(new Set())
})

test('no text is cut through its letters while a row or a whole section enters or leaves', () => {
  const some = asks(['d11', 'd12'])
  const fewer = asks(['d11'])
  const full = asks(ALL)
  const none = asks([])
  const moves: Record<string, Step[]> = {
    leaves: [
      [0, some],
      [0, fewer],
    ],
    enters: [
      [0, fewer],
      [0, some],
    ],
    fills: [
      [0, none],
      [0, full],
    ],
    empties: [
      [0, full],
      [0, none],
    ],
  }
  for (const [name, steps] of Object.entries(moves))
    expect({ name, cuts: framesOf(steps, 900).cuts }).toEqual({ name, cuts: [] })
})

test('a leaving block’s space closes as soon as its content has faded, and not before', () => {
  const fading = framesOf(
    [
      [0, asks(['d11', 'd12'])],
      [0, asks(['d11'])],
    ],
    900,
  ).fading.filter(f => f.id === 'box d12')
  const full = fading[0]?.height ?? 0
  const fadedAt = fading.find(f => f.opacity < 0.05)?.at ?? Infinity
  const closesAt = fading.find(f => f.height < full - 0.5)?.at ?? Infinity
  expect(full).toBeGreaterThan(0)
  expect(closesAt).toBeGreaterThanOrEqual(fadedAt)
  expect(closesAt - fadedAt).toBeLessThanOrEqual(3 * 16)
})

test('a settled row the view brings in opens from no height, so the rows below it glide', () => {
  const steps: [number, Block[]][] = [
    [0, asks(ALL)],
    [0, asks([...ALL, 'd10'])],
  ]
  const frames = framesOf(steps, 900)
  expect(asks([...ALL, 'd10']).some(b => b.id === 'd10')).toBe(true)
  expect(jumpsOf(steps)).toEqual([])
  expect(frames.fading.find(f => f.id === 'box d10')?.height).toBe(0)
  expect(frames.cuts).toEqual([])
})

test('a row the selection leaves keeps closing when another block starts to leave', () => {
  const titleBoxes = framesOf(
    [
      [0, asks(ALL, 'd11')],
      [0, asks(ALL, 'd12'), 'input'],
      [100, asks(['d11', 'd12', 'd13'], 'd12')],
    ],
    900,
  )
    .titles.filter(t => t.id === 'd11')
    .map(t => t.box)
  const rises = titleBoxes.filter((box, i) => i > 0 && box > (titleBoxes[i - 1] ?? box) + 0.5)
  expect(titleBoxes.length).toBeGreaterThan(10)
  expect(rises).toEqual([])
})

test('the row the person’s selection moves to fades its panel in once its space is open, and the row it leaves fades its panel out before its space closes, so neither panel is cut, turned back or not, and the list never grows before it shrinks', () => {
  const moves: Step[] = [
    [0, asks(ALL, 'd11')],
    [0, asks(ALL, 'd12'), 'input'],
  ]
  const frames = framesOf(moves, 900)
  expect(frames.fading.filter(f => f.id === 'panel d12').at(-1)?.opacity).toBeCloseTo(1)
  expect(Math.max(...frames.heights) - (frames.heights[0] ?? 0)).toBeLessThan(0.5)
  for (const backAt of [null, 50, 100]) {
    const steps: Step[] = backAt === null ? moves : [...moves, [backAt, asks(ALL, 'd11'), 'input']]
    const cuts = framesOf(steps, 900).cuts.filter(c => c.box === 'panel d11' || c.box === 'panel d12')
    expect({ backAt, cuts }).toEqual({ backAt, cuts: [] })
  }
})

test('a row whose close the person turns back stops holding the list for its panel, so a block that enters next opens at once', () => {
  const kept = ['d11', 'd12']
  const enters: Step = [80, asks([...kept, 'd13'], 'd11')]
  const opensAt = (steps: Step[]) => framesOf(steps, 500).fading.find(f => f.id === 'box d13' && f.height > 0.5)?.at
  const turnedBack = opensAt([
    [0, asks(kept, 'd11')],
    [0, asks(kept, 'd12'), 'input'],
    [50, asks(kept, 'd11'), 'input'],
    enters,
  ])
  expect(turnedBack).toBeDefined()
  expect(turnedBack).toBe(opensAt([[0, asks(kept, 'd11')], enters]))
})

test('a block listed again while it fades out fades back in where it is, and nothing below it dips', () => {
  const all = asks(['d11', 'd12', 'd13'])
  const frames = framesOf(
    [
      [0, all],
      [0, asks(['d11', 'd13'])],
      [50, all],
    ],
    900,
  )
  const box = frames.fading.filter(f => f.id === 'box d12')
  const full = box[0]?.height ?? 0
  expect(full).toBeGreaterThan(0)
  expect(Math.min(...box.map(f => f.height))).toBeGreaterThan(full - 0.5)
  expect(box.at(-1)?.opacity).toBeCloseTo(1)
  expect(Math.min(...frames.heights)).toBeGreaterThan((frames.heights[0] ?? 0) - 0.5)
})

test('a block listed again after its space began to close fades in once its space is nearly open again', () => {
  const all = asks(['d11', 'd12', 'd13'])
  const box = framesOf(
    [
      [0, all],
      [0, asks(['d11', 'd13'])],
      [200, all],
    ],
    1200,
  ).fading.filter(f => f.id === 'box d12' && f.at >= 200)
  const full = Math.max(...box.map(f => f.height))
  const nearlyOpenAt = box.find(f => f.height >= full - SLIDE_PX / 2)?.at ?? Infinity
  const showsAt = box.find(f => f.opacity > 0.02)?.at ?? Infinity
  expect(showsAt).toBeGreaterThanOrEqual(nearlyOpenAt - 16)
  expect(showsAt - nearlyOpenAt).toBeLessThanOrEqual(2 * 16)
})

test('when a publish moves the selection as another block leaves, the list never grows before it shrinks', () => {
  const moves: Record<string, Step[]> = {
    selectedLeaves: [
      [0, asks(ALL, 'd11')],
      [0, asks(['d12', 'd13', 'd15'], 'd12')],
    ],
    firstLeaves: [
      [0, asks(ALL)],
      [0, asks(['d12', 'd13', 'd15'])],
    ],
    otherLeaves: [
      [0, asks(ALL, 'd11')],
      [0, asks(['d11', 'd12', 'd13'], 'd12')],
    ],
    empties: [
      [0, asks(ALL)],
      [0, asks([])],
    ],
    keyAfter: [
      [0, asks(ALL, 'd11')],
      [0, asks(['d11', 'd12', 'd13'], 'd12')],
      [50, asks(['d11', 'd12', 'd13'], 'd13'), 'input'],
    ],
  }
  for (const [name, steps] of Object.entries(moves)) {
    const heights = framesOf(steps, 900).heights
    const start = heights[0] ?? 0
    const rise = Math.max(...heights) - start
    expect({ name, rise: rise > 0.5 ? rise : 0 }).toEqual({ name, rise: 0 })
  }
})

const goalField = {
  closed: () => tabBlocks(demoScreen(), uiOn('overview')),
  open: () => tabBlocks(demoScreen(), uiOn('overview', { typing: 'goal' })),
}

const restHeight = (blocks: Block[]) => framesOf([[0, blocks]]).heights.at(-1) ?? NaN

function outsideOf(heights: number[], a: number, b: number): number {
  return Math.max(0, Math.max(...heights) - Math.max(a, b), Math.min(a, b) - Math.min(...heights))
}

test('opening the goal field moves the Status page only toward its new height', () => {
  const [closed, open] = [goalField.closed(), goalField.open()]
  const heights = framesOf(
    [
      [0, closed],
      [0, open, 'input'],
    ],
    900,
  ).heights
  const [from, to] = [restHeight(closed), restHeight(open)]
  expect(to).not.toBe(from)
  expect(Math.round(heights.at(-1) ?? NaN)).toBe(Math.round(to))
  expect(outsideOf(heights, from, to)).toBeLessThanOrEqual(0.5)
})

test('reopening the goal field while it still closes keeps the Status page between its two heights', () => {
  const [closed, typing] = [goalField.closed(), goalField.open()]
  const [shut, open] = [restHeight(closed), restHeight(typing)]
  for (const reopensAt of [1100, 1200, 1300]) {
    const heights = framesOf(
      [
        [0, closed],
        [0, typing, 'input'],
        [900, closed, 'input'],
        [reopensAt, typing, 'input'],
      ],
      reopensAt + 1000,
    ).heights
    expect({ reopensAt, isOutside: outsideOf(heights, shut, open) >= 1 }).toEqual({ reopensAt, isOutside: false })
  }
})

test('closing the goal field while it opens takes the Status page to its closed height without passing it, and cuts no text as it closes', () => {
  const [closed, typing] = [goalField.closed(), goalField.open()]
  const [shut, open] = [restHeight(closed), restHeight(typing)]
  for (const closesAt of [50, 100, 200, 400]) {
    const { heights, cuts } = framesOf(
      [
        [0, closed],
        [0, typing, 'input'],
        [closesAt, closed, 'input'],
      ],
      1400,
    )
    const end = Math.round(heights.at(-1) ?? NaN)
    const closeCuts = cuts.filter(c => c.at >= closesAt)
    expect({ closesAt, isOutside: outsideOf(heights, shut, open) > 0.5, end, closeCuts }).toEqual({
      closesAt,
      isOutside: false,
      end: Math.round(shut),
      closeCuts: [],
    })
  }
})

test('closing the goal field once it has opened fades its content out while its box holds, and keeps the Status page between its two heights', () => {
  const [closed, typing] = [goalField.closed(), goalField.open()]
  const [shut, fieldOpen] = [restHeight(closed), restHeight(typing)]
  for (const closesAt of [300, 500]) {
    const { heights, fading } = framesOf(
      [
        [0, closed],
        [0, typing, 'input'],
        [closesAt, closed, 'input'],
      ],
      1400,
    )
    const field = fading.filter(f => f.id === 'box goal field')
    const open = Math.max(...field.map(f => f.height))
    const fadingOut = field.filter(f => f.at > closesAt && f.opacity > 0.1 && f.opacity < 0.9)
    expect({
      closesAt,
      fades: fadingOut.length > 0,
      holds: fadingOut.every(f => f.height > open - SLIDE_PX / 2),
      isOutside: outsideOf(heights, shut, fieldOpen) > 0.5,
    }).toEqual({ closesAt, fades: true, holds: true, isOutside: false })
  }
})

test('a selected row that leaves while it still closes keeps its highlight on its box and its box gliding shut', () => {
  for (const ms of [50, 150, 300, 400]) {
    const steps: Step[] = [
      [0, asks(['d11', 'd12'], 'd11')],
      [600, asks(['d11', 'd12'], 'd11', null, ['d11'])],
      [600 + ms, asks(['d12'], 'd11', null, ['d11'])],
    ]
    const { shrinks, heights } = framesOf(steps, 2500)
    expect(shrinks).toEqual([])
    expect(heights.filter((h, i) => h > (heights[i - 1] ?? h) + 0.5)).toEqual([])
  }
})

test('a selected row that moves to another place while it still closes leaves its old place from where its box is drawn, so the rows below glide and the list never grows', () => {
  for (const ms of [150, 300, 400]) {
    const { jumps, heights } = framesOf(
      [
        [0, asksIn(ALL, 'd11')],
        [600, asksIn(ALL, 'd11', ['d11'])],
        [600 + ms, asksIn(['d12', 'd13', 'd11', 'd15'], 'd11', ['d11'])],
      ],
      2000,
    )
    const rises = heights.filter((h, i) => h > (heights[i - 1] ?? h) + 0.5)
    expect({ ms, jumps, rises }).toEqual({ ms, jumps: [], rises: [] })
  }
})
