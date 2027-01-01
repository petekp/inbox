import { beforeEach, expect, test } from 'bun:test'

import type { LastAction, Session } from '../../types'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  found,
  keyOf,
  type Agent,
  type Panel,
  openedOn,
  pathOf,
  later,
  reread,
  startedAfresh,
  toAll,
  toTab,
} from './agents'
import { allOf, sessionFiles } from './gpui-stand-in'
import { labelled, save } from './project-pages'

beforeEach(startedAfresh)

const textOn = (panel: Panel) => {
  panel.paint()
  later(1_000)
  const words = allOf(panel.paint()).flatMap(n => n.text ?? [])
  const titles = panel.panel.blocks.flatMap(b => (b.kind === 'empty' ? [b.empty.title + b.titleEnd] : []))
  return [...words, ...titles]
}
const NOTHING = ['Nothing waiting.', 'All caught up']

const fixOnFinding: LastAction = {
  ...{ kind: 'handoff', action: 'type', text: 'Reply', reply: 'Use the smaller anchor', at: 1 },
  delivery: {
    ...{ state: 'held', message: 'Use the smaller anchor', until: 1, by: null },
    waitsForMessage: true,
  },
}

async function change(panel: Panel, a: Agent, how: (session: Session) => Partial<Session>) {
  later(60_000)
  save(a)
  const text = sessionFiles.get(pathOf(a))
  if (text === undefined) throw new Error('The session has no file')
  const file: { session: Session } = JSON.parse(text)
  sessionFiles.set(pathOf(a), JSON.stringify({ ...file, session: { ...file.session, ...how(file.session) } }))
  await reread(panel)
}

async function onQuietSessions() {
  const panel = await openedOn(LEAD)
  for (const a of [HERE, LEAD, SAME_ID, WORKER]) save(a)
  await reread(panel)
  panel.paint()
  later(60_000)
  panel.paint()
  return panel
}

const PAGES = [
  ['All', toAll],
  ['a coordinator’s Asks', (panel: Panel) => toTab(panel, 'needsYou')],
] as const

for (const [page, open] of PAGES)
  test(`${page} names the reply that waits for the person’s next message, and no longer once it went`, async () => {
    const panel = await onQuietSessions()
    open(panel)
    expect(textOn(panel).some(text => NOTHING.includes(text))).toBe(true)

    await change(panel, WORKER, () => ({ lastActions: { f1: fixOnFinding } }))
    const waiting = textOn(panel)
    expect(waiting.filter(text => text.startsWith('Not sent until you write in '))).toHaveLength(1)
    expect(waiting.join(' ')).toContain(': Use the smaller anchor')
    expect(waiting.filter(text => NOTHING.includes(text))).toEqual([])

    const readable = sessionFiles.get(pathOf(SAME_ID))
    sessionFiles.set(pathOf(SAME_ID), '[]')
    await reread(panel)
    const besideNotice = textOn(panel)
    expect(besideNotice.join(' ')).toMatch(/is damaged\.|New notice/)
    expect(besideNotice.filter(text => text.startsWith('Not sent until you write in '))).toHaveLength(1)
    if (readable === undefined) throw new Error('The session had no file')
    sessionFiles.set(pathOf(SAME_ID), readable)

    await change(panel, WORKER, () => ({ lastActions: {} }))
    expect(textOn(panel).some(text => NOTHING.includes(text))).toBe(true)

    await change(panel, WORKER, ({ presence }) => ({
      presence: { ...presence, ledgerState: 'failed', failedAttempts: 1 },
    }))
    expect(textOn(panel)).toContain('May be out of date')
    expect(textOn(panel).filter(text => NOTHING.includes(text))).toEqual([])
  })

test('a coordinator’s Asks names its own reply that waits while a session it runs cannot be read', async () => {
  const panel = await onQuietSessions()
  toTab(panel, 'needsYou')
  await change(panel, LEAD, () => ({ lastActions: { f1: fixOnFinding } }))
  expect(textOn(panel)).toContain('Not sent until you write: Use the smaller anchor')

  sessionFiles.set(pathOf(SAME_ID), '[]')
  await reread(panel)
  const beside = textOn(panel)
  expect(beside.join(' ')).toContain('is damaged.')
  expect(beside).toContain('Not sent until you write: Use the smaller anchor')
})

const unsentOn = (panel: Panel) =>
  panel.panel.blocks.flatMap(b => (b.kind === 'work' && b.text.startsWith('Not sent until') ? [b] : []))

for (const [page, open] of PAGES)
  test(`${page} opens each session that holds a reply, by click and by key`, async () => {
    const panel = await onQuietSessions()
    open(panel)
    await change(panel, WORKER, () => ({ lastActions: { f1: fixOnFinding } }))
    await change(panel, SAME_ID, () => ({ lastActions: { f1: fixOnFinding } }))
    textOn(panel)
    expect(unsentOn(panel).map(b => b.opens)).toEqual([SAME_ID, WORKER].map(keyOf))

    for (const a of [SAME_ID, WORKER]) {
      const line = unsentOn(panel).find(b => b.opens === keyOf(a))
      if (line === undefined) throw new Error('The line is not drawn')
      panel.click(labelled(panel, line.text))
      textOn(panel)
      expect(panel.panel.page.key).toBe(keyOf(a))
      panel.press('backspace')
      textOn(panel)
      open(panel)
      textOn(panel)
    }

    const isOnLine = () => unsentOn(panel).some(b => b.opens === keyOf(WORKER) && b.isSelected)
    for (let presses = 0; !isOnLine() && presses < 20; presses += 1) {
      panel.press('j')
      panel.paint()
    }
    expect(isOnLine()).toBe(true)
    panel.press('enter')
    textOn(panel)
    expect(panel.panel.page.key).toBe(keyOf(WORKER))
  })

const litLinks = (panel: Panel) =>
  allOf(panel.paint()).flatMap(n =>
    n.style.isFilled && n.id?.startsWith('press ') ? [n.id.slice('press '.length)] : [],
  )

test('a coordinator’s Asks names its own reply before one in a session it runs', async () => {
  const panel = await onQuietSessions()
  toTab(panel, 'needsYou')
  await change(panel, WORKER, () => ({ lastActions: { f1: fixOnFinding } }))
  await change(panel, LEAD, () => ({ lastActions: { f1: fixOnFinding } }))
  expect(textOn(panel)).toContain('Not sent until you write: Use the smaller anchor')
  expect(unsentOn(panel)).toEqual([])
})

test('coming back to All lights one line of a session that also holds a reply', async () => {
  const panel = await onQuietSessions()
  await change(panel, LEAD, () => ({ lastActions: { f1: fixOnFinding } }))
  toAll(panel)
  textOn(panel)
  expect(unsentOn(panel).map(b => b.opens)).toEqual([keyOf(LEAD)])
  const own = panel.panel.blocks.find(b => b.kind === 'work' && b.isProject && b.opens === keyOf(LEAD))
  if (own === undefined) throw new Error('The session has no line of its own')
  expect(litLinks(panel)).toEqual([own.id])
})

for (const isCursorElsewhere of [false, true])
  test(`coming back to a coordinator’s Asks lights ${isCursorElsewhere ? 'the cursor’s line alone' : 'the line that was opened'}`, async () => {
    const panel = await onQuietSessions()
    toTab(panel, 'needsYou')
    for (const a of [WORKER, SAME_ID]) await change(panel, a, () => ({ lastActions: { f1: fixOnFinding } }))
    textOn(panel)
    if (isCursorElsewhere) panel.press('j')
    panel.paint()
    const opened = unsentOn(panel).find(b => b.opens === keyOf(WORKER))
    if (opened === undefined) throw new Error('The line is not drawn')
    panel.click(labelled(panel, opened.text))
    textOn(panel)
    panel.click(found(panel.paint(), 'back'))
    textOn(panel)
    const cursor = unsentOn(panel).flatMap(b => (b.isSelected ? [b.opens] : []))
    expect(cursor).toEqual(isCursorElsewhere ? [keyOf(SAME_ID)] : [])
    expect(litLinks(panel)).toEqual(isCursorElsewhere ? [] : [opened.id])
  })

test('the cursor leaves the line of a reply that went', async () => {
  const panel = await onQuietSessions()
  toTab(panel, 'needsYou')
  await change(panel, WORKER, () => ({ lastActions: { f1: fixOnFinding } }))
  textOn(panel)
  panel.press('j')
  panel.paint()
  expect(unsentOn(panel).map(b => b.isSelected)).toEqual([true])

  await change(panel, WORKER, () => ({ lastActions: {} }))
  expect(textOn(panel).some(text => NOTHING.includes(text))).toBe(true)
  expect(unsentOn(panel)).toEqual([])
  panel.press('enter')
  textOn(panel)
  expect(panel.panel.page.key).toBe(keyOf(LEAD))
})
