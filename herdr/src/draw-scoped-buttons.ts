import { prName } from '../../core/domain/forge'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import type { PrPress } from '../../core/view/pr-press'
import type { ScopedPlanButton } from '../../core/view/scoped-plan'
import type { Button } from './blocks'
import { button, GO_TO_TERMINAL } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import type { CachedSession } from './herdr-provider'
import { outAction } from './out'
import type { HereEffect } from './run-here'

/** Whether this button's own press is out, as the shared plans' `isOut` says, so a row's other buttons stay pressable. */
function isPressOut(rowId: string, press: RowPress | PrPress, entry: CachedSession | undefined): boolean {
  return entry?.queue.outs.some(o => o.rowId === rowId && !o.shown && o.action === outAction(press)) ?? false
}

const HANDOFF_PRESSES: ReadonlySet<string> = new Set(['resume', 'address'])

function pressKindOf(press: RowPress | PrPress): 'handoff' | 'local' | 'mark' | 'talk' {
  if (press.action === 'explain') return 'talk'
  if (press.action === 'pr-open') return 'local'
  return HANDOFF_PRESSES.has(press.action) ? 'handoff' : 'mark'
}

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
    entry: CachedSession | undefined
    preconditions: Precondition[]
    actions: Map<string, ScopedActionTarget>
    openUrl?: string
    prNumber?: number
  },
): Button[] {
  const { rowKey, entry, actions } = o
  let answers = 0
  const idOf = (press: RowPress | PrPress): string =>
    press.action === 'answer' ? `${rowKey} opt-${answers++}` : `${rowKey} ${press.action}`

  return planned.map((step): Button => {
    const hotkey = step.hotkey ?? undefined
    if (step.is === 'reply')
      return {
        ...button(
          `${rowKey} reply`,
          step.label,
          step.emphasis,
          { is: 'type', rowId: o.blockId, text: '', hint: `Reply to ${sessionDisplayName(o.sessionName)}…` },
          hotkey,
        ),
      }
    if (step.is === 'go-to-session') {
      const id = `${rowKey} session`
      actions.set(id, {
        id,
        sessionKey: o.sessionKey,
        label: GO_TO_TERMINAL,
        preconditions: [],
        focusTerminal: entry?.terminal,
      })
      return button(id, GO_TO_TERMINAL, step.emphasis, { is: 'focusTerminal' }, hotkey)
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
      ...(step.unmarkedLabel !== undefined ? { unmarkedLabel: step.unmarkedLabel } : {}),
    }
  })
}

export function rowPreconditions(
  rowId: string,
  rowVersion: string | null | undefined,
  entry: CachedSession | undefined,
): Precondition[] {
  const version = rowVersion ?? entry?.view?.drawnVersions.rows[rowId]
  return version ? [{ kind: 'row-version', row: rowId, version }] : []
}
