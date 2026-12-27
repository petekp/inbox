import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { pressOn } from '../../core/runtime/session-presses'
import { closedMarkClock, steppedTitleTint } from '../../core/view/arrivals'
import { withLasts } from '../../core/view/pressed'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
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
  pathOf,
  reread,
  startedAfresh,
} from './agents'
import { allOf, focusTerminal, hostTasks, sessionFiles } from './gpui-stand-in'

beforeEach(startedAfresh)

const lookAtTab = (panel: Panel) => panel.panel.checkTab(panel.panel.steps.contextOf(panel.cx as never))
const press = (panel: Panel, id: string) => panel.click(found(panel.paint(), id))

const outOfSight = {
  'the pane is behind another tab': {
    leave: (panel: Panel) => (focusTerminal('t9', 'tab2'), lookAtTab(panel)),
    comeBack: (panel: Panel) => (focusTerminal(HERE.address), lookAtTab(panel)),
  },
  'Help shows': { leave: (panel: Panel) => press(panel, 'help'), comeBack: (panel: Panel) => press(panel, 'back') },
  "another terminal's page shows": {
    leave: (panel: Panel) => goTo(panel, LEAD),
    comeBack: (panel: Panel) => goTo(panel, HERE),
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

for (const [when, { leave, comeBack }] of Object.entries(outOfSight))
  test(`an answer sent from another client while ${when} comes back with its Cancel, and its mark’s tint fades in steps`, async () => {
    const panel = await openedOn(HERE)
    await leave(panel)
    later(500)
    answerElsewhere(panel)
    const answeredAt = now()
    await reread(panel)
    later(500)
    hostTasks().runWaiting(500)
    await comeBack(panel)
    await panel.settle()
    const row = found(panel.paint(), pageRow('d11'))
    expect(allOf(row).some(n => n.label === 'Cancel' && n.click !== null)).toBe(true)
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
  const row = found(panel.paint(), pageRow('d11'))
  expect(host.page.ui.shownSince).not.toBeNull()
  expect(allOf(row).some(n => n.label === 'Cancel' && n.click !== null)).toBe(true)
})
