import { expect, mock, type Engine } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { On } from 'claude-code'
import { TAB_KEPT_MS } from '../core/view/timing'
import { SIGHT_POST_MS } from '../hooks/mod/mod-pane-sight'
import type { TabsProps } from '../hooks/pane/tabs-client'
import { w, world } from './hooks-world'
import { PANE, SAVED_SESSION, watchFor } from './hooks-helpers'

async function desktopPaneOnStatus($: Engine, on: On) {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.surfaces = ['desktop']
  w.stored.set('p:/tmp/project', JSON.stringify(SAVED_SESSION))
  await $.session.start({ cwd: '/tmp/project', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  w.paneState = { isShown: true, isFocused: true }
  const props = { ...PANE.props, bodyColumns: 60 }
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props })
  await clock.settle()
  await pane.post({ tab: 'overview' }, { in: 'tabs' })
  await pane.post({ isInSight: true }, { in: 'sight' })
  await clock.settle()
  const shownTab = async () => ((await pane.find({ key: 'tabs' }))?.props.props as TabsProps).shown

  return { clock, pane, props, shownTab }
}

test('a desktop pane the app shows again after a minute out of sight draws Asks at once while a question waits', async ($, on) => {
  const { clock, pane, props, shownTab } = await desktopPaneOnStatus($, on)
  expect(await shownTab()).toBe('overview')
  await clock.advance(TAB_KEPT_MS)
  await pane.redraw({ ...props, bodyColumns: 61 })
  expect(await shownTab()).toBe('needsYou')
  await clock.settle()
  expect(await shownTab()).toBe('needsYou')
})

test('a desktop pane whose return could not be saved still shows the tab the person picks next', async ($, on) => {
  let refused = 0
  let isRefusing = false
  on('state.set', { plugin: 'inbox', key: 'ui' } as const, (_$, e, next) => {
    if (!isRefusing) return next(e)
    refused += 1
    return { deny: 'refused' }
  })
  const { clock, pane, props, shownTab } = await desktopPaneOnStatus($, on)
  await clock.advance(TAB_KEPT_MS)
  isRefusing = true
  await pane.redraw({ ...props, bodyColumns: 61 })
  await clock.settle()
  isRefusing = false
  expect(refused).toBeGreaterThan(0)
  await pane.post({ tab: 'overview' }, { in: 'tabs' })
  await clock.settle()
  expect(await shownTab()).toBe('overview')
})

test('a desktop pane that comes back with no drawing of its own moves to Asks at its first post', async ($, on) => {
  const { clock, pane, shownTab } = await desktopPaneOnStatus($, on)
  await clock.advance(TAB_KEPT_MS)
  await pane.post({ isInSight: true }, { in: 'sight' })
  await clock.settle()
  expect(await shownTab()).toBe('needsYou')
})

test('a desktop pane that stays in sight, or comes back within a minute, keeps the Status page', async ($, on) => {
  const { clock, pane, props, shownTab } = await desktopPaneOnStatus($, on)
  await watchFor(pane, clock, 2 * TAB_KEPT_MS)
  await clock.advance(TAB_KEPT_MS - 1)
  await pane.redraw({ ...props, bodyColumns: 61 })
  await clock.settle()
  expect(await shownTab()).toBe('overview')
})

test('a desktop pane in view while the Mac sleeps keeps the Status page once it wakes', async ($, on) => {
  let awake = Promise.resolve()
  let wake = () => {}
  on('clock.every', { ms: SIGHT_POST_MS }, async (_$, e, next) => {
    const tick = await next(e)
    await awake
    return tick
  })
  const { clock, pane, props, shownTab } = await desktopPaneOnStatus($, on)
  await watchFor(pane, clock, TAB_KEPT_MS)
  awake = new Promise(resolve => {
    wake = resolve
  })
  await clock.set(clock.now() + 60 * TAB_KEPT_MS)
  wake()
  await clock.settle()
  await pane.redraw({ ...props, bodyColumns: 61 })
  await clock.settle()
  expect(await shownTab()).toBe('overview')
  await clock.advance(SIGHT_POST_MS)
  await pane.post({ isInSight: true }, { in: 'sight' })
  await clock.settle()
  expect(await shownTab()).toBe('overview')
})

test('a tab the person picks on a desktop pane that came back stays when the late post arrives', async ($, on) => {
  const { clock, pane, shownTab } = await desktopPaneOnStatus($, on)
  await clock.advance(TAB_KEPT_MS)
  await pane.post({ tab: 'findings' }, { in: 'tabs' })
  await pane.post({ isInSight: true }, { in: 'sight' })
  await clock.settle()
  expect(await shownTab()).toBe('findings')
})

test('a mod that loads again under an open pane keeps the Status page the person has in view', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.stored.set('p:/tmp/project', JSON.stringify(SAVED_SESSION))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  w.paneState = { isShown: true, isFocused: true }
  await $.command.run({ command: 'inbox', args: '' } as never)
  const pane = await $.ui.mount(PANE)
  await clock.settle()
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  await pane.press({ key: 'tab-overview' })
  await clock.advance(2 * TAB_KEPT_MS)
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(await pane.find({ key: 'answer-i1-0' })).toBeUndefined()
})
