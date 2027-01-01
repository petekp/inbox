import { withPressesShown } from '../../core/view/shown-press'
import type { ShownPress } from '../../core/view/shown-press'
import { SETTLED_MS } from '../../core/view/timing'
import type { Session } from '../../types'

/**
 * The read `read` with each of `shown` applied to its session and to the session as its host published it, or `read`
 * itself when there are none. `published` keeps its last presses as the host saved them: a host whose clock is behind
 * saves a press at an earlier time than `shown` gives it, so a Cancel drawn before that save must not name a time.
 */
export const withReadShown = <R extends { session: Session; published: Session }>(
  read: R,
  shown: readonly ShownPress[],
): R =>
  shown.length === 0
    ? read
    : {
        ...read,
        session: withPressesShown(read.session, shown, { holdMs: SETTLED_MS }),
        published: {
          ...withPressesShown(read.published, shown, { holdMs: SETTLED_MS }),
          lastActions: read.published.lastActions,
        },
      }
