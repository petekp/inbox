import type { AskBelow } from '../domain/ask-match'
import type { Run } from '../domain/gh'
import { herdrSessionTitle, type SessionSummary } from '../domain/session-tree'
import { isSessionFile, sessionFile } from '../view/session-files'
import { parentsIn, terminalList, type TerminalListEntry } from './hc-terminals'
import type { HerdrTarget } from './herdr'
import { SESSION_LABEL } from './herdr-labels'
import { localSummariesFolder, readLocalSummary } from './local-provider'
import type { SummaryFiles } from './session-summary'

type SummaryReads = Pick<SummaryFiles, 'list' | 'read' | 'livePids'>

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)

/**
 * The live terminals under `own`, at any depth: each that `parentsIn` places under `own`, then each it places under
 * one of those, as the session tree groups them.
 */
function terminalsBelow(listed: TerminalListEntry[], own: string): TerminalListEntry[] {
  const parentOf = parentsIn(listed, own)
  const below: TerminalListEntry[] = []
  const seen = new Set([own])
  let parents = new Set([own])
  while (parents.size > 0) {
    const next = listed.filter(
      t => typeof t.address === 'string' && !seen.has(t.address) && parents.has(parentOf(t) ?? ''),
    )
    for (const t of next) seen.add(t.address as string)
    below.push(...next)
    parents = new Set(next.map(t => t.address as string))
  }

  return below.filter(t => t.state === 'live')
}

/** The summaries in `read` whose process still runs, or every one when that cannot be told or a summary names none. */
async function runningOnly(read: (SessionSummary | null)[], files: SummaryReads): Promise<SessionSummary[]> {
  const summaries = read.flatMap(s => (s ? [s] : []))
  const pids = summaries.flatMap(s => (s.pid === null ? [] : [s.pid]))
  const live = pids.length > 0 ? await files.livePids(pids).catch(() => null) : null

  return summaries.filter(s => live === null || s.pid === null || live.has(s.pid))
}

/** The tab a terminal shows in Herdr's sidebar, as the Herdr look names its session. */
function tabOf(t: TerminalListEntry, address: string): string {
  return herdrSessionTitle({
    explicitTitle: textOf(t.labels['inbox.title']),
    where: textOf(t.labels.where),
    title: textOf(t.title),
    name: textOf(t.name),
    fallback: address,
  })
}

/**
 * The open questions and tasks of the sessions under the one in Herdr app terminal `target`, from the summaries their
 * hosts write in `stateFolder`, leaving out a summary whose process has ended. `hc connect` lists only this machine's terminals, and the summaries are this machine's,
 * so a session on a connected machine counts for none. None outside an app terminal, without a state folder, or
 * when no `hc` answers with a list it can read.
 */
export async function asksBelow(
  target: HerdrTarget | null,
  run: Run,
  files: SummaryReads,
  stateFolder: string | null,
): Promise<AskBelow[]> {
  if (target?.kind !== 'terminal' || stateFolder === null) return []
  const listed = await terminalList(run, target.hc, target.terminal)
  const below = listed ? terminalsBelow(listed, target.terminal) : []
  if (below.length === 0) return []
  const folder = localSummariesFolder(stateFolder)
  const names = await files.list(folder)
  const asks = await Promise.all(
    below.map(async t => {
      const sessionId = textOf(t.labels[SESSION_LABEL])
      if (sessionId === null || !isSessionFile(`${sessionId}.json`)) return []
      const ending = `-${sessionFile(sessionId)}`
      const read = await Promise.all(
        names.filter(n => n.endsWith(ending)).map(async n => readLocalSummary(await files.read(`${folder}/${n}`))),
      )
      const summaries = await runningOnly(read, files)
      const address = t.address as string
      const tab = tabOf(t, address)

      return summaries.flatMap(s =>
        s?.sessionId !== sessionId
          ? []
          : s.asks.flatMap(a =>
              a.kind === 'question' || a.kind === 'task'
                ? [{ kind: a.kind, ask: a.title, tab, terminal: address }]
                : [],
            ),
      )
    }),
  )

  return asks.flat()
}

/** `asksBelow`, read again at each call. None when the read throws. */
export function asksBelowReads(
  target: HerdrTarget | null,
  run: Run,
  files: SummaryReads,
  stateFolder: string | null,
): () => Promise<AskBelow[]> {
  return () => asksBelow(target, run, files, stateFolder).catch(() => [])
}

/** `asksBelowReads`, for a `record` call's input. None for a finding. */
export function asksBelowReader(
  target: HerdrTarget | null,
  run: Run,
  files: SummaryReads,
  stateFolder: string | null,
): (input: Record<string, unknown>) => Promise<AskBelow[]> {
  const read = asksBelowReads(target, run, files, stateFolder)

  return async input => (input.kind === 'question' || input.kind === 'task' ? read() : [])
}
