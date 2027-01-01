import { afterEach, expect, setSystemTime, test } from 'bun:test'

import { askedOf } from '../../core/domain/responses'
import type { RowPress } from '../../core/domain/presses'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import { NO_HOLDS } from '../../core/view/timing'
import type { Item, PressKind, Session } from '../../types'
import { RESUME_ALL_ID } from '../src/resume-all'
import { AGENT, NOW } from './fixtures'
import { stopped, world, WORKER } from './list-world'
import { opts } from './queue-fixtures'

afterEach(() => setSystemTime())

const PAGES = [
  { page: 'All', isGroup: false },
  { page: 'A coordinator’s page', isGroup: true },
]

for (const { page, isGroup } of PAGES)
  test(`${page} opens no ask the person discussed until the agent replies or changes it`, async () => {
    const [untouched, responded] = demoSession(NOW, AGENT).ledger.items.filter(i => i.kind === 'question')
    if (!untouched || !responded) throw new Error('expected two questions')
    const asked = askedOf(responded)
    const last = { kind: 'talk', action: 'discuss', text: 'Discuss', at: NOW, turnsStarted: 0, asked } as const
    let turnsApplied = 0
    const openedWith = async (...items: Item[]) => {
      const w = await world(isGroup)
      const base = emptySession()
      for (const id of ['lead', 'halted']) w.publish(id, base)
      const presence = { ...base.presence, turnsStarted: turnsApplied, turnsApplied }
      const ledger = { ...base.ledger, items }
      w.publish('worker', { ...base, ledger, presence, lastActions: { [responded.id]: last } })
      await w.read()
      expect(w.draw().drawn.rowIds.toSorted()).toEqual(items.map(i => `scoped:${WORKER}/${i.id}`).toSorted())
      return w.list.selectedKey
    }

    expect(await openedWith(untouched, responded)).toBe(`scoped:${WORKER}/${untouched.id}`)
    expect(await openedWith(responded)).toBe(null)
    expect(await openedWith({ ...responded, ask: 'Which one ships now?' })).toBe(`scoped:${WORKER}/${responded.id}`)
    turnsApplied = 1
    expect(await openedWith(responded)).toBe(`scoped:${WORKER}/${responded.id}`)
  })

for (const { page, isGroup } of PAGES)
  test(`${page} opens an ask again when its answer was not sent, and by itself once the agent changes it`, async () => {
    const question = demoSession(NOW, AGENT).ledger.items.find(i => i.kind === 'question')
    if (!question) throw new Error('expected a question')
    const w = await world(isGroup)
    const base = emptySession()
    const publishItems = async (items: Item[], changes: Partial<Session> = {}) => {
      w.publish('worker', { ...base, ledger: { ...base.ledger, items }, ...changes })
      await w.read()
      w.draw()
    }
    for (const id of ['lead', 'halted']) w.publish(id, base)
    await publishItems([question])
    const rowId = `scoped:${WORKER}/${question.id}`
    expect(w.list.selectedKey).toBe(rowId)
    await w.press(w.buttonOn(rowId, 'Dismiss'))
    w.draw()
    expect(w.list.selectedKey).toBe(null)
    const delivery = { state: 'failed', reason: 'No session' } as const
    const last = {
      kind: 'mark',
      action: 'dismiss',
      text: 'Dismiss',
      at: NOW,
      asked: askedOf(question),
      delivery,
    } as const
    const [out] = w.controller.provider.entryOf(WORKER)?.queue.outs ?? []
    if (!out) throw new Error('expected the press to be out')
    await publishItems([question], {
      lastActions: { [question.id]: last },
      lastHerdrPress: { id: out.pressId, outcome: 'applied' },
    })
    expect(w.list.selectedKey).toBe(rowId)

    w.disk.refusal = 'The disk is full.'
    await w.press(w.buttonOn(rowId, 'Explain'))
    w.list.yieldCursor()
    await publishItems([question])
    expect(w.list.selectedKey).toBe(null)
    await publishItems([{ ...question, ask: 'Which one ships now?' }])
    expect(w.list.selectedKey).toBe(rowId)
  })

async function pageOf(isGroup: boolean, items: Item[]) {
  const w = await world(isGroup)
  const base = emptySession()
  for (const id of ['lead', 'halted']) w.publish(id, base)
  const publish = async (now: Item[], changes: Partial<Session> = {}) => {
    w.publish('worker', { ...base, ledger: { ...base.ledger, items: now }, ...changes })
    await w.read()
    w.draw()
  }
  await publish(items)
  const refusedOnItsPage = async (press: RowPress, label: string, kind: PressKind) => {
    const entry = w.controller.provider.entryOf(WORKER)
    if (!entry) throw new Error('expected the worker')
    w.disk.refusal = 'The disk is full.'
    entry.keepAsked(press, kind, entry.view?.drawnVersions.rows[press.id])
    const sent = w.controller.provider.send(entry, press, { holds: NO_HOLDS, when: [] }, opts(label, kind, 1))
    if (sent.is === 'sent')
      await sent.finish(
        async (_, pending) => pending,
        () => undefined,
      )
    w.disk.refusal = null
    expect(entry.queue.lines[press.id]?.tone).toBe('error')
  }
  const opensAgain = () => {
    w.list.yieldCursor()
    w.list.rest()
    w.draw()
    return w.list.selectedKey
  }

  return { w, publish, refusedOnItsPage, opensAgain }
}

const demoQuestion = () => {
  const question = demoSession(NOW, AGENT).ledger.items.find(i => i.kind === 'question')
  if (!question) throw new Error('expected a question')
  return question
}

for (const { page, isGroup } of PAGES) {
  test(`${page} opens an unanswered question by itself after an open of it was refused`, async () => {
    const question = demoQuestion()
    const rewritten = { ...question, ask: 'Which one ships now?' }
    const rowId = `scoped:${WORKER}/${question.id}`
    const show = { action: 'show-explanation', id: question.id } as const
    const { publish, refusedOnItsPage, opensAgain } = await pageOf(isGroup, [question])
    await refusedOnItsPage(show, 'Show explanation', 'local')
    expect(opensAgain()).toBe(rowId)

    await refusedOnItsPage({ action: 'explain', id: question.id }, 'Explain', 'talk')
    expect(opensAgain()).toBe(null)
    await publish([rewritten])
    await refusedOnItsPage(show, 'Show explanation', 'local')
    expect(opensAgain()).toBe(rowId)
  })

  test(`${page} opens an unanswered task by itself after its session was not asked to open a file`, async () => {
    const task = demoSession(NOW, AGENT).ledger.items.find(i => i.kind === 'task')
    if (!task) throw new Error('expected a task')
    const { w, opensAgain } = await pageOf(isGroup, [{ ...task, helps: [{ kind: 'open', path: 'plan.md' }] }])
    const rowId = `scoped:${WORKER}/${task.id}`
    w.disk.refusal = 'The disk is full.'
    await w.press(w.buttonOn(rowId, 'Open plan.md'))
    expect(w.list.pressErrors.has(rowId)).toBe(true)
    expect(opensAgain()).toBe(rowId)
  })

  test(`${page} opens a new stop by itself after a Resume of the last one was refused`, async () => {
    const { stop } = stopped()
    if (!stop) throw new Error('expected a stop')
    const { w, publish, opensAgain } = await pageOf(isGroup, [])
    const rowId = `scoped:${WORKER}/session`
    await publish([], { stop })
    expect(opensAgain()).toBe(rowId)
    w.disk.refusal = 'The disk is full.'
    await w.press(w.buttonOn(rowId, 'Resume'))
    expect(opensAgain()).toBe(null)
    await publish([], { stop: { ...stop, at: NOW - 100 } })
    expect(opensAgain()).toBe(rowId)
  })
}

test('All opens a rewritten question by itself only once it draws the new words', async () => {
  const question = demoQuestion()
  const rewritten = { ...question, ask: 'Which one ships now?' }
  const rowId = `scoped:${WORKER}/${question.id}`
  const { w, publish, refusedOnItsPage, opensAgain } = await pageOf(false, [question])
  const titleDrawn = () => {
    const row = w.draw().blocks.find(b => b.id === rowId)
    if (row?.kind !== 'row') throw new Error('expected the row')
    return row.title
  }
  await refusedOnItsPage({ action: 'explain', id: question.id }, 'Explain', 'talk')
  w.list.yieldCursor()
  await publish([rewritten])
  expect(titleDrawn()).not.toContain(rewritten.ask)
  expect(w.list.selectedKey).toBe(null)
  expect(opensAgain()).toBe(rowId)
  expect(titleDrawn()).toContain(rewritten.ask)
})

test('All opens no stop by itself after Resume all was refused', async () => {
  const { w, publish, opensAgain } = await pageOf(false, [])
  w.publish('halted', stopped())
  await publish([], stopped())
  opensAgain()
  const heading = w.draw().blocks.find(b => b.kind === 'heading' && b.buttons.some(({ id }) => id === RESUME_ALL_ID))
  const button = heading?.kind === 'heading' ? heading.buttons.find(({ id }) => id === RESUME_ALL_ID) : undefined
  if (!button) throw new Error('expected Resume all')
  w.disk.refusal = 'The disk is full.'
  await w.press(button)
  expect(opensAgain()).toBe(null)
})
