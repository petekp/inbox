import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { allOf, columnOf } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { demoScreen, uiOn } from './fixtures'
import { paintOf } from './frame-paint'
import { Heights } from '../src/heights'
import { HeldFades } from '../src/held-fades'
import { BoxAims } from '../src/box-aims'
import { button } from '../src/blocks'
import { MARK_W } from '../src/paint-theme'

const { layoutAtRest } = await import('./frames')
const { tabBlocks } = await import('../src/draw')
const { buttonsEl } = await import('../src/paint-parts')

const ROW = 'd12'
const RECOMMENDED = `${ROW} 0`
const MARKED = `marked ${RECOMMENDED} Leave it gone (recommended)`
const MARKED_WIDTH = 150

function recommendedButton(room: number, widths: Record<string, number>): Painted {
  const screen = demoScreen()
  const blocks = tabBlocks(screen, uiOn('needsYou', { selected: ROW }))
  const { placed } = layoutAtRest(blocks, widths, room)
  const button = [...placed.keys()].find(n => n.id === `button ${RECOMMENDED}`)
  if (!button) throw new Error(`the recommended answer ${RECOMMENDED} is not drawn`)

  return button
}

const shownText = (n: Painted) =>
  allOf(n)
    .map(k => k.text ?? '')
    .join('')

test('a recommended answer drops "(recommended)" where its whole label would wrap, and keeps it in its name', () => {
  const narrow = recommendedButton(MARKED_WIDTH - 1, { [MARKED]: MARKED_WIDTH })
  expect(shownText(narrow)).toBe('Leave it gone')
  expect(narrow.label).toBe('Leave it gone (recommended)')
})

test('a recommended answer whose whole label fits its line shows "(recommended)"', () => {
  const wide = recommendedButton(MARKED_WIDTH, { [MARKED]: MARKED_WIDTH })
  expect(shownText(wide)).toBe('Leave it gone (recommended)')
})

test('a recommended answer draws without "(recommended)" until its whole label has measured, so it never wraps first', () => {
  expect(shownText(recommendedButton(1000, {}))).toBe('Leave it gone')
})

test('answers whose recommended label would not fit on one line stay stacked, even where the shorter labels fit side by side', () => {
  const widths = { [MARKED]: MARKED_WIDTH, [`answer ${RECOMMENDED}`]: 60, [`answer ${ROW} 1`]: 60 }
  const stacked = recommendedButton(MARKED_WIDTH - 1, widths)
  const sideBySide = recommendedButton(1000, widths)
  expect(shownText(stacked)).toBe('Leave it gone')
  expect(stacked.parent?.kids.some(n => n.id === `button ${ROW} 1`)).toBe(false)
  expect(shownText(sideBySide)).toBe('Leave it gone (recommended)')
  expect(sideBySide.parent?.kids.some(n => n.id === `button ${ROW} 1`)).toBe(true)
})

function lineButtonText(lineWidth: number | null): string {
  const heights = new Heights()
  const p = paintOf(new Map(), heights, () => true, 0, new Map(), undefined, new HeldFades(), new BoxAims())
  const answer = { ...button('k1 opt-0', 'Eight (recommended)', 'primary'), unmarkedLabel: 'Eight' }
  const paint = () => columnOf([buttonsEl([answer, button('k1 reply', 'Reply', 'quiet')], p, MARK_W)], '20px')
  const first = allOf(paint())
  first.find(n => n.id === 'marked k1 opt-0 Eight (recommended)')?.onSize?.({ width: MARKED_WIDTH, height: 0 }, null)
  const line = first.find(n => n.onSize !== null && n.kids.some(k => k.id === 'button k1 opt-0'))
  if (lineWidth !== null) line?.onSize?.({ width: lineWidth, height: 20 }, null)
  const drawn = allOf(paint()).find(n => n.id === 'button k1 opt-0')
  if (!drawn) throw new Error('the recommended answer is not drawn')

  return shownText(drawn)
}

test('a button line drops a recommended answer\'s "(recommended)" where its measured width cannot hold the whole label', () => {
  expect(lineButtonText(MARK_W + MARKED_WIDTH - 1)).toBe('Eight')
  expect(lineButtonText(MARK_W + MARKED_WIDTH)).toBe('Eight (recommended)')
  expect(lineButtonText(null)).toBe('Eight')
})
