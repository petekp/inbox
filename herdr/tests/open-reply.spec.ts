import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { emptySession } from '../../core/view/session-files'
import {
  AT_SHELL,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  buttonOf,
  fileOf,
  found,
  goTo,
  keyOf,
  now,
  openByName,
  openedOn,
  pageRow,
  pathOf,
  pressesSent,
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
} from './agents'
import {
  allOf,
  copyPlace,
  type fieldOf,
  focusTerminal,
  keysHolder,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  typeIn,
} from './gpui-stand-in'

beforeEach(startedAfresh)

const STARTED: Agent = { address: 't5', id: 's-new', on: 'here', home: '/app' }
type StandInField = ReturnType<typeof fieldOf>

const LETTERS = ['j', 'x', 'e', 'd']

function openReply(panel: Panel, row: string) {
  panel.click(buttonOf(panel, row, 'Reply'))
  const { input } = panel.panel
  if (input === null) throw new Error('no reply is open')
  typeIn(input.state, 'Ship')
  return input.state as unknown as StandInField
}

const drawTwice = async (panel: Panel) => {
  panel.paint()
  await panel.settle()
  panel.panel.syncInput(false)
  panel.paint()
}

const alone = (a: Agent) => {
  const { labels, ...rest } = terminalOf(a)
  return { ...rest, labels: { ...labels, 'fleet.parent': '' } }
}

const fileWithNoAsks = (a: Agent) => {
  const envelope = JSON.parse(fileOf(a, now()))
  return JSON.stringify({ ...envelope, session: emptySession() })
}

test('a page keeps its tab, its reply and the keys while a session starts to show under it', async () => {
  const panel = await openPanel()
  copyPlace.isReadHeld = true
  for (const a of [LEAD, WORKER]) sessionFiles.set(pathOf(a), fileOf(a, now()))
  setExtraTerminals([terminalOf(LEAD), alone(SAME_ID)])
  await goTo(panel, LEAD)
  expect([panel.panel.pages.sessions.unread, panel.panel.page.isGroupPicked]).toEqual([[keyOf(SAME_ID)], null])
  const field = openReply(panel, pageRow('d13'))
  setExtraTerminals([terminalOf(LEAD), alone(SAME_ID), terminalOf(WORKER)])
  await drawTwice(panel)
  expect(panel.panel.pages.hasGroup).toBe(true)
  expect([panel.panel.pages.list, keysHolder()]).toEqual([null, field])
  for (const key of LETTERS) panel.press(key)
  await panel.settle()
  expect(pressesSent()).toEqual([])
})

test('All stays while a reply on it is open and a session starts in the followed terminal, which shows once it closes', async () => {
  const panel = await openedOn(LEAD)
  const others = [LEAD, SAME_ID, WORKER].map(a => terminalOf(a))
  setExtraTerminals([...others, { ...terminalOf(STARTED, AT_SHELL), labels: {} }])
  await goTo(panel, STARTED)
  expect(panel.panel.pages.top).toEqual({ is: 'all' })
  const field = openReply(panel, scopedRow(WORKER, 'd13'))
  sessionFiles.set(pathOf(STARTED), fileOf(STARTED, now()))
  setExtraTerminals([...others, terminalOf(STARTED)])
  await drawTwice(panel)
  expect([panel.panel.pages.top, keysHolder()]).toEqual([{ is: 'all' }, field])
  panel.press('escape')
  panel.paint()
  expect(panel.panel.pages.top).toEqual({ is: 'session', key: keyOf(STARTED) })
})

test('keys typed after the row of an open reply closed on a Group tab press nothing until escape', async () => {
  const panel = await openedOn(LEAD)
  openReply(panel, scopedRow(WORKER, 'd13'))
  sessionFiles.set(pathOf(WORKER), fileWithNoAsks(WORKER))
  await reread(panel)
  await drawTwice(panel)
  expect(panel.panel.input).toBeNull()
  const selected = panel.panel.pages.list?.selectedKey
  for (const key of LETTERS) panel.press(key)
  await panel.settle()
  expect([pressesSent(), panel.panel.pages.list?.selectedKey]).toEqual([[], selected])
  panel.press('escape')
  panel.press('j')
  expect(panel.panel.pages.list?.selectedKey).not.toBe(selected)
})

test('work in another tab leaves a page with an open reply in place until the reply closes', async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await panel.settle()
  const field = openReply(panel, pageRow('d13'))
  focusTerminal('t9', 'elsewhere')
  panel.panel.checkTab(panel.cx as never)
  expect([panel.panel.page.key, keysHolder()]).toEqual([keyOf(WORKER), field])
  panel.press('escape')
  panel.panel.checkTab(panel.cx as never)
  expect(panel.panel.page.key).toBe(keyOf(LEAD))
})

test('going back with a reply open gives the look the keys', async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await panel.settle()
  openReply(panel, pageRow('d13'))
  panel.click(found(panel.paint(), 'back'))
  expect([panel.panel.input, keysHolder()]).toEqual([null, 'panel'])
})

test('Reply on an old draw of a Group tab opens no field once its supervisor shows again', async () => {
  const panel = await openedOn(LEAD)
  const reply = buttonOf(panel, scopedRow(WORKER, 'd13'), 'Reply')
  await goTo(panel, WORKER)
  panel.click(reply)
  await goTo(panel, LEAD)
  await drawTwice(panel)
  expect(panel.panel.input).toBeNull()
})

test('the enter that sends a reply on a Group tab opens no session, and the next enter opens the selected one', async () => {
  const panel = await openedOn(LEAD)
  const field = openReply(panel, scopedRow(WORKER, 'd13'))
  const keyDown = allOf(panel.paint()).find(n => n.keyDown !== null)?.keyDown
  field.submit()
  keyDown?.({ keystroke: 'enter' }, panel.cx)
  await panel.settle()
  expect([pressesSent().length, panel.panel.page.key]).toEqual([1, keyOf(LEAD)])
  panel.press('enter')
  expect(panel.panel.page.key).not.toBe(keyOf(LEAD))
})
