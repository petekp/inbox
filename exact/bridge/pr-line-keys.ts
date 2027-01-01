import { createHash } from 'node:crypto'
import { takesPrPress } from '../../core/remote/remote-actions'
import { prName, prPageOf } from '../../core/domain/forge'
import { feedbackText } from '../../core/view/feedback'
import { isPrKeyPress } from '../../core/view/held-cancel'
import type { CancelPress } from '../../core/view/held-cancel'
import type { PrLinePress } from '../../core/view/pr-line'
import { pressRowId } from '../../core/view/pr-press'
import { cancelledAt } from '../../core/view/press-preconditions'
import { pendingResult } from '../../core/view/pressed'
import { isPrLinePress } from '../../core/view/status-keys'
import type { SessionView } from '../../core/view/session-view'
import type { StepsPage } from '../../core/view/steps-left'
import { prLinesOn, withPrButtons } from '../../core/view/steps-rows'
import type { AllowedAction, ViewIdentity } from './row-view'

type PressSource = {
  binding: ViewIdentity
  actions: readonly string[]
  view: SessionView
  /** The version of the session's PRs, which a press on any of them is checked against. */
  prVersion: string
  versions: Map<string, string>
  allowed: Map<string, AllowedAction>
}

/** What the client sends for a press on a PR's line, and what it says while an open is under way. */
export type PrLineKey = { key: string; version: string; pendingText: string }

const pressId = (press: PrLinePress | CancelPress): string => `${press.action} ${pressRowId(press)}`

export const prLineKeyOf = (keys: ReadonlyMap<string, PrLineKey>, press: PrLinePress | CancelPress): PrLineKey | null =>
  keys.get(pressId(press)) ?? null

/** The Status page of `view` with only the PR buttons its host takes, and the key of each press on a PR's line. The client opens a PR itself. */
export function keyedPrLines({ binding, actions, view, prVersion, versions, allowed }: PressSource): {
  page: StepsPage
  keys: Map<string, PrLineKey>
} {
  const keys = new Map<string, PrLineKey>()
  const allow = (
    press: PrLinePress | CancelPress,
    values: Pick<AllowedAction, 'localEffects'>,
    pendingText: string,
  ) => {
    const key = createHash('sha256')
      .update(JSON.stringify([binding, prVersion, press, cancelledAt(view, press)]))
      .digest('hex')
    versions.set(pressRowId(press), prVersion)
    allowed.set(key, { press, disabled: false, ...values })
    keys.set(pressId(press), { key, version: prVersion, pendingText })
  }
  const taken = withPrButtons(view.steps, action => takesPrPress(actions, action))
  for (const { ref, open, key } of prLinesOn(taken)) {
    const pr = view.prs.drawn.find(d => d.pr.ref === ref)?.pr
    const target = open && pr ? prPageOf(pr.url, pr.ref, ['https:']) : ''
    if (open && isPrLinePress(open.press) && target) {
      const localEffects = [{ kind: 'open' as const, target, name: prName(ref, pr?.number) }]
      const pendingText = feedbackText({ is: 'local', result: pendingResult(localEffects, 0) }, 'codex')
      allow(open.press, { localEffects }, pendingText)
    }
    if (key && isPrKeyPress(key.press)) allow(key.press, {}, '')
  }

  return { page: taken, keys }
}
