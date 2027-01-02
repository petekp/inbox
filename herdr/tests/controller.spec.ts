import { expect, setSystemTime, spyOn, test } from 'bun:test'

import { demoSession } from '../../core/view/demo'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { closeItem } from '../../core/domain/ledger-close'
import { FOLD_QUIET_MS, PRESS_GUARD_MS, SETTLED_MS, TAB_KEPT_MS } from '../../core/view/timing'
import type { SessionView } from '../../core/view/session-view'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiEvent, UiState } from '../../core/view/ui-controller-types'
import type { Session } from '../../types'
import type { Block } from '../src/blocks'
import { HERDR_LOOK, applyEvents, lookUiOf } from '../src/controller'
import { tabBlocks } from '../src/draw'
import { rowWaits } from '../src/tab-rows'
import { paintPage, paintUntil, paintUpdate, showEveryOther, showOthers, waitForLock } from './agents'
import { AGENT, NOW, demoEnvelopeText, demoScreen, withDismissedAsk } from './fixtures'
import {
  allOf,
  focusTerminal,
  giveKeysElsewhere,
  keysHolder,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  typeIn,
} from './gpui-stand-in'

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))
setSystemTime(new Date(clock))

type Panel = Awaited<ReturnType<typeof openPanel>>

function found<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} is not drawn`)

  return value
}

const nodeOf = (panel: Panel, id: string) =>
  found(
    allOf(paintPage(panel)).find(n => n.id === id),
    id,
  )
const buttonOf = (panel: Panel, rowId: string, label: string) => {
  const row = () => nodeOf(panel, `row ${rowId}`)
  showOthers(panel, row, label)

  return found(
    allOf(row()).find(n => n.label === label),
    `${label} on ${rowId}`,
  )
}
const useList = (panel: Panel, by: 'pointer' | 'wheel') =>
  found(nodeOf(panel, 'inbox-list')[by], `the list's ${by} handler`)({}, panel.cx as never)
const selectedIn = (blocks: Block[]) => blocks.find(b => b.kind === 'row' && b.isSelected)?.id ?? null
const isDrawn = (blocks: Block[], id: string) => blocks.some(b => b.kind === 'row' && b.id === id)

const demo = () => demoSession(NOW, AGENT)
const emptied = (s: Session): Session => ({ ...s, ledger: { ...s.ledger, items: [], findings: [] } })
const closedByAgent = (s: Session, id: string, at: number): Session => ({
  ...s,
  ledger: closeItem(s.ledger, id, { how: 'claude', outcome: 'handled' }, at),
})

async function opened() {
  later(SETTLED_MS)
  const panel = await openPanel()
  panel.paint()

  return panel
}

test('a press on a row the agent closed since the last draw moves on as any press does, and the next key presses no row it has not drawn', async () => {
  const selectedAfter = async (isClosed: boolean) => {
    const panel = await opened()
    showEveryOther(panel)
    panel.paint()
    later(SETTLED_MS)
    const root = panel.paint()
    if (isClosed) await panel.publish(closedByAgent(demo(), 'd11', clock))
    panel.press('b', root)
    panel.press('b', root)
    expect(panel.panel.page.queue.outs.map(o => o.rowId)).toEqual(['d11'])
    panel.paint()

    return selectedIn(panel.panel.blocks)
  }

  expect(await selectedAfter(true)).toBe('d12')
  expect(await selectedAfter(false)).toBe('d12')
})

test('rows that arrive while the shown tab is empty move the look to their tab, once the list is quiet', async () => {
  const run = async (isPointing: boolean) => {
    const panel = await opened()
    await panel.publish(emptied(demo()))
    later(2 * FOLD_QUIET_MS)
    const arrived = {
      ...emptied(demo()),
      ledger: { ...emptied(demo()).ledger, findings: demo().ledger.findings.slice(0, 1) },
    }
    if (isPointing) useList(panel, 'pointer')
    await panel.publish(arrived)
    const atArrival = panel.panel.page.ui.tab
    later(FOLD_QUIET_MS)
    panel.run([{ type: 'tick' }])

    return [atArrival, panel.panel.page.ui.tab]
  }
  expect(await run(true)).toEqual(['needsYou', 'findings'])
  expect(await run(false)).toEqual(['findings', 'findings'])
})

test('following another session and coming back keeps the tab for a minute, then shows Asks when a row waits there', async () => {
  const panel = await opened()
  const tabAfter = async (ms: number) => {
    panel.click(nodeOf(panel, 'tab findings'))
    focusTerminal('t2')
    panel.paint()
    setSystemTime(new Date(Date.now() + ms))
    focusTerminal('t1')
    panel.paint()
    await panel.settle()
    return panel.panel.page.ui.tab
  }
  expect(await tabAfter(TAB_KEPT_MS - 1)).toBe('findings')
  expect(await tabAfter(TAB_KEPT_MS)).toBe('needsYou')
})

test('each tab keeps its own cursor', async () => {
  const panel = await opened()
  panel.click(nodeOf(panel, 'row d13'))
  panel.click(nodeOf(panel, 'tab findings'))
  panel.paint()
  panel.click(nodeOf(panel, 'row d21'))
  panel.paint()
  expect(selectedIn(panel.panel.blocks)).toBe('d21')
  panel.click(nodeOf(panel, 'tab needsYou'))
  panel.paint()
  expect(selectedIn(panel.panel.blocks)).toBe('d13')
})

test('a separate click presses a button on a row a click just opened, and the second click of a double-click presses none', async () => {
  const panel = await opened()
  panel.click(nodeOf(panel, 'row d13'))
  const explain = () => buttonOf(panel, 'd13', 'Explain')
  panel.click(explain(), {}, 2)
  expect(panel.panel.page.queue.outs).toEqual([])
  waitForLock(panel, later)
  panel.click(explain())
  expect(panel.panel.page.queue.outs.map(o => o.rowId)).toEqual(['d13'])
})

test('the agent’s close of the open row opens the next row only once the list was quiet for FOLD_QUIET_MS', async () => {
  const run = async (isScrolled: boolean) => {
    const panel = await opened()
    panel.click(nodeOf(panel, 'row d13'))
    later(2 * FOLD_QUIET_MS)
    if (isScrolled) useList(panel, 'wheel')
    const { page } = panel.panel
    await panel.publish(closedByAgent(demo(), 'd13', clock))
    const published = page.entry?.held.read
    if (published?.is !== 'read') throw new Error('The closed row was not published')
    paintUntil(
      panel,
      () => page.readSession === published && page.view !== null && panel.panel.viewDrawn(page) === page.view,
    )
    const atClose = selectedIn(panel.panel.blocks)
    later(FOLD_QUIET_MS)
    panel.run([{ type: 'tick' }])
    paintUpdate(panel)

    return [atClose, selectedIn(panel.panel.blocks)]
  }
  expect(await run(true)).toEqual([null, 'd15'])
  expect(await run(false)).toEqual(['d15', 'd15'])
})

test('a pointer moving over the list holds a row the agent closed past its fold, until the list is quiet', async () => {
  const run = async (isPointing: boolean) => {
    const panel = await opened()
    const closedAt = clock
    await panel.publish(closedByAgent(demo(), 'd15', closedAt))
    later(SETTLED_MS - 300)
    const point = () => useList(panel, 'pointer')
    if (isPointing) point()
    later(400)
    if (isPointing) point()
    later(400)
    panel.run([{ type: 'tick' }])
    panel.paint()
    const isHeld = isDrawn(panel.panel.blocks, 'd15')
    later(FOLD_QUIET_MS)
    panel.run([{ type: 'tick' }])
    panel.paint()

    return [isHeld, isDrawn(panel.panel.blocks, 'd15')]
  }
  expect(await run(true)).toEqual([true, false])
  expect(await run(false)).toEqual([false, false])
})

test('a read, a tick or a pointer over the list leaves the keys where the person put them', async () => {
  const panel = await opened()
  giveKeysElsewhere()
  await panel.publish(demo())
  panel.run([{ type: 'tick' }])
  useList(panel, 'pointer')
  expect(keysHolder()).toBeNull()
})

test('a reply folds its row at the press, and Cancel opens the row with the words in its field', async () => {
  const panel = await opened()
  panel.click(nodeOf(panel, 'row d13'))
  waitForLock(panel, later)
  panel.click(buttonOf(panel, 'd13', 'Reply'))
  typeIn(found(panel.panel.input, 'the reply field').state, 'Use the cache')
  panel.click(buttonOf(panel, 'd13', 'Send'))
  expect(panel.panel.page.ui.typing).toBeNull()
  paintUpdate(panel)
  later(SETTLED_MS / 2)
  panel.paint()
  later(PRESS_GUARD_MS + 1)
  panel.click(buttonOf(panel, 'd13', 'Cancel'))
  paintUpdate(panel)
  panel.panel.syncInput(false)
  expect(panel.panel.page.ui.typing).toBe('d13')
  expect(panel.panel.input?.state.value()).toBe('Use the cache')
})

const FACTS = { isFetchingPrs: false, hasAsksBlocker: false, lastTypedMessageAt: null }
const readOn = (ui: UiState, view: SessionView, at: number, more: UiEvent[] = []) =>
  applyEvents(ui, view, [{ type: 'read', host: FACTS }, ...more], at).ui
const pickedOn = (id: string) => {
  const { view } = demoScreen()
  const start = applyEvents(freshUi(HERDR_LOOK), view, [{ type: 'opened' }], NOW - 3000).ui

  return readOn(start, view, NOW - 2900, [{ type: 'select', tab: 'needsYou', id, by: 'key' }])
}

test('closing the open row opens the next row that waits after it, keeps it once the row folds, and Undo reopens it', () => {
  const closing = withDismissedAsk('d13', NOW - 500)
  const moved = readOn(pickedOn('d13'), closing.view, NOW)
  expect(selectedIn(tabBlocks(closing, lookUiOf(moved, closing.view)))).toBe('d15')
  const folded = withDismissedAsk('d13', NOW - SETTLED_MS - 5000)
  expect(selectedIn(tabBlocks(folded, lookUiOf(moved, folded.view)))).toBe('d15')
  const undo = applyEvents(
    moved,
    closing.view,
    [{ type: 'press', press: { action: 'undo', id: 'd13' }, by: 'key' }],
    NOW,
  )
  const outcome = { error: null, note: null, isUnconfirmed: false }
  const undone = readOn(undo.ui, demoScreen().view, NOW + 10, [{ type: 'press-settled', pressId: 1, outcome }])
  expect(selectedIn(tabBlocks(demoScreen(), lookUiOf(undone, demoScreen().view)))).toBe('d13')
})

test('a selected row that did not wait, such as a handed-off one, stays open', () => {
  const { view } = demoScreen()
  expect(rowWaits(demoScreen(), { tab: 'needsYou', optionsShown: [] }).find(r => r.id === 'd18')?.isWaiting).toBe(false)
  const ui = readOn(pickedOn('d18'), view, NOW)
  expect(selectedIn(tabBlocks(demoScreen(), lookUiOf(ui, view)))).toBe('d18')
})

const OTHER = {
  address: 't9',
  labels: { [SESSION_LABEL]: 's9', [HOME_LABEL]: '/app' },
  program: { name: 'Claude Code', shell: false },
  state: 'live',
  report: { app: 'claude-code' },
}

for (const change of ['unchanged', 'changed']) {
  test(`the pane reads its session's file again when it comes back from All, with the file ${change}`, async () => {
    const file = 'here /app/inbox/sessions/s1.json'
    const panel = await opened()
    const before = panel.panel.page.read
    if (before?.is !== 'read') throw new Error('the panel read no session')
    const place = panel.panel.page.entry?.place
    if (place === undefined) throw new Error('the page has no session')
    setExtraTerminals([OTHER])
    panel.paint()
    panel.click(nodeOf(panel, 'back'))
    paintPage(panel)
    expect(panel.panel.pages.top.is).toBe('all')
    await panel.settle()
    const writtenAt = change === 'changed' ? NOW + 5_000 : before.envelope.writtenAt
    if (change === 'changed') sessionFiles.set(file, demoEnvelopeText({ writtenAt }))
    const reads = spyOn(place, 'read')
    try {
      panel.click(nodeOf(panel, 'page-here'))
      paintPage(panel)
      await panel.settle()
      paintPage(panel)
      expect(reads).toHaveBeenCalledTimes(1)
      expect(panel.panel.page.key).toBe('herdr:local:s1')
      expect(panel.panel.page.readSession?.envelope.writtenAt).toBe(writtenAt)
    } finally {
      reads.mockRestore()
      sessionFiles.delete(file)
    }
  })
}
