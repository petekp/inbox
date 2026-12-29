/** Pure call-budget, dry-run formatting, and per-host circuit-breaker helpers. */

type DryRunPlan = {
  suite: string
  agents: string[]
  cases: number
  runsPerCase?: number
  plannedCalls: number
  maxCalls: number
  maxCostUsd?: number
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
    ...(Number.isFinite(plan.maxCostUsd) ? [`  max reported cost: $${plan.maxCostUsd}`] : []),
  ]
  for (const note of plan.notes ?? []) lines.push(`  note: ${note}`)

  return lines.join('\n')
}

export function parseMaxCost(value: string | undefined): number {
  if (value === undefined) return Infinity
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) throw new Error(`--max-cost must be a number of dollars above 0, not ${value}`)

  return n
}

/**
 * Tracks reserved live calls and what finished ones cost, so no call starts past `--max-calls` or once the cost agents
 * reported reaches `--max-cost`. A call out by then still finishes and adds its cost.
 */
export class CallBudget {
  used = 0
  spentUsd = 0

  constructor(
    readonly max: number,
    readonly maxCostUsd = Infinity,
  ) {}

  reserve(count = 1): boolean {
    if (this.isCostReached || this.used + count > this.max) return false
    this.used += count

    return true
  }

  spend(costUsd: number | null | undefined): void {
    this.spentUsd += costUsd ?? 0
  }

  /** Why `reserve` refuses a call. */
  get refusal(): string {
    return this.isCostReached
      ? `cost budget reached ($${this.spentUsd.toFixed(2)} reported of $${this.maxCostUsd})`
      : `call budget exceeded (${this.max} calls)`
  }

  private get isCostReached(): boolean {
    return this.spentUsd >= this.maxCostUsd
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
