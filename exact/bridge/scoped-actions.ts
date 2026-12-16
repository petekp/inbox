import { scopedSubLineage, type ScopedGroup } from '../../core/view/scoped-groups'
import { prName, prNumberText, prPageOf } from '../../core/domain/forge'
import { createHash } from 'node:crypto'
import type { RowPress } from '../../core/domain/presses'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import { openPrLabel, type PrPress } from '../../core/view/pr-press'
import {
  scopedAskButtons,
  scopedAskId,
  scopedAskMark,
  scopedAskOptions,
  scopedFindingButtons,
  scopedPrButtons,
} from '../../core/view/scoped-plan'
import type { Effect } from '../../core/view/press-reducer'
import { scopedRowOrigin, type ScopedAskRow, type ScopedFindingRow, type ScopedView } from '../../core/view/scoped-view'
import type { Result } from '../app.contract'
import { toneColor } from './row-view'

type LocalEffect = Extract<Effect, { kind: 'open' | 'copy' }>

type Inbox = Result<'loadInbox'>
export type ScopedRow = Inbox['asks'][number]
type StatusLine = Inbox['statusRows'][number]
type ScopedButton = ScopedRow['actions'][number]
type ScopedPrLine = Inbox['prLines'][number]

export function linkRowNeighbors(rows: ScopedRow[]): void {
  if (rows.length === 0) return
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.next = rows[(i + 1) % rows.length]!.id
    rows[i]!.previous = rows[(i - 1 + rows.length) % rows.length]!.id
  }
}

export function makeStatusLine(id: string, title: string, values: Partial<StatusLine> = {}): StatusLine {
  return {
    id,
    seen: [],
    kind: 'milestone',
    title,
    detail: '',
    was: '',
    mark: '',
    color: toneColor(null),
    bold: false,
    isMutedName: false,
    level: 'plain',
    isPartTitle: false,
    depth: 0,
    stall: '',
    merged: '',
    branch: '',
    running: false,
    padTop: 4,
    padBottom: 4,
    spaceAbove: 0,
    inset: 0,
    pathClear: 0,
    pathLine: '',
    pathAbove: '',
    jointArm: '',
    jointBeside: '',
    hasChildren: false,
    foldCount: 0,
    foldOpen: true,
    actions: [],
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
  localEffects?: LocalEffect[]
  projectFolder?: string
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
    reason: o.reason ?? (blockedReadOnly ? 'This session is read-only.' : ''),
    command: o.command,
    icon: '',
    hotkey: o.hotkey ?? '',
    pendingText: o.press.action === 'explain' ? 'Explaining…' : '',
  }
}

function scopedAttribution(
  row: ScopedAskRow | ScopedFindingRow,
  opts?: { group?: ScopedGroup; localHost?: string | null },
): string {
  const sub = scopedSubLineage(row, opts?.group)
  const origin = scopedRowOrigin(row.host, 'agent' in row ? row.agent : null, opts?.localHost)
  const parts: string[] = []
  if (sub.length > 0) parts.push(sub.join(' › '))
  if (origin) parts.push(origin)
  return parts.join(' · ')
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
  },
): ScopedRow {
  const ask = row.ask
  const scopeId = opts?.scopeId ?? catalogId
  const readOnly = Boolean(opts?.readOnly)
  const rowVersion = ask.rowVersion ?? null
  const expectedDigest = opts?.expectedDigest
  const version = scopedVersion(['row', scopeId, row.sessionKey, ask.id, ask.at, rowVersion ?? ''])
  const isRemote = row.host !== '' && row.host !== 'local'
  const orderedOptions = ask.kind === 'stop' ? [] : scopedAskOptions(row)
  const buttons = scopedAskButtons(row, false).map(planned =>
    makeScopedButton({
      scopeId,
      sessionKey: row.sessionKey,
      catalogId,
      rowId: planned.is === 'press' && planned.press.action === 'resume' ? 'session' : ask.id,
      version,
      rowVersion,
      drawnAt: ask.at,
      expectedDigest,
      press: planned.is === 'press' ? planned.press : { action: 'type', id: ask.id, text: '' },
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
  const optionButtons = buttons.slice(0, orderedOptions.length)

  const { text: mark, tone } = scopedAskMark(row)
  const sourceAttribution = scopedAttribution(row, opts)
  const ageSeconds = Math.max(0, Math.floor((now - ask.at) / 1000))
  const ageText = ageSeconds < 60 ? `${ageSeconds}s` : `${Math.floor(ageSeconds / 60)}m`
  const builtOptions = orderedOptions.map((opt, idx) => ({
    id: `${idx}:${opt}`,
    label: opt,
    button: optionButtons[idx]!,
    body: [],
    reason:
      opt === ask.rec && ask.recReason
        ? [{ id: '0', text: ask.recReason, bold: false, italic: false, code: false, strike: false, href: '' }]
        : [],
  }))

  return {
    id: scopedAskId(row),
    version,
    latestUndo: false,
    next: '',
    previous: '',
    collapse: '',
    kind: ask.kind === 'task' ? 'task' : 'question',
    title: ask.title,
    detail: ask.context ?? '',
    context: sourceAttribution,
    recommendation: ask.recReason ? `${ask.rec ?? 'Recommended'}: ${ask.recReason}` : '',
    feedback: ask.feedback?.text ?? '',
    feedbackTone: ask.feedback?.tone ?? '',
    hasTree: ask.options.length > 0 || Boolean(ask.context) || Boolean(ask.recReason),
    state: 'open',
    mark,
    actions: buttons,
    shownActions: buttons,
    allActions: buttons,
    titleParts: [{ id: '0', text: ask.title, bold: false, italic: false, code: false, strike: false, href: '' }],
    detailParts: ask.context
      ? [{ id: '0', text: ask.context, bold: false, italic: false, code: false, strike: false, href: '' }]
      : [],
    contextParts: sourceAttribution
      ? [{ id: '0', text: sourceAttribution, bold: false, italic: false, code: false, strike: false, href: '' }]
      : [],
    holdsUpParts:
      ask.holdsUp.length > 0
        ? [
            {
              id: '0',
              text: `Holds up ${ask.holdsUp.join(', ')}`,
              bold: false,
              italic: false,
              code: false,
              strike: false,
              href: '',
            },
          ]
        : [],
    earlierParts: [],
    options: builtOptions,
    allOptions: builtOptions,
    replyHint: `Reply to ${sessionDisplayName(row.sessionName)}…`,
    fileLabel: '',
    fileName: '',
    age: ageText,
    markTone: tone,
    markColor: toneColor(tone),
    waiting: true,
    running: false,
  } as unknown as ScopedRow
}

export function findingRowToInboxRow(
  f: ScopedFindingRow,
  catalogId: string,
  actions: Map<string, ScopedActionTarget>,
  opts?: {
    scopeId?: string
    readOnly?: boolean
    expectedDigest?: string
    group?: ScopedGroup
    localHost?: string | null
  },
): ScopedRow {
  const scopeId = opts?.scopeId ?? catalogId
  const readOnly = Boolean(opts?.readOnly)
  const rowId = f.finding.id
  const rowVersion = f.finding.rowVersion ?? null
  const expectedDigest = opts?.expectedDigest
  const version = scopedVersion(['finding', scopeId, f.sessionKey, rowId, f.finding.at, rowVersion ?? ''])
  const isRemote = f.host !== '' && f.host !== 'local'
  const buttons = scopedFindingButtons(f, false).map(planned =>
    makeScopedButton({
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
  const sourceText = scopedAttribution(f, opts)
  return {
    id: `scoped:${f.key}`,
    version,
    latestUndo: false,
    next: '',
    previous: '',
    collapse: '',
    kind: 'finding',
    title: f.finding.title,
    detail: f.finding.detail ?? '',
    context: sourceText,
    recommendation: '',
    feedback: f.finding.feedback?.text ?? '',
    feedbackTone: f.finding.feedback?.tone ?? '',
    hasTree: false,
    state: 'open',
    mark: '◆',
    actions: buttons,
    shownActions: buttons,
    allActions: buttons,
    titleParts: [{ id: '0', text: f.finding.title, bold: false, italic: false, code: false, strike: false, href: '' }],
    detailParts: f.finding.detail
      ? [{ id: '0', text: f.finding.detail, bold: false, italic: false, code: false, strike: false, href: '' }]
      : [],
    contextParts: sourceText
      ? [{ id: '0', text: sourceText, bold: false, italic: false, code: false, strike: false, href: '' }]
      : [],
    holdsUpParts: [],
    earlierParts: [],
    options: [],
    allOptions: [],
    replyHint: `Reply to ${sessionDisplayName(f.sessionName)}…`,
    fileLabel: '',
    fileName: '',
    age: '',
    markTone: 'findings',
    markColor: toneColor('findings'),
    waiting: true,
    running: false,
  } as unknown as ScopedRow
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

    const extra = alsoMentionedNames.length > 0 ? ` · Also mentioned in ${alsoMentionedNames.join(', ')}` : ''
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
      detail: `${owningSessionName} · ${pr.status}${extra}`,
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
