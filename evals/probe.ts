import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'

import { CLAUDE_CODE } from '../core/domain/model-text'
import type { DelegateSession } from '../core/remote/hc-terminals'
import type { AskBelow } from '../core/domain/ask-match'
import { CODEX } from '../codex/src/texts'
import { ANTIGRAVITY } from '../antigravity/src/texts'
import type { LastAction, Ledger, Session } from '../types'
import type { CasePrViews } from './agent-checks'
import { applyAgentToolCall, startAgentSession } from './agent-session'
import type { CaseAnswer } from './case-history'
import { servedTools, type CaseTools } from './probe-tools'

/**
 * The stand-in inbox server for the agent eval's Claude, Codex and agy runs. Runs every call through production
 * `recorded()` and persists the final durable session state to `--final-state` when given.
 */
const { values } = parseArgs({
  options: {
    state: { type: 'string' },
    log: { type: 'string' },
    listed: { type: 'string' },
    'final-state': { type: 'string' },
  },
})
if (!values.state || !values.log) throw new Error('probe requires --state and --log')
const logPath = values.log
const finalStatePath = values['final-state']

const state: {
  agent: 'claude' | 'codex' | 'agy'
  isGuided: boolean
  ledger: Partial<Ledger>
  lastActions: Record<string, LastAction>
  prViews: CasePrViews
  dialogs?: Session['dialogQuestions']
  tools: CaseTools | null
  delegate: DelegateSession | null
  below?: AskBelow[]
  history: CaseAnswer[]
} = JSON.parse(readFileSync(values.state, 'utf8'))
const isAgy = state.agent === 'agy'
// agy's shell can read the server's arguments, so the probe removes the state once read, as omp-probe.ts does.
if (isAgy) rmSync(values.state)
const host = state.agent === 'codex' ? CODEX : isAgy ? ANTIGRAVITY : CLAUDE_CODE
let session = startAgentSession(
  { ledger: state.ledger, lastActions: state.lastActions, prViews: state.prViews, dialogs: state.dialogs },
  Date.now(),
)
const offered = servedTools(host, state.tools, state.agent === 'claude' && state.isGuided)
if (finalStatePath) writeFileSync(finalStatePath, JSON.stringify(session))

function send(id: unknown, result: unknown) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`)
}

/** Answers a method the server does not serve, as the inbox's agy server does. */
function refuse(id: unknown, method: unknown) {
  process.stdout.write(
    `${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${String(method)}` } })}\n`,
  )
}

function call(name: string, args: Record<string, unknown>): { text: string; isError: boolean } {
  const r = applyAgentToolCall(host, session, name, args, Date.now(), offered.fields, {
    delegate: state.delegate,
    history: state.history ?? [],
    below: state.below,
  })
  if (r.isError) return { text: r.result, isError: true }
  session = r.session
  appendFileSync(logPath, `${JSON.stringify({ tool: name, args, result: r.result })}\n`)
  if (finalStatePath) writeFileSync(finalStatePath, JSON.stringify(session))

  return { text: r.result, isError: false }
}

createInterface({ input: process.stdin }).on('line', line => {
  const msg = JSON.parse(line)
  if (msg.id === undefined) return
  switch (msg.method) {
    case 'initialize':
      return send(msg.id, {
        protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'probe', version: '0.0.0' },
      })
    case 'tools/list':
      if (values.listed) writeFileSync(values.listed, '')
      return send(msg.id, { tools: offered.tools })
    case 'tools/call': {
      const r = call(msg.params?.name, msg.params?.arguments ?? {})
      return send(msg.id, { content: [{ type: 'text', text: r.text }], isError: r.isError })
    }
    default:
      // agy sends server/discover before initialize, and the inbox's own server refuses it as unknown.
      return isAgy ? refuse(msg.id, msg.method) : send(msg.id, {})
  }
})
