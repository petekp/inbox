import './gpui-stand-in'
import { beforeEach, expect, setSystemTime, test } from 'bun:test'

import { PRESS_LIFETIME_MS, REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { PRESS_GUARD_MS, SETTLED_MS } from '../../core/view/timing'
import { GIVE_UP_MS } from '../src/out'
import { NOW, demoEnvelopeText } from './fixtures'
import {
  allOf,
  focusTerminal,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  standInWindow,
  wokenTerminals,
  writtenFiles,
} from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

type Panel = Awaited<ReturnType<typeof openPanel>>

const RUNNING = { name: 'Claude Code', shell: false }
const AT_SHELL = { name: 'zsh', shell: true }
const LEAD = { address: 't8', id: 's-lead', on: 'here', home: '/app' }
const HERE = { address: 't1', id: 's1', on: 'here', home: '/app' }
const SAME_ID = { address: 'box-2/t1', id: 's1', on: 'box-2', home: '/remote' }
const WORKER = { address: 't7', id: 's-worker', on: 'here', home: '/app' }
type Agent = typeof HERE

const keyOf = (a: Agent) => `herdr:${a.on === 'here' ? 'local' : a.on}:${a.id}`
const pathOf = (a: Agent) => `${a.on} ${a.home}/inbox/sessions/${a.id}.json`
const folderOf = (a: Agent) => `${a.on} ${a.home}/inbox/presses/${a.id}`
const fileOf = (a: Agent, writtenAt: number) =>
  demoEnvelopeText({
    sessionId: a.id,
    terminal: a.address.replace(/^.*\//, ''),
    writtenAt,
    remoteActions: REMOTE_ACTIONS,
  })

const terminalOf = (a: Agent, program = RUNNING) => ({
  address: a.address,
  labels: {
    [SESSION_LABEL]: a.id,
    [HOME_LABEL]: a.home,
    'inbox.title': a.address,
    'fleet.role': 'coordinator',
    ...(a === LEAD ? {} : { 'fleet.parent': keyOf(LEAD) }),
  },
  program,
  state: 'live',
  report: { app: 'claude-code' },
})

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))

beforeEach(() => {
  later(SETTLED_MS)
  writtenFiles.length = 0
  wokenTerminals.length = 0
})

async function openedOn(at: Agent): Promise<Panel> {
  const panel = await openPanel()
  for (const a of [LEAD, HERE, SAME_ID, WORKER]) sessionFiles.set(pathOf(a), fileOf(a, clock))
  setExtraTerminals([LEAD, SAME_ID, WORKER].map(a => terminalOf(a)))
  await goTo(panel, at)
  return panel
}

async function goTo(panel: Panel, at: Agent) {
  focusTerminal(at.address)
  panel.paint()
  await panel.settle()
  await panel.settle()
  panel.paint()
}

async function reread(panel: Panel) {
  await panel.panel.scopes.provider.refresh(panel.cx, true)
  await panel.settle()
}

function found(root: Painted, id: string): Painted {
  const node = allOf(root).find(n => n.id === id)
  if (node === undefined) throw new Error(`${id} is not drawn`)
  return node
}

function buttonOf(panel: Panel, row: string, label: string): Painted {
  if (!allOf(found(panel.paint(), row)).some(n => n.label === label)) panel.click(found(panel.paint(), row))
  later(PRESS_GUARD_MS + 1)
  const button = allOf(found(panel.paint(), row)).find(n => n.label === label)
  if (button === undefined) throw new Error(`${label} is not drawn on ${row}`)
  return button
}

const pressesSent = () =>
  writtenFiles.flatMap(f => {
    const read = pressFile(f.text)
    if (!read.ok || !isPressFile(read.file)) return []
    const { press } = read.file
    return [{ folder: `${f.on} ${f.path.slice(0, f.path.lastIndexOf('/'))}`, row: 'id' in press ? press.id : null }]
  })

const sentOnlyTo = (a: Agent, row: string) => {
  expect(pressesSent()).toEqual([{ folder: folderOf(a), row }])
  expect(wokenTerminals).toEqual([a.address])
}

const pageRow = (row: string) => `row ${row}`
const scopedRow = (a: Agent, row: string) => `row scoped:${keyOf(a)}/${row}`

for (const to of [HERE, SAME_ID, WORKER]) {
  test(`a press on the page of the session on ${to.address} reaches that session only`, async () => {
    const panel = await openedOn(HERE)
    await goTo(panel, to)
    panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
    await panel.settle()
    sentOnlyTo(to, 'd13')
  })

  test(`a press on the row of the session on ${to.address} on the All page reaches that session only`, async () => {
    const panel = await openedOn(HERE)
    panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
    panel.click(buttonOf(panel, scopedRow(to, 'd13'), 'Explain'))
    await panel.settle()
    sentOnlyTo(to, 'd13')
  })
}

for (const to of [SAME_ID, WORKER]) {
  test(`a press on the row of the session on ${to.address} on its supervisor's Group page reaches that session only`, async () => {
    const panel = await openedOn(LEAD)
    panel.click(buttonOf(panel, scopedRow(to, 'd13'), 'Explain'))
    await panel.settle()
    sentOnlyTo(to, 'd13')
  })
}

test('the same row pressed on two sessions with one id reaches both, each with its own press', async () => {
  const panel = await openedOn(HERE)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  await goTo(panel, SAME_ID)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  expect(pressesSent()).toEqual([HERE, SAME_ID].map(a => ({ folder: folderOf(a), row: 'd13' })))
  expect(wokenTerminals).toEqual([HERE.address, SAME_ID.address])
})

test('a button drawn before the pane went to another session still presses the session it was drawn for', async () => {
  const panel = await openedOn(HERE)
  const drawnBefore = buttonOf(panel, pageRow('d13'), 'Explain')
  await goTo(panel, SAME_ID)
  panel.click(drawnBefore)
  await panel.settle()
  sentOnlyTo(HERE, 'd13')
})

test('a reply typed for one session goes to it, after the pane went to another session with that id and came back', async () => {
  const panel = await openedOn(SAME_ID)
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  const typeInto = (text: string) => {
    const { input } = panel.panel
    if (input === null) throw new Error('no reply field is open')
    input.state.set_value(text)
    panel.run([{ type: 'edit-draft', id: 'd13', text }])
  }
  typeInto('Ship it')
  await goTo(panel, HERE)
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  expect(panel.panel.input?.state.value()).toBe('')
  await goTo(panel, SAME_ID)
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  expect(panel.panel.input?.state.value()).toBe('Ship it')
  panel.click(buttonOf(panel, pageRow('d13'), 'Send'))
  await panel.settle()
  sentOnlyTo(SAME_ID, 'd13')
})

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
  test(`a press drawn for a session ${what} by then is sent to no session`, async () => {
    const panel = await openedOn(SAME_ID)
    const onPage = buttonOf(panel, pageRow('d13'), 'Explain')
    panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
    const onAll = buttonOf(panel, scopedRow(SAME_ID, 'd15'), 'Explain')
    await lose(panel)
    panel.click(onAll)
    panel.click(onPage)
    await panel.settle()
    expect([pressesSent(), wokenTerminals]).toEqual([[], []])
  })
}

test('a page and the All page each hear only how their own press on a session ended', async () => {
  const panel = await openedOn(HERE)
  panel.click(buttonOf(panel, pageRow('d11'), 'Flick'))
  await panel.settle()
  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
  panel.click(buttonOf(panel, scopedRow(HERE, 'd13'), 'Explain'))
  await panel.settle()
  expect(pressesSent().map(p => [p.folder, p.row])).toEqual(['d11', 'd13'].map(row => [folderOf(HERE), row]))
  const { queue } = panel.panel.page
  expect(queue.outs.map(o => [o.sender, o.rowId])).toEqual([
    ['session', 'd11'],
    ['scoped', 'd13'],
  ])
})

test('the pane keeps a page it left while a press of its is out, and drops one that holds nothing', async () => {
  const panel = await openedOn(HERE)
  await goTo(panel, WORKER)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  const pressed = panel.panel.page
  await goTo(panel, SAME_ID)
  await goTo(panel, HERE)
  const keptKeys = () => [...panel.panel.pages.values()].map(p => p.key).sort()
  expect(keptKeys()).toEqual([HERE, SAME_ID, WORKER].map(keyOf).sort())
  await goTo(panel, LEAD)
  expect(keptKeys()).not.toContain(keyOf(SAME_ID))
  panel.panel.scopes.setScope({ kind: 'follow' }, panel.cx as never)
  await goTo(panel, WORKER)
  expect(panel.panel.page).toBe(pressed)
})

for (const key of ['left', 'right']) {
  test(`a row's key pressed after ${key} on the All page, before the next draw, reaches the session of that row`, async () => {
    const panel = await openedOn(HERE)
    panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
    buttonOf(panel, scopedRow(WORKER, 'd13'), 'Explain')
    const press = allOf(panel.paint()).find(n => n.keyDown !== null)?.keyDown
    press?.({ keystroke: key }, panel.cx)
    press?.({ keystroke: 'x' }, panel.cx)
    await panel.settle()
    sentOnlyTo(WORKER, 'd13')
  })
}

const stoppedDraw = (panel: Panel) => {
  const { viewport_size: windowSize } = standInWindow
  standInWindow.viewport_size = () => {
    throw new Error('interrupted')
  }
  try {
    expect(() => panel.paint()).toThrow('interrupted')
  } finally {
    standInWindow.viewport_size = windowSize
  }
}

test('a key pressed after Herdr stopped the draw of another session reaches the session still on screen', async () => {
  const panel = await openedOn(HERE)
  await goTo(panel, SAME_ID)
  await goTo(panel, HERE)
  buttonOf(panel, pageRow('d13'), 'Explain')
  const press = allOf(panel.paint()).find(n => n.keyDown !== null)?.keyDown
  focusTerminal(SAME_ID.address)
  stoppedDraw(panel)
  expect(panel.panel.pageToDraw.key).toBe(keyOf(SAME_ID))
  press?.({ keystroke: 'x' }, panel.cx)
  await panel.settle()
  sentOnlyTo(HERE, 'd13')
})

test('a key pressed after Herdr stopped a draw of the All page reaches the row still selected on screen', async () => {
  const panel = await openedOn(HERE)
  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
  buttonOf(panel, scopedRow(WORKER, 'd13'), 'Explain')
  const press = allOf(panel.paint()).find(n => n.keyDown !== null)?.keyDown
  focusTerminal(SAME_ID.address)
  stoppedDraw(panel)
  press?.({ keystroke: 'x' }, panel.cx)
  await panel.settle()
  sentOnlyTo(WORKER, 'd13')
})

const OTHER_HOME = { ...SAME_ID, address: 'box-2/t6', home: '/other' }

async function openedOnTwoHomes(): Promise<Panel> {
  const panel = await openedOn(HERE)
  sessionFiles.set(pathOf(OTHER_HOME), fileOf(OTHER_HOME, clock))
  setExtraTerminals([OTHER_HOME, SAME_ID].map(a => terminalOf(a)))
  await goTo(panel, SAME_ID)
  return panel
}

test('the same row pressed on a session id under two app homes reaches each home once', async () => {
  const panel = await openedOnTwoHomes()
  for (const at of [SAME_ID, OTHER_HOME]) {
    await goTo(panel, at)
    panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
    await panel.settle()
  }
  expect(pressesSent()).toEqual([SAME_ID, OTHER_HOME].map(a => ({ folder: folderOf(a), row: 'd13' })))
})

test('a draft typed on a session shows only under the app home it was typed for', async () => {
  const panel = await openedOnTwoHomes()
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  panel.run([{ type: 'edit-draft', id: 'd13', text: 'Ship it' }])
  const drafts = () => panel.panel.page.ui.drafts.d13?.text
  await goTo(panel, OTHER_HOME)
  expect(drafts()).toBeUndefined()
  await goTo(panel, SAME_ID)
  expect(drafts()).toBe('Ship it')
})

test('a button drawn for one app home presses no session once the pane reads its session under another', async () => {
  const panel = await openedOnTwoHomes()
  const drawnBefore = buttonOf(panel, pageRow('d13'), 'Explain')
  await goTo(panel, OTHER_HOME)
  panel.click(drawnBefore)
  await panel.settle()
  expect([pressesSent(), wokenTerminals]).toEqual([[], []])
})

for (const at of [HERE, SAME_ID]) {
  test(`a press on ${at.address} taken back while All covered its page can be pressed again at once`, async () => {
    const panel = await openedOn(at)
    const pressExplain = async () => {
      panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
      await panel.settle()
    }
    await pressExplain()
    panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
    panel.paint()
    later(GIVE_UP_MS)
    await reread(panel)
    expect(panel.panel.page.queue.outs).toEqual([])
    panel.panel.scopes.setScope({ kind: 'follow' }, panel.cx as never)
    panel.paint()
    await panel.settle()
    await pressExplain()
    expect(pressesSent()).toEqual([1, 2].map(() => ({ folder: folderOf(at), row: 'd13' })))
  })
}

test('a reply taken back while All covered its page opens its field again on the way back', async () => {
  const panel = await openedOn(HERE)
  const { timer } = panel.cx
  const { after } = timer
  timer.after = (ms, fn) => {
    if (ms === 0) setTimeout(() => fn(panel.cx), 0)
    return after(ms, fn)
  }
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  panel.run([{ type: 'edit-draft', id: 'd13', text: 'Ship it' }])
  panel.click(buttonOf(panel, pageRow('d13'), 'Send'))
  await panel.settle()
  expect(panel.panel.page.ui.typing).toBeNull()
  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
  panel.paint()
  later(GIVE_UP_MS)
  await reread(panel)
  panel.panel.scopes.setScope({ kind: 'follow' }, panel.cx as never)
  panel.paint()
  await panel.settle()
  expect([panel.panel.page.ui.typing, panel.panel.input?.state.value()]).toEqual(['d13', 'Ship it'])
})

async function closeFor(panel: Panel, ms: number) {
  setExtraTerminals([LEAD, SAME_ID].map(a => terminalOf(a)))
  await goTo(panel, HERE)
  later(ms)
  await goTo(panel, LEAD)
  await goTo(panel, HERE)
}

async function reopen(panel: Panel, at: Agent) {
  setExtraTerminals([LEAD, SAME_ID, at].map(a => terminalOf(a)))
  await goTo(panel, at)
}

test("a closed session's press is still out on its page while its host could apply it, and is let go after", async () => {
  const panel = await openedOn(WORKER)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  const { queue } = panel.panel.page
  await closeFor(panel, REMOTE_PRESS_EXPIRY_MS * 2)
  await reopen(panel, WORKER)
  expect(panel.panel.page.queue).toBe(queue)
  await reread(panel)
  expect(queue.lines.d13?.source.is).toBe('notSent')
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  expect(pressesSent()).toHaveLength(2)
  await closeFor(panel, PRESS_LIFETIME_MS)
  expect(panel.panel.pages.has(keyOf(WORKER))).toBe(false)
  await reopen(panel, WORKER)
  expect(panel.panel.page.queue).not.toBe(queue)
})

test("a closed session's press from All is let go after the two minutes its host takes it", async () => {
  const panel = await openedOn(WORKER)
  const { queue } = panel.panel.page
  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
  panel.click(buttonOf(panel, scopedRow(WORKER, 'd13'), 'Explain'))
  await panel.settle()
  expect(queue.holdsLivePress()).toBe(true)
  later(REMOTE_PRESS_EXPIRY_MS)
  expect(queue.holdsLivePress()).toBe(false)
})

test('why a press failed two pages away still shows after its session left the list for one draw', async () => {
  const panel = await openedOn(WORKER)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  await goTo(panel, HERE)
  await goTo(panel, LEAD)
  later(GIVE_UP_MS)
  await reread(panel)
  await closeFor(panel, 0)
  await reopen(panel, WORKER)
  expect(panel.panel.page.queue.lines.d13?.source.is).toBe('notSent')
})

const labelled = terminalOf(SAME_ID)
const unlabelled = { ...labelled, labels: { ...labelled.labels, [HOME_LABEL]: '' } }

for (const [change, before, after] of [
  ['appears', unlabelled, labelled],
  ['disappears', labelled, unlabelled],
] as const) {
  test(`a session keeps its draft and its press out when its app home label ${change}`, async () => {
    const panel = await openedOn(HERE)
    sessionFiles.set('box-2 home', SAME_ID.home)
    setExtraTerminals([])
    await goTo(panel, HERE)
    setExtraTerminals([before])
    await goTo(panel, SAME_ID)
    panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
    await panel.settle()
    panel.run([{ type: 'edit-draft', id: 'd11', text: 'Ship it' }])
    const { page } = panel.panel
    setExtraTerminals([after])
    await goTo(panel, SAME_ID)
    expect(panel.panel.page).toBe(page)
    expect([page.ui.drafts.d11?.text, page.queue.outs.length]).toEqual(['Ship it', 1])
    sentOnlyTo(SAME_ID, 'd13')
  })
}

test("a session's Copy result is still there when the pane comes back to its page", async () => {
  const panel = await openedOn(WORKER)
  const copy = { is: 'copy', id: WORKER.id, text: 'claude --resume', name: 'the command' } as const
  panel.panel.page.queue.copies.copy(copy, panel.cx)
  const copied = panel.panel.page.queue.copies.of(WORKER.id)
  expect(copied?.state).toBe('done')
  await goTo(panel, HERE)
  await goTo(panel, SAME_ID)
  await goTo(panel, WORKER)
  expect(panel.panel.page.queue.copies.of(WORKER.id)).toEqual(copied)
})

test('a session on a machine named local is not the one with its id on this computer', async () => {
  const panel = await openedOn(HERE)
  const other = { address: 'local/t1', id: HERE.id, on: 'local', home: '/lhome' }
  sessionFiles.set(pathOf(other), fileOf(other, clock))
  setExtraTerminals([terminalOf(other)])
  await goTo(panel, HERE)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  sentOnlyTo(HERE, 'd13')
})

test('a press reaches a session whose agent has not reported yet, while its old terminal at the shell keeps its label', async () => {
  const panel = await openedOn(HERE)
  const left = { ...WORKER, address: 't4' }
  setExtraTerminals([terminalOf(left, AT_SHELL), { ...terminalOf(WORKER), report: undefined }])
  await goTo(panel, WORKER)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  sentOnlyTo(WORKER, 'd13')
})
