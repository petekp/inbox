import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { RowPress } from '../../core/domain/presses'
import { viewWithPresses } from '../src/core'
import type { TabView } from '../src/core'
import { updateState } from '../src/state'
import { builtTab } from './built-tab'
import { task as taskState } from './row-actions-fixtures'
import { setup } from './server-fixtures'

const task = {
  id: 'i2',
  kind: 'task' as const,
  label: null,
  from: 'record' as const,
  ask: 'Tag the release',
  options: [],
  rec: null,
  helps: [],
  turn: 1,
  at: 2,
}
const dialogQuestion = {
  id: 'i3',
  kind: 'question' as const,
  label: null,
  from: 'record' as const,
  ask: 'Which branch?',
  options: ['main', 'next'],
  rec: null,
  helps: [],
  turn: 1,
  at: 3,
  dialog: { callId: 'call-1', index: 0, question: 'Which branch?' },
}

const asDrawn = ({ source: _source, drawnVersions: { held: _held, ...versions }, ...v }: TabView) => ({
  ...v,
  versions,
})

for (const press of [
  { action: 'answer', id: 'i1', option: 'Yes' },
  { action: 'done', id: 'i2' },
  { action: 'answer', id: 'i3', option: 'next' },
] as RowPress[])
  test(`the tab's view with ${press.action} on ${press.id} applied at the press is the view the server answers it with later`, async () => {
    let at = 100
    const { dir, call, handle } = await setup(0, () => at)
    await updateState(dir, 's1', s => ({
      ...s,
      ledger: { ...s.ledger, nextId: 4, items: [...s.ledger.items, task, dialogQuestion] },
    }))
    await call('inbox_view', {}, { thread_id: 's1' })
    await handle.settled()
    const read = await call('inbox_view', {}, { thread_id: 's1' })
    const before = read.result.structuredContent as unknown as TabView
    assert.ok(before.source, 'the server sent no session with its view')
    assert.ok(before.needsYou.questions.every(row => row.type !== 'dialog'))
    const pressedAt = at
    at += 400
    const reply = await call('inbox_press', { press, thread: 's1', pressedAt }, { thread_id: 's1' })
    assert.equal(reply.result.structuredContent.error, null)
    const answered = reply.result.structuredContent.view as unknown as TabView
    const shown = viewWithPresses(before, [{ press, at: pressedAt }], at)

    assert.deepEqual(asDrawn(shown), asDrawn(answered))
    assert.deepEqual(shown.drawnVersions.held, {}, 'a press the server has not saved has a time')
  })

const dismissing = async (isRefused: boolean) => {
  const now = Date.now()
  const items = [...taskState().ledger.items, { ...task, id: 'i9' }].map(item => ({ ...item, at: now - 120_000 }))
  const tab = await builtTab(items, {}, { isPressHeld: true })
  const row = () => tab.rowWith('Check the build')
  const button = (label: string) =>
    [...(row()?.querySelectorAll('button') ?? [])].find(b => b.textContent?.trim() === label) as
      { click(): void } | undefined
  await tab.until(() => button('Dismiss') !== undefined)
  button('Dismiss')?.click()
  await tab.until(() => row()?.querySelector('.key.undo') != null)
  if (isRefused)
    await updateState(tab.dir, 'renderer', s => ({
      ...s,
      ledger: { ...s.ledger, items: s.ledger.items.map(i => ({ ...i, helps: [] })) },
    }))

  return { tab, row, button }
}

test('the built tab closes a row at its Dismiss press, before the server answers, and the answer draws the row the same', async () => {
  const { tab, row } = await dismissing(false)
  try {
    const dismissed = row()
    if (!dismissed) throw new Error('The dismissed task disappeared before the server answered')
    assert.match(dismissed.textContent, /Dismissed/)
    assert.doesNotMatch(dismissed.textContent, /Sending…/)
    const drawn = dismissed.outerHTML
    tab.releasePresses()
    await tab.until(() => tab.answeredPresses() === 1)
    assert.equal(row()?.outerHTML, drawn)
  } finally {
    await tab.close()
  }
})

test('the built tab gives a row its open form back when the server refuses the press it drew applied, and says why in red', async () => {
  const { tab } = await dismissing(true)
  const openRow = () => tab.document.querySelector('.row.selected')
  try {
    tab.releasePresses()
    await tab.until(() => openRow()?.querySelector('.tone-error') != null)
    assert.match(openRow()?.textContent ?? '', /Check the build/)
    assert.ok(openRow()?.querySelector('.key.undo') == null, 'the refused row still shows Undo')
    assert.match(openRow()?.querySelector('.tone-error')?.textContent ?? '', /This changed before your press/)
  } finally {
    await tab.close()
  }
})

const undoButton = (row: { querySelector(selector: string): unknown } | undefined) =>
  row?.querySelector('.key.undo') as { click(): void } | null

test('the built tab opens a row at its Undo press, sends the Undo after the press it undoes, and the row stays open', async () => {
  const { tab, row, button } = await dismissing(false)
  try {
    undoButton(row())?.click()
    await tab.until(() => button('Dismiss') !== undefined)
    assert.equal(tab.heldPresses(), 1)
    tab.releasePresses()
    await tab.until(() => tab.heldPresses() > 0)
    tab.releasePresses()
    await tab.until(() => tab.answeredPresses() === 2)
    assert.notEqual(button('Dismiss'), undefined)
    assert.ok(row()?.querySelector('.tone-error') == null, 'the row shows an error')
  } finally {
    await tab.close()
  }
})

test('the built tab takes a row back to its settled form when the server refuses its Undo, and says why in red', async () => {
  const { tab, row, button } = await dismissing(false)
  try {
    tab.releasePresses()
    await tab.until(() => tab.heldPresses() === 0 && row()?.querySelector('.key.undo') != null)
    undoButton(row())?.click()
    await tab.until(() => button('Dismiss') !== undefined && tab.heldPresses() > 0)
    await updateState(tab.dir, 'renderer', s => ({
      ...s,
      ledger: { ...s.ledger, closed: s.ledger.closed.map(c => ({ ...c, isSentToAgent: true })) },
    }))
    tab.releasePresses()
    await tab.until(() => row()?.querySelector('.tone-error') != null)
    assert.equal(button('Dismiss'), undefined)
    assert.match(row()?.textContent ?? '', /Dismissed/)
    assert.match(row()?.querySelector('.tone-error')?.textContent ?? '', /This changed before your press/)
  } finally {
    await tab.close()
  }
})
