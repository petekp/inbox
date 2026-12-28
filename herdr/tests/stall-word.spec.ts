import './gpui-stand-in'
import { expect, test } from 'bun:test'
import type { Block } from '../src/blocks'
import { STALL_GAP } from '../../core/view/status-page-parts'
import type { Painted } from './gpui-stand-in'

const { layoutAtRest } = await import('./frames')

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')

test("a Status line's stall word is one item with its name's last word, so it follows that word when the name wraps, and drops below a word that fills its line whole", async () => {
  const { tabBlocks } = await import('../src/draw')
  const { demoScreen, uiOn } = await import('./fixtures')
  const step = tabBlocks(demoScreen(), uiOn('overview')).find(b => b.kind === 'status')
  if (step?.kind !== 'status') throw new Error('the demo draws no step')
  const line: Block = { ...step, name: 'Tune the pinch pressure', stall: { text: 'idle 2d', tone: 'muted' } }
  const { placed } = layoutAtRest([line])
  const row = [...placed.keys()].find(n => n.style.isWrapping === true && textOf(n).startsWith('Tune'))
  if (row === undefined) throw new Error('the step draws its name as no wrapping row')
  const tail = row.kids.at(-1)
  if (tail === undefined) throw new Error('the step draws no words')

  expect(row.kids.slice(0, -1).map(textOf)).toEqual(['Tune\u00a0', 'the\u00a0', 'pinch\u00a0'])
  expect(textOf(tail)).toBe(`pressure${STALL_GAP}idle 2d`)
  expect(tail.style.isWrapping).toBe(true)
})
