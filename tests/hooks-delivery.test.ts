import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { PRESS_GUARD_MS, QUEUED_AFTER_MS, SETTLED_MS } from '../core/view/timing'
import { RUNNING_FRAMES } from '../core/view/help'
import { w, arrive, arriveFirst, world } from './hooks-world'
import { BAND, PANE, SAVED_SESSION, selectRow, replyField, replyKey } from './hooks-helpers'

test('a press whose submit stays pending through a turn reads Queued instead of Not confirmed until the message runs', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))

  await $.session.start({ cwd: '/tmp/project', surface: 'desktop', isInteractive: true })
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

  w.submitAnswer = 'hold'
  w.inFlight.push(pane.press({ key: 'explain-i1-key' }))
  await clock.advance(QUEUED_AFTER_MS)
  expect(await pane.find({ text: /Not\s+confirmed/ })).toBeUndefined()
  expect(await pane.find({ text: /Queued:\sExplain$/ })).toBeDefined()

  await arrive($)
  await clock.settle()
  expect(await pane.find({ text: /Queued/ })).toBeUndefined()
  expect(await pane.find({ text: /Not\s+confirmed/ })).toBeUndefined()
})

test('an answer is left out of the inbox note while Claude Code queues its message, and its question is open again once a stop leaves it unconfirmed', async ($, on) => {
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

  w.submitAnswer = 'hold'
  await pane.press({ key: 'answer-i1-0' })
  await clock.advance(SETTLED_MS + QUEUED_AFTER_MS)
  const typed = await $.prompt.submit({ text: 'keep going', wait: false, origin: { kind: 'composer' } })
  expect((typed.context ?? []).join('\n')).not.toContain('Use Node or Python?')

  await $.turn.complete({ answer: '', durationMs: 5, isAborted: true, turnId: 't2', reason: 'aborted' })
  await clock.settle()
  const next = await $.prompt.submit({ text: 'and now?', wait: false, origin: { kind: 'composer' } })
  const note = (next.context ?? []).join('\n')
  expect(note).toContain('"Use Node or Python?"; options: Node / Python')
  expect(note).not.toContain('"Use Node or Python?" → Node')
  expect((await pane.find({ key: 'row-i1' }))?.text).toContain('Not confirmed: Node')
})

test("Claude Code's hold on messages after the person stopped the session reads why and what to do on the row it refused", async ($, on) => {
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

  w.submitAnswer = { drop: 'the session was stopped and nobody has sent input since' }
  await pane.press({ key: 'answer-i1-0' })
  await clock.advance(SETTLED_MS)
  expect(w.sent.at(-1)).toBe('Re "Use Node or Python?": Node')
  expect((await pane.find({ key: 'row-i1' }))?.text.replace(/\s+/g, ' ')).toContain(
    'Not sent: you stopped this session. It takes inbox messages again after you write to it.',
  )
})

test('the session file the mod publishes for Herdr says Claude Code holds the inbox messages from a stop until the person types', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: '/app', HOME: '/home/person' })
  const isHeldInFile = () => {
    const path = Object.keys(w.written).find(p => p.startsWith('/app/inbox/sessions/'))
    if (!path) throw new Error('the mod published no session file')
    return (JSON.parse(w.written[path] ?? '{}') as { isSendHeld?: boolean }).isSendHeld === true
  }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: '', durationMs: 5, isAborted: true, turnId: 't1', reason: 'aborted' })
  await clock.settle()
  expect(isHeldInFile()).toBe(true)

  await $.prompt.submit({ text: 'carry on', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  expect(isHeldInFile()).toBe(false)
})

test('a press during a turn reads Queued until its prompt enters, a refused reply opens its row again with its words kept for the field, and a press that will not enter is undone with Not sent and [Try again]', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const prompts: string[] = []
  world($, on, prompts)
  on('ui.focus', () => ({}))
  let drafts: unknown = null
  on('state.set', { plugin: 'inbox', key: 'ui' } as const, (_$, e, next) => {
    drafts = e.value?.drafts ?? null
    return next(e)
  })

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

  w.submitAnswer = 'hold'
  w.inFlight.push(pane.press({ key: 'explain-i1-key' }))
  await clock.settle()
  expect(await pane.find({ text: /Queued/ })).toBeUndefined()
  await clock.advance(QUEUED_AFTER_MS)
  expect(await pane.find({ text: /^Queued:\sExplain$/ })).toBeDefined()
  await selectRow(pane, 'i2')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  await pane.input({ key: await replyKey(pane, 'i2'), text: 'yes' })
  await clock.advance(SETTLED_MS)
  await clock.advance(QUEUED_AFTER_MS)
  expect(await pane.find({ text: /↳ Queued: yes/ })).toBeDefined()
  await arrive($)
  await clock.settle()
  await selectRow(pane, 'i1')
  expect(await pane.find({ text: new RegExp(`^[${RUNNING_FRAMES.join('')}] Explaining…$`) })).toBeDefined()
  expect(await pane.find({ text: /Queued/ })).toBeUndefined()

  w.submitAnswer = { drop: 'a hook refused it' }
  await selectRow(pane, 'i1')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i1' })
  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Deno, actually' })
  await clock.advance(SETTLED_MS)
  expect(w.sent.at(-1)).toBe('Re "Use Node or Python?": Deno, actually')
  expect(await pane.find({ key: 'row-i1' })).toBeDefined()
  expect(drafts).toEqual({ i1: { text: 'Deno, actually', since: expect.any(Number) } })
  expect(await pane.find({ text: 'Not sent: a hook refused it' })).toBeDefined()
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i1' })
  expect((await replyField(pane, 'i1'))?.props.value).toBe('Deno, actually')
  await pane.press({ key: 'cancel-i1' })
  await clock.settle()
  await pane.press({ key: 'answer-i1-0' })
  await clock.advance(SETTLED_MS)
  expect(w.sent.at(-1)).toBe('Re "Use Node or Python?": Node')
  expect(await pane.find({ key: 'row-i1' })).toBeDefined()
  expect(await pane.find({ text: 'Not sent: a hook refused it' })).toBeDefined()
  expect(await band.find({ text: /Asks 1/ })).toBeDefined()
  expect((await pane.find({ key: 'answer-i1-0-key' }))?.props.label).toBe('Node (recommended)')

  w.submitAnswer = 'enter'
  const next = await $.prompt.submit({ text: 'carry on', wait: false, origin: { kind: 'composer' } })
  const context = next.context?.join('\n')
  expect(context).toContain('inbox:')
  expect(context).not.toMatch(/→ (Node|Deno)/)
  await $.turn.complete({ answer: 'Carrying on.', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  expect(prompts.at(-1)).toContain('carry on\n</person>')
  expect(prompts.at(-1)).not.toContain('Re "Use Node or Python?"')

  await pane.press({ key: 'retry-i1' })
  await clock.settle()
  expect(w.sent.at(-1)).toBe('Re "Use Node or Python?": Node')
  expect(await pane.find({ key: 'row-i1' })).toBeUndefined()
})

test('a reply another plugin rewrote to the text of a pending press reads Not confirmed and keeps its draft', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  let drafts: unknown = null
  on('state.set', { plugin: 'inbox', key: 'ui' } as const, (_$, e, next) => {
    drafts = e.value?.drafts ?? null
    return next(e)
  })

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
  w.submitAnswer = 'hold'
  w.inFlight.push(pane.press({ key: 'explain-i1-key' }))
  await clock.settle()
  await selectRow(pane, 'i2')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  w.submitAnswer = { rewrite: w.held[0]!.text }
  await pane.input({ key: await replyKey(pane, 'i2'), text: 'greet is fine' })
  await clock.advance(SETTLED_MS)
  expect(await pane.find({ text: /↳ Not confirmed: greet is fine/ })).toBeDefined()
  expect(drafts).toEqual({ i2: { text: 'greet is fine', since: expect.any(Number) } })
  await arrive($)
})

test('a second Explain press while the first is out sends nothing, and the first reads Explaining… once it enters', async ($, on) => {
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
  const pane = await $.ui.mount(PANE)
  w.submitAnswer = 'hold'
  w.inFlight.push(pane.press({ key: 'explain-i1-key' }))
  await clock.advance(PRESS_GUARD_MS)
  expect((await pane.find({ key: 'explain-i1' }))?.props.dimColor).toBe(true)
  w.inFlight.push(pane.press({ key: 'explain-i1-key' }))
  await clock.settle()
  expect(w.held).toHaveLength(1)

  await arriveFirst($)
  await clock.settle()
  expect(await pane.find({ text: /Explaining…/ })).toBeDefined()
  expect(await pane.find({ text: /Not confirmed/ })).toBeUndefined()
})

for (const running of [true, false]) {
  test(`two Fix presses both leave their Cancel window when the first submit ${running ? 'waits for a turn' : 'takes 400 ms'}`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.paneState = { isShown: true, isFocused: true }
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await $.command.run({ command: 'inbox', args: '' } as never)
    const pane = await $.ui.mount(PANE)
    if (running) await $.prompt.submit({ text: 'Check the build', wait: false, origin: { kind: 'composer' } })
    for (const title of ['Cache is stale', 'Search failed']) {
      await $.tool.call({ tool: 'mcp__inbox__record', kind: 'finding', finding_kind: 'issue', title, detail: title })
    }
    await clock.settle()
    await selectRow(pane, 'f1')
    await clock.advance(PRESS_GUARD_MS)
    w.submitAnswer = 'hold'
    await pane.press({ key: 'address-f1-key' })
    const gap = running ? 1000 : 300
    await clock.advance(gap)
    await pane.press({ key: 'address-f2' })
    await clock.settle()
    const saved = JSON.parse(w.stored.get('s:session-1') ?? '{}')
    expect([saved.lastActions?.f1?.delivery?.state, saved.lastActions?.f2?.delivery?.state]).toEqual(['held', 'held'])
    await clock.advance(SETTLED_MS - gap)
    expect(w.sent).toHaveLength(1)
    if (!running) {
      await clock.advance(400)
      await arriveFirst($)
    }
    await clock.advance(gap + 500)
    expect(w.sent).toHaveLength(2)
    expect(w.sent[0]).toContain('Cache is stale')
    expect(w.sent[1]).toContain('Search failed')
    await arrive($)
    await clock.advance(SETTLED_MS)
    expect(w.sent).toHaveLength(2)
  })
}

test('after reload, three due Fix messages reach Claude in order even when saves are slow and the first submit waits', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.submitAnswer = 'hold'
  const messages = ['Fix the cache', 'Fix the search', 'Fix the index']
  const lastActions = Object.fromEntries(
    messages.map((message, i) => {
      const id = 'f' + (i + 1)
      const delivery = { state: 'held', message, until: 1_001_000, by: { action: 'address', id } }
      return [id, { action: 'address', kind: 'handoff', text: 'Fix', at: 1_001_000 - SETTLED_MS, delivery }]
    }),
  )
  w.stored.set('s:session-1', JSON.stringify({ ...SAVED_SESSION, lastActions }))
  on('state.set', { plugin: 'inbox', key: 'session' } as const, async (_$, e, next) => {
    if (w.submitAnswer === 'hold' && e.value?.sent?.length) await clock.sleep(250)
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.advance(3000)
  expect(w.sent).toEqual(messages)
  w.submitAnswer = 'enter'
  await arrive($)
  await clock.advance(3000)
  expect(w.sent).toEqual(messages)
})
