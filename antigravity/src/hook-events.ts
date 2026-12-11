/** The hooks the host registers. A PreToolUse hook is never registered: one that answers `{}` denies the call in agy. */
export const HOOK_EVENTS = ['SessionStart', 'PreInvocation', 'PostToolUse', 'Stop'] as const

export type HookEventName = (typeof HOOK_EVENTS)[number]

export type ToolCall = { id: string; name: string; args: Record<string, unknown> }

type Conversation = {
  conversationId: string
  rootConversationId: string
  lastUserInput: string
  transcriptPath: string | null
}

type HookEvent =
  | (Conversation & { kind: 'SessionStart' })
  | (Conversation & { kind: 'PreInvocation'; invocationNum: number })
  | (Conversation & { kind: 'PostToolUse'; toolCall: ToolCall; result: string; error: string })
  | (Conversation & { kind: 'Stop'; terminationReason: string; error: string; fullyIdle: boolean })

/** A payload the host cannot read, with why, so the host shows a notice instead of acting on part of it. */
type Unreadable = { kind: 'unreadable'; why: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const isEventName = (v: unknown): v is HookEventName => HOOK_EVENTS.some(name => name === v)

function readToolCall(v: unknown): ToolCall | null {
  if (!isRecord(v)) return null
  const { id, name, args } = v

  return typeof id === 'string' && typeof name === 'string' && isRecord(args) ? { id, name, args } : null
}

/** Reads one hook's stdin. Any missing or mistyped field the host reads makes the payload unreadable. */
export function parseHook(stdin: string): HookEvent | Unreadable {
  let payload: unknown
  try {
    payload = JSON.parse(stdin)
  } catch {
    return { kind: 'unreadable', why: 'the hook payload is not JSON' }
  }
  if (!isRecord(payload)) return { kind: 'unreadable', why: 'the hook payload is not an object' }
  const name = payload.hookEventName
  if (!isEventName(name)) return { kind: 'unreadable', why: `unknown hookEventName ${JSON.stringify(name)}` }
  const missing = (field: string, type: string) => ({
    kind: 'unreadable' as const,
    why: `${name} has no ${type} ${field}`,
  })
  const text = (field: string) => (typeof payload[field] === 'string' ? payload[field] : null)
  const conversationId = text('conversationId')
  const rootConversationId = text('rootConversationId')
  const lastUserInput = text('lastUserInput')
  if (conversationId === null || conversationId === '') return missing('conversationId', 'text')
  if (rootConversationId === null || rootConversationId === '') return missing('rootConversationId', 'text')
  if (lastUserInput === null) return missing('lastUserInput', 'text')
  const conversation = { conversationId, rootConversationId, lastUserInput, transcriptPath: text('transcriptPath') }
  switch (name) {
    case 'SessionStart':
      return { kind: name, ...conversation }
    case 'PreInvocation': {
      const invocationNum = payload.invocationNum
      if (typeof invocationNum !== 'number') return missing('invocationNum', 'number')
      return { kind: name, ...conversation, invocationNum }
    }
    case 'PostToolUse': {
      const toolCall = readToolCall(payload.toolCall)
      if (toolCall === null) return missing('toolCall', 'id, name and args in')
      const result = text('result')
      const error = text('error')
      if (result === null) return missing('result', 'text')
      if (error === null) return missing('error', 'text')
      return { kind: name, ...conversation, toolCall, result, error }
    }
    case 'Stop': {
      const terminationReason = text('terminationReason')
      const error = text('error')
      const fullyIdle = payload.fullyIdle
      if (terminationReason === null) return missing('terminationReason', 'text')
      if (error === null) return missing('error', 'text')
      if (typeof fullyIdle !== 'boolean') return missing('fullyIdle', 'boolean')
      return { kind: name, ...conversation, terminationReason, error, fullyIdle }
    }
  }
}

/**
 * What a hook prints to put text before the model. agy reads a hook's output strictly: an unknown top-level key voids
 * the whole output.
 */
export function injectedSteps(texts: readonly string[]): {
  injectSteps?: { systemMessage: { systemMessage: string } }[]
} {
  return texts.length === 0 ? {} : { injectSteps: texts.map(systemMessage => ({ systemMessage: { systemMessage } })) }
}

/**
 * Where one agy process stands, carried from hook to hook. `root` is the root conversation the process runs now.
 * `running` is its turn that has not stopped. `paused` is a turn whose Stop said a subagent still runs.
 */
export type Tracker = { root: string | null; running: { prompt: string } | null; paused: { prompt: string } | null }

export const NO_TRACKER: Tracker = { root: null, running: null, paused: null }

/** One step of the agent's own task list, which agy's `update_steps` tool sends whole at each call. */
type Step = { title: string; status: 'pending' | 'in-progress' | 'done' }

const STEP_STATUSES = { pending: 'pending', in_progress: 'in-progress', done: 'done' } as const

/** The steps of an `update_steps` call, or null when a step has no title or a status this build does not know. */
function stepsOf(call: ToolCall): Step[] | null {
  const steps = call.args.steps
  if (call.name !== 'update_steps' || !Array.isArray(steps)) return null
  const read = steps.map((step: unknown): Step | null => {
    if (!isRecord(step) || typeof step.title !== 'string' || typeof step.status !== 'string') return null
    const status = Object.entries(STEP_STATUSES).find(([agy]) => agy === step.status)?.[1]
    return status ? { title: step.title, status } : null
  })

  return read.every(step => step !== null) ? read : null
}

/** What a hook means for the session it names in `session`, the root conversation whose state it changes. */
export type TurnEvent =
  | { kind: 'cleared'; session: string; next: string }
  | { kind: 'started'; session: string }
  | { kind: 'resumed'; session: string }
  | { kind: 'prompt'; session: string; text: string }
  | { kind: 'turn-start'; session: string }
  | { kind: 'turn-cut-off'; session: string }
  | { kind: 'tool'; session: string; toolCall: ToolCall; result: string; error: string }
  | { kind: 'child-activity'; session: string; child: string; hook: HookEventName }
  | { kind: 'task-list'; session: string; steps: Step[] }
  | { kind: 'turn-paused'; session: string }
  | { kind: 'turn-end'; session: string; terminationReason: string; error: string }

/**
 * The turn events one hook gives. Only the root conversation drives turns; a subagent's hooks give child activity.
 * A root that replaces another in the same process, as after /clear, clears the one it replaces. A root whose first
 * hook is not SessionStart was resumed, as `agy -r` does, which fires no SessionStart. PreInvocation 0
 * starts a turn, except when it repeats the prompt of a paused turn, which agy runs on after its subagent ends. A new
 * prompt while a turn has not stopped means Esc ended that turn, since agy runs a message typed mid-turn only after
 * the turn's Stop.
 */
export function turnEvents(t: Tracker, e: HookEvent): { tracker: Tracker; events: TurnEvent[] } {
  const session = e.rootConversationId
  if (e.conversationId !== session)
    return { tracker: t, events: [{ kind: 'child-activity', session, child: e.conversationId, hook: e.kind }] }
  const isReplaced = t.root !== null && t.root !== session
  const current = t.root === session ? t : { ...NO_TRACKER, root: session }
  const cleared: TurnEvent[] =
    t.root !== null && isReplaced ? [{ kind: 'cleared', session: t.root, next: session }] : []
  const resumed: TurnEvent[] = t.root !== session && e.kind !== 'SessionStart' ? [{ kind: 'resumed', session }] : []
  const result = (tracker: Tracker, events: TurnEvent[]) => ({ tracker, events: [...cleared, ...resumed, ...events] })
  switch (e.kind) {
    case 'SessionStart':
      return result(current, [{ kind: 'started', session }])
    case 'PreInvocation': {
      if (e.invocationNum !== 0) return result(current, [])
      const isContinuation = current.paused !== null && current.paused.prompt === e.lastUserInput
      if (isContinuation) return result({ ...current, running: current.paused, paused: null }, [])
      const isUnstopped = current.running !== null || current.paused !== null
      const cutOff: TurnEvent[] = isUnstopped ? [{ kind: 'turn-cut-off', session }] : []
      return result({ ...current, running: { prompt: e.lastUserInput }, paused: null }, [
        ...cutOff,
        { kind: 'prompt', session, text: e.lastUserInput },
        { kind: 'turn-start', session },
      ])
    }
    case 'PostToolUse': {
      const steps = stepsOf(e.toolCall)
      return result(current, [
        steps === null
          ? { kind: 'tool', session, toolCall: e.toolCall, result: e.result, error: e.error }
          : { kind: 'task-list', session, steps },
      ])
    }
    case 'Stop':
      return e.fullyIdle
        ? result({ ...current, running: null, paused: null }, [
            { kind: 'turn-end', session, terminationReason: e.terminationReason, error: e.error },
          ])
        : result(
            { ...current, running: null, paused: current.running ?? current.paused ?? { prompt: e.lastUserInput } },
            [{ kind: 'turn-paused', session }],
          )
  }
}
