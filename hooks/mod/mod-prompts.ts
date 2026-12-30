import type { ApiContentBlock, Hook } from 'claude-code'

import type { Session, TypedTime } from '../../types'
import { modDelegateRead } from './mod-delegate'
import { delegateRef, noticeApplied, taskNotice } from '../../core/domain/children'
import { SIGNED_IN_OUTPUT, commandRowLine, readCommandRow, slashCommandOutput } from './claude'
import { withExplanationAwaited, withExplanationReply } from './explanation-reply'
import { statusCarryText } from '../../core/domain/inbox-text'
import { closeItem } from '../../core/domain/ledger-close'
import { typedAt } from '../../core/domain/presence'
import { arrived, messageText, noteStored } from './mod-delivery'
import { refusalReason } from './mod-host'
import { isPaneShown } from './mod-drawn'
import { loadBoundConversation, sessionMoved } from './mod-load'
import type { Mod } from './mod-ports'
import { delegateWaits, retireChild } from './mod-records'
import { commitLedger } from './mod-session-write'
import { conversation, currentOwner, isCurrent, type Owner } from './mod-sessions'
import { liftSendHold } from './mod-consent'
import { mod, paneState, sessionState } from './mod-state'
import { noteChild } from './mod-tool-calls'
import { recheckAgentTools } from './mod-tools'
import { setStop } from './mod-turns'
import { updateLedger } from './mod-updates'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import { tasksRunBy } from '../../core/domain/reply-parse'
import {
  compacted,
  messageTyped,
  recordPrompt,
  withTypedTime,
  withoutTypedTime,
} from '../../core/runtime/session-turns'
import type { SentBy } from '../../core/runtime/message-moves'
import { childEnded } from '../../core/domain/status-children'
import { markArrived } from '../../core/runtime/remote-command-state'
import { givePressedBefore, pressedBeforeRead, pressedBeforeRefused } from '../../core/runtime/pressed-before-typed'
import { withWaitsEnded } from '../../core/runtime/held-waits'
import { withSignInEnded } from '../../core/runtime/call-record'

type PromptSubmitEvent = Parameters<Hook<'prompt.submit'>>[1]
type PromptSubmitResult = Awaited<ReturnType<Parameters<Hook<'prompt.submit'>>[2]>>
type SessionAppendEvent = Parameters<Hook<'session.append'>>[1]

/** Adds the person's words to the turn, as a shell command row does. */
function notePerson(m: Mod, line: string) {
  return m.commit(currentOwner(), s => ({
    ...s,
    turn: { ...s.turn, person: s.turn.person === null ? line : `${s.turn.person}\n\n${line}` },
  }))
}

/**
 * Records a prompt's words for the turn and returns what Claude reads beside it. `match` finds the press that sent a
 * message of the mod's own, when its row is stored. `isTyped` says the person typed the prompt.
 */
async function notePrompt(
  m: Mod,
  text: string,
  {
    match = s => ({ state: s, sentBy: null }),
    isTyped = false,
    personSource = 'prompt',
    isOwnTurn = true,
  }: {
    match?: (s: Session) => { state: Session; sentBy: SentBy | null }
    isTyped?: boolean
    personSource?: 'prompt' | 'command'
    isOwnTurn?: boolean
  } = {},
): Promise<string[]> {
  const owner = currentOwner()
  const [now, isShown, leftInbox, delegate] = await Promise.all([
    m.clock.now(),
    isPaneShown(m),
    inboxTextLeft(m),
    modDelegateRead(m.herdr, m, owner.id),
  ])
  await m.atoms.away.update(a => ({ ...a, lastActiveAt: now, isAway: false }))
  let notes: string[] = []
  let arrival: string | null | undefined
  await m.commit(owner, s => {
    const matched = match(s.told.inbox !== null && s.told.inbox === leftInbox ? compacted(s) : s)
    arrival = matched.sentBy?.deliveryId
    const lastActions = withExplanationAwaited(s.lastActions, matched.state.lastActions, isOwnTurn)
    const before = { ...matched.state, lastActions }
    const r = recordPrompt(CLAUDE_CODE, before, text, isShown, matched.sentBy, personSource, delegate, isTyped, now)
    notes = r.notes
    return isTyped ? messageTyped(r.state, now, text, delegate, paneState.listInput) : r.state
  })
  await markArrived(
    m.saves.commands?.(owner.id, () => void m.publishStatus()),
    arrival,
  )

  return notes
}

async function appendContext(m: Mod, context: string[]) {
  await m.conversation.append(context.join('\n\n')).catch(() => undefined)
}

async function closeTasksRunBy(m: Mod, command: string) {
  const ran = tasksRunBy((await m.atoms.session.read()).ledger, command)
  if (ran.length === 0) return
  const now = await m.clock.now()
  await commitLedger(m, l =>
    ran.reduce((after, item) => closeItem(after, item.id, { how: 'done', outcome: 'you ran it' }, now), l),
  )
}

/**
 * The inbox text the agent last read, when the conversation no longer holds it, as after a compaction. On Team, Enterprise
 * and managed sign-ins the engine's security guard skips a user mod's `session.compact` hook, so the mod reads the messages
 * the next request is built from.
 */
async function inboxTextLeft(m: Mod): Promise<string | null> {
  const { inbox } = (await m.atoms.session.read()).told
  if (inbox === null) return null
  const messages = await m.conversation.requestMessages().catch(() => null)
  if (messages === null) return null
  const found = messages.findLast(message => message.content.some(block => containsInbox(block, inbox)))

  return found ? null : inbox
}

/** A prompt sent after a tool's result can be nested inside its `tool_result` block. */
function containsInbox(block: ApiContentBlock, inbox: string): boolean {
  const { text, content } = block
  if (typeof text === 'string') return text.includes(inbox)
  if (typeof content === 'string') return content.includes(inbox)

  return Array.isArray(content) && content.some(inner => isBlock(inner) && containsInbox(inner, inbox))
}

const isBlock = (value: unknown): value is ApiContentBlock =>
  typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'

/**
 * What Claude reads beside a prompt. `typed` is null for a prompt that no presses go by. `timeBefore` is the saved time
 * that the prompt's replaced. `deliveryId` is of the presses among the notes, which were still waiting for Cancel when
 * the person sent the prompt.
 */
type BesidePrompt = { notes: string[]; typed: TypedPrompt | null }

type TypedPrompt = { owner: Owner; time: TypedTime; timeBefore: TypedTime | null; deliveryId: string | null }

/** Claude Code caps the context a shell hook adds at 10,000 characters. Whether it caps a mod's is unknown. */
const PRESSED_NOTE_BYTES = 8_000

const NOTHING_BESIDE: BesidePrompt = { notes: [], typed: null }

/**
 * A prompt was submitted. Returns what Claude reads beside it, which is nothing for a prompt that is not the person's.
 * Counted in `promptHooksRunning` while it runs.
 */
export async function promptSubmitted(m: Mod, e: PromptSubmitEvent): Promise<BesidePrompt> {
  sessionState.promptHooksRunning++
  try {
    return await promptNotes(m, e)
  } finally {
    sessionState.promptHooksRunning--
  }
}

async function promptNotes(m: Mod, e: PromptSubmitEvent): Promise<BesidePrompt> {
  if (!mod.isOn) return NOTHING_BESIDE
  void recheckAgentTools(m)
  // The engine skips a session.load hook that fails and swaps anyway, so the first prompt after /clear, /resume or
  // /branch checks the id too. A reload that session.load already did leaves the ids equal.
  const generation = conversation.generation
  const sessionId = await m.conversation.id()
  if (generation !== conversation.generation) return NOTHING_BESIDE
  const needsLoad = sessionId !== '' && (sessionId !== conversation.id || sessionState.isConversationLoading)
  if (needsLoad) await loadBoundConversation(m, sessionId)
  if (sessionId !== conversation.id || generation !== conversation.generation) return NOTHING_BESIDE
  await sessionMoved(m)
  if (sessionId !== conversation.id || generation !== conversation.generation) return NOTHING_BESIDE
  const origin = e.origin
  // send() already recorded this mod's own prompts.
  if (origin.kind === 'plugin' && origin.name === 'inbox') return NOTHING_BESIDE
  const notice = origin.kind === 'task-notification' ? taskNotice(e.text) : null
  if (notice) {
    const delegate = notice.ids.map(id => delegateWaits.get(id)).find(name => name !== undefined)
    if (notice.hasEnded)
      for (const id of notice.ids) {
        retireChild(id)
        sessionState.turnCommands.delete(id)
      }
    await noteChild(m, (o, at) =>
      delegate && notice.hasEnded ? childEnded(o, delegateRef(delegate), at) : noticeApplied(o, notice, at),
    )
  }
  const isTyped = origin.kind === 'composer' || origin.kind === 'bridge'
  if (isTyped) liftSendHold()
  const isPersonsWords = isTyped || (origin.kind === 'plugin' && origin.asUser === true)
  if (!isPersonsWords) {
    if (!e.turnId) await m.commit(currentOwner(), s => ({ ...s, turn: { ...s.turn, trigger: origin.kind } }))

    return NOTHING_BESIDE
  }

  const owner = currentOwner()
  const host = m.hostOf(owner)
  const time = isTyped && !e.command ? typedAt(e.text, await m.clock.now()) : null
  const saved: { timeBefore: TypedTime | null } = { timeBefore: null }
  // Another mod's prompt hook can hold the prompt back for longer than a press waits for Cancel.
  if (time)
    await host.update(s => {
      saved.timeBefore = s.presence.typedTime ?? null

      return withTypedTime(s, time)
    })
  // The person can take back a message typed while a turn runs, and a press beside it would be lost with it.
  const { timeBefore } = saved
  const options = { typedBefore: timeBefore?.at, roomBytes: PRESSED_NOTE_BYTES }
  const pressed = e.turnId ? null : await givePressedBefore(CLAUDE_CODE, host, e.text, time, options)
  if (time) await host.update(withWaitsEnded)
  const notes = await notePrompt(m, e.text, { isTyped, personSource: e.command ? 'command' : 'prompt' })
  if (pressed) notes.unshift(pressed.note)
  if (sessionState.carriedFor !== conversation.id) {
    sessionState.carriedFor = conversation.id
    const carry = statusCarryText((await m.atoms.session.read()).ledger)
    if (carry) notes.unshift(carry)
  }

  return { notes, typed: time && { owner, time, timeBefore, deliveryId: pressed?.deliveryId ?? null } }
}

/** The typed prompt entered, or was refused, as `r` says. No press goes by a refused one. */
export async function promptEntered(m: Mod, { typed }: BesidePrompt, r: PromptSubmitResult) {
  if (!typed) return
  const { owner, time, timeBefore, deliveryId } = typed
  const host = m.hostOf(owner)
  if (r.drop === undefined) {
    if (deliveryId) await pressedBeforeRead(host, deliveryId)
    return
  }
  await host.update(s => withoutTypedTime(s, time, timeBefore))
  if (deliveryId) await pressedBeforeRefused(host, deliveryId, refusalReason(r.drop), true)
}

/** A message the mod sent is stored: its press is matched, and what Claude reads beside it is added. */
export async function ownMessageStored(m: Mod, e: SessionAppendEvent) {
  if (!mod.isOn || e.agentId) return
  const text = messageText(e.message)
  const count = noteStored(text)
  const match = (current: Session) => arrived(current, text, count)
  const notes = await notePrompt(m, text, { match, isOwnTurn: e.door === 'prompt' })
  if (notes.length > 0) await appendContext(m, notes)
}

/** A reply is stored, which answers an Explain press that waits on it. */
export async function replyStored(m: Mod, e: SessionAppendEvent) {
  if (!mod.isOn || e.agentId || messageText(e.message).trim() === '') return
  const owner = currentOwner()
  const { lastActions } = await m.atoms.session.read()
  if (isCurrent(owner) && withExplanationReply(lastActions, e.uuid) !== lastActions)
    await m.commit(owner, s => ({ ...s, lastActions: withExplanationReply(s.lastActions, e.uuid) }))
}

/** A command row is stored: a shell command and its output, or a slash command such as /login and its output. */
export async function commandRowStored(m: Mod, e: SessionAppendEvent) {
  if (!mod.isOn || e.agentId) return
  const text = messageText(e.message)
  const output = slashCommandOutput(text)
  if (output !== null) {
    const isLogin = sessionState.slashCommand === 'login'
    sessionState.slashCommand = null
    if (isLogin && SIGNED_IN_OUTPUT.test(output)) await signedIn(m)
    return
  }
  const row = readCommandRow(text)
  if (!row) return
  if (row.kind === 'slash') sessionState.slashCommand = row.name
  const line = commandRowLine(row)
  if (line) await notePerson(m, line)
  if (row.kind === 'shell') {
    sessionState.shellCommand = row.command
  } else if (row.kind === 'output') {
    // The row has no exit code, so only a run with nothing on stderr closes a
    // task here.
    if (sessionState.shellCommand && !row.stderr) await closeTasksRunBy(m, sessionState.shellCommand)
    sessionState.shellCommand = null
  }
}

/**
 * A /login signed in: its stop clears, a call the sign-in refused no longer reads as held by it, and an update the
 * missing sign-in held runs again.
 */
async function signedIn(m: Mod) {
  if ((await m.atoms.session.read()).stop?.kind === 'sign-in') await setStop(m, null)
  const now = await m.clock.now()
  await m.commit(currentOwner(), s => withSignInEnded(s, now))
  updateLedger(m)
}
