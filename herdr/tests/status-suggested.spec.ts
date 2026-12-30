import { expect, test } from 'bun:test'

import type { Session, SessionStatus, StatusGoal } from '../../types'
import { suggestionId } from '../../core/view/suggested-goals'
import { freshUi } from '../../core/view/ui-controller-types'
import { demoSession } from '../../core/view/demo'
import type { Block, Button } from '../src/blocks'
import { HERDR_LOOK, applyEvents, buttonEvents } from '../src/controller'
import { tabBlocks } from '../src/draw'
import { AGENT, NOW, demoScreen, outOn, uiOn } from './fixtures'

const suggestion = (name: string) => ({
  text: `${name} names the bad row`,
  evidence: `Three ${name} files failed today`,
  steps: ['Add the row number', 'Test a bad file'],
})
const [IMPORT, EXPORT] = [suggestion('Import'), suggestion('Export')]

const screenWith = (fields: Partial<SessionStatus>) => {
  const s: Session = demoSession(NOW, AGENT)
  const demo = s.ledger.overview
  if (demo === null) throw new Error('the demo has no Status')
  const bare = { ...demo, goal: null, milestones: [], serves: {} }

  return demoScreen({
    ...s,
    ledger: { ...s.ledger, overview: { ...bare, suggestions: [IMPORT, EXPORT], ...fields } },
  })
}

const metGoal = (): StatusGoal => {
  const goal = demoSession(NOW, AGENT).ledger.overview?.goal
  if (!goal) throw new Error('the demo has no goal')

  return { ...goal, metAt: NOW - 8000 }
}
const buttonsOf = (blocks: Block[]): Button[] => blocks.flatMap(b => ('buttons' in b && b.buttons ? b.buttons : []))
const labelled = (blocks: Block[], label: string): Button => {
  const found = buttonsOf(blocks).find(b => b.label === label)
  if (found === undefined) throw new Error(`no ${label} button`)

  return found
}
const wordsOf = (blocks: Block[]) =>
  blocks.flatMap(b =>
    b.kind === 'line'
      ? [b.buttons.map(k => k.label).join(' ')]
      : b.kind === 'status'
        ? [b.name]
        : 'text' in b && b.text !== null
          ? [b.text]
          : [],
  )

test('with no goal Status leads with the best suggestion, then the rest under Or, and draws no goal', () => {
  const words = wordsOf(tabBlocks(screenWith({}), uiOn('overview')))

  expect(words.slice(0, 9)).toEqual([
    'Suggested next',
    IMPORT.text,
    IMPORT.evidence,
    ...IMPORT.steps,
    'Start this Edit',
    'Or',
    EXPORT.text,
    'Something else…',
  ])
  expect(words).not.toContain('Goal')
})

test('Start this presses with the goal in it, and the goal’s buttons draw out while it is', () => {
  const blocks = tabBlocks(screenWith({}), uiOn('overview'))

  expect(labelled(blocks, 'Start this').does).toMatchObject({
    is: 'press',
    press: { action: 'start-goal', id: 'goal', text: IMPORT.text },
  })
  expect(labelled(outOn(blocks, 'goal', 'start-goal', 'Start this', 'handoff'), 'Start this').isOut).toBe(true)
})

test('a press on another suggestion makes it the lead, and Edit opens the field with its words in its place', () => {
  const screen = screenWith({})
  const picked = applyEvents(
    freshUi(HERDR_LOOK, 'overview'),
    screen.view,
    [{ type: 'status-fold', id: suggestionId(EXPORT.text), isOpen: null }],
    NOW,
  ).ui
  const words = wordsOf(tabBlocks(screen, uiOn('overview', { statusUnfolded: picked.statusUnfolded })))
  expect([words[1], words[7]]).toEqual([EXPORT.text, IMPORT.text])

  const edit = labelled(tabBlocks(screen, uiOn('overview', { statusUnfolded: picked.statusUnfolded })), 'Edit')
  const typing = applyEvents(picked, screen.view, buttonEvents(edit.does, picked, 'click'), NOW).ui
  expect([typing.typing, typing.drafts.goal?.text]).toEqual(['goal', EXPORT.text])
  const editing = tabBlocks(screen, uiOn('overview', { ...typing }))
  expect(editing[1]?.kind).toBe('field')
  expect(wordsOf(editing).slice(0, 7)).toEqual([
    'Suggested next',
    EXPORT.evidence,
    ...EXPORT.steps,
    'Or',
    IMPORT.text,
    'Something else…',
  ])
  const left = applyEvents(typing, screen.view, [{ type: 'close-field', id: 'goal', isDiscard: false }], NOW).ui
  const other = labelled(tabBlocks(screen, uiOn('overview')), 'Something else…')
  const emptied = applyEvents(left, screen.view, buttonEvents(other.does, left, 'click'), NOW).ui
  expect([emptied.typing, emptied.drafts.goal?.text]).toEqual(['goal', ''])
  const open = tabBlocks(screen, uiOn('overview', { typing: 'goal' }))
  expect(open.filter(b => b.kind === 'field').length).toBe(1)
  expect(wordsOf(open)).not.toContain('Something else…')
  expect(wordsOf(open)).toContain('Start this Edit')
})

test('a met goal stays under the suggestions with Remove as its one button', () => {
  const blocks = tabBlocks(screenWith({ goal: metGoal(), subjects: [], children: [] }), uiOn('overview'))
  const heading = blocks.find(b => b.id === 'goal heading')

  expect(blocks[0]?.id).toBe('suggested heading')
  expect(heading?.kind === 'heading' && heading.buttons.map(b => b.label)).toEqual(['Remove'])
})
