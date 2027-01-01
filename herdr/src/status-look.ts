import { HERDR_FORMAT } from '../../core/remote/herdr'
import { PANEL_LABEL } from '../../core/remote/herdr-labels'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import { LOOK_MIN_MS } from '../../core/domain/status-children'
import type { ReportedLook } from '../../core/domain/status-children'
import type { StepsPage } from '../../core/view/steps-left'
import { seenByLine } from '../../core/view/steps-rows'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import type { ListInput } from '../../core/view/timing'
import type { SessionView } from '../../core/view/session-view'
import type { Block } from './blocks'
import type { ReadSession } from '../../core/remote/herdr-read'
import { titleId } from './heights'
import type { Heights } from './heights'
import { padOf, spacesOf } from './paint-gaps'
import { LINE_HEIGHT } from './paint-theme'
import { newPressId, pressPath } from './press-file'
import { addressOn, machineOf } from './machine'
import type { QueueIo } from './queue-io'
import type { Place } from './place'

/** How often the look checks whether its Status is on screen. A look ends at the last check that found it shown. */
export const LOOK_TICK_MS = 1_000
/** How often the look reads its session again when no folder change came, and how long it waits to watch again. */
export const REREAD_MS = 10_000

/** How often the look reads a session on another machine, where Herdr cannot watch its folder. */
export const REMOTE_REREAD_MS = 2_000
/** Ages read in minutes, so the look draws again each minute. */
export const AGE_TICK_MS = 60_000

/** A check this long after the last one ends the look at the last one, as when the Mac slept with the Status shown. */
const LOOK_GAP_MS = 3 * LOOK_TICK_MS

/**
 * The look's own pane: `knownPane`, the one its props lead to, else the tab's one inbox pane, else, among several, the
 * one the `inbox.panel` label names on the terminal the look follows. A panel opened with no props has no known pane.
 * A panel split beside a terminal takes no pane by guess, since the tab's one inbox pane may be another panel's: until
 * the host labels that terminal it has none, and after that it keeps the pane it had, `current`, while that is open.
 */
export function ownPaneId(
  knownPane: string | undefined,
  panes: readonly { pane: string; tab: string; mod?: string | null }[],
  tab: string,
  terminals: readonly { address: string; labels?: Record<string, string> | null }[],
  followed: string | null,
  { isBeside, current }: { isBeside: boolean; current: string | undefined },
): string | undefined {
  if (knownPane) return knownPane
  if (isBeside) return panes.some(p => p.pane === current && p.mod === 'inbox') ? current : undefined
  const inboxPanes = panes.filter(p => p.tab === tab && p.mod === 'inbox').map(p => p.pane)
  if (inboxPanes.length === 1) return inboxPanes[0]
  const labelled = terminals.find(t => t.address === followed)?.labels?.[PANEL_LABEL]
  const pane = followed !== null && labelled !== undefined ? addressOn(machineOf(followed), labelled) : undefined
  return pane !== undefined && inboxPanes.includes(pane) ? pane : undefined
}

/**
 * Whether the Herdr app shows the look's pane: it has a window and that window has focus, the pane's tab is the tab
 * its shown space shows, and no other pane in that tab is zoomed. The app does not say whether a window that lost focus is still in view.
 */
export function isPaneShown(
  paneId: string | undefined,
  panes: readonly { pane: string; tab: string; zoomed: boolean }[],
  spaces: readonly { active: boolean; tabs: readonly { id: string; active: boolean; zoomed: boolean }[] }[],
  window: { active: boolean } | null,
  tabId?: string | null,
): boolean {
  const own = panes.find(p => p.pane === paneId)
  const isTabShown = window?.active === true && isTabInFront(paneId, panes, spaces, tabId)
  const isTabZoomed = spaces.some(s => s.active && s.tabs.some(t => t.id === own?.tab && t.zoomed))

  return isTabShown && (own === undefined || !isTabZoomed || own.zoomed)
}

/** Whether the look's tab is the one its app shows, whichever pane is zoomed. An overlay is drawn over a zoomed pane. */
export function isTabInFront(
  paneId: string | undefined,
  panes: readonly { pane: string; tab: string }[],
  spaces: readonly { active: boolean; tabs: readonly { id: string; active: boolean }[] }[],
  tabId?: string | null,
): boolean {
  const ownTab = paneId === undefined ? tabId : panes.find(p => p.pane === paneId)?.tab

  return spaces.some(s => s.active && s.tabs.some(t => t.id === ownTab && t.active))
}

/**
 * The Status rows as the list lays them out at rest: each row's first line, from the list's first block, with the
 * subjects and delegates it stands for, by id, or the choice it is the line of, and the height of all the blocks.
 * `room` is the list's height between its edge fades.
 */
type StatusPlaced = { rows: { top: number; work: string[]; choiceId?: string }[]; height: number; room: number }

/** A block's height at rest, where a choice's line measures only its title. */
function restingHeightOf(b: Block, heightOf: (id: string) => number | undefined): number | undefined {
  if (b.kind !== 'choice') return heightOf(b.id)
  const title = heightOf(titleId(b.id))

  return title === undefined ? undefined : title + 2 * padOf(b)
}

/**
 * Where each Status row sits in the list, from the heights the look measured. Null while a block has no measured
 * height, as before its first measure.
 */
export function statusPlaced(
  blocks: Block[],
  heightOf: (id: string) => number | undefined,
  page: StepsPage,
  room: number,
): StatusPlaced | null {
  const work = seenByLine(page)
  const rows: StatusPlaced['rows'] = []
  let y = 0
  for (const { block, above } of spacesOf(blocks, () => false)) {
    const height = restingHeightOf(block, heightOf)
    if (height === undefined) return null
    y += above
    const ids = work.get(block.id) ?? []
    if (ids.length > 0) rows.push({ top: y + padOf(block), work: ids })
    if (block.kind === 'choice') rows.push({ top: y + padOf(block), work: [], choiceId: block.choiceId })
    y += height
  }

  return { rows, height: y, room }
}

const rowsInView = ({ rows, room }: StatusPlaced, scrollY: number) =>
  rows.filter(r => r.top >= scrollY && r.top - scrollY + LINE_HEIGHT <= room)

/** The subjects and delegates whose row's first line lies between the edge fades with the list scrolled `scrollY` down. */
export const inViewAt = (placed: StatusPlaced, scrollY: number): string[] =>
  rowsInView(placed, scrollY).flatMap(r => r.work)

/** Where a report on a session goes: the place its host publishes, and the terminal its file names. */
export type Host = { sessionId: string; place: Pick<Place, 'appHome'> & { io: LookIo }; terminal: string }

type LookIo = Pick<QueueIo, 'random' | 'write' | 'wake'>

/** Whether `a` and `b` are the same session. Two machines can each have a session of the same id. */
export const isSameHost = (a: Host | null, b: Host | null): boolean =>
  a !== null && b !== null && a.sessionId === b.sessionId && a.place === b.place

/** Writes `file` to the press folder of `host`, then wakes it on its terminal. */
export async function writeReport({ sessionId, place, terminal }: Host, file: HerdrFile): Promise<void> {
  const home = place.appHome()
  const path = pressPath(home, sessionId, file.id)
  const text = JSON.stringify(file)
  let failure = await place.io.write(path, text)
  // An ended look gets no periodic report. Only a definite refusal means the host could not have read it.
  if ('look' in file && typeof failure === 'string' && place.appHome() === home)
    failure = await place.io.write(path, text)
  if (failure === null) await place.io.wake(terminal, file.id)
}

/**
 * What the look drew last: the session whose Status it drew, when the host wrote the file it drew, and its rows' places
 * once they rest, else null.
 */
export type StatusDrawn = Host & { writtenAt: number; placed: StatusPlaced | null }

/**
 * What a draw drew of the Status of the session `entry`, from its file `read`, or null when it drew no Status. The rows' places count
 * only from a draw at rest in a list `room` high, and `room` is null otherwise.
 */
export function statusDrawn(
  entry: Pick<Host, 'sessionId' | 'place'> | null,
  read: Extract<ReadSession, { is: 'read' }> | null,
  view: SessionView,
  blocks: Block[],
  heights: Heights,
  room: number | null,
): StatusDrawn | null {
  if (entry === null || read === null) return null
  const placed = room === null ? null : statusPlaced(blocks, k => heights.get(k), view.steps, room)

  const { sessionId, place } = entry
  const { terminal, writtenAt } = read.envelope

  return { sessionId, place, terminal, writtenAt, placed }
}

function samePlaces(a: StatusPlaced | null, b: StatusPlaced | null): boolean {
  if (a === b) return true
  if (!a || !b || a.height !== b.height || a.room !== b.room || a.rows.length !== b.rows.length) return false
  return a.rows.every((row, i) => {
    const other = b.rows[i]
    return (
      other !== undefined &&
      row.top === other.top &&
      row.choiceId === other.choiceId &&
      row.work.length === other.work.length &&
      row.work.every((id, j) => id === other.work[j])
    )
  })
}

/** A look at a session's Status that ended, for its host. */
type EndedLook = { host: Host; look: ReportedLook }

type Run = {
  host: Host
  startedAt: number
  lastShownAt: number
  drawnWrittenAt: number
  shown: Record<string, number>
  listInput: ListInput | null
}

/**
 * The look at the Status under way. Each draw says what it drew. Each check says whether the pane is shown, notes the
 * rows between the edge fades at the list's scroll then, once the drawn rows have rested a spring's settle time, and
 * ends the look when the Status is no longer shown. A row counts as shown when the host wrote the file the look drew, at the latest, so a subject that
 * changed after that write does not count as seen before the look draws the change.
 */
export class StatusLook {
  private drawn: StatusDrawn | null = null
  private restsFrom = 0
  private run: Run | null = null
  /** The choices whose own lines showed long enough to count, by session, until a look at it ends. */
  private readonly listed = new Map<string, string[]>()

  drew(drawn: StatusDrawn | null, now: number): void {
    if (!isSameHost(drawn, this.drawn) || !samePlaces(drawn?.placed ?? null, this.drawn?.placed ?? null))
      this.restsFrom = now
    this.drawn = drawn
  }

  /**
   * The choices whose own line lies between the edge fades with the list scrolled `scrollY` down: none while the pane is
   * not shown, and null while the drawn rows have not rested.
   */
  choicesInView(isPaneShown: boolean, now: number, scrollY = 0): string[] | null {
    if (!isPaneShown || this.drawn === null) return []
    const { placed } = this.drawn
    if (placed === null || !this.isAtRest(now)) return null

    return rowsInView(placed, scrollY).flatMap(r => r.choiceId ?? [])
  }

  private isAtRest(now: number): boolean {
    return now - this.restsFrom >= HEIGHT_SETTLE_MS
  }

  /** Has the next look at session `sessionId` that ends say that the person saw the choices `ids`. */
  choicesListed(sessionId: string, ids: readonly string[]): void {
    this.listed.set(sessionId, [...(this.listed.get(sessionId) ?? []), ...ids])
  }

  /**
   * The look that ended at this check, if it showed the Status for `LOOK_MIN_MS`. `scrollY` is how far the Status is
   * scrolled, and `listInput` the person's use of it.
   */
  check(isPaneShown: boolean, now: number, scrollY = 0, listInput: ListInput | null = null): EndedLook | null {
    const d = isPaneShown ? this.drawn : null
    const run = this.run
    const goesOn = d !== null && run !== null && isSameHost(run.host, d) && now - run.lastShownAt <= LOOK_GAP_MS
    const ended = run && !goesOn ? this.lookOf(run) : null
    if (!goesOn)
      this.run = d && {
        host: { sessionId: d.sessionId, place: d.place, terminal: d.terminal },
        startedAt: now,
        lastShownAt: now,
        drawnWrittenAt: d.writtenAt,
        shown: {},
        listInput,
      }
    if (this.run && d) {
      this.run.lastShownAt = now
      this.run.drawnWrittenAt = d.writtenAt
      this.run.listInput = listInput
      const shownAt = Math.min(now, d.writtenAt)
      for (const id of d.placed && this.isAtRest(now) ? inViewAt(d.placed, scrollY) : []) this.run.shown[id] = shownAt
    }

    return ended
  }

  private lookOf({ host, startedAt, lastShownAt, drawnWrittenAt, shown, listInput }: Run): EndedLook | null {
    if (lastShownAt - startedAt < LOOK_MIN_MS) return null
    for (const id of this.listed.get(host.sessionId) ?? []) shown[id] = lastShownAt
    this.listed.delete(host.sessionId)

    return { host, look: { startedAt, endedAt: lastShownAt, shown, drawnWrittenAt, ...(listInput && { listInput }) } }
  }
}

export function writeLook({ host, look }: EndedLook): Promise<void> {
  return writeReport(host, { format: HERDR_FORMAT, id: newPressId(look.endedAt, host.place.io.random()), look })
}
