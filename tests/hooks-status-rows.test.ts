import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Mounted } from 'claude-code/testing'
import { SESSION_VERSION } from '../core/domain/session-version'
import { emptySession } from '../core/view/session-files'
import { STATUS_TEXT_LINES } from '../core/view/status-page'
import { FIXES, withFailedFixes } from './failed-fix-session'
import { w, world } from './hooks-world'
import { click, PANE } from './hooks-helpers'

test('on the Status, where a subject stands goes under its name, wraps to three lines at the docked width and is cut with an ellipsis past them, in the terminal and on desktop', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  const name = 'Help text for every greeting command'
  const text = 'being written with examples, defaults, descriptions, environment variables, configuration precedence'
  w.statusReply = [
    'HEAD: Adding a greeting CLI | Building a CLI that greets by name',
    `NEW: working | ${name} | ${text}`,
    'NEW: working | Loud flag | after help',
  ].join('\n')

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const terminal = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 40 } })
  await terminal.press({ key: 'tab-key-overview' })
  await clock.settle()
  const textOf = async (pane: Pick<Mounted, 'find'>, key: string) => (await pane.find({ key }))?.text
  const lines = (await textOf(terminal, 'status-s1-text'))!.split('\n')
  expect(await textOf(terminal, 'status-s1-name')).toBe('Help text for every greeting\ncommand')
  expect(lines).toHaveLength(STATUS_TEXT_LINES)
  expect(lines[0]).toBe('being written with examples,')
  expect(lines.at(-1)).toMatch(/…$/)
  expect(await textOf(terminal, 'status-s2-name')).toBe('Loud flag')
  expect(await textOf(terminal, 'status-s2-text')).toBe('after help')
  await terminal.redraw({ ...PANE.props, bodyColumns: 120 })
  expect(await textOf(terminal, 'status-s1-text')).toBe(text)

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 30 } })
  await click(desktop, { x: 0, y: 1, in: 'tabs' })
  await clock.settle()
  const shown = (await textOf(desktop, 'status-s1-text'))!
  expect(shown).toMatch(/^being written with .+…$/)
  expect(shown.length).toBeLessThan(text.length)
  await desktop.redraw({ ...PANE.props, bodyColumns: 120 })
  expect(await textOf(desktop, 'status-s1-text')).toBe(text)
})

test('on the Status in the terminal, a row under a step hangs from its mark by └─, the line runs beside each wrapped line, and in a pane too narrow for the full step they step in two cells and keep their arms', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'inbox', args: 'demo' } as never)
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 34 } })
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  const tree = async (id: string) => (await pane.find({ key: `status-${id}-tree` }))?.text.split('\n').slice(0, 3)
  const textLines = async (id: string) => (await pane.find({ key: `status-${id}-name` }))?.text.split('\n')

  expect(await tree('m2')).toEqual(['│', '│', '│'])
  expect(await tree('c3')).toEqual(['└─', ' ', ' '])
  expect(await tree('m3')).toEqual(['│', '│', '│'])
  expect(await tree('m3-d11')).toEqual(['└─', ' ', ' '])
  expect(await tree('m5')).toEqual(['│', '│', '│'])
  expect(await tree('s5')).toEqual(['└─', ' ', ' '])
  expect(await textLines('c3')).not.toHaveLength(1)
  await pane.redraw({ ...PANE.props, bodyColumns: 120 })
  expect(await textLines('c3')).toEqual(['Tune how hard a pinch must be'])
  await pane.redraw({ ...PANE.props, bodyColumns: 22 })
  expect(await tree('c3')).toEqual(['└─', ' ', ' '])
  expect(await textLines('c3')).toEqual(['Tune how', 'hard a pinch', 'must be'])
})

test('on the Status in the terminal, each row under a step hangs from its mark by ├─, and the last by └─', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  w.statusReply = `${ownedSteps}\nLINK: i2 | Runtime`
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 80 } })
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  const armOf = async (id: string) => (await pane.find({ key: `status-${id}-tree` }))?.text.split('\n')[0]

  expect(await armOf('m1-i1')).toBe('├─')
  expect(await armOf('m1-i2')).toBe('└─')
})

const ownedSteps = [
  'NEW: working | Runtime | Node or Python',
  'LINK: i1 | Runtime',
  'NEW: working | Help text | being written',
  'GOAL: Greeting CLI on npm | queued Runtime chosen; working Help text written; queued Published',
  'SERVES: s1 | m1',
  'SERVES: s2 | m2',
].join('\n')

for (const look of ['terminal', 'desktop'] as const)
  test(`in the ${look} look, a step says that it waits on the person beside its name, and under it in a pane too narrow for both`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.paneState = { isShown: true, isFocused: true }
    w.surfaces = [look]
    w.statusReply = ownedSteps
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
    await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
    await clock.settle()
    await $.turn.start({ text: 'go on', turnId: 't2' })
    await clock.settle()
    const pane = await $.ui.mount({ ...PANE, surface: look, props: { ...PANE.props, bodyColumns: 80 } })
    if (look === 'terminal') await pane.press({ key: 'tab-key-overview' })
    else await pane.post({ tab: 'overview' }, { in: 'tabs' })
    await clock.settle()
    const row = async (id: string) => (await pane.find({ key: `status-${id}` }))?.text ?? ''

    expect(await row('m1')).toMatch(/Runtime chosen\s*Needs you/)
    for (const [id, title] of [
      ['m2', 'Help text written'],
      ['m3', 'Published'],
    ] as const) {
      const text = await row(id)
      expect(text).toContain(title)
      expect(text).not.toMatch(/Needs you|Waits on/)
    }
    await pane.redraw({ ...PANE.props, bodyColumns: 20 })
    expect(await row('m1')).toContain('Needs you')
  })

test('on the Status in the terminal, a name and text of wide characters wrap at the same words as ones of the same cell widths in narrow characters', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  const narrow = 'abcdefghijkl abcdefghijkl abcdefghijkl abcdefghijkl'
  const wide = '検索検索検索 検索検索検索 検索検索検索 検索検索検索'
  w.statusReply = [
    'HEAD: Searching | Adding search',
    `NEW: working | ${narrow} | ${narrow.replaceAll('abcdefghijkl', 'mnopqrstuvwx')}`,
    `NEW: working | ${wide} | ${wide.replaceAll('検索', '結果')}`,
  ].join('\n')

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add search', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const terminal = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 40 } })
  await terminal.press({ key: 'tab-key-overview' })
  await clock.settle()
  const wordsPerLine = async (key: string) => {
    const text = (await terminal.find({ key }))?.text
    if (!text) throw new Error(`Missing wrapped text for ${key}`)
    return text.split('\n').map(line => line.split(' ').length)
  }

  expect(await wordsPerLine('status-s2-name')).toEqual(await wordsPerLine('status-s1-name'))
  expect(await wordsPerLine('status-s2-text')).toEqual(await wordsPerLine('status-s1-text'))
  expect((await wordsPerLine('status-s1-name')).length).toBeGreaterThan(1)
})

for (const look of ['terminal', 'desktop'] as const)
  test(`in the ${look} look, two steps whose Fix was not sent each keep a Fix of their own under their text`, async ($, on) => {
    const now = 1_000_000_000
    const clock = mock.clock(on, { now })
    world($, on, [])
    w.paneState = { isShown: true, isFocused: true }
    w.surfaces = [look]
    const saved = { version: SESSION_VERSION, savedAt: now, ...withFailedFixes(emptySession(), now) }
    w.stored.set('s:session-1', JSON.stringify(saved))
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    const pane = await $.ui.mount({ ...PANE, surface: look })
    if (look === 'terminal') await pane.press({ key: 'tab-key-overview' })
    else await pane.post({ tab: 'overview' }, { in: 'tabs' })
    await clock.settle()
    const drawn = (await pane.findAll({})).flatMap(n => (n.key?.startsWith('check-fix-') ? [n.key] : []))
    expect(drawn).toEqual(FIXES.map(f => `check-fix-${f.line}`))

    const [, second] = FIXES
    if (second === undefined) throw new Error('the session has one Fix')
    await pane.press({ key: `check-fix-${second.line}` })
    await clock.settle()
    expect(w.sent.join()).toContain(`PR ${second.ref.replace('acme/app', '')} `)
  })
