import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Session } from '../types'
import { PRESS_GUARD_MS } from '../core/view/timing'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { appliedCatchUp } from '../core/runtime/session-status'
import { cutOffTurn, noteActivity, recordPrompt, startTurn, turnStarted } from '../core/runtime/session-turns'
import { emptySession } from '../core/view/session-files'
import { w, world } from './hooks-world'
import { PANE, SAVED_SESSION, promptIn } from './hooks-helpers'

test('resumed into a conversation it cannot fork yet, it catches up from the transcript before any reply', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const prompts: string[] = []
  world($, on, prompts)
  on('session.turns', () => ({ value: 3 }))
  on('model.fork', () => ({ value: { isAnswered: false as const, reason: 'nothing-to-fork' as const } }))
  const said = (role: 'user' | 'assistant', text: string) => ({ role, text, toolUses: [] as never[] })
  w.transcriptRows = [
    said('user', 'Add a greeting CLI. Node or Python?'),
    said('user', 'inbox: what waits on the user, as of your last reply. Anything not listed here is closed.'),
    said('assistant', 'The plan is written. 1. Node or Python? 2. Name the command greet?'),
  ]

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const conversation = prompts.at(-1)?.match(/<conversation>\n([\s\S]*?)\n<\/conversation>/)?.[1]
  expect(conversation).toBe(
    'Person: Add a greeting CLI. Node or Python?\nAgent: The plan is written. 1. Node or Python? 2. Name the command greet?',
  )
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ text: /Use Node or Python\?/ })).toBeDefined()
  expect(await pane.find({ text: /couldn't update/ })).toBeUndefined()
})

test('a catch-up writes its Status with a separate call over the transcript', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.statusReply =
    'HEAD: Adding a greeting CLI | Building a CLI that greets by name\nNEW: queued | Command | named greet'
  let session: {
    ledger: { overview: { head: { title: string } | null; subjects: { name: string; status: string }[] } | null }
  } | null = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    session = e.value as never
    return next(e)
  })
  on('session.turns', () => ({ value: 3 }))
  const forkEfforts: unknown[] = []
  on('model.fork', (_$, e) => {
    forkEfforts.push(e.effort)
    return {
      value: {
        isAnswered: true,
        text: 'NONE',
        usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }
  })
  const said = (role: 'user' | 'assistant', text: string) => ({ role, text, toolUses: [] as never[] })
  w.transcriptRows = [
    said('user', 'Add a greeting CLI.'),
    said('assistant', 'The plan is written. Command named greet.'),
  ]

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()

  expect(forkEfforts).toEqual(['low'])
  expect(session!.ledger.overview).toMatchObject({
    head: { title: 'Adding a greeting CLI' },
    subjects: [{ name: 'Command', status: 'queued' }],
  })
  expect(w.statusPrompts.at(-1)).toContain('<conversation>\nPerson: Add a greeting CLI.')
})

test('a catch-up’s Status call waits for a failing Status call still out, and its answer clears the failure that call saved', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const failureCauses: (string | null)[] = []
  let session: Pick<Session, 'ledger' | 'overviewFailure'> | null = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    const written: Pick<Session, 'ledger' | 'overviewFailure'> = e.value as never
    session = written
    failureCauses.push(written.overviewFailure?.cause ?? null)
    return next(e)
  })
  on('model.fork', () => ({
    value: {
      isAnswered: true,
      text: 'NONE',
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  }))
  const said = (role: 'user' | 'assistant', text: string) => ({ role, text, toolUses: [] as never[] })
  w.transcriptRows = [
    said('user', 'Add a greeting CLI.'),
    said('assistant', 'The plan is written. Command named greet.'),
  ]
  const reply = async (answer: string, turnId: string) => {
    await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } })
    await $.turn.complete({ answer, durationMs: 5, isAborted: false, turnId, reason: 'answer' })
    await clock.settle()
  }
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  let release: () => void = () => undefined
  w.statusHold = new Promise<void>(resolve => (release = resolve))
  w.statusReply = [
    'The plan is written.',
    'Still prose.',
    'HEAD: Adding a greeting CLI | Building a CLI that greets by name',
  ]
  await reply('Plan ready.', 't1')
  w.ledgerReply = 'not a ledger'
  await reply('Using Node.', 't2')
  await reply('Named it greet.', 't3')
  expect(w.statusPrompts).toHaveLength(1)

  release()
  await clock.settle()
  expect(w.statusPrompts).toHaveLength(3)
  expect(w.statusPrompts[2]).toContain('<conversation>\nPerson: Add a greeting CLI.')
  expect(failureCauses).toContain('refused')
  expect(failureCauses.at(-1)).toBeNull()
  expect(session!.ledger.overview?.head?.title).toBe('Adding a greeting CLI')
})

test('after a failed update, the next reply catches up over the whole conversation', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  on('model.fork', () => ({
    value: {
      isAnswered: true,
      text: 'CLOSED: i1 | Node\nFIXED: f3 | fixed\nNEW: do | - | Review the welcome copy | - | -',
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  }))

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'README is stale',
    detail: 'It names the old command.',
  })

  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ text: /Use Node or Python\?/ })).toBeDefined()
  expect(await pane.find({ text: 'now' })).toBeDefined()
  expect(await pane.find({ key: 'explain-i2-key' })).toBeUndefined()
  await pane.press({ key: 'next' })
  expect(await pane.find({ key: 'explain-i2-key' })).toBeDefined()
  await pane.press({ key: 'previous' })
  expect(await pane.find({ key: 'explain-i1-key' })).toBeDefined()
  await pane.press({ key: 'previous' })
  expect(await pane.find({ key: 'explain-i2-key' })).toBeDefined()
  await pane.press({ key: 'next' })
  expect(await pane.find({ key: 'explain-i1-key' })).toBeDefined()
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'explain-i1-key' })
  expect(w.sent.at(-1)).toContain('"Use Node or Python?"\nOptions: Node / Python')
  expect(await pane.find({ text: /Use Node or Python\?/ })).toBeDefined()

  w.ledgerReply = 'not a ledger'
  await $.turn.complete({ answer: 'Using Node.', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  expect(await pane.find({ text: /couldn't update/ })).toBeDefined()
  await $.turn.complete({
    answer: 'Fixed the README too.',
    durationMs: 5,
    isAborted: false,
    turnId: 't3',
    reason: 'answer',
  })
  await clock.settle()
  expect(await pane.find({ key: 'row-i1' })).toBeUndefined()
  expect(await pane.find({ text: /^Use Node or Python\?$/ })).toBeDefined()
  expect(await pane.find({ text: /·\sNode$/ })).toBeDefined()
  expect(await pane.find({ text: /Name the command greet\?/ })).toBeDefined()
  expect(await pane.find({ text: /Review the welcome copy/ })).toBeDefined()
  expect(await pane.find({ text: /couldn't update/ })).toBeUndefined()
  await clock.advance(1)
  await pane.press({ key: 'tab-findings' })
  await clock.settle()
  expect(await pane.find({ key: 'row-f3' })).toBeUndefined()
  expect(await pane.find({ key: 'settled-f3' })).toBeUndefined()
})

test('a forked catch-up takes no answer when only another agent wrote to the agent', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('model.fork', () => ({
    value: {
      isAnswered: true,
      text: 'CLOSED: i1 | Yes',
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  }))
  const said = (role: 'user' | 'assistant', text: string) => ({ role, text, toolUses: [] as never[] })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'question',
    ask: 'Deploy the billing service?',
    options: ['Yes', 'No'],
  })
  await clock.advance(1)
  w.ledgerReply = 'not a ledger'
  for (const [turnId, text] of [
    ['t1', '<hc from=lead>status?</hc>'],
    ['t2', '<hc from=lead>any news?</hc>'],
  ] as const) {
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    w.transcriptRows = [...w.transcriptRows, said('user', text), said('assistant', 'Waiting for approval.')]
    await $.turn.complete({
      answer: 'Waiting for approval.',
      durationMs: 5,
      isAborted: false,
      turnId,
      reason: 'answer',
    })
    await clock.settle()
  }

  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ key: 'row-i1' })).toBeDefined()
})

test('a failed forked catch-up is saved with no model, since the fork runs on the conversation’s model', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let session: Pick<Session, 'callFailures'> | null = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    session = e.value as never
    return next(e)
  })
  on('model.fork', () => ({
    value: {
      isAnswered: false as const,
      reason: 'api-error' as const,
      status: 529,
      error: 'overloaded' as const,
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  }))

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  w.ledgerReply = 'not a ledger'
  await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Using Node.', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  await $.prompt.submit({ text: 'and then', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Named it greet.', durationMs: 5, isAborted: false, turnId: 't3', reason: 'answer' })
  await clock.settle()

  expect(session!.callFailures.ledger.lastFailure).toMatchObject({ reads: 'catch-up', model: null })
})

test('a reload that cuts off the end-of-turn hook catches up on load, and a subagent’s turn leaves nothing to catch up', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let forks = 0
  on('model.fork', () => {
    forks++
    return {
      value: {
        isAnswered: true,
        text: 'NEW: decide | - | Push the branch to origin? | yes / no | yes',
        usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }
  })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'add a greeting cli', turnId: 't1' })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const updates = forks
  await $.turn.start({ text: 'Look around the repo', turnId: 's1', agentId: 'a1' })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(forks).toBe(updates)

  await $.turn.start({ text: '', turnId: 't2' })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ text: /Push the branch to origin\?/ })).toBeDefined()
})

test('a prompt after a reload cut off a turn reads only its own words, since the load caught up over the cut-off turn', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const prompts: string[] = []
  world($, on, prompts)
  let forks = 0
  on('model.fork', () => {
    forks++
    return {
      value: {
        isAnswered: true,
        text: 'NEW: decide | - | Push the branch to origin? | yes / no | yes',
        usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }
  })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add a greeting cli', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'add a greeting cli', turnId: 't1' })
  await $.turn.complete({ answer: 'Plan ready.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  await $.prompt.submit({ text: 'write the tests first', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'write the tests first', turnId: 't2' })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(forks).toBe(1)

  await $.prompt.submit({ text: 'name it greet', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'name it greet', turnId: 't3' })
  await $.turn.complete({ answer: 'Named it greet.', durationMs: 5, isAborted: false, turnId: 't3', reason: 'answer' })
  await clock.settle()

  expect(forks).toBe(1)
  expect(prompts).toHaveLength(2)
  expect(prompts[1]).toContain('name it greet')
  expect(prompts[1]).not.toContain('write the tests first')
})

test('turnStarted clears cutOff on a resumed no-prompt turn so later steered prompts keep live activity and ledger currency', () => {
  const started = turnStarted(
    recordPrompt(CLAUDE_CODE, startTurn(emptySession()), 'Initial request', false, null, 'prompt', null).state,
    100,
  )
  const cut = cutOffTurn(started, 200)
  const preRestartCatchUp = { ...cut, presence: { ...cut.presence, pendingCatchUp: 0 } }
  const resumedLive = turnStarted(noteActivity(startTurn(cut), 'Ran npm test'), 300)
  expect(resumedLive.turn.cutOff).toBeUndefined()

  const emptyUpdate = { closed: [], added: [], helped: [], updated: [], asked: [], todos: [] }
  const afterCatchUp = appliedCatchUp(
    resumedLive,
    preRestartCatchUp,
    { update: emptyUpdate, conversation: null, askedAt: 350 },
    350,
    false,
  )
  const steered = recordPrompt(CLAUDE_CODE, afterCatchUp, 'Also check edge cases', false, null, 'prompt', null).state

  expect(steered.turn.person).toBe('Initial request\n\nAlso check edge cases')
  expect(steered.turn.activity).toEqual(['Ran npm test'])
  expect(steered.presence.ledgerState).toBe('current')
})

for (const call of ['ledger', 'Status'] as const) {
  test(`a ${call} answer for the temporary inbox cannot change the saved rows after Try again`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    const prompts: string[] = []
    world($, on, prompts)
    w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
    w.storeRefusal = 'the store is busy'
    let release = () => {}
    const hold = new Promise<void>(r => (release = r))
    if (call === 'ledger') w.ledgerHold = hold
    else w.statusHold = hold
    w.ledgerReply = 'NEW: do | - | Feed the cat | - | -'
    w.statusReply = call === 'ledger' ? 'NO CHANGE' : ['HEAD: Feeding the cat | Buying cat food', 'NO CHANGE']
    w.transcriptRows = [
      { role: 'user', text: 'Prepare the release.', toolUses: [] },
      { role: 'assistant', text: 'Rotate the signing key.', toolUses: [] },
    ]
    on('model.fork', () => ({
      value: {
        isAnswered: true,
        text: 'NEW: do | - | Rotate the signing key | - | -',
        usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }))
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await promptIn($, 'session-1')
    await $.turn.complete({
      answer: 'Please feed the cat.',
      durationMs: 5,
      isAborted: false,
      turnId: 't1',
      reason: 'answer',
    })
    await clock.settle()
    expect(call === 'ledger' ? prompts : w.statusPrompts).toHaveLength(1)
    const pane = await $.ui.mount(PANE)
    w.storeRefusal = undefined
    await pane.press({ key: 'read-again' })
    await clock.settle()
    release()
    await clock.settle()
    const { ledger } = JSON.parse(w.stored.get('s:session-1') ?? '{}')
    expect(ledger.items.map((i: { ask: string }) => i.ask)).toEqual(['Use Node or Python?', 'Rotate the signing key'])
    expect(ledger.overview?.head?.title).toBeUndefined()
  })
}
