import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { BUTTON_BORDER_PT } from '../../core/view/layout'
import { SETTLED_MS } from '../../core/view/timing'
import { button } from '../src/blocks'
import type { Block, RowBlock } from '../src/blocks'
import type { TimeLeft } from '../src/time-left'
import { columnOf } from './gpui-stand-in'
import { NOW, demoScreen, dismissedPr, uiOn } from './fixtures'

const { tabBlocks } = await import('../src/draw')
const { timeLeftEl } = await import('../src/paint-timer')
const { TIME_LEFT_STEP_MS, timeLeftDraws, timeLeftNextAt, timeLeftShare } = await import('../src/time-left')
const { LINE } = await import('../src/paint-theme')

const BUTTON_W = 64
const FILL_W = BUTTON_W - 2 * BUTTON_BORDER_PT
const theme = new Proxy({}, { get: () => '#808080' }) as never
const rowOf = (blocks: Block[]) => blocks.find((b): b is RowBlock => b.kind === 'row')!

test('every draw sets an emptying Undo fill near the share its clock leaves, so a fill on a new element shows its time', () => {
  const runsOutAt = NOW + SETTLED_MS
  const undo = { ...button('d8 undo', 'Undo', 'normal'), runsOutAt }
  const row = { ...rowOf(tabBlocks(demoScreen(), uiOn('needsYou'))), buttons: [undo] }
  let drawn: ReadonlyMap<string, TimeLeft> = new Map()
  const draws = [0, 16, 40, 2560, 4900, 5000].map(after => {
    const now = NOW + after
    drawn = timeLeftDraws([row], drawn, now)
    const left = drawn.get('d8 undo')!
    const fill = columnOf([timeLeftEl('d8 undo', left, runsOutAt, now, theme, BUTTON_W)], LINE).kids[0]!
    const behind = timeLeftShare(runsOutAt, now) * FILL_W - (fill.style.w ?? 0)
    const glideMs = fill.transitions.get('width') ?? 0

    return {
      after,
      isNearClock: behind >= 0 && behind <= (TIME_LEFT_STEP_MS / SETTLED_MS) * FILL_W,
      isShown: runsOutAt - now <= TIME_LEFT_STEP_MS || (fill.style.w ?? 0) > 0,
      endsInTime: now + glideMs <= runsOutAt,
    }
  })
  for (const d of draws) expect(d).toEqual({ after: d.after, isNearClock: true, isShown: true, endsInTime: true })
})

test('the look draws again while a dismissed PR’s Undo fill empties, and when its time runs out', () => {
  const ref = 'acme/visor#29'
  const { blocks } = dismissedPr(ref)
  const runsOutAt = NOW - 500 + SETTLED_MS
  const undo = blocks.flatMap(b => (b.kind === 'row' ? b.buttons : [])).find(b => b.runsOutAt !== undefined)
  expect(undo?.runsOutAt).toBe(runsOutAt)
  const next = timeLeftNextAt(blocks, NOW)
  expect(next !== null && next > NOW && next <= NOW + TIME_LEFT_STEP_MS).toBe(true)
  expect(timeLeftNextAt(blocks, runsOutAt - 10)).toBe(runsOutAt)
  expect(timeLeftNextAt(blocks, runsOutAt)).toBeNull()
})

test('an Undo’s emptying fill narrows in points once its button measures, since GPUI glides only points', async () => {
  const { buttonEl } = await import('../src/paint-parts')
  const { paintOf } = await import('./frame-paint')
  const { Heights } = await import('../src/heights')
  const { HeldFades } = await import('../src/held-fades')
  const { BoxAims } = await import('../src/box-aims')
  const undo = dismissedPr('acme/visor#29')
    .blocks.flatMap(b => (b.kind === 'row' ? b.buttons : []))
    .find(b => b.runsOutAt !== undefined)
  if (!undo?.runsOutAt) throw new Error('Missing the dismissed PR’s Undo')
  const runsOutAt = undo.runsOutAt
  const heights = new Heights()
  const paint = {
    ...paintOf(new Map(), heights, () => true, NOW, new Map(), undefined, new HeldFades(), new BoxAims()),
    timeLeft: new Map([[undo.id, { is: 'emptying' as const }]]),
  }
  const draw = () => columnOf([buttonEl(undo, paint)], LINE).kids[0]
  draw()?.onSize?.({ width: BUTTON_W, height: 28 }, {})
  const fill = draw()?.kids.find(k => k.id?.startsWith('time left'))
  if (!fill) throw new Error('Missing the Undo’s time-left fill')
  const width = fill.style.w
  const behind = typeof width === 'number' ? timeLeftShare(runsOutAt, NOW) * FILL_W - width : null

  expect({
    isInPoints: typeof width === 'number',
    isNearClock: behind !== null && behind >= 0 && behind <= (TIME_LEFT_STEP_MS / SETTLED_MS) * FILL_W,
    glides: (fill.transitions.get('width') ?? 0) > 0,
  }).toEqual({ isInPoints: true, isNearClock: true, glides: true })
})
