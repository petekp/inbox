import { FINDING_GROUPS } from '../../core/view/help'
import { DOT, shortAgo, type ActionIcon, type RowView } from '../../core/view/rows'
import { scopedWithGoThere } from '../../core/view/go-there'
import { fromLineRoom, NO_LINE_ROOM, type FromLineRoom } from '../../core/view/from-line-room'
import { askLines, fromParts, rowFrom } from '../../core/view/scoped-from'
import type { ScopedGroup } from '../../core/view/scoped-groups'
import { prName } from '../../core/domain/forge'
import { actionId } from '../../core/domain/press-labels'
import type { RowPress } from '../../core/domain/presses'
import { hasAskResponse } from '../../core/domain/responses'
import type { Precondition } from '../../core/domain/preconditions'
import { takesPress } from '../../core/remote/remote-actions'
import { isPrAskDismissal } from '../../core/remote/remote-press'
import type { SessionKey } from '../../core/domain/session-tree'
import { feedbackText, summaryAgeAt } from '../../core/view/feedback'
import { isPrPress, type PrPress } from '../../core/view/pr-press'
import { askHeadCheck } from '../../core/view/press-preconditions'
import { pendingResult } from '../../core/view/pressed'
import {
  ownRowOf,
  prAskPage,
  scopedAskButtons,
  scopedAskId,
  scopedAskMark,
  scopedAskOptions,
  scopedConnector,
  scopedFindingButtons,
} from '../../core/view/scoped-plan'
import type { ScopedAskRow, ScopedFindingRow } from '../../core/view/scoped-view'
import type { SessionView } from '../../core/view/session-view'
import type { Result } from '../app.contract'
import { goThereButton, type NamedSessions } from './go-there'
import { NO_VIEWER_FILE } from './device-effects'
import { answerPointsButton } from './points-view'
import { ownPointsOf, scopedPoints, type OwnPoints } from './scoped-points'
import { localCatalogId } from './local-sessions'
import {
  commandParts,
  DISMISS_THERE,
  inlineParts,
  toneColor,
  withoutLocalActions,
  type AllowedAction,
} from './row-view'
import {
  ownPageKey,
  scopedSha256,
  scopedVersion,
  type LocalEffect,
  type RowTarget,
  type ScopedActionTarget,
} from './scoped-targets'

type Inbox = Result<'loadInbox'>
export type ScopedRow = Inbox['asks'][number]
type StatusLine = Inbox['statusRows'][number]
type ScopedButton = ScopedRow['actions'][number]

export function makeStatusLine(id: string, title: string, values: Partial<StatusLine> = {}): StatusLine {
  return {
    id,
    seen: [],
    kind: 'session',
    title,
    detail: '',
    was: '',
    mark: '',
    color: toneColor(null),
    bold: false,
    isMutedName: false,
    level: 'plain',
    depth: 0,
    stall: '',
    stallColor: '',
    merged: '',
    branch: '',
    running: false,
    padTop: 4,
    padBottom: 4,
    spaceAbove: 0,
    owner: '',
    ownerColor: toneColor(null),
    nameRoom: 0,
    changedAt: 0,
    jointBeside: '',
    hasChildren: false,
    foldOpen: false,
    actions: [],
    numbers: [],
    failure: '',
    ask: '',
    ...values,
  }
}

export function ancestorRailsOf(ancestors: readonly boolean[]): string {
  const depths: number[] = []
  for (let d = 0; d < ancestors.length; d++) {
    if (ancestors[d]) depths.push(d)
  }
  if (depths.length === 0) return ''
  if (depths.length === 1 && depths[0] === 0) return 'connector'
  return `rails:,${depths.join(',')},`
}

/** A row on its own session's page: the row as planned there, its steps' buttons by `actionId`, its Try again, and the file it names. */
export type OwnRow = Pick<ScopedRow, 'fileLabel' | 'fileName'> & {
  row: RowView | null
  steps: ReadonlyMap<string, ScopedButton>
  retry: { press: RowPress | PrPress; button: ScopedButton } | null
  points: OwnPoints | null
}

type OwnPage = {
  snapshot: Pick<Inbox, 'asks' | 'findings' | 'points'>
  view: SessionView
  allowed: ReadonlyMap<string, AllowedAction>
}

const RETRY_ICON: ActionIcon = 'retry'

export function ownRowsOf({ snapshot, view, allowed }: OwnPage): Map<string, OwnRow> {
  return new Map(
    [...snapshot.asks, ...snapshot.findings].map(({ id, allActions, fileLabel, fileName }) => {
      const steps = allActions.flatMap(button => {
        const press = allowed.get(button.key)?.press
        const isStep = press?.action === 'step' || press?.action === 'previews'
        return isStep && button.icon !== RETRY_ICON ? [[actionId(press), button] as const] : []
      })
      const button = allActions.find(({ icon }) => icon === RETRY_ICON)
      const press = button && allowed.get(button.key)?.press
      const retry = button && press ? { press, button } : null
      const points = ownPointsOf(snapshot.points, id)
      return [id, { fileLabel, fileName, row: ownRowOf(view, id), steps: new Map(steps), retry, points }]
    }),
  )
}

export function makeScopedButton(o: {
  scopeId: string
  sessionKey: SessionKey
  catalogId: string
  rowId: string
  drawnRow: string
  version: string
  rowVersion: string | null
  drawnAt: number
  expectedDigest?: string
  press: RowPress | PrPress
  checks?: Precondition[]
  localEffects?: LocalEffect[]
  label: string
  emphasis: ScopedButton['emphasis']
  command: ScopedButton['command']
  isRemote: boolean
  readOnly?: boolean
  actions: Map<string, ScopedActionTarget>
  disabled?: boolean
  reason?: string
  hotkey?: string
  icon?: string
  out?: boolean
}): ScopedButton {
  // Try again sends the press of another button of its row, and a client tells the two apart by their keys.
  const slot = o.icon === RETRY_ICON ? [RETRY_ICON] : []
  const cancelled = (o.checks ?? []).filter(check => check.kind === 'held-press')
  const drawn = [o.version, o.expectedDigest ?? null, ...slot, ...cancelled]
  const key = scopedSha256([o.scopeId, o.sessionKey, o.rowId, o.press, ...drawn])
  const blockedReadOnly = Boolean(o.readOnly) && o.command !== 'local'
  const disabled = Boolean(o.disabled || o.out) || blockedReadOnly
  if (!disabled) {
    o.actions.set(key, {
      key,
      scopeId: o.scopeId,
      sessionKey: o.sessionKey,
      catalogId: o.catalogId,
      press: o.press,
      rowId: o.rowId,
      version: o.version,
      rowVersion: o.rowVersion,
      drawnAt: o.drawnAt,
      expectedDigest: o.expectedDigest,
      readOnly: o.readOnly,
      label: o.label,
      isRemote: o.isRemote,
      drawnRow: o.drawnRow,
      ...(o.checks?.length ? { checks: o.checks } : {}),
      ...(o.localEffects ? { localEffects: o.localEffects } : {}),
    })
  }
  return {
    key,
    label: o.label,
    emphasis: o.emphasis,
    primary: o.emphasis === 'primary',
    out: o.out ?? false,
    disabled,
    input: o.press.action === 'type',
    opensFile: false,
    ...NO_VIEWER_FILE,
    reason: o.reason ?? (blockedReadOnly ? 'This session is read-only.' : ''),
    command: o.command,
    icon: o.icon ?? '',
    hotkey: o.hotkey ?? '',
    pendingText: o.localEffects
      ? feedbackText({ is: 'local', result: pendingResult(o.localEffects, 0) }, 'codex')
      : o.press.action === 'explain'
        ? 'Explaining…'
        : '',
  }
}

/** `button` of a row's own page, which opens or copies on the viewing device. */
function ownPageButton(
  button: ScopedButton,
  press: RowPress,
  o: RowTarget,
  actions: Map<string, ScopedActionTarget>,
): ScopedButton {
  return button.disabled ? button : { ...button, key: ownPageKey(button, press, o, actions) }
}

function scopedAge(row: Parameters<typeof summaryAgeAt>[0], now: number): string {
  const at = summaryAgeAt(row)

  return at > 0 ? shortAgo(Math.max(0, now - at)) : ''
}

/** The iPhone's text is 14 pt. The web's is 13 pt, so there the name goes a few points early. */
const PHONE_TEXT_SCALE = 14 / 13

/** What the line under an open row's title ends with, after `lead`, or nothing off a page of several sessions. */
function fromFieldsOf(
  row: ScopedAskRow | ScopedFindingRow,
  lead: string,
  {
    openLead,
    ...where
  }: { group?: ScopedGroup; openLead?: string; localHost?: string | null; isNamedByTitle?: boolean } = {},
): Pick<ScopedRow, 'fromName' | 'fromOrigin' | keyof FromLineRoom> {
  const isAmongSessions = where.group !== undefined || openLead !== undefined
  if (!isAmongSessions) return { fromName: '', fromOrigin: '', ...NO_LINE_ROOM }
  const parts = fromParts(openLead ?? lead, rowFrom(row, where))

  return {
    fromName: parts.name,
    fromOrigin: `${parts.agent}${parts.machine}`,
    ...fromLineRoom(parts, { scale: PHONE_TEXT_SCALE }),
  }
}

export function askRowToInboxRow(
  row: ScopedAskRow,
  catalogId: string,
  actions: Map<string, ScopedActionTarget>,
  now: number,
  opts?: {
    scopeId?: string
    readOnly?: boolean
    expectedDigest?: string
    group?: ScopedGroup
    /** What the line under the open row's title says first in place of the row's own words: its project's name. */
    openLead?: string
    localHost?: string | null
    own?: OwnRow
    sessions?: NamedSessions
    /** The page's points, which the row adds its own to. Without it, the row lists them. */
    points?: Inbox['points']
  },
): ScopedRow {
  const ask = row.ask
  const scopeId = opts?.scopeId ?? catalogId
  const readOnly = Boolean(opts?.readOnly)
  const rowVersion = ask.rowVersion ?? null
  const expectedDigest = opts?.expectedDigest
  const version = scopedVersion(['row', scopeId, row.sessionKey, ask.id, ask.at, rowVersion ?? ''])
  const isRemote = row.host !== '' && row.host !== 'local'
  const connector = scopedConnector(row, true)
  const drawnRow = scopedAskId(row)
  const target = {
    scopeId,
    sessionKey: row.sessionKey,
    catalogId,
    rowId: ask.id,
    drawnRow,
    version,
    rowVersion,
    drawnAt: ask.at,
    expectedDigest,
    readOnly,
    isRemote,
  }
  const isSentAsCommand = catalogId !== localCatalogId(row.sessionKey)
  const isDismissRefused = (press: RowPress | PrPress): boolean =>
    isSentAsCommand && isPrAskDismissal(press) && !takesPress(row.remoteActions ?? [], press)
  const item = opts?.own?.row?.item
  const named = item ? (opts?.sessions?.namedBy(row.sessionKey, item) ?? null) : null
  const prPage = prAskPage(ask, ['https:'])
  const points = opts?.points && opts.own?.points ? scopedPoints(opts.own.points, target, actions) : null
  if (points) {
    opts?.points?.sessions.push(...points.sessions)
    opts?.points?.rows.push(...points.rows)
  }
  const retry = opts?.own?.retry ?? null
  const planned = scopedWithGoThere(
    scopedAskButtons(row, false, true, opts?.own?.row, points !== null, retry?.press),
    named,
  )
  const buttons = planned.map(planned => {
    if (planned.is === 'go-to-ask' && opts?.sessions) return goThereButton(planned, opts.sessions.idOf)
    if (planned.is === 'answer-points') return answerPointsButton(drawnRow, planned.emphasis)
    const press = planned.is === 'press' ? planned.press : { action: 'type' as const, id: ask.id, text: '' }
    const isRetry = planned.is === 'press' && planned.icon === RETRY_ICON
    const step = isRetry ? retry?.button : opts?.own?.steps.get(actionId(press))
    const opensPr = press.action === 'pr-open'
    const isRefused = isDismissRefused(press)
    if (step?.command === 'local' && !isPrPress(press))
      return { ...ownPageButton(step, press, target, actions), hotkey: planned.hotkey ?? '' }
    return makeScopedButton({
      ...target,
      rowId: press.action === 'resume' ? 'session' : ask.id,
      press,
      label: planned.label,
      emphasis: planned.emphasis,
      command: planned.is === 'reply' ? 'reply' : opensPr ? 'local' : 'press',
      checks: askHeadCheck(press, ask.pr),
      ...(opensPr ? { localEffects: [{ kind: 'open', target: prPage, name: prName(press.ref, undefined) }] } : {}),
      hotkey: planned.hotkey ?? '',
      out: planned.is === 'press' && planned.pending,
      icon: isRetry ? RETRY_ICON : step?.icon,
      disabled: step?.disabled || (opensPr && !prPage) || isRefused,
      reason: isRefused ? DISMISS_THERE : step?.reason || undefined,
      actions,
    })
  })

  const { text: mark, tone } = scopedAskMark(row)
  const choices =
    connector === 'results'
      ? planned.map(p => (p.is === 'press' && p.isResult ? p.label : null))
      : connector === 'answers'
        ? scopedAskOptions(row)
        : []
  const builtOptions = choices.flatMap((label, idx) => {
    const button = buttons[idx]
    const isRecommended = connector === 'answers' && label === ask.rec
    const reason = isRecommended && ask.recReason ? inlineParts(ask.recReason) : []
    return button && label !== null ? [{ id: `${idx}:${label}`, label, button, body: [], reason }] : []
  })

  const { title, under, isNamedByTitle } = askLines(row, opts?.openLead !== undefined)
  const holdsUp = ask.holdsUp.length > 0 ? `Holds up ${ask.holdsUp.join(', ')}` : ''
  const detail = [ask.pr ? null : ask.context, points ? null : ask.pointLines].filter(Boolean).join('\n')
  const lineUnder = ask.pr ? (under ?? '') : [under, holdsUp].filter(Boolean).join(DOT)

  return {
    id: drawnRow,
    version,
    latestUndo: false,
    next: '',
    previous: '',
    collapse: '',
    kind: ask.kind === 'task' || ask.kind === 'pr' ? ask.kind : 'question',
    title,
    detail,
    context: ask.command ?? row.goal ?? '',
    recommendation: ask.recReason ? `${ask.rec ?? 'Recommended'}: ${ask.recReason}` : '',
    feedback: ask.feedback?.text ?? '',
    feedbackTone: ask.feedback?.tone ?? '',
    hasTree: connector !== null,
    state: 'open',
    mark,
    actions: withoutLocalActions(buttons),
    shownActions: buttons,
    allActions: buttons,
    titleParts: inlineParts(title),
    detailParts: detail ? inlineParts(detail) : [],
    contextParts: ask.command ? commandParts(ask.command) : inlineParts(row.goal ?? ''),
    holdsUpParts: inlineParts(lineUnder),
    comments: [],
    options: builtOptions,
    allOptions: builtOptions,
    replyHint: `Reply to ${row.shortName}…`,
    fileLabel: opts?.own?.fileLabel ?? '',
    fileName: opts?.own?.fileName ?? '',
    ...fromFieldsOf(row, lineUnder, { ...opts, isNamedByTitle }),
    age: scopedAge(ask, now),
    markTone: tone,
    markColor: toneColor(tone),
    waiting: !hasAskResponse(ask),
    running: false,
  }
}

export function findingRowToInboxRow(
  f: ScopedFindingRow,
  catalogId: string,
  actions: Map<string, ScopedActionTarget>,
  now: number,
  opts?: {
    scopeId?: string
    readOnly?: boolean
    expectedDigest?: string
    group?: ScopedGroup
    localHost?: string | null
    own?: OwnRow
  },
): ScopedRow {
  const scopeId = opts?.scopeId ?? catalogId
  const readOnly = Boolean(opts?.readOnly)
  const rowId = f.finding.id
  const rowVersion = f.finding.rowVersion ?? null
  const expectedDigest = opts?.expectedDigest
  const version = scopedVersion(['finding', scopeId, f.sessionKey, rowId, f.finding.at, rowVersion ?? ''])
  const isRemote = f.host !== '' && f.host !== 'local'
  const drawnRow = `scoped:${f.key}`
  const retry = opts?.own?.retry ?? null
  const planned = scopedFindingButtons(f, retry?.press).map(planned => {
    const own = planned.is === 'press' && planned.icon === RETRY_ICON ? retry?.button : undefined
    return makeScopedButton({
      drawnRow,
      scopeId,
      sessionKey: f.sessionKey,
      catalogId,
      rowId,
      version,
      rowVersion,
      drawnAt: f.finding.at,
      expectedDigest,
      press: planned.is === 'press' ? planned.press : { action: 'type', id: rowId, text: '' },
      label: planned.label,
      emphasis: planned.emphasis,
      command: planned.is === 'reply' ? 'reply' : 'press',
      hotkey: planned.hotkey ?? '',
      out: planned.is === 'press' && planned.pending,
      icon: own?.icon,
      disabled: own?.disabled,
      reason: own?.reason || undefined,
      isRemote,
      readOnly,
      actions,
    })
  })
  const target = {
    scopeId,
    sessionKey: f.sessionKey,
    catalogId,
    rowId,
    drawnRow,
    version,
    rowVersion,
    drawnAt: f.finding.at,
    expectedDigest,
    readOnly,
    isRemote,
  }
  const fileButtons = [...(opts?.own?.steps.values() ?? [])].map(button =>
    ownPageButton(button, { action: 'step', id: rowId, step: 0, label: button.label }, target, actions),
  )
  const beforeReply = planned.findIndex(button => button.command === 'reply')
  const buttons = [...planned.slice(0, beforeReply), ...fileButtons, ...planned.slice(beforeReply)]
  const groupInfo = FINDING_GROUPS[f.finding.kind]
  return {
    id: drawnRow,
    version,
    latestUndo: false,
    next: '',
    previous: '',
    collapse: '',
    kind: 'finding',
    title: f.finding.title,
    detail: f.finding.detail ?? '',
    context: '',
    recommendation: '',
    feedback: f.finding.feedback?.text ?? '',
    feedbackTone: f.finding.feedback?.tone ?? '',
    hasTree: false,
    state: 'open',
    mark: groupInfo.mark,
    actions: withoutLocalActions(buttons),
    shownActions: buttons,
    allActions: buttons,
    titleParts: inlineParts(f.finding.title),
    detailParts: f.finding.detail ? inlineParts(f.finding.detail) : [],
    contextParts: [],
    holdsUpParts: [],
    comments: [],
    options: [],
    allOptions: [],
    replyHint: `Reply to ${f.shortName}…`,
    fileLabel: opts?.own?.fileLabel ?? '',
    fileName: opts?.own?.fileName ?? '',
    ...fromFieldsOf(f, '', opts),
    age: scopedAge(f.finding, now),
    markTone: groupInfo.tone,
    markColor: toneColor(groupInfo.tone),
    waiting: !f.finding.hasResponse,
    running: false,
  }
}
