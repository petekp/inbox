import { expect, test } from 'bun:test'

import { DONE_FOLD_PAGE, statusListRows } from '../../core/view/status-folds'
import { freshUi } from '../../core/view/ui-controller-types'
import { longDoneFold } from '../../tests/view-contract-sessions'
import { HERDR_LOOK, applyEvents, buttonEvents, lookUiOf } from '../src/controller'
import type { Block } from '../src/blocks'
import { tabBlocks } from '../src/draw'
import { AGENT, NOW, demoScreen, uiOn } from './fixtures'

test('a Status parent draws a chevron after its name that folds its rows away and opens them, the fold hides the rows under it and its connector, and the press saves the collapse', () => {
  const screen = demoScreen()
  const rows = statusListRows(screen.view.statusPage)
  const s1 = rows.find(r => r.id === 's1')
  if (s1?.kind !== 'subject') throw new Error('no s1 subject')
  const milestone = screen.view.statusPage.goal?.milestones.find(
    m => m.foldCount > 0 && !m.rows.some(r => r.id === 's1'),
  )
  if (!milestone) throw new Error('no folding milestone apart from the one s1 serves')
  const underS1 = rows.filter(r => r.kind === 'child' && r.id.startsWith('c') && r.depth > s1.depth).map(r => r.id)
  const open = tabBlocks(screen, uiOn('overview'))
  const folded = tabBlocks({ ...screen, view: { ...screen.view, collapsed: ['s1', milestone.id] } }, uiOn('overview'))
  const statusOf = (blocks: Block[], id: string) => {
    const b = blocks.find(x => x.id === id)
    return b?.kind === 'status' ? b : undefined
  }

  expect(statusOf(open, 's1')?.fold).toMatchObject({
    isFolded: false,
    toggle: { does: { is: 'collapse', id: 's1', isCollapsed: true } },
  })
  expect(statusOf(folded, 's1')?.fold).toMatchObject({
    isFolded: true,
    count: s1.foldCount,
    toggle: { does: { is: 'collapse', id: 's1', isCollapsed: false } },
  })
  expect(statusOf(open, milestone.id)?.fold).toMatchObject({ isFolded: false })
  expect(statusOf(folded, milestone.id)?.fold).toMatchObject({ isFolded: true, count: milestone.foldCount })
  expect(underS1.length).toBeGreaterThan(0)
  expect(underS1.every(id => open.some(b => b.id === id))).toBe(true)
  expect(underS1.some(id => folded.some(b => b.id === id))).toBe(false)
  expect(milestone.rows.some(r => folded.some(b => b.id === r.id))).toBe(false)
  const ownConnector = { depth: s1.depth, is: 'down' as const }
  expect(statusOf(open, 's1')?.tree).toContainEqual(ownConnector)
  expect(statusOf(folded, 's1')?.tree ?? []).not.toContainEqual(ownConnector)
  expect(statusOf(folded, 's1')?.buttons.map(b => b.label)).toEqual(statusOf(open, 's1')?.buttons.map(b => b.label))
  expect(statusOf(open, 's1')?.buttons.some(b => b.does.is === 'collapse')).toBe(false)
  expect(statusOf(open, 'c1')?.fold).toBeUndefined()
})

test('the press on a parent’s chevron saves its collapse and opens it again', () => {
  const screen = demoScreen()
  const toggleOf = (collapsed: string[]) => {
    const blocks = tabBlocks({ ...screen, view: { ...screen.view, collapsed } }, uiOn('overview'))
    const b = blocks.find(x => x.id === 's1')

    return b?.kind === 'status' ? b.fold?.toggle.does : undefined
  }

  expect(toggleOf([])).toEqual({ is: 'collapse', id: 's1', isCollapsed: true })
  expect(toggleOf(['s1'])).toEqual({ is: 'collapse', id: 's1', isCollapsed: false })
})

test('an open done fold ends in Show earlier, and its press lists the rest of the fold at once', () => {
  const screen = demoScreen(longDoneFold(NOW, AGENT))
  const fold = screen.view.statusPage.rows.find(r => r.kind === 'done-fold')
  if (fold?.kind !== 'done-fold') throw new Error('no done fold')
  const oldest = fold.rows.at(-1)
  if (!oldest) throw new Error('an empty done fold')
  const fresh = freshUi(HERDR_LOOK, 'overview')
  const opened = applyEvents(fresh, screen.view, [{ type: 'status-fold', id: fold.id, isOpen: true }], NOW).ui
  const openBlocks = tabBlocks(screen, lookUiOf(opened, screen.view))
  const more = openBlocks.find(b => b.kind === 'more')
  if (more?.kind !== 'more') throw new Error('no Show earlier line')
  expect(more).toMatchObject({
    text: `Show ${fold.rows.length - DONE_FOLD_PAGE} earlier`,
    change: { statusEarlier: fold.id },
  })
  expect(openBlocks.some(b => b.id === oldest.id)).toBe(false)

  const press = buttonEvents({ is: 'view', change: more.change }, opened, 'click')
  const pressed = applyEvents(opened, screen.view, press, NOW).ui
  const blocks = tabBlocks(screen, lookUiOf(pressed, screen.view))

  expect(blocks.some(b => b.kind === 'more')).toBe(false)
  expect(blocks.some(b => b.id === oldest.id)).toBe(true)
})
