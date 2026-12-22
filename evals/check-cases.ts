import { join } from 'node:path'

import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import type { Ledger } from '../types'
import { withPrompt } from './agent-press'
import type { CaseFile } from './agent-press'
import { readCases } from './harness'
import { factsAfter } from './status-facts'
import type { Facts } from './status-facts'
import { pageSetProblems } from './status-judge'
import { readJudgePages } from './status-judge-text'
import { REPLAYS } from './status-replays'

/**
 * Checks the eval case files and Status replays with no model calls:
 * - Every saved ledger loads through `upgradeLedger` without losing items, findings, or Status.
 * - No duplicate case names in `evals/cases/` or `evals/agent-cases/`.
 * - Every check uses only known keys and valid regular expressions (including nested `newQuestion` fields).
 * - Every agent Compare case gives the Compare press and checks that no close of the agent's takes effect.
 * - Every Status replay's `serves` and `servesAlso` links name `'none'`, `'some'`, or a milestone id of the active goal.
 * - Judge calibration pages in `evals/judge-pages/` load as `pageSetProblems` asks.
 */
const root = process.argv[2] ?? process.cwd()
const read = (name: string) => readCases<Record<string, any>>(join(root, 'evals', name)).cases
const problems: string[] = []

const MODEL_CHECK_KEYS = new Set([
  'open',
  'closed',
  'outcome',
  'added',
  'new',
  'kind',
  'rec',
  'help',
  'design',
  'noOption',
  'ifAdded',
  'notNew',
  'noHelp',
  'item',
  'options',
  'waiting',
  'openItems',
  'dropped',
  'approval',
])

const AGENT_CHECK_KEYS = new Set([
  'calls',
  'kind',
  'match',
  'has',
  'result',
  'accepted',
  'count',
  'min',
  'max',
  'newQuestion',
  'noMerge',
  'reply',
  'notReply',
  'ran',
  'notRan',
  'noIds',
  'agents',
])

const NEW_QUESTION_KEYS = new Set(['ask', 'choices', 'recommend', 'design'])
const CHOICE_KEYS = new Set(['label', 'preview'])

function checkRegex(where: string, value: unknown) {
  if (typeof value !== 'string') return
  try {
    new RegExp(value, 'i')
  } catch (e) {
    problems.push(`${where}: invalid regex ${JSON.stringify(value)}: ${String(e)}`)
  }
}

function checkUnknownKeys(where: string, obj: Record<string, unknown>, allowed: ReadonlySet<string>) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) problems.push(`${where}: unknown check key "${key}"`)
  }
}

function checkDuplicates(suite: string, list: Record<string, any>[]) {
  const seen = new Set<string>()
  for (const c of list) {
    const name = String(c.name ?? '')
    if (!name) problems.push(`${suite}: case has no name`)
    else if (seen.has(name)) problems.push(`${suite}: duplicate case name "${name}"`)
    seen.add(name)
  }
}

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

function checkModelChecks(where: string, checks: Record<string, unknown>[]) {
  for (const [i, check] of checks.entries()) {
    checkUnknownKeys(`${where} check[${i}]`, check, MODEL_CHECK_KEYS)
    for (const [k, v] of Object.entries(check)) {
      if (typeof v === 'string') checkRegex(`${where} check[${i}].${k}`, v)
      else if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [nk, nv] of Object.entries(v as Record<string, unknown>))
          checkRegex(`${where} check[${i}].${k}.${nk}`, nv)
      }
    }
  }
}

function checkAgentChecks(where: string, checks: Record<string, unknown>[]) {
  for (const [i, check] of checks.entries()) {
    checkUnknownKeys(`${where} check[${i}]`, check, AGENT_CHECK_KEYS)
    for (const [k, v] of Object.entries(check)) {
      if (typeof v === 'string') checkRegex(`${where} check[${i}].${k}`, v)
    }
    if (check.match && typeof check.match === 'object' && !Array.isArray(check.match)) {
      for (const [mk, mv] of Object.entries(check.match as Record<string, unknown>))
        checkRegex(`${where} check[${i}].match.${mk}`, mv)
    }
    const nq = check.newQuestion
    if (nq && typeof nq === 'object' && !Array.isArray(nq)) {
      const q = nq as Record<string, unknown>
      checkUnknownKeys(`${where} check[${i}].newQuestion`, q, NEW_QUESTION_KEYS)
      checkRegex(`${where} check[${i}].newQuestion.ask`, q.ask)
      checkRegex(`${where} check[${i}].newQuestion.recommend`, q.recommend)
      if (!Array.isArray(q.choices) || q.choices.length === 0)
        problems.push(`${where} check[${i}].newQuestion: choices must be a non-empty array`)
      else {
        for (const [ci, choice] of q.choices.entries()) {
          if (!choice || typeof choice !== 'object' || Array.isArray(choice)) {
            problems.push(`${where} check[${i}].newQuestion.choices[${ci}]: must be an object`)
            continue
          }
          const ch = choice as Record<string, unknown>
          checkUnknownKeys(`${where} check[${i}].newQuestion.choices[${ci}]`, ch, CHOICE_KEYS)
          if (typeof ch.label !== 'string' || ch.label.length === 0)
            problems.push(`${where} check[${i}].newQuestion.choices[${ci}]: label must be a non-empty string`)
          else checkRegex(`${where} check[${i}].newQuestion.choices[${ci}].label`, ch.label)
        }
      }
    }
  }
}

function checkReplayServes() {
  const isValidRef = (ref: string | undefined, msIds: ReadonlySet<string>) =>
    ref === undefined || ref === 'none' || ref === 'some' || msIds.has(ref)
  const checkState = (where: string, facts: Facts) => {
    const msIds = new Set((facts.goal?.milestones ?? []).map(m => m.id))
    for (const p of facts.pieces) {
      if (!isValidRef(p.serves, msIds))
        problems.push(
          `${where}: piece "${p.id}" serves "${p.serves}", which is not 'none', 'some', or a goal milestone`,
        )
      if (!isValidRef(p.servesAlso, msIds))
        problems.push(
          `${where}: piece "${p.id}" servesAlso "${p.servesAlso}", which is not 'none', 'some', or a goal milestone`,
        )
    }
    const orGoal = facts.goal?.or
    if (orGoal?.serves) {
      const orMsIds = new Set(orGoal.milestones.map(m => m.id))
      for (const [pid, links] of Object.entries(orGoal.serves)) {
        if (!isValidRef(links.serves, orMsIds))
          problems.push(
            `${where} (goal.or): piece "${pid}" serves "${links.serves}", which is not 'none', 'some', or an or-goal milestone`,
          )
        if (!isValidRef(links.servesAlso, orMsIds))
          problems.push(
            `${where} (goal.or): piece "${pid}" servesAlso "${links.servesAlso}", which is not 'none', 'some', or an or-goal milestone`,
          )
      }
    }
  }
  const seen = new Set<string>()
  for (const r of REPLAYS) {
    if (seen.has(r.name)) problems.push(`replays: duplicate replay name "${r.name}"`)
    seen.add(r.name)
    let facts: Facts = { ...r.start.facts, changed: [] }
    checkState(`replay ${r.name} start`, facts)
    for (const step of r.steps) {
      facts = factsAfter(facts, step.facts)
      checkState(`replay ${r.name} (${step.label})`, facts)
    }
  }
}

const modelCases = read('cases')
checkDuplicates('cases', modelCases)
for (const c of modelCases) {
  checkLedger(`cases ${c.name}`, c.ledger)
  checkModelChecks(`cases ${c.name}`, (c.checks ?? []) as Record<string, unknown>[])
}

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

const rawAgentCases = read('agent-cases')
checkDuplicates('agent-cases', rawAgentCases)
for (const c of rawAgentCases.flatMap(f => agentCase(f) ?? [])) {
  checkLedger(`agent-cases ${c.name}`, c.ledger)
  checkLedger(`agent-cases ${c.name} toolLedger`, c.toolLedger)
  checkToolOrder(`agent-cases ${c.name}`, c.toolLedger ?? c.ledger)
  checkAgentChecks(`agent-cases ${c.name}`, (c.checks ?? []) as Record<string, unknown>[])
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

checkReplayServes()

for (const s of readJudgePages(join(root, 'evals', 'judge-pages'), [1, 2]))
  for (const p of pageSetProblems(s)) problems.push(`judge-pages set ${s.set}: ${p}`)

for (const p of problems) console.log(p)
process.exit(problems.length > 0 ? 1 : 0)
