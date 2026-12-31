import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { isResumeRequested } from '../core/view/banners'
import type { Session } from '../types'
import { LEDGER_REPLY, w, world } from './hooks-world'
import {
  BAND,
  PANE,
  failTurn,
  openPermissionDialog,
  sidebarLines,
  sidebarTokens,
  NO_COUNTS,
  promptIn,
} from './hooks-helpers'

test('a stop and an open permission prompt lead the sidebar line until they clear', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HERDR_PANE_ID: 'p1' })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await openPermissionDialog($, 'u1', { command: 'git push', description: 'Push main to origin' })
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('Allow: push main to origin?')
  await $.tool.call({
    tool: 'Bash',
    command: 'git push',
    description: 'Push main to origin',
    tool_use_id: 'u1',
  } as never)
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('')

  await failTurn($, 'Please run /login · API Error: 401 Invalid API key', 't1')
  await clock.settle()
  expect(sidebarLines().at(-1)).toBe('! Not signed in')
  expect(sidebarTokens()).toMatchObject({ ...NO_COUNTS, 'inbox-stop': '! Not signed in' })
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  expect(await band.find({ text: /Run \/login, then send a message\./ })).toBeDefined()
  expect(await band.find({ key: 'open-inbox' })).toBeDefined()
  expect(await band.find({ text: /Nothing needed|May be out of date/ })).toBeUndefined()
  const pane = await $.ui.mount(PANE)
  expect(await pane.findAll({ type: 'Text', text: /^Not signed in\.$/ })).toHaveLength(1)
  expect(await pane.find({ key: 'resume' })).toBeUndefined()
  expect(await band.find({ key: 'resume' })).toBeUndefined()
  await $.turn.start({ text: 'logged in, go on', turnId: 't2' })
  await clock.settle()
  expect(await band.find({ text: /Stopped/ })).toBeUndefined()
  expect(sidebarLines().at(-1)).toBe('')
  expect(sidebarTokens()).toMatchObject(NO_COUNTS)

  await failTurn($, 'API Error: 500 Internal server error', 't2b')
  await clock.settle()
  expect(await pane.find({ text: /API error \(unknown\)\./ })).toBeDefined()
  expect(await band.find({ key: 'resume' })).toBeDefined()
  await pane.press({ key: 'resume' })
  await clock.settle()
  expect(w.sent.at(-1)).toBe('Continue')
  expect((await band.find({ key: 'resume' }))?.props.label).toBe('Resuming…')
  expect((await pane.find({ key: 'resume' }))?.props.label).toBe('Resuming…')
  await band.press({ key: 'resume' })
  await pane.press({ key: 'resume' })
  await clock.settle()
  expect(w.sent.filter(text => text === 'Continue')).toHaveLength(1)
  await $.turn.start({ text: 'Continue', turnId: 't3' })
  await clock.settle()
  expect(await pane.find({ text: /Stopped/ })).toBeUndefined()
})

test('a delayed Resume refusal belongs only to the stop and conversation that sent it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })

  const holdResume = async (reason: string) => {
    let entered!: () => void
    let release!: () => void
    const inSubmit = new Promise<void>(resolve => (entered = resolve))
    const held = new Promise<void>(resolve => (release = resolve))
    w.submitAnswer = {
      drop: reason,
      beforeDrop: async () => {
        entered()
        await held
      },
    }
    await band.press({ key: 'resume' })
    await inSubmit
    return release
  }

  await failTurn($, 'API Error: 500 Internal server error', 't1')
  const releaseFirst = await holdResume('first refusal')
  await $.turn.start({ text: 'go on', turnId: 't2' })
  await failTurn($, 'API Error: 500 Internal server error', 't2')
  releaseFirst()
  await clock.settle()
  expect(await band.find({ text: /first refusal/ })).toBeUndefined()

  const releaseSecond = await holdResume('old session refusal')
  await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
  await promptIn($, 'session-2')
  await failTurn($, 'API Error: 500 Internal server error', 't3')
  releaseSecond()
  await clock.settle()
  expect(await band.find({ text: /old session refusal/ })).toBeUndefined()
  expect(await band.find({ key: 'resume' })).toBeDefined()
})

test('a Resume pressed in the mod is saved as the session’s Resume, so other looks read it and a refusal shows from it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let saved: Pick<Session, 'stop' | 'lastActions' | 'presence' | 'sent'> | null = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    saved = e.value as never
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  const savedResume = () => (saved ? { isSent: isResumeRequested(saved), last: saved.lastActions.session } : null)

  await failTurn($, 'API Error: 500 Internal server error', 't1')
  await clock.settle()
  await band.press({ key: 'resume' })
  await clock.settle()
  expect(savedResume()).toMatchObject({ isSent: true, last: { action: 'resume' } })
  await $.turn.start({ text: 'Continue', turnId: 't2' })
  await clock.advance(1000)

  await failTurn($, 'API Error: 500 Internal server error', 't2')
  await clock.settle()
  w.submitAnswer = { drop: 'the session refused it' }
  await band.press({ key: 'resume' })
  await clock.settle()
  expect(savedResume()).toMatchObject({ isSent: false, last: { delivery: { state: 'failed' } } })
  expect(await band.find({ text: /Not sent: .*refused/ })).toBeDefined()
  expect((await band.find({ key: 'resume' }))?.props.label).toBe('Resume')
})

test('a Resume press the session could not save shows why under the stop in the band and the pane, and Resume stays', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let isRefusing = false
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) =>
    isRefusing ? { deny: 'disk full' } : next(e),
  )
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  const pane = await $.ui.mount(PANE)

  await failTurn($, 'API Error: 500 Internal server error', 't1')
  await clock.settle()
  isRefusing = true
  await band.press({ key: 'resume' })
  await clock.settle()

  expect(await band.find({ text: /Not sent: .*disk full/ })).toBeDefined()
  expect(await pane.find({ text: /Not sent: .*disk full/ })).toBeDefined()
  expect((await band.find({ key: 'resume' }))?.props.label).toBe('Resume')
})

test('a turn an API error ended shows its stop from the error text in the transcript', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  const said = (text: string) => [{ role: 'assistant' as const, text, toolUses: [] as never[] }]
  const fail = (turnId: string) =>
    $.turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId, reason: 'error' })

  w.transcriptRows = said("You've hit your limit · resets 7:33pm (America/Los_Angeles)")
  await $.turn.start({ text: 'go', turnId: 't1' })
  await fail('t1')
  await clock.settle()
  expect(await band.find({ text: /Resume after 7:33pm\./ })).toBeDefined()

  w.transcriptRows = said('Please run /login · API Error: 401 Invalid API key')
  await $.turn.start({ text: 'go', turnId: 't2' })
  await fail('t2')
  await clock.settle()
  expect(await band.find({ text: /Run \/login, then send a message\./ })).toBeDefined()

  w.transcriptRows = said('There was an issue with the selected model.')
  await $.turn.start({ text: 'go', turnId: 't3' })
  await fail('t3')
  await clock.settle()
  expect(await band.find({ key: 'resume' })).toBeDefined()

  w.transcriptRows = said('API Error: Server is temporarily limiting requests (not your usage limit)')
  await $.turn.start({ text: 'go', turnId: 't3b' })
  await fail('t3b')
  await clock.settle()
  expect(await band.find({ text: /the API is limiting requests/ })).toBeDefined()
})

test('a stop does not come back when the next turn starts before its transcript is read', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  const isStopShown = async () => (await band.find({ text: /Stopped|Resume after/ })) !== undefined
  let release: () => void = () => undefined
  w.messagesHold = new Promise<void>(resolve => (release = resolve))
  w.transcriptRows = [
    { role: 'assistant', text: "You've hit your limit · resets 7:33pm (America/Los_Angeles)", toolUses: [] },
  ]

  await $.turn.start({ text: 'go', turnId: 't1' })
  const ending = $.turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId: 't1', reason: 'error' })
  await clock.settle()
  expect(await isStopShown()).toBe(true)

  await clock.advance(1_000)
  await $.turn.start({ text: 'go on', turnId: 't2' })
  release()
  await ending
  await clock.settle()
  expect(await isStopShown()).toBe(false)

  await $.turn.complete({ answer: 'Done.', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  expect(await isStopShown()).toBe(false)
})

test('while a permission prompt is open, the band says Claude waits and the Asks tab lists the prompt, then that nothing waits once it clears', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  const terminalBand = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  const desktopBand = await $.ui.mount({ plugin: 'inbox', surface: 'desktop', ...BAND })
  await openPermissionDialog($, 'u1', { command: 'git push' })
  await clock.settle()
  for (const band of [terminalBand, desktopBand])
    expect(await band.find({ text: /^Claude is waiting for your permission$/ })).toBeDefined()
  expect(await pane.find({ text: /Allow Claude to run git push\?/ })).toBeDefined()
  expect(await pane.find({ text: /^Answer in Claude's dialog\.$/ })).toBeDefined()
  for (const band of [terminalBand, desktopBand])
    expect(await band.find({ text: /^Nothing needed$/ })).toBeUndefined()
  expect(await pane.find({ text: /^All caught up$/ })).toBeUndefined()
  await $.tool.call({ tool: 'Bash', command: 'git push', tool_use_id: 'u1' } as never)
  await clock.settle()
  expect(await pane.find({ text: /Allow Claude to run git push\?/ })).toBeUndefined()
  for (const drawn of [pane, terminalBand, desktopBand])
    expect(await drawn.find({ text: /^Claude is waiting for your permission$/ })).toBeUndefined()
  for (const band of [terminalBand, desktopBand])
    expect(await band.find({ text: /^Nothing needed$/ })).toBeDefined()
  expect(await pane.find({ text: /^All caught up$/ })).toBeDefined()
})

test('while a permission prompt is open and a row waits, the band keeps its counts and the Asks tab lists the prompt above the row, which stays open', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'task', ask: 'Sign in to npm' })
  const pane = await $.ui.mount(PANE)
  await openPermissionDialog($, 'u1', { command: 'git push' })
  await clock.settle()
  const texts = (await pane.findAll({ type: 'Text' })).map(t => t.text ?? '')
  const promptAt = texts.findIndex(t => /Allow Claude to run git push\?/.test(t))
  expect(promptAt).toBeGreaterThanOrEqual(0)
  expect(promptAt).toBeLessThan(texts.findIndex(t => /Sign in to npm/.test(t)))
  expect((await pane.findAll({ type: 'Button' })).some(b => /^done-/.test(b.key ?? ''))).toBe(true)
  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ plugin: 'inbox', surface, ...BAND })
    expect(await band.find({ text: /^Asks 1$/ })).toBeDefined()
    expect(await band.find({ text: /waiting for your permission/ })).toBeUndefined()
    await band.unmount()
  }
})

test('a /login that signs in clears the sign-in stop and runs the update it held, and one that was interrupted or left requests on an API key keeps the stop', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('model.fork', () => ({
    value: {
      isAnswered: true,
      text: w.ledgerReply,
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  }))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const band = await $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  const commandRow = (text: string) =>
    $.session.append({
      message: { type: 'user', role: 'user', content: [{ type: 'text', text }] },
      door: 'command',
      uuid: crypto.randomUUID(),
    } as never)
  const login = async (output: string) => {
    await commandRow(
      '<command-name>/login</command-name>\n<command-message>login</command-message>\n<command-args></command-args>',
    )
    await commandRow(`<local-command-stdout>${output}</local-command-stdout>`)
    await clock.settle()
  }

  w.ledgerReply = 'not a ledger answer'
  await $.turn.start({ text: 'add a greeting cli', turnId: 't1' })
  await $.turn.complete({ answer: 'Which runtime?', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  await $.turn.start({ text: 'go on', turnId: 't2' })
  await failTurn($, 'Please run /login · API Error: 401 Invalid API key', 't2')
  await clock.settle()
  expect(await band.find({ text: /^Not signed in\.$/ })).toBeDefined()

  await login('Login interrupted')
  expect(await band.find({ text: /^Not signed in\.$/ })).toBeDefined()
  await login('Signed in, but requests still use ANTHROPIC_API_KEY. To use this login, unset ANTHROPIC_API_KEY.')
  expect(await band.find({ text: /^Not signed in\.$/ })).toBeDefined()

  w.ledgerReply = LEDGER_REPLY
  w.transcriptRows = [
    { role: 'user', text: 'add a greeting cli', toolUses: [] },
    { role: 'assistant', text: 'Which runtime?', toolUses: [] },
  ]
  await login('Login successful')
  expect(await band.find({ text: /^Not signed in\.$/ })).toBeUndefined()
  expect(await band.find({ text: /^Asks $/ })).toBeDefined()
})

test('a sign-in stop outlives the session, and clears once the inbox model answers after it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let isForkAnswered = false
  on('model.fork', () =>
    isForkAnswered
      ? {
          value: {
            isAnswered: true,
            text: LEDGER_REPLY,
            usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          },
        }
      : { deny: 'not signed in' },
  )
  const restart = async () => {
    await $.session.end({ reason: 'other', sessionId: 'session-1' } as never)
    await clock.settle()
    await clock.advance(1_000)
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await clock.settle()
    return $.ui.mount({ plugin: 'inbox', surface: 'terminal', ...BAND })
  }
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'hi', turnId: 't1' })
  await failTurn($, 'Please run /login · API Error: 401 Invalid API key', 't1')
  await clock.settle()

  expect(await (await restart()).find({ text: /^Not signed in\.$/ })).toBeDefined()
  isForkAnswered = true
  expect(await (await restart()).find({ text: /^Not signed in\.$/ })).toBeUndefined()
})
