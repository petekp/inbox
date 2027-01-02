/** An answer that starts with a number, as "2 Both decks", "2. Both decks" or "2) Both decks". */
const NUMBERED = /^(\d+)([.):]?)\s+(\S.*)$/su

/** Whether `name` reads as a name of its own after a bare number, which "weeks" in "2 weeks" does not. */
const startsAName = (name: string): boolean => {
  const [first = ''] = name

  return /\p{L}/u.test(first) && first === first.toLocaleUpperCase()
}

/**
 * The names a row draws for its answers `options`, in their order. Answers numbered 1, 2, 3 draw without the numbers.
 * Every answer keeps its whole text when one has no number or no name after it, or when two names would read the same.
 * A press still carries the whole text.
 */
function answerNames(options: readonly string[]): string[] {
  const parts = options.map(o => NUMBERED.exec(o))
  const names = parts.flatMap(p => (p && (p[2] !== '' || startsAName(p[3] ?? '')) ? [p[3] ?? ''] : []))
  const numbers = new Set(parts.map(p => Number(p?.[1])))
  const areCounted = options.length > 1 && options.every((_, n) => numbers.has(n + 1))
  const areDistinct = new Set(names.map(n => n.toLocaleLowerCase())).size === options.length

  return areCounted && areDistinct ? names : [...options]
}

/** A word of a question that an answer to it need not say again. */
const ASKING = /^(?:which|what|when|where|should|would|could|shall|want|this|that|with)$/u

const wordsOf = (text: string): string[] =>
  text
    .toLocaleLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/** Whether `answer` already says what `question` asks about, as "Order 500 guides" does of "Order 500 guides?". */
export function saysQuestion(answer: string, question: string): boolean {
  const said = new Set(wordsOf(answer))
  const asked = wordsOf(question).filter(w => (w.length > 3 || /\p{N}/u.test(w)) && !ASKING.test(w))

  return asked.length > 0 && asked.every(w => said.has(w))
}

/** The name a row draws for answer `option` of `options`. */
export function answerName(options: readonly string[], option: string): string {
  const at = options.indexOf(option)

  return at < 0 ? option : (answerNames(options)[at] ?? option)
}
