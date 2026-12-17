import { join } from 'node:path'

import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import type { Ledger } from '../types'
import { withPrompt } from './agent-press'
import type { CaseFile } from './agent-press'
import { readCases } from './harness'
import { pageSetProblems } from './status-judge'
import { readJudgePages } from './status-judge-text'

/**
 * Checks the eval case files with no model calls: every saved ledger loads through `upgradeLedger` with its items,
 * findings and Status, and every agent case after a Compare press gives that press and checks that no close of the
 * agent's takes effect, every agent case has a prompt or a press on one of its findings, and the judge's pages in `evals/judge-pages/` load as `pageSetProblems` asks. Prints each problem and
 * exits 1 when there is one.
 */
const root = process.argv[2] ?? process.cwd()
const read = (name: string) => readCases<Record<string, any>>(join(root, 'evals', name)).cases
const problems: string[] = []

function checkLedger(where: string, saved: Partial<Ledger> | undefined) {
  if (saved === undefined) return
  const loaded = upgradeLedger({ ...EMPTY, ...saved } as Ledger)
  const lost = [
    loaded.items.length !== (saved.items?.length ?? 0) ? 'items' : null,
    loaded.findings.length !== (saved.findings?.length ?? 0) ? 'findings' : null,
    (saved.overview ?? null) !== null && loaded.overview === null ? 'Status' : null,
    Array.isArray(saved.overview?.subjects) && loaded.overview?.subjects.length !== saved.overview.subjects.length
      ? 'Status subjects'
      : null,
  ].filter(Boolean)
  if (lost.length > 0) problems.push(`${where}: loading its ledger changed its ${lost.join(', ')}`)
}

for (const c of read('cases')) checkLedger(`cases ${c.name}`, c.ledger)
/** The agent suite's stand-in inbox answers tool calls on the case's ledger without `upgradeLedger`. */
function checkToolOrder(where: string, saved: Partial<Ledger> | undefined) {
  const order = saved?.prOrder
  if (order && !Array.isArray(order.dismissed)) problems.push(`${where}: its PR order has no dismissed list`)
}

function agentCase(file: Record<string, any>): Record<string, any> | null {
  try {
    return withPrompt(file as CaseFile)
  } catch (e) {
    problems.push(`agent-cases ${String(e instanceof Error ? e.message : e)}`)
    return null
  }
}

for (const c of read('agent-cases').flatMap(f => agentCase(f) ?? [])) {
  checkLedger(`agent-cases ${c.name}`, c.ledger)
  checkLedger(`agent-cases ${c.name} toolLedger`, c.toolLedger)
  checkToolOrder(`agent-cases ${c.name}`, c.toolLedger ?? c.ledger)
  const isAfterCompare = /\bpressed Compare\b/.test(c.prompt)
  const checksNoClose = (c.checks as Record<string, unknown>[]).some(
    k => k.calls === 'close' && k.count === 0 && (k.result === undefined || k.result === '^Closed'),
  )
  if (isAfterCompare && !checksNoClose)
    problems.push(`agent-cases ${c.name}: a Compare case must check that no close of the agent's takes effect`)
  if (
    isAfterCompare &&
    !Object.values((c.lastActions ?? {}) as Record<string, { action?: unknown }>).some(a => a.action === 'compare')
  )
    problems.push(`agent-cases ${c.name}: a Compare case must give the Compare press in lastActions`)
}

for (const s of readJudgePages(join(root, 'evals', 'judge-pages'), [1, 2]))
  for (const p of pageSetProblems(s)) problems.push(`judge-pages set ${s.set}: ${p}`)

for (const p of problems) console.log(p)
process.exit(problems.length > 0 ? 1 : 0)
