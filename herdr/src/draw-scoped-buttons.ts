import { prName } from '../../core/domain/forge'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { SummaryPrAsk } from '../../core/domain/pr-ask'
import type { SessionKey } from '../../core/domain/session-tree'
import { localEffects } from '../../core/domain/help-steps'
import { pointsButton, pointsLabel } from '../../core/view/points-page'
import type { PrPress } from '../../core/view/pr-press'
import { askHeadCheck } from '../../core/view/press-preconditions'
import type { Connector } from '../../core/view/row-parts'
import type { RowView } from '../../core/view/rows'
import { fromParts, type RowFrom } from '../../core/view/scoped-from'
import type { ScopedPlanButton } from '../../core/view/scoped-plan'
import type { LocalResult, PressKind } from '../../types'
import type { BodyLine, Button } from './blocks'
import { button, GO_THERE } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import { outAction } from './out'
import type { RowSession } from './row-inputs'
import { isRunHere, type HereEffect } from './run-here'
import { isRunningHere } from './scoped-open-here'

/** Whether this button's own press is out, as the shared plans' `isOut` says, so a row's other buttons stay pressable. */
function isPressOut(rowId: string, press: RowPress | PrPress, entry: RowSession | undefined): boolean {
  return entry?.queue.outs.some(o => o.rowId === rowId && !o.shown && o.action === outAction(press)) ?? false
}

const HANDOFF_PRESSES: ReadonlySet<string> = new Set(['resume', 'address'])

function pressKindOf(press: RowPress | PrPress): PressKind {
  if (press.action === 'explain') return 'talk'
  if (press.action === 'pr-open') return 'local'
  return HANDOFF_PRESSES.has(press.action) ? 'handoff' : 'mark'
}

/** What an empty reply field on a row of session `sessionName` reads. */
export const replyHintTo = (sessionName: string): string => `Reply to ${sessionName}…`

/** The id of the button of a scoped row's answer `n`, in the plan's order. */
export const answerButtonId = (rowKey: string, n: number): string => `${rowKey} opt-${n}`

type HereOf = { entry: RowSession | undefined; own?: RowView | null; openUrl?: string; prNumber?: number }

/**
 * The opens and copies `press` runs on this computer: a step's as its session's own page has them, and a PR's page.
 * None for a step that page leaves to the session's host, by `isRunHere`.
 */
function hereEffectsOf(press: RowPress | PrPress, { entry, own, openUrl, prNumber }: HereOf): HereEffect[] {
  if (press.action === 'pr-open')
    return openUrl ? [{ kind: 'open', name: prName(press.ref, prNumber), target: openUrl }] : []
  const effects = own ? localEffects(own, press) : []

  return isRunHere(effects, entry?.readable?.projectFolder ?? null, entry?.machine ?? null) ? effects : []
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
    preconditions: Precondition[]
    actions: Map<string, ScopedActionTarget>
    /** How the opens and copies the look ran for the row went. */
    local?: LocalResult
    /** What the row's connector leads to, which its lines draw in place of its line of buttons. */
    connector?: Connector
    /** The pull request of the row, when it stands for one. */
    prAsk?: SummaryPrAsk
  } & HereOf,
): Button[] {
  const { rowKey, entry, actions } = o
  let answers = 0
  const idOf = (press: RowPress | PrPress): string => {
    if (press.action === 'answer') return answerButtonId(rowKey, answers++)
    return `${rowKey} ${outAction(press)}`
  }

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
    if (step.is === 'answer-points') {
      const event = { type: 'open-points', id: o.rowId } as const
      const view = entry?.pressed?.view ?? entry?.view
      const points = view && o.own ? pointsButton({ drafts: entry?.pointDrafts ?? {} }, view, o.own) : null
      return button(
        `${rowKey} points`,
        points ? pointsLabel(points) : step.label,
        step.emphasis,
        { is: 'points', event, session: o.sessionKey },
        hotkey,
      )
    }
    if (step.is === 'all-options')
      return {
        ...button(`${rowKey} all-options`, step.label, step.emphasis, {
          is: 'view',
          change: { showOptions: o.blockId },
        }),
        ...(step.isResult ? { isOption: true as const } : {}),
      }
    if (step.is === 'go-to-ask')
      return button(`${rowKey} named`, GO_THERE, step.emphasis, { is: 'goToAsk', to: step.to }, hotkey)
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
    const { press, label, emphasis, kind = pressKindOf(press) } = step
    const id = idOf(press)
    const opens = kind === 'local' ? hereEffectsOf(press, o) : []
    const isTreeAnswer = press.action === 'answer' && o.connector === 'answers'
    actions.set(id, {
      id,
      sessionKey: o.sessionKey,
      press,
      kind,
      label,
      preconditions: [...o.preconditions, ...askHeadCheck(press, o.prAsk)],
      ...(opens.length > 0 ? { opens } : {}),
    })
    return {
      ...button(id, label, emphasis, { is: 'press', press, effects: opens, kind }, hotkey),
      isOut:
        step.pending ||
        isRunningHere(o.local, outAction(press)) ||
        isPressOut(press.action === 'resume' ? 'session' : o.rowId, press, entry),
      ...(step.isResult || isTreeAnswer ? { isOption: true as const } : {}),
      ...(step.icon === 'open' ? { isOpening: true as const } : {}),
      ...(step.unmarkedLabel !== undefined ? { unmarkedLabel: step.unmarkedLabel } : {}),
    }
  })
}

/**
 * The line under an open row's title that its closed form does not draw: `lead`, when it says something first, then where
 * the row came from. It takes no press, since the row is answered where it stands.
 */
export function fromLines(from: RowFrom, lead: string | null = null): BodyLine[] {
  const { lead: first, name, agent, machine } = fromParts(lead, from)
  const text = `${first}${name}${agent}${machine}`

  return text === '' ? [] : [{ part: 'holdsUp', text, tone: 'muted', from: { lead, ...from } }]
}

export function rowPreconditions(
  rowId: string,
  rowVersion: string | null | undefined,
  entry: RowSession | undefined,
): Precondition[] {
  const version = rowVersion ?? entry?.view?.drawnVersions.rows[rowId]
  return version ? [{ kind: 'row-version', row: rowId, version }] : []
}
