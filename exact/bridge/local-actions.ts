import { pressRowId } from '../../core/view/pr-press'
import { isRemoteRowDigest } from '../../core/remote/remote-commands'
import { snapshotArtifact } from './artifacts'
import { currentView } from './view'
import { selectedBinding } from './catalog'
import { bridgeLocalProvider } from './local-sessions'
import { isScopeId } from '../view-limits'
import { resolveScopedAction } from './scoped-view'
import type { Effect } from '../../core/view/press-reducer'
import type { HostBinding } from './binding'
import type { Result } from '../app.contract'

type Work = Omit<Result<'prepareLocal'>, 'sequence'>
type Request = { session: string; key: string; operation: string; row: string; version: string }

function requestOf(value: unknown): Request {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid local action.')
  const v = value as Record<string, unknown>
  const knownFields = Object.keys(v).every(key => ['session', 'key', 'operation', 'row', 'version'].includes(key))
  const validIdentity =
    typeof v.session === 'string' &&
    (/^[a-f0-9]{64}$/.test(v.session) || isScopeId(v.session)) &&
    typeof v.key === 'string' &&
    /^[a-f0-9]{64}$/.test(v.key) &&
    typeof v.operation === 'string' &&
    /^[a-f0-9]{32}$/.test(v.operation) &&
    typeof v.row === 'string' &&
    v.row.length <= 1400 &&
    typeof v.version === 'string' &&
    isRemoteRowDigest(v.version)
  if (!knownFields || !validIdentity) throw new Error('Invalid local action identity.')
  return v as Request
}

const CHANGED = 'This item changed. Refresh before opening or copying it.'

type LocalAction = {
  effects: readonly Exclude<Effect, { kind: 'send' }>[]
  /** Where the action's files are, or null when it opens none. */
  files: { binding: HostBinding; projectFolder: string | null } | null
}

/** A button on a session's own page, as that page is now. */
async function sessionAction(id: string, key: string, row: string, version: string | undefined): Promise<LocalAction> {
  const binding = await selectedBinding(id)
  const current = await currentView(0, binding, true)
  const allowed = current?.allowed.get(key)
  const isDrawnRow =
    allowed && pressRowId(allowed.press) === row && version !== undefined && current?.versions.get(row) === version
  if (!current || !isDrawnRow || allowed.disabled || !allowed.localEffects) throw new Error(CHANGED)
  return { effects: allowed.localEffects, files: { binding, projectFolder: current.projectFolder } }
}

async function requestedAction(request: Request): Promise<LocalAction> {
  const isScopedView =
    isScopeId(request.session) || (await bridgeLocalProvider.findByCatalogId(request.session)) !== undefined
  if (!isScopedView) return sessionAction(request.session, request.key, request.row, request.version)
  const target = resolveScopedAction(request.key, request.session)
  if (!target || target.drawnRow !== request.row || target.version !== request.version) throw new Error(CHANGED)
  if (target.sessionButton !== undefined)
    return sessionAction(target.catalogId, target.sessionButton, target.rowId, target.expectedDigest)
  if (!target.localEffects) throw new Error(CHANGED)
  return { effects: target.localEffects, files: null }
}

export async function prepareLocal(value: unknown): Promise<Work> {
  const request = requestOf(value)
  const action = await requestedAction(request)
  const effects: Work['effects'] = []
  for (const effect of action.effects) {
    if (effect.kind === 'copy') {
      if (Buffer.byteLength(effect.text) > 1024 * 1024) throw new Error('This text is too large to copy here.')
      effects.push({ kind: 'copy', value: effect.text, name: effect.name, isCommand: effect.isCommand })
    } else if (effect.kind === 'open') {
      if (!/^https:/i.test(effect.target)) {
        if (!action.files) throw new Error('This file must be opened on the agent’s computer.')
        const value = await snapshotArtifact(action.files.binding, effect.target, action.files.projectFolder)
        effects.push({ kind: 'open', value, name: effect.name, isCommand: false })
        continue
      }
      const url = new URL(effect.target)
      if (url.protocol !== 'https:' || url.username || url.password)
        throw new Error('This link must be opened on the agent’s computer.')
      effects.push({ kind: 'open', value: url.href, name: effect.name, isCommand: false })
    } else throw new Error('This action must run on the agent’s computer.')
  }
  if (effects.length === 0) throw new Error('This action has no local effect.')
  return {
    ok: true,
    error: '',
    id: request.operation,
    session: request.session,
    row: request.row,
    version: request.version,
    effects,
  }
}
