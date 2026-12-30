import type { Run } from '../domain/gh'
import type { RunningSession } from '../domain/named-asks'
import { herdrSessionTitle, type SessionSummary } from '../domain/session-tree'
import { runningOnly, tabOf, type SummaryReads } from './asks-below'
import { terminalList, terminalsElsewhere } from './hc-terminals'
import type { HerdrTarget } from './herdr'
import { SESSION_LABEL } from './herdr-labels'
import { localSummariesFolder, readLocalSummary } from './local-provider'

/**
 * The questions and tasks of `summary` that are with the agent and the person has not finished, such as one with a
 * typed reply. An entry with no id, from an earlier build, goes by its title.
 */
const unanswered = ({ handedOff = [] }: SessionSummary): string[] =>
  handedOff.flatMap(({ kind, isDone, id, title }) => (kind === 'finding' || isDone ? [] : [id ?? title]))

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
 * The terminals on connected machines, each as a session that nothing here can read. One that shares its name with a
 * session here makes the name fit two.
 */
async function sessionsElsewhere(target: HerdrTarget | null, run: Run): Promise<readonly RunningSession[]> {
  if (target?.kind !== 'terminal') return []
  const listed = await terminalsElsewhere(run, target.hc)
  if (listed === null) throw new Error('no hc listed the terminals of connected machines')

  return listed.map(({ address, where, name }) => ({
    key: address,
    names: [herdrSessionTitle({ where, name })],
    asks: [],
    pending: [],
  }))
}

/**
 * The sessions that run on this computer, by their ids, with what waits in each, and the terminals of connected
 * machines by their names alone. A session here has the name of its Herdr tab, or else the one its host gives it, and
 * the title of its Status. None without a state folder, or when a read fails.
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
    const [tabs, elsewhere, summaries] = await Promise.all([
      tabsById(target, run),
      sessionsElsewhere(target, run),
      Promise.all(names.map(async name => readLocalSummary(await files.read(`${folder}/${name}`)))),
    ])

    const here = (await runningOnly(summaries, files)).map(({ summary, ...running }) => ({
      key: summary.sessionId,
      names: [tabs.get(summary.sessionId) ?? summary.name, summary.head?.title],
      asks: summary.asks,
      pending: [...summary.asks.map(({ id }) => id), ...unanswered(summary)],
      ...running,
    }))

    return [...here, ...elsewhere]
  }

  return () => read().catch(() => [])
}
