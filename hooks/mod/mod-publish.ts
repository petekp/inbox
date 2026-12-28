import { startedFile, type StartedFile, startHerdrFile } from '../../core/remote/herdr-app'
import { startLocalPress } from '../../core/remote/local-press'
import type { LocalPressOutcome } from '../../core/domain/session-tree'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import type { ShownElsewhere } from '../../core/runtime/host-prs'
import { sessionFolder } from './mod-commands'
import { publishToHerdr } from './mod-herdr'
import { wakeLocalPresses } from './mod-local-presses'
import { checkDelegatesIfDue } from './mod-pane-open'
import type { Mod } from './mod-ports'
import { scheduleSendWake } from './mod-press-run'
import { pollPrs } from './mod-prs'
import { pressOutcomes, removeModSummary, writeModSummary } from './mod-summary'
import { readRemoteState } from './mod-saves'
import { conversation, currentOwner } from './mod-sessions'
import { mod, sessionState, viewerLeases } from './mod-state'

type PublishCalls = Pick<
  Mod,
  | 'atoms'
  | 'clock'
  | 'pane'
  | 'saves'
  | 'history'
  | 'commands'
  | 'herdr'
  | 'pluginRoot'
  | 'commit'
  | 'sendUi'
  | 'publishStatus'
  | 'syncLook'
  | 'hostOf'
  | 'fetchPrs'
>

export async function publishStatus(m: PublishCalls, isEnding = false, isExit = false): Promise<boolean> {
  const id = conversation.id
  const summary = isEnding
    ? removeModSummary(m, id)
    : writeModSummary(m, id, async () => {
        const [session, root, dialogs] = await Promise.all([
          m.atoms.session.read(),
          sessionFolder(m.commands),
          m.atoms.dialogs.read(),
        ])
        const dialog = dialogs[0] ? { kind: dialogs[0].kind, text: dialogs[0].text } : null
        return { root: root ?? '', session, dialog }
      }).then(isClaimed => {
        if (isClaimed) wakeLocalPresses()
      })
  const [isTaken] = await Promise.all([
    publishToHerdr(
      m.herdr,
      isEnding ? conversation.id : null,
      async () => {
        const [session, dialogs, unreadable] = await Promise.all([
          m.atoms.session.read(),
          m.atoms.dialogs.read(),
          m.atoms.unreadable.read(),
        ])

        const root = (await sessionFolder(m.commands)) ?? ''

        return {
          id: conversation.id,
          root,
          session,
          dialogs,
          ...(await readRemoteState(m.saves, conversation.id, session, viewerLeases.peek(conversation.id))),
          isUnread: unreadable === conversation.id,
          isSendHeld: sessionState.isSendHeld,
          pressesReadAt: mod.herdrReads?.at,
        }
      },
      isExit,
    ),
    isExit ? null : summary,
  ])

  return isTaken
}

const pressHost = (m: PublishCalls, id: string) => ({
  ...m.hostOf(currentOwner(), 'terminal'),
  refreshPrsIfDue: async (shown: ShownElsewhere) => void pollPrs(m, shown).catch(() => undefined),
  checkDelegatesIfDue: async () => void checkDelegatesIfDue(m).catch(() => undefined),
  viewers: viewerLeases.of(id, () => void m.publishStatus()),
  commands: m.saves.commands?.(id, () => void m.publishStatus()),
})

function wakeWhenSettled(m: PublishCalls) {
  const owner = currentOwner()
  return (outcome: { wakesAfterSettle: boolean }) => {
    if (outcome.wakesAfterSettle) scheduleSendWake(m, owner)
  }
}

/** Applies a Herdr look's press, and gives what waits for the agent's turn. Null when it is for another conversation. */
export async function herdrPress(m: PublishCalls, id: string, f: HerdrFile): Promise<StartedFile | null> {
  if (id !== conversation.id) return null

  const wake = wakeWhenSettled(m)
  return startedFile(await startHerdrFile(pressHost(m, id), f, id), wake)
}

/**
 * Applies a scoped inbox's press, as `startLocalPress` says, and gives what waits for the agent's turn. Null when it is
 * for another conversation.
 */
export async function localPress(m: PublishCalls, id: string, f: HerdrFile): Promise<StartedFile | null> {
  if (id !== conversation.id) return null
  const record = (pressId: string, outcome: LocalPressOutcome) => pressOutcomes.add(id, pressId, outcome)

  const wake = wakeWhenSettled(m)
  return startedFile(await startLocalPress(pressHost(m, id), f, record), wake)
}
