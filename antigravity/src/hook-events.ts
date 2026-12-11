/** SessionStart, PreInvocation, PostToolUse and Stop. The PreToolUse permission hook runs its own small program and never reaches parseHook. */
export const HOOK_EVENTS = ['SessionStart', 'PreInvocation', 'PostToolUse', 'Stop'] as const

export type HookEventName = (typeof HOOK_EVENTS)[number]

type ToolCall = { id: string; name: string; args: Record<string, unknown> }

type Conversation = {
  conversationId: string
  rootConversationId: string
  lastUserInput: string
  cwd: string | null
  transcriptPath: string | null
}

type HookEvent =
  | (Conversation & { kind: 'SessionStart' })
  | (Conversation & { kind: 'PreInvocation'; invocationNum: number; initialNumSteps: number | null })
  | (Conversation & { kind: 'PostToolUse'; toolCall: ToolCall; result: string; error: string })
  | (Conversation & { kind: 'Stop'; terminationReason: string; error: string; fullyIdle: boolean })

/** A payload the host cannot read, with why, so the host logs it instead of acting on part of it. */
type Unreadable = { kind: 'unreadable'; why: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const isEventName = (v: unknown): v is HookEventName => HOOK_EVENTS.some(name => name === v)

function readToolCall(v: unknown): ToolCall | null {
  if (!isRecord(v)) return null
  const { id, name, args } = v

  return typeof id === 'string' && typeof name === 'string' && isRecord(args) ? { id, name, args } : null
}

function optionalText(
  payload: Record<string, unknown>,
  field: string,
): { ok: true; value: string | null } | { ok: false } {
  const raw = payload[field]
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false }

  return { ok: true, value: raw.trim() || null }
}

function optionalNumber(
  payload: Record<string, unknown>,
  field: string,
): { ok: true; value: number | null } | { ok: false } {
  const raw = payload[field]
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return { ok: false }

  return { ok: true, value: raw }
}

/** Reads every field the host uses, `cwd`, `transcriptPath` and `initialNumSteps` included. */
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
  const missing = (field: string, type: string): Unreadable => ({
    kind: 'unreadable',
    why: `${name} has no ${type} ${field}`,
  })
  const text = (field: string) => (typeof payload[field] === 'string' ? payload[field] : null)
  const conversationId = text('conversationId')
  const rootConversationId = text('rootConversationId')
  const lastUserInput = text('lastUserInput')
  if (conversationId === null || conversationId === '') return missing('conversationId', 'text')
  if (rootConversationId === null || rootConversationId === '') return missing('rootConversationId', 'text')
  if (lastUserInput === null) return missing('lastUserInput', 'text')
  const cwd = optionalText(payload, 'cwd')
  if (!cwd.ok) return missing('cwd', 'text')
  const transcriptPath = optionalText(payload, 'transcriptPath')
  if (!transcriptPath.ok) return missing('transcriptPath', 'text')
  const conversation: Conversation = {
    conversationId,
    rootConversationId,
    lastUserInput,
    cwd: cwd.value,
    transcriptPath: transcriptPath.value,
  }
  switch (name) {
    case 'SessionStart':
      return { kind: name, ...conversation }
    case 'PreInvocation': {
      const invocationNum = payload.invocationNum
      if (typeof invocationNum !== 'number') return missing('invocationNum', 'number')
      const initialNumSteps = optionalNumber(payload, 'initialNumSteps')
      if (!initialNumSteps.ok) return missing('initialNumSteps', 'number')
      return { kind: name, ...conversation, invocationNum, initialNumSteps: initialNumSteps.value }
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
 * the whole output, so it holds only `injectSteps`.
 */
export function injectedSteps(texts: readonly string[]): {
  injectSteps?: { systemMessage: { systemMessage: string } }[]
} {
  return texts.length === 0 ? {} : { injectSteps: texts.map(systemMessage => ({ systemMessage: { systemMessage } })) }
}

/**
 * Where one agy process stands, saved between hooks in `<data>/processes/`. `afterPause` remembers the paused prompt
 * after a `fullyIdle: true` Stop so a later system continuation repeating it reads unknown.
 */
export type Tracker = {
  root: string | null
  running: { prompt: string; wasPaused?: boolean } | null
  paused: { prompt: string } | null
  afterPause?: string | null
}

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
  | { kind: 'left'; session: string; next: string }
  | { kind: 'started'; session: string; cwd: string | null; transcriptPath: string | null }
  | { kind: 'resumed'; session: string; cwd: string | null; transcriptPath: string | null; initialNumSteps: number }
  | { kind: 'prompt'; session: string; text: string; cwd: string | null; transcriptPath: string | null }
  | { kind: 'continuation'; session: string; cwd: string | null; transcriptPath: string | null }
  | { kind: 'turn-start'; session: string }
  | { kind: 'turn-cut-off'; session: string }
  | { kind: 'tool'; session: string; toolCall: ToolCall; result: string; error: string }
  | { kind: 'dialog-answered'; session: string; toolCall: ToolCall; result: string; error: string | null }
  | { kind: 'child-activity'; session: string; child: string; hook: HookEventName; fullyIdle?: boolean }
  | { kind: 'task-list'; session: string; steps: Step[] }
  | { kind: 'turn-paused'; session: string }
  | { kind: 'turn-end'; session: string; terminationReason: string; error: string }

/**
 * Pure. The turn events one hook gives, and the tracker after it. `isTurnRunning` is the session's own reading, so a
 * turn the server ended after a pause starts anew when its prompt is sent again.
 */
export function turnEvents(
  t: Tracker,
  e: HookEvent,
  isTurnRunning: boolean,
): { tracker: Tracker; events: TurnEvent[] } {
  const session = e.rootConversationId
  if (e.conversationId !== session) {
    const childEvent: TurnEvent = {
      kind: 'child-activity',
      session,
      child: e.conversationId,
      hook: e.kind,
      ...(e.kind === 'Stop' ? { fullyIdle: e.fullyIdle } : {}),
    }

    return { tracker: t, events: [childEvent] }
  }
  const isNewRoot = t.root !== session
  const isReplaced = t.root !== null && isNewRoot
  const current: Tracker = isNewRoot ? { ...NO_TRACKER, root: session } : t
  const left: TurnEvent[] = isReplaced && t.root !== null ? [{ kind: 'left', session: t.root, next: session }] : []
  const meta = { cwd: e.cwd, transcriptPath: e.transcriptPath }
  const result = (tracker: Tracker, events: TurnEvent[]) => ({ tracker, events: [...left, ...events] })
  switch (e.kind) {
    case 'SessionStart':
      return result(current, [{ kind: 'started', session, ...meta }])
    case 'PreInvocation': {
      if (e.invocationNum !== 0) return result(current, [])
      const isResumed = isNewRoot && e.initialNumSteps !== null && e.initialNumSteps > 1
      const entry: TurnEvent[] = !isNewRoot
        ? []
        : isResumed && e.initialNumSteps !== null
          ? [{ kind: 'resumed', session, ...meta, initialNumSteps: e.initialNumSteps }]
          : [{ kind: 'started', session, ...meta }]
      const isActivePauseContinuation =
        current.paused !== null && isTurnRunning && current.paused.prompt === e.lastUserInput
      if (isActivePauseContinuation && current.paused !== null)
        return result(
          { ...current, running: { prompt: current.paused.prompt, wasPaused: true }, paused: null, afterPause: null },
          [],
        )
      const isAfterIdleContinuation =
        typeof current.afterPause === 'string' && !isTurnRunning && current.afterPause === e.lastUserInput
      if (isAfterIdleContinuation)
        return result({ ...current, running: { prompt: e.lastUserInput }, paused: null, afterPause: null }, [
          ...entry,
          { kind: 'continuation', session, ...meta },
          { kind: 'turn-start', session },
        ])
      const hasUnstoppedTurn = (current.running !== null || current.paused !== null) && isTurnRunning
      const cutOff: TurnEvent[] = hasUnstoppedTurn ? [{ kind: 'turn-cut-off', session }] : []

      return result({ ...current, running: { prompt: e.lastUserInput }, paused: null, afterPause: null }, [
        ...entry,
        ...cutOff,
        { kind: 'prompt', session, text: e.lastUserInput, ...meta },
        { kind: 'turn-start', session },
      ])
    }
    case 'PostToolUse': {
      if (e.toolCall.name === 'ask_question')
        return result(current, [
          { kind: 'dialog-answered', session, toolCall: e.toolCall, result: e.result, error: e.error || null },
        ])
      const steps = stepsOf(e.toolCall)

      return result(current, [
        steps === null
          ? { kind: 'tool', session, toolCall: e.toolCall, result: e.result, error: e.error }
          : { kind: 'task-list', session, steps },
      ])
    }
    case 'Stop': {
      if (e.fullyIdle) {
        const afterPause = current.paused?.prompt ?? (current.running?.wasPaused ? current.running.prompt : null)

        return result({ ...current, running: null, paused: null, afterPause }, [
          { kind: 'turn-end', session, terminationReason: e.terminationReason, error: e.error },
        ])
      }
      const paused = current.running
        ? { prompt: current.running.prompt }
        : (current.paused ?? { prompt: e.lastUserInput })

      return result({ ...current, running: null, paused, afterPause: null }, [{ kind: 'turn-paused', session }])
    }
  }
}
