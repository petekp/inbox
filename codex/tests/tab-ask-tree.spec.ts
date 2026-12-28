import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { render } from 'preact'
import { withDialogRow } from '../../core/view/dialog-row'
import { viewOf } from '../src/core'
import { emptyState } from '../src/state'

test('the tab draws the agent’s open dialog first, with where to answer it, and gives it no button and no reply', async () => {
  const now = 1_000_000
  const view = viewOf(emptyState('s1'), now)
  const shown = withDialogRow(view, { kind: 'question', text: 'Tea or coffee?' }, 'Antigravity')
  const window = new Window()
  Object.assign(globalThis, { window, document: window.document })
  const { listsOf } = await import('../src/tab-rows')
  const meta = { thread: 's1', devPage: '', isFetchingPrs: false, isGhMissing: false }
  const [first] = listsOf({ ...view, ...shown, ...meta }, new Set()).questions
  assert.ok(first && 'row' in first)
  assert.equal(first.row.title, 'Tea or coffee?')
  assert.deepEqual([first.row.options, first.row.keys, first.row.more, first.row.typing], [[], [], [], undefined])
  const root = window.document.createElement('div')
  render(first.row.body!(true), root as never)
  assert.equal(root.textContent, "Answer the question in Antigravity's dialog.")
})
