import { UNDO_KEY } from '../../core/view/help'
import type { PlannedKey, PlannedOption } from '../../core/view/action-plan'
import type { PrPress } from '../../core/view/pr-press'
import { latestUndo, steppedIndex } from '../../core/view/action-plan'
import { createHash } from 'node:crypto'
import { rowKeyPlan } from '../../core/view/action-plan'
import { rowAgeAt, rowFeedbackText, feedbackTone, stoppedWarningOf } from '../../core/view/feedback'
import { toneColors } from '../../core/view/tones'
import type { ToneName } from '../../core/view/tones'
import { parseInline } from '../../core/view/inline'
import { earlierLineText } from '../../core/domain/earlier-answers'
import { groupEmptyText } from '../../core/view/banners'
import { FINDING_GROUPS } from '../../core/view/help'
import { LEGACY_REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import {
  ROW_COPY,
  isWaitingRow,
  actionLabel,
  replyHint,
  rowMark,
  settledLabel,
  closedTitleTone,
  shortAgo,
  waitingCount,
  NEEDS_YOU_GROUPS,
} from '../../core/view/rows'
import { closedShown, closedTotal, earlierLabel, foldLabel } from '../../core/view/closed-fold'
import type { OutsideSession, RowView } from '../../core/view/rows'
import { closedLineView } from '../../core/view/closed-line'
import type { SessionView } from '../../core/view/session-view'
import type { Effect } from '../../core/view/press-reducer'
import { localEffects as rowLocalEffects } from '../../core/domain/help-steps'
import { pendingResult } from '../../core/view/pressed'
import { feedbackText } from '../../core/view/feedback'
import type { RowPress } from '../../core/domain/presses'
import type { SessionBinding } from './binding'
import type { Result } from '../app.contract'

export type ViewIdentity = SessionBinding | string

type Inbox = Result<'loadInbox'>
type Row = Inbox['asks'][number]
type Button = Row['actions'][number]
type Group = Inbox['askGroups'][number]

/** A group's title draws no mark. An installed client at `VIEW_SCHEMA` rejects a group that lacks these fields. */
export const NO_GROUP_MARK = { mark: '', tone: '', color: '' }
export type AllowedAction = {
  press: RowPress | PrPress
  disabled: boolean
  localEffects?: Exclude<Effect, { kind: 'send' }>[]
}
type Allowed = Map<string, AllowedAction>
type Target = Pick<RowView, 'id' | 'title' | 'at' | 'item' | 'finding' | 'state' | 'feedback'>

function isDeviceLink(target: string): boolean {
  try {
    const url = new URL(target)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

export function toneColor(tone?: ToneName | 'errorMark' | 'muted' | null): string {
  if (tone == null || tone === 'muted') return '-exact-secondary-label'
  const colors = toneColors(tone)
  return `light-dark(${colors.light}, ${colors.dark})`
}

export function inlineParts(text: string): Row['titleParts'] {
  return parseInline(text).map((span, index) => ({
    id: String(index),
    text: span.text,
    bold: !!span.bold,
    italic: !!span.italic,
    code: !!span.code,
    strike: !!span.strike,
    href: span.link && isDeviceLink(span.link) ? span.link : '',
  }))
}

function keyFor(
  binding: ViewIdentity,
  generation: string,
  row: Target,
  press: RowPress | PrPress,
  position: string,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        ...(typeof binding === 'string'
          ? [binding]
          : [
              binding.source,
              binding.socket,
              binding.appHome,
              binding.session,
              binding.terminal,
              binding.machineId ?? null,
            ]),
        generation,
        row.id,
        row.title,
        row.at,
        row.item,
        row.finding,
        row.state,
        row.feedback,
        press,
        position,
      ]),
    )
    .digest('hex')
}

function actionPlan(
  binding: ViewIdentity,
  version: string,
  row: RowView,
  all: boolean,
  allowed: Allowed,
  remoteActions: readonly string[],
  outside: OutsideSession | null = null,
): Button[] {
  const plan = rowKeyPlan(row, all, outside)
  type Key = PlannedKey | ({ slot: 'answer' } & PlannedOption)
  const keys: Key[] =
    row.state.is === 'settled'
      ? row.actions.map(action => ({ slot: 'action', action, hotkey: UNDO_KEY }))
      : [...plan.options.map(option => ({ slot: 'answer' as const, ...option })), ...plan.keys, ...plan.more]
  return keys.map((p, index) => {
    if (p.slot === 'allOptions')
      return {
        key: `options:${row.id}`,
        label: p.label,
        emphasis: p.emphasis,
        primary: false,
        out: false,
        disabled: false,
        input: false,
        reason: '',
        command: 'options',
        icon: '',
        hotkey: '',
        pendingText: '',
      }
    const a = p.slot === 'retry' ? { ...p, isOut: false, isPrimary: false } : p.action
    const isLocal = a.kind === 'local'
    const effects = !isLocal ? [] : rowLocalEffects(row, a.press)
    const localEffects = effects.filter((effect): effect is Exclude<Effect, { kind: 'send' }> => effect.kind !== 'send')
    const canRunLocally =
      isLocal &&
      localEffects.length > 0 &&
      localEffects.length === effects.length &&
      localEffects.every(
        effect =>
          effect.kind === 'copy' ||
          (effect.kind === 'open' && (isDeviceLink(effect.target) || !/^[a-z][a-z0-9+.-]*:/i.test(effect.target))),
      )
    const unsupported = !isLocal && !remoteActions.includes(a.press.action)
    const key = keyFor(binding, version, row, a.press, `${all ? 'all' : 'folded'}-${p.slot}-${index}`)
    const disabled = a.isOut || (isLocal && !canRunLocally) || unsupported
    allowed.set(key, { press: a.press, disabled, ...(canRunLocally ? { localEffects } : {}) })
    return {
      key,
      label: actionLabel(a),
      emphasis: a.emphasis,
      primary: a.emphasis === 'primary',
      out: a.isOut,
      disabled,
      input: a.press.action === 'type',
      reason:
        isLocal && !canRunLocally
          ? 'Open this on the agent’s computer.'
          : unsupported
            ? 'Unavailable on this connection.'
            : '',
      command: canRunLocally
        ? 'local'
        : a.press.action === 'type'
          ? 'reply'
          : a.press.action === 'undo'
            ? 'undo'
            : 'press',
      pendingText: canRunLocally ? feedbackText({ is: 'local', result: pendingResult(effects, 0) }, 'codex') : '',
      icon: a.icon ?? '',
      hotkey: 'hotkey' in p ? (p.hotkey ?? '') : '',
    }
  })
}

function projectRow(
  binding: ViewIdentity,
  version: string,
  row: RowView,
  allowed: Allowed,
  now: number,
  remoteActions: readonly string[],
  agent: string,
  isSendHeld = false,
): Row {
  const outside: OutsideSession | null = isSendHeld ? { isSendHeld: true } : null
  const shownActions = actionPlan(binding, version, row, false, allowed, remoteActions, outside)
  const allActions = actionPlan(binding, version, row, true, allowed, remoteActions, outside)
  const plan = rowKeyPlan(row, false, outside)
  const options = (all: boolean): Row['options'] =>
    rowKeyPlan(row, all, outside).options.map((option, index) => ({
      id: `${index}:${option.action.press.option}`,
      label: option.action.label,
      button: (all ? allActions : shownActions)[index]!,
      body: inlineParts(option.note ?? ''),
      reason: [],
    }))
  const settled = row.state.is === 'settled' ? row.state : null
  const ageAt = settled ? null : rowAgeAt(row.feedback, row.at)
  const shownFeedback = settled
    ? settledLabel(settled.label, settled.delivery, settled.reply)
    : (rowFeedbackText(row, 'codex') ?? '')
  const planKinds = [
    ...plan.options.map(option => ({ kind: option.action.kind })),
    ...plan.keys.flatMap(key =>
      key.slot === 'allOptions' ? [] : [{ kind: key.slot === 'retry' ? key.kind : key.action.kind }],
    ),
    ...plan.more.map(more => ({ kind: more.action.kind })),
  ]
  const stoppedWarning = !settled ? stoppedWarningOf(isSendHeld, planKinds, shownFeedback || null) : null
  if (stoppedWarning) {
    const target = shownActions.find(
      action => action.reason === '' && action.command !== 'local' && action.command !== 'options',
    )
    if (target) target.reason = stoppedWarning
  }
  const mark = rowMark(row)
  const tone: ToneName | 'errorMark' | null = settled
    ? closedTitleTone(settled) === 'error'
      ? 'errorMark'
      : (mark?.tone ?? null)
    : (mark?.tone ?? null)
  const hasOptions = plan.options.length > 0
  const hasTree =
    row.type === 'question' && !settled && Boolean(row.holdsUpLine || row.contextLine || row.earlierLine || hasOptions)
  return {
    latestUndo: false,
    next: '',
    previous: '',
    collapse: '',
    id: row.id,
    version,
    kind: row.type,
    title: row.title,
    detail: row.detail ?? '',
    context: row.contextLine ?? '',
    recommendation: plan.options
      .flatMap(option => (option.note ? [`${option.action.label}: ${option.note}`] : []))
      .join('\n'),
    feedback: shownFeedback,
    feedbackTone: settled ? (closedTitleTone(settled) === 'error' ? 'error' : 'muted') : feedbackTone(row.feedback),
    hasTree,
    state: row.state.is,
    mark: mark?.text ?? '',
    actions: allActions.map(action =>
      action.command === 'local'
        ? { ...action, disabled: true, reason: 'Open this from the agent’s computer.' }
        : action,
    ),
    shownActions,
    allActions,
    titleParts: inlineParts(row.title),
    detailParts: inlineParts(row.detail ?? ''),
    contextParts: inlineParts(row.contextLine ?? ''),
    holdsUpParts: inlineParts(row.holdsUpLine ?? ''),
    earlierParts: inlineParts(row.earlierLine ? earlierLineText(row.earlierLine) : ''),
    options: options(false),
    allOptions: options(true),
    replyHint: replyHint(row, agent),
    fileLabel: ROW_COPY.relevantFile,
    fileName: row.fileName ?? '',
    source: '',
    age: ageAt === null ? '' : shortAgo(now - ageAt),
    markTone: tone ?? '',
    markColor: toneColor(tone),
    waiting: isWaitingRow(row),
    running: mark?.isRunning ?? false,
  }
}

export function projectRowGroups(
  binding: ViewIdentity,
  view: SessionView,
  versions: Map<string, string>,
  allowed: Allowed,
  remoteActions: readonly string[] = LEGACY_REMOTE_ACTIONS,
  now = Date.now(),
  collapseFor: (id: string) => string = () => '',
  agent = 'the agent',
  isSendHeld = false,
  earlier: readonly string[] = [],
): Pick<Inbox, 'askGroups' | 'findingGroups'> {
  const outside: OutsideSession | null = isSendHeld ? { isSendHeld: true } : null
  const group = (
    id: string,
    title: string,
    rows: RowView[],
    closed: (SessionView['needsYou']['closed']['questions'][number] | SessionView['findings']['closed'][number])[],
  ): Group => {
    const drawn = new Set(rows.filter(row => row.state.is === 'settled').map(row => row.id))
    const total = closedTotal(closed, drawn)
    const presses = earlier.filter(entry => entry === id).length
    const shownIds = new Set(closedShown(closed, drawn, presses).map(d => d.id))
    const shown: Group['closed'] = []
    for (const d of closed) {
      if (drawn.has(d.id)) continue
      const { action, title, at, outcome, mark, isFailed } = closedLineView(d, outside)
      const actions: Button[] = []
      if (action) {
        const target: Target = {
          id: d.id,
          title,
          at,
          item: 'item' in d ? (d.item ?? null) : null,
          finding: null,
          state: { is: 'open' },
          feedback: null,
        }
        const key = keyFor(binding, versions.get(d.id) ?? '', target, action.press, 'closed')
        const disabled = !remoteActions.includes(action.press.action)
        allowed.set(key, { press: action.press, disabled })
        actions.push({
          key,
          label: action.label,
          emphasis: 'quiet',
          primary: false,
          out: false,
          disabled,
          input: false,
          reason: '',
          command: 'press',
          icon: '',
          hotkey: '',
          pendingText: '',
        })
      }
      if (!shownIds.has(d.id)) continue
      shown.push({
        id: d.id,
        version: versions.get(d.id) ?? '',
        title: inlineParts(title),
        outcome,
        mark: mark.text,
        tone: mark.tone ?? '',
        color: toneColor(mark.tone),
        age: shortAgo(now - at),
        running: mark.isRunning,
        failed: isFailed,
        actions,
      })
    }
    return {
      id,
      title,
      ...NO_GROUP_MARK,
      count: waitingCount(rows),
      empty: rows.length === 0 ? groupEmptyText(title) : '',
      rows: rows.map(row => ({
        ...projectRow(binding, versions.get(row.id) ?? '', row, allowed, now, remoteActions, agent, isSendHeld),
        collapse: collapseFor(row.id),
      })),
      closed: shown,
      closedLabel: total ? foldLabel(total) : '',
      earlierLabel: earlierLabel(total, shown.length) ?? '',
      actions: [],
      result: [],
    }
  }
  const groups = {
    askGroups: NEEDS_YOU_GROUPS.map(g => group(g.list, g.title, view.needsYou[g.list], view.needsYou.closed[g.list])),
    findingGroups: Object.entries(FINDING_GROUPS).map(([kind, info]) =>
      group(
        kind,
        info.title,
        view.findings.rows.filter(row => row.finding?.kind === kind),
        view.findings.closed.filter(row => row.kind === kind),
      ),
    ),
  }
  const sourceRows = [...view.needsYou.questions, ...view.needsYou.tasks, ...view.findings.rows]
  for (const listed of [groups.askGroups, groups.findingGroups]) {
    const rows = listed.flatMap(group => group.rows)
    const undo = latestUndo(
      rows.flatMap(row => {
        const source = sourceRows.find(value => value.id === row.id)
        const offered = row.shownActions.some(action => action.command === 'undo' && !action.disabled)
        return offered && source?.state.is === 'settled' ? [{ id: row.id, at: source.state.at }] : []
      }),
    )
    for (const [index, row] of rows.entries()) {
      row.latestUndo = row.id === undo?.id
      row.next = rows[steppedIndex(index, 1, rows.length)]!.id
      row.previous = rows[steppedIndex(index, -1, rows.length)]!.id
    }
  }
  return groups
}
