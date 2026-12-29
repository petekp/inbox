import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { isOpenRow } from '../src/blocks'
import {
  LEAD,
  buttonOf,
  found,
  keyOf,
  later,
  openedOn,
  pageRow,
  scopedRow,
  startedAfresh,
  toAll,
  toTab,
} from './agents'
import type { Panel } from './agents'
import { allOf, typeIn } from './gpui-stand-in'
import { PRESS_GUARD_MS } from '../../core/view/timing'

beforeEach(startedAfresh)

const drawnForms = (panel: Panel): string => {
  panel.paint()
  return JSON.stringify(
    panel.panel.drawn.blocks.map(b => [b.id, b.kind === 'row' && isOpenRow(b), b.kind === 'since' && b.isOpen]),
  )
}

const isTurning = (forms: string[]) =>
  forms.every((form, n) => (n === 0 || form !== forms[n - 1]) && (n < 3 || form === forms[n - 2]))

const onAsks = async () => {
  const panel = await openedOn(LEAD)
  toTab(panel, 'needsYou')
  return panel
}
const onStatus = async () => {
  const panel = await openedOn(LEAD)
  toTab(panel, 'overview')
  return panel
}
const onAll = async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  return panel
}

const TURNED = [
  { what: 'a row on Asks', on: onAsks, id: pageRow('d13') },
  { what: 'a fold on the Status', on: onStatus, id: 'fold press steps-done' },
  { what: 'a row on All', on: onAll, id: scopedRow(LEAD, 'd12') },
  { what: 'a fold on All', on: onAll, id: `fold press more ${keyOf(LEAD)}` },
]

for (const { what, on, id } of TURNED)
  for (const clicks of [2, 3, 10])
    test(`${clicks} quick clicks on ${what} turn it ${clicks} times`, async () => {
      const panel = await on()
      const forms = [drawnForms(panel)]
      for (let count = 1; count <= clicks; count++) {
        panel.click(found(panel.paint(), id), {}, count)
        forms.push(drawnForms(panel))
      }
      expect(isTurning(forms)).toBe(true)
    })

test('a second click before the next draw turns the row back', async () => {
  const panel = await onAsks()
  const row = found(panel.paint(), pageRow('d13'))
  panel.click(row, {}, 1)
  const opened = drawnForms(panel)
  panel.click(row, {}, 2)
  const folded = drawnForms(panel)
  panel.click(row, {}, 3)
  panel.click(row, {}, 4)
  expect(folded).not.toBe(opened)
  expect(drawnForms(panel)).toBe(folded)
})

test('a later click that lands on another row is dropped, and so is every click of the run after it there', async () => {
  const panel = await onAsks()
  panel.click(found(panel.paint(), pageRow('d13')), {}, 1)
  const opened = drawnForms(panel)
  panel.click(found(panel.paint(), pageRow('d12')), {}, 2)
  panel.click(found(panel.paint(), pageRow('d12')), {}, 3)
  expect(drawnForms(panel)).toBe(opened)
})

test('a run that began on something with no click of its own turns no row that moves under the pointer', async () => {
  const panel = await onAsks()
  panel.click(found(panel.paint(), pageRow('d13')), {}, 1)
  const opened = drawnForms(panel)
  panel.mouseDown(panel.paint())
  panel.click(found(panel.paint(), pageRow('d13')), {}, 2)
  expect(drawnForms(panel)).toBe(opened)
})

test('a later click of a run that began on a row switches no tab', async () => {
  const panel = await onAsks()
  panel.click(found(panel.paint(), pageRow('d13')), {}, 1)
  panel.click(found(panel.paint(), 'tab overview'), {}, 2)
  expect(panel.panel.page.ui.tab).toBe('needsYou')
})

test('a double-click on an answer sends it once and turns no row that moved under the pointer', async () => {
  const panel = await onAsks()
  panel.click(found(panel.paint(), pageRow('d12')))
  later(PRESS_GUARD_MS + 1)
  const answer = allOf(found(panel.paint(), pageRow('d12'))).find(n => n.id?.startsWith('button ') && n.click)
  if (answer === undefined) throw new Error('no answer is drawn')
  panel.click(answer, {}, 1)
  const sent = panel.panel.page.queue.outs.length
  const after = drawnForms(panel)
  panel.click(answer, {}, 2)
  panel.click(found(panel.paint(), pageRow('d13')), {}, 2)
  expect(sent).toBe(1)
  expect(panel.panel.page.queue.outs.length).toBe(1)
  expect(drawnForms(panel)).toBe(after)
})

test('a double-click on Send sends the reply once', async () => {
  const panel = await onAsks()
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  const { input } = panel.panel
  if (input === null) throw new Error('no reply field is open')
  typeIn(input.state, 'On it')
  const send = buttonOf(panel, pageRow('d13'), 'Send')
  panel.click(send, {}, 1)
  panel.click(send, {}, 2)
  expect(panel.panel.page.queue.outs.map(o => o.rowId)).toEqual(['d13'])
})

test('a double-click on a row’s link to its session opens the session once', async () => {
  const panel = await onAll()
  const link = allOf(panel.paint()).find(n => n.id?.endsWith(' session') && n.click)
  if (link === undefined) throw new Error('no link to a session is drawn')
  const visits = () => panel.panel.pages.top
  panel.click(link, {}, 2)
  expect(visits().is).toBe('all')
  panel.click(link, {}, 1)
  const opened = JSON.stringify(visits())
  panel.click(link, {}, 2)
  expect(JSON.stringify(visits())).toBe(opened)
})
