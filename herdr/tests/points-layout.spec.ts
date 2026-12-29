import { expect, test } from 'bun:test'

import { thumbWords } from '../src/points-art'
import { layoutOf } from '../src/points-layout'

type Box = { left: number; right: number; bottom: number; top: number }

const WIDTHS = [480, 640, 800, 1024, 1280, 1512, 2560]
const COUNTS = [1, 2, 7, 12]

const pointsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    before: i % 2 === 0 ? { text: '', picture: '/a.png' } : null,
    open: {
      label: 'Open page',
      press: { action: 'open-point', id: 'q', name: `Point ${i}` },
      isOut: false,
      note: null,
    },
  }))

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.bottom < b.top && b.bottom < a.top

test('the words, the strip and the buttons never overlap or leave the band, at any width and number of points', () => {
  for (const width of WIDTHS)
    for (const count of COUNTS) {
      const layout = layoutOf({ width, height: 800 }, { points: pointsOf(count) as never })
      const { caption, middle, controls, thumb, bandHeight, art } = layout
      const boxes: Box[] = [
        { left: 20, right: 20 + caption.width, bottom: caption.bottom, top: caption.bottom + caption.height },
        {
          left: middle.left,
          right: middle.left + middle.width,
          bottom: middle.bottom,
          top: middle.bottom + middle.height,
        },
        {
          left: width - 20 - controls.width,
          right: width - 20,
          bottom: controls.bottom,
          top: controls.bottom + controls.height,
        },
      ]
      const at = `${count} points at ${width}`
      boxes.forEach((box, i) => {
        expect([at, box.left >= 0 && box.right <= width && box.top <= bandHeight]).toEqual([at, true])
        for (const other of boxes.slice(i + 1)) expect([at, overlaps(box, other)]).toEqual([at, false])
      })
      const stripWidth = thumb === null ? 0 : count * thumb.width
      expect([at, stripWidth <= middle.width]).toEqual([at, true])
      expect([at, art.height > 400]).toEqual([at, true])
    }
})

test('a thumbnail without a picture reads the whole name, or as many of its first words as fit', () => {
  const name = 'Refunds until boarding closes'
  expect(thumbWords(name, { width: 76, height: 43 }).lines.join(' ')).toBe(name)
  expect(thumbWords(name, { width: 44, height: 25 }).lines).toEqual(['Refunds', 'until'])
  expect(thumbWords('Accessibility', { width: 44, height: 25 }).lines).toEqual(['Accessibi…'])
})
