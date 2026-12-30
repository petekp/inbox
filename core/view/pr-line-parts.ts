import type { PrLine } from './pr-line'
import { DOT } from './rows'
import type { StatusKey } from './status-keys'

/** A gray line under a name on the Status page. `number` is the PR whose number ends this line, and `button` the one under it. */
export type PrPart = {
  id: string
  text: string | null
  tone: 'muted' | 'error'
  number: PrLine | null
  /** `prId` is the `id` of the PR line whose key this is. */
  button: { prId: string; key: StatusKey } | null
}

/** Whether `text` can follow where the PR stands on one line. A failure keeps its own line, since it draws in the error color. */
const joins = (pr: PrLine): boolean => pr.state !== null && pr.state.tone !== 'error'

/**
 * What a step or other work draws for its own `text` and its PRs. One PR's number ends the name's line, and where it
 * stands leads the text. Each of several has its own line, which its number ends, under the text.
 */
export function prParts(text: string | null, prs: readonly PrLine[]): { number: PrLine | null; lines: PrPart[] } {
  const own: PrPart[] = text === null ? [] : [{ id: 'text', text, tone: 'muted', number: null, button: null }]
  const [only] = prs
  if (only === undefined) return { number: null, lines: own }
  const lineOf = (pr: PrLine, number: PrLine | null): PrPart => ({
    id: pr.id,
    text: pr.state?.text ?? null,
    tone: pr.state?.tone ?? 'muted',
    number,
    button: pr.key && { prId: pr.id, key: pr.key },
  })
  if (prs.length > 1) return { number: null, lines: [...own, ...prs.map(pr => lineOf(pr, pr))] }

  const stands = lineOf(only, null)
  if (text === null) return { number: only, lines: stands.text === null && stands.button === null ? [] : [stands] }
  const joined = joins(only) ? `${stands.text}${DOT}${text}` : text

  return joins(only) || stands.text === null
    ? { number: only, lines: [{ ...stands, text: joined }] }
    : {
        number: only,
        lines: [
          { ...stands, button: null },
          { ...stands, id: 'text', text, tone: 'muted' },
        ],
      }
}

/** The presses of one PR in the order a look draws them: its number, then its button. */
export const prLineKeys = ({ open, key }: PrLine): StatusKey[] => [
  ...(open === null ? [] : [open]),
  ...(key === null ? [] : [key]),
]
