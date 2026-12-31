import type { ComponentChildren } from 'preact'
import { settledLabel, type SettledState } from '../../core/view/rows'
import { Sep } from './tab-parted'
import { ResultText } from './tab-response'

/**
 * A settled row's or PR's line, drawn as a closed row's: `title`, its title part, then its result and why a press failed,
 * so no word moves once the row is a closed one.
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
  return (
    <div class="line settled-line">
      <span class="text parted">
        {title}
        <span class="part">
          <Sep />
          <span class="after">
            <ResultText text={settledLabel(state)} />
          </span>
        </span>
        {error ? (
          <span class="part">
            <Sep />
            <span class="after tone-error">{error}</span>
          </span>
        ) : null}
      </span>
    </div>
  )
}
