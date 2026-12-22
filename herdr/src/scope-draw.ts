import type { Scope, SessionKey } from '../../core/domain/session-tree'
import { rowAfterClose } from '../../core/view/action-plan'
import type { ScopedView } from '../../core/view/scoped-view'
import type { ShownTab } from '../../core/view/tabs'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { isSelectableRow } from './blocks'
import { drawAllScreen } from './draw-all'
import { drawScopedScreen, type ScopedActionTarget, type ScopedDrawResult, type ScopedReplyTarget } from './draw-scoped'
import { scopedFoldsIn } from './fold-all'
import type { HerdrProvider } from './herdr-provider'
import { NO_RESUME, type DrawnResume, type ResumeAll } from './resume-all'
import type { PaneScope } from './scope'

/** What a finished draw of a Group or All page showed: its cursor, its open field, and what its presses and keys act on. */
export type DrawnRows = {
  selectedKey: string | null
  typing: string | null
  rowIds: readonly string[]
  foldIds: readonly string[]
  actions: ReadonlyMap<string, ScopedActionTarget>
  replyTargets: ReadonlyMap<string, ScopedReplyTarget>
  resume: DrawnResume
}

/** The scope a finished draw showed, and the sections open in it. */
export type DrawnScope = {
  scope: PaneScope
  coreScope: Scope
  activeSupervisorKey: SessionKey | null
  expandedFolds: ReadonlySet<string>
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
  scoped: ScopedView
  now: number
  selectedKey: string | null
  typing: string | null
  tab: ShownTab
  showQuietStatus: boolean
  collapsedRows: ReadonlySet<string>
  expandedFolds: ReadonlySet<string>
  pressErrors: ReadonlyMap<string, string>
  localResults: ReadonlyMap<string, LocalResult>
  drafts: ReadonlyMap<string, string>
  provider: HerdrProvider
  resumeAll: ResumeAll
  last: DrawnRows
  group: { pageTitle: string; canEscapeToSession: boolean } | undefined
}

/**
 * The rows of the scope at `now`, with what the look keeps of them once the draw has finished. The cursor of a row that
 * closed since the last finished draw goes to the row after it. It changes nothing, since Herdr can stop the draw.
 */
export function drawRows(o: RowsToDraw): ScopedDrawResult & { drawn: DrawnRows; wakeAt: number | null } {
  const { scoped, now, last, group, provider, resumeAll, pressErrors } = o
  const lookup = (key: SessionKey) => provider.entryOf(key)
  const localResults = new Map([...o.localResults].filter(([, r]) => r.state !== 'done' || now - r.at < SETTLED_MS))
  const render = (selectedKey: string | null) => {
    const props = {
      view: scoped,
      resumeAll: resumeAll.drawInput(scoped.scope, lookup, pressErrors),
      selectedKey,
      collapsedRows: o.collapsedRows,
      pressErrors,
      localResults,
      typing: o.typing,
      drafts: o.drafts,
      now,
      lookup,
    }
    return group
      ? drawAllScreen({ ...props, ...group, expandedFolds: o.expandedFolds })
      : drawScopedScreen({ ...props, tab: o.tab, showQuietStatus: o.showQuietStatus })
  }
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
  const { resume, wakeAt } = resumeAll.after(scoped.scope, offered, isResultShown, now)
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
