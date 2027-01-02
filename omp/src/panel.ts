import type { Dialog, Session } from '../../types'
import type { PrPress } from '../../core/view/pr-press'
import type { RowPress } from '../../core/domain/presses'
import type { SessionView } from '../../core/view/session-view'
import type { BannerTone, ToneName } from '../../core/view/tones'
import { DEMO_NOTICE, bandStopLine, bannerOf, signInBanner, stopBanner, tabBarBanners } from '../../core/view/banners'
import type { BannerView, ShownStop } from '../../core/view/banners'
import type { UnsavedResume } from '../../core/view/scoped-resume'
import { shownTabs, isRowTab } from '../../core/view/tabs'
import { bandCounts, bandIdleText, isStopOnCountLine, nothingMark } from '../../core/view/band'
import { footerError } from '../../core/view/view'
import { withReadFailed } from '../../core/view/sync-state'
import { stepsKeyRows, stepsSelected } from '../../core/view/steps-keys'
import { noticeOf } from '../../core/view/ui-controller'
import { shownTab } from '../../core/view/ui-controller-tabs'
import { freshUi } from '../../core/view/ui-controller-types'
import type { LookConfig, UiState } from '../../core/view/ui-controller-types'
import { bannerLines, boxed, herdrAskKeyLines } from './panel-banner'
import { drawLine, MIN_BODY_LINES, paintMark } from './panel-draw'
import type { Draw } from './panel-draw'
import { entriesOf } from './panel-entries'
import { selectedLine, withShared, withUnshownChanges } from './panel-keys'
import { AGENT, STOP_ID, linesOf } from './panel-lines'
import { herdrAskBanner } from '../../core/remote/herdr-ask'
import type { HerdrAsk } from '../../core/remote/herdr-ask'
import { pageStep } from './panel-page'
import { typedTarget } from './panel-suggested'
import { footer, pageWindow, pageWindowLines, rowRest, scrolled, tabBar } from './panel-tabs'
import { fit, indented, spread } from './panel-text'

/** Runs Resume through the session's host. The panel runs it, so the controller never sees it. */
type ResumePress = { action: 'resume' }
/** An answer to the question before omp installs the inbox's Herdr mod. */
type HerdrAskPress = { action: 'herdr-ask'; isYes: boolean }
/** Shows every option of a question whose options fold. */
type OptionsPress = { action: 'all-options'; id: string }
/** A press the panel runs itself, outside the shared controller. */
export type LocalPress = ResumePress | HerdrAskPress
export type PanelPress = RowPress | PrPress | ResumePress | OptionsPress

/** What the panel draws: the session's view and the host facts the shared view does not hold. */
export type PanelScreen = {
  view: SessionView
  /** The model that runs the inbox update, or null when the person has none. */
  modelName: string | null
  /** Whether a provider in omp has a credential. A provider that needs none, such as Apple's on-device model, does not count. */
  isSignedIn: boolean
  isGhMissing: boolean
  isFetchingPrs: boolean
  /** Why the last turn stopped, until the next turn starts. */
  stop: ShownStop | null
  /** The session's sends still being recorded, which tell a Resume still on its way from one that went unconfirmed. */
  sent?: Session['sent']
  /** The kind of omp's own dialog that waits on the person, or null. */
  openDialog?: Dialog['kind'] | null
  version: string
  /** Whether the extension's folder holds `NEXT_BUILD_MARK`, which adds "next" to the version label. */
  isNextBuild?: boolean
  isDemo?: boolean
  /** The last read of the session failed, so the screen is the one before it. */
  isReadFailed?: boolean
  /** Why this omp could not install or update the inbox's Herdr mod, or null. */
  herdrModFailure?: string | null
  /** The question before omp installs the inbox's Herdr mod, while it shows. */
  herdrAsk?: HerdrAsk | null
}

/** What the footer says about the model that runs the inbox update. */
export type InboxModel = Pick<PanelScreen, 'modelName' | 'isSignedIn'>

export type Tone = ToneName | 'key' | 'accent' | 'sep' | 'code'

/** The terminal styles the panel draws with. The host maps them onto the active omp theme. */
export type Style = {
  bold(s: string): string
  dim(s: string): string
  inverse(s: string): string
  underline(s: string): string
  italic(s: string): string
  strike(s: string): string
  tone(name: Tone, s: string): string
  /** A banner's border, or its fill behind `s`. */
  banner(tone: BannerTone, part: 'line' | 'fill', s: string): string
  /**
   * `s` in a row's tint: `tone` at `share` of its strength, faded toward `rest`, the color the text has without the
   * tint. It is the theme's text color when `rest` is null.
   */
  tint(tone: 'key' | 'done' | 'muted' | 'error', share: number, s: string, rest?: Tone | 'dim' | null): string
}

/** How omp draws what the shared controller times. Each value is a difference on purpose in docs/looks.md. */
export const OMP_LOOK: LookConfig = {
  runningMarks: 'frames',
  titleTint: 'steps',
  undoClock: 'session',
  countsClicks: false,
}

/** What the panel keeps besides the shared controller's state. */
type PanelLocal = {
  /**
   * The focused button of one row. Another row's focus starts at its recommended option. With `press`, the focus
   * stays on the button with that press while the row's buttons change around it.
   */
  focus: { rowId: string; index: number; press?: PanelPress } | null
  /**
   * A Resume press for the stop that began at `stopAt`, until the panel reads the session after it. The session's
   * saved press then says whether it was sent, for every look.
   */
  resuming: { stopAt: number } | null
  /** Why the last Resume press for the stop that began at `stopAt` could not be saved, until the next Resume press. */
  resumeFailure: UnsavedResume | null
  /** A folded PR row the person opened with Enter. Moving the cursor off it folds it again. */
  opened: string | null
  /**
   * The row whose open field a read closed under the person. Keys then do nothing until they press Escape, or move with
   * an up or down arrow or Tab.
   */
  lostField: string | null
  /** How many lines of the Status page are scrolled above the panel. Drawing clamps it to the page's end. */
  pageTop: number
  /** The Status row the next draw scrolls into view, after j or k selects it. `true` is the selected row, as when the page shows. */
  pageReveal: string | true | null
  /**
   * The selected row as the last draw showed it: how many lines above its resting place it is scrolled, and how many
   * show its first line. `above` is 0 for a row that fits. Another row starts at rest.
   */
  rowScroll: { rowId: string | null; up: number; above: number; undoId: string | null; undoHidesSelection: boolean }
}

/** The shared controller's state, from `reduceUi`, and what only the panel keeps. */
export type PanelUi = UiState & PanelLocal

export const NO_LOCAL: PanelLocal = {
  focus: null,
  resuming: null,
  resumeFailure: null,
  opened: null,
  lostField: null,
  pageTop: 0,
  pageReveal: null,
  rowScroll: { rowId: null, up: 0, above: 0, undoId: null, undoHidesSelection: false },
}

/** A panel open since 0, as tests draw it. A live panel starts from its session's saved state. */
export const INITIAL_UI: PanelUi = { ...freshUi(OMP_LOOK), shownSince: 0, ...NO_LOCAL }

/** The controller's part of `ui`, which the host saves. */
export function sharedOf(ui: PanelUi): UiState {
  const {
    focus: _f,
    resuming: _r,
    resumeFailure: _rf,
    opened: _o,
    lostField: _l,
    pageTop: _t,
    pageReveal: _p,
    rowScroll: _s,
    ...rest
  } = ui

  return rest
}

/** The panel's lines for `width`. With `height`, the rows scroll inside it and keep the selected row in view. */
export function render(
  screen: PanelScreen,
  ui: PanelUi,
  width: number,
  now: number,
  style: Style,
  height?: number,
): string[] {
  return drawPanel(screen, ui, width, now, style, height).lines
}

/**
 * The panel's lines, and the scroll of the Status page and of the selected row clamped to what the panel can show. With `minHeight`, blank lines
 * above the footer make the panel at least that tall.
 */
export function drawPanel(
  screen: PanelScreen,
  ui: PanelUi,
  width: number,
  now: number,
  style: Style,
  height?: number,
  minHeight = 0,
): Pick<PanelUi, 'pageTop' | 'rowScroll'> & { lines: string[]; isRevealed: boolean; shownSubjects: string[] } {
  screen = withUnshownChanges(screen, ui)
  const d: Draw = {
    screen,
    ui,
    width,
    now,
    style,
    step: pageStep(width),
  }
  const entries = entriesOf(screen, ui, ui.tab, now)
  const selected = selectedLine(linesOf(entries), ui)
  const rule = style.dim('─'.repeat(width))
  const error = footerError(ui.tab, screen.view.status, screen.view.statusPage)
  const ask = herdrAskBanner(screen.herdrAsk ?? null)
  const host = [
    ...(screen.herdrModFailure ? [bannerOf('herdr-mod-failed', screen.herdrModFailure)] : []),
    ...(ask ? [ask] : []),
  ]
  const banners = tabBarBanners(signInBanner(screen.stop, 'omp'), host, error, noticeOf(ui, now))
  const bannerDrawn = (b: BannerView) =>
    bannerLines(
      b,
      width,
      style,
      b.kind === 'herdr-mod-ask' && screen.herdrAsk?.is === 'asking' ? herdrAskKeyLines(width, style) : [],
    )
  const head = [
    ...(screen.isDemo ? bannerLines(bannerOf('demo', DEMO_NOTICE), width, style) : []),
    rule,
    tabBar(d),
    rule,
    ...banners.flatMap(bannerDrawn),
  ]
  const body: string[] = []
  let selectedAt = [0, 0]
  let undoFeedback: { first: number; last: number } | null = null
  const pageSelected = isRowTab(ui.tab)
    ? null
    : ui.typing !== null
      ? typedTarget(screen.view.statusPage, ui)
      : stepsSelected(
          stepsKeyRows(screen.view, id => ui.statusUnfolded.includes(id), true),
          ui.statusSelection,
        )
  let pageSelectedAt: number[] | null = null
  /** The line each choice, and each step, subject and delegate a Status line stands for, starts on. */
  const subjectAt: [string, number][] = []
  for (const e of entries) {
    if (e.kind === 'heading') {
      const title = `${' '.repeat(1 + (e.at ?? 0))}${style.bold(e.text)}${e.count ? style.dim(` ${e.count}`) : ''}`
      body.push(e.aside ? spread(title, `${style.dim(e.aside)} `, width) : title)
    } else if (e.kind === 'page') {
      const start = body.length
      subjectAt.push(...e.seen.map(id => [id, start] as [string, number]))
      const selectedId = e.ids.find(id => id === pageSelected?.id) ?? null
      body.push(...e.draw(d, selectedId))
      if (selectedId !== null) pageSelectedAt = [start, body.length - 1]
    } else if (e.kind === 'banner') body.push(...bannerLines(e.banner, width, style))
    else if (e.kind === 'key')
      body.push(
        ...indented(e.key.does, e.at + e.column, width, Infinity, style.dim).map((l, n) =>
          n === 0 ? `${' '.repeat(e.at)}${style.bold(e.key.keys.padEnd(e.column))}${l.trimStart()}` : l,
        ),
      )
    else if (e.kind === 'legend') {
      const mark = paintMark(e.entry, now, style)
      body.push(
        ...indented(e.entry.words, e.textAt, width, Infinity, style.dim).map((l, n) =>
          n === 0 ? `${' '.repeat(e.at)}${mark}${' '.repeat(e.textAt - e.at - 1)}${l.trimStart()}` : l,
        ),
      )
    } else if (e.kind === 'note')
      body.push(
        ...indented(
          e.text,
          e.indent ?? 1,
          width,
          e.isWhole ? Infinity : 3,
          e.isStrong ? style.bold : e.isPlain ? (text: string) => text : style.dim,
        ),
      )
    else {
      const isSelected = e.line.id === selected?.id
      const start = body.length
      // The stop stays a row its Resume button can focus, drawn as a banner.
      if (e.line.id === STOP_ID && screen.stop)
        body.push(
          ...boxed(
            drawLine(e.line, isSelected, { ...d, width: width - 4 }),
            stopBanner(screen.stop, 'omp').tone,
            width,
            style,
          ),
        )
      else if (e.at) {
        const before = e.isTrunkBeside ? ` ${style.dim('│')}${' '.repeat(e.at - 2)}` : ' '.repeat(e.at)
        body.push(...drawLine(e.line, isSelected, { ...d, width: width - e.at }).map(l => before + l))
      } else body.push(...drawLine(e.line, isSelected, d))
      if (isSelected) selectedAt = [start, body.length - 1]
      const showsUndo = e.line.isSending || e.line.feedback?.tone === 'error'
      if (e.line.id === ui.rowScroll.undoId && e.line.settled && showsUndo)
        undoFeedback = { first: start, last: body.length - 1 }
    }
  }
  const roomBeside = (foot: string[]) =>
    height === undefined ? Infinity : Math.max(MIN_BODY_LINES, height - head.length - foot.length)
  const isPage = ui.isHelpShown || !isRowTab(ui.tab)
  const plainRoom = roomBeside(footer(d, false))
  const isScrolling = isPage ? body.length > plainRoom : rowRest(body.length, selectedAt, plainRoom).above > 0
  const foot = footer(d, isScrolling)
  const room = roomBeside(foot)
  const rest = rowRest(body.length, selectedAt, room)
  const selectedId = selected?.id ?? null
  const scrolledUp = ui.rowScroll.rowId === selectedId ? ui.rowScroll.up : 0
  const rowScroll = isPage
    ? ui.rowScroll
    : {
        rowId: selectedId,
        up: Math.min(scrolledUp, rest.above),
        above: rest.above,
        undoId: undoFeedback ? ui.rowScroll.undoId : null,
        undoHidesSelection: false,
      }
  const blanks = (shown: string[]) =>
    Array<string>(Math.max(0, minHeight - head.length - shown.length - foot.length)).fill('')
  const isOverflowing = body.length > room
  const [first = 0, last = 0] = pageSelectedAt ?? []
  // In view between the ↑ line above and the ↓ line below, which `pageWindow` draws while the page runs past them.
  const isRevealed = pageSelectedAt !== null && (ui.pageReveal === true || ui.pageReveal === pageSelected?.id)
  const top = isRevealed ? Math.min(Math.max(ui.pageTop, last - room + 2), Math.max(0, first - 1)) : ui.pageTop
  const pageTop = isPage ? Math.min(Math.max(0, top), isOverflowing ? body.length - room + 1 : 0) : ui.pageTop
  let rowTop = rest.start - rowScroll.up
  let fullRow: string[] | null = null
  if (undoFeedback && isOverflowing) {
    const earliest = Math.min(body.length - room, undoFeedback.last - room + 2)
    const latest = Math.max(0, undoFeedback.first - 1)
    const start = Math.min(latest, Math.max(earliest, rowTop))
    const cursor = selectedAt[0] ?? 0
    const above = start > 0 && cursor <= start
    const below = start + room < body.length && cursor >= start + room - 1
    const fitsBetweenArrows = undoFeedback.last - undoFeedback.first + 1 <= room - 2
    if (!fitsBetweenArrows)
      fullRow = body.slice(undoFeedback.first, Math.min(undoFeedback.last + 1, undoFeedback.first + room))
    rowScroll.undoHidesSelection = !fitsBetweenArrows || (start !== rowTop && (above || below))
    rowTop = start
  }
  const shown = !isOverflowing
    ? body
    : isPage
      ? pageWindow(body, pageTop, room, width, style)
      : (fullRow ?? scrolled(body, rowTop, room, width, style))

  const isStatusShown = ui.tab === 'overview' && !ui.isHelpShown
  const shownLines = isOverflowing ? pageWindowLines(body.length, pageTop, room) : { start: 0, end: body.length }
  const shownSubjects = isStatusShown
    ? subjectAt.filter(([, at]) => at >= shownLines.start && at < shownLines.end).map(([id]) => id)
    : []

  return {
    lines: [...head, ...shown, ...blanks(shown), ...foot].map(l => fit(l, width)),
    pageTop,
    rowScroll,
    isRevealed,
    shownSubjects,
  }
}

/** The most lines a shown tab draws, each tab as switching to it would show it. */
export function tallestTabHeight(
  screen: PanelScreen,
  ui: PanelUi,
  width: number,
  now: number,
  style: Style,
  height?: number,
): number {
  const heights = shownTabs().map(
    t =>
      drawPanel(screen, t.id === ui.tab ? ui : withShared(ui, shownTab(ui, t.id, now)), width, now, style, height).lines
        .length,
  )

  return Math.max(...heights)
}

/** The screen before a read of the session failed, with its asks and findings marked unreadable. */
export function withScreenReadFailed(screen: PanelScreen): PanelScreen {
  return { ...screen, isReadFailed: true, view: { ...screen.view, sync: withReadFailed(screen.view.sync) } }
}

/** The band above the prompt: the counts, and under them why the last turn stopped, or that alone with nothing counted. */
export function bandLines(screen: PanelScreen, width: number, now: number, style: Style): string[] {
  const counts = bandCounts(screen.view).map(c => `${c.label} ${style.tone(c.id, String(c.count))}`)
  const nothing = bandIdleText(screen.view, { agent: AGENT, kind: screen.openDialog ?? null })
  const { stop } = screen
  const said = stop && bandStopLine(stop, 'omp', now, false)
  const stopDrawn = said
    ? [style.tone('error', said.lead), said.why, said.fix ? style.dim(said.fix) : ''].filter(Boolean).join(' ')
    : null
  const isStopFirst = isStopOnCountLine(stop, counts.length)
  const nothingDrawn = style.dim(nothing.text) + style.dim(nothingMark(nothing.isChecking, now))
  const uncounted = isStopFirst && stopDrawn !== null ? stopDrawn : nothingDrawn
  const left = ` ${counts.length > 0 ? counts.join(` ${style.tone('sep', '·')} `) : uncounted}`
  const countLine = spread(left, style.dim('/inbox to open '), width)

  return stopDrawn === null || isStopFirst ? [countLine] : [countLine, fit(` ${stopDrawn}`, width)]
}
