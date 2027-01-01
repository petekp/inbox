import { rowFeedbackText } from '../../core/view/feedback'
import { closedMarkTone, settledMark, type RowView } from '../../core/view/rows'
import { closedMarkClock, newRowIn } from '../../core/view/arrivals'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import { SENDING } from '../../core/view/unshown-press'
import { ResultMarkView } from './tab-parts'
import { SettledLine } from './tab-settled-line'
import { drawnRows, tabState } from './tab-state'
import { TitlePart } from './tab-title-cut'
import { drawnTab, errorOf, pressRow } from './tab-ui'
import { UndoLine } from './tab-undo-line'

/** The error each settled row last drew, kept while the row, or the form it leaves, fades. */
const drawnErrors = new Map<string, string | null>()

/** Forgets the errors of the rows that are gone. */
export function dropGoneErrors() {
  for (const id of drawnErrors.keys()) if (!drawnRows.has(id)) drawnErrors.delete(id)
}

/** A row a press settled: its title and result, then the line of its Undo or Cancel. */
export function SettledView({
  settled: r,
  wasOpen,
  isLeaving = false,
  isLeft = false,
}: {
  settled: RowView
  wasOpen: boolean
  isLeaving?: boolean
  isLeft?: boolean
}) {
  const { state } = r
  if (state.is !== 'settled') return null
  const now = Date.now()
  const seen = new Map(Object.entries(tabState.ui.closedSeen))
  const markClock = closedMarkTone(state) === 'muted' ? undefined : closedMarkClock(seen, r.id, state.at, now)
  const error = isLeft ? (drawnErrors.get(r.id) ?? null) : (errorOf(r.id) ?? rowFeedbackText(r, 'codex'))
  if (!isLeft) drawnErrors.set(r.id, error)

  return (
    <div class={wasOpen ? 'row settled was-open' : 'row settled'}>
      <ResultMarkView mark={settledMark(state)} tint={{ row: markClock, tone: 'done' }} />
      <div class="content">
        <SettledLine
          title={
            <TitlePart
              lead={undefined}
              title={r.title}
              tint={newRowIn(newRowsOf(tabState.ui), r.id, drawnTab())}
              isClamped
            />
          }
          state={state}
          error={error}
        />
        <UndoLine
          id={r.id}
          state={state}
          isGoing={isLeaving || isLeft}
          isLeft={isLeft}
          onUndo={by => pressRow({ action: 'undo', id: r.id }, by)}
        />
      </div>
      {/* The age column, empty, so the words wrap where they do on a closed row, which shows its age. */}
      <span class="side" data-room={SENDING} />
    </div>
  )
}
