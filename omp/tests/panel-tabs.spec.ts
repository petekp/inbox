import { expect, test } from 'bun:test'

import { SETTLED_MS, NO_HOLDS } from '../../core/view/timing'
import { shownTabs } from '../../core/view/tabs'
import { sessionView } from '../../core/view/session-view'
import { cellWidth } from '../../core/domain/text'
import { INITIAL_UI } from '../src/panel'
import type { PanelScreen, PanelUi } from '../src/panel'
import { emptyState } from '../src/state'
import { drawn, ESC, keys, NOW, screenOf, strip, text } from './panel-harness'

test('the selected tab draws inverse and the others draw their counts', () => {
  const base = screenOf()
  const screen = { ...base, view: { ...base.view, prs: { ...base.view.prs, count: 2 } } }
  const bar = drawn(screen, keys(screen, INITIAL_UI, '3'))[1]!
  expect(bar).toContain(`${ESC}7m${ESC}1m [3] Finds ${screen.view.findings.count} `)
  expect(strip(bar)).toContain('[1] Status')
  expect(strip(bar)).toContain(`[2] Asks ${screen.view.needsYou.count}`)
  expect(strip(bar)).toContain(`[4] PRs ${screen.view.prs.count}`)
  expect(strip(bar)).toContain('esc to close')
})

test('an empty Asks tab explains itself', () => {
  const empty = { ...screenOf(), view: sessionView(emptyState('s'), NOW, SETTLED_MS) }
  expect(text(empty, INITIAL_UI)).toContain('Nothing needed')
})

test('an open issue starts with ▲ and an open opportunity with ✦', () => {
  const lines = text(screenOf(), { ...INITIAL_UI, tab: 'findings' }, 120).split('\n')
  expect(lines.filter(l => /[├└]─ ▲ +\S/.test(l)).length).toBeGreaterThan(0)
  expect(lines.filter(l => /[├└]─ ✦ +\S/.test(l)).length).toBeGreaterThan(0)
})

const tabLine = (screen: PanelScreen, ui: PanelUi, width: number) =>
  strip(drawn(screen, ui, width)[1]!)
    .replace(/esc to close\s*$/, '')
    .trimEnd()

test('a narrowing tab line drops the brackets, then names every tab by its symbol, and draws no zero count', () => {
  const tabs = shownTabs()
  const zeros = screenOf({ view: sessionView(emptyState('s1'), NOW, SETTLED_MS, NO_HOLDS) })
  for (const screen of [screenOf(), zeros])
    for (const shown of tabs) {
      const ui = { ...INITIAL_UI, tab: shown.id }
      const wordsAt = cellWidth(tabLine(screen, ui, 200)) + 1
      expect(tabLine(screen, ui, wordsAt)).toContain(`[${shown.hotkey}] ${shown.label}`)
      const bare = tabLine(screen, ui, wordsAt - 1)
      expect(bare).not.toContain('[')
      expect(bare).toContain(`${shown.hotkey} ${shown.label}`)
      const symbolsAt = cellWidth(bare) - 1
      const symbols = tabLine(screen, ui, symbolsAt)
      expect(symbols.replace(/[[\]]/g, '')).toContain(`${shown.hotkey} ${shown.symbol}`)
      expect(symbols).toContain(`[${shown.hotkey}] ${shown.symbol}`)
      if (screen === zeros) expect(tabLine(screen, ui, 200)).not.toMatch(/ 0 /)
      for (const width of [34, symbolsAt]) {
        const line = tabLine(screen, ui, width).replace(/[[\]]/g, '')
        expect(line).not.toContain('…')
        for (const t of tabs) {
          expect(line).toContain(`${t.hotkey} ${t.symbol}`)
          expect(line).not.toContain(t.label)
        }
      }
      expect(tabLine(screen, ui, 200)).not.toContain('[5]')
    }
})

test('the tab line counts each symbol as two cells, so it fits the panel and keeps "esc to close" whole', () => {
  for (const shown of shownTabs())
    for (let width = 34; width <= 120; width++) {
      const bar = strip(drawn(screenOf(), { ...INITIAL_UI, tab: shown.id }, width)[1]!)
      expect(cellWidth(bar)).toBeLessThanOrEqual(width)
      if (bar.includes('esc')) expect(bar.trimEnd()).toEndWith('esc to close')
    }
})
