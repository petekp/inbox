import { feedbackOf, feedbackText } from '../core/view/feedback'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { checkRowId, prMarkId } from '../core/view/pr-rows'
import { withFetchedPrs } from '../core/runtime/fetched-prs'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { applied, endTurn, notePrompt, turnEnded, turnStarted } from '../core/runtime/session-turns'
import type { PrPress } from '../core/view/pr-press'
import { NO_HOLDS } from '../core/view/timing'
import type { PrView, Session } from '../types'
import { fakeHost } from './session-fake-host'
import { BLOCKED_PR, FIX_REF } from './session-helpers'

export async function blockedPrHost(refreshed: (pr: PrView, at: number) => PrView, start: PrView = BLOCKED_PR) {
  const { host, delivered } = fakeHost(async () => null)
  await host.update(s => ({
    ...s,
    ledger: { ...s.ledger, prs: [FIX_REF] },
    prViews: { ...s.prViews, views: { [FIX_REF]: start } },
  }))
  const shownWhileRefreshing: string[] = []
  const shownOn = async (rowId: string) => {
    const s = await host.read()
    const f = feedbackOf(rowId, s.lastActions[rowId], undefined, s.presence, await host.now())
    return f ? feedbackText(f, 'terminal') : null
  }
  host.refreshPrs = async () => {
    for (const id of [prMarkId(FIX_REF), checkRowId(FIX_REF, 'test')]) {
      const text = await shownOn(id)
      if (text) shownWhileRefreshing.push(text)
    }
    const at = await host.now()
    await host.update(s => withFetchedPrs(s, { [FIX_REF]: refreshed(s.prViews.views[FIX_REF]!, at) }, null, false, at))
  }

  return { host, delivered, shownWhileRefreshing, shownOn }
}

type PrHost = Awaited<ReturnType<typeof blockedPrHost>>['host']

export const pastHold = async (host: PrHost) => {
  const clock = host.now
  host.now = async () => (await clock()) + host.settleWindowMs
  await wakeAfterSettle(host)
}

export const pressPastHold = async (host: PrHost, p: PrPress) => {
  const { wakesAfterSettle } = await press(host, p, false, NO_HOLDS)
  if (wakesAfterSettle) await pastHold(host)
}

const NO_UPDATE = { closed: [], added: [], helped: [], updated: [], asked: [], todos: [] }

export const readingIn = (s: Session, text: string, now: number): Session =>
  turnStarted(notePrompt(CLAUDE_CODE, s, text, false, null).state, now)

export const turnAnswered = (s: Session, now: number): Session =>
  applied(turnEnded(endTurn(CLAUDE_CODE, s, 'Done.', false, 1), now), NO_UPDATE, now, now, false)

export const repliedTo = (s: Session, text: string, now: number): Session =>
  turnAnswered(notePrompt(CLAUDE_CODE, s, text, false, null).state, now)
