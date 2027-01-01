// The previews of a question's options or points, from the record tool's `previews`, and the page that shows them side by side.

import type { Help, Item, Point } from '../../types'
import type { Effect } from '../view/press-reducer'
import { pathCopy } from './other-machine'
import type { OtherMachine } from './other-machine'

export const OPEN_PREVIEWS_LABEL = 'Open previews'

/** Whether the previews button opens the page. A look on another computer copies its path unless it can open remote files. */
export const canOpenPreviews = (there: OtherMachine | null): boolean => there === null || there.canOpenFiles === true

export const previewsLabel = (there: OtherMachine | null) =>
  canOpenPreviews(there) ? OPEN_PREVIEWS_LABEL : 'Copy path to previews'

/** A preview the page can show: an absolute file path or an https link. */
function previewTarget(text: string): string | null {
  return /^\/\S/.test(text) || /^https:\/\/\S+$/i.test(text) ? text : null
}

/**
 * Each option's preview from a record's `previews`, which lists one for each option in the order of `options`. For a
 * question with points, `options` are the points' names. An empty entry gives that option none. `isAnyLeftOut` says an entry was neither an absolute file path nor an https link.
 */
export function previewsOf(
  input: Record<string, unknown>,
  options: string[],
): { previews: Record<string, string>; isAnyLeftOut: boolean } {
  const given = Array.isArray(input.previews) ? input.previews : []
  const entries = options.map((option, i) => {
    const raw = given[i]
    const text = typeof raw === 'string' ? raw.trim() : ''
    return { option, text, target: text === '' ? null : previewTarget(text) }
  })

  return {
    previews: Object.fromEntries(entries.flatMap(e => (e.target ? [[e.option, e.target] as const] : []))),
    isAnyLeftOut: entries.some(e => e.text !== '' && e.target === null),
  }
}

/** What a record's answer says when some of its `previews`, one for each of `choices`, the question's options or
 * points, were left out. */
export function previewsLeftOutText(input: Record<string, unknown>, choices: string[]): string {
  return previewsOf(input, choices).isAnyLeftOut
    ? ' Some previews were not an absolute file path or an https link, so they are left out.'
    : ''
}

/** Whether a step opens one of the item's previews, which the row shows only through Open previews. */
export function isPreviewStep(help: Help, previews: Readonly<Record<string, string>> | undefined): boolean {
  const targets = Object.values(previews ?? {})
  const target = help.kind === 'open' ? help.path : help.kind === 'link' ? help.url : null

  return target !== null && targets.includes(target)
}

type Previewed = Pick<Item, 'options' | 'optionDescriptions' | 'optionPreviews' | 'points'>
type PreviewChoice = { name: string; summary: string; preview: string }

/** Each of a question's points that has a preview, under the number its line on the row has. */
const pointChoices = (points: readonly Point[]): PreviewChoice[] =>
  points.flatMap((p, i) => (p.preview ? [{ name: `${i + 1}. ${p.name}`, summary: p.text, preview: p.preview }] : []))

/** What the previews page shows: the question's points that have a preview, or all its options. */
const previewChoices = (item: Previewed): PreviewChoice[] =>
  item.points
    ? pointChoices(item.points)
    : item.options.map(name => ({
        name,
        summary: item.optionDescriptions?.[name] ?? '',
        preview: item.optionPreviews?.[name] ?? '',
      }))

/** The files and links the item's options or points have as previews. */
export const previewTargets = (item: Previewed): string[] =>
  previewChoices(item).flatMap(c => (c.preview ? [c.preview] : []))

/** Whether any of the item's options or points has a preview. */
export const hasPreviews = (item: Previewed): boolean => previewTargets(item).length > 0

/**
 * What Open previews opens: the item's page, which its host wrote. None when the host wrote no page. A look on another
 * computer, `there`, also hears which files the page shows, or copies the page's path when it can open no file from there.
 */
export function previewEffects(
  item: Previewed & Pick<Item, 'previewPage'>,
  there: OtherMachine | null = null,
): Effect[] {
  if (!item.previewPage) return []

  const open = { kind: 'open' as const, target: item.previewPage, name: 'previews' }
  if (there === null) return [open]

  return there.canOpenFiles
    ? [{ ...open, shows: previewTargets(item) }]
    : [{ kind: 'copy', ...pathCopy(item.previewPage, 'previews', there), isCommand: false }]
}

/**
 * The comparison page's data for a question's previews, as `hooks/compare-page.html` reads it. The choices follow
 * the row's order, with the recommended option first. Each note is its choice's summary.
 */
function previewPageData(item: Item) {
  const isRec = (c: PreviewChoice) => c.name === item.rec
  const choices = previewChoices(item)

  return {
    question: item.ask,
    context: item.context ?? '',
    pick: item.rec ?? '',
    reason: item.recReason ?? '',
    choices: [...choices.filter(isRec), ...choices.filter(c => !isRec(c))],
  }
}

/** The previews page of `item`: the comparison page template, then the question's data as JSON. */
export function previewPageText(template: string, item: Item): string {
  return `${template}${JSON.stringify(previewPageData(item), null, 2)}\n`
}
