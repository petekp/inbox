import type { Run } from '../../core/domain/gh'
import { openFiles } from '../../node-host/open-files'

/** A chat's rollout, or the lock Codex 0.180 takes on a chat it can write to, by the chat's id. */
const CHAT_FILE =
  /\/(?:rollout-[^/]*-|thread-writer-locks\/)([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.(?:jsonl|lock)$/

/**
 * The chats Codex process `pid` holds open, or null when its files cannot be read. It holds its subagents' chats too, and
 * for a while the one it showed before `/new` or `/resume`, so several do not say which one is on its screen.
 */
export async function heldChats(run: Run, pid: number): Promise<string[] | null> {
  const paths = await openFiles(run, pid)

  return paths && [...new Set(paths.flatMap(path => CHAT_FILE.exec(path)?.[1] ?? []))]
}
