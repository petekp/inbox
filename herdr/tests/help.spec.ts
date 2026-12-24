import { expect, test } from 'bun:test'

import { helpBlocks } from '../src/draw-help'
import { helpWordKey } from '../src/paint-theme'
import { allOf } from './gpui-stand-in'

test('Help moves its words under its keys when its widest word would not fit beside them', async () => {
  const { layoutAtRest } = await import('./frames')
  const { EDGE, HELP_COLUMN, TEXT_X } = await import('../src/paint-theme')
  const blocks = helpBlocks(null)
  const wordWidthsOf = (width: number) =>
    Object.fromEntries(blocks.flatMap(b => (b.kind === 'status' ? [[helpWordKey(b.id), width]] : [])))
  const drawn = (paneWidth: number, wordWidth: number | null) => {
    const words = wordWidth === null ? {} : wordWidthsOf(wordWidth)
    const placed = [...layoutAtRest(blocks, words, paneWidth - TEXT_X - EDGE, true).placed]
    const isCopy = (n: (typeof placed)[number][0]) => n.parent?.id?.startsWith('help word ') === true
    const find = (text: string) => {
      const found = placed.find(([n]) => n.text === text && !isCopy(n))
      if (!found) throw new Error(`Help drew no ${text}`)
      return { node: found[0], top: found[1].top }
    }
    const does = find('Select the next or previous row')
    return {
      isUnder: does.top > find('j k').top,
      opacity: does.node.style.opacity,
      keyOpacity: find('j k').node.parent?.style.opacity,
    }
  }
  const narrowRoom = 144 - TEXT_X - EDGE

  const seen = { opacity: undefined, keyOpacity: undefined }
  expect(drawn(144, narrowRoom - HELP_COLUMN + 4)).toEqual({ isUnder: true, ...seen })
  expect(drawn(144, narrowRoom - HELP_COLUMN)).toEqual({ isUnder: false, ...seen })
  expect(drawn(144, null)).toMatchObject({ opacity: 0, keyOpacity: 0 })
})

test('a Help line asks for its own next frame when its width first arrives, and not again', async () => {
  const { openPanel } = await import('./gpui-stand-in')
  const panel = await openPanel()
  panel.press('?')
  const copy = allOf(panel.paint()).find(n => n.id?.startsWith('help word '))
  if (!copy) throw new Error('Help drew no copy of its words')
  let asked = 0
  const row = { notify: () => (asked += 1) }
  copy.onSize?.({ width: 40, height: 0 }, row)
  copy.onSize?.({ width: 44, height: 0 }, row)
  expect(asked).toBe(1)
})
