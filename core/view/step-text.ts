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
const RULES = STATES.map(({ said, line }) => ({
  line,
  only: new RegExp(`^(?:${LINK_VERB}\\s+)*(?:${said})$`, 'i'),
  /** A state that a reason follows, as in "remains draft until the price is set". */
  leading: new RegExp(
    `^(?:${LINK_VERB}\\s+)+(?:${said})\\s+(?=(?:until|while|because|since|after|before|pending)\\b)`,
    'i',
  ),
}))
const DRAFT = /\bdraft\b/i

const LEADING_NAME = new RegExp(`^${NAMED}(?:\\s*:\\s*|\\s+|$)`, 'i')
const STARTS_NUMBERED = new RegExp(`^${NUMBERED_NAME}\\b`, 'i')
const ENDS_NUMBERED = new RegExp(`${NUMBER}$`)
const LAST_NAME = new RegExp(`\\s+(?:of|for|on)\\s+${NAMED}$`, 'i')
const ASIDE = new RegExp(`\\s*\\((?:in\\s+)?${NAMED}\\)`, 'gi')
const NUMBER_LIST = new RegExp(`${NUMBER}(?:${JOINT})${NUMBERED_NAME}`, 'i')
const NUMBERS = new RegExp(NUMBER, 'g')
const COUNTED = String.raw`(?<!\b(?:options?|phases?|steps?|parts?|stages?|rounds?|attempts?|choices?|items?|issues?)\s+)`
const NUMBERED = new RegExp(`(?:(?:${PR_NAME}|draft)\\s+|${COUNTED})(${NUMBER})\\b`, 'gi')

const NEGATED = /\b(?:not|no|never|without|cannot)\b|n't\b/i
/** What can stand before a PR's name with no other word in between, so "backend PR #12" keeps its words. */
const BEFORE_NAME =
  /(?:^|[;,.:(]\s*|(?<!\b(?:the|an?|our|its|this|that|their|my|your|\w+['’]s)\s+)\b(?:[a-z]+ing|on|of|in|for|to|with|by|from|via|until|after|before|once|when|while|and|or|but|as|than|is|merge|fix|land|ship|review|close|open|update|rebase|finish)\s+)$/i
const PLAIN_VERB = /^(?!(?:is|has|was)\b)[a-z]+s\b/i
const HAS_VERB = /\b(?:is|are|was|were|has|have|will|can|must|needs?|waits?|waiting)\b/i
const BARE_STATE = /^(?:an?\s+)?(?:drafts?|open|approved|(?:merge\s+)?conflicts?)$/i
/** "Draft, review and publish the post", whose first word is a verb. */
const WORD_LIST = /^\w+(?:,\s+\w+)+,?\s+(?:and|or)\s/i
/** A state that ends in a thing, so "and" after it can add another, as in "waits on review and copy". */
const ENDS_IN_THING = /\b(?:review|reviewer|approval|with\s+\S+)$/i
/** A clause that means nothing without the one before it. */
const LEANS_BACK = /^(?:so|because|since|which|that|who|until|unless|as|if|then|though|although|except|with|without)\b/i
const NAMES_NO_SUBJECT = /^(?:is|are|was|were|has|have)\b/i
const LEADING_BE = /^(?:is|are|was|were)\s+/i

type StepPr = Pick<PrLine, 'number' | 'state'>
/** `joint` is what stands between a clause and the one before it. */
type Clause = { joint: string; text: string }

const numbersIn = (text: string): string[] => text.match(NUMBERS) ?? []

/** Whether `piece`, after a bare "and", starts a clause of its own rather than adding to `before`. */
function startsClause(piece: string, before: string, prs: readonly StepPr[]): boolean {
  if (HAS_VERB.test(piece)) return true
  const isMoreThanAWord = /\s/.test(piece.trim())
  const isSentence =
    numbersIn(before).length > 0 || HAS_VERB.test(before) || (/\s/.test(before) && /^[A-Z]/.test(piece))

  return isSentence && isSaid(before, prs) && !ENDS_IN_THING.test(before) && (isMoreThanAWord || isSaid(piece, prs))
}

/** The clauses of `text`. A list of PR numbers stays in one, and so do two things that a bare "and" joins. */
function clausesOf(text: string, prs: readonly StepPr[]): Clause[] {
  const pieces = text.split(new RegExp(`(${JOINT})`, 'i'))

  return pieces.reduce<Clause[]>((done, piece, n) => {
    if (n % 2 === 1) return done
    const joint = pieces[n - 1] ?? ''
    const before = done.at(-1)
    const isNumberList = before !== undefined && ENDS_NUMBERED.test(before.text) && STARTS_NUMBERED.test(piece)
    const isBareJoint = /^\s+[a-z]/i.test(joint)
    if (before === undefined || (!isNumberList && (!isBareJoint || startsClause(piece, before.text, prs))))
      return [...done, { joint, text: piece }]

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

/** `clause`, which says more than its one PR `pr`, without the PR's name before a verb or its state before a reason. */
function trimmed(clause: string, pr: StepPr): string {
  const bare = clause.replace(ASIDE, '')
  const [name = ''] = bare.match(LEADING_NAME) ?? []
  const rest = bare.slice(name.length)
  const isOtherNamed = numbersIn(name).some(n => n !== pr.number)
  if (isOtherNamed || NEGATED.test(clause)) return bare
  const said = RULES.find(r => r.leading.test(rest) && (r.line === null || r.line.test(pr.state?.text ?? '')))
  if (said !== undefined) return rest.replace(said.leading, '')
  const isNameApart = numbersIn(name).length > 0 && (/:\s*$/.test(name) || PLAIN_VERB.test(rest))

  return isNameApart ? rest : bare
}

/** The clauses that say more than `prs` do, or all of them where those left would not read alone. */
function clausesBeside(clauses: readonly Clause[], prs: readonly StepPr[]): readonly Clause[] {
  const kept = clauses.reduce<Clause[]>((done, clause) => {
    const isListed = done.length > 0 && BARE_STATE.test(clause.text)

    return isSaid(clause.text, prs) && !isListed ? done : [...done, clause]
  }, [])
  const isCut = clauses.some((clause, n) => {
    const before = clauses[n - 1]
    if (before === undefined) return false
    if (kept.includes(clause)) return LEANS_BACK.test(clause.text) && !kept.includes(before)

    return NAMES_NO_SUBJECT.test(clause.text) && kept.some(k => clauses.indexOf(k) < n)
  })
  if (isCut) return clauses
  const [first, ...rest] = kept
  if (first === undefined || first === clauses[0]) return kept

  return [{ ...first, text: first.text.replace(LEADING_BE, '') }, ...rest]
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
    .map(({ joint, text: clause }, n) => `${n === 0 ? '' : joint}${isAlone ? trimmed(clause, pr) : clause}`)
    .join('')
  const shown = isAlone && !NUMBER_LIST.test(joined) ? withPrUnnumbered(joined, pr.number) : joined
  if (shown === whole) return text

  return shown === '' ? null : capitalized(shown)
}
