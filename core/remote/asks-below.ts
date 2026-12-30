import { type AskBelow, NO_SESSIONS_BELOW, type SessionsBelow } from '../domain/ask-match'
import type { Run } from '../domain/gh'
import { herdrSessionTitle, type SessionSummary } from '../domain/session-tree'
import { isSessionFile, sessionFile } from '../view/session-files'
import { parentsIn, terminalList, type TerminalListEntry } from './hc-terminals'
import { isAgentRunning } from './session-parent'
import type { HerdrTarget } from './herdr'
import { SESSION_LABEL } from './herdr-labels'
import { localSummariesFolder, readLocalSummary } from './local-provider'
import type { SummaryFiles } from './session-summary'

export type SummaryReads = Pick<SummaryFiles, 'list' | 'read' | 'livePids'>

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)

/**
 * The terminals under `own` where an agent runs, at any depth: each that `parentsIn` places under `own`, then each it
 * places under one of those, as the session tree groups them. A terminal back at its shell holds no session's asks.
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

  return below.filter(isAgentRunning)
}

/** The summaries in `read` whose process runs, or may still run when that cannot be told or a summary names none. */
export async function runningOnly(
  read: (SessionSummary | null)[],
  files: SummaryReads,
): Promise<{ summary: SessionSummary; mayHaveEnded?: true }[]> {
  const summaries = read.flatMap(s => (s ? [s] : []))
  const pids = summaries.flatMap(s => (s.pid === null ? [] : [s.pid]))
  const live = pids.length > 0 ? await files.livePids(pids).catch(() => null) : null

  return summaries.flatMap(summary => {
    if (live === null || summary.pid === null) return [{ summary, mayHaveEnded: true as const }]
    return live.has(summary.pid) ? [{ summary }] : []
  })
}

/** The tab a terminal shows in Herdr's sidebar, as the Herdr look names its session. */
export function tabOf(t: TerminalListEntry, address: string): string {
  return herdrSessionTitle({
    explicitTitle: textOf(t.labels['inbox.title']),
    where: textOf(t.labels.where),
    title: textOf(t.title),
    name: textOf(t.name),
    fallback: address,
  })
}

/**
 * The open questions and tasks of the sessions under the one in Herdr app terminal `target`, and their repositories,
 * from the summaries their hosts write in `stateFolder`, leaving out a summary whose process has ended. `hc connect`
 * lists only this machine's terminals, and the summaries are this machine's, so a session on a connected machine counts
 * for none. None outside an app terminal, without a state folder, or when no `hc` answers with a list it can read.
 */
export async function sessionsBelow(
  target: HerdrTarget | null,
  run: Run,
  files: SummaryReads,
  stateFolder: string | null,
): Promise<SessionsBelow> {
  if (target?.kind !== 'terminal' || stateFolder === null) return NO_SESSIONS_BELOW
  const listed = await terminalList(run, target.hc, target.terminal)
  const below = listed ? terminalsBelow(listed, target.terminal) : []
  if (below.length === 0) return NO_SESSIONS_BELOW
  const folder = localSummariesFolder(stateFolder)
  const names = await files.list(folder)
  const sessions = await Promise.all(
    below.map(async t => {
      const sessionId = textOf(t.labels[SESSION_LABEL])
      if (sessionId === null || !isSessionFile(`${sessionId}.json`)) return NO_SESSIONS_BELOW
      const ending = `-${sessionFile(sessionId)}`
      const read = await Promise.all(
        names.filter(n => n.endsWith(ending)).map(async n => readLocalSummary(await files.read(`${folder}/${n}`))),
      )
      const summaries = (await runningOnly(read, files)).filter(({ summary }) => summary.sessionId === sessionId)
      const address = t.address as string
      const tab = tabOf(t, address)

      const asks = summaries.flatMap(({ summary, ...running }) =>
        summary.asks.flatMap(a =>
          a.kind === 'question' || a.kind === 'task'
            ? [{ kind: a.kind, ask: a.title, tab, terminal: address, ...running }]
            : [],
        ),
      )
      const repos = summaries.flatMap(({ summary }) => summary.repo ?? [])

      return { asks, repos }
    }),
  )

  return { asks: sessions.flatMap(s => s.asks), repos: [...new Set(sessions.flatMap(s => s.repos))] }
}

/** `sessionsBelow`, read again at each call. None when the read throws. */
export function sessionsBelowReads(
  target: HerdrTarget | null,
  run: Run,
  files: SummaryReads,
  stateFolder: string | null,
): () => Promise<SessionsBelow> {
  return () => sessionsBelow(target, run, files, stateFolder).catch(() => NO_SESSIONS_BELOW)
}

/**
 * Whether a `record` call's input can ask a question or task, whose words the asks below must not repeat. A call by id
 * can change an open question or task whatever kind it gives, so it reads them too.
 */
export function mayRecordAsk(input: Record<string, unknown>): boolean {
  const hasId = typeof input.id === 'string' && input.id.trim() !== ''

  return hasId || input.kind === 'question' || input.kind === 'task'
}

/** The open asks `sessionsBelow` reads, for a `record` call's input. None for a new finding. */
export function asksBelowReader(
  target: HerdrTarget | null,
  run: Run,
  files: SummaryReads,
  stateFolder: string | null,
): (input: Record<string, unknown>) => Promise<readonly AskBelow[]> {
  const read = sessionsBelowReads(target, run, files, stateFolder)

  return async input => (mayRecordAsk(input) ? (await read()).asks : [])
}
