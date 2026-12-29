import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { closeItem } from '../../core/domain/ledger-close'
import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { reopenedOnRefusal } from '../../core/runtime/remote-command-state'
import { pressOn } from '../../core/runtime/session-presses'
import { withLasts } from '../../core/view/pressed'
import { SETTLED_MS } from '../../core/view/timing'
import type { Session } from '../../types'
import {
  AT_SHELL,
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  type Panel,
  activePage,
  buttonOf,
  fileOf,
  found,
  goTo,
  keyOf,
  later,
  nameOn,
  now,
  openByName,
  openHelp,
  openedOn,
  pageRow,
  paintPage,
  paintUntil,
  paintUpdate,
  pathOf,
  pressesSent,
  reread,
  scopedRow,
  selectAsk,
  sentOnlyTo,
  startedAfresh,
  terminalOf,
  toAll,
} from './agents'
import {
  allOf,
  copyPlace,
  focusTerminal,
  hostTasks,
  sessionFiles,
  setExtraTerminals,
  typeIn,
  wokenTerminals,
  writtenFiles,
} from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { finishSlide, measure } from './page-slides'

beforeEach(startedAfresh)

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')
const isDrawn = (panel: Panel, id: string) => allOf(paintPage(panel)).some(n => n.id === id)
const titleOf = (panel: Panel) => textOf(found(paintPage(panel), 'page-title'))
function titleAndBack(panel: Panel) {
  const root = paintPage(panel)
  return [textOf(found(root, 'page-title')), textOf(found(root, 'back'))]
}
const press = (panel: Panel, id: string) => panel.click(found(paintPage(panel), id))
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
  measure(panel)
  openByName(panel, WORKER)
  expect(titleAndBack(panel)).toEqual([WORKER.address, LEAD.address])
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

test("only another terminal's page has its name as a button, which goes to that terminal", async () => {
  const panel = await openedOn(LEAD)
  expect(isDrawn(panel, 'go-there')).toBe(false)
  openByName(panel, WORKER)
  openHelp(panel)
  expect(isDrawn(panel, 'go-there')).toBe(false)
  press(panel, 'back')
  const wentTo: (string | undefined)[] = []
  panel.panel.focusTerminal = terminal => void wentTo.push(terminal)
  const name = found(paintPage(panel), 'go-there')
  expect([name.label, textOf(name)]).toEqual([`${WORKER.address}, go to its terminal`, WORKER.address])
  panel.click(name)
  expect(wentTo).toEqual([WORKER.address])
  await goTo(panel, WORKER)
  expect(isDrawn(panel, 'go-there')).toBe(false)
  toAll(panel)
  expect(isDrawn(panel, 'go-there')).toBe(false)
})

test("changing terminals shows that terminal's session with its supervisor above it, and leaves All in place", async () => {
  const panel = await openedOn(LEAD)
  openByName(panel, WORKER)
  await goTo(panel, SAME_ID)
  expect(titleAndBack(panel)).toEqual([SAME_ID.address, LEAD.address])
  toAll(panel)
  await goTo(panel, WORKER)
  expect(titleOf(panel)).toBe('All sessions')
})

test("work in another tab brings the pane back to its terminal's session, from a session's page and from All", async () => {
  const panel = await openedOn(LEAD)
  const visitElsewhere = () => {
    finishSlide(panel)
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
  const back = found(paintPage(panel), 'back')
  panel.click(back)
  panel.click(back)
  expect(titleOf(panel)).toBe(LEAD.address)
  toAll(panel)
  const root = panel.paint()
  const names = [WORKER, SAME_ID].map(a => nameOn(root, a))
  for (const name of names) panel.click(name)
  expect(titleOf(panel)).toBe(WORKER.address)
})

test("an ended agent's page stays until another terminal has focus or a session starts in its terminal", async () => {
  const panel = await openedOn(WORKER)
  const others = [LEAD, SAME_ID].map(a => terminalOf(a))
  const messageOf = () => allOf(paintPage(panel)).flatMap(n => n.text ?? [])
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

test('Help has the page it covers above it, and going back shows the page as it was', async () => {
  const panel = await openedOn(WORKER)
  press(panel, 'tab findings')
  panel.press('?')
  expect(titleAndBack(panel)).toEqual(['Help', WORKER.address])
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
    const { scroll } = found(paintPage(panel), 'inbox-list')
    if (!scroll) throw new Error('the list takes no scroll')
    return scroll
  }
  selectAsk(panel, WORKER)
  scrollOf().y = 120
  panel.press('enter')
  panel.paint()
  await panel.settle()
  expect(scrollOf().y).toBe(0)
  press(panel, 'back')
  await panel.settle()
  expect(scrollOf().y).toBe(120)
})

const lookAtTab = (panel: Panel) => panel.panel.checkTab(panel.panel.steps.contextOf(panel.cx as never))

const outOfSight: Record<
  string,
  { leave(panel: Panel): Promise<void> | void; comeBack(panel: Panel): Promise<void> | void }
> = {
  'another tab': {
    leave: panel => (focusTerminal('t9', 'tab2'), lookAtTab(panel)),
    comeBack: panel => (focusTerminal(HERE.address), lookAtTab(panel)),
  },
  'a zoomed terminal beside it': {
    leave: panel => ((copyPlace.isZoomed = true), lookAtTab(panel)),
    comeBack: panel => ((copyPlace.isZoomed = false), lookAtTab(panel)),
  },
  Help: {
    leave: panel => {
      openHelp(panel)
    },
    comeBack: panel => press(panel, 'back'),
  },
  "another terminal's page": { leave: panel => goTo(panel, LEAD), comeBack: panel => goTo(panel, HERE) },
}

async function changeRows(panel: Panel, of = HERE) {
  changeFile(panel, of)
  await reread(panel)
}

function changeFile(panel: Panel, of = HERE) {
  const read = panel.panel.scopes.provider.entryOf(keyOf(of))?.held.read
  if (read?.is !== 'read') throw new Error('the session was not read')
  const { ledger } = read.session
  const asked = ledger.items.find(i => i.id === 'd13')
  if (!asked) throw new Error('d13 is not listed')
  const { items, ...rest } = closeItem(ledger, 'd12', { how: 'claude', outcome: 'handled' }, now())
  const file = JSON.parse(fileOf(of, now()))
  const changed = { ...rest, items: [...items, { ...asked, id: 'd99', at: now() }] }
  sessionFiles.set(pathOf(of), JSON.stringify({ ...file, session: { ...file.session, ledger: changed } }))
}

const rowsIn = (root: Painted) => allOf(activePage(root)).flatMap(n => (n.id?.startsWith('row ') ? [n.id] : []))

test('a row closed while the person looks at the page stays in place, and a new one fades in', async () => {
  const panel = await openedOn(HERE)
  panel.paint()
  later(20_000)
  await changeRows(panel)
  const root = panel.paint()
  expect(rowsIn(root)).toEqual(expect.arrayContaining(['row d12', 'row d99']))
  expect(found(root, 'drawing d99').style.opacity).toBe(0)
})

test('a change animates in an overlay drawn over a zoomed terminal beside a docked inbox', async () => {
  const panel = await openedOn(HERE)
  copyPlace.panes = copyPlace.panes.map(p => (p.pane === 'p-inbox' ? { ...p, mod: 'inbox' } : p))
  Object.assign(copyPlace, { props: { overlay: 'o1' }, isZoomed: true })
  panel.paint()
  lookAtTab(panel)
  later(20_000)
  await changeRows(panel)
  later(1_000)
  lookAtTab(panel)
  const root = panel.paint()
  expect(rowsIn(root)).toEqual(expect.arrayContaining(['row d12', 'row d99']))
  expect(found(root, 'drawing d99').style.opacity).toBe(0)
})

test("a change to a session a coordinator runs fades in on its page once the page's own session was read", async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  openByName(panel, LEAD)
  finishSlide(panel)
  await panel.settle()
  panel.paint()
  expect(panel.panel.pages.under).not.toBeNull()
  press(panel, 'tab needsYou')
  panel.paint()
  later(300)
  await changeRows(panel, WORKER)
  const root = paintUpdate(panel)
  expect(rowsIn(root)).toContain(scopedRow(WORKER, 'd99'))
  expect(found(root, `drawing scoped:${keyOf(WORKER)}/d99`).style.opacity).toBe(0)
})

test("a change to a session a coordinator runs is drawn at rest on the way back to the coordinator's terminal", async () => {
  const panel = await openedOn(LEAD)
  press(panel, 'tab needsYou')
  panel.paint()
  await goTo(panel, WORKER)
  panel.paint()
  await outOfSight['another tab']?.leave(panel)
  later(20_000)
  changeFile(panel, SAME_ID)
  later(1_000)
  focusTerminal(LEAD.address)
  lookAtTab(panel)
  panel.paint()
  await panel.settle()
  await reread(panel)
  const root = panel.paint()
  expect(rowsIn(root)).toContain(scopedRow(SAME_ID, 'd99'))
  expect(found(root, `drawing scoped:${keyOf(SAME_ID)}/d99`).style.opacity).toBeUndefined()
})

test('the rows of a session that started while the pane was hidden are drawn at rest', async () => {
  const panel = await openedOn(HERE)
  toAll(panel)
  finishSlide(panel)
  await panel.settle()
  const zoomed = outOfSight['a zoomed terminal beside it']
  await zoomed?.leave(panel)
  later(1_000)
  lookAtTab(panel)
  later(20_000)
  const started = { ...WORKER, address: 't6', id: 's-started' }
  sessionFiles.set(pathOf(started), fileOf(started, now()))
  setExtraTerminals([LEAD, SAME_ID, WORKER, started].map(a => terminalOf(a)))
  await zoomed?.comeBack(panel)
  panel.paint()
  await panel.settle()
  const root = paintUpdate(panel)
  const drawings = allOf(root).filter(n => n.id?.startsWith(`drawing scoped:${keyOf(started)}/`))
  expect(drawings.length).toBeGreaterThan(0)
  expect(drawings.filter(n => n.style.opacity !== undefined)).toEqual([])
})

for (const from of [WORKER, LEAD])
  test(`a change read before the first page is drawn at rest on a return from ${from.address} to another session's page with a draft`, async () => {
    const panel = await openedOn(SAME_ID)
    panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
    const { input } = panel.panel
    if (input === null) throw new Error('no reply is open')
    typeIn(input.state, 'Ship')
    panel.press('escape')
    await panel.settle()
    await goTo(panel, from)
    await outOfSight['another tab']?.leave(panel)
    later(20_000)
    const writtenAt = now()
    changeFile(panel, SAME_ID)
    later(1_000)
    focusTerminal(SAME_ID.address)
    lookAtTab(panel)
    panel.panel.render(panel.cx as never)
    await panel.settle()
    const root = paintUntil(panel, () => {
      const { page } = panel.panel
      return (
        page.key === keyOf(SAME_ID) &&
        page.readSession?.envelope.writtenAt === writtenAt &&
        page.view !== null &&
        panel.panel.viewDrawn(page) === page.view
      )
    })
    expect(panel.panel.page.ui.drafts.d13?.text).toBe('Ship')
    expect(rowsIn(root)).toContain('row d99')
    expect(found(root, 'drawing d99').style.opacity).toBeUndefined()
  })

for (const [where, { leave, comeBack }] of Object.entries(outOfSight)) {
  test(`a row closed while the person looked at ${where} is not drawn on the way back, and a new one is drawn at rest with its new-row mark`, async () => {
    const panel = await openedOn(HERE)
    panel.paint()
    await leave(panel)
    later(20_000)
    await changeRows(panel)
    later(1_000)
    await comeBack(panel)
    const root = paintPage(panel)
    expect(rowsIn(root)).toContain('row d99')
    expect(rowsIn(root)).not.toContain('row d12')
    expect(found(root, 'drawing d99').style.opacity).toBeUndefined()
    expect(panel.panel.page.ui.newRows.d99?.shownAt).toBe(now())
  })

  if (where === 'Help') continue

  test(`a change to the session that is first read on the way back from ${where} is drawn at rest`, async () => {
    const panel = await openedOn(HERE)
    panel.paint()
    await leave(panel)
    later(20_000)
    changeFile(panel)
    later(1_000)
    await comeBack(panel)
    await panel.settle()
    await reread(panel)
    const root = panel.paint()
    expect(rowsIn(root)).toContain('row d99')
    expect(rowsIn(root)).not.toContain('row d12')
    expect(found(root, 'drawing d99').style.opacity).toBeUndefined()
  })
}

type Outcome = 'waiting' | 'sent' | 'refused'

function hostWrites(session: Session, id: string, outcome: Outcome) {
  const last = session.lastActions['d11']
  if (last?.delivery?.state !== 'held') throw new Error('the answer is not held')
  const { message } = last.delivery
  const delivery = {
    waiting: last.delivery,
    sent: { state: 'queued' as const, message, id: 'm1', sentAt: last.at + SETTLED_MS },
    refused: { state: 'failed' as const, reason: 'The session ended.' },
  }[outcome]
  const { ledger } = outcome === 'refused' ? reopenedOnRefusal(session, 'd11', last.at) : session
  const file = JSON.parse(fileOf(HERE, now()))
  const lastActions = { ...session.lastActions, d11: { ...last, delivery } }
  const written = { ...file.session, ledger, lastActions }
  sessionFiles.set(pathOf(HERE), JSON.stringify({ ...file, session: written, lastPress: { id, outcome: 'applied' } }))
}

function painted(panel: Panel) {
  for (const ms of [0, 300, 300]) {
    later(ms)
    paintUpdate(panel)
  }
  return panel.paint()
}

async function answerHeld(panel: Panel) {
  panel.click(buttonOf(panel, pageRow('d11'), 'Flick'))
  panel.paint()
  await panel.settle()
  const read = pressFile(writtenFiles.at(-1)?.text ?? '')
  const session = panel.panel.page.readSession?.session
  if (!read.ok || !isPressFile(read.file) || !session) throw new Error('the answer was not written')
  const { id, press: answer, pressedAt, holds } = read.file
  const compare = { comparePage: '', compareInBackground: false }
  const applied = pressOn(session, answer, pressedAt, { settleWindowMs: SETTLED_MS, holds }, compare)
  if ('stale' in applied) throw new Error('the answer is stale')
  const lastActions = withLasts(session.lastActions, applied.lasts, applied.drop)
  const held = { ...session, ledger: applied.ledger, lastActions }
  hostWrites(held, id, 'waiting')
  await reread(panel)
  painted(panel)
  return (outcome: Outcome) => hostWrites(held, id, outcome)
}

const heldRowOf = (root: Painted) => {
  const row = allOf(activePage(root)).find(n => n.id === pageRow('d11'))
  const drawn = row ? allOf(row) : []
  const isLive = drawn.some(n => n.label === 'Cancel' && n.click !== null)
  return { isLive, texts: drawn.flatMap(n => n.text ?? []) }
}

const heldReturns: [Outcome, number, string][] = [
  ['waiting', 500, 'Sending: Flick'],
  ['sent', 7_000, 'Queued: Flick'],
  ['refused', 7_000, 'Not sent: The session ended.'],
]

for (const [where, { leave, comeBack }] of Object.entries(outOfSight))
  test.each(heldReturns)(
    `an answer %s after %i ms behind ${where} shows so on the return, with a Cancel only while it works`,
    async (outcome, awayMs, line) => {
      const panel = await openedOn(HERE)
      const write = await answerHeld(panel)
      await leave(panel)
      later(awayMs)
      hostTasks().runWaiting(awayMs)
      write(outcome)
      await comeBack(panel)
      const isCancelLeft = outcome === 'waiting'
      expect(heldRowOf(panel.drawOnce()).isLive).toBe(isCancelLeft)
      await panel.settle()
      await reread(panel)
      const { isLive, texts } = heldRowOf(painted(panel))
      expect(isLive).toBe(isCancelLeft)
      expect(texts).toContain(line)
    },
  )
