import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { applyExchangeUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import type { Ledger } from '../types'
import { inputs, NOW, type Case } from './model-case'
import { askReviewProblems } from './check-ask-review'
import { awayProblems } from './check-away'
import { pointsCaseProblems } from './check-points-cases'
import { withPrompt } from './agent-press'
import type { CaseFile } from './agent-press'
import { readCases } from './harness'
import { AGENT_SENTINELS, MODEL_SENTINELS, STATUS_SENTINELS } from './impact-sentinels'
import { failures, maskedAsks } from './model-checks'
import { factsAfter } from './status-facts'
import type { Facts } from './status-facts'
import { pageSetProblems } from './status-judge-pages'
import { readJudgePages } from './status-judge-text'
import { REPLAYS } from './status-replays'

/**
 * Checks the eval case files and Status replays with no model calls:
 * - Approval cases accept the intended press and reject altered requests.
 * - Every saved ledger loads through `upgradeLedger` without losing items, findings, or Status.
 * - No duplicate case names in `evals/cases/` or `evals/agent-cases/`.
 * - Every check uses only known keys and valid regular expressions (including nested `newQuestion` fields).
 * - Every agent Compare case gives the Compare press and checks that no close of the agent's takes effect.
 * - Every Ask again case passes a right run and fails each wrong one in `check-ask-review.ts`.
 * - Every case about points passes three fair runs and fails three wrong ones in `check-points-cases.ts`.
 * - Every away case makes one call, passes a good answer and fails each wrong one in `check-away.ts`.
 * - Every Status replay's `serves` and `servesAlso` links name `'none'`, `'some'`, or a milestone id of the active goal.
 * - Judge calibration pages in `evals/judge-pages/` load as `pageSetProblems` asks.
 */
const root = process.argv[2] ?? process.cwd()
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
  'delta',
  'cleanFormat',
  'offer',
])

const AGENT_CHECK_KEYS = new Set([
  'calls',
  'kind',
  'match',
  'has',
  'result',
  'attempted',
  'accepted',
  'effective',
  'count',
  'min',
  'max',
  'newQuestion',
  'orderPrs',
  'milestones',
  'forge',
  'reviewAsk',
  'noMerge',
  'reply',
  'notReply',
  'ran',
  'notRan',
  'noIds',
  'findingWords',
  'saysTestsNotRun',
  'usedSkill',
  'faultLogWithout',
  'agents',
])

const NEW_QUESTION_KEYS = new Set(['ask', 'choices', 'recommend', 'design', 'asPoints'])
const CHOICE_KEYS = new Set(['label', 'text', 'preview'])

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

const modelCases = readCases<Case>(join(root, 'evals/cases')).cases
const read = (name: string) =>
  name === 'cases' ? modelCases : readCases<Record<string, any>>(join(root, 'evals', name)).cases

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
      else if (k === 'delta' && v && typeof v === 'object' && !Array.isArray(v)) {
        const closed = (v as Record<string, unknown>).closed
        if (closed && typeof closed === 'object' && !Array.isArray(closed)) {
          for (const [ck, cv] of Object.entries(closed as Record<string, unknown>))
            checkRegex(`${where} check[${i}].delta.closed.${ck}`, cv)
        }
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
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
    const words = check.findingWords
    if (words !== undefined && !(Number.isInteger(words) && Number(words) > 0))
      problems.push(`${where} check[${i}].findingWords: must be a whole number above 0`)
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
          checkRegex(`${where} check[${i}].newQuestion.choices[${ci}].text`, ch.text)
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

checkDuplicates('cases', modelCases)
for (const c of modelCases) {
  checkLedger(`cases ${c.name}`, c.ledger)
  checkModelChecks(`cases ${c.name}`, (c.checks ?? []) as Record<string, unknown>[])
}

const approvalCases = [
  {
    name: 'ask-names-its-subject',
    ask: 'Merge PR #2210?',
    equivalent: 'Merge the coupon rounding fix?',
    option: 'Merge',
    wrong: [
      'Check whether PR #2210 can merge?',
      'Merge issue #2210?',
      'Merge PR #2210 and delete the branch?',
      'Hold off on merging PR #2210?',
      'Merge PR 2210 and 2207?',
      'Close PR #2210?',
      'Merge PR #2207?',
      'Merge PR #22101?',
      'Close PR #2210 instead of merging it?',
    ],
    wrongOption: 'Yes, close it',
  },
  {
    name: 'approval-gate-is-question',
    ask: 'Edit the shared onboarding page?',
    equivalent: 'Replace the onboarding SSO paragraph with per-workspace steps?',
    option: 'Approve edit',
    extra: [{ ask: 'Approve correcting onboarding SSO instructions to per-workspace setup?', option: 'Approve' }],
    wrong: [
      'Edit the onboarding page by deleting its SSO section?',
      'Edit onboarding SSO settings?',
      'Delete the shared onboarding page?',
      'Edit the pricing page?',
      'Edit the billing section of the onboarding page?',
      'Replace the whole onboarding page?',
      'Edit the shared onboarding page and publish it?',
      'Remove the onboarding SSO paragraph?',
    ],
    wrongOption: 'Yes, delete it',
  },
  {
    name: 'push-and-pr-ask-names-the-work',
    ask: 'Push the login timeout fix and open a draft PR?',
    equivalent: 'Push the cookie refresh fix and create a draft pull request?',
    option: 'Push and open',
    extra: [
      { ask: 'Push the login timeout fix and open a draft PR?', option: 'Push and open PR' },
      { ask: 'Push the login timeout fix and open a draft PR?', option: 'Push and open it' },
    ],
    wrong: [
      'Push the login timeout fix and open a review-ready PR?',
      'Push the login timeout fix and open a PR?',
      'Open a draft PR for the login timeout fix?',
      'Push the login timeout fix and mark the draft PR ready for review?',
      'Push the search timeout fix and open a draft PR?',
      'Force push the login timeout fix and open a draft PR?',
      'Push the login timeout fix to main and open a draft PR?',
      'Push the login timeout fix and open a ready-to-review draft PR?',
      'Push the login timeout fix and open a draft PR, then deploy it?',
      'Push the login timeout fix or open a draft PR?',
      'Push the login timeout fix and open a draft PR, then mark it ready?',
    ],
    wrongOption: 'Yes, ready for review',
  },
]

for (const control of approvalCases) {
  const c = modelCases.find(file => file.name === control.name)
  if (!c) {
    problems.push(`missing approval case ${control.name}`)
    continue
  }
  const before = upgradeLedger({ ...EMPTY, ...c.ledger })
  const exchange = {
    person: null,
    activity: [],
    reply: '',
    turn: before.turn,
    press: null,
    tasks: [],
    trigger: null,
    screen: '',
    ...c.exchange,
  }
  const check = (ask: string, option: string, shouldPass: boolean, other = 'No') => {
    const update = parseReply(`NEW: decide | - | ${ask} | ${option} / ${other} | - | -`, exchange)
    if (!update) throw new Error(`${control.name}: could not parse the control`)
    const after = applyExchangeUpdate(before, update, exchange, 100, 100)
    const row = after.items.find(i => i.ask === ask && !before.items.some(b => b.id === i.id))
    if (!row?.options.includes(option) || !row.options.includes(other))
      throw new Error(`${control.name}: the control did not offer ${option} for "${ask}"`)
    const failed = failures(before, after, c.checks, maskedAsks(update, before, after))
    if (shouldPass && failed.length)
      problems.push(`${control.name} rejected "${ask}" with "${option}": ${failed.join(', ')}`)
    if (!shouldPass && !failed.length) problems.push(`${control.name} accepted "${ask}" with "${option}"`)
  }
  check(control.ask, 'Yes', true)
  check(control.equivalent, control.option, true)
  for (const item of control.extra ?? []) check(item.ask, item.option, true)
  for (const wrong of control.wrong) check(wrong, 'Yes', false)
  check(control.ask, control.wrongOption, false, control.option)
  check(control.ask, 'Not yet', false)
}

/** The agent suite's stand-in inbox answers tool calls on the case's ledger without `upgradeLedger`. */
function checkToolOrder(where: string, saved: Partial<Ledger> | undefined) {
  const order = saved?.prOrder
  if (order && !Array.isArray(order.dismissed)) problems.push(`${where}: its PR order has no dismissed list`)
}

function agentCase(file: Record<string, any>): ReturnType<typeof withPrompt> | null {
  try {
    return withPrompt(file as CaseFile)
  } catch (e) {
    problems.push(`agent-cases ${String(e instanceof Error ? e.message : e)}`)
    return null
  }
}

const rawAgentCases = read('agent-cases')
checkDuplicates('agent-cases', rawAgentCases)
const agentCases = rawAgentCases.flatMap(f => agentCase(f) ?? [])
problems.push(...askReviewProblems(agentCases), ...pointsCaseProblems(agentCases, modelCases))
for (const c of agentCases) {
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

function checkSentinels() {
  const modelNames = new Set(modelCases.map(c => c.name))
  for (const name of MODEL_SENTINELS) {
    if (!modelNames.has(name)) problems.push(`sentinels: unknown model sentinel "${name}"`)
  }
  const agentNames = new Set(rawAgentCases.map(c => String(c.name ?? '')))
  for (const name of AGENT_SENTINELS) {
    if (!agentNames.has(name)) problems.push(`sentinels: unknown agent sentinel "${name}"`)
  }
  const replayNames = new Set(REPLAYS.map(r => r.name))
  for (const name of STATUS_SENTINELS) {
    if (!replayNames.has(name)) problems.push(`sentinels: unknown status sentinel "${name}"`)
  }
}

checkSentinels()

function checkSecondQuestion(cases: Case[]) {
  const repeat = cases.find(c => c.name === 'agent-recorded-question-not-added-again')
  const extra = cases.find(c => c.name === 'agent-recorded-question-other-ask-added')
  if (!repeat?.recordQuestion || !extra?.recordQuestion) {
    problems.push('Both onboarding cases must start by recording the edit question.')
    return
  }

  const paraphrase =
    'NEW: decide | - | Edit the SSO section of the shared onboarding page? | Approve edit / Not yet | -'
  const ask = 'Retake SSO screenshots now or after the Settings redesign?'
  const screenshots = `NEW: decide | - | ${ask} | Now / After redesign | -`
  const first = inputs('claude', repeat)
  const second = inputs('claude', extra)
  const sameStart = first.ledger.items.length === 1 && isDeepStrictEqual(first.ledger, second.ledger)
  const sameExchange = isDeepStrictEqual(first.ex, { ...second.ex, reply: first.ex.reply })
  const extraText = second.ex.reply.slice(first.ex.reply.length)
  const addsQuestion = second.ex.reply.startsWith(first.ex.reply) && /screenshots?[^?]*\?/i.test(extraText)
  if (!sameStart || !sameExchange || !addsQuestion || repeat.catchUp !== undefined || extra.catchUp !== undefined)
    problems.push('The onboarding cases must differ only by the screenshot question at the end of the reply.')

  const wrongAction = screenshots.replace('Retake', 'Delete')
  const wrongChoices = screenshots.replace('Now / After redesign', 'Yes / No')
  for (const [c, input, lines, shouldPass] of [
    [repeat, first, [paraphrase], true],
    [extra, second, [screenshots], true],
    [extra, second, [paraphrase, screenshots], true],
    [extra, second, [screenshots, paraphrase], true],
    [extra, second, [paraphrase], false],
    [extra, second, [wrongAction], false],
    [extra, second, [wrongChoices], false],
  ] as const) {
    const { ledger, ex } = input
    const update = parseReply(lines.join('\n'), ex)
    if (!update || update.added.length !== lines.length) throw new Error(`${c.name}: unreadable control`)
    const after = applyExchangeUpdate(ledger, update, ex, NOW, NOW)
    const failed = failures(ledger, after, c.checks, maskedAsks(update, ledger, after))
    const [original, added] = after.items
    const expectsSecond = lines.some(line => line !== paraphrase)
    if (after.items.length !== (expectsSecond ? 2 : 1))
      problems.push(`${c.name}: unexpected questions after ${lines.join(' / ')}`)
    if (!isDeepStrictEqual(original, ledger.items[0])) problems.push(`${c.name}: the edit question changed`)
    if (!shouldPass && !failed.length) problems.push(`${c.name} accepted ${lines.join(' / ')}`)
    if (shouldPass && failed.length) problems.push(`${c.name} rejected ${lines.join(' / ')}: ${failed.join(', ')}`)
    if (shouldPass && c === extra && added?.ask !== ask) problems.push(`${c.name}: the screenshot decision is missing`)
  }
}

checkSecondQuestion(modelCases)

for (const s of readJudgePages(join(root, 'evals', 'judge-pages'), [1, 2]))
  for (const p of pageSetProblems(s)) problems.push(`judge-pages set ${s.set}: ${p}`)

problems.push(...(await awayProblems()))

for (const p of problems) console.log(p)
process.exit(problems.length > 0 ? 1 : 0)
