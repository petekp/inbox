import { UNDO_KEY } from '../../core/view/help'
import type { PlannedKey, PlannedOption } from '../../core/view/action-plan'
import { shownComments } from '../../core/view/pr-ask-row'
import { isPrPress, prPageEffect, type PrPress } from '../../core/view/pr-press'
import { prThreadId, threadRowText } from '../../core/view/pr-rows'
import type { DrawnPr } from '../../core/view/pr-views'
import { latestUndo, rowKeyPlan, rowPlanWarning, steppedIndex } from '../../core/view/action-plan'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { opensByItself } from '../../core/view/open-row'
import { rowAgeAt, rowFeedbackText, feedbackTone } from '../../core/view/feedback'
import { toneColors } from '../../core/view/tones'
import type { ToneName } from '../../core/view/tones'
import { parseInline } from '../../core/domain/inline'
import { FINDING_GROUPS } from '../../core/view/help'
import { LEGACY_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import {
  ROW_COPY,
  allRows,
  isWaitingRow,
  actionLabel,
  replyHint,
  rowMark,
  settledLabel,
  shortAgo,
  waitingCount,
  NEEDS_YOU_GROUPS,
} from '../../core/view/rows'
import type { OutsideSession, RowView } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { shownGroups } from '../../core/view/shown-groups'
import type { Effect } from '../../core/view/press-reducer'
import { localEffects as rowLocalEffects } from '../../core/domain/help-steps'
import { pendingResult } from '../../core/view/pressed'
import { feedbackText } from '../../core/view/feedback'
import type { RowPress } from '../../core/domain/presses'
import type { SessionBinding } from './binding'
import { pressLine } from './press-line'
import { opensInViewer } from './preview-files'
import type { Result } from '../app.contract'
import { withGoThere } from '../../core/view/go-there'
import type { NamedSession } from '../../core/domain/named-session'
import type { SessionKey } from '../../core/domain/session-tree'
import type { Item } from '../../types'
import { goThereButton, OPENS_SESSION, type NamedSessions } from './go-there'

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

/** The session each item of a session's own page sends the person to, with the id a client opens it by. */
export type NamedFrom = {
  named: (item: Item) => NamedSession<SessionKey> | null
  idOf: NamedSessions['idOf']
}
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

/** A flag of a command, up to its value. */
const FLAG = /(?<=^|\s)(--?[a-z][\w-]*)/i

/** A command as code, which holds no Markdown. Each flag is a part of its own, so a line breaks around it. */
export function commandParts(command: string): Row['titleParts'] {
  return command
    .split(FLAG)
    .filter(text => text !== '')
    .map((text, index) => ({
      id: String(index),
      text,
      bold: false,
      italic: false,
      code: true,
      strike: false,
      href: '',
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

/** What a Local press on the row of a pull request opens. */
const prEffects = (press: PrPress, prs: readonly DrawnPr[]): Effect[] =>
  prs.flatMap(({ pr }) => (press.action === 'pr-open' && pr.ref === press.ref ? [prPageEffect(pr)] : []))

/** The comments that can open under the row of a pull request, each with its mark and state there. The PRs tab's lines hold the rest. */
const commentsUnder = (row: RowView, { prs, lastActions, turns }: SessionView, now: number): Row['comments'] =>
  shownComments(row, prs.drawn, { optionsShown: [row.id], collapsed: [] }, (pr, t) => {
    const id = prThreadId(pr, t)
    const { mark, last } = threadRowText(pr, t, lastActions, now, true)
    return {
      id,
      mark: mark.text,
      color: toneColor(mark.tone),
      running: mark.isRunning,
      ...pressLine(id, last, turns, now),
    }
  })

function projectActions(
  binding: ViewIdentity,
  version: string,
  row: RowView,
  all: boolean,
  allowed: Allowed,
  remoteActions: readonly string[],
  outside: OutsideSession | null = null,
  namedFrom: NamedFrom | null = null,
  prs: readonly DrawnPr[] = [],
) {
  const isOpen = row.state.is === 'open'
  const named = isOpen && row.item ? (namedFrom?.named(row.item) ?? null) : null
  const plan = withGoThere(rowKeyPlan(row, all, outside), named)
  type Key = PlannedKey | ({ slot: 'answer' } & PlannedOption)
  const keys: Key[] =
    row.state.is === 'settled'
      ? row.actions.map(action => ({ slot: 'action', action, hotkey: UNDO_KEY }))
      : [
          ...plan.options.map(option => ({ slot: 'answer' as const, ...option })),
          ...plan.results,
          ...plan.keys,
          ...plan.more,
        ]
  const buttons = keys.map((p, index): Button => {
    if (p.slot === 'allOptions')
      return {
        key: `options:${row.id}`,
        label: p.label,
        emphasis: p.emphasis,
        primary: false,
        out: false,
        disabled: false,
        input: false,
        opensFile: false,
        ...NO_VIEWER_FILE,
        reason: '',
        command: 'options',
        icon: '',
        hotkey: p.hotkey ?? '',
        pendingText: '',
      }
    const a = p.slot === 'retry' ? { ...p, isOut: false, isPrimary: false } : p.action
    const isLocal = a.kind === 'local'
    const effects = !isLocal ? [] : isPrPress(a.press) ? prEffects(a.press, prs) : rowLocalEffects(row, a.press)
    const localEffects = effects.filter((effect): effect is Exclude<Effect, { kind: 'send' }> => effect.kind !== 'send')
    const canRunLocally =
      isLocal &&
      localEffects.length > 0 &&
      localEffects.length === effects.length &&
      localEffects.every(
        effect =>
          effect.kind === 'copy' ||
          (effect.kind === 'copy-file' && isFilePath(effect.path)) ||
          (effect.kind === 'open' && (isDeviceLink(effect.target) || isFilePath(effect.target))),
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
      opensFile: canRunLocally && opensOneFile(localEffects),
      ...(canRunLocally ? viewerFileOf(localEffects) : NO_VIEWER_FILE),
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
  const goThere = plan.sessionKey?.to ? { ...plan.sessionKey, to: plan.sessionKey.to } : null
  if (goThere && namedFrom)
    buttons.splice(plan.options.length + plan.results.length, 0, goThereButton(goThere, namedFrom.idOf))
  const fileButton = findingFileButton(binding, version, row, allowed)
  if (fileButton)
    buttons.splice(
      buttons.findIndex(button => button.command === 'reply'),
      0,
      fileButton,
    )
  const answers: Row['options'] = plan.options.map((option, index) => {
    const button = buttons[index]
    if (!button) throw new Error('Missing button for answer option')

    return {
      id: `${index}:${option.action.press.option}`,
      label: option.action.label,
      button,
      body: inlineParts(option.note ?? ''),
      reason: [],
    }
  })

  const results: Row['options'] = buttons
    .slice(plan.options.length, plan.options.length + plan.results.length)
    .map((button, index) => ({ id: `${index}:${button.label}`, label: button.label, button, body: [], reason: [] }))

  return { plan, buttons, options: [...answers, ...results] }
}

/** `buttons` as `actions` gives them, for a released client that cannot run one on its own device. */
export function withoutLocalActions(buttons: readonly Button[]): Button[] {
  return buttons
    .filter(button => button.command !== OPENS_SESSION)
    .map(button =>
      button.command === 'local'
        ? { ...button, disabled: true, reason: 'Open this from the agent’s computer.' }
        : { ...button },
    )
}

/** Whether a press on `button` reaches the agent, which a read-only or stopped session refuses. */
export const reachesAgent = ({ command }: Button): boolean => !['local', 'options', OPENS_SESSION].includes(command)

/** Whether `target` is a path on the agent's computer, not a link. */
export const isFilePath = (target: string) => !/^[a-z][a-z0-9+.-]*:/i.test(target)

/** Whether a press opens one file, and at most copies besides, so a browser can open its tab during the tap. */
const opensOneFile = (effects: readonly Effect[]) =>
  effects.filter(effect => effect.kind === 'open' && isFilePath(effect.target)).length === 1 &&
  effects.filter(effect => effect.kind !== 'copy').length === 1

export const NO_VIEWER_FILE = { viewerFile: '', viewerName: '' }

/** The picture or PDF a press opens in the iPhone's own viewer, when it does nothing else. */
function viewerFileOf([effect, ...others]: readonly Effect[]): typeof NO_VIEWER_FILE {
  if (effect?.kind !== 'open' || others.length > 0 || !isFilePath(effect.target)) return NO_VIEWER_FILE
  const viewerFile = basename(effect.target)
  return opensInViewer(viewerFile) ? { viewerFile, viewerName: effect.name } : NO_VIEWER_FILE
}

/** The line, and column or last line, that may follow a finding's path, as in "app.ts:42". */
const LINE_NUMBERS = /(?::\d+(?:[:-]\d+)?)$/

/** The button that opens the file or link a finding is about, which the shared plan only names. */
function findingFileButton(binding: ViewIdentity, version: string, row: RowView, allowed: Allowed): Button | null {
  const written = row.state.is === 'open' ? (row.finding?.path ?? null) : null
  if (written === null) return null
  const unnumbered = written.replace(LINE_NUMBERS, '')
  const isFile = isFilePath(unnumbered)
  const path = isFile ? unnumbered : written
  if (!isFile && !isDeviceLink(path)) return null
  const label = isFile ? 'Open file' : 'Open link'
  const press: RowPress = { action: 'step', id: row.id, step: 0, label }
  const localEffects = [{ kind: 'open' as const, target: path, name: row.fileName ?? path }]
  const key = keyFor(binding, version, row, press, 'finding-file')
  allowed.set(key, { press, disabled: false, localEffects })
  return {
    key,
    label,
    emphasis: 'normal',
    primary: false,
    out: false,
    disabled: false,
    input: false,
    opensFile: isFile,
    ...viewerFileOf(localEffects),
    reason: '',
    command: 'local',
    icon: '',
    hotkey: '',
    pendingText: feedbackText({ is: 'local', result: pendingResult(localEffects, 0) }, 'codex'),
  }
}

function projectRow(
  binding: ViewIdentity,
  version: string,
  row: RowView,
  allowed: Allowed,
  now: number,
  remoteActions: readonly string[],
  agent: string,
  view: SessionView,
  isSendHeld = false,
  namedFrom: NamedFrom | null = null,
): Row {
  const outside: OutsideSession | null = isSendHeld ? { isSendHeld: true } : null
  const shown = projectActions(binding, version, row, false, allowed, remoteActions, outside, namedFrom, view.prs.drawn)
  const expanded = projectActions(
    binding,
    version,
    row,
    true,
    allowed,
    remoteActions,
    outside,
    namedFrom,
    view.prs.drawn,
  )
  const { plan, buttons: shownActions, options } = shown
  const { buttons: allActions, options: allOptions } = expanded
  const settled = row.state.is === 'settled' ? row.state : null
  const ageAt = settled ? null : rowAgeAt(row.feedback, row.at)
  const shownFeedback = settled ? settledLabel(settled) : (rowFeedbackText(row, 'codex') ?? '')
  const stoppedWarning = settled ? null : rowPlanWarning(plan, isSendHeld, shownFeedback || null)
  if (stoppedWarning) {
    const target = shownActions.find(action => action.reason === '' && reachesAgent(action))
    if (target) target.reason = stoppedWarning
  }
  const mark = rowMark(row)
  const tone = mark?.tone ?? null
  const hasTree = settled === null && plan.connector !== null
  // The page draws `detail` under `context`, and a dialog's command goes over the line that says where to answer it.
  const [context, detail] = row.commandLine
    ? [row.commandLine, row.contextLine]
    : [row.contextLine, row.detail ?? row.pointLines]
  return {
    latestUndo: false,
    next: '',
    previous: '',
    collapse: '',
    id: row.id,
    version,
    kind: row.type,
    title: row.title,
    detail: detail ?? '',
    context: context ?? '',
    recommendation: plan.options
      .flatMap(option => (option.note ? [`${option.action.label}: ${option.note}`] : []))
      .join('\n'),
    feedback: shownFeedback,
    feedbackTone: settled ? 'muted' : feedbackTone(row.feedback),
    hasTree,
    state: row.state.is,
    mark: mark?.text ?? '',
    actions: withoutLocalActions(allActions),
    shownActions,
    allActions,
    titleParts: inlineParts(row.title),
    detailParts: inlineParts(detail ?? ''),
    contextParts: row.commandLine ? commandParts(row.commandLine) : inlineParts(context ?? ''),
    holdsUpParts: inlineParts(row.noteLine ?? ''),
    comments: commentsUnder(row, view, now),
    options,
    allOptions,
    replyHint: replyHint(row, agent),
    fileLabel: ROW_COPY.relevantFile,
    fileName: row.fileName ?? '',
    source: '',
    age: ageAt === null ? '' : shortAgo(now - ageAt),
    markTone: tone ?? '',
    markColor: toneColor(tone),
    waiting: opensByItself({ isWaiting: isWaitingRow(row), hasResponse: row.hasResponse }),
    running: mark?.isRunning ?? false,
  }
}

export function rowsWithNeighbors(groups: Group[]): Row[] {
  const rows = groups.flatMap(group => group.rows)
  for (const [index, row] of rows.entries()) {
    const next = rows[steppedIndex(index, 1, rows.length)]
    const previous = rows[steppedIndex(index, -1, rows.length)]
    if (!next || !previous) throw new Error('Missing neighbor for Inbox row ' + row.id)
    row.next = next.id
    row.previous = previous.id
  }
  return rows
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
  namedFrom: NamedFrom | null = null,
): Pick<Inbox, 'asks' | 'findings' | 'askGroups' | 'findingGroups'> {
  const group = (id: string, title: string, rows: RowView[]): Group => {
    return {
      id,
      title,
      ...NO_GROUP_MARK,
      count: waitingCount(rows),
      // Installed clients on this `VIEW_SCHEMA` still require the field.
      empty: '',
      rows: rows.map(row => ({
        ...projectRow(
          binding,
          versions.get(row.id) ?? '',
          row,
          allowed,
          now,
          remoteActions,
          agent,
          view,
          isSendHeld,
          namedFrom,
        ),
        collapse: collapseFor(row.id),
      })),
      actions: [],
      result: [],
    }
  }
  const withRows = (groups: Group[]) => shownGroups(groups, g => g.rows.length)
  const groups = {
    askGroups: withRows(NEEDS_YOU_GROUPS.map(g => group(g.list, g.title, view.needsYou[g.list]))),
    findingGroups: withRows(
      Object.entries(FINDING_GROUPS).map(([kind, info]) =>
        group(
          kind,
          info.title,
          view.findings.rows.filter(row => row.finding?.kind === kind),
        ),
      ),
    ),
  }
  const states = new Map<string, RowView['state']>()
  for (const { id, state } of allRows(view)) {
    if (!states.has(id)) states.set(id, state)
  }
  const asks = rowsWithNeighbors(groups.askGroups)
  const findings = rowsWithNeighbors(groups.findingGroups)
  for (const rows of [asks, findings]) {
    const undo = latestUndo(
      rows.flatMap(row => {
        const state = states.get(row.id)
        if (state?.is !== 'settled') return []
        const offered = row.shownActions.some(action => action.command === 'undo' && !action.disabled)
        return offered ? [{ id: row.id, at: state.at }] : []
      }),
    )
    for (const row of rows) row.latestUndo = row.id === undo?.id
  }
  return { asks, findings, ...groups }
}
