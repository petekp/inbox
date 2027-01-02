import type { SessionSummary } from '../../core/domain/session-tree'
import type { LiveTerminal } from '../../core/view/scoped-view'
import { saidBy } from '../../core/view/still-page'

type Listed = { summaries: readonly SessionSummary[]; terminals: readonly LiveTerminal[] }

/**
 * What row `id` of a list asks, with when it arrived, or null for one that no session read has. A pull request's row
 * goes by its words alone, since its time moves with each commit. A helper's goes by when it began to wait, where Herdr
 * says so.
 */
function askedOn(id: string, { summaries, terminals }: Listed): string | null {
  const terminal = terminals.find(t => id === `scoped-blocked ${t.address}`)
  if (terminal) return terminal.isBlocked ? String(terminal.stateSince) : null
  for (const { sessionKey, asks, findings, delegates } of summaries) {
    const isOwn = (row: { id: string }) => id === `scoped:${sessionKey}/${row.id}`
    const ask = asks.find(isOwn)
    if (ask) return JSON.stringify([saidBy({ ask }), ask.kind === 'pr' ? null : ask.at])
    const finding = findings.find(isOwn)
    if (finding) return JSON.stringify([finding.title, finding.detail, finding.at])
    const isHelper = (d: { ref?: string; name: string }) => id === `scoped-blocked ${sessionKey} ${d.ref ?? d.name}`
    if (delegates.some(d => d.status === 'blocked' && isHelper(d))) return 'blocked'
  }

  return null
}

const isOfSession = (id: string, sessionKey: string): boolean =>
  id.startsWith(`scoped:${sessionKey}/`) || id.startsWith(`scoped-blocked ${sessionKey} `)

/** The rows of a list that the person put off for later, by id, with what each asked then. */
export class PutOffRows {
  private readonly asked = new Map<string, string | null>()
  /** The row put off last, from which the cursor goes on, until the person moves it. */
  passing: string | null = null
  /** What the sessions listed in the last draw. */
  private listed: Listed = { summaries: [], terminals: [] }

  add(id: string): void {
    this.asked.set(id, askedOn(id, this.listed))
    this.passing = id
  }

  /** Takes each row that now asks something else, or nothing, out of `collapsed`. One of a session with no read stays. */
  settle(collapsed: Set<string>, listed: Listed & { unread: readonly string[] }): void {
    this.listed = listed
    for (const [id, was] of this.asked) {
      if (listed.unread.some(key => isOfSession(id, key))) continue
      const isSame = askedOn(id, listed) === was
      if (!isSame) collapsed.delete(id)
      if (!isSame || !collapsed.has(id)) this.asked.delete(id)
    }
  }
}
