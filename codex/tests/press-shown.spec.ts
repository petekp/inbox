import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { RowPress } from '../../core/domain/presses'
import { viewWithPresses } from '../src/core'
import type { TabView } from '../src/core'
import { readState, updateState } from '../src/state'
import { builtTab, reopenTab } from './built-tab'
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

const withoutSource = ({ source: _source, ...v }: TabView) => v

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

    assert.deepEqual(withoutSource(shown), withoutSource(answered))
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
    assert.notEqual(row()?.querySelector('.side')?.textContent?.trim(), 'Sending…')
    const drawn = row()?.outerHTML
    tab.releasePresses()
    await new Promise<void>(resolve => setTimeout(resolve, 300))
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

for (const fault of ['missing acknowledgements', 'a failed first save']) {
  test(`a cold tab restores the edit after ${fault} and leaves a cleared field empty`, async () => {
    const first = await builtTab(taskState().ledger.items, {})
    const open = async (tab: typeof first) => {
      const button = () => [...tab.document.querySelectorAll('button')].find(b => b.textContent === 'Reply')
      await tab.until(() => Boolean(button()))
      button()?.click()
      await tab.until(() => Boolean(tab.document.querySelector('textarea')))
      const field = tab.document.querySelector('textarea')
      if (!field) throw new Error('Reply did not open a field')
      return field
    }
    const type = async (tab: typeof first, text: string, expected: string) => {
      const field = await open(tab)
      assert.equal(field.value, expected)
      const host = tab.document.defaultView
      if (!host) throw new Error('Missing tab window')
      const changes = text ? ['w', text] : ['']
      const rejectFirst = text && fault === 'a failed first save'
      if (rejectFirst) tab.rejectNextDraft()
      else if (text) tab.holdDraftAnswers()
      for (const value of changes) {
        field.value = value
        field.dispatchEvent(new host.Event('input', { bubbles: true }))
      }
      await tab.until(() => tab.savedDrafts() === (rejectFirst ? 1 : changes.length))
    }
    const draft = '  wait for the checks\nbefore tagging  '
    try {
      await type(first, draft, '')
    } finally {
      await first.close()
    }
    const next = await reopenTab(first.dir)
    try {
      await type(next, '', draft)
    } finally {
      await next.close()
    }
    const last = await reopenTab(first.dir)
    try {
      assert.equal((await open(last)).value, '')
      const state = await readState(first.dir, 'renderer')
      assert.deepEqual(state.sent, [])
      assert.deepEqual(state.lastActions, {})
    } finally {
      await last.close()
    }
  })
}
