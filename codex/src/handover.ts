// Gives the agent the messages Inbox keeps, in the text a hook adds. The chat's log shows whether the agent got one, by
// the press's id. One the log lacks once its turn is over reads not confirmed, and is never sent again.

import type { DelegateRead } from '../../core/remote/hc-terminals'
import { isPressedBefore, openTurn } from '../../core/domain/presence'
import { markArrived } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import { turnSeen } from '../../core/runtime/session-presence'
import { recordPrompt, startTurn } from '../../core/runtime/session-turns'
import { withMessageArrived, withMessageReadBeside } from '../../core/runtime/message-moves'
import { isTabOpen } from './core'
import { GIVEN_BYTES, givableMessages, notConfirmed, readyMessages, withEarlierLine, withoutKept } from './kept'
import type { KeptSend } from './kept'
import { contentText, jsonRecord, record, textOf } from './rollout-rows'
import { HOOK_TEXT, linesOfTurn, turnTriggers } from './rollout-turns'
import type { Handover, SessionState } from './state'
import { CODEX, handedOverText, turnEndText } from './texts'

/** How long after a turn's end the chat's log may still lack its last rows. */
export const LOG_LAG_MS = 10_000

export type HandoverHost = {
  now: () => number
  read: () => Promise<SessionState>
  update: (change: (s: SessionState) => SessionState | Promise<SessionState>) => Promise<SessionState>
  commands?: CommandStore
  /** The end of the chat's log as lines, and whether earlier ones were left out. */
  logEnd: (s: SessionState) => Promise<{ lines: string[]; isCut: boolean }>
}

/** What bounds a handover: its room in bytes, whether the turn is ending, and when the person typed into Codex's queue. */
export type GiveLimits = { room?: number; isTurnEnd?: boolean; typedIntoQueueAt?: number }

/**
 * What a hook gives during the turn `turnId`, which is nothing while a stop still holds what waits. Two tool calls can
 * end together, so nothing goes while an earlier handover of the turn is open, or the agent could read a later answer
 * first. A turn that ends has no such call left. An answer never goes ahead of a message the person typed into Codex's
 * queue before pressing it.
 */
export function nextToGive(
  s: SessionState,
  now: number,
  turnId: string,
  { room, isTurnEnd = false, typedIntoQueueAt = Number.POSITIVE_INFINITY }: GiveLimits,
): KeptSend[] {
  if (s.stopped) return []
  if (!isTurnEnd && s.handovers?.some(h => !h.isBesidePrompt && h.turnId === turnId)) return []
  const ready = readyMessages(s, now)
  const behindTyped = ready.findIndex(x => (x.pressedAt ?? x.at) >= typedIntoQueueAt)

  return givableMessages(behindTyped < 0 ? ready : ready.slice(0, behindTyped), room)
}

/** The message as the agent reads it, with a line when the person pressed it before the last message they typed. */
function givenText(s: SessionState, { deliveryId, text, pressedAt, at }: KeptSend, isTurnEnd: boolean): string {
  const typed = s.presence.typedTime
  const isEarlier = !!typed && isPressedBefore(typed, pressedAt ?? at)
  const message = isEarlier ? withEarlierLine(text) : text

  return isTurnEnd ? turnEndText(message) : handedOverText(deliveryId, message)
}

/**
 * Takes the messages Inbox keeps and gives what the agent reads of them during the turn `turnId`, or null for none. The
 * ChatGPT app shows the person what a turn's end gives, so that holds the messages alone, and the next prompt lists what
 * is open.
 */
export async function giveKept(
  host: HandoverHost,
  turnId: string,
  readDelegate: () => Promise<DelegateRead>,
  limits: GiveLimits,
): Promise<string | null> {
  const next = (s: SessionState) => nextToGive(s, host.now(), turnId, limits)
  if (next(await host.read()).length === 0) return null
  const delegate = await readDelegate()
  let text: string | null = null
  await host.update(s => {
    text = null
    const given = next(s)
    if (given.length === 0) return s
    const ids = given.map(x => x.deliveryId)
    const at = host.now()
    const isTurnEnd = limits.isTurnEnd ?? false
    const place = isTurnEnd ? { isAtTurnEnd: true as const } : {}
    const taken = {
      ...withoutKept(s, ids),
      handovers: [...(s.handovers ?? []), ...ids.map(deliveryId => ({ deliveryId, turnId, at, ...place }))],
    }
    const messages = given.map(x => givenText(s, x, isTurnEnd))
    const noted = given.reduce(
      (acc, x) => {
        const sentBy = { press: x.press, deliveryId: x.deliveryId }
        const r = recordPrompt(CODEX, startTurn(acc.state), x.text, isTabOpen(s, at), sentBy, 'prompt', delegate, false)

        return { state: r.state, notes: [...acc.notes, ...r.notes] }
      },
      { state: withArrived(taken, ids), notes: [] as string[] },
    )
    // The rows read queued until the log shows that the agent got their messages.
    const { lastActions, sent, handovers } = taken
    const unsettled = { ...noted.state, lastActions, sent, handovers }
    // A new prompt counts as a new turn, and the process that runs it stays the same.
    const running = openTurn(s.presence)
    const waiting = running ? turnSeen(unsettled, running.runner, at, running.id) : unsettled
    // What the inbox says of a row can be older than the person's words on it, so their words come last.
    const whole = [...noted.notes, ...messages].join('\n\n')
    const hasNotes = !isTurnEnd && Buffer.byteLength(whole) <= (limits.room ?? GIVEN_BYTES)
    text = hasNotes ? whole : messages.join('\n\n')

    return hasNotes ? waiting : { ...waiting, told: s.told }
  })

  return text
}

/** The words of what a Stop hook gave, from the user message Codex saves it as. Codex escapes them. */
const hookWords = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')

/** Whether `text` has `words` as a whole message, not as the start of a longer one. */
const hasMessage = (text: string, words: string) =>
  text
    .split(words)
    .slice(1)
    .some(rest => rest === '' || rest.startsWith('\n') || rest.startsWith('</hook_prompt>'))

/**
 * The ids of the handed-over messages the chat's log holds. Codex saves what a hook adds to a prompt or a tool call as a
 * developer message, and what a Stop hook gives as a user message. Only what goes after a tool call carries its id. For
 * the rest, this looks for the words in that turn, and at a turn's end only from the time the hook gave them, since the
 * same press can go twice in one turn.
 */
function deliveriesIn(lines: readonly string[], s: SessionState, handovers: readonly Handover[]): string[] {
  const textsOf = (rows: Iterable<string>, isRole: (role: unknown) => boolean) =>
    [...rows].flatMap(line => {
      if (!line.includes('"message"')) return []
      const row = jsonRecord(line)
      const p = record(row.payload)

      return row.type === 'response_item' && p.type === 'message' && isRole(p.role) ? [contentText(p.content)] : []
    })
  const named = textsOf(
    lines.filter(line => handovers.some(h => line.includes(h.deliveryId))),
    role => role === 'developer' || role === 'user',
  )
  const isInLog = ({ deliveryId, turnId, at, isBesidePrompt, isAtTurnEnd }: Handover) => {
    if (!isBesidePrompt && !isAtTurnEnd) return named.some(t => t.includes(deliveryId))
    const words = s.sent.find(x => x.deliveryId === deliveryId)?.text
    if (isAtTurnEnd) {
      const since = [...linesOfTurn([...lines], turnId)].filter(
        line => line.includes(HOOK_TEXT) && Date.parse(textOf(jsonRecord(line).timestamp)) >= at,
      )
      const shown = textsOf(since, role => role === 'user').map(hookWords)

      return words !== undefined && shown.some(t => hasMessage(t, turnEndText(words)))
    }
    const added = textsOf(linesOfTurn([...lines], turnId), role => role === 'developer')

    return words !== undefined && added.some(t => t.includes(words))
  }

  return handovers.filter(isInLog).map(h => h.deliveryId)
}

const withoutHandovers = (s: SessionState, deliveryIds: readonly string[]): SessionState => ({
  ...s,
  handovers: s.handovers?.filter(h => !deliveryIds.includes(h.deliveryId)),
})

function withArrived(s: SessionState, deliveryIds: readonly string[]): SessionState {
  const sent = s.sent.filter(x => x.deliveryId === null || !deliveryIds.includes(x.deliveryId))

  const isBeside = (id: string) => s.handovers?.some(h => h.deliveryId === id && h.isBesidePrompt) ?? false
  const withOne = (x: SessionState, id: string) => (isBeside(id) ? withMessageReadBeside : withMessageArrived)(x, id)

  return { ...deliveryIds.reduce(withOne, withoutHandovers(s, deliveryIds)), sent }
}

/**
 * Settles each handed-over message by the chat's log. One the log holds has arrived. One its turn ended without, as when
 * the person stopped the turn first, reads not confirmed, so the person decides. `currentTurnId` is the turn whose
 * prompt hook asks, so every other turn is over. When the end of the log that was read starts after that turn did, its
 * text may be in the part before, so the message still reads queued. With `onlyArrivals`, as while the turn runs, only
 * arrivals are settled.
 */
export async function settleHandovers(
  host: HandoverHost,
  at: { currentTurnId?: string; onlyArrivals?: boolean } = {},
): Promise<void> {
  const s = await host.read()
  if (!s.handovers?.length) return
  const { lines, isCut } = await host.logEnd(s)
  const arrived = deliveriesIn(lines, s, s.handovers)
  if (arrived.length > 0) {
    await host.update(x => withArrived(x, arrived))
    for (const id of arrived) await markArrived(host.commands, id)
  }
  if (at.onlyArrivals) return
  const isIdleSince = (h: Handover) =>
    !s.presence.isTurnRunning && host.now() - Math.max(h.at, s.presence.lastReplyAt ?? 0) >= LOG_LAG_MS
  const isOver = (h: Handover) => (at.currentTurnId === undefined ? isIdleSince(h) : h.turnId !== at.currentTurnId)
  const turnsRead = turnTriggers(lines)
  const isWhollyRead = (h: Handover) => !isCut || turnsRead.has(h.turnId)
  for (const h of s.handovers) {
    if (arrived.includes(h.deliveryId) || !isOver(h) || !isWhollyRead(h)) continue
    await notConfirmed(host, h.deliveryId, 'Codex did not say whether it read this before its turn ended.')
    await host.update(x => withoutHandovers(x, [h.deliveryId]))
  }
}
