import { expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { emptySession } from '../../core/view/session-files'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiCommand } from '../../core/view/ui-controller-types'
import { HERDR_LOOK, applyEvents } from '../src/controller'
import { foldClickOpens } from '../src/fold-all'
import { tabBlocks } from '../src/draw'
import { keyMove } from '../src/keys'
import { placesOn } from '../src/place'
import { ScopeController } from '../src/scope-controller'
import { NOW, demoScreen, uiOn } from './fixtures'
import { NO_WAIT } from './host-tasks'

const savedOf = (commands: UiCommand[]) =>
  commands.flatMap(c => (c.kind === 'save-collapse' ? [{ id: c.id, isCollapsed: c.isCollapsed }] : []))

test('the w key asks the controller to fold every fold, and types into an open field instead', () => {
  const blocks = tabBlocks(demoScreen(), uiOn('needsYou'))
  expect(keyMove('w', [], blocks, null)).toEqual({ is: 'event', event: { type: 'fold-all', isOpening: null } })
  expect(keyMove('w', [], blocks, 'row')).toBeNull()
})

test('a fold-all by key folds every row of the tab while any is open, then opens them all', () => {
  const { view } = demoScreen()
  const ui = freshUi(HERDR_LOOK)
  const folded = savedOf(applyEvents(ui, view, [{ type: 'fold-all', isOpening: null }], NOW).commands)
  expect(folded.length).toBeGreaterThan(1)
  expect(folded.every(c => c.isCollapsed)).toBe(true)
  const shut = { ...view, collapsed: folded.map(c => c.id) }
  const opened = savedOf(applyEvents(ui, shut, [{ type: 'fold-all', isOpening: null }], NOW).commands)
  expect(opened.length).toBeGreaterThan(1)
  expect(opened.every(c => !c.isCollapsed)).toBe(true)
})

test('an Option-click on a row title names the direction by the row that was clicked', () => {
  const ui = freshUi(HERDR_LOOK)
  expect(foldClickOpens({ is: 'collapse', id: 'a', isCollapsed: true }, ui)).toBe(false)
  expect(foldClickOpens({ is: 'collapse', id: 'a', isCollapsed: false }, ui)).toBe(true)
  expect(foldClickOpens({ is: 'nothing' }, ui)).toBeNull()
})

test('the w key on an All page that draws only Quiet folds it when open, as the sections drawn decide', async () => {
  const now = 1_700_000_000_000
  const envelope = { host: 'claude-code' as const, agent: 'Claude', sessionId: 's1', terminal: 't1', writtenAt: now }
  const files = new Map([['/app/inbox/sessions/s1.json', JSON.stringify(herdrEnvelope(envelope, emptySession()))]])
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    ...{ now: () => now, random: () => 0.5, write: async () => null, isGone: async () => false },
    ...{ claim: async () => true, wake: async () => undefined },
  }
  const controller = new ScopeController(placesOn(calls, io, () => io))
  const cx = { ...NO_WAIT, notify() {}, spawn() {}, timer: { ...NO_WAIT.timer, every() {} } }
  controller.init({ scope: 'all' }, true, () => true, cx)
  const terminal = { address: 't1', labels: { [SESSION_LABEL]: 's1', [HOME_LABEL]: '/app' } }
  controller.syncTerminals(
    [{ ...terminal, program: { name: 'Claude Code', shell: false }, state: 'live', report: { app: 'claude-code' } }],
    true,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)
  const foldsDrawn = () =>
    controller
      .drawZoomed('t1', now)
      .blocks.flatMap(b => (['all-prs', 'all-finds', 'scoped-quiet'].includes(b.id) ? [b.id] : []))

  expect(foldsDrawn()).toEqual(['scoped-quiet'])
  controller.toggleCollapse('scoped-quiet', cx)
  foldsDrawn()
  controller.toggleAllFolds(cx)

  expect(controller.expandedFolds.has('scoped-quiet')).toBe(false)
})
