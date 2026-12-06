import { followPresses } from '../../core/remote/herdr-app'
import type { ApplyPress, PressFiles } from '../../core/remote/herdr-app'
import { isSummaryHere, localPressDrainer } from '../../core/remote/local-press'
import { localPressFolder, localStateFolder } from '../../core/remote/local-provider'
import type { Mod } from './mod-ports'
import { pressOutcomes, summaryFiles, summaryPid } from './mod-summary'

type LocalPressCalls = Pick<Mod, 'commands' | 'history' | 'herdr'>

/** Reads the press folder again at the turn's end, while the mod follows local presses. */
let wakeAtTurnEnd: (() => void) | null = null

export const wakeLocalPresses = () => wakeAtTurnEnd?.()

/**
 * Applies the presses scoped inboxes write for the conversation `sessionId` names, while its summary names this
 * process. The engine has no file watch, so the mod reads the folder at once, every `PRESS_POLL_MS` and at each turn's
 * end. After a drain that took a press, `settled` writes the summary with its outcome. Returns how to stop.
 */
export function followLocalPresses(
  m: LocalPressCalls,
  sessionId: () => string,
  apply: ApplyPress,
  settled: () => Promise<unknown>,
): () => void {
  const files = (): PressFiles => {
    const kept = summaryFiles(m, summaryPid())
    return {
      list: kept.list,
      read: async path => {
        const text = await kept.read(path)
        if (text === null) throw new Error(`${path} is gone`)
        return text
      },
      move: kept.move,
      remove: path => kept.removeFiles([path]),
    }
  }
  const drains = new Map<string, ReturnType<typeof localPressDrainer>>()
  const drainOf = (folder: string) => {
    const kept = drains.get(folder)
    if (kept) return kept
    const drain = localPressDrainer(
      files(),
      id => isSummaryHere(path => files().read(path), folder, 'claude-code', id, summaryPid()),
      apply,
      (id, pressId, outcome) => pressOutcomes.add(id, pressId, outcome),
      settled,
      m.herdr.log,
    )
    drains.set(folder, drain)
    return drain
  }

  const stop = followPresses(
    async found => {
      const folder = localStateFolder(await m.history.stateEnv())
      if (!folder) return
      const id = sessionId()
      await drainOf(folder)(localPressFolder(folder, id), id, found)
    },
    wake => {
      wakeAtTurnEnd = wake
      return () => {
        if (wakeAtTurnEnd === wake) wakeAtTurnEnd = null
      }
    },
    (ms, fn) => {
      const timer = m.herdr.every(ms, fn)
      return () => timer.cancel()
    },
    m.herdr.log,
  )

  return stop
}
