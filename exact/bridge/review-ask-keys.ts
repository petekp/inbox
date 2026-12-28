import { createHash } from 'node:crypto'
import { takesReviewAsk } from '../../core/remote/remote-actions'
import { prMarkId } from '../../core/view/pr-rows'
import { rowsOutsideFolds, stepsFolds, withoutReviewAsks } from '../../core/view/steps-rows'
import type { StepsPage } from '../../core/view/steps-left'
import type { AllowedAction, ViewIdentity } from './row-view'

type AskSource = {
  binding: ViewIdentity
  actions: readonly string[]
  /** The version of the session's PRs, which a press on any of them is checked against. */
  prVersion: string
  versions: Map<string, string>
  allowed: Map<string, AllowedAction>
}

/** `page` with the presses its host takes on a PR line, and the key of each Ask again it draws, by the PR's row. */
export function reviewAsks(
  page: StepsPage,
  { binding, actions, prVersion, versions, allowed }: AskSource,
): { page: StepsPage; keys: Map<string, string> } {
  const keys = new Map<string, string>()
  if (!takesReviewAsk(actions)) return { page: withoutReviewAsks(page), keys }
  for (const row of [...rowsOutsideFolds(page), ...stepsFolds(page).flatMap(f => f.rows)]) {
    const press = row.kind === 'link' ? row.review?.askAgain?.press : undefined
    if (press?.action !== 'pr-ask-review') continue
    const id = prMarkId(press.ref)
    const key = createHash('sha256')
      .update(JSON.stringify([binding, prVersion, press]))
      .digest('hex')
    versions.set(id, prVersion)
    allowed.set(key, { press, disabled: false })
    keys.set(id, key)
  }

  return { page, keys }
}
