import { STALL_GAP } from '../core/view/status-page-parts'
import { JUDGE_CHECKS } from './status-judge'
import type { JudgeCheckId, JudgeInput } from './status-judge'

/** One verdict. A check that fails in several places has one for each place. */
export type JudgeVerdict = {
  check: JudgeCheckId
  verdict: 'pass' | 'fail'
  /** The evidence, as the judge wrote it. */
  fact: string
  /** For a fail, the row or line of the page that is wrong, or what the page leaves out. */
  place?: string
}

/** A line of the answer that gives no usable verdict, or a check with no line, and why. The check is null when the line names none. */
type RefusedVerdict = { check: JudgeCheckId | null; why: string }

export type JudgeReading = { verdicts: JudgeVerdict[]; refused: RefusedVerdict[] }

/** The bullets, numbers, table bars and bold or code marks a line may start or end with. */
const LEADING_MARKUP = /^[^\p{L}]+/u
const TRAILING_MARKUP = /[\s*_`|.]+$/
const LINE = /^([a-z-]+)[\s*_`]*\|(.*)\|[\s*_`]*(pass|fail|n\/a)$/i
/** A table field that gives a verdict. A header, as `Pass/Fail` or `pass or fail`, and a tally, as `0 fail`, give none. */
const VERDICT_FIELD = /^[\s*_`(]*(?:pass|passes|passed|fail|fails|failed|n\/a)\b(?!\s*(?:\/|or\b))/i
const VERDICT_WORD = /\b(?:pass|passes|passed|fail|fails|failed|n\/a)\b/i
/** What sets a check's id apart from its verdict in a line with no bars. */
const SEPARATOR = /[:—–"“]| - /
const MARKS = '●◐○◌✓✗◆□'
const TOKEN = new RegExp(`[\\p{L}\\p{N}]+|[${MARKS}]`, 'gu')
const MARKED_ROW = new RegExp(`^[\\s├└]*[${MARKS}?]\\s+(.*)$`, 'u')
const STARTS_WORD = new RegExp(`^[\\p{L}\\p{N}${MARKS}]`, 'u')
const VERDICT_WORDS = new Set(['pass', 'passes', 'fail', 'fails', 'n', 'a', 'na', 'none', 'ok', 'yes', 'no'])
/**
 * Words any page's evidence may use, so they show nothing about the page the judge read: plain English, the words the
 * judge's instructions use, and the words code writes on every page and in every fact list.
 */
const COMMON_WORDS = new Set(
  [
    'the and for are not has have with that this its was one all any both each every here there',
    'fine good right correct wrong true looks nothing none judge check checks page pages row rows',
    'mark marks fact facts name names text words says say fits fit',
    'goal milestone milestones prev now later more done focus piece pieces work works open asks ask holds',
    'finding rule task tasks running step makes next clear changed also called parts plan merged into serves',
    'does need being worked started yet set aside waits something outside session delivered dropped filed',
    'after before out off over still from only left same than them they what which who when where into two both',
  ].flatMap(line => line.split(' ')),
)

const tokens = (text: string): string[] => text.toLowerCase().match(TOKEN) ?? []
const withoutMarkup = (line: string) => line.replace(LEADING_MARKUP, '').replace(TRAILING_MARKUP, '')
const withoutStall = (line: string) => line.split(STALL_GAP)[0] ?? line
const phraseAt = (phrase: string[], words: string[]) =>
  phrase.length === 0 ? -1 : words.findIndex((_, i) => phrase.every((word, k) => words[i + k] === word))
const isPhraseIn = (phrase: string[], words: string[]) => phraseAt(phrase, words) >= 0

/** The check a line is about: the first its first field names in any spelling, else the one another field is. */
function checkOf(line: string): JudgeCheckId | null {
  const [first = [], ...rest] = line.split('|').map(tokens)
  const named = JUDGE_CHECKS.map(c => ({ id: c.id, at: phraseAt(tokens(c.id), first) }))
    .filter(c => c.at >= 0)
    .sort((a, b) => a.at - b.at)[0]
  const isWhole = (field: string[], id: string) => field.join(' ') === tokens(id).join(' ')

  return named?.id ?? JUDGE_CHECKS.find(c => rest.some(field => isWhole(field, c.id)))?.id ?? null
}

/** Whether a line gives a verdict, or tries to. With bars, it names a check or has a verdict; with none, it has both, set apart. */
function isVerdictLine(line: string): boolean {
  if (line.includes('|')) return checkOf(line) !== null || line.split('|').some(field => VERDICT_FIELD.test(field))

  return checkOf(line) !== null && VERDICT_WORD.test(line) && SEPARATOR.test(line)
}

/** The line after the last one that belongs with line `at`: a blank line ends it, and so does a row no deeper than it. */
function blockEnd(lines: string[], at: number): number {
  const indentOf = (line: string) => /^[\s├└]*/.exec(line)?.[0].length ?? 0
  const indent = indentOf(lines[at] ?? '')
  const end = lines.findIndex((l, i) => i > at && (l.trim() === '' || (MARKED_ROW.test(l) && indentOf(l) <= indent)))

  return end < 0 ? lines.length : end
}

/**
 * The index of the line of `lines` where `quote`'s words start, or null when no row or part of the page has them in that
 * order. An ellipsis in the quote stands for words left out.
 */
function lineWith(lines: string[], quote: string): number | null {
  const words = lines.flatMap((line, at) => tokens(line).map(word => ({ word, at })))
  const parts = quote
    .split(/…|\.{3}/)
    .map(tokens)
    .filter(part => part.length > 0)
  if (parts.length === 0) return null
  const startsAt = (part: string[], i: number) => part.every((w, k) => words[i + k]?.word === w)
  const found = words.find(({ at }, start) => {
    const end = blockEnd(lines, at)
    let from = start
    return parts.every((part, n) => {
      const i =
        n === 0 ? (startsAt(part, start) ? start : -1) : words.findIndex((_, k) => k >= from && startsAt(part, k))
      from = i + part.length
      return i >= 0 && (words[from - 1]?.at ?? end) < end
    })
  })

  return found?.at ?? null
}

/**
 * The words `fact` may be quoting from its first quote mark on, longest first, since words quoted inside a quote look like
 * its end. A mark with a word right after it ends no quote. Backticks count only where no quote mark is used.
 */
function quotesIn(fact: string): string[] {
  const start = fact.search(/["“]/)
  const open = start < 0 ? fact.indexOf('`') : start
  if (open < 0) return []
  const rest = fact.slice(open + 1)
  const ends = [...rest.matchAll(start < 0 ? /`/g : /["”]/g)].map(m => m.index)

  return ends
    .filter(end => !STARTS_WORD.test(rest.slice(end + 1)))
    .map(end => rest.slice(0, end))
    .reverse()
}

/** The row whose whole name `quote` starts with, the longest such name first, when the rest of the quote follows it there. */
function rowNamed(lines: string[], quote: string): string | null {
  const said = tokens(quote).filter(word => !MARKS.includes(word))
  const named = lines.flatMap((line, at) => {
    const name = withoutStall(MARKED_ROW.exec(line)?.[1] ?? '')
    const words = tokens(name).filter(word => !MARKS.includes(word))
    const isNamed = words.length > 0 && words.every((word, i) => said[i] === word)
    return isNamed && lineWith(lines.slice(at).map(withoutStall), quote) === 0 ? [{ name, length: words.length }] : []
  })

  return named.sort((a, b) => b.length - a.length)[0]?.name ?? null
}

/** The row or line of the page that line `at` belongs to, by the name the person reads. */
function placeAt(lines: string[], at: number): string {
  const line = lines[at] ?? ''
  if (/^Now: /.test(line)) return 'Now'
  if (line.startsWith('── ') || lines[at - 1]?.startsWith('── ')) return 'Head'
  const block = lines.slice(lines.lastIndexOf('', at) + 1, at + 1)
  const row = block.filter(l => MARKED_ROW.test(l)).at(-1)
  if (row !== undefined) return withoutStall(MARKED_ROW.exec(row)?.[1] ?? row)
  if (!/^Goal\b/.test(block[0] ?? '')) return line.trim()

  return line.startsWith('Prev: ') ? 'Prev goal' : 'Goal'
}

/** The place of quoted words on the page, or null when they are not there. */
function placeOnPage(quote: string, page: string): string | null {
  const lines = page.split('\n')
  const row = rowNamed(lines, quote)
  if (row !== null) return row
  const at = lineWith(lines, quote) ?? lineWith(lines.map(withoutStall), quote)

  return at === null ? null : placeAt(lines, at)
}

/** The place of words the page leaves out, or null when no line of the facts has them. */
function placeInFacts(quote: string, facts: string): string | null {
  const named = quote.replace(/^\s*(?:prev|merged in):/i, '').replace(new RegExp(`[${MARKS}]`, 'gu'), ' ')

  return facts.split('\n').some(line => lineWith([line], named) !== null) ? `missing: ${quote}` : null
}

/** Where on the page a fail's evidence points, or why it points nowhere. */
function placeOf(fact: string, input: Pick<JudgeInput, 'page' | 'facts'>): { place: string } | { why: string } {
  const isMissing = /^missing\b/i.test(fact)
  const quotes = quotesIn(fact)
  for (const quote of quotes) {
    const place = isMissing ? placeInFacts(quote, input.facts) : placeOnPage(quote, input.page)
    if (place !== null) return { place }
  }
  const quote = quotes.at(-1)
  if (quote === undefined) return { why: `fails with no quoted words, or a quote that does not end: ${fact}` }

  return {
    why: isMissing
      ? `says the page misses words the facts do not have: "${quote}"`
      : `quotes words that are not on the page: "${quote}"`,
  }
}

const isDistinctive = (word: string) => word.length > 2 && !COMMON_WORDS.has(word)

/** What the page and the facts name: rows, pieces and their other names, milestones, goals and the focus. */
function namesIn({ page, facts }: Pick<JudgeInput, 'page' | 'facts'>): string[][] {
  const lines = page.split('\n')
  const rows = lines.map(line => withoutStall(MARKED_ROW.exec(line)?.[1] ?? ''))
  const heads = lines.map(line => /^(?:Now: |── )(.+)$/.exec(line)?.[1] ?? '')
  const goal = /^Goal\b/.test(lines[0] ?? '') ? [lines[1] ?? ''] : []
  const listed = facts.split('\n').flatMap(line => {
    const named = /^- (.+?)(?:: |$)/.exec(line)?.[1] ?? /^(?:Goal|Focus now): (.+)$/.exec(line)?.[1] ?? ''
    return named.split(/ \(also called |, |\)/)
  })

  return [...rows, ...heads, ...goal, ...listed].map(tokens).filter(name => name.some(word => !COMMON_WORDS.has(word)))
}

/** Whether `fact` is about this page: it holds a name, a word of one, or words quoted or taken together from the page or its facts. */
function restsOnPage(fact: string, input: Pick<JudgeInput, 'page' | 'facts'>): boolean {
  const names = namesIn(input)
  const nameWords = new Set(names.flat().filter(isDistinctive))
  const known = tokens(`${input.page}\n${input.facts}`)
  const said = tokens(fact)
  const hasPair = said.some((word, i) => {
    const next = said[i + 1]
    return next !== undefined && isDistinctive(word) && isDistinctive(next) && isPhraseIn([word, next], known)
  })

  const isQuoted = quotesIn(fact).some(
    quote => tokens(quote).length > 1 && (placeOnPage(quote, input.page) ?? placeInFacts(quote, input.facts)) !== null,
  )

  return hasPair || isQuoted || said.some(word => nameWords.has(word)) || names.some(name => isPhraseIn(name, said))
}

function readLine(check: JudgeCheckId, line: string, input: JudgeInput): JudgeVerdict | RefusedVerdict {
  const m = LINE.exec(line)
  if (!m || m[1]?.toLowerCase() !== check)
    return { check, why: `its line is not "<check id> | <evidence> | pass or fail": ${line.trim()}` }
  const fact = (m[2] ?? '').trim()
  const verdict = (m[3] ?? '').toLowerCase()
  if (tokens(fact).every(word => VERDICT_WORDS.has(word) || MARKS.includes(word)))
    return { check, why: `says ${verdict} with no evidence` }
  if (verdict === 'pass')
    return restsOnPage(fact, input)
      ? { check, verdict, fact }
      : { check, why: `passes with evidence that names nothing on the page or in the facts: ${fact}` }
  if (verdict !== 'fail') return { check, why: `says n/a, but the page has something it judges: ${fact}` }
  const found = placeOf(fact, input)

  return 'why' in found ? { check, why: found.why } : { check, verdict, fact, place: found.place }
}

/**
 * Reads the judge's answer: `<check id> | <evidence> | pass`, or one `fail` line for each place that is wrong. Every check
 * in `input.asked` comes back with a verdict, or refused with the reason. A line may be a bullet or a table row, with its
 * id in bold or code. A line that looks like a verdict and cannot be read is refused, never skipped. Prose is ignored.
 */
export function readJudgeAnswer(answer: string, input: JudgeInput): JudgeReading {
  const lines = answer.split('\n').map(withoutMarkup).filter(isVerdictLine)
  const isAsked = (check: JudgeCheckId | null) => check !== null && input.asked.includes(check)
  const stray = lines
    .filter(l => !isAsked(checkOf(l)))
    .map(l => ({ check: checkOf(l), why: `the line is for no check the judge was asked: ${l}` }))
  const perCheck = input.asked.map((check): JudgeReading => {
    const mine = lines.filter(l => checkOf(l) === check)
    if (mine.length === 0) return { verdicts: [], refused: [{ check, why: 'has no line in the answer' }] }
    const read = mine.map(l => readLine(check, l, input))
    const verdicts = read.flatMap(r => ('verdict' in r ? [r] : []))
    const refused = read.flatMap(r => ('why' in r ? [r] : []))
    const pass = mine.find(l => LINE.exec(l)?.[3]?.toLowerCase() === 'pass')
    if (pass !== undefined && mine.length > 1) {
      const others = mine.filter((_, i) => i !== mine.indexOf(pass)).join(' / ')
      return { verdicts: [], refused: [{ check, why: `passes, and has other lines too: ${others}` }] }
    }
    const isFirst = (v: JudgeVerdict, i: number) =>
      verdicts.findIndex(x => x.place === v.place && x.fact === v.fact) === i

    return { verdicts: verdicts.filter(isFirst), refused }
  })

  return { verdicts: perCheck.flatMap(r => r.verdicts), refused: [...perCheck.flatMap(r => r.refused), ...stray] }
}
