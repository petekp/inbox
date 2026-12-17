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
   * Exactly this many matches. Without `count` and `max`, at least `min` (default 1). A `record` check without `result`
   * counts the items the inbox took the run's calls into, each with the fields those calls gave, so a refused call
   * counts for nothing and an update counts with its item. A check with `result` counts its matching calls, and calls
   * that reached the same item count once.
   */
  count?: number
  min?: number
  max?: number
}

/** A record answer that names the item the inbox took the call into. Any other answer refused the call. */
const TAKEN = /^(?:Recorded|Reopened|Updated|Already open|Nothing changed)\b/

/** The id of the item a record call reached, or null for a refused call or any other tool's. */
function recordItemId(call: Call): string | null {
  if (call.tool !== 'record' || !TAKEN.test(call.result)) return null

  return call.result.match(/\b[if]\d+\b/)?.[0] ?? null
}

/** The items a run's record calls reached, each as one call with the arguments of its accepted calls, later over earlier. */
function reachedItems(calls: Call[]): Call[] {
  const items = new Map<string, Call>()
  for (const call of calls) {
    const id = recordItemId(call)
    if (id !== null) items.set(id, { ...call, args: { ...items.get(id)?.args, ...call.args } })
  }

  return [...items.values()]
}

export const countsItems = (c: CallCheck) => c.calls === 'record' && c.result === undefined

/** How many of a run's calls, or for a record check without `result` how many of the items they reached, the check matches. */
export function callCount(calls: Call[], c: CallCheck): number {
  const has = (pattern: string, text: string) => new RegExp(pattern, 'i').test(text)
  const fits = (call: Call) =>
    call.tool === c.calls &&
    (!c.kind || has(`^(?:${c.kind})$`, String(call.args.kind ?? ''))) &&
    Object.entries(c.match ?? {}).every(([k, p]) => has(p, String(call.args[k] ?? ''))) &&
    (!c.result || has(c.result, call.result)) &&
    (c.has ?? []).every(k => {
      const v = call.args[k]
      return Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim() !== ''
    })
  if (countsItems(c)) return reachedItems(calls).filter(fits).length

  return new Set(calls.flatMap((call, n) => (fits(call) ? [recordItemId(call) ?? `#${n}`] : []))).size
}
