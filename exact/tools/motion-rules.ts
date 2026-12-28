import { PRESS_GUARD_MS } from '../../core/view/timing'
import { stepRow, isMoving, moveMs, ENTER_FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { shownGroups } from '../../core/view/shown-groups'
import type { RowState, RowTrack, RowTarget } from '../../core/view/row-motion'
import { recordRows } from '../../core/view/arrivals'
import type { advanceMotion as AdvanceMotion } from '../client-shared'

const isGuarded = (openedAt: number, now: number) => openedAt > 0 && now - openedAt < PRESS_GUARD_MS

type Frame = ReturnType<typeof AdvanceMotion>
type Visual = Frame['asks'][number]['rows'][number]

type Drawn = Pick<Visual, 'phase' | 'since' | 'hasPanel' | 'target'>

const trackOf = (row: Drawn): RowTrack => ({
  state: row.phase as RowState,
  since: row.since,
  hasOpenForm: row.hasPanel,
  ...(row.phase === 'entering' && isSettledForm(row.target) ? { entersSettled: true as const } : {}),
})

const isSettledForm = (target: string) => target === 'settled' || target === 'undoing'

/** Whether a row stops drawing its open or its settled form, which then fades out in place. */
const leavesForm = (before: Drawn, target: RowTarget) =>
  (before.target === 'open' && target !== 'open') || (isSettledForm(before.target) && !isSettledForm(target))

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
  const stepEntry = <T extends { id: string; version: string }, V extends Drawn & { waits: boolean }>(
    row: T,
    prior: V | undefined,
    target: Exclude<RowTarget, 'gone'>,
    added: boolean,
  ) => {
    const track = stepRow(prior && trackOf(prior), target, now, added, reduced)
    if (!track) return null
    if (prior && leavesForm(prior, target)) isLeaving = true
    const note = feedbackFor(row.id, row.version)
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
    const drawn = groups.map(group => {
      const rows: Visual[] = []
      for (const row of group.rows) {
        const prior = oldById.get(row.id)
        const undoing =
          pendingRow === row.id && row.actions.some(action => action.key === pendingKey && action.command === 'undo')
        const target =
          row.state === 'settled' ? (undoing ? 'undoing' : 'settled') : selected === row.id ? 'open' : 'closed'
        const stepped = stepEntry(row, prior, target, recorded.added.rows.includes(row.id))
        if (stepped) rows.push(stepped)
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
  const prs: Frame['prs'] = []
  for (const row of inbox.prLines) {
    const prior = oldPrs.find(old => old.id === row.id)
    const selectable = row.kind === 'thread' || row.kind === 'check'
    const target = !selectable || selectedPr === row.id ? 'open' : 'closed'
    const stepped = stepEntry(row, prior, target, sameSession && !oldPrIds.has(row.id))
    if (stepped) prs.push(stepped)
  }
  const heldUntil = isLeaving && !reduced ? now + LEAVE_FADE_MS : sameSession ? before.heldUntil : 0
  const holds = !reduced && now < heldUntil
  const rows = [...asks.flatMap(g => g.rows), ...finds.flatMap(g => g.rows), ...prs]
  for (const row of rows) if (row.since === now) row.waits = holds
  const deadlines = rows.flatMap(row => [
    ...(isMoving(row.phase as RowState) ? [row.since + moveMs(trackOf(row))] : []),
    ...(row.guarded ? [row.since + PRESS_GUARD_MS] : []),
  ])
  if (holds) deadlines.push(heldUntil)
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
