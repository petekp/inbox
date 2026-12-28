import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Engine, Mounted } from 'claude-code/testing'
import { w, world } from './hooks-world'
import { PANE, replyField, replyKey } from './hooks-helpers'
import { NO_GOAL_TEXT } from '../core/view/status-goal-page'
import { lookOf, paletteFor } from '../hooks/pane/palettes'

const INFERRING = [
  'HEAD: Pilot | Shipping the pilot',
  'NEW: working | Fixes | built',
  'NEW: queued | Announcement | not started',
  'GOAL: Pilot ready to announce | done Fixes built; queued Announced',
].join('\n')

const selectGoal = async (pane: Pick<Mounted, 'find' | 'press'>, clock: { settle(): Promise<void> }) => {
  for (let n = 0; n < 9 && !(await pane.find({ key: 'type-goal-goal-key' })); n++) {
    await pane.press({ key: 'previous' })
    await clock.settle()
  }
}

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
  await selectGoal(pane, clock)
  return { clock, pane }
}

test('a goal the Status call writes shows at once under the Goal heading with its open steps, then a fold that counts its finished ones, Edit and Remove draw at the right end of the heading row, and nothing is sent', async ($, on) => {
  const { pane } = await statusShown($, on)

  expect((await pane.find({ key: 'goal-heading' }))?.text).toMatch(/^Goal ─+e: Edit · r: Remove$/)
  expect((await pane.find({ key: 'type-goal-goal' }))?.text).toBe('e: Edit')
  expect((await pane.find({ key: 'remove-goal-goal' }))?.text).toBe('r: Remove')
  expect((await pane.find({ key: 'goal-text' }))?.text).toBe('Pilot ready to announce')
  expect((await pane.find({ key: 'status-m2-name' }))?.text).toBe('Announced')
  expect(await pane.find({ key: 'status-m1' })).toBeUndefined()
  expect((await pane.find({ key: 'fold-status-steps-done' }))?.text).toMatch(/^1 done\s›$/)
  expect(w.sent).toEqual([])
})

test('on desktop, the goal’s progress bar lays five equal slots across the line, fills one for each finished step and says how many are done', async ($, on) => {
  const { clock } = await statusShown($, on)
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()
  const slots = (await desktop.findAll({ type: 'Box' })).filter(n => n.key?.startsWith('goal-segment-'))

  expect(slots.map(s => (s.props as { flexGrow?: number }).flexGrow)).toEqual([1, 1, 1, 1, 1])
  expect(slots.map(s => s.children.length)).toEqual([1, 1, 0, 0, 0])
  const said = (await desktop.findAll({ type: 'Svg' })).map(s => (s.props as { alt?: string }).alt)
  expect(said).toContain('1 of 2 steps done')
})

test('a met goal hangs a ✓ beside Goal met and draws no step and no fold of finished ones, in the terminal and on desktop', async ($, on) => {
  const { clock, pane } = await statusShown($, on, MET)
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()

  expect((await pane.find({ key: 'goal-heading' }))?.text).toMatch(/^✓\s*Goal met ─+/)
  for (const look of [pane, desktop]) {
    expect((await look.find({ key: 'goal-text' }))?.text).toBe('Pilot ready to announce')
    expect(await look.find({ key: 'status-m1' })).toBeUndefined()
    expect(await look.find({ key: 'fold-status-steps-done' })).toBeUndefined()
  }
})

test('Remove goal leaves the Goal heading with the line that says no goal is set and offers Undo, which brings the goal back, then Set a goal, which opens an empty goal field that sets the typed goal and waits for its steps', async ($, on) => {
  const { clock, pane } = await statusShown($, on)

  await pane.press({ key: 'remove-goal-goal-key' })
  await clock.settle()
  expect(await pane.find({ key: 'goal-text' })).toBeUndefined()
  expect((await pane.find({ key: 'goal-heading' }))?.text).toMatch(/^Goal ─+u: Undo · s: Set a goal$/)
  expect((await pane.find({ key: 'goal-none' }))?.text).toBe(NO_GOAL_TEXT)
  expect(await pane.find({ key: 'status-m2' })).toBeUndefined()
  expect((await pane.find({ key: 'restore-goal-goal' }))?.text).toBe('u: Undo')
  const hotkeys = (await pane.findAll({ type: 'Button' })).flatMap(b => (b.props.hotkey ? [b.props.hotkey] : []))
  expect(hotkeys.filter(k => k === 'u')).toHaveLength(1)
  await pane.press({ key: 'restore-goal-goal-key' })
  await clock.settle()
  expect((await pane.find({ key: 'status-m2-name' }))?.text).toBe('Announced')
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
  await selectGoal(pane, clock)

  const prev = (await pane.find({ key: 'goal-was' }))?.children[0] as { props: { color?: string } } | undefined
  const { faint, selectionFaint } = paletteFor('dark', lookOf('terminal'))
  expect(selectionFaint).not.toBe(faint)
  expect(prev?.props.color).toBe(selectionFaint)
})
