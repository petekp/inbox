import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { allOf } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { demoScreen, uiOn } from './fixtures'
import { MARK_W } from '../src/paint-theme'
import { openRowColumns } from '../../core/view/layout'

const { layoutAtRest } = await import('./frames')
const { tabBlocks } = await import('../src/draw')

const ROW = 'd12'
const RECOMMENDED = `${ROW} 0`
const MARKED = `marked ${RECOMMENDED} Leave it gone (recommended)`
const MARKED_WIDTH = 200
const FITS = MARKED_WIDTH + openRowColumns(MARKED_WIDTH * 2).step

function recommendedButton(room: number, widths: Record<string, number>): Painted {
  const screen = demoScreen()
  const blocks = tabBlocks(screen, uiOn('needsYou', { selected: ROW }))
  const { placed } = layoutAtRest(blocks, widths, room)
  const button = [...placed.keys()].find(n => n.id === `button ${RECOMMENDED}`)
  if (!button) throw new Error(`the recommended answer ${RECOMMENDED} is not drawn`)

  return button
}

const holdsSecondAnswer = (first: Painted) =>
  first.parent?.parent?.kids.some(guard => guard.kids.some(n => n.id === `button ${ROW} 1`))

const shownText = (n: Painted) =>
  allOf(n)
    .map(k => k.text ?? '')
    .join('')

test('a recommended answer drops "(recommended)" where its whole label would wrap, and keeps it in its name', () => {
  const narrow = recommendedButton(FITS - 1, { [MARKED]: MARKED_WIDTH })
  expect(shownText(narrow)).toBe('Leave it gone')
  expect(narrow.label).toBe('Leave it gone (recommended)')
})

test('a recommended answer whose whole label fits its line shows "(recommended)"', () => {
  const wide = recommendedButton(FITS, { [MARKED]: MARKED_WIDTH })
  expect(shownText(wide)).toBe('Leave it gone (recommended)')
})

test('answers side by side show "(recommended)" before the whole label has measured, since they never wrap', () => {
  expect(shownText(recommendedButton(1000, {}))).toBe('Leave it gone (recommended)')
})

test('a stacked recommended answer draws without "(recommended)" until its whole label has measured, so it never wraps first', () => {
  const stacked = recommendedButton(1000, { [`answer ${RECOMMENDED}`]: 60, [`answer ${ROW} 1`]: 2000 })
  expect(holdsSecondAnswer(stacked)).toBe(false)
  expect(shownText(stacked)).toBe('Leave it gone')
})

test('answers whose recommended label would not fit on one line stay stacked, even where the shorter labels fit side by side', () => {
  const widths = { [MARKED]: MARKED_WIDTH, [`answer ${RECOMMENDED}`]: 60, [`answer ${ROW} 1`]: 60 }
  const stacked = recommendedButton(FITS - 1, widths)
  const sideBySide = recommendedButton(1000, widths)
  expect(shownText(stacked)).toBe('Leave it gone')
  expect(holdsSecondAnswer(stacked)).toBe(false)
  expect(shownText(sideBySide)).toBe('Leave it gone (recommended)')
  expect(holdsSecondAnswer(sideBySide)).toBe(true)
})

function nestedAnswerText(depth: number, room: number): string {
  const blocks = tabBlocks(demoScreen(), uiOn('needsYou', { selected: ROW })).map(b => {
    if (b.kind !== 'row' || b.id !== ROW) return b
    const { sideBySide, connector, ...row } = b
    const body = row.body.filter(l => l.optionIds === undefined && !l.isOptionNote)
    return { ...row, depth, body, buttons: row.buttons.map(({ isOption, ...x }) => x) }
  })
  const { placed } = layoutAtRest(blocks, { [MARKED]: MARKED_WIDTH }, room)
  const drawn = [...placed.keys()].find(n => n.id === `button ${RECOMMENDED}`)
  if (!drawn) throw new Error(`the recommended answer ${RECOMMENDED} is not drawn`)

  return shownText(drawn)
}

test("a nested row's button line gives a recommended answer less room than a top-level row's", () => {
  expect(nestedAnswerText(0, MARKED_WIDTH)).toBe('Leave it gone (recommended)')
  expect(nestedAnswerText(0, MARKED_WIDTH - 1)).toBe('Leave it gone')
  expect(nestedAnswerText(2, MARKED_WIDTH + 2 * MARK_W)).toBe('Leave it gone (recommended)')
  expect(nestedAnswerText(2, MARKED_WIDTH + 2 * MARK_W - 1)).toBe('Leave it gone')
})
