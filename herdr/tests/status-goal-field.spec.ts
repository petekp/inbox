import { expect, test } from 'bun:test'

import { tabBlocks } from '../src/draw'
import { freshUi } from '../../core/view/ui-controller-types'
import { HERDR_LOOK, applyEvents } from '../src/controller'
import { NOW, demoScreen, outOn, uiOn } from './fixtures'

test('sending the goal field closes it, and a refused send opens it again with its words while the person has not moved', () => {
  const { view } = demoScreen()
  const onStatus = applyEvents(freshUi(HERDR_LOOK, 'overview'), view, [{ type: 'open-field', id: 'goal' }], NOW).ui
  const sent = applyEvents(
    onStatus,
    view,
    [{ type: 'press', press: { action: 'type', id: 'goal', text: 'Ship it' }, by: 'key' }],
    NOW + 1,
  )
  expect(sent.ui.typing).toBeNull()
  const outcome = { error: 'the session refused it', note: null, isUnconfirmed: false }
  const refused = applyEvents(sent.ui, view, [{ type: 'press-settled', pressId: 1, outcome }], NOW + 2)
  expect({ typing: refused.ui.typing, draft: refused.ui.drafts.goal?.text }).toEqual({
    typing: 'goal',
    draft: 'Ship it',
  })
  const moved = applyEvents(
    sent.ui,
    view,
    [
      { type: 'show-tab', tab: 'needsYou' },
      { type: 'press-settled', pressId: 1, outcome },
    ],
    NOW + 2,
  )
  expect(moved.ui.typing).toBeNull()
})

test('with no goal Set a goal opens the empty field labelled Set, and Edit of a running goal labelled Save', () => {
  const none = demoScreen()
  const page = { ...none.view.statusPage, goal: null }
  const noGoal = { ...none, view: { ...none.view, statusPage: page } }
  const typing = uiOn('overview', { typing: 'goal' })
  const send = (screen: typeof none) => {
    const f = tabBlocks(screen, typing).find(b => b.kind === 'field')
    return f?.kind === 'field' ? (f.field.buttons.find(b => b.does.is === 'send')?.label ?? null) : null
  }
  const heading = tabBlocks(noGoal, uiOn('overview')).find(b => b.kind === 'heading' && b.id === 'goal heading')
  expect(heading?.kind === 'heading' && heading.buttons[0]!.does).toMatchObject({ is: 'type', text: '' })
  expect(send(noGoal)).toBe('Set')
  expect(send(none)).toBe('Save')
})

test('the goal’s bar hides while its field is open and while the typed goal is on its way, and stays while Remove is', () => {
  const screen = demoScreen()
  const hasBar = (blocks: ReturnType<typeof tabBlocks>) => blocks.some(b => b.id === 'goal progress')
  const closed = tabBlocks(screen, uiOn('overview'))

  expect(hasBar(closed)).toBe(true)
  expect(hasBar(tabBlocks(screen, uiOn('overview', { typing: 'goal' })))).toBe(false)
  expect(hasBar(outOn(closed, 'goal', 'type', 'Save', 'talk'))).toBe(false)
  expect(hasBar(outOn(closed, 'goal', 'remove-goal', 'Remove', 'mark'))).toBe(true)
})
