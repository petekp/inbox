import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { handleHook } from '../src/hook'
import type { HookInput } from '../src/hook'
import { makeServer } from '../src/server'
import { readState, updateState } from '../src/state'
import { fakeRunner, hookDeps, input, tempDir } from './helpers'
import { setup } from './server-fixtures'

const START = Date.parse('2026-12-28T10:00:00Z')
export const PRESSED_AT = START + 10_000
export const ANSWERS = [
  { row: 'i1', text: 'Re "Ship it?": No, stop', deliveryId: 'd1', queuedId: 'q1' },
  { row: 'i2', text: 'Re "Which port?": 4000', deliveryId: 'd2', queuedId: 'q2' },
]

type Queued = { id: string; text: string }
type Deletes = 'answers' | 'deletes and hangs up' | 'hangs up' | 'hangs up on the second' | 'refuses'

export const queuedOf = (answers: { queuedId: string; text: string }[]): Queued[] =>
  answers.map(a => ({ id: a.queuedId, text: a.text }))

export function codexWithQueue(entries: Queued[], deletes: Deletes = 'answers') {
  const dir = tempDir()
  const cli = join(dir, 'codex')
  const queue = join(dir, 'queue.json')
  writeFileSync(queue, JSON.stringify(entries))
  writeFileSync(
    cli,
    [
      `#!${process.execPath}`,
      `const fs = require('node:fs')`,
      `const queue = ${JSON.stringify(queue)}`,
      `const answer = (id, result) => console.log(JSON.stringify({ id, result }))`,
      `require('node:readline').createInterface({ input: process.stdin }).on('line', line => {`,
      `  const { id, method, params } = JSON.parse(line)`,
      `  const entries = JSON.parse(fs.readFileSync(queue, 'utf8'))`,
      `  const input = text => [{ type: 'text', text, text_elements: [] }]`,
      `  if (method === 'initialize') answer(id, {})`,
      `  if (method === 'thread/queue/list' && ${deletes === 'refuses'}) process.exit(1)`,
      `  if (method === 'thread/queue/list')`,
      `    answer(id, { data: entries.map(e => ({ id: e.id, input: input(e.text) })), nextCursor: null })`,
      `  if (method === 'thread/queue/delete') {`,
      `    if (${deletes === 'hangs up'}) process.exit(1)`,
      `    if (${deletes === 'hangs up on the second'} && entries.length < ${entries.length}) process.exit(1)`,
      `    fs.writeFileSync(queue, JSON.stringify(entries.filter(e => e.id !== params.queuedSubmissionId)))`,
      `    if (${deletes === 'deletes and hangs up'}) process.exit(1)`,
      `    answer(id, { deleted: entries.some(e => e.id === params.queuedSubmissionId) })`,
      `  }`,
      `})`,
    ].join('\n'),
  )
  chmodSync(cli, 0o755)

  const left = () => (JSON.parse(readFileSync(queue, 'utf8')) as Queued[]).map(e => e.id)
  const edit = (id: string, text: string) =>
    writeFileSync(queue, JSON.stringify(entries.map(e => (e.id === id ? { id, text } : e))))

  const put = (now: Queued[]) => writeFileSync(queue, JSON.stringify(now))

  return { cli, left, edit, put }
}

const logRow = (at: number, type: string, payload: object) =>
  JSON.stringify({ timestamp: new Date(at).toISOString(), type, payload })
export const turnStart = logRow(START, 'event_msg', { type: 'task_started', turn_id: 't1' })
export const turnEnd = logRow(PRESSED_AT + 5_000, 'event_msg', { type: 'task_complete', turn_id: 't1' })
export const interrupt = logRow(PRESSED_AT + 5_000, 'event_msg', { type: 'turn_aborted', turn_id: 't1' })
export const hookText = (text: string) =>
  logRow(PRESSED_AT + 2_000, 'response_item', {
    type: 'message',
    role: 'developer',
    content: [{ type: 'input_text', text }],
  })

export async function runningTurn(answers = ANSWERS, codex = codexWithQueue(queuedOf(answers))) {
  const { dir } = await setup(0)
  const transcript = join(tempDir(), 'rollout.jsonl')
  const setLog = (...lines: string[]) => writeFileSync(transcript, lines.join('\n') + '\n')
  setLog(turnStart)
  let at = PRESSED_AT + 1_000
  const runner = fakeRunner(args =>
    args[1] === 'queue' && args.includes('--message')
      ? { code: 0, stdout: 'Queued message q9\n', stderr: '' }
      : { code: 1, stdout: '', stderr: '' },
  )
  const deps = { ...hookDeps(dir, () => at), env: { CODEX_CLI_PATH: codex.cli }, run: runner.exec }
  const hook = (event: string, fields: Partial<HookInput> = {}) =>
    handleHook(input(event, { transcript_path: transcript, turn_id: 't1', ...fields }), deps)
  await hook('UserPromptSubmit', { prompt: 'Build it' })
  await updateState(dir, 's1', s => ({
    ...s,
    sent: answers.map(a => ({
      ...a,
      press: { id: a.row, action: 'answer' as const },
      at: PRESSED_AT,
      pressedAt: PRESSED_AT,
      phase: 'accepted' as const,
    })),
    lastActions: Object.fromEntries(
      answers.map(a => [
        a.row,
        {
          kind: 'handoff' as const,
          action: 'answer',
          text: 'Yes',
          at: PRESSED_AT,
          turnsStarted: 1,
          delivery: { state: 'queued' as const, message: a.text, id: a.deliveryId },
        },
      ]),
    ),
  }))
  const resent = () => runner.calls.filter(c => c.includes('--message')).map(c => c.at(-1))
  const state = () => readState(dir, 's1')
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => at,
    exec: runner.exec,
    tabHtml: '<html></html>',
    fallbackCli: async () => codex.cli,
  })
  const call = async (name: string, args: Record<string, unknown>) => {
    const params = { name, arguments: args, _meta: { thread_id: 's1' } }
    await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params })
    await handle.settled()
  }
  const look = () => call('inbox_view', {})
  const press = (row: Record<string, unknown>) => call('inbox_press', { press: row, thread: 's1' })
  const deliveries = async () => {
    const { lastActions } = await state()

    return answers.map(a => lastActions[a.row]?.delivery?.state)
  }

  return {
    dir,
    transcript,
    setLog,
    codex,
    hook,
    look,
    press,
    resent,
    state,
    deliveries,
    setNow: (to: number) => void (at = to),
  }
}

export const contextOf = (out: Record<string, unknown> | null) =>
  (out?.hookSpecificOutput as { additionalContext: string } | undefined)?.additionalContext ?? ''
