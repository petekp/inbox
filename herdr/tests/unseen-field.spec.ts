import './gpui-stand-in'
import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import { SETTLED_MS } from '../../core/view/timing'
import { HERE, pathOf, reread } from './agents'
import { steps } from './counted-mod'
import { NOW } from './fixtures'
import {
  allOf,
  fieldOf,
  focusTerminal,
  giveKeysElsewhere,
  hostTasks,
  keysHolder,
  sessionFiles,
  setExtraTerminals,
  typeIn,
  writtenFiles,
  type Painted,
} from './gpui-stand-in'
import {
  PAGES,
  buttonIn,
  drawn,
  drawnAgain,
  nodeIn,
  openCounted,
  openOn,
  pressesSent,
  rowStopped,
  sessionOf,
  stopStep,
  withItem,
  type PageOn,
  type Panel,
} from './stopped-draws'

const LETTERS = ['a', 'b', '1', '2', 'x']
const SLOW_READ_MS = 60
const LOST = 'Your reply field closed. Press esc to use the keys.'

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

const fieldOn = (panel: Panel) => {
  const field = panel.panel.input?.state as unknown as ReturnType<typeof fieldOf> | undefined
  if (!field) throw new Error('no reply field is open')

  return field
}

const rowIn = (root: Painted, rowId: string) => nodeIn(root, n => n.id === `row ${rowId}`, rowId)
const titleIn = (root: Painted, rowId: string) => nodeIn(root, n => n.id === `title text ${rowId}`, `title of ${rowId}`)
const showsField = (root: Painted, rowId: string) => allOf(rowIn(root, rowId)).some(n => n.field !== null)
const showsLine = (root: Painted) => allOf(root).some(n => n.text === LOST)
const clickTab = (panel: Panel, root: Painted, tab: string) =>
  panel.click(nodeIn(root, n => n.id === `tab ${tab}`, tab))

async function readyOn(on: PageOn, rowId: string) {
  const panel = await openOn(on)
  if (allOf(rowIn(panel.paint(), rowId)).every(n => n.label !== 'Reply')) panel.click(rowIn(panel.paint(), rowId))
  panel.paint()
  later(SETTLED_MS)

  return { panel, onScreen: drawn(panel) }
}

for (const { name, on, idOf } of PAGES) {
  const rowId = idOf('d11')

  const MOVES = [
    { move: 'its row was clicked shut', click: (panel: Panel, root: Painted) => panel.click(titleIn(root, rowId)) },
    {
      move: 'another row was clicked open',
      click: (panel: Panel, root: Painted) => panel.click(rowIn(root, idOf('d13'))),
    },
  ]
  for (const { move, click } of MOVES) {
    test(`Reply on ${name} shows its field when the draw after ${move} was stopped`, async () => {
      const { panel, onScreen } = await readyOn(on, rowId)
      stopStep(panel, 0, 1, () => click(panel, onScreen.root))
      panel.click(buttonIn(onScreen.root, rowId, 'Reply'))
      typeIn(fieldOn(panel), 'Pinch')
      const root = drawnAgain(panel, later)
      await panel.settle()

      expect([showsField(root, rowId), fieldOn(panel).value()]).toEqual([true, 'Pinch'])
      expect(keysHolder()).toBe(fieldOn(panel))
    })
  }

  test(`Help over ${name} gives an open field back with its text and the keys`, async () => {
    const { panel, onScreen } = await readyOn(on, rowId)
    panel.click(buttonIn(onScreen.root, rowId, 'Reply'))
    const field = fieldOn(panel)
    typeIn(field, 'Pinch')
    panel.click(nodeIn(panel.paint(), n => n.id === 'help', 'Help'))
    panel.paint()
    await panel.settle()
    expect(keysHolder()).toBe('panel')
    panel.press('?')
    const root = panel.paint()
    await panel.settle()

    expect([showsField(root, rowId), field.value()]).toEqual([true, 'Pinch'])
    expect(fieldOn(panel)).toBe(field)
    expect(keysHolder()).toBe(field)
  })

  test(`letters that reach a closed field on ${name} change nothing`, async () => {
    const { panel, onScreen } = await readyOn(on, rowId)
    panel.click(buttonIn(onScreen.root, rowId, 'Reply'))
    const field = fieldOn(panel)
    typeIn(field, 'Pinch')
    panel.press('escape')
    typeIn(field, 'Pinch to zoom')
    field.submit()
    panel.click(buttonIn(panel.paint(), rowId, 'Reply'))

    expect(fieldOn(panel).value()).toBe('Pinch')
    expect(pressesSent()).toEqual([])
  })

  test(`Return on ${name} sends a reply only once a finished draw showed its field`, async () => {
    const { panel, onScreen } = await readyOn(on, rowId)
    stopStep(panel, 0, 1, () => panel.click(buttonIn(onScreen.root, rowId, 'Reply')))
    const field = fieldOn(panel)
    typeIn(field, 'Pinch')
    field.submit()
    await panel.settle()
    expect([pressesSent(), field.value()]).toEqual([[], 'Pinch'])

    drawnAgain(panel, later)
    field.submit()
    await panel.settle()
    expect(pressesSent()).toMatchObject([{ press: { action: 'type', id: 'd11', text: 'Pinch' } }])
  })
}

for (const { name, on, idOf } of PAGES) {
  test(`Return on ${name} sends nothing while the field's row shows an older question`, async () => {
    const rowId = idOf('d11')
    const { panel, onScreen } = await readyOn(on, rowId)
    panel.click(buttonIn(onScreen.root, rowId, 'Reply'))
    const field = fieldOn(panel)
    typeIn(field, 'Pinch')
    drawn(panel)
    await panel.publish(withItem(sessionOf(panel), 'd11', i => ({ ...i, ask: 'Delete the old gestures?' })))
    const { letDraw } = rowStopped(panel, rowId)
    field.submit()
    await panel.settle()
    expect([pressesSent(), field.value()]).toEqual([[], 'Pinch'])

    letDraw()
    drawnAgain(panel, later)
    field.submit()
    await panel.settle()
    expect(pressesSent()).toMatchObject([{ press: { action: 'type', id: 'd11', text: 'Pinch' } }])
  })
}

test('Reply on Asks keeps the pane there when the draw of another tab was stopped', async () => {
  const { panel, onScreen } = await readyOn('session', 'd11')
  stopStep(panel, 0, 1, () => clickTab(panel, onScreen.root, 'findings'))
  panel.click(buttonIn(onScreen.root, 'd11', 'Reply'))
  typeIn(fieldOn(panel), 'Pinch')
  const root = drawnAgain(panel, later)

  expect([showsField(root, 'd11'), panel.panel.page.ui.tab, fieldOn(panel).value()]).toEqual([
    true,
    'needsYou',
    'Pinch',
  ])
})

test('letters go to the open field on Asks when the draw of another tab was stopped', async () => {
  const { panel, onScreen } = await readyOn('session', 'd11')
  panel.click(buttonIn(onScreen.root, 'd11', 'Reply'))
  const { root } = drawn(panel)
  stopStep(panel, 0, 1, () => clickTab(panel, root, 'findings'))
  for (const key of LETTERS) panel.press(key, root)
  await panel.settle()

  expect(pressesSent()).toEqual([])
})

test('a field no finished draw has a place for closes, says so, and sends nothing', async () => {
  const { panel, onScreen } = await readyOn('session', 'd11')
  panel.click(buttonIn(onScreen.root, 'd11', 'Reply'))
  const field = fieldOn(panel)
  typeIn(field, 'Pinch')
  const { page } = panel.panel
  page.ui = { ...page.ui, tab: 'findings' }
  panel.paint()
  for (const key of LETTERS) panel.press(key)
  field.submit()
  await panel.settle()
  const root = panel.paint()

  expect([panel.panel.input, keysHolder(), showsLine(root)]).toEqual([null, 'panel', true])
  for (const key of LETTERS) panel.press(key)
  await panel.settle()
  expect([pressesSent(), page.ui.drafts.d11?.text]).toEqual([[], 'Pinch'])
})

test('the pane takes the keys when Reply on the page the person left turns to their terminal', async () => {
  const { panel, onScreen } = await readyOn('session', 'd11')
  focusTerminal('t5')
  stopStep(panel, 0, 1)
  panel.click(buttonIn(onScreen.root, 'd11', 'Reply'))
  drawnAgain(panel, later)
  await panel.settle()

  expect([panel.panel.page.key, panel.panel.input, keysHolder()]).toEqual(['herdr:local:s-other', null, 'panel'])
})

test('the pane takes the keys when the page turns under a field the person clicked back into', async () => {
  const { panel, onScreen } = await readyOn('session', 'd11')
  panel.click(buttonIn(onScreen.root, 'd11', 'Reply'))
  const { root } = drawn(panel)
  focusTerminal('t5')
  giveKeysElsewhere()
  stopStep(panel, 0, 1)
  panel.click(nodeIn(root, n => n.id === 'inbox-list', 'the list'))
  expect(keysHolder()).toBe(fieldOn(panel))
  drawnAgain(panel, later)
  await panel.settle()

  expect([panel.panel.page.key, panel.panel.input, keysHolder()]).toEqual(['herdr:local:s-other', null, 'panel'])
})

for (const { name, on, idOf } of PAGES.filter(p => p.on !== 'session')) {
  test(`typing in the field on ${name} turns Cancel to Discard with nothing else asking for a page`, async () => {
    const { panel, onScreen } = await readyOn(on, idOf('d11'))
    panel.click(buttonIn(onScreen.root, idOf('d11'), 'Reply'))
    const leaveIn = (root: Painted) =>
      allOf(rowIn(root, idOf('d11'))).flatMap(n => (['Cancel', 'Discard'].includes(n.label ?? '') ? [n.label] : []))
    const goOn = () => {
      for (let i = 0; i < 4; i += 1) {
        panel.drawOnce()
        hostTasks().runNext()
        later(SETTLED_MS)
        hostTasks().runWaiting(SETTLED_MS)
      }
      return panel.drawOnce()
    }
    drawn(panel)
    expect(leaveIn(goOn())).toEqual(['Cancel'])
    typeIn(fieldOn(panel), 'Pinch')

    expect(leaveIn(goOn())).toEqual(['Discard'])
  })
}

const typeInField = (panel: Panel) => typeIn(fieldOn(panel), 'Pinch it')
const pressInPane = (panel: Panel, root: Painted) => {
  panel.panel.focus?.focus()
  panel.press('x', root)
}
const TYPED_ON = [
  { move: 'another tab', nodeId: 'tab findings', place: 'the pane', type: pressInPane },
  { move: 'All', nodeId: 'back', place: 'the pane', type: pressInPane },
  { move: 'All', nodeId: 'back', place: 'the field', type: typeInField },
]
for (const { move, nodeId, place, type } of TYPED_ON) {
  test(`letters typed on in ${place} while the draw of ${move} was stopped answer nothing once it shows`, async () => {
    const { panel, onScreen } = await readyOn('session', 'd11')
    panel.click(buttonIn(onScreen.root, 'd11', 'Reply'))
    typeIn(fieldOn(panel), 'Pinch')
    const { root } = drawn(panel)
    stopStep(panel, 0, 1, () => panel.click(nodeIn(root, n => n.id === nodeId, move)))
    type(panel, root)
    const turned = drawnAgain(panel, later)
    for (const key of LETTERS) panel.press(key, turned)
    if (panel.panel.input) fieldOn(panel).submit()
    await panel.settle()
    expect(showsLine(panel.paint())).toBe(true)
    for (const key of LETTERS) panel.press(key)
    await panel.settle()

    expect(pressesSent()).toEqual([])
    expect(keysHolder()).toBe('panel')
  })
}

test('a field that opens under Help takes no keys until Help closes', async () => {
  const { panel } = await readyOn('session', 'd11')
  panel.panel.focus?.focus()
  panel.press('?')
  panel.paint()
  await panel.settle()
  const { page } = panel.panel
  page.ui = { ...page.ui, typing: 'd11' }
  panel.panel.syncInput(true)
  expect([panel.panel.input?.hasKeys, keysHolder()]).toEqual([false, 'panel'])
  panel.press('escape')
  panel.paint()
  await panel.settle()

  expect(panel.panel.pages.isHelpShown).toBe(false)
  expect(keysHolder()).toBe(fieldOn(panel))
})

for (const isClosing of [false, true]) {
  test(`a terminal clicked while Help ${isClosing ? 'closes' : 'opens'} keeps the keys`, async () => {
    const { panel, onScreen } = await readyOn('session', 'd11')
    panel.click(buttonIn(onScreen.root, 'd11', 'Reply'))
    const clickHelp = () =>
      panel.click(nodeIn(panel.paint(), n => n.id === (panel.panel.pages.isHelpShown ? 'back' : 'help'), 'Help'))
    if (isClosing) {
      clickHelp()
      panel.paint()
      await panel.settle()
    }
    clickHelp()
    giveKeysElsewhere()
    panel.paint()
    await panel.settle()

    expect([panel.panel.pages.isHelpShown, keysHolder()]).toEqual([!isClosing, null])
  })
}

for (const { name, on, idOf } of PAGES) {
  for (const by of ['a click', 't']) {
    test(`a reply opened by ${by} on ${name} takes letters before its row shows it, and none of them is a key`, async () => {
      const { panel, onScreen } = await readyOn(on, idOf('d11'))
      panel.panel.focus?.focus()
      hostTasks().roundsPerDraw = 1
      const slow = spyOn(Date, 'now').mockImplementation(() => (clock += SLOW_READ_MS))
      if (by === 't') panel.press('t', onScreen.root)
      else panel.click(buttonIn(onScreen.root, idOf('d11'), 'Reply'))
      const before = panel.drawOnce()
      slow.mockRestore()
      hostTasks().roundsPerDraw = Infinity
      later(0)
      expect([showsField(before, idOf('d11')), keysHolder()]).toEqual([false, fieldOn(panel)])

      typeIn(fieldOn(panel), 'abx')
      for (const letter of LETTERS) panel.press(letter, before)
      panel.paint()
      await panel.settle()
      const { root } = drawn(panel)

      expect([showsField(root, idOf('d11')), keysHolder()]).toEqual([true, fieldOn(panel)])
      expect(fieldOn(panel).value()).toBe('abx')
      expect(pressesSent()).toEqual([])
    })
  }
}

for (const { name, on, idOf } of PAGES) {
  const beforeField = async (letters: Iterable<string>, clicks: 1 | 2 = 1) => {
    const { panel, onScreen } = await readyOn(on, idOf('d11'))
    hostTasks().roundsPerDraw = 0
    for (let i = 0; i < clicks; i++) {
      panel.click(buttonIn(onScreen.root, idOf('d11'), 'Reply'))
      for (const letter of letters) panel.press(letter === '<' ? 'backspace' : letter, onScreen.root)
    }
    expect(panel.panel.input).toBe(null)
    hostTasks().roundsPerDraw = Infinity
    return panel
  }
  const drawAll = async (panel: Panel) => {
    panel.paint()
    await panel.settle()
    panel.paint()
  }

  test(`keys typed on ${name} right after a click on Reply, before the field is made, edit the reply`, async () => {
    const panel = await beforeField('xbe<')
    await drawAll(panel)
    expect(fieldOn(panel).value()).toBe('xb')
    expect(keysHolder()).toBe(fieldOn(panel))
    expect(pressesSent()).toEqual([])
  })

  test(`a cmd or ctrl chord on ${name} before the field is made types nothing into the reply, and one with alt does`, async () => {
    const panel = await beforeField(['x', 'cmd-v', 'ctrl-a', 'alt-ß', 'ctrl-alt-@'])
    await drawAll(panel)
    expect(fieldOn(panel).value()).toBe('xß@')
  })

  test(`letters typed on ${name} after each of two clicks on Reply, before the field is made, all go into it`, async () => {
    const panel = await beforeField('xb', 2)
    await drawAll(panel)
    expect(fieldOn(panel).value()).toBe('xbxb')
  })

  test(`letters typed on ${name} before Herdr stopped the making of the field go into it, and so do those after`, async () => {
    const panel = await beforeField('xb')
    const making = spyOn(panel.panel, 'syncInput').mockImplementationOnce(() => {
      throw new Error('interrupted')
    })
    panel.drawOnce()
    hostTasks().roundsPerDraw = 1
    hostTasks().runNext()
    expect([making.mock.calls.length, panel.panel.input]).toEqual([1, null])
    hostTasks().roundsPerDraw = Infinity
    await drawAll(panel)
    const field = fieldOn(panel)
    typeIn(field, `${field.value()}j`)
    await drawAll(panel)
    expect(fieldOn(panel).value()).toBe('xbj')
  })
}

test('keys pressed before the field of a reply that came back shows leave its text as it was', async () => {
  const { panel, onScreen } = await readyOn('session', 'd11')
  const { page } = panel.panel
  page.ui = { ...page.ui, typing: 'd11', drafts: { d11: { text: 'Ship it', since: NOW } } }
  for (const key of ['j', 'x', 'backspace', '?']) panel.press(key, onScreen.root)

  expect(page.ui.drafts['d11']?.text).toBe('Ship it')
  expect(pressesSent()).toEqual([])
})

test('letters typed after a click on Reply and before Back leave the keys of the All page working', async () => {
  const { panel, onScreen } = await readyOn('session', 'd11')
  hostTasks().roundsPerDraw = 0
  panel.click(buttonIn(onScreen.root, 'd11', 'Reply'))
  for (const letter of 'xb') panel.press(letter, onScreen.root)
  panel.click(nodeIn(onScreen.root, n => n.id === 'back', 'Back'))
  hostTasks().roundsPerDraw = Infinity
  panel.paint()
  await panel.settle()

  expect(showsLine(panel.paint())).toBe(false)
  expect(pressesSent()).toEqual([])
})

const GOALS = [
  { place: 'a running goal', session: demoSession(NOW, 'Claude'), label: 'Edit' },
  { place: 'an empty Status', session: emptySession(), label: 'Set a goal' },
]

for (const { place, session, label } of GOALS) {
  test(`the field of ${place} stays open while the person types and sends its text`, async () => {
    const panel = await openCounted()
    const from = { host: 'claude-code' as const, agent: 'Claude', sessionId: HERE.id, terminal: 't1', writtenAt: clock }
    sessionFiles.set(pathOf(HERE), JSON.stringify(herdrEnvelope(from, session)))
    await reread(panel)
    clickTab(panel, panel.paint(), 'overview')
    later(SETTLED_MS)
    panel.click(nodeIn(panel.paint(), n => n.label === label, label))
    const field = fieldOn(panel)
    panel.paint()
    await panel.settle()
    typeIn(field, 'Ship it')
    panel.paint()
    await panel.settle()
    expect(keysHolder()).toBe(field)
    field.submit()
    await panel.settle()
    expect(pressesSent()).toMatchObject([{ press: { action: 'type', id: 'goal', text: 'Ship it' } }])
  })
}
