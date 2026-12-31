import { inputOf, RowActions } from './row-actions'
import type { RowPart } from '../../core/view/row-parts'
import { BranchLines } from './tab-branches'
import { partAttrs } from './tab-part-gap'
import { closedMarkTone, DOT, settledMark, fieldExit, shortAgo } from '../../core/view/rows'
import { entryId } from '../../core/view/action-plan'
import { isRowTab } from '../../core/view/tabs'
import { isFailure, rowAgeAt } from '../../core/view/feedback'
import { dropHeldAfter, heldAfterIds, holdAfter, type DrawnAfter } from './tab-held-after'
import { isPressUnderWay } from '../../core/view/held-line'
import type { RowView } from '../../core/view/rows'
import { TAB_OF } from './arrivals'
import { closedMarkClock, newRowIn } from '../../core/view/arrivals'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import type { InputKind } from '../../core/view/ui-controller-types'
import type { Group } from './arrivals'
import type { TabView as View } from './core'
import { drawsPanel, enteredByPress, stepFormLeft, stepRow, withLeaving } from '../../core/view/row-motion'
import type { RowTarget, RowTrack } from '../../core/view/row-motion'
import { SENDING } from '../../core/view/unshown-press'
import { tabState, copies, entering, drawnRows, formHolds } from './tab-state'
import type { Key, Row, Entry, Lists } from './tab-state'
import { drawsAtRest } from './tab-sight'
import { dispatch, drawnTab, errorOf, isRowGuarded, openRowId, pressRow } from './tab-ui'
import { isPressedRow, isUndoing, outOn } from './tab-press'
import { listsOf, pressTitle, shownSettled } from './tab-rows'
import { isByControl, isOnControl } from './tab-row-click'
import { drawnFindingGroups, stepGroups } from './tab-group-steps'
import { stepPrs } from './tab-pr-steps'
import type { DrawnPrs } from './tab-pr-steps'
import { stepStatus } from './tab-status-steps'
import { bannerMotion, lineMotion, stepLines } from './tab-line-steps'
import type { BannerLine } from './tab-line-steps'
import { countMotion } from './tab-count-motion'
import type { CountLine } from './tab-count-motion'
import { tabBanners, tabCountLines } from './tab-chrome'
import type { DrawnStatus } from './tab-status-steps'
import { markClassOf, MarkGlyph, pulseInStep, ResultMarkView } from './tab-parts'
import { ResultTint, TitleTint } from './tab-title-tint'
import { ResultText } from './tab-response'
import { SettledTitlePart, TitlePart } from './tab-title-cut'
import { SettledLine, undoLook } from './tab-settled-line'
import { StatusLines } from './tab-status-part'
import {
  drawnPresses,
  keepLeftPanelLines,
  leftPanelLines,
  pressLines,
  pressMotion,
  pressOf,
  startPanelLines,
  statusLines,
  stepPanelLines,
} from './tab-panel-lines'
import { Sep } from './tab-parted'

const LIST_OF = { question: 'questions', task: 'tasks', pr: 'prs', finding: 'findings' } as const

export function stepLists(v: View): {
  lists: Lists
  prs: DrawnPrs | null
  status: DrawnStatus | null
  banners: BannerLine[]
  counts: CountLine[]
  changed: Set<string>
  drawnAt: number
} {
  const now = Date.now()
  const lists = listsOf(v, shownSettled(v))
  const t = drawnTab()
  const openId = isRowTab(t) ? openRowId(t) : undefined
  const changed = new Set<string>()
  const kept = new Set<string>()
  startPanelLines()
  const prs = t === 'prs' ? stepPrs(v, now, changed, kept) : null
  const status = t === 'overview' ? stepStatus(v, now, changed, kept) : null
  const banners = stepLines(tabBanners(v), tabState.lastBanners ?? undefined, bannerMotion, now, changed, kept)
  const counts = stepLines(tabCountLines(v), tabState.lastCounts ?? undefined, countMotion, now, changed, kept)
  stepGroups(t, lists, now, changed, kept)
  for (const group of (Object.keys(LIST_OF) as Group[]).filter(g => TAB_OF[g] === t)) {
    const listed = lists[LIST_OF[group]]
    const listedIds = new Set(listed.map(entryId))
    const lastDrawn = tabState.lastLists?.[LIST_OF[group]] ?? []
    const entries = withLeaving(listed, lastDrawn, entryId, last => drawnRows.has(entryId(last)))
    const lastOf = new Map(lastDrawn.map(last => [entryId(last), last]))
    const drawn: Entry[] = []
    for (const x of entries) {
      const id = entryId(x)
      const before = drawnRows.get(id)
      const target: RowTarget = !listedIds.has(id)
        ? 'gone'
        : 'settled' in x
          ? isUndoing(id)
            ? 'undoing'
            : 'settled'
          : id === openId
            ? 'open'
            : 'closed'
      const moved = stepRow(before?.track, target, now, entering.has(id), drawsAtRest())
      const stepped = isPressedRow(id) ? enteredByPress(moved, now) : moved
      if (!stepped) continue
      const drawnRow = stepFormLeft(
        before,
        stepped,
        lastOf.get(id),
        now,
        last => 'row' in last !== 'row' in x,
        left => 'row' in left && 'row' in x && panelLinesOf(left.row) === panelLinesOf(x.row),
      )
      const { track, left } = drawnRow
      if (track !== before?.track) changed.add(id)
      drawnRows.set(id, drawnRow)
      kept.add(id)
      drawn.push(x)
      const ownRow = drawsPanel(track) && 'row' in x ? x.row : null
      if (!ownRow && !outOn(id)) dropHeldAfter(id)
      keepLeftPanelLines(id, ownRow !== null && left !== undefined && 'row' in left)
      const panelRow = ownRow ?? (left && 'row' in left && track.hasOpenForm ? left.row : null)
      if (panelRow) stepPanelLines(panelRow, ownRow ? undefined : drawnPresses.get(panelRow.id), now, changed, kept)
    }
    lists[LIST_OF[group]] = drawn
  }
  lists.findingGroups = drawnFindingGroups(lists)
  for (const id of [...drawnRows.keys()]) if (!kept.has(id)) drawnRows.delete(id)
  for (const id of formHolds.keys()) if (!drawnRows.has(id)) formHolds.delete(id)
  for (const id of [...drawnPresses.keys()]) if (!drawnRows.has(id)) drawnPresses.delete(id)
  for (const id of [...drawnParts.keys()]) if (!drawnRows.has(id)) drawnParts.delete(id)
  for (const id of [...leftPanelLines.keys()]) if (!drawnRows.has(id)) leftPanelLines.delete(id)
  for (const id of heldAfterIds()) if (!drawnRows.has(id)) dropHeldAfter(id)
  return { lists, prs, status, banners, counts, changed, drawnAt: now }
}

/** The lines an open row's panel draws, less its status lines, which come and go on their own. */
const panelLinesOf = (row: Row): string =>
  JSON.stringify([
    row.view && [
      row.view.detail,
      row.view.fileName,
      row.view.steps,
      row.view.optionDescriptions,
      row.view.commandLine,
      row.view.noteLine,
      row.view.contextLine,
      row.view.pointLines,
    ],
    row.holdsUp,
    [row.options, row.keys, row.more].map(keys => keys.map(k => k.label)),
    row.typing !== undefined,
  ])

const undo = (r: RowView, by: InputKind) => pressRow({ action: 'undo', id: r.id }, by)

/** The row's buttons, or none while its reply field is open. */
export function rowActions(row: Row): { options: Key[]; keys: Key[]; more: Key[] } {
  if (row.typing && tabState.ui.typing === row.id) return { options: [], keys: [], more: [] }

  return { options: row.options, keys: row.keys, more: row.more }
}

/** What a row's line and side column draw, in its open form or its closed one. */
type LineForm = {
  last: DrawnAfter | null
  side: string | null | undefined
  /** The row's status goes under its buttons, or its press sends with no status yet. */
  isStatusUnder: boolean
}

/** Whether the last press on a row was on a control or within its reach. A drag out of it clicks the row. */
let isPressKept = false

export function ListRow({
  row,
  track,
  onSelect,
  now,
  isLeft = false,
}: {
  row: Row
  track: RowTrack
  /** A press on the row's line, and whether Option was held. */
  onSelect: (isAll: boolean, by: InputKind) => void
  now: number
  /** The row draws the form it leaves as it settles, with the press its line last drew. */
  isLeft?: boolean
}) {
  const isClosing = drawsPanel(track) && (track.state === 'closing' || track.state === 'leaving')
  const isSelected = drawsPanel(track) && !isClosing
  /** An Asks or Finds row's mark says how its result stands, unless it has a tone of its own, as ? does. */
  const isResultMark = row.isMarkDone ?? row.handleTone === undefined
  const glyph = (
    <ResultTint id={row.id} f={isResultMark ? row.feedback : null}>
      <MarkGlyph text={row.handle} />
    </ResultTint>
  )
  const handle = (
    <span
      class={markClassOf(row.handleTone ?? null, row.isHandleRunning ?? false)}
      ref={row.isHandleRunning ? pulseInStep : undefined}
    >
      <TitleTint row={newRowIn(newRowsOf(tabState.ui), row.id, drawnTab())} tone="key">
        {glyph}
      </TitleTint>
    </span>
  )

  const press = isLeft ? (drawnPresses.get(row.id) ?? pressOf(row)) : pressOf(row)
  const { pending, isSending, isStatusSending, f, places } = press
  const ageAt = rowAgeAt(row.feedback, null)
  const lineForm = (isOpen: boolean): LineForm => {
    const { atTitle, underActions } = isOpen ? places.open : places.closed
    const side = isSending ? SENDING : ageAt !== null ? shortAgo(now - ageAt) : row.age

    return {
      last: atTitle ? { ...atTitle, isHidden: false, isLeaving: false } : null,
      side,
      isStatusUnder: isStatusSending || (atTitle === null && underActions !== null),
    }
  }
  const isOpenForm = isSelected || isClosing
  const { atTitle } = isOpenForm ? places.open : places.closed
  const shown = lineForm(isOpenForm)
  const heldLast = isLeft
    ? press.after !== undefined
      ? press.after
      : shown.last
    : isOpenForm
      ? holdAfter(
          row.id,
          shown.last,
          {
            isStatusUnder: shown.isStatusUnder,
            isFailed: isFailure(pending ?? f),
            isPressUnderWay: outOn(row.id) !== null || isPressUnderWay(pending ?? f),
          },
          Date.now(),
        )
      : shown.last
  const drawn = { ...shown, last: heldLast }
  if (!isLeft) drawnPresses.set(row.id, { ...press, after: drawn.last })
  // A closing row also draws its closed line, hidden, so that collapse() measures the height it comes to rest at.
  const closed = isClosing ? lineForm(false) : null
  const after = (form: LineForm, only?: 'open' | 'closed') => {
    if (!form.last) return null
    const { text, tone: lastTone, isHidden, isLeaving } = form.last
    const where = only === 'open' ? 'part open-only' : only === 'closed' ? 'part closed-only' : 'part'
    const place = isLeaving ? `${where} leaving` : where

    return (
      <span class={isHidden ? `${place} held-hidden` : place} aria-hidden={isHidden ? 'true' : undefined}>
        <Sep />
        <span class={lastTone === 'muted' ? 'after' : `after tone-${lastTone}`}>
          <ResultTint id={row.id} f={atTitle?.result ?? null}>
            <ResultText text={text} />
          </ResultTint>
        </span>
      </span>
    )
  }
  const isSideSplit = closed !== null && closed.side !== drawn.side
  // An open row keeps its clamped title drawn, hidden, since the title's fade can outlast the opening state.
  const drawsClampedTitle = isClosing || drawsPanel(track)
  const textParts = (isClamped: boolean) => (
    <>
      <TitlePart
        lead={row.lead}
        title={row.title}
        tint={newRowIn(newRowsOf(tabState.ui), row.id, drawnTab())}
        isClamped={isClamped}
      />
      {after(drawn, closed ? 'open' : undefined)}
      {closed ? after(closed, 'closed') : null}
    </>
  )

  return (
    <div
      class={`row ${isSelected ? 'selected' : 'collapsed'}${isClosing ? ' closing' : ''}`}
      data-turns={row.id}
      onPointerDown={e => {
        isPressKept = isOnControl(e) || isByControl(e, e.currentTarget)
        e.currentTarget.toggleAttribute('data-kept', isPressKept)
      }}
      onClick={e => {
        const by = inputOf(e)
        const isClick = by === 'click'
        const isKept = isOnControl(e) || (isClick && (isPressKept || isByControl(e, e.currentTarget)))
        if (!isSelected || !isKept) onSelect(e.altKey, by)
      }}
    >
      {handle}
      <div class="content">
        <button type="button" class="line" aria-expanded={isSelected}>
          <span class="text parted">{textParts(!isSelected && !isClosing)}</span>
          {drawsClampedTitle ? (
            <span class="text parted short" aria-hidden="true">
              {textParts(true)}
            </span>
          ) : null}
          {row.meta ? (
            <span class="meta parted">
              {row.meta.split(DOT).map((part, n) => (
                <span class="part">
                  {n > 0 ? <Sep /> : null}
                  {part}
                </span>
              ))}
            </span>
          ) : null}
          {row.holdsUp ? <span class="holds-up">{row.holdsUp}</span> : null}
        </button>
        {row.holdsUp && (isSelected || isClosing) ? (
          <span class="holds-up" aria-hidden="true">
            {row.holdsUp}
          </span>
        ) : null}
      </div>
      <span class={isSending ? 'side sending' : 'side'} data-room={SENDING}>
        {isSideSplit ? (
          <>
            <span class="open-only">{drawn.side}</span>
            <span class="closed-only">{closed.side}</span>
          </>
        ) : (
          drawn.side
        )}
      </span>
      {isSelected || isClosing ? <Panel row={row} isClosing={isClosing} isLeft={isLeft} /> : null}
    </div>
  )
}

function Panel({ row, isClosing, isLeft }: { row: Row; isClosing: boolean; isLeft: boolean }) {
  const { keys, more } = rowActions(row)
  const copied = copies.get(row.id)
  const isTyping = !!row.typing && tabState.ui.typing === row.id
  const kept = isLeft ? leftPanelLines.get(row.id) : undefined
  const status = (kept?.status ?? statusLines.get(row.id))?.[0]
  const bodyEnd: RowPart = row.body ? (row.bodyEnd?.() ?? 'prText') : 'title'
  const actionsAbove: RowPart = status ? 'status' : bodyEnd
  const lines = kept?.press ?? pressLines.get(row.id) ?? []
  const actionsPart = isTyping ? 'field' : 'buttons'
  const { connector = null } = row
  const isDialog = row.view?.type === 'dialog'
  const hasControls = !isDialog && (isTyping || keys.length + more.length > 0)
  const trunk = connector && (status || row.options.length ? 'mid' : 'start')

  return (
    <div class={`panel${isClosing ? ' closing' : ''}${isRowGuarded(row.id) ? ' guarded' : ''}`} inert={isClosing}>
      {row.body ? (
        <div class="body" {...(row.bodyEnd ? {} : partAttrs('title', 'prText'))}>
          {row.body(!hasControls)}
        </div>
      ) : null}
      {status ? (
        <StatusLines
          line={status}
          above={bodyEnd}
          under={actionsPart}
          connector={connector}
          isOnTrunk={!!trunk && hasControls}
          hasMotion={!kept}
        />
      ) : null}
      {isDialog ? null : trunk && !isTyping ? (
        <div class="actions connected">
          <BranchLines
            keys={keys}
            more={more}
            above={actionsAbove}
            part="buttons"
            connector={connector}
            isStart={trunk === 'start'}
            isEnd
          />
        </div>
      ) : (
        <RowActions
          part={partAttrs(actionsAbove, actionsPart, connector)}
          trunk={trunk}
          keys={keys}
          more={more}
          reply={
            isTyping && row.typing
              ? {
                  id: row.id,
                  hint: row.typing.hint,
                  draft: () => tabState.ui.drafts[row.id]?.text ?? '',
                  onDraft: (text, isResized) =>
                    dispatch([{ type: 'edit-draft', id: row.id, text }], { isDrawn: isResized }),
                  send: row.typing.send,
                  exit: row.view ? fieldExit(row.view) : 'cancel',
                  onExit: () =>
                    dispatch([
                      { type: 'close-field', id: row.id, isDiscard: !!row.view && fieldExit(row.view) === 'discard' },
                    ]),
                }
              : null
          }
        />
      )}
      {lines.map((l, n) => (
        <div
          key={l.id}
          class={l.tone === 'muted' ? 'muted' : `tone-${l.tone}`}
          {...partAttrs(n === 0 ? actionsPart : 'result', 'result', connector)}
          {...(kept ? {} : lineMotion(pressMotion(l.id)))}
        >
          <ResultTint id={l.id} f={l.result}>
            <ResultText text={l.text} />
          </ResultTint>
        </div>
      ))}
      {copied ? (
        <div class="copy-box" {...partAttrs(lines.length > 0 ? 'result' : actionsPart, 'copy', connector)}>
          <div class="muted">Copy {copied.name} from here:</div>
          <textarea rows={3} readOnly value={copied.text} onFocus={e => e.currentTarget.select()} />
          <button
            type="button"
            class="key"
            onClick={() => {
              copies.delete(row.id)
              tabState.draw()
            }}
          >
            <span class="key-label">Close</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** What each settled row last drew, kept while the row, or the form it leaves, fades. */
const drawnParts = new Map<string, { error: string | null; start: number }>()

function SettledView({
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
  const last = drawnParts.get(r.id)
  const start = tabState.ui.undoSeen[r.id] ?? last?.start ?? now
  const isGoing = isLeaving || isLeft
  const error = isLeft ? (last?.error ?? null) : errorOf(r.id)
  if (!isLeft) drawnParts.set(r.id, { error, start })

  return (
    <div class={wasOpen ? 'row settled was-open' : 'row settled'}>
      <ResultMarkView mark={settledMark(state)} tint={{ row: markClock, tone: 'done' }} />
      <div class="content">
        <SettledLine
          title={<SettledTitlePart title={r.title} tint={newRowIn(newRowsOf(tabState.ui), r.id, drawnTab())} />}
          state={state}
          button={{ start, look: undoLook(r.id, state, start, isGoing), isGoing, onUndo: by => undo(r, by) }}
          error={error}
        />
      </div>
    </div>
  )
}

export function Entries({ entries, now }: { entries: Entry[]; now: number }) {
  if (entries.length === 0) return null

  return (
    <div class="list">
      {entries.map(x => {
        const id = entryId(x)
        // stepLists tracked every entry it returned.
        const drawn = drawnRows.get(id)!
        const { track, left } = drawn

        return (
          <div
            class={left ? 'entry swaps-form' : 'entry'}
            key={id}
            data-motion={id}
            data-under={'row' in x ? x.row.under : undefined}
          >
            {'row' in x ? (
              <ListRow row={x.row} track={track} now={now} onSelect={(isAll, by) => pressTitle(x.row.id, isAll, by)} />
            ) : (
              <SettledView settled={x.settled} wasOpen={track.hasOpenForm} isLeaving={track.state === 'leaving'} />
            )}
            {left ? (
              <div class="form-left" inert>
                {'row' in left ? (
                  <ListRow row={left.row} track={leftTrack(track)} now={now} onSelect={() => undefined} isLeft />
                ) : (
                  <SettledView settled={left.settled} wasOpen={false} isLeft />
                )}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/** The track a row's form it leaves draws with: at rest, open or closed as the row was. */
const leftTrack = ({ since, hasOpenForm }: RowTrack): RowTrack => ({
  state: hasOpenForm ? 'open' : 'closed',
  since,
  hasOpenForm,
})
