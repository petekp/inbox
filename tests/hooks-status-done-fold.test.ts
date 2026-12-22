import { expect, mock } from 'claude-code/testing'
import type { Session } from '../types'
import { test } from './test-with-timeout'
import { SESSION_VERSION } from '../core/domain/session-version'
import { NO_HOLDS, PRESS_GUARD_MS, SETTLED_MS } from '../core/view/timing'
import { DONE_FOLD_PAGE } from '../core/view/status-folds'
import { sessionView } from '../core/view/session-view'
import type { TabsProps } from '../hooks/pane/tabs-client'
import { longDoneFold } from './view-contract-sessions'
import { emptySession } from '../core/view/session-files'
import { after } from './status-helpers'
import { w, world } from './hooks-world'
import { click, PANE } from './hooks-helpers'

const NOW = 1_000_000_000

for (const look of ['terminal', 'desktop'] as const)
  test(`in the ${look} look, Show earlier at the end of an open done fold lists the rest of its rows at once and leaves`, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const settle = async () => {
      await clock.settle()
      await clock.advance(PRESS_GUARD_MS)
    }
    world($, on, [])
    w.paneState = { isShown: true, isFocused: true }
    w.surfaces = [look]
    const stored: Session = { ...longDoneFold(NOW, 'Claude'), place: { folder: '/tmp/project', branch: null } }
    w.stored.set('s:session-1', JSON.stringify({ version: SESSION_VERSION, savedAt: NOW, ...stored }))
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    const pane = await $.ui.mount({ ...PANE, surface: look })
    if (look === 'terminal') await pane.press({ key: 'tab-overview' })
    else {
      const { tabs, gap } = (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
      const x = tabs
        .slice(
          0,
          tabs.findIndex(t => t.id === 'overview'),
        )
        .reduce((sum, t) => sum + t.width + gap, 0)
      await click(pane, { x, y: 1, in: 'tabs' })
    }
    await settle()
    const doneFold = sessionView(stored, NOW, SETTLED_MS, NO_HOLDS).statusPage.rows.find(r => r.kind === 'done-fold')
    if (!doneFold) throw new Error('no done fold')
    const fold = `fold-status-${doneFold.id}`
    const earlier = `earlier-${doneFold.id}`
    const oldest = `status-${doneFold.rows.at(-1)?.id}`
    if (look === 'desktop') await pane.post({ isUnfolded: true }, { in: fold })
    else await pane.press({ key: fold })
    await settle()

    expect((await pane.find({ key: earlier }))?.props?.label).toBe(
      `Show ${doneFold.rows.length - DONE_FOLD_PAGE} earlier`,
    )
    expect(await pane.find({ key: oldest })).toBeFalsy()

    await pane.press({ key: earlier })

    expect(await pane.find({ key: earlier })).toBeFalsy()
    expect(await pane.find({ key: oldest })).toBeTruthy()
  })

test('in a terminal pane too narrow for the narrow step, an open done fold’s rows hang from the milestone level with the fold', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  const started = after(
    null,
    'HEAD: Import | Making CSV import ready to demo\nNEW: working | CSV import | bad rows skipped\nNEW: queued | Demo script | outline not started',
    NOW - 50,
  )
  const withGoal = after(started, 'GOAL: Import ready to demo | done Parsing works; queued Demo script', NOW - 40)
  const doneWork = [
    'SERVES: s2 | m2',
    'NEW: working | Script outline | drafting',
    'NEW: working | Voice over | recording',
    'SERVES: s3 | m2',
    'SERVES: s4 | m2',
    'DONE: s3 | outline written',
    'DONE: s4 | voice recorded',
  ].join('\n')
  const overview = { ...after(withGoal, doneWork, NOW - 30), lastLookAt: NOW - 20 }
  const session = emptySession()
  const stored: Session = {
    ...session,
    ledger: { ...session.ledger, overview },
    place: { folder: '/tmp/project', branch: null },
  }
  w.stored.set('s:session-1', JSON.stringify({ version: SESSION_VERSION, savedAt: NOW, ...stored }))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 22 } })
  await pane.press({ key: 'tab-overview' })
  await clock.settle()
  await pane.press({ key: 'fold-status-m2-done' })
  await clock.settle()

  expect(await pane.find({ key: 'goal-s3-joint' })).toBeTruthy()
  expect(await pane.find({ key: 'goal-s4-joint' })).toBeTruthy()
  await pane.redraw({ ...PANE.props, bodyColumns: 26 })
  expect(await pane.find({ key: 'status-s3' })).toBeTruthy()
  expect(await pane.find({ key: 'goal-s3-joint' })).toBeFalsy()
})
