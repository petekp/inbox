import type { Run } from '../../core/domain/gh'
import { openFiles } from '../../node-host/open-files'

/** A chat's rollout, and the lock Codex 0.180 takes on a chat it can write to. Both names end with the chat's id. */
const CHAT_FILE =
  /\/(?:rollout-[^/]*-|thread-writer-locks\/)([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.(?:jsonl|lock)$/

/**
 * The one chat Codex process `pid` holds open, or null when it holds none or several. A Codex keeps each chat it showed
 * open after `/new` and `/resume`, and its subagents' chats, so several do not say which one is on its screen.
 */
export async function heldChat(run: Run, pid: number): Promise<string | null> {
  const held = new Set(((await openFiles(run, pid)) ?? []).flatMap(path => CHAT_FILE.exec(path)?.[1] ?? []))
  const [chat, ...others] = held

  return chat !== undefined && others.length === 0 ? chat : null
}
