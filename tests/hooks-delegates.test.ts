import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { HERDR_CHECK_MS } from '../core/remote/herdr'
import { w, world } from './hooks-world'
import { PANE, childrenOf, notice } from './hooks-helpers'
import { page, shape } from './status-helpers'

test('a Herdr delegate runs as a child from the command that starts it until a wait on it ends, keeps its id when prompted again, and at a turn’s end takes the state Herdr shows: blocked keeps it running, and ready ends it, finished once it had worked', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const delegates = () => childrenOf(w.stored).map(c => [c.kind, c.name, c.endedAt === null])

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'hand it off', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'Bash', command: 'herdr agent start fixer --cmd claude' })
  expect(delegates()).toEqual([['delegate', 'fixer', true]])
  await $.tool.call({ tool: 'Bash', command: 'herdr agent wait fixer --until working' })
  expect(delegates()).toEqual([['delegate', 'fixer', true]])
  await $.tool.call({ tool: 'Bash', command: 'herdr agent wait fixer --until idle' })
  expect(delegates()).toEqual([['delegate', 'fixer', false]])

  await $.tool.call({ tool: 'Bash', command: 'herdr agent prompt fixer "go on"' })
  w.otherToolAnswer = { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bw0' }, text: '' }
  await $.tool.call({ tool: 'Bash', command: 'herdr agent wait fixer --timeout 60000', run_in_background: true })
  await $.prompt.submit({ text: notice('bw0', 'completed'), wait: false, origin: { kind: 'task-notification' } })
  await clock.settle()
  expect(delegates()).toEqual([['delegate', 'fixer', true]])
  w.otherToolAnswer = { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bw1' }, text: '' }
  await $.tool.call({ tool: 'Bash', command: 'herdr agent wait fixer', run_in_background: true })
  expect(delegates()).toEqual([['delegate', 'fixer', true]])
  await $.prompt.submit({ text: notice('bw1', 'completed'), wait: false, origin: { kind: 'task-notification' } })
  await clock.settle()
  expect(delegates()).toEqual([['delegate', 'fixer', false]])
  expect(childrenOf(w.stored)).toHaveLength(1)

  await $.tool.call({ tool: 'Bash', command: 'herdr agent start reviewer --cmd codex' })
  await $.tool.call({ tool: 'Bash', command: 'herdr agent start helper --cmd codex' })
  await clock.advance(60_000)
  await $.tool.call({ tool: 'Bash', command: 'herdr agent prompt scout "look around"' })
  await clock.advance(5_000)
  const agents = [
    { name: 'reviewer', agent_status: 'idle' },
    { name: 'helper', agent_status: 'working' },
    { name: 'scout', agent_status: 'idle' },
  ]
  w.ghAnswers.push({
    match: argv => argv.join(' ') === 'herdr agent list',
    stdout: JSON.stringify({ id: 'q', result: { type: 'agent_list', agents } }),
  })
  await $.turn.complete({ answer: 'Handed off.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(delegates()).toEqual([
    ['delegate', 'fixer', false],
    ['delegate', 'reviewer', false],
    ['delegate', 'helper', true],
    ['delegate', 'scout', true],
  ])

  await clock.advance(60_000)
  const later = [
    { name: 'helper', agent_status: 'blocked' },
    { name: 'scout', agent_status: 'done' },
  ]
  w.ghAnswers.unshift({
    match: argv => argv.join(' ') === 'herdr agent list',
    stdout: JSON.stringify({ id: 'q', result: { type: 'agent_list', agents: later } }),
  })
  await $.turn.complete({ answer: 'Still on it.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(childrenOf(w.stored).map(c => [c.name, c.endedAt === null, c.delegateState])).toEqual([
    ['fixer', false, 'working'],
    ['reviewer', false, null],
    ['helper', true, 'blocked'],
    ['scout', false, 'finished'],
  ])
})

test('a herdr agent command that was blocked adds no delegate row and leaves an ended one ended, and the same prompt once it ran adds one', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const delegates = () => childrenOf(w.stored).map(c => [c.name, c.endedAt === null])
  const bash = (command: string, use: string) => $.tool.call({ tool: 'Bash', command, tool_use_id: use } as never)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'hand it off', wait: false, origin: { kind: 'composer' } })
  await bash('git status', 'u1')
  w.toolVerdict = 'deny'
  await bash('herdr agent prompt fixer "fix it"', 'u2')
  await bash('herdr agent wait scout --until done', 'u3')
  expect(delegates()).toEqual([])

  w.toolVerdict = 'allow'
  await bash('herdr agent prompt fixer "fix it"', 'u4')
  expect(delegates()).toEqual([['fixer', true]])
  await bash('herdr agent wait fixer --until done', 'u5')
  w.toolVerdict = 'deny'
  await bash('herdr agent prompt fixer "again" && herdr agent wait fixer', 'u6')
  expect(delegates()).toEqual([['fixer', false]])
})

test('a herdr wait shows its delegate running while it waits, for a delegate with no row yet, and ends it once it returns', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const delegates = () => childrenOf(w.stored).map(c => [c.name, c.endedAt === null])

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'hand it off', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'Bash', command: 'git status', tool_use_id: 'u1' } as never)
  let release: () => void = () => undefined
  w.toolHold = new Promise<void>(resolve => (release = resolve))
  const wait = $.tool.call({ tool: 'Bash', command: 'herdr agent wait scout --until done', tool_use_id: 'u2' } as never)
  await clock.settle()
  expect(delegates()).toEqual([['scout', true]])

  release()
  await wait
  expect(delegates()).toEqual([['scout', false]])
})

test('while the Status shows a running delegate, the inbox asks Herdr each HERDR_CHECK_MS, with no turn ending, and stops once the Status hides', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const herdrAsks = () => w.ran.filter(argv => argv.join(' ') === 'herdr agent list').length
  const answer = (agent_status: string) =>
    w.ghAnswers.unshift({
      match: argv => argv.join(' ') === 'herdr agent list',
      stdout: JSON.stringify({ id: 'q', result: { type: 'agent_list', agents: [{ name: 'fixer', agent_status }] } }),
    })

  w.paneState = { isShown: true, isFocused: true }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'hand it off', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'Bash', command: 'herdr agent prompt fixer "fix it"' })
  await clock.advance(HERDR_CHECK_MS)
  answer('blocked')
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  const asked = herdrAsks()
  expect(asked).toBeGreaterThan(0)
  expect(childrenOf(w.stored).map(c => [c.endedAt === null, c.delegateState])).toEqual([[true, 'blocked']])

  answer('working')
  await clock.advance(HERDR_CHECK_MS)
  await clock.settle()
  expect(childrenOf(w.stored).map(c => [c.endedAt === null, c.delegateState])).toEqual([[true, 'working']])
  expect(await pane.find({ text: /fixer/ })).toBeDefined()

  await pane.press({ key: 'tab-key-needsYou' })
  await clock.advance(HERDR_CHECK_MS)
  await clock.settle()
  const afterHidden = herdrAsks()
  await clock.advance(3 * HERDR_CHECK_MS)
  await clock.settle()
  expect(herdrAsks()).toBe(afterHidden)
})

test('a delegate named by an id draws the focus its own session publishes to Herdr once Herdr shows it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  const agentList = (agents: object[]) =>
    w.ghAnswers.unshift({
      match: argv => argv.join(' ') === 'herdr agent list',
      stdout: JSON.stringify({ id: 'q', result: { type: 'agent_list', agents } }),
    })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'hand it off', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'Bash', command: 'herdr agent prompt pdfx2 "lay out the export"' })
  agentList([{ name: 'pdfx2', agent_status: 'blocked' }])
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  expect(await pane.find({ text: /pdfx2/ })).toBeDefined()

  const pdfx2 = { name: 'pdfx2', agent_status: 'working', tokens: { 'inbox-focus': 'Lay out the PDF export' } }
  agentList([pdfx2])
  await clock.advance(HERDR_CHECK_MS)
  await clock.settle()
  expect(await pane.find({ text: /Lay out the PDF export/ })).toBeDefined()
})

test('in a Herdr app terminal, a turn’s end shows the hc terminals that are children of the session as running delegates', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HC_TERMINAL_ID: 't9', HOME: '/home/person' })
  const terminals = [
    { address: 't9', labels: {} },
    { address: 't1', name: 'fixer', parent: 't9', status: { app: 'claude-code', state: 'working' }, labels: {} },
    { address: 't2', name: 'notes', parent: 't9', status: null, labels: {} },
  ]
  w.statusReply = 'NEW: working | Export | layout next\nLINK: c1 | s1'
  w.ghAnswers.push({
    match: argv => argv[0] === '/bin/sh' && String(argv.at(-1)).includes('terminal.list'),
    stdout: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { terminals } }),
  })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'hand it off', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Handed off.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()

  expect(childrenOf(w.stored).map(c => [c.kind, c.name, c.endedAt === null])).toEqual([['delegate', 'fixer', true]])
  expect(w.statusPrompts[0]).toContain('c1 | delegate | fixer | -')
  expect(
    shape(page(JSON.parse([...w.stored].find(([k]) => k.startsWith('s:'))![1]).ledger.overview, 1_000_000 + 1000).rows),
  ).toEqual(['● Export: layout next ┐', '└ ● fixer'])
})
