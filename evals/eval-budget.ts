/** Pure call-budget, dry-run formatting, and per-host circuit-breaker helpers. */

type DryRunPlan = {
  suite: string
  agents: string[]
  cases: number
  runsPerCase?: number
  plannedCalls: number
  maxCalls: number
  notes?: string[]
}

export function parseMaxCalls(value: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--max-calls must be a positive whole number, not ${value}`)

  return n
}

export function formatDryRun(plan: DryRunPlan): string {
  const lines = [
    `Dry run: ${plan.suite}`,
    `  agents: ${plan.agents.join(', ')}`,
    `  cases: ${plan.cases}${plan.runsPerCase !== undefined ? ` (${plan.runsPerCase} runs each)` : ''}`,
    `  planned calls: ${plan.plannedCalls}`,
    `  max calls: ${plan.maxCalls}`,
  ]
  for (const note of plan.notes ?? []) lines.push(`  note: ${note}`)

  return lines.join('\n')
}

/** Tracks reserved live calls so jobs stop before exceeding `--max-calls`. */
export class CallBudget {
  used = 0

  constructor(readonly max: number) {}

  reserve(count = 1): boolean {
    if (this.used + count > this.max) return false
    this.used += count

    return true
  }
}

/** Opens a host's circuit after `threshold` consecutive auth, quota, or outage failures. */
export class HostCircuitBreaker {
  private readonly streak = new Map<string, number>()

  constructor(readonly threshold = 3) {}

  recordSuccess(host: string): void {
    this.streak.set(host, 0)
  }

  recordFailure(host: string): boolean {
    const next = (this.streak.get(host) ?? 0) + 1
    this.streak.set(host, next)

    return next >= this.threshold
  }

  isOpen(host: string): boolean {
    return (this.streak.get(host) ?? 0) >= this.threshold
  }
}
