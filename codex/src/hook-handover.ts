import type { Run } from '../../core/domain/gh'
import { DELEGATE_UNREAD } from '../../core/remote/hc-terminals'
import type { DelegateRead } from '../../core/remote/hc-terminals'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import { queueResumeCheck } from './cli'
import { handOver, settleHandovers } from './handover'
import type { SettleHost } from './handover'
import { queuedIds, queueMessage, takeFromQueue } from './message-queue'
import { rolloutTail } from './transcript'

type Store = Pick<SettleHost, 'now' | 'read' | 'update'>

/** What a hook of the main agent does with the messages that wait in Codex's queue, through the `cli` it runs under. */
export function hookHandover(
  store: Store,
  { run, cli, commands }: { run: Run; cli: string | null; commands: CommandStore },
) {
  return {
    /** The hook's answer that gives the agent what waits, or null when nothing does. */
    async give(turnId: string | undefined, delegate: () => Promise<DelegateRead>) {
      if (cli === null || turnId === undefined) return null
      const text = await handOver(
        store,
        turnId,
        (s, messages) => takeFromQueue(cli, s.sessionId, messages),
        () => delegate().catch(() => DELEGATE_UNREAD),
      )

      return text === null ? null : { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }
    },
    /** Settles what an earlier hook handed over. A failure leaves it for the next hook, and never stops this one. */
    async settle(at: Parameters<typeof settleHandovers>[1]) {
      await settleHandovers(
        {
          ...store,
          commands,
          lines: s => rolloutTail(s.transcriptPath),
          queued: async s => (cli === null ? null : queuedIds(cli, s.sessionId)),
          queue: async (s, message) =>
            cli === null
              ? { state: 'unconfirmed', reason: 'no Codex found' }
              : queueMessage(run, cli, s, message, await queueResumeCheck(run)(cli)),
        },
        at,
      ).catch(() => undefined)
    },
  }
}
