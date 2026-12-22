import { VIEW_SCHEMA } from './wire-schema'

export const VIEW_REQUEST_BYTES = 64 * 1024
export const VIEW_ENTRY_LIMIT = 256
export const SCOPE_ALL_ID = 'scope:all'

const SCOPE_FLEET_RE = /^scope:fleet:([a-f0-9]{64})$/

export function isScopeId(id: string): boolean {
  return id === SCOPE_ALL_ID || SCOPE_FLEET_RE.test(id)
}

export function fleetScopeId(catalogId: string): string {
  return `scope:fleet:${catalogId}`
}

export function isExactSessionOrScopeId(id: string): boolean {
  return /^[a-f0-9]{64}$/.test(id) || isScopeId(id)
}

type Preferences = {
  folds: string[]
  earlier?: string[]
  collapsed: string[]
  collapses: { id: string; value: string }[]
}

export function viewLimitError(preferences: Preferences): string {
  const earlier = preferences.earlier ?? []
  const ids = [
    ...preferences.folds,
    ...earlier,
    ...preferences.collapsed,
    ...preferences.collapses.map(entry => entry.id),
  ]
  const tooMany = [preferences.folds, earlier, preferences.collapsed, preferences.collapses].some(
    list => list.length > VIEW_ENTRY_LIMIT,
  )
  const tooLong =
    ids.some(id => id.length === 0 || id.length > 2048) ||
    preferences.collapses.some(entry => entry.value.length > 16384)
  if (tooMany || tooLong) return 'Too many rows to fold at once.'
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      schema: VIEW_SCHEMA,
      session: 's'.repeat(64),
      viewer: 'v'.repeat(100),
      since: Number.MAX_VALUE,
      mode: 'desktop',
      folds: preferences.folds,
      earlier,
      collapsed: preferences.collapsed,
      collapses: preferences.collapses,
    }),
  ).byteLength
  return bytes > VIEW_REQUEST_BYTES ? 'These fold settings are too large to save.' : ''
}
