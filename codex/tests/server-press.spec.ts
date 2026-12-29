import assert from 'node:assert/strict'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { parseStatus } from '../../core/domain/status'
import { applyStatus } from '../../core/domain/status-ops'
import { QUEUED_AFTER_MS } from '../../core/view/timing'
import { notePrompt, viewOf } from '../src/core'
import { makeServer } from '../src/server'
import { readState, updateState } from '../src/state'
import { SETTLE_WINDOW_MS } from '../src/settle'
import { handleHook } from '../src/hook'
import { findCli, queueResumeCheck } from '../src/cli'
import { fakeRunner, hookDeps, input, tempDir, turnRow } from './helpers'
import { ANSWER, pollTab, queueCalls, setup } from './server-fixtures'

test('an answer waits out its Undo window, then goes into the tab’s thread with the codex binary the hooks saw, and the next prompt reads it as a press', async () => {
  let at = 100
  const { dir, calls, call } = await setup(0, () => at)
  const r = await call('inbox_press', { ...ANSWER, shownSince: 0 }, { thread_id: 's1' })
  assert.equal(r.result.structuredContent.error, null)
  assert.equal(r.result.structuredContent.note, null)
  assert.deepEqual(queueCalls(calls), [])
  assert.deepEqual(
    r.result.structuredContent.view.needsYou.questions.map(q => [q.id, q.state.is]),
    [['i1', 'settled']],
  )
  at += SETTLE_WINDOW_MS
  await pollTab(call)
  assert.deepEqual(queueCalls(calls), [['/apps/codex', 'queue', '--thread', 's1', '--message', 'Re "Ship it?": Yes']])
  const s = await readState(dir, 's1')
  assert.equal(s.sent[0]?.text, 'Re "Ship it?": Yes')

  const prompt = notePrompt(s, 'Re "Ship it?": Yes', 200)
  assert.deepEqual(prompt.state.turn.press, { id: 'i1', action: 'answer' })
  assert.deepEqual(prompt.state.sent, [])
  assert.match(prompt.notes.join('\n'), /Closed since you last read the inbox:\n- "Ship it\?" → Yes/)
})

test('a press passes --resume only to a codex whose queue help lists it, and asks each binary once', async () => {
  const helps: Record<string, string> = {
    '/apps/codex-0.166':
      'Options:\n      --thread <THREAD>\n      --message <TEXT>\n      --resume\n          After queueing',
    '/apps/codex-0.164': 'Options:\n      --thread <THREAD>\n      --message <TEXT>\n  -i, --image <FILE>...',
  }
  const helpRuns: string[] = []
  const queueResumes = queueResumeCheck(async args => {
    helpRuns.push(args[0]!)
    return { code: 0, stdout: helps[args[0]!]!, stderr: '' }
  })
  const queuedBy = async (cli: string) => {
    let at = 100
    const { dir } = await setup(0)
    await updateState(dir, 's1', s => ({
      ...s,
      cliPath: cli,
      ledger: {
        ...s.ledger,
        nextId: 3,
        items: [...s.ledger.items, { ...s.ledger.items[0]!, id: 'i2', ask: 'Tag it?' }],
      },
    }))
    const runner = fakeRunner(() => ({ code: 0, stdout: 'Queued message q1\n', stderr: '' }))
    const handle = makeServer({
      comparePage: '/plugin/dist/compare-page.html',
      dir,
      now: () => at,
      exec: runner.exec,
      tabHtml: '<html></html>',
      fallbackCli: async () => 'codex',
      queueResumes,
    })
    for (const id of ['i1', 'i2']) {
      await handle({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'inbox_press',
          arguments: { press: { action: 'answer', id, option: 'Yes' }, thread: 's1', shownSince: 0 },
          _meta: { thread_id: 's1' },
        },
      })
      at += SETTLE_WINDOW_MS
      await handle({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'inbox_view', arguments: {}, _meta: { thread_id: 's1' } },
      })
    }

    return queueCalls(runner.calls)
  }

  const newer = await queuedBy('/apps/codex-0.166')
  const older = await queuedBy('/apps/codex-0.164')
  assert.equal(newer.length, 2)
  assert.equal(older.length, 2)
  assert.deepEqual(newer[0], [
    '/apps/codex-0.166',
    'queue',
    '--resume',
    '--thread',
    's1',
    '--message',
    'Re "Ship it?": Yes',
  ])
  assert.deepEqual(older[0], ['/apps/codex-0.164', 'queue', '--thread', 's1', '--message', 'Re "Ship it?": Yes'])
  assert.deepEqual(helpRuns, ['/apps/codex-0.166', '/apps/codex-0.164'])
})

test('a press drawn in another thread, or on a row that changed, reads stale and sends and saves nothing', async () => {
  const { dir, calls, call } = await setup(0)
  const before = await readState(dir, 's1')
  const other = await updateState(dir, 's2', s => ({ ...s, ledger: before.ledger }))
  for (const thread of ['s2', undefined]) {
    const r = await call('inbox_press', { ...ANSWER, thread }, { thread_id: 's1' })
    assert.equal(r.result.structuredContent.note, 'stale')
    assert.equal(r.result.content[0]?.text, 'This changed before your press. Nothing was sent.')
  }
  assert.deepEqual(await readState(dir, 's2'), other)
  assert.deepEqual(await readState(dir, 's1'), before)
  await updateState(dir, 's1', s => ({ ...s, ledger: { ...s.ledger, items: [] } }))
  const typed = await call(
    'inbox_press',
    { press: { action: 'type', id: 'i1', text: 'Yes, ship it' }, thread: 's1' },
    { thread_id: 's1' },
  )
  assert.equal(typed.result.structuredContent.note, 'stale')
  assert.deepEqual(calls, [])
  const s = await readState(dir, 's1')
  assert.deepEqual(s.sent, [])
  assert.deepEqual(s.lastActions, before.lastActions)
})

test('an answer pressed while the turn that opened a dialog still runs goes, once the turn ends, in the form the Codex app reads as the dialog’s answer, reads Queued, and arrives as the press', async () => {
  let at = 100
  const { dir, calls, call } = await setup(0, () => at)
  const transcript = join(tempDir(), 'rollout.jsonl')
  const questions = [
    { title: 'Which name?', options: ['Ada', 'Grace'] },
    { title: 'Ship "v2" now?', options: ['Yes (Recommended)', 'No'] },
  ]
  writeFileSync(
    transcript,
    [
      { type: 'event_msg', payload: { type: 'task_started', turn_id: 't1' } },
      {
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'request_user_input_async',
          call_id: 'call_7',
          arguments: JSON.stringify({ questions }),
        },
      },
    ]
      .map(row => JSON.stringify(row))
      .join('\n'),
  )
  await updateState(dir, 's1', s => ({
    ...s,
    transcriptPath: transcript,
    ledger: { ...s.ledger, turn: 1 },
    heard: { ...s.heard, promptAt: 1, promptTurns: ['t1'] },
  }))
  await call('inbox_press', ANSWER, { thread_id: 's1' })
  at += SETTLE_WINDOW_MS
  await pollTab(call)
  assert.deepEqual(queueCalls(calls), [])
  appendFileSync(transcript, `\n${turnRow('task_complete', 't1')}\n`)
  await pollTab(call)
  const message = queueCalls(calls)[0]?.[5] ?? ''
  const open = '<send_user_message_question_reply>'
  const close = '</send_user_message_question_reply>'
  assert.ok(message.startsWith(open) && message.endsWith(close))
  assert.deepEqual(JSON.parse(message.slice(open.length, -close.length)), [
    { questionItemId: '["request_user_input_async","call_7",1]', question: 'Ship "v2" now?', answer: 'Yes' },
  ])
  assert.equal((await readState(dir, 's1')).lastActions.i1?.delivery?.state, 'queued')

  await handleHook(input('UserPromptSubmit', { prompt: message, turn_id: 't2' }), hookDeps(dir))
  const s = await readState(dir, 's1')
  assert.deepEqual(s.turn.press, { id: 'i1', action: 'answer' })
  assert.equal(s.lastActions.i1?.delivery?.state, 'arrived')
})

test('an answer to a question taken from a dialog that Codex has not yet refused goes as a plain message', async () => {
  let at = 100
  const { dir, calls, call } = await setup(0, () => at)
  const transcript = join(tempDir(), 'rollout.jsonl')
  const questions = [{ title: 'Ship "v2" now?', options: ['Yes (Recommended)', 'No'] }]
  const dialogCall = { type: 'function_call', name: 'request_user_input_async', call_id: 'call_7' }
  const rows = [
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 't1' } },
    { type: 'response_item', payload: { ...dialogCall, arguments: JSON.stringify({ questions }) } },
  ]
  writeFileSync(transcript, rows.map(row => JSON.stringify(row)).join('\n'))
  await updateState(dir, 's1', s => ({
    ...s,
    transcriptPath: transcript,
    ledger: { ...s.ledger, turn: 1, items: s.ledger.items.map(i => ({ ...i, isFromDialog: true as const })) },
    heard: { ...s.heard, promptAt: 1 },
  }))
  await call('inbox_press', ANSWER, { thread_id: 's1' })
  at += SETTLE_WINDOW_MS
  await pollTab(call)
  appendFileSync(transcript, `\n${turnRow('task_complete', 't1')}\n`)
  await pollTab(call)

  assert.match(queueCalls(calls)[0]?.[5] ?? '', /^Re "Ship/)
})

test('a press reads Explaining… at once, Queued once its message waits QUEUED_AFTER_MS for Codex to take it, then Explaining… until the reply, then ✓', async () => {
  const { dir, call } = await setup(0)
  const r = await call('inbox_press', { press: { action: 'explain', id: 'i1' }, thread: 's1' }, { thread_id: 's1' })
  assert.deepEqual(r.result.structuredContent.view.needsYou.questions[0]?.feedback, {
    is: 'working',
    label: 'Explaining…',
    at: 100,
  })
  const s = await readState(dir, 's1')
  assert.deepEqual(
    s.sent.map(x => [x.row, x.queuedId]),
    [['i1', 'q1']],
  )
  assert.deepEqual(viewOf(s, 100 + QUEUED_AFTER_MS).needsYou.questions[0]?.feedback, {
    is: 'queued',
    label: 'Queued: Explain',
    at: 100,
  })
  const arrived = notePrompt(s, s.sent[0]!.text, 200).state
  assert.deepEqual(viewOf(arrived, 200).needsYou.questions[0]?.feedback, {
    is: 'working',
    label: 'Explaining…',
    at: 100,
  })
  const replied = { ...arrived, presence: { ...arrived.presence, turnsApplied: arrived.presence.turnsStarted } }
  assert.deepEqual(viewOf(replied, 300).needsYou.questions[0]?.feedback, { is: 'done', label: 'Explained', at: 100 })
})

test('an answer refused before queue starts reopens its question and offers Try again', async () => {
  let at = 100
  const { dir, call, calls } = await setup(
    0,
    () => at,
    async () => {
      throw new Error('codex binary missing')
    },
  )
  await updateState(dir, 's1', s => ({ ...s, cliPath: null }))
  await call('inbox_press', ANSWER, { thread_id: 's1' })
  at += SETTLE_WINDOW_MS
  await pollTab(call)
  const question = viewOf(await readState(dir, 's1'), at).needsYou.questions[0]
  assert.equal(question?.state.is, 'open')
  assert.deepEqual(question?.feedback, {
    is: 'notSent',
    reason: 'codex binary missing',
    retry: { action: 'answer', id: 'i1', option: 'Yes' },
  })
  const s = await readState(dir, 's1')
  assert.deepEqual(s.sent, [])
  assert.deepEqual(s.ledger.closed, [])
  assert.deepEqual(queueCalls(calls), [])
})

test('a queue command failure leaves the released answer unconfirmed without retrying it', async () => {
  let at = 100
  const { dir, call, calls } = await setup(1, () => at)
  const r = await call('inbox_press', ANSWER, { thread_id: 's1' })
  assert.equal(r.result.structuredContent.error, null)
  at += SETTLE_WINDOW_MS
  await pollTab(call)
  const s = await readState(dir, 's1')
  assert.deepEqual(
    s.ledger.items.map(i => i.id),
    ['i1'],
  )
  assert.equal(s.lastActions.i1?.delivery?.state, 'unconfirmed')
  assert.equal(s.sent[0]?.phase, 'uncertain')
  assert.equal(queueCalls(calls).length, 1)
  const observed = notePrompt(s, s.sent[0]!.text, 200).state
  assert.equal(observed.sent.length, 0)
  assert.equal(observed.lastActions.i1?.delivery?.state, 'arrived')
  assert.deepEqual(observed.ledger.items, [])
})

test('a server whose environment names no CLI runs its parent when that is a codex, else the codex on PATH', async () => {
  const parents: Record<string, string> = { '42': '1 /apps/CodexCLI.app/Contents/MacOS/codex', '43': '1 /bin/zsh' }
  const { exec } = fakeRunner(args => ({ code: 0, stdout: `${parents[args.at(-1) ?? ''] ?? ''}\n`, stderr: '' }))

  assert.equal(await findCli({}, exec, 42), '/apps/CodexCLI.app/Contents/MacOS/codex')
  assert.equal(await findCli({}, exec, 43, () => false), 'codex')
  assert.equal(await findCli({ CODEX_APP_RUNTIME_CLI_PATH: '/app/codex' }, exec, 43), '/app/codex')
})

test('Remove goal clears the goal the Status call set and a typed goal sets one, each saved at once and sent nowhere', async () => {
  const { dir, calls, call } = await setup(0, () => 100)
  await updateState(dir, 's1', s => ({
    ...s,
    ledger: {
      ...s.ledger,
      overview: applyStatus(
        null,
        parseStatus(
          'HEAD: Pilot | Shipping it\nNEW: working | Fixes | built\nNEW: queued | Announcement | not started\nGOAL: Pilot ready to announce | done Fixes built; queued Announced',
        )!,
        50,
        new Set(),
      ),
    },
  }))
  const goalOf = async () => (await readState(dir, 's1')).ledger.overview
  assert.deepEqual(
    [(await goalOf())?.goal?.text, (await goalOf())?.milestones.map(m => m.name)],
    ['Pilot ready to announce', ['Fixes built', 'Announced']],
  )
  const removed = await call(
    'inbox_press',
    { press: { action: 'remove-goal', id: 'goal' }, thread: 's1' },
    { thread_id: 's1' },
  )
  assert.equal(removed.result.structuredContent.error, null)
  assert.deepEqual([(await goalOf())?.goal, (await goalOf())?.removedGoals], [null, ['announce pilot ready']])

  await call(
    'inbox_press',
    { press: { action: 'type', id: 'goal', text: 'Pilot live for every team' }, thread: 's1' },
    { thread_id: 's1' },
  )
  assert.deepEqual(
    [(await goalOf())?.goal?.text, (await goalOf())?.goal?.isAwaitingMilestones],
    ['Pilot live for every team', true],
  )
  assert.deepEqual(calls, [])
})

test('a Compare press in Codex asks for the comparison in the agent’s own turn, not in a background subagent', async () => {
  const { calls, call } = await setup(0)
  await call('inbox_press', { ...ANSWER, press: { action: 'compare', id: 'i1' }, shownSince: 0 }, { thread_id: 's1' })
  const message = calls.at(-1)!.at(-1)!

  assert.match(message, /Do it now, and reply with the result before this turn ends/)
  assert.doesNotMatch(message, /hand it this work/)
})
