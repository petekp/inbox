import type { UnreadableCause } from '../view/degraded'
import type { ReadSession } from './herdr-read'

export type Unreadable = { cause: UnreadableCause; why: string }

/**
 * Why the session's latest file could not be used, with the technical reason, or null when it could, or holds no inbox
 * yet. `readSessionFile` gives a torn read only after reading the file again, so the file stays torn.
 */
export function unreadableOf(read: ReadSession | { is: 'unsupported' } | null): Unreadable | null {
  switch (read?.is) {
    case 'too-large':
      return { cause: 'too-large', why: 'over the size Herdr reads' }
    case 'newer':
      return { cause: 'newer', why: `format ${read.format}` }
    case 'refused':
      return { cause: 'damaged', why: read.reason }
    case 'torn':
      return { cause: 'damaged', why: 'not valid JSON' }
    case 'read-failed':
      return { cause: 'read-failed', why: read.reason }
    case 'unsupported':
      return { cause: 'unsupported', why: 'a Windows machine' }
    default:
      return null
  }
}
