import type { HerdrOpened } from '../../core/remote/herdr-open'
import { isSessionFile } from '../../core/view/session-files'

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
  | (Conversation & { kind: 'PostToolUse'; toolCall: ToolCall; result: string; error: string; stepIdx: number | null })
  | (Conversation & { kind: 'Stop'; terminationReason: string; error: string; fullyIdle: boolean })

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

/** Coerces a hook's `error` or `result` field to text so null or structured values never drop Stop or PostToolUse. */
function looseText(raw: unknown): string {
  if (raw === undefined || raw === null) return ''
  if (typeof raw === 'string') return raw
  try {
    return JSON.stringify(raw) ?? String(raw)
  } catch {
    return String(raw)
  }
}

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
      const stepIdx = optionalNumber(payload, 'stepIdx')
      if (!stepIdx.ok) return missing('stepIdx', 'number')
      return {
        kind: name,
        ...conversation,
        toolCall,
        result: looseText(payload.result),
        error: looseText(payload.error),
        stepIdx: stepIdx.value,
      }
    }
    case 'Stop': {
      const terminationReason = text('terminationReason')
      const fullyIdle = payload.fullyIdle
      if (terminationReason === null) return missing('terminationReason', 'text')
      if (typeof fullyIdle !== 'boolean') return missing('fullyIdle', 'boolean')
      return { kind: name, ...conversation, terminationReason, error: looseText(payload.error), fullyIdle }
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

/** What the person types to open the inbox: agy's `/` menu names the plugin's skill `open` this way. */
const INBOX_COMMAND = '/inbox:open'

export const isInboxCommand = (text: string) => text.trim() === INBOX_COMMAND

/**
 * What the hook prints for the person's `/inbox:open`: it ends the turn before the model call. agy shows an error
 * message as one line with a warning sign, and shows nothing for a system message, so only a failure shows a line.
 * agy keeps its spinner after a turn the hook ends without adding a step, so an open that shows the panel adds its
 * line as a system message.
 */
export function commandAnswer(notes: readonly string[], opened: Pick<HerdrOpened, 'isShown' | 'text'> | undefined) {
  const outcome =
    opened === undefined
      ? []
      : opened.isShown
        ? [{ systemMessage: { systemMessage: `The person typed ${INBOX_COMMAND}. ${opened.text}` } }]
        : [{ errorMessage: { userMessage: opened.text } }]
  const steps = [...(injectedSteps(notes).injectSteps ?? []), ...outcome]

  return { terminationBehavior: 'terminate', ...(steps.length > 0 && { injectSteps: steps }) }
}

type PausedTurn = { prompt: string; terminationReason?: string; error?: string }

/** The `terminationReason` of agy's Stop for a turn a hook ended with `terminationBehavior: 'terminate'`. */
const HOOK_ENDED_TURN = 'TERMINAL_CUSTOM_HOOK'

/**
 * Where one agy process stands, saved between hooks in `<data>/processes/`. `paused` keeps the Stop's reason and error
 * in case the subagent's Stop lands after the root's and ends the turn. `afterPause` remembers the paused prompt after
 * the turn ends so a later system continuation repeating it reads unknown. `isCommand` marks the person's `/inbox:open`,
 * whose turn the hook ends before the model call, so it starts and ends no turn of the session.
 */
export type Tracker = {
  root: string | null
  running: { prompt: string; wasPaused?: boolean; isCommand?: boolean } | null
  paused: PausedTurn | null
  afterPause?: string | null
}

const isTextOrNull = (x: unknown) => x === null || typeof x === 'string'
const isOptional = (x: unknown, type: 'string' | 'boolean') => x === undefined || typeof x === type

/** Whether a saved tracker has the shape `Tracker` gives, so a damaged file reads as no tracker. */
export function isTracker(x: unknown): x is Tracker {
  if (!isRecord(x)) return false
  const { root, running, paused, afterPause } = x
  const isRunning =
    running === null ||
    (isRecord(running) &&
      typeof running.prompt === 'string' &&
      isOptional(running.wasPaused, 'boolean') &&
      isOptional(running.isCommand, 'boolean'))
  const isPaused =
    paused === null ||
    (isRecord(paused) &&
      typeof paused.prompt === 'string' &&
      isOptional(paused.terminationReason, 'string') &&
      isOptional(paused.error, 'string'))

  const isRoot = root === null || (typeof root === 'string' && isSessionFile(`${root}.json`))

  return isRoot && isRunning && isPaused && (afterPause === undefined || isTextOrNull(afterPause))
}

export const NO_TRACKER: Tracker = { root: null, running: null, paused: null }

/** One step of the agent's own task list, which agy's `update_steps` tool sends whole at each call. */
type Step = { title: string; status: 'pending' | 'in-progress' | 'done' }

const STEP_STATUSES = { pending: 'pending', in_progress: 'in-progress', done: 'done' } as const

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
  | {
      kind: 'prompt'
      session: string
      text: string
      cwd: string | null
      transcriptPath: string | null
      initialNumSteps?: number | null
    }
  | {
      kind: 'continuation'
      session: string
      cwd: string | null
      transcriptPath: string | null
      initialNumSteps?: number | null
    }
  | { kind: 'turn-start'; session: string }
  | { kind: 'turn-resumed'; session: string; initialNumSteps: number | null }
  | { kind: 'turn-cut-off'; session: string }
  | { kind: 'tool'; session: string; toolCall: ToolCall; result: string; error: string; stepIdx?: number | null }
  | {
      kind: 'dialog-answered'
      session: string
      toolCall: ToolCall
      result: string
      error: string | null
      stepIdx?: number | null
    }
  | { kind: 'child-activity'; session: string; child: string; hook: HookEventName; fullyIdle?: boolean }
  | { kind: 'task-list'; session: string; steps: Step[]; stepIdx?: number | null }
  | { kind: 'turn-paused'; session: string }
  | { kind: 'turn-end'; session: string; terminationReason: string; error: string }

/**
 * Pure. The turn events one hook gives, and the tracker after it. `isTurnRunning` is the session's own reading, so a
 * crashed turn cuts off on resume and a server-ended paused turn resumes safely without duplicating the prompt.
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
    if (e.kind === 'Stop' && e.fullyIdle && t.root === session && t.running === null && t.paused !== null) {
      const rootEnd: TurnEvent = {
        kind: 'turn-end',
        session,
        terminationReason: t.paused.terminationReason ?? 'NO_TOOL_CALL',
        error: t.paused.error ?? '',
      }

      return { tracker: { ...t, paused: null, afterPause: t.paused.prompt }, events: [childEvent, rootEnd] }
    }

    return { tracker: t, events: [childEvent] }
  }
  const isNewRoot = t.root !== session
  const current: Tracker = isNewRoot ? { ...NO_TRACKER, root: session } : t
  const left: TurnEvent[] = t.root !== null && isNewRoot ? [{ kind: 'left', session: t.root, next: session }] : []
  const meta = { cwd: e.cwd, transcriptPath: e.transcriptPath }
  const result = (tracker: Tracker, events: TurnEvent[]) => ({ tracker, events: [...left, ...events] })
  switch (e.kind) {
    case 'SessionStart':
      return result(current, [{ kind: 'started', session, ...meta }])
    case 'PreInvocation': {
      if (e.invocationNum !== 0)
        return result(
          current,
          !isTurnRunning ? [{ kind: 'turn-resumed', session, initialNumSteps: e.initialNumSteps }] : [],
        )
      const entry: TurnEvent[] = !isNewRoot
        ? []
        : e.initialNumSteps !== null && e.initialNumSteps > 1
          ? [{ kind: 'resumed', session, ...meta, initialNumSteps: e.initialNumSteps }]
          : [{ kind: 'started', session, ...meta }]
      const repeatsPausedPrompt = current.paused !== null && current.paused.prompt === e.lastUserInput
      if (repeatsPausedPrompt && isTurnRunning)
        return result(
          { ...current, running: { prompt: e.lastUserInput, wasPaused: true }, paused: null, afterPause: null },
          [],
        )
      // If the server cut off a paused turn, repeating the paused prompt still continues it rather than re-typing it.
      const isServerCutOffContinuation = repeatsPausedPrompt && !isTurnRunning
      const isAfterIdleContinuation =
        typeof current.afterPause === 'string' && !isTurnRunning && current.afterPause === e.lastUserInput
      if (isServerCutOffContinuation || isAfterIdleContinuation)
        return result(
          {
            ...current,
            running: { prompt: e.lastUserInput, ...(isServerCutOffContinuation ? { wasPaused: true } : {}) },
            paused: null,
            afterPause: null,
          },
          [
            ...entry,
            { kind: 'continuation', session, ...meta, initialNumSteps: e.initialNumSteps },
            { kind: 'turn-start', session },
          ],
        )
      const cutOff: TurnEvent[] = isTurnRunning ? [{ kind: 'turn-cut-off', session }] : []
      // The command leaves a paused turn running. Its prompt becomes the command's, which agy's own next turn repeats.
      if (isInboxCommand(e.lastUserInput))
        return result(
          {
            ...current,
            running: { prompt: e.lastUserInput, isCommand: true },
            paused: current.paused === null ? null : { ...current.paused, prompt: e.lastUserInput },
            afterPause: null,
          },
          current.paused === null ? [...entry, ...cutOff] : entry,
        )

      return result({ ...current, running: { prompt: e.lastUserInput }, paused: null, afterPause: null }, [
        ...entry,
        ...cutOff,
        { kind: 'prompt', session, text: e.lastUserInput, ...meta, initialNumSteps: e.initialNumSteps },
        { kind: 'turn-start', session },
      ])
    }
    case 'PostToolUse': {
      const stepField = e.stepIdx === null ? {} : { stepIdx: e.stepIdx }
      if (e.toolCall.name === 'ask_question')
        return result(current, [
          {
            kind: 'dialog-answered',
            session,
            toolCall: e.toolCall,
            result: e.result,
            error: e.error || null,
            ...stepField,
          },
        ])
      const steps = stepsOf(e.toolCall)

      return result(current, [
        steps === null
          ? { kind: 'tool', session, toolCall: e.toolCall, result: e.result, error: e.error, ...stepField }
          : { kind: 'task-list', session, steps, ...stepField },
      ])
    }
    case 'Stop': {
      const command = current.running?.isCommand ? current.running : null
      // A turn agy starts on its own while a background task runs repeats `/inbox:open`, and continues as any turn.
      if (command && e.terminationReason === HOOK_ENDED_TURN) {
        const { paused } = current
        if (paused === null)
          return result({ ...current, running: null, afterPause: e.fullyIdle ? null : command.prompt }, [])
        if (!e.fullyIdle) return result({ ...current, running: null }, [])
        const pausedEnd: TurnEvent = {
          kind: 'turn-end',
          session,
          terminationReason: paused.terminationReason ?? 'NO_TOOL_CALL',
          error: paused.error ?? '',
        }

        return result({ ...current, running: null, paused: null, afterPause: paused.prompt }, [pausedEnd])
      }
      // A hook that did not end the command's turn, such as one past its time limit, let the model run it.
      if (command) {
        const ran = turnEvents({ ...current, running: { prompt: command.prompt }, paused: null }, e, isTurnRunning)
        const cutOff: TurnEvent[] = current.paused === null ? [] : [{ kind: 'turn-cut-off', session }]
        const started: TurnEvent[] = [
          { kind: 'prompt', session, text: command.prompt, ...meta, initialNumSteps: null },
          { kind: 'turn-start', session },
        ]

        return result(ran.tracker, [...cutOff, ...started, ...ran.events])
      }
      if (e.fullyIdle) {
        const afterPause = current.paused?.prompt ?? (current.running?.wasPaused ? current.running.prompt : null)

        return result({ ...current, running: null, paused: null, afterPause }, [
          { kind: 'turn-end', session, terminationReason: e.terminationReason, error: e.error },
        ])
      }
      const paused: PausedTurn = {
        prompt: current.running?.prompt ?? current.paused?.prompt ?? e.lastUserInput,
        terminationReason: e.terminationReason,
        error: e.error,
      }

      return result({ ...current, running: null, paused, afterPause: null }, [{ kind: 'turn-paused', session }])
    }
  }
}
