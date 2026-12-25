import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import {
  AT_SHELL,
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Panel,
  buttonOf,
  fileOf,
  found,
  goTo,
  keyOf,
  later,
  nameOn,
  now,
  openByName,
  openedOn,
  pageRow,
  pathOf,
  pressesSent,
  reread,
  sentOnlyTo,
  startedAfresh,
  terminalOf,
  toAll,
  toTab,
} from './agents'
import { allOf, focusTerminal, sessionFiles, setExtraTerminals, wokenTerminals } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

beforeEach(startedAfresh)

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')
const isDrawn = (panel: Panel, id: string) => allOf(panel.paint()).some(n => n.id === id)
const titleOf = (panel: Panel) => textOf(found(panel.paint(), 'page-title'))
const backOf = (panel: Panel) => textOf(found(panel.paint(), 'back'))
const press = (panel: Panel, id: string) => panel.click(found(panel.paint(), id))
const leftOf = (panel: Panel) => panel.panel.pages.stack.leftKey

for (const to of [SAME_ID, WORKER]) {
  test(`a press on the page opened by the name of ${to.address} on its supervisor's page reaches that session only`, async () => {
    const panel = await openedOn(LEAD)
    openByName(panel, to)
    await panel.settle()
    panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
    await panel.settle()
    sentOnlyTo(to, 'd13')
  })
}

for (const to of [HERE, SAME_ID, WORKER]) {
  test(`a key pressed on the page of ${to.address}, opened from All, reaches that session only`, async () => {
    const panel = await openedOn(LEAD)
    toAll(panel)
    openByName(panel, to)
    await panel.settle()
    buttonOf(panel, pageRow('d13'), 'Explain')
    panel.press('x')
    await panel.settle()
    sentOnlyTo(to, 'd13')
  })
}

const losses: Record<string, (panel: Panel) => Promise<void>> = {
  'whose agent ended': async panel => {
    setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID, AT_SHELL), terminalOf(WORKER)])
    panel.paint()
  },
  'whose terminal closed': async panel => {
    setExtraTerminals([terminalOf(LEAD), terminalOf(WORKER)])
    panel.paint()
  },
  "whose file can't be read": async panel => {
    sessionFiles.set(pathOf(SAME_ID), '{"format": 99}')
    await reread(panel)
  },
}

for (const [what, lose] of Object.entries(losses)) {
  test(`an opened page ${what} sends its press to no session, and its way back still leads to its supervisor`, async () => {
    const panel = await openedOn(LEAD)
    openByName(panel, SAME_ID)
    await panel.settle()
    const drawnBefore = buttonOf(panel, pageRow('d13'), 'Explain')
    await lose(panel)
    panel.click(drawnBefore)
    await panel.settle()
    expect([pressesSent(), wokenTerminals]).toEqual([[], []])
    panel.paint()
    later(1_000)
    expect([isDrawn(panel, pageRow('d13')), titleOf(panel)]).toEqual([false, SAME_ID.address])
    press(panel, 'back')
    expect(titleOf(panel)).toBe(LEAD.address)
  })
}

test('back goes from an opened session to its supervisor, then to All, and each names the page above it', async () => {
  const panel = await openedOn(LEAD)
  panel.click(nameOn(panel.paint(), WORKER), {}, 2)
  expect(titleOf(panel)).toBe(LEAD.address)
  toTab(panel, 'needsYou')
  const rowName = () => {
    const name = allOf(panel.paint()).find(n => n.id?.startsWith('source ') && n.click !== null)
    if (name === undefined) throw new Error('no row names a session as a press')
    return name
  }
  panel.click(rowName(), {}, 2)
  expect(titleOf(panel)).toBe(LEAD.address)
  panel.click(rowName())
  expect(titleOf(panel)).not.toBe(LEAD.address)
  press(panel, 'back')
  toTab(panel, 'overview')
  openByName(panel, WORKER)
  expect([titleOf(panel), backOf(panel)]).toEqual([WORKER.address, expect.stringContaining(`‹ ${LEAD.address}`)])
  press(panel, 'back')
  expect([titleOf(panel), leftOf(panel)]).toEqual([LEAD.address, keyOf(WORKER)])
  press(panel, 'back')
  expect([titleOf(panel), leftOf(panel)]).toEqual(['All sessions', keyOf(LEAD)])
  expect(isDrawn(panel, 'back')).toBe(false)
})

test('the session the person came back from is highlighted until their next move', async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  press(panel, 'back')
  panel.paint()
  expect(leftOf(panel)).toBe(keyOf(WORKER))
  panel.press('2')
  expect(leftOf(panel)).toBeNull()
})

test("only another terminal's page says so, and its button goes to that terminal", async () => {
  const panel = await openedOn(LEAD)
  expect(isDrawn(panel, 'other-terminal')).toBe(false)
  openByName(panel, WORKER)
  const wentTo: (string | undefined)[] = []
  panel.panel.focusTerminal = terminal => void wentTo.push(terminal)
  press(panel, 'go-to-terminal')
  expect(wentTo).toEqual([WORKER.address])
  toAll(panel)
  expect(isDrawn(panel, 'other-terminal')).toBe(false)
})

test("changing terminals shows that terminal's session with its supervisor above it, and leaves All in place", async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await goTo(panel, SAME_ID)
  expect([titleOf(panel), backOf(panel)]).toEqual([SAME_ID.address, expect.stringContaining(`‹ ${LEAD.address}`)])
  toAll(panel)
  await goTo(panel, WORKER)
  expect(titleOf(panel)).toBe('All sessions')
})

test("work in another tab brings the pane back to its terminal's session, from a session's page and from All", async () => {
  const panel = await openedOn(LEAD)
  const visitElsewhere = () => {
    focusTerminal('t9', 'elsewhere')
    panel.panel.checkTab(panel.cx as never)
    focusTerminal(LEAD.address)
    panel.panel.checkTab(panel.cx as never)
  }
  openByName(panel, WORKER)
  panel.panel.checkTab(panel.cx as never)
  expect(titleOf(panel)).toBe(WORKER.address)
  visitElsewhere()
  expect(titleOf(panel)).toBe(LEAD.address)
  toAll(panel)
  expect(titleOf(panel)).toBe('All sessions')
  visitElsewhere()
  expect(titleOf(panel)).toBe(LEAD.address)
})

test('a press on the bar or a name acts only while the page it was drawn on is on top', async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  const back = found(panel.paint(), 'back')
  panel.click(back)
  panel.click(back)
  expect(titleOf(panel)).toBe(LEAD.address)
  const root = panel.paint()
  const names = [WORKER, SAME_ID].map(a => nameOn(root, a))
  for (const name of names) panel.click(name)
  expect(titleOf(panel)).toBe(WORKER.address)
  press(panel, 'back')
  expect(titleOf(panel)).toBe(LEAD.address)
})

test('a session’s row on All takes the press over its description as well as its name', async () => {
  const panel = await openedOn(LEAD)
  const { labels, ...rest } = terminalOf(WORKER)
  const { 'fleet.role': _role, 'fleet.parent': _parent, ...ownLabels } = labels
  const envelope = JSON.parse(fileOf(WORKER, now()))
  envelope.session.ledger.overview.children = []
  sessionFiles.set(pathOf(WORKER), JSON.stringify(envelope))
  setExtraTerminals([terminalOf(LEAD), { ...rest, labels: ownLabels }])
  await reread(panel)
  toAll(panel)
  const row = nameOn(panel.paint(), WORKER)
  expect(allOf(row).flatMap(n => n.text ?? [])).toEqual(
    expect.arrayContaining([WORKER.address, 'Adding a pinch that dismisses glances']),
  )
})

test("an ended agent's page stays until another terminal has focus or a session starts in its terminal", async () => {
  const panel = await openedOn(WORKER)
  const others = [LEAD, SAME_ID].map(a => terminalOf(a))
  const messageOf = () => allOf(panel.paint()).flatMap(n => n.text ?? [])
  setExtraTerminals([...others, terminalOf(WORKER, AT_SHELL)])
  expect([titleOf(panel), messageOf()]).toEqual([WORKER.address, expect.arrayContaining(['The session ended'])])
  setExtraTerminals([...others, { ...terminalOf(WORKER, AT_SHELL), labels: {} }])
  expect([titleOf(panel), messageOf()]).toEqual([WORKER.address, expect.arrayContaining(['The session ended'])])
  const started = { ...WORKER, id: 's-next' }
  sessionFiles.set(pathOf(started), fileOf(started, now()))
  setExtraTerminals([
    ...others,
    { ...terminalOf(started), labels: { ...terminalOf(started).labels, 'inbox.title': 'next' } },
  ])
  await goTo(panel, started)
  expect(titleOf(panel)).toBe('next')
  setExtraTerminals([...others, terminalOf(started, AT_SHELL)])
  panel.paint()
  focusTerminal('t2')
  expect(titleOf(panel)).toBe('All sessions')
})

test('Help covers a page with the same back, and going back shows the page as it was', async () => {
  const panel = await openedOn(WORKER)
  press(panel, 'tab findings')
  panel.press('?')
  expect([titleOf(panel), backOf(panel)]).toEqual(['Help', `‹ ${WORKER.address}`])
  expect(isDrawn(panel, 'tab findings')).toBe(false)
  press(panel, 'back')
  expect([titleOf(panel), panel.panel.page.ui.tab]).toEqual([WORKER.address, 'findings'])
})

test('a reply being typed keeps its draft while another page shows, and shows again on return', async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await panel.settle()
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  panel.run([{ type: 'edit-draft', id: 'd13', text: 'Ship it' }])
  press(panel, 'back')
  panel.paint()
  await panel.settle()
  expect(panel.panel.input).toBeNull()
  openByName(panel, WORKER)
  await panel.settle()
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  expect(panel.panel.input?.state.value()).toBe('Ship it')
})

test('back shows a session scrolled where the person left it', async () => {
  const panel = await openedOn(LEAD)
  const scrollOf = () => {
    const { scroll } = found(panel.paint(), 'inbox-list')
    if (!scroll) throw new Error('the list takes no scroll')
    return scroll
  }
  scrollOf().y = 120
  openByName(panel, WORKER)
  await panel.settle()
  expect(scrollOf().y).toBe(0)
  press(panel, 'back')
  await panel.settle()
  expect(scrollOf().y).toBe(120)
})
