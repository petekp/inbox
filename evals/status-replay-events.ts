import { childStarted, childWorked, delegatesSettled } from '../core/domain/children'
import { goalPressed } from '../core/domain/goal-press'
import { closeFinding } from '../core/domain/ledger-close'
import type { RowPress } from '../core/domain/presses'
import { childEnded, lookEnded, lookStarted } from '../core/domain/status-children'
import type { HerdrAgent } from '../core/remote/herdr'
import { GOAL_KEYS_ID } from '../core/view/status-keys'
import type { ChildKind, Item, Ledger, Session } from '../types'

/** Something a host reports between calls, which the replay runs through the host's own reducers. */
export type HostEvent =
  | { child: 'start'; ref: string; kind: ChildKind; name: string }
  | { child: 'act'; ref: string }
  | { child: 'end'; ref: string }
  /** The delegate with `ref` finishes: Herdr shows it done, and every other running delegate still working. */
  | { child: 'finish'; ref: string }
  /** Herdr shows the delegate with `ref` working, with `focus` as its session's focus. */
  | { child: 'focus'; ref: string; focus: string }
  /** The person shows the Status tab for this many seconds. */
  | { look: number }
  /** A fetch finds the PR with `ref` merged, or closed without merging. */
  | { pr: 'merged' | 'closed'; ref: string }
  /** An ask opens or closes, in a replay that runs no ledger call. */
  | { askOpens: { id: string; ask: string; kind?: Item['kind']; options?: string[] } }
  | { askCloses: string }
  /** The finding with this id closes, in a replay that runs no ledger call. */
  | { findingCloses: string }
  /** The person presses Remove goal, or types a goal, through the host's own press. */
  | { press: 'remove-goal' }
  | { press: 'type'; text: string }

function itemOf(e: Extract<HostEvent, { askOpens: unknown }>['askOpens'], turn: number, at: number): Item {
  return {
    id: e.id,
    kind: e.kind ?? 'question',
    label: null,
    ask: e.ask,
    options: e.options ?? [],
    rec: null,
    helps: [],
    turn,
    at,
    from: 'record',
  }
}

/** What Herdr shows at `now`: every running delegate working, but the one with `ref` as `shown` says. */
function herdrShows(o: Ledger['overview'], ref: string, shown: HerdrAgent, now: number): Ledger['overview'] {
  const running = (o?.children ?? []).filter(c => c.kind === 'delegate' && c.endedAt === null)
  const agent = (r: string): HerdrAgent => (r === ref ? shown : { status: 'working', focus: null })

  return delegatesSettled(o, new Map(running.map(c => [c.ref.replace(/^herdr:/, ''), agent(c.ref)])), now)
}

export function withEvent(s: Session, e: HostEvent, now: number): Session {
  const o = s.ledger.overview
  const withStatus = (overview: Ledger['overview']) => ({ ...s, ledger: { ...s.ledger, overview } })
  if ('child' in e) {
    if (e.child === 'start') return withStatus(childStarted(o, e, now))
    if (e.child === 'finish') return withStatus(herdrShows(o, e.ref, { status: 'done', focus: null }, now))
    if (e.child === 'focus') return withStatus(herdrShows(o, e.ref, { status: 'working', focus: e.focus }, now))
    return withStatus(e.child === 'act' ? childWorked(o, e.ref, now) : childEnded(o, e.ref, now))
  }
  if ('pr' in e) {
    const view = s.prViews.views[e.ref]
    if (view === undefined) throw new Error(`the replay has no open PR ${e.ref}`)
    const ended = { ...view, state: e.pr === 'merged' ? 'MERGED' : 'CLOSED' }
    return { ...s, prViews: { ...s.prViews, views: { ...s.prViews.views, [e.ref]: ended } } }
  }
  if ('look' in e) return withStatus(lookEnded(lookStarted(o, now), now + e.look * 1000, 'all'))
  if ('press' in e) {
    const press: RowPress =
      e.press === 'type' ? { action: 'type', id: GOAL_KEYS_ID, text: e.text } : { action: e.press, id: GOAL_KEYS_ID }
    const r = goalPressed(s.ledger, press, kind => ({ kind, action: GOAL_KEYS_ID, text: e.press, at: now }), now)
    // A Remove goal press with no goal set finds nothing, as in the product; the step's rules report the miss.
    return 'stale' in r ? s : { ...s, ledger: r.ledger }
  }
  if ('askOpens' in e)
    return { ...s, ledger: { ...s.ledger, items: [...s.ledger.items, itemOf(e.askOpens, s.ledger.turn, now)] } }

  if ('findingCloses' in e)
    return { ...s, ledger: closeFinding(s.ledger, e.findingCloses, { how: 'done', outcome: 'Fixed' }, now) }

  return { ...s, ledger: { ...s.ledger, items: s.ledger.items.filter(i => i.id !== e.askCloses) } }
}
