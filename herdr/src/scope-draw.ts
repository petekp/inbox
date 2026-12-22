import type { SessionKey } from '../../core/domain/session-tree'
import { rowAfterClose } from '../../core/view/action-plan'
import type { ScopedView } from '../../core/view/scoped-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { isSelectableRow } from './blocks'
import { drawAllScreen } from './draw-all'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { scopedFoldsIn } from './fold-all'
import type { HerdrProvider } from './herdr-provider'
import { NO_RESUME, type DrawnResume, type ResumeAll } from './resume-all'

/** What a finished draw of a list showed: its cursor, its open field, and what its presses and keys act on. */
export type DrawnRows = {
  selectedKey: string | null
  typing: string | null
  rowIds: readonly string[]
  foldIds: readonly string[]
  actions: ReadonlyMap<string, ScopedActionTarget>
  replyTargets: ReadonlyMap<string, ScopedReplyTarget>
  resume: DrawnResume
}

export const NO_ROWS: DrawnRows = {
  selectedKey: null,
  typing: null,
  rowIds: [],
  foldIds: [],
  actions: new Map(),
  replyTargets: new Map(),
  resume: NO_RESUME,
}

type RowsToDraw = {
  view: ScopedView
  now: number
  followedKey: SessionKey | null
  selectedKey: string | null
  typing: string | null
  collapsedRows: ReadonlySet<string>
  expandedFolds: ReadonlySet<string>
  pressErrors: ReadonlyMap<string, string>
  localResults: ReadonlyMap<string, LocalResult>
  drafts: ReadonlyMap<string, string>
  provider: HerdrProvider
  resumeAll: ResumeAll
  last: DrawnRows
}

/** The rows of a list, with what the list keeps of them once the draw has finished, and when to draw again. */
export type RowsDraw = ScopedDrawResult & { drawn: DrawnRows; wakeAt: number | null }

/**
 * The rows of `view` at `now`. The cursor of a row that closed since the last finished draw goes to the row after it.
 * It changes nothing, since Herdr can stop the draw.
 */
export function drawRows(o: RowsToDraw): RowsDraw {
  const { view, now, followedKey, last, provider, resumeAll, pressErrors } = o
  const lookup = (key: SessionKey) => provider.entryOf(key)
  const localResults = new Map([...o.localResults].filter(([, r]) => r.state !== 'done' || now - r.at < SETTLED_MS))
  const render = (selectedKey: string | null) =>
    drawAllScreen({
      view,
      followedKey,
      resumeAll: resumeAll.drawInput(lookup, pressErrors),
      selectedKey,
      collapsedRows: o.collapsedRows,
      expandedFolds: o.expandedFolds,
      pressErrors,
      localResults,
      typing: o.typing,
      drafts: o.drafts,
      now,
      lookup,
    })
  const rowIdsOf = (result: ScopedDrawResult) => result.blocks.filter(isSelectableRow).map(b => b.id)
  const first = render(o.selectedKey)
  const rowIds = rowIdsOf(first)
  const goneKey =
    o.selectedKey !== null && !rowIds.includes(o.selectedKey) && last.rowIds.includes(o.selectedKey)
      ? o.selectedKey
      : null
  const nextKey =
    goneKey === null
      ? o.selectedKey
      : rowAfterClose(
          last.rowIds.map(id => ({ id, isWaiting: rowIds.includes(id) })),
          goneKey,
        )
  const result = goneKey === null ? first : render(nextKey)
  const { offered = null, isResultShown = false } = result.resumeAll ?? {}
  const { resume, wakeAt } = resumeAll.after(offered, isResultShown, now)
  const drawn = {
    selectedKey: result.selectedKey ?? nextKey,
    typing: o.typing !== null && result.replyTargets.has(o.typing) ? o.typing : null,
    rowIds: goneKey === null ? rowIds : rowIdsOf(result),
    foldIds: scopedFoldsIn(result.blocks),
    actions: result.actions,
    replyTargets: result.replyTargets,
    resume,
  }

  return { ...result, drawn, wakeAt }
}
