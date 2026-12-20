import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { MIN_STEP_PT, STATUS_DEEPEST_DEPTH } from '../../core/view/layout'
import { demoScreen, uiOn } from './fixtures'
import { EDGE, MARK_W, TEXT_X } from '../src/paint-theme'

const { layoutAtRest } = await import('./frames')
const { tabBlocks } = await import('../src/draw')

const NARROW_PANE = 140
const WIDE_PANE = 360

function deepStatusLineAt(paneWidth: number): number {
  const blocks = tabBlocks(demoScreen(), uiOn('overview'))
  const subject = blocks.find(b => b.kind === 'status' && b.depth > 0)
  if (subject === undefined) throw new Error('the demo Status has no nested line')
  const deepened = blocks.map(b => (b === subject ? { ...subject, depth: STATUS_DEEPEST_DEPTH } : b))
  const { placed } = layoutAtRest(deepened, {}, paneWidth - TEXT_X - EDGE)
  const line = [...placed.keys()].find(n => n.id === `indent ${subject.id}`)
  if (line?.style.left === undefined) throw new Error(`the Status line ${subject.id} is not drawn at a nesting`)

  return line.style.left
}

test('a Status line at the deepest nesting steps in less in a narrow pane, so its text keeps a column for whole words', () => {
  expect(deepStatusLineAt(WIDE_PANE)).toBe(STATUS_DEEPEST_DEPTH * MARK_W)
  expect(deepStatusLineAt(NARROW_PANE)).toBe(STATUS_DEEPEST_DEPTH * MIN_STEP_PT)
})
