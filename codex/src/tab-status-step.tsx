import { useRef } from 'preact/hooks'
import type { JSX } from 'preact'
import { stepClock } from '../../core/view/arrivals'
import { prParts } from '../../core/view/pr-line-parts'
import { STATUS_TEXT_LINES } from '../../core/view/status-page'
import type { StepRow } from '../../core/view/steps-left'
import { leastNameRoom } from '../../core/view/steps-owner'
import type { StepOwner } from '../../core/view/steps-owner'
import { systemTextPt } from '../../core/view/text-width'
import { connectorOf } from './tab-line-steps'
import { markClassOf, MarkGlyph, pulseInStep } from './tab-parts'
import { tabState } from './tab-state'
import { ChangedText } from './tab-status-name'
import { NumberedLine, PrPartLines } from './tab-status-pr'
import { TitleTint } from './tab-title-tint'

const ownerClass = (owner: StepOwner) => (owner.tone ? `tone-${owner.tone}` : 'muted')

/** Whom the step waits on. Once it waits on nobody, the last word fades out over the space the name takes back. */
function Owner({ owner }: { owner: StepOwner | null }) {
  const last = useRef(owner)
  if (owner !== null) last.current = owner
  const shown = last.current
  if (shown === null) return null

  return (
    <div class={owner === null ? 'step-owner gone' : 'step-owner'} aria-hidden={owner === null ? 'true' : undefined}>
      <ChangedText text={shown.text} class={ownerClass(shown)} />
    </div>
  )
}

/** A step the goal still needs: its mark, its name with whom it waits on at the end of the line, and where it stands. */
export function StepLine({
  step,
  under,
  ...line
}: {
  step: StepRow
  /** The motion keys of the rows drawn under it. */
  under: string[]
} & JSX.HTMLAttributes<HTMLDivElement>) {
  const connector = connectorOf(under)
  const seen = new Map(Object.entries(tabState.ui.closedSeen))
  const { number, lines } = prParts(step.text, step.prs)

  return (
    <div
      class={['row', 'step', connector === null ? '' : 'has-children', connector ?? ''].filter(Boolean).join(' ')}
      {...line}
    >
      <span class={markClassOf(step.tone, step.isRunning)} ref={step.isRunning ? pulseInStep : undefined}>
        <MarkGlyph text={step.mark} />
      </span>
      <div class="content tight">
        <NumberedLine number={number}>
          <div class="step-head">
            <div
              class="clamp"
              style={{ '--lines': STATUS_TEXT_LINES, 'flex-basis': `${leastNameRoom(step.name, systemTextPt)}px` }}
            >
              <TitleTint row={stepClock(seen, step)} tone="key">
                {step.name}
              </TitleTint>
            </div>
            <Owner owner={step.owner} />
          </div>
        </NumberedLine>
        <PrPartLines lines={lines} />
      </div>
    </div>
  )
}
