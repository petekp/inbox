import type { ToolResultOf } from 'claude-code'
import type { Child, Dialog } from '../../types'
import { activityGate } from '../../core/domain/children'

/** The tools Claude Code writes its own task list with. They are off unless the person turns them on. */
export const HOST_TASK_TOOLS: ReadonlySet<string> = new Set(['TaskCreate', 'TaskUpdate', 'TodoWrite'])
export const TOOLS_REFUSED_TEXT =
  "Claude cannot record or close items here. Your Claude Code settings or your organization's policy block the inbox's tools."
export const MAX_PERSON_LINES = 200
/**
 * The calls tool.check saw that may still wait on a dialog, oldest first: tool_use_id to the permission row it shows
 * and whether its verdict was an ask, or null while its verdict is read. A call leaves when it starts running and when
 * it ends.
 */
export const askedCalls = new Map<string, { row: Dialog; isAsk: boolean } | null>()
/** The calls `tool.run` reported, until their tool.call hook ends. */
const ranCalls = new Set<string>()
/** The tool sources whose calls raised `tool.run` since the mod loaded. */
const reportingSources = new Set<string>()

/** A tool's source: an MCP tool's server, or `''` for Claude Code's own tools. */
const sourceOf = (tool: string) => (tool.startsWith('mcp__') ? tool.split('__')[1]! : '')

export function noteRanCall(id: string, tool: string) {
  reportingSources.add(sourceOf(tool))
  ranCalls.add(id)
}

/**
 * Whether a call to `tool` that just ended ran, and forgets it. Claude Code raises `tool.run` only for a call that
 * runs, never for one a deny rule, the person or a hook blocked. A call counts as run until a call from its source raised
 * it. It does not fire for a tool another mod registers and answers in its own tool.call hook.
 */
export function endedCallRan(id: string | undefined, tool: string): boolean {
  const isReported = id !== undefined && ranCalls.delete(id)

  return isReported || !reportingSources.has(sourceOf(tool))
}

/** Each agent this session spawned inside a child: its id to the Workflow call or the agent that spawned it. */
export const spawnedBy = new Map<string, string>()
/** Each Workflow call's tool_use_id to the task id its child is kept under. */
export const workflowTasks = new Map<string, string>()
/** Each background `herdr agent wait`'s task id and tool_use_id to the delegate it waits on. */
export const delegateWaits = new Map<string, string>()

/** A `tool.call` or `tool.run` event's tool arguments: the event less the keys the engine and hooks set beside them. */
export function callInput(e: object): Record<string, unknown> {
  const {
    tool: _tool,
    tool_use_id: _id,
    agentId: _agent,
    requestMeta: _meta,
    consent: _consent,
    ...input
  } = e as Record<string, unknown>
  return input
}

export function callKey(tool: string, input: Record<string, unknown>): string {
  const main = ['command', 'file_path', 'notebook_path', 'url', 'pattern', 'query', 'skill', 'description'].find(
    k => typeof input[k] === 'string',
  )

  return main ? `${tool} ${main}=${String(input[main])}` : `${tool} ${JSON.stringify(input)}`
}

/** A tool's structured result, or undefined when the call answered with text alone. */
export function toolRecord<Name extends string>(_tool: Name, result: unknown): ToolResultOf<Name> | undefined {
  return typeof result === 'object' && result !== null ? (result as ToolResultOf<Name>) : undefined
}

/** The subagent a finished Agent call ran to its end. None for an agent that runs on in the background. */
export function endedAgentOf(result: unknown): string | undefined {
  const agent = toolRecord('Agent', result)
  const isRunningOn = agent && 'status' in agent && agent.status !== 'completed'

  return agent && 'agentId' in agent && !isRunningOn ? agent.agentId : undefined
}

/** The workflow run a finished Workflow call started. */
export function startedWorkflowOf(
  result: unknown,
  description: string | undefined,
): Pick<Child, 'ref' | 'kind' | 'name'> | null {
  const workflow = toolRecord('Workflow', result)
  if (!workflow?.taskId) return null

  return { ref: workflow.taskId, kind: 'workflow', name: workflow.workflowName ?? description ?? 'Workflow' }
}

/** The child an agent's work belongs to: the subagent itself, or the workflow or subagent that spawned it. */
export function childRefOf(agentId: string): string {
  let id = agentId
  for (let depth = 0; depth < 8 && spawnedBy.has(id); depth++) id = spawnedBy.get(id)!

  return workflowTasks.get(id) ?? id
}

export function retireChild(id: string) {
  const ended = [...spawnedBy.keys()].filter(agent => agent === id || childRefOf(agent) === id)
  for (const agent of ended) spawnedBy.delete(agent)
  for (const [tool, task] of workflowTasks) if (task === id || tool === id) workflowTasks.delete(tool)
  delegateWaits.delete(id)
}

export function forgetConversationCalls() {
  askedCalls.clear()
  ranCalls.clear()
  spawnedBy.clear()
  workflowTasks.clear()
  delegateWaits.clear()
}

export const isActivityWorthSaving = activityGate()
