import { useRef } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import type { PrLine } from '../../core/view/pr-line'
import type { PrPart } from '../../core/view/pr-line-parts'
import { isPrLinePress } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import { STATUS_TEXT_LINES } from '../../core/view/status-page'
import type { OtherPrs } from '../../core/view/steps-other'
import { ActionButton, Icon, inputOf } from './row-actions'
import type { InputKind } from '../../core/view/ui-controller-types'
import { ChangedText } from './tab-status-name'
import { pressRow } from './tab-ui'

function pressPr({ press, kind }: StatusKey, by: InputKind) {
  if (isPrLinePress(press)) pressRow(press, by, { pending: null, kind })
}

/** A PR's number, which opens it. Its arrow pulses while the PR opens, and turns to a check once it has. */
function PrNumber({ pr: { number, title, open, opening } }: { pr: PrLine }) {
  if (open === null)
    return (
      <span class="pr-number untracked" title={title}>
        {number}
      </span>
    )

  return (
    <button
      type="button"
      class={opening === 'opening' ? 'pr-number opening' : 'pr-number'}
      title={title}
      aria-label={`Open ${number}`}
      onClick={e => {
        if (!open.isOut) pressPr(open, inputOf(e))
      }}
    >
      {number}
      <Icon name={opening === 'opened' ? 'check' : 'open'} />
    </button>
  )
}

/** A line with `number` at its right end. A number that goes fades out over the space the line takes back. */
export function NumberedLine({ number, children }: { number: PrLine | null; children: ComponentChildren }) {
  const last = useRef(number)
  if (number !== null) last.current = number
  const shown = last.current

  return (
    <div class="numbered">
      <div class="numbered-text">{children}</div>
      {shown === null ? null : (
        <div class={number === null ? 'numbered-end gone' : 'numbered-end'} inert={number === null}>
          <PrNumber pr={shown} />
        </div>
      )}
    </div>
  )
}

const LINE_CLASS = { error: 'tone-error clamp', muted: 'muted clamp', faint: 'faint clamp' }

/** The gray lines under a name: its own text and where its PRs stand, each with the PR's button under it. */
export const PrPartLines = ({ lines, level = 'muted' }: { lines: PrPart[]; level?: 'muted' | 'faint' }) => (
  <>
    {lines.map(({ id, text, tone, number, button }) => (
      <div key={id} class="pr-part">
        <NumberedLine number={number}>
          {text === null ? null : (
            <div class={LINE_CLASS[tone === 'error' ? 'error' : level]} style={{ '--lines': STATUS_TEXT_LINES }}>
              <ChangedText text={text} />
            </div>
          )}
        </NumberedLine>
        {button === null ? null : (
          <div class="actions pr-key">
            <div class="keys">
              <ActionButton
                action={{
                  label: button.key.label,
                  emphasis: button.key.emphasis,
                  ...(button.key.isOut ? { isOut: true } : {}),
                  run: by => pressPr(button.key, by),
                }}
              />
            </div>
          </div>
        )}
      </div>
    ))}
  </>
)

/** The open PRs that no step or work on the page has. */
export const OtherPrsLine = ({ text, prs }: OtherPrs) => (
  <div class="other-pr-line">
    <span class="muted">{text}</span>
    <span class="other-pr-numbers">
      {prs.map(pr => (
        <PrNumber key={pr.id} pr={pr} />
      ))}
    </span>
  </div>
)
