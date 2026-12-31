import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { w, world } from './hooks-world'
import { childrenOf, notice } from './hooks-helpers'

test('Claude Code task calls build the agent task list the Status call reads', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'fix the parser', wait: false, origin: { kind: 'composer' } })
  await $.tool.call({ tool: 'TaskCreate', subject: 'Read the parser', description: 'Read it' })
  await $.tool.call({ tool: 'TaskCreate', subject: 'Fix the parser', description: 'Fix it' })
  await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })
  await clock.settle()
  const saved = [...w.stored].find(([k]) => k.startsWith('s:'))
  expect(saved && JSON.parse(saved[1]).hostTasks).toEqual([
    { id: '1', text: 'Read the parser', status: 'done' },
    { id: '2', text: 'Fix the parser', status: 'pending' },
  ])

  w.otherToolAnswer = { isError: true, result: 'Task not found', text: 'Task #7 not found' }
  await $.tool.call({ tool: 'TaskCreate', subject: 'A task that failed', description: 'No' })
  await $.tool.call({ tool: 'TaskUpdate', taskId: '2', status: 'completed' })
  await clock.settle()
  const after = [...w.stored].find(([k]) => k.startsWith('s:'))
  expect(after && JSON.parse(after[1]).hostTasks).toHaveLength(2)
  expect(after && JSON.parse(after[1]).hostTasks[1].status).toBe('pending')
})

test('a subagent and a Workflow each run as a child on the Status until their result or notice ends them, and a background command or a Monitor makes none', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const running = () =>
    childrenOf(w.stored)
      .filter(c => c.endedAt === null)
      .map(c => [c.kind, c.name])
  const fromCall = (id: string) => ({
    tool_use_id: id,
    parentModel: 'opus',
    fork: false,
    background: true,
    provider: { tier: 'core' },
  })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'review it', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'review it', turnId: 't1' })
  await $.agent.spawn({
    ...fromCall('tu1'),
    prompt: 'Review',
    description: 'Review the diff',
    subagentType: 'Explore',
  } as never)
  w.otherToolAnswer = {
    result: {
      status: 'async_launched',
      agentId: 'a1',
      description: 'Review the diff',
      prompt: 'Review',
      outputFile: '/tmp/a1',
    },
    text: '',
  }
  await $.tool.call({ tool: 'Agent', description: 'Review the diff', prompt: 'Review', tool_use_id: 'tu1' } as never)
  w.otherToolAnswer = { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' }, text: '' }
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run the tests', run_in_background: true })
  w.otherToolAnswer = { result: { taskId: 'm1', timeoutMs: 0 }, text: '' }
  await $.tool.call({ tool: 'Monitor', description: 'Watch the deploy', timeout_ms: 1000, command: 'tail -f log' })
  w.otherToolAnswer = { result: { status: 'async_launched', taskId: 'w1', workflowName: 'review-changes' }, text: '' }
  await $.tool.call({ tool: 'Workflow', script: 'export const meta = {}', tool_use_id: 'tu5' } as never)
  await clock.settle()
  expect(running()).toEqual([
    ['subagent', 'Review the diff'],
    ['workflow', 'review-changes'],
  ])

  await clock.advance(20 * 60_000)
  w.spawnedAgentId = 'wa1'
  await $.agent.spawn({
    ...fromCall('tu5'),
    prompt: 'x',
    description: 'x',
    subagentType: 'x',
    workflow: { runId: 'wf_1', agentIndex: 1 },
  } as never)
  await $.tool.call({ tool: 'Read', file_path: '/tmp/a', agentId: 'a1' } as never)
  await clock.settle()
  const activeAt = (name: string) => childrenOf(w.stored).find(c => c.name === name)?.lastActivityAt
  expect(activeAt('review-changes')).toBe(clock.now())
  expect(activeAt('Review the diff')).toBe(clock.now())

  for (const [id, status] of [
    ['a1', 'completed'],
    ['b1', 'failed'],
    ['m1', 'killed'],
    ['w1', 'completed'],
  ] as const)
    await $.prompt.submit({ text: notice(id, status), wait: false, origin: { kind: 'task-notification' } })
  await clock.settle()
  expect(running()).toEqual([])
})

test('a subagent that runs inside its Agent call ends at the call’s result, and one the agent list no longer names ends at the turn’s end', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const running = () =>
    childrenOf(w.stored)
      .filter(c => c.endedAt === null)
      .map(c => c.name)
  const spawn = (description: string) =>
    $.agent.spawn({
      tool_use_id: description,
      parentModel: 'opus',
      fork: false,
      background: false,
      provider: { tier: 'core' },
      prompt: 'x',
      description,
      subagentType: 'Explore',
    } as never)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'look around', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'look around', turnId: 't1' })
  await spawn('Map the repo')
  expect(running()).toEqual(['Map the repo'])
  w.otherToolAnswer = {
    result: {
      status: 'completed',
      agentId: 'a1',
      content: [],
      prompt: 'x',
      totalToolUseCount: 1,
      totalDurationMs: 1,
      totalTokens: 1,
    },
    text: 'done',
  }
  await $.tool.call({ tool: 'Agent', description: 'Map the repo', prompt: 'x' })
  expect(running()).toEqual([])

  w.spawnedAgentId = 'a2'
  await spawn('Read the tests')
  expect(running()).toEqual(['Read the tests'])
  w.listedAgents = [{ id: 'a2', status: 'completed' }]
  await $.turn.complete({ answer: 'Mapped.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(running()).toEqual([])
})

test("a subagent's set_milestones call sets no goal and says who may, and the main agent's does", async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'review it', wait: false, origin: { kind: 'composer' } })
  const set = async (goal: string, agent: { agentId?: string }) =>
    (
      await $.tool.call({
        tool: 'mcp__inbox__set_milestones',
        goal,
        milestones: [{ name: 'Drawn' }, { name: 'Built' }],
        ...agent,
      } as never)
    ).result

  expect(await set('Notes 3.0 in the store', {})).toMatch(/^Set\./)
  expect(await set('Sync rewritten', { agentId: 'a1' })).toContain('only the main agent sets')
  await clock.settle()
  expect(await set('Notes 3.0 in the store', {})).toContain('- m1: Drawn (queued)')
})

test('a turn that ends with a command it started still running says so, and one whose command ended or was stopped does not', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const workLeftIn = () => {
    const saved = [...w.stored].find(([k]) => k.startsWith('s:'))
    return saved && JSON.parse(saved[1]).presence.workLeftIn
  }
  const inBackground = async (command: string, backgroundTaskId: string) => {
    w.otherToolAnswer = { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId }, text: '' }
    await $.tool.call({ tool: 'Bash', command, description: command, run_in_background: true })
  }
  const turn = async (text: string, during: () => Promise<unknown>, command = 'npm test') => {
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    await $.turn.start({ text, turnId: text })
    await inBackground(command, 'b1')
    await during()
    await $.turn.complete({ answer: 'Tests started.', reason: 'answer', turnId: text } as never)
    await clock.settle()
  }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await turn('run the tests', async () => undefined)
  expect(workLeftIn()).toBe(1)
  await turn('run the slow ones', async () => undefined)
  expect(workLeftIn()).toBe(2)
  await turn('run them again', () =>
    $.prompt.submit({ text: notice('b1', 'completed'), wait: false, origin: { kind: 'task-notification' } }),
  )
  expect(workLeftIn()).toBeNull()
  await turn('and again', () => $.tool.call({ tool: 'TaskStop', task_id: 'b1' }))
  expect(workLeftIn()).toBeNull()
  await turn('start the app', async () => undefined, 'npm run dev')
  expect(workLeftIn()).toBeNull()
  await turn('start it and run the tests', () => inBackground('npm test', 'b2'), 'npm run dev')
  expect(workLeftIn()).toBe(6)
})

test('Escape on a dialog brings the row that offers the next phase back once, after the turn is read', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const start = async (text: string) => {
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    await $.turn.start({ text, turnId: text })
  }
  const end = async (turnId: string, reason: 'answer' | 'aborted') => {
    await $.turn.complete({ answer: reason === 'answer' ? 'Phase 1 is done.' : '', reason, turnId } as never)
    await clock.settle()
  }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await start('go')
  const milestones = [{ name: 'Phase 1: export', status: 'done' }, { name: 'Phase 2: import' }]
  await $.tool.call({ tool: 'mcp__inbox__set_milestones', goal: 'Notes 3.0 in the store', milestones } as never)
  w.ledgerReply = 'OFFER: m2 | -'
  w.statusReply = 'NO CHANGE'
  await end('go', 'answer')

  const drawn: boolean[] = []
  class Saves extends Map<string, string> {
    override set(key: string, json: string) {
      const isShown = json.includes('"items":[{"id":"i1"')
      if (key.startsWith('s:') && drawn.at(-1) !== isShown) drawn.push(isShown)
      return super.set(key, json)
    }
  }
  w.stored = new Saves(w.stored)
  drawn.length = 0
  w.ledgerReply = 'NONE'
  w.dialogAnswer = { isError: true, result: 'User declined to answer questions', text: 'User declined' }
  await start('next')
  await $.tool.call({
    tool: 'AskUserQuestion',
    questions: [{ question: 'Push?', options: [{ label: 'Push' }] }],
  } as never)
  await end('next', 'aborted')

  expect(drawn).toEqual([true, false, true])
})
