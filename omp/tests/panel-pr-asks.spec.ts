import { expect, test } from 'bun:test'

import { INITIAL_UI } from '../src/panel'
import { keys, screenOf, text } from './panel-harness'

test('the C key opens the comments under a pull request’s row, and closes them again', () => {
  const screen = screenOf()
  const selection = { ...INITIAL_UI.selection, needsYou: { id: 'pr:acme/visor#31', index: 8, guard: null } }
  const ui = { ...INITIAL_UI, tab: 'needsYou' as const, selection }
  const opened = keys(screen, ui, 'c')

  expect(text(screen, ui, 110)).not.toContain('Should a pinch dismiss only')
  expect(text(screen, opened, 110)).toContain('Should a pinch dismiss only')
  expect(text(screen, keys(screen, opened, 'c'), 110)).not.toContain('Should a pinch dismiss only')
})
