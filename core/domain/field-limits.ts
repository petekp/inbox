// The most characters each text field the user reads may have. A call with a longer one is refused rather than cut, so
// a row never shows text cut off mid-thought, and the agent shortens it in its next call.

type Limits = Readonly<Record<string, number>>

/** The fields of a `record` call the user reads. */
export const RECORD_LIMITS = {
  ask: 200,
  context: 200,
  options: 60,
  option_notes: 120,
  why: 120,
  steps: 4000,
  title: 120,
  detail: 240,
  path: 300,
} as const satisfies Limits

/** The fewest and most points a question may have. One thing to decide is a question with options. */
export const MIN_POINTS = 2
export const MAX_POINTS = 12

/** The most characters a point's name and its text may have. */
export const POINT_LIMITS = { name: 60, text: 600 } as const satisfies Limits

/** The most characters a single `previews` entry may have at runtime (kept out of `RECORD_LIMITS` so schema text stays fixed). */
export const PREVIEW_MAX_CHARS = 4000

/** The fields of a `close` call the user reads as the row's outcome. */
export const CLOSE_LIMITS = { answer: 80, reason: 80 } as const satisfies Limits

/** The most options a question or task may have: as many as a row shows. */
export const MAX_OPTIONS = 8

/** The fields of an `order_prs` call the user reads on the PRs tab. */
export const ORDER_LIMITS = { label: 40, why: 300 } as const satisfies Limits

/** The fields of a `set_milestones` call the user reads on the Status tab. */
export const MILESTONES_LIMITS = { goal: 120, name: 60 } as const satisfies Limits

type RecordField = keyof typeof RECORD_LIMITS

/** The fields a `record` call of its kind keeps. `why` is kept only with a `rec`. */
export function recordFields(input: Record<string, unknown>): RecordField[] {
  if (input.kind === 'finding') return ['title', 'detail', 'path']
  if (input.kind === 'task') return ['ask', 'options', 'steps']
  const hasRec = typeof input.rec === 'string' && input.rec.trim() !== ''

  return ['ask', 'context', 'options', 'option_notes', ...(hasRec ? (['why'] as const) : []), 'steps']
}

/**
 * Each of `fields` in `input` that has more characters than `limits` allows, said as a sentence. A list field is
 * measured item by item, and each item over its limit gets its own sentence.
 */
export function tooLongTexts<L extends Limits>(
  input: Record<string, unknown>,
  limits: L,
  fields: readonly (keyof L & string)[] = Object.keys(limits),
): string[] {
  return fields.flatMap(field => {
    const max = limits[field] ?? Infinity
    const value = input[field]
    const values = Array.isArray(value) ? value : [value]

    return values.flatMap((v, at) => {
      const length = typeof v === 'string' ? v.trim().length : 0
      const name = Array.isArray(value) ? `item ${at + 1} of ${field}` : field
      return length > max ? [`${name} has ${length} characters, more than the ${max} the user's row shows.`] : []
    })
  })
}

/** Why a call is refused when one of `fields` in `input` is too long, as `tooLongTexts` says, or '' when each fits. */
export function tooLongText<L extends Limits>(
  input: Record<string, unknown>,
  limits: L,
  fields: readonly (keyof L & string)[] = Object.keys(limits),
): string {
  const [first] = tooLongTexts(input, limits, fields)

  return first ? `${first} Shorten it and try again.` : ''
}
