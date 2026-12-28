import { expect, test } from 'bun:test'

import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { sessionView } from '../../core/view/session-view'
import { contractSessions } from '../../tests/view-contract-sessions'
import { tabBlocks } from '../src/draw'
import { demoScreen, NOW, outOn, uiOn } from './fixtures'

function choiceScreen(canChangeChoices = true) {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  if (!found) throw new Error('no contract session has a choice made alone')

  return { ...demoScreen(), view: sessionView(found.session, NOW, SETTLED_MS, NO_HOLDS), canChangeChoices }
}

const choiceIn = (blocks: ReturnType<typeof tabBlocks>) => {
  const since = blocks.find(b => b.kind === 'since')
  const choice = since?.kind === 'since' ? since.decided[0] : undefined
  if (!choice) throw new Error('the page draws no choice')

  return choice
}

test('a choice the agent made alone offers Change this, then its field, then says the reply is on its way', () => {
  const screen = choiceScreen()
  const closed = tabBlocks(screen, uiOn('overview'))
  const { id, buttons, field } = choiceIn(closed)
  expect(buttons.map(b => b.label)).toEqual(['Change this'])
  expect(field).toBeNull()
  expect(choiceIn(tabBlocks(screen, uiOn('overview', { typing: id }))).field).not.toBeNull()

  const out = choiceIn(outOn(closed, id, 'type', 'Send', 'talk'))
  expect(out.buttons).toEqual([])
  expect(out.feedback).not.toBeNull()
})

test('a choice offers no Change this when its host takes no reply to one', () => {
  expect(choiceIn(tabBlocks(choiceScreen(false), uiOn('overview'))).buttons).toEqual([])
})
