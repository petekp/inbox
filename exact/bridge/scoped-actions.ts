import { prNumberText } from '../../core/domain/forge'
import { createHash } from 'node:crypto'
import type { RowPress } from '../../core/domain/presses'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import { openPrLabel, type PrPress } from '../../core/view/pr-press'
import { actionLabel } from '../../core/view/rows'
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
    pathLine: '',
    jointArm: '',
    jointBeside: '',
    hasChildren: false,
    foldCount: 0,
    foldOpen: true,
    actions: [],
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

function safeHttps(text: string): string {
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}

function makeScopedButton(o: {
  scopeId: string
  sessionKey: SessionKey
  catalogId: string
  rowId: string
  version: string
  rowVersion: string | null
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
}): ScopedButton {
  const key = scopedSha256([o.scopeId, o.sessionKey, o.rowId, o.press])
  const blockedReadOnly = Boolean(o.readOnly) && o.command !== 'local'
  const disabled = Boolean(o.disabled) || blockedReadOnly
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
    out: false,
    disabled,
    input: o.press.action === 'type',
    reason: o.reason ?? (blockedReadOnly ? 'This session is read-only.' : ''),
    command: o.command,
    icon: '',
    hotkey: '',
    pendingText: '',
  }
}

function scopedAttribution(
  lineage: readonly string[],
  sessionName: string,
  host: string,
  agent?: string | null,
  opts?: { groupTitle?: string; urgent?: boolean; localHost?: string | null },
): string {
  const full = [...lineage, sessionName].map(n => sessionDisplayName(n))
  const sub = !opts?.urgent && opts?.groupTitle && full[0] === opts.groupTitle ? full.slice(1) : full
  const origin = scopedRowOrigin(host, agent, opts?.localHost)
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
    groupTitle?: string
    urgent?: boolean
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
  const buttons: ScopedButton[] = []
  const optionButtons: ScopedButton[] = []
  let orderedOptions: string[] = []

  if (ask.kind === 'stop') {
    if (ask.actions.includes('Resume')) {
      buttons.push(
        makeScopedButton({
          scopeId,
          sessionKey: row.sessionKey,
          catalogId,
          rowId: 'session',
          version,
          rowVersion,
          expectedDigest,
          press: { action: 'resume', id: 'session' },
          label: 'Resume',
          emphasis: 'primary',
          command: 'press',
          isRemote,
          readOnly,
          actions,
        }),
      )
    }
  } else {
    orderedOptions =
      ask.rec && ask.options.includes(ask.rec) ? [ask.rec, ...ask.options.filter(o => o !== ask.rec)] : [...ask.options]
    for (const opt of orderedOptions) {
      const isPrimary = opt === ask.rec
      const btn = makeScopedButton({
        scopeId,
        sessionKey: row.sessionKey,
        catalogId,
        rowId: ask.id,
        version,
        rowVersion,
        expectedDigest,
        press: { action: 'answer', id: ask.id, option: opt },
        label: actionLabel({ label: opt, isPrimary }),
        emphasis: isPrimary ? 'primary' : 'normal',
        command: 'press',
        isRemote,
        readOnly,
        actions,
      })
      buttons.push(btn)
      optionButtons.push(btn)
    }
    if (orderedOptions.length === 0 && ask.kind === 'task') {
      buttons.push(
        makeScopedButton({
          scopeId,
          sessionKey: row.sessionKey,
          catalogId,
          rowId: ask.id,
          version,
          rowVersion,
          expectedDigest,
          press: { action: 'done', id: ask.id },
          label: 'Done',
          emphasis: 'primary',
          command: 'press',
          isRemote,
          readOnly,
          actions,
        }),
      )
    }
    if (ask.kind !== 'dialog' && ask.kind !== 'permission') {
      buttons.push(
        makeScopedButton({
          scopeId,
          sessionKey: row.sessionKey,
          catalogId,
          rowId: ask.id,
          version,
          rowVersion,
          expectedDigest,
          press: { action: 'dismiss', id: ask.id },
          label: 'Dismiss',
          emphasis: 'quiet',
          command: 'press',
          isRemote,
          readOnly,
          actions,
        }),
      )
      buttons.push(
        makeScopedButton({
          scopeId,
          sessionKey: row.sessionKey,
          catalogId,
          rowId: ask.id,
          version,
          rowVersion,
          expectedDigest,
          press: { action: 'type', id: ask.id, text: '' },
          label: 'Reply',
          emphasis: orderedOptions.length === 0 && ask.kind !== 'task' ? 'primary' : 'quiet',
          command: 'reply',
          isRemote,
          readOnly,
          actions,
        }),
      )
    }
  }

  const tone = ask.kind === 'stop' || ask.kind === 'permission' ? 'error' : ask.kind === 'task' ? 'tasks' : 'needsYou'
  const mark = ask.kind === 'stop' || ask.kind === 'permission' ? '!' : ask.kind === 'task' ? '□' : '?'
  const sourceAttribution = scopedAttribution(row.lineage, row.sessionName, row.host, row.agent, opts)
  const ageSeconds = Math.max(0, Math.floor((now - ask.at) / 1000))
  const ageText = ageSeconds < 60 ? `${ageSeconds}s` : `${Math.floor(ageSeconds / 60)}m`
  const builtOptions = orderedOptions.map((opt, idx) => ({
    id: `${idx}:${opt}`,
    label: opt,
    button: optionButtons[idx]!,
    body: [],
    reason: [],
  }))

  return {
    id: `scoped:${row.key}`,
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
    feedback: '',
    feedbackTone: '',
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
    groupTitle?: string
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
  const buttons = [
    makeScopedButton({
      scopeId,
      sessionKey: f.sessionKey,
      catalogId,
      rowId,
      version,
      rowVersion,
      expectedDigest,
      press: { action: 'address', id: rowId },
      label: 'Fix',
      emphasis: 'primary',
      command: 'press',
      isRemote,
      readOnly,
      actions,
    }),
    makeScopedButton({
      scopeId,
      sessionKey: f.sessionKey,
      catalogId,
      rowId,
      version,
      rowVersion,
      expectedDigest,
      press: { action: 'type', id: rowId, text: '' },
      label: 'Reply',
      emphasis: 'quiet',
      command: 'reply',
      isRemote,
      readOnly,
      actions,
    }),
    makeScopedButton({
      scopeId,
      sessionKey: f.sessionKey,
      catalogId,
      rowId,
      version,
      rowVersion,
      expectedDigest,
      press: { action: 'dismiss', id: rowId },
      label: 'Dismiss',
      emphasis: 'quiet',
      command: 'press',
      isRemote,
      readOnly,
      actions,
    }),
  ]
  const sourceText = scopedAttribution(f.lineage, f.sessionName, f.host, null, opts)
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
    feedback: '',
    feedbackTone: '',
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
    const refMatch = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(pr.ref)
    const href = refMatch ? safeHttps(`https://github.com/${refMatch[1]}/pull/${refMatch[2]}`) : ''
    const isRemote = owningHost !== '' && owningHost !== 'local'
    const openKey = scopedSha256([scopeId, owningSessionKey, rowId, 'pr-open'])
    const localEffects: LocalEffect[] | undefined = href ? [{ kind: 'open', target: href, name: 'PR page' }] : undefined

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

    const controls: ScopedPrLine['controls'] = [
      {
        command: 'local',
        label: openPrLabel(pr.ref),
        href,
        key: openKey,
        row: rowId,
        emphasis: 'primary',
        out: false,
        disabled: !href,
        primary: true,
        version,
        scope: 'block',
        hotkey: 'o',
        icon: '',
        pendingText: href ? 'Opening PR…' : '',
      },
    ]

    if (alsoMentionedNames.length > 0 || owningSessionName) {
      const dismissKey = scopedSha256([scopeId, owningSessionKey, rowId, 'pr-dismiss'])
      if (!readOnly) {
        actions.set(dismissKey, {
          key: dismissKey,
          scopeId,
          sessionKey: owningSessionKey,
          catalogId,
          press: { action: 'pr-dismiss', ref: pr.ref },
          rowId,
          version,
          rowVersion: null,
          expectedDigest,
          readOnly,
          label: 'Dismiss',
          isRemote,
        })
      }
      controls.push({
        command: 'press',
        label: 'Dismiss',
        href: '',
        key: dismissKey,
        row: rowId,
        emphasis: 'quiet',
        out: false,
        disabled: readOnly,
        primary: false,
        version,
        scope: 'block',
        hotkey: 'd',
        icon: '',
        pendingText: '',
      })
    }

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
