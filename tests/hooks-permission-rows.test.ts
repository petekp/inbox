import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Engine } from 'claude-code/testing'
import { w, world } from './hooks-world'
import { sidebarLines } from './hooks-helpers'

const PUSH = { command: 'git push', description: 'Push main to origin' }

const PUSH_ROW = 'Allow: push main to origin?'

const OTHER = { command: 'ls', description: 'List files' }

const OTHER_ROW = 'Allow: list files?'

function permissionCalls($: Engine) {
  return {
    ask(use: string | null, input: Record<string, string> = PUSH) {
      w.toolVerdict = 'ask'
      return $.tool.check({ tool: 'Bash', input, ...(use === null ? {} : { tool_use_id: use }) } as never)
    },
    allow(use: string) {
      w.toolVerdict = 'allow'
      return $.tool.check({ tool: 'Bash', input: PUSH, tool_use_id: use } as never)
    },
    run(use: string, input: Record<string, string> = PUSH) {
      w.toolVerdict = 'allow'
      return $.tool.call({ tool: 'Bash', ...input, tool_use_id: use } as never)
    },
    started(use: string, input: Record<string, string>) {
      return $.tool.run({ tool: 'Bash', ...input, tool_use_id: use } as never)
    },
    dialog() {
      return $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
    },
    busy() {
      return $.session.state({ status: 'busy' })
    },
  }
}

test('an ask shows its row only while session.state reports a permission dialog, and busy closes it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HERDR_PANE_ID: 'p1' })
  const calls = permissionCalls($)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await calls.ask('u1')
  await clock.advance(10_000)
  await clock.settle()
  expect(sidebarLines()).not.toContain(PUSH_ROW)
  await calls.dialog()
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe(PUSH_ROW)
  await calls.busy()
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('')

  await $.session.state({ status: 'waiting', waitingFor: 'input needed' })
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('')
})

test('in a Herdr app terminal, the published session holds what the open dialog asks and the command it is for', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: '/app', HOME: '/home/person' })
  const calls = permissionCalls($)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await calls.ask('u1')
  await calls.dialog()
  await clock.settle()
  const path = Object.keys(w.written).find(p => p.startsWith('/app/inbox/sessions/')) ?? ''
  expect(JSON.parse(w.written[path] ?? '{}')).toMatchObject({
    openDialog: 'permission',
    openDialogText: 'Claude to push main to origin',
    openDialogCommand: 'git push',
  })
})

test('a dialog reported before the verdict query answers shows the row once it answers ask', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HERDR_PANE_ID: 'p1' })
  const calls = permissionCalls($)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const asked = calls.ask('u1')
  await calls.dialog()
  await asked
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe(PUSH_ROW)
})

test('a call the verdict query allows shows no row, and names the row if a dialog opens before it runs', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HERDR_PANE_ID: 'p1' })
  const calls = permissionCalls($)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const lines = sidebarLines().length
  await calls.allow('u1')
  await clock.advance(10_000)
  await clock.settle()
  expect(sidebarLines().slice(lines)).toEqual([])
  await calls.dialog()
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe(PUSH_ROW)
  await calls.run('u1')
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('')
})

test('a dialog no noted call accounts for shows a row that names no call, and busy closes it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HERDR_PANE_ID: 'p1' })
  const calls = permissionCalls($)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await calls.ask(null)
  await calls.dialog()
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('Allow: use a tool?')
  await calls.busy()
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('')
})

test('a question dialog that session.state reports as a permission prompt leaves no row once answered', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HERDR_PANE_ID: 'p1' })
  const question = { question: 'Push the fix now?', options: [{ label: 'Push now' }, { label: 'Wait' }] }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  let answer = () => undefined as void
  w.toolHold = new Promise<void>(resolve => (answer = resolve))
  w.dialogAnswer = { result: {}, text: 'User has answered: Push now' }
  const asked = $.tool.call({ tool: 'AskUserQuestion', questions: [question], tool_use_id: 'q1' } as never)
  await clock.settle()
  await permissionCalls($).dialog()
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('Push the fix now?')
  answer()
  await asked
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('')
})

test('with two calls waiting, the row names the oldest, then the next once the first runs with no new dialog state', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HERDR_PANE_ID: 'p1' })
  const calls = permissionCalls($)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await calls.ask('u1')
  await calls.ask('u2', OTHER)
  await calls.dialog()
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe(PUSH_ROW)
  await calls.run('u1')
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe(OTHER_ROW)
})

test('a call allowed to run clears its row before the tool returns, and another call starting leaves it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HERDR_PANE_ID: 'p1' })
  const calls = permissionCalls($)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await calls.ask('u1')
  await calls.dialog()
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe(PUSH_ROW)
  let release = () => {}
  w.toolHold = new Promise<void>(resolve => (release = resolve))
  const running = [calls.started('other', OTHER)]
  try {
    await clock.settle()
    expect(sidebarLines().at(-1)).toBe(PUSH_ROW)
    running.push(calls.started('u1', PUSH))
    await clock.settle()
    expect(sidebarLines().at(-1)).toBe('')
  } finally {
    release()
    await Promise.all(running)
    w.toolHold = null
  }
})
