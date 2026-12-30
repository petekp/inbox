import { askedIn } from '../../core/view/ui-controller-sent-reply'
import type { CachedSession } from './cached-session'

/**
 * What row `rowId` of a session asks as last read: when it stopped for its stop's row, else as `askedIn` gives. Null for
 * a row that asks nothing an agent can change, such as a permission.
 */
export function askedNow({ view, readable }: Pick<CachedSession, 'view' | 'readable'>, rowId: string): string | null {
  if (rowId === 'session') return readable?.session.stop?.at.toString() ?? null

  return view ? (askedIn(view, rowId) ?? null) : null
}
