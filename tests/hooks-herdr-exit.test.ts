import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { w, world } from './hooks-world'
import { promptIn } from './hooks-helpers'

const APP_TERMINAL = { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: '/app', HOME: '/home/person' }
const labelCalls = () => w.ran.filter(argv => argv[0] === 'hc' && argv[1] === 'label')
const isSessionLabelCleared = (argv: string[]) => argv.includes('inbox.session=')

test('on exit, a Herdr report that is still running does not hold back clearing the terminal and removing the session file', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], APP_TERMINAL)
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const file = Object.keys(w.written).find(path => path.startsWith('/app/inbox/sessions/'))
  expect(file).toBeDefined()

  let release = () => {}
  const report = new Promise<void>(resolve => (release = resolve))
  const initialLabels = labelCalls().length
  w.ghAnswers = [
    {
      match: argv => argv[0] === 'hc' && argv[1] === 'label',
      stdout: '',
      hold: () => report,
    },
  ]
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Ship it?', options: ['yes', 'no'] })
  await clock.settle()
  const ended = $.session.end({ reason: 'other', sessionId: 'session-1' } as never)
  await clock.settle()

  try {
    if (!file) throw new Error('Missing the published session file')
    expect(w.written[file]).toBeUndefined()
    const duringExit = labelCalls().slice(initialLabels)
    expect(duringExit.some(argv => !isSessionLabelCleared(argv))).toBe(true)
    expect(duringExit.some(isSessionLabelCleared)).toBe(true)
  } finally {
    release()
    await ended
    await clock.settle()
  }
})

test('after exit, a later change does not publish the session again', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], APP_TERMINAL)
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  await $.session.end({ reason: 'other', sessionId: 'session-1' } as never)
  await clock.settle()
  const labelsAtExit = labelCalls().length
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Late?', options: ['yes', 'no'] })
  await clock.settle()

  expect(labelCalls()).toHaveLength(labelsAtExit)
  expect(Object.keys(w.written).filter(path => path.startsWith('/app/'))).toEqual([])
})

test('on exit, a report that is publishing the session when the exit starts leaves no file and no label for it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], APP_TERMINAL)
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()

  let release = () => {}
  let publishing = false
  const held = new Promise<void>(resolve => (release = resolve))
  w.holdMove = async argv => {
    if (!argv.some(arg => arg.startsWith('/app/inbox/sessions/'))) return
    publishing = true
    await held
  }
  const recording = $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'question',
    ask: 'Ship it?',
    options: ['yes', 'no'],
  })
  await clock.settle()
  expect(publishing).toBe(true)
  const ended = $.session.end({ reason: 'other', sessionId: 'session-1' } as never)
  await clock.settle()
  release()
  await Promise.all([recording, ended])
  await clock.settle()

  expect(Object.keys(w.written).filter(path => path.startsWith('/app/'))).toEqual([])
  expect(isSessionLabelCleared(labelCalls().at(-1) ?? [])).toBe(true)
})

test('after /clear, the inbox goes on publishing the session', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], APP_TERMINAL)
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
  await promptIn($, 'session-2')
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Ship it?', options: ['yes', 'no'] })
  await clock.settle()

  expect(labelCalls().at(-1)).toContain('inbox.needs-you=1')
})

test('when the plugin is turned off, the inbox clears the terminal and removes the session file, and keeps the saved conversation', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], APP_TERMINAL)
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask: 'Ship it?', options: ['yes', 'no'] })
  await clock.settle()
  const saved = w.stored.get('s:session-1')
  expect(JSON.parse(saved ?? '{}').ledger.items).toMatchObject([{ ask: 'Ship it?' }])
  await $.session.end({ reason: 'unload', sessionId: 'session-1' } as never)
  await clock.settle()

  expect(isSessionLabelCleared(labelCalls().at(-1) ?? [])).toBe(true)
  expect(Object.keys(w.written).filter(path => path.startsWith('/app/'))).toEqual([])
  expect(w.stored.get('s:session-1')).toEqual(saved)
})
