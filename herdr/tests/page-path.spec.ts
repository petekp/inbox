import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import {
  AT_SHELL,
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  found,
  goTo,
  keyOf,
  openByName,
  openedOn,
  paintPage,
  startedAfresh,
  terminalOf,
  toAll,
} from './agents'
import { allOf, setExtraTerminals } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { finishSlide } from './page-slides'

const { isAllTitleWhole, pathSteps } = await import('../src/paint-bar')

beforeEach(startedAfresh)

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')
const titleOf = (panel: Panel) => textOf(found(paintPage(panel), 'page-title'))
const levelsOf = (page: Painted) =>
  allOf(page).flatMap(n => (n.id === 'back' || n.id?.startsWith('back to ') ? [textOf(n)] : []))
function pathOn(panel: Panel) {
  const page = paintPage(panel)
  return [levelsOf(page), textOf(found(page, 'page-title'))]
}
const press = (panel: Panel, id: string) => panel.click(found(paintPage(panel), id))
const hereOf = (panel: Panel) => {
  const button = allOf(paintPage(panel)).find(n => n.id === 'page-here')
  return button ? textOf(button) : null
}
const under = (a: Agent, parent: Agent, program?: typeof AT_SHELL) => {
  const terminal = terminalOf(a, program)
  return { ...terminal, labels: { ...terminal.labels, 'fleet.parent': keyOf(parent) } }
}

async function workerThreeDeep() {
  const panel = await openedOn(HERE)
  setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID), under(WORKER, SAME_ID)])
  await goTo(panel, HERE)
  toAll(panel)
  openByName(panel, WORKER)
  return panel
}

test('a session opened from All names every session that runs it, and a press on one opens its page', async () => {
  const panel = await workerThreeDeep()
  expect(pathOn(panel)).toEqual([['All', LEAD.address, SAME_ID.address], WORKER.address])
  press(panel, `back to ${keyOf(LEAD)}`)
  expect(pathOn(panel)).toEqual([['All'], LEAD.address])
  panel.press('backspace')
  expect(pathOn(panel)).toEqual([[], 'All sessions'])
})

test('Help over a page adds the page to the path, and a press on a level above it closes Help too', async () => {
  const panel = await workerThreeDeep()
  panel.press('?')
  expect(levelsOf(paintPage(panel))).toEqual(['All', LEAD.address, SAME_ID.address, WORKER.address])
  press(panel, `back to ${keyOf(SAME_ID)}`)
  expect(titleOf(panel)).toBe(SAME_ID.address)
})

test('a session that ended leaves the path of those it ran', async () => {
  const panel = await workerThreeDeep()
  finishSlide(panel)
  setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID, AT_SHELL), under(WORKER, SAME_ID)])
  expect(levelsOf(paintPage(panel))).toEqual(['All', LEAD.address])
})

const ways: Record<string, (panel: Panel) => void> = {
  'a press': panel => press(panel, 'page-here'),
  'the . key': panel => panel.press('.'),
}

for (const [way, open] of Object.entries(ways)) {
  test(`${way} on All opens the inbox of the terminal in front, and All comes back where it was left`, async () => {
    const panel = await openedOn(LEAD)
    toAll(panel)
    await goTo(panel, WORKER)
    expect([titleOf(panel), hereOf(panel)]).toEqual(['All sessions', WORKER.address])
    const list = panel.panel.scroll?.of('all') as unknown as { y: number; scrolledTo: number[] }
    list.y = 120
    list.scrolledTo = []
    open(panel)
    expect([titleOf(panel), hereOf(panel)]).toEqual([WORKER.address, null])
    press(panel, 'back to all')
    panel.paint()
    expect([titleOf(panel), list.y, list.scrolledTo]).toEqual(['All sessions', 120, []])
  })
}

test('All has no button, and . does nothing, in a terminal with no live session', async () => {
  const panel = await openedOn(WORKER)
  toAll(panel)
  finishSlide(panel)
  setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID), terminalOf(WORKER, AT_SHELL)])
  expect(hereOf(panel)).toBeNull()
  panel.press('.')
  expect(titleOf(panel)).toBe('All sessions')
})

const level = (label: string) => ({ page: { is: 'session' as const, key: label }, label })
const ALL = { page: { is: 'all' as const }, label: 'All' }
const DEEP = [ALL, level('Payments platform'), level('Refunds and disputes'), level('Ledger export')]

test.each([
  { room: 500, above: DEEP, shows: ['All', 'Payments platform', 'Refunds and disputes', 'Ledger export'] },
  { room: 340, above: DEEP, shows: ['All', '… to Payments platform', 'Refunds and disputes', 'Ledger export'] },
  { room: 180, above: DEEP, shows: ['All', '… to Ledger export'] },
  { room: 130, above: DEEP, shows: ['All'] },
  { room: 180, above: [ALL], shows: ['All'] },
])('a bar with $room points of room shows $shows', ({ room, above, shows }) => {
  const steps = pathSteps({ above, title: 'Retry failed exports' }, true, room)
  expect(steps.map(step => (step.isMore ? `… to ${step.label}` : step.label))).toEqual(shows)
})

test('the title of All shortens once its button has no room for a name', () => {
  const isWhole = (room: number) => isAllTitleWhole('All sessions', 'Retry failed exports', room)
  expect([isWhole(200), isWhole(130)]).toEqual([true, false])
})
