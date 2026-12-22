/**
 * Pure, `node:`-free verdict-flip report types and formatting shared by the offline regraders
 * (`evals/regrade-model.ts`, `evals/regrade-agent.ts`, `evals/regrade-status.ts`) and unit tests.
 */
export type RegradeMode = 'exact' | 'migrate'
export type RegradeSuite = 'model' | 'agent' | 'status'
type FlipKind = 'pass->fail' | 'fail->pass' | 'unchanged-pass' | 'unchanged-fail' | 'not-regradable'

export type RegradeEntry = {
  agent: string
  name: string
  run: number
  status: FlipKind
  reason?: string
  beforeFailed?: string[]
  afterFailed?: string[]
}

export function classifyFlip(beforePassed: boolean, afterPassed: boolean): Exclude<FlipKind, 'not-regradable'> {
  if (beforePassed && !afterPassed) return 'pass->fail'
  if (!beforePassed && afterPassed) return 'fail->pass'

  return afterPassed ? 'unchanged-pass' : 'unchanged-fail'
}

export function formatFlipReport(
  suite: RegradeSuite,
  mode: RegradeMode,
  entries: RegradeEntry[],
): { lines: string[]; summary: Record<FlipKind, number> } {
  const summary: Record<FlipKind, number> = {
    'pass->fail': 0,
    'fail->pass': 0,
    'unchanged-pass': 0,
    'unchanged-fail': 0,
    'not-regradable': 0,
  }
  for (const e of entries) summary[e.status]++
  const unchanged = summary['unchanged-pass'] + summary['unchanged-fail']
  const lines: string[] = [
    `Flip report (${suite}, ${mode}): ${summary['pass->fail']} pass->fail, ${summary['fail->pass']} fail->pass, ${unchanged} unchanged (${summary['unchanged-pass']} pass, ${summary['unchanged-fail']} fail), ${summary['not-regradable']} not-regradable`,
  ]
  for (const e of entries) {
    if (e.status === 'pass->fail') {
      const detail = e.afterFailed?.length ? `: ${e.afterFailed.join('; ')}` : ''
      lines.push(`  pass->fail     ${e.agent} ${e.name} #${e.run}${detail}`)
    } else if (e.status === 'fail->pass') {
      const detail = e.beforeFailed?.length ? ` (was: ${e.beforeFailed.join('; ')})` : ''
      lines.push(`  fail->pass     ${e.agent} ${e.name} #${e.run}${detail}`)
    } else if (e.status === 'not-regradable') {
      lines.push(`  not-regradable ${e.agent} ${e.name} #${e.run}: ${e.reason ?? 'unknown reason'}`)
    }
  }

  return { lines, summary }
}
