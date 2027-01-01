import { expect, test } from 'bun:test'

import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import type { LastAction } from '../../types'
import { demoState } from '../src/demo'
import { INITIAL_UI } from '../src/panel'
import { keys, NOW, screenOf, text } from './panel-harness'

test('the C key opens the comments under a pull request’s row, and closes them again', () => {
  const screen = screenOf()
  const selection = { ...INITIAL_UI.selection, needsYou: { id: 'pr:acme/visor#31', index: 8, guard: null } }
  const ui = { ...INITIAL_UI, tab: 'needsYou' as const, selection }
  const opened = keys(screen, ui, 'c')

  expect(text(screen, ui, 110)).not.toContain('Should a pinch dismiss only')
  expect(text(screen, opened, 110)).toContain('Should a pinch dismiss only')
  expect(text(screen, keys(screen, opened, 'c'), 110)).not.toContain('Should a pinch dismiss only')
})

test('a pull request the agent works on keeps its second line, beside what the agent does with it', () => {
  const s = demoState(NOW)
  const { turnsStarted } = s.presence
  const delivery = { state: 'arrived' } as const
  const press: LastAction = {
    kind: 'handoff',
    action: 'pr-fix-all',
    text: 'Address all',
    at: NOW,
    turnsStarted,
    delivery,
  }
  const lastActions = { ...s.lastActions, 'pr:acme/visor#31': press }
  const view = sessionView({ ...s, lastActions }, NOW, 1000, NO_HOLDS)
  const shown = text(screenOf({ view }), { ...INITIAL_UI, tab: 'needsYou' }, 110)

  expect(shown).toMatch(/\S  Add pinch-to-dismiss to glances +Addressing…/)
  expect(shown).toMatch(/#31\s·\smerge\sconflict,\s1\scomment,\s2\sfailed\schecks/)
})
