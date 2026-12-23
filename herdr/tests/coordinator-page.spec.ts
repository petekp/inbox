import { beforeEach, expect, test } from 'bun:test'

import {
  LEAD,
  SAME_ID,
  WORKER,
  buttonOf,
  found,
  keyOf,
  later,
  openByName,
  openedOn,
  pageRow,
  pathOf,
  reread,
  scopedRow,
  sentOnlyTo,
  startedAfresh,
  toAll,
  toTab,
  type Panel,
} from './agents'
import { allOf, sessionFiles } from './gpui-stand-in'

beforeEach(startedAfresh)

const idsOn = (panel: Panel) => allOf(panel.paint()).flatMap(n => (n.id ? [n.id] : []))
const textOn = (panel: Panel) => allOf(panel.paint()).flatMap(n => (n.text ? [n.text] : []))
const openRows = (panel: Panel) => panel.panel.blocks.flatMap(b => (b.kind === 'row' && b.isSelected ? [b.id] : []))
const rowIdOf = (id: string) => id.replace(/^row /, '')
const OWN = pageRow('d11')
const OTHER = scopedRow(WORKER, 'd11')

test('a coordinator’s page opens on Status, with four tabs and a line for each session it runs', async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  openByName(panel, LEAD)

  expect(panel.panel.page.ui.tab).toBe('overview')
  expect(idsOn(panel).filter(id => id.startsWith('tab ') && id !== 'tab words')).toEqual([
    'tab overview',
    'tab needsYou',
    'tab findings',
    'tab prs',
  ])
  for (const a of [SAME_ID, WORKER]) expect(idsOn(panel)).toContain(`open run ${keyOf(a)}`)
})

test('a read that brings new asks leaves a coordinator’s page on the tab it shows', async () => {
  const panel = await openedOn(LEAD)
  expect(panel.panel.page.ui.tab).toBe('overview')
  later(60_000)
  await reread(panel)
  panel.paint()
  expect(panel.panel.page.ui.tab).toBe('overview')
})

test('one row is open at a time on a coordinator’s page, its own or another session’s', async () => {
  const panel = await openedOn(LEAD)
  toTab(panel, 'needsYou')
  panel.paint()
  const own = openRows(panel)
  expect(own).toHaveLength(1)

  panel.click(found(panel.paint(), OTHER))
  panel.paint()
  expect(openRows(panel)).toEqual([rowIdOf(OTHER)])

  panel.click(found(panel.paint(), OWN))
  panel.paint()
  expect(openRows(panel)).toEqual([rowIdOf(OWN)])
})

test('j and k step through the coordinator’s own rows and those of its sessions, and come back to the first', async () => {
  const panel = await openedOn(LEAD)
  toTab(panel, 'needsYou')
  panel.paint()
  const rows = panel.panel.blocks.flatMap(b => (b.kind === 'row' && b.isSelectable ? [b.id] : []))
  const seen = rows.map(() => {
    panel.press('j')
    panel.paint()
    return openRows(panel)
  })

  expect(new Set(rows).size).toBe(rows.length)
  expect(rows.some(id => id.startsWith('scoped:'))).toBe(true)
  expect(seen.flat().sort()).toEqual([...rows].sort())
})

test('a reply on another session’s row closes the coordinator’s own field, keeps its draft, and reaches that session', async () => {
  const panel = await openedOn(LEAD)
  panel.click(buttonOf(panel, OWN, 'Reply'))
  panel.panel.page.apply([{ type: 'edit-draft', id: 'd11', text: 'Harbor first' }], panel.cx as never)
  panel.click(buttonOf(panel, OTHER, 'Explain'))
  await panel.settle()

  const { typing, drafts } = panel.panel.page.ui
  expect([typing, drafts.d11?.text]).toEqual([null, 'Harbor first'])
  sentOnlyTo(WORKER, 'd11')
})

test('a coordinator’s page never says that nothing is needed while a session it runs can’t be read', async () => {
  const panel = await openedOn(LEAD)
  sessionFiles.set(pathOf(WORKER), '{"format": 99}')
  await reread(panel)
  for (const tab of ['needsYou', 'findings', 'prs', 'overview'] as const) {
    toTab(panel, tab)
    expect(idsOn(panel).some(id => id.includes('page-banner-'))).toBe(true)
    expect(textOn(panel).join(' ')).not.toContain('Nothing needed')
  }
})
