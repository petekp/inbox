import { expect, test } from 'bun:test'

import { SETTLED_MS, NO_HOLDS } from '../../core/view/timing'
import { demoSession } from '../../core/view/demo'
import { OPENS_MARK } from '../../core/view/marks'
import { EMPTY_STATUS_TEXT } from '../../core/view/empty-tab'
import { sessionView } from '../../core/view/session-view'
import { cellWidth } from '../../core/domain/text'
import { render } from '../src/panel'
import type { Style } from '../src/panel'
import { emptyState } from '../src/state'
import { drawn, NOW, onPage, screenOf, strip, style, text } from './panel-harness'
import { OPEN_FOLDS, stoppedScreen } from './panel-steps-fixtures'

const open = { ...onPage, statusUnfolded: OPEN_FOLDS }
function lineAt(lines: string[], label: string, step = false) {
  const at = lines.findIndex(l =>
    step ? /^ \S /.test(l) && l.slice(3).startsWith(label.slice(0, 12)) : l.includes(label),
  )
  if (!label || at < 0) throw new Error(`Missing Status line: ${label}`)
  return at
}
const stepAt = (lines: string[], name: string) => lineAt(lines, name, true)

test('the Status page draws the goal, the summary, the steps with who has each, the done fold, the asks of no step, then other work', () => {
  const screen = screenOf()
  const { steps } = screen.view
  const lines = text(screen, onPage, 60).split('\n')
  const order = [
    'Goal ─',
    steps.summary ?? '',
    ...steps.steps.map(s => s.name),
    steps.done?.text ?? '',
    steps.needsYou?.text ?? '',
    'Also under way',
  ].map(s => lineAt(lines, s))

  expect(steps.steps.length).toBeGreaterThan(0)
  expect(steps.done?.rows.length).toBeGreaterThan(0)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  for (const step of steps.steps) {
    const line = lines[stepAt(lines, step.name)] ?? ''
    const [pr] = step.prs
    const [end, before] = pr ? [`${pr.number} ${OPENS_MARK}`, step.owner?.text] : [step.owner?.text ?? step.name]
    expect(line.trimEnd().endsWith(end)).toBe(true)
    expect(line).toContain(before ?? step.name)
  }
  for (const row of steps.done?.rows ?? []) expect(lines.join('\n')).not.toContain('name' in row ? row.name : '')
})

test('a step’s rows hang from its mark, ├─ for each and └─ for the last, with the line beside what wraps above them', () => {
  const s = demoSession(NOW, 'Claude')
  const { overview } = s.ledger
  if (!overview) throw new Error('the demo has no Status')
  const askSubjects = { ...overview.askSubjects, d12: ['m2'] }
  const held = { ...s, ledger: { ...s.ledger, overview: { ...overview, askSubjects } } }
  const screen = screenOf({ view: sessionView(held, NOW, SETTLED_MS, NO_HOLDS) })
  const lines = text(screen, onPage, 40).split('\n')
  const from = stepAt(lines, 'Pinch dismisses')
  const to = stepAt(lines, 'Beta build sent')
  const trunk = lines.slice(from + 1, to).map(l => l.slice(1, 3))

  expect(trunk).toContain('├─')
  const last = trunk.indexOf('└─')
  expect(trunk.indexOf('├─')).toBeGreaterThanOrEqual(0)
  expect(last).toBeGreaterThan(trunk.indexOf('├─'))
  expect(trunk.slice(0, last).every(g => g.startsWith('│') || g === '├─')).toBe(true)
})

test('a step that changed while the person was away draws its name tinted until the tint ends', () => {
  const screen = screenOf()
  const [first, ...rest] = screen.view.steps.steps
  if (!first) throw new Error('the demo has no step')
  const steps = { ...screen.view.steps, steps: [{ ...first, changedAwayAt: NOW - 1000 }, ...rest] }
  const tinted: Style = { ...style, tint: (_tone, _share, s) => `<tint>${s}</tint>` }
  const changed = { ...screen, view: { ...screen.view, steps } }
  const tintedLines = (now: number) => render(changed, onPage, 80, now, tinted).filter(l => l.includes('<tint>'))

  expect(tintedLines(NOW)).toHaveLength(1)
  expect(tintedLines(NOW)[0]).toContain(first.name)
  expect(render(screen, onPage, 80, NOW, tinted).join('')).not.toContain('<tint>')
})

test('a blank line comes above the first step, and under each step that draws more than its name, but not inside a step', () => {
  const screen = screenOf()
  const lines = text(screen, onPage, 60)
    .split('\n')
    .map(l => l.trimEnd())
  const { steps, done } = screen.view.steps
  const above = (name: string) => lines[stepAt(lines, name) - 1]

  for (const step of steps) expect(above(step.name)).toBe('')
  expect(lines[lineAt(lines, done?.text ?? '') - 1]).toBe('')
  for (const step of steps) expect(lines[stepAt(lines, step.name) + 1]).toMatch(/\S/)
})

test('a stopped session offers Tell the agent to continue under its summary', () => {
  const lines = text(stoppedScreen(), onPage, 60).split('\n')

  expect(lineAt(lines, 'Tell the agent to continue')).toBeGreaterThan(lineAt(lines, 'Goal ─'))
  expect(text(screenOf(), onPage)).not.toContain('Tell the agent to continue')
})

test('a Status page with nothing yet reads its empty text', () => {
  const screen = screenOf({ view: sessionView(emptyState('s1'), NOW, SETTLED_MS, NO_HOLDS) })

  expect(text(screen, onPage)).toContain(EMPTY_STATUS_TEXT.title)
  expect(text(screen, onPage)).toContain(EMPTY_STATUS_TEXT.hint)
})

test('no line on the Status page is wider than the panel', () => {
  for (const screen of [screenOf(), stoppedScreen()])
    for (const width of [16, 24, 36, 60, 120])
      for (const line of drawn(screen, open, width).slice(3, -2))
        expect(cellWidth(strip(line))).toBeLessThanOrEqual(width)
})
