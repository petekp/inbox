import { createHash } from 'node:crypto'
import type { Result } from '../app.contract'

type Inbox = Result<'loadInbox'>
type Groups = Inbox['askGroups']

const versionOf = (json: string) => createHash('sha256').update(json).digest('hex')

export function renderVersion(view: unknown): string {
  return versionOf(JSON.stringify(view, (field, value) => (field === 'collapse' ? undefined : value)))
}

const withoutCollapse = (row: Inbox['asks'][number]) => ({ ...row, collapse: undefined })

function visibleGroups(groups: Groups) {
  return groups.map(group => ({ ...group, rows: group.rows.map(withoutCollapse) }))
}

export function sessionRowsVersion(view: Pick<Inbox, 'askGroups' | 'findingGroups' | 'connected'>, readOnly: boolean) {
  return versionOf(
    JSON.stringify([visibleGroups(view.askGroups), visibleGroups(view.findingGroups), readOnly, view.connected]),
  )
}

export function scopedRowsVersion(asks: Inbox['asks'], findings: Inbox['findings'], groups: Groups) {
  const headings = groups.map(group => [group.id, group.actions, group.result])
  return versionOf(
    JSON.stringify({ asks: asks.map(withoutCollapse), findings: findings.map(withoutCollapse), headings }),
  )
}
