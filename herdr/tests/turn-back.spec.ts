import './gpui-stand-in'
import { expect, setSystemTime, test } from 'bun:test'
import { ENTER_FADE_MS, LEAVE_FADE_MS, ROW_STATE_MS, moveMs } from '../../core/view/row-motion'
import { TURN_BACK_CUT_FRAMES, TURN_BACK_CUT_OPACITY } from '../../core/view/turn-back-cut'
import { FRAME_MS, HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import type { Block, RowBlock } from '../src/blocks'

const { framesOf } = await import('./frames')
type Step = import('./frames').Step
const { ALL, NOW, asks, demoScreen, dismissedSession, uiOn } = await import('./fixtures')
const { allOf, openPanel } = await import('./gpui-stand-in')
const { HeldFades } = await import('../src/held-fades')
const { NEXT_FRAME_MS } = await import('../src/block-glide')
const { tabBlocks } = await import('../src/draw')
const { moveRows } = await import('./move-rows')
const { trackedTimes } = await import('../src/tracked-times')
const { NO_TRACKS } = await import('../src/tracks')

const openRow = (blocks: Block[]) => blocks.find((b): b is RowBlock => b.kind === 'row' && b.isSelected)?.id

const cutFrames = (cuts: { at: number }[]) => new Set(cuts.map(c => c.at)).size

const isHeld = (panel: { opacity: number }[]) =>
  panel.some(
    (f, i) =>
      i > 1 &&
      f.opacity > 0.01 &&
      f.opacity < 0.99 &&
      f.opacity === panel[i - 1]?.opacity &&
      f.opacity === panel[i - 2]?.opacity,
  )

test('a row the person opens again while it closes fades its panel from the opacity it shows to full as its space comes to rest, with no hold', () => {
  const open = asks(ALL, 'd11')
  const closes: Step[] = [
    [0, open],
    [0, asks(ALL, 'd11', null, ['d11']), 'input'],
  ]
  for (const backAt of [60, 130, 150, 170, 200, 260, 300]) {
    const frames = framesOf([...closes, [backAt, open, 'input']], 1200)
    const panel = frames.fading.filter(f => f.id === 'panel d11' && f.at > backAt)
    const fullFor = (panel.find(f => f.opacity > 0.99)?.at ?? Infinity) - backAt
    const cuts = frames.cuts.filter(c => c.at > backAt)
    expect({
      backAt,
      risesAtOnce: (panel[2]?.opacity ?? 0) > (panel[0]?.opacity ?? 0),
      rises: panel.every((f, i) => i === 0 || f.opacity >= (panel[i - 1]?.opacity ?? 0)),
      isHeld: isHeld(panel),
      isFullAsSpaceRests: fullFor >= ENTER_FADE_MS - 16 && fullFor <= HEIGHT_SETTLE_MS + 3 * 16,
      isCutTextFaint: cuts.every(c => c.opacity <= TURN_BACK_CUT_OPACITY),
      isCutBrief: cutFrames(cuts) <= TURN_BACK_CUT_FRAMES,
    }).toEqual({
      backAt,
      risesAtOnce: true,
      rises: true,
      isHeld: false,
      isFullAsSpaceRests: true,
      isCutTextFaint: true,
      isCutBrief: true,
    })
    expect(panel.at(-1)?.opacity).toBeCloseTo(1)
  }
  const held = framesOf([...closes, [150, open, 'input']], 900)
  expect(Math.min(...held.heights)).toBeGreaterThan((held.heights[0] ?? 0) - 0.5)
})

test('a fade that eases in holds where a running fade shows for a frame before it starts, and starts at once over a finished one', () => {
  const fades = new HeldFades()
  fades.fade('panel', 1, 0, 0, 0)
  fades.drew()
  fades.fade('panel', 0, LEAVE_FADE_MS, 10, 10)
  fades.drew()
  const takesOver = fades.fade('panel', 1, 400, 70, 70, false, true)
  const nextDrawAt = fades.drew()
  const starts = fades.fade('panel', 1, 400, 70 + NEXT_FRAME_MS, 70 + NEXT_FRAME_MS, false, true)
  fades.drew()
  fades.fade('panel', 0, LEAVE_FADE_MS, 600, 600)
  fades.drew()
  const afterTheFade = fades.fade('panel', 1, 400, 600 + LEAVE_FADE_MS, 600 + LEAVE_FADE_MS, false, true)
  expect({
    takesOver: { isHeld: takesOver.ms === 0, isPartway: takesOver.opacity > 0 && takesOver.opacity < 1 },
    nextDrawAt,
    starts,
    afterTheFade,
  }).toEqual({
    takesOver: { isHeld: true, isPartway: true },
    nextDrawAt: 70 + NEXT_FRAME_MS,
    starts: { opacity: 1, ms: 400, isEasedIn: true },
    afterTheFade: { opacity: 1, ms: 400, isEasedIn: true },
  })
})

test('a row turned back twice, closed again while its space regrows and opened again, fades its panel back to full with no hold', () => {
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
    const cuts = frames.cuts.filter(c => c.at > againAt)
    expect({
      againAt,
      isHeld: isHeld(panel),
      isCutTextFaint: cuts.every(c => c.opacity <= TURN_BACK_CUT_OPACITY),
      isCutBrief: cutFrames(cuts) <= TURN_BACK_CUT_FRAMES,
    }).toEqual({
      againAt,
      isHeld: false,
      isCutTextFaint: true,
      isCutBrief: true,
    })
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

test('a row closed again while its turned-back panel still shows faint shuts its space at once, and holds it while the panel shows more', () => {
  const open = asks(ALL, 'd11')
  const shut = asks(ALL, 'd11', null, ['d11'])
  const timings: [number, number, boolean][] = [
    [200, 260, true],
    [200, 300, true],
    [250, 500, false],
  ]
  for (const [backAt, shutAt, isFaint] of timings) {
    const { heights } = framesOf(
      [
        [0, open],
        [0, shut, 'input'],
        [backAt, open, 'input'],
        [shutAt, shut, 'input'],
      ],
      1400,
    )
    const regrowsAt = heights.findIndex((h, i) => i > 0 && h > (heights[i - 1] ?? h))
    const shutsAt = heights.findIndex((h, i) => i > regrowsAt && h < (heights[i - 1] ?? h))
    const growsForMs = (shutsAt - regrowsAt) * FRAME_MS
    expect({ shutAt, shutsAtOnce: growsForMs <= shutAt - backAt + 2 * FRAME_MS }).toEqual({
      shutAt,
      shutsAtOnce: isFaint,
    })
  }
})

test('a row closed again while its turned-back space is still short holds that space only as long as its shorter fade', () => {
  const open = asks(ALL, 'd11')
  const shut = asks(ALL, 'd11', null, ['d11'])
  const [backAt, shutAt] = [250, 420]
  const { heights } = framesOf(
    [
      [0, open],
      [0, shut, 'input'],
      [backAt, open, 'input'],
      [shutAt, shut, 'input'],
    ],
    1400,
  )
  const regrowsAt = heights.findIndex((h, i) => i > 0 && h > (heights[i - 1] ?? h))
  const shutsAt = heights.findIndex((h, i) => i > regrowsAt && h < (heights[i - 1] ?? h))
  const heldForMs = (shutsAt - regrowsAt) * FRAME_MS - (shutAt - backAt)
  expect(heldForMs).toBeGreaterThan(0)
  expect(heldForMs).toBeLessThan(LEAVE_FADE_MS / 2)
})

test('a click on a closing row’s title turns it back and fades its panel to full at once, as a key does', async () => {
  let at = NOW
  const tick = () => setSystemTime(new Date((at += PRESS_GUARD_MS + 1)))
  const panel = await openPanel()
  try {
    panel.measure(() => ({ width: 300, height: 40 }))
    const rowId = openRow([...panel.panel.drawn.tracks.rows.values()].map(r => r.block))
    const title = () => allOf(panel.paint()).find(n => n.id === `title text ${rowId}`)!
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

test('settled and Undo-reopened rows schedule trackedTimes at moveMs and reach rest at that timestamp', () => {
  const blocks = tabBlocks(demoScreen(), uiOn('needsYou'))
  const row = blocks.find((b): b is RowBlock => b.kind === 'row' && !b.settled && !b.isSelected)!
  const start = moveRows(blocks, NO_TRACKS, NOW, true)
  const settledBlocks = tabBlocks(demoScreen(dismissedSession(row.id, NOW + 10)), uiOn('needsYou'))
  const settling = moveRows(settledBlocks, start.tracks, NOW + 10, false)
  const settledTracked = settling.tracks.rows.get(row.id)!
  const settledTrack = settledTracked.track
  const settleRestAt = settledTrack.since + moveMs(settledTrack)
  expect(moveMs(settledTrack)).toBeGreaterThan(ROW_STATE_MS[settledTrack.state])
  expect(trackedTimes(settledTracked)).toContain(settleRestAt)
  expect(trackedTimes(settledTracked)).not.toContain(settledTrack.since + ROW_STATE_MS[settledTrack.state])
  const settledBefore = moveRows(settledBlocks, settling.tracks, settleRestAt - 1, false)
  expect(settledBefore.motion.get(row.id)?.state).toBe('settling')
  const atSettledRest = moveRows(settledBlocks, settledBefore.tracks, settleRestAt, false)
  expect(atSettledRest.motion.get(row.id)?.state).toBe('settled')
  expect(trackedTimes(atSettledRest.tracks.rows.get(row.id)!)).not.toContain(settleRestAt)

  const reopenAt = settleRestAt + 50
  const reopening = moveRows(blocks, atSettledRest.tracks, reopenAt, false)
  const reopenTracked = reopening.tracks.rows.get(row.id)!
  const reopenTrack = reopenTracked.track
  const openRestAt = reopenTrack.since + moveMs(reopenTrack)
  expect(moveMs(reopenTrack)).toBeGreaterThan(ROW_STATE_MS[reopenTrack.state])
  expect(trackedTimes(reopenTracked)).toContain(openRestAt)
  expect(trackedTimes(reopenTracked)).not.toContain(reopenTrack.since + ROW_STATE_MS[reopenTrack.state])
  const reopenBefore = moveRows(blocks, reopening.tracks, openRestAt - 1, false)
  expect(reopenBefore.motion.get(row.id)?.state).toBe('closing')
  const atOpenRest = moveRows(blocks, reopenBefore.tracks, openRestAt, false)
  expect(atOpenRest.motion.get(row.id)?.state).toBe('closed')
  expect(trackedTimes(atOpenRest.tracks.rows.get(row.id)!)).not.toContain(openRestAt)
})
