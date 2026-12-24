import { expect, test } from 'bun:test'

import type { Block } from '../src/blocks'
import { helpBlocks } from '../src/draw-help'

const tabLines = (blocks: Block[]) =>
  blocks.flatMap(b => (b.kind === 'status' && b.id.startsWith('help tab ') ? [`${b.name}: ${b.does}`] : []))

test('Help lists the Group tab only for a session that has one', () => {
  expect(tabLines(helpBlocks(null, true))).toEqual(['Group: The sessions this one runs, with what waits in each'])
  expect(tabLines(helpBlocks(null, false))).toEqual([])
  expect(helpBlocks(null, false).some(b => b.id === 'help tabs')).toBe(false)
})

const { allOf, columnOf } = await import('./gpui-stand-in')
const { paintOf } = await import('./frame-paint')
const { blockEl } = await import('../src/paint-blocks')
const { Heights } = await import('../src/heights')
const { HeldFades } = await import('../src/held-fades')
const { BoxAims } = await import('../src/box-aims')
const { CONTROL_GAP, HELP_COLUMN, LINE_HEIGHT, helpNameKey } = await import('../src/paint-theme')

const groupHelp = () => helpBlocks(null, true)

const { helpWordKey } = await import('../src/paint-theme')

const wordWidthsOf = (blocks: Block[], width: number) =>
  Object.fromEntries(blocks.flatMap(b => (b.kind === 'status' ? [[helpWordKey(b.id), width]] : [])))

const paintHelp = (widths: Record<string, number>) => {
  const heights = new Heights()
  for (const [id, width] of Object.entries(widths))
    heights.measure(helpNameKey(id), { width, height: LINE_HEIGHT }, 1, true)
  for (const [key, width] of Object.entries(wordWidthsOf(groupHelp(), 40)))
    heights.measure(key, { width, height: LINE_HEIGHT }, 1, true)
  const paint = paintOf(new Map(), heights, () => true, 1_000_000, new Map(), 400, new HeldFades(), new BoxAims())
  const blocks = groupHelp()
  return allOf(
    columnOf(
      blocks.map(b => blockEl(b, paint)),
      '20px',
    ),
  )
}

const GROUP_WORDS = 'The sessions this one runs, with what waits in each'

const columnWidthOf = (nodes: ReturnType<typeof paintHelp>, id: string) => {
  const name = nodes.find(n => n.id === helpNameKey(id))
  if (!name?.parent) throw new Error(`Help drew no name for ${id}`)
  return name.parent.style.w
}

test('the Tabs column fits its name and the usual gap, and Keys keep their column', () => {
  const nodes = paintHelp({ 'help tab Group': 46 })
  expect(columnWidthOf(nodes, 'help tab Group')).toBe(46 + CONTROL_GAP)
  const keyColumn = nodes.find(n => n.text === 'esc')?.parent
  expect(keyColumn?.style.w).toBe(HELP_COLUMN)
})

test('the Tabs words wait unseen until the name in the column has measured', () => {
  const words = (nodes: ReturnType<typeof paintHelp>) => nodes.find(n => n.text === GROUP_WORDS)?.style.opacity
  expect(words(paintHelp({}))).toBe(0)
  expect(words(paintHelp({ 'help tab Group': 46 }))).toBeUndefined()
})

test('a Help column moves its words under its keys when its widest word would not fit beside them', async () => {
  const { layoutAtRest } = await import('./frames')
  const { EDGE, TEXT_X } = await import('../src/paint-theme')
  const blocks = groupHelp()
  const names = { [helpNameKey('help tab Group')]: 46 }
  const tabsColumn = 46 + CONTROL_GAP
  const drawn = (paneWidth: number, wordWidth: number | null) => {
    const words = wordWidth === null ? {} : wordWidthsOf(blocks, wordWidth)
    const placed = [...layoutAtRest(blocks, { ...names, ...words }, paneWidth - TEXT_X - EDGE, true).placed]
    const isCopy = (n: (typeof placed)[number][0]) => n.parent?.id?.startsWith('help word ') === true
    const find = (text: string) => {
      const found = placed.find(([n]) => n.text === text && !isCopy(n))
      if (!found) throw new Error(`Help drew no ${text}`)
      return { node: found[0], top: found[1].top }
    }
    const isUnder = (key: string, words: string) => find(words).top > find(key).top
    return {
      keys: isUnder('j k', 'Select the next or previous row'),
      tabs: isUnder('Group', GROUP_WORDS),
      opacity: find('Select the next or previous row').node.style.opacity,
      keyOpacity: find('j k').node.parent?.style.opacity,
    }
  }
  const narrowRoom = 144 - TEXT_X - EDGE

  const seen = { opacity: undefined, keyOpacity: undefined }
  expect(drawn(144, narrowRoom - HELP_COLUMN + 4)).toEqual({ keys: true, tabs: true, ...seen })
  expect(drawn(144, narrowRoom - HELP_COLUMN)).toEqual({ keys: false, tabs: true, ...seen })
  expect(drawn(300, 300 - TEXT_X - EDGE - tabsColumn)).toEqual({ keys: false, tabs: false, ...seen })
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
