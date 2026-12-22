import { Icon, RowActions } from './row-actions'
import { seenSubjectIds, STATUS_TEXT_LINES } from '../../core/view/status-page'
import { mergedLine, textLevelOf } from '../../core/view/status-page-parts'
import { GOAL_KEYS_ID, statusKeyPlan } from '../../core/view/status-keys'
import { COUNTS_GAP, COUNTS_LABEL, countWords, hasTreeDown } from '../../core/view/status-folds'
import { statusRowPads } from '../../core/view/status-gaps'
import type { StatusKey } from '../../core/view/status-keys'
import type { StatusRow } from '../../core/view/status-page'
import { tabState } from './tab-state'
import type { Key } from './tab-state'
import { NameLine, nameClassOf, WasLine } from './tab-status-name'
import { chevronOf, isParentFolded, ParentName, toggleParentFold } from './tab-status-fold'
import { SUBJECTS_ATTRIBUTE } from './tab-shown'
import { clickFold, foldMotion, toggleStatusFold } from './tab-fold-all'
import { dispatch, pressRow } from './tab-ui'
import { outOn } from './tab-press'
import { pulseInStep, markClassOf, MarkGlyph } from './tab-parts'
import { connectorClass, connectorMotion, isLeavingLine, lineMotion, rowsUnder } from './tab-line-steps'
import { useContext } from 'preact/hooks'
import { FoldedRows, foldedRowMotion, milestoneFoldKey } from './tab-done-fold-steps'
import { padsWithoutLeaving } from '../../core/view/leave-hold'

let measuring: CanvasRenderingContext2D | null | undefined

/** Writes a subject's merged line into `el`, cut at a phrase to the one line `el` has room for. */
export function fitMergedLine(el: HTMLElement | null, merged: string) {
  if (!el) return
  measuring ??= document.createElement('canvas').getContext('2d')
  const measure = measuring
  if (measure) measure.font = getComputedStyle(el).font
  el.textContent = mergedLine(merged, text => !measure || measure.measureText(text).width <= el.clientWidth)
}

/** Opens the goal's field with `text` in it. */
const openGoalField = (text: string) => dispatch([{ type: 'open-field', id: GOAL_KEYS_ID, seed: text }])

/** A Status key as a tab key. Remove goal draws out while the goal's press is on its way. */
function statusKey({ press, label, emphasis, kind }: StatusKey): Key {
  if (press.action === 'show-ask')
    return { label, emphasis, run: by => dispatch([{ type: 'show-ask', id: press.askId, by }]) }
  if (press.action === 'toggle-fold') return { label, emphasis, run: () => toggleStatusFold(press.foldId) }
  if (press.action === 'show-earlier') return { label, emphasis, run: () => showStatusEarlier(press.foldId) }
  if (press.action === 'toggle-collapse') return { label, emphasis, run: () => toggleParentFold(press.id) }
  if (press.action === 'type-goal') return { label, emphasis, run: () => openGoalField(press.text) }

  return {
    label,
    emphasis,
    ...(outOn(GOAL_KEYS_ID) === null ? {} : { isOut: true }),
    run: by => pressRow({ action: press.action, id: GOAL_KEYS_ID }, by, { pending: null, kind }),
  }
}

/** Lists more of an open done fold's rows. */
const showStatusEarlier = (id: string) => dispatch([{ type: 'status-earlier', id }])

/** A row's depth, which the Status CSS reads to step the row in and to place its tree line. */
const depthStyle = (row: StatusRow) => ({ '--depth': row.depth })
const subjectsAttribute = (row: StatusRow) => {
  const subjects = seenSubjectIds(row)

  return subjects.length > 0 ? { [SUBJECTS_ATTRIBUTE]: subjects.join(' ') } : {}
}

/** A row's padding as the Status CSS reads it. */
export type RowPad = Record<string, string>

const px = (pt: number) => `${pt}px`

const isNotLeaving = (_row: StatusRow) => false

/**
 * Each row's padding: half the gap `statusGaps` sets above it and below it. A part also gets the padding of the rows
 * beside it, which the space above and below its rule counts. Those are the nearest rows that stay, so the part's space
 * takes its new size as a row beside it starts to leave.
 */
export function rowPads(rows: StatusRow[], pads = statusRowPads(rows), isLeaving = isNotLeaving): RowPad[] {
  const nearest = (n: number, step: number) => {
    let k = n + step
    for (let row = rows[k]; row !== undefined && isLeaving(row); row = rows[k]) k += step
    return pads[k]
  }

  return pads.map((p, n) => {
    const own = { '--status-row-pad': px(p.above), '--status-row-pad-below': px(p.below) }
    const above = nearest(n, -1)
    const below = nearest(n, 1)
    if (rows[n]?.kind !== 'part') return own

    return {
      ...own,
      ...(above ? { '--row-above-pad': px(above.below) } : {}),
      ...(below ? { '--row-below-pad': px(below.above) } : {}),
    }
  })
}

/**
 * The padding the list's first row draws above it, which the list's own top padding cancels: none for a part, which
 * cancels its own in CSS. A row that leaves from the top does not count, so the list's space takes the size it will
 * have once that row is gone.
 */
export function firstRowPad(rows: StatusRow[], pads: { above: number }[], isLeaving = isNotLeaving): number {
  const first = Math.max(
    0,
    rows.findIndex(r => !isLeaving(r)),
  )

  return rows[first]?.kind === 'part' ? 0 : (pads[first]?.above ?? 0)
}

/**
 * A subject's tree line runs down while its rows show, and while they leave or enter as the person folds or opens it.
 * `under` is the motion keys of the rows drawn under it, which a done fold's rows, drawn with their list, leave out.
 */
function subjectConnector(row: Extract<StatusRow, { kind: 'subject' }>, under: string[] | undefined): string | null {
  if (!row.hasChildren && row.ask === null) return null
  if (under !== undefined && under.length > 0) return connectorClass(connectorMotion(under))

  return hasTreeDown(row, isParentFolded) ? '' : null
}

export function StatusLine({
  row,
  motion,
  under,
  pad,
}: {
  row: StatusRow
  motion?: string
  under?: string[]
  pad?: RowPad | undefined
}) {
  const drawnFolded = useContext(FoldedRows)
  const rowStyle = { ...depthStyle(row), ...pad }
  if (row.kind === 'subject') {
    const connector = subjectConnector(row, under)
    const merged = row.merged

    return (
      <div
        class={['row', connector === null ? '' : 'has-children', connector ?? ''].filter(Boolean).join(' ')}
        style={rowStyle}
        {...{ [SUBJECTS_ATTRIBUTE]: row.id }}
        {...lineMotion(motion)}
      >
        <span class={markClassOf(row.tone, row.isRunning)} ref={row.isRunning ? pulseInStep : undefined}>
          <MarkGlyph text={row.mark} />
        </span>
        <div class="content tight">
          <ParentName id={row.id} foldCount={row.foldCount} class={nameClassOf(row, 'plain')}>
            <NameLine name={row.name} stall={row.stall} chevron={chevronOf(row)} />
          </ParentName>
          {row.text ? (
            <div class={`${textLevelOf(row)} clamp`} style={{ '--lines': STATUS_TEXT_LINES }}>
              {row.text}
            </div>
          ) : null}
          {merged ? (
            <div
              class="outcome muted clamp"
              style={{ '--lines': STATUS_TEXT_LINES }}
              ref={el => fitMergedLine(el, merged)}
            />
          ) : null}
          {row.was ? <WasLine was={row.was} /> : null}
        </div>
      </div>
    )
  }
  if (row.kind === 'ask')
    return (
      <div class={row.branch ? `row child branch-${row.branch}` : 'row'} style={rowStyle} {...lineMotion(motion)}>
        <span class={markClassOf(row.tone, false)}>
          <MarkGlyph text={row.mark} />
        </span>
        <div class="content tight">
          <div class={`tone-${row.tone} clamp`} style={{ '--lines': STATUS_TEXT_LINES }}>
            {row.text}
          </div>
          <Keys keys={statusKeyPlan(row)} />
        </div>
      </div>
    )
  if (row.kind === 'child')
    return (
      <div class={row.branch ? `row child branch-${row.branch}` : 'row'} style={rowStyle} {...lineMotion(motion)}>
        <span class={markClassOf(row.tone, row.isRunning)} ref={row.isRunning ? pulseInStep : undefined}>
          <MarkGlyph text={row.mark} />
        </span>
        <div class="content tight">
          <div class={nameClassOf(row, 'muted')}>
            <NameLine name={row.name} stall={null} />
          </div>
          {row.text ? (
            <div class={`${textLevelOf(row)} clamp`} style={{ '--lines': STATUS_TEXT_LINES }}>
              {row.text}
            </div>
          ) : null}
        </div>
      </div>
    )
  if (row.kind === 'earlier')
    return (
      <div class="row" style={rowStyle} {...lineMotion(motion)}>
        <span class="mark" />
        <div class="content tight">
          <button type="button" class="earlier" onClick={() => showStatusEarlier(row.foldId)}>
            {row.text}
          </button>
        </div>
      </div>
    )
  if (row.kind === 'more')
    return (
      <div class={row.branch ? `row child branch-${row.branch}` : 'row'} style={rowStyle} {...lineMotion(motion)}>
        <span class="mark" />
        <div class="content tight muted">{row.text}</div>
      </div>
    )
  if (row.kind === 'done-fold' || row.kind === 'counts') {
    const isUnfolded = tabState.ui.statusUnfolded.includes(row.id)
    const fold = foldMotion(row.id)
    const folded = drawnFolded[row.id]
    const isTakenByMilestone = drawnFolded[milestoneFoldKey(row.id)] !== undefined
    const chevron = <Icon name={isUnfolded ? 'down' : 'right'} />
    const doneWords = row.kind === 'done-fold' ? row.text.split(' ') : []

    return (
      <div class="fold-block" style={pad} {...lineMotion(motion)}>
        <div class="row fold-row" style={rowStyle} {...subjectsAttribute(row)}>
          <button
            type="button"
            class="fold"
            data-fold={fold}
            onClick={e => clickFold(e, isUnfolded, () => toggleStatusFold(row.id))}
          >
            {row.kind === 'counts' ? (
              row.counts.map((c, n) => {
                const isLast = n === row.counts.length - 1
                const unit = (
                  <>
                    <span class={markClassOf(c.tone, false)}>
                      <MarkGlyph text={c.mark} />
                    </span>
                    {countWords(c)}
                    {isLast ? chevron : null}
                  </>
                )

                return (
                  <span key={n}>
                    {n === 0 ? COUNTS_LABEL : null}
                    <span class={isLast ? 'fold-end' : undefined}>{unit}</span>
                    {isLast ? null : COUNTS_GAP}
                  </span>
                )
              })
            ) : (
              <>
                {doneWords.slice(0, -1).join(' ')}
                {doneWords.length > 1 ? ' ' : null}
                <span class="fold-end">
                  {doneWords.at(-1)}
                  {chevron}
                </span>
              </>
            )}
          </button>
        </div>
        {folded ? (
          <div class="fold-rows" data-motion={isTakenByMilestone ? `closed-${fold}-taken` : `closed-${fold}`}>
            <FoldRows rows={folded} />
          </div>
        ) : null}
      </div>
    )
  }
  if (row.kind === 'part')
    return (
      <div class="row part-line" style={pad} {...lineMotion(motion)}>
        <div class={row.isTitle ? 'part-rule part-title' : 'part-rule'}>{row.text}</div>
        {row.description ? <div class="muted part-description">{row.description}</div> : null}
      </div>
    )
  return (
    <div class="row" style={rowStyle} {...subjectsAttribute(row)} {...lineMotion(motion)}>
      <span class={markClassOf(row.tone, false)}>
        <MarkGlyph text={row.mark} />
      </span>
      <div class={`content tight ${nameClassOf(row, 'muted')}`}>{row.text}</div>
    </div>
  )
}

/** The rows a done fold opens to, each padded by its neighbors once the rows that leave have gone. */
function FoldRows({ rows }: { rows: StatusRow[] }) {
  const isLeaving = isLeavingLine(foldedRowMotion)
  const pads = rowPads(rows, padsWithoutLeaving(rows, isLeaving, statusRowPads), isLeaving)

  return (
    <>
      {rows.map((r, n) => (
        <StatusLine
          key={r.id}
          row={r}
          motion={foldedRowMotion(r.id)}
          under={rowsUnder(rows, n, foldedRowMotion)}
          pad={pads[n]}
        />
      ))}
    </>
  )
}

export function Keys({ keys }: { keys: StatusKey[] }) {
  return keys.length > 0 ? (
    <RowActions keys={keys.map(statusKey)} more={[]} reply={null} isBlocked={() => false} />
  ) : null
}
