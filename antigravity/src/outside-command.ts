import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { commandAnswer, isInboxCommand, parseHook } from './hook-events'

/**
 * Where a conversation's `/inbox:open` stands in a process that does not run the host. `answered`: the hook ended the
 * person's command turn. `after-pause`: that turn ended while background work ran, so agy's next turn of its own repeats
 * the command's text, and that turn is not the person's.
 */
type Phase = 'answered' | 'after-pause'

const markerPath = (dir: string, root: string) => join(dir, 'outside-commands', `${encodeURIComponent(root)}.json`)

async function readPhase(path: string): Promise<Phase | null> {
  const text = await readFile(path, 'utf8').catch(() => null)
  if (text === null) return null
  try {
    const phase: unknown = (JSON.parse(text) as { phase?: unknown })?.phase
    return phase === 'answered' || phase === 'after-pause' ? phase : null
  } catch {
    return null
  }
}

async function writePhase(path: string, phase: Phase) {
  await mkdir(join(path, '..'), { recursive: true })
  await atomicWritePrivateFile(path, JSON.stringify({ phase }))
}

/**
 * The hook's answer in a process that does not run the host: it ends the person's `/inbox:open` turn and says why it
 * cannot open the panel, and lets every other turn run, including the one agy starts on its own after background work
 * that repeats the command's text.
 */
export async function answerOutsideHost(stdin: string, dir: string, why: string): Promise<Record<string, unknown>> {
  const e = parseHook(stdin)
  if (e.kind === 'unreadable') return {}
  const path = markerPath(dir, e.rootConversationId)
  const isRoot = e.conversationId === e.rootConversationId
  // A subagent's Stop says when everything is idle, and only the root's own turns repeat the command.
  if (e.kind === 'Stop') {
    const phase = await readPhase(path)
    if (phase === null) return {}
    if (e.fullyIdle) await rm(path, { force: true })
    else if (isRoot && phase === 'answered') await writePhase(path, 'after-pause')
    return {}
  }
  if (!isRoot) return {}
  const isCommandTurn = e.kind === 'PreInvocation' && e.invocationNum === 0 && isInboxCommand(e.lastUserInput)
  if (!isCommandTurn || (await readPhase(path)) === 'after-pause') return {}
  await writePhase(path, 'answered')

  return commandAnswer([], { isShown: false, text: `Couldn't open the inbox: ${why}.` })
}
