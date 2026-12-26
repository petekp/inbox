import assert from 'node:assert/strict'
import { after } from 'node:test'
import { Window } from 'happy-dom'
import { EMPTY } from '../../core/domain/ledger'
import type { Ledger } from '../../types'
import { inboxView } from '../../core/view/view'
import { NO_SESSION_PRS } from '../../core/domain/help-steps'

export const window = new Window()
Object.assign(globalThis, { window, document: window.document, Event: window.Event })
after(() => window.happyDOM.close())

export function task() {
  const ledger: Ledger = {
    ...EMPTY,
    nextId: 2,
    items: [
      {
        id: 'i1',
        kind: 'task' as const,
        label: null,
        from: 'record',
        ask: 'Check the build',
        options: [],
        rec: null,
        helps: [{ kind: 'run' as const, command: 'npm test', name: 'tests' }],
        turn: 1,
        at: 1,
      },
    ],
  }
  const view = inboxView({
    ledger,
    lastActions: {},
    sent: [],
    notes: {},
    turns: { turnsStarted: 1, turnsApplied: 1 },
    sessionPrs: NO_SESSION_PRS,
    settleWindowMs: 5120,
    status: { error: null },
    now: 10,
    replies: {},
    discarded: {},
    shownSince: null,
    lastTypedMessageAt: null,
    listInput: null,
  })
  return { ledger, row: view.needsYou.tasks[0]! }
}

export function buttons(root: HTMLElement) {
  return [...root.querySelectorAll('button')]
}

export function named(root: HTMLElement, label: string) {
  const button = buttons(root).find(b => b.textContent === label)
  assert.ok(button !== undefined, `${label} is available`)
  return button
}
