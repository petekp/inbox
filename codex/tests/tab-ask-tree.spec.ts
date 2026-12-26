import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { render } from 'preact'
import { demoSession } from '../../core/view/demo'
import { withDialogRow } from '../../core/view/dialog-row'
import { sessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { viewOf } from '../src/core'
import { emptyState } from '../src/state'
import { askTree } from '../src/tab-ask-tree'
import { inboxToolText } from '../src/texts'

test('the Codex tab draws a question’s earlier answer on the line after its context, with the answer bold', () => {
  const now = 1_000_000
  const row = sessionView(demoSession(now, 'Codex'), now, SETTLED_MS).needsYou.questions.find(r => r.id === 'd11')
  assert.ok(row)
  const window = new Window()
  Object.assign(globalThis, { document: window.document })
  const root = window.document.createElement('div')
  render(askTree(row, [], null).body!(), root as never)
  const lines = [...root.querySelectorAll('.context-line')]
  assert.deepEqual(
    lines.map(l => l.textContent),
    [row.contextLine, 'You answered Flick 3 days ago, in glasses-app, to “Which gesture should clear a glance?”'],
  )
  assert.equal(lines[1]?.querySelector('strong')?.textContent, 'Flick')
})

test('the inbox tool’s answer to the model leaves the earlier answer out', () => {
  const now = 1_000_000
  const view = sessionView(demoSession(now, 'Codex'), now, SETTLED_MS)
  assert.ok(view.needsYou.questions.some(r => r.earlierLine))
  assert.doesNotMatch(inboxToolText(view), /Which gesture should clear a glance|You answered/)
})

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
  render(first.row.body!(), root as never)
  assert.equal(root.textContent, "Answer the question in Antigravity's dialog.")
})
