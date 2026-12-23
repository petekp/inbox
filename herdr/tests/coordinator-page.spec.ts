import { beforeEach, expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import type { Session, Stop } from '../../types'
import {
  LEAD,
  SAME_ID,
  WORKER,
  buttonOf,
  folderOf,
  found,
  keyOf,
  later,
  now,
  openByName,
  openedOn,
  pageRow,
  pathOf,
  pressesSent,
  reread,
  scopedRow,
  sentOnlyTo,
  startedAfresh,
  toAll,
  toTab,
  type Agent,
  type Panel,
} from './agents'
import { AGENT, NOW } from './fixtures'
import { allOf, sessionFiles } from './gpui-stand-in'

beforeEach(startedAfresh)

const STOP: Stop = {
  kind: 'api-error',
  apiError: { cause: 'overloaded', text: null },
  detail: 'overloaded_error',
  resets: null,
  at: NOW - 5_000,
}

function save(a: Agent, session: Session) {
  const from = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    writtenAt: now(),
    remoteActions: REMOTE_ACTIONS,
  }
  sessionFiles.set(
    pathOf(a),
    JSON.stringify(herdrEnvelope({ ...from, terminal: a.address.replace(/^.*\//, '') }, session)),
  )
}

const idsOn = (panel: Panel) => allOf(panel.paint()).flatMap(n => (n.id ? [n.id] : []))
const textOn = (panel: Panel) => allOf(panel.paint()).flatMap(n => (n.text ? [n.text] : []))
const openRows = (panel: Panel) => panel.panel.blocks.flatMap(b => (b.kind === 'row' && b.isSelected ? [b.id] : []))
const rowIdOf = (id: string) => id.replace(/^row /, '')
const isOpenOn = (panel: Panel, row: string) => {
  panel.paint()
  return panel.panel.blocks.some(b => b.kind === 'row' && b.id === rowIdOf(row) && b.isSelected && !b.isCollapsed)
}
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

  const runLine = () => found(panel.paint(), `open run ${keyOf(WORKER)}`)
  panel.click(runLine(), {}, 2)
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(LEAD))
  panel.click(runLine())
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(WORKER))
})

test('a read that brings new asks leaves a coordinator’s page on the tab it shows', async () => {
  const panel = await openedOn(LEAD)
  expect(panel.panel.page.ui.tab).toBe('overview')
  later(60_000)
  await reread(panel)
  panel.paint()
  expect(panel.panel.page.ui.tab).toBe('overview')
})

test('one row is open at a time on a coordinator’s page, its own or another session’s, and a click on it closes it', async () => {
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

  for (const row of [OWN, OTHER]) {
    if (row === OTHER) panel.click(found(panel.paint(), row))
    expect(isOpenOn(panel, row)).toBe(true)
    panel.click(found(panel.paint(), row), {}, 2)
    expect(isOpenOn(panel, row)).toBe(true)
    panel.click(found(panel.paint(), row))
    expect(isOpenOn(panel, row)).toBe(false)
  }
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

test('a coordinator’s tabs count what waits in a session it runs as that session’s own page does', async () => {
  const panel = await openedOn(LEAD)
  save(LEAD, emptySession())
  save(SAME_ID, emptySession())
  save(WORKER, { ...demoSession(NOW, AGENT), stop: STOP })
  await reread(panel)
  panel.paint()
  later(1_000)
  await panel.settle()
  panel.paint()
  const counts = () =>
    ['needsYou', 'findings', 'prs'].map(tab => allOf(found(panel.paint(), `tab ${tab}`)).flatMap(n => n.text ?? []))
  const onLead = counts()
  openByName(panel, WORKER)

  expect(onLead).toEqual(counts())
  expect(new Set(onLead.map(texts => texts.at(-1))).size).toBe(3)
})

test('Resume all on a coordinator’s page resumes its own stopped turn with those of its sessions', async () => {
  const panel = await openedOn(LEAD)
  for (const a of [LEAD, WORKER]) save(a, { ...emptySession(), stop: STOP })
  save(SAME_ID, emptySession())
  await reread(panel)
  toTab(panel, 'needsYou')
  panel.paint()
  const resumeAll = allOf(panel.paint()).find(n => n.label === 'Resume 2')
  if (resumeAll === undefined) throw new Error('Resume 2 is not drawn')
  panel.click(resumeAll)
  await panel.settle()

  expect(
    pressesSent()
      .map(p => p.folder)
      .sort(),
  ).toEqual([folderOf(LEAD), folderOf(WORKER)].sort())
  expect(allOf(panel.paint()).flatMap(n => (n.label?.startsWith('Resum') && !n.isDisabled ? [n.label] : []))).toEqual(
    [],
  )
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
