const STATUS_PREFIX = 'status-'

/** The key Other work's counts fold draws under, by its id. */
export const foldKey = (id: string): string => `${STATUS_PREFIX}${id}`

/** The id of the counts fold `key` names, or null for a key no fold draws under. */
export const foldIdOf = (key: string): string | null =>
  key.startsWith(STATUS_PREFIX) ? key.slice(STATUS_PREFIX.length) : null
