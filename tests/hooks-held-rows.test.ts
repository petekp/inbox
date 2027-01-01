import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { FOLD_QUIET_MS, PRESS_GUARD_MS, QUEUED_AFTER_MS, SETTLED_MS } from '../core/view/timing'
import { w, world } from './hooks-world'
import { BAND, PANE, openTitle, selectRow, replyField, replyKey } from './hooks-helpers'

test('a question Claude closes while the person types an answer stays in place with its field and words, out of the count, until its answer sends, then settles and leaves the list', async ($, on) => {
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
  const pane = await $.ui.mount(PANE)
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  await selectRow(pane, 'i2')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  await pane.input({ key: await replyKey(pane, 'i2'), text: 'Call it hello', kind: 'change' })
  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i2', reason: 'no longer applies: settled in chat' } as never)
  await clock.settle()
  await clock.advance(9000)

  expect(await replyField(pane, 'i2')).toBeDefined()
  expect((await pane.find({ key: 'row-i2' }))?.text).toMatch(
    /Closed\sby\sClaude:\sno\slonger\sapplies:\ssettled\sin\schat/,
  )
  expect(await pane.find({ key: 'discard-i2' })).toBeDefined()
  expect(await pane.find({ key: 'cancel-i2' })).toBeUndefined()
  expect(await band.find({ text: /Asks 1/ })).toBeDefined()

  await pane.press({ key: 'send-i2' })
  await clock.settle()
  expect(await replyField(pane, 'i2')).toBeUndefined()
  expect(await pane.find({ key: 'settled-i2' })).toBeDefined()
  expect(await pane.find({ text: /^↳ Sending: Call it hello$/ })).toBeDefined()
  await clock.advance(9000)
  expect(w.sent.at(-1)).toBe('Re "Name the command greet?": Call it hello')
  expect(await pane.find({ key: 'row-i2' })).toBeUndefined()
  expect(await pane.find({ key: 'settled-i2' })).toBeUndefined()
})

test('the line of a spent Cancel stays while the person uses the list, and closes with its row once they stop', async ($, on) => {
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
  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'answer-i1-0' })
  await clock.settle()
  expect(await pane.find({ key: 'undo-i1' })).toBeDefined()
  await clock.advance(SETTLED_MS - 100)
  await pane.press({ key: 'collapse-i2' })
  await clock.advance(200)
  expect(await pane.find({ key: 'undo-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'undo-space' })).toBeDefined()
  await clock.advance(FOLD_QUIET_MS)
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'undo-space' })).toBeUndefined()
})

test('in the terminal, Cancel starts under the first word of a result on its own line, and at the title when the result is beside it', async ($, on) => {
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
  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'answer-i1-0' })
  await clock.settle()
  type Drawn = { props?: Record<string, unknown>; children?: unknown[] }
  const lineCells = async () => {
    const settled = (await pane.find({ key: 'settled-i1' })) as Drawn | undefined
    const boxes = (n: unknown): Drawn[] =>
      typeof n === 'object' && n !== null ? [n as Drawn, ...((n as Drawn).children ?? []).flatMap(boxes)] : []
    const line = boxes(settled).findLast(b => b.props?.flexDirection === 'row' && b.props.marginLeft !== undefined)

    return line?.props?.marginLeft
  }
  expect(await lineCells()).toBe(0)
  await pane.redraw({ ...PANE.props, bodyColumns: 40 })
  expect(await lineCells()).toBe('↳ '.length)
})

test('a held row and the rows that closed while the tab shows stay in place, and the reply still sends, after more items close than the ledger keeps', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  const reply = async (text: string, turnId: string) => {
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    await $.turn.start({ text, turnId })
    await $.turn.complete({ answer: 'Noted.', durationMs: 5, isAborted: false, turnId, reason: 'answer' })
    await clock.settle()
  }
  const tasks = [
    'Water the plants',
    'Feed the cat',
    'Rotate the signing key',
    'Approve the v12 deploy',
    'Pin the Node version',
    'Update the README',
    'Tag the release',
    'Clear the build cache',
    'Rename the branch',
    'Archive old logs',
    'Book the venue',
    'Order more paper',
    'Renew the domain',
  ]
  const others = tasks.map((_, n) => `i${n + 3}`)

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
  await selectRow(pane, 'i2')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  await pane.input({ key: await replyKey(pane, 'i2'), text: 'Call it hello', kind: 'change' })
  await $.tool.call({
    tool: 'mcp__inbox__close',
    id: 'i2',
    reason: 'settled in chat, since the team picked the name at standup',
  } as never)
  await clock.settle()
  w.ledgerReply = tasks.map(t => `NEW: do | - | ${t} | - | -`).join('\n')
  await reply('keep going', 't2')
  expect(await pane.find({ text: /Renew the domain/ })).toBeDefined()
  w.ledgerReply = others.map(id => `CLOSED: ${id} | done`).join('\n')
  await reply('all done', 't3')

  expect(await pane.find({ key: 'settled-i3' })).toBeDefined()
  expect(await pane.find({ key: 'settled-i15' })).toBeDefined()
  expect(await replyField(pane, 'i2')).toBeDefined()
  expect((await pane.find({ key: 'row-i2' }))?.text).toMatch(/Closed\sby\sClaude:\ssettled\sin\schat/)
  expect((await pane.find({ key: 'row-i2' }))?.text).toContain('Claude: settled in chat, since the team')

  await pane.press({ key: 'send-i2' })
  await clock.settle()
  expect(await pane.find({ key: 'settled-i2' })).toBeDefined()
  await clock.advance(SETTLED_MS)
  expect(w.sent.at(-1)).toBe('Re "Name the command greet?": Call it hello')
})

test('a held row whose field closed when the pane lost focus keeps the cursor when Claude closes it, Discard ends its reply and takes it off the list at once, and a row the person dismisses with a draft settles with Undo instead of holding', async ($, on) => {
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
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'typekey-i1' })
  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Deno, actually', kind: 'change' })
  await pane.press({ key: 'cancel-i1' })
  await selectRow(pane, 'i2')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  await pane.input({ key: await replyKey(pane, 'i2'), text: 'Call it hello', kind: 'change' })
  await pane.redraw({ ...PANE.props, isFocused: false })
  await clock.settle()
  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i2', reason: 'settled in chat' } as never)
  await clock.settle()
  await clock.advance(1000)

  expect(await replyField(pane, 'i2')).toBeUndefined()
  expect((await pane.find({ key: 'row-i2' }))?.text).toMatch(
    /Closed\sby\sClaude:\ssettled\sin\schat\s·\sYour\sdraft\sis\skept/,
  )
  expect(await pane.find({ key: 'discard-i2' })).toBeDefined()
  await pane.redraw({ ...PANE.props, isFocused: true })
  await pane.press({ key: 'discard-i2' })
  await clock.settle()
  expect(await pane.find({ key: 'row-i2' })).toBeUndefined()
  expect(await pane.find({ key: 'settled-i2' })).toBeUndefined()
  expect(await pane.find({ text: /settled\sin\schat/ })).toBeUndefined()
  expect(w.sent).toEqual([])

  await selectRow(pane, 'i1')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'dismiss-i1' })
  await clock.settle()
  expect(await pane.find({ key: 'undo-i1' })).toBeDefined()
  await clock.advance(9000)
  expect(await pane.find({ key: 'row-i1' })).toBeUndefined()
  expect(await pane.find({ key: 'settled-i1' })).toBeUndefined()
})

test('a held row’s label that does not fit beside its title takes its own line under it with no separator, and stays beside the title where it fits', async ($, on) => {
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
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 38 } })
  await selectRow(pane, 'i2')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  await pane.input({ key: await replyKey(pane, 'i2'), text: 'Call it hello', kind: 'change' })
  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i2', answer: '--shout' } as never)
  await clock.settle()
  const titleLines = async () =>
    ((await pane.find({ key: 'collapse-i2' }))?.text ?? '').split('\n').map(l => l.replace(/\s+/g, ' ').trim())

  expect(await titleLines()).toEqual(['2) Name the command now', 'greet?', 'Answered: --shout ·', 'Your draft is kept'])
  await pane.redraw({ ...PANE.props, bodyColumns: 90 })
  expect(await titleLines()).toEqual(['2) Name the command greet? · Answered: --shout · Your draft is kept now'])
  await pane.unmount()
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 120 } })
  await selectRow(desktop, 'i2')
  expect((await openTitle(desktop))?.after?.replaceAll('\u00a0', ' ')).toBe(' · Answered: --shout · Your draft is kept')
})

test('a new ask takes the cursor from a held row, which stays in place saying its draft is kept, and opens again with the draft, Send and Discard', async ($, on) => {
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
  const pane = await $.ui.mount(PANE)
  await selectRow(pane, 'i2')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  await pane.input({ key: await replyKey(pane, 'i2'), text: 'Call it hello', kind: 'change' })
  await pane.redraw({ ...PANE.props, isFocused: false })
  await clock.settle()
  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i2', reason: 'settled in chat' } as never)
  await clock.settle()
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Ship it?', options: ['yes', 'no'] })
  await clock.settle()
  await pane.redraw({ ...PANE.props, isFocused: true })
  await clock.advance(9000)

  expect(await pane.find({ key: 'answer-i3-0' })).toBeDefined()
  expect(await pane.find({ key: 'discard-i2' })).toBeUndefined()
  expect((await pane.find({ key: 'row-i2' }))?.text).toMatch(/Your\sdraft\sis\skept/)

  await selectRow(pane, 'i2')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  expect((await replyField(pane, 'i2'))?.props.value).toBe('Call it hello')
  expect(await pane.find({ key: 'send-i2' })).toBeDefined()
  expect(await pane.find({ key: 'discard-i2' })).toBeDefined()
  expect(w.sent).toEqual([])
})

test('an answered question keeps its result beside its title or under it at every width while its answer goes out, and in the terminal keeps its number until Undo opens it', async ($, on) => {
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
  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount(PANE)
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await clock.settle()
  const widths = Array.from({ length: 50 }, (_, n) => 34 + n)
  const textAt = {
    terminal: async (bodyColumns: number) => {
      await pane.redraw({ ...PANE.props, bodyColumns })
      return (await pane.find({ key: 'settled-i1' }))?.text ?? ''
    },
    desktop: async (bodyColumns: number) => {
      await desktop.redraw({ ...PANE.props, bodyColumns })
      return (await desktop.find({ key: 'settled-i1' }))?.text ?? ''
    },
  }
  const isBesideAt = async (look: keyof typeof textAt) => {
    const places: boolean[] = []
    for (const width of widths) {
      const text = await textAt[look](width)
      expect(text).toMatch(/Sending|Queued/)
      places.push(/·[\s↳]*(Sending|Queued)/.test(text))
    }

    return places
  }
  const openTitleText = (await pane.find({ key: 'row-i1' }))?.text
  expect(openTitleText).toContain('1) Use Node or Python?')

  const openParts = ((await pane.find({ key: 'row-i1' }))?.children ?? []) as { props?: Record<string, unknown> }[]
  const openTop = Math.max(...openParts.map(part => Number(part.props?.paddingY ?? 0)))
  expect(openTop).toBe(1)
  await pane.press({ key: 'answer-i1-0' })
  await clock.settle()
  expect((await pane.find({ key: 'settled-i1' }))?.text).toMatch(/^\S.*1\) Use Node or Python\?/)
  expect((await pane.find({ key: 'settled-i1' }))?.props.paddingTop).toBe(openTop)
  await pane.press({ key: 'undo-i1' })
  await clock.advance(PRESS_GUARD_MS)
  expect((await pane.find({ key: 'row-i1' }))?.text).toContain('1) Use Node or Python?')

  w.submitAnswer = 'hold'
  await pane.press({ key: 'answer-i1-0' })
  await clock.settle()
  const sending = [await isBesideAt('terminal'), await isBesideAt('desktop')]
  expect((await pane.find({ key: 'settled-i1' }))?.text).toContain('Sending')
  await clock.advance(SETTLED_MS)
  await clock.advance(QUEUED_AFTER_MS)
  expect((await pane.find({ key: 'settled-i1' }))?.text).toContain('Queued')
  expect([await isBesideAt('terminal'), await isBesideAt('desktop')]).toEqual(sending)
  expect(sending.map(places => [places[0], places.at(-1)])).toEqual([
    [false, true],
    [false, true],
  ])
})

test('a dismissed question keeps its number in the terminal when a typed message starts a turn before it leaves', async ($, on) => {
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
  w.paneState = { isShown: true, isFocused: true }
  const pane = await $.ui.mount(PANE)
  await clock.settle()

  await pane.press({ key: 'dismiss-i1' })
  await clock.settle()
  expect((await pane.find({ key: 'settled-i1' }))?.text).toContain('1) Use Node or Python?')
  await $.prompt.submit({ text: 'keep going', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  expect((await pane.find({ key: 'settled-i1' }))?.text).toContain('1) Use Node or Python?')
})

test('a question the person types a reply to keeps its number in the terminal through the reply’s turn and as it closes', async ($, on) => {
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
  const pane = await $.ui.mount(PANE)
  const drawnTitle = async () =>
    (await pane.find({ key: 'settled-i1' }))?.text ?? (await pane.find({ key: 'row-i1' }))?.text ?? 'gone'
  await selectRow(pane, 'i1')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i1' })
  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Deno', kind: 'change' })
  await pane.press({ key: 'send-i1' })
  await clock.settle()
  const titles = [await drawnTitle()]
  await clock.advance(9000)
  await $.prompt.submit({ text: w.sent.at(-1) ?? '', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  titles.push(await drawnTitle())
  await $.tool.call({ tool: 'mcp__inbox__close', id: 'i1', reason: 'answered: Deno' } as never)
  await clock.settle()
  titles.push(await drawnTitle())
  for (const title of titles) expect(title).toContain('1) Use Node or Python?')
})
