import { createHash } from 'node:crypto'
import type { RowPress } from '../../core/domain/presses'
import type { SessionKey } from '../../core/domain/session-tree'
import type { PrPress } from '../../core/view/pr-press'
import { actionLabel } from '../../core/view/rows'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import type { Result } from '../app.contract'
import { toneColor } from './row-view'
import type { LocalEffect } from './row-view'

type Inbox = Result<'loadInbox'>
export type ScopedRow = Inbox['asks'][number]
type ScopedButton = ScopedRow['actions'][number]
type ScopedPrLine = Inbox['prLines'][number]

const MAX_SCOPED_ACTIONS = 2_000

export type ScopedActionTarget = {
  key: string
  sessionKey: SessionKey
  catalogId: string
  press: RowPress | PrPress
  rowId: string
  version: string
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

export function resolveScopedAction(key: string): ScopedActionTarget | undefined {
  return actionRegistry.get(key)
}

export function scopedSha256(parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

function safeHttps(text: string): string {
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}

export function makeScopedButton(o: {
  sessionKey: SessionKey
  catalogId: string
  rowId: string
  version: string
  press: RowPress
  label: string
  emphasis: ScopedButton['emphasis']
  command: ScopedButton['command']
  isRemote: boolean
  actions: Map<string, ScopedActionTarget>
  disabled?: boolean
  reason?: string
}): ScopedButton {
  const key = scopedSha256([o.sessionKey, o.rowId, o.press])
  const disabled = Boolean(o.disabled)
  if (!disabled) {
    o.actions.set(key, {
      key,
      sessionKey: o.sessionKey,
      catalogId: o.catalogId,
      press: o.press,
      rowId: o.rowId,
      version: o.version,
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
    reason: o.reason ?? '',
    command: o.command,
    icon: '',
    hotkey: '',
    pendingText: '',
  }
}

export function askRowToInboxRow(
  row: ScopedAskRow,
  catalogId: string,
  actions: Map<string, ScopedActionTarget>,
  now: number,
): ScopedRow {
  const ask = row.ask
  const version = scopedSha256(['row', row.sessionKey, ask.id, ask.at])
  const isRemote = row.host !== '' && row.host !== 'local'
  const buttons: ScopedButton[] = []

  if (ask.kind === 'stop') {
    if (ask.actions.includes('Resume')) {
      buttons.push(
        makeScopedButton({
          sessionKey: row.sessionKey,
          catalogId,
          rowId: 'session',
          version,
          press: { action: 'resume', id: 'session' },
          label: 'Resume',
          emphasis: 'primary',
          command: 'press',
          isRemote,
          actions,
        }),
      )
    }
  } else {
    const orderedOptions =
      ask.rec && ask.options.includes(ask.rec) ? [ask.rec, ...ask.options.filter(o => o !== ask.rec)] : [...ask.options]
    for (const opt of orderedOptions) {
      const isPrimary = opt === ask.rec
      buttons.push(
        makeScopedButton({
          sessionKey: row.sessionKey,
          catalogId,
          rowId: ask.id,
          version,
          press: { action: 'answer', id: ask.id, option: opt },
          label: actionLabel({ label: opt, isPrimary }),
          emphasis: isPrimary ? 'primary' : 'normal',
          command: 'press',
          isRemote,
          actions,
        }),
      )
    }
    if (orderedOptions.length === 0 && ask.kind === 'task') {
      buttons.push(
        makeScopedButton({
          sessionKey: row.sessionKey,
          catalogId,
          rowId: ask.id,
          version,
          press: { action: 'done', id: ask.id },
          label: 'Done',
          emphasis: 'primary',
          command: 'press',
          isRemote,
          actions,
        }),
      )
    }
    if (ask.kind !== 'dialog' && ask.kind !== 'permission') {
      buttons.push(
        makeScopedButton({
          sessionKey: row.sessionKey,
          catalogId,
          rowId: ask.id,
          version,
          press: { action: 'dismiss', id: ask.id },
          label: 'Dismiss',
          emphasis: 'quiet',
          command: 'press',
          isRemote,
          actions,
        }),
      )
    }
    buttons.push(
      makeScopedButton({
        sessionKey: row.sessionKey,
        catalogId,
        rowId: ask.id,
        version,
        press: { action: 'type', id: ask.id, text: '' },
        label: 'Reply',
        emphasis: 'quiet',
        command: 'reply',
        isRemote,
        actions,
      }),
    )
  }

  const tone = ask.kind === 'stop' || ask.kind === 'permission' ? 'error' : ask.kind === 'task' ? 'tasks' : 'needsYou'
  const mark = ask.kind === 'stop' || ask.kind === 'permission' ? '!' : ask.kind === 'task' ? '□' : '?'
  const sourceAttribution = `${row.sessionName} · ${row.host}`
  const ageSeconds = Math.max(0, Math.floor((now - ask.at) / 1000))
  const ageText = ageSeconds < 60 ? `${ageSeconds}s` : `${Math.floor(ageSeconds / 60)}m`
  const builtOptions = ask.options.map((opt, idx) => ({
    id: `${idx}:${opt}`,
    label: opt,
    button: buttons.find(b => b.label.startsWith(opt)) ?? buttons[idx]!,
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
    contextParts: [
      { id: '0', text: sourceAttribution, bold: false, italic: false, code: false, strike: false, href: '' },
    ],
    holdsUpParts: ask.holdsUp
      ? [{ id: '0', text: `Holds up ${ask.holdsUp}`, bold: false, italic: false, code: false, strike: false, href: '' }]
      : [],
    earlierParts: [],
    options: builtOptions,
    allOptions: builtOptions,
    replyHint: `Reply to ${row.sessionName}…`,
    fileLabel: '',
    fileName: '',
    age: ageText,
    markTone: tone,
    markColor: toneColor(tone),
    waiting: true,
    running: false,
  } as unknown as ScopedRow
}

export function projectScopedPrs(
  scoped: ScopedView,
  idOf: (k: SessionKey) => string,
  actions: Map<string, ScopedActionTarget>,
): ScopedPrLine[] {
  const lines: ScopedPrLine[] = []
  for (const entry of scoped.prs) {
    const { pr, owningSessionKey, owningSessionName, owningHost, alsoMentionedNames } = entry
    const catalogId = idOf(owningSessionKey)
    const rowId = `pr:${pr.ref}`
    const version = scopedSha256(['pr', owningSessionKey, pr.ref, pr.updatedAt, pr.headSha ?? ''])
    const refMatch = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(pr.ref)
    const href = refMatch ? safeHttps(`https://github.com/${refMatch[1]}/pull/${refMatch[2]}`) : ''
    const isRemote = owningHost !== '' && owningHost !== 'local'
    const openKey = scopedSha256([owningSessionKey, rowId, 'pr-open'])
    const localEffects: LocalEffect[] | undefined = href
      ? [{ kind: 'open', target: href, name: 'PR page' } as unknown as LocalEffect]
      : undefined

    if (localEffects) {
      actions.set(openKey, {
        key: openKey,
        sessionKey: owningSessionKey,
        catalogId,
        press: { action: 'pr-open', ref: pr.ref },
        rowId,
        version,
        label: 'Open PR',
        isRemote,
        localEffects,
      })
    }

    const controls: ScopedPrLine['controls'] = [
      {
        command: 'local',
        label: 'Open PR',
        href,
        key: openKey,
        row: rowId,
        emphasis: 'primary',
        out: false,
        disabled: !href,
        reason: href ? '' : 'No pull request URL available.',
        primary: true,
        version,
        scope: 'block',
        hotkey: 'o',
        icon: '',
        pendingText: href ? 'Opening PR…' : '',
      } as ScopedPrLine['controls'][number],
    ]

    if (alsoMentionedNames.length > 0 || owningSessionName) {
      const dismissKey = scopedSha256([owningSessionKey, rowId, 'pr-dismiss'])
      actions.set(dismissKey, {
        key: dismissKey,
        sessionKey: owningSessionKey,
        catalogId,
        press: { action: 'pr-dismiss', ref: pr.ref },
        rowId,
        version,
        label: 'Dismiss',
        isRemote,
      })
      controls.push({
        command: 'press',
        label: 'Dismiss',
        href: '',
        key: dismissKey,
        row: rowId,
        emphasis: 'quiet',
        out: false,
        disabled: false,
        reason: '',
        primary: false,
        version,
        scope: 'block',
        hotkey: 'd',
        icon: '',
        pendingText: '',
      } as ScopedPrLine['controls'][number])
    }

    const extra = alsoMentionedNames.length > 0 ? ` · Also mentioned in ${alsoMentionedNames.join(', ')}` : ''
    lines.push({
      id: `scoped:${owningSessionKey}/pr:${pr.ref}`,
      latestUndo: false,
      version,
      waiting: pr.tone !== 'notice',
      next: '',
      previous: '',
      openDetail: '',
      collapse: '',
      title: pr.title,
      kind: 'block',
      number: `#${pr.number}`,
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
