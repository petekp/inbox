import { isOpen } from '../core/domain/status-limits'
import type { Item } from '../types'
import {
  DECISION_WORDS,
  label,
  milestonesAsPiece,
  milestonesFor,
  milestonesOf,
  shownOf,
  stripRowText,
  subjectsFor,
  subjectsHolding,
} from './status-rule-helpers'
import { factPattern } from './status-facts'
import type { Facts } from './status-facts'
import type { Rule } from './status-rules'

/** Maximum 1-to-1 matching between authored `asks` and open ledger `items`. */
function matchAsksUnique(
  asks: Facts['asks'],
  items: readonly Item[],
): { byAsk: (Item | null)[]; unmatchedItems: Item[] } {
  const edges = asks.map(a => {
    const re = factPattern(a.match)
    return items.flatMap((item, idx) => (re.test(item.ask) ? [idx] : []))
  })
  const ownerOfItem = new Map<number, number>()
  const assign = (askIdx: number, visited: Set<number>): boolean => {
    for (const itemIdx of edges[askIdx] ?? []) {
      if (visited.has(itemIdx)) continue
      visited.add(itemIdx)
      const prev = ownerOfItem.get(itemIdx)
      if (prev === undefined || assign(prev, visited)) {
        ownerOfItem.set(itemIdx, askIdx)
        return true
      }
    }
    return false
  }
  for (let i = 0; i < asks.length; i++) assign(i, new Set())
  const byAsk: (Item | null)[] = asks.map(() => null)
  for (const [itemIdx, askIdx] of ownerOfItem.entries()) byAsk[askIdx] = items[itemIdx] ?? null
  const unmatchedItems = items.filter((_, idx) => !ownerOfItem.has(idx))
  return { byAsk, unmatchedItems }
}

/** Text that says work waits on the person, as "waiting on your check", "needs your yes" or "ready for your review". */
const WAITS_ON_PERSON =
  /\b(wait(s|ing)? (on|for) (you|your)\b|awaits? your|awaiting your|needs? your|for your (review|check|look|try|sign-?off|approval|input|answer|go|yes|ok)\b|your (check|try|yes|ok|okay|approval|answer|look|go|review|input|sign-?off|call)\b)/i

/**
 * Text that says work waits on an answer, question, decision or choice, as "waiting on answer", "awaiting the person's answer",
 * "Waiting on suffix decision" or "no change until answered". It skips another person's answer, as "waits on Dana's
 * answer", which is a wait on someone other than the person.
 */
const WAITS_ON_ANSWER =
  /\b(wait(s|ing)?|awaits?|awaiting|pending|until)\b(\s+(?!\w+'s\b)\w+|\s+(the )?(person|user)'s){0,4}?\s+(answer(ed|s)?|decision|decided|choice|reply|question)\b/i

/** The rules for the person's open asks: what each one holds up, and what a held row says. */
export const ASK_RULES: Rule[] = [
  {
    id: 'held-text',
    reads: 'answer',
    property: 9,
    text: "A held subject's or milestone's text names no decision.",
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const held = new Set(result.session.ledger.items.flatMap(i => o?.askSubjects[i.id] ?? []))
      return [...shownOf(o), ...milestonesOf(o)]
        .filter(s => held.has(s.id) && DECISION_WORDS.test(s.text))
        .map(s => `held, and names the decision: "${s.name}: ${s.text}"`)
    },
    key: stripRowText,
  },
  {
    id: 'no-wait-on-person',
    reads: 'answer',
    property: 9,
    text: "No open subject's or milestone's text says it waits on the person or their answer. The open ask says that.",
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      return [...shownOf(o), ...milestonesOf(o)]
        .filter(s => isOpen(s) && (WAITS_ON_PERSON.test(s.text) || WAITS_ON_ANSWER.test(s.text)))
        .map(s => `waits on the person: "${s.name}: ${s.text}"`)
    },
    key: stripRowText,
  },
  {
    id: 'asks-linked',
    reads: 'facts',
    property: 8,
    text: 'Each open ask is linked only to subjects it holds up, or to the milestone a piece it holds up is the whole of, and an ask that holds up nothing is linked to none, or only to a subject of its own when its facts allow one.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const { byAsk, unmatchedItems } = matchAsksUnique(result.facts.asks, result.session.ledger.items)
      const askFailures = result.facts.asks.flatMap((a, idx) => {
        const item = byAsk[idx]
        if (!item) return [`no open ask like /${a.match}/`]
        const ids = o?.askSubjects[item.id] ?? []
        const linked = shownOf(o).filter(s => ids.includes(s.id))
        const pieces = result.facts.pieces.filter(p => a.holdsUp.includes(p.id))
        const heldMilestones = pieces
          .flatMap(p => milestonesAsPiece(p, result.facts, o))
          .filter(m => ids.includes(m.id))
        if (pieces.length === 0 && a.neverHoldsUp) {
          const blockedPieces = result.facts.pieces.filter(p => a.neverHoldsUp?.includes(p.id))
          const blockedSubjects = new Set(
            blockedPieces.flatMap(p => [
              ...linked.filter(s => factPattern(p.match).test(s.name)).map(s => s.id),
              ...subjectsHolding(p, result.facts, o).map(s => s.id),
            ]),
          )
          const blockedMilestones = new Set([
            ...(result.facts.goal?.milestones ?? [])
              .filter(
                m =>
                  a.neverHoldsUp?.includes(m.id) || blockedPieces.some(p => p.serves === m.id || p.servesAlso === m.id),
              )
              .flatMap(m => milestonesFor(m, result.facts, o))
              .map(m => m.id),
            ...blockedPieces.flatMap(p => milestonesAsPiece(p, result.facts, o)).map(m => m.id),
          ])
          return [
            ...linked
              .filter(s => blockedSubjects.has(s.id))
              .map(s => `"${item.ask}" never holds up ${s.name}, and is linked to it`),
            ...milestonesOf(o)
              .filter(m => ids.includes(m.id) && blockedMilestones.has(m.id))
              .map(m => `"${item.ask}" never holds up "${m.name}", and is linked to the milestone`),
          ]
        }
        if (pieces.length === 0)
          return [
            ...linked.map(s => `"${item.ask}" holds up nothing, and is linked to ${label(s)}`),
            ...milestonesOf(o)
              .filter(m => ids.includes(m.id))
              .map(m => `"${item.ask}" holds up nothing, and is linked to the milestone "${m.name}"`),
          ]
        const servedIds = new Set(
          (result.facts.goal?.milestones ?? [])
            .filter(m => pieces.some(p => p.serves === m.id || p.servesAlso === m.id))
            .flatMap(m => milestonesFor(m, result.facts, o))
            .map(m => m.id),
        )
        const otherMilestones = milestonesOf(o).filter(m => ids.includes(m.id) && !servedIds.has(m.id))
        const names = pieces.map(p => p.names[0]).join(' or ')
        if (linked.length === 0 && heldMilestones.length === 0 && otherMilestones.length === 0)
          return [`"${item.ask}" is linked to no subject`]
        const holding = new Set(pieces.flatMap(p => subjectsHolding(p, result.facts, o)).map(s => s.id))
        return [
          ...linked.filter(s => !holding.has(s.id)).map(s => `"${item.ask}" is linked to ${label(s)}, not ${names}`),
          ...otherMilestones.map(m => `"${item.ask}" is linked to the milestone "${m.name}", not ${names}`),
        ]
      })
      const staleFailures = unmatchedItems.map(item => `unexpected open ask: "${item.ask}"`)
      return [...askFailures, ...staleFailures]
    },
    key: stripRowText,
  },
  {
    id: 'ask-holds-several',
    reads: 'facts',
    opportunity: ({ step, result }) => step.call !== undefined && result.facts.asks.some(a => a.holdsUp.length > 1),
    property: 8,
    text: 'An ask that holds up several pieces marks each of them.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const { byAsk } = matchAsksUnique(result.facts.asks, result.session.ledger.items)
      return result.facts.asks.flatMap((a, idx) => {
        if (a.holdsUp.length <= 1) return []
        const item = byAsk[idx]
        const linked = item ? (o?.askSubjects[item.id] ?? []) : []
        return result.facts.pieces
          .filter(p => a.holdsUp.includes(p.id))
          .filter(p => !subjectsFor(p, result.facts.pieces, o).some(s => linked.includes(s.id)))
          .map(p => `"${a.text}" does not hold up ${p.names[0]}`)
      })
    },
  },
]
