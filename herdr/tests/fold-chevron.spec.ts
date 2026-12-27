import './gpui-stand-in'
import { expect, test } from 'bun:test'
import type { Block } from '../src/blocks'
import { STALL_GAP } from '../../core/view/status-page-parts'
import { allOf } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

const { layoutAtRest } = await import('./frames')

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')

const hasChevron = (n: Painted): boolean =>
  allOf(n).some(k => k.style.isAbsolute === true && k.kids.length === 0 && k.text === null)

test("a Status parent's stall word and chevron are one item with its name's last word, so they follow that word when the name wraps, and drop below a word that fills its line whole", async () => {
  const { tabBlocks } = await import('../src/draw')
  const { demoScreen, uiOn } = await import('./fixtures')
  const parent = tabBlocks(demoScreen(), uiOn('overview')).find(b => b.kind === 'status' && b.fold !== undefined)
  if (parent?.kind !== 'status') throw new Error('the demo draws no Status parent')
  const line: Block = { ...parent, name: 'Tune the pinch pressure', stall: { text: 'idle 2d', tone: 'muted' } }
  const { placed } = layoutAtRest([line])
  const named = [...placed.keys()].find(n => n.id === `fold ${line.id}`)
  if (named === undefined) throw new Error('the parent draws no name line')
  const row = allOf(named).find(n => n.style.isWrapping === true)
  if (row === undefined) throw new Error('the parent draws its name as no wrapping row')
  const tail = row.kids.at(-1)
  if (tail === undefined) throw new Error('the parent draws no words')

  expect(row.kids.slice(0, -1).map(textOf)).toEqual(['Tune\u00a0', 'the\u00a0', 'pinch\u00a0'])
  expect(textOf(tail)).toBe(`pressure${STALL_GAP}idle 2d`)
  expect(hasChevron(tail)).toBe(true)
  expect(tail.style.isWrapping).toBe(true)
})
