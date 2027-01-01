import type { RenderSurface, UiCopyResult, UiPressArgument } from 'claude-code'
import type { Draft, InputKind, PressKind } from '../../types'
import type { PrPress } from '../../core/view/pr-press'
import { ROW_COPY } from '../../core/view/rows'
import type { ActionEmphasis, ActionIcon } from '../../core/view/rows'
import type { AnswerRow } from '../../core/view/action-plan'
import type { ShownUndo } from '../../core/view/shown-undos'
import type { Connector } from '../../core/view/row-parts'
import { UNDO_KEY } from '../../core/view/help'
import { OPENS_MARK } from '../../core/view/marks'

export function focusHintFor(element: string): string | null {
  return element.startsWith('typekey-') ? `type-${element.slice('typekey-'.length)}` : null
}
/** A hidden Button that does nothing, where the terminal pane's focus ring goes when a reply field closes. */
export const FOCUS_REST_KEY = 'focus-rest'
export const followUpPresses = new Map<string, (press: UiPressArgument) => void>()

/** The ending of a hidden Button's key that only its hotkey presses. The terminal draws its visible Buttons with no hotkey. */
export const KEY_BINDING_SUFFIX = '-key'

/** Which press reached an action's Button: the element and surface the engine's press argument names. */
export type PressVia = Pick<UiPressArgument, 'element' | 'surface'>

/** Whether a press came from a key, through a hidden key binding, or from a click on a drawn Button. */
export const pressedBy = (via: PressVia): InputKind => (via.element.endsWith(KEY_BINDING_SUFFIX) ? 'key' : 'click')

export function focusKeys(node: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(node)) for (const child of node) focusKeys(child, keys)
  else if (node && typeof node === 'object') {
    const el = node as { type?: unknown; props?: { key?: unknown }; children?: unknown }
    if ((el.type === 'Button' || el.type === 'Input') && typeof el.props?.key === 'string') keys.add(el.props.key)
    focusKeys(el.children, keys)
  }

  return keys
}
/** Each row's latest reply field: its key, and the draft text it opened with. */
export const openFields = new Map<string, { key: string; seed: string }>()
export const paneHasKeys = new Map<RenderSurface, boolean>()

/** `unanswered` is named here because engine types before Claude Code 2.1.330 leave it out of the reasons. */
type CopyFailureReason = Extract<UiCopyResult, { isCopied: false }>['reason'] | 'unanswered'

export const COPY_FAILURES: Record<CopyFailureReason, string> = {
  'no-surface': 'no app is attached',
  'no-clipboard': 'the clipboard did not take it',
  unanswered: 'no app confirmed it',
  refused: 'another plugin refused it',
}

/**
 * The engine keeps a field's typed text under its key after the field leaves the drawing. Enter
 * empties it and a Button press does not. So each draft gets its own key, and the field a new draft
 * opens starts empty.
 */
export function openedField(id: string, draft: Draft | undefined) {
  return { key: `type-${id}-${draft?.since ?? 0}`, seed: draft?.text ?? '' }
}

export function fieldKey(id: string) {
  return openFields.get(id)?.key ?? `type-${id}`
}

export type Action = {
  key: string
  label: string
  variant?: 'primary'
  emphasis?: ActionEmphasis
  icon?: string
  kind: PressKind
  /**
   * A hot reload keeps work an `onPress`
   * returns and drops work it leaves running, so a returned press's result still lands.
   */
  onPress: (press: UiPressArgument) => void | Promise<void>
}

/**
 * `note` is an answer's note, which the question's tree draws under its button. `opens` marks a step that opens something,
 * which the terminal draws after its label and desktop as its `icon`.
 */
export type KeyAction = Action & { hotkey?: string; isOut?: boolean; note?: string; opens?: boolean }

/** An open row's buttons as `rowKeyPlan` groups them. */
export type RowKeyActions = {
  options: KeyAction[]
  results: KeyAction[]
  keys: KeyAction[]
  more: KeyAction[]
  answerRow: AnswerRow | null
  connector: Connector
}

/** d and x with no row selected, so the keys stay bound when there is nothing to close. */
export function closeKeysWithoutRow(statusRowKeys: KeyAction[]): KeyAction[] {
  return ['d', 'x'].flatMap(hotkey =>
    statusRowKeys.some(k => k.hotkey === hotkey)
      ? []
      : [
          {
            key: `no-row-${hotkey}`,
            label: 'Close',
            hotkey,
            kind: 'view',
            onPress: () => undefined,
          },
        ],
  )
}

/** The undo key, bound apart from the selection, which leaves a row as it closes. It stays bound with no Undo shown. */
function undoKey(
  undo: ShownUndo | null,
  run: (press: ShownUndo['press'], surface: UiPressArgument['surface']) => Promise<void>,
): KeyAction {
  return {
    key: 'last-undo',
    label: ROW_COPY.undo,
    hotkey: UNDO_KEY,
    kind: 'view',
    onPress: p => (undo ? run(undo.press, p.surface) : undefined),
  }
}

/** `keys` with the undo key bound once: to `last`, or to the one `keys` has, such as the goal's, while `last` is null. */
export function withUndoKey(
  keys: KeyAction[],
  last: ShownUndo | null,
  run: Parameters<typeof undoKey>[1],
): KeyAction[] {
  const isUndo = (k: KeyAction) => k.hotkey === UNDO_KEY
  if (last === null && keys.some(isUndo)) return keys

  return [...keys.filter(k => !isUndo(k)), undoKey(last, run)]
}

export const ACTION_GLYPHS: Partial<Record<ActionIcon, string>> = { run: '▶', copy: '⧉', open: OPENS_MARK, retry: '↻' }

export const PR_KEYS: Record<PrPress['action'], string> = {
  'thread-address': 'address',
  'thread-draft': 'draft',
  'thread-open': 'open',
  'thread-discuss': 'discuss',
  'pr-conflicts': 'resolve',
  'pr-ask-review': 'ask-review',
  'pr-address-all': 'address-all',
  'pr-merge': 'merge',
  'pr-fix-all': 'fix-all',
  'pr-merge-order': 'merge-order',
  'pr-merge-first': 'merge-first',
  'pr-open': 'open',
  'pr-refresh': 'refresh',
  'pr-dismiss': 'dismiss-pr',
  'pr-undo': 'undo-pr',
  'pr-rank-again': 'rank-again',
  'pr-clear-finished': 'clear-finished',
  'check-fix': 'fix',
  'check-rerun': 'rerun',
  log: 'log',
}
