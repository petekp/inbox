import { createHash } from 'node:crypto'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { SessionKey } from '../../core/domain/session-tree'
import type { Effect } from '../../core/view/press-reducer'
import type { PrPress } from '../../core/view/pr-press'
import type { Result } from '../app.contract'

type ScopedButton = Result<'loadInbox'>['asks'][number]['actions'][number]
export type LocalEffect = Extract<Effect, { kind: 'open' | 'copy' }>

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
  /** What the press checks besides its row's version. */
  checks?: Precondition[]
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

export function scopedSha256(parts: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

export function scopedVersion(parts: readonly unknown[]): string {
  return `row-sha256-v2:${scopedSha256(parts)}`
}

export type RowTarget = Omit<ScopedActionTarget, 'key' | 'press' | 'label' | 'localEffects' | 'sessionButton'>

/**
 * The key, in a scoped view, of a button of a row's own page that opens or copies on the viewing device. A press on it is
 * prepared from that page as it is then, so a scoped view holds no path.
 */
export function ownPageKey(
  button: Pick<ScopedButton, 'key' | 'label'>,
  press: RowPress,
  o: RowTarget,
  actions: Map<string, ScopedActionTarget>,
): string {
  const key = scopedSha256([o.scopeId, o.sessionKey, o.rowId, 'session-button', button.key, o.version])
  actions.set(key, { ...o, key, press, label: button.label, sessionButton: button.key })

  return key
}
