import { choiceId } from '../core/domain/choices'
import { parseStatus } from '../core/domain/status'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { applyStatus } from '../core/domain/status-ops'
import { wakeAfterSettle } from '../core/runtime/host-press'
import type { SendOutcome } from '../core/runtime/session-presses'
import { choicesListed, noteShown } from '../core/runtime/session-presence'
import { pruned } from '../core/runtime/session-presses'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS, SETTLED_MS, type Holds } from '../core/view/timing'
import type { Session } from '../types'
import { fakeHost } from './session-fake-host'
import { contractSessions } from './view-contract-sessions'

export const NOW = 1_000_000

export const ACCEPTED: SendOutcome = { state: 'accepted', queuedId: null, isInTurn: true }
export const REJECTED: SendOutcome = { state: 'rejected', reason: 'the chat is closed' }

export async function away(answer: SendOutcome = ACCEPTED, change: (s: Session) => Session = s => s) {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  if (!found) throw new Error('no contract session has a choice made alone')
  const clock = { now: NOW }
  const delivered: string[] = []
  const host = {
    ...fakeHost(async () => 'NONE').host,
    now: () => clock.now,
    settleWindowMs: SETTLED_MS,
    deliver: async (_s: Session, text: string) => {
      delivered.push(text)
      return answer
    },
  }
  await host.update(async () => change(found.session))
  const [choice, other] = found.session.ledger.overview?.decided ?? []
  if (!choice || !other) throw new Error('the session has no two choices')
  const id = choiceId(choice)
  const view = async (holds: Holds = NO_HOLDS) => sessionView(await host.read(), clock.now, SETTLED_MS, holds)
  const reply = async () => (await view()).steps.decided?.choices.find(c => c.id === id)?.reply
  const look = async () => {
    const startedAt = clock.now
    clock.now += SETTLED_MS + LOOK_MIN_MS + 1
    await host.update(async s => {
      const ids = (s.ledger.overview?.decided ?? []).map(choiceId)
      return noteShown(choicesListed(s, ids), startedAt, clock.now)
    })
  }
  const decide = (line: string) =>
    host.update(async s => {
      const answer = parseStatus(line)
      if (answer === null) throw new Error('the line does not parse')
      const overview = applyStatus(s.ledger.overview, answer, clock.now, new Set())
      return pruned({ ...s, ledger: { ...s.ledger, overview } }, clock.now)
    })
  const settle = async () => {
    clock.now += SETTLED_MS + 1
    await wakeAfterSettle(host)
  }

  return { host, clock, delivered, choice, other, id, view, reply, settle, look, decide }
}
