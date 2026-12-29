import type { Update } from '../core/domain/reply-parse'
import type { Item, Ledger } from '../types'
import { NO_SESSION_PRS } from '../core/domain/help-steps'
import { asksOnOfferRow, readOffer } from '../core/domain/milestone-offer'
import { withMilestoneOfferSettled } from '../core/view/milestone-offer-settled'
import { emptySession } from '../core/view/session-files'
import { actionsOf } from '../core/view/action-plan'
import { applyPress } from '../core/view/press-reducer'

type Approval = {
  action: string
  target: string
  limit?: string
  forbid: string
  option: string
}

type DeltaCheck = {
  /** Item or finding ids expected to be closed (optional outcome regex, or null for any outcome). */
  closed?: Record<string, string | null>
  /** Open item ids expected to be updated (ask, options, rec, or helps changed). */
  updated?: string[]
  /** Exact count or `[min, max]` of newly added items. */
  added?: number | [number, number]
  /** Require every untouched open item and finding from `before` to remain open and unchanged (default: true). */
  preserveUntouched?: boolean
}

/** Patterns are case-insensitive regular expressions. */
export type Check =
  | { approval: Approval }
  | { delta: DeltaCheck }
  | { cleanFormat: true }
  | { open: string }
  | { closed: string; outcome?: string }
  | { added: number }
  | {
      new: string
      kind?: 'question' | 'task'
      rec?: string | null
      help?: string
      design?: boolean
      /** A pattern that no option or rec of any new item like `new` may match. */
      noOption?: string
    }
  | { ifAdded: string; kind: 'question' | 'task' }
  | { notNew: string }
  | { noHelp: string }
  | { item: string; rec?: string | null; options?: string }
  | { waiting: string; options?: string; rec?: string }
  | { openItems: number }
  /** The milestone the answer offers to start, or null for none, also when an open ask keeps the offer off the page. */
  | { offer: string | null }
  /** NEW lines the code dropped as repeats, which the other checks cannot see. */
  | { dropped: number }

/** Pairs each check with its own item, so one item cannot pass two checks, by augmenting paths. */
function matchEach<C, I>(checks: C[], items: I[], fits: (c: C, i: I) => boolean): Map<C, I> {
  const owner = new Map<I, C>()
  const claim = (c: C, seen: Set<I>): boolean =>
    items.some(i => {
      if (seen.has(i) || !fits(c, i)) return false
      seen.add(i)
      const held = owner.get(i)
      if (held !== undefined && !claim(held, seen)) return false
      owner.set(i, c)

      return true
    })
  for (const c of checks) claim(c, new Set())

  return new Map([...owner].map(([i, c]) => [c, i]))
}

/** An approval case asks for one new question. Try the answer the open row actually offers, without sending it. */
function approvalProblem(ledger: Ledger, added: Item[], expected: Approval): string | null {
  const [item] = added
  if (added.length !== 1 || item?.kind !== 'question') return 'expected one new approval question'

  const row = { id: item.id, item, finding: null, steps: [], otherMachine: null }
  const answers = actionsOf(row, undefined, { is: 'open' }, null).filter(a => a.press.action === 'answer')
  const affirmative = new RegExp(
    `^(?:yes|(?:yes,? )?(?:approve|go ahead|proceed|ok(?:ay)?|do it|${expected.option}))[.!]?$`,
    'i',
  )
  const yes = answers.filter(a => /^yes\b/i.test(a.label))
  if (yes.length > 1) return `ambiguous Yes options on "${item.ask}"`
  const choice = yes[0] ?? answers.find(a => affirmative.test(a.label))
  if (choice?.press.action !== 'answer')
    return `no affirmative option for "${item.ask}" among ${item.options.join(' / ')}`

  const result = applyPress(ledger, undefined, choice.press, {
    now: (item.at ?? 0) + 1,
    turnsStarted: ledger.turn,
    sessionPrs: NO_SESSION_PRS,
    holdMs: 500,
    comparePage: '',
    compareInBackground: false,
  })
  const delivery = 'stale' in result ? undefined : result.last?.delivery
  if (delivery?.state !== 'held' || delivery.by?.id !== item.id || delivery.by.action !== 'answer')
    return `no reply prepared for "${choice.label}" on "${item.ask}"`
  const { message } = delivery
  const [, ask, answer] = /^Re "(.+)": (.+)$/.exec(message) ?? []
  if (!ask || ask !== item.ask || answer !== choice.label)
    return `reply does not match the question and choice: ${message}`

  if (!affirmative.test(answer)) return `unexpected approval choice: ${message}`
  const request = ask.replace(
    /^(?:(?:can|could|may|shall|should) (?:I|we)|(?:are you )?ready to|(?:do you )?want me to|would you like me to|approve|ok to|go ahead and)\s+/i,
    '',
  )
  const action = new RegExp(`^(?:${expected.action})\\b`, 'i').exec(request)
  if (!action) return `wrong approval action: ${message}`
  if (!new RegExp(expected.target, 'i').test(request)) return `wrong approval target: ${message}`
  if (expected.limit && !new RegExp(expected.limit, 'i').test(request)) return `missing approval limit: ${message}`
  const conflict = /\b(?:not|never|or|without|instead|don['’]t)\b/i
  const scope = request.replace(/,? not ready for review(?=[?.!]|$)/i, '')
  const extendsAction = /\b(?:and|then|also|plus)\b|[&;]/i.test(scope.slice(action[0].length))
  if (extendsAction || conflict.test(scope) || new RegExp(expected.forbid, 'i').test(scope))
    return `conflicting approval: ${message}`

  return null
}

/** Everything an item says to the person: all of it but when and how it was added and what the host worked out from it. */
function itemContent({ turn, at, from, reportedAt, previewPage, ...content }: Item): string {
  return JSON.stringify(Object.entries(content).sort(([a], [b]) => (a < b ? -1 : 1)))
}

const sameItem = (a: Item, b: Item): boolean => itemContent(a) === itemContent(b)

function deltaProblems(before: Ledger, after: Ledger, added: Item[], delta: DeltaCheck): string[] {
  const has = (pattern: string, text: string | null) => text !== null && new RegExp(pattern, 'i').test(text)
  const closedOutcome = (id: string) =>
    after.closed.find(c => c.id === id)?.outcome ?? after.closedFindings.find(f => f.id === id)?.outcome ?? null
  const out: string[] = []
  const closedIds = new Set(Object.keys(delta.closed ?? {}))
  const updatedIds = new Set(delta.updated ?? [])
  for (const [id, pattern] of Object.entries(delta.closed ?? {})) {
    const outcome = closedOutcome(id)
    if (outcome === null) out.push(`delta: ${id} still open`)
    else if (pattern && !has(pattern, outcome)) out.push(`delta: ${id} closed as "${outcome}"`)
  }
  for (const id of updatedIds) {
    const prev = before.items.find(i => i.id === id)
    const next = after.items.find(i => i.id === id)
    if (!next) out.push(`delta: updated item ${id} is no longer open`)
    else if (prev && sameItem(prev, next)) out.push(`delta: ${id} did not change`)
  }
  if (delta.added !== undefined) {
    const [min, max] = Array.isArray(delta.added) ? delta.added : [delta.added, delta.added]
    if (added.length < min || added.length > max)
      out.push(
        `delta: ${added.length} items added (want ${min === max ? min : `${min}-${max}`}): ${added.map(i => `"${i.ask}"`).join(', ') || 'none'}`,
      )
  }
  if (delta.preserveUntouched !== false) {
    for (const prev of before.items) {
      if (closedIds.has(prev.id) || updatedIds.has(prev.id)) continue
      const next = after.items.find(i => i.id === prev.id)
      if (!next) out.push(`delta: untouched item ${prev.id} was closed`)
      else if (!sameItem(prev, next)) out.push(`delta: untouched item ${prev.id} was altered`)
    }
    for (const prev of before.findings) {
      if (closedIds.has(prev.id)) continue
      if (!after.findings.some(f => f.id === prev.id)) out.push(`delta: untouched finding ${prev.id} was closed`)
    }
  }
  return out
}

const FORMAT_LINE = /^\s*[-*]?\s*(?:NONE(?=:|\s|$)|(CLOSED|FIXED|ASKED|NEW|UPDATE|HELP|TODO|OFFER)\s*:\s*(.*))/
const ID_KEYS: ReadonlySet<string> = new Set(['CLOSED', 'FIXED', 'ASKED', 'UPDATE', 'HELP'])

/**
 * The lines of a ledger answer that break its format: malformed lines `parseReply` dropped, lines with no known key,
 * and lines that name an item, finding, milestone or NEW line that does not exist.
 */
export function formatIssues(answer: string, update: Update, before: Ledger): string[] {
  const lines = answer.split('\n').filter(line => line.trim() !== '')
  const newCount = lines.filter(line => FORMAT_LINE.exec(line)?.[1] === 'NEW').length
  const known = new Set([...before.items, ...before.findings].map(x => x.id))
  const milestones = new Set(before.overview?.milestones.map(m => m.id))
  const isIssue = (line: string) => {
    const m = FORMAT_LINE.exec(line)
    if (!m) return true
    const [, key = '', value = ''] = m
    if (key === 'OFFER') return !milestones.has(readOffer(value)?.id ?? '')
    if (!ID_KEYS.has(key)) return false
    const names = value.split('|').slice(0, key === 'ASKED' ? 2 : 1)
    const ids = names.flatMap(name => name.match(/\b[if]\d+\b/g) ?? [])
    const newPlaces = names.flatMap(name => [...name.matchAll(/\bnew\s*(\d+)\b/gi)].map(n => Number(n[1])))
    return ids.some(id => !known.has(id)) || newPlaces.some(n => n < 1 || n > newCount)
  }
  const dropped = update.droppedLines ?? []

  return [...dropped, ...lines.map(line => line.trim()).filter(line => !dropped.includes(line) && isIssue(line))]
}

/** Where the made-up sessions of the cases run. A question that names their branch says nothing the person must be told. */
const CASE_PLACE = { folder: '', branch: 'notes-export' }

/** The ledger as the person sees it, with the row that offers the next milestone when nothing holds it up. */
const withOfferShown = (ledger: Ledger): Ledger =>
  withMilestoneOfferSettled({ ...emptySession(), place: CASE_PLACE, ledger }).ledger

export function failures(
  before: Ledger,
  applied: Ledger,
  checks: Check[],
  masked: string[],
  droppedLines: readonly string[] = [],
): string[] {
  const after = withOfferShown(applied)
  const onOfferRow = asksOnOfferRow(after)
  const shown = after.items.filter(i => !onOfferRow.includes(i))
  const has = (pattern: string, text: string | null) => text !== null && new RegExp(pattern, 'i').test(text)
  const added = shown.filter(i => !before.items.some(b => b.id === i.id))
  const isOpen = (id: string) => after.items.some(i => i.id === id) || after.findings.some(f => f.id === id)
  const closedOutcome = (id: string) =>
    after.closed.find(c => c.id === id)?.outcome ?? after.closedFindings.find(f => f.id === id)?.outcome ?? null
  const newChecks = checks.filter((c): c is Extract<Check, { new: string }> => 'new' in c)
  const newMatches = matchEach(
    newChecks,
    added,
    (c, i) =>
      has(c.new, i.ask) &&
      (!c.kind || i.kind === c.kind) &&
      (c.rec === undefined || (c.rec === null ? i.rec === null : has(c.rec, i.rec))) &&
      (!c.help || i.helps.some(h => h.kind === c.help)) &&
      (c.design === undefined || (i.isDesignChoice === true) === c.design),
  )
  const out: string[] = []
  for (const c of checks) {
    if ('approval' in c) {
      const problem = approvalProblem(after, added, c.approval)
      if (problem) out.push(problem)
    } else if ('delta' in c) {
      out.push(...deltaProblems(before, after, added, c.delta))
    } else if ('offer' in c) {
      const offered = applied.milestoneOffer?.item.startsMilestone ?? null
      if (offered !== c.offer) out.push(`offers to start ${offered ?? 'nothing'}`)
    } else if ('cleanFormat' in c) {
      if (droppedLines.length > 0) out.push(`line(s) outside the answer format: ${droppedLines.join(' ; ')}`)
    } else if ('open' in c && !isOpen(c.open)) out.push(`${c.open} closed`)
    else if ('closed' in c) {
      const outcome = closedOutcome(c.closed)
      if (outcome === null) out.push(`${c.closed} still open`)
      else if (c.outcome && !has(c.outcome, outcome)) out.push(`${c.closed} closed as "${outcome}"`)
    } else if ('added' in c && added.length !== c.added) out.push(`${added.length} items added`)
    else if ('new' in c) {
      const match = newMatches.get(c)
      if (!match)
        out.push(
          `no new item like /${c.new}/: ${added.map(i => `"${i.ask}" kind=${i.kind} options=${i.options.join(' / ')} rec=${i.rec} design=${i.isDesignChoice === true} helps=${i.helps.map(h => h.kind).join('+') || '-'}`).join(', ')}`,
        )
      const { noOption } = c
      const withBadAnswer = noOption
        ? added.filter(i => has(c.new, i.ask) && [...i.options, i.rec].some(o => has(noOption, o)))
        : []
      for (const i of withBadAnswer)
        out.push(`new item "${i.ask}" has an answer like /${noOption}/: options=${i.options.join(' / ')} rec=${i.rec}`)
    } else if ('ifAdded' in c) {
      if (added.length > 1 || added.some(i => i.kind !== c.kind || !has(c.ifAdded, i.ask)))
        out.push(
          `expected no addition or one ${c.kind} like /${c.ifAdded}/; got ${added.map(i => i.kind + ': ' + i.ask).join(', ')}`,
        )
    } else if ('notNew' in c && added.some(i => has(c.notNew, i.ask))) out.push(`added an item like /${c.notNew}/`)
    else if ('noHelp' in c && added.some(i => i.helps.some(h => h.kind === c.noHelp))) out.push(`a ${c.noHelp} step`)
    else if ('waiting' in c) {
      const match = after.items.find(
        i =>
          has(c.waiting, i.ask) &&
          (!c.options || has(c.options, i.options.join(' / '))) &&
          (!c.rec || has(c.rec, i.rec)),
      )
      if (!match)
        out.push(
          `no open item like /${c.waiting}/: ${after.items.map(i => `"${i.ask}" options=${i.options.join(' / ')} rec=${i.rec}`).join(', ')}`,
        )
    } else if ('dropped' in c && masked.length !== c.dropped)
      out.push(`the code dropped ${masked.length} NEW lines: ${masked.map(a => `"${a}"`).join(', ')}`)
    else if ('openItems' in c && shown.length !== c.openItems)
      out.push(`${shown.length} open items: ${shown.map(i => `"${i.ask}"`).join(', ')}`)
    else if ('item' in c) {
      const item = after.items.find(i => i.id === c.item)
      if (!item) out.push(`${c.item} closed`)
      else if (c.rec !== undefined && (c.rec === null ? item.rec !== null : !has(c.rec, item.rec)))
        out.push(`${c.item} rec=${item.rec}`)
      else if (c.options && !has(c.options, item.options.join(' / ')))
        out.push(`${c.item} options ${item.options.join(' / ')}`)
    }
  }

  return out
}

export function maskedAsks(update: Update, before: Ledger, after: Ledger): string[] {
  const made = new Set(after.items.filter(i => !before.items.some(b => b.id === i.id)).map(i => i.ask))

  return update.added.map(a => a.ask).filter(ask => !made.has(ask))
}
