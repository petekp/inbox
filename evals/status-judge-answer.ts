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

/** A check the answer gives no usable verdict for, and why. */
type RefusedVerdict = { check: JudgeCheckId; why: string }

export type JudgeReading = { verdicts: JudgeVerdict[]; refused: RefusedVerdict[] }

const LINE = /^\s*([a-z-]+)\s*\|(.*)\|\s*(pass|fail|n\/a)\s*$/i
const LINE_START = /^\s*([a-z-]+)\s*\|/i
const MARKS = '●◐○◌✓✗◆□'
const TOKEN = new RegExp(`[\\p{L}\\p{N}]+|[${MARKS}]`, 'gu')
const MARKED_ROW = new RegExp(`^[\\s├└]*[${MARKS}?]\\s+(.*)$`, 'u')
const VERDICT_WORDS = new Set(['pass', 'passes', 'fail', 'fails', 'n', 'a', 'na', 'none', 'ok', 'yes', 'no'])

const tokens = (text: string): string[] => text.toLowerCase().match(TOKEN) ?? []
const withoutStall = (line: string) => line.split(STALL_GAP)[0] ?? line
const checkIdOf = (word: string | undefined) => JUDGE_CHECKS.find(c => c.id === word?.toLowerCase())?.id

/**
 * The index of the line of `lines` where `quote`'s words start, or null when they are not there in that order. An
 * ellipsis in the quote stands for words left out.
 */
function lineWith(lines: string[], quote: string): number | null {
  const words = lines.flatMap((line, at) => tokens(line).map(word => ({ word, at })))
  const parts = quote
    .split(/…|\.{3}/)
    .map(tokens)
    .filter(part => part.length > 0)
  let from = 0
  let first: number | null = null
  for (const part of parts) {
    const start = words.findIndex((_, i) => i >= from && part.every((w, k) => words[i + k]?.word === w))
    if (start < 0) return null
    first ??= words[start]?.at ?? null
    from = start + part.length
  }

  return first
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

/** Where on the page a fail's evidence points, or why it points nowhere. */
function placeOf(fact: string, input: Pick<JudgeInput, 'page' | 'facts'>): { place: string } | { why: string } {
  const quote = /["“]([^"”]+)["”]/.exec(fact)?.[1]
  if (quote === undefined) return { why: `fails with no quoted words: ${fact}` }
  if (/^missing\b/i.test(fact))
    return lineWith(input.facts.split('\n'), quote) === null
      ? { why: `says the page misses words the facts do not have: "${quote}"` }
      : { place: `missing: ${quote}` }
  const lines = input.page.split('\n')
  const at = lineWith(lines, quote) ?? lineWith(lines.map(withoutStall), quote)

  return at === null ? { why: `quotes words that are not on the page: "${quote}"` } : { place: placeAt(lines, at) }
}

function readLine(check: JudgeCheckId, line: string, input: JudgeInput): JudgeVerdict | RefusedVerdict {
  const m = LINE.exec(line)
  if (!m) return { check, why: `its line is not "<check id> | <evidence> | pass or fail": ${line.trim()}` }
  const fact = (m[2] ?? '').trim()
  const verdict = (m[3] ?? '').toLowerCase()
  if (tokens(fact).every(word => VERDICT_WORDS.has(word) || MARKS.includes(word)))
    return { check, why: `says ${verdict} with no evidence` }
  if (verdict === 'pass') return { check, verdict, fact }
  if (verdict !== 'fail') return { check, why: `says n/a, but the page has something it judges: ${fact}` }
  const found = placeOf(fact, input)

  return 'why' in found ? { check, why: found.why } : { check, verdict, fact, place: found.place }
}

/**
 * Reads the judge's answer: `<check id> | <evidence> | pass`, or one `fail` line for each place that is wrong. Every check
 * in `input.asked` comes back with a verdict, or refused with the reason. Other lines are ignored.
 */
export function readJudgeAnswer(answer: string, input: JudgeInput): JudgeReading {
  const lines = answer.split('\n')
  const perCheck = input.asked.map((check): JudgeReading => {
    const mine = lines.filter(l => checkIdOf(LINE_START.exec(l)?.[1]) === check)
    if (mine.length === 0) return { verdicts: [], refused: [{ check, why: 'has no line in the answer' }] }
    const read = mine.map(l => readLine(check, l, input))
    const verdicts = read.flatMap(r => ('verdict' in r ? [r] : []))
    const refused = read.flatMap(r => ('why' in r ? [r] : []))
    const hasPass = verdicts.some(v => v.verdict === 'pass')
    if (hasPass && mine.length > 1)
      return { verdicts: [], refused: [{ check, why: 'passes, and has other lines too' }] }
    const isFirstAtPlace = (v: JudgeVerdict, i: number) => verdicts.findIndex(x => x.place === v.place) === i

    return { verdicts: verdicts.filter(isFirstAtPlace), refused }
  })

  return { verdicts: perCheck.flatMap(r => r.verdicts), refused: perCheck.flatMap(r => r.refused) }
}
