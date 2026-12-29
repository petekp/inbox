import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { LEAD, WORKER, type Panel, found, openByName, openedOn, paintPage, startedAfresh } from './agents'
import { copyPlace, focusedByLook, peekedByLook } from './gpui-stand-in'

beforeEach(() => {
  startedAfresh()
  focusedByLook.length = 0
  peekedByLook.length = 0
})

const pressGoThere = (panel: Panel) => {
  openByName(panel, WORKER)
  panel.click(found(paintPage(panel), 'go-there'))
}

test("Go there on a session's page peeks at a terminal with no pane", async () => {
  const panel = await openedOn(LEAD)
  copyPlace.paneless = [WORKER.address]
  pressGoThere(panel)
  expect({ peekedByLook, focusedByLook }).toEqual({ peekedByLook: [WORKER.address], focusedByLook: [] })
})

test("Go there on a session's page focuses the pane of a terminal that has one", async () => {
  const panel = await openedOn(LEAD)
  pressGoThere(panel)
  expect({ peekedByLook, focusedByLook }).toEqual({ peekedByLook: [], focusedByLook: [WORKER.address] })
})
