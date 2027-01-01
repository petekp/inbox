import { expect, test } from 'bun:test'

import { PRESS_GUARD_MS } from '../../core/view/timing'
import { shownTabs } from '../../core/view/tabs'
import { cellWidth } from '../../core/domain/text'
import { stepsKeyRows } from '../../core/view/steps-keys'
import { drawPanel } from '../src/panel'
import type { PanelUi } from '../src/panel'
import { cursorOf, keyed, keys, NOW, onPage, screenOf, strip, style, text, withCursorOn } from './panel-harness'
import { stoppedScreen } from './panel-steps-fixtures'
import { demoState } from '../src/demo'
import { localLast, pendingResult } from '../../core/view/pressed'
import { prMarkId } from '../../core/view/pr-rows'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'

const DEMO_PR_ROW = 'm2-pr:acme/visor#31'

test('on a Status page taller than the panel, each ↑↓ press shows one more or one fewer line, up to its last line', () => {
  const screen = screenOf()
  const height = 14
  const bodyOf = (lines: string[]) => {
    const rule = lines.findLastIndex(l => /^─+$/.test(l))

    return lines.slice(3, rule)
  }
  const page = bodyOf(text(screen, onPage, 80).split('\n'))
  const drawnAt = (pageTop: number) => drawPanel(screen, { ...onPage, pageTop }, 80, NOW, style, height)
  const shown = (pageTop: number) => bodyOf(drawnAt(pageTop).lines.map(strip))
  const room = shown(0).length
  const last = page.length - room + 1
  expect(page.length).toBeGreaterThan(room)
  expect(shown(0)).toEqual([...page.slice(0, room - 1), `  ↓ ${page.length - room + 1} more lines`])
  expect(shown(1)).toEqual(['  ↑ 2 more lines', ...page.slice(2, room), `  ↓ ${page.length - room} more lines`])
  expect(shown(last - 1)).toEqual([`  ↑ ${last} more lines`, ...page.slice(last, -1), '  ↓ 1 more line'])
  expect(shown(last)).toEqual([`  ↑ ${last} more lines`, ...page.slice(last)])
  expect(drawnAt(1000).pageTop).toBe(last)
  for (let top = 0; top <= last; top++) {
    const lines = shown(top).filter(l => !/^ {2}[↑↓] \d+ more line/.test(l))
    expect(page[room - 2 + top]).toBe(lines.at(-1))
  }
  expect(drawnAt(0).lines.map(strip).slice(-2).join('\n')).toContain('↑↓ scroll')
  const down = keys(screen, onPage, 'down', 'down')
  expect(down.pageTop).toBe(2)
  expect(keys(screen, down, 'up').pageTop).toBe(1)
  expect(keys(screen, down, 'up', 'up', 'up').pageTop).toBe(0)
})

test('in a narrow panel, the ↓ line drops words from its end so it ends a cell short of the edge', () => {
  const width = 16
  const lines = drawPanel(screenOf(), onPage, width, NOW, style, 30).lines.map(strip)
  const more = lines.find(l => l.includes('↓'))

  expect(more).toMatch(/^ {2}↓ \d+ more$/)
  expect(cellWidth(more ?? '')).toBeLessThan(width)
})

test('j and k move over the page’s targets in the order it draws them, and only the selected one draws its button keyed', () => {
  const screen = screenOf()
  const ids = stepsKeyRows(screen.view, () => false, true).map(t => t.id)
  const start = withCursorOn(onPage, ids[0] ?? null)
  const walked = ids.map((_, n) => cursorOf(keys(screen, start, ...Array<string>(n).fill('j'))))

  expect(walked).toEqual(ids)
  expect(cursorOf(keys(screen, start, 'k'))).toBe(ids.at(-1) ?? null)
  const keyedLines = text(screen, withCursorOn(onPage, DEMO_PR_ROW))
    .split('\n')
    .filter(l => l.includes('↵ #'))
  expect(keyedLines).toEqual([expect.stringContaining('↵ #31 ↗')])
  expect(text(screen, onPage).split('\n').at(-1)).toContain('j k select')
})

test('View on a step’s ask shows Asks with that ask selected, by its key or Enter, sends nothing, and holds the ask’s buttons through a second Enter', () => {
  const screen = screenOf()
  const onAsk = withCursorOn(onPage, 'm3-d11')
  for (const key of ['v', 'enter']) {
    const result = keyed(screen, onAsk, key, NOW)
    expect(result.press).toBeUndefined()
    expect(result.ui).toMatchObject({ tab: 'needsYou', shownSince: NOW })
    expect(cursorOf(result.ui)).toBe('d11')
  }
  const shown = keyed(screen, onAsk, 'enter', NOW).ui
  expect(keyed(screen, shown, 'enter', NOW + PRESS_GUARD_MS - 1).press).toBeUndefined()
  expect(keyed(screen, shown, 'enter', NOW + PRESS_GUARD_MS).press).toMatchObject({ action: 'answer', id: 'd11' })
})

test('Enter or o on a step’s PR opens it and stays on the page, and its button’s key sends what the PRs tab sends', () => {
  const screen = screenOf()
  const onPr = withCursorOn(onPage, DEMO_PR_ROW)
  const ref = 'acme/visor#31'

  for (const key of ['enter', 'o']) {
    const { press, ui } = keyed(screen, onPr, key, NOW)
    expect([press, ui.tab]).toEqual([{ action: 'pr-open', ref }, onPage.tab])
  }
  expect(keyed(screen, onPr, 'r', NOW).press).toEqual({ action: 'pr-conflicts', ref })
})

test('a PR’s number draws … in place of ↗ while it opens, and nothing beside it moves', () => {
  const opening = localLast(undefined, { action: 'pr-open', text: 'Open PR' }, pendingResult([], NOW, 'open'))
  const lastActions = { [prMarkId('acme/visor#31')]: opening }
  const screen = screenOf({ view: sessionView({ ...demoState(NOW), lastActions }, NOW, SETTLED_MS, NO_HOLDS) })
  const lineOf = (shown: typeof screen) =>
    text(shown, onPage)
      .split('\n')
      .find(l => l.includes('#31 '))

  expect(lineOf(screen)).toContain('#31 …')
  expect(lineOf(screen)?.replace('#31 …', '#31 ↗')).toBe(lineOf(screenOf()))
})

test('Enter or f on a fold opens it in place and f shuts it again', () => {
  const screen = screenOf()
  const onFold = withCursorOn(onPage, 'also-running')
  const shut = text(screen, onFold)
  const opened = keys(screen, onFold, 'enter')

  expect(shut).toContain('Also under way: 1 ›')
  expect(text(screen, opened)).toContain('Also under way: 1 v')
  expect(text(screen, opened)).toContain('Glasses pairing')
  expect(text(screen, keys(screen, opened, 'f'))).toBe(shut)
})

test('Enter on a stopped session’s Continue sends the resume press once, and the button reads as sent in the same place', () => {
  const screen = stoppedScreen()
  const lineOf = (ui: PanelUi) =>
    text(screen, ui, 60)
      .split('\n')
      .find(l => l.includes('the agent to continue'))
  const before = withCursorOn(onPage, 'continue')
  const pressed = keyed(screen, before, 'enter', NOW)

  expect(pressed.press).toEqual({ action: 'resume' })
  expect(lineOf(before)?.indexOf('Tell')).toBe(3)
  expect(lineOf(pressed.ui)?.indexOf('✓ Told the agent to continue')).toBe(3)
  expect(keyed(screen, withCursorOn(pressed.ui, 'continue'), 'enter', NOW).press).toBeUndefined()
})

test('a resume the panel could not save says why under Continue', () => {
  const screen = stoppedScreen()
  const at = screen.view.steps.stop?.at ?? 0
  const failed = { ...onPage, resumeFailure: { stopAt: at, at: NOW, text: 'Not sent: disk full' } }

  expect(text(screen, failed, 60)).toContain('Not sent: disk full')
})

test('on a Status page taller than the panel, j scrolls the newly selected target into view', () => {
  const screen = screenOf()
  const drawnFor = (ui: PanelUi) => drawPanel(screen, ui, 80, NOW, style, 13)
  const isFocusShown = (ui: PanelUi) =>
    drawnFor(ui)
      .lines.map(strip)
      .some(l => l.includes('↵ View'))
  const first = withCursorOn(onPage, 'm3-d11')
  const opened = { ...first, pageTop: 0 }
  expect(isFocusShown(opened)).toBe(false)

  expect(isFocusShown({ ...opened, pageReveal: true })).toBe(true)
  expect(isFocusShown(keys(screen, opened, 'j', 'j'))).toBe(true)
})

test('changing the shown tab starts the Status page at its top', () => {
  const screen = screenOf()
  const scrolled = { ...onPage, pageTop: 3 }
  for (const key of ['tab', 'shift+tab', ...shownTabs().map(t => t.hotkey)])
    expect(keys(screen, scrolled, key).pageTop).toBe(0)
})

test('in a short panel, switching to the Status page scrolls its first selected row into view', () => {
  const screen = screenOf()
  const page = keys(
    screen,
    { ...onPage, tab: 'needsYou' },
    ...shownTabs()
      .filter(t => t.id === 'overview')
      .map(t => t.hotkey),
  )
  const lines = drawPanel(screen, page, 60, NOW, style, 14).lines.map(strip)
  expect(page.tab).toBe('overview')
  expect(lines.some(l => l.includes('↵ View'))).toBe(true)
})
