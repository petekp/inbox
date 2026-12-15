// An open question, task or finding changed by a `record` call that names its id.

import type { Finding, Item } from '../../types'
import { questionBody, withBody } from './question-checks'
import { instructionsText } from './record-input'
import type { Steps } from './record-input'

type Updated<T> = { value: T; changed: string[] }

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
 * options also drop the previews page, which shows the old ones until the host writes the page again.
 */
export function withOptions(item: Item, options: string[]): Item {
  const { optionDescriptions, optionPreviews, recReason, previewPage, ...rest } = item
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
  }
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
function withRecord(item: Item, input: Record<string, unknown>): Item {
  const rec = typeof input.rec === 'string' ? input.rec : item.rec
  const why = text(input.why).replace(/^because\s+/i, '')
  const { recReason, ...rest } = item
  const reason = why || (rec === item.rec ? recReason : undefined)
  const isDesignChoice = typeof input.design_choice === 'boolean' ? input.design_choice : item.isDesignChoice

  return {
    ...rest,
    rec,
    ...(rec && reason ? { recReason: reason } : {}),
    ...(isDesignChoice !== undefined ? { isDesignChoice } : {}),
  }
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

/**
 * An open question or task with the fields a record by its id gives, and the names of the fields that changed. Any
 * field the record leaves out stays as it was. `steps` is null when the record gives none.
 */
export function updatedItem(
  item: Item,
  input: Record<string, unknown>,
  steps: Steps | null,
  now: number,
): Updated<Item> {
  const ask = text(input.ask) || item.ask
  const options = Array.isArray(input.options) ? (input.options as string[]) : item.options
  const reworded = withOptions({ ...item, ask }, options)
  const recorded = item.kind === 'question' ? withRecord(reworded, input) : reworded
  const stepped = steps ? withSteps(recorded, steps) : recorded
  const value =
    item.kind === 'question'
      ? withBody(withoutGivenBody(stepped, input), questionBody(input, stepped.options))
      : stepped
  const isChanged = (field: keyof Item) => JSON.stringify(value[field]) !== JSON.stringify(item[field])
  const changed = [
    ...(value.ask !== item.ask ? ['ask'] : []),
    ...(isSameList(value.options, item.options) ? [] : ['options']),
    ...(isChanged('context') ? ['context'] : []),
    ...(isChanged('instructions') ? ['plain steps'] : []),
    ...(isChanged('optionDescriptions') ? ['option_notes'] : []),
    ...(isChanged('optionPreviews') ? ['previews'] : []),
    ...(isChanged('rec') ? ['rec'] : []),
    ...(isChanged('recReason') ? ['why'] : []),
    ...(isChanged('helps') ? ['steps'] : []),
    ...(Boolean(value.isDesignChoice) !== Boolean(item.isDesignChoice) ? ['design_choice'] : []),
  ]

  return { value: { ...value, reportedAt: now }, changed }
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
