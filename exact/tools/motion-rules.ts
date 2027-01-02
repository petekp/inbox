import { PRESS_GUARD_MS } from '../../core/view/timing'
import { stepRow, isMoving, moveMs, titleChange, ENTER_FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { shownGroups } from '../../core/view/shown-groups'
import type { RowState, RowTrack, RowTarget } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { recordRows } from '../../core/view/arrivals'
import { crossingPrLines, crossingRows } from './crossing-rows'
import type { advanceMotion as AdvanceMotion } from '../client-shared'

/** How long a panel waits for its space. By half its time, the curve every move runs on has covered 96% of its way. */
export const SPACE_OPEN_MS = HEIGHT_SPRING.response / 2

const isGuarded = (openedAt: number, now: number) => openedAt > 0 && now - openedAt < PRESS_GUARD_MS

type Frame = ReturnType<typeof AdvanceMotion>
type Visual = Frame['asks'][number]['rows'][number]

type PrLine = Frame['prs'][number]['row']

type Drawn = Pick<Visual, 'phase' | 'since' | 'hasPanel' | 'target'>

const trackOf = (row: Drawn): RowTrack => ({
  state: row.phase as RowState,
  since: row.since,
  hasOpenForm: row.hasPanel,
  ...(row.phase === 'entering' && isSettledForm(row.target) ? { entersSettled: true as const } : {}),
})

/** How long an opening row's panel waits for its space, and for what leaves first when the row `waits`. */
export const panelWaitMs = (waits: boolean) => SPACE_OPEN_MS + (waits ? LEAVE_FADE_MS : 0)

/**
 * Whether an opening row shows nothing of its open form yet, so closing the row leaves nothing to fade out. A row that
 * turned a close back shows its title's lower lines while its panel still waits.
 */
const isOpenFormUnseen = (before: TitleMove, now: number) =>
  before.phase === 'opening' && !before.fromWhole && now - before.since < panelWaitMs(before.waits)

/** Whether a row that Undo brought back shows nothing of its new form yet, so a close now still leaves the settled form. */
const isReturnUnseen = (before: Visual, now: number) =>
  before.leavesSettled && before.phase === 'opening' && now - before.since < panelWaitMs(before.waits)

type TitleMove = Drawn & { waits: boolean; fromWhole: boolean; fromAged: boolean; row: { age: string; state?: string } }

/** Whether a moving row's title still draws the form it leaves (`titleChange`). */
function drawsTitleLeft({ phase, since, waits }: TitleMove, now: number): boolean {
  const isOpening = phase === 'opening'
  const isMovingTitle = isOpening || phase === 'closing' || phase === 'settling'

  return isMovingTitle && now - since < titleChange(isOpening, panelWaitMs(waits)).upperAt
}

/** Whether a row keeps the room of an age beside its title. A settled row keeps it and draws no age. */
const hasAgeRoom = (row: { age: string; state?: string }) => row.age !== '' || row.state === 'settled'

/** The form a row's title draws now: whole or closed, and at the width beside an age or without one. */
const titleShown = (row: TitleMove, now: number) => ({
  fromWhole: drawsTitleLeft(row, now) ? row.fromWhole : row.target === 'open',
  fromAged: drawsTitleLeft(row, now) ? row.fromAged : hasAgeRoom(row.row),
})

const isSettledForm = (target: string) => target === 'settled' || target === 'undoing'

/** Whether a row stops drawing its open or its settled form, which then fades out in place. */
const leavesForm = (before: Drawn, target: RowTarget) =>
  (before.target === 'open' && target !== 'open') || (isSettledForm(before.target) && !isSettledForm(target))

/** Whether a settled row that stays stops offering Undo, whose line then fades out before its space closes. */
const losesUndo = (before: Visual['row'], row: Visual['row']) =>
  before.state === 'settled' && row.state === 'settled' && before.shownActions.length > 0 && !row.shownActions.length

/** Whether an open row that stays open draws fewer buttons, as when its Try again goes. */
const losesButton = (before: Pick<Visual, 'target' | 'row'>, now: Pick<Visual, 'target' | 'row'>) =>
  before.target === 'open' && now.target === 'open' && now.row.shownActions.length < before.row.shownActions.length

/** Each line with the pull request it is drawn under, whose own line comes first. */
const linesByPr = (lines: { row: PrLine; form: string }[]) => {
  let group = ''
  return lines.map(({ row, form }) => {
    if (row.kind === 'block') group = row.id
    return { id: row.id, group, form }
  })
}

export const advanceMotion: typeof AdvanceMotion = ([
  signature,
  inbox,
  selectedAsk,
  selectedFind,
  selectedPr,
  pendingRow,
  pendingKey,
  before,
  now,
  reduced,
  feedbacks = [],
]) => {
  const feedbackFor = (id: string, version: string) =>
    feedbacks.find(entry => entry.row === id && entry.version === version)
  const sameSession = before.session === inbox.key
  let isLeaving = false
  const stepEntry = <T extends { id: string; version: string; age: string; state?: string }, V extends TitleMove>(
    row: T,
    prior: V | undefined,
    target: Exclude<RowTarget, 'gone'>,
    added: boolean,
  ) => {
    const track = stepRow(prior && trackOf(prior), target, now, added, reduced)
    if (!track) return null
    if (prior && leavesForm(prior, target) && !isOpenFormUnseen(prior, now)) isLeaving = true
    const note = feedbackFor(row.id, row.version)
    const isSameMove = prior?.since === track.since && prior.phase === track.state
    const titleLeft = isSameMove
      ? { fromWhole: prior.fromWhole, fromAged: prior.fromAged }
      : prior
        ? titleShown(prior, now)
        : { fromWhole: false, fromAged: hasAgeRoom(row) }
    return {
      guarded: !reduced && isMoving(track.state) && isGuarded(track.since, now),
      id: row.id,
      row,
      phase: track.state,
      since: track.since,
      hasPanel: track.hasOpenForm,
      target,
      arriving: track.state === 'entering',
      waits: prior?.since === track.since && prior.waits,
      ...titleLeft,
      isSending: pendingRow === row.id,
      localText: note?.text ?? '',
      localFailed: note?.failed ?? false,
    }
  }
  const draw = (groups: typeof inbox.askGroups, previous: Frame['asks'], selected: string): Frame['asks'] => {
    const oldGroups = sameSession ? previous : []
    const beforeRows = oldGroups.flatMap(group => group.rows)
    const currentIds = groups.flatMap(group => group.rows.map(row => row.id))
    const recorded = recordRows(sameSession ? { rows: new Set(beforeRows.map(row => row.id)) } : {}, {
      rows: currentIds,
    })
    const oldById = new Map(beforeRows.map(row => [row.id, row]))
    const targetOf = (row: Visual['row']) => {
      if (row.state !== 'settled') return selected === row.id ? 'open' : 'closed'
      const isUndoing =
        pendingRow === row.id && row.actions.some(action => action.key === pendingKey && action.command === 'undo')
      return isUndoing ? 'undoing' : 'settled'
    }
    const crossing = crossingRows(
      oldGroups.flatMap(group => group.rows.map(row => ({ id: row.id, group: group.id, form: row.target }))),
      groups.flatMap(group => group.rows.map(row => ({ id: row.id, group: group.id, form: targetOf(row) }))),
    )
    if (crossing.size) isLeaving = true
    const drawn = groups.map(group => {
      const rows: Visual[] = []
      for (const row of group.rows) {
        const prior = oldById.get(row.id)
        const isCrossing = !reduced && crossing.has(row.id)
        const stepped = stepEntry(
          row,
          isCrossing ? undefined : prior,
          targetOf(row),
          isCrossing || recorded.added.rows.includes(row.id),
        )
        const wasSettled = prior !== undefined && (isSettledForm(prior.target) || isReturnUnseen(prior, now))
        const leavesSettled = prior?.since === stepped?.since ? prior?.leavesSettled === true : wasSettled
        if (prior && losesUndo(prior.row, row)) isLeaving = true
        if (prior && stepped && losesButton(prior, stepped)) isLeaving = true
        if (stepped) rows.push({ ...stepped, leavesSettled, place: (prior?.place ?? 0) + (isCrossing ? 1 : 0) })
      }
      const { id, title, mark, tone, color, count, actions, result } = group
      return { id, title, mark, tone, color, count, actions, result, rows }
    })

    const shown = shownGroups(drawn, group => group.rows.length + group.result.length)
    const isGone = (old: { id: string }, still: { id: string }[]) => !still.some(entry => entry.id === old.id)
    if (oldGroups.some(old => isGone(old, shown)) || beforeRows.some(old => !currentIds.includes(old.id)))
      isLeaving = true

    return shown
  }
  const asks = draw(inbox.askGroups, before.asks, selectedAsk)
  const finds = draw(inbox.findingGroups, before.finds, selectedFind)
  const oldPrs = sameSession ? before.prs : []
  const prIds = new Set(inbox.prLines.map(row => row.id))
  const oldPrIds = new Set(oldPrs.map(row => row.id))
  if (oldPrs.some(old => !prIds.has(old.id))) isLeaving = true
  const targetOfLine = (row: PrLine) => {
    const selectable = row.kind === 'thread' || row.kind === 'check'
    return !selectable || selectedPr === row.id ? 'open' : 'closed'
  }
  const crossing = crossingPrLines(
    linesByPr(oldPrs.map(old => ({ row: old.row, form: old.target }))),
    linesByPr(inbox.prLines.map(row => ({ row, form: targetOfLine(row) }))),
  )
  if (crossing.size) isLeaving = true
  const prs: Frame['prs'] = []
  for (const row of inbox.prLines) {
    const prior = oldPrs.find(old => old.id === row.id)
    const isCrossing = !reduced && crossing.has(row.id)
    const isNew = isCrossing || (sameSession && !oldPrIds.has(row.id))
    const stepped = stepEntry(row, isCrossing ? undefined : prior, targetOfLine(row), isNew)
    if (stepped) prs.push({ ...stepped, place: (prior?.place ?? 0) + (isCrossing ? 1 : 0) })
  }
  const heldUntil = isLeaving && !reduced ? now + LEAVE_FADE_MS : sameSession ? before.heldUntil : 0
  const rows = [...asks.flatMap(g => g.rows), ...finds.flatMap(g => g.rows), ...prs]
  const deadlines = rows.flatMap(row => [
    ...(isMoving(row.phase as RowState) ? [row.since + moveMs(trackOf(row))] : []),
    ...(row.guarded ? [row.since + PRESS_GUARD_MS] : []),
  ])
  // Ending the hold redraws every row, so it ends along with the moves it began, unless a new move needs none.
  const isMoveNew = rows.some(row => row.since === now && isMoving(row.phase as RowState))
  const holdsOn = sameSession && before.holds && !isMoveNew && deadlines.length > 0
  const holds = !reduced && (now < heldUntil || holdsOn)
  for (const row of rows) if (row.since === now) row.waits = holds
  if (holds && !deadlines.length) deadlines.push(heldUntil)
  const emptyTextIn = heldUntil + 2 * ENTER_FADE_MS
  const isEmptied = (groups: Frame['asks'], previous: Frame['asks'], wasEmptied: boolean) =>
    sameSession && !groups.length && now < emptyTextIn && (previous.length > 0 || wasEmptied)
  const asksEmptied = isEmptied(asks, before.asks, before.asksEmptied)
  const findsEmptied = isEmptied(finds, before.finds, before.findsEmptied)
  if (asksEmptied || findsEmptied) deadlines.push(emptyTextIn)
  return {
    session: inbox.key,
    signature,
    asks,
    finds,
    prs,
    holds,
    heldUntil,
    asksEmptied,
    findsEmptied,
    deadline: deadlines.length ? Math.min(...deadlines) : 0,
  }
}
