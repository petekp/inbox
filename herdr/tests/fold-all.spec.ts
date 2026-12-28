import { expect, setSystemTime, test } from 'bun:test'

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
import { allOf, openPanel, setExtraTerminals } from './gpui-stand-in'
import { NO_WAIT } from './host-tasks'
import { listOn } from './list-on'
import { ownContext } from './own-context'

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

test('an Option-click on a fold names the direction by the fold that was clicked', () => {
  const ui = { ...freshUi(HERDR_LOOK), statusUnfolded: ['open'] }
  expect(foldClickOpens({ is: 'view', change: { toggleFold: 'open' } }, ui)).toBe(false)
  expect(foldClickOpens({ is: 'view', change: { toggleFold: 'shut' } }, ui)).toBe(true)
  expect(foldClickOpens({ is: 'nothing' }, ui)).toBeNull()
})

test("the w key on an All page where nothing waits opens and folds the list of a project's sessions", async () => {
  const now = 1_700_000_000_000
  const place = { folder: '/demo/app', branch: null, repo: 'demo/app' }
  const ids = ['s1', 's2']
  const files = new Map(
    ids.map((sessionId, i) => {
      const from = { host: 'claude-code' as const, agent: 'Claude', sessionId, terminal: `t${i + 1}`, writtenAt: now }
      return [
        `/app/inbox/sessions/${sessionId}.json`,
        JSON.stringify(herdrEnvelope(from, { ...emptySession(), place })),
      ]
    }),
  )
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
  const { list, draw } = listOn(controller, { kind: 'all' })
  const cx = ownContext({ ...NO_WAIT, notify() {}, spawn() {}, timer: { ...NO_WAIT.timer, every() {} } })
  controller.init(true, () => true, cx)
  const program = { name: 'Claude Code', shell: false }
  controller.syncTerminals(
    ids.map((id, i) => ({
      address: `t${i + 1}`,
      labels: { [SESSION_LABEL]: id, [HOME_LABEL]: '/app' },
      program,
      state: 'live',
      report: { app: 'claude-code' },
    })),
    true,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)
  const fold = 'sessions project demo/app'
  const sessionsDrawn = () => draw(now).blocks.filter(b => b.id.startsWith('session '))

  expect(sessionsDrawn()).toEqual([])
  list.toggleAllFolds(cx)
  expect(sessionsDrawn()).toHaveLength(2)
  list.toggleAllFolds(cx)

  expect(list.expandedFolds.has(fold)).toBe(false)
  expect(sessionsDrawn()).toEqual([])
})

test('an Option-click on a drawn fold of the All page opens every fold, and a plain click opens only its own', async () => {
  const panel = await openPanel()
  const other = { address: 't3', labels: { [SESSION_LABEL]: 's-other' }, state: 'live', report: { app: 'claude-code' } }
  setExtraTerminals([{ ...other, program: { name: 'Claude Code', shell: false } }])
  panel.paint()
  await panel.settle()
  panel.press('backspace')
  await panel.settle()
  const { expandedFolds } = panel.panel.scopes.all
  const clickOn = (id: string, modifiers: { alt?: boolean } = {}) => {
    panel.paint()
    setSystemTime(new Date(Date.now() + 1_000))
    const node = allOf(panel.paint()).find(n => n.id === id)
    if (node === undefined) throw new Error(`no fold ${id}`)
    panel.click(node, modifiers)
  }
  const session = 'herdr:local:s1'
  const [goal, more] = [`press goal ${session}`, `fold press more ${session}`]
  const folds = [`left ${session}`, `more ${session}`]
  clickOn(more, { alt: true })
  expect(folds.filter(id => expandedFolds.has(id))).toEqual(folds)
  clickOn(goal, { alt: true })
  expect(folds.filter(id => expandedFolds.has(id))).toEqual([])
  clickOn(more)
  expect(folds.filter(id => expandedFolds.has(id))).toEqual([`more ${session}`])
  setSystemTime()
  setExtraTerminals([])
})
