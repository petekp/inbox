import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { pressOn } from '../../core/runtime/session-presses'
import { withLasts } from '../../core/view/pressed'
import { PRESS_GUARD_MS, SETTLED_MS } from '../../core/view/timing'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Panel,
  buttonOf,
  fileOf,
  folderOf,
  found,
  keyOf,
  later,
  now,
  openedOn,
  pageRow,
  pathOf,
  pressesSent,
  reread,
  scopedRow,
  startedAfresh,
  toAll,
  toTab,
  writeAsks,
} from './agents'
import { allOf, hostTasks, sessionFiles, typeIn, writtenFiles } from './gpui-stand-in'

beforeEach(startedAfresh)

async function onAll(): Promise<Panel> {
  const panel = await openedOn(HERE)
  toAll(panel)
  await panel.settle()
  panel.paint()
  return panel
}

async function onCoordinator(): Promise<Panel> {
  const panel = await openedOn(LEAD)
  toTab(panel, 'needsYou')
  panel.paint()
  return panel
}

async function onEmptyPage(): Promise<Panel> {
  const panel = await openedOn(HERE)
  const file = JSON.parse(fileOf(WORKER, now()))
  const { ledger } = file.session
  const items = ledger.items.filter((i: { id: string }) => i.id === 'd11')
  const findings = ledger.findings.filter((f: { id: string }) => f.id === 'd22')
  file.session.ledger = { ...ledger, items, findings }
  sessionFiles.set(pathOf(WORKER), JSON.stringify(file))
  for (const a of [HERE, LEAD, SAME_ID]) await writeAsks(panel, a, false)
  toTab(panel, 'needsYou')
  panel.paint()
  return panel
}

function lastWritten() {
  const read = pressFile(writtenFiles.at(-1)?.text ?? '')
  if (!read.ok || !isPressFile(read.file)) throw new Error('no press was written')
  return read.file
}

async function hostTakes(panel: Panel) {
  const { id, press, pressedAt, holds } = lastWritten()
  const read = panel.panel.scopes.provider.entryOf(keyOf(WORKER))?.held.read
  if (read?.is !== 'read') throw new Error('the session was not read')
  const { session } = read
  const compare = { comparePage: '', compareInBackground: false }
  const applied = pressOn(session, press, pressedAt, { settleWindowMs: SETTLED_MS, holds }, compare)
  if ('stale' in applied) throw new Error('the press is stale')
  const lastActions = withLasts(session.lastActions, applied.lasts, applied.drop)
  const file = JSON.parse(fileOf(WORKER, now()))
  const taken = { ...session, ledger: applied.ledger, lastActions }
  sessionFiles.set(pathOf(WORKER), JSON.stringify({ ...file, session: taken, lastPress: { id, outcome: 'applied' } }))
  await reread(panel)
}

async function hostSends(panel: Panel, id: string) {
  const file = JSON.parse(sessionFiles.get(pathOf(WORKER)) ?? '')
  file.session.lastActions[id].delivery = { state: 'arrived' }
  sessionFiles.set(pathOf(WORKER), JSON.stringify(file))
  await reread(panel)
}

function wait(panel: Panel, ms: number) {
  for (let left = ms; left > 0; left -= 100) {
    later(100)
    hostTasks().runWaiting(100)
    panel.paint()
  }
}

const rowIds = (panel: Panel) =>
  panel.panel.blocks.flatMap(b =>
    b.kind === 'row' && b.id.startsWith(`scoped:${keyOf(WORKER)}/`) ? [`row ${b.id}`] : [],
  )
const blockOf = (panel: Panel, row: string) => {
  const block = panel.panel.blocks.find(b => `row ${b.id}` === row)
  return block?.kind === 'row' ? block : null
}
const liveOn = (panel: Panel, row: string) =>
  allOf(found(panel.paint(), row)).flatMap(n => (n.label && n.click !== null ? [n.label] : []))

const showsFindings = (open: () => Promise<Panel>) => async () => {
  const panel = await open()
  const fold = allOf(panel.paint()).find(n => n.id?.endsWith('all-finds-toggle') && n.click !== null)
  if (fold) panel.click(fold)
  else toTab(panel, 'findings')
  panel.paint()
  return panel
}

const ROW = scopedRow(WORKER, 'd11')
const FINDING = scopedRow(WORKER, 'd22')

const fixes = (panel: Panel) => panel.click(buttonOf(panel, FINDING, 'Fix'))
const answers = (panel: Panel) => panel.click(buttonOf(panel, ROW, 'Flick'))
const dismisses = (panel: Panel) => panel.click(buttonOf(panel, ROW, 'Dismiss'))
const replies = (panel: Panel) => {
  panel.click(buttonOf(panel, ROW, 'Reply'))
  const { input } = panel.panel
  if (!input) throw new Error('no reply is open')
  typeIn(input.state, 'Ship it')
  panel.click(buttonOf(panel, ROW, 'Send'))
}

const pages = {
  'All sessions': onAll,
  'a coordinator’s page': onCoordinator,
  'the empty page of another session': onEmptyPage,
}
const presses = [
  { what: 'an answer', press: answers, row: ROW, id: 'd11', label: '↳ Sending: Flick', draft: null },
  { what: 'a typed reply', press: replies, row: ROW, id: 'd11', label: '↳ Sending: Ship it', draft: 'Ship it' },
  { what: 'a Fix', press: fixes, row: FINDING, id: 'd22', label: 'Sending: Fix', draft: null },
]

for (const [where, open] of Object.entries(pages))
  for (const { what, press, row, id, label, draft } of presses) {
    const openTab = id === 'd22' ? showsFindings(open) : open
    test(`${what} on ${where} folds its row to what is being sent, and Cancel opens it again`, async () => {
      const panel = await openTab()
      const before = rowIds(panel)
      press(panel)
      panel.paint()
      expect(blockOf(panel, row)?.settled?.label).toBe(label)
      expect(rowIds(panel)).toEqual(before)
      await panel.settle()
      await hostTakes(panel)
      wait(panel, 1_000)
      expect(blockOf(panel, row)?.settled?.label).toBe(label)
      expect(liveOn(panel, row)).toEqual(['Cancel'])

      panel.click(buttonOf(panel, row, 'Cancel'))
      panel.paint()
      expect(blockOf(panel, row)).toMatchObject({ settled: null, isSelected: true })
      expect(panel.panel.input?.state.value() ?? null).toBe(draft)
      await panel.settle()
      expect(lastWritten().press).toEqual({ action: 'undo', id: id })
      await hostTakes(panel)
      wait(panel, SETTLED_MS)
      expect(blockOf(panel, row)).toMatchObject({ settled: null })
      expect(rowIds(panel)).toEqual(before)
    })

    test(`${what} on ${where} that nobody cancels is sent once, and its row leaves`, async () => {
      const panel = await openTab()
      press(panel)
      await panel.settle()
      await hostTakes(panel)
      wait(panel, SETTLED_MS)
      await hostSends(panel, id)
      wait(panel, 1_000)
      expect(rowIds(panel)).not.toContain(row)
      expect(pressesSent()).toEqual([{ folder: folderOf(WORKER), row: id }])
    })
  }

for (const [where, open] of Object.entries(pages))
  test(`a question dismissed on ${where} keeps its place with Undo, then leaves`, async () => {
    const panel = await open()
    const before = rowIds(panel)
    dismisses(panel)
    await panel.settle()
    await hostTakes(panel)
    wait(panel, 1_000)
    expect(rowIds(panel)).toEqual(before)
    expect(liveOn(panel, ROW)).toEqual(['Undo'])
    wait(panel, SETTLED_MS)
    expect(rowIds(panel)).not.toContain(ROW)
  })

const typesOnRow = (panel: Panel) => {
  panel.click(buttonOf(panel, ROW, 'Reply'))
  const { input } = panel.panel
  if (!input) throw new Error('no reply is open')
  panel.paint()
  typeIn(input.state, 'Ship it')
  return input.state
}

for (const [where, open] of Object.entries({ 'All sessions': onAll, 'a coordinator’s page': onCoordinator })) {
  test(`an answer key right after Return sends a typed reply on ${where} answers no other question`, async () => {
    const panel = await open()
    typesOnRow(panel).submit()
    panel.press('b', panel.paint())
    await panel.settle()
    expect(pressesSent()).toEqual([{ folder: folderOf(WORKER), row: 'd11' }])
    later(PRESS_GUARD_MS + 1)
    panel.press('b', panel.paint())
    await panel.settle()
    expect(pressesSent()).toHaveLength(2)
  })

  test(`an option clicked on ${where} while its row's typed reply is being sent answers nothing`, async () => {
    const panel = await open()
    const field = typesOnRow(panel)
    const option = buttonOf(panel, ROW, 'Flick')
    field.submit()
    panel.click(option)
    await panel.settle()
    expect(lastWritten().press).toEqual({ action: 'type', id: 'd11', text: 'Ship it' })
    expect(pressesSent()).toHaveLength(1)
  })
}

const overList = (panel: Panel) => found(panel.paint(), 'inbox-list').pointer?.({}, panel.cx)

for (const [where, open] of Object.entries(pages))
  test(`a question dismissed on ${where} stays while the pointer moves over the list`, async () => {
    const panel = await open()
    dismisses(panel)
    await panel.settle()
    await hostTakes(panel)
    for (let waited = 0; waited < 2 * SETTLED_MS; waited += 100) {
      overList(panel)
      wait(panel, 100)
    }
    expect(rowIds(panel)).toContain(ROW)
    wait(panel, SETTLED_MS)
    expect(rowIds(panel)).not.toContain(ROW)
  })

test('All shows a new page while the pointer moves over a list with a row being sent', async () => {
  const panel = await onAll()
  answers(panel)
  await panel.settle()
  await hostTakes(panel)
  wait(panel, 1_000)
  const root = panel.paint()
  const { pointer } = found(root, 'inbox-list')
  const { page } = panel.panel.steps
  hostTasks().roundsPerDraw = 1
  panel.press('j', root)
  for (let draws = 0; draws < 50 && panel.panel.steps.page === page; draws += 1) {
    later(20)
    pointer?.({}, panel.cx)
    panel.drawAsked()
  }
  hostTasks().roundsPerDraw = Infinity
  expect(panel.panel.steps.page === page).toBe(false)
})

for (const [where, open] of Object.entries(pages))
  test(`the undo key on ${where} takes the row that closed last`, async () => {
    const panel = await open()
    if (where === 'a coordinator’s page') panel.click(buttonOf(panel, pageRow('d11'), 'Dismiss'))
    later(1_000)
    dismisses(panel)
    await panel.settle()
    await hostTakes(panel)
    panel.press('u', panel.paint())
    await panel.settle()
    expect(pressesSent().at(-1)).toEqual({ folder: folderOf(WORKER), row: 'd11' })
    expect(lastWritten().press).toEqual({ action: 'undo', id: 'd11' })
  })

test('Cancel keeps the words of a reply sent from the session’s own page while another reply is open', async () => {
  const panel = await openedOn(WORKER)
  toTab(panel, 'needsYou')
  panel.click(buttonOf(panel, pageRow('d11'), 'Reply'))
  const own = panel.panel.input
  if (!own) throw new Error('no reply is open')
  typeIn(own.state, 'Ship it')
  panel.click(buttonOf(panel, pageRow('d11'), 'Send'))
  await panel.settle()
  await hostTakes(panel)
  toAll(panel)
  await panel.settle()
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd12'), 'Reply'))
  panel.click(buttonOf(panel, ROW, 'Cancel'))
  await panel.settle()
  await hostTakes(panel)
  wait(panel, 1_000)
  expect(rowIds(panel)).toContain(ROW)
  expect(panel.panel.input?.rowId).toBe(scopedRow(WORKER, 'd12').slice('row '.length))
  panel.click(buttonOf(panel, ROW, 'Reply'))
  expect(panel.panel.input?.state.value()).toBe('Ship it')
})

test('a row being sent on All does not count in its heading', async () => {
  const panel = await onAll()
  const countOf = () => {
    const at = panel.panel.blocks.findIndex(b => `row ${b.id}` === ROW)
    const heading = panel.panel.blocks.slice(0, at).findLast(b => b.kind === 'heading')
    return heading?.kind === 'heading' ? heading.count : null
  }
  const count = countOf()
  if (count === null) throw new Error('the heading shows no count')
  answers(panel)
  panel.paint()
  expect(blockOf(panel, ROW)?.settled).not.toBeNull()
  wait(panel, 1_000)
  expect(countOf()).toBe(count - 1 || null)
})

test('a row being sent on a coordinator’s page counts neither in its tab nor in its heading', async () => {
  const panel = await onCoordinator()
  const countsOf = () => {
    const root = panel.paint()
    const tab = allOf(found(root, 'tab needsYou')).flatMap(n => (/^\d+$/.test(n.text ?? '') ? [Number(n.text)] : []))
    const headings = panel.panel.blocks.flatMap(b => (b.kind === 'heading' && b.count !== null ? [b.count] : []))
    return { tab: tab[0], rows: headings.reduce((sum, n) => sum + n, 0) }
  }
  const { tab, rows } = countsOf()
  if (tab === undefined) throw new Error('the tab shows no count')
  answers(panel)
  panel.paint()
  expect(blockOf(panel, ROW)?.settled).not.toBeNull()
  wait(panel, 1_000)
  expect(countsOf()).toEqual({ tab: tab - 1, rows: rows - 1 })
})
