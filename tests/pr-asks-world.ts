import { CLAUDE_CODE } from '../core/domain/model-text'
import type { RowPress } from '../core/domain/presses'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { withFetchedPrs } from '../core/runtime/fetched-prs'
import { pruned } from '../core/runtime/session-presses'
import { applied, endTurn, notePrompt, turnEnded, turnStarted, withWorkLeft } from '../core/runtime/session-turns'
import { emptySession } from '../core/view/session-files'
import type { PrPress } from '../core/view/pr-press'
import { NO_HOLDS } from '../core/view/timing'
import type { Item, PrThread, PrView, Session } from '../types'
import { BLOCKED_PR } from './session-helpers'
import { fakeHostWith } from './session-script'

export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

export const comment = (id: string, change: Partial<PrThread> = {}): PrThread => ({
  id,
  author: 'sam',
  reply: null,
  isWaiting: true,
  isOutdated: false,
  isLinesChanged: false,
  path: 'a.ts',
  line: 1,
  body: 'Please rename this.',
  url: `https://github.com/acme/app/pull/12#${id}`,
  at: 1,
  ...change,
})

export const passing = { name: 'test', bucket: 'pass', url: null } as const
export const failing = { name: 'test', bucket: 'fail', url: null } as const

export const cleanPr = (number: number, change: Partial<PrView> = {}): PrView => ({
  ...BLOCKED_PR,
  ref: `acme/app#${number}`,
  number,
  title: `Work ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  mergeable: 'MERGEABLE',
  reviewDecision: 'APPROVED',
  headSha: `sha${number}`,
  checks: [passing],
  ...change,
})

export const question = (id: string, ask: string, change: Partial<Item> = {}): Item => ({
  id,
  kind: 'question',
  label: null,
  ask,
  options: ['Yes', 'No'],
  rec: null,
  helps: [],
  turn: 1,
  at: 1,
  from: 'record',
  ...change,
})

const NO_UPDATE = { closed: [], added: [], helped: [], updated: [], asked: [], todos: [] }

export function prAsksWorld({ made = [] as string[] } = {}) {
  let clock = 1_000_000
  const empty = emptySession()
  let state: Session = { ...empty, ledger: { ...empty.ledger, prs: made, madePrs: made } }
  const save = (s: Session) => {
    state = pruned(s, clock)
  }
  const { host, delivered } = fakeHostWith<Session>({
    read: async () => state,
    update: async change => {
      save(await change(state))
      return state
    },
    exclusive: async fn => ({ acquired: true, value: await fn() }),
  })(async () => null)
  host.now = () => clock
  host.refreshPrs = async () => {
    const views = Object.fromEntries(
      Object.entries(state.prViews.views).map(([ref, pr]) => [ref, { ...pr, fetchedAt: clock }]),
    )
    save(withFetchedPrs(state, views, state.prViews.branchRef, false, clock))
  }

  const wait = (ms: number) => {
    clock += ms
    save(state)
  }
  const start = (prompt = 'Go on') => {
    clock += 1000
    save(turnStarted(notePrompt(CLAUDE_CODE, state, prompt, false, null).state, clock))
  }
  const end = ({ isWorkLeft = false } = {}) => {
    clock += 1000
    const ended = turnEnded(endTurn(CLAUDE_CODE, state, 'Done.', false, clock), clock, clock, 'finished')
    save(withWorkLeft(applied(ended, NO_UPDATE, clock, clock, false), isWorkLeft))
  }

  return {
    host,
    delivered,
    wait,
    start,
    end,
    turn: () => {
      start()
      end()
    },
    fetch: (prs: PrView[], branchRef: string | null = state.prViews.branchRef) => {
      clock += 1000
      const views = Object.fromEntries(prs.map(pr => [pr.ref, { ...pr, fetchedAt: clock }]))
      save(withFetchedPrs(state, views, branchRef, false, clock))
    },
    failRead: (ref: string, error: string) => {
      clock += 1000
      const view = state.prViews.views[ref]
      if (!view) throw new Error(`no view of ${ref}`)
      save(withFetchedPrs(state, { [ref]: { ...view, error } }, state.prViews.branchRef, false, clock))
    },
    set: (change: (s: Session) => Session) => save(change(state)),
    record: (item: Item) => save({ ...state, ledger: { ...state.ledger, items: [...state.ledger.items, item] } }),
    press: async (p: RowPress | PrPress) => {
      clock += 1000
      return press(host, p, false, NO_HOLDS)
    },
    sent: () => wakeAfterSettle(host),
    read: () => state,
    now: () => clock,
    rows: () => state.ledger.items.flatMap(i => (i.prAsk ? [`${i.prAsk.is} ${i.id}: ${i.ask}`] : [])),
    needs: () => state.ledger.items.flatMap(i => i.prAsk?.needs ?? []),
    outcomes: () => state.ledger.closed.flatMap(c => (c.item?.prAsk ? [`${c.id} ${c.how}: ${c.outcome}`] : [])),
  }
}
