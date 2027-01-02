import { existsSync } from 'node:fs'

import type { Run } from '../../core/domain/gh'
import { herdrTarget } from '../../core/remote/herdr'
import { herdrTerminal, mayReport, readClaim } from '../../node-host/herdr-terminal'
import { isPidRunning, processStartedAt } from '../../node-host/pid'
import { commandOf, isResume, resumedChatOf } from './codex-command'
import { heldChats } from './held-chat'
import { chatReopened, lastTurnEnd } from './lost-turn'
import { rolloutMeta } from './rollout-rows'
import { readState, sessionStore, statePath } from './state'
import type { SessionState } from './state'

type Resumed = {
  env: NodeJS.ProcessEnv
  run: Run
  dir: string
  codexPid: number | null
  now: () => number
  onWrite: (s: SessionState) => Promise<void>
  log: (text: string) => void
}

/**
 * The chat process `codexPid` resumed, or null. A command that names a chat opened it only while the process holds it
 * open, which a fork of that chat does not. For one that names none, as `--last`, it is the only chat the process holds.
 */
async function resumedChat(run: Run, codexPid: number): Promise<string | null> {
  const command = await commandOf(run, codexPid)
  if (!isResume(command)) return null
  const named = resumedChatOf(command)
  const held = await heldChats(run, codexPid)
  if (named !== null) return held === null || held.includes(named) ? named : null

  return held?.length === 1 ? (held[0] ?? null) : null
}

/** Whether a turn of `saved` started or ended in process `codexPid`, so the chat is already open in it. */
async function hasRunIn(saved: SessionState, codexPid: number): Promise<boolean> {
  const { turnStartedAt, lastTurnEnd } = saved.presence
  const lastTurnAt = Math.max(turnStartedAt ?? 0, lastTurnEnd?.at ?? 0)
  const startedAt = await processStartedAt(codexPid)

  return startedAt !== null && lastTurnAt >= startedAt
}

/**
 * Publishes the chat `codex resume` opened in this Herdr app terminal, as Herdr opens each one after a restart. Codex
 * runs SessionStart only at the chat's first prompt, so nothing else would publish it until then. Does nothing once a
 * hook of this Codex process claimed the terminal, also one that could not tell the process's pid, while another chat
 * runs in it, or for a chat the inbox never saw or no person chats in.
 */
export async function publishResumedChat({ env, run, dir, codexPid, now, onWrite, log }: Resumed): Promise<void> {
  const target = herdrTarget(env)
  if (target?.kind !== 'terminal' || codexPid === null) return
  const id = await resumedChat(run, codexPid)
  if (id === null || !existsSync(statePath(dir, id))) return
  const claim = await readClaim(dir, target.terminal)
  const isHeldByAnother = claim !== null && claim.sessionId !== id && !mayReport(claim, id, isPidRunning)
  if (claim?.pid === codexPid || isHeldByAnother) return
  const saved = await readState(dir, id)
  const isClaimedWithNoPid = claim?.sessionId === id && !claim.isEnded && claim.pid === null
  if (isClaimedWithNoPid && (await hasRunIn(saved, codexPid))) return
  if ((await rolloutMeta(saved.transcriptPath)).isNonInteractive) return
  const lastTurn = await lastTurnEnd(saved, saved.transcriptPath)
  await herdrTerminal(env, 'codex', run, dir, codexPid, log)?.start(id)
  await sessionStore(dir, id, now, onWrite).update(({ herdrReport: _, ...s }) => {
    const hasNewTurn = s.presence.turnStartedAt !== saved.presence.turnStartedAt

    return { ...(hasNewTurn ? s : chatReopened(s, lastTurn, now())), endedAt: null }
  })
}
