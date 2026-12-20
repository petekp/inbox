import './gpui-stand-in'
import { expect, test } from 'bun:test'
import type { Block } from '../src/blocks'
import { allOf } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

const { layoutAtRest } = await import('./frames')

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')

function wrappedItemsOf(fold: Block): Painted[] {
  const { placed } = layoutAtRest([fold])
  const line = [...placed.keys()].find(n => n.id === `fold press ${fold.id}`)
  if (line === undefined) throw new Error(`the fold ${fold.id} is not drawn`)
  const row = allOf(line).find(n => n.style.isWrapping === true)
  if (row === undefined) throw new Error(`the fold ${fold.id} draws its name as no wrapping row`)

  return row.kids
}

const hasChevron = (n: Painted): boolean =>
  allOf(n).some(k => k.style.isAbsolute === true && k.kids.length === 0 && k.text === null)

test("a done milestone's chevron is one item with its name's last word, so it follows that word when the name wraps", () => {
  const items = wrappedItemsOf({
    kind: 'fold',
    id: 'm1',
    depth: 0,
    text: 'Ship the narrow layout fix',
    isOpen: false,
    change: { toggleFold: 'm1' },
    level: 'faint',
  })
  const tail = items.at(-1)
  if (tail === undefined) throw new Error('the fold draws no words')

  expect(items.slice(0, -1).map(textOf)).toEqual(['Ship\u00a0', 'the\u00a0', 'narrow\u00a0', 'layout\u00a0'])
  expect(items.slice(0, -1).some(hasChevron)).toBe(false)
  expect(textOf(tail)).toBe('fix')
  expect(hasChevron(tail)).toBe(true)
})

test("Other work's chevron is one item with its last count, so it follows that count when the counts wrap", () => {
  const items = wrappedItemsOf({
    kind: 'fold',
    id: 'counts',
    depth: 0,
    text: 'Other work: 2 done, 1 waiting',
    isOpen: false,
    change: { toggleFold: 'counts' },
    counts: {
      label: 'Other work',
      items: [
        { mark: { text: '✓', tone: 'done', isRunning: false }, text: '2' },
        { mark: { text: '◇', tone: 'working', isRunning: false }, text: '1' },
      ],
    },
  })
  const tail = items.at(-1)
  if (tail === undefined) throw new Error('the counts draw no parts')

  expect(textOf(tail)).toContain('1')
  expect(hasChevron(tail)).toBe(true)
  expect(items.slice(0, -1).some(hasChevron)).toBe(false)
})
