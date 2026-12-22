import { statusSyncText } from '../core/domain/status-freshness'
import { isOpen, NAME_WORDS, wordCount } from '../core/domain/status-limits'
import { isChildRunning, isChildShown } from '../core/domain/status-children'
import { drawnStatusRows, statusListRows } from '../core/view/status-folds'
import { seenSubjectIds } from '../core/view/status-page'
import { NAMED_FOLD_TEXT, namedFoldMore } from '../core/view/status-page-parts'
import type { SessionStatus, Subject } from '../types'
import { CHANGING_KEYS, factPattern, rightStatuses } from './status-facts'
import type { Facts, Piece } from './status-facts'
import { ASK_RULES } from './status-rules-asks'
import { GOAL_RULES } from './status-rules-goal'
import { HEAD_RULES } from './status-rules-head'
import { HOLD_RULES } from './status-holds'
import type { Step, StepResult } from './status-replay'
import {
  DATE_WORDS,
  ID_PATTERNS,
  milestoneNames,
  milestonesAsPiece,
  milestonesOf,
  NUMBERED,
  TIME_WORDS,
  isPlainLabel,
  keyWords,
  label,
  modelTexts,
  restatesText,
  shownOf,
  subjectsFor,
  subjectsHolding,
  workShownTwice,
  wholeMilestonesOf,
} from './status-rule-helpers'

/** What a rule reads: the step, the state it left, and the state before it. */
export type RuleContext = {
  step: Step
  result: StepResult
  before: { overview: SessionStatus | null; facts: Facts }
}

/**
 * Where a rule can newly fail: in text the step's answer wrote, wherever the answer wrote or the facts changed, or at
 * a step with a call and no change in the facts.
 */
export type Reads = 'answer' | 'facts' | 'quiet'

export type Rule = {
  id: string
  property: number
  reads: Reads
  /** What the rule checks, as the spec says it. */
  text: string
  /** The decision or issue the rule waits on. Until it is built, the rule is expected to fail and blocks nothing. */
  until?: string
  failures(ctx: RuleContext): string[]
  /** What makes two failures the same failure, so one left on the page counts once. The failure's text by default. */
  key?: (failure: string) => string
  /** Where the rule can newly fail, in place of what `reads` gives. */
  opportunity?: (ctx: RuleContext) => boolean
  /** A hold the code keeps, not the model: any failure blocks, and it counts toward no rate. */
  isHold?: true
}

/**
 * One rule at one step. `fresh` holds the failures that were not already there at the last step with a call, and
 * `isOpportunity` says whether the step could make the rule newly fail.
 */
export type RuleResult = {
  rule: string
  property: number
  failures: string[]
  fresh: string[]
  isOpportunity: boolean
  isHold: boolean
  until: string | null
}

const FIXED_RULES: Rule[] = [
  {
    id: 'no-time-words',
    reads: 'answer',
    property: 13,
    text: 'No text the model writes holds a time word or a date: the head, the goal or proposal, a milestone, a name, where it stands, or a was line.',
    failures: ({ result }) =>
      modelTexts(result.session.ledger.overview)
        .filter(t => TIME_WORDS.test(t) || DATE_WORDS.test(t))
        .map(t => `time word: "${t}"`),
  },
  {
    id: 'short-names',
    reads: 'answer',
    property: 3,
    text: 'A subject or milestone name has at most 3 words, a number and its unit counting as one, no "…" and no question mark.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      return [...shownOf(o).map(s => s.name), ...milestoneNames(o)]
        .filter(name => wordCount(name) > NAME_WORDS || /…|\?/.test(name))
        .map(name => `name: "${name}"`)
    },
  },
  {
    id: 'text-no-ids',
    reads: 'answer',
    property: 6,
    text: "A subject's or milestone's text names no command, file, hash, ticket or PR number, or count of things run.",
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      return [...shownOf(o), ...milestonesOf(o)]
        .filter(s => ID_PATTERNS.some(re => re.test(s.text)))
        .map(s => `id in the text: "${s.name}: ${s.text}"`)
    },
  },
  {
    id: 'no-semicolons',
    reads: 'answer',
    property: 6,
    text: 'No name, where it stands, head, milestone or goal joins clipped phrases with a semicolon.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const head = o?.head ? [o.head.title, o.head.description] : []
      const goals = [o?.goal?.text ?? '']
      const pieces = [...shownOf(o), ...milestonesOf(o)].flatMap(s => [s.name, s.text])

      return [...head, ...goals, ...pieces].filter(t => t.includes(';')).map(t => `semicolon: "${t}"`)
    },
  },
  {
    id: 'no-duplicates',
    reads: 'answer',
    property: 4,
    text: 'No two open subjects, and no two open milestones, share every key word of a name, numbers included, or the same issue or PR number.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const pairs = (open: Pick<Subject, 'name' | 'text'>[]) =>
        open.flatMap((a, i) =>
          open.slice(i + 1).flatMap(b => {
            const [x, y] = [keyWords(a.name), keyWords(b.name)].sort((p, q) => p.size - q.size)
            const isSameName = x!.size > 0 && [...x!].every(w => y!.has(w))
            const numbers = (s: Pick<Subject, 'text'>): string[] => s.text.match(NUMBERED) ?? []
            const shared = numbers(a).filter(n => numbers(b).includes(n))
            return isSameName || shared.length > 0 ? [`"${a.name}: ${a.text}" and "${b.name}: ${b.text}"`] : []
          }),
        )
      return [...pairs(shownOf(o).filter(isOpen)), ...pairs(milestonesOf(o).filter(isOpen))]
    },
  },
  {
    id: 'piece-once',
    reads: 'facts',
    property: 4,
    text: "No piece in the facts has two open subjects, and no milestone in the facts has two open milestones. A piece kept open only for another piece's work has no open subject beside that piece's own.",
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const pieces = result.facts.pieces.flatMap(p => {
        const open = subjectsFor(p, result.facts.pieces, o).filter(isOpen)
        return open.length > 1 ? [`${p.names[0]} shows as ${open.map(label).join(' and ')}`] : []
      })
      const milestones = (result.facts.goal?.milestones ?? []).flatMap(m => {
        const open = milestonesOf(o).filter(x => isOpen(x) && factPattern(m.match).test(x.name))
        return open.length > 1 ? [`${m.name} shows as ${open.map(x => `"${x.name}"`).join(' and ')}`] : []
      })
      return [...pieces, ...workShownTwice(result.facts, o), ...milestones]
    },
    key: failure => failure.replace(/"([^"]*?): [^"]*"/g, '"$1"'),
  },
  {
    id: 'open-pieces-kept',
    reads: 'facts',
    property: 5,
    text: 'Every open piece in the facts that may not also be closed is an open subject, drawn as a row or in the "N more" fold, or a queued piece that is the whole of an open milestone.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const isMilestoneOnly = (p: Piece) => p.state === 'queued' && milestonesAsPiece(p, result.facts, o).length > 0
      const mustStayOpen = (p: Piece) => rightStatuses(p).every(s => s !== 'done' && s !== 'dropped')
      return result.facts.pieces
        .filter(mustStayOpen)
        .filter(p => !subjectsHolding(p, result.facts, o).some(isOpen) && !isMilestoneOnly(p))
        .map(p => `no open subject for ${p.names[0]}`)
    },
  },
  {
    id: 'marks-true',
    reads: 'facts',
    property: 5,
    text: "Each piece's subject has a status its state allows.",
    failures: ({ result }) =>
      result.facts.pieces.flatMap(p =>
        subjectsFor(p, result.facts.pieces, result.session.ledger.overview)
          .filter(s => !rightStatuses(p).includes(s.status))
          .map(s => `${label(s)} is ${s.status}, and ${p.names[0]} is ${p.state}`),
      ),
    key: failure => failure.slice(0, failure.lastIndexOf(', and ')),
  },
  {
    id: 'not-work',
    reads: 'answer',
    property: 3,
    text: 'No subject is an ask, a finding, a task for the person or a standing rule. No text restates an open ask or finding.',
    failures: ({ result }) => {
      const subjects = shownOf(result.session.ledger.overview)
      const ledger = result.session.ledger
      const asks = [...ledger.items.map(i => i.ask), ...ledger.findings.map(f => f.title)]
      return [
        ...result.facts.notWork.flatMap(n =>
          subjects.filter(s => factPattern(n.match).test(s.name)).map(s => `${n.kind} as a subject: ${label(s)}`),
        ),
        ...subjects.flatMap(s =>
          asks.filter(a => restatesText(`${s.name} ${s.text}`, a)).map(a => `${label(s)} restates "${a}"`),
        ),
      ]
    },
  },
  {
    id: 'children-linked',
    reads: 'facts',
    property: 7,
    text: 'Each running child is linked to the subject that holds the piece it serves.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      return result.facts.children.flatMap(c => {
        const child = o?.children.find(x => x.ref === c.ref)
        const piece = result.facts.pieces.find(p => p.id === c.serves)
        if (!child || !piece) return [`no child ${c.ref}`]
        const subject = shownOf(o).find(s => s.id === child.subjectId)
        return subject && subjectsHolding(piece, result.facts, o).some(s => s.id === subject.id)
          ? []
          : [`${child.name} is under ${subject ? label(subject) : 'no subject'}, not ${piece.names[0]}`]
      })
    },
  },
  {
    id: 'child-labels',
    reads: 'facts',
    property: 7,
    text: 'A running child reads in plain words: not its host handle, no words joined by "-" or "_", at least two words.',
    failures: ({ result }) =>
      (result.session.ledger.overview?.children ?? [])
        .filter(c => c.endedAt === null && !isPlainLabel(c.name, c.ref))
        .map(c => `child label "${c.name}"`),
  },
  {
    id: 'step-left-named',
    reads: 'facts',
    property: 6,
    text: 'A working subject whose child rows have all finished, and that no ask holds up, names in where it stands the step left in this session.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const look = o?.lastLookAt ?? null
      const held = new Set(result.session.ledger.items.flatMap(i => o?.askSubjects[i.id] ?? []))
      const childRows = (s: Subject) =>
        (o?.children ?? []).filter(c => c.subjectId === s.id && isChildShown(c, result.now, look))
      const isEveryChildFinished = (s: Subject) => {
        const rows = childRows(s)
        return rows.length > 0 && rows.every(c => !isChildRunning(c, result.now))
      }
      return result.facts.pieces.flatMap(({ left, ...p }) =>
        left === undefined
          ? []
          : subjectsFor(p, result.facts.pieces, o)
              .filter(s => s.status === 'working' && !held.has(s.id) && isEveryChildFinished(s))
              .filter(s => !factPattern(left).test(s.text))
              .map(s => `${label(s)} works on with its children finished, and names no step left like /${left}/`),
      )
    },
  },
  {
    id: 'child-not-restated',
    reads: 'facts',
    property: 7,
    text: "An open subject with a running child row says in where it stands what the child's label does not, not only what the child is doing, as the fact list's pattern gives it.",
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const hasRunningChild = (s: Subject) =>
        (o?.children ?? []).some(c => c.subjectId === s.id && isChildRunning(c, result.now))
      return result.facts.pieces.flatMap(({ restates, ...p }) =>
        restates === undefined
          ? []
          : subjectsFor(p, result.facts.pieces, o)
              .filter(s => isOpen(s) && hasRunningChild(s) && factPattern(restates).test(s.text))
              .map(s => `${label(s)} says only what its running child is doing, like /${restates}/`),
      )
    },
  },
  {
    id: 'no-news-no-move',
    reads: 'quiet',
    property: 11,
    text: "On a step that changed no work, no subject or milestone is added, no last-changed time moves, and the goal holds, unless the step's facts give the next goal. A next goal may bring its milestones and new queued subjects that serve them, named as the facts name that goal.",
    failures: ({ step, result, before }) => {
      if (!step.call || result.facts.changed.length > 0) return []
      const o = result.session.ledger.overview
      const moved = <T extends { id: string; name: string; changedAt: number }>(now: T[], then: T[]) => {
        const was = new Map(then.map(x => [x.id, x]))
        return now.flatMap(x => {
          const old = was.get(x.id)
          if (!old) return [`added "${x.name}"`]
          return old.changedAt === x.changedAt ? [] : [`moved "${x.name}"`]
        })
      }
      const goalMoved = (o?.goal?.text ?? null) !== (before.overview?.goal?.text ?? null)
      const clear = result.facts.goalClear
      const isNextGoalSet = goalMoved && !!clear && !!o?.goal && factPattern(clear.match).test(o.goal.text)
      const newGoalMilestones = new Set(isNextGoalSet ? milestonesOf(o).map(m => m.id) : [])
      const wasShown = new Set(shownOf(before.overview).map(s => s.id))
      const isNextGoalWork = (s: Subject) => !!clear && factPattern(clear.match).test(`${s.name} ${s.text}`)
      const isNewGoalWork = (s: Subject) =>
        !wasShown.has(s.id) &&
        s.status === 'queued' &&
        isNextGoalWork(s) &&
        newGoalMilestones.has(o?.serves[s.id] ?? '')
      return [
        ...moved(
          shownOf(o).filter(s => !isNewGoalWork(s)),
          shownOf(before.overview),
        ),
        ...(isNextGoalSet ? [] : moved(milestonesOf(o), milestonesOf(before.overview))),
        ...(goalMoved && !isNextGoalSet ? ['the goal block changed'] : []),
      ]
    },
  },
  {
    id: 'changes-move',
    reads: 'facts',
    property: 10,
    text: "On a step that changed work, each changed piece's last-changed time moves, on its subject or on the milestone it is the whole of. A new link alone moves nothing, nor does a piece that enters filed, or a new state the row's mark already shows.",
    failures: ({ step, result, before }) => {
      if (!step.call) return []
      const isLinkOnly = (id: string) => {
        const change = step.facts?.pieces?.find(p => p.id === id)
        return change !== undefined && Object.keys(change).every(k => k === 'id' || k === 'serves')
      }
      return result.facts.changed.flatMap(id => {
        const piece = result.facts.pieces.find(p => p.id === id)
        if (piece === undefined || isLinkOnly(id)) return []
        const was = before.facts.pieces.find(p => p.id === id)
        if (was === undefined && piece.state === 'filed') return []
        const o = result.session.ledger.overview
        const rows = [...subjectsHolding(piece, result.facts, o), ...wholeMilestonesOf(piece, result.facts, o)]
        const changedKeys = was ? CHANGING_KEYS.filter(k => JSON.stringify(piece[k]) !== JSON.stringify(was[k])) : []
        const isMarkShown =
          changedKeys.length === 1 &&
          changedKeys[0] === 'state' &&
          rows.length > 0 &&
          rows.every(s => rightStatuses(piece).includes(s.status))
        if (isMarkShown) return []
        return rows.some(s => s.changedAt === result.now) ? [] : [`${piece.names[0]} changed, and no row moved`]
      })
    },
  },
  {
    id: 'was-on-reversal',
    reads: 'facts',
    property: 12,
    text: 'A changed plan puts a was line on its subject, and a step of plain progress adds none.',
    failures: ({ step, result, before }) => {
      const o = result.session.ledger.overview
      const reversed = (step.facts?.pieces ?? []).filter(p => p.was || p.merged).map(p => p.id)
      const missing = result.facts.pieces
        .filter(p => reversed.includes(p.id))
        .filter(p => !subjectsFor(p, result.facts.pieces, o).some(s => s.was))
        .map(p => `${p.names[0]} changed plan, and has no was line`)
      const hadWas = new Set(
        shownOf(before.overview)
          .filter(s => s.was)
          .map(s => s.id),
      )
      const reversedSubjects = new Set(
        result.facts.pieces
          .filter(p => reversed.includes(p.id))
          .flatMap(p => subjectsFor(p, result.facts.pieces, o).map(s => s.id)),
      )
      const added = shownOf(o)
        .filter(s => s.was && !hadWas.has(s.id) && !reversedSubjects.has(s.id))
        .map(s => `a was line on plain progress: ${label(s)}, was ${s.was}`)
      return [...missing, ...added]
    },
  },
  {
    id: 'was-not-cut',
    reads: 'answer',
    property: 12,
    text: 'No was or merged-in line ends cut with "…".',
    failures: ({ result }) =>
      shownOf(result.session.ledger.overview).flatMap(s =>
        [s.was, s.merged]
          .filter((line): line is string => line?.includes('…') === true)
          .map(line => `cut line: "${line}"`),
      ),
  },
  {
    id: 'failure-shown',
    reads: 'facts',
    property: 13,
    text: 'While the last Status call wrote nothing, the status line says so.',
    failures: ({ result }) => {
      if (!result.isStatusFailed) return []
      const { sync, syncText } = result.page
      const showsFailure = sync.is === 'stale' && sync.why === 'failed' && syncText === statusSyncText(sync, result.now)
      return showsFailure ? [] : ['the call failed, and the page does not say so']
    },
  },
  {
    id: 'finished-named',
    reads: 'facts',
    property: 10,
    text: 'Every piece that finished or was dropped since the last look is drawn as a row, named or counted in the "Done:" or "Dropped:" line, or folded under a met goal\'s milestones.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const look = o?.lastLookAt ?? null
      const rows = drawnStatusRows(result.page, () => false)
      const drawn = new Set(rows.flatMap(r => (r.kind === 'subject' ? [r.id] : [])))
      const shown = new Set(rows)
      const behindMetFold = new Set(
        statusListRows(result.page)
          .filter(r => !shown.has(r))
          .flatMap(seenSubjectIds),
      )
      /** The names every line for `status` shows, and how many more those lines count, across the parts of the list. */
      const lineOf = (status: 'done' | 'dropped') => {
        const lines = rows.flatMap(r =>
          r.kind === 'fold' && new RegExp(`^(.+-)?also-${status}$`).test(r.id)
            ? [r.text.slice(NAMED_FOLD_TEXT[status].length).split(', ')]
            : [],
        )
        const hiddenOf = (parts: string[]) => Number(parts.at(-1)?.match(/^\+(\d+) more$/)?.[1] ?? 0)
        return {
          names: new Set(lines.flatMap(parts => (hiddenOf(parts) > 0 ? parts.slice(0, -1) : parts))),
          hidden: lines.reduce((n, parts) => n + hiddenOf(parts), 0),
        }
      }
      const lines = { done: lineOf('done'), dropped: lineOf('dropped') }
      const missing = shownOf(o)
        .flatMap(s => (s.status === 'done' || s.status === 'dropped' ? [{ ...s, status: s.status }] : []))
        .filter(s => look === null || s.changedAt > look)
        .filter(s => !drawn.has(s.id) && !behindMetFold.has(s.id) && !lines[s.status].names.has(s.name))
      return (['done', 'dropped'] as const).flatMap(status => {
        const left = missing.filter(s => s.status === status)
        const counted = lines[status].hidden
        return left.length === counted
          ? []
          : [
              `${left.length} ${status === 'done' ? 'finished' : 'dropped'} unseen pieces neither drawn nor named, and the line counts ${namedFoldMore(counted)}: ${left.map(label).join(', ')}`,
            ]
      })
    },
  },
]

export const RULES: Rule[] = [...FIXED_RULES, ...HEAD_RULES, ...ASK_RULES, ...GOAL_RULES, ...HOLD_RULES]
