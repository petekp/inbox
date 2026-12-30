import { expect, test } from 'bun:test'

import { finishedResult } from '../../core/runtime/press-effects'
import { localLast, pendingResult } from '../../core/view/pressed'
import { sessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { demoState } from '../src/demo'
import { render } from '../src/panel'
import { NOW, onRow, screenOf, style, text, waiting } from './panel-harness'

function unsentThenOpened(error: string | null) {
  const state = demoState(NOW)
  const effect = { kind: 'open' as const, target: 'plan.md', name: 'plan.md' }
  const result = finishedResult(pendingResult([effect], NOW), [error], NOW)
  const unsent = {
    kind: 'talk' as const,
    action: 'explain',
    text: 'Explain',
    at: NOW,
    delivery: { state: 'failed' as const, reason: 'omp is busy' },
  }
  state.ledger = {
    ...state.ledger,
    items: state.ledger.items.map(i => (i.id === 'd11' ? { ...i, id: 'i11' } : i)),
  }
  state.lastActions.i11 = localLast(unsent, { action: 'step-0', text: 'Open plan.md' }, result)

  return { ...screenOf(), view: sessionView(state, NOW, SETTLED_MS) }
}

test('an open that worked beside a failed send is drawn in the done color', () => {
  const screen = unsentThenOpened(null)
  const marked = { ...style, tint: (tone: string, _share: number, s: string) => `<${tone}>${s}` }
  const lines = render(screen, onRow(waiting(screen, 'i11')), 200, NOW, marked)
  expect(lines.find(l => l.includes('Opened plan.md'))).toContain('<done>')
})

test('a failed send keeps its words after the title while a failed open shows under the buttons', () => {
  const screen = unsentThenOpened('no such file')
  const lines = text(screen, onRow(waiting(screen, 'i11'))).split('\n')
  const at = (words: string) => lines.findIndex(l => l.includes(words))
  expect(at('Not sent: omp is busy')).toBeGreaterThan(-1)
  expect(at('Try again')).toBeGreaterThan(at('Not sent: omp is busy'))
  expect(at('Could not open plan.md: no such file')).toBeGreaterThan(at('Try again'))
})
