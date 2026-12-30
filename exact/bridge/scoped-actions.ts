import { FINDING_GROUPS } from '../../core/view/help'
import { shortAgo, type RowView } from '../../core/view/rows'
import { scopedWithGoThere } from '../../core/view/go-there'
import { rowFrom, rowFromText } from '../../core/view/scoped-from'
import type { ScopedGroup } from '../../core/view/scoped-groups'
import { prName, prNumberText, prPageOf } from '../../core/domain/forge'
import { createHash } from 'node:crypto'
import { actionId } from '../../core/domain/press-labels'
import type { RowPress } from '../../core/domain/presses'
import { hasAskResponse } from '../../core/domain/responses'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import { openPrLabel, type PrPress } from '../../core/view/pr-press'
import {
  ownRowOf,
  scopedAskButtons,
  scopedAskId,
  scopedAskMark,
  scopedAskOptions,
  scopedConnector,
  scopedFindingButtons,
  scopedPrButtons,
} from '../../core/view/scoped-plan'
import type { Effect } from '../../core/view/press-reducer'
import type { ScopedAskRow, ScopedFindingRow, ScopedView } from '../../core/view/scoped-view'
import type { SessionView } from '../../core/view/session-view'
import type { Result } from '../app.contract'
import { goThereButton, type NamedSessions } from './go-there'
import {
  commandParts,
  inlineParts,
  NO_VIEWER_FILE,
  toneColor,
  withoutLocalActions,
  type AllowedAction,
} from './row-view'

type LocalEffect = Extract<Effect, { kind: 'open' | 'copy' }>

type Inbox = Result<'loadInbox'>
export type ScopedRow = Inbox['asks'][number]
type StatusLine = Inbox['statusRows'][number]
type ScopedButton = ScopedRow['actions'][number]
type ScopedPrLine = Inbox['prLines'][number]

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
    foldOpen: true,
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

const MAX_SCOPED_ACTIONS = 2_000

export type ScopedActionTarget = {
  key: string
  scopeId: string
  sessionKey: SessionKey
  catalogId: string
  press: RowPress | PrPress
  rowId: string
  version: string
  rowVersion: string | null
  /** The drawn row's time, as its summary gives it: a stop's, an ask's or a finding's. */
  drawnAt?: number
  expectedDigest?: string
  readOnly?: boolean
  label: string
  isRemote: boolean
  /** The id of the drawn row, which a press on this device names. */
  drawnRow: string
  localEffects?: LocalEffect[]
  /** The key of the same button on the session's own page, which holds its files and links. */
  sessionButton?: string
}

/** A row on its own session's page: the row as planned there, its steps' buttons by `actionId`, and the file it names. */
export type OwnRow = Pick<ScopedRow, 'fileLabel' | 'fileName'> & {
  row: RowView | null
  steps: ReadonlyMap<string, ScopedButton>
}

type OwnPage = {
  snapshot: Pick<Inbox, 'asks' | 'findings'>
  view: SessionView
  allowed: ReadonlyMap<string, AllowedAction>
}

export function ownRowsOf({ snapshot, view, allowed }: OwnPage): Map<string, OwnRow> {
  return new Map(
    [...snapshot.asks, ...snapshot.findings].map(({ id, allActions, fileLabel, fileName }) => {
      const steps = allActions.flatMap(button => {
        const press = allowed.get(button.key)?.press
        const isStep = press?.action === 'step' || press?.action === 'previews'
        return isStep ? [[actionId(press), button] as const] : []
      })
      return [id, { fileLabel, fileName, row: ownRowOf(view, id), steps: new Map(steps) }]
    }),
  )
}

const actionRegistry = new Map<string, ScopedActionTarget>()

export function registerScopedActions(entries: ReadonlyMap<string, ScopedActionTarget>): void {
  for (const [key, value] of entries) {
    if (actionRegistry.has(key)) actionRegistry.delete(key)
    actionRegistry.set(key, value)
    if (actionRegistry.size > MAX_SCOPED_ACTIONS) {
      const oldest = actionRegistry.keys().next().value
      if (oldest !== undefined) actionRegistry.delete(oldest)
    }
  }
}

export function resolveScopedAction(key: string, scopeId?: string): ScopedActionTarget | undefined {
  const target = actionRegistry.get(key)
  if (!target) return undefined
  if (scopeId !== undefined && target.scopeId !== scopeId) return undefined
  return target
}

function scopedSha256(parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

function scopedVersion(parts: readonly unknown[]): string {
  return `row-sha256-v2:${scopedSha256(parts)}`
}

function makeScopedButton(o: {
  scopeId: string
  sessionKey: SessionKey
  catalogId: string
  rowId: string
  drawnRow: string
  version: string
  rowVersion: string | null
  drawnAt: number
  expectedDigest?: string
  press: RowPress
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
  const key = scopedSha256([o.scopeId, o.sessionKey, o.rowId, o.press, o.version, o.expectedDigest ?? null])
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
    pendingText: o.press.action === 'explain' ? 'Explaining…' : '',
  }
}

type RowTarget = Omit<ScopedActionTarget, 'key' | 'press' | 'label' | 'localEffects' | 'sessionButton'>

/**
 * `button` of a row's own page, which opens or copies on the viewing device. A press on it is prepared from that page as
 * it is then, so a scoped view holds no path.
 */
function ownPageButton(
  button: ScopedButton,
  press: RowPress,
  o: RowTarget,
  actions: Map<string, ScopedActionTarget>,
): ScopedButton {
  const key = scopedSha256([o.scopeId, o.sessionKey, o.rowId, 'session-button', button.key, o.version])
  if (!button.disabled) actions.set(key, { ...o, key, press, label: button.label, sessionButton: button.key })
  return { ...button, key }
}

/** The words of an open row's "From" line, or none. */
function fromTextOf(
  row: ScopedAskRow | ScopedFindingRow,
  { group, localHost }: { group?: ScopedGroup; localHost?: string | null } = {},
): string {
  return group === undefined ? '' : (rowFromText(rowFrom(row, { group, localHost })) ?? '')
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
    localHost?: string | null
    own?: OwnRow
    sessions?: NamedSessions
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
  const item = opts?.own?.row?.item
  const named = item ? (opts?.sessions?.namedBy(row.sessionKey, item) ?? null) : null
  const planned = scopedWithGoThere(scopedAskButtons(row, false, true, opts?.own?.row), named)
  const buttons = planned.map(planned => {
    if (planned.is === 'go-to-ask' && opts?.sessions) return goThereButton(planned, opts.sessions.idOf)
    const press: RowPress = planned.is === 'press' ? planned.press : { action: 'type', id: ask.id, text: '' }
    const step = opts?.own?.steps.get(actionId(press))
    if (step?.command === 'local')
      return { ...ownPageButton(step, press, target, actions), hotkey: planned.hotkey ?? '' }
    return makeScopedButton({
      ...target,
      rowId: press.action === 'resume' ? 'session' : ask.id,
      press,
      label: planned.label,
      emphasis: planned.emphasis,
      command: planned.is === 'reply' ? 'reply' : 'press',
      hotkey: planned.hotkey ?? '',
      out: planned.is === 'press' && planned.pending,
      icon: step?.icon,
      disabled: step?.disabled,
      reason: step?.reason || undefined,
      actions,
    })
  })

  const { text: mark, tone } = scopedAskMark(row)
  const ageText = ask.at > 0 ? shortAgo(Math.max(0, now - ask.at)) : ''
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

  const detail = [ask.context, ask.pointLines].filter(Boolean).join('\n')

  return {
    id: drawnRow,
    version,
    latestUndo: false,
    next: '',
    previous: '',
    collapse: '',
    kind: ask.kind === 'task' ? 'task' : 'question',
    title: ask.title,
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
    titleParts: inlineParts(ask.title),
    detailParts: detail ? inlineParts(detail) : [],
    contextParts: ask.command ? commandParts(ask.command) : inlineParts(row.goal ?? ''),
    holdsUpParts: ask.holdsUp.length > 0 ? inlineParts(`Holds up ${ask.holdsUp.join(', ')}`) : [],
    options: builtOptions,
    allOptions: builtOptions,
    replyHint: `Reply to ${row.shortName}…`,
    fileLabel: opts?.own?.fileLabel ?? '',
    fileName: opts?.own?.fileName ?? '',
    source: fromTextOf(row, opts),
    age: ageText,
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
  const planned = scopedFindingButtons(f).map(planned =>
    makeScopedButton({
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
      isRemote,
      readOnly,
      actions,
    }),
  )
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
    options: [],
    allOptions: [],
    replyHint: `Reply to ${f.shortName}…`,
    fileLabel: opts?.own?.fileLabel ?? '',
    fileName: opts?.own?.fileName ?? '',
    source: fromTextOf(f, opts),
    age: f.finding.at > 0 ? shortAgo(Math.max(0, now - f.finding.at)) : '',
    markTone: groupInfo.tone,
    markColor: toneColor(groupInfo.tone),
    waiting: !f.finding.hasResponse,
    running: false,
  }
}

export function projectScopedPrs(
  scoped: ScopedView,
  idOf: (k: SessionKey) => string,
  actions: Map<string, ScopedActionTarget>,
  opts?: {
    scopeId?: string
    isReadOnly?: (k: SessionKey) => boolean
    expectedDigestOf?: (k: SessionKey, rowId: string) => string | undefined
  },
): ScopedPrLine[] {
  const lines: ScopedPrLine[] = []
  for (const entry of scoped.prs) {
    const { pr, owningSessionKey, owningSessionName, owningHost, alsoMentionedNames } = entry
    const catalogId = idOf(owningSessionKey)
    const scopeId = opts?.scopeId ?? catalogId
    const readOnly = Boolean(opts?.isReadOnly?.(owningSessionKey))
    const rowId = `pr:${pr.ref}`
    const expectedDigest = opts?.expectedDigestOf?.(owningSessionKey, rowId)
    const version = scopedVersion(['pr', scopeId, owningSessionKey, pr.ref, pr.updatedAt, pr.headSha ?? ''])
    const href = prPageOf(pr.url, pr.ref, ['https:'])
    const isRemote = owningHost !== '' && owningHost !== 'local'
    const openKey = scopedSha256([scopeId, owningSessionKey, rowId, 'pr-open', version])
    const localEffects: LocalEffect[] | undefined = href
      ? [{ kind: 'open', target: href, name: prName(pr.ref, pr.number) }]
      : undefined

    if (localEffects) {
      actions.set(openKey, {
        key: openKey,
        drawnRow: rowId,
        scopeId,
        sessionKey: owningSessionKey,
        catalogId,
        press: { action: 'pr-open', ref: pr.ref },
        rowId,
        version,
        rowVersion: null,
        expectedDigest,
        readOnly,
        label: openPrLabel(pr.ref),
        isRemote,
        localEffects,
      })
    }

    const controls: ScopedPrLine['controls'] = scopedPrButtons(entry, Boolean(href)).flatMap(
      (planned): ScopedPrLine['controls'] => {
        if (planned.is !== 'press') return []
        const { press } = planned
        if (press.action === 'pr-open')
          return [
            {
              command: 'local' as const,
              label: planned.label,
              href,
              key: openKey,
              row: rowId,
              emphasis: planned.emphasis,
              out: false,
              disabled: false,
              primary: planned.emphasis === 'primary',
              version,
              scope: 'block' as const,
              hotkey: planned.hotkey ?? '',
              icon: '',
              pendingText: 'Opening PR…',
            },
          ]
        const dismissKey = scopedSha256([scopeId, owningSessionKey, rowId, 'pr-dismiss', version])
        if (!readOnly) {
          actions.set(dismissKey, {
            key: dismissKey,
            drawnRow: rowId,
            scopeId,
            sessionKey: owningSessionKey,
            catalogId,
            press,
            rowId,
            version,
            rowVersion: null,
            expectedDigest,
            readOnly,
            label: planned.label,
            isRemote,
          })
        }
        return [
          {
            command: 'press' as const,
            label: planned.label,
            href: '',
            key: dismissKey,
            row: rowId,
            emphasis: planned.emphasis,
            out: false,
            disabled: readOnly,
            primary: false,
            version,
            scope: 'block' as const,
            hotkey: planned.hotkey ?? '',
            icon: '',
            pendingText: '',
          },
        ]
      },
    )

    const owner = sessionDisplayName(owningSessionName)
    const extra =
      alsoMentionedNames.length > 0
        ? ` · Also mentioned in ${alsoMentionedNames.map(name => sessionDisplayName(name)).join(', ')}`
        : ''
    lines.push({
      id: rowId,
      latestUndo: false,
      version,
      waiting: pr.tone !== 'notice',
      next: '',
      previous: '',
      openDetail: '',
      collapse: '',
      title: pr.title,
      kind: 'block',
      number: prNumberText(pr.ref, pr.number),
      isFirstBlock: lines.length === 0,
      detail: `${owner} · ${pr.status}${extra}`,
      unlisted: '',
      age: '',
      quote: [],
      reply: [],
      mark: '',
      color: toneColor(pr.tone === 'error' ? 'error' : pr.tone === 'warning' ? 'needsYou' : 'done'),
      running: false,
      folded: false,
      href,
      feedback: '',
      failed: false,
      controls,
    })
  }
  return lines
}
