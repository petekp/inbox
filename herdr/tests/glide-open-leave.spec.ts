import './gpui-stand-in'
import { expect, setDefaultTimeout, test } from 'bun:test'
import type { Block, RowBlock } from '../src/blocks'

const { Frames, framesOf } = await import('./frames')
const { EDGE, END_SPACE } = await import('../src/paint-theme')
const { LEAVE_FADE_MS } = await import('../../core/view/row-motion')
const { FRAME_MS } = await import('../../core/view/springs')
type Step = import('./frames').Step
const { tabBlocks } = await import('../src/draw')
const { ALL, asks, demoScreen, NOW, uiOn } = await import('./fixtures')
const { NEXT_FRAME_MS } = await import('../src/block-glide')
const { moveRows } = await import('../src/motion')
const { NO_TRACKS } = await import('../src/tracks')
const { closedFoldBlocks } = await import('../src/draw-closed')
type ClosedLineView = import('../../core/view/closed-line').ClosedLineView

setDefaultTimeout(60_000)

function asksIn(order: string[], selected: string | null = null): Block[] {
  const screen = demoScreen()
  const view = screen.view
  const questions = order.flatMap(id => view.needsYou.questions.filter(r => r.id === id))

  return tabBlocks(
    { ...screen, view: { ...view, needsYou: { ...view.needsYou, questions } } },
    uiOn('needsYou', { selected }),
  )
}

const SELECTED_AT = 600
const CLOSED_AT = 1500
const SELECTED_AGAIN_AT = 1560

type Move = 'leaves' | 'moves'

const goes: Record<Move, (selected: string | null) => Block[]> = {
  leaves: selected => asks(['d12'], selected),
  moves: selected => asksIn(['d12', 'd13', 'd11', 'd15'], selected),
}
const listed: Record<Move, (selected: string | null) => Block[]> = {
  leaves: selected => asks(['d11', 'd12'], selected),
  moves: selected => asksIn(ALL, selected),
}

function panelLinesOf(move: Move): Set<string> {
  const textsOf = (blocks: Block[]) =>
    framesOf([[0, blocks]])
      .rest.lines.filter(l => l.block === 'd11')
      .map(l => l.text)
  const closed = new Set(textsOf(listed[move](null)))

  return new Set(textsOf(listed[move]('d11')).filter(text => !closed.has(text)))
}

function opensOf(move: Move, isTurnedBack: boolean): Step[] {
  const selects: Step = [SELECTED_AT, listed[move]('d11'), 'input']
  const turnsBack: Step[] = [
    [CLOSED_AT, listed[move](null), 'input'],
    [SELECTED_AGAIN_AT, listed[move]('d11'), 'input'],
  ]

  return [[0, listed[move](null)], selects, ...(isTurnedBack ? turnsBack : [])]
}

test.each<[Move, number, string]>([
  ['leaves', 616, 'before its panel shows'],
  ['moves', 616, 'before its panel shows'],
  ['leaves', 970, 'while its panel fades in'],
  ['moves', 970, 'while its panel fades in'],
  ['leaves', 1600, 'while its panel fades back in after its close was turned back'],
  ['moves', 1600, 'while its panel fades back in after its close was turned back'],
])(
  'a row the selection opens that %s at %p ms, %s, fades its panel out from where it is, so its growing box cuts no line of it',
  (move, goesAt) => {
    const opens = opensOf(move, goesAt > CLOSED_AT)
    const { shown, cuts } = framesOf([...opens, [goesAt, goes[move]('d11')]], goesAt + 1200)
    const panelLines = panelLinesOf(move)
    const inPanel = (lines: typeof shown) =>
      lines.filter(s => s.block === 'd11' && panelLines.has(s.text) && s.at > SELECTED_AT)
    const keyOf = (s: { at: number; text: string }) => `${s.at} ${s.text}`
    const staying = new Map(inPanel(framesOf(opens, goesAt + 1200).shown).map(s => [keyOf(s), s.opacity]))
    const going = inPanel(shown)
    const leftAt = going.find(s => s.at >= goesAt)?.at ?? Infinity
    const lastOf = new Map<string, number>()
    const offWhereItWas = going.filter(
      s => s.at === leftAt && Math.abs(s.opacity - (staying.get(keyOf(s)) ?? Infinity)) > 0.02,
    )
    const brighter = going.flatMap(s => {
      const before = lastOf.get(s.text)
      lastOf.set(s.text, s.opacity)
      const isBrighterThanStaying = s.at >= leftAt && s.opacity > (staying.get(keyOf(s)) ?? 1) + 0.01
      const brightens = s.at > leftAt && before !== undefined && s.opacity > before + 0.01
      return isBrighterThanStaying || brightens ? [s] : []
    })
    const panelCuts = cuts.filter(c => c.at > SELECTED_AT && c.box.startsWith('panel d11'))
    expect(panelLines.size).toBeGreaterThan(3)
    expect(leftAt - goesAt).toBeLessThan(FRAME_MS)
    expect({ offWhereItWas, brighter, panelCuts }).toEqual({ offWhereItWas: [], brighter: [], panelCuts: [] })
  },
)

test.each([1560, 1600])(
  'a row listed again at %p ms while it leaves fades its panel back in from where it is, with no drop and no wait',
  listedAt => {
    const { shown, cuts } = framesOf(
      [...opensOf('leaves', false), [CLOSED_AT, goes.leaves('d11')], [listedAt, listed.leaves('d11')]],
      listedAt + 1200,
    )
    const panelLines = panelLinesOf('leaves')
    const lastOf = new Map<string, number>()
    const drops = shown.flatMap(s => {
      if (s.block !== 'd11' || !panelLines.has(s.text) || s.at < listedAt) return []
      const before = lastOf.get(s.text)
      lastOf.set(s.text, s.opacity)
      return before !== undefined && s.opacity < before - 0.01 ? [s] : []
    })
    const dimLater = shown.filter(
      s => s.block === 'd11' && panelLines.has(s.text) && s.at >= listedAt + 300 && s.opacity < 0.99,
    )
    const panelCuts = cuts.filter(c => c.at >= listedAt && c.box.startsWith('panel d11'))
    expect(panelLines.size).toBeGreaterThan(3)
    expect({ drops, dimLater, panelCuts }).toEqual({ drops: [], dimLater: [], panelCuts: [] })
  },
)

test.each([
  [650, 700],
  [700, 760],
])(
  'a row that leaves at %p ms while it opens and is listed again at %p ms cuts no line of its panel as its box grows',
  (goneAt, listedAt) => {
    const { cuts } = framesOf(
      [...opensOf('leaves', false), [goneAt, goes.leaves('d11')], [listedAt, listed.leaves('d11')]],
      listedAt + 1200,
    )
    const panelCuts = cuts.filter(c => c.at >= listedAt && c.box.startsWith('panel d11'))
    expect(panelCuts).toEqual([])
  },
)

const closedPr = (n: number): ClosedLineView => ({
  id: `pr:acme/app#${n}`,
  title: `#${n} Work ${n}`,
  at: n,
  mark: { text: '✕', isRunning: false },
  outcome: 'Dismissed',
  isFailed: false,
  action: { label: 'Reopen', press: { action: 'pr-undo', ref: `acme/app#${n}` } },
  isUndoOfRefusal: false,
  sessionKey: null,
})

test('an open Closed fold counts a line that leaves until the line has gone, so the count never drops under a line that shows', () => {
  const ui = { unfolded: ['pr' as const], closedAll: ['pr' as const] }
  const listed = (numbers: number[]) => closedFoldBlocks('pr', numbers.map(closedPr), new Set(), ui, 10)
  const leaving = closedPr(1).id
  let tracks = moveRows(listed([1, 2, 3]), NO_TRACKS, 0, true).tracks
  const frames: { fold: string | undefined; isLineDrawn: boolean }[] = []
  for (let now = 1000; now < 2500; now += FRAME_MS) {
    const moved = moveRows(listed([2, 3]), tracks, now, false, now === 1000)
    tracks = moved.tracks
    frames.push({
      fold: moved.blocks.find(b => b.kind === 'fold')?.text,
      isLineDrawn: moved.blocks.some(b => b.id === `closed ${leaving}`),
    })
  }
  const lastDrawn = frames.findLastIndex(f => f.isLineDrawn)
  expect(lastDrawn).toBeGreaterThan(0)
  expect(lastDrawn).toBeLessThan(frames.length - 1)
  expect(frames.slice(0, lastDrawn + 1).every(f => f.fold === '3 closed')).toBe(true)
  expect(frames.slice(lastDrawn + 1).every(f => f.fold === '2 closed')).toBe(true)
})

test('a block replaced by the person’s field holds no space for entering rows on the following draw', () => {
  const screen = demoScreen()
  const base = tabBlocks(screen, uiOn('needsYou'))
  const first = moveRows(base, NO_TRACKS, NOW, true)
  const gone = base.find((b): b is RowBlock => b.kind === 'row')!
  const withField: Block[] = [
    { kind: 'field', id: 'f1', field: { rowId: 'f1', buttons: [] }, isAtEdge: false },
    ...base.filter(b => b.id !== gone.id),
  ]
  const replaced = moveRows(withField, first.tracks, NOW + 1, false, true)
  expect(replaced.tracks.rows.get(gone.id)?.glide).toMatchObject({ fadeMs: 0 })
  const withEnter: Block[] = [...withField, { ...gone, id: `${gone.id}-new` }]
  const next = moveRows(withEnter, replaced.tracks, NOW + 2, false)
  expect(next.tracks.rows.get(`${gone.id}-new`)?.glide?.opensAt).toBe(NOW + 2 + NEXT_FRAME_MS)
})

const WINDOW = 200
const FOLD_AT = 800
const lineOf = (id: string): Block => ({ kind: 'line', id, text: id, under: null, buttons: [], feedback: null })
const linesOf = (name: string, count: number) => Array.from({ length: count }, (_, i) => lineOf(`${name} ${i}`))
const ABOVE = linesOf('above', 12)
const FOLDING = linesOf('folding', 60)

function foldInWindow(
  below: Block[],
  yOf: (last: number, topOf: (id: string) => number) => number,
  reopensAt = Infinity,
) {
  const frames = new Frames(0)
  const listAt = () => EDGE + (frames.listHeights.at(-1) ?? 0) + END_SPACE
  const topOf = (id: string) => EDGE + (frames.shown.findLast(s => s.block === id)?.top ?? NaN)
  const window = { y: 0, height: WINDOW }
  const seen: { at: number; tops: Map<string, number> }[] = []
  for (let at = 0; at < FOLD_AT + 1_500; at += FRAME_MS) {
    const isFolded = at >= FOLD_AT && at < reopensAt
    const isPress = [FOLD_AT, reopensAt].some(press => at >= press && at < press + FRAME_MS)
    if (at < FOLD_AT) window.y = yOf(listAt() - WINDOW, topOf)
    frames.window = window
    const already = frames.shown.length
    frames.draw([...ABOVE, ...(isFolded ? [] : FOLDING), ...below], 1_000_000 + at, isPress)
    window.y = Math.max(0, Math.min(window.y, listAt() - WINDOW))
    const inWindow = frames.shown.slice(already).flatMap(s => {
      const top = EDGE + s.top - window.y
      return s.opacity > 0.5 && s.share > 0 && top + s.height > EDGE && top < WINDOW - END_SPACE
        ? [[s.block, top] as const]
        : []
    })
    seen.push({ at: at - FOLD_AT, tops: new Map(inWindow) })
  }

  return seen
}

test('folding a section taller than the window shows the rows above it as soon as the section has faded, and pressing again brings it back', () => {
  const HALF_FADED = LEAVE_FADE_MS / 2
  const isEmptyLong = (seen: ReturnType<typeof foldInWindow>) =>
    seen.filter(s => s.at > LEAVE_FADE_MS + 2 * FRAME_MS && s.tops.size === 0).map(s => s.at)
  const fromEnd = foldInWindow([], last => last)
  expect(fromEnd.find(s => s.at < HALF_FADED && s.at >= 0)?.tops.has('folding 59')).toBe(true)
  expect(isEmptyLong(fromEnd)).toEqual([])
  expect([...(fromEnd.at(-1)?.tops.keys() ?? [])]).toContain('above 11')

  const reopened = foldInWindow([], last => last, FOLD_AT + 208)
  expect(isEmptyLong(reopened)).toEqual([])
  expect([...(reopened.at(-1)?.tops.keys() ?? [])]).toContain('folding 0')
})

test('folding a section whose rows above are in the window only slides those down, and leaves them still when rows below fill the window', () => {
  const stepsOf = (seen: ReturnType<typeof foldInWindow>) => {
    const tops = seen.filter(s => s.at >= 0).map(s => s.tops.get('above 11') ?? NaN)
    return tops.slice(1).map((top, i) => top - (tops[i] ?? NaN))
  }
  const toLastAbove = (_: number, topOf: (id: string) => number) => topOf('above 11') - EDGE - 10
  const alone = stepsOf(foldInWindow([], toLastAbove))
  expect(alone.every(step => step >= 0 && step < WINDOW / 4)).toBe(true)
  expect(alone.some(step => step > 0)).toBe(true)
  expect(stepsOf(foldInWindow(linesOf('below', 30), toLastAbove)).filter(step => Math.abs(step) > 0.01)).toEqual([])
})
