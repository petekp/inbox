import type { LocalResult } from '../../types'
import type { Feedback } from '../../core/view/feedback'
import { DOT, shortAgo } from '../../core/view/rows'
import type { Tone } from './blocks'

/** A status's words and the time its age counts from. */
export type Aged = { lead: string; at: number }

/**
 * A press's line. `source` is the press result it reads, when it has one. `ran` is how the opens and copies the look ran
 * itself went, while `source` still reads the press as under way. `above` is a message that was not sent, which keeps
 * the title's place while this line, an open's, draws under the buttons.
 */
export type PressLine = {
  text: string
  tone: Tone
  source?: Feedback | null
  ran?: LocalResult
  aged?: Aged
  above?: PressLine
}

/** The press result `f` shows: how the look's own opens went, once they ran, else the one it reads. */
export const shownResultOf = (f: PressLine | null): Feedback | null =>
  f?.ran ? { is: 'local', result: f.ran } : (f?.source ?? null)

/** A status that ends with its age: its words, then how long ago its time was. */
export const agedText = (a: Aged, now: number): string => `${a.lead}${DOT}${shortAgo(now - a.at)}`
