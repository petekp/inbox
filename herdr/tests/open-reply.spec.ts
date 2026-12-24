import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { emptySession } from '../../core/view/session-files'
import {
  AT_SHELL,
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Agent,
  type Panel,
  buttonOf,
  fileOf,
  folderOf,
  found,
  goTo,
  keyOf,
  nameOn,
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
  toAll,
  toOpenCards,
} from './agents'
import {
  allOf,
  copyPlace,
  type fieldOf,
  focusTerminal,
  giveKeysElsewhere,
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

const isLossSaid = (panel: Panel) => allOf(panel.paint()).some(n => n.text?.startsWith('Your reply field closed'))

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

test('All stays when a session starts in the followed terminal under an open reply, also once the reply closes', async () => {
  const panel = await openedOn(LEAD)
  const others = [LEAD, SAME_ID, WORKER].map(a => terminalOf(a))
  setExtraTerminals([...others, { ...terminalOf(STARTED, AT_SHELL), labels: {} }])
  await goTo(panel, STARTED)
  expect(panel.panel.pages.top).toEqual({ is: 'all' })
  toOpenCards(panel)
  const field = openReply(panel, scopedRow(WORKER, 'd13'))
  sessionFiles.set(pathOf(STARTED), fileOf(STARTED, now()))
  setExtraTerminals([...others, terminalOf(STARTED)])
  await drawTwice(panel)
  expect([panel.panel.pages.top, keysHolder()]).toEqual([{ is: 'all' }, field])
  panel.press('escape')
  panel.press('x')
  await drawTwice(panel)
  expect(panel.panel.pages.top).toEqual({ is: 'all' })
  expect(pressesSent().map(p => p.folder)).toEqual([folderOf(WORKER)])
  openByName(panel, WORKER)
  expect(panel.panel.pages.bar.back?.label).toBe('All')
})

test('Help over All with an open reply closes onto All, though a session started in the followed terminal', async () => {
  const panel = await openedOn(LEAD)
  const others = [LEAD, SAME_ID, WORKER].map(a => terminalOf(a))
  setExtraTerminals([...others, { ...terminalOf(STARTED, AT_SHELL), labels: {} }])
  await goTo(panel, STARTED)
  toOpenCards(panel)
  openReply(panel, scopedRow(WORKER, 'd13'))
  sessionFiles.set(pathOf(STARTED), fileOf(STARTED, now()))
  setExtraTerminals([...others, terminalOf(STARTED)])
  await drawTwice(panel)
  panel.click(found(panel.paint(), 'help'))
  panel.click(found(panel.paint(), 'back'))
  expect(panel.panel.pages.top).toEqual({ is: 'all' })
})

test('a Group tab whose last session went under an open reply stays until the person leaves it', async () => {
  const panel = await openedOn(LEAD)
  openReply(panel, scopedRow(LEAD, 'd13'))
  setExtraTerminals([terminalOf(LEAD)])
  await drawTwice(panel)
  panel.press('escape')
  await drawTwice(panel)
  expect([panel.panel.pages.hasGroup, panel.panel.pages.list === null]).toEqual([true, false])
  panel.press('2')
  await drawTwice(panel)
  expect([panel.panel.pages.hasGroup, panel.panel.pages.list]).toEqual([false, null])
})

test('keys typed after the row of an open reply closed on a Group tab press nothing until escape', async () => {
  const panel = await openedOn(LEAD)
  openReply(panel, scopedRow(WORKER, 'd13'))
  sessionFiles.set(pathOf(WORKER), fileWithNoAsks(WORKER))
  await reread(panel)
  await drawTwice(panel)
  expect([panel.panel.input, keysHolder(), isLossSaid(panel)]).toEqual([null, 'panel', true])
  const selected = panel.panel.pages.list?.selectedKey
  for (const key of LETTERS) panel.press(key)
  await panel.settle()
  expect([pressesSent(), panel.panel.pages.list?.selectedKey]).toEqual([[], selected])
  panel.press('escape')
  expect(isLossSaid(panel)).toBe(false)
  panel.press('j')
  expect(panel.panel.pages.list?.selectedKey).not.toBe(selected)
})

test('letters typed as a new session takes the followed terminal press nothing on its page until escape', async () => {
  const panel = await openedOn(LEAD)
  openReply(panel, scopedRow(WORKER, 'd13'))
  const next = { ...LEAD, id: 's-next' }
  sessionFiles.set(pathOf(next), fileOf(next, now()))
  setExtraTerminals([next, SAME_ID, WORKER].map(a => terminalOf(a)))
  await drawTwice(panel)
  await reread(panel)
  for (const key of LETTERS) panel.press(key)
  await panel.settle()
  expect([panel.panel.page.key, isLossSaid(panel), pressesSent()]).toEqual([keyOf(next), true, []])
  panel.press('escape')
  expect(isLossSaid(panel)).toBe(false)
})

test('a key pressed after the draw that left out an open reply, and before its field closed, presses nothing', async () => {
  const panel = await openedOn(LEAD)
  openReply(panel, scopedRow(WORKER, 'd13'))
  sessionFiles.set(pathOf(WORKER), fileWithNoAsks(WORKER))
  await reread(panel)
  panel.drawAsked()
  const root = panel.drawOnce()
  expect(panel.panel.input).not.toBeNull()
  panel.press('x', root)
  await panel.settle()
  expect(pressesSent()).toEqual([])
})

test("a reply on an opened page whose session ends closes with the line, and escape gives the page's keys back", async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await panel.settle()
  openReply(panel, pageRow('d13'))
  setExtraTerminals([terminalOf(LEAD), terminalOf(SAME_ID), terminalOf(WORKER, AT_SHELL)])
  await drawTwice(panel)
  expect([panel.panel.page.key, panel.panel.pages.followed.is, isLossSaid(panel)]).toEqual([
    keyOf(WORKER),
    'ended',
    true,
  ])
  panel.press('backspace')
  expect(panel.panel.page.key).toBe(keyOf(WORKER))
  panel.press('escape')
  expect(isLossSaid(panel)).toBe(false)
  panel.press('backspace')
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(LEAD))
})

test('keys work again once the person went to a terminal after a reply closed under their typing', async () => {
  const panel = await openedOn(LEAD)
  openReply(panel, scopedRow(WORKER, 'd13'))
  sessionFiles.set(pathOf(WORKER), fileWithNoAsks(WORKER))
  await reread(panel)
  await drawTwice(panel)
  giveKeysElsewhere()
  expect(isLossSaid(panel)).toBe(false)
})

test('a row that closes under a reply the person left for a terminal leaves the keys there', async () => {
  const panel = await openedOn(LEAD)
  openReply(panel, scopedRow(WORKER, 'd13'))
  giveKeysElsewhere()
  sessionFiles.set(pathOf(WORKER), fileWithNoAsks(WORKER))
  await reread(panel)
  await drawTwice(panel)
  expect([panel.panel.input, keysHolder(), isLossSaid(panel)]).toEqual([null, null, false])
})

test('escape closes a reply whose session file went bad, and the other keys then work', async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await panel.settle()
  openReply(panel, pageRow('d13'))
  sessionFiles.set(pathOf(WORKER), '{"format":1, "sess')
  await reread(panel)
  await drawTwice(panel)
  expect([panel.panel.input, isLossSaid(panel)]).toEqual([null, true])
  for (const key of ['backspace', '?', '5']) panel.press(key)
  expect([panel.panel.page.key, panel.panel.pages.isHelpShown]).toEqual([keyOf(WORKER), false])
  panel.press('escape')
  await drawTwice(panel)
  expect(isLossSaid(panel)).toBe(false)
  sessionFiles.set(pathOf(WORKER), fileOf(WORKER, now()))
  await reread(panel)
  await drawTwice(panel)
  expect(panel.panel.input).toBeNull()
  panel.press('?')
  panel.paint()
  expect(panel.panel.pages.isHelpShown).toBe(true)
  panel.press('?')
  panel.paint()
  panel.press('backspace')
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(LEAD))
})

test('a reply whose session file went bad and came back opens again with its draft and the keys', async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await panel.settle()
  openReply(panel, pageRow('d13'))
  sessionFiles.set(pathOf(WORKER), '{"format":1, "sess')
  await reread(panel)
  await drawTwice(panel)
  sessionFiles.set(pathOf(WORKER), fileOf(WORKER, now()))
  await reread(panel)
  await drawTwice(panel)
  const { input } = panel.panel
  expect([input?.state.value(), keysHolder() === (input?.state as unknown), isLossSaid(panel)]).toEqual([
    'Ship',
    true,
    false,
  ])
})

test('work in another tab leaves a page with an open reply in place, also once the reply closes', async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await panel.settle()
  const field = openReply(panel, pageRow('d13'))
  focusTerminal('t9', 'elsewhere')
  panel.panel.checkTab(panel.cx as never)
  panel.paint()
  expect([panel.panel.page.key, keysHolder()]).toEqual([keyOf(WORKER), field])
  panel.press('escape')
  panel.panel.checkTab(panel.cx as never)
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(WORKER))
  focusTerminal(LEAD.address)
  panel.panel.checkTab(panel.cx as never)
  focusTerminal('t9', 'elsewhere')
  panel.panel.checkTab(panel.cx as never)
  panel.paint()
  expect(panel.panel.page.key).toBe(keyOf(LEAD))
})

test('going back with a reply open gives the look the keys', async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await panel.settle()
  openReply(panel, pageRow('d13'))
  panel.click(found(panel.paint(), 'back'))
  await drawTwice(panel)
  expect([panel.panel.input, keysHolder()]).toEqual([null, 'panel'])
})

const COVERED: { by: string; at: Agent; cover: (panel: Panel) => void; go: (panel: Panel) => void; to: Agent }[] = [
  {
    by: "a click on a session's name on All",
    at: HERE,
    cover: toAll,
    go: panel => panel.click(nameOn(panel.paint(), WORKER)),
    to: WORKER,
  },
  {
    by: "a click on a session's name on All, after a move to another terminal",
    at: HERE,
    cover: toAll,
    go: panel => {
      focusTerminal(LEAD.address)
      panel.click(nameOn(panel.paint(), WORKER))
    },
    to: WORKER,
  },
  {
    by: 'back from a session opened on the Group tab',
    at: LEAD,
    cover: panel => {
      panel.click(found(panel.paint(), 'tab group'))
      openByName(panel, WORKER)
    },
    go: panel => panel.click(found(panel.paint(), 'back')),
    to: LEAD,
  },
]

for (const { by, at, cover, go, to } of COVERED) {
  test(`the enter after ${by} sends no half-typed reply of the page it covered, and the draft stays`, async () => {
    const panel = await openedOn(at)
    if (at === LEAD) panel.click(found(panel.paint(), 'tab needsYou'))
    openReply(panel, pageRow('d13'))
    const { page } = panel.panel
    cover(panel)
    await drawTwice(panel)
    go(panel)
    const field = panel.panel.input?.state as unknown as StandInField | undefined
    field?.submit()
    await panel.settle()
    expect(pressesSent()).toEqual([])
    await drawTwice(panel)
    expect([panel.panel.page.key, panel.panel.input, keysHolder()]).toEqual([keyOf(to), null, 'panel'])
    if (to !== at) {
      toAll(panel)
      openByName(panel, at)
      await drawTwice(panel)
    }
    expect([panel.panel.page === page, page.ui.drafts.d13?.text]).toEqual([true, 'Ship'])
  })
}

test('a reply left on Asks for the Group tab does not take the keys once the last worker ends', async () => {
  const panel = await openedOn(LEAD)
  panel.click(found(panel.paint(), 'tab needsYou'))
  openReply(panel, pageRow('d13'))
  const { page } = panel.panel
  panel.click(found(panel.paint(), 'tab group'))
  await drawTwice(panel)
  setExtraTerminals([terminalOf(LEAD)])
  await reread(panel)
  await drawTwice(panel)
  expect([panel.panel.pages.list, panel.panel.input, page.ui.typing]).toEqual([null, null, null])
  expect(page.ui.drafts.d13?.text).toBe('Ship')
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
  panel.paint()
  expect(panel.panel.page.key).not.toBe(keyOf(LEAD))
})
