import { dialogActivity, dialogQuestions } from '../../core/domain/catch-up-text'
import type { DialogOutcome } from '../../core/domain/catch-up-text'
import type { Turn } from '../../core/domain/conversation'
import { clip, sliceHead, turnReply } from '../../core/domain/text'
import { commandFindings } from '../../core/runtime/command-findings'
import type { DialogQuestion } from '../../types'
import { INBOX_SERVER } from './texts'

/** One step of `transcript_full.jsonl`. `content` is "" on a step with only tool calls. */
export type TranscriptStep = {
  index: number
  source: string
  type: string
  status: string
  content: string
  /** When agy wrote the step, in milliseconds, to the second; null when the step does not say. */
  createdAt: number | null
  error: string | null
  toolCalls: { name: string; args: Record<string, unknown> }[]
}

const INBOX_TOOL_PREFIX = `mcp_${INBOX_SERVER}_`
const USER_REQUEST = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/
const SYSTEM_MESSAGE_BODY = /^<SYSTEM_MESSAGE>\s*\n([\s\S]*?)\n?<\/SYSTEM_MESSAGE>/m
const METADATA_BLOCKS =
  /<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>/g
const STEP_HEADER = /^(?:Created At: [^\n]*\n)?(?:Completed At: [^\n]*\n)?(?:Duration: [^\n]*\n)?/
const ANSWER_LINE = /^A(\d+):[ \t]*/gm
const PERMISSION_DENIED = /permission check failed|user denied permission/i

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export const textArg = (args: Record<string, unknown>, ...keys: string[]): string => {
  for (const key of keys) if (typeof args[key] === 'string') return args[key]

  return ''
}

/** Decodes agy 1.5.27's JSON-encoded argument strings while keeping plain 1.5.28 values unchanged. */
function decodeArgValue(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  const isEncodedObject = trimmed.startsWith('{') && trimmed.endsWith('}')
  const isEncodedArray = trimmed.startsWith('[') && trimmed.endsWith(']')
  const isEncodedString = trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
  if (!isEncodedObject && !isEncodedArray && !isEncodedString) return value
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

function readToolCalls(raw: unknown): TranscriptStep['toolCalls'] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const calls: TranscriptStep['toolCalls'] = []
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.name !== 'string') return null
    if (entry.args !== undefined && !isRecord(entry.args)) return null
    const rawArgs = entry.args ?? {}
    const args = Object.fromEntries(Object.entries(rawArgs).map(([k, v]) => [k, decodeArgValue(v)]))
    calls.push({ name: entry.name, args })
  }

  return calls
}

function parseStep(line: string): TranscriptStep | null {
  let row: unknown
  try {
    row = JSON.parse(line)
  } catch {
    return null
  }
  if (!isRecord(row)) return null
  const hasRequired =
    typeof row.step_index === 'number' &&
    typeof row.source === 'string' &&
    typeof row.type === 'string' &&
    typeof row.status === 'string'
  if (!hasRequired) return null
  const content =
    row.content === undefined || row.content === null ? '' : typeof row.content === 'string' ? row.content : null
  const error =
    row.error === undefined || row.error === null ? null : typeof row.error === 'string' ? row.error : undefined
  const toolCalls = readToolCalls(row.tool_calls)
  if (content === null || error === undefined || toolCalls === null) return null
  const createdAt = typeof row.created_at === 'string' ? Date.parse(row.created_at) : NaN

  return {
    index: row.step_index as number,
    source: row.source as string,
    type: row.type as string,
    status: row.status as string,
    content,
    createdAt: Number.isNaN(createdAt) ? null : createdAt,
    error,
    toolCalls,
  }
}

export function readTranscript(text: string): { steps: TranscriptStep[]; unreadable: number } {
  const lines = text.split(/\r?\n/)
  const steps: TranscriptStep[] = []
  let unreadable = 0
  for (const line of lines) {
    if (line.trim() === '') continue
    const step = parseStep(line)
    if (step === null) unreadable += 1
    else steps.push(step)
  }

  return { steps, unreadable }
}

/**
 * The step index of the compaction that replaced the steps that carried `text`, or null: agy writes each compaction as a
 * `CHECKPOINT` step that summarizes the steps before it, and no step after the last one holds `text`.
 */
export function compactionOf(steps: readonly TranscriptStep[], text: string): number | null {
  const checkpointAt = steps.findLastIndex(step => step.type === 'CHECKPOINT')
  const checkpoint = steps[checkpointAt]
  if (checkpoint === undefined) return null

  for (let i = checkpointAt + 1; i < steps.length; i++) {
    if (steps[i]?.content.includes(text)) return null
  }
  return checkpoint.index
}

/**
 * Whether agy started the turn at step `startStep` on its own, as it does when a background command or a subagent
 * finishes. Its first hook then repeats the last message, but the transcript holds no message since the turn before,
 * which started at `previousStartStep`. False when the transcript does not reach the turn yet.
 */
export function isTurnStartedByAgy(
  steps: readonly TranscriptStep[],
  startStep: number | null,
  previousStartStep: number | undefined,
): boolean {
  if (startStep === null || previousStartStep === undefined) return false
  const before = steps.findLast(step => step.index < startStep)
  if (before?.index !== startStep - 1) return false

  return !steps.some(step => step.type === 'USER_INPUT' && step.index >= previousStartStep && step.index < startStep)
}

/**
 * The last turn's reply: the PLANNER_RESPONSE contents after the last USER_INPUT, skipping ERROR and CANCELED steps,
 * joined. Empty after Esc. `turnStartStep` leaves out the earlier reply to the same message when agy started the turn.
 */
export function lastReply(steps: readonly TranscriptStep[], turnStartStep = 0): string {
  const lastUserAt = steps.findLastIndex(step => step.type === 'USER_INPUT')
  const texts: string[] = []
  for (let i = lastUserAt + 1; i < steps.length; i++) {
    const step = steps[i]
    if (!step || step.index < turnStartStep || step.type !== 'PLANNER_RESPONSE') continue
    if (step.status !== 'ERROR' && step.status !== 'CANCELED') texts.push(step.content)
  }

  return turnReply(texts)
}

const TASK_STARTED =
  /background task with task id: \S+\/(task-\d+)\nTask Description: ([\s\S]*?)(?:\nTask logs are available|$)/
const TASK_ENDED = /Task id "\S+\/(task-\d+)"/g
const TASKS_STOPPED = 'background tasks have been stopped'

/**
 * The command of each background task that still runs after `steps`, by the step that says it started and the message
 * that says it ended. Null stands for work they may hold and do not name: they miss a step, one started a subagent, one
 * runs with no command, or none says what runs.
 */
export function runningCommands(steps: readonly TranscriptStep[]): (string | null)[] {
  const running = new Map<string, string>()
  let hasUnnamedStep = false
  for (const { type, status, content } of steps) {
    const isRunning = type === 'GENERIC' && status === 'RUNNING'
    const started = isRunning ? TASK_STARTED.exec(content) : null
    if (started?.[1] !== undefined) running.set(started[1], started[2] ?? '')
    else if (isRunning) hasUnnamedStep = true
    if (type !== 'SYSTEM_MESSAGE') continue
    if (content.includes(TASKS_STOPPED)) running.clear()
    for (const [, task] of content.matchAll(TASK_ENDED)) if (task !== undefined) running.delete(task)
  }
  const isStepMissing = steps.some((step, i) => step.index !== i)
  const hadSubagent = steps.some(step => step.toolCalls.some(call => call.name === 'invoke_subagent'))
  const isUnnamed = isStepMissing || hadSubagent || hasUnnamedStep || running.size === 0

  return isUnnamed ? [null, ...running.values()] : [...running.values()]
}

/**
 * Whether the transcript shows that a running turn starting at `minStepIndex` has reached a terminal step whose Stop
 * hook did not arrive: either a `CANCELED` last step (tool or planner cancel in Antigravity.app) or a final tool-free
 * `PLANNER_RESPONSE DONE`. Returns false for any step where the turn may still continue (thinking, running a tool, a
 * permission-denied tool error where the model is told to proceed, or a planner error that may retry).
 */
export function isTranscriptTurnEnded(steps: readonly TranscriptStep[], minStepIndex: number): boolean {
  const lastUserAt = steps.findLastIndex(step => step.type === 'USER_INPUT')
  if (lastUserAt === steps.length - 1) return false
  const last = lastUserAt === -1 ? steps.findLast(step => step.index >= minStepIndex) : steps.at(-1)
  if (!last || last.index < minStepIndex) return false
  if (last.status === 'CANCELED') return true

  return last.type === 'PLANNER_RESPONSE' && last.status === 'DONE' && last.toolCalls.length === 0
}

/** The turn activity line for one of agy's tools, or null for inbox tools and tools the inbox does not report. */
export function agyToolActivity(name: string, args: Record<string, unknown>): string | null {
  switch (name) {
    case 'run_command':
      return `ran: ${sliceHead(textArg(args, 'CommandLine'), 140)}`
    case 'edit_file':
    case 'write_file':
      return `edited ${textArg(args, 'Path', 'path', 'file_path')}`
    case 'invoke_subagent':
      return `started agent: ${textArg(args, 'Role')}`
    case 'call_mcp_tool': {
      const server = textArg(args, 'ServerName')
      return server === INBOX_SERVER ? null : `called ${server}/${textArg(args, 'ToolName')}`
    }
  }
  if (name.startsWith(INBOX_TOOL_PREFIX)) return null
  if (name.startsWith('mcp_')) return `called ${name.slice(4)}`

  return null
}

/** Parses agy's `A1: <answer>` / `A1: User Skipped` ask_question result into a shared `DialogOutcome`. */
export function agyDialogOutcome(
  questions: readonly DialogQuestion[],
  result: string,
  error: string | null,
): DialogOutcome {
  if (error !== null && error.trim() !== '') return { kind: 'dismissed' }
  const body = result.replace(STEP_HEADER, '').trim()
  if (body === '') return { kind: 'dismissed' }
  const headers = [...body.matchAll(ANSWER_LINE)]
  if (headers.length === 0)
    return /user skipped/i.test(body) ? { kind: 'dismissed' } : { kind: 'answered', answer: body }

  const answers: Record<string, string> = {}
  const values: string[] = []
  for (let i = 0; i < headers.length; i += 1) {
    const header = headers[i]
    if (!header || header.index === undefined) continue
    const nextStart = headers[i + 1]?.index ?? body.length
    const value = body.slice(header.index + header[0].length, nextStart).trim()
    const isSkipped = value === '' || /^user skipped$/i.test(value)
    if (isSkipped) continue
    values.push(value)
    const question = questions[Number(header[1]) - 1]
    if (question) answers[question.question] = value
  }
  if (values.length === 0) return { kind: 'dismissed' }
  const answer = values.join('; ')

  return Object.keys(answers).length > 0 ? { kind: 'answered', answer, answers } : { kind: 'answered', answer }
}

export function unwrapUserInput(content: string): string {
  const match = USER_REQUEST.exec(content)
  if (match?.[1] !== undefined) return match[1].trim()

  return content.replace(METADATA_BLOCKS, '').trim()
}

function unwrapSystemMessage(content: string): string {
  const match = SYSTEM_MESSAGE_BODY.exec(content)
  if (match?.[1] !== undefined) return match[1].trim()

  return content.trim()
}

function isPermissionDenial(step: TranscriptStep): boolean {
  if (step.status !== 'ERROR') return false

  return PERMISSION_DENIED.test(step.error ?? step.content)
}

function permissionDeniedLine(step: TranscriptStep): string {
  const firstLine = (step.error ?? step.content.replace(STEP_HEADER, '')).split('\n')[0]?.trim() ?? ''

  return `was denied permission: ${clip(firstLine || 'tool call denied', 140)}`
}

/** The turns `flattenConversation` in `core/domain/conversation.ts` reads for a catch-up. */
export function conversationTurns(steps: readonly TranscriptStep[]): Turn[] {
  const turns: Turn[] = []
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i]
    if (!step || step.source === 'SYSTEM_SDK') continue
    if (step.type === 'SYSTEM_MESSAGE') {
      const body = unwrapSystemMessage(step.content)
      if (body !== '') turns.push({ role: 'agent', text: '', activity: [`agy: ${body}`] })
      continue
    }
    if (step.type === 'USER_INPUT') {
      const prompt = unwrapUserInput(step.content)
      if (prompt !== '') turns.push({ role: 'person', text: prompt, activity: [] })
      continue
    }
    if (step.type === 'PLANNER_RESPONSE') {
      const text = step.status === 'ERROR' || step.status === 'CANCELED' ? '' : step.content.trim()
      const activity: string[] = []
      let consumed = 0
      for (const call of step.toolCalls) {
        const next = steps[i + 1 + consumed]
        const outcomeStep = next?.type === 'GENERIC' ? next : undefined
        if (outcomeStep) consumed += 1
        if (call.name === 'ask_question') {
          const questions = dialogQuestions(call.args.questions)
          const outcome = outcomeStep
            ? agyDialogOutcome(questions, outcomeStep.content, outcomeStep.error)
            : ({ kind: 'open' } as const)
          activity.push(dialogActivity(questions, outcome))
          continue
        }
        if (outcomeStep && isPermissionDenial(outcomeStep)) {
          activity.push(permissionDeniedLine(outcomeStep))
          continue
        }
        const line = agyToolActivity(call.name, call.args)
        if (line !== null) activity.push(line)
        const isRanCommand =
          call.name === 'run_command' &&
          outcomeStep !== undefined &&
          outcomeStep.status !== 'ERROR' &&
          outcomeStep.status !== 'CANCELED'
        if (isRanCommand) {
          const output = outcomeStep.content.replace(STEP_HEADER, '')
          activity.push(...commandFindings(textArg(call.args, 'CommandLine'), output).lines)
        }
      }
      i += consumed
      if (text !== '' || activity.length > 0) turns.push({ role: 'agent', text, activity })
      continue
    }
    if (step.type === 'GENERIC' && isPermissionDenial(step)) {
      turns.push({ role: 'agent', text: '', activity: [permissionDeniedLine(step)] })
    }
  }

  return turns
}
