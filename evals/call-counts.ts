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
  /**
   * Leaves the record calls the inbox refused out of `count` and `max` too, for a check whose case expects the agent to
   * fix a refused record and send it again.
   */
  accepted?: true
  /**
   * Exactly this many matches. Without `count` and `max`, at least `min` (default 1). Each call counts once, except that
   * the record calls that recorded one item and updated it by id count once, with the fields they gave, later over
   * earlier. A record the inbox refused counts toward `count` and `max`, since the agent still tried it, unless the
   * check is `accepted`. It never counts toward `count` and `min`, since it delivered nothing, unless the check has a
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
const TAKEN = /^(?:Recorded|Reopened|Updated|Already open|Nothing changed)\b/

function itemWithOwnFields(call: Call): string | null {
  const m = call.result.match(OWN_FIELDS)
  if (!m) return null

  return m.groups?.updated ?? m.groups?.unchanged ?? call.result.match(/\b[if]\d+\b/)?.[0] ?? null
}

type Entry = { tool: string; args: Record<string, unknown>; results: string[] }

/** The run's calls of the check's tool, with the record calls that reached one item through their own fields merged. */
function entries(calls: Call[], c: CallCheck, isRefusedCounted: boolean): Entry[] {
  const byKey = new Map<string, Entry>()
  calls.forEach((call, n) => {
    if (call.tool !== c.calls) return
    const isRefused = call.tool === 'record' && !TAKEN.test(call.result)
    if (isRefused && !isRefusedCounted) return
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

/** How many of a run's calls the check matches, as `CallCheck.count` describes: `taken` for `min`, `tried` for `max`. */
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

  const matching = (isRefusedCounted: boolean) => entries(calls, c, isRefusedCounted).filter(fits).length
  const hasResult = c.result !== undefined

  return { taken: matching(hasResult), tried: matching(hasResult || !c.accepted) }
}

/** Why a run's calls fail the check, or null when they pass. */
export function callCheckProblem(calls: Call[], c: CallCheck): string | null {
  const { taken, tried } = callCount(calls, c)
  const exact = c.count
  const min = exact ?? c.min ?? (c.max === undefined ? 1 : 0)
  const max = exact ?? c.max ?? Infinity
  if (taken >= min && tried <= max) return null
  const label = `${c.calls}${c.kind ? ` ${c.kind}` : ''}${c.match ? ` ${JSON.stringify(c.match)}` : ''}${c.has ? ` with ${c.has.join(', ')}` : ''}${c.result ? ` answered /${c.result}/` : ''}${c.accepted ? ' accepted' : ''}`
  const counted = taken < min ? `${taken} ${label} calls taken` : `${tried} ${label} calls tried`
  const want = exact ?? `${min}${max === Infinity ? '+' : `-${max}`}`
  const listed = calls.map(x => `${x.tool}(${JSON.stringify(x.args)}) → ${x.result}`).join(' ') || 'none'

  return `${counted}, want ${want}; calls: ${listed}`
}
