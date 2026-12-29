import { expect, test } from 'bun:test'
import { contrastRatio, SELECTED_FILL_CONTRAST, STATE_FILL_CONTRAST } from '../../core/view/tones'
import { DARK_INK, LIGHT_INK } from '../src/paint-points-art'
import { pillFills } from '../src/paint-points-parts'
import type { Color } from '../src/paint-points-parts'
import type { Theme } from '../src/paint-theme'
import {
  filledHoverOf,
  filledPressedOf,
  flatten,
  hoverFillOf,
  pressedFillOf,
  pressedOverOf,
  selectedFillOf,
} from '../src/paint-theme'

type Fills = Pick<Theme, 'background' | 'foreground' | 'raised' | 'hover' | 'selected' | 'solid'>
const dark = (background: Fills['background'], raised: Fills['raised']): Fills => ({
  background,
  raised,
  foreground: '#eeeeef',
  solid: '#eeeeef',
  hover: '#ffffff0e',
  selected: '#ffffff17',
})
const THEMES: Record<string, Fills> = {
  graphite: dark('#17191d', '#2c2e31'),
  ink: dark('#111720', '#262c34'),
  moss: dark('#151c19', '#2a302e'),
  'atom-one-dark': dark('#21252b', '#35393e'),
  'tokyo-night': dark('#1a1b26', '#2f303a'),
  paper: {
    background: '#ffffff',
    raised: '#f6f6f6',
    foreground: '#1b1b1e',
    solid: '#1b1b1e',
    hover: '#0000000c',
    selected: '#00000012',
  },
  'a theme with a strong opaque hover': { ...dark('#1a1b26', '#2f303a'), hover: '#5a5c70', selected: '#70728a' },
}
const LEAST_SEEN_STEP = 1.03

test.each(Object.entries(THEMES))(
  '%s keeps every hover, held and selected fill within the shared limits',
  (_, fills) => {
    const t = fills as Theme
    const page = t.background
    const { hoverMax, heldMax, step } = STATE_FILL_CONTRAST
    const hover = flatten(hoverFillOf(t), page)
    const held = flatten(pressedFillOf(t), page)
    const selected = flatten(selectedFillOf(t), page)
    expect(contrastRatio(selected, page)).toBeLessThanOrEqual(SELECTED_FILL_CONTRAST.max)
    expect(contrastRatio(hover, page)).toBeLessThanOrEqual(hoverMax)
    expect(contrastRatio(held, page)).toBeLessThanOrEqual(heldMax)
    expect(contrastRatio(held, hover)).toBeGreaterThanOrEqual(LEAST_SEEN_STEP)
    expect(contrastRatio(filledHoverOf(t), t.solid)).toBeLessThanOrEqual(hoverMax)
    expect(contrastRatio(filledPressedOf(t), t.solid)).toBeLessThanOrEqual(heldMax)
    for (const rest of [selected, t.raised]) {
      const heldOver = contrastRatio(pressedOverOf(t, rest), rest)
      expect(heldOver).toBeLessThanOrEqual(step)
      expect(heldOver).toBeGreaterThanOrEqual(LEAST_SEEN_STEP)
    }
  },
)

test('a theme’s own fills draw as they are when they are within the limits', () => {
  const t = THEMES.graphite as Theme
  expect(hoverFillOf(t)).toBe(t.hover)
  expect(selectedFillOf(t)).toBe(t.selected)
})

const PAPERS: [Color, Color][] = [
  ['#000000', LIGHT_INK],
  ['#0f2a33', LIGHT_INK],
  ['#5c5c5c', LIGHT_INK],
  ['#8a8a8a', DARK_INK],
  ['#f6f1e7', DARK_INK],
  ['#ffffff', DARK_INK],
  ['#17191d', '#52c98f'],
  ['#ffffff', '#1f8a5b'],
]

test.each(PAPERS)('a button of the points page over %s keeps its fills within the shared limits', (paper, ink) => {
  const { hoverMax, heldMax, step } = STATE_FILL_CONTRAST
  for (const isFilled of [false, true]) {
    const { rest, hover, held } = pillFills({ ink, paper }, isFilled, false)
    expect(contrastRatio(hover, rest)).toBeLessThanOrEqual(hoverMax)
    expect(contrastRatio(held, rest)).toBeLessThanOrEqual(heldMax)
    expect(contrastRatio(held, hover)).toBeGreaterThan(1)
  }
  const on = pillFills({ ink, paper }, false, true)
  expect(contrastRatio(on.rest, paper)).toBeLessThanOrEqual(heldMax)
  expect(contrastRatio(on.held, on.rest)).toBeLessThanOrEqual(step)
  expect(contrastRatio(on.held, on.rest)).toBeGreaterThanOrEqual(LEAST_SEEN_STEP)
})
