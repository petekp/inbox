import './gpui-stand-in'
import { expect, setSystemTime, test } from 'bun:test'
import { ENTER_FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import type { Block, RowBlock } from '../src/blocks'

const { framesOf } = await import('./frames')
type Step = import('./frames').Step
const { ALL, NOW, asks } = await import('./fixtures')
const { allOf, openPanel } = await import('./gpui-stand-in')

const openRow = (blocks: Block[]) => blocks.find((b): b is RowBlock => b.kind === 'row' && b.isSelected)?.id

const isHeld = (panel: { opacity: number }[]) =>
  panel.some((f, i) => i > 0 && f.opacity > 0.01 && f.opacity < 0.99 && f.opacity === panel[i - 1]?.opacity)

test('a row the person opens again while it closes fades its panel from the opacity it shows straight to full, with no hold', () => {
  const open = asks(ALL, 'd11')
  const closes: Step[] = [
    [0, open],
    [0, asks(ALL, 'd11', null, ['d11']), 'input'],
  ]
  for (const backAt of [60, 130, 150, 170, 200, 260, 300]) {
    const frames = framesOf([...closes, [backAt, open, 'input']], 1200)
    const panel = frames.fading.filter(f => f.id === 'panel d11' && f.at > backAt)
    const fullAt = panel.find(f => f.opacity > 0.99)?.at ?? Infinity
    expect({
      backAt,
      shownSecondFrame: (panel[1]?.opacity ?? 0) > 0.02,
      rises: panel.every((f, i) => i === 0 || f.opacity >= (panel[i - 1]?.opacity ?? 0)),
      isHeld: isHeld(panel),
      isFullInTime: fullAt <= backAt + ENTER_FADE_MS + 3 * 16,
    }).toEqual({ backAt, shownSecondFrame: true, rises: true, isHeld: false, isFullInTime: true })
    expect(panel.at(-1)?.opacity).toBeCloseTo(1)
  }
  const held = framesOf([...closes, [150, open, 'input']], 900)
  expect(Math.min(...held.heights)).toBeGreaterThan((held.heights[0] ?? 0) - 0.5)
})

test('a row turned back twice, closed again while its space regrows and opened again, fades its panel straight back to full', () => {
  const open = asks(ALL, 'd11')
  const shut = asks(ALL, 'd11', null, ['d11'])
  const timings: [number, number, number][] = [
    [200, 260, 300],
    [200, 280, 340],
    [180, 240, 290],
    [250, 300, 350],
    [200, 300, 360],
    [200, 260, 450],
  ]
  for (const [backAt, shutAt, againAt] of timings) {
    const frames = framesOf(
      [
        [0, open],
        [0, shut, 'input'],
        [backAt, open, 'input'],
        [shutAt, shut, 'input'],
        [againAt, open, 'input'],
      ],
      1400,
    )
    const panel = frames.fading.filter(f => f.id === 'panel d11' && f.at > againAt)
    expect({ againAt, isHeld: isHeld(panel) }).toEqual({ againAt, isHeld: false })
    expect(panel.at(-1)?.opacity).toBeCloseTo(1)
  }
})

test('a row closed again while its turned-back panel fades in fades the panel out from the opacity it shows, with no step down', () => {
  const open = asks(ALL, 'd11')
  const shut = asks(ALL, 'd11', null, ['d11'])
  const timings: [number, number][] = [
    [200, 260],
    [200, 300],
    [250, 420],
  ]
  for (const [backAt, shutAt] of timings) {
    const frames = framesOf(
      [
        [0, open],
        [0, shut, 'input'],
        [backAt, open, 'input'],
        [shutAt, shut, 'input'],
      ],
      1400,
    )
    const panel = frames.fading.filter(f => f.id === 'panel d11' && f.at >= shutAt - 16)
    const steepest = Math.max(0, ...panel.map((f, i) => (panel[i - 1]?.opacity ?? f.opacity) - f.opacity))
    expect({
      shutAt,
      isDrawnAsCloseStarts: panel.slice(0, 3).every(f => f.opacity > 0),
      isHeld: isHeld(panel),
      hasNoStepDown: steepest < 0.25,
    }).toEqual({ shutAt, isDrawnAsCloseStarts: true, isHeld: false, hasNoStepDown: true })
    expect(panel.at(-1)?.opacity).toBeCloseTo(0)
  }
})

test('a click on a closing row’s title turns it back and fades its panel straight to full at once, as a key does', async () => {
  let at = NOW
  const tick = () => setSystemTime(new Date((at += PRESS_GUARD_MS + 1)))
  const panel = await openPanel()
  try {
    panel.measure(() => ({ width: 300, height: 40 }))
    const rowId = openRow([...panel.panel.tracks.rows.values()].map(r => r.block))
    const title = () => allOf(panel.paint()).find(n => n.id === `title ${rowId}`)!
    tick()
    panel.click(title())
    panel.paint()
    setSystemTime(new Date(at + LEAVE_FADE_MS + 40))
    panel.paint()
    tick()
    panel.click(title())
    const shown = allOf(panel.paint()).find(n => n.id === `panel ${rowId}`)
    expect({ opacity: shown?.style.opacity, delay: shown?.delays.get('opacity') ?? 0 }).toEqual({
      opacity: 1,
      delay: 0,
    })
  } finally {
    setSystemTime(new Date(NOW))
  }
})
