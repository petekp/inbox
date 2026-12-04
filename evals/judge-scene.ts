import { upgradeStatus } from '../core/domain/status-upgrade'
import { emptySession } from '../core/view/session-files'
import { statusPage } from '../core/view/status-page'
import type { Item, Session } from '../types'
import { pageText } from './status-page-text'

export type JudgeScene = {
  now: number
  overview: unknown
  presence: Pick<Session['presence'], 'isTurnRunning' | 'turnStartedAt' | 'lastReplyAt'>
  items?: Pick<Item, 'id' | 'kind' | 'ask'>[]
}

export function drawJudgeScene(scene: JudgeScene): string {
  const session = emptySession()
  const overview = upgradeStatus(scene.overview)
  if (!overview || !Number.isFinite(scene.now)) throw new Error('Invalid saved Status judge scene')
  const items: Item[] = (scene.items ?? []).map(item => ({
    ...item,
    label: null,
    options: [],
    rec: null,
    helps: [],
    turn: 1,
    at: null,
    from: 'record',
  }))
  return pageText(
    statusPage(
      {
        ...session,
        ledger: { ...session.ledger, overview, items },
        presence: { ...session.presence, ...scene.presence },
      },
      scene.now,
    ),
  )
}
