import type { Closed, ClosedFinding, Finding, Help, Item, Ledger, PrOrder } from '../../types'

import { recommendedOption } from './ask-match'
import { EXPIRED } from './ledger-update'
import { readKind } from './reply-parse'
import { isAppLink, onComputer } from './step-forms'
import { upgradeStatus } from './status-upgrade'

/** How many saved sessions each host keeps; the newest by save time. */
export const KEPT_SESSIONS = 40

export const EMPTY: Ledger = {
  overview: null,
  items: [],
  closed: [],
  findings: [],
  closedFindings: [],
  prs: [],
  prOrder: null,
  nextId: 1,
  turn: 0,
  batchTurn: 0,
  updates: 0,
}

/** Whether nothing has been recorded: no model answer applied, no Status or goal, no item and no finding. */
export function isBlankLedger(ledger: Ledger): boolean {
  const o = ledger.overview
  const isStatusBlank = !o || (o.head === null && o.subjects.length === 0 && o.goal === null)

  return ledger.updates === 0 && isStatusBlank && ledger.items.length === 0 && ledger.findings.length === 0
}

/**
 * A ledger saved by an earlier version of the mod, in the current shape.
 * Findings were once saved as `notes`; items once had no time, and closed
 * items no kind or `how`, so an old closed item counts as a question. Closed
 * items were saved as `decided`, and kinds as `decide` and `do`. Closed
 * findings were once not kept.
 */
export function upgradeLedger(ledger: Ledger): Ledger {
  const {
    notes,
    decided,
    milestones: _milestones,
    card,
    ...rest
  } = ledger as Ledger & {
    notes?: Finding[]
    decided?: Ledger['closed']
    milestones?: unknown
    card?: unknown
  }
  const updates = typeof rest.updates === 'number' ? rest.updates : card ? 1 : 0

  return {
    ...rest,
    prOrder: rest.prOrder ? upgradePrOrder(rest.prOrder, rest.prs) : null,
    updates,
    overview: upgradeStatus(rest.overview),
    findings: [...(rest.findings ?? []), ...(notes ?? [])],
    // reopenFinding puts these back, so a conversion added for findings must run on them too.
    closedFindings: (rest.closedFindings ?? []).map(upgradeClosedFinding),
    items: rest.items.map(upgradeItem),
    closed: (rest.closed ?? decided ?? []).map(d => ({
      ...d,
      kind: readKind(d.kind),
      how: d.how ?? howFromOutcome(d.outcome),
      ...(d.item ? { item: upgradeItem(d.item) } : {}),
    })),
  }
}

/**
 * An order saved before the inbox kept `dismissed` linked every PR it ranked, so a ranked PR missing from `prs` was
 * dismissed. Its PRs stay linked, since nothing tells which of them the session also linked itself.
 */
function upgradePrOrder(order: PrOrder, prs: string[]): PrOrder {
  return {
    ...order,
    why: order.why ?? null,
    statuses: order.statuses ?? null,
    dismissed: order.dismissed ?? order.refs.filter(ref => !prs.includes(ref)),
  }
}

const ASKED_AS = /^asked as (i\d+)$/

/** A finding closed as "asked as iN" before the close record kept `askedAs` gets the link from its outcome. */
function upgradeClosedFinding(f: ClosedFinding): ClosedFinding {
  const asker = f.how === 'update' ? ASKED_AS.exec(f.outcome)?.[1] : undefined

  return asker && f.askedAs === undefined ? { ...f, askedAs: asker } : f
}

/** Also run on the copy a close record keeps, which reopenItem puts back. */
function upgradeItem(item: Item): Item {
  return {
    ...item,
    kind: readKind(item.kind),
    at: item.at ?? null,
    rec: recommendedOption(item.options, item.rec),
    from: item.from ?? 'update',
    helps: item.helps.map(upgradeHelp),
  }
}

/**
 * A step saved as a command before the inbox read the forms a command can take on, in the form it reads now: one written
 * as "On <computer>: <command>" names that computer, and an app link opens its app. Other forms could be misread, such
 * as a one-name path saved as an Open step, which could also be a command typed in the agent's prompt.
 */
function upgradeHelp(help: Help): Help {
  if (help.kind !== 'terminal' || help.computer !== undefined) return help
  const elsewhere = onComputer(help.command)
  if (elsewhere !== null) return { ...help, command: elsewhere.step, computer: elsewhere.computer }
  if (!isAppLink(help.command)) return help
  try {
    return { kind: 'link', url: new URL(help.command).href, name: help.name }
  } catch {
    return help
  }
}

/** How a closed item saved before `how` existed closed, read from its outcome's wording. */
function howFromOutcome(outcome: string): Closed['how'] {
  if (outcome === 'dismissed') return 'dismissed'
  if (outcome === EXPIRED) return 'expired'
  if (outcome === 'done' || outcome === 'you ran it') return 'done'
  if (outcome.startsWith(CLOSED_BY_CLAUDE)) return 'claude'

  return 'update'
}

/** How an outcome the mod saved before `how` existed marks an item Claude closed. */
const CLOSED_BY_CLAUDE = 'closed by Claude'
