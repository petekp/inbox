import { capitalized } from '../domain/press-labels'
import type { PrLine } from './pr-line'

/** A number with no repository's name on it, as in "acme/app#12". */
const NUMBER = String.raw`(?<![\w/.-])[#!]\d+`
const PR_NAME = String.raw`(?:(?:the|its|this)\s+)?(?:draft\s+)?(?:PRs?|pull requests?|MRs?|merge requests?)`
const NUMBERED_NAME = String.raw`(?:(?:${PR_NAME}|draft)\s+)?${NUMBER}`
const JOINT = String.raw`\s*[;,.]\s+(?:(?:and|but|while)\s+)?|\s+(?:and|but|while)\s+`
const NAMED = String.raw`(?:${NUMBERED_NAME}(?:(?:${JOINT})${NUMBERED_NAME})*|${PR_NAME})`

const LINK_VERB = String.raw`(?:is|are|was|has|have|remains?|stays?|sits?|still|now|currently|been)`
const CHECKS = String.raw`(?:checks?|CI|tests?|builds?)`
const checksThat = (are: string): string =>
  String.raw`(?:\d+|an?|some|two|three)?\s*(?:${are})\s+${CHECKS}|(?:\d+\s+|the\s+|its\s+|all\s+)?${CHECKS}\s+(?:${LINK_VERB}\s+)?(?:${are})`

/**
 * What a step's text can say of a PR, each with the words of the PR's own line that say the same. A PR's number alone
 * says that it is open.
 */
const STATES: { said: string; line: RegExp | null }[] = [
  { said: String.raw`(?:in\s+|as\s+)?(?:an?\s+)?drafts?`, line: /\bdraft\b/i },
  { said: String.raw`(?:an?\s+)?open(?:\s+PR)?|up`, line: null },
  {
    said: [
      String.raw`(?:out|open|ready|up|waiting|in|under)\s+(?:for\s+)?review`,
      String.raw`(?:waits?|waiting|awaits?|awaiting)(?:\s+(?:on|for))?\s+(?:an?\s+|the\s+)?(?:review(?:er)?|approval)`,
      String.raw`needs?\s+(?:an?\s+)?(?:review|approval)`,
    ].join('|'),
    line: /\b(?:reviewer|approval)\b/i,
  },
  {
    said: String.raw`approved|mergeable|(?:ready|waiting)\s+(?:to\s+(?:be\s+)?merged?|for\s+merge)`,
    line: /\bready to merge\b/i,
  },
  { said: checksThat('pass|passed|passing|green'), line: /\bready to merge\b/i },
  { said: checksThat('failing|failed|fail|red'), line: /\bchecks? failed\b/i },
  { said: checksThat('cancelled'), line: /\bchecks? cancelled\b/i },
  { said: checksThat('running|pending'), line: /\bchecks? running\b/i },
  { said: String.raw`(?:merge\s+)?conflicts?(?:\s+with\s+\S+)?`, line: /\bconflicts\b/i },
]
const RULES = STATES.map(({ said, line }) => ({ line, only: new RegExp(`^(?:${LINK_VERB}\\s+)*(?:${said})$`, 'i') }))
const DRAFT = /\bdraft\b/i

const LEADING_NAME = new RegExp(`^${NAMED}(?:\\s*:\\s*|\\s+|$)`, 'i')
const STARTS_NUMBERED = new RegExp(`^${NUMBERED_NAME}\\b`, 'i')
const ENDS_NUMBERED = new RegExp(`${NUMBER}$`)
const LAST_NAME = new RegExp(`\\s+(?:of|for|on)\\s+${NAMED}$`, 'i')
/** Brackets that hold one PR's number and nothing else, as in "Undo keeps the row (PR #12)". */
const ASIDE = new RegExp(`\\s*\\((?:in\\s+)?${NUMBERED_NAME}\\)`, 'gi')
const NUMBER_LIST = new RegExp(`${NUMBER}(?:${JOINT})${NUMBERED_NAME}`, 'i')
const NUMBERS = new RegExp(NUMBER, 'g')
const COUNTED = String.raw`(?<!\b(?:options?|phases?|steps?|parts?|stages?|rounds?|attempts?|choices?|items?|issues?)\s+)`
const NUMBERED = new RegExp(`(?:(?:${PR_NAME}|draft)\\s+|${COUNTED})(${NUMBER})\\b`, 'gi')

const NEGATED = /\b(?:not|no|never|without|cannot)\b|n't\b/i
const TASK = String.raw`(?:[a-z]+ing|merge|fix|land|ship|review|close|update|rebase|finish)`
/** What can stand before a PR's name with no other word in between, so "backend PR #12" keeps its words. */
const BEFORE_NAME = new RegExp(
  String.raw`(?:(?:^|[;,.:(]\s*|\b(?:and|then|to|is|are)\s+)(?:${TASK}\s+)?|\b(?:on|of|in|for|with|by|from|via|until|after|before|once|when|while|or|but|as|than)\s+)$`,
  'i',
)
const PLAIN_VERB = /^(?!(?:is|has|was)\b)[a-z]+s\b/i
/** A one-word subject and its verb, so what follows "and" or a comma is a statement and not one more thing in a list. */
const STARTS_STATEMENT = new RegExp(
  String.raw`^(?:${NAMED}|(?:(?:the|its|an?|this)\s+)?(?!(?:what|that|which|who|how|where|why)\b)[\w-]+)\s+(?:is|are|was|were|has|have|will|can|must|needs?|waits?)\b`,
  'i',
)
/** A verb that can take a list, as in "needs review, a rebase and copy". */
const TAKES_LIST = /\b(?:has|have|needs?|waits?|waiting|awaits?|awaiting|conflicts?)\b/i
const HAS_VERB = new RegExp(String.raw`\b(?:${LINK_VERB}|needs?|waits?|waiting|awaits?|awaiting)\b`, 'i')
/** "Draft, review and publish the post", whose first word is a verb. */
const WORD_LIST = /^\w+(?:,\s+\w+)+,?\s+(?:and|or)\s/i
/** A clause that means nothing without the one before it. */
const LEANS_BACK =
  /^(?:is|are|was|were|has|have|so|because|since|which|that|who|until|unless|as|if|then|though|although|except|with|without)\b/i

type StepPr = Pick<PrLine, 'number' | 'state'>
/** `joint` is what stands between a clause and the one before it. */
type Clause = { joint: string; text: string }

const numbersIn = (text: string): string[] => text.match(NUMBERS) ?? []

/** Whether `clause` is a statement of its own, not a bare state such as "draft" that can be part of a list. */
const isStatement = (clause: string): boolean => numbersIn(clause).length > 0 || HAS_VERB.test(clause)

/** Whether `piece`, which `joint` ties to `before`, says something of its own rather than adding to `before`. */
function startsClause(piece: string, joint: string, before: string, prs: readonly StepPr[]): boolean {
  if (/[;.]/.test(joint) || STARTS_STATEMENT.test(piece)) return true
  if (joint.includes(',')) return !TAKES_LIST.test(before)

  return isStatement(before) && isSaid(before, prs) && isSaid(piece, prs)
}

/** The clauses of `text`. A list of PR numbers stays in one, and so does a list of what a step waits on or needs. */
function clausesOf(text: string, prs: readonly StepPr[]): Clause[] {
  const pieces = text.split(new RegExp(`(${JOINT})`, 'i'))

  return pieces.reduce<Clause[]>((done, piece, n) => {
    if (n % 2 === 1) return done
    const joint = pieces[n - 1] ?? ''
    const before = done.at(-1)
    if (before === undefined) return [{ joint, text: piece }]
    const isNumberList = ENDS_NUMBERED.test(before.text) && STARTS_NUMBERED.test(piece)
    if (!isNumberList && startsClause(piece, joint, before.text, prs)) return [...done, { joint, text: piece }]

    return [...done.slice(0, -1), { ...before, text: `${before.text}${joint}${piece}` }]
  }, [])
}

/** Whether `clause` says only what the numbers and lines of `prs` say. */
function isSaid(clause: string, prs: readonly StepPr[]): boolean {
  const named = numbersIn(clause)
  const isOtherNamed = named.some(n => !prs.some(pr => pr.number === n))
  if (isOtherNamed || NEGATED.test(clause)) return false
  const about = named.length === 0 ? prs : prs.filter(pr => named.includes(pr.number))
  const isOnLines = (words: RegExp | null) => words === null || about.every(pr => words.test(pr.state?.text ?? ''))
  const [name = ''] = clause.match(LEADING_NAME) ?? []
  if (DRAFT.test(name) && !isOnLines(DRAFT)) return false
  const state = clause.slice(name.length).replace(LAST_NAME, '')

  return state === '' || RULES.some(r => r.only.test(state) && isOnLines(r.line))
}

/** `clause`, which says more than its one PR `pr`, without the PR's number in brackets or its name before a verb. */
function trimmed(clause: string, pr: StepPr, isFirst: boolean): string {
  const bare = clause.replace(ASIDE, aside => (numbersIn(aside)[0] === pr.number ? '' : aside))
  const [name = ''] = bare.match(LEADING_NAME) ?? []
  const rest = bare.slice(name.length)
  const named = numbersIn(name)
  const isOnlyThis = named.length > 0 && named.every(n => n === pr.number)
  const isNameApart = isFirst && isOnlyThis && !NEGATED.test(clause) && (/:\s*$/.test(name) || PLAIN_VERB.test(rest))

  return isNameApart ? rest : bare
}

/** The clauses that say more than `prs` do, or all of them where those left would not read alone. */
function clausesBeside(clauses: readonly Clause[], prs: readonly StepPr[]): readonly Clause[] {
  const kept = clauses.reduce<Clause[]>((done, clause) => {
    const isListed = done.length > 0 && !isStatement(clause.text)

    return isSaid(clause.text, prs) && !isListed ? done : [...done, clause]
  }, [])
  const isCut = clauses.some((clause, n) => {
    const before = clauses[n - 1]

    return before !== undefined && LEANS_BACK.test(clause.text) && kept.includes(clause) !== kept.includes(before)
  })

  return isCut ? clauses : kept
}

/** `text` with its one PR called "the PR", since its number is at the end of the step's line. */
const withPrUnnumbered = (text: string, number: string): string =>
  text.replace(NUMBERED, (named: string, n: string, at: number) => {
    if (n !== number || !BEFORE_NAME.test(text.slice(0, at))) return named

    return number.startsWith('!') ? 'the merge request' : 'the PR'
  })

/**
 * A step's own `text` without what the numbers and lines of its `prs` already say, such as that a PR is a draft, waits
 * for a review or has failed checks, and which number it has. What a PR's line does not say stays. Null when nothing is
 * left.
 */
export function textBesidePrs(text: string | null, prs: readonly StepPr[]): string | null {
  const [pr] = prs
  if (text === null || pr === undefined) return text
  const whole = text.trim().replace(/\.$/, '')
  const clauses = WORD_LIST.test(whole) ? [{ joint: '', text: whole }] : clausesBeside(clausesOf(whole, prs), prs)
  const isAlone = prs.length === 1
  const joined = clauses
    .map(({ joint, text: clause }, n) => `${n === 0 ? '' : joint}${isAlone ? trimmed(clause, pr, n === 0) : clause}`)
    .join('')
  const shown = isAlone && !NUMBER_LIST.test(joined) ? withPrUnnumbered(joined, pr.number) : joined
  if (shown === whole) return text

  return shown === '' ? null : capitalized(shown)
}
