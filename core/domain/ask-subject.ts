/**
 * Marks that name a concrete thing on their own: a PR or issue number (`#687`, `PR 4280`), an issue key
 * (`PAD-3330`), a link, a path or file name (`./scripts/check.sh`, `tools.ts`), code in backticks, or a quoted name.
 */
const NAMED_THING =
  /#\d+|\b\d{2,}\b|\b[A-Z][A-Z0-9]+-\d+\b|https?:\/\/|[\w~.-]*\/[\w.-]+|\b[\w-]+\.[a-z]{1,5}\b|`[^`]+`|"[^"]+"|“[^”]+”/

/**
 * Words that name no particular thing: function words, yes and no, the acts a stop point asks about, such as merge,
 * push or run, and the nouns any session has, such as the branch, the PR or the change.
 */
const EMPTY_WORDS = new Set(
  `a about above after again ahead all already also an and any anything are as at back be been before being below both
but by can could did do does doing done each either else every everything first for from get go going had has have
here how i if in into is it its just last later lets let me more my need next no not now of ok okay on once one ones
only or other others our out over own rest same should so some something soon still such sure than that the their
them then there these they this those to today too until up us want was way we were what when where whether which who why
will with would yes yet you your
approve proceed continue start stop wait hold skip leave keep drop cancel finish resume restart retry redo
run merge push pull commit deploy ship publish open close post send file fix build make try test check
review mark ready use take add remove delete update change apply land rebase install copy move create write draft
edit set show see look pick choose decide answer reply tell say ask like prefer handle follow work
pr prs branch thing step plan design option variant version note rule issue item task question proposal idea
code problem stuff part green current new old latest previous mentioned proposed suggested remaining pending`.split(
    /\s+/,
  ),
)

/** `word` without a plural or tense ending, so "builds", "merged" and "pushing" read as "build", "merge" and "push". */
function stem(word: string): string {
  return word.replace(/(?:ies|es|s|ed|ing)$/, '')
}

/**
 * A single letter or digit names nothing on its own: "A, B or C" are the reply's labels, "I'll" splits into "i" and
 * "ll", and "problems 2 and 3" point into the reply.
 */
function isEmptyWord(word: string): boolean {
  if (word.length === 1 || word === 'll' || word === 're' || word === 've') return true

  return EMPTY_WORDS.has(word) || EMPTY_WORDS.has(stem(word)) || EMPTY_WORDS.has(`${stem(word)}e`)
}

/**
 * Whether an ask names what it is about: a thing `NAMED_THING` finds, or a word outside `EMPTY_WORDS`. "Merge #687?",
 * "Run check.sh on the bundle PR?" and "Can reps react on WhatsApp?" do. "Proceed?", "Merge it / Not yet" and "Push
 * the branch and open a draft PR?" do not, so the person could not tell which thing they would answer for.
 */
export function namesThing(text: string): boolean {
  return NAMED_THING.test(text)
}

export function namesSubject(ask: string): boolean {
  if (NAMED_THING.test(ask)) return true

  return (ask.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).some(w => !isEmptyWord(w))
}

/** What stands before "push" where an ask is to push, as in "Push it?", "Should I push?" and "Merge it, then push". */
const TO_PUSH = [
  '^',
  '[,;:.]\\s*',
  '\\b(?:and|or|then|start on|please|just)\\s+',
  '\\b(?:should|can|could|may|shall|do)\\s+(?:i|we)\\s+(?:now\\s+|just\\s+)?',
  '\\b(?:ready|ok|okay|safe|time|good|me|you|us|want|like|need)\\s+to\\s+',
].join('|')
const ASKS_TO_PUSH = new RegExp(
  `(?:${TO_PUSH})push\\b(?!\\s+(?:back|on|ahead|is|was|notifications?|alerts?|messages?)\\b)`,
  'i',
)
/** A push that only dates another act, as in "Fix the tests before you push?". */
const DATED_BY_PUSH = /\b(?:before|after|until|once|when|while|unless)\b[^,;.]*\bpush/i
/** "Did I push?" and "Which branch should I push?" ask about a push, and for none. */
const ASKS_ABOUT = /^(?:did|have|has|had|was|were|which|what|where|when|why|how|who)\b/i

/**
 * An ask that opens with the push, or with a commit and then the push. Any other act before it, such as "Open a new PR
 * and push?", may move to another branch than the session's.
 */
const OPENS_WITH_PUSH = [
  '^(?:ready to start on\\s+)?(?:(?:so|ok|okay|now|please),?\\s+)?',
  '(?:(?:should|can|could|may|shall|do)\\s+(?:i|we)\\s+(?:now\\s+|just\\s+)?|(?:(?:do|would)\\s+you\\s+)?(?:want|like)\\s+(?:me|us)\\s+to\\s+|(?:is it\\s+|are (?:you|we)\\s+)?(?:ready|ok|okay|safe|time|good)\\s+to\\s+)?',
  '(?:commit(?:\\s+(?:it|this|these|them|everything|(?:the|these|my|your|all)(?:\\s+the)?\\s+changes))?(?:,?\\s+(?:and\\s+)?(?:then\\s+)?|,\\s*))?',
  'push',
].join('')
const PUSHED = [
  'it|this|these|them|those|everything|all|all of (?:it|this|these|them)',
  '(?:all\\s+)?(?:(?:the|this|these|those|my|your|our)\\s+)?(?:(?:new|latest|current|remaining|pending)\\s+)?(?:changes?|commits?|work|code|fix|fixes|edits?|pr)',
].join('|')
const OWN = '(?:the|this|my|your|our)(?:\\s+(?:current|latest|same|own))?\\s+'
/** A push of the branch or its work that then ends, says when, or goes on to another act, and names no other branch. */
const PUSH_TO_NAME = new RegExp(
  `(${OPENS_WITH_PUSH})(\\s+${OWN}branch|(?:\\s+(?:${PUSHED}))?(?:\\s+to\\s+the\\s+pr)?)` +
    '(?=(?:\\s+(?:now|yet|again|today|first|next|later|too|as is))?(?:\\s*(?:$|[,;:.?!/—])|\\s+(?:and|or|then|when|once|after|before|if)\\b))' +
    '(?!.*\\bbranch(?:es)?\\b)',
  'i',
)

export const asksToPush = (ask: string): boolean =>
  ASKS_TO_PUSH.test(ask) && !DATED_BY_PUSH.test(ask) && !ASKS_ABOUT.test(ask)

/**
 * `ask` with the session's branch named in it, when it asks to push and names no subject, so the person can tell what
 * they would push: "Push the branch now?" becomes "Push the branch `login-form` now?". The code marks keep the name as
 * written. Any other ask stays as it is.
 */
export function withPushNamed(ask: string, branch: string): string {
  if (!asksToPush(ask) || namesSubject(ask)) return ask

  return ask.replace(PUSH_TO_NAME, (_, push: string, pushed: string) => {
    const isBranch = /branch$/i.test(pushed)

    return `${push}${pushed} ${isBranch ? '' : 'from branch '}\`${branch}\``
  })
}
