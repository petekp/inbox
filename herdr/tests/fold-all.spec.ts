import { expect, setSystemTime, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { emptySession } from '../../core/view/session-files'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiCommand } from '../../core/view/ui-controller-types'
import { NOTE_ID, type StepsNote } from '../../core/view/steps-note'
import { HERDR_LOOK, applyEvents } from '../src/controller'
import { foldClickOpens } from '../src/fold-all'
import type { Does } from '../src/blocks'
import { tabBlocks } from '../src/draw'
import { keyMove } from '../src/keys'
import { placesOn } from '../src/place'
import { ScopeController } from '../src/scope-controller'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import { HERE, LEAD, found, keyOf, later, openedOn, startedAfresh, toAll } from './agents'
import { NOW, demoScreen, uiOn } from './fixtures'
import { setExtraTerminals } from './gpui-stand-in'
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
  const { view } = demoScreen()
  expect(foldClickOpens({ is: 'view', change: { toggleFold: 'open' } }, ui, view)).toBe(false)
  expect(foldClickOpens({ is: 'view', change: { toggleFold: 'shut' } }, ui, view)).toBe(true)
  expect(foldClickOpens({ is: 'nothing' }, ui, view)).toBeNull()
})

test('an Option-click on a Status note that starts open folds every fold, and a second one opens them all', () => {
  const { view } = demoScreen()
  const note: StepsNote = {
    ...{ id: NOTE_ID, foldId: 'note fold', title: 'Since you left', isOpenAtFirst: true, isEmpty: false },
    ...{ sentences: [], later: null, decidedTitle: null, decided: [], awaySince: null, endsAt: null },
  }
  const startsOpen = { ...view, steps: { ...view.steps, note } }
  const toggle: Does = { is: 'view', change: { toggleFold: note.foldId } }
  const ui = freshUi(HERDR_LOOK)
  expect(foldClickOpens(toggle, ui, startsOpen)).toBe(false)
  expect(foldClickOpens(toggle, { ...ui, statusUnfolded: [note.foldId] }, startsOpen)).toBe(true)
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
  startedAfresh()
  const panel = await openedOn(HERE)
  toAll(panel)
  const { expandedFolds } = panel.panel.scopes.all
  const folds = [HERE, LEAD].map(a => `more ${keyOf(a)}`)
  const openFolds = () => folds.filter(id => expandedFolds.has(id))
  const clickOn = (modifiers: { alt?: boolean }) => {
    panel.click(found(panel.paint(), `fold press ${folds[0]}`), modifiers)
    later(PRESS_GUARD_MS + 1)
  }
  clickOn({ alt: true })
  expect(openFolds()).toEqual(folds)
  clickOn({ alt: true })
  expect(openFolds()).toEqual([])
  clickOn({})
  expect(openFolds()).toEqual(folds.slice(0, 1))
  setSystemTime()
  setExtraTerminals([])
})
