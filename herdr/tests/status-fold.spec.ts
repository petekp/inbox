import { expect, test } from 'bun:test'

import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { stepBlockSwap, swapDrawn } from '../src/block-swap'
import { button } from '../src/blocks'
import { tabBlocks } from '../src/draw'
import type { SinceBlock } from '../src/since-block'
import { NO_TRACKS } from '../src/tracks'
import { NOW, demoScreen, uiOn } from './fixtures'
import { moveRows } from './move-rows'

test('a fold’s lines enter shut and open at the next draw, and a shut fold fades them out, then shuts them', () => {
  const boxesOf = (moved: ReturnType<typeof moveRows>) => lines.map(id => moved.motion.get(id)?.box ?? null)
  const shut = tabBlocks(demoScreen(), uiOn('overview'))
  const open = tabBlocks(demoScreen(), uiOn('overview', { statusUnfolded: ['steps-done'] }))
  const lines = open.filter(b => !shut.some(x => x.id === b.id)).map(b => b.id)
  expect(lines.length).toBeGreaterThan(0)
  const rest = moveRows(shut, NO_TRACKS, NOW, true)
  const start = moveRows(open, rest.tracks, NOW + 1, false)
  const next = moveRows(open, start.tracks, NOW + 17, false)
  const back = moveRows(shut, next.tracks, NOW + 50, false)
  const gone = moveRows(shut, back.tracks, NOW + 50 + LEAVE_FADE_MS, false)
  expect(boxesOf(start).every(b => b === 'shut')).toBe(true)
  expect(boxesOf(next).every(b => b === 'open')).toBe(true)
  expect(lines.map(id => back.motion.get(id)?.isShown)).toEqual(lines.map(() => false))
  expect(boxesOf(gone).every(b => b === 'shut')).toBe(true)
  expect(gone.blocks.filter(b => lines.includes(b.id)).length).toBe(lines.length)
})

test('a press that shuts the note about an absence fades its text out before the note loses its height', () => {
  const toggle = button('note toggle', 'While you were away', 'quiet', { is: 'view', change: { toggleFold: 'n' } })
  const open: SinceBlock = {
    kind: 'since',
    id: 'note',
    title: 'While you were away',
    isAtText: false,
    isOpen: true,
    toggle,
    sentences: [
      { id: 'said-1', mark: { text: '✓', tone: 'success', isRunning: false }, text: 'Sync keeps every edit.' },
    ],
    later: null,
    decidedTitle: null,
    decided: [],
  }
  const shut: SinceBlock = { ...open, isOpen: false, sentences: [] }
  const start = stepBlockSwap(null, open, shut, NOW, true, true, 80)
  const drawn = swapDrawn(start, shut)
  const after = stepBlockSwap(start, shut, shut, NOW + 1000, true, false, 80)

  expect(drawn).toEqual({ ...shut, sentences: open.sentences })
  expect(swapDrawn(after, shut)).toEqual(shut)
})
