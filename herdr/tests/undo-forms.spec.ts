import './gpui-stand-in'
import { expect, test } from 'bun:test'

const { framesOf } = await import('./frames')
const { FRAME_MS } = await import('../../core/view/springs')
const { FAINT_OPACITY, LEAVE_FADE_MS } = await import('../../core/view/row-motion')
const { FIRST_FRAME_AT } = await import('./frame-grid')
type Step = import('./frames').Step
type Block = import('../src/blocks').Block
const { tabBlocks } = await import('../src/draw')
const { NOW, demoScreen, outOn, uiOn, withDismissedAsk, withQuestion } = await import('./fixtures')

const undoTimings = ['d13', 'd11'].flatMap(id =>
  [
    [150, 166, 0],
    [300, 400, 0],
    [150, 250, FRAME_MS],
  ].map(([undoAt, backAt, lag]) => [id, undoAt, backAt, lag] as [string, number, number, number]),
)

test.each(undoTimings)(
  'a row Undo brings back, %s, Undo at %i and back at %i with %i ms lag, fades its panel in with its lines once its space is nearly open, or at once when Undo turns back its settle, and a close after it cuts none of its text',
  (id, undoAt, backAt, lag) => {
    const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: id }))
    const dismissed = tabBlocks(withDismissedAsk(id, NOW), uiOn('needsYou', { selected: id }))
    const closed = tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd15' }))
    const steps: Step[] = [
      [0, open],
      [0, outOn(open, id, 'dismiss', 'Dismiss', 'mark'), 'input'],
      [16, dismissed],
      [undoAt, outOn(dismissed, id, 'undo', 'Undo', 'view'), 'input'],
      [backAt, open],
    ]
    const ownCuts = (cuts: { at: number; box: string }[]) => cuts.filter(c => c.at >= undoAt && c.box.endsWith(id))
    const { fading, heights, cuts, shown: texts } = framesOf(steps, backAt + 1200, lag)
    const form = fading.filter(f => f.id === `form ${id}` && f.at >= backAt)
    const shown = texts.filter(s => s.block === id && s.text === 'Reply' && s.at >= backAt)
    const shownAt = shown.find(s => s.opacity > 0.01)?.at ?? Infinity
    const fullAt = shown.find(s => s.opacity > 0.99)?.at ?? Infinity
    const formFullAt = form.findLast(f => f.opacity < 0.99)?.at ?? -Infinity
    const movedAt =
      FIRST_FRAME_AT + FRAME_MS * heights.findLastIndex((h, i) => Math.abs(h - (heights[i - 1] ?? h)) > 0.5)
    const closes = [100, 250].map(ms =>
      ownCuts(framesOf([...steps, [backAt + ms, closed, 'input']], backAt + 1200, lag).cuts),
    )
    expect({
      isShownBeforeRest: shownAt <= Math.max(movedAt, backAt + 2 * FRAME_MS),
      isFullWithLines: fullAt <= formFullAt + FRAME_MS,
      rises: shown.every((s, i) => s.opacity >= (shown[i - 1]?.opacity ?? 0) - 0.01),
      cuts: ownCuts(cuts),
      closes,
    }).toEqual({
      isShownBeforeRest: true,
      isFullWithLines: true,
      rises: true,
      cuts: [],
      closes: [[], []],
    })
  },
)

function tallerSettledForm() {
  const session = withQuestion('d13', { ask: 'Show glances while walking or driving?', options: ['No'], rec: 'No' })
  const open = tabBlocks(demoScreen(session), uiOn('needsYou', { selected: 'd13' }))
  const text = `Not applied: ${'only while walking indoors '.repeat(12)}`
  const withLongStatus = (blocks: Block[]) =>
    blocks.map(b =>
      b.kind === 'row' && b.id === 'd13' ? { ...b, feedback: { text, tone: 'error' as const, source: null } } : b,
    )
  const settled = tabBlocks(withDismissedAsk('d13', NOW, session), uiOn('needsYou', { selected: 'd13' }))
  const dismissed = withLongStatus(settled)
  const undone = withLongStatus(outOn(settled, 'd13', 'undo', 'Undo', 'view'))

  return { open, dismissed, undone }
}

test('a row Undo brings back has a taller form while it is out than once it settles', () => {
  const { open, undone } = tallerSettledForm()
  const formHeights = framesOf([
    [0, undone],
    [0, open],
  ])
    .fading.filter(f => f.id === 'form d13')
    .map(f => f.height)
  expect(formHeights.at(-1) ?? Infinity).toBeLessThan(formHeights[0] ?? 0)
})

test.each([0, FRAME_MS].flatMap(lag => [150, 300, 450].map(undoAt => [lag, undoAt] as [number, number])))(
  'a row Undo brings back open while its settled form is taller, with %i ms lag and Undo at %i, shows its panel with its lines, never after them',
  (lag, undoAt) => {
    const { open, dismissed, undone } = tallerSettledForm()
    const marks = new Set(
      [...open, ...undone].flatMap(b => (b.kind === 'row' && b.id === 'd13' && b.mark ? [b.mark.text] : [])),
    )
    const backAt = undoAt + 150
    const steps: Step[] = [
      [0, open],
      [0, outOn(open, 'd13', 'dismiss', 'Dismiss', 'mark'), 'input'],
      [100, dismissed],
      [undoAt, undone, 'input'],
      [backAt, open],
    ]
    const { fading, cuts, shown } = framesOf(steps, backAt + 1200, lag)
    const opacityOf = (name: string, at: number) =>
      fading.find(f => f.id === `${name} d13` && f.at === at)?.opacity ?? 1
    const panelDraws = fading.filter(f => f.id === 'panel d13' && f.at >= backAt).map(f => f.at)
    const trails = panelDraws.filter(at => opacityOf('panel', at) < opacityOf('form', at) - 0.01)
    const dims = shown
      .filter(s => s.block === 'd13' && s.text === 'Reply' && s.at >= backAt)
      .filter(s => s.opacity < opacityOf('form', s.at) - 0.01)
      .map(s => s.at)
    const isUnderTitleShown = (at: number) =>
      shown.some(
        s => s.at === at && s.block === 'd13' && s.isFormPart && !marks.has(s.text) && s.opacity > FAINT_OPACITY,
      )
    const darkMs =
      FRAME_MS * [...new Set(shown.map(s => s.at))].filter(at => at >= backAt && !isUnderTitleShown(at)).length
    expect({
      trails,
      dims,
      isDarkAtMostALeave: darkMs <= LEAVE_FADE_MS,
      cuts: cuts.filter(c => c.at >= undoAt && c.box.endsWith('d13')),
    }).toEqual({
      trails: [],
      dims: [],
      isDarkAtMostALeave: true,
      cuts: [],
    })
  },
)

test('a dismissed PR keeps its title where the open PR’s title starts, with its ✕ starting the Dismissed line under it and Undo ending that line', async () => {
  const { layoutAtRest } = await import('./frames')
  const { dismissedPr } = await import('./fixtures')
  const { TEXT_PILL_PAD_X } = await import('../src/paint-theme')
  type Painted = import('./gpui-stand-in').Painted
  const leftOf = (n: Painted): number => {
    const parent = n.parent
    if (!parent) return 0
    const before = parent.flow === 'row' ? parent.kids.slice(0, parent.kids.indexOf(n)) : []
    const widths = before.reduce((sum, k) => sum + (k.style.ml ?? 0) + (k.style.w ?? 0), 0)
    return leftOf(parent) + (parent.style.pl ?? 0) + (n.style.ml ?? 0) + widths
  }
  const title = 'Show the battery level as a glance'
  const open = [...layoutAtRest(tabBlocks(demoScreen(), uiOn('prs'))).placed.keys()]
  const { placed } = layoutAtRest(dismissedPr('acme/visor#29').blocks)
  const dismissed = [...placed.keys()]
  const middleOf = (n: Painted): number => {
    const box = placed.get(n)
    if (!box) throw new Error('Missing a box in the dismissed PR')
    return box.top + box.height / 2
  }
  const openTitle = open.find(n => n.text === title)
  const dismissedTitle = dismissed.find(n => n.text === title)
  const dismissedLine = dismissed.find(n => n.text?.endsWith('Dismissed'))
  const undo = dismissed.find(n => n.text === 'Undo')
  if (!openTitle || !dismissedTitle || !dismissedLine || !undo)
    throw new Error('Missing the PR’s title, its Dismissed line or Undo')
  const { buttonEl } = await import('../src/paint-parts')
  const { paintOf } = await import('./frame-paint')
  const { columnOf } = await import('./gpui-stand-in')
  const { Heights } = await import('../src/heights')
  const { HeldFades } = await import('../src/held-fades')
  const { BoxAims } = await import('../src/box-aims')
  const { LINE } = await import('../src/paint-theme')
  const undoButton = dismissedPr('acme/visor#29')
    .blocks.flatMap(b => (b.kind === 'row' ? b.buttons : []))
    .find(b => b.label === 'Undo')
  if (!undoButton) throw new Error('Missing the dismissed PR’s Undo button')
  const paint = paintOf(new Map(), new Heights(), () => true, NOW, new Map(), undefined, new HeldFades(), new BoxAims())
  const fullTime = { ...paint, timeLeft: new Map([[undoButton.id, { is: 'paused' as const, share: 1 }]]) }
  const timed = columnOf([buttonEl(undoButton, fullTime)], LINE).kids[0]
  const fill = timed?.kids.find(k => k.id?.startsWith('time left'))
  if (!timed || !fill) throw new Error('Missing the Undo’s time-left fill')
  const fillEdges = {
    leftOfLabel: undo.style.pl,
    left: fill.style.left ?? 0,
    width: String(fill.style.w),
    rightPastLabel: timed.style.w === undefined ? timed.style.pr : 'the button’s fixed width',
  }

  expect({
    title: leftOf(dismissedTitle),
    line: leftOf(dismissedLine),
    text: dismissedLine.text,
    undoMiddle: middleOf(undo),
    fillEdges,
  }).toEqual({
    title: leftOf(openTitle),
    line: leftOf(openTitle),
    text: '✕ Dismissed',
    undoMiddle: middleOf(dismissedLine),
    fillEdges: { leftOfLabel: TEXT_PILL_PAD_X, left: 0, width: '100%', rightPastLabel: TEXT_PILL_PAD_X },
  })
})

test('a row Undo turns back while its lines fade out eases the trunk beside its title back with those lines', async () => {
  const { allOf, columnOf } = await import('./gpui-stand-in')
  const { paintOf } = await import('./frame-paint')
  const { moveRows } = await import('./move-rows')
  const { NO_TRACKS } = await import('../src/tracks')
  const { Heights } = await import('../src/heights')
  const { HeldFades } = await import('../src/held-fades')
  const { BoxAims } = await import('../src/box-aims')
  const { rowEl } = await import('../src/paint-row')
  type Block = import('../src/blocks').Block
  const id = 'd13'
  const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: id }))
  const dismissed = tabBlocks(withDismissedAsk(id, NOW), uiOn('needsYou', { selected: id }))
  const undoAt = 100
  const backAt = undoAt + FRAME_MS
  const steps: [number, Block[], boolean][] = [
    [0, open, false],
    [0, outOn(open, id, 'dismiss', 'Dismiss', 'mark'), true],
    [FRAME_MS, dismissed, false],
    [undoAt, outOn(dismissed, id, 'undo', 'Undo', 'view'), true],
    [backAt, open, false],
  ]
  const start = 1_000_000
  const heights = new Heights()
  const fades = new HeldFades()
  let tracks = NO_TRACKS
  const drawn: { at: number; trunk: unknown; form: unknown }[] = []
  const draw = ([at, blocks, isInput]: [number, Block[], boolean]) => {
    fades.begin()
    const moved = moveRows(blocks, tracks, start + at, tracks === NO_TRACKS, isInput, heights)
    tracks = moved.tracks
    const paint = paintOf(moved.motion, heights, () => false, start + at, new Map(), undefined, fades, new BoxAims())
    const row = moved.blocks.find(b => b.kind === 'row' && b.id === id)
    const nodes = row?.kind === 'row' ? allOf(columnOf([rowEl(row, paint)], '16px')) : []
    fades.drew()
    const fadeOf = (nodeId: string) => {
      const n = nodes.find(n => n.id === nodeId)
      return n && { opacity: n.style.opacity, ms: n.transitions.get('opacity') }
    }
    drawn.push({ at, trunk: fadeOf(`trunk ${id}`), form: fadeOf(`form ${id}`) })
  }
  for (const step of steps) draw(step)
  for (let at = backAt + FRAME_MS; at <= backAt + 10 * FRAME_MS; at += FRAME_MS) draw([at, open, false])
  const easingBack = drawn.filter(d => d.at >= backAt && (d.form as { ms?: number } | undefined)?.ms !== undefined)

  expect(easingBack.length).toBeGreaterThan(0)
  expect(easingBack.filter(d => JSON.stringify(d.trunk) !== JSON.stringify(d.form))).toEqual([])
})

const RUNS_OUT_AT = 400
const askWithUndo = tabBlocks(withDismissedAsk('d13', NOW), uiOn('needsYou', { selected: 'd13' })).map(b =>
  b.kind === 'row' && b.id === 'd13'
    ? { ...b, buttons: b.buttons.map(x => ({ ...x, runsOutAt: NOW + RUNS_OUT_AT })) }
    : b,
)
const askWithSpentUndo = askWithUndo.map(b =>
  b.kind === 'row' && b.id === 'd13' ? { ...b, buttons: b.buttons.map(x => ({ ...x, isSpent: true as const })) } : b,
)
const shownAsItEnds = (last: Step) => {
  const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' }))
  const { shown } = framesOf([[0, open], [0, askWithUndo, 'input'], last], RUNS_OUT_AT + 300, 0, undefined, NOW)
  const opacitiesOf = (text: string) =>
    shown.filter(s => s.block === 'd13' && s.at >= RUNS_OUT_AT && s.text.endsWith(text)).map(s => s.opacity)

  return { undo: opacitiesOf('Undo'), result: opacitiesOf('Dismissed') }
}

test('Undo fades out over a leave’s fade once its time ends, while the result beside it stays', () => {
  const { undo, result } = shownAsItEnds([RUNS_OUT_AT, askWithSpentUndo])
  const partway = undo.filter(o => o > 0.01 && o < 0.99)
  expect(partway.length).toBeGreaterThanOrEqual(Math.floor(LEAVE_FADE_MS / FRAME_MS) - 1)
  expect(partway).toEqual([...partway].sort((a, b) => b - a))
  expect(undo.at(-1)).toBeCloseTo(0)
  expect(new Set(result)).toEqual(new Set([1]))
})

test.each<[string, Step]>([
  ['its row leaves', [RUNS_OUT_AT, askWithUndo.filter(b => b.id !== 'd13')]],
  ['Undo opens its row', [RUNS_OUT_AT, tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' })), 'input']],
])('Undo fades with the result beside it when %s as its time ends', (_, last) => {
  const { undo, result } = shownAsItEnds(last)
  expect(undo.some(o => o > 0.01 && o < 0.99)).toBe(true)
  expect(undo).toEqual(result)
})

test('a settled row keeps its hidden age’s room, so its title has one width before a press, after it and after Undo', async () => {
  const { layoutAtRest } = await import('./frames')
  const { widestAgeKey, widestWordKey } = await import('../src/heights')
  const measured = { [widestWordKey('d13')]: 60, [widestAgeKey('d13')]: 24 }
  const ageOf = (blocks: Block[]) => {
    const age = [...layoutAtRest(blocks, measured).placed.keys()].find(n => n.id === 'age d13')
    if (!age) throw new Error('Missing the row’s age')
    return { text: age.text, gap: age.style.ml, isShown: age.style.opacity !== 0 }
  }
  const open = ageOf(tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' })))
  expect(open.isShown).toBe(true)
  expect(ageOf(tabBlocks(withDismissedAsk('d13', NOW), uiOn('needsYou', { selected: 'd13' })))).toEqual({
    ...open,
    isShown: false,
  })
})

test('Undo drawn again as its time ends, after its page was last drawn, still takes the whole fade', async () => {
  const { buttonEl } = await import('../src/paint-parts')
  const { paintOf } = await import('./frame-paint')
  const { Heights } = await import('../src/heights')
  const { HeldFades } = await import('../src/held-fades')
  const { BoxAims } = await import('../src/box-aims')
  const undo = askWithUndo.flatMap(b => (b.kind === 'row' && b.id === 'd13' ? b.buttons : [])).at(-1)
  if (!undo) throw new Error('Missing the dismissed row’s Undo')
  const endsAt = NOW + RUNS_OUT_AT
  const fades = new HeldFades()
  const pageDrawnAt = endsAt - LEAVE_FADE_MS
  const page = paintOf(new Map(), new Heights(), () => true, pageDrawnAt, new Map(), undefined, fades, new BoxAims())
  const drawAt = (drawnAt: number) => {
    fades.begin()
    buttonEl(undo, { ...page, drawnAt: () => drawnAt })
    fades.drew()
  }
  drawAt(pageDrawnAt)
  drawAt(endsAt)
  const shownAfter = (ms: number) => fades.shownOf(`timed ${undo.id}`, endsAt + ms)
  expect(shownAfter(0)).toBe(1)
  expect(shownAfter(LEAVE_FADE_MS)).toBe(0)
})

test('a new row’s title keeps its color as the row settles', async () => {
  const { titleColorOf } = await import('../src/paint-title-tint')
  const { paintOf } = await import('./frame-paint')
  const { Heights } = await import('../src/heights')
  const { HeldFades } = await import('../src/held-fades')
  const { BoxAims } = await import('../src/box-aims')
  const paint = paintOf(new Map(), new Heights(), () => true, NOW, new Map(), undefined, new HeldFades(), new BoxAims())
  const colors: typeof paint.t = { ...paint.t, ansi4: '#0000ff', foreground: '#ffffff', muted: '#808080' }
  const colorIn = (blocks: Block[], newRows: typeof paint.newRows) => {
    const row = blocks.find(b => b.kind === 'row' && b.id === 'd13')
    if (row?.kind !== 'row') throw new Error('Missing the row')

    return titleColorOf(row, { ...paint, t: colors, newRows })
  }
  const isNew = new Map([['d13', { tab: 'needsYou', shownAt: NOW }]])
  const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' }))

  expect(colorIn(open, isNew)).not.toBe(colorIn(open, new Map()))
  expect(colorIn(askWithUndo, isNew)).toBe(colorIn(open, isNew))
  expect(colorIn(askWithUndo, new Map())).toBe(colorIn(open, new Map()))
})
