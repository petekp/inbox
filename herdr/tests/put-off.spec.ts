import { expect, test } from 'bun:test'

import { reduceUi } from '../../core/view/ui-controller'
import { openRowOf } from '../../core/view/ui-controller-selection'
import { freshUi, type UiEvent, type UiState } from '../../core/view/ui-controller-types'
import { dialogRowId } from '../../core/view/dialog-row'
import { readSession } from '../../core/remote/herdr-read'
import { HERDR_LOOK } from '../src/controller'
import type { Followed } from '../src/follow'
import { screenOf } from '../src/screen'
import { NOW, demoEnvelopeText, lookPresses, uiOn } from './fixtures'

const FOLLOWED: Followed = {
  is: 'session',
  terminal: 't1',
  sessionId: 's1',
  machine: null,
  appHome: null,
  agent: 'Claude',
}
const DIALOG = dialogRowId({ kind: 'permission', text: 'npm test' })

function viewAsking(dialog: Record<string, unknown>) {
  const read = readSession(demoEnvelopeText(dialog))
  const screen = screenOf(FOLLOWED, read, uiOn('needsYou'), lookPresses(read))
  if (screen.is !== 'inbox') throw new Error('the demo file drew no inbox')

  return screen.view
}

test('a permission put off for later gives way to the next row, and opens by itself the next time the agent asks', () => {
  const asking = viewAsking({ openDialog: 'permission', openDialogText: 'npm test' })
  const answered = viewAsking({})
  const step = (ui: UiState, view: typeof asking, event: UiEvent) => reduceUi(ui, view, event, NOW).ui
  const read = (ui: UiState, view: typeof asking) => step(ui, view, { type: 'read', host: ui.host })
  const open = (ui: UiState, view: typeof asking) => openRowOf(ui, view, 'needsYou')

  const first = read(freshUi(HERDR_LOOK), asking)
  expect(open(first, asking)).toBe(DIALOG)
  const putOff = step(first, asking, { type: 'put-off', id: DIALOG, by: 'key' })
  const next = open(putOff, asking)
  expect(next).not.toBeNull()
  expect(next).not.toBe(DIALOG)
  expect(open(read(putOff, asking), asking)).toBe(next)

  const unpicked = (ui: UiState): UiState => ({
    ...ui,
    selection: { ...ui.selection, needsYou: { ...ui.selection.needsYou, id: null } },
  })
  expect(open(unpicked(putOff), asking)).not.toBe(DIALOG)
  expect(open(read(unpicked(read(putOff, answered)), asking), asking)).toBe(DIALOG)
})
