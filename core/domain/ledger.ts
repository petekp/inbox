import type { Closed, ClosedFinding, Finding, Item, Ledger, PrOrder } from '../../types'

import { recommendedOption } from './ask-match'
import { reopenItem } from './ledger-close'
import { EXPIRED } from './ledger-expiry'
import { plainFinding, plainItem } from './plain-rows'
import { plainText } from './plain-text'
import { readKind } from './reply-parse'
import { commandStepForm } from './step-forms'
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
  otherPrs: [],
  prOrder: null,
  nextId: 1,
  turn: 0,
  personTurns: [],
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
 * findings were once not kept. Texts once kept their Markdown.
 */
export function upgradeLedger(ledger: Ledger): Ledger {
  return withUnsentDoneOpen(upgradeShape(ledger))
}

/**
 * Opens each task whose Done message a host refused, which an earlier version saved closed with the `error`. That
 * version also saved an `error` under an id ending in `:blocked` on tasks that needed no message, so those stay closed.
 */
function withUnsentDoneOpen(ledger: Ledger): Ledger {
  const isUnsent = ({ doneNotification }: Closed) =>
    doneNotification !== undefined &&
    'error' in doneNotification &&
    doneNotification.error !== undefined &&
    !doneNotification.id.endsWith(':blocked')

  return ledger.closed.filter(isUnsent).reduce((l, c) => reopenItem(l, c.id), ledger)
}

function upgradeShape(ledger: Ledger): Ledger {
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
  const closed = rest.closed ?? decided ?? []
  const withOrigin = <F extends Finding>(finding: F): F => {
    if (finding.reopenedAt === undefined || finding.reopenedBy !== undefined) return finding
    const matches = closed.filter(item => item.at === finding.reopenedAt)
    const [only] = matches
    return { ...finding, reopenedBy: only && matches.length === 1 ? only.id : null }
  }
  const updates = typeof rest.updates === 'number' ? rest.updates : card ? 1 : 0

  return {
    ...rest,
    prOrder: rest.prOrder ? upgradePrOrder(rest.prOrder, rest.prs) : null,
    updates,
    // A ledger saved without them does not say who started its turns, so its items wait for new turns of the person's.
    personTurns: rest.personTurns ?? [],
    overview: upgradeStatus(rest.overview),
    findings: [...(rest.findings ?? []), ...(notes ?? [])].map(f => plainFinding(withOrigin(f))),
    // reopenFinding puts these back, so a conversion added for findings must run on them too.
    closedFindings: (rest.closedFindings ?? []).map(f => plainFinding(withOrigin(upgradeClosedFinding(f)))),
    items: rest.items.map(upgradeItem),
    closed: closed.map(d => {
      const item = d.item ? upgradeItem(d.item) : undefined

      return {
        ...d,
        ask: item && d.ask === d.item?.ask ? item.ask : plainText(d.ask),
        kind: readKind(d.kind),
        how: d.how ?? howFromOutcome(d.outcome),
        ...(item ? { item } : {}),
      }
    }),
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
function upgradeItem(saved: Item): Item {
  const item = plainItem(saved)

  return {
    ...item,
    kind: readKind(item.kind),
    at: item.at ?? null,
    rec: recommendedOption(item.options, item.rec),
    from: item.from ?? 'update',
    helps: item.helps.map(commandStepForm),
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
