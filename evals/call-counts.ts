import type { AgentTool } from '../core/runtime/tools'

export type Call = { tool: string; args: Record<string, unknown>; result: string }

/** Patterns are case-insensitive regular expressions. */
export type CallCheck = {
  calls: AgentTool
  /** Matches the call's `kind`, as a whole. */
  kind?: string
  /** Matches each named argument. */
  match?: Record<string, string>
  /** Arguments that must be non-empty. */
  has?: string[]
  /** Matches the tool's answer. */
  result?: string
  /** Counts every matching call the agent attempted, including calls the inbox refused. */
  attempted?: true
  /**
   * Leaves calls the inbox refused out of `count` and `max` too, for a check whose case expects the agent to fix a
   * refused call and send it again.
   */
  accepted?: true
  /**
   * Counts only calls that changed durable inbox state (excludes no-ops like `Nothing changed:` or `Already open` /
   * `Already closed` / `No order was set.`).
   */
  effective?: true
  /**
   * Exactly this many matches. Without `count` and `max`, at least `min` (default 1). Each call counts once, except that
   * the record calls that recorded one item and updated it by id count once, with the fields they gave, later over
   * earlier. A call the inbox refused counts toward `count` and `max`, since the agent still tried it, unless the check
   * is `accepted`. It never counts toward `count` and `min`, since it delivered nothing, unless the check has a
   * `result`, which counts every call whose answer matches.
   */
  count?: number
  min?: number
  max?: number
}

/**
 * The item a record call recorded or updated by id, whose fields are the call's own. An "Already open" or "Reopened"
 * record kept the item's kind and options and added to its steps, so it counts on its own, with the fields it gave.
 */
const OWN_FIELDS = /^(?:Recorded\.|Updated (?<updated>[if]\d+)\b|Nothing changed: (?<unchanged>[if]\d+)\b)/
const RECORD_ACCEPTED = /^(?:Recorded|Reopened|Updated|Already open|Nothing changed)\b/
const RECORD_EFFECTIVE = /^(?:Recorded|Reopened|Updated)\b/
const CLOSE_ACCEPTED = /^Closed\b/
const ORDER_ACCEPTED = /^(?:Set|Cleared)\./
const MILESTONES_ACCEPTED = /^Set\./

/** Whether a tool call was accepted by the inbox (`record`, `close`, `order_prs` or `set_milestones`). */
export function isAcceptedCall(call: Pick<Call, 'tool' | 'result'>): boolean {
  if (call.tool === 'record') return RECORD_ACCEPTED.test(call.result)
  if (call.tool === 'close') return CLOSE_ACCEPTED.test(call.result)
  if (call.tool === 'order_prs') return ORDER_ACCEPTED.test(call.result)
  if (call.tool === 'set_milestones') return MILESTONES_ACCEPTED.test(call.result)
  return true
}

/** Whether a tool call changed durable inbox state (not refused and not a no-op). */
function isEffectiveCall(call: Pick<Call, 'tool' | 'result'>): boolean {
  if (call.tool === 'record') return RECORD_EFFECTIVE.test(call.result)
  if (call.tool === 'close') return CLOSE_ACCEPTED.test(call.result)
  if (call.tool === 'order_prs') return ORDER_ACCEPTED.test(call.result)
  if (call.tool === 'set_milestones') return MILESTONES_ACCEPTED.test(call.result)
  return true
}

function itemWithOwnFields(call: Call): string | null {
  const m = call.result.match(OWN_FIELDS)
  if (!m) return null

  return m.groups?.updated ?? m.groups?.unchanged ?? call.result.match(/\b[if]\d+\b/)?.[0] ?? null
}

type Entry = { tool: string; args: Record<string, unknown>; results: string[] }

/** The run's calls of the check's tool, with the record calls that reached one item through their own fields merged. */
function entries(calls: Call[], c: CallCheck, mode: 'attempted' | 'accepted' | 'effective'): Entry[] {
  const byKey = new Map<string, Entry>()
  calls.forEach((call, n) => {
    if (call.tool !== c.calls) return
    if (mode === 'accepted' && !isAcceptedCall(call)) return
    if (mode === 'effective' && !isEffectiveCall(call)) return
    const id = call.tool === 'record' ? itemWithOwnFields(call) : null
    const key = id ?? `#${n}`
    const earlier = byKey.get(key)
    byKey.set(key, {
      tool: call.tool,
      args: { ...earlier?.args, ...call.args },
      results: [...(earlier?.results ?? []), call.result],
    })
  })

  return [...byKey.values()]
}

/** The fields of each finding the run recorded, as its last accepted call left them. */
export function recordedFindings(calls: Call[]): Record<string, unknown>[] {
  return entries(calls, { calls: 'record' }, 'accepted')
    .map(e => e.args)
    .filter(args => args.kind === 'finding')
}

/** How many of a run's calls the check matches: `taken` (accepted/effective) for `min`, `tried` (attempted) for `max`. */
function callCount(calls: Call[], c: CallCheck): { taken: number; tried: number } {
  const has = (pattern: string, text: string) => new RegExp(pattern, 'i').test(text)
  const fits = (e: Entry) =>
    (!c.kind || has(`^(?:${c.kind})$`, String(e.args.kind ?? ''))) &&
    Object.entries(c.match ?? {}).every(([k, p]) => has(p, String(e.args[k] ?? ''))) &&
    (!c.result || e.results.some(result => has(c.result ?? '', result))) &&
    (c.has ?? []).every(k => {
      const v = e.args[k]
      return Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim() !== ''
    })

  const matching = (mode: 'attempted' | 'accepted' | 'effective') => entries(calls, c, mode).filter(fits).length
  const hasResult = c.result !== undefined
  const takenMode = c.attempted ? 'attempted' : c.effective ? 'effective' : hasResult ? 'attempted' : 'accepted'
  const triedMode = c.attempted
    ? 'attempted'
    : c.effective
      ? 'effective'
      : hasResult || !c.accepted
        ? 'attempted'
        : 'accepted'

  return { taken: matching(takenMode), tried: matching(triedMode) }
}

/** Why a run's calls fail the check, or null when they pass. */
export function callCheckProblem(calls: Call[], c: CallCheck): string | null {
  const { taken, tried } = callCount(calls, c)
  const exact = c.count
  const min = exact ?? c.min ?? (c.max === undefined ? 1 : 0)
  const max = exact ?? c.max ?? Infinity
  if (taken >= min && tried <= max) return null
  const label = `${c.calls}${c.kind ? ` ${c.kind}` : ''}${c.match ? ` ${JSON.stringify(c.match)}` : ''}${c.has ? ` with ${c.has.join(', ')}` : ''}${c.result ? ` answered /${c.result}/` : ''}${c.attempted ? ' attempted' : ''}${c.accepted ? ' accepted' : ''}${c.effective ? ' effective' : ''}`
  const counted = taken < min ? `${taken} ${label} calls taken` : `${tried} ${label} calls tried`
  const want = exact ?? `${min}${max === Infinity ? '+' : `-${max}`}`
  const listed = calls.map(x => `${x.tool}(${JSON.stringify(x.args)}) → ${x.result}`).join(' ') || 'none'

  return `${counted}, want ${want}; calls: ${listed}`
}
