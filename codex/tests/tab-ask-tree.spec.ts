import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { render } from 'preact'
import { withDialogRow } from '../../core/view/dialog-row'
import { viewOf } from '../src/core'
import { withItems } from './press-fixtures'

test('the tab draws the agent’s open dialog first, with where to answer it, and gives it no button and no reply', async () => {
  const now = 1_000_000
  const view = viewOf(withItems(), now)
  const shown = withDialogRow(view, { kind: 'question', text: 'Tea or coffee?' }, 'Antigravity')
  const window = new Window()
  Object.assign(globalThis, { window, document: window.document })
  const { listsOf } = await import('../src/tab-rows')
  const meta = { thread: 's1', devPage: '', isFetchingPrs: false, isGhMissing: false }
  const [first, second] = listsOf({ ...view, ...shown, ...meta }, new Set()).questions
  assert.ok(first && 'row' in first)
  assert.ok(second && 'row' in second)
  assert.equal(second.row.id, 'i1')
  assert.equal(first.row.title, 'Tea or coffee?')
  assert.deepEqual([first.row.options, first.row.keys, first.row.more, first.row.typing], [[], [], [], undefined])
  const root = window.document.createElement('div')
  if (!first.row.body) throw new Error('Missing the dialog instructions')
  render(first.row.body(true), root as never)
  assert.equal(root.textContent, "Answer in Antigravity's dialog.")
})
