import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import type { Item } from '../../types'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  buttonOf,
  fileOf,
  found,
  goTo,
  keyOf,
  later,
  now,
  openedOn,
  pageRow,
  paintPage,
  pathOf,
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
  toAll,
  toTab,
} from './agents'
import { splitByLook } from './app-commands'
import { isOpenRow } from '../src/blocks'
import { GO_TO_MS } from '../src/go-to-ask'
import { allOf, copyPlace, focusedByLook, peekedByLook, sessionFiles, setExtraTerminals } from './gpui-stand-in'

beforeEach(() => {
  startedAfresh()
  for (const calls of [focusedByLook, peekedByLook, splitByLook]) calls.length = 0
})

const FLICK = 'd11'
const NAMING = 'names-billing'
const SEVERAL = 'Billing: 5 tasks wait in its tab.'
const ONE = "Answer the Billing tab's question: dismiss with a pinch or a flick?"

function saveAsk(a: Agent, ask: string, change: Partial<Item> = {}) {
  const file = JSON.parse(fileOf(a, now()))
  file.session.ledger.items.push({
    id: NAMING,
    kind: 'task',
    label: null,
    ask,
    options: [],
    rec: null,
    helps: [],
    turn: 1,
    at: now(),
    from: 'update',
    ...change,
  })
  sessionFiles.set(pathOf(a), JSON.stringify(file))
}

const titled = (a: Agent, title: string) => {
  const terminal = terminalOf(a)
  return { ...terminal, labels: { ...terminal.labels, 'inbox.title': title } }
}

async function withNames(panel: Panel, names: Partial<Record<string, string>> = { [WORKER.address]: 'Billing' }) {
  setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => titled(a, names[a.address] ?? a.address)))
  await reread(panel)
}

async function onRowNaming(ask: string, change: Partial<Item> = {}) {
  const panel = await openedOn(HERE)
  saveAsk(HERE, ask, change)
  await withNames(panel)
  toTab(panel, 'needsYou')
  return panel
}

function labelsOn(panel: Panel, row: string): string[] {
  const target = found(paintPage(panel), row)
  if (!allOf(target).some(n => n.label === 'Done')) panel.click(target)
  return allOf(found(paintPage(panel), row)).flatMap(n => (n.label ? [n.label] : []))
}

const shownAsk = (panel: Panel) => {
  paintPage(panel)
  const { key, ui } = panel.panel.page
  const open = panel.panel.blocks.find(b => b.kind === 'row' && isOpenRow(b))
  return { key, tab: ui.tab, open: open?.id ?? null }
}

test.each([
  [SEVERAL, null],
  [ONE, FLICK],
  ['Answer Billing tab: dismiss with a pinch or a flick?', FLICK],
])('Go there on "%s" shows the asks of the session it names', async (ask, open) => {
  const panel = await onRowNaming(ask)
  expect(labelsOn(panel, pageRow(NAMING))[0]).toBe('Go there')
  panel.click(buttonOf(panel, pageRow(NAMING), 'Go there'))
  expect({ focusedByLook, peekedByLook }).toEqual({ focusedByLook: [WORKER.address], peekedByLook: [] })

  await goTo(panel, WORKER)
  expect(shownAsk(panel)).toMatchObject({ key: keyOf(WORKER), tab: 'needsYou', ...(open && { open }) })
})

test('Go there shows Asks on the page of a session that runs others', async () => {
  const panel = await openedOn(HERE)
  saveAsk(HERE, 'Dispatch: 5 tasks wait in its tab.')
  await withNames(panel, { [LEAD.address]: 'Dispatch' })
  toTab(panel, 'needsYou')
  panel.click(buttonOf(panel, pageRow(NAMING), 'Go there'))
  await goTo(panel, LEAD)
  expect(shownAsk(panel)).toMatchObject({ key: keyOf(LEAD), tab: 'needsYou' })
})

const inOtherTab = (panes: { pane: string; terminal: string | null; mod?: string }[]) => {
  copyPlace.paneless = [WORKER.address]
  copyPlace.panes.push(...panes.map(p => ({ ...p, tab: 'tab2' })))
}

test('Go there opens an inbox beside a session whose tab has none', async () => {
  const panel = await onRowNaming(ONE)
  inOtherTab([{ pane: 'p-billing', terminal: WORKER.address }])
  panel.click(buttonOf(panel, pageRow(NAMING), 'Go there'))
  expect({ focusedByLook, splitByLook }).toEqual({ focusedByLook: [WORKER.address], splitByLook: ['p-billing'] })
})

test('the inbox beside the session shows the ask the person came for, once', async () => {
  const panel = await onRowNaming(ONE)
  inOtherTab([
    { pane: 'p-billing', terminal: WORKER.address },
    { pane: 'p-beside', terminal: null, mod: 'inbox' },
  ])
  panel.click(buttonOf(panel, pageRow(NAMING), 'Go there'))
  expect(splitByLook).toEqual([])

  const { shared } = copyPlace
  const beside = await openedOn(HERE)
  copyPlace.shared = shared
  await goTo(beside, WORKER)
  expect(shownAsk(beside)).toEqual({ key: keyOf(WORKER), tab: 'needsYou', open: FLICK })

  toTab(beside, 'prs')
  await reread(beside)
  expect(shownAsk(beside).tab).toBe('prs')
})

test('a visit long after Go there opens the page as any visit does', async () => {
  const second = "Answer the Billing tab's question: bring a dismissed glance back when you look at it?"
  const visited = async (after: number) => {
    const panel = await onRowNaming(second)
    panel.click(buttonOf(panel, pageRow(NAMING), 'Go there'))
    later(after)
    await goTo(panel, WORKER)
    return shownAsk(panel).open
  }
  const named = await visited(0)
  startedAfresh()
  expect(await visited(GO_TO_MS)).not.toBe(named)
})

test('Go there opens the page of a session with no pane in this one', async () => {
  const panel = await onRowNaming(ONE)
  copyPlace.paneless = [WORKER.address]
  panel.click(buttonOf(panel, pageRow(NAMING), 'Go there'))
  expect(shownAsk(panel)).toEqual({ key: keyOf(WORKER), tab: 'needsYou', open: FLICK })
  expect(focusedByLook).toEqual([])
})

test("Go there on All goes to the session another one's row names", async () => {
  const panel = await onRowNaming(ONE)
  toAll(panel)
  panel.click(buttonOf(panel, scopedRow(HERE, NAMING), 'Go there'))
  expect(focusedByLook).toEqual([WORKER.address])
})

const OPEN_STEP: Item['helps'] = [{ kind: 'open', path: 'https://example.com' }]

test.each<[string, string, Partial<Item>, Record<string, string>]>([
  ['two sessions share the name', SEVERAL, {}, { [WORKER.address]: 'Billing', [LEAD.address]: 'Billing' }],
  ['no session has the name', SEVERAL, {}, {}],
  ['the row names its own session', SEVERAL, {}, { [HERE.address]: 'Billing' }],
  ['the text only mentions the session', 'Check the Billing totals', {}, { [WORKER.address]: 'Billing' }],
  ['the row has a step of its own', SEVERAL, { helps: OPEN_STEP }, { [WORKER.address]: 'Billing' }],
])('a row offers no Go there when %s', async (_, ask, change, names) => {
  const panel = await onRowNaming(ask, change)
  await withNames(panel, names)
  if (names[HERE.address]) copyPlace.agentLabels = { 'inbox.title': 'Billing' }
  await reread(panel)
  const labels = labelsOn(panel, pageRow(NAMING))
  expect(labels).toContain('Done')
  expect(labels).not.toContain('Go there')
})

test('Go there leaves the row once the session is renamed', async () => {
  const panel = await onRowNaming(SEVERAL)
  expect(labelsOn(panel, pageRow(NAMING))).toContain('Go there')
  await withNames(panel, { [WORKER.address]: 'Invoices' })
  expect(labelsOn(panel, pageRow(NAMING))).not.toContain('Go there')
})
