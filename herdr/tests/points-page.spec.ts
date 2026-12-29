import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { actionId } from '../../core/domain/press-labels'
import type { RowPress } from '../../core/domain/presses'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import { TYPED_SAVE_MS } from '../../core/view/typed-words'
import type { Session } from '../../types'
import { pointFieldId } from '../src/points-place'
import { SessionStore } from '../src/session-store'
import {
  HERE,
  type Panel,
  buttonOf,
  fileOf,
  found,
  later,
  now,
  openByName,
  openedOn,
  pageRow,
  pathOf,
  reread,
  scopedRow,
  startedAfresh,
  toAll,
} from './agents'
import { NOW, withQuestion } from './fixtures'
import { allOf, copyPlace, openPanel, sessionFiles, typeIn, writtenFiles } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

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
const has = (panel: Panel, id: string) => allOf(panel.paint()).some(n => n.id === id)
const answers = (panel: Panel) => panel.panel.page.ui.drafts[ROW]?.points
const openField = (panel: Panel) => panel.panel.page.ui.pointsPage?.field?.name ?? null

function pressId(panel: Panel, id: string) {
  later(PRESS_GUARD_MS + 1)
  panel.click(found(panel.paint(), id))
}
const pressOn = (panel: Panel, name: string, label: string) =>
  pressId(panel, `button ${pointFieldId(ROW, name)} ${label}`)
const pressSend = (panel: Panel) => pressId(panel, `button ${ROW} send points`)

function type(panel: Panel, text: string) {
  panel.paint()
  if (panel.panel.input === null) throw new Error('no comment field is open')
  typeIn(panel.panel.input.state, text)
}

async function openedPage(open = openPanel) {
  const panel = await openedOn(HERE, open)
  panel.click(buttonOf(panel, pageRow(ROW), 'Answer each point'))
  return panel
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
  return writtenFiles.flatMap(f => {
    const read = pressFile(f.text)
    const press = read.ok && isPressFile(read.file) ? read.file.press : null
    return press?.action === 'answer-points' ? [press.answers] : []
  })
}

test('the row opens a page of every point over the list, and Backspace goes back to the row', async () => {
  const panel = await openedPage()
  expect(texts(panel)).toEqual(
    expect.arrayContaining([
      'Are these four gesture rules right?',
      FIRST,
      SECOND,
      THIRD,
      CHANGED,
      'Send',
      'OK the rest',
    ]),
  )
  expect(has(panel, pageRow(ROW))).toBe(false)
  panel.press('backspace')
  expect(has(panel, pageRow(ROW))).toBe(true)
})

test('a point the agent changed after an OK says so with its old words, and its OK no longer counts', async () => {
  const panel = await openedPage()
  expect(texts(panel)).toContain('Changed after your OK. Before: Hold the pinch for 3 seconds to snooze a glance.')
  pressOn(panel, CHANGED, 'OK')
  expect(texts(panel)).toEqual(expect.arrayContaining(['✓ OK', 'Send 1 of 4']))
})

test('Tab goes to the next comment, Shift-Tab back, and each comment left shows as text', async () => {
  const panel = await openedPage()
  pressOn(panel, FIRST, 'OK')
  panel.press('tab')
  expect(openField(panel)).toBe(SECOND)
  type(panel, 'Only on roads')
  panel.press('tab')
  expect(openField(panel)).toBe(THIRD)
  expect(texts(panel)).toContain('Only on roads')
  panel.press('shift-tab')
  expect(openField(panel)).toBe(SECOND)
  expect(panel.panel.input?.state.value()).toBe('Only on roads')
})

test('Escape closes the comment field and keeps its words, and a press on them opens it again', async () => {
  const panel = await openedPage()
  pressOn(panel, SECOND, 'Comment')
  type(panel, 'Only on roads')
  panel.press('escape')
  expect(openField(panel)).toBeNull()
  expect(texts(panel)).toContain('Only on roads')
  pressId(panel, `press ${pointFieldId(ROW, SECOND)}`)
  expect(openField(panel)).toBe(SECOND)
})

test('Send sends each answer by its point and goes back to the row, whose Cancel opens the page with them', async () => {
  const panel = await openedPage()
  pressOn(panel, FIRST, 'OK')
  pressOn(panel, SECOND, 'Comment')
  type(panel, 'Only on roads')
  pressSend(panel)
  await panel.settle()
  expect(has(panel, pageRow(ROW))).toBe(true)
  expect(sentAnswers()).toMatchObject([{ [FIRST]: { comment: null }, [SECOND]: { comment: 'Only on roads' } }])
  expect(texts(panel).join(' ')).toContain('Sending: 2 of 4 answered')
  pressId(panel, allOf(found(panel.paint(), pageRow(ROW))).find(n => n.label === 'Cancel')?.id ?? 'Cancel')
  expect(texts(panel)).toEqual(expect.arrayContaining(['Only on roads', 'Send 2 of 4']))
  expect(answers(panel)).toMatchObject({ [FIRST]: { comment: null }, [SECOND]: { comment: 'Only on roads' } })
})

test('a question on All opens its points on the page of its own session', async () => {
  const panel = await openedOn(HERE)
  toAll(panel)
  panel.click(buttonOf(panel, scopedRow(HERE, ROW), 'Answer each point'))
  panel.drawAsked()
  expect(panel.panel.pages.top.is).toBe('session')
  pressOn(panel, FIRST, 'OK')
  expect(answers(panel)).toMatchObject({ [FIRST]: { comment: null } })
  panel.press('backspace')
  expect(has(panel, pageRow(ROW))).toBe(true)
})

test('answers not sent are on the page after Herdr restarts, though All was open when it quit', async () => {
  const { startedApp } = savedWords()
  const first = await openedPage(startedApp)
  pressOn(first, FIRST, 'OK')
  pressOn(first, SECOND, 'Comment')
  type(first, 'Only on roads')
  toAll(first)
  await savedDrafts(first)

  const panel = await openedPage(startedApp)
  await savedDrafts(panel)
  expect(texts(panel)).toEqual(expect.arrayContaining(['✓ OK', 'Only on roads', 'Send 2 of 4']))
  expect(sentAnswers()).toEqual([])
})

test('answers not sent outlast a reply to the same question sent from All', async () => {
  const { files, startedApp } = savedWords()
  const panel = await openedPage(startedApp)
  pressOn(panel, FIRST, 'OK')
  pressOn(panel, SECOND, 'Comment')
  type(panel, 'Only on roads')
  panel.press('escape')
  panel.press('backspace')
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
  const press = pressFile(writtenFiles.at(-1)?.text ?? '')
  if (!press.ok || !isPressFile(press.file)) throw new Error('no reply was sent')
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
  expect(texts(panel)).toEqual(expect.arrayContaining(['✓ OK', 'Only on roads']))
  pressOn(panel, THIRD, 'OK')
  shared(panel)
  expect(answers(panel)).toMatchObject({
    [FIRST]: { comment: null },
    [SECOND]: { comment: 'Only on roads' },
    [THIRD]: { comment: null },
  })
  await savedDrafts(panel)
  const saved = [...files.values()].join()
  for (const words of ['Wait for me', 'Only on roads', THIRD]) expect(saved).toContain(words)
  pressSend(panel)
  await panel.settle()
  await savedDrafts(panel)
  const afterSend = [...files.values()].join()
  expect(afterSend).toContain('Only on roads')
  expect(afterSend).not.toContain('Wait for me')
})

test('a comment field stays open when the agent changes only the capitals of its point', async () => {
  const panel = await openedPage()
  pressOn(panel, SECOND, 'Comment')
  type(panel, 'Only on')
  const { session } = JSON.parse(fileOf(HERE, now())) as { session: Session }
  const items = session.ledger.items.map(item => ({
    ...item,
    points: item.points?.map(p => (p.name === SECOND ? { ...p, name: SECOND.toUpperCase() } : p)),
  }))
  await saveSession(panel, { ...session, ledger: { ...session.ledger, items } })
  type(panel, 'Only on roads')
  expect(texts(panel)).toContain('Send 1 of 4')
  expect(Object.values(answers(panel) ?? {})).toMatchObject([{ comment: 'Only on roads' }])
})

test('why a picture did not open stays on its point once the session saved it', async () => {
  const points = [
    { name: FIRST, text: 'It clears one.', preview: '/state/inbox/pictures/a-1.png' },
    { name: SECOND, text: 'No gesture works.' },
  ]
  const asked = withQuestion(ROW, { points })
  const panel = await openedOn(HERE)
  await saveSession(panel, asked)
  panel.click(buttonOf(panel, pageRow(ROW), 'Answer each point'))
  copyPlace.openError = 'no such file'
  const open: RowPress = { action: 'open-point', id: ROW, name: FIRST }
  pressId(panel, `button ${pointFieldId(ROW, FIRST)} open`)
  await panel.settle()
  const failed = 'Could not open'
  expect(texts(panel).join(' ')).toContain(failed)

  const part = { kind: 'open' as const, name: FIRST, isCommand: false, error: 'no such file' }
  const result = { state: 'failed' as const, parts: [part], at: NOW, action: actionId(open) }
  const last = { kind: 'local' as const, action: actionId(open), text: 'Open picture', at: NOW, result }
  later(60_000)
  await saveSession(panel, { ...asked, lastActions: { ...asked.lastActions, [ROW]: last } })
  expect(texts(panel).join(' ')).toContain(failed)
})
