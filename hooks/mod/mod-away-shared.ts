import type { SaveEngine } from './mod-saves'
import { changeKey } from './mod-store'
import { KEPT_SESSIONS } from '../../core/domain/ledger'
import { isCallNews } from '../../core/runtime/away-calls'
import type { SharedAwayCall, SharedAwayCalls } from '../../core/runtime/away-calls'
import { isAwayNote } from '../../core/view/saved-away-note'

/** The store key of the newest call about each session's absence. Not `s:` or `p:`, which the saves prune. */
const AWAY_CALLS_KEY = 'away:calls'

/** This process, which holds its own copy of each session it draws. */
const WINDOW = crypto.randomUUID()

/** `window` is the process that made the call. */
type Made = SharedAwayCall & { window: string }

function isMade(v: unknown): v is Made {
  const made = v as Partial<Made> | null
  if (typeof made !== 'object' || made === null || !made.call) return false
  const { since, call, written, window } = made

  return typeof window === 'string' && isAwayNote({ since, call, answer: written, held: null, pieces: [] })
}

const madeCalls = (value: unknown): Record<string, Made> =>
  Object.fromEntries(Object.entries(value ?? {}).filter((entry): entry is [string, Made] => isMade(entry[1])))

/** `calls` with the newest `KEPT_SESSIONS` sessions' calls. */
const newestKept = (calls: Record<string, Made>) =>
  Object.fromEntries(
    Object.entries(calls)
      .sort(([, a], [, b]) => b.call.askedAt - a.call.askedAt)
      .slice(0, KEPT_SESSIONS),
  )

/**
 * The newest call of session `id` in the engine store. Two windows on one session draw a copy each, and the last save
 * of either replaces the whole saved session, so the claim has a key of its own. When the store cannot be read or
 * written, the window makes its call alone. On Claude Code before 2.1.333 the read and the write are not one step, so
 * two windows that claim at the same moment can both make it.
 */
export function sharedAwayCalls(
  e: Pick<SaveEngine, 'store' | 'sleep' | 'log'>,
  id: string,
  window = WINDOW,
): SharedAwayCalls {
  const saving = async (change: (calls: Record<string, Made>) => Made | null): Promise<boolean> => {
    try {
      return await changeKey(e, AWAY_CALLS_KEY, value => {
        const calls = madeCalls(value)
        const made = change(calls)

        return made === null ? null : { value: newestKept({ ...calls, [id]: made }) }
      })
    } catch (err) {
      e.log(`inbox: saving the call of session ${id} failed: ${err instanceof Error ? err.message : String(err)}`)

      return true
    }
  }

  return {
    read: async () => madeCalls(await e.store.get(AWAY_CALLS_KEY).catch(() => null))[id] ?? null,
    claim: (claimed, known) =>
      saving(calls => {
        const last = calls[id]
        const isTaken =
          last !== undefined && last.window !== window && last.since === claimed.since && isCallNews(last.call, known)

        return isTaken ? null : { ...claimed, window }
      }),
    write: async made => void (await saving(() => ({ ...made, window }))),
  }
}
