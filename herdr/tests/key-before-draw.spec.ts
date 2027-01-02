import './gpui-stand-in'
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'

import { SETTLED_MS } from '../../core/view/timing'
import { isKeyStop, type Block, type RowBlock } from '../src/blocks'
import { showEveryOther } from './agents'
import { NOW } from './fixtures'
import { focusTerminal, setExtraTerminals, writtenFiles } from './gpui-stand-in'
import { PAGES, drawn, nodeIn, openAsFirstShown, openOn, pressesSent, type PageOn, type Panel } from './stopped-draws'

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))

beforeEach(() => {
  later(SETTLED_MS)
  writtenFiles.length = 0
})
afterEach(() => {
  setExtraTerminals([])
  focusTerminal('t1')
})

const isRow = (b: Block): b is RowBlock => b.kind === 'row' && b.isSelectable === true
const rowsOn = (panel: Panel) => panel.panel.blocks.filter(isRow)
const stopsOn = (panel: Panel) => panel.panel.blocks.filter(isKeyStop)
const selectedAt = (panel: Panel) => stopsOn(panel).findIndex(b => b.isSelected)
const pressAll = (panel: Panel, keys: string[]) => {
  const { root } = drawn(panel)
  for (const key of keys) panel.press(key, root)
}
const drawnLater = (panel: Panel) => {
  later(1_000)
  drawn(panel)
  later(1_000)
  drawn(panel)
}
const openAtFirstRow = async (on: PageOn, open = openOn) => {
  const panel = await open(on)
  if (selectedAt(panel) === -1) pressAll(panel, ['j'])
  drawnLater(panel)
  expect(rowsOn(panel)[0]?.isSelected).toBe(true)
  return panel
}
const placeOf = (panel: Panel) => {
  const { pages } = panel.panel
  return { page: pages.top.is, tab: pages.list ? 'list' : pages.page.ui.tab, isHelpShown: pages.isHelpShown }
}

const SECOND_ROWS: Record<PageOn, string> = { session: 'd12', all: 'd11', coordinator: 'd12' }
const pageOf = (page: PageOn) => PAGES.filter(p => p.on === page)
const SHOWN = [
  ...PAGES.map(p => ({ ...p, open: openOn })),
  ...pageOf('all').map(p => ({ ...p, name: `${p.name} as it first shows`, open: openAsFirstShown })),
]

for (const { name, on, idOf, open } of SHOWN) {
  test(`an answer key right after j on ${name} answers nothing until the new row shows`, async () => {
    const panel = await openAtFirstRow(on, open)
    showEveryOther(panel)
    drawnLater(panel)
    pressAll(panel, ['j', 'b'])
    await panel.settle()
    expect(pressesSent()).toEqual([])
    drawnLater(panel)
    const id = SECOND_ROWS[on]
    expect(rowsOn(panel)[1]).toMatchObject({ id: idOf(id), isSelected: true })
    pressAll(panel, ['b'])
    await panel.settle()

    expect(pressesSent()).toMatchObject([{ press: { action: 'answer', id } }])
  })

  test(`every j before a draw of ${name} moves to the next row or header`, async () => {
    const panel = await openAtFirstRow(on, open)
    const { length } = stopsOn(panel)
    const first = selectedAt(panel)
    pressAll(panel, ['j', 'j'])
    drawnLater(panel)
    expect(selectedAt(panel)).toBe(first + 2)
    pressAll(panel, Array<string>(length + 1).fill('j'))
    drawnLater(panel)
    expect(selectedAt(panel)).toBe((first + 3) % length)
  })
}

test('two keys for one row before a draw both act, since a press moves nothing', async () => {
  const panel = await openOn('session')
  pressAll(panel, ['e', 'b'])
  await panel.settle()

  expect(pressesSent()).toMatchObject([{ press: { action: 'explain', id: 'd11' } }, { press: { action: 'answer' } }])
})

test('j right after Dismiss, before a draw, moves on from the row that Dismiss selects', async () => {
  const selectedAfter = async (isDrawnBetween: boolean) => {
    const panel = await openOn('session')
    pressAll(panel, ['x'])
    if (isDrawnBetween) drawnLater(panel)
    pressAll(panel, ['j'])
    drawnLater(panel)
    await panel.settle()
    return rowsOn(panel).find(b => b.isSelected)?.id
  }
  const drawnBetween = await selectedAfter(true)

  expect(drawnBetween).toBe('d13')
  expect(await selectedAfter(false)).toBe(drawnBetween)
})

const MOVES: { keys: string[]; to: ReturnType<typeof placeOf> }[] = [
  { keys: ['right', 'right'], to: { page: 'session', tab: 'prs', isHelpShown: false } },
  { keys: ['right', 'left'], to: { page: 'session', tab: 'needsYou', isHelpShown: false } },
  { keys: ['?', '?'], to: { page: 'session', tab: 'needsYou', isHelpShown: false } },
]
for (const { keys, to } of MOVES) {
  test(`${keys.join(' and ')} before a draw both move`, async () => {
    const panel = await openOn('session')
    pressAll(panel, keys)
    drawnLater(panel)

    expect(placeOf(panel)).toEqual(to)
  })
}

for (const { from, key, to } of [
  { from: '2', key: '3', to: 'the Finds tab' },
  { from: '1', key: '3', to: 'the Finds tab from the Status' },
  { from: '2', key: 'backspace', to: 'All' },
]) {
  test(`j before the draw of ${to} moves on its rows once they show, and a key for a row does nothing`, async () => {
    const selectedAfter = async (keys: string[]) => {
      const panel = await openOn('session')
      pressAll(panel, [from])
      drawnLater(panel)
      pressAll(panel, keys)
      drawnLater(panel)
      return { ...placeOf(panel), at: selectedAt(panel) }
    }
    const shown = await selectedAfter([key])

    expect(await selectedAfter([key, 'j', 'j', 'x', 'u'])).toEqual({ ...shown, at: shown.at + 2 })
    expect(pressesSent()).toEqual([])
  })
}

test('u right after a second Dismiss, before a draw, takes back neither, and does once the row shows it', async () => {
  const panel = await openOn('session')
  const undone = () => pressesSent().filter(p => 'action' in p.press && p.press.action === 'undo')
  pressAll(panel, ['x'])
  drawnLater(panel)
  pressAll(panel, ['x', 'u'])
  await panel.settle()
  expect(undone()).toEqual([])
  drawnLater(panel)
  pressAll(panel, ['u'])
  await panel.settle()

  expect(undone()).toMatchObject([{ press: { action: 'undo', id: 'd12' } }])
})

test('a click on a row right after Dismiss and j, before a draw, selects that row', async () => {
  const panel = await openOn('session')
  const { root } = drawn(panel)
  for (const key of ['x', 'j']) panel.press(key, root)
  panel.click(nodeIn(root, n => n.id === 'row d14', 'd14'))
  drawnLater(panel)

  expect(rowsOn(panel).find(b => b.isSelected)?.id).toBe('d14')
})

test('a tab left right after Dismiss and j, before a draw, keeps a row selected', async () => {
  const panel = await openOn('session')
  pressAll(panel, ['x', 'j', 'right'])
  drawnLater(panel)
  pressAll(panel, ['left'])
  drawnLater(panel)

  expect(rowsOn(panel).find(b => b.isSelected)?.id).toBe('d12')
})
