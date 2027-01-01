import type { ComponentChildren } from 'preact'
import { responseWords } from '../../core/view/response'
import { settledLabel, type SettledState } from '../../core/view/rows'
import { settledLabels } from '../../core/view/settled-state'
import { Sep } from './tab-parted'
import { ResultText } from './tab-response'

/**
 * A settled row's or PR's line, drawn as a closed row's: `title`, its title part, then its result and why a press failed,
 * so no word moves once the row is a closed one. The result's part is as wide as the longest label the row can read, so
 * it stays beside the title or under it while the label changes, and an error starts its own line.
 */
export function SettledLine({
  title,
  state,
  error,
}: {
  title: ComponentChildren
  state: SettledState
  error: string | null
}) {
  const labels = settledLabels(state)
  const isResponse = labels.some(label => responseWords(label) !== null)
  const widest = labels.map(label => responseWords(label) ?? label).join('\n')

  return (
    <div class="line settled-line">
      <span class="text parted">
        {title}
        <span class="part">
          <Sep />
          <span class="after">
            <ResultText text={settledLabel(state)} />
          </span>
          <span class={isResponse ? 'label-space is-response' : 'label-space'} data-labels={widest} />
        </span>
        {error ? (
          <span class="part own-line">
            <Sep />
            <span class="after tone-error">{error}</span>
          </span>
        ) : null}
      </span>
    </div>
  )
}
