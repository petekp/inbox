import { expect, test } from 'bun:test'

import { demoSession } from '../../core/view/demo'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { statusListRows } from '../../core/view/status-folds'
import type { Block } from '../src/blocks'
import { tabBlocks } from '../src/draw'
import { NO_TRACKS } from '../src/tracks'
import { AGENT, NOW, demoScreen, uiOn } from './fixtures'
import { moveRows } from './move-rows'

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

test('a fold’s lines enter shut and open at the next draw, and a shut fold fades them out, then shuts them', () => {
  const boxesOf = (moved: ReturnType<typeof moveRows>) => lines.map(id => moved.motion.get(id)?.box ?? null)
  const demo = demoSession(NOW, AGENT)
  const status = demo.ledger.overview
  const subject = status?.subjects.find(x => x.status === 'working')
  if (!status || !subject) throw new Error('the demo has no Status subject under way')
  const other = (id: string) => ({ ...subject, id, name: id, changedAt: NOW - 2 * 60 * 60_000 })
  const subjects = [...status.subjects, other('s21'), other('s22')]
  const serves = { ...status.serves, s21: 'none', s22: 'none' }
  const counted = demoScreen({ ...demo, ledger: { ...demo.ledger, overview: { ...status, subjects, serves } } })
  const shut = tabBlocks(counted, uiOn('overview'))
  const open = tabBlocks(counted, uiOn('overview', { statusUnfolded: ['other-counts'] }))
  const lines = open.filter(b => !shut.some(x => x.id === b.id)).map(b => b.id)
  expect(lines.length).toBeGreaterThan(0)
  const rest = moveRows(shut, NO_TRACKS, NOW, true)
  const start = moveRows(open, rest.tracks, NOW + 1, false)
  const next = moveRows(open, start.tracks, NOW + 17, false)
  const back = moveRows(shut, next.tracks, NOW + 50, false)
  const gone = moveRows(shut, back.tracks, NOW + 50 + LEAVE_FADE_MS, false)
  expect(boxesOf(start).every(b => b === 'shut')).toBe(true)
  expect(boxesOf(next).every(b => b === 'open')).toBe(true)
  expect(lines.map(id => back.motion.get(id)?.isShown)).toEqual(lines.map(() => false))
  expect(boxesOf(gone).every(b => b === 'shut')).toBe(true)
  expect(gone.blocks.filter(b => lines.includes(b.id)).length).toBe(lines.length)
})
