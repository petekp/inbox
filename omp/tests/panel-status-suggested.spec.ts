import { expect, test } from 'bun:test'

import { SETTLED_MS, NO_HOLDS } from '../../core/view/timing'
import { sessionView } from '../../core/view/session-view'
import { suggestionId } from '../../core/view/suggested-goals'
import type { SessionStatus } from '../../types'
import { demoState } from '../src/demo'
import { drawPanel } from '../src/panel'
import { keyed, keys, NOW, onPage, screenOf, style, text, withCursorOn } from './panel-harness'

const suggestion = (name: string) => ({
  text: `${name} names the bad row`,
  evidence: `Three ${name} files failed today`,
  steps: ['Add the row number', 'Test a bad file'],
})
const [IMPORT, EXPORT] = [suggestion('Import'), suggestion('Export')]

const screenWith = (fields: Partial<SessionStatus>) => {
  const s = demoState(NOW)
  const demo = s.ledger.overview
  if (demo === null) throw new Error('the demo has no Status')
  const bare = { ...demo, askSubjects: {}, subjects: [], children: [], goal: null, milestones: [], serves: {} }
  const overview = { ...bare, suggestions: [IMPORT, EXPORT], ...fields }

  return screenOf({ view: sessionView({ ...s, ledger: { ...s.ledger, overview } }, NOW, SETTLED_MS, NO_HOLDS) })
}
const onLead = () => withCursorOn(onPage, suggestionId(IMPORT.text))

test('with no goal the page leads with the best suggestion, its evidence, steps and buttons, then the rest under Or', () => {
  const lines = text(screenWith({}), onLead(), 60).split('\n')
  const from = lines.findIndex(l => l.startsWith(' Suggested next ─'))
  const shown = lines.slice(from, from + 14).map(l => l.trim().replace(/─+/, '─'))

  expect(shown).toEqual([
    'Suggested next ─',
    IMPORT.text,
    IMPORT.evidence,
    '',
    '○ Add the row number',
    '○ Test a bad file',
    '',
    expect.stringMatching(/Start this.*Edit/),
    '',
    'Or ─',
    `${EXPORT.text} ›`,
    'Something else…',
    expect.any(String),
    expect.any(String),
  ])
})

test('Enter on the lead starts it, and s and e are its keys', () => {
  const screen = screenWith({})

  expect(keyed(screen, onLead(), 'enter').press).toEqual({ action: 'start-goal', id: 'goal', text: IMPORT.text })
  expect(keyed(screen, onLead(), 's').press).toEqual({ action: 'start-goal', id: 'goal', text: IMPORT.text })
  const typing = keyed(screen, onLead(), 'e').ui
  expect([typing.typing, typing.drafts.goal?.text]).toEqual(['goal', IMPORT.text])
})

test('Enter on another suggestion makes it the lead, with the last lead under Or', () => {
  const screen = screenWith({})
  const picked = keys(screen, onLead(), 'j', 'enter')
  const shown = text(screen, picked, 60)

  expect(shown.indexOf(EXPORT.text)).toBeLessThan(shown.indexOf(IMPORT.text))
  expect(keyed(screen, picked, 'enter').press).toEqual({ action: 'start-goal', id: 'goal', text: EXPORT.text })
})

test('the goal field opens in the place of Something else… and scrolls into view in a short panel', () => {
  const screen = screenWith({})
  const typing = keys(screen, onLead(), 'j', 'j', 'enter')
  const short = drawPanel(screen, typing, 60, NOW, style, 16).lines.join('\n')

  expect(typing.typing).toBe('goal')
  expect(typing.drafts.goal?.text ?? '').toBe('')
  expect(short).toContain('What should be true when this is done?')
  expect(text(screen, typing, 60)).not.toContain('Something else…')
})

test('Edit opens the goal field in the place of the lead’s name, in view in a short panel, over its evidence and steps', () => {
  const screen = screenWith({})
  const typing = keys(screen, onLead(), 'e')
  const lines = text(screen, typing, 60).split('\n')
  const lineOf = (words: string) => lines.findIndex(l => l.includes(words))
  const short = drawPanel(screen, typing, 60, NOW, style, 16).lines.join('\n')

  expect(lines.filter(l => l.includes(IMPORT.text))).toHaveLength(1)
  const places = ['Suggested next', IMPORT.text, IMPORT.evidence, IMPORT.steps[0] ?? '', EXPORT.text, 'Something else…']
  expect(places.map(lineOf)).toEqual(places.map(lineOf).toSorted((a, b) => a - b))
  expect(places.map(lineOf)).not.toContain(-1)
  expect(lineOf('Start this')).toBe(-1)
  expect(short).toContain(IMPORT.text)
})
