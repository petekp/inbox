import { capitalized } from '../domain/press-labels'

const PR_NAME = String.raw`(?:(?:the|its|this)\s+)?(?:draft\s+)?(?:PRs?|pull requests?|MRs?|merge requests?)`
const NUMBER = String.raw`[#!]\d+`
const NAMED = String.raw`(?:${PR_NAME}\s+${NUMBER}|(?:draft\s+)?${NUMBER}|${PR_NAME})`

const LINK_VERB = String.raw`(?:is|are|was|has|have|remains?|stays?|sits?|still|now|currently|been)`
const CHECKS = String.raw`(?:checks?|CI|tests?|builds?)`
const STATE = [
  String.raw`(?:in\s+|as\s+)?(?:an?\s+)?drafts?`,
  String.raw`(?:an?\s+)?open(?:\s+PR)?`,
  'up',
  String.raw`(?:out|open|ready|up|waiting|in|under)\s+(?:for\s+)?review`,
  String.raw`(?:waits?|waiting|awaits?|awaiting)(?:\s+(?:on|for))?\s+(?:an?\s+|the\s+)?(?:review(?:er)?|approval)`,
  String.raw`needs?\s+(?:an?\s+)?(?:review|approval)`,
  'approved',
  String.raw`(?:ready|waiting)\s+(?:to\s+(?:be\s+)?merged?|for\s+merge)`,
  'mergeable',
  String.raw`(?:\d+|an?|some|two|three)?\s*(?:failing|failed|cancelled|running|pending)\s+${CHECKS}`,
  String.raw`(?:\d+\s+|the\s+|its\s+|all\s+)?${CHECKS}\s+(?:${LINK_VERB}\s+)?(?:failed|failing|fail|pass|passed|passing|green|red|running|cancelled)`,
  String.raw`(?:merge\s+)?conflicts?(?:\s+with\s+\S+)?`,
].join('|')

const LEADING_NAME = new RegExp(
  `^(?:(?:${PR_NAME}\\s+|draft\\s+)?${NUMBER}(?:\\s*:\\s*|\\s+)|${PR_NAME}\\s+(?=${LINK_VERB}\\s))`,
  'i',
)
const ONLY_STATE = new RegExp(`^(?:${LINK_VERB}\\s+)*(?:${STATE})$`, 'i')
/** A state that a reason follows, as in "remains draft until the price is set". */
const LEADING_STATE = new RegExp(
  `^(?:${LINK_VERB}\\s+)+(?:${STATE})\\s+(?=(?:until|while|because|since|so|after|before|pending)\\b)`,
  'i',
)
const ONLY_NAME = new RegExp(`^${NAMED}$`, 'i')
const ASIDE = new RegExp(
  `\\s*\\((?:in\\s+)?${NAMED}\\)|\\s+(?:in|on|via|with)\\s+(?:${PR_NAME}\\s+)?${NUMBER}(?=$)`,
  'gi',
)
const NAMED_LAST = new RegExp(`\\s+(?:of|for|on)\\s+(?:${PR_NAME}\\s+)?${NUMBER}$`, 'i')
const BREAK = /(\s*[;,.]\s+(?:(?:and|but|while)\s+)?|\s+(?:and|but|while)\s+)/
/** Words that can also be one more thing in a list, as in "Rework the menus and drafts". */
const BARE_STATE = /^(?:an?\s+)?(?:drafts?|open|approved|(?:merge\s+)?conflicts?\b.*)$/i
const NUMBERS = /[#!]\d+/g
const COUNTED = String.raw`(?<!\b(?:options?|phases?|steps?|parts?|stages?|rounds?|attempts?|choices?|items?|issues?)\s+)`
const NUMBERED = new RegExp(`(?:${PR_NAME}\\s+|${COUNTED})(${NUMBER})\\b`, 'gi')

/**
 * One clause without what the PR's own number and line say. Empty when it says nothing else. `isAfterKept` says the
 * clause follows one that stays.
 */
function clauseBesidePrs(clause: string, numbers: readonly string[], isAfterKept: boolean): string {
  const isOther = (n: string) => !numbers.includes(n)
  const isOtherNamed = (clause.match(NUMBERS) ?? []).some(isOther)
  const bare = isOtherNamed ? clause : clause.replace(ASIDE, '')
  const [name = ''] = bare.match(LEADING_NAME) ?? []
  if ((name.match(NUMBERS) ?? []).some(isOther)) return clause
  const unnamed = bare.slice(name.length)
  const isListed = isAfterKept && name === '' && BARE_STATE.test(unnamed)
  if (isListed) return clause
  const isStateAlone = ONLY_NAME.test(bare) || ONLY_STATE.test(unnamed.replace(NAMED_LAST, ''))
  if (isStateAlone && !isOtherNamed) return ''

  return unnamed.replace(LEADING_STATE, '')
}

/** `text` with its one PR called "the PR", since its number is at the end of the step's line. */
const withPrUnnumbered = (text: string, number: string): string =>
  text.replace(NUMBERED, (named, n: string) => {
    if (n !== number) return named

    return number.startsWith('!') ? 'the merge request' : 'the PR'
  })

/**
 * A step's own `text` without the words its PRs' numbers and lines already say: that a PR is a draft, waits for a
 * review or has failed checks, and which number it has. `numbers` are the PRs drawn on the step. Null when nothing is left.
 */
export function textBesidePrs(text: string | null, numbers: readonly string[]): string | null {
  if (text === null || numbers.length === 0) return text
  const pieces = text.trim().replace(/\.$/, '').split(BREAK)
  const kept = pieces.reduce((done, clause, n) => {
    if (n % 2 === 1) return done
    const rest = clauseBesidePrs(clause, numbers, done !== '').trim()
    if (rest === '') return done

    return done === '' ? rest : `${done}${pieces[n - 1] ?? ''}${rest}`
  }, '')
  const [only] = numbers
  const joined = only !== undefined && numbers.length === 1 ? withPrUnnumbered(kept, only) : kept
  if (joined === text.trim().replace(/\.$/, '')) return text

  return joined === '' ? null : capitalized(joined)
}
