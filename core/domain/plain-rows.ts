// Rows whose texts hold no Markdown: a record call, the inbox model's update and a saved row each pass through here.

import type { Finding, Help, Item } from '../../types'
import { sameText } from './ask-words'
import { RECORD_LIMITS } from './field-limits'
import { plainText, stepText, unescaped } from './plain-text'
import { helpTarget, MAX_HELPS, withHelp } from './reply-parse'
import type { Update } from './reply-parse'

type Fields = Record<string, unknown>

const addressOf = (help: Help) => (help.kind === 'open' ? help.path : help.kind === 'link' ? help.url : null)

/** Cleans texts of one row and collects the steps for their links, as many as fit beside its `own` steps. */
function rowCleaner(own: readonly Help[], room = MAX_HELPS - own.length) {
  const links: Help[] = []
  const takesLink = (step: Help) => {
    const isTaken = [...own, ...links].some(help => helpTarget(help) === helpTarget(step))
    const isTaking = isTaken || links.length < room
    if (isTaking && !isTaken) links.push(step)

    return isTaking
  }

  return { links, clean: (text: string) => plainText(text, takesLink) }
}

function mapped(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map(v => mapped(v, change))
  if (value === null || typeof value !== 'object') return value

  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, mapped(v, change)]))
}

/** The fields of a record whose text an agent may write with characters as Unicode escapes. */
const ESCAPED_FIELDS = ['options', 'option_notes', 'points']
const PLAIN_FIELDS = ['ask', 'context', 'why', 'rec', 'recommended', 'recommendation']

/** `option_notes` given as an object names each option by its key, which is cleaned as the option is. */
function withPlainKeys(notes: unknown, change: (text: string) => string): unknown {
  if (notes === null || typeof notes !== 'object' || Array.isArray(notes)) return notes

  return Object.fromEntries(Object.entries(notes).map(([key, note]) => [change(key), note]))
}

/**
 * A finding's title and detail. A finding has no steps, so a link's address stays in the detail, and one in the title
 * moves there when it fits.
 */
function plainFindingTexts(title: string, detail: string | null): { title: string; detail: string | null } {
  let moved = detail === null ? null : plainText(detail)
  const plainTitle = plainText(title, link => {
    const target = addressOf(link)
    if (moved === null || target === null) return false
    if (moved.includes(target)) return true
    const withTarget = `${moved.trimEnd()} (${target})`
    const isFitting = withTarget.length <= RECORD_LIMITS.detail
    if (isFitting) moved = withTarget

    return isFitting
  })

  return { title: plainTitle, detail: moved }
}

/**
 * A `record` call with its texts as plain words, and the steps that open the links they held. `kept` are the steps the
 * row has, which stay when the call gives none.
 */
export function plainRecord(given: Fields, kept: readonly Help[]): { raw: Fields; links: Help[] } {
  const steps = Array.isArray(given.steps) ? given.steps : []
  const { links, clean } = Array.isArray(given.steps) ? rowCleaner([], MAX_HELPS - steps.length) : rowCleaner(kept)
  const cleanEscaped = (text: string) => clean(unescaped(text))
  const raw: Fields = { ...given }
  for (const field of PLAIN_FIELDS) if (field in raw) raw[field] = mapped(raw[field], clean)
  for (const field of ESCAPED_FIELDS) if (field in raw) raw[field] = mapped(raw[field], cleanEscaped)
  if ('option_notes' in raw) raw.option_notes = withPlainKeys(raw.option_notes, cleanEscaped)
  if (steps.length > 0) raw.steps = steps.map(step => (typeof step === 'string' ? stepText(step) : step))
  const { title, detail } = given
  if (typeof title === 'string') {
    const texts = plainFindingTexts(title, typeof detail === 'string' ? detail : null)
    raw.title = texts.title
    if (texts.detail !== null) raw.detail = texts.detail
  } else if (typeof detail === 'string') raw.detail = plainText(detail)

  return { raw, links }
}

const withLinks = (helps: Help[], links: Help[]) => links.reduce((all, link) => withHelp(all, link), helps)

/**
 * The inbox model's update with the texts of its NEW and UPDATE lines as plain words. `items` are the open ones it
 * changes.
 */
export function plainUpdate(update: Update, items: readonly Item[]): Update {
  const added = update.added.map(item => {
    const { links, clean } = rowCleaner(item.helps)
    const plain = {
      ...item,
      ask: clean(item.ask),
      options: item.options.map(clean),
      rec: item.rec === null ? null : clean(item.rec),
    }

    return { ...plain, helps: withLinks(item.helps, links) }
  })
  const helped = [...update.helped]
  const updated = update.updated.map(change => {
    const added = update.helped.filter(h => h.id === change.id).map(h => h.help)
    const { links, clean } = rowCleaner(withLinks(items.find(i => i.id === change.id)?.helps ?? [], added))
    const plain = {
      ...change,
      ask: change.ask === null ? null : clean(change.ask),
      options: change.options?.map(clean) ?? null,
      rec: change.rec === null ? null : clean(change.rec),
    }
    helped.push(...links.map(help => ({ id: change.id, help })))

    return plain
  })

  return { ...update, added, helped, updated }
}

function isEachOnce(options: readonly string[]): boolean {
  return options.every((option, i) => options.findIndex(other => sameText(other, option)) === i)
}

/** A saved question or task with its texts as plain words. A question's points were never saved with Markdown. */
export function plainItem(item: Item): Item {
  const { links, clean } = rowCleaner(item.helps)
  const texts = {
    ask: clean(item.ask),
    ...(item.context === undefined ? {} : { context: clean(item.context) }),
    ...(item.instructions === undefined ? {} : { instructions: clean(item.instructions) }),
    ...(item.recReason === undefined ? {} : { recReason: clean(item.recReason) }),
  }
  const plainOptions = item.options.map(clean)
  const optionOf = isEachOnce(plainOptions) ? clean : (option: string) => option
  const byOption = (values: Record<string, string>, change: (text: string) => string) =>
    Object.fromEntries(Object.entries(values).map(([option, value]) => [optionOf(option), change(value)]))
  const { optionDescriptions, optionPreviews } = item

  return {
    ...item,
    ...texts,
    options: item.options.map(optionOf),
    rec: item.rec === null ? null : optionOf(item.rec),
    ...(optionDescriptions ? { optionDescriptions: byOption(optionDescriptions, clean) } : {}),
    ...(optionPreviews ? { optionPreviews: byOption(optionPreviews, path => path) } : {}),
    helps: withLinks(item.helps, links),
  }
}

/** A saved finding with its title and detail as plain words. */
export function plainFinding<F extends Finding>(finding: F): F {
  const { title, detail } = plainFindingTexts(finding.title, finding.detail ?? '')

  return { ...finding, title, detail: detail ?? finding.detail }
}
