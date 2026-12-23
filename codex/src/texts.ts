import { CLOSE_ID_RULE } from '../../core/domain/inbox-text'
import { AGENT_NAMES } from '../../core/domain/client-features'
import type { Host } from '../../core/domain/model-text'
import type { InboxView } from '../../core/view/view'
import type { RowView } from '../../core/view/rows'
import { rowHandle } from '../../core/view/rows'

export const CODEX: Host = {
  agent: AGENT_NAMES.codex,
  surface: 'the Inbox tab',
  band: null,
  findingsIn: 'the Finds section of the Inbox tab',
  prsIn: 'the PRs section of the Inbox tab',
  recordTool: 'mcp__inbox__record',
  closeTool: 'mcp__inbox__close',
  splitsPlanIntoSubjects: true,
  keepsFollowUpsOutsideDoneMilestones: true,
  keepsHeldResultsOpen: true,
  askRules:
    "Passing checks and a teammate's approval are about the code, not the user's OK to merge: ask as a question, and merge only after the user says to. When the user has already told you to merge, merge and do not ask again.",
  intro:
    'The inbox plugin shows the user what waits on them: your open questions and the tasks only they can do, and your findings, in the Inbox tab beside the conversation.',
}

export const INBOX_DESCRIPTION =
  'What waits on the user in this conversation: open questions, tasks and findings, as text. Call it only when the user asks to see the inbox or what waits on them. It does not open the Inbox tab; the user opens that from the side panel.'

export const VIEW_DESCRIPTION =
  'For the Inbox tab only: what the tab shows for this conversation, or its demo. Do not call it; to tell the user what waits on them, call inbox.'

export function inboxToolText(v: InboxView): string {
  const isOpen = (r: RowView) => r.state.is === 'open'
  const groups: [string, RowView[]][] = [
    ['Questions:', v.needsYou.questions.filter(isOpen)],
    ['Tasks:', v.needsYou.tasks.filter(isOpen)],
    ['Findings:', v.findings.rows.filter(isOpen)],
  ]
  const needs = v.needsYou.count
  const findings = v.findings.count
  if (needs === 0 && findings === 0) return 'Nothing waits on the user.'
  const counts = [
    needs > 0 ? `${needs} ${needs === 1 ? 'waits' : 'wait'} on the user` : null,
    findings > 0 ? (findings === 1 ? '1 finding' : `${findings} findings`) : null,
  ].filter(x => x !== null)
  const out = [counts.join(' · '), CLOSE_ID_RULE]
  for (const [title, rows] of groups) {
    if (rows.length === 0) continue
    out.push(title)
    for (const r of rows) out.push(rowLine(r))
  }
  out.push('Open the Inbox tab to act on these.')

  return out.join('\n')
}

function rowLine(r: RowView): string {
  if (r.finding) return `${rowHandle(r)} ${r.finding.kind}: ${r.title} (close id: ${r.id})`
  const item = r.item
  const options = item && item.options.length > 0 ? `; options: ${item.options.join(' / ')}` : ''
  const rec = item?.rec ? `; recommended: ${item.rec}` : ''

  return `${rowHandle(r)} "${r.title}"${options}${rec} (close id: ${r.id})`
}
