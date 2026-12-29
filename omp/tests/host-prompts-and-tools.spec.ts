import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { guidanceText } from '../../core/domain/model-text'
import { createInbox } from '../src/host'
import { OMP } from '../src/texts'
import {
  call,
  deps,
  endAgent,
  endWorld,
  makeCtx,
  pi,
  prompt,
  record,
  settle,
  startWorld,
  state,
  w,
} from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

test('a prompt adds the guidance once and counts one turn even when omp runs the handler again', async () => {
  createInbox(pi(), deps())
  const first = await prompt('Add a greeting CLI')
  const again = await prompt('Add a greeting CLI')
  expect(first.systemPrompt).toEqual(['base', guidanceText(OMP)])
  expect(again.systemPrompt).toEqual(['base', guidanceText(OMP)])
  expect(state().presence.turnsStarted).toBe(1)

  const withGuidance = (await call('before_agent_start', {
    prompt: 'next',
    systemPrompt: ['base', guidanceText(OMP)],
  })) as { systemPrompt: string[] }
  expect(withGuidance.systemPrompt).toEqual(['base', guidanceText(OMP)])
})

test('the same prompt text typed again after a turn counts as a new turn', async () => {
  createInbox(pi(), deps())
  await prompt('continue')
  await call('turn_start', { type: 'turn_start' })
  await prompt('continue')
  expect(state().presence.turnsStarted).toBe(2)
})

test('a record call shows in the next prompt as a hidden message, and again in the first prompt after a compaction', async () => {
  createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  const answer = await record({ kind: 'task', ask: 'Try the CLI by hand', steps: ['node greet.mjs'] })
  expect(answer.content[0].text).toBe(
    'Recorded. The user sees it in the /inbox panel. Its close id is i1. A close id is only for the inbox tools. Never write one in a reply.',
  )
  expect(state().ledger.items.map((i: { ask: string }) => i.ask)).toEqual(['Try the CLI by hand'])

  const next = await prompt('How is it going?')
  expect(next.message).toMatchObject({ display: false, attribution: 'agent' })
  expect(next.message.content).toContain('Try the CLI by hand')
  expect((await prompt('Any news?')).message).toBeUndefined()

  await call('session_compact', { type: 'session_compact', fromExtension: false })
  const compacted = await prompt('Where were we?')
  expect(compacted.message.content).toContain('"Try the CLI by hand"; an action for the user (close id: i1)')
})

test("a question omp's agent records is asked for its context, notes and reason, since omp registers this build's tools", async () => {
  createInbox(pi(), deps())
  await prompt('Add caching to the API')
  const answer = await record({
    kind: 'question',
    ask: 'Which cache should the API use?',
    options: ['Redis', 'Memcached'],
    rec: 'Redis',
  })
  expect(answer.content[0].text).toContain('It has no context or option_notes:')
  expect(answer.content[0].text).toContain('It has no why:')
})

test('a prompt with nothing to tell the agent returns no message', async () => {
  createInbox(pi(), deps())
  const first = await prompt('hello')
  expect(first.message).toBeUndefined()
})

test('record, close, order_prs and set_milestones are registered with the shared schemas and stay in the tool list', () => {
  createInbox(pi(), deps())
  expect([...w.tools.keys()]).toEqual(['record', 'close', 'order_prs', 'set_milestones'])
  expect(w.tools.get('record')).toMatchObject({ loadMode: 'essential', approval: 'read' })
  expect(w.tools.get('record').parameters.properties.kind.enum).toEqual(['question', 'task', 'finding'])
})

test('an order_prs call reads the PRs it ranks while no panel shows the session, and an order of the same PRs reads none', async () => {
  createInbox(pi(), deps())
  const order = (numbers: number[]) =>
    w.tools
      .get('order_prs')
      .execute(
        'call',
        { repo: 'acme/app', numbers, label: 'Review in this order', why: '#7 builds on #9.' },
        undefined,
        undefined,
        makeCtx(),
      )
  const reads = () => w.execCalls.filter(c => c.args.includes('graphql')).length
  await order([9, 7])
  await settle()
  expect(reads()).toBe(1)
  const { views, unread = {} } = state().prViews
  expect(['acme/app#9', 'acme/app#7'].every(ref => ref in views || ref in unread)).toBe(true)
  await order([7, 9])
  await settle()
  expect(reads()).toBe(1)
})

test("a subagent's set_milestones call sets no goal and says who may, and the main agent's does", async () => {
  createInbox(pi(), deps())
  const set = (goal: string, ctx: unknown) =>
    w.tools
      .get('set_milestones')
      .execute('call', { goal, milestones: [{ name: 'Drawn' }, { name: 'Built' }] }, undefined, undefined, ctx)

  const main = await set('Notes 3.0 in the store', makeCtx())
  const sub = await set('Sync rewritten', Object.assign(makeCtx(), { agent: { kind: 'sub' } }))

  expect(main.content[0].text).toMatch(/^Set\./)
  expect(sub.content[0].text).toContain('only the main agent sets')
  expect(state().ledger.overview?.goal?.text).toBe('Notes 3.0 in the store')
})

test('a close call closes the recorded item', async () => {
  createInbox(pi(), deps())
  await record({ kind: 'task', ask: 'Try the CLI by hand', steps: ['node greet.mjs'] })
  const id = state().ledger.items[0].id
  const answer = await w.tools
    .get('close')
    .execute('call', { id, reason: 'done by the agent' }, undefined, undefined, makeCtx())
  expect(answer.content[0].text).not.toContain('Not done')
  expect(state().ledger.items).toEqual([])
  expect(state().ledger.closed).toHaveLength(1)
})

test("record and close draw the person's line under the call while the agent reads its own text", async () => {
  createInbox(pi(), deps())
  const theme = { fg: (_color: string, text: string) => text }
  const drawn = (name: string, result: unknown) =>
    w.tools.get(name).renderResult(result, { expanded: false, isPartial: false }, theme).render(80)
  const close = (args: Record<string, unknown>) =>
    w.tools.get('close').execute('call', args, undefined, undefined, makeCtx())

  const recorded = await record({ kind: 'task', ask: 'Try the CLI by hand', steps: ['node greet.mjs'] })
  expect(recorded.content[0].text).toBe(
    'Recorded. The user sees it in the /inbox panel. Its close id is i1. A close id is only for the inbox tools. Never write one in a reply.',
  )
  expect(drawn('record', recorded)).toEqual(['Task: Try the CLI by hand'])
  expect(w.tools.get('record').describeResult(recorded).body).toEqual([
    { k: 'text', p: { text: 'Task: Try the CLI by hand' } },
  ])
  const again = await record({ kind: 'task', ask: 'Try the CLI by hand', steps: ['node greet.mjs'] })
  expect(drawn('record', again)).toEqual([])
  expect(w.tools.get('record').describeResult(again).body).toBeUndefined()

  const closed = await close({ id: state().ledger.items[0].id, reason: 'done by the agent' })
  expect(closed.content[0].text).toStartWith('Closed "Try the CLI by hand". The user sees it in the /inbox panel')
  expect(drawn('close', closed)).toEqual(['Closed: Try the CLI by hand'])

  const failed = { content: [{ type: 'text', text: 'Could not save the inbox.' }], isError: true }
  expect(drawn('record', failed)).toEqual(['Could not save the inbox.'])
  const savedBeforeDetails = { content: [{ type: 'text', text: 'Recorded. The user sees it in the /inbox panel.' }] }
  expect(drawn('record', savedBeforeDetails)).toEqual([])
})

test('a record whose save fails draws its line marked not confirmed', async () => {
  createInbox(pi(), deps())
  const theme = { fg: (_color: string, text: string) => text }
  await record({ kind: 'task', ask: 'Try the CLI by hand' })
  const sessions = join(w.dir, 'sessions')
  chmodSync(sessions, 0o500)
  try {
    const unsaved = await record({ kind: 'task', ask: 'Sign in to npm' })
    expect(unsaved.content[0].text).toStartWith('Not confirmed: the inbox hit an error')
    expect(
      w.tools.get('record').renderResult(unsaved, { expanded: false, isPartial: false }, theme).render(80),
    ).toEqual(['Task: Sign in to npm (not confirmed)'])
  } finally {
    chmodSync(sessions, 0o700)
  }
})

test('only bash, edit and write calls that ran become turn activity', async () => {
  createInbox(pi(), deps())
  const run = (toolName: string, input: Record<string, unknown>) => call('tool_result', { toolName, input })
  await call('tool_execution_start', { toolName: 'bash', args: { command: 'rm -r /work' } })
  await run('bash', { command: 'npm test' })
  await run('bash', { command: 'sleep 9', async: true })
  await run('edit', { path: '/work/a.ts' })
  await run('write', { path: '/work/b.ts', content: '' })
  await run('read', { path: '/work/c.ts' })
  expect(state().turn.activity).toEqual([
    'ran: npm test',
    'started in background: sleep 9',
    'edited /work/a.ts',
    'edited /work/b.ts',
  ])
})

test('a bash result notes local URLs it printed and links the PR gh pr create names', async () => {
  createInbox(pi(), deps())
  const result = (command: string, text: string, extra: Record<string, unknown> = {}) =>
    call('tool_result', {
      toolName: 'bash',
      input: { command },
      content: [{ type: 'text', text }],
      isError: false,
      ...extra,
    })
  await result('npm run dev', 'ready at http://localhost:3000/')
  await result('gh pr create --fill', 'https://github.com/acme/app/pull/12\n')
  await result('cat notes.txt', 'https://github.com/acme/app/pull/77\n')
  expect(state().turn.activity).toEqual([
    'ran: npm run dev',
    'URL in output: http://localhost:3000/',
    'ran: gh pr create --fill',
    'ran: cat notes.txt',
  ])
  expect(state().ledger.prs).toEqual(['acme/app#12'])
})

test("a quiet push counts the repository of the folder it ran in as the session's own", async () => {
  createInbox(pi(), deps())
  w.execResults.set('git', { code: 0, stdout: 'origin\tgit@github.com:acme/site.git (push)\n' })
  const command = 'cd ../site && git push -q'
  await call('tool_result', { toolName: 'bash', input: { command }, content: [], isError: false })
  expect(w.execCalls.at(-1)).toEqual({ command: 'git', args: ['-C', '../site', 'remote', '-v'] })
  expect(state().ledger.workPaths).toEqual(['acme/site'])
})

test('the guidance names the tools as omp registers them', () => {
  expect(guidanceText(OMP)).toContain('with record,')
  expect(guidanceText(OMP)).toContain('Close with close:')
  expect(guidanceText(OMP)).not.toContain('mcp__')
})

test('an activity note or an ask result still settles when the session file cannot be written', async () => {
  createInbox(pi(), deps())
  await prompt('hello')
  writeFileSync(join(w.dir, 'sessions', 's1.json'), '{not json')
  expect(await call('tool_result', { toolName: 'bash', input: { command: 'ls' } })).toBeUndefined()
  expect(await call('tool_result', { toolName: 'ask', input: {}, content: [], isError: false })).toBeUndefined()
})

test('an ask dialog becomes turn activity with the answer, and marks only a recommended index that names an option', async () => {
  createInbox(pi(), deps())
  await prompt('hello')
  const options = [{ label: 'Node' }, { label: 'Python' }]
  const ask = async (questions: unknown[]) =>
    call('tool_result', {
      toolName: 'ask',
      input: { questions },
      content: [{ type: 'text', text: 'User selected: Node' }],
      isError: false,
    })
  await ask([
    { question: 'Index?', options, recommended: 1 },
    { question: 'String?', options, recommended: '1' },
    { question: 'Past the end?', options, recommended: 2 },
  ])
  await ask([
    { question: 'Negative?', options, recommended: -1 },
    { question: 'Marked?', options: [{ label: 'Node' }, { label: 'Python (Recommended)' }], recommended: 1 },
  ])
  expect(state().turn.activity).toEqual([
    'asked the user in a dialog: "Index?" (options: Node / Python (recommended)); "String?" (options: Node / Python); "Past the end?" (options: Node / Python); answer: User selected: Node',
    'asked the user in a dialog: "Negative?" (options: Node / Python); "Marked?" (options: Node / Python (recommended)); answer: User selected: Node',
  ])
})

test('an ask answer given again after a rewind becomes the resumed run’s activity, and a rewind onto an old answer adds none', async () => {
  createInbox(pi(), deps())
  const askCall = { type: 'toolCall', id: 'c1', name: 'ask', arguments: { questions: [{ question: 'Runtime?' }] } }
  const answer = (id: string, text: string) => ({
    id,
    type: 'message',
    message: {
      role: 'toolResult',
      toolName: 'ask',
      toolCallId: 'c1',
      content: [{ type: 'text', text }],
      isError: false,
    },
  })
  const rewind = async (targetId: string, leaf: ReturnType<typeof answer>) => {
    w.branch = [{ id: 'a1', type: 'message', message: { role: 'assistant', content: [askCall] } }, leaf]
    await call('session_before_tree', { type: 'session_before_tree', preparation: { targetId } })
    await call('session_tree', { type: 'session_tree', newLeafId: leaf.id, oldLeafId: 'x' })
  }
  await prompt('hello')
  await endAgent('Asked which runtime.')
  await settle()
  await rewind('r1', answer('r1', 'User selected: Node'))
  expect(state().turn.activity).toEqual([])
  await rewind('r1', answer('r2', 'User selected: Python'))
  await call('agent_start', { type: 'agent_start' })
  expect(state().turn.activity).toEqual(['asked the user in a dialog: "Runtime?"; answer: User selected: Python'])
})

test('an answered ask dialog closes the question that copies it with the option the person chose', async () => {
  createInbox(pi(), deps())
  await prompt('hello')
  await record({ kind: 'question', ask: 'Which runtime?', options: ['Node', 'Python'] })
  await call('tool_result', {
    toolName: 'ask',
    input: { questions: [{ question: 'Which runtime?', options: [{ label: 'Node' }, { label: 'Python' }] }] },
    content: [{ type: 'text', text: 'User selected: Python' }],
    isError: false,
  })
  expect(state().ledger.items).toEqual([])
  expect(state().ledger.closed.at(-1)).toMatchObject({ ask: 'Which runtime?', how: 'answered', outcome: 'Python' })
})

const LICENSE_FORM = `<form>
  <fieldset><legend>License</legend>
    <label><input type="radio" name="license" value="mit"> MIT</label>
    <label><input type="radio" name="license" value="apache" checked> Apache 2.0</label>
  </fieldset>
  <p>Which checks should CI run?</p>
  <label><input type="checkbox" name="checks" value="lint"> Lint</label>
  <label><input type="checkbox" name="checks" value="test"> Tests</label>
  <label>Package name <input type="text" name="pkg"></label>
  <input type="hidden" name="form_version" value="2">
</form>`

test('an HTML form ask becomes turn activity with each field as a question, the preselected option marked, and the answers from its details', async () => {
  createInbox(pi(), deps())
  await prompt('hello')
  const answers = [
    { name: 'license', question: 'License', answer: 'MIT' },
    { name: 'checks', question: 'Which checks should CI run?', answer: 'Lint, Tests' },
    { name: 'pkg', question: 'Package name', answer: '' },
  ]
  const ask = async (details: Record<string, unknown>) =>
    call('tool_result', {
      toolName: 'ask',
      input: { html: LICENSE_FORM },
      content: [{ type: 'text', text: 'User answers:\n{"license": "mit"}' }],
      isError: false,
      details,
    })
  await ask({ answers })
  await ask({ answers, timedOut: true })
  const asked =
    'asked the user in a dialog: "License" (options: MIT / Apache 2.0 (recommended)); "Which checks should CI run?" (options: Lint / Tests); "Package name"'
  const answered = '"License"="MIT", "Which checks should CI run?"="Lint, Tests"'
  expect(state().turn.activity).toEqual([
    `${asked}; answer: ${answered}`,
    `${asked}; it timed out while the user was away, so the user did not answer; it went on with: ${answered}`,
  ])
})

test('a form ask omp never showed, since it has no named control, adds no dialog line and notes no dialog question', async () => {
  createInbox(pi(), deps())
  await prompt('hello')
  await call('tool_result', {
    toolName: 'ask',
    input: { html: '<form><p>Which runtime?</p><input type="radio" value="node"> Node</form>' },
    content: [{ type: 'text', text: 'Error: the form has no named controls.' }],
    isError: false,
    details: { answers: [] },
  })
  expect(state().turn.activity).toEqual([])
  expect(state().dialogQuestions).toEqual([])
})
