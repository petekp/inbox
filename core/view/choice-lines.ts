import type { UiState } from '../../types'
import { LOOK_MIN_MS } from '../domain/status-children'
import { DECIDED_ID, isDecidedOpen, withDecidedReset } from './decided-line'
import type { SessionView } from './session-view'
import { earliestOf } from './timing'
import { withCommands } from './ui-controller-types'
import type { UiEvent, UiStep } from './ui-controller-types'

const linesOf = (ui: Pick<UiState, 'choiceLines'>) => Object.entries(ui.choiceLines ?? {})

const withLines = (ui: UiState, lines: ReturnType<typeof linesOf>): UiState => {
  const { choiceLines: _, ...rest } = ui

  return lines.length === 0 ? rest : { ...rest, choiceLines: Object.fromEntries(lines) }
}

/** `ui` with no choice on screen, as when the look starts over after a time it did not draw. */
export const withNoChoiceShown = (ui: UiState): UiState =>
  withLines(
    ui,
    linesOf(ui).map(([id, line]) => [id, { ...line, since: null }]),
  )

/**
 * `ui` with the line that counts the choices shut once every choice it was opened to has left the page, so those that
 * come later wait behind it.
 */
export function withEmptiedLineShut(ui: UiState, view: SessionView): UiState {
  const choices = view.steps?.decided?.choices ?? []
  const isOpen = ui.statusUnfolded.includes(DECIDED_ID)
  const isOpenedTo = (id: string) => ui.choiceLines?.[id] !== undefined
  const hasNoneLeft = choices.length === 0 || (linesOf(ui).length > 0 && !choices.some(c => isOpenedTo(c.id)))

  return isOpen && hasNoneLeft ? withLines({ ...ui, statusUnfolded: withDecidedReset(ui.statusUnfolded) }, []) : ui
}

/** Tells the host of each choice whose own line has been in view for `LOOK_MIN_MS` by `now`, once. */
export function listedChoicesTold(ui: UiState, now: number): UiStep {
  const isDue = ([, { since, isTold }]: ReturnType<typeof linesOf>[number]) =>
    !isTold && since !== null && now - since >= LOOK_MIN_MS
  const ids = linesOf(ui).flatMap(line => (isDue(line) ? [line[0]] : []))
  if (ids.length === 0) return withCommands(ui)
  const told = withLines(
    ui,
    linesOf(ui).map(([id, line]) => [id, ids.includes(id) ? { ...line, isTold: true } : line]),
  )

  return withCommands(told, { kind: 'choices-listed', ids })
}

type Look = Pick<UiState, 'choiceLines' | 'tab' | 'isHelpShown' | 'shownSince' | 'isVisible'>

const isStatusShown = (ui: Look): boolean =>
  ui.tab === 'overview' && !ui.isHelpShown && ui.shownSince !== null && ui.isVisible

/** `ui` with the choices the open list holds. Each counts as out of view until the look says otherwise. */
export function withChoicesListed(ui: UiState, view: SessionView): UiState {
  const line = view.steps?.decided ?? null
  const isOpen = line !== null && isDecidedOpen(line, id => ui.statusUnfolded.includes(id))
  if (!isOpen || !isStatusShown(ui)) return ui.choiceLines === undefined ? ui : withNoChoiceShown(ui)

  return withLines(
    ui,
    line.choices.map(({ id }) => [id, ui.choiceLines?.[id] ?? { since: null, isTold: false }]),
  )
}

/** `ui` with the listed choices `ids` in view, each since `now` or since it came into view before, and the others out of it. */
export const withChoicesInView = (ui: UiState, ids: readonly string[], now: number): UiState =>
  withLines(
    ui,
    linesOf(ui).map(([id, line]) => [id, { ...line, since: ids.includes(id) ? (line.since ?? now) : null }]),
  )

/**
 * What a look tells the controller once it knows that the rows `ids` are in view, or nothing when the listed choices
 * among them are those it last told of.
 */
export function choicesInView(ui: Look, ids: readonly string[]): UiEvent[] {
  const isChanged = linesOf(ui).some(([id, { since }]) => ids.includes(id) !== (since !== null))
  if (!isChanged || !isStatusShown(ui)) return []

  return [{ type: 'choices-in-view', ids: linesOf(ui).flatMap(([id]) => (ids.includes(id) ? [id] : [])) }]
}

/** When the next choice's line will have been in view for `LOOK_MIN_MS`, or null. */
export const choiceListedAt = (ui: UiState): number | null =>
  earliestOf(linesOf(ui).map(([, { since, isTold }]) => (isTold || since === null ? null : since + LOOK_MIN_MS)))
