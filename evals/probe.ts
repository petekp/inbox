import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'

import { EMPTY } from '../core/domain/ledger'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { isAgentTool, toolAnswer } from '../core/runtime/tools'
import type { DelegateSession } from '../core/remote/hc-terminals'
import type { AskBelow } from '../core/domain/ask-match'
import { CODEX } from '../codex/src/texts'
import { ALWAYS_LOAD_META, ANTIGRAVITY } from '../antigravity/src/texts'
import type { LastAction, Ledger } from '../types'
import type { CasePrViews } from './agent-checks'
import { caseEarlier, type CaseAnswer } from './case-history'
import { servedTools, type CaseTools } from './probe-tools'

/**
 * The stand-in inbox server for the agent eval's Claude, Codex and agy runs. `--listed`, when given, names a file the
 * probe writes once it has listed its tools.
 */
const { values } = parseArgs({
  options: { state: { type: 'string' }, log: { type: 'string' }, listed: { type: 'string' } },
})
const state: {
  agent: 'claude' | 'codex' | 'agy'
  isGuided: boolean
  ledger: Partial<Ledger>
  lastActions: Record<string, LastAction>
  prViews: CasePrViews
  tools: CaseTools | null
  delegate: DelegateSession | null
  below?: AskBelow[]
  history: CaseAnswer[]
} = JSON.parse(readFileSync(values.state!, 'utf8'))
const isAgy = state.agent === 'agy'
// agy's shell can read the server's arguments, so the probe removes the state once read, as omp-probe.ts does.
if (isAgy && values.state) rmSync(values.state)
const host = state.agent === 'codex' ? CODEX : isAgy ? ANTIGRAVITY : CLAUDE_CODE
let ledger = { ...EMPTY, ...state.ledger } as Ledger
const presses = { lastActions: state.lastActions, turnStartedAt: Date.now() }
const offered = servedTools(host, state.tools, state.agent === 'claude' && state.isGuided)
const listedTools = isAgy ? offered.tools.map(tool => ({ ...tool, _meta: ALWAYS_LOAD_META })) : offered.tools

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
  if (!isAgentTool(name)) return { text: `Unknown tool: ${name}`, isError: true }
  const now = Date.now()
  const earlier = name === 'record' ? caseEarlier(state.history ?? [], args, now) : []
  const r = toolAnswer(
    host,
    ledger,
    state.prViews,
    name,
    args,
    now,
    presses,
    offered.fields,
    state.delegate,
    earlier,
    state.below,
  )
  ledger = r.ledger
  appendFileSync(values.log!, `${JSON.stringify({ tool: name, args, result: r.result })}\n`)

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
      return send(msg.id, { tools: listedTools })
    case 'tools/call': {
      const r = call(msg.params?.name, msg.params?.arguments ?? {})
      return send(msg.id, { content: [{ type: 'text', text: r.text }], isError: r.isError })
    }
    default:
      // agy sends server/discover before initialize, and the inbox's own server refuses it as unknown.
      return isAgy ? refuse(msg.id, msg.method) : send(msg.id, {})
  }
})
