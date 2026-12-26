import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { LEAD, WORKER, found, keyOf, later, openByName, openedOn, startedAfresh, toAll, type Panel } from './agents'
import { copyPlace, focusedByLook, peekedByLook } from './gpui-stand-in'

beforeEach(() => {
  startedAfresh()
  focusedByLook.length = 0
  peekedByLook.length = 0
})

const pressOnPage = (panel: Panel) => {
  openByName(panel, WORKER)
  panel.click(found(panel.paint(), 'go-there'))
}
const pressOnAll = (panel: Panel) => {
  toAll(panel)
  panel.paint()
  later(60_000)
  panel.click(found(panel.paint(), `press underway card ${keyOf(WORKER)}`))
}

for (const [where, press] of [
  ["a session's page", pressOnPage],
  ['its row on All', pressOnAll],
] as const) {
  test(`Go there on ${where} peeks at a terminal with no pane`, async () => {
    const panel = await openedOn(LEAD)
    copyPlace.paneless = [WORKER.address]
    press(panel)
    expect({ peekedByLook, focusedByLook }).toEqual({ peekedByLook: [WORKER.address], focusedByLook: [] })
  })

  test(`Go there on ${where} focuses the pane of a terminal that has one`, async () => {
    const panel = await openedOn(LEAD)
    press(panel)
    expect({ peekedByLook, focusedByLook }).toEqual({ peekedByLook: [], focusedByLook: [WORKER.address] })
  })
}
