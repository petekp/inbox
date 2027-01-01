import { hasSameWords, isOpen, STEP_NEXT_WORDS, stems } from '../core/domain/status-limits'
import { stepOf } from '../core/domain/status-steps'
import { sessionView } from '../core/view/session-view'
import { SETTLED_MS } from '../core/view/timing'
import type { Milestone } from '../types'
import { factPattern, isOpenPiece } from './status-facts'
import type { MilestoneFact } from './status-facts'
import type { StepFact } from './status-facts-steps'
import { milestonesFor, milestonesOf, shownOf, subjectsFor, wholeMilestonesOf } from './status-rule-helpers'
import type { Rule, RuleContext } from './status-rules'

const isRightWho = (who: string[], right: StepFact['who'][number]) =>
  who.length === right.length &&
  right.every((party, n) =>
    typeof party === 'string' ? who[n] === party : factPattern(party.whoMatch).test(who[n] ?? ''),
  )

const whoText = (right: StepFact['who']) =>
  right.map(list => list.map(p => (typeof p === 'string' ? p : `/${p.whoMatch}/`)).join(', then ')).join(' or ')

const MAKE_IT_TRUE = /^(?:get|make|have|ensure|finish|complete)\b\s*(.*)$/i

/** Whether `work` only asks for the outcome `name` to come true, as "Get the agenda working" does for "Agenda works". */
function onlyRestates(work: string, name: string): boolean {
  const wanted = MAKE_IT_TRUE.exec(work)?.[1]
  if (wanted === undefined) return hasSameWords(work, name)
  const inName = stems(name)

  return [...stems(wanted)].every(word => inName.has(word))
}

/** What is wrong with the STEP line of milestone `x`, which stands for one whose facts give `fact`. */
function stepFaults(x: Milestone, fact: StepFact): string[] {
  const step = stepOf(x)
  if (step === null) return [`"${x.name}" has no current STEP line`]
  const isWhoRight = fact.who.some(right => isRightWho(step.who, right))

  return [
    ...(isWhoRight ? [] : [`"${x.name}" is with ${step.who.join(', then ') || 'nobody'}, not ${whoText(fact.who)}`]),
    ...(onlyRestates(step.work, x.name)
      ? [`"${x.name}" only restates its outcome as the work to do: ${step.work}`]
      : []),
    ...(factPattern(fact.nextMatch).test(step.next)
      ? []
      : [`"${x.name}" does not say what is left of it: ${step.next || 'nothing'}`]),
    ...(step.next.endsWith('…') ? [`"${x.name}" says what happens next in too many words: ${step.next}`] : []),
  ]
}

const checkedSteps = ({ result }: RuleContext): (MilestoneFact & { step: StepFact })[] =>
  (result.facts.goal?.milestones ?? []).flatMap(m => (m.step && isOpenPiece(m) ? [{ ...m, step: m.step }] : []))

/** Finished work on the page that says what must still happen before the person has it. */
function notInYet({ result }: RuleContext) {
  const o = result.session.ledger.overview

  return [...shownOf(o), ...milestonesOf(o)].flatMap(({ id, name, status, stillNeeds }) =>
    status === 'done' && stillNeeds ? [{ id, name, stillNeeds }] : [],
  )
}

/** The rules for what is left of each step, the agent's own choices, and finished work the person does not have yet. */
export const STEP_RULES: Rule[] = [
  {
    id: 'step-lines-true',
    reads: 'facts',
    property: 15,
    text: "Each open milestone whose facts say who has its step has a current STEP line that names them in the order they act. The work to do does more than restate the milestone's outcome, and what happens next names what is left and is not cut.",
    opportunity: ctx => ctx.step.call !== undefined && checkedSteps(ctx).length > 0,
    failures: ctx => {
      const { facts, session } = ctx.result

      return checkedSteps(ctx).flatMap(m =>
        milestonesFor(m, facts, session.ledger.overview)
          .filter(isOpen)
          .flatMap(x => stepFaults(x, m.step)),
      )
    },
    notes: ctx =>
      milestonesOf(ctx.result.session.ledger.overview).flatMap(m => {
        const next = stepOf(m)?.next ?? ''
        const isLong = next.split(/\s+/).length > STEP_NEXT_WORDS
        return isLong ? [`what happens next has over ${STEP_NEXT_WORDS} words: ${next}`] : []
      }),
  },
  {
    id: 'decided-true',
    reads: 'facts',
    property: 12,
    text: 'The line "3 decided without you" opens to one choice, with its reason, for each choice the facts say the agent made alone, and none for anything else. Nobody looks at the page in a replay, so every choice still shows.',
    opportunity: ({ step, result }) => step.call !== undefined && result.facts.decided !== undefined,
    failures: ({ result }) => {
      const facts = result.facts.decided
      if (facts === undefined) return []
      const drawn = sessionView(result.session, result.now, SETTLED_MS).steps.decided?.choices ?? []
      const linesFor = facts.map(f => ({ f, lines: drawn.filter(d => factPattern(f.match).test(d.text)) }))
      const known = new Set(linesFor.flatMap(({ lines }) => lines))
      const extra = drawn.filter(d => !known.has(d)).map(d => `"${d.text}" is no choice the agent made alone`)

      return [
        ...extra,
        ...linesFor.flatMap(({ f, lines }) => {
          if (lines.length !== 1) return [`the page draws ${lines.length} choices for: ${f.text}`]
          return lines
            .filter(d => f.whyMatch !== undefined && !factPattern(f.whyMatch).test(d.why ?? ''))
            .map(d => `"${d.text}" does not give the agent's reason: ${d.why ?? 'none'}`)
        }),
      ]
    },
  },
  {
    id: 'not-in-true',
    reads: 'facts',
    property: 5,
    text: 'Finished work says what must still happen before the person has it exactly while the facts say something must.',
    opportunity: ({ step, result }) =>
      step.call !== undefined && result.facts.pieces.some(p => p.needsMatch !== undefined),
    failures: ctx => {
      const { facts, session } = ctx.result
      const checked = facts.pieces.filter(p => p.needsMatch !== undefined)
      if (checked.length === 0) return []
      const o = session.ledger.overview
      const said = notInYet(ctx)
      const right = checked.flatMap(p => {
        const ids = [...subjectsFor(p, facts.pieces, o), ...wholeMilestonesOf(p, facts, o)].map(x => x.id)
        const { needsMatch } = p
        return typeof needsMatch === 'string' ? [{ p, ids, pattern: factPattern(needsMatch) }] : []
      })
      const isRight = (x: (typeof said)[number]) =>
        right.some(({ ids, pattern }) => ids.includes(x.id) && pattern.test(x.stillNeeds))

      return [
        ...right
          .filter(({ ids }) => !said.some(x => ids.includes(x.id)))
          .map(({ p }) => `${p.names[0]} does not say what must still happen before the person has it`),
        ...said.filter(x => !isRight(x)).map(x => `"${x.name}" says it still needs: ${x.stillNeeds}`),
      ]
    },
  },
]
