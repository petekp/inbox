import type { UiPressArgument } from 'claude-code'

import type { Session } from '../../types'
import { scrollFailure } from './explanation-reply'
import { ghIn } from '../../core/domain/gh'
import { callReport, MODEL } from './inbox-model'
import { isGhUnstartable, runOf, sessionFolder } from './mod-commands'
import { beginSubmission, endSubmission, settleRewrite, storedSince } from './mod-delivery'
import { comparePagePath } from './mod-plugin-files'
import type { Mod } from './mod-ports'
import { prSharedStore } from './mod-pr-shared'
import { readDurableSession, readSettledSession } from './mod-saves'
import { changeSession } from './mod-session-write'
import { isCurrent, type Owner, updating } from './mod-sessions'
import { liftSendHold, pressesOfDelivery, takeConsent } from './mod-consent'
import { sessionState } from './mod-state'
import { copyFileText } from '../../core/domain/file-text'
import { openTarget } from '../../core/domain/open-targets'
import { COPY_FAILURES } from '../pane/pane-keys'
import { isCompareInBackground } from '../../core/domain/press-messages'
import type { HostEffect } from '../../core/view/press-reducer'
import { upgradeSession } from '../../core/view/session-files'
import type { Ask, SessionHost } from '../../core/runtime/session-host'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { markArrived } from '../../core/runtime/remote-command-state'
import { SETTLED_MS } from '../../core/view/timing'
import { STOPPED_REASON } from '../../core/view/rows'

type HostCalls = Pick<
  Mod,
  | 'atoms'
  | 'clock'
  | 'pane'
  | 'conversation'
  | 'model'
  | 'saves'
  | 'history'
  | 'commands'
  | 'pluginRoot'
  | 'commit'
  | 'sendUi'
  | 'publishStatus'
  | 'syncLook'
  | 'tellAway'
  | 'lookForNamed'
  | 'fetchPrs'
>

type HostWriteCalls = HostCalls & Pick<Mod, 'writeSession'>

/** Calls the inbox model, reports the call, and returns the answer. */
export async function askInboxModel(
  m: HostCalls,
  prompt: string,
  system: string,
  timeoutMs: number,
  report: Parameters<Ask>[3],
): Promise<string | null> {
  const r = await m.model.complete({
    model: MODEL,
    system: [{ text: system, cache: true }],
    prompt,
    maxTokens: 1600,
    effort: 'low',
    timeoutMs,
  })
  report?.(callReport(r, MODEL))
  return r.isAnswered ? r.text : null
}

async function perform(m: HostCalls, effect: HostEffect, surface: UiPressArgument['surface']): Promise<string | null> {
  try {
    if (effect.kind === 'scroll') {
      const r = await m.pane.scrollConversation(effect.requestId)
      return r.deny === undefined ? null : scrollFailure(r.deny)
    }
    if (effect.kind === 'open') {
      const calls = m.commands
      const [home, folder] = await Promise.all([calls.home(), sessionFolder(calls)])
      return await openTarget(runOf(calls), effect.target, folder ?? '', home ?? '')
    }
    const copy = async (text: string) => {
      const r = await m.pane.copy(text, surface)
      return r.isCopied ? null : COPY_FAILURES[r.reason]
    }
    if (effect.kind === 'copy') return await copy(effect.text)

    return await copyFileText(runOf(m.commands), effect.path, await sessionFolder(m.commands), copy)
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

/** Claude Code's reason for a message it holds after the person stopped the session. */
const CLAUDE_STOPPED_REASON = 'the session was stopped and nobody has sent input since'

/** Claude Code's reason for a message that Escape took out of its queue. */
const CLAUDE_REMOVED_REASON = 'the prompt was removed from the queue before it ran'

const REMOVED_REASON = 'you stopped this session before Claude read it'

/** Why Claude Code did not take a message, in the inbox's words when it is a refusal the inbox knows. */
export function refusalReason(reason: string): string {
  if (reason.includes(CLAUDE_STOPPED_REASON)) return STOPPED_REASON

  return reason.includes(CLAUDE_REMOVED_REASON) ? REMOVED_REASON : reason
}

/**
 * Sends a message as the person's own prompt. Claude Code may store its row before `$.prompt.submit` returns, as
 * the mod's `session.append` handler sees, and another plugin may rewrite it.
 */
async function deliver(
  m: HostWriteCalls,
  owner: Owner,
  s: Session,
  text: string,
  deliveryId: string,
): Promise<SendOutcome> {
  if (!isCurrent(owner)) return { state: 'rejected', reason: 'the conversation changed first' }
  const since = beginSubmission()
  try {
    type Submitted = { entered: string } | { notSent: string }
    const act = takeConsent(deliveryId, pressesOfDelivery(s, deliveryId))
    const sent = await m.conversation.submit(text, act?.words).then(
      (r): Submitted => (r.drop === undefined ? { entered: r.text } : { notSent: r.drop }),
      (err: unknown): Submitted =>
        storedSince(text, since)
          ? { entered: text }
          : { notSent: (err instanceof Error ? err.message : String(err)) || 'the session refused it' },
    )
    act?.settled()
    if ('notSent' in sent) {
      const reason = refusalReason(sent.notSent)
      if (isCurrent(owner) && reason === STOPPED_REASON) sessionState.isSendHeld = true
      const isTakenBack = reason === STOPPED_REASON || reason === REMOVED_REASON

      return { state: isTakenBack ? 'taken-back' : 'rejected', reason }
    }
    if (isCurrent(owner)) liftSendHold()
    const entered = sent.entered
    if (entered === text) return { state: 'accepted', queuedId: null }
    let outcome: SendOutcome = { state: 'accepted', queuedId: null, entered }
    const { heldRows } = await m.atoms.session.read()
    let isArrived = false
    await changeSession(
      m,
      owner,
      s => {
        const settled = settleRewrite(s, deliveryId, text, entered, since)
        outcome = settled?.outcome ?? { state: 'accepted', queuedId: null, entered }
        isArrived = settled?.outcome.state === 'accepted'
        return settled?.state ?? s
      },
      new Set(heldRows),
    )
    if (isArrived)
      await markArrived(
        m.saves.commands?.(owner.id, () => void m.publishStatus()),
        deliveryId,
      )

    return outcome
  } finally {
    endSubmission(since)
  }
}

/** The mod's SessionHost for the conversation `owner`, with copies going to `surface`. */
function sessionHost(
  m: HostWriteCalls,
  owner: Owner,
  opts: {
    /** Changes the session, with what the drawing does after each write. */
    update: SessionHost<Session>['update']
    surface?: UiPressArgument['surface']
    settleWindowMs: number
    onGhMissing: (isMissing: boolean) => void
    /** Fetches the session's PRs, and resolves once that fetch ends. */
    refreshPrs: () => Promise<void>
  },
): SessionHost<Session> {
  // gh is taken to start until a run fails. Then `find` asks it for its version, which only an unstartable gh refuses.
  let ghFound: string | null | undefined = 'gh'
  let glabFound: string | null | undefined = 'glab'

  return {
    now: () => m.clock.now(),
    read: async () => {
      if (isCurrent(owner)) return upgradeSession(await m.atoms.session.read())
      return readSettledSession(m.saves, owner.id)
    },
    readDurable: () => readDurableSession(m.saves, owner.id),
    commands: m.saves.commands?.(owner.id, () => void m.publishStatus()),
    update: opts.update,
    exclusive: fn => updating.run(owner.id, fn),
    ask: (prompt, system, _kind, report) => askInboxModel(m, prompt, system, 45_000, report),
    deliver: (s, text, deliveryId) => deliver(m, owner, s, text, deliveryId),
    isDeliveryHeldUntilRun: true,
    perform: async (_s, effect) => (opts.surface ? perform(m, effect, opts.surface) : COPY_FAILURES['no-surface']),
    refreshPrs: opts.refreshPrs,
    fetchPrsInBackground: () => void m.fetchPrs(true).catch(() => undefined),
    gh: {
      shared: prSharedStore(m.saves),
      find: async () => {
        if (ghFound === undefined) ghFound = (await isGhUnstartable(m.commands)) ? null : 'gh'
        return ghFound
      },
      forget: () => {
        ghFound = undefined
      },
      run: (_s, bin, onUnstartable) => async args =>
        ghIn(runOf(m.commands), bin, (await sessionFolder(m.commands)) ?? '', onUnstartable)(args),
      noteMissing: opts.onGhMissing,
    },
    glab: {
      find: async () => {
        if (glabFound === undefined) glabFound = (await isGhUnstartable(m.commands, 'glab')) ? null : 'glab'
        return glabFound
      },
      forget: () => {
        glabFound = undefined
      },
    },
    settleWindowMs: opts.settleWindowMs,
    comparePage: comparePagePath(m.pluginRoot),
    compareInBackground: isCompareInBackground('claude-code'),
    supportsResume: true,
    newId: () => crypto.randomUUID(),
  }
}

/** The mod's SessionHost for `owner`'s conversation. A press passes its surface, which copies go to. */
export function hostOf(m: HostWriteCalls, owner: Owner, surface?: UiPressArgument['surface']): SessionHost<Session> {
  return sessionHost(m, owner, {
    update: async change => (await m.commit(owner, change)).session,
    surface,
    settleWindowMs: SETTLED_MS,
    onGhMissing: isGhMissing =>
      void m
        .commit(owner, s =>
          s.prViews.isGhMissing === isGhMissing ? s : { ...s, prViews: { ...s.prViews, isGhMissing } },
        )
        .catch(() => undefined),
    refreshPrs: () => m.fetchPrs(true, true),
  })
}
