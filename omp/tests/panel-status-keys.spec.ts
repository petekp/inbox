import { expect, test } from 'bun:test'

import { SETTLED_MS, NO_HOLDS, PRESS_GUARD_MS } from '../../core/view/timing'
import { shownTabs } from '../../core/view/tabs'
import { cellWidth } from '../../core/domain/text'
import { prMarkId } from '../../core/view/pr-rows'
import { statusKeyPlan, statusKeyRows } from '../../core/view/status-keys'
import { statusListRows } from '../../core/view/status-folds'
import type { StatusRow } from '../../core/view/status-page'
import { sessionView } from '../../core/view/session-view'
import { demoState } from '../src/demo'
import { drawPanel } from '../src/panel'
import type { PanelUi } from '../src/panel'
import {
  cursorOf,
  keyed,
  keys,
  labelOf,
  NOW,
  onPage,
  screenOf,
  strip,
  style,
  text,
  withCursorOn,
} from './panel-harness'

const DEMO_LINK_ID = 's1-pr:acme/visor#31'

const goallessScreen = () => {
  const s = demoState(NOW)
  const overview = { ...s.ledger.overview!, goal: null, milestones: [], serves: {} }

  return screenOf({ view: sessionView({ ...s, ledger: { ...s.ledger, overview } }, NOW, SETTLED_MS, NO_HOLDS) })
}
const unheldScreen = () => {
  const s = demoState(NOW)
  const ledger = { ...s.ledger, overview: { ...s.ledger.overview!, askSubjects: {} } }

  return screenOf({ view: sessionView({ ...s, ledger }, NOW, SETTLED_MS, NO_HOLDS) })
}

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

test('on the Status page, the ask under a subject it holds up draws View, named for the ask’s kind, under its words in the plan’s order, and only the selected row draws it focused and keyed', () => {
  const screen = goallessScreen()
  const page = screen.view.statusPage
  const held = page.rows.filter(r => r.kind === 'ask')
  expect(statusKeyRows(page).map(t => t.id)).toEqual(['goal', 's2', 's2-ask', 's3-ask', 's1', DEMO_LINK_ID])
  const lines = text(screen, onPage).split('\n')
  const nameAt = (row: StatusRow) => lines.findIndex(l => l.includes(labelOf(row)))
  const buttonAt = (row: StatusRow) => lines.findIndex((l, n) => n > nameAt(row) && l.includes('View '))
  expect(held.map(row => statusKeyPlan(row).map(k => k.label))).toEqual([['View task'], ['View question']])
  for (const row of held) {
    const at = buttonAt(row)
    const next = page.rows[page.rows.indexOf(row) + 1]
    expect(at).toBeGreaterThan(nameAt(row))
    if (next) expect(at).toBeLessThan(nameAt(next))
    const textAt = lines[nameAt(row)]!.indexOf(labelOf(row))
    expect(lines[at]!.slice(0, textAt).replace('│', '').trim()).toBe('')
    expect(lines[at]![textAt]).not.toBe(' ')
  }
  expect(lines[buttonAt(held[0]!)]).toContain('↵ View task')
  expect(lines[buttonAt(held[1]!)]).not.toContain('↵')
  expect(lines[buttonAt(held[1]!)]).not.toContain('v View question')
  const second = keys(screen, onPage, 'j')
  const moved = text(screen, second).split('\n')
  expect(moved[buttonAt(held[0]!)]).not.toContain('↵')
  expect(moved[buttonAt(held[1]!)]).toContain('↵ View question')
  expect(cursorOf(keys(screen, second, 'j'))).toBe('s1')
  expect(cursorOf(keys(screen, second, 'j', 'j'))).toBe(DEMO_LINK_ID)
  expect(cursorOf(keys(screen, second, 'j', 'j', 'j'))).toBe('goal')
  expect(cursorOf(keys(screen, onPage, 'k'))).toBe('s2')
  expect(cursorOf(keys(screen, onPage, 'k', 'k'))).toBe('goal')
  expect(text(screen, onPage).split('\n').at(-1)).toContain('j k select')
  expect(text(unheldScreen(), onPage)).not.toMatch(/View (question|task)/)
})

test('View on a Status row shows Asks with the ask that sets its mark selected, by its key or Enter, sends nothing, and holds the ask’s buttons through a second Enter', () => {
  const screen = goallessScreen()
  for (const key of ['v', 'enter']) {
    const result = keyed(screen, onPage, key, NOW)
    expect(result.press).toBeUndefined()
    expect(result.ui).toMatchObject({ tab: 'needsYou', shownSince: NOW })
    expect(cursorOf(result.ui)).toBe('d17')
    expect(cursorOf(keyed(screen, result.ui, 'noop', NOW).ui)).toBe('d17')
  }
  const onS3 = keys(screen, onPage, 'j')
  const onAsk = keyed(screen, onS3, 'enter', NOW).ui
  expect(onAsk.tab).toBe('needsYou')
  expect(cursorOf(onAsk)).toBe('d11')
  expect(keyed(screen, onAsk, 'enter', NOW + PRESS_GUARD_MS - 1).press).toBeUndefined()
  expect(keyed(screen, onAsk, 'enter', NOW + PRESS_GUARD_MS).press).toMatchObject({ action: 'answer', id: 'd11' })
})

test('View PR on a Status row shows the PRs tab with the PR selected and sends nothing', () => {
  const screen = goallessScreen()
  const result = keyed(screen, withCursorOn(onPage, DEMO_LINK_ID), 'v', NOW)
  expect(result.press).toBeUndefined()
  expect(result.ui).toMatchObject({ tab: 'prs', shownSince: NOW })
  expect(cursorOf(result.ui)).toBe(prMarkId('acme/visor#31'))
})

test('a Status row’s View leaves once its asks close, and the selection moves to the row that still has one', () => {
  const s = demoState(NOW)
  const items = s.ledger.items.filter(i => i.id !== 'd11')
  const screen = screenOf({
    view: sessionView({ ...s, ledger: { ...s.ledger, items } }, NOW, SETTLED_MS, NO_HOLDS),
  })
  const onS3 = withCursorOn({ ...onPage }, 's3')
  const lines = text(screen, onS3).split('\n')
  const s3 = statusListRows(screen.view.statusPage).find(r => r.id === 's3')!
  expect(s3).toMatchObject({ ask: null, mark: '○' })
  const views = lines.filter(l => l.includes('View '))
  expect(views).toHaveLength(2)
  expect(views.find(l => l.includes('↵'))).toContain('↵ View task')
  expect(views.some(l => l.includes('View PR'))).toBe(true)
  expect(cursorOf(keyed(screen, onS3, 'v', NOW).ui)).toBe('d17')
})

test('on a Status page taller than the panel, j and k scroll the newly selected row into view', () => {
  const screen = goallessScreen()
  const height = 13
  const drawnFor = (ui: PanelUi) => drawPanel(screen, ui, 80, NOW, style, height)
  const isFocusShown = (ui: PanelUi) =>
    drawnFor(ui)
      .lines.map(strip)
      .some(l => l.includes('↵ View'))
  const opened = { ...onPage, pageTop: drawnFor({ ...onPage, pageReveal: true }).pageTop }
  expect(isFocusShown(opened)).toBe(true)
  const onS3 = keys(screen, opened, 'j')
  expect(isFocusShown({ ...onS3, pageReveal: null })).toBe(false)
  expect(isFocusShown(onS3)).toBe(true)
  const scrolled = { ...onS3, pageTop: drawnFor(onS3).pageTop, pageReveal: null }
  expect(scrolled.pageTop).toBeGreaterThan(0)
  const back = keys(screen, scrolled, 'k')
  expect(isFocusShown({ ...back, pageReveal: null })).toBe(false)
  expect(isFocusShown(back)).toBe(true)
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

const countedScreen = () => {
  const s = demoState(NOW)
  const overview = s.ledger.overview
  if (!overview) throw new Error('the demo has no Status')
  const changedAt = NOW - 2 * 60 * 60_000
  const working = (id: string, name: string) => ({
    id,
    name,
    status: 'working' as const,
    text: 'under way',
    was: null,
    merged: null,
    createdAt: changedAt,
    changedAt,
    closedAt: null,
    into: null,
  })
  const ledger = {
    ...s.ledger,
    overview: {
      ...overview,
      subjects: [...overview.subjects, working('s21', 'Lens notes'), working('s22', 'Battery drain')],
      serves: { ...overview.serves, s21: 'none', s22: 'none' },
    },
  }
  return screenOf({ view: sessionView({ ...s, ledger }, NOW, SETTLED_MS, NO_HOLDS) })
}

test('on the Status page, Enter on the line that counts open work the goal does not need lists its rows in the label column under v, and f folds them again', () => {
  const screen = countedScreen()
  expect(statusKeyRows(screen.view.statusPage).map(t => t.id)).toContain('more-open-work')
  const onFold = withCursorOn({ ...onPage }, 'more-open-work')
  const folded = text(screen, onFold)
  expect(folded).toContain('2 more open ›')
  expect(folded).not.toContain('Lens notes')

  const unfolded = keys(screen, onFold, 'enter')
  const lines = text(screen, unfolded).split('\n')
  const foldAt = lines.findIndex(l => l.includes('2 more open v'))
  const listed = lines.slice(foldAt + 1).filter(l => /Lens notes|Battery drain/.test(l))
  expect(foldAt).toBeGreaterThan(-1)
  expect(listed).toHaveLength(2)
  for (const l of listed) expect(l).toMatch(/◐ (Lens notes|Battery drain)/)
  expect(text(screen, keys(screen, unfolded, 'f'))).toBe(folded)
})

const foldedScreen = (screen: ReturnType<typeof screenOf>, ...ids: string[]) => ({
  ...screen,
  view: { ...screen.view, collapsed: ids },
})

test('on the Status page, j reaches a subject with rows under it, f folds them behind › and their count and a second f opens them, with no Fold button drawn', () => {
  const screen = goallessScreen()
  const parent = screen.view.statusPage.rows.find(
    r => r.kind === 'subject' && r.foldCount > 0 && r.hasChildren && r.ask === null,
  )!
  if (parent.kind !== 'subject') throw new Error('expected a subject')
  const rows = screen.view.statusPage.rows
  const after = rows.slice(rows.indexOf(parent) + 1)
  const under = after.slice(
    0,
    after.findIndex(r => r.depth <= parent.depth),
  )
  expect(under.length).toBeGreaterThan(0)
  expect(text(screen, onPage)).toContain(`${labelOf(parent)} v`)
  expect(text(screen, onPage)).not.toContain('Fold')
  const onParent = withCursorOn({ ...onPage }, parent.id)
  expect(statusKeyRows(screen.view.statusPage).map(t => t.id)).toContain(parent.id)

  const pressed = keyed(screen, onParent, 'f', NOW)
  expect(pressed.press).toEqual({ action: 'collapse', id: parent.id, isCollapsed: true })

  const folded = foldedScreen(screen, parent.id)
  const lines = text(folded, onParent).split('\n')
  expect(lines.some(l => l.includes(`${labelOf(parent)} › ${parent.foldCount}`))).toBe(true)
  for (const row of under) expect(text(folded, onParent)).not.toContain(labelOf(row))
  const parentAt = lines.findIndex(l => l.includes(labelOf(parent)))
  expect(lines[parentAt + 1]).not.toMatch(/^ │/)
  expect(keyed(folded, onParent, 'f', NOW).press).toEqual({ action: 'collapse', id: parent.id, isCollapsed: false })
  expect(text(foldedScreen(screen), onParent)).toBe(text(screen, onParent))
  expect(text(folded, onParent, 28)).toContain(`› ${parent.foldCount}`)
  expect(text(folded, onParent)).toContain('f unfold')
})

test('on the Status page, f folds a milestone’s rows behind its name, keeps its word at the right edge, and j reaches it', () => {
  const screen = screenOf()
  const milestone = screen.view.statusPage.goal!.milestones.find(m => m.foldCount > 0)!
  expect(statusKeyRows(screen.view.statusPage).map(t => t.id)).toContain(milestone.id)
  const onMilestone = withCursorOn({ ...onPage }, milestone.id)
  expect(keyed(screen, onMilestone, 'f', NOW).press).toEqual({
    action: 'collapse',
    id: milestone.id,
    isCollapsed: true,
  })
  const before = text(screen, onMilestone).split('\n')
  const folded = text(foldedScreen(screen, milestone.id), onMilestone).split('\n')
  const first = folded.find(l => l.includes(milestone.name))!
  expect(first).toContain(`› ${milestone.foldCount}`)
  expect(folded.length).toBeLessThan(before.length)
})
