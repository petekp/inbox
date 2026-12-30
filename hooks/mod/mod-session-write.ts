import type { Ledger, Session } from '../../types'
import { readUi } from './mod-drawn'
import { historyRecord } from './mod-history'
import type { Mod } from './mod-ports'
import { changeSaved, pendingDrawnSave, save } from './mod-saves'
import {
  type Changed,
  type Committed,
  currentOwner,
  isCurrent,
  MAX_TRIES,
  type ModSession,
  type Owner,
} from './mod-sessions'
import { emptySession, upgradeSession } from '../../core/view/session-files'
import { withMilestoneOfferSettled } from '../../core/view/milestone-offer-settled'
import { pruned } from '../../core/runtime/session-presses'
import { movedLegacyCommands } from '../../core/runtime/command-store'
import { heldReplies } from '../../core/view/timing'
import { typedWords } from '../../core/view/typed-words'
import { viewerLeases } from './mod-state'

type SessionWriteCalls = Pick<
  Mod,
  | 'atoms'
  | 'writeSession'
  | 'clock'
  | 'pane'
  | 'saves'
  | 'history'
  | 'commit'
  | 'sendUi'
  | 'publishStatus'
  | 'syncLook'
  | 'tellAway'
  | 'lookForNamed'
>

/**
 * Replaces the drawn session outside the write loop, as a conversation switch or load does, and settles the row that
 * offers the next milestone. A change that returns the session it was given writes nothing.
 */
export async function replaceDrawn(
  m: Pick<Mod, 'writeSession'> & { atoms: Pick<Mod['atoms'], 'session'> },
  change: (s: ModSession) => Session,
): Promise<ModSession> {
  const cur = await m.atoms.session.read()
  if (change(cur) === cur) return cur

  return m.writeSession(s => ({ ...withMilestoneOfferSettled(change(s)), revision: s.revision + 1 }))
}

/**
 * Changes the session of `owner`. While its conversation is drawn, the change runs on the drawn session and is
 * written only if no other write landed meanwhile; otherwise it runs again on what landed. Once the conversation
 * moved on, the change goes to its saved session. A change that returns the session it was given writes nothing.
 * Every write saves the pane's `held` rows and its showing of the real session, and prunes the session with `pruned`.
 * A write that changes more than the running turn saves, with what the person typed in the pane.
 */
export async function changeSession(
  m: SessionWriteCalls,
  owner: Owner,
  change: (s: Session) => Session | Promise<Session>,
  held: Set<string>,
): Promise<Changed> {
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    // A change for no conversation, made before the first load, is not saved: the load replaced its session.
    if (!isCurrent(owner) && owner.id === '')
      return { before: emptySession(), after: emptySession(), isDrawn: false, unsaved: null }
    if (!isCurrent(owner)) return changeSaved(m.saves, owner.id, change, m.history)
    const drawn = await m.atoms.session.read()
    // A hot reload can leave a session an earlier build wrote. The fetch that is running still runs.
    const upgraded = upgradeSession(drawn)
    const before = { ...upgraded, prViews: { ...upgraded.prViews, isFetching: drawn.prViews.isFetching } }
    const changed = await change(before)
    const record = await historyRecord(m.history, owner.id, before, changed)
    if (changed === before) return { before, after: before, isDrawn: true, unsaved: null }
    // A resume drops the running turn, so a write that changes only the turn, such as each tool call's activity,
    // leaves the saved copy alone.
    const isTurnOnly = (Object.keys(changed) as (keyof Session)[]).every(k => k === 'turn' || changed[k] === before[k])
    const [ui, demo] = await Promise.all([readUi(m), m.atoms.demo.read()])
    const leases = viewerLeases.peek(owner.id)
    const commands = m.saves.commands?.(owner.id)
    const moved = commands ? await movedLegacyCommands(commands, changed, m.saves.log) : changed
    const typed = isTurnOnly || demo !== null ? moved.typed : typedWords(ui, moved.lastActions)
    const kept = pruned(
      { ...moved, typed, heldRows: [...held], shownSince: demo === null ? ui.shownSince : null },
      await m.clock.now(),
      leases,
    )
    const needsSave = owner.id !== '' && !isTurnOnly
    const isUnreadable = needsSave && (await m.atoms.unreadable.read()) === owner.id
    let landed: ModSession | null = null
    const writing = m
      .writeSession(cur => {
        if (!isCurrent(owner) || cur.revision !== drawn.revision) {
          landed = null
          return cur
        }
        landed = { ...kept, revision: drawn.revision + 1 }
        return landed
      })
      .then(async (): Promise<Changed | null> => {
        if (!landed) return null
        const unsaved = !needsSave ? null : isUnreadable ? 'unreadable' : await save(m.saves, owner, landed, record)
        return { before, after: landed, isDrawn: isCurrent(owner), unsaved }
      })
    const committed = await (needsSave ? pendingDrawnSave(owner.id, writing) : writing)
    if (committed) return committed
  }
  throw new Error('The session kept changing under this write.')
}

/**
 * Changes `owner`'s session, keeping the rows the person replies on. After a write to the drawn session, the status
 * line follows it, rows that just closed redraw as they leave, and the pane moves to rows that arrived.
 */
export async function commit(
  m: SessionWriteCalls,
  owner: Owner,
  change: (s: Session) => Session | Promise<Session>,
): Promise<Committed> {
  const ui = await readUi(m)
  const { before, after, isDrawn, unsaved } = await changeSession(
    m,
    owner,
    change,
    new Set(Object.keys(heldReplies(ui))),
  )
  const committed = { session: after, unsaved }
  if (!isDrawn || after === before) return committed
  if (before.ledger.overview === null && after.ledger.overview !== null) void m.syncLook()
  void m.publishStatus()
  void m.tellAway()
  void m.lookForNamed()
  void m.sendUi(['read'])

  return committed
}

/** Changes the ledger of `owner`'s session. */
export function commitLedger(
  m: Pick<Mod, 'commit'>,
  change: (l: Ledger) => Ledger,
  owner: Owner = currentOwner(),
): Promise<Committed> {
  return m.commit(owner, s => ({ ...s, ledger: change(s.ledger) }))
}
