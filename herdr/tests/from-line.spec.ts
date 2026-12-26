import { beforeEach, expect, test } from 'bun:test'
import { LEAD, WORKER, found, keyOf, later, openedOn, startedAfresh, toTab } from './agents'
import { allOf } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

beforeEach(startedAfresh)

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')

test('the name on an open row’s From line goes to that session’s terminal once, and the page stays', async () => {
  const panel = await openedOn(LEAD)
  toTab(panel, 'needsYou')
  const wentTo: (string | undefined)[] = []
  panel.panel.focusTerminal = terminal => void wentTo.push(terminal)
  const rowOfWorker = allOf(panel.paint()).find(n => n.id?.startsWith(`row scoped:${keyOf(WORKER)}/`))
  if (rowOfWorker === undefined) throw new Error('no row of the worker’s')
  panel.click(rowOfWorker)
  later(1_000)
  const name = () => {
    const link = allOf(panel.paint()).find(
      n => n.id === `from ${keyOf(WORKER)}/${rowOfWorker.id?.split('/').at(-1)} session`,
    )
    if (link === undefined) throw new Error('no press on the From line')
    return link
  }
  panel.click(name(), {}, 2)
  expect(wentTo).toEqual([])
  panel.click(name())
  expect(wentTo).toEqual([WORKER.address])
  expect(textOf(found(panel.paint(), 'page-title'))).toBe(LEAD.address)
})
