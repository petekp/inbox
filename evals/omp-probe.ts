import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

import { EMPTY } from '../core/domain/ledger'
import { guidanceText } from '../core/domain/model-text'
import { toolAnswer } from '../core/runtime/tools'
import type { AgentTool } from '../core/runtime/tools'
import type { DelegateSession } from '../core/remote/hc-terminals'
import type { AskBelow } from '../core/domain/ask-match'
import { OMP } from '../omp/src/texts'
import type { LastAction, Ledger } from '../types'
import type { CasePrViews } from './agent-checks'
import { caseEarlier, type CaseAnswer } from './case-history'
import { promptNotesFor, probeTools, type CaseTools } from './probe-tools'

/**
 * The stand-in for omp/src/host.ts in the agent eval, as probe.ts is for the MCP hosts. It registers the inbox
 * tools and answers them from the case's ledger. It mirrors only what decides what the model reads in
 * host.ts: the tools, the guidance appended to the system prompt, and the inbox notes as a hidden custom message.
 * `promptNotesFor` calls `promptNotes`, the function host.ts reaches through `notePrompt`. The real host's state, panel and
 * band are not loaded.
 *
 * The runner passes the case through the environment. INBOX_EVAL_STATE holds
 * `{ shown, ledger, lastActions, prViews, tools, delegate, below, history }`: the inbox the agent is shown, the inbox the tools
 * answer from, the person's latest press on each row, the PR views the tools answer from, the case's tools, whether the session is a delegate, the open
 * asks of the sessions under it, and the earlier answers the `record` answer searches. INBOX_EVAL_LOG is the file each call is appended to. INBOX_EVAL_TOOLS is the
 * file where the probe writes the tools the session offers, which the runner checks. INBOX_EVAL_NO_GUIDANCE=1
 * leaves the guidance out, for the control run. The probe removes the state file and these variables once read, so the
 * agent's shell cannot find them.
 */
const MESSAGE_TYPE = 'inbox'

type State = {
  shown: Partial<Ledger>
  ledger: Partial<Ledger>
  lastActions: Record<string, LastAction>
  prViews: CasePrViews
  tools: CaseTools | null
  delegate: DelegateSession | null
  below?: AskBelow[]
  history: CaseAnswer[]
}

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required`)

  return value
}

const statePath = required('INBOX_EVAL_STATE')
const logPath = required('INBOX_EVAL_LOG')
const toolsPath = required('INBOX_EVAL_TOOLS')
const isGuided = process.env.INBOX_EVAL_NO_GUIDANCE !== '1'
const state: State = JSON.parse(readFileSync(statePath, 'utf8'))
rmSync(statePath)
for (const name of ['INBOX_EVAL_STATE', 'INBOX_EVAL_LOG', 'INBOX_EVAL_TOOLS']) delete process.env[name]
const shown = { ...EMPTY, ...state.shown } as Ledger
let ledger = { ...EMPTY, ...state.ledger } as Ledger
const presses = { lastActions: state.lastActions, turnStartedAt: Date.now() }
const offered = probeTools(OMP, state.tools)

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
    const notes = promptNotesFor(OMP, shown, event.prompt, state.delegate)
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
        const now = Date.now()
        const earlier = name === 'record' ? caseEarlier(state.history ?? [], input, now) : []
        const r = toolAnswer(
          OMP,
          ledger,
          state.prViews,
          name,
          input,
          now,
          presses,
          offered.fields,
          state.delegate,
          earlier,
          state.below,
        )
        ledger = r.ledger
        appendFileSync(logPath, `${JSON.stringify({ tool: name, args, result: r.result })}\n`)

        return { content: [{ type: 'text', text: r.result }] }
      },
    })
  }
  for (const { name, description, inputSchema } of offered.tools) tool(name, description, inputSchema)
}
