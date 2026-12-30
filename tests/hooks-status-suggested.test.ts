import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Engine } from 'claude-code/testing'
import { w, world } from './hooks-world'
import { PANE, replyField, replyKey } from './hooks-helpers'
import { SETTLED_MS } from '../core/view/timing'
import { suggestionId } from '../core/view/suggested-goals'

const ERRORS = 'Import errors name the bad row'
const GUIDE = 'Import guide matches the new flow'
const SUGGESTING = [
  'HEAD: Import | Import shipped',
  'NEW: done | Import | shipped',
  `SUGGEST: ${ERRORS} | Three files failed today with no row number | Add the row number; Test a bad file`,
  `SUGGEST: ${GUIDE} | The guide still shows the old button | Update the steps; Replace the picture`,
].join('\n')

async function suggested($: Engine, on: On, surface: 'terminal' | 'desktop' = 'terminal', reply = SUGGESTING) {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply = reply
  on('ui.focus', () => ({}))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'ship the import', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Import shipped.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface })
  await pane.press({ key: surface === 'terminal' ? 'tab-key-overview' : 'tab-overview' })
  await clock.settle()
  const text = async (key: string) => (await pane.find({ key }))?.text
  return { clock, pane, text }
}

test('with no goal, the Status leads with the best suggestion, its evidence and its steps, then the rest under Or, in the terminal and on desktop', async ($, on) => {
  const { pane, text, clock } = await suggested($, on)
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()

  for (const look of [pane, desktop]) {
    expect((await look.find({ key: 'suggested-goal' }))?.text).toBe(ERRORS)
    expect((await look.find({ key: 'suggested-evidence' }))?.text).toBe('Three files failed today with no row number')
    expect((await look.find({ key: 'suggested-step-0-text' }))?.text).toBe('Add the row number')
    expect(await look.find({ key: 'goal-none' })).toBeUndefined()
  }
  expect(await text(`status-${suggestionId(GUIDE)}`)).toContain(GUIDE)
  expect(w.sent).toEqual([])
})

test('Start this sets the goal with its first step under way and tells the agent once its hold ends, and Undo then takes it off and tells the agent', async ($, on) => {
  const { pane, text, clock } = await suggested($, on)

  await pane.press({ key: `start-goal-${suggestionId(ERRORS)}` })
  await clock.settle()
  expect(await text('goal-text')).toBe(ERRORS)
  expect(await text('undo-goal')).toBe('u: Undo')
  expect(w.sent).toEqual([])
  await clock.advance(SETTLED_MS)
  await clock.settle()
  expect(w.sent).toHaveLength(1)
  expect(w.sent[0]).toContain(ERRORS)

  await pane.press({ key: 'undo-goal-key' })
  await clock.settle()
  expect(await text('goal-text')).toBeUndefined()
  expect(await text('suggested-goal')).toBe(ERRORS)
  expect(w.sent).toHaveLength(2)
  expect(w.sent[1]).toContain(ERRORS)
})

test('another goal typed over the one just started tells the agent of the change', async ($, on) => {
  const { pane, text, clock } = await suggested($, on)

  await pane.press({ key: `start-goal-${suggestionId(ERRORS)}` })
  await clock.settle()
  await clock.advance(SETTLED_MS)
  await clock.settle()
  await pane.press({ key: 'type-goal-goal-key' })
  await clock.settle()
  await pane.input({ key: await replyKey(pane, 'goal'), text: 'Large files import in a minute' })
  await clock.settle()

  expect(await text('goal-text')).toBe('Large files import in a minute')
  expect(w.sent).toHaveLength(2)
  expect(w.sent[1]).toContain(ERRORS)
  expect(w.sent[1]).toContain('Large files import in a minute')
})

test('Undo while the message is still held sends nothing', async ($, on) => {
  const { pane, text, clock } = await suggested($, on)

  await pane.press({ key: `start-goal-${suggestionId(ERRORS)}` })
  await clock.settle()
  await pane.press({ key: 'undo-goal-key' })
  await clock.settle()
  await clock.advance(SETTLED_MS)
  await clock.settle()

  expect(await text('suggested-goal')).toBe(ERRORS)
  expect(w.sent).toEqual([])
})

test('a press on another suggestion leads the page with it, and Edit opens the goal field in its place with its words, over its evidence', async ($, on) => {
  const { pane, text, clock } = await suggested($, on)

  await pane.press({ key: `fold-status-${suggestionId(GUIDE)}` })
  await clock.settle()
  expect(await text('suggested-goal')).toBe(GUIDE)
  expect(await text(`fold-status-${suggestionId(ERRORS)}`)).toContain(ERRORS)
  await pane.press({ key: `type-goal-${suggestionId(GUIDE)}` })
  await clock.settle()
  expect(await replyField(pane, 'goal')).toMatchObject({ props: { value: GUIDE } })
  expect(await text('suggested-goal')).toBeUndefined()
  expect(await text('suggested-evidence')).toBeDefined()
  expect(await pane.find({ key: `start-goal-${suggestionId(GUIDE)}` })).toBeUndefined()
  expect(await pane.find({ key: 'type-goal-suggest-something-else' })).toBeDefined()

  await pane.press({ key: `fold-status-${suggestionId(ERRORS)}` })
  await clock.settle()
  expect(await text('suggested-goal')).toBe(ERRORS)
  expect(await replyField(pane, 'goal')).toBeUndefined()
  await pane.press({ key: `type-goal-${suggestionId(ERRORS)}` })
  await clock.settle()
  expect(await replyField(pane, 'goal')).toMatchObject({ props: { value: ERRORS } })
  await pane.input({ key: await replyKey(pane, 'goal'), text: 'The guide covers every screen' })
  await clock.settle()
  expect(await text('goal-text')).toBe('The guide covers every screen')
  expect(w.sent).toEqual([])
})

test('Something else… opens an empty goal field, and with one suggestion no Or is drawn', async ($, on) => {
  const { pane, clock } = await suggested($, on, 'terminal', SUGGESTING.split('\n').slice(0, 3).join('\n'))

  expect((await pane.find({ key: 'suggested-goal' }))?.text).toBe(ERRORS)
  expect(await pane.find({ key: 'suggested-others-heading' })).toBeUndefined()
  await pane.press({ key: 'type-goal-suggest-something-else' })
  await clock.settle()
  const field = await replyField(pane, 'goal')
  expect(field).toBeDefined()
  expect(field?.props.value).toBeUndefined()
})
