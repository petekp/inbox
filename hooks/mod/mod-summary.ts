import { localStateFolder } from '../../core/remote/local-provider'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import {
  pressOutcomeMap,
  removeSessionSummary,
  sweepLocalState,
  writeSessionSummary,
} from '../../core/remote/session-summary'
import type { SummaryFiles } from '../../core/remote/session-summary'
import type { Session } from '../../types'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import type { OpenDialog } from '../../core/view/dialog-row'
import { sessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { configFolder } from './mod-engine-calls'
import type { Mod } from './mod-ports'
import { sessionState } from './mod-state'
import { livePids, sessionPid } from './running-sessions'

type SummaryCalls = Pick<Mod, 'commands' | 'history' | 'herdr'>

const madeFolders = new Set<string>()

const run = async (m: SummaryCalls, argv: string[]) => {
  const r = await m.commands.run(argv, { cwd: '/', timeoutMs: 5000 })
  if (r.exitCode !== 0) throw new Error(`${argv[0]} exited ${r.exitCode}: ${r.stderr.trim()}`)
}

/** Paths per `rm`, so a folder of tens of thousands stays under the argument limit. */
const REMOVE_BATCH = 200

/** The exit status of `COPY_NO_REPLACE` when it could not create `$2`, as when a file is there. */
const NOT_CREATED = 3

/**
 * Copies `$1` to `$2` only when no file is at `$2`, for a filesystem without hard links: with `set -C` the shell creates
 * the file only when none is there. The input opens first, so a missing `$1` leaves no file at `$2`, and a copy that
 * fails partway removes the file it created. `$2` is opened on a group rather than by `exec`, since a failed `exec`
 * redirection ends the shell before it can exit with `NOT_CREATED`.
 */
const COPY_NO_REPLACE = `umask 077 && set -C && exec 3< "$1" || exit 1; { cat <&3 >&4 || { rm -f -- "$2"; exit 1; }; } 4> "$2" || exit ${NOT_CREATED}`

/**
 * Places `from` at `to` unless a file is at `to`: a hard link, which fails when its target exists, or a copy. A failed
 * link to a free name next to `to` shows that the filesystem has no hard links. Only then does it copy, since a file at
 * `to` that another cleanup moved away also fails the link and leaves no file there.
 */
async function placeNoReplace(m: SummaryCalls, from: string, to: string): Promise<boolean> {
  const runs = (argv: string[]) => m.commands.run(argv, { cwd: '/', timeoutMs: 5000 })
  const linked = await runs(['ln', '--', from, to])
  if (linked.exitCode === 0) return true
  if (await m.commands.exists(to)) return false
  const probe = `${to}.${Date.now()}.${Math.random().toString(36).slice(2, 10)}.tmp`
  if ((await runs(['ln', '--', from, probe])).exitCode === 0) {
    await run(m, ['rm', '-f', '--', probe])
    return false
  }
  const copied = await runs(['sh', '-c', COPY_NO_REPLACE, 'sh', from, to])
  if (copied.exitCode === 0) return true
  if (copied.exitCode === NOT_CREATED) return false
  throw new Error(`sh exited ${copied.exitCode}: ${copied.stderr.trim()}`)
}

/**
 * The engine's calls for session summaries. It has no call that moves or removes a file, makes a folder or sets a
 * mode. `ps` is trusted only when it lists `ownPid`.
 */
export function summaryFiles(m: SummaryCalls, ownPid: number | null): SummaryFiles {
  return {
    list: async folder => (await m.history.fs.list(folder).catch(() => [])).map(entry => entry.name),
    read: async path => ((await m.commands.exists(path)) ? m.history.fs.read(path) : null),
    write: async (path, text) => {
      const folder = path.slice(0, path.lastIndexOf('/'))
      if (!madeFolders.has(folder)) {
        await run(m, ['mkdir', '-p', '-m', '700', '--', folder])
        madeFolders.add(folder)
      }
      await m.commands.write(path, text)
      await run(m, ['chmod', '--', '600', path])
    },
    move: (from, to) => run(m, ['mv', '-f', '--', from, to]),
    moveNoReplace: async (from, to) => {
      const isPlaced = await placeNoReplace(m, from, to)
      if (isPlaced) await run(m, ['rm', '-f', '--', from])

      return isPlaced
    },
    removeFiles: async paths => {
      for (let i = 0; i < paths.length; i += REMOVE_BATCH)
        await run(m, ['rm', '-f', '--', ...paths.slice(i, i + REMOVE_BATCH)])
    },
    removeEmptyFolder: folder => run(m, ['rmdir', '--', folder]),
    livePids: async pids => {
      if (ownPid === null) return null
      const live = await livePids({ run: (argv, init) => m.commands.run(argv, init) }, [...pids, ownPid])

      return live?.has(ownPid) ? live : null
    },
    log: m.herdr.log,
  }
}

/** The outcomes of the presses from scoped inboxes this process applied, which each summary write carries. */
export const pressOutcomes = pressOutcomeMap()

let isSwept = false

/**
 * The summary writes and removals, one after another, so a removal is never overtaken by a write before it. A failure
 * is logged, and the ones after it still run.
 */
let summaryWork: Promise<void> = Promise.resolve()
const inSummaryOrder = (m: SummaryCalls, work: () => Promise<void>) =>
  (summaryWork = summaryWork
    .then(work)
    .catch((error: unknown) =>
      m.herdr.log(`inbox: the session summary could not be updated: ${error instanceof Error ? error.message : error}`),
    ))

/** This process's pid, once exactly one running Claude Code process had a session file that named the conversation. */
let ownPid: number | null = null

/** This process's pid, which its summaries name, or null until a summary write found it. */
export const summaryPid = () => ownPid

/**
 * This process's pid, found once from the session file that names conversation `id`. Null while no session file
 * names it, so a later call looks again.
 */
export async function findSummaryPid(m: SummaryCalls, id: string): Promise<number | null> {
  ownPid ??= await sessionPid(
    {
      configFolder: () => configFolder(m.commands),
      list: async path => [...(await m.history.fs.list(path))],
      read: path => m.history.fs.read(path),
      run: (argv, init) => m.commands.run(argv, init),
    },
    id,
  ).catch(() => null)

  return ownPid
}

/**
 * The conversation whose summary was removed as it ended, and the load it ended in. A publish after the end and before
 * the next conversation loads still names it, and must not write it again.
 */
let ended: { id: string; loadRevision: number } | null = null
const hasEnded = (id: string) => ended?.id === id && ended.loadRevision === sessionState.loadRevision

/**
 * Writes the summary of conversation `id`, which a scoped inbox lists, as `drawn` reads it, inside Herdr or not. Its
 * `pid` is this Claude Code process, which the session file that names the conversation gives. The first write also
 * sweeps the local state folder. Resolves true when the write first named this process, as `writeSessionSummary` says.
 */
export function writeModSummary(
  m: SummaryCalls,
  id: string,
  drawn: () => Promise<{ root: string; session: Session; dialog: OpenDialog | null }>,
): Promise<boolean> {
  if (hasEnded(id)) return Promise.resolve(false)
  let isClaimed = false
  const written = inSummaryOrder(m, async () => {
    const folder = localStateFolder(await m.history.stateEnv())
    if (!folder || hasEnded(id)) return
    const [{ root, session, dialog }, env] = await Promise.all([drawn(), m.herdr.env()])
    await findSummaryPid(m, id)
    const now = await m.commands.now()
    const files = summaryFiles(m, ownPid)
    const source = {
      client: 'claude-code' as const,
      sessionId: id,
      agent: CLAUDE_CODE.agent,
      projectFolder: root || null,
      remoteActions: REMOTE_ACTIONS,
      openDialog: dialog,
      env: { INBOX_PARENT: env[4], INBOX_ROLE: env[5] },
    }
    const view = sessionView(session, now, SETTLED_MS)
    if (ownPid !== null)
      isClaimed = await writeSessionSummary(files, folder, source, session, view, now, ownPid, pressOutcomes.of(id))
    if (isSwept) return
    isSwept = true
    void sweepLocalState(files, folder, now)
  })

  return written.then(() => isClaimed)
}

/** Removes the summary of conversation `id` while it names this process, as the conversation ends. */
export function removeModSummary(m: SummaryCalls, id: string): Promise<void> {
  ended = { id, loadRevision: sessionState.loadRevision }

  return inSummaryOrder(m, async () => {
    const folder = localStateFolder(await m.history.stateEnv())
    if (folder) await removeSessionSummary(summaryFiles(m, ownPid), folder, 'claude-code', id, ownPid)
  })
}
