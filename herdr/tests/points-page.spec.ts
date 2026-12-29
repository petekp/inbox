import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { actionId } from '../../core/domain/press-labels'
import type { RowPress } from '../../core/domain/presses'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import { TYPED_SAVE_MS } from '../../core/view/typed-words'
import type { Session } from '../../types'
import { SessionStore } from '../src/session-store'
import {
  HERE,
  type Panel,
  buttonOf,
  fileOf,
  found,
  later,
  now,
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
const pressOn = (panel: Panel, name: string, label: string) => pressId(panel, `button point ${ROW} ${name} ${label}`)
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

async function savedDrafts(panel: Panel) {
  later(TYPED_SAVE_MS)
  panel.panel.scopes.typed?.sync(panel.cx as never)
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
      'All good but 4',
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
  pressId(panel, `press point ${ROW} ${SECOND}`)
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
  const startedApp = () => openPanel(undefined, new SessionStore(typedIo))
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
  pressId(panel, `button point ${ROW} ${FIRST} open`)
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
