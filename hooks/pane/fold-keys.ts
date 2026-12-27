const STATUS_PREFIX = 'status-'

/** The key a fold of Status work draws under, by its id. */
export const foldKey = (id: string): string => `${STATUS_PREFIX}${id}`

/** The id of the work fold `key` names, or null for a key no fold draws under. */
export const foldIdOf = (key: string): string | null =>
  key.startsWith(STATUS_PREFIX) ? key.slice(STATUS_PREFIX.length) : null
