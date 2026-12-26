import { expect, test } from 'bun:test'

import { shownTabs } from '../../core/view/tabs'
import { FILL_INSET } from '../src/paint-theme'
import { allOf, focusTerminal, openPanel } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { askForPage } from './whole-work'

const WORDS_WIDTH = 320
const LABELS = shownTabs().map(t => t.label)
const SYMBOLS = shownTabs().map(t => t.symbol)

const tabsIn = (root: Painted) =>
  shownTabs().map(t => {
    const tab = allOf(root).find(n => n.id === `tab ${t.id}`)
    if (!tab) throw new Error(`the ${t.label} tab is not drawn`)
    return { text: tab.text, name: tab.label?.split(', ')[0] }
  })

const sizesAt = (paneWidth: number) => (n: Painted) => ({
  width: n.id === 'tab words' ? WORDS_WIDTH : paneWidth,
  height: 20,
})

async function panelAt(paneWidth: number | null) {
  const panel = await openPanel()
  if (paneWidth !== null) panel.measure(sizesAt(paneWidth))

  return panel
}

const tabsAt = async (paneWidth: number | null) => tabsIn((await panelAt(paneWidth)).paint())

test('the tab row shows its words where they fit on one line, else its symbols, and each tab keeps its words as its name', async () => {
  expect((await tabsAt(null)).map(t => t.text)).toEqual(LABELS)
  expect((await tabsAt(WORDS_WIDTH + 2 * FILL_INSET)).map(t => t.text)).toEqual(LABELS)

  const narrow = await tabsAt(WORDS_WIDTH + 2 * FILL_INSET - 1)
  expect(narrow.map(t => t.text)).toEqual(SYMBOLS)
  expect(narrow.map(t => t.name)).toEqual(LABELS)
})

test('the tabs show their symbols when the width of their words comes while a page waits for its draw', async () => {
  const sizes = sizesAt(WORDS_WIDTH + 2 * FILL_INSET - 1)
  const panel = await openPanel()
  const onScreen = panel.paint()
  askForPage(panel.panel.steps)
  panel.drawAsked()
  panel.measure(sizes, onScreen)
  expect(tabsIn(panel.paint()).map(t => t.text)).toEqual(SYMBOLS)
})

test('the tabs keep their symbols across a switch to another session and back', async () => {
  const sizes = sizesAt(WORDS_WIDTH + 2 * FILL_INSET - 1)
  const panel = await panelAt(WORDS_WIDTH + 2 * FILL_INSET - 1)
  focusTerminal('t2')
  panel.measure(sizes)
  focusTerminal('t1')
  panel.measure(sizes)
  await panel.settle()
  panel.measure(sizes)
  expect(tabsIn(panel.paint()).map(t => t.text)).toEqual(SYMBOLS)
})
