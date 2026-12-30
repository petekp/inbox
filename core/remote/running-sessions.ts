import type { Run } from '../domain/gh'
import type { RunningSession } from '../domain/named-asks'
import { runningOnly, tabOf, type SummaryReads } from './asks-below'
import { terminalList } from './hc-terminals'
import type { HerdrTarget } from './herdr'
import { SESSION_LABEL } from './herdr-labels'
import { localSummariesFolder, readLocalSummary } from './local-provider'

/** The tab of each session `hc` lists, by its id. None outside a Herdr app terminal. */
async function tabsById(target: HerdrTarget | null, run: Run): Promise<ReadonlyMap<string, string>> {
  const listed = target?.kind === 'terminal' ? await terminalList(run, target.hc, target.terminal) : null

  return new Map(
    (listed ?? []).flatMap(t => {
      const id = t.labels[SESSION_LABEL]
      return typeof id === 'string' && typeof t.address === 'string' ? [[id, tabOf(t, t.address)] as const] : []
    }),
  )
}

/**
 * The sessions that run on this computer, by their ids, with their open asks. Each has the name of its Herdr tab, or
 * else the one its host gives it, and the title of its Status. A session on a connected machine is not among them. None
 * without a state folder, or when a read fails.
 */
export function runningSessionReads(
  target: HerdrTarget | null,
  run: Run,
  files: SummaryReads,
  stateFolder: string | null,
): () => Promise<readonly RunningSession[]> {
  const read = async (): Promise<readonly RunningSession[]> => {
    if (stateFolder === null) return []
    const folder = localSummariesFolder(stateFolder)
    const names = (await files.list(folder)).filter(name => name.endsWith('.json'))
    const [tabs, summaries] = await Promise.all([
      tabsById(target, run),
      Promise.all(names.map(async name => readLocalSummary(await files.read(`${folder}/${name}`)))),
    ])

    return (await runningOnly(summaries, files)).map(({ summary: { sessionId, name, head, asks }, ...running }) => ({
      key: sessionId,
      names: [tabs.get(sessionId) ?? name, head?.title],
      asks,
      ...running,
    }))
  }

  return () => read().catch(() => [])
}
