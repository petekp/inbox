// Fails when a replay pattern can match a spelling of 4 letters or fewer that does not end at a word end. factPattern
// in evals/status-facts.ts anchors a pattern only at the start of a word, so `PR` also matches "progress", and a
// correct page fails. A stem written with `\w*`, such as `coordinat\w*`, says the longer words are meant.
//
// The check reads the expression factPattern builds, as every spelling it can match: `tests?` is "test" and "tests", and
// `2\.5 (live|out)` is "2\.5 live" and "2\.5 out". An alternative inside a group is also read from where it starts,
// so `needs a (check|read)` has "read". A lookahead's alternatives are read on their own.
//
// Usage: bun scripts/check-replay-patterns.ts

import { factPattern } from '../evals/status-facts'
import { REPLAYS } from '../evals/status-replays'

const PATTERN_KEY = /^(match|\w+Match|left|restates)$/
const SHORT_LETTERS = 4
const TOKEN = /\(\?(?:<?[=!]|<\w+>|:)|\\.|\[(?:\\.|[^\]\\])*\]|\{\d+(?:,\d*)?\}\??|[*+?]\??|[\s\S]/g
const QUANTIFIER = /^([*+?]|\{)/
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
      const inner = read(tokens, at, aside)
      at.i++
      const isLookaround = /^\(\?<?[=!]/.test(token)
      if (isLookaround) aside.push(...inner)
      next = isLookaround ? [''] : inner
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

    return parts.map((_, i) => parts.slice(i).join(''))
  })

  return [...new Set(tails)]
}

/** Whether `spelling` also matches where more letters follow it, and is short enough for those to make another word. */
function isOpenShort(spelling: string): boolean {
  const literal = spelling.replace(/\\[bBdDsSwW][*+?]*/g, '')
  const letters = literal.match(/\p{L}/gu)?.length ?? 0
  const hasWord = /[\p{L}\p{N}]/u.test(literal)
  const isStem = /\\w[*+]\??$/.test(spelling)
  const isAtWordEnd = /(\\b|\\[sW]\+?|\\[^\w]|\$| )$/.test(spelling)

  return hasWord && letters <= SHORT_LETTERS && !isStem && !isAtWordEnd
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
for (const replay of REPLAYS) {
  for (const { fact, pattern } of patternsIn(replay, 'facts', '')) {
    for (const spelling of spellings(factPattern(pattern).source).filter(isOpenShort))
      failures.add(
        `${replay.name}: ${fact} /${pattern}/: "${spelling}" also matches longer words. ` +
          `End it at a word end, as "${spelling}\\b", or write it as a stem, as "${spelling}\\w*".`,
      )
  }
}

if (failures.size > 0) {
  for (const f of failures) console.error(f)
  console.error(`${failures.size} short alternatives. See scripts/check-replay-patterns.ts.`)
  process.exit(1)
}
