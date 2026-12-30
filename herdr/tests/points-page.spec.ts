import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { actionId } from '../../core/domain/press-labels'
import type { RowPress } from '../../core/domain/presses'
import { pointsPage } from '../../core/view/points-page'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import { TYPED_SAVE_MS } from '../../core/view/typed-words'
import type { Session } from '../../types'
import { SessionStore } from '../src/session-store'
import {
  HERE,
  type Panel,
  buttonOf,
  WORKER,
  fileOf,
  found,
  goTo,
  later,
  now,
  openByName,
  openedOn,
  pageRow,
  pathOf,
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
  writtenPresses,
  toAll,
  toTab,
} from './agents'
import { NOW, withQuestion } from './fixtures'
import { allOf, copyPlace, openPanel, sessionFiles, setExtraTerminals, typeIn } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { overlays } from './overlay-stand-in'
import { openWindow } from './points-window'
import type { Window } from './points-window'
import { save } from './project-pages'

beforeEach(startedAfresh)

const ROW = 'd24'
const [FIRST, SECOND, THIRD, CHANGED] = [
  'One pinch, one glance',
  'Never while driving',
  'Undo with the other hand',
  'Hold to snooze',
]

const textsOf = (n: Painted): string[] => allOf(n).flatMap(k => (k.text ? [k.text] : []))
function texts(panel: Panel): string[] {
  for (let draws = 0; draws < 4; draws += 1) {
    panel.paint()
    later(300)
  }
  return textsOf(panel.paint())
}
const NEW_WORDS = 'Hold the pinch for 1 second to snooze a glance for an hour.'
const OLD_WORDS = 'Hold the pinch for 3 seconds to snooze a glance.'
const has = (panel: Panel, id: string) => allOf(panel.paint()).some(n => n.id === id)
const answers = (panel: Panel) => panel.panel.shownNext.page.ui.drafts[ROW]?.points
const shownPoint = (panel: Panel) => {
  const { page } = panel.panel.shownNext
  const shown = page.view && pointsPage(page.ui, page.view, 'herdr')

  return shown?.points[shown.at]?.name ?? null
}

function type(panel: Panel, text: string) {
  panel.paint()
  if (panel.panel.input === null) throw new Error('no reply field is open')
  typeIn(panel.panel.input.state, text)
}

async function openedPage(open = openPanel, at = HERE) {
  const panel = await openedOn(at, open)
  panel.click(buttonOf(panel, pageRow(ROW), 'Answer each point'))

  return { panel, page: openWindow(panel) }
}

function answerTwo(page: Window) {
  page.press('o')
  page.press('c')
  page.type('Only on roads')
  page.press('escape')
}

function savedWords() {
  const files = new Map<string, string>()
  const typedIo = {
    pathOf: (name: string) => name,
    read: async (path: string) => files.get(path) ?? null,
    write: async (path: string, text: string) => files.set(path, text),
    make: async () => true,
    removeEmpty: async () => null,
    changedAt: async () => null,
    names: async () => [...files.keys()],
  }

  return { files, startedApp: () => openPanel(undefined, new SessionStore(typedIo)) }
}

function shared(panel: Panel) {
  later(TYPED_SAVE_MS)
  panel.panel.scopes.typed?.sync(panel.cx as never)
}

async function savedDrafts(panel: Panel) {
  shared(panel)
  await panel.panel.scopes.typed?.close()
}

async function saveSession(panel: Panel, session: Session) {
  const file = JSON.parse(fileOf(HERE, now()))
  sessionFiles.set(pathOf(HERE), JSON.stringify({ ...file, session }))
  await reread(panel)
}

function sentAnswers() {
  return writtenPresses().flatMap(({ file: { press } }) => (press.action === 'answer-points' ? [press.answers] : []))
}

test('the row opens a window on the first point, and Escape closes it and leaves the answers unsent', async () => {
  const { panel, page } = await openedPage()
  expect(page.texts()).toEqual(expect.arrayContaining(['Are these four gesture rules right?', FIRST, 'Send']))
  expect(shownPoint(panel)).toBe(FIRST)
  page.press('o')
  page.press('escape')
  expect(overlays.size).toBe(0)
  expect(answers(panel)).toMatchObject({ [FIRST]: { comment: null } })
  expect(sentAnswers()).toEqual([])
})

test('the row has no Open previews, since the page shows each point’s picture', async () => {
  const panel = await openedOn(HERE, openPanel)
  await saveSession(panel, withQuestion(ROW, { previewPage: '/state/previews.html' }))
  buttonOf(panel, pageRow(ROW), 'Answer each point')
  const labels = allOf(found(panel.paint(), pageRow(ROW))).map(n => n.label)
  expect(labels).toContain('Answer each point')
  expect(labels).not.toContain('Open previews')
})

test('OK and a finished comment go to the next point without an answer, and the last answer stays', async () => {
  const { panel, page } = await openedPage()
  page.press('o')
  expect(shownPoint(panel)).toBe(SECOND)
  page.press('c')
  page.type('Only on roads')
  page.click('points done')
  expect(shownPoint(panel)).toBe(THIRD)
  page.press('right')
  expect(shownPoint(panel)).toBe(CHANGED)
  page.press('o')
  expect(shownPoint(panel)).toBe(THIRD)
  page.press('o')
  expect(shownPoint(panel)).toBe(THIRD)
  expect(page.texts()).toEqual(expect.arrayContaining(['✓ OK', 'Send']))
})

test('a point the agent changed after an OK flips between its old and new words, and needs a new OK', async () => {
  const { panel, page } = await openedPage()
  page.press('left')
  page.click(`thumb ${CHANGED}`)
  expect(page.texts()).toEqual(expect.arrayContaining(['Changed after your OK', NEW_WORDS]))
  expect(answers(panel)?.[CHANGED]).toBeUndefined()
  page.press('b')
  expect(page.texts()).toContain(OLD_WORDS)
  page.click('points After')
  expect(page.texts()).toContain(NEW_WORDS)
  page.press('o')
  expect(answers(panel)).toMatchObject({ [CHANGED]: { comment: null } })
})

test('Escape closes only the comment field, keeps its words and gives the keys back to the window', async () => {
  const { panel, page } = await openedPage()
  page.press('c')
  page.type('Only on roads')
  page.press('escape')
  expect(page.field()).toBeNull()
  expect(shownPoint(panel)).toBe(FIRST)
  expect(page.texts()).toContain('Only on roads')
  page.press('c')
  expect(page.field()?.value()).toBe('Only on roads')
})

test('the picture, the strip and the buttons hold their places while the person types a comment', async () => {
  const { page } = await openedPage()
  const placeOf = (id: string) => found(page.settled(), id).style
  const before = [placeOf('points art'), placeOf('points caption')]
  page.press('c')
  page.type('Only on roads')
  expect(page.field()?.value()).toBe('Only on roads')
  expect([placeOf('points art'), placeOf('points caption')]).toEqual(before)
})

test('the window closes with a page that Herdr closed itself, and opens again from the row', async () => {
  const { panel, page } = await openedPage()
  await page.close()
  overlays.clear()
  panel.drawAsked()
  panel.drawAsked()
  expect(shownPoint(panel)).toBeNull()
  panel.click(buttonOf(panel, pageRow(ROW), 'Answer each point'))
  expect(overlays.size).toBe(1)
})

test('Send sends each answer by its point and closes the window, and Cancel on the row opens it with them', async () => {
  const { panel, page } = await openedPage()
  answerTwo(page)
  page.click('points send')
  await panel.settle()
  expect(overlays.size).toBe(0)
  expect(sentAnswers()).toMatchObject([{ [FIRST]: { comment: null }, [SECOND]: { comment: 'Only on roads' } }])
  expect(texts(panel).join(' ')).toContain('Sending: 2 of 4 answered')
  later(PRESS_GUARD_MS + 1)
  panel.click(
    found(panel.paint(), allOf(found(panel.paint(), pageRow(ROW))).find(n => n.label === 'Cancel')?.id ?? 'Cancel'),
  )
  panel.paint()
  await panel.settle()
  panel.paint()
  expect(openWindow(panel).texts()).toContain('Send 2 of 4')
  expect(answers(panel)).toMatchObject({ [FIRST]: { comment: null }, [SECOND]: { comment: 'Only on roads' } })
})

test('a question on All opens its points over the page of its own session', async () => {
  const panel = await openedOn(HERE)
  toAll(panel)
  panel.click(buttonOf(panel, scopedRow(HERE, ROW), 'Answer each point'))
  panel.drawAsked()
  expect(panel.panel.pages.top.is).toBe('session')
  const page = openWindow(panel)
  page.press('o')
  expect(answers(panel)).toMatchObject({ [FIRST]: { comment: null } })
  page.press('escape')
  expect(has(panel, pageRow(ROW))).toBe(true)
})

test('a question on All counts the answers not sent, as the page of its own session does', async () => {
  const { startedApp } = savedWords()
  const { panel, page } = await openedPage(startedApp)
  answerTwo(page)
  page.press('escape')
  toAll(panel)
  await panel.settle()
  const counted = 'Answer each point: 2 of 4 answered'
  panel.click(buttonOf(panel, scopedRow(HERE, ROW), counted))
  panel.drawAsked()
  openWindow(panel).press('escape')
  buttonOf(panel, pageRow(ROW), counted)
})

test('answers not sent are in the window after Herdr restarts, though All was open when it quit', async () => {
  const { startedApp } = savedWords()
  const first = await openedPage(startedApp)
  answerTwo(first.page)
  first.page.press('escape')
  toAll(first.panel)
  await savedDrafts(first.panel)

  const { panel, page } = await openedPage(startedApp)
  await savedDrafts(panel)
  await page.caughtUp()
  expect(page.texts()).toContain('Send 2 of 4')
  expect(answers(panel)).toMatchObject({ [FIRST]: { comment: null }, [SECOND]: { comment: 'Only on roads' } })
  expect(sentAnswers()).toEqual([])
})

test('a question opened from All after Herdr restarts starts on the first point without an answer', async () => {
  const { startedApp } = savedWords()
  const first = await openedPage(startedApp)
  answerTwo(first.page)
  await savedDrafts(first.panel)

  const panel = await openedOn(HERE, startedApp)
  toAll(panel)
  panel.click(buttonOf(panel, scopedRow(HERE, ROW), 'Answer each point: 2 of 4 answered'))
  panel.drawAsked()
  expect(shownPoint(panel)).toBe(THIRD)
  expect(openWindow(panel).texts()).toContain('Send 2 of 4')
})

test('a question that joins the projects of an empty tab after Herdr restarts counts the answers not sent at once', async () => {
  const { startedApp } = savedWords()
  const first = await openedPage(startedApp, WORKER)
  answerTwo(first.page)
  await savedDrafts(first.panel)

  const panel = await startedApp()
  save(HERE)
  save(WORKER, { asks: [ROW] })
  await goTo(panel, HERE)
  toTab(panel, 'needsYou')
  setExtraTerminals([terminalOf(WORKER)])
  await reread(panel)
  panel.paint()
  await panel.settle()
  buttonOf(panel, scopedRow(WORKER, ROW), 'Answer each point: 2 of 4 answered')
})

test('answers not sent outlast a reply to the same question sent from All', async () => {
  const { files, startedApp } = savedWords()
  const { panel, page } = await openedPage(startedApp)
  answerTwo(page)
  page.press('escape')
  shared(panel)
  toAll(panel)
  await panel.settle()
  shared(panel)
  panel.click(buttonOf(panel, scopedRow(HERE, ROW), 'Reply'))
  type(panel, 'Wait for me')
  shared(panel)
  later(PRESS_GUARD_MS + 1)
  panel.click(buttonOf(panel, scopedRow(HERE, ROW), 'Send'))
  await panel.settle()
  shared(panel)
  const press = writtenPresses().at(-1)
  if (!press) throw new Error('no reply was sent')
  expect(press.file.press).toMatchObject({ action: 'type', id: ROW, text: 'Wait for me' })
  const { session, ...file } = JSON.parse(fileOf(HERE, now()))
  const reply = { kind: 'talk', action: 'type', text: 'Reply', reply: 'Wait for me', at: now() }
  const queued = { ...reply, delivery: { state: 'queued', message: 'Wait for me' } }
  const lastActions = { ...session.lastActions, [ROW]: queued }
  const lastPress = { id: press.file.id, outcome: 'applied' }
  sessionFiles.set(pathOf(HERE), JSON.stringify({ ...file, lastPress, session: { ...session, lastActions } }))
  await reread(panel)
  later(5_000)
  await reread(panel)
  shared(panel)

  openByName(panel, HERE)
  shared(panel)
  panel.click(buttonOf(panel, pageRow(ROW), 'Answer each point: 2 of 4 answered'))
  const again = openWindow(panel)
  again.click(`thumb ${THIRD}`)
  again.press('o')
  shared(panel)
  expect(answers(panel)).toMatchObject({
    [FIRST]: { comment: null },
    [SECOND]: { comment: 'Only on roads' },
    [THIRD]: { comment: null },
  })
  await savedDrafts(panel)
  const saved = [...files.values()].join()
  for (const words of ['Wait for me', 'Only on roads', THIRD]) expect(saved).toContain(words)
  again.click('points send')
  await panel.settle()
  await savedDrafts(panel)
  const afterSend = [...files.values()].join()
  expect(afterSend).toContain('Only on roads')
  expect(afterSend).not.toContain('Wait for me')
})

test('a comment field stays open when the agent changes only the capitals of its point', async () => {
  const { panel, page } = await openedPage()
  page.press('o')
  page.press('c')
  page.type('Only on')
  const { session } = JSON.parse(fileOf(HERE, now())) as { session: Session }
  const items = session.ledger.items.map(item => ({
    ...item,
    points: item.points?.map(p => (p.name === SECOND ? { ...p, name: SECOND.toUpperCase() } : p)),
  }))
  await saveSession(panel, { ...session, ledger: { ...session.ledger, items } })
  page.type('Only on roads')
  expect(page.texts()).toContain('Send 2 of 4')
  expect(Object.values(answers(panel) ?? {})).toMatchObject([{ comment: null }, { comment: 'Only on roads' }])
})

test('why a page did not open stays on its point once the session saved it', async () => {
  const points = [
    { name: FIRST, text: 'It clears one.', preview: '/state/inbox/pictures/a-1.png', opens: '/state/page.html' },
    { name: SECOND, text: 'No gesture works.' },
  ]
  const asked = withQuestion(ROW, { points })
  const panel = await openedOn(HERE)
  await saveSession(panel, asked)
  panel.click(buttonOf(panel, pageRow(ROW), 'Answer each point'))
  const page = openWindow(panel)
  copyPlace.openError = 'no such file'
  const open: RowPress = { action: 'open-point', id: ROW, name: FIRST }
  page.click('points open')
  await page.caughtUp()
  const failed = 'Could not open'
  expect(page.texts().join(' ')).toContain(failed)

  const part = { kind: 'open' as const, name: FIRST, isCommand: false, error: 'no such file' }
  const result = { state: 'failed' as const, parts: [part], at: NOW, action: actionId(open) }
  const last = { kind: 'local' as const, action: actionId(open), text: 'Open picture', at: NOW, result }
  later(60_000)
  await saveSession(panel, { ...asked, lastActions: { ...asked.lastActions, [ROW]: last } })
  expect(page.texts().join(' ')).toContain(failed)
})
