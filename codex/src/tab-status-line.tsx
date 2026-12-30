import { useContext } from 'preact/hooks'
import { prParts } from '../../core/view/pr-line-parts'
import { GOAL_KEYS_ID, statusKeyPlan } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import { STATUS_TEXT_LINES } from '../../core/view/status-page'
import { mergedLine, textLevelOf } from '../../core/view/status-page-parts'
import { Icon, RowActions } from './row-actions'
import { clickFold, foldMotion, toggleStatusFold } from './tab-fold-all'
import { connectorOf, lineMotion, rowsUnder } from './tab-line-steps'
import { foldedRowMotion } from './tab-motion-keys'
import { markClassOf, MarkGlyph, pulseInStep } from './tab-parts'
import { outOn } from './tab-press'
import { WORK_ATTRIBUTE } from './tab-shown'
import { drawnRows, tabState } from './tab-state'
import type { Key } from './tab-state'
import { NameLine, nameClassOf, WasLine } from './tab-status-name'
import { listPads, rowPads } from './tab-status-pads'
import type { RowPad } from './tab-status-pads'
import { NumberedLine, OtherPrsLine, PrPartLines } from './tab-status-pr'
import { StepLine } from './tab-status-step'
import type { StatusListRow } from './tab-status-steps'
import { dispatch, pressRow } from './tab-ui'
import { DrawnRows } from './tab-work-fold-steps'

let measuring: CanvasRenderingContext2D | null | undefined

/** Writes a subject's merged line into `el`, cut at a phrase to the one line `el` has room for. */
function fitMergedLine(el: HTMLElement | null, merged: string) {
  if (!el) return
  measuring ??= document.createElement('canvas').getContext('2d')
  const measure = measuring
  if (measure) measure.font = getComputedStyle(el).font
  el.textContent = mergedLine(merged, text => !measure || measure.measureText(text).width <= el.clientWidth)
}

/** Opens the goal's field with `text` in it. */
const openGoalField = (text: string) => dispatch([{ type: 'open-field', id: GOAL_KEYS_ID, seed: text }])

/** A Status key as a tab key. The goal's buttons draw out while a press on the goal is on its way. */
function statusKey({ press, label, emphasis, kind, isOut }: StatusKey): Key {
  if (press.action === 'show-row')
    return { label, emphasis, run: by => dispatch([{ type: 'show-row', tab: press.tab, id: press.id, by }]) }
  if (press.action === 'type-goal') return { label, emphasis, run: () => openGoalField(press.text) }
  if (press.action === 'type-choice')
    return { label, emphasis, run: () => dispatch([{ type: 'open-field', id: press.id }]) }
  if (press.action === 'undo')
    return {
      label,
      emphasis,
      ...(isOut || (press.id === GOAL_KEYS_ID && outOn(GOAL_KEYS_ID) !== null) ? { isOut: true } : {}),
      run: by => pressRow({ action: 'undo', id: press.id }, by, { pending: null, kind }),
    }
  if (press.action !== 'remove-goal' && press.action !== 'restore-goal' && press.action !== 'start-goal')
    throw new Error(`The Status page draws no button for ${press.action}`)

  return {
    label,
    emphasis,
    ...(outOn(GOAL_KEYS_ID) === null ? {} : { isOut: true }),
    run: by => pressRow({ ...press, id: GOAL_KEYS_ID }, by, { pending: null, kind }),
  }
}

/** A row's depth, which the Status CSS reads to step the row in and to place its tree line. */
const depthStyle = (row: StatusListRow) => ({ '--depth': row.depth })

/** A row of the page. `StepsPage` lists no `fold` and no `more` row, so neither draws. */
function StatusLine({
  row,
  motion,
  under,
  pad,
  isAboveFold,
}: {
  row: StatusListRow
  motion: string
  /** The motion keys of the rows drawn under it. */
  under: string[]
  pad: RowPad | undefined
  isAboveFold: boolean
}) {
  const { folded: drawnFolded, seen } = useContext(DrawnRows)
  const rowStyle = { ...depthStyle(row), ...pad }
  const isLeaving = drawnRows.get(motion)?.track.state === 'leaving'
  const work = isLeaving ? [] : (seen.get(row.id) ?? [])
  const workAttribute = work.length > 0 ? { [WORK_ATTRIBUTE]: work.join(' ') } : {}
  if (row.kind === 'subject' && row.step)
    return <StepLine step={row.step} under={under} style={rowStyle} {...workAttribute} {...lineMotion(motion)} />
  if (row.kind === 'subject' && row.otherPrs)
    return (
      <div class="row other-prs" style={rowStyle} {...lineMotion(motion)}>
        <span class="mark" />
        <div class="content tight">
          <OtherPrsLine {...row.otherPrs} />
        </div>
      </div>
    )
  if (row.kind === 'subject') {
    const connector = connectorOf(under)
    const merged = row.merged
    const { number, lines } = prParts(row.text, row.prs ?? [])

    return (
      <div
        class={['row', connector === null ? '' : 'has-children', connector ?? ''].filter(Boolean).join(' ')}
        style={rowStyle}
        {...workAttribute}
        {...lineMotion(motion)}
      >
        <span class={markClassOf(row.tone, row.isRunning)} ref={row.isRunning ? pulseInStep : undefined}>
          <MarkGlyph text={row.mark} />
        </span>
        <div class="content tight">
          <NumberedLine number={number}>
            <div class={nameClassOf(row, 'plain')}>
              <NameLine name={row.name} stall={row.stall} />
            </div>
          </NumberedLine>
          <PrPartLines lines={lines} level={textLevelOf(row)} />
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
  if (row.kind === 'ask' || row.kind === 'link') {
    const isUnderItsWork = row.branch !== null
    const askTone = isUnderItsWork ? `tone-${row.tone}` : ''

    return (
      <div class={row.branch ? `row child branch-${row.branch}` : 'row'} style={rowStyle} {...lineMotion(motion)}>
        <span class={markClassOf(row.tone, false)}>
          <MarkGlyph text={row.mark} />
        </span>
        <div class="content tight">
          <div class={row.kind === 'ask' ? askTone : 'muted'}>
            <NameLine name={row.text} stall={row.kind === 'link' ? row.state : null} />
          </div>
          {row.kind === 'ask' && row.from ? <div class="muted">{row.from}</div> : null}
          <Keys keys={statusKeyPlan(row)} />
        </div>
      </div>
    )
  }
  if (row.kind === 'child')
    return (
      <div
        class={row.branch ? `row child branch-${row.branch}` : 'row'}
        style={rowStyle}
        {...workAttribute}
        {...lineMotion(motion)}
      >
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
  if (row.kind === 'work-fold') {
    const isUnfolded = tabState.ui.statusUnfolded.includes(row.id)
    const fold = foldMotion(row.id)
    const folded = drawnFolded[row.id]
    const lastSpace = row.text.lastIndexOf(' ') + 1

    return (
      <div class="fold-block" style={pad} {...lineMotion(motion)}>
        <div class="row fold-row" style={rowStyle}>
          <button
            type="button"
            class="fold"
            data-fold={fold}
            data-turns={row.id}
            onClick={e => clickFold(e, isUnfolded, () => toggleStatusFold(row.id))}
          >
            {row.text.slice(0, lastSpace)}
            <span class="fold-end">
              {row.text.slice(lastSpace)}
              <Icon name={isUnfolded ? 'down' : 'right'} />
            </span>
          </button>
        </div>
        {folded ? (
          <div class="fold-rows" data-motion={`closed-${fold}`}>
            <StatusRows rows={folded} motionOf={foldedRowMotion(row.id)} isAboveFold={isAboveFold} />
          </div>
        ) : null}
      </div>
    )
  }
  if (row.kind === 'part')
    return (
      <div class="row part-line" style={pad} {...lineMotion(motion)}>
        <div class={row.text ? 'part-rule part-title' : 'part-rule'}>{row.text}</div>
      </div>
    )

  return null
}

/** A list of the page's rows, or the rows a fold opens to, each padded by its neighbors once the rows that leave have gone. */
export function StatusRows({
  rows,
  motionOf,
  isAboveFold = false,
}: {
  rows: StatusListRow[]
  motionOf: (id: string) => string
  /** Whether a fold follows the list. */
  isAboveFold?: boolean
}) {
  const pads = rowPads(rows, listPads(rows, motionOf, isAboveFold), motionOf)

  return (
    <>
      {rows.map((r, n) => (
        <StatusLine
          key={r.id}
          row={r}
          motion={motionOf(r.id)}
          under={rowsUnder(rows, n, motionOf)}
          pad={pads[n]}
          isAboveFold={rows[n + 1]?.kind === 'work-fold'}
        />
      ))}
    </>
  )
}

export function Keys({ keys }: { keys: StatusKey[] }) {
  return keys.length > 0 ? <RowActions keys={keys.map(statusKey)} more={[]} reply={null} /> : null
}
