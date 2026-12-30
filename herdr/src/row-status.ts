import { besideNotSent, feedbackTone, statusPlaces, type Feedback } from '../../core/view/feedback'
import { DOT } from '../../core/view/rows'
import type { RowBlock } from './blocks'
import type { RowLine } from './out'
import { shownResultOf, type PressLine } from './press-line'

type Status = NonNullable<RowBlock['feedback']>

/**
 * What a row says of its presses, split as `statusPlaces` splits it: the status, with a message that failed before an
 * open in its `above`. `words` writes each part.
 */
export function rowStatus(f: Feedback, words: (part: Feedback) => string | null): Status | null {
  const lineOf = (part: Feedback): Status | null => {
    const text = words(part)
    return text ? { text, tone: feedbackTone(part), source: part } : null
  }
  const { atTitle, underActions } = statusPlaces(f, true)
  if (!atTitle || !underActions) return lineOf(f)
  const [above, open] = [lineOf(atTitle), lineOf(underActions)]

  return open && above ? { ...open, above } : (open ?? above)
}

const isOpenResult = (l: PressLine | null): l is PressLine => l?.source?.is === 'local'

/**
 * A row's status: `line`, from the look's own presses, in place of `published`, from its session. An open, from
 * either, takes only the place under the buttons, so a message that was not sent stays above them.
 */
export function overPublished(line: RowLine | null, published: Status | null): Status | null {
  if (line === null) return published
  if (line.isKept && isOpenResult(published)) return { ...published, above: line }
  const notSent = published?.above ?? (published?.source?.is === 'notSent' ? published : undefined)
  const isOpenAlone = (line.isOpen === true || isOpenResult(line)) && line.above === undefined

  return isOpenAlone && notSent ? { ...line, above: notSent } : line
}

/** `line` for a place with one line for it all: a message that was not sent, then the open's result. */
export function joinedLine(line: Status | null): Status | null {
  if (!line?.above) return line
  const { above, ran: _ran, ...open } = line
  const result = shownResultOf(line)

  return {
    ...open,
    text: `${above.text}${DOT}${line.text}`,
    tone: 'error',
    source: result && besideNotSent(result, above.source ?? null),
  }
}
