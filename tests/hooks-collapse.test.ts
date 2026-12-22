import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { PRESS_GUARD_MS } from '../core/view/timing'
import { cellWidth } from '../core/domain/text'
import { w, world } from './hooks-world'
import { click, PANE, replyField, replyKey } from './hooks-helpers'

test('a title press opens a closed row and collapses the open one, a collapsed row’s title expands it, and a collapse closes the row’s reply field and keeps its draft', async ($, on) => {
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
  const isOpen = async (id: string) => (await pane.find({ key: `collapse-${id}` })) !== undefined
  expect(await isOpen('i1')).toBe(true)
  await pane.press({ key: 'title-i2' })
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, true])

  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  await pane.input({ key: await replyKey(pane, 'i2'), text: 'greet is fine', kind: 'change' })
  await pane.press({ key: 'collapse-i2' })
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, false])
  expect(await replyField(pane, 'i2')).toBeUndefined()

  await pane.press({ key: 'title-i2' })
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, true])
  expect(await replyField(pane, 'i2')).toBeUndefined()
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i2' })
  expect((await replyField(pane, 'i2'))?.props.value).toBe('greet is fine')
  expect(w.sent).toEqual([])
})

test('the fold-all key folds every row of the tab, then opens them again', async ($, on) => {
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
  const isOpen = async (id: string) => (await pane.find({ key: `collapse-${id}` })) !== undefined
  await pane.press({ key: 'fold-all' })
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, false])
  await pane.press({ key: 'fold-all' })
  await clock.settle()
  expect(await isOpen('i1')).toBe(true)
})

test('an Option-click on a collapsed handed-off row’s title opens the rows the person collapsed', async ($, on) => {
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

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 120 } })
  const isOpen = async (id: string) => (await pane.find({ key: `typekey-${id}` })) !== undefined
  const clickKey = (key: string, isAll = false) =>
    click(pane, { x: 0, y: 0, in: key, ...(isAll ? { alt: true as const } : {}) })
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'typekey-i1' })
  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Node' })
  await $.turn.start({ text: 'Node', turnId: 't2' })
  await clock.advance(PRESS_GUARD_MS)
  await clickKey('collapse-i2')
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, false])

  await clickKey('select-i1', true)
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, true])
})

test('an Option-click on the open row’s title folds every row only once the press guard has passed', async ($, on) => {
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

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 120 } })
  const isOpen = async (id: string) => (await pane.find({ key: `typekey-${id}` })) !== undefined
  const clickKey = (key: string, isAll = false) =>
    click(pane, { x: 0, y: 0, in: key, ...(isAll ? { alt: true as const } : {}) })
  await clickKey('select-i2')
  await clock.settle()
  await clickKey('collapse-i2', true)
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, true])

  await clock.advance(PRESS_GUARD_MS)
  await clickKey('collapse-i2', true)
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, false])
})

test('a terminal row’s button, open or collapsed, draws every line out to the same right edge, so a click beside short text presses it', async ($, on) => {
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

  for (const bodyColumns of [80, 24]) {
    const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } })
    const edges = async (key: string) => ((await pane.find({ key }))?.text ?? '').split('\n').map(cellWidth)
    const open = await edges('collapse-i1')
    const collapsed = await edges('title-i2')
    expect(new Set([...open, ...collapsed]).size).toBe(1)
    expect(open[0]).toBeGreaterThan(bodyColumns / 2)
    await pane.unmount()
  }
})
