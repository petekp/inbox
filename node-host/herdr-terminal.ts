import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'

import type { ClientId } from '../core/domain/client-features'
import type { Run } from '../core/domain/gh'
import { CLEARED_TOKENS, herdrReporter, herdrTarget } from '../core/remote/herdr'
import { isPublishedHere, unpublishSession } from '../core/remote/herdr-app'
import { unpublishOthersHere } from '../core/remote/herdr-sweep'
import type { SweepFiles } from '../core/remote/herdr-sweep'
import { atomicWritePrivateFile } from './atomic-write'
import { withLock } from './lock'
import { isPidRunning } from './pid'
import { savePressReadAt } from './press-reads-file'
import { statePath } from './session-state'

/**
 * The session that last started in a Herdr app terminal, as its SessionStart hook saved it, with the host process it
 * runs in when the hook found one. `isEnded` is whether its SessionEnd hook ran since.
 */
type TerminalClaim = { sessionId: string; pid: number | null; isEnded: boolean }

/**
 * The longest a SessionEnd hook waits for the session's Herdr lock. The hook still has to start Node and clear the
 * terminal's labels. This value and `CLAIM_LOCK_WAIT_MS` fit Codex's SessionEnd and SessionStart hook limits (Codex
 * gives a SessionEnd hook at most 3 seconds). A host that passes tighter hook limits has to check them.
 */
const END_LOCK_WAIT_MS = 1500
/** The longest a hook waits for another session's start or end to finish with the terminal's claim. */
const CLAIM_LOCK_WAIT_MS = 1000

export const claimPath = (dir: string, terminal: string) =>
  join(dir, 'herdr-terminals', `${encodeURIComponent(terminal)}.json`)

const isPid = (value: unknown): value is number | null => value === null || Number.isSafeInteger(value)

/** The terminal's claim, or null when no session's hook saved one, as before this build, or the file is not one. */
export async function readClaim(dir: string, terminal: string): Promise<TerminalClaim | null> {
  const text = await readFile(claimPath(dir, terminal), 'utf8').catch(() => null)
  try {
    const c = JSON.parse(text ?? 'null') as { sessionId?: unknown; pid?: unknown; isEnded?: unknown } | null
    const isClaim = typeof c?.sessionId === 'string' && isPid(c.pid) && typeof c.isEnded === 'boolean'

    return isClaim
      ? { sessionId: c.sessionId as string, pid: c.pid as number | null, isEnded: c.isEnded as boolean }
      : null
  } catch {
    return null
  }
}

const writeClaim = (dir: string, terminal: string, claim: TerminalClaim): Promise<void> =>
  atomicWritePrivateFile(claimPath(dir, terminal), JSON.stringify(claim))

type IsRunning = (pid: number) => boolean

/** Whether the claim's session has left the terminal: its end ran, or the host process it ran in is gone. */
const hasLeft = (claim: TerminalClaim, isRunning: IsRunning): boolean =>
  claim.isEnded || (claim.pid !== null && !isRunning(claim.pid))

/**
 * Whether a process may publish and report `sessionId` to the terminal. The claim's session may until its end runs.
 * Another session may once the claim's session has left, as a host whose hooks do not run, or when no claim was saved.
 * A late write from a session that ended, or that a running session replaced, then never brings its file back.
 */
export const mayReport = (claim: TerminalClaim | null, sessionId: string, isRunning: IsRunning): boolean =>
  claim === null || (claim.sessionId === sessionId ? !claim.isEnded : hasLeft(claim, isRunning))

/**
 * Whether the terminal's server applies the presses for `sessionId`: it may report it, and when the claim names it, the
 * host process the claim names still runs.
 */
export const runsHere = (claim: TerminalClaim | null, sessionId: string, isRunning: IsRunning): boolean =>
  mayReport(claim, sessionId, isRunning) && !(claim?.sessionId === sessionId && hasLeft(claim, isRunning))

const files: SweepFiles = {
  list: folder => readdir(folder),
  read: path => readFile(path, 'utf8'),
  remove: path => rm(path, { force: true }),
  removeFolder: path => rm(path, { recursive: true, force: true }),
}

/** What a session's hooks do to the Herdr app terminal it runs in, as it starts and as it ends. */
export type HerdrTerminal = {
  start: (sessionId: string) => Promise<void>
  end: (sessionId: string) => Promise<void>
  /** Whether another terminal claimed the session after `since`, as when its conversation was opened there. */
  isHeldElsewhere: (sessionId: string, since: number) => Promise<boolean>
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Whether `sessionId` in host process `pid` starts a run the claim `before` does not already name. Without a host
 * process the hook cannot tell a resume after a crash from the same run, so it counts as new.
 */
const isNewRun = (before: TerminalClaim | null, sessionId: string, pid: number | null): boolean =>
  before === null || before.isEnded || before.sessionId !== sessionId || pid === null || before.pid !== pid

/**
 * The terminal calls of a `host` session whose hooks run in the Herdr app terminal `env` names, or undefined outside
 * one. `pid` is the host process the session runs in, when the hook found it. Each logs its failure rather than throw,
 * so the rest of the hook still runs.
 *
 * `start` claims the terminal for the session and, still under the terminal's lock, removes the files of the other
 * `host` sessions published from it, which no longer run there. So an earlier start that stalls never removes a session
 * that claimed the terminal after it. A start in a new or unknown host process, or of another session, first saves its
 * time as the terminal's last press read, so the session's file never carries the read time of a server that ran before
 * it. `end` runs only while the session holds the terminal, or published from it before any claim: it marks the claim
 * ended, removes the session's file and clears the terminal's labels. While another process runs the session there, it does
 * nothing. It runs under the session's Herdr lock, as each
 * report does, so no report of the session lands after it. Both change the claim under the terminal's lock, so an end
 * never marks ended a session that started there since.
 */
export function herdrTerminal(
  env: NodeJS.ProcessEnv,
  host: ClientId,
  run: Run,
  dir: string,
  pid: number | null,
  log: (text: string) => void,
  now = Date.now,
): HerdrTerminal | undefined {
  const target = herdrTarget(env)
  if (target?.kind !== 'terminal' || !target.appHome) return undefined
  const { appHome, terminal } = target
  const withClaim = <T>(fn: () => Promise<T>) => withLock(`${claimPath(dir, terminal)}.lock`, fn, CLAIM_LOCK_WAIT_MS)
  const logged = (what: string, fn: () => Promise<void>) =>
    fn().catch((err: unknown) => log(`Herdr ${terminal}: the session's ${what} was not noted: ${message(err)}`))

  return {
    start: sessionId =>
      logged('start', () =>
        withClaim(async () => {
          if (isNewRun(await readClaim(dir, terminal), sessionId, pid))
            await savePressReadAt(dir, terminal, now()).catch((err: unknown) =>
              log(`Herdr ${terminal}: the session's press read time was not saved: ${message(err)}`),
            )
          await writeClaim(dir, terminal, { sessionId, pid, isEnded: false })
          await unpublishOthersHere(files, appHome, host, terminal, sessionId)
        }),
      ),
    end: sessionId =>
      logged('end', async () => {
        const ended = async () => {
          const isHere = await withClaim(async () => {
            const claim = await readClaim(dir, terminal)
            if (!claim) return isPublishedHere(files.read, appHome, sessionId, host, terminal)
            const isAnotherRun = pid !== null && claim.pid !== null && claim.pid !== pid && isPidRunning(claim.pid)
            if (claim.sessionId !== sessionId || claim.isEnded || isAnotherRun) return false
            await writeClaim(dir, terminal, { ...claim, isEnded: true })
            return true
          })
          if (!isHere) return
          await unpublishSession(files, appHome, sessionId)
          await herdrReporter(log)(run, async () => ({ target, tokens: CLEARED_TOKENS, session: null }))
        }
        let isLocked = false
        const locked = () => ((isLocked = true), ended())
        await withLock(`${statePath(dir, sessionId)}.herdr`, locked, END_LOCK_WAIT_MS).catch((err: unknown) => {
          if (isLocked) throw err
          return ended()
        })
      }),
    isHeldElsewhere: async (sessionId, since) => {
      const folder = await readdir(join(dir, 'herdr-terminals')).catch(() => [])
      const others = folder
        .filter(name => name.endsWith('.json') && name !== basename(claimPath(dir, terminal)))
        .map(name => decodeURIComponent(name.slice(0, -'.json'.length)))
      const isHeldBy = async (other: string): Promise<boolean> => {
        const claimedAt = await stat(claimPath(dir, other)).then(
          info => info.mtimeMs,
          () => 0,
        )
        const claim = await readClaim(dir, other)

        return claimedAt > since && claim?.sessionId === sessionId && !hasLeft(claim, isPidRunning)
      }

      return (await Promise.all(others.map(isHeldBy))).includes(true)
    },
  }
}
