import { beforeEach, expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { choiceId } from '../../core/domain/choices'
import { REMOTE_ACTIONS, RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import { contractSessions } from '../../tests/view-contract-sessions'
import type { Session, Stop } from '../../types'
import {
  LEAD,
  SAME_ID,
  WORKER,
  buttonOf,
  changedWhileHidden,
  folderOf,
  found,
  keyOf,
  later,
  now,
  openByName,
  openFromAsk,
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

function save(a: Agent, session: Session, remoteActions = REMOTE_ACTIONS as readonly string[]) {
  const from = {
    host: 'claude-code' as const,
    agent: AGENT,
    sessionId: a.id,
    writtenAt: now(),
    remoteActions,
  }
  sessionFiles.set(
    pathOf(a),
    JSON.stringify(herdrEnvelope({ ...from, terminal: a.address.replace(/^.*\//, '') }, session)),
  )
}

const idsOn = (panel: Panel) => allOf(panel.paint()).flatMap(n => (n.id ? [n.id] : []))
const textOn = (panel: Panel) => allOf(panel.paint()).flatMap(n => (n.text ? [n.text] : []))
const sendOn = (panel: Panel) => {
  const send = allOf(panel.paint()).find(n => n.label === 'Send')
  if (send === undefined) throw new Error('Send is not drawn')

  return send
}
const openRows = (panel: Panel) => panel.panel.blocks.flatMap(b => (b.kind === 'row' && b.isSelected ? [b.id] : []))
const rowIdOf = (id: string) => id.replace(/^row /, '')
const isOpenOn = (panel: Panel, row: string) => {
  panel.paint()
  return panel.panel.blocks.some(b => b.kind === 'row' && b.id === rowIdOf(row) && b.isSelected && !b.isCollapsed)
}
const OWN = pageRow('d11')
const OTHER = scopedRow(WORKER, 'd11')

test('a coordinator’s page opens on Status, with four tabs, and enter on a row of another session opens that session', async () => {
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

  openFromAsk(panel, WORKER)
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(WORKER))
})

test('a press on a Status step of a coordinator brings the question of a session it runs into view, open', async () => {
  const panel = await openedOn(LEAD)
  save(LEAD, emptySession())
  await reread(panel)
  toTab(panel, 'overview')
  panel.paint()
  later(1_000)
  const view = allOf(panel.paint()).find(n => n.label === 'View question')
  if (view === undefined) throw new Error('View question is not drawn')
  panel.click(view)
  panel.paint()

  expect(panel.panel.page.ui.tab).toBe('needsYou')
  expect(openRows(panel)).toHaveLength(1)
  expect(openRows(panel)[0]).toStartWith('scoped:')
})

test('a read that brings new asks leaves a coordinator’s page on the tab it shows, with nothing of its own there', async () => {
  const panel = await openedOn(LEAD)
  save(LEAD, emptySession())
  await reread(panel)
  toTab(panel, 'findings')
  panel.paint()
  later(60_000)
  save(LEAD, { ...demoSession(NOW, AGENT), ledger: { ...demoSession(NOW, AGENT).ledger, findings: [] } })
  await reread(panel)
  panel.paint()
  expect(panel.panel.page.ui.tab).toBe('findings')
  toTab(panel, 'needsYou')
  expect(idsOn(panel)).toContain(OWN)
})

test('a visit to a coordinator’s PRs tab builds its PRs once, however many draws measure them', async () => {
  const panel = await openedOn(LEAD)
  toTab(panel, 'prs')
  const built = new Map<string, Set<unknown>>()
  for (let draws = 0; draws < 10; draws += 1) {
    const root = panel.paint()
    panel.measure(() => ({ width: 300, height: 40 }), root)
    await panel.settle()
    for (const b of panel.panel.blocks) if (b.kind === 'row') built.set(b.id, (built.get(b.id) ?? new Set()).add(b))
  }
  expect(built.size).toBeGreaterThan(1)
  expect(new Set([...built.values()].map(blocks => blocks.size))).toEqual(new Set([1]))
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

test('words typed on a choice of the coordinator stay on its page once the choice was seen, and enter sends them', async () => {
  const panel = await openedOn(LEAD)
  const found = contractSessions(NOW, AGENT).find(s => s.name.startsWith('agent decided alone'))
  const overview = found?.session.ledger.overview
  const [choice, other] = overview?.decided ?? []
  if (!found || !overview || !choice || !other) throw new Error('no contract session has two choices made alone')
  const seenAt = (decidedSeenAt: number): Session => ({
    ...found.session,
    presence: { ...found.session.presence, back: null },
    ledger: { ...found.session.ledger, overview: { ...overview, decidedSeenAt } },
  })
  const id = choiceId(choice)
  save(LEAD, seenAt(choice.at - 1), RESUMING_REMOTE_ACTIONS)
  await reread(panel)
  toTab(panel, 'overview')
  const buttons = allOf(panel.paint()).filter(n => n.label === 'Change this')
  const change = buttons.at(-1)
  if (change === undefined) throw new Error('Change this is not drawn')
  panel.click(change)
  expect(panel.panel.page.ui.typing).toBe(id)
  panel.panel.page.apply([{ type: 'edit-draft', id, text: 'Keep the photos' }], panel.cx as never)

  await changedWhileHidden(panel, () => save(LEAD, seenAt(NOW), RESUMING_REMOTE_ACTIONS))
  const page = textOn(panel).join('').replace(/\s/g, ' ')
  expect(page).toContain(choice.what)
  expect(page).not.toContain(other.what)
  panel.click(sendOn(panel))
  await panel.settle()
  sentOnlyTo(LEAD, id)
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
