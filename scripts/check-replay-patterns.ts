// Fails when a replay pattern can match words it did not mean. factPattern in evals/status-facts.ts anchors a pattern
// only at the start of a word, so `PR` also matches "progress", and a correct page fails. A spelling whose last word
// has 4 letters or fewer, as in "live in" or "the PR", must end at a word end, or be a stem written with `\w*`, such as
// `coordinat\w*`, which says the longer words are meant.
//
// The check reads the expression factPattern builds, as every spelling it can match: `tests?` is "test" and "tests", and
// `2\.5 (live|out)` is "2\.5 live" and "2\.5 out". An alternative inside a group is also read from where it starts,
// so `needs a (check|read)` has "read". A lookaround stays in its spelling, and its alternatives are also read on their
// own. Whether a spelling ends at a word end is asked of factPattern itself: does it still match with one more
// character on its last word?
//
// Usage: bun scripts/check-replay-patterns.ts

import { factPattern } from '../evals/status-facts'
import { REPLAYS } from '../evals/status-replays'

const PATTERN_KEY = /^(match|\w+Match|left|restates)$/
const SHORT_LETTERS = 4
const TOKEN = /\(\?(?:<?[=!]|<\w+>|:)|\\.|\[(?:\\.|[^\]\\])*\]|\{\d+(?:,\d*)?\}\??|[*+?]\??|[\s\S]/g
const QUANTIFIER = /^([*+?]|\{)/
const LOOKAROUND = /\(\?<?[=!](?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g
const LAST_WORD = /[\p{L}\p{N}]+(?=[^\p{L}\p{N}]*$)/u
// What factPattern puts before every pattern. Each spelling gets it again when it is tested.
const WORD_START = factPattern('').source.replace('(?:)', '')
// Put before each alternative's spelling, so it is also judged without what comes before it.
const ALTERNATIVE = '\0'

/** The spellings of the tokens from `at` to the group's end. Each lookaround's own spellings go into `aside`. */
function read(tokens: string[], at: { i: number }, aside: string[]): string[] {
  const done: string[] = []
  let open = ['']
  let isSplit = false
  while (at.i < tokens.length && tokens[at.i] !== ')') {
    const token = tokens[at.i++]!
    if (token === '|') {
      done.push(...open)
      open = ['']
      isSplit = true
      continue
    }
    let next = [token]
    if (token.startsWith('(')) {
      const start = at.i - 1
      const inner = read(tokens, at, aside)
      at.i++
      const isLookaround = /^\(\?<?[=!]/.test(token)
      if (isLookaround) aside.push(...inner)
      next = isLookaround ? [tokens.slice(start, at.i).join('')] : inner
    }
    const quantifier = tokens[at.i] ?? ''
    if (QUANTIFIER.test(quantifier)) {
      at.i++
      const repeated = quantifier.startsWith('?') ? next : next.map(n => n + quantifier)
      // `\w*` keeps its one spelling, which marks a stem.
      const isOptional = /^([?*]|\{0)/.test(quantifier) && !(token === '\\w' && quantifier.startsWith('*'))
      next = isOptional ? ['', ...repeated] : repeated
    }
    open = open.flatMap(start => next.map(end => start + end))
  }

  const all = [...done, ...open]

  return isSplit ? all.map(spelling => ALTERNATIVE + spelling) : all
}

function spellings(match: string): string[] {
  const aside: string[] = []
  const whole = read(match.match(TOKEN) ?? [], { i: 0 }, aside)

  const tails = [...whole, ...aside].flatMap(spelling => {
    const parts = spelling.split(ALTERNATIVE)

    return parts.map((_, i) => parts.slice(i).join('').replace(WORD_START, ''))
  })

  return [...new Set(tails)]
}

/** A character, or nothing, that the token `atom` of a spelling matches. */
function sampleCharacter(atom: string): string {
  if (/^(\\[bB]|\^|\$)$/.test(atom)) return ''
  if (/^(\\[sW]|\[\^.*)$/.test(atom)) return ' '
  if (atom === '\\d') return '1'
  if (/^\\[wDS]$/.test(atom)) return 'a'
  if (atom.startsWith('[')) return sampleCharacter(atom.match(/\\.|[^[]/)?.[0] ?? '')

  return atom.startsWith('\\') ? atom.slice(1) : atom
}

/** A text `spelling` matches, as short as its quantifiers allow. */
function sampleText(spelling: string): string {
  const atoms: string[] = []
  for (const token of spelling.replace(LOOKAROUND, '').match(TOKEN) ?? []) {
    if (!QUANTIFIER.test(token)) atoms.push(sampleCharacter(token))
    else if (token.startsWith('*')) atoms.pop()
    else if (token.startsWith('{')) atoms.push((atoms.pop() ?? '').repeat(Number.parseInt(token.slice(1), 10)))
  }

  return atoms.join('')
}

/** The short last word of `spelling`, when the spelling also matches with more on the end of that word. */
function openShortWord(spelling: string): string | undefined {
  const written = spelling.replace(LOOKAROUND, '').replace(/\\[a-z]/gi, '')
  const sample = sampleText(spelling)
  const last = LAST_WORD.exec(sample)
  if (!last || !LAST_WORD.test(written)) return undefined
  const word = last[0]
  const letters = word.match(/\p{L}/gu)?.length ?? 0
  const isStem = /\\w[*+]\??(\\b|\$)?$/.test(spelling.replace(LOOKAROUND, ''))
  if (letters > SHORT_LETTERS || isStem) return undefined
  const end = last.index + word.length
  // A sample holds nothing a lookaround asks for around it, so a spelling that asks is judged without its lookarounds.
  const judged = factPattern(spelling).test(sample) ? spelling : spelling.replace(LOOKAROUND, '')
  const isOpen = ['z', '0'].some(more => factPattern(judged).test(sample.slice(0, end) + more + sample.slice(end)))

  return isOpen ? word : undefined
}

/** Every pattern under `value`, with the fact that holds it. */
function patternsIn(value: unknown, fact: string, key: string): { fact: string; pattern: string }[] {
  if (typeof value === 'string') return PATTERN_KEY.test(key) ? [{ fact: `${fact} ${key}`, pattern: value }] : []
  if (value === null || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap(v => patternsIn(v, fact, key))
  const { id, text, label } = value as { id?: unknown; text?: unknown; label?: unknown }
  const name = [id, label, text].find(n => typeof n === 'string')
  const inner = name === undefined ? fact : `${key} "${name}"`

  return Object.entries(value).flatMap(([k, v]) => patternsIn(v, inner, k))
}

const failures = new Set<string>()
const failing = new Set<string>()
for (const replay of REPLAYS) {
  for (const { fact, pattern } of patternsIn(replay, 'facts', '')) {
    for (const spelling of spellings(factPattern(pattern).source)) {
      const word = openShortWord(spelling)
      if (word === undefined) continue
      const endings = /\p{N}$/u.test(word) ? '' : '(s|ed|ing)?'
      failing.add(`${replay.name}: ${fact} /${pattern}/`)
      failures.add(
        `${replay.name}: ${fact} /${pattern}/: "${spelling}" also matches longer words. ` +
          `End it at a word end, with the endings you mean, as "${spelling}${endings}\\b". ` +
          `Or write it as a stem, as "${spelling}\\w*", which keeps every longer word.`,
      )
    }
  }
}

if (failures.size > 0) {
  for (const f of failures) console.error(f)
  console.error(
    `${failing.size} patterns have ${failures.size} open short spellings. See scripts/check-replay-patterns.ts.`,
  )
  process.exit(1)
}
