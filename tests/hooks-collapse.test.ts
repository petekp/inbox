import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { PRESS_GUARD_MS, SETTLED_MS } from '../core/view/timing'
import { cellWidth } from '../core/domain/text'
import { LEDGER_REPLY, w, world } from './hooks-world'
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
  await clock.advance(SETTLED_MS)
  await $.turn.start({ text: 'Node', turnId: 't2' })
  await clock.advance(PRESS_GUARD_MS)
  await clickKey('collapse-i2')
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, false])

  await clickKey('select-i1', true)
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, true])
})

test('ten quick clicks on a row’s title turn it ten times, and an Option-click right after the one that opened it folds every row', async ($, on) => {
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
  const forms: boolean[] = []
  for (let n = 0; n < 10; n++) {
    await clickKey((await isOpen('i2')) ? 'collapse-i2' : 'select-i2')
    await clock.settle()
    forms.push(await isOpen('i2'))
  }
  expect(forms).toEqual(Array.from({ length: 10 }, (_, n) => n % 2 === 0))

  await clickKey('select-i2')
  await clock.settle()
  await clickKey('collapse-i2', true)
  await clock.settle()
  expect([await isOpen('i1'), await isOpen('i2')]).toEqual([false, false])
})

const WIDE_TITLE = '歩いているときや運転しているときにも通知を表示しますか、それとも隠しますか'
const LONG_REPLY = 'Use the one the rest of the team already runs, so nobody has to install a second runtime'

test('a terminal row’s button, open or collapsed, draws every line out to the same right edge, also a long status and a wide-character title, and keeps the row’s age there', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.ledgerReply = `${LEDGER_REPLY}\nNEW: decide | 3 | ${WIDE_TITLE} | - | no`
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

  await clock.advance(PRESS_GUARD_MS)
  const first = await $.ui.mount(PANE)
  await first.press({ key: 'typekey-i1' })
  await first.input({ key: await replyKey(first, 'i1'), text: LONG_REPLY })
  await clock.advance(SETTLED_MS)
  await first.unmount()

  for (const bodyColumns of [80, 60, 24]) {
    const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } })
    const press = async (key: string) => {
      await clock.advance(PRESS_GUARD_MS)
      await pane.press({ key })
      await clock.settle()
    }
    const linesOf = async (key: string) => ((await pane.find({ key }))?.text ?? '').split('\n')
    await press('title-i1')
    const rows = [await linesOf('collapse-i1'), await linesOf('title-i2'), await linesOf('title-i3')]
    await press('collapse-i1')
    rows.push(await linesOf('title-i1'))
    expect(new Set(rows.flat().map(cellWidth)).size).toBe(1)
    expect(rows.map(r => /\s(now|\dm)$/.test(r[0] ?? ''))).toEqual([true, true, true, true])
    expect(cellWidth(rows[0]?.[0] ?? '')).toBeGreaterThan(bodyColumns / 2)
    await pane.unmount()
  }
})

const failedCheck = (name: string) => ({
  __typename: 'CheckRun',
  name,
  workflowName: 'Continuous integration',
  status: 'COMPLETED',
  conclusion: 'FAILURE',
  startedAt: '1970-01-01T00:00:00Z',
  completedAt: '1970-01-01T00:10:00Z',
})

test('a narrow terminal cuts a check’s long workflow name before the check’s own name, and keeps the row’s age at its right edge', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.ghAnswers.push(
    {
      match: argv => argv.includes('view') && argv.includes('12'),
      stdout: JSON.stringify({
        number: 12,
        title: 'Add a greeting CLI',
        url: 'https://github.com/acme/greet/pull/12',
        isDraft: false,
        state: 'OPEN',
        baseRefName: 'main',
        mergeable: 'MERGEABLE',
        reviewDecision: '',
        statusCheckRollup: [failedCheck('Build'), failedCheck('Lint and type check')],
      }),
    },
    {
      match: argv => argv.includes('graphql'),
      stdout: JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } }),
    },
  )

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'open the PR', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({
    answer: 'Opened https://github.com/acme/greet/pull/12.',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
  await clock.settle()

  const wide = await $.ui.mount(PANE)
  await wide.press({ key: 'tab-prs' })
  await clock.settle()
  await wide.unmount()

  for (const bodyColumns of [80, 44, 38]) {
    const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } })
    const lines = (await pane.find({ type: 'Button', text: /Lint and/ }))?.text.split('\n') ?? []
    expect(lines[0]).toMatch(/^Contin.* \/ Lint and.*\s7m$/)
    const words = lines.map(l => l.replace(/\s7m$/, '').trim())
    expect(words.join(' ')).toContain('Lint and type check')
    expect(new Set(lines.map(cellWidth)).size).toBe(1)
    await pane.unmount()
  }
})
