import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { pressOn } from '../../core/runtime/session-presses'
import { closedMarkClock, steppedTitleTint } from '../../core/view/arrivals'
import { HELP_COPY } from '../../core/view/help'
import { withLasts } from '../../core/view/pressed'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { SLIDE_MS } from '../src/slide'
import {
  HERE,
  LEAD,
  type Panel,
  buttonOf,
  fileOf,
  found,
  goTo,
  keyOf,
  later,
  now,
  openedOn,
  pageRow,
  paintPage,
  pathOf,
  reread,
  startedAfresh,
} from './agents'
import { allOf, focusTerminal, hostTasks, type Painted, sessionFiles } from './gpui-stand-in'
import { drawAfter, FRAME_MS, measure, pageOf } from './page-slides'

beforeEach(startedAfresh)

const MAX_DRAWS = 50

const lookAtTab = (panel: Panel) => panel.panel.checkTab(panel.panel.steps.contextOf(panel.cx as never))
const press = (panel: Panel, id: string) => panel.click(found(panel.paint(), id))

function showHelp(panel: Panel) {
  press(panel, 'help')
  for (let draws = 0; draws < MAX_DRAWS && !panel.panel.pages.isHelpShown; draws++) panel.drawAsked()
  expect(panel.panel.pages.isHelpShown).toBe(true)
}

function backFromHelp(panel: Panel, root = panel.paint()) {
  const back = found(pageOf(root, HELP_COPY.name), 'back')
  return () => panel.click(back)
}

const outOfSight = {
  'the pane is behind another tab': {
    leave: (panel: Panel) => (focusTerminal('t9', 'tab2'), lookAtTab(panel)),
    returnAction: (panel: Panel) => () => (focusTerminal(HERE.address), lookAtTab(panel)),
  },
  'Help shows': { leave: showHelp, returnAction: backFromHelp },
  'Help slides in': {
    leave: (panel: Panel) => {
      measure(panel)
      showHelp(panel)
      drawAfter(panel, FRAME_MS)
    },
    returnAction: (panel: Panel) => {
      const root = panel.paint()
      expect(allOf(root).filter(node => node.id === 'back')).toHaveLength(2)
      return backFromHelp(panel, root)
    },
    delayMs: SLIDE_MS / 4,
  },
  "another terminal's page shows": {
    leave: (panel: Panel) => goTo(panel, LEAD),
    returnAction: (panel: Panel) => () => goTo(panel, HERE),
  },
}

function answerElsewhere(panel: Panel) {
  const read = panel.panel.scopes.provider.entryOf(keyOf(HERE))?.held.read
  if (read?.is !== 'read') throw new Error('the session was not read')
  const { session } = read
  const placing = { settleWindowMs: SETTLED_MS, holds: { ...NO_HOLDS, shownSince: now() } }
  const compare = { comparePage: '', compareInBackground: false }
  const pressed = pressOn(session, { id: 'd11', action: 'answer', option: 'Flick' }, now(), placing, compare)
  if ('stale' in pressed) throw new Error('the answer is stale')
  const lastActions = withLasts(session.lastActions, pressed.lasts, pressed.drop)
  const file = JSON.parse(fileOf(HERE, now()))
  const answered = { ...file.session, ledger: pressed.ledger, lastActions }
  sessionFiles.set(pathOf(HERE), JSON.stringify({ ...file, session: answered }))
}

function returnState({ panel }: Panel, started: number) {
  const read = panel.scopes.provider.entryOf(keyOf(HERE))?.held.read
  const answer = read?.is === 'read' ? read.session.lastActions.d11 : undefined
  const delivery = answer?.delivery
  const { page } = panel
  return {
    elapsedMs: Math.round(performance.now() - started),
    testTime: now(),
    hostTime: Date.now(),
    read: read?.is ?? 'missing',
    writtenAt: read?.is === 'read' ? read.envelope.writtenAt : null,
    answerAt: answer?.at ?? null,
    delivery: delivery?.state ?? null,
    until: delivery?.state === 'held' ? delivery.until : null,
    page: page.key,
    help: panel.pages.isHelpShown,
    pageWrittenAt: page.readSession?.envelope.writtenAt ?? null,
    viewDelivery: page.view?.lastActions.d11?.delivery?.state ?? null,
    drawnAnswerAt: panel.viewDrawn(page)?.lastActions.d11?.at ?? null,
  }
}

function cancelState(root: Painted) {
  const row = allOf(root).find(n => n.id === pageRow('d11'))
  if (!row) return 'row missing'
  const buttons = allOf(row).filter(n => n.label === 'Cancel')
  if (buttons.length === 0) return 'button missing'
  return buttons.some(n => n.click !== null) ? 'clickable' : 'no handler'
}

for (const [when, scenario] of Object.entries(outOfSight))
  test(`an answer sent from another client while ${when} comes back with its Cancel, and its mark’s tint fades in steps`, async () => {
    const panel = await openedOn(HERE)
    const delayMs = 'delayMs' in scenario ? scenario.delayMs : 500
    await scenario.leave(panel)
    later(delayMs)
    const started = performance.now()
    answerElsewhere(panel)
    const answeredAt = now()
    await reread(panel)
    const afterRead = returnState(panel, started)
    later(delayMs)
    const tasks = hostTasks()
    tasks.runWaiting(delayMs)
    const comeBack = scenario.returnAction(panel)
    const frame = (root: Painted) => ({ ...returnState(panel, started), cancel: cancelState(root) })
    const frames: ReturnType<typeof frame>[] = []
    const firstAnswerFrame = () => frames.find(f => f.page === keyOf(HERE) && f.drawnAnswerAt === answeredAt)
    const previousRounds = tasks.roundsPerDraw
    tasks.roundsPerDraw = 1
    const stop = panel.onDraw(root => frames.push(frame(root)))
    try {
      await comeBack()
      panel.paint()
      for (let draws = 0; draws < MAX_DRAWS && !firstAnswerFrame(); draws++) panel.drawAsked()
    } finally {
      stop()
      tasks.roundsPerDraw = previousRounds
    }
    const firstFrame = frames[0]
    const checkedFrame = firstAnswerFrame()
    if (checkedFrame?.cancel !== 'clickable') {
      const lastFrame = frames.at(-1)
      console.error(
        'Herdr return',
        JSON.stringify({ when, answeredAt, afterRead, firstFrame, checkedFrame, lastFrame }),
      )
    }
    expect(checkedFrame).toBeDefined()
    expect(checkedFrame?.cancel).toBe('clickable')
    tasks.runNext()
    const { page } = panel.panel
    expect(page.wake?.at).toBeLessThan(answeredAt + SETTLED_MS)
    const tints = new Set<number>()
    for (let waited = 0; waited < SETTLED_MS - 1_000; waited += 100) {
      const clock = closedMarkClock(new Map(Object.entries(page.ui.closedSeen)), 'd11', answeredAt, now())
      tints.add(steppedTitleTint(clock, now()))
      later(100)
    }
    expect(tints.size).toBeGreaterThan(4)
  })

test('a return while All is still being drawn keeps the original page listening to its file', async () => {
  const panel = await openedOn(HERE)
  const host = panel.panel
  const cx = host.steps.contextOf(panel.cx as never)
  panel.click(buttonOf(panel, pageRow('d13'), 'Explain'))
  await panel.settle()
  const original = host.page
  press(panel, 'back')
  const next = host.steps.page?.memory.pages
  if (!next || next.top.is !== 'all' || host.page !== original)
    throw new Error('expected All to be ready but not yet drawn')
  host.movePage(next.place, pages => pages.open(keyOf(HERE), cx), cx)
  later(100)
  answerElsewhere(panel)
  await host.scopes.provider.refresh(panel.cx, true, now(), host.readHooks(cx))
  panel.drawOnce()
  await panel.settle()
  const row = found(paintPage(panel), pageRow('d11'))
  expect(host.page.ui.shownSince).not.toBeNull()
  expect(allOf(row).some(n => n.label === 'Cancel' && n.click !== null)).toBe(true)
})
