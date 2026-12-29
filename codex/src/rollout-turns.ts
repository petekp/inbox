import { fileURLToPath } from 'node:url'

import { flattenConversation } from '../../core/domain/conversation'
import { codexPlanOf } from '../../core/domain/host-tasks'
import type { Turn } from '../../core/domain/conversation'
import { addActivity, dialogQuestions } from '../../core/domain/catch-up-text'
import type { DialogQuestion, HostTask } from '../../types'
import { callCommand, callLines, commandText, outputText, shellLines } from './rollout-commands'
import { contentText, isText, jsonRecord, record, textOf } from './rollout-rows'
import type { RolloutRow, TranscriptLine } from './rollout-rows'
import { isUnranOutput, UNRAN_MARKERS, unranCalls } from './rollout-unran'
import { dialogLines } from './dialogs'
import { DIALOG_TOOL, dialogAnswersOf } from './dialog-reply'

/** A shell command that finished, with the text it printed and the folder it ran in, when its row names one. */
type FinishedCommand = { command: string; output: string; folder?: string }
/** The Codex tool that writes the agent's plan: the rows of the plan, each with a step and a status. */
const PLAN_TOOL = 'update_plan'

/** The start of the user message Codex saves for what a Stop hook gives the agent. */
export const HOOK_TEXT = '<hook_prompt'

const MARKERS = ['"task_started"', DIALOG_TOOL, '"user"', '"AgentMessage"', '"assistant"', ...UNRAN_MARKERS]

/**
 * A row of the rollout that starts a turn (`task_started`), or ends it by completing (`task_complete`) or by an
 * interrupt (`turn_aborted`).
 */
export type TurnEvent = { id: string; kind: 'started' | 'completed' | 'aborted' }

const TURN_EVENT_KINDS = new Map<string, TurnEvent['kind']>([
  ['task_started', 'started'],
  ['task_complete', 'completed'],
  ['turn_aborted', 'aborted'],
])

/** The turn event a parsed rollout row is, or null. Codex writes the turn id in `turn_id` or in `turn_attribution`. */
function turnEventOfRow(row: RolloutRow): TurnEvent | null {
  const p = record(row.payload)
  const kind = row.type === 'event_msg' ? TURN_EVENT_KINDS.get(textOf(p.type)) : undefined

  return kind === undefined ? null : { id: textOf(p.turn_id) || textOf(record(p.turn_attribution).turn_id), kind }
}

/** The turn event a rollout line holds, or null. Only a line that names one is parsed. */
export function turnEventOf(line: string): TurnEvent | null {
  if (!line.includes('"task_') && !line.includes('"turn_aborted"')) return null
  try {
    return turnEventOfRow(record(JSON.parse(line)) as RolloutRow)
  } catch {
    return null
  }
}

/**
 * A dialog the agent opened: its call's `call_id`, null when the row has none, its questions in the call's order, and
 * whether a user message came after it in its turn, as one steered into the running turn does. `answers` holds what
 * the dialog replies among those messages answered, by question index. Codex refuses a call with an empty question
 * title, so a question's place here is its index in the call.
 */
export type Dialog = {
  callId: string | null
  questions: DialogQuestion[]
  /** Whether Codex has answered the call, which a hook can still refuse until then. */
  isOpened: boolean
  isFollowedByMessage: boolean
  answers: Record<number, string>
}

/**
 * `texts`: the agent's messages to the person, in order, from its notes while it works to its final answer.
 * `unran` and `unranDelegates`: the activity lines and delegate refs of the calls that did not run, as `unranCalls`
 * gives them.
 */
export type TurnRows = {
  dialogs: Dialog[]
  commands: FinishedCommand[]
  plan: HostTask[] | null
  texts: string[]
  unran: string[]
  unranDelegates: string[]
}

/** What `turnTriggers` gives for a turn that another agent's turn started, whatever trigger its row names. */
const ANOTHER_AGENT = 'another_agent'

/** The `turn_trigger` of a `task_started` row, or null when it has none. */
function triggerOf(row: RolloutRow): string | null {
  const attribution = record(record(row.payload).turn_attribution)

  return textOf(attribution.parent_turn_id) === '' ? textOf(attribution.turn_trigger) || null : ANOTHER_AGENT
}

/**
 * What started each turn whose start `lines` hold, by turn id, as Codex names it, or `ANOTHER_AGENT`. Null when the row
 * does not say.
 */
export function turnTriggers(lines: string[]): Map<string, string | null> {
  const triggers = new Map<string, string | null>()
  for (const line of lines) {
    if (!line.includes('"task_started"')) continue
    const row = jsonRecord(line) as RolloutRow
    const event = turnEventOfRow(row)
    if (event?.kind === 'started' && !triggers.has(event.id)) triggers.set(event.id, triggerOf(row))
  }

  return triggers
}

/** Whether a row is a message to the agent, as the prompt of its turn is. */
const isUserMessage = (row: RolloutRow) =>
  row.type === 'response_item' && record(row.payload).type === 'message' && record(row.payload).role === 'user'

/**
 * The turn events of `lines`, oldest first, without the turns no prompt started. Codex logs a turn for `/compact` and
 * for a prompt a hook blocked, as Inbox blocks `$inbox`. Such a turn completes with no reply and holds no user message.
 * `isCut` says that no event is left before such a turn, so an earlier part of the log can hold what came before it.
 */
export function promptedTurnEvents(lines: string[]): { events: (TurnEvent & { at: number })[]; isCut: boolean } {
  let events: (TurnEvent & { at: number })[] = []
  let isCut = false
  let hasPrompt = false
  for (const line of lines) {
    const event = turnEventOf(line)
    if (event === null) {
      hasPrompt ||= line.includes('"user"') && isUserMessage(jsonRecord(line) as RolloutRow)
      continue
    }
    const row = jsonRecord(line)
    const isStartHeld = events.some(e => e.kind === 'started' && e.id === event.id)
    const hasNoReply = event.kind === 'completed' && record(row.payload).last_agent_message === null
    if (event.kind === 'started') hasPrompt = false
    if (hasNoReply && isStartHeld && !hasPrompt) events = events.filter(e => e.id !== event.id)
    else events.push({ ...event, at: Date.parse(textOf(row.timestamp)) })
    if (hasNoReply && (!isStartHeld || events.length === 0)) isCut = true
  }

  return { events, isCut }
}

/** The lines of turn `turnId`, or of the newest one. When `lines` hold no turn's start, all of them count. */
export function* linesOfTurn(lines: string[], turnId: string | undefined) {
  const spans: { start: number; end: number }[] = []
  let wanted = turnId
  let end = lines.length
  for (let at = end - 1; at >= 0; at--) {
    const line = lines[at]
    if (!line?.includes('"task_started"')) continue
    const event = turnEventOfRow(jsonRecord(line) as RolloutRow)
    if (event?.kind !== 'started' || !event.id) continue
    const id = event.id
    wanted ??= id
    if (id === wanted) spans.push({ start: at + 1, end })
    end = at
  }
  if (end === lines.length || wanted === '') spans.push({ start: 0, end })
  for (const span of spans.reverse()) {
    for (let i = span.start; i < span.end; i++) {
      const line = lines[i]
      if (line) yield line
    }
  }
}

/** The path of the folder a row names by its path or as a `file:` address, or null. */
function folderOf(cwd: unknown): string | null {
  try {
    const named = textOf(cwd)
    return (named.startsWith('file:') ? fileURLToPath(named) : named) || null
  } catch {
    return null
  }
}

/** What the agent did in a turn, as `turnIn` says, read from the lines `rolloutTail` gives. */
export function turnOf(lines: string[], turnId: string | undefined): TurnRows {
  const none: TurnRows = {
    dialogs: [],
    commands: [],
    plan: null,
    texts: [],
    unran: [],
    unranDelegates: [],
  }
  try {
    type Turn = {
      dialogs: Dialog[]
      executions: FinishedCommand[]
      calls: Map<string, FinishedCommand>
      called: FinishedCommand[]
      plan: HostTask[] | null
      itemTexts: string[]
      messageTexts: string[]
      rows: RolloutRow[]
    }
    const turn: Turn = {
      dialogs: [],
      executions: [],
      calls: new Map(),
      called: [],
      plan: null,
      itemTexts: [],
      messageTexts: [],
      rows: [],
    }
    for (const line of linesOfTurn(lines, turnId)) {
      if (!MARKERS.some(m => line.includes(m))) continue
      let row: TranscriptLine
      try {
        row = JSON.parse(line) as TranscriptLine
      } catch {
        continue
      }
      const p = row.payload
      if (!p) continue
      turn.rows.push(row as RolloutRow)
      if (row.type === 'event_msg' && p.type === 'item_completed' && p.item?.type === 'CommandExecution') {
        if (p.item.status === 'declined') continue
        const output = p.item.aggregated_output
        const folder = folderOf(p.item.cwd)
        turn.executions.push({
          command: commandText(p.item.command),
          output: isText(output) ? output : '',
          ...(folder === null ? {} : { folder }),
        })
      } else if (row.type === 'event_msg' && p.type === 'item_completed' && p.item?.type === 'AgentMessage') {
        turn.itemTexts.push(contentText(p.item.content))
      } else if (row.type === 'response_item' && p.type === 'message' && p.role === 'assistant') {
        turn.messageTexts.push(contentText(p.content))
      } else if (row.type === 'response_item' && p.type === 'function_call' && p.name === PLAN_TOOL) {
        turn.plan = codexPlanOf(p.arguments) ?? turn.plan
      } else if (row.type === 'response_item' && p.type === 'function_call' && p.name === DIALOG_TOOL) {
        let args: { questions?: unknown }
        try {
          args = JSON.parse(isText(p.arguments) ? p.arguments : '') as { questions?: unknown }
        } catch {
          continue
        }
        turn.dialogs.push({
          callId: p.call_id ?? null,
          questions: dialogQuestions(args.questions),
          isOpened: false,
          isFollowedByMessage: false,
          answers: {},
        })
      } else if (row.type === 'response_item' && p.type === 'message' && p.role === 'user') {
        const text = contentText(p.content)
        if (text.startsWith(HOOK_TEXT)) continue
        const replies = dialogAnswersOf(text)
        turn.dialogs = turn.dialogs.map(d => {
          const given = replies.filter(r => r.callId === d.callId).map(r => [r.index, r.answer] as const)

          return { ...d, isFollowedByMessage: true, answers: { ...d.answers, ...Object.fromEntries(given) } }
        })
      } else if (row.type === 'response_item' && (p.type === 'function_call' || p.type === 'local_shell_call')) {
        const command = callCommand(p)
        if (command !== '' && p.call_id) turn.calls.set(p.call_id, { command, output: '' })
      } else if (row.type === 'response_item' && p.type === 'function_call_output' && p.call_id) {
        const call = turn.calls.get(p.call_id)
        const output = outputText(p.output)
        const dialog = turn.dialogs.find(d => d.callId === p.call_id)
        if (isUnranOutput(output)) turn.dialogs = turn.dialogs.filter(d => d !== dialog)
        else if (dialog) dialog.isOpened = true
        else if (call) turn.called.push({ command: call.command, output })
      }
    }
    const unran = unranCalls(turn.rows)

    return {
      dialogs: turn.dialogs.filter(d => d.questions.length > 0),
      commands: turn.executions.length > 0 ? turn.executions : turn.called,
      plan: turn.plan,
      texts: turn.itemTexts.length > 0 ? turn.itemTexts : turn.messageTexts,
      unran: unran.lines,
      unranDelegates: unran.delegates,
    }
  } catch {
    return none
  }
}

const isItem = (row: RolloutRow, ...kinds: string[]): boolean =>
  row.type === 'event_msg' &&
  record(row.payload).type === 'item_completed' &&
  kinds.includes(textOf(record(record(row.payload).item).type))

/** Answers by call id, then by question index. */
type DialogAnswers = Map<string, Record<number, string>>

function recordDialogAnswers(answers: DialogAnswers, row: RolloutRow): void {
  const p = record(row.payload)
  let text: string
  if (isItem(row, 'UserMessage')) text = contentText(record(p.item).content)
  else if (row.type === 'response_item' && p.type === 'message' && p.role === 'user') text = contentText(p.content)
  else return

  for (const reply of dialogAnswersOf(text))
    answers.set(reply.callId, { ...answers.get(reply.callId), [reply.index]: reply.answer })
}

/** The ids of the calls Codex refused to run. */
function refusedCalls(rows: RolloutRow[]): ReadonlySet<string> {
  const outputs = rows.map(row => record(row.payload)).filter(p => p.type === 'function_call_output')

  return new Set(outputs.filter(p => isUnranOutput(outputText(p.output))).map(p => textOf(p.call_id)))
}

/**
 * The conversation of one turn's rows. Codex 0.163 writes each message twice, as an item and as a `response_item`,
 * so the `response_item` copy is read only when the turn has no item rows.
 */
function turnsOf(rows: RolloutRow[], cwd: string, answers: DialogAnswers, isInterrupted: boolean): Turn[] {
  const hasMessageRows = rows.some(row => isItem(row, 'UserMessage', 'AgentMessage'))
  const hasCommandRows = rows.some(row => isItem(row, 'CommandExecution'))
  const unran = new Set(unranCalls(rows).lines)
  const refused = refusedCalls(rows)
  const turns: Turn[] = []
  const agentTurn = (): Turn => {
    const last = turns.at(-1)
    if (last?.role === 'agent') return last
    const turn: Turn = { role: 'agent', text: '', activity: [] }
    turns.push(turn)

    return turn
  }
  const person = (text: string) => {
    if (text && !text.startsWith('<')) turns.push({ role: 'person', text, activity: [] })
  }
  const act = (all: string[]) => {
    const lines = all.filter(line => !unran.has(line))
    if (lines.length === 0) return
    const turn = agentTurn()
    turn.activity = lines.reduce((all, line) => addActivity(all, line), turn.activity)
  }
  for (const row of rows) {
    const p = record(row.payload)
    const item = record(p.item)
    if (isItem(row, 'UserMessage')) person(contentText(item.content))
    else if (isItem(row, 'AgentMessage')) turns.push({ role: 'agent', text: contentText(item.content), activity: [] })
    else if (isItem(row, 'CommandExecution')) act(shellLines(commandText(item.command)))
    else if (row.type === 'response_item') {
      if (p.type === 'message' && !hasMessageRows && p.role === 'user') person(contentText(p.content))
      else if (p.type === 'message' && !hasMessageRows && p.role === 'assistant')
        turns.push({ role: 'agent', text: contentText(p.content), activity: [] })
      else if (p.type === 'function_call' && p.name === DIALOG_TOOL) {
        if (refused.has(textOf(p.call_id))) continue
        const questions = dialogQuestions(jsonRecord(p.arguments).questions)
        const callId = textOf(p.call_id)
        act(dialogLines({ questions, answers: (callId === '' ? undefined : answers.get(callId)) ?? {} }, isInterrupted))
      } else act(callLines(p, hasCommandRows, cwd))
    }
  }

  return turns
}

type RolloutTurn = { id: string; isComplete: boolean; turns: Turn[] }

/** Splits the rollout into its turns, each from a `task_started` row to the next. Rows that are not JSON are skipped. */
function rolloutTurns(lines: string[], cwd: string): RolloutTurn[] {
  const answers: DialogAnswers = new Map()
  const groups: { id: string; isComplete: boolean; isInterrupted: boolean; rows: RolloutRow[] }[] = []
  for (const line of lines) {
    let row: RolloutRow
    try {
      row = record(JSON.parse(line)) as RolloutRow
    } catch {
      continue
    }
    const event = turnEventOfRow(row)
    if (event?.kind === 'started') {
      groups.push({ id: event.id, isComplete: false, isInterrupted: false, rows: [] })
      continue
    }
    if (groups.length === 0) groups.push({ id: '', isComplete: false, isInterrupted: false, rows: [] })
    const group = groups.at(-1)!
    if (event?.kind === 'completed') group.isComplete = true
    else if (event?.kind === 'aborted') group.isInterrupted = true
    else {
      recordDialogAnswers(answers, row)
      group.rows.push(row)
    }
  }

  return groups.map(g => ({
    id: g.id,
    isComplete: g.isComplete,
    turns: turnsOf(g.rows, cwd, answers, g.isInterrupted),
  }))
}

/** A turn of the rollout, by its start, and whether it ended, by completing or by an interrupt. */
export type TurnRow = { id: string; hasEnded: boolean }

/**
 * The turns of `lines`, oldest first. An end whose start is not in `lines` is a turn of its own, except in a window
 * cut from the end of a rollout: there the ends before the first start belong to turns that started before the window,
 * and are skipped.
 */
export function turnRowsOf(lines: string[], isWindow: boolean): TurnRow[] {
  const rows: TurnRow[] = []
  for (const line of lines) {
    const event = turnEventOf(line)
    if (event === null || (isWindow && rows.length === 0 && event.kind !== 'started')) continue
    if (event.kind === 'started') {
      rows.push({ id: event.id, hasEnded: false })
      continue
    }
    const started = rows.findLast(t => t.id === event.id) ?? (event.id === '' ? rows.at(-1) : undefined)
    if (started) started.hasEnded = true
    else rows.push({ id: event.id, hasEnded: true })
  }

  return rows
}

export type Rollout = {
  /** The whole conversation, oldest first, as the inbox model reads it. */
  conversation: string
  /** How many turns other than the current one finished or hold a person's message. */
  earlierTurns: number
}

export function rolloutOfLines(lines: string[], cwd: string, currentTurnId: string | undefined): Rollout {
  const turns = rolloutTurns(lines, cwd)
  const earlier = turns.filter(t => t.id !== currentTurnId && (t.isComplete || t.turns.some(x => x.role === 'person')))

  return { conversation: flattenConversation(turns.flatMap(t => t.turns)), earlierTurns: earlier.length }
}
