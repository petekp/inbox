import { upgradeStatus } from '../core/domain/status-upgrade'
import { emptySession } from '../core/view/session-files'
import { statusPage } from '../core/view/status-page'
import type { StatusPage } from '../core/view/status-page'
import type { Item, Session } from '../types'
import { pageText } from './status-page-text'

export type JudgeScene = {
  now: number
  overview: unknown
  presence: Pick<Session['presence'], 'isTurnRunning' | 'turnStartedAt' | 'lastReplyAt'>
  items?: Pick<Item, 'id' | 'kind' | 'ask'>[]
}

type DrawnScene = { text: string; page: StatusPage; milestoneIds: ReadonlySet<string> }

export function drawJudgeScene(scene: JudgeScene): DrawnScene {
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
  const page = statusPage(
    {
      ...session,
      ledger: { ...session.ledger, overview, items },
      presence: { ...session.presence, ...scene.presence },
    },
    scene.now,
  )

  return { text: pageText(page), page, milestoneIds: new Set((overview.milestones ?? []).map(m => m.id)) }
}
