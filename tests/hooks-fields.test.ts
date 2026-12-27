import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { DESKTOP_MARK_CELLS } from '../hooks/pane/pane-sizes'
import type { TabsProps } from '../hooks/pane/tabs-client'
import { PRESS_GUARD_MS, SETTLED_MS } from '../core/view/timing'
import { w, world } from './hooks-world'
import { click, PANE, selectRow, replyField, replyKey, SAVED_SESSION } from './hooks-helpers'

test('t opens a field for the person’s own words: a question’s words go to Claude, which closes it once they answer it, and a reply hands a finding to Claude', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))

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

  const pane = await $.ui.mount(PANE)
  expect(await replyField(pane, 'i1')).toBeUndefined()
  await pane.press({ key: 'typekey-i1' })
  await pane.input({ key: await replyKey(pane, 'i1'), text: ' ' })
  await clock.settle()
  expect(await replyField(pane, 'i1')).toBeDefined()
  await pane.press({ key: 'send-i1' })
  await clock.settle()
  expect(await replyField(pane, 'i1')).toBeDefined()
  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Deno, actually', kind: 'change' })
  await pane.press({ key: 'cancel-i1' })
  expect(await replyField(pane, 'i1')).toBeUndefined()
  expect(w.sent).toEqual([])
  await selectRow(pane, 'i2')
  await selectRow(pane, 'i1')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i1' })
  expect((await replyField(pane, 'i1'))?.props.value).toBe('Deno, actually')
  await pane.press({ key: 'send-i1' })
  await clock.advance(SETTLED_MS)
  expect(w.sent.at(-1)).toBe('Re "Use Node or Python?": Deno, actually')
  expect((await pane.find({ key: 'row-i1' }))?.text).toMatch(/^\s*Use Node or Python\?\s·\s✓ Replied: Deno, actually/)
  const questionBack = await $.tool.call({ tool: 'mcp__inbox__close', id: 'i1', answer: 'Why not Deno?' } as never)
  expect(questionBack.result).toContain('Not closed: the user asked a question back')
  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i1', answer: 'Deno' } as never)
  await clock.settle()
  expect(await pane.find({ key: 'row-i1' })).toBeUndefined()

  await pane.press({ key: 'tab-findings' })
  await pane.press({ key: 'typekey-f3' })
  await pane.input({ key: await replyKey(pane, 'f3'), text: 'Fix it after the CLI ships.' })
  await clock.advance(SETTLED_MS)
  expect(w.sent.at(-1)).toBe(
    'About this finding you recorded:\nIssue: README is stale\nIt names the old command.\n\nFix it after the CLI ships.',
  )
  await clock.settle()
  expect(await pane.find({ text: /Replied: Fix it after the CLI ships\./ })).toBeDefined()
  await clock.advance(9000)
  expect(await pane.find({ text: /README is stale/ })).toBeDefined()
})

test('a question’s answers stay drawn while its reply field is open, and take clicks but not their keys, which go to the field', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Ship it?', options: ['yes', 'no'] })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  expect((await pane.find({ key: 'answer-i1-0' }))?.text).toBe('a: yes')
  expect(await pane.find({ key: 'answer-i1-0-key' })).toBeDefined()

  await pane.press({ key: 'typekey-i1' })
  await clock.settle()
  expect(await replyField(pane, 'i1')).toBeDefined()
  expect((await pane.find({ key: 'answer-i1-0' }))?.text).toBe('yes')
  expect(await pane.find({ key: 'answer-i1-0-key' })).toBeUndefined()
})

test('Escape in a reply field closes the field and keeps the pane and the draft', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  w.paneState = { isShown: true, isFocused: false }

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
  await pane.press({ key: 'typekey-i1' })
  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Deno, actually', kind: 'change' })
  await clock.settle()
  expect(w.paneOpens.at(-1)?.closeOnEscape).toBeUndefined()

  await pane.redraw({ ...PANE.props, isFocused: false })
  await clock.settle()
  expect(await replyField(pane, 'i1')).toBeUndefined()
  expect(await pane.find({ key: 'row-i1' })).toBeDefined()
  expect(w.paneOpens.at(-1)).toMatchObject({ id: 'inbox', closeOnEscape: true })
  expect(w.paneOpens.at(-1)?.focus).toBeUndefined()

  await pane.redraw({ ...PANE.props, isFocused: true })
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i1' })
  expect((await replyField(pane, 'i1'))?.props.value).toBe('Deno, actually')
  expect(w.sent).toEqual([])
})

test('a reply field that opens without the keys says to click it, until it has them', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: false }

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

  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused: false } })
  await pane.press({ key: 'typekey-i1' })
  await clock.settle()
  expect(await replyField(pane, 'i1')).toBeDefined()
  expect(await pane.find({ text: 'Click the field to type' })).toBeDefined()

  await pane.redraw({ ...PANE.props, isFocused: true })
  await clock.settle()
  expect(await replyField(pane, 'i1')).toBeDefined()
  expect(await pane.find({ text: 'Click the field to type' })).toBeUndefined()
})

test('a desktop reply field’s line takes the row’s whole width less its mark column, beside nothing, in a docked pane', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  w.surfaces = ['desktop']
  w.paneState = { isShown: true, isFocused: true }
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Node or Python?', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'README is stale',
    detail: 'It names the old command.',
  })
  await clock.settle()

  type Drawn = { type: string; props: Record<string, unknown>; children?: unknown[] }
  const pathTo = (node: unknown, isEnd: (n: Drawn) => boolean): Drawn[] => {
    if (typeof node !== 'object' || node === null) return []
    const n = node as Drawn
    if (isEnd(n)) return [n]
    const rest = (n.children ?? []).map(c => pathTo(c, isEnd)).find(p => p.length > 0)
    return rest ? [n, ...rest] : []
  }
  const cells = (v: unknown) => (typeof v === 'number' ? v : 0)
  const cellsBesideField = async (id: string) => {
    const path = pathTo(await pane.find({ key: `row-${id}` }), n => n.type === 'Input')
    expect(path.length, id).toBeGreaterThan(0)
    return path.reduce((sum, n, k) => {
      const isRow = n.props.flexDirection === undefined || n.props.flexDirection === 'row'
      const beside = isRow
        ? (n.children ?? [])
            .filter(c => c !== path[k + 1] && typeof c === 'object' && c !== null && (c as Drawn).type === 'Box')
            .reduce<number>((s, c) => s + cells((c as Drawn).props.width ?? (c as Drawn).props.minWidth), 0)
        : 0
      const padding = cells(n.props.paddingLeft) + cells(n.props.paddingRight) + 2 * cells(n.props.paddingX)
      const margin = cells(n.props.marginLeft) + cells(n.props.marginRight) + 2 * cells(n.props.marginX)
      return sum + beside + padding + margin
    }, 0)
  }

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 26 } })
  await pane.press({ key: 'typekey-i1' })
  await clock.settle()
  expect(await cellsBesideField('i1')).toBe(DESKTOP_MARK_CELLS)

  const { tabs, gap } = (await pane.find({ key: 'tabs' }))?.props.props as TabsProps
  const findingsAt = tabs
    .slice(
      0,
      tabs.findIndex(t => t.id === 'findings'),
    )
    .reduce((x, t) => x + t.width + gap, 0)
  await click(pane, { x: findingsAt, y: 1, in: 'tabs' })
  await clock.settle()
  await pane.press({ key: 'typekey-f3' })
  await clock.settle()
  expect(await cellsBesideField('f3')).toBe(DESKTOP_MARK_CELLS)
})

test('a press on a question Claude closed since the draw sends nothing and says so', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))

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
  const close = (id: string) => () => $.tool.call({ tool: 'mcp__inbox__close', id, reason: 'settled in chat' } as never)
  const pane = await $.ui.mount(PANE)
  const stale = /^This changed before your press\. Nothing was sent\.$/

  w.beforeAct = close('i1')
  await pane.press({ key: 'answer-i1-0' })
  expect(w.sent).toEqual([])
  expect(await pane.find({ text: stale })).toBeDefined()
  await clock.advance(9000)
  expect(await pane.find({ text: stale })).toBeUndefined()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`the ${surface} pane draws a question whose ask and answer hold escapes without them, and its answer closes it as the agent wrote it`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    on('ui.focus', () => ({}))
    w.surfaces = [surface]

    await $.session.start({ cwd: '/tmp/project', surface, isInteractive: surface === 'terminal' })
    const option = 'Y\x1b[1mes\x1b[0m'
    await $.tool.call({
      tool: 'mcp__inbox__record',
      kind: 'question',
      ask: 'Ship \x1b[31mit\x1b]52;c;aGk=\x07?',
      options: [option, 'no'],
    })
    await clock.settle()
    const pane = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns: 69 } })

    const tree = JSON.stringify(await pane.findAll({}))

    expect(tree).toContain('Ship it?')
    expect(tree).not.toContain('\\u001b')
    expect((await pane.find({ key: 'answer-i1-0' }))?.text).toContain('Yes')
    await pane.press({ key: 'answer-i1-0' })
    await clock.advance(SETTLED_MS)
    expect(w.sent.at(-1)).toContain(option)
  })
}

test('an opened handed-off question draws its answers in the terminal and desktop panes, so its answer keys press drawn buttons', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Ship it?', options: ['yes', 'no'] })
  await clock.settle()
  const terminal = await $.ui.mount(PANE)
  await terminal.press({ key: 'typekey-i1' })
  await terminal.input({ key: await replyKey(terminal, 'i1'), text: 'Ship Friday' })
  await clock.advance(SETTLED_MS)
  await $.turn.start({ text: w.sent.at(-1) ?? '', turnId: 't2' })
  await clock.settle()
  expect(await terminal.find({ key: 'answer-i1-0' })).toBeUndefined()

  await terminal.press({ key: 'title-i1' })
  await clock.settle()
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()

  expect((await terminal.find({ key: 'collapse-i1' }))?.text).toMatch(/Replied:\sShip\sFriday/)
  for (const pane of [terminal, desktop]) {
    expect((await pane.find({ key: 'answer-i1-0' }))?.text).toContain('yes')
    expect((await pane.find({ key: 'answer-i1-1' }))?.text).toContain('no')
  }
  expect(await terminal.find({ key: 'answer-i1-0-key' })).toBeDefined()
})

test('a desktop Send stays out until the pane draws without its field, so its Button never reads Send in between', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  w.surfaces = ['desktop']
  w.paneState = { isShown: true, isFocused: true }
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Ship it?', options: ['yes', 'no'] })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'typekey-i1' })
  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Ship Friday', kind: 'change' })
  const pressedAt = clock.now()

  let isSent = false
  const sending = pane.press({ key: 'send-i1' }).then(() => {
    isSent = true
  })
  await clock.settle()

  expect(isSent).toBe(true)
  expect(clock.now()).toBe(pressedAt)
  expect(await replyField(pane, 'i1')).toBeUndefined()
  await sending
  await clock.advance(SETTLED_MS)
  expect(w.sent.at(-1)).toContain('Ship Friday')
})

test('a desktop conversation restores its own unsent reply and removes it when cleared without sending', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  w.surfaces = ['desktop']
  w.paneState = { isShown: true, isFocused: true }
  const text = 'Keep the\n  latest draft'
  w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
  w.stored.set('drafts:session-1', JSON.stringify({ i1: { text, since: 940_000 } }))
  w.stored.set('drafts:other', JSON.stringify({ i1: { text: 'Another reply', since: 940_000 } }))
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'typekey-i1' })
  expect((await replyField(pane, 'i1'))?.props.value).toBe(text)
  const key = await replyKey(pane, 'i1')
  await pane.input({ key, text: 'Unsaved words', kind: 'change' })
  await clock.settle()
  expect(w.stored.get('drafts:session-1')).toContain('Unsaved words')
  expect(w.stored.get('s:session-1')).not.toContain('Unsaved words')
  await pane.input({ key, text: '', kind: 'change' })
  await clock.settle()
  expect(w.stored.get('drafts:session-1')).not.toContain('Unsaved words')
  expect(w.stored.get('drafts:other')).toContain('Another reply')
  expect(w.sent).toEqual([])
})
