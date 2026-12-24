import './gpui-stand-in'
import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { demoSession } from '../../core/view/demo'
import { SETTLED_MS } from '../../core/view/timing'
import { HERE, nameOn } from './agents'
import { steps } from './counted-mod'
import { NOW } from './fixtures'
import {
  allOf,
  focusTerminal,
  focusedByLook,
  giveKeysElsewhere,
  keysHolder,
  sessionFiles,
  setExtraTerminals,
  typeIn,
  writtenFiles,
} from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import type { SessionPage } from '../src/session-page'
import {
  PAGES,
  SHARES_DONE,
  SHARES_OF_PAGE,
  agentAt,
  buttonIn,
  drawn,
  drawnAgain,
  nodeIn,
  openCounted,
  openOn,
  pressesSent,
  stopStep,
} from './stopped-draws'
import type { PageOn, Panel } from './stopped-draws'

const OTHER = agentAt('t5', { [SESSION_LABEL]: 's-other', [HOME_LABEL]: '/app' })

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))

beforeEach(() => {
  later(SETTLED_MS)
  writtenFiles.length = 0
})
afterEach(() => {
  steps.stopAt = Infinity
  setExtraTerminals([])
  focusTerminal('t1')
})

async function openedBeside(): Promise<Panel> {
  const panel = await openCounted()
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
    for (const share of SHARES_DONE) {
      writtenFiles.length = 0
      const panel = await openedBeside()
      const left = panel.panel.page
      panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
      const onScreen = drawn(panel)
      const field = fieldOn(panel)
      typeIn(field, 'Pin ')
      focusTerminal('t5')
      stopStep(panel, share, count)
      move(panel, onScreen.root)

      expect(pressesSent()).toEqual([])
      expect(fieldOn(panel)).toBe(field)
      expect(keysHolder() as unknown).toBe(field)
      expect(left.ui.drafts.d11?.text).toBe(text)

      drawnAgain(panel, later)
      await panel.settle()
      expect([panel.panel.page.key, panel.panel.input, left.ui.typing]).toEqual(['herdr:local:s-other', null, null])
      expect(left.ui.drafts.d11?.text).toBe(text)
      focusTerminal('t1')
    }
  })
}

test('a reply sent from the field on screen when the draw of another session was stopped goes to its question', async () => {
  const count = await turnCount()
  for (const share of SHARES_DONE) {
    writtenFiles.length = 0
    const panel = await openedBeside()
    panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
    panel.paint()
    focusTerminal('t5')
    stopStep(panel, share, count)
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

function readyToReply(panel: Panel, rowId: string) {
  const row = nodeIn(panel.paint(), n => n.id === `row ${rowId}`, rowId)
  if (allOf(row).every(n => n.label !== 'Reply')) panel.click(row)
  later(1_000)

  return drawn(panel)
}

const typingOn = ({ panel: { pages } }: Panel) => (pages.list ? pages.list.typing : pages.typingOn(pages.page))
const isTab = (id: string) => (n: Painted) => n.id === `tab ${id}`

const CHOICES: { name: string; from: PageOn[]; choose: (panel: Panel, root: Painted) => void }[] = [
  {
    name: 'All',
    from: ['session', 'group'],
    choose: (panel, root) => panel.click(nodeIn(root, n => n.id === 'back', 'back')),
  },
  { name: 'Help', from: ['session', 'group', 'all'], choose: (panel, root) => panel.press('?', root) },
  { name: 'the session', from: ['all'], choose: (panel, root) => panel.click(nameOn(root, HERE)) },
  {
    name: "the session's own tab",
    from: ['group'],
    choose: (panel, root) => panel.click(nodeIn(root, isTab('needsYou'), 'Asks')),
  },
]

for (const { name, on, idOf } of PAGES) {
  for (const { name: chosen, choose } of CHOICES.filter(c => c.from.includes(on))) {
    test(`Reply on ${name} opens its field when the draw of ${chosen}, chosen after it, was stopped`, async () => {
      const rowId = idOf('d11')
      const twin = await openOn(on)
      const ready = readyToReply(twin, rowId)
      const { count } = drawn(twin, () => choose(twin, ready.root))
      for (const share of SHARES_DONE) {
        const panel = await openOn(on)
        const onScreen = readyToReply(panel, rowId)
        const { page, list } = panel.panel.pages
        stopStep(panel, share, count, () => choose(panel, onScreen.root))
        panel.click(buttonIn(onScreen.root, rowId, 'Reply'))
        typeIn(fieldOn(panel), 'Pinch')
        const root = drawnAgain(panel, later)

        expect(allOf(nodeIn(root, n => n.id === `row ${rowId}`, 'd11')).some(n => n.field !== null)).toBe(true)
        expect([panel.panel.pages.page === page, panel.panel.pages.list === list]).toEqual([true, true])
        expect([typingOn(panel), fieldOn(panel).value()]).toEqual([rowId, 'Pinch'])
      }
    })

    test(`letters go to the open field on ${name} when the draw of ${chosen}, chosen after it, was stopped`, async () => {
      const rowId = idOf('d11')
      const twin = await openOn(on)
      const ready = readyToReply(twin, rowId)
      const { count } = drawn(twin, () => choose(twin, ready.root))
      for (const share of SHARES_DONE) {
        writtenFiles.length = 0
        const panel = await openOn(on)
        panel.click(buttonIn(readyToReply(panel, rowId).root, rowId, 'Reply'))
        const onScreen = drawn(panel)
        const field = fieldOn(panel)
        const { page, list } = panel.panel.pages
        stopStep(panel, share, count, () => {
          if (chosen === 'Help') panel.click(nodeIn(onScreen.root, n => n.id === 'help', 'Help'))
          else choose(panel, onScreen.root)
        })
        for (const key of ['a', 'b', '1']) panel.press(key, onScreen.root)
        typeIn(field, 'Pin')
        await panel.settle()

        expect(pressesSent()).toEqual([])
        expect(fieldOn(panel)).toBe(field)
        expect(keysHolder() as unknown).toBe(field)
        expect(list ? list.drafts.get(rowId) : page.ui.drafts[rowId]?.text).toBe('Pin')
      }
    })
  }
}

test('Escape gives the keys to the terminal of the session on screen when the draw of another was stopped', async () => {
  const count = await turnCount()
  for (const share of SHARES_DONE) {
    const panel = await openedBeside()
    const onScreen = drawn(panel)
    focusTerminal('t5')
    stopStep(panel, share, count)
    focusedByLook.length = 0
    panel.press('escape', onScreen.root)

    expect(focusedByLook).toEqual(['t1'])
    focusTerminal('t1')
  }
})

function heldTimer(page: SessionPage) {
  const timer = { cancelled: 0 }
  page.outTimer = { cancel: () => void (timer.cancelled += 1) }

  return timer
}

test('a page chosen in a stopped draw keeps no timer once a Reply on screen holds the pane where it is', async () => {
  const panel = await openedBeside()
  const onScreen = readyToReply(panel, 'd11')
  stopStep(panel, 0, 1, () => panel.click(nodeIn(onScreen.root, n => n.id === 'back', 'back')))
  const timer = heldTimer(panel.panel.nextPages().page)
  panel.click(buttonIn(onScreen.root, 'd11', 'Reply'))

  expect(timer.cancelled).toBe(1)
})

test('a move on All after a stopped draw ends the highlight on the session the person came back from', async () => {
  const panel = await openedBeside()
  panel.click(nodeIn(panel.paint(), n => n.id === 'back', 'back'))
  const { root } = drawn(panel)
  expect(panel.panel.pages.stack.leftKey).toBe('herdr:local:s1')
  stopStep(panel, 0, 1)
  panel.press('j', root)
  drawnAgain(panel, later)

  expect(panel.panel.pages.stack.leftKey).toBeNull()
})

test('the keys stay in the terminal the person went back to after a stopped draw that closed Help', async () => {
  const panel = await openedBeside()
  panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
  panel.paint()
  panel.click(nodeIn(panel.paint(), n => n.id === 'help', 'Help'))
  const { root } = drawn(panel)
  await panel.settle()
  stopStep(panel, 0, 1, () => {
    panel.press('?', root)
    focusTerminal('t5')
  })
  focusTerminal('t1')
  giveKeysElsewhere()
  drawnAgain(panel, later)
  await panel.settle()

  expect(keysHolder()).toBeNull()
})

test('a pane that goes back to its terminal after a stopped draw of another session keeps its field', async () => {
  const count = await turnCount()
  for (const share of SHARES_OF_PAGE) {
    const panel = await openedBeside()
    panel.click(buttonIn(panel.paint(), 'd11', 'Reply'))
    panel.paint()
    const field = fieldOn(panel)
    const { scroll, page } = panel.panel
    const list = page.homeKey && (scroll?.of(scroll.placeOf(page.homeKey, 'needsYou')) as unknown as { y: number })
    if (!list) throw new Error('the panel shows no session')
    list.y = 120
    typeIn(field, 'Pinch')
    panel.paint()
    focusTerminal('t5')
    stopStep(panel, share, count)
    const timer = heldTimer(panel.panel.nextPages().page)
    focusTerminal('t1')
    drawnAgain(panel, later)
    expect([timer.cancelled, list.y]).toEqual([1, 120])

    expect([panel.panel.page.key, panel.panel.page.ui.typing]).toEqual(['herdr:local:s1', 'd11'])
    expect(fieldOn(panel)).toBe(field)
  }
})

test('a list the look sends to its top stays where it is on screen until a draw finishes', async () => {
  const panel = await openedBeside()
  const { scroll, page } = panel.panel
  if (scroll === null || page.homeKey === null) throw new Error('the panel shows no session')
  const list = scroll.of(scroll.placeOf(page.homeKey, 'needsYou')) as unknown as { y: number }
  const { count } = drawn(panel)
  for (const share of SHARES_DONE) {
    list.y = 120
    panel.panel.page.run(
      { kind: 'tab-shown', tab: 'needsYou', startsOver: true },
      null,
      panel.panel.steps.contextOf(panel.cx as never),
    )
    stopStep(panel, share, count)
    expect(list.y).toBe(120)
    drawnAgain(panel, later)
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

test('Reply on the page the person left turns to the terminal they went to, once a draw of it finishes', async () => {
  const panel = await openedBeside()
  const rowId = 'd11'
  const onScreen = readyToReply(panel, rowId)
  focusTerminal('t5')
  stopStep(panel, 0, 1)
  panel.click(buttonIn(onScreen.root, rowId, 'Reply'))
  drawnAgain(panel, later)
  await panel.settle()

  expect([panel.panel.page.key, panel.panel.input]).toEqual(['herdr:local:s-other', null])
})

test('Reply on a Group tab opens its field when the draw that lets go of the Group was stopped', async () => {
  const panel = await openOn('group')
  const rowId = 'scoped:herdr:local:s1/d11'
  const onScreen = readyToReply(panel, rowId)
  setExtraTerminals([])
  later(60_000)
  stopStep(panel, 0, 1)
  panel.click(buttonIn(onScreen.root, rowId, 'Reply'))
  drawnAgain(panel, later)

  expect(typingOn(panel)).toBe(rowId)
})

test('a session counts as looked at from its first draw, stopped or not', async () => {
  for (const isStopped of [false, true]) {
    const panel = await openedBeside()
    focusTerminal('t5')
    if (isStopped) stopStep(panel, 0, 1)
    drawnAgain(panel, later)

    expect([panel.panel.page.key, panel.panel.page.ui.shownSince]).toEqual(['herdr:local:s-other', clock])
  }
})
