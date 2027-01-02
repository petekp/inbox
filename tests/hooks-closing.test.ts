import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { PRESS_POLL_MS } from '../core/remote/herdr-app'
import { pressFileText } from '../core/remote/herdr-press-write'
import { FOLD_QUIET_MS, NO_HOLDS, PRESS_GUARD_MS, QUEUED_AFTER_MS, SETTLED_MS } from '../core/view/timing'
import { w, arrive, world } from './hooks-world'
import { click, BAND, PANE, selectRow } from './hooks-helpers'
import type { LinksProps } from '../hooks/pane/links-client'

test('Claude closes an item or finding that no longer applies, by the id it reads beside the prompt', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({
    answer: 'Plan ready. 1. Node or Python? 2. Call it greet?',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.settle()
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'README is stale',
    detail: 'It names the old command.',
  })
  const told = await $.prompt.submit({ text: 'where are we?', wait: false, origin: { kind: 'composer' } })
  expect(told.context?.join('\n')).toContain('- (2) "Name the command greet?" (close id: i2)')
  expect(told.context?.join('\n')).toContain('- issue: README is stale (close id: f3)')

  const close = (input: Record<string, string>) => $.tool.call({ tool: 'mcp__inbox__close', ...input } as never)
  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount(PANE)
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })

  await pane.press({ key: 'tab-findings' })
  await pane.press({ key: 'discuss-f3' })
  await clock.settle()
  expect(w.sent.at(-1)).toContain("Let's talk through this finding you recorded")
  expect(await pane.find({ text: /Discussing…/ })).toBeDefined()
  expect((await pane.find({ key: 'discuss-f3-key' }))?.props.label).toBe('Discuss')
  expect(await band.find({ text: /Finds 1/ })).toBeDefined()
  await pane.press({ key: 'tab-needsYou' })
  w.submitAnswer = 'hold'
  w.inFlight.push(pane.press({ key: 'explain-i1-key' }))
  await clock.settle()
  await clock.advance(QUEUED_AFTER_MS)
  expect(await pane.find({ text: /^Queued:\sExplain$/ })).toBeDefined()
  expect((await close({ id: 'i1', answer: 'Deno' })).result).toBe(
    'Closed "Use Node or Python?". The user sees it in the /inbox pane with its outcome. Name it by what it says, never by its id.',
  )
  expect(await pane.find({ key: 'row-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'settled-i1' })).toBeDefined()
  expect(await pane.find({ text: /↳ Deno$/ })).toBeDefined()
  expect((await close({ id: 'i2', reason: 'no longer applies' })).result).toBe(
    'Closed "Name the command greet?". The user sees it in the /inbox pane with its outcome. Name it by what it says, never by its id.',
  )
  expect((await close({ id: 'f3', reason: 'kept open' })).result).toBe(
    'Not closed: the reason says it stays open. To keep it open, make no close call.',
  )
  expect((await close({ id: 'f3', reason: 'fixed' })).result).toBe(
    'Closed the finding "README is stale". Name it by what it says, never by its id.',
  )
  expect((await close({ id: 'i9', reason: 'done' })).result).toContain(
    'Not closed: no open item or finding has the id i9.',
  )
  expect((await close({ id: 'i1', reason: 'again' })).result).toBe('Already closed: the user answered it (Deno).')
  expect((await close({ id: 'i2', reason: 'again' })).result).toBe('Already closed: you closed it earlier.')
  expect((await close({ id: 'f3', reason: 'fixed again' })).result).toBe('Already closed: you closed it earlier.')

  const settledText = async () => (await pane.find({ key: 'settled-i2' }))?.text
  expect(await settledText()).toMatch(/Closed by Claude: no longer applies/)
  expect((await close({ id: 'i2', answer: 'Call it hello' })).result).toBe(
    'Closed "Name the command greet?" with the user\'s answer, in place of your earlier reason. Name it by what it says, never by its id.',
  )
  await clock.settle()
  expect(await settledText()).toMatch(/Call it hello/)
  expect(await settledText()).not.toMatch(/no longer applies/)

  await clock.advance(9000)
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
  expect(await pane.find({ text: /↳ Deno$/ })).toBeUndefined()

  await pane.press({ key: 'tab-findings' })
  expect(await pane.find({ key: 'row-f3' })).toBeUndefined()
  expect(await pane.find({ text: 'Nothing spotted yet' })).toBeDefined()
  await arrive($)
})

test('in the terminal, a question Claude closes keeps the blank line above its title when it was open, and gains none when it was folded', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({
    answer: 'Plan ready. 1. Node or Python? 2. Call it greet?',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  const close = (id: string) => $.tool.call({ tool: 'mcp__inbox__close', id, reason: 'no longer applies' } as never)
  const blankLineAbove = '│\n├─'
  const textOf = async (key: string) => (await pane.find({ key }))?.text

  expect(await textOf('row-i1')).toContain(blankLineAbove)
  expect(await textOf('row-i2')).not.toContain('│\n')
  await close('i2')
  await clock.settle()
  expect(await textOf('settled-i2')).toContain('Name the command greet?')
  expect(await textOf('settled-i2')).not.toContain('│\n')
  await close('i1')
  await clock.settle()
  expect(await textOf('settled-i1')).toContain(blankLineAbove)
})

test('in the terminal, a folded question dismissed in the Herdr app offers Undo and gains no blank line above its title', async ($, on) => {
  const now = 1_000_000
  const clock = mock.clock(on, { now })
  world($, on, [], { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: '/app', HOME: '/home/person' })
  w.paneState = { isShown: true, isFocused: true }
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Ship it?', options: ['yes', 'no'] })
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Call it greet?', options: ['yes', 'no'] })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  const textOf = async (key: string) => (await pane.find({ key }))?.text

  expect(await textOf('row-i2')).toContain('Call it greet?')
  expect(await textOf('row-i2')).not.toContain('│\n')
  const pressedAt = now + PRESS_POLL_MS
  const press = pressFileText(`${pressedAt}-a-1`, pressedAt, { action: 'dismiss', id: 'i2' }, NO_HOLDS)
  w.written[`/app/inbox/presses/session-1/${pressedAt}-a-1.json`] = press
  await clock.advance(PRESS_POLL_MS)
  await clock.settle()
  expect(await textOf('settled-i2')).toContain('Undo')
  expect(await textOf('settled-i2')).not.toContain('│\n')
})

test('Dismiss settles a question in place with Undo, which brings it back open and selected, a second close reaches Claude too, the row leaves the list when Undo ends but waits while the person presses on the list, and a message typed while Undo lasts folds the row when Undo ends', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  const start = () => $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const prompt = async (text: string) =>
    (await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })).context?.join('\n') ?? ''
  const closedLine = '- "Use Node or Python?" → dismissed by the user.'

  await start()
  await prompt('add a greeting cli')
  await $.turn.complete({
    answer: 'Plan ready. 1. Node or Python? 2. Call it greet?',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.settle()
  const pane = await $.ui.mount(PANE)

  await pane.press({ key: 'dismiss-i1' })
  expect(await pane.find({ key: 'settled-i1' })).toBeDefined()
  expect(await pane.find({ text: /Dismissed$/ })).toBeDefined()
  expect(await pane.find({ key: 'explain-i2-key' })).toBeDefined()
  expect((await pane.find({ key: 'dismiss-i2' }))?.props.dimColor).toBe(true)
  expect(await prompt('carry on')).toContain(closedLine)
  await start()
  await clock.settle()
  expect(await pane.find({ key: 'settled-i1' })).toBeDefined()
  await selectRow(pane, 'i2')
  await pane.press({ key: 'undo-i1' })
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  expect(await pane.find({ key: 'answer-i1-1' })).toBeDefined()
  await clock.advance(100)
  expect((await pane.find({ key: 'dismiss-i1' }))?.props.dimColor).toBe(true)
  await pane.press({ key: 'dismiss-i1' })
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
  await pane.press({ key: 'dismiss-i1-key' })
  expect(await pane.find({ key: 'settled-i1' })).toBeDefined()
  expect(await prompt('and now?')).toContain(closedLine)
  expect((await pane.find({ key: 'last-undo-key' }))?.props.hotkey).toBe('u')
  await pane.press({ key: 'last-undo-key' })
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
  await clock.advance(500)
  expect((await pane.find({ key: 'dismiss-i1' }))?.props.dimColor).toBeUndefined()
  await pane.press({ key: 'dismiss-i1' })
  expect(await pane.find({ key: 'settled-i1' })).toBeDefined()
  await clock.advance(SETTLED_MS - 100)
  await pane.press({ key: 'next' })
  await clock.advance(200)
  expect(await pane.find({ key: 'settled-i1' })).toBeDefined()
  expect(await pane.find({ key: 'undo-i1' })).toBeUndefined()
  await clock.advance(FOLD_QUIET_MS)
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'row-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'explain-i2-key' })).toBeDefined()

  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'dismiss-i2' })
  await clock.advance(100)
  await prompt('what else?')
  expect(await pane.find({ key: 'settled-i2' })).toBeDefined()
  expect(await pane.find({ key: 'undo-i2' })).toBeDefined()
  await clock.advance(SETTLED_MS)
  expect(await pane.find({ key: 'settled-i2' })).toBeUndefined()
  expect(await pane.find({ key: 'row-i2' })).toBeUndefined()
})

test('Undo draws its row open and selected in the first draw that lists it, before the controller reads the view', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount(PANE)

  await pane.press({ key: 'dismiss-i1' })
  await clock.advance(PRESS_GUARD_MS)
  expect(await pane.find({ key: 'explain-i2-key' })).toBeDefined()
  let release = () => {}
  const held = new Promise<void>(resolve => (release = resolve))
  let reached = () => {}
  const isSaving = new Promise<void>(resolve => (reached = resolve))
  w.storeSetHold = async key => {
    if (!key.startsWith('s:')) return
    reached()
    await held
  }
  const undo = pane.press({ key: 'undo-i1' })
  await isSaving
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  expect(await pane.find({ key: 'explain-i2-key' })).toBeUndefined()
  w.storeSetHold = undefined
  release()
  await undo
  await clock.settle()
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  expect(await pane.find({ key: 'explain-i2-key' })).toBeUndefined()
})

test('an Explain under way on the tab keeps a closed row in place past its fold time, until the agent answers', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount(PANE)

  await pane.press({ key: 'dismiss-i1' })
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'explain-i2-key' })
  await clock.settle()
  expect(await pane.find({ text: /Explaining…/ })).toBeDefined()
  await clock.advance(SETTLED_MS + FOLD_QUIET_MS)
  expect(await pane.find({ key: 'settled-i1' })).toBeDefined()

  const message = w.sent.at(-1)
  if (!message) throw new Error('Explain did not send a message')
  expect(message).toContain('Name the command greet?')
  await $.turn.start({ text: message, turnId: 't2' })
  await $.turn.complete({ answer: 'Node is simpler.', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
})

test('on desktop, a row dismissed with Undo keeps its title and links Clients drawn at zero height with the open row’s props until Undo ends, so Undo shows the same instances again', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.surfaces = ['desktop']
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Node or Python?', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 69 } })
  const clientProps = async (key: string) => (await pane.find({ key }))?.props.props
  const openTitle = await clientProps('collapse-i1')
  const openLinks = await clientProps('links-i1')
  const links = openLinks as LinksProps
  const dismissAt = links.links
    .slice(
      0,
      links.links.findIndex(l => l.key === 'dismiss-i1'),
    )
    .reduce((x, l) => x + l.width + links.gap, 0)
  await clock.advance(PRESS_GUARD_MS)
  const dismiss = async () => {
    await click(pane, { x: dismissAt, y: 0, in: 'links-i1' })
    await clock.settle()
  }

  await dismiss()
  expect(await pane.find({ key: 'settled-i1' })).toBeDefined()
  expect((await pane.find({ key: 'held-i1' }))?.props).toMatchObject({ height: 0, overflow: 'hidden' })
  expect(await clientProps('collapse-i1')).toEqual(openTitle)
  expect(await clientProps('links-i1')).toEqual(openLinks)

  await click(pane, { x: 1, y: 1, in: 'undo-i1' })
  await clock.settle()
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'held-i1' })).toBeUndefined()
  expect(await clientProps('collapse-i1')).toMatchObject({ title: 'Use Node or Python?', isOverCopy: false })

  await clock.advance(PRESS_GUARD_MS)
  await dismiss()
  await clock.advance(SETTLED_MS + FOLD_QUIET_MS)
  expect(await pane.find({ key: 'undo-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'collapse-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'links-i1' })).toBeUndefined()
  await arrive($)
})
