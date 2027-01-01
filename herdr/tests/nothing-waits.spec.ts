import { beforeEach, expect, test } from 'bun:test'

import type { LastAction, Session } from '../../types'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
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
import { save } from './project-pages'

beforeEach(startedAfresh)

const textOn = (panel: Panel) => {
  panel.paint()
  later(1_000)
  return allOf(panel.paint()).flatMap(n => n.text ?? [])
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

for (const [page, open] of [
  ['All', toAll],
  ['a coordinator’s Asks', (panel: Panel) => toTab(panel, 'needsYou')],
] as const)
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
