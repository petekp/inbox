import './gpui-stand-in'
import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { demoSession } from '../../core/view/demo'
import { SETTLED_MS } from '../../core/view/timing'
import type { PaneScope } from '../src/scope'
import { NOW } from './fixtures'
import {
  allOf,
  elements,
  focusTerminal,
  focusedByLook,
  keysHolder,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  typeIn,
  writtenFiles,
} from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { PAGES, SHARES_PAINTED, agentAt, buttonIn, drawn, nodeIn, openOn, pressesSent, stopDraw } from './stopped-draws'
import type { Panel } from './stopped-draws'

const FINDING = 'd20'
const OTHER = agentAt('t5', { [SESSION_LABEL]: 's-other', [HOME_LABEL]: '/app' })

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))

beforeEach(() => {
  later(SETTLED_MS)
  writtenFiles.length = 0
})
afterEach(() => {
  elements.stopAt = Infinity
  setExtraTerminals([])
  focusTerminal('t1')
})

async function openedBeside(): Promise<Panel> {
  const panel = await openPanel()
  setExtraTerminals([OTHER])
  const from = { host: 'claude-code' as const, agent: 'Claude', sessionId: 's-other', terminal: 't5', writtenAt: NOW }
  sessionFiles.set(
    'here /app/inbox/sessions/s-other.json',
    JSON.stringify(herdrEnvelope(from, demoSession(NOW, 'Claude'))),
  )
  panel.paint()
  await panel.settle()
  await panel.panel.scopes.provider.refresh(panel.cx as never, false, clock)
  panel.paint()
  later(1_000)

  return panel
}

async function turnCount(): Promise<number> {
  const panel = await openedBeside()
  focusTerminal('t5')
  const { count } = drawn(panel)
  focusTerminal('t1')

  return count
}

const fieldOn = (panel: Panel) => {
  const field = panel.panel.input?.state
  if (!field) throw new Error('no reply field is open')

  return field
}

const clickList = (panel: Panel, root: Painted) => panel.click(nodeIn(root, n => n.id === 'inbox-list', 'the list'))

const FIELD_MOVES: { name: string; move: (panel: Panel, root: Painted) => void; text: string }[] = [
  {
    name: 'a letter',
    move: (panel, root) => {
      panel.press('a', root)
      typeIn(fieldOn(panel), 'Pin a')
      panel.press('b', root)
      typeIn(fieldOn(panel), 'Pin ab')
    },
    text: 'Pin ab',
  },
  {
    name: 'a click on the list and a letter',
    move: (panel, root) => {
      clickList(panel, root)
      panel.press('b', root)
      typeIn(fieldOn(panel), 'Pin b')
    },
    text: 'Pin b',
  },
  { name: 'a paste', move: panel => typeIn(fieldOn(panel), 'Pin a longer reply'), text: 'Pin a longer reply' },
]

for (const { name, move, text } of FIELD_MOVES) {
  test(`${name} goes to the reply field on screen when the draw of another session was stopped`, async () => {
    const count = await turnCount()
    for (const share of SHARES_PAINTED) {
      writtenFiles.length = 0
      const panel = await openedBeside()
      const left = panel.panel.page
      panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
      const onScreen = drawn(panel)
      const field = fieldOn(panel)
      typeIn(field, 'Pin ')
      focusTerminal('t5')
      stopDraw(panel, share, count)
      move(panel, onScreen.root)

      expect(pressesSent()).toEqual([])
      expect(fieldOn(panel)).toBe(field)
      expect(keysHolder() as unknown).toBe(field)
      expect(left.ui.drafts.d11?.text).toBe(text)

      panel.paint()
      expect([panel.panel.page.key, panel.panel.input, left.ui.typing]).toEqual(['herdr:local:s-other', null, null])
      expect(left.ui.drafts.d11?.text).toBe(text)
      focusTerminal('t1')
    }
  })
}

test('a reply sent from the field on screen when the draw of another session was stopped goes to its question', async () => {
  const count = await turnCount()
  for (const share of SHARES_PAINTED) {
    writtenFiles.length = 0
    const panel = await openedBeside()
    panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
    panel.paint()
    focusTerminal('t5')
    stopDraw(panel, share, count)
    const field = fieldOn(panel)
    typeIn(field, 'Pinch only')
    ;(field as unknown as { submit(): void }).submit()
    await panel.settle()

    expect(pressesSent()).toMatchObject([{ session: 's1', press: { action: 'type', id: 'd11', text: 'Pinch only' } }])
    focusTerminal('t1')
  }
})

test('a stop while the pane leaves a page is made good by the next draw', async () => {
  const panel = await openedBeside()
  const left = panel.panel.page
  panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
  panel.paint()
  const leave = spyOn(left, 'leave').mockImplementationOnce(() => {
    throw new Error('interrupted')
  })
  focusTerminal('t5')
  expect(() => panel.paint()).toThrow('interrupted')
  leave.mockRestore()
  panel.paint()

  expect([panel.panel.page.key, panel.panel.input, left.ui.typing]).toEqual(['herdr:local:s-other', null, null])
})

test('Reply on a finding of All opens its field when the draw of the session, chosen after it, was stopped', async () => {
  const panel = await openOn({ kind: 'all' })
  panel.press('w')
  const closed = nodeIn(panel.paint(), n => n.id === `row scoped:herdr:local:s1/${FINDING}`, FINDING)
  if (allOf(closed).every(n => n.label !== 'Reply')) panel.click(closed)
  const onScreen = panel.paint()
  panel.panel.showSessionTab(null, panel.cx as never)
  stopDraw(panel, 0, 1)
  panel.click(buttonIn(onScreen, `scoped:herdr:local:s1/${FINDING}`, 'Reply'))
  panel.paint()

  expect(panel.panel.scopes.typing).toBe(`scoped:herdr:local:s1/${FINDING}`)
})

test("Reply on a supervisor's Group opens its field when the draw of its own page, chosen after it, was stopped", async () => {
  const panel = await openPanel()
  const child = { [SESSION_LABEL]: 's-child', 'fleet.parent': 't1', 'fleet.role': 'coordinator' }
  setExtraTerminals([agentAt('t4', child)])
  panel.paint()
  await panel.settle()
  const rowId = 'scoped:herdr:local:s1/d11'
  const row = nodeIn(panel.paint(), n => n.id === `row ${rowId}`, rowId)
  if (allOf(row).every(n => n.label !== 'Reply')) panel.click(row)
  const onScreen = panel.paint()
  panel.panel.showSessionTab('needsYou', panel.cx as never)
  expect(panel.panel.scopes.isShowingZoomed('t1', clock)).toBe(false)
  stopDraw(panel, 0, 1)
  panel.click(buttonIn(onScreen, rowId, 'Reply'))
  panel.paint()

  expect(panel.panel.scopes.typing).toBe(rowId)
})

const CHOICES: { name: string; choose: (panel: Panel) => void; to: PaneScope['kind'] }[] = [
  { name: 'the session', choose: panel => panel.panel.showSessionTab(null, panel.cx as never), to: 'follow' },
  { name: 'All', choose: panel => panel.panel.showAllTab(panel.cx as never), to: 'all' },
]

for (const { name, scope, idOf } of PAGES) {
  for (const { name: chosen, choose } of CHOICES.filter(c => c.to !== scope.kind)) {
    test(`Reply on ${name} opens its field when the draw of ${chosen}, chosen after it, was stopped`, async () => {
      const twin = await openOn(scope)
      choose(twin)
      const { count } = drawn(twin)
      for (const share of SHARES_PAINTED) {
        const panel = await openOn(scope)
        const row = nodeIn(drawn(panel).root, n => n.id === `row ${idOf('d11')}`, 'd11')
        if (allOf(row).every(n => n.label !== 'Reply')) panel.click(row)
        later(1_000)
        const onScreen = drawn(panel)
        choose(panel)
        stopDraw(panel, share, count)
        panel.click(buttonIn(onScreen.root, idOf('d11'), 'Reply'))
        typeIn(fieldOn(panel), 'Pinch')
        const root = panel.paint()

        expect(allOf(nodeIn(root, n => n.id === `row ${idOf('d11')}`, 'd11')).some(n => n.field !== null)).toBe(true)
        expect([panel.panel.scopes.scope, fieldOn(panel).value()]).toEqual([scope, 'Pinch'])
      }
    })
  }
}

test('Escape gives the keys to the terminal of the session on screen when the draw of another was stopped', async () => {
  const count = await turnCount()
  for (const share of SHARES_PAINTED) {
    const panel = await openedBeside()
    const onScreen = drawn(panel)
    focusTerminal('t5')
    stopDraw(panel, share, count)
    focusedByLook.length = 0
    panel.press('escape', onScreen.root)

    expect(focusedByLook).toEqual(['t1'])
    focusTerminal('t1')
  }
})

test('the list on screen stays where it is scrolled until a draw of another session finishes', async () => {
  const count = await turnCount()
  for (const share of SHARES_PAINTED) {
    const panel = await openedBeside()
    const list = panel.panel.scroll?.of('needsYou') as unknown as { y: number }
    list.y = 120
    focusTerminal('t5')
    stopDraw(panel, share, count)
    expect(list.y).toBe(120)
    panel.paint()
    await panel.settle()
    panel.paint()
    expect(list.y).toBe(0)
    focusTerminal('t1')
  }
})

test('a pane that goes back to its terminal after a stopped draw of another session keeps its field', async () => {
  const count = await turnCount()
  for (const share of SHARES_PAINTED) {
    const panel = await openedBeside()
    panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
    panel.paint()
    const field = fieldOn(panel)
    typeIn(field, 'Pinch')
    focusTerminal('t5')
    stopDraw(panel, share, count)
    let cancelled = 0
    panel.panel.pageToDraw.outTimer = { cancel: () => void (cancelled += 1) }
    focusTerminal('t1')
    panel.paint()
    expect(cancelled).toBe(1)

    expect([panel.panel.page.key, panel.panel.page.ui.typing]).toEqual(['herdr:local:s1', 'd11'])
    expect(fieldOn(panel)).toBe(field)
  }
})

test('a list the look sends to its top stays where it is on screen until a draw finishes', async () => {
  const panel = await openedBeside()
  const list = panel.panel.scroll?.of('needsYou') as unknown as { y: number }
  const { count } = drawn(panel)
  for (const share of SHARES_PAINTED) {
    list.y = 120
    panel.panel.page.run({ kind: 'tab-shown', tab: 'needsYou', startsOver: true }, null, panel.cx as never)
    stopDraw(panel, share, count)
    expect(list.y).toBe(120)
    panel.paint()
    expect(list.y).toBe(0)
  }
})

test('a field opened on a session the pane just turned to stays open', async () => {
  const panel = await openedBeside()
  focusTerminal('t5')
  panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
  panel.paint()

  expect([panel.panel.page.key, panel.panel.page.ui.typing]).toEqual(['herdr:local:s-other', 'd11'])
})

test('Reply on All keeps its field when a stopped draw had turned the page under it to another session', async () => {
  const panel = await openedBeside()
  panel.panel.showAllTab(panel.cx as never)
  const rowId = 'scoped:herdr:local:s1/d11'
  const row = nodeIn(panel.paint(), n => n.id === `row ${rowId}`, rowId)
  if (allOf(row).every(n => n.label !== 'Reply')) panel.click(row)
  const onScreen = panel.paint()
  focusTerminal('t5')
  panel.panel.showSessionTab(null, panel.cx as never)
  stopDraw(panel, 0, 1)
  panel.click(buttonIn(onScreen, rowId, 'Reply'))
  const field = fieldOn(panel)
  panel.paint()

  expect(panel.panel.input?.state).toBe(field)
  expect(panel.panel.scopes.typing).toBe(rowId)
})

test('Reply on a Group opens its field when the draw that lets go of the Group was stopped', async () => {
  const panel = await openOn({ kind: 'fleet', rootKey: 'herdr:local:s1' })
  const rowId = 'scoped:herdr:local:s1/d11'
  const row = nodeIn(panel.paint(), n => n.id === `row ${rowId}`, rowId)
  if (allOf(row).every(n => n.label !== 'Reply')) panel.click(row)
  const onScreen = panel.paint()
  setExtraTerminals([])
  later(60_000)
  stopDraw(panel, 0, 1)
  panel.click(buttonIn(onScreen, rowId, 'Reply'))
  panel.paint()

  expect(panel.panel.scopes.typing).toBe(rowId)
})

const TO_SESSION: { name: string; choose: (panel: Panel, root: Painted) => void }[] = [
  {
    name: "a click on the session's name",
    choose: (panel, root) => panel.click(nodeIn(root, n => n.id === 'footer-exit-all', "the session's name")),
  },
  { name: 'Left', choose: (panel, root) => panel.press('left', root) },
]

for (const { name, choose } of TO_SESSION) {
  test(`Return sends no half-typed reply that All covered when ${name} shows another session`, async () => {
    const panel = await openedBeside()
    const left = panel.panel.page
    panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
    panel.paint()
    typeIn(fieldOn(panel), 'Half a repl')
    panel.panel.showAllTab(panel.cx as never)
    panel.paint()
    focusTerminal('t5')
    const onScreen = panel.paint()
    later(1_000)
    choose(panel, onScreen)
    const field = panel.panel.input?.state as unknown as { submit(): void } | undefined
    field?.submit()
    await panel.settle()

    expect(pressesSent()).toEqual([])
    panel.paint()
    expect([panel.panel.page.key, panel.panel.input, keysHolder()]).toEqual(['herdr:local:s-other', null, 'panel'])
    focusTerminal('t1')
    panel.paint()
    expect([panel.panel.page === left, left.ui.drafts.d11?.text]).toEqual([true, 'Half a repl'])
  })
}

test('a session counts as looked at from its first draw, stopped or not', async () => {
  for (const isStopped of [false, true]) {
    const panel = await openedBeside()
    focusTerminal('t5')
    if (isStopped) stopDraw(panel, 0, 1)
    panel.paint()

    expect([panel.panel.page.key, panel.panel.page.ui.shownSince]).toEqual(['herdr:local:s-other', clock])
  }
})
