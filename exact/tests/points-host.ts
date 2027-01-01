import type { RowPress } from '../../core/domain/presses'
import { pressOn } from '../../core/runtime/session-presses'
import { emptySession } from '../../core/view/session-files'
import { withLasts } from '../../core/view/pressed'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { Delivery, Item, PointAnswer, Session } from '../../types'
import type { Args, Result } from '../app.contract'
import { pointsSourceOf } from '../points-source'

type Move = Args<'movePoints'>[1]
type Moved = Result<'movePoints'>
type Rules = { movePoints: (args: Args<'movePoints'>) => Moved }

const START = 1_800_000_000_000
const SESSION = 's1'
const ARRIVED: Delivery = { state: 'arrived' }
let starts = 0

const startedRules = (): Promise<Rules> => {
  starts += 1

  return import(`../tools/points-rules.ts?start=${starts}`) as Promise<Rules>
}

function asked(count: number): Session {
  const base = emptySession()
  const points = Array.from({ length: count }, (_, i) => ({ name: `Rule ${i + 1}`, text: `Words ${i + 1}` }))
  const item: Item = {
    ...{ id: 'q1', kind: 'question', label: null, ask: 'Approve the rules?', options: [], rec: null, helps: [] },
    ...{ turn: 1, at: START - 60_000, from: 'record', points },
  }

  return { ...base, ledger: { ...base.ledger, items: [item] } }
}

const withDelivery = (s: Session, delivery: Delivery): Session => {
  const last = s.lastActions.q1
  if (!last) throw new Error('No message is out.')

  return { ...s, lastActions: { ...s.lastActions, q1: { ...last, delivery } } }
}

export const LOST = { isOn: true, text: 'Delivery is not confirmed. Your reply is kept.' }
export const TOO_LATE = { text: 'The agent already has it.' }

export async function phoneAndHost(count: number) {
  let now = START
  let host = asked(count)
  let shown = host
  let version = 0
  let rules = await startedRules()
  let saved = ''
  const told: string[] = []
  const move = (type: string, change: Partial<Move> = {}): Moved => {
    const source = pointsSourceOf(shown, null, ['q1'])
    if (source === null) throw new Error('The session has no points.')
    now += 50
    const sent = { session: SESSION, version: String(version), source: JSON.stringify(source) }
    const all = { type, session: SESSION, id: 'q1', name: '', text: '', isOn: false, pressId: 0, ...change }
    const moved = rules.movePoints([[sent], all, now])
    saved = moved.book

    return moved
  }
  const pressed = (press: RowPress) => {
    now += 50
    const texts = { comparePage: '', compareInBackground: false }
    const r = pressOn(host, press, now, { settleWindowMs: SETTLED_MS, holds: NO_HOLDS }, texts)
    if ('stale' in r) throw new Error('The host refused the press.')
    host = { ...host, ledger: r.ledger, lastActions: withLasts(host.lastActions, r.lasts, r.drop) }
  }
  const arrive = () => {
    const delivery = host.lastActions.q1?.delivery
    if (delivery?.state === 'held') told.push(delivery.message)
    host = withDelivery(host, ARRIVED)
  }
  const read = () => {
    shown = host
    version += 1

    return move('read')
  }
  const out = (action: string) => {
    const press = move('read').presses.findLast(p => p.action === action)
    if (!press) throw new Error(`No ${action} is out.`)

    return press
  }

  move('restore')

  return {
    move,
    read,
    arrive,
    told,
    agentRemoves: (name: string) => {
      const items = host.ledger.items.map(i => ({ ...i, points: i.points?.filter(p => p.name !== name) ?? [] }))
      host = { ...host, ledger: { ...host.ledger, items } }
    },
    wait: (ms: number) => {
      now += ms
    },
    hostTakes: (press: { text: string }) =>
      pressed({ action: 'answer-points', id: 'q1', answers: JSON.parse(press.text) as Record<string, PointAnswer> }),
    hostCancels: () => pressed({ action: 'undo', id: 'q1' }),
    otherDeviceAnswers: (answers: Record<string, string | null>) => {
      const given = Object.entries(answers).map(([name, comment]) => [
        name,
        { comment, on: { text: name.replace('Rule', 'Words') } },
      ])
      pressed({ action: 'answer-points', id: 'q1', answers: Object.fromEntries(given) })
      arrive()
    },
    send: () => {
      move('send')

      return out('answer-points')
    },
    cancel: () => {
      move('undo')

      return out('undo')
    },
    restart: async () => {
      rules = await startedRules()

      return move('restore', { text: saved })
    },
  }
}

export const answersOn = (moved: Moved) => moved.page.points.map(p => p.comment || p.mark)
