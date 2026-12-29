import { asksOnOfferRow } from '../core/domain/milestone-offer'
import { CLAUDE_CODE } from '../core/domain/model-text'
import type { RowPress } from '../core/domain/presses'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { runUpdates } from '../core/runtime/session-host'
import { pruned, recorded } from '../core/runtime/session-presses'
import { endTurn, notePrompt, turnEnded, turnStarted, withWorkLeft } from '../core/runtime/session-turns'
import { drawnPreconditions } from '../core/view/press-preconditions'
import { allRows } from '../core/view/rows'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import type { Item, Session, TurnEnd } from '../types'
import { fakeHostWith } from './session-script'

export const PLAN = [
  { name: 'Phase 1: export', status: 'working' },
  { name: 'Phase 2: import' },
  { name: 'Phase 3: search' },
]
export const START_IMPORT = 'Start “Phase 2: import”?'
export const READY = 'OFFER: m2 | Push first'

type Answers = { ledger?: string | null; status?: string | null }
type Turn = Answers & {
  prompt?: string
  reply?: string
  how?: TurnEnd['how']
  isWorkLeft?: boolean
  during?: (s: Session) => Session
}

const shownIn = (s: Session) => {
  const onButtons = asksOnOfferRow(s.ledger)
  return s.ledger.items.filter(i => !onButtons.includes(i))
}
const rowOf = (i: Item) => `${i.id} ${i.ask} [${i.options.join(' / ')}]${i.rec ? ` rec ${i.rec}` : ''}`

export async function offerWorld({ plan = PLAN, isDelegate = false }: { plan?: object[]; isDelegate?: boolean } = {}) {
  let state = emptySession()
  let isHeld = false
  let refusal: string | null = null
  let answers: Answers = {}
  const prompts: string[] = []
  const drawn: string[] = []
  const { host: made, delivered } = fakeHostWith<Session>({
    read: async () => state,
    update: async change => {
      state = pruned(await change(state), 1_000_000)
      drawn.push(shownIn(state).map(rowOf).join('; '))
      return state
    },
    exclusive: async fn => {
      if (isHeld) return { acquired: false }
      isHeld = true
      try {
        return { acquired: true, value: await fn() }
      } finally {
        isHeld = false
      }
    },
  })(async prompt => {
    prompts.push(prompt)
    const isStatus = prompt.includes('<subjects>')
    const { ledger = 'NONE', status = 'NO CHANGE' } = answers

    return isStatus ? status : ledger
  })
  const host = {
    ...made,
    delegate: async () => (isDelegate ? { parent: null } : null),
    deliver: async (...sent: Parameters<typeof made.deliver>) => {
      if (refusal !== null) return { state: 'rejected' as const, reason: refusal }
      return made.deliver(...sent)
    },
  }
  const view = async () => sessionView(state, await host.now(), host.settleWindowMs, { ...NO_HOLDS, shownSince: 1 })
  const call = (tool: 'record' | 'set_milestones', args: Record<string, unknown>) =>
    host.update(async s => recorded(CLAUDE_CODE, s, tool, args, await host.now(), TOOL_FIELDS, null).state)
  const start = (prompt: string) =>
    host.update(async s => turnStarted(notePrompt(CLAUDE_CODE, s, prompt, false, null).state, await host.now()))
  const end = async ({ reply = 'Done.', how = 'finished', isWorkLeft = false, ...given }: Turn = {}) => {
    answers = given
    await host.update(async s => withWorkLeft(turnEnded(s, await host.now(), undefined, how), isWorkLeft))
    if (how !== 'finished') return
    await host.update(async s => endTurn(CLAUDE_CODE, s, reply, false, await host.now()))
    await runUpdates(host)
  }
  const turn = async ({ prompt = 'Go on', during = s => s, ...rest }: Turn = {}) => {
    await start(prompt)
    await host.update(during)
    await end(rest)
  }

  await host.update(async s => ({ ...s, place: { folder: '/notes', branch: 'notes-export' } }))
  await call('set_milestones', { goal: 'Notes 3.0 in the store', milestones: plan })

  return {
    host,
    call,
    start,
    end,
    turn,
    prompts,
    drawn,
    delivered,
    read: () => state,
    set: (change: (s: Session) => Session) => host.update(change),
    rows: () => shownIn(state).map(rowOf),
    view,
    refuse: (reason: string | null) => {
      refusal = reason
    },
    press: (p: RowPress) => press(host, p, false, NO_HOLDS),
    tap: async (label: string) => {
      const shown = await view()
      const button = allRows(shown)
        .flatMap(row => row.actions)
        .find(a => a.label === label)
      if (!button) throw new Error(`no row draws ${label}`)
      return press(host, button.press, false, NO_HOLDS, undefined, drawnPreconditions(shown, button.press))
    },
    send: async () => {
      await wakeAfterSettle({ ...host, now: async () => (await host.now()) + host.settleWindowMs })
      return delivered.at(-1) ?? ''
    },
  }
}
