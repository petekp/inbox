import { HERDR_FORMAT } from '../../core/remote/herdr'
import { PANEL_LABEL } from '../../core/remote/herdr-labels'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import { LOOK_MIN_MS } from '../../core/domain/status-children'
import type { ReportedLook } from '../../core/domain/status-children'
import { statusListRows } from '../../core/view/status-folds'
import { seenWorkIds } from '../../core/view/status-page'
import type { StatusPage } from '../../core/view/status-page'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import type { SessionView } from '../../core/view/session-view'
import type { Block } from './blocks'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { Heights } from './heights'
import { padOf, spacesOf } from './paint-gaps'
import { LINE_HEIGHT } from './paint-theme'
import { newPressId, pressPath } from './press-file'
import { addressOn, machineOf } from './machine'
import type { QueueIo } from './press-queue'

/** How often a pointer moving or scrolling over the list counts as list use, so a move does not run the controller per frame. */
export const LIST_INPUT_STEP_MS = 250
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
  const shownTabId = own?.tab ?? (paneId === undefined ? (tabId ?? undefined) : undefined)
  const tab = spaces.find(s => s.active)?.tabs.find(t => t.id === shownTabId)
  if (!own) return paneId === undefined && tabId != null && window?.active === true && tab?.active === true

  return window?.active === true && tab?.active === true && (!tab.zoomed || own.zoomed)
}

/**
 * The Status rows as the list lays them out at rest: each row's first line, from the list's first block, with the
 * subjects and delegates it stands for, by id, and the height of all the blocks. `room` is the list's height between its edge fades.
 */
type StatusPlaced = { rows: { top: number; work: string[] }[]; height: number; room: number }

/**
 * Where each Status row sits in the list, from the heights the look measured. Null while a block has no measured
 * height, as before its first measure.
 */
export function statusPlaced(
  blocks: Block[],
  heightOf: (id: string) => number | undefined,
  page: StatusPage,
  room: number,
): StatusPlaced | null {
  const standIns = (page.goal?.milestones ?? []).flatMap(m =>
    m.subject ? [[m.id, seenWorkIds(m.subject)] as const] : [],
  )
  const work = new Map([...statusListRows(page).map(r => [r.id, seenWorkIds(r)] as const), ...standIns])
  const rows: StatusPlaced['rows'] = []
  let y = 0
  for (const { block, above } of spacesOf(blocks, () => false)) {
    const height = heightOf(block.id)
    if (height === undefined) return null
    y += above
    const ids = work.get(block.id) ?? []
    if (ids.length > 0) rows.push({ top: y + padOf(block), work: ids })
    y += height
  }

  return { rows, height: y, room }
}

/** The subjects and delegates whose row's first line lies between the edge fades with the list scrolled `scrollY` down. */
export function inViewAt({ rows, room }: StatusPlaced, scrollY: number): string[] {
  return rows.filter(r => r.top >= scrollY && r.top - scrollY + LINE_HEIGHT <= room).flatMap(r => r.work)
}

/**
 * What the look drew last: the session whose Status it drew, when the host wrote the file it drew, and its rows' places
 * once they rest, else null.
 */
export type StatusDrawn = { sessionId: string; terminal: string; writtenAt: number; placed: StatusPlaced | null }

/**
 * What a draw drew of the Status, from the session it read, or null when it drew no Status. The rows' places count
 * only from a draw at rest in a list `room` high, and `room` is null otherwise.
 */
export function statusDrawn(
  sessionId: string | null,
  read: Extract<ReadSession, { is: 'read' }> | null,
  view: SessionView,
  blocks: Block[],
  heights: Heights,
  room: number | null,
): StatusDrawn | null {
  if (sessionId === null || read === null) return null
  const placed = room === null ? null : statusPlaced(blocks, k => heights.get(k), view.statusPage, room)

  return { sessionId, terminal: read.envelope.terminal, writtenAt: read.envelope.writtenAt, placed }
}

/** A look at a session's Status that ended, for the host on its terminal. */
type EndedLook = { sessionId: string; terminal: string; look: ReportedLook }

type Run = {
  sessionId: string
  terminal: string
  startedAt: number
  lastShownAt: number
  drawnWrittenAt: number
  shown: Record<string, number>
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

  drew(drawn: StatusDrawn | null, now: number): void {
    const isSamePlaces = JSON.stringify(drawn?.placed ?? null) === JSON.stringify(this.drawn?.placed ?? null)
    if (!isSamePlaces) this.restsFrom = now
    this.drawn = drawn
  }

  /** The look that ended at this check, if it showed the Status for `LOOK_MIN_MS`. `scrollY` is how far the Status is scrolled. */
  check(isPaneShown: boolean, now: number, scrollY = 0): EndedLook | null {
    const d = isPaneShown ? this.drawn : null
    const run = this.run
    const goesOn = d !== null && run?.sessionId === d.sessionId && now - run.lastShownAt <= LOOK_GAP_MS
    const ended = run && !goesOn ? lookOf(run) : null
    if (!goesOn)
      this.run = d && {
        sessionId: d.sessionId,
        terminal: d.terminal,
        startedAt: now,
        lastShownAt: now,
        drawnWrittenAt: d.writtenAt,
        shown: {},
      }
    if (this.run && d) {
      this.run.lastShownAt = now
      this.run.drawnWrittenAt = d.writtenAt
      const isAtRest = d.placed !== null && now - this.restsFrom >= HEIGHT_SETTLE_MS
      const shownAt = Math.min(now, d.writtenAt)
      for (const id of isAtRest && d.placed ? inViewAt(d.placed, scrollY) : []) this.run.shown[id] = shownAt
    }

    return ended
  }
}

function lookOf({ sessionId, terminal, startedAt, lastShownAt, drawnWrittenAt, shown }: Run): EndedLook | null {
  if (lastShownAt - startedAt < LOOK_MIN_MS) return null

  return { sessionId, terminal, look: { startedAt, endedAt: lastShownAt, shown, drawnWrittenAt } }
}

/** Writes an ended look to its session's press folder, then wakes the host on the session's terminal. */
export async function writeLook(io: Pick<QueueIo, 'random' | 'write' | 'wake'>, appHome: string, ended: EndedLook) {
  const id = newPressId(ended.look.endedAt, io.random())
  const file: HerdrFile = { format: HERDR_FORMAT, id, look: ended.look }
  if ((await io.write(pressPath(appHome, ended.sessionId, id), JSON.stringify(file))) === null)
    await io.wake(ended.terminal, id)
}
