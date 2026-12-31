import type { Run } from '../../core/domain/gh'
import { DELEGATE_UNREAD } from '../../core/remote/hc-terminals'
import type { DelegateRead } from '../../core/remote/hc-terminals'
import { releaseHeldSends } from '../../core/runtime/held-sends'
import type { SendOutcome } from '../../core/runtime/session-presses'
import type { HeldHost } from './beside-prompt'
import { refuseChangedPrs, refuseChangedPrsWhenIdle } from './changed-prs'
import { queueResumeCheck } from './cli'
import { giveKept, nextToGive, settleHandovers } from './handover'
import type { GiveLimits, HandoverHost } from './handover'
import { GIVEN_BYTES, holdKept, keepIfWaiting, queueKept, readyMessages, refuseLong, waitsFor } from './kept'
import { queueMessage, typedIntoQueueAt } from './message-queue'
import type { SessionState } from './state'
import { rolloutEnd } from './transcript'

/** What a hook of the main agent does with the messages Inbox keeps, through the `cli` it runs under. */
export function hookHandover(
  held: HeldHost,
  {
    run,
    cli,
    isInApp,
    turnId,
    readDelegate,
  }: {
    run: Run
    cli: string | null
    /** Whether the chat runs in the ChatGPT app. What the person queues in the CLI is not in the queue Codex lists. */
    isInApp: boolean
    turnId: string | undefined
    readDelegate: () => Promise<DelegateRead>
  },
) {
  const host: HandoverHost = { ...held, logEnd: s => rolloutEnd(s.transcriptPath) }
  const delegate = () => readDelegate().catch(() => DELEGATE_UNREAD)
  const queue = async (s: SessionState, message: string): Promise<SendOutcome> =>
    cli === null
      ? { state: 'unconfirmed', reason: 'no Codex found' }
      : queueMessage(run, cli, s, message, await queueResumeCheck(run)(cli))

  let queueTypedAt: Promise<number> | undefined
  const queueRead = async () => {
    const s = await host.read()
    const mustAsk = isInApp && cli !== null && (s.kept?.length ?? 0) > 0
    if (mustAsk)
      queueTypedAt ??= typedIntoQueueAt(
        cli,
        s.sessionId,
        s.sent.map(x => x.text),
      )

    return queueTypedAt ?? Number.POSITIVE_INFINITY
  }
  const given = async (limits: GiveLimits) => {
    if (turnId === undefined) return null
    const allLimits = { ...limits, typedIntoQueueAt: await queueRead() }
    const canGive = (s: SessionState) => nextToGive(s, host.now(), turnId, allLimits).length > 0
    await refuseChangedPrs(held, s => (canGive(s) ? readyMessages(s, host.now()) : []))

    return giveKept(host, turnId, delegate, allLimits)
  }

  return {
    /** The answer of the hook after a tool call, or null when nothing waits. */
    async give() {
      const text = await given({})

      return text === null ? null : { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }
    },
    /** What the agent reads beside a prompt, in `room` bytes. With `isReleased`, what a stop held for it goes too. */
    async giveBeside(room: number, isReleased: boolean) {
      if (turnId === undefined) return null
      if (isReleased) {
        const deliver = async (s: SessionState, message: string, deliveryId: string) =>
          (await keepIfWaiting(host, message, deliveryId)) ?? queue(s, message)
        await releaseHeldSends({ ...held, waitsFor, deliver }, await held.read())
        await refuseLong(host)
      }

      return given({ room: Math.min(room, GIVEN_BYTES) })
    },
    /**
     * Whether the turn cannot end yet, since `giveAtEnd` has a message for it. In the app, one kept since `giveAtEnd`
     * looked needs a new look at Codex's queue, which `giveAtEnd` takes when the hook starts over.
     */
    async hasMore(s: SessionState) {
      if (turnId === undefined) return false
      const typedAt = (await queueTypedAt) ?? Number.POSITIVE_INFINITY

      return nextToGive(s, host.now(), turnId, { isTurnEnd: true, typedIntoQueueAt: typedAt }).length > 0
    },
    /** The Stop hook's answer that gives the agent what waits and keeps its turn going, or null when nothing waits. */
    async giveAtEnd() {
      const text = await given({ isTurnEnd: true })

      return text === null ? null : { decision: 'block', reason: text }
    },
    /** Once no turn runs: holds what waits when the person stopped the last turn, else sends the first of it. */
    async release() {
      const s = await host.read()
      if (!s.kept?.length) return
      await refuseChangedPrsWhenIdle(held)
      await (s.stopped ? holdKept(host) : queueKept({ ...host, queue })).catch(() => undefined)
    },
    /** Settles what an earlier hook gave. A failure leaves it for the next hook, and never stops this one. */
    settle: (at: Parameters<typeof settleHandovers>[1]) => settleHandovers(host, at).catch(() => undefined),
  }
}
