import type { Item, LastAction } from '../../types'
import { localEffects } from '../domain/help-steps'
import type { HelpStep } from '../domain/help-steps'
import type { OtherMachine } from '../domain/other-machine'
import { pendingResult } from './pressed'

type Row = { item: Item | null; steps: readonly HelpStep[]; otherMachine: OtherMachine | null }

/**
 * A row's last press as a look on another computer shows it. The host records the open a step or Open previews makes
 * on its own machine, and the look copied instead, so the result names the copy.
 */
export function lastThere(last: LastAction | undefined, row: Row): LastAction | undefined {
  const result = last?.result
  if (last === undefined || result === undefined || row.otherMachine === null) return last
  const action = result.action ?? last.action
  const stepIndex = /^step-(\d+)$/.exec(action)?.[1]
  const step = stepIndex === undefined ? null : Number(stepIndex)
  const isDrawnOtherwise = action === 'previews' || (step !== null && row.steps[step]?.hostLabel !== undefined)
  if (!isDrawnOtherwise) return last
  const error = result.parts.find(p => p.error !== null)?.error ?? null
  const press = step === null ? { action: 'previews' } : { action: 'step', step }
  const parts = pendingResult(localEffects(row, press), result.at).parts.map(p => ({ ...p, error }))

  return { ...last, result: { ...result, parts } }
}
