import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { FAINT_OPACITY, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'

const { framesOf, jumpsOf } = await import('./frames')
type Step = import('./frames').Step
const { LINE_HEIGHT } = await import('../src/paint-theme')
const fixtures = await import('./fixtures')
const { tabBlocks } = await import('../src/draw')
const { ALL } = fixtures
const LONG_TITLE = 'Dismiss a glance with a pinch, a flick of the wrist, or a nod of the head while you walk?'
const FIVE_LINE_TITLE =
  'Dismiss a glance with a pinch, a flick of the wrist, or a nod of the head while you walk, and bring it back with the same move done twice, or leave it to go on its own after a few seconds of looking away?'
const withLongTitle = (blocks: import('../src/blocks').Block[], title = LONG_TITLE) =>
  blocks.map(b => (b.kind === 'row' && b.id === 'd11' ? { ...b, title } : b))
const asks = (...args: Parameters<typeof fixtures.asks>) => withLongTitle(fixtures.asks(...args))

test('when the selection moves between rows whose titles wrap open, the rows close and open on their springs', () => {
  expect(
    jumpsOf([
      [0, asks(ALL, 'd11')],
      [0, asks(ALL, 'd12')],
    ]),
  ).toEqual([])
  expect(
    jumpsOf([
      [0, asks(ALL, 'd12')],
      [0, asks(ALL, 'd11')],
      [96, asks(ALL, 'd13')],
    ]),
  ).toEqual([])
})

type Title = ReturnType<typeof framesOf>['titles'][number]

const showsOneForm = (t: Title) => Math.max(t.tall, t.short) === 1 && t.tall + t.short === 1
const isLowerUnderShort = (t: Title) => t.short === 1 && t.lower > FAINT_OPACITY
const MOST_FADED_IN_A_FRAME = 0.3
const popsIn = (titles: Title[]) =>
  titles.filter((t, i) => i > 0 && Math.abs(t.lower - (titles[i - 1]?.lower ?? 0)) > MOST_FADED_IN_A_FRAME)

function titleOf(steps: Step[]) {
  const { jumps, titles, cuts, fading } = framesOf(steps, 900)
  const all = titles.filter(t => t.id === 'd11')
  const d11 = all.filter(t => t.at >= 0)
  const panelAt = new Map(fading.filter(f => f.id === 'panel d11').map(f => [f.at, f.opacity]))
  const tallHeight = Math.max(...d11.map(t => t.box))

  return {
    jumps,
    lowerAtFirst: d11[0]?.lower,
    lowerAtEnd: d11.at(-1)?.lower,
    boxAtEnd: Math.round(d11.at(-1)?.box ?? NaN),
    framesWithoutOneForm: d11.filter(t => !showsOneForm(t) || isLowerUnderShort(t)).map(t => t.at),
    pops: popsIn(all).map(t => t.at),
    offPanel: d11.filter(t => Math.abs(t.lower - (panelAt.get(t.at) ?? t.lower)) > 0.02).map(t => t.at),
    boxShrinksAt: d11.find(t => t.box < tallHeight - 0.5)?.at ?? null,
    titleCuts: cuts.filter(c => c.text.startsWith('Dismiss a glance')),
  }
}

test("a closing row fades its title's lower lines out with its panel, and its title box shrinks after they fade", () => {
  const closes: [string, Step[]][] = [
    [
      'the open row collapses',
      [
        [0, asks(ALL, 'd11')],
        [0, asks(ALL, 'd11', null, ['d11'])],
      ],
    ],
    [
      'the selection moves to the next row',
      [
        [0, asks(ALL, 'd11')],
        [0, asks(ALL, 'd12'), 'input'],
      ],
    ],
  ]
  for (const [name, steps] of closes) {
    const title = titleOf(steps)
    expect({ name, ...title }).toEqual({
      name,
      jumps: [],
      boxShrinksAt: title.boxShrinksAt,
      lowerAtFirst: 1,
      lowerAtEnd: 0,
      boxAtEnd: 2 * LINE_HEIGHT,
      framesWithoutOneForm: [],
      pops: [],
      offPanel: [],
      titleCuts: [],
    })
    expect(title.boxShrinksAt).toBeGreaterThanOrEqual(LEAVE_FADE_MS)
  }
})

test("an opening row fades its title's lower lines in with its panel, once the title box is nearly open", () => {
  const opens: [string, Step[]][] = [
    [
      'the person opens the row',
      [
        [0, asks(ALL, 'd11', null, ['d11'])],
        [0, asks(ALL, 'd11'), 'input'],
      ],
    ],
    [
      'the selection moves to the row',
      [
        [0, asks(ALL, 'd12')],
        [0, asks(ALL, 'd11'), 'input'],
      ],
    ],
    [
      'a publish opens the row',
      [
        [0, asks(ALL, 'd11', null, ['d11'])],
        [0, asks(ALL, 'd11')],
      ],
    ],
  ]
  for (const [name, steps] of opens) {
    const title = titleOf(steps)
    expect({ name, ...title }).toEqual({
      name,
      jumps: [],
      lowerAtFirst: 0,
      lowerAtEnd: 1,
      boxAtEnd: title.boxAtEnd,
      boxShrinksAt: title.boxShrinksAt,
      framesWithoutOneForm: [],
      pops: [],
      offPanel: [],
      titleCuts: [],
    })
    expect(title.boxAtEnd).toBeGreaterThan(2 * LINE_HEIGHT)
  }
})

test('a row whose close or open turns back moves its title from where it is and never cuts it', () => {
  for (const at of [60, 200]) {
    const reopens = titleOf([
      [0, asks(ALL, 'd11')],
      [0, asks(ALL, 'd11', null, ['d11'])],
      [at, asks(ALL, 'd11')],
    ])
    const recloses = titleOf([
      [0, asks(ALL, 'd11', null, ['d11'])],
      [0, asks(ALL, 'd11'), 'input'],
      [at, asks(ALL, 'd11', null, ['d11']), 'input'],
    ])
    expect({ at, ...reopens }).toMatchObject({
      at,
      jumps: [],
      lowerAtEnd: 1,
      framesWithoutOneForm: [],
      pops: [],
      offPanel: [],
      titleCuts: [],
    })
    expect({ at, ...recloses }).toMatchObject({
      at,
      jumps: [],
      lowerAtEnd: 0,
      boxAtEnd: 2 * LINE_HEIGHT,
      framesWithoutOneForm: [],
      pops: [],
      offPanel: [],
      titleCuts: [],
    })
  }
})

test('a row with a five-line title closed and opened again keeps its box from cutting the title, whose lower lines fade in with the panel', () => {
  const open = withLongTitle(fixtures.asks(ALL, 'd11'), FIVE_LINE_TITLE)
  const shut = withLongTitle(fixtures.asks(ALL, 'd11', null, ['d11']), FIVE_LINE_TITLE)
  for (const at of [160, 200, 240, 300]) {
    const reopens = titleOf([
      [0, open],
      [0, shut, 'input'],
      [at, open, 'input'],
    ])
    expect({ at, ...reopens }).toMatchObject({
      at,
      jumps: [],
      lowerAtEnd: 1,
      framesWithoutOneForm: [],
      pops: [],
      offPanel: [],
      titleCuts: [],
    })
    expect(reopens.boxAtEnd).toBeGreaterThanOrEqual(5 * LINE_HEIGHT)
  }
})

test('a button pressed while the panel of a reopened row with a five-line title still shows faint leaves that panel to its fade and cuts no line', () => {
  const open = withLongTitle(fixtures.asks(ALL, 'd11'), FIVE_LINE_TITLE)
  const shut = withLongTitle(fixtures.asks(ALL, 'd11', null, ['d11']), FIVE_LINE_TITLE)
  const pressed = open.map(b =>
    b.kind === 'row' && b.id === 'd11'
      ? {
          ...b,
          feedback: { text: '✓ Opened the log', tone: 'done' as const, source: null },
          isStatusHeldUnder: true as const,
        }
      : b,
  )
  const reopenedAt = 160
  const reopens: Step[] = [
    [0, open],
    [0, shut, 'input'],
    [reopenedAt, open, 'input'],
  ]
  const panelOf = (steps: Step[]) => framesOf(steps, 900).fading.filter(f => f.id === 'panel d11' && f.at > reopenedAt)
  const unpressed = panelOf(reopens)
  for (const pressedAt of [176, 272, 304, 352]) {
    const steps: Step[] = [...reopens, [pressedAt, pressed, 'input']]
    const { cuts, jumps, rest } = framesOf(steps, 900)
    expect({ pressedAt, cuts, jumps, opacities: panelOf(steps).map(f => f.opacity) }).toEqual({
      pressedAt,
      cuts: [],
      jumps: [],
      opacities: unpressed.map(f => f.opacity),
    })
    expect(rest.lines.find(l => l.text === '✓ Opened the log')?.opacity).toBe(1)
  }
})

test('a row closed, opened and closed again a frame apart ends on its two-line cut and never cuts its title', () => {
  for (const gap of [FRAME_MS, 2 * FRAME_MS]) {
    const closesTwice = titleOf([
      [0, asks(ALL, 'd11')],
      [10, asks(ALL, 'd11', null, ['d11']), 'input'],
      [10 + gap, asks(ALL, 'd11'), 'input'],
      [10 + 2 * gap, asks(ALL, 'd11', null, ['d11']), 'input'],
    ])
    expect({ gap, ...closesTwice }).toMatchObject({
      gap,
      lowerAtEnd: 0,
      boxAtEnd: 2 * LINE_HEIGHT,
      framesWithoutOneForm: [],
      pops: [],
      offPanel: [],
      titleCuts: [],
    })
  }
})

test("a row opened, closed before its panel shows and opened again fades its title's lower lines in with its panel", () => {
  const shut = asks(ALL, 'd11', null, ['d11'])
  const open = asks(ALL, 'd11')
  const sequences: Step[][] = [
    ...[
      [16, 32],
      [30, 60],
      [40, 80],
      [64, 96],
    ].map(([closeAt, openAt]): Step[] => [
      [0, shut],
      [0, open, 'input'],
      [closeAt!, shut, 'input'],
      [openAt!, open, 'input'],
    ]),
    [
      [0, asks(ALL, 'd12')],
      [0, open, 'input'],
      [144, asks(ALL, 'd12'), 'input'],
      [192, open, 'input'],
    ],
  ]
  for (const steps of sequences) {
    const title = titleOf(steps)
    expect({ steps: steps.map(s => s[0]), ...title }).toMatchObject({
      steps: steps.map(s => s[0]),
      jumps: [],
      lowerAtEnd: 1,
      framesWithoutOneForm: [],
      pops: [],
      offPanel: [],
      titleCuts: [],
    })
  }
})

test('a collapsed row shows a title of one or two lines whole and cuts a longer one at a word at the end of its second line', () => {
  const { shown, titles } = framesOf([[0, asks(ALL, 'd15')]], 400)
  const end = Math.max(...shown.map(s => s.at))
  const titleOf = (id: string) =>
    shown.find(s => s.at === end && s.block === id && s.opacity > 0 && s.text.length > 20)?.text
  const boxOf = (id: string) => titles.findLast(t => t.id === id)?.box
  expect(['d16', 'd12', 'd11'].map(id => ({ id, title: titleOf(id), box: boxOf(id) }))).toEqual([
    { id: 'd16', title: 'Check the glances outdoors in bright sun', box: LINE_HEIGHT },
    { id: 'd12', title: 'Bring a dismissed glance back when you look at it?', box: 2 * LINE_HEIGHT },
    {
      id: 'd11',
      title: 'Dismiss a glance with a pinch, a flick of the wrist, or a nod of the head while…',
      box: 2 * LINE_HEIGHT,
    },
  ])
})

test("a row fades its title's lines past its cut as it settles from its whole title and as Undo brings it back open, and a row that settles closed keeps its title's lines, without a jump or a cut", () => {
  const { NOW, demoScreen, uiOn, withDismissedAsk } = fixtures
  const dismissed = withLongTitle(tabBlocks(withDismissedAsk('d11', NOW), uiOn('needsYou', { selected: 'd12' })))
  const collapsed = withLongTitle(tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd12' })))
  const openBefore = withLongTitle(tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd11' })))
  type Ends = [number | undefined, number | undefined]
  const noMove: Ends = [undefined, undefined]
  const moves: [string, Step[], number, Ends][] = [
    [
      'settle',
      [
        [0, collapsed],
        [0, dismissed],
      ],
      2,
      noMove,
    ],
    [
      'undo',
      [
        [0, dismissed],
        [0, collapsed],
      ],
      2,
      noMove,
    ],
    [
      'settle while open',
      [
        [0, openBefore],
        [0, dismissed, 'input'],
      ],
      2,
      [1, 0],
    ],
    [
      'undo to open',
      [
        [0, dismissed],
        [0, openBefore, 'input'],
      ],
      3,
      [0, 1],
    ],
    ...[128, 160, 208].map((leftAt): [string, Step[], number, Ends] => [
      `undo to open, then left after ${leftAt} ms`,
      [
        [0, dismissed],
        [0, openBefore, 'input'],
        [leftAt, collapsed, 'input'],
      ],
      2,
      leftAt < 160 ? noMove : [0, 0],
    ]),
  ]
  for (const [name, steps, lines, endsAt] of moves) {
    const { jumps, cuts, titles } = framesOf(steps, 900)
    const titleCuts = cuts.filter(c => c.at >= 0 && c.text.startsWith('Dismiss a glance'))
    const moved = titles.filter(t => t.id === 'd11' && t.at >= 0)
    const moving = moved.filter(t => t.isMoving)
    const ends = [moving[0]?.lower, moving.at(-1)?.lower]
    const showsOne = moved.every(t => showsOneForm(t) && !isLowerUnderShort(t))
    const pops = popsIn(moving).map(t => t.at)
    expect({ name, jumps, titleCuts, showsOne, pops, ends, box: moved.at(-1)?.box }).toEqual({
      name,
      jumps: [],
      titleCuts: [],
      showsOne: true,
      pops: [],
      ends: endsAt,
      box: lines * LINE_HEIGHT,
    })
  }
})

test("a project's question fades between its line and its place under the name, and shows in one of them at a time", () => {
  const listed = (...args: Parameters<typeof fixtures.asks>) =>
    asks(...args).map(b =>
      b.kind === 'row' ? { ...b, age: null, lead: { name: `project ${b.id}`, words: 'In the line', label: b.id } } : b,
    )
  const [closed, open] = [listed(ALL, 'd11', null, ['d11']), listed(ALL, 'd11')]
  const moves: Step[][] = [
    [
      [0, closed],
      [0, open, 'input'],
    ],
    [
      [0, open],
      [0, closed, 'input'],
    ],
    [
      [0, closed],
      [0, open, 'input'],
      [120, closed, 'input'],
    ],
  ]
  for (const steps of moves) {
    const { jumps, cuts, shown } = framesOf(steps, 900)
    const isOf = (text: string) => (s: (typeof shown)[number]) => s.block === 'd11' && s.text.startsWith(text)
    const seenAt = (text: string) =>
      new Set(shown.filter(s => isOf(text)(s) && s.opacity > FAINT_OPACITY && s.share > 0).map(s => s.at))
    const underName = seenAt('Dismiss a glance')

    expect([jumps, cuts]).toEqual([[], []])
    expect([...seenAt('In the line')].filter(at => underName.has(at))).toEqual([])
    expect(new Set(shown.filter(isOf('project d11')).map(s => `${s.top} ${s.opacity}`)).size).toBe(1)
  }
})
