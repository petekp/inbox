import { isSubjectSeen, workSeenAt } from '../core/domain/status-children'
import { isOpen } from '../core/domain/status-limits'
import { statusListRows } from '../core/view/status-folds'
import type { StatusRow } from '../core/view/status-page'
import { NAMED_FOLD_TEXT, namedFoldMore } from '../core/view/status-page-parts'
import type { SessionStatus } from '../types'
import { shownOf } from './status-rule-helpers'
import type { Rule } from './status-rules'

type ClosedStatus = keyof typeof NAMED_FOLD_TEXT
type ClosedPiece = { id: string; name: string; status: ClosedStatus }

const CLOSED_STATUSES: ClosedStatus[] = ['done', 'dropped']

/** The closed work the page must show: each closed subject and each finished delegate the person has not seen. A delegate under an open or unseen subject is left out, since that subject stands for it. */
function unseenClosedWork(o: SessionStatus): ClosedPiece[] {
  const subjects = shownOf(o)
  const isHeld = (subjectId: string | null) =>
    subjects.some(s => s.id === subjectId && (isOpen(s) || !isSubjectSeen(o, s)))
  const closed = subjects.flatMap(s =>
    (s.status === 'done' || s.status === 'dropped') && !isSubjectSeen(o, s)
      ? [{ id: s.id, name: s.name, status: s.status }]
      : [],
  )
  const finished = o.children.flatMap(c => {
    const isUnseen = c.endedAt !== null && c.endedAt > (workSeenAt(o, c.id) ?? -Infinity)
    return c.delegateState === 'finished' && isUnseen && !isHeld(c.subjectId)
      ? [{ id: c.id, name: c.name, status: 'done' as const }]
      : []
  })

  return [...closed, ...finished]
}

type NamedLine = { status: ClosedStatus; text: string; hidden: number; workIds: string[] }

/** The "Done:" and "Dropped:" lines on the page, each with how many more pieces it counts and the work a look at it counts as seen. */
function namedLines(rows: StatusRow[]): NamedLine[] {
  return rows.flatMap(r => {
    if (r.kind !== 'fold') return []
    const status = CLOSED_STATUSES.find(s => new RegExp(`^(.+-)?also-${s}$`).test(r.id))
    if (!status) return []
    const hidden = Number(r.text.match(/, \+(\d+) more$/)?.[1] ?? 0)
    return [{ status, text: r.text, hidden, workIds: r.workIds }]
  })
}

/** What the line reads when it names exactly the work a look at it counts as seen. */
function textNaming(line: NamedLine, nameOf: (id: string) => string): string {
  const more = line.hidden > 0 ? [namedFoldMore(line.hidden)] : []

  return `${NAMED_FOLD_TEXT[line.status]}${[...line.workIds.map(nameOf), ...more].join(', ')}`
}

export const FINISHED_RULES: Rule[] = [
  {
    id: 'finished-named',
    reads: 'facts',
    property: 10,
    text: 'Every subject that finished or was dropped, and every finished delegate no other row stands for, is drawn as a row, or named or counted in the "Done:" or "Dropped:" line, until the person has seen it. A look at that line counts only the work it names as seen.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      if (!o) return []
      const rows = statusListRows(result.page)
      const lines = namedLines(rows)
      const names = new Map([...o.subjects, ...o.children].map(x => [x.id, x.name]))
      const nameOf = (id: string) => names.get(id) ?? id
      const shownIds = new Set([
        ...rows.flatMap(r => (r.kind === 'subject' || r.kind === 'child' ? [r.id] : [])),
        ...lines.flatMap(l => l.workIds),
      ])
      const unnamed = lines
        .filter(l => l.text !== textNaming(l, nameOf))
        .map(
          l =>
            `"${l.text}" does not name just the work a look at it counts as seen: ${l.workIds.map(nameOf).join(', ')}`,
        )
      const missing = unseenClosedWork(o).filter(p => !shownIds.has(p.id))
      const miscounted = CLOSED_STATUSES.flatMap(status => {
        const left = missing.filter(p => p.status === status)
        const counted = lines.filter(l => l.status === status).reduce((n, l) => n + l.hidden, 0)
        return left.length === counted
          ? []
          : [
              `${left.length} ${status === 'done' ? 'finished' : 'dropped'} unseen pieces neither drawn nor named, and the line counts ${namedFoldMore(counted)}: ${left.map(p => p.name).join(', ')}`,
            ]
      })

      return [...unnamed, ...miscounted]
    },
  },
]
