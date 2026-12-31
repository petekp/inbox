// An open question, task or finding changed by a `record` call that names its id.

import type { Finding, Help, Item } from '../../types'
import { withStopsWork } from './ask-order'
import { isPreviewStep, previewsOf } from './option-previews'
import type { PointPictures } from './point-pictures'
import { questionBody, withBody } from './question-checks'
import { choicesOf, recordedPoints } from './question-points'
import { instructionsText, isQuestionHelp } from './record-input'
import type { Steps } from './record-input'
import { withRecordedHelps } from './reply-parse'

type Updated<T> = { value: T; changed: string[] }

/**
 * `item` as the `kind` a record by its id gives. A task keeps no recommendation, context, option notes, previews, points or word on whether it stops the agent, and a
 * question keeps no plain steps and no commands.
 */
function withKind(item: Item, kind: Item['kind']): Item {
  if (kind === item.kind) return item
  if (kind === 'task') {
    const {
      recReason,
      context,
      optionDescriptions,
      optionPreviews,
      previewPage,
      isDesignChoice,
      stopsWork,
      stopsWorkChangedAt,
      points,
      ...rest
    } = item
    return { ...rest, kind, rec: null }
  }
  const { instructions, ...rest } = item

  return { ...rest, kind, helps: item.helps.filter(isQuestionHelp) }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isSameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

/** `byOption` without the options `options` no longer has. */
function keptFor(options: readonly string[], byOption: Record<string, string> | undefined) {
  const kept = Object.entries(byOption ?? {}).filter(([option]) => options.includes(option))

  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}

/**
 * `item` with `options`. Notes and previews of options it no longer has go, and so does a rec it no longer has. New
 * options also drop the previews page, which shows the old ones until the host writes the page again. A question has
 * options or points, so any option drops its points.
 */
export function withOptions(item: Item, options: string[]): Item {
  const { optionDescriptions, optionPreviews, recReason, previewPage, points, ...rest } = item
  const notes = keptFor(options, optionDescriptions)
  const previews = keptFor(options, optionPreviews)
  const rec = item.rec !== null && options.includes(item.rec) ? item.rec : null
  const page = isSameList(options, item.options) ? previewPage : undefined

  return {
    ...rest,
    options,
    rec,
    ...(notes ? { optionDescriptions: notes } : {}),
    ...(previews ? { optionPreviews: previews } : {}),
    ...(rec && recReason ? { recReason } : {}),
    ...(page ? { previewPage: page } : {}),
    ...(points && options.length === 0 ? { points } : {}),
  }
}

/**
 * `item` with the points a record gives it, which take the place of its options, recommendation and design-choice mark.
 * A step that opens a point's preview leaves the steps, since the point shows it.
 */
export function withPoints(item: Item, input: Record<string, unknown>, pictures: PointPictures): Item {
  const points = item.kind === 'question' ? recordedPoints(input, item.points, pictures) : undefined
  if (!points) return item
  const { isDesignChoice, ...asked } = withOptions(item, [])
  const shown = Object.fromEntries(points.flatMap(p => (p.preview ? [[p.name, p.preview] as const] : [])))
  const { previews: given } = previewsOf(input, choicesOf({ options: [], points }))
  const isShown = (h: Help) => isPreviewStep(h, shown) || isPreviewStep(h, given)

  return { ...asked, points, helps: item.helps.filter(h => !isShown(h)) }
}

/**
 * Whether `after` would change the question of `before`, an item that copies one of the agent's open dialog questions:
 * its ask or its set of options. The dialog gets the answer to its own question, so that item keeps both.
 */
export function changesDialogQuestion(before: Item, after: Pick<Item, 'ask' | 'options'>): boolean {
  const key = (options: readonly string[]) => options.toSorted().join('\n')

  return before.dialog !== undefined && (after.ask !== before.ask || key(after.options) !== key(before.options))
}

/** `item` with the recommendation and reason a record gives, when it gives them. */
function withRecord(item: Item, input: Record<string, unknown>, now: number): Item {
  const rec = typeof input.rec === 'string' ? input.rec : item.rec
  const why = text(input.why).replace(/^because\s+/i, '')
  const { recReason, ...rest } = item
  const reason = why || (rec === item.rec ? recReason : undefined)
  const isDesignChoice = typeof input.design_choice === 'boolean' ? input.design_choice : item.isDesignChoice
  const stopsWork = typeof input.stops_work === 'boolean' ? input.stops_work : undefined
  const recorded = {
    ...rest,
    rec,
    ...(rec && reason ? { recReason: reason } : {}),
    ...(isDesignChoice !== undefined ? { isDesignChoice } : {}),
  }

  return withStopsWork(recorded, stopsWork, now)
}

/** `item` with a task's plain steps, when a record gives any. They replace its old ones. */
export function withInstructions(item: Item, instructions: string): Item {
  return instructions ? { ...item, instructions } : item
}

/** `item` with the steps a record gives. A task's plain steps replace its old ones, and none removes them. */
function withSteps(item: Item, steps: Steps): Item {
  if (item.kind === 'question') return { ...item, helps: steps.helps }
  const { instructions: _, ...rest } = item

  return withInstructions({ ...rest, helps: steps.helps }, instructionsText(steps))
}

/**
 * `item` without the notes or previews a record by its id gives, since a field it gives replaces the item's own: an
 * option it gives no note or preview for then has none.
 */
function withoutGivenBody(item: Item, input: Record<string, unknown>): Item {
  const { optionDescriptions, optionPreviews, ...rest } = item
  const notes = Array.isArray(input.option_notes) ? undefined : optionDescriptions
  const previews = Array.isArray(input.previews) ? undefined : optionPreviews

  return { ...rest, ...(notes ? { optionDescriptions: notes } : {}), ...(previews ? { optionPreviews: previews } : {}) }
}

/** The fields of a question or task besides its kind, ask and options, each with the name a record answer gives it. */
const BODY_FIELDS: [keyof Item, string][] = [
  ['context', 'context'],
  ['instructions', 'plain steps'],
  ['optionDescriptions', 'option_notes'],
  ['optionPreviews', 'previews'],
  ['points', 'points'],
  ['rec', 'rec'],
  ['recReason', 'why'],
  ['helps', 'steps'],
  ['isDesignChoice', 'design_choice'],
  ['stopsWork', 'stops_work'],
]

/**
 * An open question or task with the fields a record by its id gives, and the names of the fields that changed. Any
 * field the record leaves out stays as it was, except a why for a rec the record replaced. `steps` is null when the
 * record gives none. `isWhyDropped` says the record gave a new rec without a why, so the old why went. `kindDropped`
 * names the fields a change of kind removed, since the new kind cannot hold them. `pictures` are the copies its host
 * made of the points' pictures, and `links` the steps that open the links its texts held.
 */
export function updatedItem(
  item: Item,
  input: Record<string, unknown>,
  steps: Steps | null,
  now: number,
  pictures: PointPictures,
  links: Help[],
): Updated<Item> & { isWhyDropped: boolean; kindDropped: string[] } {
  const kind = input.kind === 'question' || input.kind === 'task' ? input.kind : item.kind
  const ask = text(input.ask) || item.ask
  const options = Array.isArray(input.options) ? (input.options as string[]) : item.options
  const reworded = withOptions({ ...withKind(item, kind), ask }, options)
  const recorded = kind === 'question' ? withRecord(reworded, input, now) : reworded
  const withOwnSteps = steps ? withSteps(recorded, steps) : recorded
  const stepped = { ...withOwnSteps, helps: withRecordedHelps(withOwnSteps.helps, links) }
  const value =
    kind === 'question'
      ? withPoints(withBody(withoutGivenBody(stepped, input), questionBody(input, stepped.options)), input, pictures)
      : stepped
  const read = (i: Item, field: keyof Item) => (field === 'isDesignChoice' ? Boolean(i[field]) : (i[field] ?? null))
  const same = (a: Item, b: Item, field: keyof Item) =>
    JSON.stringify(read(a, field)) === JSON.stringify(read(b, field))
  const asKind = withKind(item, kind)
  const kindDropped = BODY_FIELDS.filter(([field]) => !same(asKind, item, field) && same(value, asKind, field))
  const isWhyDropped =
    kind === 'question' && item.recReason !== undefined && value.recReason === undefined && value.rec !== null
  const changed = [
    ...(value.kind !== item.kind ? ['kind'] : []),
    ...(value.ask !== item.ask ? ['ask'] : []),
    ...(isSameList(value.options, item.options) ? [] : ['options']),
    ...BODY_FIELDS.filter(
      ([field, name]) =>
        !same(value, item, field) && !kindDropped.some(([f]) => f === field) && !(name === 'why' && isWhyDropped),
    ).map(([, name]) => name),
  ]

  return {
    value: { ...value, reportedAt: now },
    changed,
    isWhyDropped,
    kindDropped: kindDropped.map(([, name]) => name),
  }
}

/** An open finding with the fields a record gives, and the names of the fields that changed. */
export function updatedFinding(finding: Finding, input: Record<string, unknown>): Updated<Finding> {
  const kind =
    input.finding_kind === 'issue' || input.finding_kind === 'opportunity' ? input.finding_kind : finding.kind
  const value: Finding = {
    ...finding,
    kind,
    title: text(input.title) || finding.title,
    detail: text(input.detail) || finding.detail,
    path: text(input.path) || finding.path,
  }
  const changed = [
    ...(value.title !== finding.title ? ['title'] : []),
    ...(value.detail !== finding.detail ? ['detail'] : []),
    ...(value.path !== finding.path ? ['path'] : []),
    ...(value.kind !== finding.kind ? ['finding_kind'] : []),
  ]

  return { value, changed }
}
