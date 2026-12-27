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
  const { list, draw } = listOn(controller, { kind: 'all' })
  const cx = ownContext({ ...NO_WAIT, notify() {}, spawn() {}, timer: { ...NO_WAIT.timer, every() {} } })
  controller.init(true, () => true, cx)
  const terminal = { address: 't1', labels: { [SESSION_LABEL]: 's1', [HOME_LABEL]: '/app' } }
  controller.syncTerminals(
    [{ ...terminal, program: { name: 'Claude Code', shell: false }, state: 'live', report: { app: 'claude-code' } }],
    true,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)
  const foldsDrawn = () =>
    draw(now).blocks.flatMap(b => (['all-prs', 'all-finds', 'scoped-quiet'].includes(b.id) ? [b.id] : []))

  expect(foldsDrawn()).toEqual(['scoped-quiet'])
  list.toggleCollapse('scoped-quiet', cx)
  foldsDrawn()
  list.toggleAllFolds(cx)

  expect(list.expandedFolds.has('scoped-quiet')).toBe(false)
})

test('an Option-click on a fold of an All page folds or opens every fold, the way the clicked fold goes', async () => {
  const now = 1_700_000_000_000
  const finding = {
    id: 'f1',
    kind: 'issue' as const,
    title: 'Stale line',
    detail: 'Seen in the list',
    path: null,
    at: now - 100,
  }
  const withFinding = { ...emptySession(), ledger: { ...emptySession().ledger, findings: [finding] } }
  const fileOf = (sessionId: string, terminal: string, session: ReturnType<typeof emptySession>) =>
    JSON.stringify(
      herdrEnvelope({ host: 'claude-code', agent: 'Claude', sessionId, terminal, writtenAt: now }, session),
    )
  const files = new Map([
    ['/app/inbox/sessions/s1.json', fileOf('s1', 't1', withFinding)],
    ['/app/inbox/sessions/s2.json', fileOf('s2', 't2', emptySession())],
  ])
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
  const terminals = ['s1', 's2'].map((s, i) => ({
    address: `t${i + 1}`,
    labels: { [SESSION_LABEL]: s, [HOME_LABEL]: '/app' },
  }))
  controller.syncTerminals(
    terminals.map(t => ({ ...t, program })),
    true,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)
  const toggleOf = (id: string) => {
    const heading = draw(now).blocks.find(b => b.id === id)
    const button = heading?.kind === 'heading' ? heading.buttons[0] : undefined
    if (button === undefined) throw new Error(`no fold ${id}`)
    return button
  }
  const folds = ['all-finds', 'scoped-quiet']
  for (const id of folds) toggleOf(id)
  list.handleButton(toggleOf('all-finds'), list.drawn, cx, { isAll: true })
  expect(folds.filter(id => list.expandedFolds.has(id))).toEqual(folds)
  list.handleButton(toggleOf('scoped-quiet'), list.drawn, cx, { isAll: true })
  expect(folds.filter(id => list.expandedFolds.has(id))).toEqual([])
  list.handleButton(toggleOf('all-finds'), list.drawn, cx)
  expect(folds.filter(id => list.expandedFolds.has(id))).toEqual(['all-finds'])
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
    const node = allOf(panel.paint()).find(n => n.id === `button ${id}-toggle`)
    if (node === undefined) throw new Error(`no fold ${id}`)
    panel.click(node, modifiers)
  }
  const folds = ['all-prs', 'all-finds']
  clickOn('all-finds', { alt: true })
  expect(folds.filter(id => expandedFolds.has(id))).toEqual(folds)
  clickOn('all-prs', { alt: true })
  expect(folds.filter(id => expandedFolds.has(id))).toEqual([])
  clickOn('all-finds')
  expect(folds.filter(id => expandedFolds.has(id))).toEqual(['all-finds'])
  setSystemTime()
  setExtraTerminals([])
})
