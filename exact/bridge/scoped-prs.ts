import { prName, prNumberText, prPageOf } from '../../core/domain/forge'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import { openPrLabel } from '../../core/view/pr-press'
import { scopedPrButtons } from '../../core/view/scoped-plan'
import type { ScopedView } from '../../core/view/scoped-view'
import type { Result } from '../app.contract'
import { toneColor } from './row-view'
import { scopedSha256, scopedVersion, type LocalEffect, type ScopedActionTarget } from './scoped-actions'

type ScopedPrLine = Result<'loadInbox'>['prLines'][number]

/** The lines of the PRs tab on a page of several sessions. */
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
