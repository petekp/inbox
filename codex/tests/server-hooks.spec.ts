import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { noteHook } from '../src/core'
import { makeServer } from '../src/server'
import { readState, updateState } from '../src/state'
import { fakeRunner, tempDir, turnRow } from './helpers'
import { setup } from './server-fixtures'

test('Codex’s own tool calls reach their session through the turn metadata', async () => {
  const { dir, call } = await setup(0)
  const r = await call(
    'record',
    { kind: 'finding', finding_kind: 'issue', title: 'No lint script', detail: 'Only tests run.' },
    { 'x-codex-turn-metadata': { session_id: 's1', thread_id: 's1' } },
  )
  assert.match(r.result.content[0]?.text ?? '', /^Recorded\. /)
  assert.equal((await readState(dir, 's1')).ledger.findings[0]?.title, 'No lint script')
})

test('two chats served by one server process each keep their own inbox, whichever way their calls name the chat', async () => {
  const dir = tempDir()
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => 1000,
    exec: fakeRunner(() => ({ code: 0, stdout: '', stderr: '' })).exec,
    tabHtml: '',
    fallbackCli: async () => 'codex',
  })
  const call = (name: string, args: Record<string, unknown>, meta: Record<string, unknown>) =>
    handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: meta } }) as Promise<{
      result: { content: { text: string }[]; structuredContent?: { needsYou: { questions: { title: string }[] } } }
    }>
  const model = (chat: string) => ({
    'x-codex-turn-metadata': { session_id: chat, thread_id: chat, turn_id: `${chat}-t1` },
  })
  const question = (ask: string) => ({ kind: 'question', ask, options: ['Yes', 'No'], rec: 'Yes' })

  await Promise.all([
    call('record', question('Ship chat A?'), model('a')),
    call('record', question('Ship chat B?'), model('b')),
    call('record', question('Tag chat A?'), { threadId: 'a' }),
    call('record', question('Tag chat B?'), { thread_id: 'b' }),
  ])
  const [inboxA, inboxB, viewA, viewB] = await Promise.all([
    call('inbox', {}, model('a')),
    call('inbox', {}, model('b')),
    call('inbox_view', {}, { thread_id: 'a' }),
    call('inbox_view', {}, { threadId: 'b' }),
  ])
  await handle.settled()

  const asks = async (chat: string) => (await readState(dir, chat)).ledger.items.map(i => i.ask).sort()
  assert.deepEqual(await asks('a'), ['Ship chat A?', 'Tag chat A?'])
  assert.deepEqual(await asks('b'), ['Ship chat B?', 'Tag chat B?'])
  const textA = inboxA.result.content[0]?.text
  const textB = inboxB.result.content[0]?.text
  assert.ok(textA)
  assert.ok(textB)
  for (const ask of [/Ship chat A\?/, /Tag chat A\?/]) assert.match(textA, ask)
  for (const ask of [/Ship chat B\?/, /Tag chat B\?/]) assert.match(textB, ask)
  assert.doesNotMatch(textA, /chat B/)
  assert.doesNotMatch(textB, /chat A/)
  assert.deepEqual(viewA.result.structuredContent?.needsYou.questions.map(q => q.title).sort(), [
    'Ship chat A?',
    'Tag chat A?',
  ])
  assert.deepEqual(viewB.result.structuredContent?.needsYou.questions.map(q => q.title).sort(), [
    'Ship chat B?',
    'Tag chat B?',
  ])
})

test("a question Codex records before this build lists the tools keeps its points and is asked only for what 0.3.0's record takes, and after the list for its context, notes and reason", async () => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('inbox.listedToolFields')]
  const { handle, call } = await setup(0)
  const meta = { 'x-codex-turn-metadata': { session_id: 's1', thread_id: 's1' } }
  const question = { kind: 'question', options: ['Redis', 'Memcached'], rec: 'Redis' }
  const before = await call('record', { ...question, ask: 'Which cache should the API use?' }, meta)
  assert.match(
    before.result.content[0]?.text ?? '',
    /^Recorded\. The user sees it in [^.]+\. Its close id is i\d+\. A close id is only for the inbox tools\. Never write one in a reply\.$/,
  )
  const points = ['Keep retries\nThe API retries twice.', 'Drop the cache\nReads go to the database.']
  const byPoint = await call('record', { kind: 'question', ask: 'Are these two changes right?', points }, meta)
  assert.match(byPoint.result.content[0]?.text ?? '', /^Recorded\./)
  await handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  const after = await call('record', { ...question, ask: 'Which queue should jobs use?' }, meta)
  assert.match(after.result.content[0]?.text ?? '', /It has no context or option_notes: .* It has no why: /)
})

test('a tool call from Codex in a turn UserPromptSubmit never recorded shows the hook skipped; the tab’s own calls show nothing', async () => {
  const { dir, call } = await setup(0)
  await updateState(dir, 's1', s => noteHook(noteHook(s, 'start', 10), 'prompt', 20, 't1'))
  const viewed = async () => {
    const r = (await call('inbox_view', {}, { thread_id: 's1' })) as unknown as {
      result: { structuredContent: { heard: string } }
    }
    return r.result.structuredContent.heard
  }
  assert.equal(await viewed(), 'heard')
  await call('close', { id: 'i1', reason: 'done' }, { 'x-codex-turn-metadata': { session_id: 's1', turn_id: 't1' } })
  assert.equal(await viewed(), 'heard')
  await call('inbox', {}, { 'x-codex-turn-metadata': { session_id: 's1', thread_id: 'sub1', turn_id: 'u1' } })
  await call('inbox', {}, { 'x-codex-turn-metadata': { session_id: 's1', parent_thread_id: 's1', turn_id: 'u2' } })
  assert.equal(await viewed(), 'heard')
  await call('inbox', {}, { 'x-codex-turn-metadata': { session_id: 's1', turn_id: 't2' } })
  assert.equal((await readState(dir, 's1')).heard.promptMissedAt, 100)
  assert.equal(await viewed(), 'partial')
})

test('a chat says why Codex is not running the inbox’s hooks from Codex’s hook list, asks again within seconds while they are stopped and a while after the list fails, and after a trusted answer only once a turn runs that the hooks did not hear', async () => {
  let t = 1000
  const answers: ('untrusted' | 'modified' | 'trusted' | null)[] = [
    'untrusted',
    'trusted',
    'modified',
    'trusted',
    null,
    'trusted',
  ]
  const asked: string[][] = []
  const dir = tempDir()
  const rollout = join(tempDir(), 'rollout.jsonl')
  const turns = (...ids: string[]) =>
    writeFileSync(rollout, ids.map(turnId => turnRow('task_started', turnId)).join('\n'))
  turns('h1')
  await updateState(dir, 's1', s => ({
    ...s,
    root: '/repo',
    cliPath: '/apps/codex',
    transcriptPath: rollout,
    coveredTurn: 'h1',
    heard: { ...s.heard, startAt: 1 },
  }))
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => t,
    exec: fakeRunner(() => ({ code: 0, stdout: '', stderr: '' })).exec,
    tabHtml: '',
    fallbackCli: async () => 'codex',
    hooksTrust: async (cli, cwd) => {
      asked.push([cli, cwd])
      return answers.shift() ?? null
    },
  })
  const view = async () =>
    (
      (await handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'inbox_view', arguments: {}, _meta: { thread_id: 's1' } },
      })) as { result: { structuredContent: { hooksTrust?: string } } }
    ).result.structuredContent.hooksTrust
  const settle = () => handle.settled()

  assert.equal(await view(), undefined)
  await settle()
  assert.equal(await view(), 'untrusted')
  assert.equal(await view(), 'untrusted')
  assert.deepEqual(asked, [['/apps/codex', '/repo']])

  t += 5_000
  assert.equal(await view(), 'untrusted')
  await settle()
  assert.equal(await view(), undefined)
  t += 60 * 60_000
  await view()
  await settle()
  assert.equal(asked.length, 2)

  turns('h1', 'u1')
  assert.equal(await view(), undefined)
  await settle()
  assert.equal(await view(), 'modified')
  assert.equal(asked.length, 3)

  t += 5_000
  await view()
  await settle()
  assert.equal(await view(), undefined)
  t += 60 * 60_000
  await view()
  await settle()
  assert.equal(asked.length, 4)

  await updateState(dir, 's1', s => noteHook(s, 'prompt', t, 'h2'))
  turns('h1', 'u1', 'h2')
  await view()
  await settle()
  assert.equal(asked.length, 4)

  turns('h1', 'u1', 'h2', 'u2')
  await view()
  await settle()
  assert.equal(await view(), undefined)
  assert.equal(asked.length, 5)
  t += 30_000
  await view()
  await settle()
  assert.equal(asked.length, 6)
})

test('each chat folder gets its own answer about the hooks’ trust, and each chat asks once about each turn its hooks did not hear', async () => {
  const asked: string[] = []
  const dir = tempDir()
  const rolloutStarting = (turnId: string) => {
    const path = join(tempDir(), 'rollout.jsonl')
    writeFileSync(path, turnRow('task_started', turnId))
    return path
  }
  for (const [id, root] of [
    ['a', '/one'],
    ['b', '/two'],
    ['c', '/one'],
  ] as const)
    await updateState(dir, id, s => ({
      ...s,
      root,
      cliPath: '/apps/codex',
      transcriptPath: rolloutStarting(`${id}-compact`),
    }))
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => 1000,
    exec: fakeRunner(() => ({ code: 0, stdout: '', stderr: '' })).exec,
    tabHtml: '',
    fallbackCli: async () => 'codex',
    hooksTrust: async (_cli, folder) => {
      asked.push(folder)
      return folder === '/two' ? 'modified' : 'trusted'
    },
  })
  const view = async (thread: string) =>
    (
      (await handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'inbox_view', arguments: {}, _meta: { thread_id: thread } },
      })) as { result: { structuredContent: { hooksTrust?: string } } }
    ).result.structuredContent.hooksTrust

  const settle = () => handle.settled()
  const asksFor = (folder: string) => asked.filter(f => f === folder).length

  for (const thread of ['a', 'b', 'c']) await view(thread)
  await settle()
  assert.deepEqual(await Promise.all(['a', 'b', 'c'].map(view)), [undefined, 'modified', undefined])

  for (let round = 0; round < 3; round++)
    for (const thread of ['a', 'c']) {
      await view(thread)
      await settle()
    }
  assert.equal(asksFor('/one'), 2)
  assert.equal(asksFor('/two'), 1)
})

test('a chat whose folder is not known yet asks Codex’s hook list for the home folder', async () => {
  const asked: string[] = []
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir: tempDir(),
    now: () => 1000,
    exec: fakeRunner(() => ({ code: 0, stdout: '', stderr: '' })).exec,
    tabHtml: '',
    fallbackCli: async () => 'codex',
    hooksTrust: async (_cli, folder) => {
      asked.push(folder)
      return 'modified'
    },
  })
  await handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'inbox_view', arguments: {}, _meta: { thread_id: 'new' } },
  })
  await handle.settled()

  assert.deepEqual(asked, [homedir()])
})

test('a clear answer about the hooks is saved to the chat its Herdr terminal runs as the server starts, a failed one keeps it, and a trusted one or a hook clears it, even a hook that runs while Codex answers', async () => {
  const dir = tempDir()
  await updateState(dir, 's1', s => ({ ...s, root: '/repo', cliPath: '/apps/codex' }))
  const saved = async () => (await readState(dir, 's1')).hooksTrust
  const startAnswering = async (answer: () => Promise<'modified' | 'trusted' | null>) => {
    await makeServer({
      comparePage: '/plugin/dist/compare-page.html',
      dir,
      now: () => 1000,
      exec: fakeRunner(() => ({ code: 0, stdout: '', stderr: '' })).exec,
      tabHtml: '',
      fallbackCli: async () => 'codex',
      hooksTrust: answer,
      herdrSession: async () => 's1',
    }).settled()
  }

  await startAnswering(async () => 'modified')
  assert.equal(await saved(), 'modified')
  await startAnswering(async () => null)
  assert.equal(await saved(), 'modified')
  assert.equal(noteHook(await readState(dir, 's1'), 'prompt', 2000, 't1').hooksTrust, undefined)
  await startAnswering(async () => 'trusted')
  assert.equal(await saved(), undefined)

  await startAnswering(async () => {
    await updateState(dir, 's1', s => noteHook(s, 'prompt', 1500, 't2'))
    return 'modified'
  })
  assert.equal(await saved(), undefined)
})

test("a subagent's set_milestones call sets no goal and says who may, and the main agent's does, in a forked chat too", async () => {
  const { dir, call } = await setup(0)
  const goalSet = async (goal: string, turn: Record<string, string>) => {
    const milestones = [{ name: 'Drawn' }, { name: 'Built' }]
    const meta = { 'x-codex-turn-metadata': { session_id: 's1', ...turn } }
    const r = await call('set_milestones', { goal, milestones, user_asked: true }, meta)
    const saved = (await readState(dir, 's1')).ledger.overview?.goal?.text
    return { answer: r.result.content[0]?.text ?? '', saved }
  }

  const main = await goalSet('Notes 3.0 in the store', { thread_id: 's1' })
  const subagents: Record<string, string>[] = [{ thread_id: 'sub1', parent_thread_id: 's1' }, { thread_id: 'sub1' }]
  assert.match(main.answer, /^Set\./)
  for (const turn of subagents) {
    const sub = await goalSet('Sync rewritten', turn)
    assert.match(sub.answer, /only the main agent sets/)
    assert.equal(sub.saved, 'Notes 3.0 in the store')
  }
  const fork = await goalSet('Sync rewritten', { thread_id: 'fork1', forked_from_thread_id: 's1' })
  assert.equal(fork.saved, 'Sync rewritten')
})
