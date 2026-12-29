import type { Session } from '../../types'
import type { AnswerDoc } from '../../core/domain/earlier-answers'
import { mapFiles } from '../../core/runtime/file-batches'
import { historyStep, isHistoryStepNeeded, recordMatches } from '../../core/runtime/history-store'
import type { HistoryPlace, RecordAnswers } from '../../core/runtime/history-store'
import { historyFolder } from '../../core/domain/question-history'
import { upgradeSession } from '../../core/view/session-files'
import type { SavedSession } from '../../core/view/session-files'
import type { SaveEngine } from './mod-saves'

const SESSION_KEY = /^s:(.+)$/

/** The engine calls the mod's question history makes: the store and clock a save uses, `$.fs`, and the two variables that place the history folder. */
export type HistoryEngine = Pick<SaveEngine, 'store' | 'now'> & {
  stateEnv: () => Promise<{ XDG_STATE_HOME: string | undefined; HOME: string | undefined }>
  fs: {
    list: (folder: string) => Promise<readonly { name: string; kind: string; mtimeMs: number; size: number }[]>
    exists: (path: string) => Promise<boolean>
    read: (path: string) => Promise<string>
    write: (path: string, text: string) => Promise<void>
  }
}

let place: Promise<HistoryPlace | null> | null = null

function historyPlace(e: HistoryEngine): Promise<HistoryPlace | null> {
  place ??= (async () => {
    const folder = historyFolder(await e.stateEnv().catch(() => ({ XDG_STATE_HOME: undefined, HOME: undefined })))
    if (!folder) return null
    return {
      folder,
      host: 'claude-code' as const,
      fs: {
        list: async dir =>
          (await e.fs.list(dir).catch(() => []))
            .filter(e => e.kind === 'file')
            .map(e => ({ name: e.name, mtimeMs: e.mtimeMs })),
        read: async path => ((await e.fs.exists(path)) ? e.fs.read(path) : null),
        write: (path, text) => e.fs.write(path, text),
      },
      keptSessions: async () => {
        const ids = (await e.store.keys()).flatMap(k => SESSION_KEY.exec(k)?.slice(1, 2) ?? [])
        const read = await mapFiles(ids, async id => {
          const saved = (await e.store.get(`s:${id}`).catch(() => undefined)) as SavedSession | undefined
          return saved ? { id, session: upgradeSession(saved) } : null
        })
        return read.filter(x => x !== null)
      },
    }
  })()

  return place
}

/** What to run on the saved session, as `historyStep` gives it. */
export async function historyRecord(
  e: HistoryEngine | undefined,
  id: string,
  before: Session,
  after: Session,
): Promise<RecordAnswers | undefined> {
  if (!e || !isHistoryStepNeeded(before, after)) return undefined
  try {
    return await historyStep(await historyPlace(e), id, before, after, await e.now())
  } catch {
    return undefined
  }
}

/** The earlier answers the `record` answer lists for a call, as `recordMatches` finds them. */
export async function modRecordMatches(e: HistoryEngine, input: Record<string, unknown>): Promise<AnswerDoc[]> {
  return recordMatches(await historyPlace(e), input, await e.now()).catch(() => [])
}
