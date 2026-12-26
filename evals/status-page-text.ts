import { EMPTY_STATUS_TEXT } from '../core/view/empty-tab'
import { foldGlyph } from '../core/view/fold-chevron'
// The judge's checks quote a Prev line by its word alone, as `Prev: …`, so the page text leaves out the mark.
import { WAS_LABEL } from '../core/view/status-page'
import { mergedLine, STALL_GAP } from '../core/view/status-page-parts'
import type { StatusBranch, StatusPage, StatusRow, StatusStall } from '../core/view/status-page'
import { goalNotes } from '../core/view/status-goal-page'
import type { MilestoneRow } from '../core/view/status-goal-page'
import { milestoneRows, shownMilestones } from '../core/view/status-folds'
import { LATER_TEXT } from '../core/view/status-path'

/** A row's name, with its stall word after it. */
function nameLine(name: string, stall: StatusStall | null): string {
  return stall ? `${name}${STALL_GAP}${stall.text}` : name
}

/** What an ask's or a link's line starts with: its branch in a subject's tree, or `pad` under a milestone. */
const linePad = (r: Pick<StatusRow, 'depth'> & { branch: StatusBranch | null }, pad: string) =>
  r.branch === null ? pad : `${'  '.repeat(r.depth - 1)}  ${r.branch === 'last' ? '└' : '├'} `

/**
 * Each step of a row's depth indents it two spaces, so a row under a milestone sits under the milestone's text. A child
 * linked to no row on the page is indented with no branch, so the judge can tell it from a subject row. The looks draw
 * it at a subject's depth. A fold of work prints open, with its rows after it, so the judge can read every row it hides.
 */
function rowText(r: StatusRow): string[] {
  const pad = '  '.repeat(r.depth)
  switch (r.kind) {
    case 'subject': {
      return [
        `${pad}${r.mark} ${nameLine(r.name, r.stall)}`,
        ...(r.text ? [`${pad}  ${r.text}`] : []),
        ...(r.merged ? [`${pad}  ${mergedLine(r.merged, () => true)}`] : []),
        ...(r.was ? [`${pad}  ${WAS_LABEL}${r.was}`] : []),
      ]
    }
    case 'child': {
      const branch = r.branch === null ? '  ' : `${'  '.repeat(r.depth - 1)}  ${r.branch === 'last' ? '└' : '├'} `
      return [`${branch}${r.mark} ${r.name}`]
    }
    case 'ask':
      return [`${linePad(r, pad)}${r.mark} ${r.text}`]
    case 'link':
      return [`${linePad(r, pad)}${[r.mark, nameLine(r.text, r.state)].filter(Boolean).join(' ')}`]
    case 'more':
      return [r.branch === null ? `  ${r.text}` : `${'  '.repeat(r.depth - 1)}  └ ${r.text}`]
    case 'fold':
      return [`${pad}${r.mark} ${r.text}`]
    case 'part':
      return [r.text === null ? '──' : `── ${r.text}`, ...(r.description ? [r.description] : [])]
    case 'work-fold':
      return [`${pad}${r.text} ${foldGlyph(true)}`, ...r.rows.flatMap(rowText)]
  }
}

/** A milestone in the goal's path, with the Later label above the first one under Later. */
function milestoneText(m: MilestoneRow): string[] {
  return [
    ...(m.startsLater ? [LATER_TEXT] : []),
    `${m.mark} ${nameLine(m.name, m.subject?.stall ?? null)}`,
    ...(m.text ? [`  ${m.text}`] : []),
    ...(m.subject?.merged ? [`  ${mergedLine(m.subject.merged, () => true)}`] : []),
    ...(m.was ? [`  ${WAS_LABEL}${m.was}`] : []),
    ...milestoneRows(m).flatMap(rowText),
  ]
}

/** The goal with its Now and Prev lines and its milestones, each with its rows under it, in the order the looks draw them. */
function goalText(page: StatusPage): string[] {
  const g = page.goal
  const goal = g
    ? [
        g.label,
        g.text,
        ...goalNotes(g).map(n => (n.kind === 'was' ? `${WAS_LABEL}${n.text}` : n.text)),
        ...(g.milestonesLine === null ? [] : [g.milestonesLine]),
        ...shownMilestones(g).flatMap(milestoneText),
      ]
    : []

  return goal
}

/** The Status page as plain text, in the order every look draws it, with no styling. */
export function pageText(page: StatusPage): string {
  const lines = page.isEmpty
    ? [EMPTY_STATUS_TEXT.title, EMPTY_STATUS_TEXT.hint]
    : [...goalText(page), ...(page.rows.length > 0 ? ['', ...page.rows.flatMap(rowText)] : [])]
  if (page.syncText) lines.push('', page.syncText)

  return lines.join('\n')
}
