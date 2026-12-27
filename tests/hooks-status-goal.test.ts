import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Engine } from 'claude-code/testing'
import { w, world } from './hooks-world'
import { PANE, replyField, replyKey } from './hooks-helpers'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { NO_GOAL_TEXT } from '../core/view/status-goal-page'
import { lookOf, paletteFor } from '../hooks/pane/palettes'

const INFERRING = [
  'HEAD: Pilot | Shipping the pilot',
  'NEW: working | Fixes | built',
  'NEW: queued | Announcement | not started',
  'GOAL: Pilot ready to announce | done Fixes built; queued Announced',
].join('\n')

const MET = INFERRING.replace('queued Announced', 'done Announced')

async function statusShown($: Engine, on: On, reply = INFERRING, theme = '') {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.theme = theme
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply = reply
  on('ui.focus', () => ({}))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'get the pilot ready to announce', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Fixes built.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  return { clock, pane }
}

test('a goal the Status call writes shows at once under the Goal heading with its open milestones, then its finished one, and no word beside them, Edit and Remove draw at the right end of the heading row, the head draws as its Now line, and nothing is sent', async ($, on) => {
  const { pane } = await statusShown($, on)

  expect((await pane.find({ key: 'goal-heading' }))?.text).toMatch(/^Goal ─+e: Edit · r: Remove$/)
  expect((await pane.find({ key: 'type-goal-goal' }))?.text).toBe('e: Edit')
  expect((await pane.find({ key: 'remove-goal-goal' }))?.text).toBe('r: Remove')
  expect((await pane.find({ key: 'goal-text' }))?.text).toBe('Pilot ready to announce')
  expect((await pane.find({ key: 'goal-m2-name' }))?.text).toBe('Announced')
  expect((await pane.find({ key: 'status-m1-name' }))?.text).toBe('Fixes built')
  expect((await pane.find({ key: 'goal-now' }))?.text).toBe('Now: Shipping the pilot')
  expect(await pane.find({ key: 'status-head' })).toBeUndefined()
  expect(w.sent).toEqual([])
})

test('on desktop, the goal’s progress bar lays five equal slots across the line, fills one for each milestone and says how many are done', async ($, on) => {
  const { clock } = await statusShown($, on)
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()
  const slots = (await desktop.findAll({ type: 'Box' })).filter(n => n.key?.startsWith('goal-segment-'))

  expect(slots.map(s => (s.props as { flexGrow?: number }).flexGrow)).toEqual([1, 1, 1, 1, 1])
  expect(slots.map(s => s.children.length)).toEqual([1, 1, 0, 0, 0])
  const said = (await desktop.findAll({ type: 'Svg' })).map(s => (s.props as { alt?: string }).alt)
  expect(said).toContain('1 of 2 milestones done')
})

test('a met goal hangs a ✓ beside Goal met, names its finished milestones in one line that takes no press once a look has shown them, and draws the head in its own section', async ($, on) => {
  const { clock, pane } = await statusShown($, on, MET)
  await pane.press({ key: 'fold-status-finished-work' })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await pane.press({ key: 'tab-key-needsYou' })
  await clock.settle()
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()

  expect((await pane.find({ key: 'goal-heading' }))?.text).toMatch(/^✓\s*Goal met ─+/)
  expect((await pane.find({ key: 'goal-text' }))?.text).toBe('Pilot ready to announce')
  expect(await pane.find({ key: 'goal-now' })).toBeUndefined()
  expect((await pane.find({ key: 'status-head' }))?.text).toContain('Shipping the pilot')
  for (const look of [pane, desktop]) {
    expect(await look.find({ text: /Fixes built, Announced/ })).toBeDefined()
    expect(await look.find({ key: 'goal-m1-name' })).toBeUndefined()
    expect((await look.findAll({})).some(n => /^(fold-status|toggle-fold)-/.test(n.key ?? ''))).toBe(false)
  }
})

test('Remove goal leaves the Goal heading with the line that says no goal is set and offers Undo, which brings the goal back, then Set a goal, which opens an empty goal field that sets the typed goal and waits for its milestones', async ($, on) => {
  const { clock, pane } = await statusShown($, on)

  await pane.press({ key: 'remove-goal-goal-key' })
  await clock.settle()
  expect(await pane.find({ key: 'goal-text' })).toBeUndefined()
  expect((await pane.find({ key: 'goal-heading' }))?.text).toMatch(/^Goal ─+u: Undo · s: Set a goal$/)
  expect((await pane.find({ key: 'goal-none' }))?.text).toBe(NO_GOAL_TEXT)
  expect(await pane.find({ key: 'status-head' })).toBeDefined()
  expect((await pane.find({ key: 'restore-goal-goal' }))?.text).toBe('u: Undo')
  const hotkeys = (await pane.findAll({ type: 'Button' })).flatMap(b => (b.props.hotkey ? [b.props.hotkey] : []))
  expect(hotkeys.filter(k => k === 'u')).toHaveLength(1)
  await pane.press({ key: 'restore-goal-goal-key' })
  await clock.settle()
  expect((await pane.find({ key: 'goal-m2-name' }))?.text).toBe('Announced')
  await pane.press({ key: 'remove-goal-goal-key' })
  await clock.settle()
  expect((await pane.find({ key: 'type-goal-goal' }))?.text).toBe('s: Set a goal')

  await pane.press({ key: 'type-goal-goal-key' })
  await clock.settle()
  expect(await replyField(pane, 'goal')).toBeDefined()
  expect(await pane.find({ key: 'type-goal-goal' })).toBeUndefined()
  await pane.input({ key: await replyKey(pane, 'goal'), text: 'Pilot live for every team' })
  await clock.settle()
  expect(await replyField(pane, 'goal')).toBeUndefined()
  expect((await pane.find({ key: 'goal-text' }))?.text).toBe('Pilot live for every team')
  expect(w.sent).toEqual([])
})

test('in a narrow pane the goal’s buttons wrap under its heading’s rule, at the right edge, with nothing cut', async ($, on) => {
  const { clock, pane } = await statusShown($, on)
  await pane.unmount()
  const narrow = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 24 } })
  await narrow.press({ key: 'tab-key-overview' })
  await clock.settle()

  expect((await narrow.find({ key: 'goal-heading-title' }))?.text).toMatch(/^Goal ─+$/)
  expect((await narrow.find({ key: 'goal-heading-keys' }))?.text).toMatch(/Edit · (r: )?Remove$/)
  expect(await narrow.find({ key: 'goal-heading' })).toBeUndefined()
})

test('the goal’s Edit opens the field with the goal in it in place of the goal’s text and its bar, leaves the heading as Goal and gives the field the keys, and Cancel closes it and brings back the goal and its bar', async ($, on) => {
  const { clock, pane } = await statusShown($, on)

  await pane.press({ key: 'type-goal-goal-key' })
  await clock.settle()
  expect(await replyField(pane, 'goal')).toMatchObject({ props: { value: 'Pilot ready to announce' } })
  expect(w.paneOpens.at(-1)).toMatchObject({ id: 'inbox', focus: true })
  expect(w.paneOpens.at(-1)?.closeOnEscape).toBeUndefined()
  expect(await pane.find({ key: 'goal-text' })).toBeUndefined()
  expect(await pane.find({ key: 'goal-bar' })).toBeUndefined()
  expect(await pane.find({ key: 'type-goal-goal' })).toBeUndefined()
  expect((await pane.find({ key: 'goal-heading-title' }))?.text).toMatch(/^Goal ─+$/)
  await pane.press({ key: 'cancel-goal' })
  await clock.settle()
  expect(await replyField(pane, 'goal')).toBeUndefined()
  expect(await pane.find({ key: 'goal-bar' })).toBeDefined()
  expect((await pane.find({ key: 'goal-text' }))?.text).toBe('Pilot ready to announce')
})

test('Set a goal on the empty Status page sets the typed goal before any Status call', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()

  expect((await pane.find({ key: 'type-goal-goal' }))?.text).toBe('s: Set a goal')
  await pane.press({ key: 'type-goal-goal-key' })
  await clock.settle()
  await pane.input({ key: await replyKey(pane, 'goal'), text: 'Greeting CLI on npm' })
  await clock.settle()
  expect((await pane.find({ key: 'goal-text' }))?.text).toBe('Greeting CLI on npm')
})

test('the Prev line under the selected goal takes the faint color that reads on the selection', async ($, on) => {
  const { clock, pane } = await statusShown($, on, MET, 'dark')
  w.statusReply = 'GOAL: Pilot running for every team | working Rollout started; queued Rollout finished'
  await $.prompt.submit({ text: 'now roll it out', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Rollout started.', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()

  const prev = (await pane.find({ key: 'goal-was' }))?.children[0] as { props: { color?: string } } | undefined
  const { faint, selectionFaint } = paletteFor('dark', lookOf('terminal'))
  expect(selectionFaint).not.toBe(faint)
  expect(prev?.props.color).toBe(selectionFaint)
})
