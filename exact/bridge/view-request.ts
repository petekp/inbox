import { VIEW_ENTRY_LIMIT, viewLimitError } from '../view-limits'
import { isScopeId } from '../view-limits'
import { NO_VIEW_PREFERENCES } from './collapse-view'
import type { ViewPreferences } from './collapse-view'

export function parseViewSchema(value: unknown): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid view request.')
  const rawSchema = (value as Record<string, unknown>).schema
  if (rawSchema === undefined || rawSchema === null || rawSchema === '') return null
  const parsed =
    typeof rawSchema === 'number'
      ? Number.isInteger(rawSchema) && rawSchema >= 1
        ? rawSchema
        : null
      : typeof rawSchema === 'string' && /^[1-9]\d*$/.test(rawSchema)
        ? Number(rawSchema)
        : null
  if (parsed === null) throw new Error('Invalid view schema.')
  return parsed
}

export function viewRequest(value: unknown): {
  session: string
  viewer: string
  since: number
  schema: number | null
  mode: 'mobile' | 'desktop'
  preferences: ViewPreferences
  /** The row the person has open in the list of projects, or ''. */
  openRow: string
  /** The versions of the listed projects the client holds, or null for a client that takes each project whole. */
  knownProjects: string[] | null
} {
  const schema = parseViewSchema(value)
  const input = value as Record<string, unknown>
  if (
    Object.keys(input).some(
      key =>
        ![
          'session',
          'viewer',
          'since',
          'schema',
          'mode',
          'folds',
          'collapsed',
          'collapses',
          'openRow',
          'knownProjects',
        ].includes(key),
    )
  )
    throw new Error('Unknown view field.')
  const session = input.session ?? '',
    viewer = input.viewer ?? '',
    since = input.since ?? 0
  const validSession =
    typeof session === 'string' && (session === '' || /^[a-f0-9]{64}$/.test(session) || isScopeId(session))
  const validViewer = typeof viewer === 'string' && /^[\w-]{0,100}$/.test(viewer)
  const validMode = input.mode === undefined || input.mode === 'mobile' || input.mode === 'desktop'
  if (!validSession || !validViewer || !validMode || typeof since !== 'number' || !Number.isFinite(since) || since < 0)
    throw new Error('Invalid view identity.')
  const openRow = input.openRow ?? ''
  if (typeof openRow !== 'string' || openRow.length > 2048) throw new Error('Invalid open row.')
  const ids = (value: unknown): value is string[] =>
    Array.isArray(value) &&
    value.length <= VIEW_ENTRY_LIMIT &&
    value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 2048)
  const knownProjects = input.knownProjects ?? null
  if (knownProjects !== null && !ids(knownProjects)) throw new Error('Invalid known projects.')
  const folds = input.folds ?? NO_VIEW_PREFERENCES.folds,
    collapsed = input.collapsed ?? NO_VIEW_PREFERENCES.collapsed,
    collapses = input.collapses ?? []
  if (
    !ids(folds) ||
    !ids(collapsed) ||
    !Array.isArray(collapses) ||
    collapses.length > VIEW_ENTRY_LIMIT ||
    !collapses.every(
      entry =>
        entry &&
        typeof entry === 'object' &&
        Object.keys(entry).every(key => key === 'id' || key === 'value') &&
        typeof entry.id === 'string' &&
        entry.id.length > 0 &&
        entry.id.length <= 2048 &&
        typeof entry.value === 'string' &&
        entry.value.length <= 16384,
    )
  )
    throw new Error('Invalid view preferences.')
  const limitError = viewLimitError({ folds, collapsed, collapses })
  if (limitError) throw new Error(limitError)
  return {
    session,
    viewer,
    since,
    schema,
    mode: input.mode === 'mobile' ? 'mobile' : 'desktop',
    preferences: { folds, collapsed, collapses },
    openRow,
    knownProjects,
  }
}
