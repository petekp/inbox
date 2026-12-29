import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { guidanceText } from '../core/domain/model-text'
import type { AgentTool } from '../core/runtime/tools'
import type { DelegateSession } from '../core/remote/hc-terminals'
import type { AskBelow } from '../core/domain/ask-match'
import { OMP } from '../omp/src/texts'
import type { LastAction, Ledger, Session } from '../types'
import type { CasePrViews } from './agent-checks'
import { applyAgentToolCall, startAgentSession } from './agent-session'
import type { CaseAnswer } from './case-history'
import { pressedNotes, promptNotesFor, probeTools, type CaseTools } from './probe-tools'

/**
 * The stand-in for omp/src/host.ts in the agent eval, as probe.ts is for the MCP hosts. Initializes from durable
 * `startAgentSession()` and runs every tool call through production `recorded()`, persisting final state to
 * `INBOX_EVAL_FINAL_STATE` when set.
 */
const MESSAGE_TYPE = 'inbox'

type State = {
  shown: Partial<Ledger>
  ledger: Partial<Ledger>
  lastActions: Record<string, LastAction>
  prViews: CasePrViews
  dialogs?: Session['dialogQuestions']
  tools: CaseTools | null
  delegate: DelegateSession | null
  below?: AskBelow[]
  history: CaseAnswer[]
  pressedFirst?: string[]
}

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required`)

  return value
}

const statePath = required('INBOX_EVAL_STATE')
const logPath = required('INBOX_EVAL_LOG')
const toolsPath = required('INBOX_EVAL_TOOLS')
const finalStatePath = process.env.INBOX_EVAL_FINAL_STATE
const isGuided = process.env.INBOX_EVAL_NO_GUIDANCE !== '1'
const state: State = JSON.parse(readFileSync(statePath, 'utf8'))
rmSync(statePath)
for (const name of ['INBOX_EVAL_STATE', 'INBOX_EVAL_LOG', 'INBOX_EVAL_TOOLS', 'INBOX_EVAL_FINAL_STATE'])
  delete process.env[name]
const shown = upgradeLedger({ ...EMPTY, ...state.shown } as Ledger)
let session = startAgentSession(
  { ledger: state.ledger, lastActions: state.lastActions, prViews: state.prViews, dialogs: state.dialogs },
  Date.now(),
)
const offered = probeTools(OMP, state.tools)
if (finalStatePath) writeFileSync(finalStatePath, JSON.stringify(session))

/**
 * The slice of omp's `ExtensionAPI` this extension uses. It is declared here because the eval is typed with the
 * Codex plugin's tools, which do not install omp's packages.
 */
type Pi = {
  on(
    event: 'before_agent_start',
    handler: (event: { prompt: string; systemPrompt: string[] }) => {
      systemPrompt: string[]
      message?: { customType: string; content: string; display: boolean; attribution: 'agent' }
    },
  ): void
  getActiveTools(): string[]
  getAllTools(): { name: string; sourceInfo: { origin: string; source: string } }[]
  registerTool(tool: {
    name: string
    label: string
    description: string
    parameters: object
    loadMode: 'essential'
    approval: 'read'
    execute: (toolCallId: string, args: unknown) => Promise<{ content: { type: 'text'; text: string }[] }>
  }): void
}

export default function (pi: Pi): void {
  pi.on('before_agent_start', event => {
    const all = pi.getAllTools().map(t => ({ name: t.name, origin: t.sourceInfo.origin, source: t.sourceInfo.source }))
    writeFileSync(toolsPath, JSON.stringify({ active: pi.getActiveTools(), all }))
    const text = guidanceText(OMP)
    const systemPrompt =
      !isGuided || event.systemPrompt.includes(text) ? event.systemPrompt : [...event.systemPrompt, text]
    const notes = [
      ...pressedNotes(OMP, state.pressedFirst),
      ...promptNotesFor(OMP, shown, event.prompt, state.delegate),
    ]
    if (notes.length === 0) return { systemPrompt }

    return {
      systemPrompt,
      message: { customType: MESSAGE_TYPE, content: notes.join('\n\n'), display: false, attribution: 'agent' as const },
    }
  })

  const tool = (name: AgentTool, description: string, parameters: object) => {
    pi.registerTool({
      name,
      label: `Inbox ${name}`,
      description,
      parameters,
      loadMode: 'essential',
      approval: 'read',
      execute: async (_toolCallId, args) => {
        const input = args as Record<string, unknown>
        const r = applyAgentToolCall(OMP, session, name, input, Date.now(), offered.fields, {
          delegate: state.delegate,
          history: state.history ?? [],
          below: state.below,
        })
        session = r.session
        appendFileSync(logPath, `${JSON.stringify({ tool: name, args, result: r.result })}\n`)
        if (finalStatePath) writeFileSync(finalStatePath, JSON.stringify(session))

        return { content: [{ type: 'text', text: r.result }] }
      },
    })
  }
  for (const { name, description, inputSchema } of offered.tools) tool(name, description, inputSchema)
}
