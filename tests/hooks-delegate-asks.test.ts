import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { w, world } from './hooks-world'

const APP_TERMINAL = { HC_TERMINAL_ID: 't9', HERDR_APP_HOME: '/app', HOME: '/home/person' }

function terminalIs(terminal: { parent: string | null; labels: Record<string, string> }) {
  const coordinator = {
    address: 't1',
    state: 'live',
    status: { app: 'claude-code' },
    labels: { 'inbox.session': 's1' },
  }
  w.ghAnswers.push({
    match: argv => argv[0] === '/bin/sh' && argv.at(-1)?.includes('terminal.list') === true,
    stdout: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      result: { terminals: [{ address: 't9', ...terminal }, coordinator] },
    }),
  })
}

const storedAsks = () => {
  const saved = [...w.stored].find(([k]) => k.startsWith('s:'))
  const items: { kind: string; ask: string }[] = (saved && JSON.parse(saved[1]).ledger.items) ?? []
  const findings: { title: string }[] = (saved && JSON.parse(saved[1]).ledger.findings) ?? []

  return { items: items.map(i => [i.kind, i.ask]), findings: findings.map(f => f.title) }
}

test('in a delegate’s Herdr app terminal, the record tool refuses questions and tasks and records findings, and the update adds no question', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], APP_TERMINAL)
  terminalIs({ parent: 't1', labels: { 'fleet.parent': 't1', 'fleet.task': 'asks' } })
  const call = async (input: Record<string, unknown>) =>
    String((await $.tool.call({ tool: 'mcp__inbox__record', ...input })).result)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const prompt = await $.prompt.submit({ text: 'add caching', wait: false, origin: { kind: 'composer' } })
  const question = await call({ kind: 'question', ask: 'Use Redis or memory?', options: ['Redis', 'Memory'] })
  const task = await call({ kind: 'task', ask: 'Sign in to the cache host' })
  const finding = await call({
    kind: 'finding',
    title: 'The cache keys skip the tenant',
    detail: 'Two tenants can read each other.',
    finding_kind: 'issue',
  })
  await $.turn.complete({ answer: 'Redis or memory?', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()

  expect(prompt.context?.join('\n')).toContain(
    'This is a delegate session: record only findings, and send questions and tasks to the session in Herdr terminal t1, with `hc send t1`.',
  )
  expect(question).toMatch(/^Not recorded: this is a delegate session/)
  expect(question).toContain('Send this one to the session in Herdr terminal t1, with `hc send t1`.')
  expect(task).toBe(question)
  expect(finding).not.toMatch(/^Not recorded/)
  expect(storedAsks()).toEqual({ items: [], findings: ['The cache keys skip the tenant'] })
})

test('in a coordinator’s Herdr app terminal, the record tool and the update add questions as in any session', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], APP_TERMINAL)
  terminalIs({ parent: 't1', labels: { 'fleet.domain': 'inbox', 'fleet.role': 'coordinator' } })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const prompt = await $.prompt.submit({ text: 'add caching', wait: false, origin: { kind: 'composer' } })
  const answer = await $.tool.call({ tool: 'mcp__inbox__record', kind: 'task', ask: 'Sign in to the cache host' })
  await $.turn.complete({ answer: 'Node or Python?', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()

  expect(prompt.context?.join('\n') ?? '').not.toContain('delegate session')
  expect(String(answer.result)).toMatch(/^Recorded/)
  expect(storedAsks().items).toEqual([
    ['task', 'Sign in to the cache host'],
    ['question', 'Use Node or Python?'],
    ['question', 'Name the command greet?'],
  ])
})

test('an agent the person started from another agent’s terminal, with no label, records its own question', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], APP_TERMINAL)
  terminalIs({ parent: 't1', labels: {} })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const prompt = await $.prompt.submit({ text: 'add caching', wait: false, origin: { kind: 'composer' } })
  const answer = await $.tool.call({ tool: 'mcp__inbox__record', kind: 'task', ask: 'Sign in to the cache host' })

  expect(prompt.context?.join('\n') ?? '').not.toContain('delegate session')
  expect(String(answer.result)).toMatch(/^Recorded/)
})

test('a delegate resumed into a conversation its inbox has not read catches up at start and adds no question', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], APP_TERMINAL)
  terminalIs({ parent: 't1', labels: { 'fleet.parent': 't1' } })
  on('session.turns', () => ({ value: 3 }))
  on('model.fork', () => ({ value: { isAnswered: false as const, reason: 'nothing-to-fork' as const } }))
  const said = (role: 'user' | 'assistant', text: string) => ({ role, text, toolUses: [] as never[] })
  w.transcriptRows = [
    said('user', 'Add a greeting CLI. Node or Python?'),
    said('assistant', 'The plan is written. 1. Node or Python? 2. Name the command greet?'),
  ]

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()

  expect(storedAsks().items).toEqual([])
})

test('in a coordinator’s Herdr app terminal, the record tool takes a question that only a crashed session under it lists, and refuses one a running session under it asks, by kind or by id', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { ...APP_TERMINAL, XDG_STATE_HOME: '/state' })
  const child = (address: string, session: string) => ({
    address,
    parent: 't9',
    state: 'live',
    status: { app: 'claude-code' },
    labels: { 'inbox.session': session },
  })
  w.ghAnswers.push({
    match: argv => argv[0] === '/bin/sh' && argv.at(-1)?.includes('terminal.list') === true,
    stdout: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      result: {
        terminals: [
          { address: 't9', parent: null, state: 'live', status: { app: 'claude-code' }, labels: {} },
          child('t2', 's2'),
          child('t3', 's3'),
        ],
      },
    }),
  })
  w.endedPids = [555]
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'add caching', wait: false, origin: { kind: 'composer' } })
  await clock.settle()
  const own = JSON.parse(w.written['/state/inbox/summaries/claude-code-session-1.json'] ?? 'null')
  const asking = (sessionId: string, pid: number, title: string) =>
    JSON.stringify({
      ...own,
      sessionId,
      sessionKey: `local:local:${sessionId}`,
      pid,
      asks: [{ ...own.asks[0], id: 'i1', kind: 'question', title }],
    })
  w.written['/state/inbox/summaries/claude-code-s2.json'] = asking('s2', 555, 'Use Redis or memory for the cache?')
  w.written['/state/inbox/summaries/claude-code-s3.json'] = asking('s3', 556, 'Retry the failed CI run now?')
  const call = async (ask: string) =>
    String((await $.tool.call({ tool: 'mcp__inbox__record', kind: 'question', ask, options: ['Yes', 'No'] })).result)

  expect(await call('Use Redis or memory for the cache?')).toMatch(/^Recorded/)
  expect(await call('Retry the failed CI run now?')).toMatch(/^Not recorded: t3 \(t3\) already has this open/)
  const portId = (await call('Which port should the server listen on?')).match(/close id is (\w+)/)?.[1]
  const byId = await $.tool.call({ tool: 'mcp__inbox__record', id: portId, ask: 'Retry the failed CI run now?' })
  expect(String(byId.result)).toMatch(/^Not recorded: t3 \(t3\) already has this open/)
})
