import { prName } from '../../core/domain/forge'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import type { PrPress } from '../../core/view/pr-press'
import { rowFromText, type RowFrom } from '../../core/view/scoped-from'
import type { ScopedPlanButton } from '../../core/view/scoped-plan'
import type { BodyLine, Button } from './blocks'
import { button, GO_THERE } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import { outAction } from './out'
import type { RowSession } from './row-inputs'
import type { HereEffect } from './run-here'

/** Whether this button's own press is out, as the shared plans' `isOut` says, so a row's other buttons stay pressable. */
function isPressOut(rowId: string, press: RowPress | PrPress, entry: RowSession | undefined): boolean {
  return entry?.queue.outs.some(o => o.rowId === rowId && !o.shown && o.action === outAction(press)) ?? false
}

const HANDOFF_PRESSES: ReadonlySet<string> = new Set(['resume', 'address'])

function pressKindOf(press: RowPress | PrPress): 'handoff' | 'local' | 'mark' | 'talk' {
  if (press.action === 'explain') return 'talk'
  if (press.action === 'pr-open') return 'local'
  return HANDOFF_PRESSES.has(press.action) ? 'handoff' : 'mark'
}

/** What an empty reply field on a row of session `name` reads. */
export const replyHintTo = (name: string): string => `Reply to ${sessionDisplayName(name)}…`

/** The id of the button of a scoped row's answer `n`, in the plan's order. */
export const answerButtonId = (rowKey: string, n: number): string => `${rowKey} opt-${n}`

/**
 * Draws a scoped row's planned buttons, in the plan's order with the plan's keys, and registers what each one does.
 * `rowId` is the row's id in its own session, which a press's feedback is read by.
 */
export function plannedButtons(
  planned: readonly ScopedPlanButton<RowPress | PrPress>[],
  o: {
    rowKey: string
    blockId: string
    rowId: string
    sessionKey: SessionKey
    sessionName: string
    entry: RowSession | undefined
    preconditions: Precondition[]
    actions: Map<string, ScopedActionTarget>
    openUrl?: string
    prNumber?: number
    /** Whether the row draws its answers on a tree, in place of its line of buttons. */
    isTreeDrawn?: boolean
  },
): Button[] {
  const { rowKey, entry, actions } = o
  let answers = 0
  const idOf = (press: RowPress | PrPress): string =>
    press.action === 'answer' ? answerButtonId(rowKey, answers++) : `${rowKey} ${press.action}`

  return planned.map((step): Button => {
    const hotkey = step.hotkey ?? undefined
    if (step.is === 'reply')
      return {
        ...button(
          `${rowKey} reply`,
          step.label,
          step.emphasis,
          { is: 'type', rowId: o.blockId, text: '', hint: replyHintTo(o.sessionName) },
          hotkey,
        ),
      }
    if (step.is === 'all-options')
      return button(`${rowKey} all-options`, step.label, step.emphasis, {
        is: 'view',
        change: { showOptions: o.blockId },
      })
    if (step.is === 'go-to-session') {
      const id = `${rowKey} session`
      actions.set(id, {
        id,
        sessionKey: o.sessionKey,
        label: GO_THERE,
        preconditions: [],
        focusTerminal: entry?.terminal,
      })
      return button(id, GO_THERE, step.emphasis, { is: 'focusTerminal' }, hotkey)
    }
    const { press, label, emphasis } = step
    const id = idOf(press)
    const opens: HereEffect[] =
      press.action === 'pr-open' && o.openUrl
        ? [{ kind: 'open', name: prName(press.ref, o.prNumber), target: o.openUrl }]
        : []
    actions.set(id, {
      id,
      sessionKey: o.sessionKey,
      press,
      label,
      preconditions: o.preconditions,
      ...(opens.length > 0 ? { opens } : {}),
    })
    return {
      ...button(id, label, emphasis, { is: 'press', press, effects: opens, kind: pressKindOf(press) }, hotkey),
      isOut: step.pending || isPressOut(press.action === 'resume' ? 'session' : o.rowId, press, entry),
      ...(press.action === 'answer' && o.isTreeDrawn ? { isOption: true as const } : {}),
      ...(step.unmarkedLabel !== undefined ? { unmarkedLabel: step.unmarkedLabel } : {}),
    }
  })
}

/**
 * The "From" line an open row draws above its buttons. Its name goes to `terminal`, the terminal of session
 * `sessionKey`, and takes no press without one.
 */
export function fromLines(
  from: RowFrom,
  o: {
    id: string
    sessionKey: SessionKey
    terminal: string | null
    actions: Map<string, ScopedActionTarget>
  },
): BodyLine[] {
  const text = rowFromText(from)
  if (text === null) return []
  const { id, sessionKey, terminal } = o
  const hasPress = from.name !== null && terminal !== null
  if (hasPress) o.actions.set(id, { id, sessionKey, label: GO_THERE, preconditions: [], focusTerminal: terminal })
  const press = hasPress ? button(id, GO_THERE, 'quiet', { is: 'focusTerminal' }) : null

  return [{ part: 'from', text, tone: 'muted', from: { ...from, press } }]
}

export function rowPreconditions(
  rowId: string,
  rowVersion: string | null | undefined,
  entry: RowSession | undefined,
): Precondition[] {
  const version = rowVersion ?? entry?.view?.drawnVersions.rows[rowId]
  return version ? [{ kind: 'row-version', row: rowId, version }] : []
}
