import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { FoldProps } from '../hooks/pane/fold-client'
import type { LinksProps } from '../hooks/pane/links-client'
import type { RowProps } from '../hooks/pane/row-client'
import type { TabsProps } from '../hooks/pane/tabs-client'
import { FOLD_QUIET_MS, PRESS_GUARD_MS, QUEUED_AFTER_MS, SETTLED_MS } from '../core/view/timing'
import { LEDGER_REPLY, w, arrive, world } from './hooks-world'
import { click, PANE } from './hooks-helpers'
import { sendDraft } from '../hooks/mod/mod-pane-input'

test('the desktop task keeps help before Done, puts Try again first when its send fails, and keeps Undo’s place after Done once Undo ends while its message is on its way', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.ledgerReply = ['NEW: do | - | Run the load script | - | -', 'HELP: new 1 | run | ./load.sh | load script'].join(
    '\n',
  )
  w.surfaces = ['desktop']
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'load the data', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Run ./load.sh.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 69 } })
  const actions = async () =>
    (await pane.findAll({ type: 'Button' })).filter(b => /^(retry|help|done)-i1/.test(b.key ?? '')).map(b => b.key)
  expect(await actions()).toEqual(['help-i1-0', 'done-i1'])
  w.submitAnswer = { drop: 'blocked' }
  await pane.press({ key: 'help-i1-0' })
  await clock.advance(SETTLED_MS)
  expect(await actions()).toEqual(['retry-i1', 'help-i1-0', 'done-i1'])
  expect(await pane.find({ text: /Not sent/ })).toBeDefined()

  w.submitAnswer = 'enter'
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'done-i1' })
  await clock.settle()
  const undoPlace = async () => {
    const place = await pane.find({ key: 'undo-place-i1' })
    return place && { width: place.props.width, height: place.props.height }
  }
  const whileUndoLasts = await undoPlace()
  expect(whileUndoLasts).toBeDefined()
  expect(await pane.find({ key: 'undo-i1' })).toBeDefined()
  w.submitAnswer = 'hold'
  await clock.advance(SETTLED_MS)
  await clock.advance(QUEUED_AFTER_MS)
  expect(await pane.find({ key: 'settled-i1' })).toBeDefined()
  expect(await pane.find({ key: 'undo-i1' })).toBeUndefined()
  expect(await undoPlace()).toEqual(whileUndoLasts)
  await arrive($)
})

test('the desktop pane draws each action as one button and the tabs as one click region, with no keys and no close button of its own', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.surfaces = ['desktop']
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Node or Python?', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  await clock.advance(3 * 60_000)

  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 36 } })
  const buttons = await pane.findAll({ type: 'Button' })
  expect(buttons.filter(b => b.props.hotkey !== undefined || String(b.props.label).startsWith(': '))).toEqual([])
  expect(buttons.map(b => b.key ?? '').filter(k => /-key$|^tab-key-|^next$|^previous$/.test(k))).toEqual([])
  expect(buttons.map(b => b.key ?? '').filter(k => k.startsWith('tab-'))).toEqual([])
  const recommended = await pane.find({ key: 'answer-i1-0' })
  expect([recommended?.props.label, recommended?.props.variant]).toEqual(['Node (recommended)', 'primary'])
  expect((await pane.find({ key: 'select-i2' }))?.type).toBe('Client')
  expect(await pane.find({ key: 'title-i2' })).toBeUndefined()
  expect(((await pane.find({ key: 'select-i2' }))?.props.props as RowProps).side).toBe('3m')
  await pane.redraw({ ...PANE.props, bodyColumns: 26 })
  const narrowed = await pane.find({ key: 'answer-i1-0' })
  expect([narrowed?.props.label, narrowed?.props.variant]).toEqual(['Node', 'primary'])
  await pane.redraw({ ...PANE.props, bodyColumns: 69 })

  await click(pane, { x: 0, y: 0, in: 'select-i2' })
  await clock.settle()
  expect(await pane.find({ key: 'select-i2' })).toBeUndefined()
  await clock.advance(PRESS_GUARD_MS)
  const links = (await pane.find({ key: 'links-i2' }))?.props.props as LinksProps
  const explainAt = links.links
    .slice(
      0,
      links.links.findIndex(l => l.key === 'explain-i2'),
    )
    .reduce((x, l) => x + l.width + links.gap, 0)
  await click(pane, { x: explainAt, y: 0, in: 'links-i2' })
  await clock.settle()
  expect(w.sent).toHaveLength(1)
  expect(await pane.find({ text: /Explaining…/ })).toBeDefined()

  const tabBar = async () => (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
  const { tabs, gap } = await tabBar()
  expect(tabs.map(t => t.id)).toEqual(['overview', 'needsYou', 'findings', 'prs'])
  const findingsEnd = tabs[0]!.width + gap + tabs[1]!.width + gap + tabs[2]!.width
  await click(pane, { x: findingsEnd - 1, y: 1.1, in: 'tabs' })
  await clock.settle()
  expect((await tabBar()).shown).toBe('findings')
  await click(pane, { x: tabs[0]!.width, y: 1, in: 'tabs' })
  await clock.settle()
  expect((await tabBar()).shown).toBe('findings')

  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'README is stale',
    detail: 'Old.',
  })
  await $.tool.call({ tool: 'mcp__inbox__close', id: 'f3', reason: 'fixed' } as never)
  await clock.advance(9000)
  expect(await pane.find({ key: 'settled-f3' })).toBeUndefined()
  await click(pane, { x: tabs[0]!.width + gap + 1, y: 1.1, in: 'tabs' })
  await clock.settle()
  expect((await tabBar()).shown).toBe('needsYou')
  await click(pane, { x: findingsEnd - 1, y: 1.1, in: 'tabs' })
  await clock.settle()
  const fold = async () => (await pane.find({ key: 'fold-issue' }))?.props.props as FoldProps
  const closedItem = { text: /^Closed by Claude: fixed$/ } as const
  expect((await pane.find({ key: 'fold-issue' }))?.type).toBe('Client')
  expect(await pane.find(closedItem)).toBeUndefined()
  await click(pane, { x: 3, y: 0, in: 'fold-issue' })
  await clock.settle()
  expect((await fold()).isUnfolded).toBe(true)
  expect(await pane.find(closedItem)).toBeDefined()
  await pane.post({ isUnfolded: true }, { in: 'fold-issue' })
  await clock.settle()
  expect((await fold()).isUnfolded).toBe(true)
  expect(await pane.find(closedItem)).toBeDefined()

  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'Retry loop never backs off',
    detail: 'Hot.',
  })
  await clock.settle()
  expect(await pane.find({ text: 'Hot.' })).toBeDefined()

  expect(await pane.find({ key: 'close-pane' })).toBeUndefined()
})

test('on desktop, an answer’s button label too long for its row is cut with an ellipsis after its last whole word that fits', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.surfaces = ['desktop']
  w.paneState = { isShown: true, isFocused: true }
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  const option = 'Keep the second greeting and drop the first one everywhere'
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Which greeting?', options: [option, 'Both'] })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 30 } })
  const cuts: string[] = []
  for (let columns = 30; columns <= 50; columns++) {
    await pane.redraw({ ...PANE.props, bodyColumns: columns })
    const shown = String((await pane.find({ key: 'answer-i1-0' }))?.props.label ?? '')
    if (shown.endsWith('…')) cuts.push(shown.slice(0, -1))
  }

  expect(cuts.length).toBeGreaterThan(3)
  expect(cuts.filter(kept => !option.startsWith(kept) || option.charAt(kept.length) !== ' ')).toEqual([])
})

test('on desktop, the pointer moving over an open row keeps a closed row from folding without selecting that row or saving the pane, until it has been still for FOLD_QUIET_MS', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let uiWrites = 0
  on('state.set', { plugin: 'inbox', key: 'ui' } as const, (_$, e, next) => {
    uiWrites++
    return next(e)
  })
  w.surfaces = ['desktop']
  w.ledgerReply = `${LEDGER_REPLY}\nNEW: decide | 3 | Add a --shout flag? | - | no`
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Three questions.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 69 } })
  const { tabs, gap } = (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
  const startOf = (id: string) =>
    tabs
      .slice(
        0,
        tabs.findIndex(t => t.id === id),
      )
      .reduce((x, t) => x + t.width + gap, 0)
  await click(pane, { x: startOf('findings') + 1, y: 1.1, in: 'tabs' })
  await clock.settle()
  await click(pane, { x: startOf('needsYou') + 1, y: 1.1, in: 'tabs' })
  await clock.settle()
  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i2', reason: 'settled in chat' } as never)
  await clock.settle()
  expect(await pane.find({ key: 'settled-i2' })).toBeDefined()

  await clock.advance(SETTLED_MS - 100)
  const writesBefore = uiWrites
  await pane.pointer({ type: 'enter', x: 5, y: 0, in: 'select-i3' })
  await clock.settle()
  expect(uiWrites).toBe(writesBefore)
  await clock.advance(200)
  expect(await pane.find({ key: 'settled-i2' })).toBeDefined()
  expect((await pane.find({ key: 'select-i3' }))?.type).toBe('Client')
  expect(await pane.find({ key: 'answer-i1-0' })).toBeDefined()
  await clock.advance(FOLD_QUIET_MS)
  expect(await pane.find({ key: 'settled-i2' })).toBeUndefined()
})

test('on desktop, while Claude Code may hold the inbox’s messages after a stop, a row draws its links as buttons, since a press in a Client carries no act through the hold', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.surfaces = ['desktop']
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Node or Python?', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 69 } })
  expect((await pane.find({ key: 'links-i1' }))?.type).toBe('Client')

  await $.prompt.submit({ text: 'keep going', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: '', durationMs: 5, isAborted: true, turnId: 't2', reason: 'aborted' })
  await clock.settle()
  await pane.redraw({ ...PANE.props, bodyColumns: 69 })
  expect(await pane.find({ key: 'links-i1' })).toBeUndefined()
  expect((await pane.find({ key: 'explain-i1' }))?.type).toBe('Button')

  await clock.advance(PRESS_GUARD_MS)
  const sentBefore = w.sent.length
  await pane.press({ key: 'explain-i1' })
  await clock.settle()
  expect(w.sent.slice(sentBefore)).toEqual([expect.stringContaining('"Use Node or Python?"')])
})

test('on desktop, while Claude Code may hold the inbox’s messages after a stop, a press that sends nothing ends at once: a blank Send, and a repeat of a press still out', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  w.surfaces = ['desktop']
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Node or Python?', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 69 } })
  const pressed = (key: string) => {
    const press = { isEnded: false, done: Promise.resolve() }
    press.done = pane.press({ key }).then(() => {
      press.isEnded = true
    })
    return press
  }
  const endsAtOnce = async (key: string) => {
    const press = pressed(key)
    await clock.settle()
    await clock.advance(100)
    const isEnded = press.isEnded
    await clock.advance(SETTLED_MS + 2000)
    await press.done
    return isEnded
  }
  await $.prompt.submit({ text: 'keep going', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: '', durationMs: 5, isAborted: true, turnId: 't2', reason: 'aborted' })
  await clock.settle()
  await pane.redraw({ ...PANE.props, bodyColumns: 69 })
  await clock.advance(PRESS_GUARD_MS)

  await pane.press({ key: 'typekey-i1' })
  await clock.settle()
  expect(await endsAtOnce('send-i1')).toBe(true)
  await pane.press({ key: 'cancel-i1' })
  await clock.settle()

  w.submitAnswer = 'hold'
  const first = pressed('explain-i1')
  await clock.settle()
  const repeat = pressed('explain-i1')
  await clock.settle()
  await clock.advance(100)
  expect(repeat.isEnded).toBe(true)
  expect(first.isEnded).toBe(false)
  await arrive($)
  await clock.settle()
  expect(first.isEnded).toBe(true)
  await Promise.all([first.done, repeat.done])
})

test('a desktop Send with words that the controller drops gives that it started no press, without waiting for its field to leave', async () => {
  const ui = { drafts: { i1: { text: 'Node', isOpen: true } } }
  const m = { atoms: { ui: { read: async () => ui } }, sendUi: async () => [] }
  let isDone = false
  const sent = sendDraft(m as never, 'i1', 'desktop').then(started => {
    isDone = true
    return started
  })
  for (let turn = 0; turn < 50 && !isDone; turn++) await Promise.resolve()
  expect(isDone).toBe(true)
  expect(await sent).toBe(false)
})
