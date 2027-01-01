import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { PrPress } from '../../core/view/pr-press'
import type { InboxView } from '../../core/view/view'
import { handleHook } from '../src/hook'
import type { HookInput } from '../src/hook-input'
import { makeServer } from '../src/server'
import type { ServerDeps } from '../src/server'
import { SETTLE_WINDOW_MS } from '../src/settle'
import { readState, updateState } from '../src/state'
import { handedOverTag, turnEndText } from '../src/texts'
import { THIS_MACHINE } from '../../node-host/pid'
import { fakeRunner, hookDeps, input, tempDir } from './helpers'

const START = Date.parse('2026-12-28T10:00:00Z')

const entryId = (at: number, n: number) => {
  const time = at.toString(16).padStart(12, '0')

  return `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-${String(n).padStart(12, '0')}`
}

function codexApp(isListRefused: boolean) {
  const dir = tempDir()
  const cli = join(dir, 'codex')
  const queue = join(dir, 'queue.json')
  writeFileSync(queue, '[]')
  writeFileSync(
    cli,
    [
      `#!${process.execPath}`,
      `const fs = require('node:fs')`,
      `const answer = (id, result) => console.log(JSON.stringify({ id, result }))`,
      `require('node:readline').createInterface({ input: process.stdin }).on('line', line => {`,
      `  const { id, method } = JSON.parse(line)`,
      `  if (method === 'initialize') answer(id, {})`,
      `  if (method === 'thread/queue/list' && ${isListRefused}) process.exit(1)`,
      `  if (method === 'thread/queue/list')`,
      `    answer(id, { data: JSON.parse(fs.readFileSync(${JSON.stringify(queue)}, 'utf8')), nextCursor: null })`,
      `})`,
    ].join('\n'),
  )
  chmodSync(cli, 0o755)
  const read = () => JSON.parse(readFileSync(queue, 'utf8')) as { id: string; input: { text: string }[] }[]
  const add = (text: string, at: number) => {
    const id = entryId(at, read().length)
    writeFileSync(queue, JSON.stringify([...read(), { id, input: [{ type: 'text', text }] }]))

    return id
  }
  const take = () => {
    const [first, ...rest] = read()
    writeFileSync(queue, JSON.stringify(rest))
    if (!first) throw new Error("Codex's queue is empty")

    return first.input[0]?.text ?? ''
  }

  return { cli, add, take, texts: () => read().map(e => e.input[0]?.text) }
}

type ChatOptions = {
  isInApp?: boolean
  isListRefused?: boolean
  asks?: string[]
  gh?: Parameters<typeof fakeRunner>[0]
  server?: Partial<ServerDeps>
}

export async function chat({
  isInApp = true,
  isListRefused = false,
  asks = ['Ship it?', 'Which port?', 'Why?'],
  gh,
  server = {},
}: ChatOptions = {}) {
  const dir = tempDir()
  const codex = codexApp(isListRefused)
  const clock = { at: START }
  const now = () => clock.at
  const pass = (ms: number) => void (clock.at += ms)
  await updateState(dir, 's1', s => ({
    ...s,
    root: '/repo',
    cliPath: codex.cli,
    ledger: {
      ...s.ledger,
      nextId: asks.length + 1,
      items: asks.map((ask, n) => ({
        id: `i${n + 1}`,
        kind: 'question' as const,
        label: null,
        from: 'record' as const,
        ask,
        options: ['Yes', 'No'],
        rec: null,
        helps: [],
        turn: 1,
        at: 1,
      })),
    },
  }))
  const transcript = join(tempDir(), 'rollout.jsonl')
  const log: string[] = []
  const logged = (type: string, payload: object) => {
    log.push(JSON.stringify({ timestamp: new Date(clock.at).toISOString(), type, payload }))
    writeFileSync(transcript, log.join('\n') + '\n')
  }
  const event = (type: string, turnId: string, fields = {}) => logged('event_msg', { type, turn_id: turnId, ...fields })
  writeFileSync(transcript, '')
  const sends = { code: 0 }
  const runner = fakeRunner(args => {
    if (gh && args[0] === 'gh') return gh(args)
    if (args[1] !== 'queue' || !args.includes('--message')) return { code: 1, stdout: '', stderr: '' }
    if (sends.code !== 0) return { code: sends.code, stdout: '', stderr: 'timed out' }

    return { code: 0, stdout: `Queued message ${codex.add(args.at(-1) ?? '', clock.at)}\n`, stderr: '' }
  })
  const env = isInApp ? { CODEX_CLI_PATH: codex.cli } : {}
  const codexProcess = { pid: process.pid, startedAt: null, machine: THIS_MACHINE }
  const deps = { ...hookDeps(dir, now), env, run: runner.exec, turnRunner: async () => codexProcess }
  const turn = { id: 't0', n: 0 }
  const hook = (name: string, fields: Partial<HookInput> = {}) =>
    handleHook(input(name, { transcript_path: transcript, turn_id: turn.id, ...fields }), deps)
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now,
    exec: runner.exec,
    tabHtml: '<html></html>',
    fallbackCli: async () => codex.cli,
    ...server,
  })
  const call = (name: string, args: object) =>
    handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args, _meta: { thread_id: 's1' } },
    }) as Promise<{ result: { structuredContent: InboxView & { error: string | null; note: string | null } } }>
  const look = async () => {
    const { result } = await call('inbox_view', {})
    await handle.settled()

    return result.structuredContent
  }
  const state = () => readState(dir, 's1')
  const pressed = async (press: object) => {
    const { result } = await call('inbox_press', { press, thread: 's1' })
    await handle.settled()
    const { error, note } = result.structuredContent
    if (error ?? note) throw new Error(error ?? note ?? '')
    pass(100)
  }

  return {
    dir,
    transcript,
    clock,
    pass,
    hook,
    look,
    settled: () => handle.settled(),
    state,
    codex,
    sends,
    update: (change: Parameters<typeof updateState>[2]) => updateState(dir, 's1', change, now),
    async start(prompt: string, { trigger = isInApp ? 'composer' : 'user', beforeHook = async () => {} } = {}) {
      turn.n += 1
      turn.id = `t${turn.n}`
      event('task_started', turn.id, { turn_attribution: { turn_id: turn.id, turn_trigger: trigger } })
      await beforeHook()
      const out = await hook('UserPromptSubmit', { prompt })
      logged('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] })

      return contextOf(out)
    },
    steer: async (prompt: string) => contextOf(await hook('UserPromptSubmit', { prompt })),
    toolCall: async () => contextOf(await hook('PostToolUse', { tool_name: 'Bash' })),
    reads(text: string, role: 'developer' | 'user' = 'developer') {
      const content = [{ type: 'input_text', text: role === 'user' ? `<hook_prompt id="h">${escaped(text)}` : text }]
      logged('response_item', { type: 'message', role, content })
    },
    logBytes: (bytes: number) => logged('event_msg', { type: 'agent_message', message: 'x'.repeat(bytes) }),
    beforeCall: () => hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } }),
    async stop() {
      const out = await hook('Stop', { last_assistant_message: 'Done.' })
      if (out?.decision === 'block' && typeof out.reason === 'string') return out.reason
      event('task_complete', turn.id)

      return null
    },
    log: (type: string) => event(type, turn.id),
    async turnWithoutHooks() {
      turn.n += 1
      turn.id = `t${turn.n}`
      event('task_started', turn.id)
      event('task_complete', turn.id)
      await look()
    },
    async turnWithoutPrompt(compacted?: string) {
      turn.n += 1
      turn.id = `t${turn.n}`
      event('task_started', turn.id, compacted ? {} : { turn_attribution: { turn_id: turn.id, turn_trigger: 'user' } })
      if (compacted) logged('compacted', { message: '', replacement_history: [{ role: 'user', content: compacted }] })
      event('task_complete', turn.id, { last_agent_message: null })
      await look()
    },
    crash: () =>
      updateState(dir, 's1', ({ presence, ...s }) => {
        const { activeTurn } = presence
        const ended = activeTurn && { ...activeTurn, runner: { ...codexProcess, pid: 2_147_483_000 } }

        return { ...s, presence: { ...presence, activeTurn: ended } }
      }),
    async interrupt() {
      event('turn_aborted', turn.id)
      await look()
    },
    press: (id: string, option: string) => pressed({ action: 'answer', id, option }),
    type: (id: string, text: string) => pressed({ action: 'type', id, text }),
    pressPr: (press: PrPress) => pressed(press),
    cancel: (id: string) => pressed({ action: 'undo', id }),
    async settle() {
      pass(SETTLE_WINDOW_MS + 1)
      await look()
    },
    async delivery(id: string) {
      return (await state()).lastActions[id]?.delivery?.state
    },
    async given(text: string) {
      const { sent } = await state()

      const isIn = (x: (typeof sent)[number]) =>
        x.deliveryId !== null && [handedOverTag(x.deliveryId), turnEndText(x.text)].some(part => text.includes(part))

      return sent.filter(isIn).map(x => x.row)
    },
  }
}

const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export const contextOf = (out: Record<string, unknown> | null) =>
  (out?.hookSpecificOutput as { additionalContext: string } | undefined)?.additionalContext ?? ''
