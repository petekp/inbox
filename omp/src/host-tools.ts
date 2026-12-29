import { delegateOf } from '../../core/remote/hc-terminals'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { asksBelowReader } from '../../core/remote/asks-below'
import { addsTabPr } from '../../core/runtime/host-prs'
import { recorded } from '../../core/runtime/session-presses'
import { SUBAGENT_REFUSED } from '../../core/runtime/set-milestones-tool'
import type { AgentTool } from '../../core/runtime/tools'
import { type ChangeSaved, shownPersonLine, type ToolAnswer, toolCallText } from '../../core/runtime/tool-answer'
import { summaryFiles } from '../../node-host/summary-files'
import { nodeRecordFiles } from '../../node-host/record-files'
import { NO_RECORD_FILES } from '../../core/domain/record-files'
import { isSubagent, isUnattended, sessionOwner } from './host-context'
import type { HostContext, OmpContext } from './host-context'
import type { sessionCalls } from './host-sessions'
import type { ToolDetails } from './omp-messages'
import { recordMatchesNow } from './state'
import { OMP } from './texts'

type ToolCalls = Pick<ReturnType<typeof sessionCalls>, 'changeByTool' | 'fetchPrsNow' | 'previewPages'>

/**
 * Answers a call of one of the inbox tools in the session `ctx` runs, as `recorded` says, and saves what it changed. A
 * session the inbox is not shown in, such as a subagent's, changes nothing.
 */
export function toolAnswerer(context: HostContext, calls: ToolCalls) {
  const { deps } = context
  const folder = deps.stateFolder ?? null
  const asksBelow = asksBelowReader(deps.herdrTarget, context.run, summaryFiles(context.logHerdr), folder)

  return async (
    name: AgentTool,
    input: Record<string, unknown>,
    ctx: OmpContext,
  ): Promise<{ text: string; details?: ToolDetails }> => {
    if (name === 'set_milestones' && isSubagent(ctx)) return { text: SUBAGENT_REFUSED }
    if (isUnattended(ctx)) return { text: 'The inbox is not shown in this session.' }
    const { id, isCurrent } = sessionOwner(ctx, context.memory)
    let answer: Omit<ToolAnswer, 'ledger'> = { result: '', personLine: null }
    let saved: ChangeSaved = 'not confirmed'
    const text = await toolCallText(name, async () => {
      const [delegate, earlier, below, files] = await Promise.all([
        name === 'record' ? context.delegate(id).then(delegateOf) : null,
        name === 'record' ? recordMatchesNow(input, deps.now()) : [],
        name === 'record' ? asksBelow(input) : [],
        name === 'record' ? nodeRecordFiles(input, calls.previewPages, id) : NO_RECORD_FILES,
      ])
      let addsPr = false
      await calls.changeByTool(id, s => {
        const r = recorded(OMP, s, name, input, deps.now(), TOOL_FIELDS, delegate, earlier, below, files)
        answer = r
        addsPr = addsTabPr(s, r.state)

        return r.state
      })
      if (addsPr && isCurrent()) calls.fetchPrsNow(ctx)
      saved = 'saved'

      return answer.result
    })

    return { text, details: { personLine: shownPersonLine(answer.personLine, saved) } }
  }
}
