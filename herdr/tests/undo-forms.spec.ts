import './gpui-stand-in'
import { expect, test } from 'bun:test'

const { framesOf } = await import('./frames')
const { FRAME_MS } = await import('../../core/view/springs')
const { FAINT_OPACITY, LEAVE_FADE_MS } = await import('../../core/view/row-motion')
const { FIRST_FRAME_AT } = await import('./frame-grid')
type Step = import('./frames').Step
type Block = import('../src/blocks').Block
const { tabBlocks } = await import('../src/draw')
const { CONTROLS_COPY } = await import('../../core/view/row-controls')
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
    const shown = texts.filter(s => s.block === id && s.text === CONTROLS_COPY.more && s.at >= backAt)
    const shownAt = shown.find(s => s.opacity > 0.01)?.at ?? Infinity
    const fullAt = shown.find(s => s.opacity > 0.99)?.at ?? Infinity
    const formFullAt = form.findLast(f => f.opacity < 0.99)?.at ?? -Infinity
    const settledGoneAt =
      texts.findLast(s => s.block === id && s.text === 'Dismissed' && s.opacity > 0.01)?.at ?? -Infinity
    const movedAt =
      FIRST_FRAME_AT + FRAME_MS * heights.findLastIndex((h, i) => Math.abs(h - (heights[i - 1] ?? h)) > 0.5)
    const closes = [100, 250].map(ms =>
      ownCuts(framesOf([...steps, [backAt + ms, closed, 'input']], backAt + 1200, lag).cuts),
    )
    expect({
      isShownBeforeRest: shownAt <= Math.max(movedAt, settledGoneAt + 3 * FRAME_MS + lag, backAt + 2 * FRAME_MS),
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

test.each([8, 16, 64])(
  'a result with more lines than the one Undo took back shows whole when the agent closes the row %i ms after it comes back',
  closedAfter => {
    const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' }))
    const dismissed = tabBlocks(withDismissedAsk('d13', NOW), uiOn('needsYou', { selected: 'd13' }))
    const label = `Answered by the agent: ${'glances stay off while walking '.repeat(6)}`
    const closed = dismissed.map(b =>
      b.kind === 'row' && b.id === 'd13' && b.settled ? { ...b, buttons: [], settled: { ...b.settled, label } } : b,
    )
    const steps: Step[] = [
      [0, open],
      [0, outOn(open, 'd13', 'dismiss', 'Dismiss', 'mark'), 'input'],
      [16, dismissed],
      [32, outOn(dismissed, 'd13', 'undo', 'Undo', 'view'), 'input'],
      [232, open],
      [232 + closedAfter, closed],
    ]
    const { cuts, shown } = framesOf(steps, 1400)
    expect(shown.findLast(s => s.text === label)).toMatchObject({ opacity: 1, share: 1 })
    expect(cuts.filter(c => c.text === label)).toEqual([])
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
      .filter(s => s.block === 'd13' && s.text === CONTROLS_COPY.more && s.at >= backAt)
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

test('a dismissed PR keeps its title where the open PR’s title starts, with its ✕ under the title, and Undo, as big as an answer’s button, where the word Dismissed starts', async () => {
  const { layoutAtRest } = await import('./frames')
  const { dismissedPr } = await import('./fixtures')
  const { resultWordsPt } = await import('../../core/view/response')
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
  const boxOf = (n: Painted) => {
    const box = placed.get(n)
    if (!box) throw new Error('Missing a box in the dismissed PR')
    return box
  }
  const openTitle = open.find(n => n.text === title)
  const dismissedTitle = dismissed.find(n => n.text === title)
  const dismissedMark = dismissed.find(n => n.text === '✕')
  const dismissedLine = dismissed.find(n => n.text === 'Dismissed')
  const undo = dismissed.find(n => n.text === 'Undo')
  if (!openTitle || !dismissedTitle || !dismissedMark || !dismissedLine || !undo)
    throw new Error('Missing the PR’s title, its ✕, its Dismissed line or Undo')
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
  const answerButton = tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' }))
    .flatMap(b => (b.kind === 'row' && b.id === 'd13' ? b.buttons : []))
    .find(b => b.emphasis === 'normal')
  if (!answerButton) throw new Error('Missing the open question’s answer button')
  const answer = columnOf([buttonEl(answerButton, paint)], LINE).kids[0]
  if (!answer) throw new Error('Missing the drawn answer button')
  const sizeOf = ({ style }: Painted) => ({ h: style.h, w: style.w, pl: style.pl, pr: style.pr })

  expect({
    title: leftOf(dismissedTitle),
    mark: leftOf(dismissedMark),
    line: leftOf(dismissedLine),
    undo: leftOf(undo),
    isUndoUnder: boxOf(undo).top >= boxOf(dismissedLine).top + boxOf(dismissedLine).height,
    size: sizeOf(timed),
    fill: { left: fill.style.left ?? 0, width: String(fill.style.w) },
  }).toEqual({
    title: leftOf(openTitle),
    mark: leftOf(openTitle),
    line: leftOf(openTitle) + resultWordsPt('Dismissed', '✕'),
    undo: leftOf(openTitle) + resultWordsPt('Dismissed', '✕'),
    isUndoUnder: true,
    size: sizeOf(answer),
    fill: { left: 0, width: '100%' },
  })
})

const RUNS_OUT_AT = 400
const withUndoUntil = (ms: number) =>
  tabBlocks(withDismissedAsk('d13', NOW), uiOn('needsYou', { selected: 'd13' })).map(b =>
    b.kind === 'row' && b.id === 'd13' ? { ...b, buttons: b.buttons.map(x => ({ ...x, runsOutAt: NOW + ms })) } : b,
  )
const askWithUndo = withUndoUntil(RUNS_OUT_AT)
const askWithoutUndo = askWithUndo.map(b => (b.kind === 'row' && b.id === 'd13' ? { ...b, buttons: [] } : b))
const shownAsItEnds = (last: Step) => {
  const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' }))
  const { shown } = framesOf([[0, open], [0, askWithUndo, 'input'], last], RUNS_OUT_AT + 300, 0, undefined, NOW)
  const opacitiesOf = (text: string) =>
    shown.filter(s => s.block === 'd13' && s.at >= RUNS_OUT_AT && s.text.endsWith(text)).map(s => s.opacity)

  return { undo: opacitiesOf('Undo'), result: opacitiesOf('Dismissed') }
}

test('Undo fades out over a leave’s fade once its time ends, while the result above it stays', () => {
  const { undo, result } = shownAsItEnds([RUNS_OUT_AT, askWithoutUndo])
  const partway = undo.filter(o => o > 0.01 && o < 0.99)
  expect(partway.length).toBeGreaterThanOrEqual(Math.floor(LEAVE_FADE_MS / FRAME_MS) - 1)
  expect(partway).toEqual([...partway].sort((a, b) => b - a))
  expect(undo.at(-1)).toBeCloseTo(0)
  expect(new Set(result)).toEqual(new Set([1]))
})

test('the space of an Undo whose time ends closes in one move once it has faded, and the row’s words hold their place', async () => {
  const { UNDO_LINE_H } = await import('../src/undo-left')
  const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' }))
  const endsAt = 1200
  const steps: Step[] = [
    [0, open],
    [0, withUndoUntil(endsAt), 'input'],
    [endsAt, askWithoutUndo],
  ]
  const { heights, shown, cuts, jumps } = framesOf(steps, endsAt + 900, 0, undefined, NOW)
  const from = Math.ceil((endsAt - FIRST_FRAME_AT) / FRAME_MS)
  const after = heights.slice(from)
  const undoGoneAt = shown.findLast(s => s.block === 'd13' && s.text === 'Undo' && s.opacity > FAINT_OPACITY)?.at ?? 0
  const movesAt = FIRST_FRAME_AT + FRAME_MS * (from + after.findIndex(h => h < (after[0] ?? 0) - 0.5))

  expect({
    closed: (after[0] ?? 0) - (after.at(-1) ?? 0),
    isOneMove: after.every((h, i) => h <= (after[i - 1] ?? h) + 0.01),
    isAfterFade: movesAt > undoGoneAt,
    cuts: cuts.filter(c => c.at >= endsAt && c.text !== 'Undo'),
    jumps,
  }).toEqual({ closed: UNDO_LINE_H, isOneMove: true, isAfterFade: true, cuts: [], jumps: [] })
})

test.each<[string, Step]>([
  ['its row leaves', [RUNS_OUT_AT, askWithUndo.filter(b => b.id !== 'd13')]],
  ['Undo opens its row', [RUNS_OUT_AT, tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' })), 'input']],
])('Undo fades with the result above it when %s as its time ends', (_, last) => {
  const { undo, result } = shownAsItEnds(last)
  expect(undo.some(o => o > 0.01 && o < 0.99)).toBe(true)
  expect(undo).toEqual(result)
})

test('a row’s age keeps the widest age’s room, hidden too, so its title has one width as minutes pass, before a press, after it and after Undo', async () => {
  const { layoutAtRest } = await import('./frames')
  const { widestAgeKey, widestWordKey } = await import('../src/heights')
  const measured = { [widestWordKey('d13')]: 60, [widestAgeKey('d13')]: 24 }
  const ageOf = (blocks: Block[]) => {
    const age = [...layoutAtRest(blocks, measured).placed.keys()].find(n => n.id === 'age d13')
    if (!age) throw new Error('Missing the row’s age')
    return { text: age.text, gap: age.style.ml, room: age.style.minW, isShown: age.style.opacity !== 0 }
  }
  const open = ageOf(tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' })))
  expect(open).toMatchObject({ isShown: true, room: 24 })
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
