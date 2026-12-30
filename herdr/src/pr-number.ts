import type { PrLine } from '../../core/view/pr-line'
import type { Button } from './blocks'

/** A PR's number at the right end of a Status line. `open` is null for a PR the session no longer tracks. */
export type PrNumber = { text: string; title: string; opening: PrLine['opening']; open: Button | null }
