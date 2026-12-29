import type { Item, PressKind, Finding, LastAction, Tab } from '../../types'
import { actionId, ISSUE_LABEL, SHOW_EXPLANATION_LABEL } from '../domain/press-labels'
import { stepIconKind } from '../domain/help-steps'
import { canOpenPreviews, previewsLabel } from '../domain/option-previews'
import type { HelpStep } from '../domain/help-steps'
import type { OtherMachine } from '../domain/other-machine'
import type { RowPress } from '../domain/presses'
import type { PrPress } from './pr-press'
import type { DrawnPr } from './pr-views'
import { FINDING_GROUPS } from './help'
import { connectorOf, type Connector } from './row-parts'
import {
  ROW_COPY,
  OPTIONS_FOLD_AT,
  isRetryRefused,
  isWaitingRow,
  optionNote,
  optionReasonLine,
  sessionKeyOf,
  type OutsideSession,
} from './rows'
import type { ActionIcon, AnswerDescription, RowState, ActionView, RowView, SettledState, SessionKey } from './rows'
import { pressOutAction, outAction, isAgain, fixLabel, stoppedWarningOf } from './feedback'
import type { Feedback } from './feedback'
import type { InboxView } from './view'

// The digits switch tabs, and the letters left out are the
// keys of an Asks row's other actions and of moving the selection.
export const CHOICE_KEYS = [...'abcfghilm']

function showsCompare(item: Pick<Item, 'kind' | 'options' | 'isDesignChoice'>): boolean {
  return item.kind === 'question' && item.isDesignChoice === true && item.options.length >= 2
}

function stepKind(step: HelpStep): PressKind {
  return step.step.some(h => h.kind === 'run') ? 'handoff' : 'local'
}

const FOLLOW_UPS: ReadonlySet<RowPress['action']> = new Set([
  'type',
  'show-explanation',
  'explain',
  'compare',
  'discuss',
  'dismiss',
  'discard',
])
export const ACTION_KEYS: Partial<Record<RowPress['action'], string>> = {
  done: 'd',
  address: 'a',
  issue: 'i',
  type: 't',
  'show-explanation': 's',
  explain: 'e',
  compare: 'p',
  previews: 'o',
  discuss: 'd',
  dismiss: 'x',
  discard: 'x',
}

export type ShownUndo = { press: RowPress | PrPress; at: number }

/** The Undo the undo key presses: the one of the shown tab's Undos whose row closed last. */
export function latestUndo<U extends { at: number }>(undos: readonly U[]): U | null {
  return undos.reduce<U | null>((latest, u) => (latest === null || u.at >= latest.at ? u : latest), null)
}

/** The Undos a row tab draws: one on each settled row or PR that still offers it. */
export function tabUndos(tab: Tab, lists: DrawnLists<unknown>, prs: readonly DrawnPr[]): ShownUndo[] {
  return tab === 'prs'
    ? prUndos(prs)
    : listUndos(tab === 'needsYou' ? [...lists.questions, ...lists.tasks] : lists.findings)
}

function listUndos(entries: readonly DrawnEntry<unknown>[]): ShownUndo[] {
  return entries.flatMap(x => {
    const undo = 'settled' in x ? x.settled.actions.find(a => a.press.action === 'undo') : undefined
    return undo && 'settled' in x ? [{ press: undo.press, at: x.state.at }] : []
  })
}

function prUndos(prs: readonly DrawnPr[]): ShownUndo[] {
  return prs.flatMap(d =>
    d.state.is === 'settled' && d.state.canUndo
      ? [{ press: { action: 'pr-undo', ref: d.pr.ref }, at: d.state.at }]
      : [],
  )
}

/** What a press on `option` answers: the question that asks for the go on that step, or else `item` itself. */
function answerOf(item: Item, option: string): { id: string; option: string } {
  const ask = item.stepAsks?.find(a => a.step === option)

  return ask ? { id: ask.id, option: ask.option } : { id: item.id, option }
}

export function actionsOf(
  row: { id: string; item: Item | null; finding: Finding | null; steps: HelpStep[]; otherMachine: OtherMachine | null },
  last: LastAction | undefined,
  state: RowState,
  feedback: Feedback | null,
  isUndoOut = false,
  canScrollConversation = false,
): ActionView[] {
  const { id, item, steps } = row
  const pressing = pressOutAction(last, feedback)
  const out = outAction(last, feedback)
  const isFirstExplanationOut = last?.explanation?.isFirstReply === true && pressing === 'explain'
  const isExplanationShown = canScrollConversation && last?.explanation?.replyId !== undefined && !isFirstExplanationOut
  const iconOf = (press: RowPress): ActionIcon | undefined => {
    if (press.action === 'done') return 'done'
    if (press.action === 'previews') return canOpenPreviews(row.otherMachine) ? 'open' : 'copy'

    return press.action === 'step' ? stepIconKind(steps[press.step]) : undefined
  }
  const action = (
    press: RowPress,
    label: string,
    kind: PressKind,
    flags: Partial<Pick<ActionView, 'isPrimary' | 'isFolded'>> = {},
  ): ActionView => {
    const pressAction = actionId(press)
    const icon = iconOf(press)

    return {
      press,
      label: press.action !== 'type' && isAgain(last, pressAction, pressing === pressAction) ? `${label} again` : label,
      kind,
      emphasis:
        flags.isPrimary || press.action === 'address'
          ? 'primary'
          : press.action === 'type' ||
              press.action === 'discuss' ||
              press.action === 'explain' ||
              press.action === 'show-explanation' ||
              press.action === 'compare' ||
              press.action === 'dismiss' ||
              press.action === 'discard'
            ? 'quiet'
            : 'normal',
      ...(icon ? { icon } : {}),
      isPrimary: flags.isPrimary ?? false,
      isFolded: flags.isFolded ?? false,
      isFollowUp: FOLLOW_UPS.has(press.action),
      ...(ACTION_KEYS[press.action] ? { hotkey: ACTION_KEYS[press.action] } : {}),
      isOut: out === pressAction || (press.action === 'undo' && isUndoOut),
    }
  }
  if (state.is === 'settled')
    return state.canUndo || (state.offersUndo && isUndoOut)
      ? [action({ action: 'undo', id }, state.undoLabel, 'view')]
      : []
  if (state.is === 'held')
    return [
      action({ action: 'type', id, text: '' }, 'Reply', 'handoff'),
      action({ action: 'discard', id }, ROW_COPY.discard, 'view'),
    ]
  const stepActions = steps.map((s, n) =>
    action({ action: 'step', id, step: n, label: s.hostLabel ?? s.label }, s.label, stepKind(s)),
  )
  const explainActions = [
    ...(isExplanationShown ? [action({ action: 'show-explanation', id }, SHOW_EXPLANATION_LABEL, 'local')] : []),
    action({ action: 'explain', id }, 'Explain', 'talk'),
  ]
  if (!item)
    return [
      action({ action: 'address', id }, row.finding ? fixLabel(row.finding) : 'Fix', 'handoff'),
      action({ action: 'issue', id }, ISSUE_LABEL, 'handoff'),
      action({ action: 'type', id, text: '' }, 'Reply', 'handoff'),
      ...explainActions,
      action({ action: 'discuss', id }, 'Discuss', 'talk'),
      action({ action: 'dismiss', id }, 'Dismiss', 'mark'),
    ]
  if (item.kind === 'task')
    return [
      ...stepActions,
      ...(item.options.length > 0
        ? item.options.map((option, n) =>
            action({ action: 'answer', id, option }, option, 'mark', {
              isFolded: isOptionFolded(n, item.options.length),
            }),
          )
        : [action({ action: 'done', id }, 'Done', 'mark')]),
      action({ action: 'type', id, text: '' }, 'Reply', 'handoff'),
      ...explainActions,
      action({ action: 'dismiss', id }, 'Dismiss', 'mark'),
    ]
  const options =
    item.rec && item.options.includes(item.rec) ? [item.rec, ...item.options.filter(o => o !== item.rec)] : item.options

  return [
    ...options.map((option, n) =>
      action({ action: 'answer', ...answerOf(item, option) }, option, 'mark', {
        isPrimary: option === item.rec,
        isFolded: isOptionFolded(n, item.options.length),
      }),
    ),
    ...(item.previewPage ? [action({ action: 'previews', id }, previewsLabel(row.otherMachine), 'local')] : []),
    ...stepActions,
    action({ action: 'type', id, text: '' }, 'Reply', 'mark'),
    ...explainActions,
    ...(showsCompare(item) ? [action({ action: 'compare', id }, 'Compare', 'talk')] : []),
    action({ action: 'dismiss', id }, 'Dismiss', 'mark'),
  ]
}

export type DrawnEntry<R> = { row: R } | { settled: RowView; state: SettledState }

export type DrawnLists<R> = {
  questions: DrawnEntry<R>[]
  tasks: DrawnEntry<R>[]
  findings: DrawnEntry<R>[]
  findingGroups: { kind: Finding['kind']; title: string; entries: DrawnEntry<R>[] }[]
  byTab: { needsYou: R[]; findings: R[] }
}

export function drawnLists<R>(
  v: InboxView,
  isSettledDrawn: (id: string) => boolean,
  toRow: (r: RowView) => R | null,
): DrawnLists<R> {
  const entries = (rows: RowView[]) =>
    rows.flatMap((r): DrawnEntry<R>[] => {
      if (r.state.is === 'settled') return isSettledDrawn(r.id) ? [{ settled: r, state: r.state }] : []
      const row = toRow(r)
      return row === null ? [] : [{ row }]
    })
  const questions = entries(v.needsYou.questions)
  const tasks = entries(v.needsYou.tasks)
  const findingGroups = (Object.keys(FINDING_GROUPS) as Finding['kind'][]).map(kind => ({
    kind,
    title: FINDING_GROUPS[kind].title,
    entries: entries(v.findings.rows.filter(r => r.finding?.kind === kind)),
  }))
  const findings = findingGroups.flatMap(g => g.entries)

  return {
    questions,
    tasks,
    findings,
    findingGroups,
    byTab: { needsYou: [...rowsIn(questions), ...rowsIn(tasks)], findings: rowsIn(findings) },
  }
}

export function entryId(x: DrawnEntry<{ id: string }>): string {
  return 'row' in x ? x.row.id : x.settled.id
}

/** A listed row, whether it waits on the person, and whether they collapsed it, so no rule opens it for them. */
export type RowWait = { id: string; isWaiting: boolean; isCollapsed?: boolean; isHeld?: boolean }

const opensFor = (r: RowWait) => r.isWaiting && !r.isCollapsed

export function listWaits(v: InboxView): { needsYou: RowWait[]; findings: RowWait[] } {
  const lists = drawnLists(
    v,
    () => true,
    r => r,
  )
  const collapsed = new Set(v.collapsed)
  const waits = (entries: DrawnEntry<RowView>[]) =>
    entries.map(x =>
      'row' in x
        ? {
            id: x.row.id,
            isWaiting: isWaitingRow(x.row),
            isCollapsed: collapsed.has(x.row.id),
            isHeld: x.row.state.is === 'held',
          }
        : { id: x.settled.id, isWaiting: false },
    )

  return { needsYou: waits([...lists.questions, ...lists.tasks]), findings: waits(lists.findings) }
}

export function firstWaiting(rows: RowWait[], among?: ReadonlySet<string>): string | null {
  return rows.find(row => opensFor(row) && (!among || among.has(row.id)))?.id ?? null
}

/**
 * The row to hold open once `added` arrive, or null to leave the cursor as it is. With no row picked, `picked` null,
 * it is the row open before they came (`keptOpen`). With the picked row collapsed, or held for a reply the agent closed
 * under it, it is the first new row that waits: a new ask goes before a draft on a closed row.
 */
export function openOnArrival(rows: RowWait[], picked: string | null, added: readonly string[]): string | null {
  if (added.length === 0) return null
  if (picked === null) return keptOpen(rows, added)

  const current = rows.find(row => row.id === picked)
  if (!current?.isCollapsed && !current?.isHeld) return null

  return firstWaiting(rows, new Set(added))
}

/**
 * The index `step` places from `at` in a list of `count`, wrapping past either end. With nothing selected, as `at` -1,
 * a step forward selects the first and a step back the last. -1 for an empty list.
 */
export function steppedIndex(at: number, step: number, count: number): number {
  if (count === 0) return -1
  const from = at < 0 ? (step > 0 ? -1 : 0) : at

  return (((from + step) % count) + count) % count
}

export function keptOpen(rows: RowWait[], added: readonly string[]): string | null {
  const arrivals = new Set(added)
  return rows.find(row => opensFor(row) && !arrivals.has(row.id))?.id ?? null
}

export function rowAfterClose(rows: RowWait[], closedId: string): string | null {
  const at = rows.findIndex(r => r.id === closedId)
  if (at < 0) return null

  for (let i = at + 1; i < rows.length; i++) {
    const row = rows[i]
    if (row && opensFor(row)) return row.id
  }
  for (let i = at - 1; i >= 0; i--) {
    const row = rows[i]
    if (row && opensFor(row)) return row.id
  }
  return null
}

export function rowsIn<R>(entries: DrawnEntry<R>[]): R[] {
  return entries.flatMap(x => ('row' in x ? [x.row] : []))
}

/** Whether option `n` of `count` waits behind "All N options". */
export const isOptionFolded = (n: number, count: number): boolean => count > OPTIONS_FOLD_AT && n >= OPTIONS_FOLD_AT - 1

type ActionKey = { slot: 'action'; action: ActionView; hotkey: string }

export type PlannedKey =
  | { slot: 'retry'; press: RowPress; kind: PressKind; label: string; emphasis: 'normal'; icon: 'retry' }
  /** A step, or a task's result, which takes the place of Done. */
  | {
      slot: 'choice'
      action: ActionView & { press: Extract<RowPress, { action: 'step' | 'answer' }> }
      hotkey?: string
    }
  | { slot: 'allOptions'; count: number; label: string; emphasis: 'quiet' }
  | ActionKey

/** An answer option: its button, drawn where the option sits in a question's tree, and the note drawn under it. */
export type PlannedOption = {
  action: ActionView & { press: Extract<RowPress, { action: 'answer' }> }
  note: string | null
  hotkey?: string
}

export type RowKeyPlan = {
  options: PlannedOption[]
  /** A task's steps and results, side by side on its connector, which wrap with a branch to each line. */
  results: PlannedKey[]
  keys: PlannedKey[]
  more: ActionKey[]
  answerRow: AnswerRow | null
  sessionKey: SessionKey | null
  connector: Connector
}

/**
 * A row's options or results, then its keys, then its follow-ups. A look draws each option as its button on the
 * question's connector with its note under it, in this order, or a task's results. Then it draws the keys, and the
 * follow-ups in one group after them, on the connector's last branch when the row has one. A look `outside` the session, as the Herdr
 * look is, draws `sessionKey` first among the keys on a row whose message did not send because the person stopped the
 * session, and gets no Try again there while Claude Code still holds its messages. A held row offers no answers and keeps
 * the connector it had, so the reply field stays where it was when the agent closes the row under it.
 */
export function rowKeyPlan(r: RowView, isAllShown: boolean, outside: OutsideSession | null = null): RowKeyPlan {
  const actions = r.actions
  const shown = isAllShown ? actions : actions.filter(a => !a.isFolded)
  const hasFolded = shown.length < actions.length
  const lastOption = hasFolded ? shown.findLastIndex(a => a.press.action === 'answer') : -1
  const options: PlannedOption[] = []
  const described: (AnswerDescription | undefined)[] = []
  const connector = connectorOf(
    r.type,
    r.state.is === 'held' ? (r.item?.options.length ?? 0) : shown.filter(a => a.press.action === 'answer').length,
  )
  const results: PlannedKey[] = []
  const keys: PlannedKey[] = []
  const choices = connector === 'results' ? results : keys
  const more: ActionKey[] = []
  const unsent = r.feedback?.is === 'notSent' || r.feedback?.is === 'unconfirmed' ? r.feedback : null
  const refusal = unsent?.is === 'notSent' ? unsent.reason : null
  const retry = isRetryRefused(refusal, outside) ? null : unsent?.retry
  if (retry) {
    const retryId = actionId(retry)
    const kind = actions.find(a => actionId(a.press) === retryId)?.kind ?? 'talk'
    keys.push({ slot: 'retry', press: retry, kind, label: ROW_COPY.retry, emphasis: 'normal', icon: 'retry' })
  }
  let letters = 0
  for (const [n, a] of shown.entries()) {
    const { press } = a
    if (press.action === 'answer' || press.action === 'step') {
      const letter = CHOICE_KEYS[letters++]
      const hotkey = letter === undefined ? {} : { hotkey: letter }
      if (press.action === 'answer' && r.type !== 'task') {
        const detail = r.optionDescriptions.find(d => d.option === press.option)
        described.push(detail)
        const note = optionNote(detail)
        options.push({ action: { ...a, press }, note, ...hotkey })
      } else choices.push({ slot: 'choice', action: { ...a, press }, ...hotkey })
      if (n === lastOption) {
        const count = actions.filter(x => x.press.action === 'answer').length
        choices.push({ slot: 'allOptions', count, label: ROW_COPY.allOptions(count), emphasis: 'quiet' })
      }
    } else if (a.hotkey)
      (a.isFollowUp ? more : keys).push({
        slot: 'action',
        action: a,
        hotkey: a.hotkey,
      })
  }

  const sessionKey = sessionKeyOf(refusal, outside)

  return { options, results, keys, more, answerRow: answerRowOf(described), sessionKey, connector }
}

export function rowPlanWarning(plan: RowKeyPlan, isSendHeld: boolean, shown: string | null): string | null {
  if (!isSendHeld) return null
  const buttons = [
    ...plan.options.map(o => o.action),
    ...[...plan.results, ...plan.keys].flatMap((k): { kind: PressKind }[] => {
      if (k.slot === 'allOptions') return []
      return [k.slot === 'retry' ? k : k.action]
    }),
    ...plan.more.map(m => m.action),
  ]

  return stoppedWarningOf(isSendHeld, buttons, shown)
}

/** Widths in a look's own unit. `separator` is the extra room a look draws between the buttons and the follow-ups when they share a line. */
type ActionSpacing = { width: number; gap: number; separator: number }

/**
 * A question's answers drawn side by side on one line, under one arm of its tree, with `recLine`, the recommendation's
 * reason, on one line under them. A plan offers it when two or more answers show and none has a description of its own.
 * A look draws it only when `answersFitLine` says the answers fit its text column, and else stacks each answer on its
 * own arm with its note under it.
 */
export type AnswerRow = { recLine: string | null }

export function answerRowOf(described: readonly (AnswerDescription | null | undefined)[]): AnswerRow | null {
  if (described.length < 2) return null
  let recLine: string | null = null
  for (const detail of described) {
    if (!detail) continue
    if (detail.description !== null) return null
    recLine ??= optionReasonLine(detail)
  }

  return { recLine }
}

/** Whether buttons `widths` wide fit side by side on a line `room` wide, `gap` apart, in one unit a look picks. */
export function answersFitLine(widths: readonly number[], gap: number, room: number): boolean {
  return widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1) <= room
}

/**
 * Lays out a row's buttons, then its follow-ups, filling each line before the next. The follow-ups stay on the
 * buttons' last line only when all of them fit there. Otherwise they start the next line together, and wrap among
 * themselves. Each line lists indexes into the buttons followed by the follow-ups.
 */
export function actionLines(
  keys: readonly number[],
  more: readonly number[],
  { width, gap, separator }: ActionSpacing,
): { lines: number[][]; isFollowUpLineNew: boolean } {
  const lines: number[][] = []
  let used = 0
  const place = (at: number, size: number, before: number) => {
    const line = lines.at(-1)
    if (line && used + before + size <= width) {
      line.push(at)
      used += before + size
    } else {
      lines.push([at])
      used = size
    }
  }
  keys.forEach((size, i) => place(i, size, gap))
  const followUpsWidth = more.reduce((sum, size) => sum + size, gap * Math.max(0, more.length - 1))
  const isFollowUpLineNew = keys.length > 0 && more.length > 0 && used + gap + separator + followUpsWidth > width
  more.forEach((size, i) => {
    if (i === 0 && isFollowUpLineNew) {
      lines.push([keys.length])
      used = size
    } else place(keys.length + i, size, i === 0 ? gap + separator : gap)
  })

  return { lines, isFollowUpLineNew }
}
