import type { Tab } from '../../types'
import type { ToneName } from '../../core/view/tones'
import { HERDR_ASK_BUTTONS } from '../../core/remote/herdr-ask'
import { ROW_COPY } from '../../core/view/rows'
import { cellWidth } from '../../core/domain/text'
import { shownTabs, tabBadge, fitTabs, tabName, isRowTab } from '../../core/view/tabs'
import type { SessionView } from '../../core/view/session-view'
import { stepsKeyRows, stepsSelected } from '../../core/view/steps-keys'
import type { ShownTab, TabNaming } from '../../core/view/tabs'
import type { Draw } from './panel-draw'
import { fit, spread, visibleLength } from './panel-text'
import type { InboxModel, PanelUi, Style } from './panel'

type TabCell = {
  id: ShownTab
  hotkey: string
  label: string
  symbol: string
  tone: ToneName | null
  /** What follows the name: a row tab's count. */
  badge: string | null
  isShown: boolean
}

/** One layout of the tab line. Each later layout is narrower. */
type TabForm = { isBracketed: boolean }

const TAB_FORMS: readonly TabForm[] = [{ isBracketed: true }, { isBracketed: false }]

function tabCell(t: TabCell, name: string, form: TabForm, s: Style): string {
  const key = form.isBracketed ? `[${t.hotkey}]` : t.hotkey
  const { badge } = t
  if (t.isShown) return s.inverse(s.bold(` ${key} ${name}${badge === null ? '' : ` ${badge}`} `))
  const badgeText = badge === null ? '' : ` ${t.tone ? s.tone(t.tone, badge) : badge}`

  return ` ${s.dim(`${key} ${name}`)}${badgeText} `
}

/**
 * The tab line. As the panel narrows, it drops the `[n]` brackets, then names the tabs by their symbols, with and then
 * without brackets. Narrower still, the final `fit()` in `drawPanel` cuts the line's end.
 */
export function tabBar(d: Draw): string {
  const { screen, ui, width, style: s } = d
  const counts: Record<Tab, number> = {
    needsYou: screen.view.needsYou.count,
    findings: screen.view.findings.count,
    prs: screen.view.prs.count,
  }
  const tabs: TabCell[] = shownTabs().map(t => ({
    ...t,
    tone: isRowTab(t.id) ? t.id : null,
    badge: tabBadge(t.id, counts),
    isShown: t.id === ui.tab,
  }))
  const lineOf = (naming: TabNaming, form: TabForm) =>
    ` ${tabs.map(t => tabCell(t, tabName(t, naming), form, s)).join(' ')}`
  const { naming, layout } = fitTabs(TAB_FORMS, (naming, form) => visibleLength(lineOf(naming, form)) <= width)

  return spread(lineOf(naming, layout), ui.isHelpShown ? '' : s.dim('esc to close '), width)
}

function inboxModelText({ modelName, isSignedIn }: InboxModel): string {
  if (modelName) return `inbox model ${modelName}`

  return isSignedIn ? 'no inbox model: set @inbox' : 'no inbox model: sign in with /login'
}

/** The one hint a line too narrow for all of them leaves out. */
const SCROLL_HINT = '↑↓ scroll'

/** `isScrolling` says ↑ and ↓ scroll what the tab shows: a page, or a row, taller than the panel. */
export function footer(d: Draw, isScrolling: boolean): string[] {
  const { screen, ui, width, style: s } = d
  const out: string[] = [s.dim('─'.repeat(width))]
  const askHints =
    screen.herdrAsk?.is === 'asking' && ui.typing === null && !ui.isHelpShown
      ? HERDR_ASK_BUTTONS.map(a => `${a.hotkey} ${a.label.toLowerCase()}`)
      : []
  const keyHints =
    ui.typing !== null
      ? [`⇧↵/^J ${ROW_COPY.newLine}`]
      : ui.isHelpShown
        ? [...(isScrolling ? [SCROLL_HINT] : []), 'esc close help']
        : isRowTab(ui.tab)
          ? ['←→ pick', '↵ press', ...(isScrolling ? [SCROLL_HINT, 'j k move'] : ['↑↓ move']), 'tab switch', '? help']
          : [...statusHints(screen.view, ui), ...(isScrolling ? [SCROLL_HINT] : []), 'tab switch', '? help']
  const lineOf = (hints: string[]) => ` ${hints.map(h => s.dim(h)).join(` ${s.tone('sep', '·')} `)}`
  const allHints = [...askHints, ...keyHints]
  const isTooWide = visibleLength(lineOf(allHints)) > width
  const hints = isTooWide ? allHints.filter(h => h !== SCROLL_HINT) : allHints
  const model = `${inboxModelText(screen)} `
  const isFieldLost = ui.lostField !== null
  const hintLine = isFieldLost
    ? ` ${ROW_COPY.fieldLost}`
    : lineOf(hints)
  const fitsBesideHints = width - visibleLength(hintLine) - visibleLength(model) >= 2
  if (fitsBesideHints) out.push(spread(hintLine, s.dim(model), width))
  else out.push(fit(hintLine, width), fit(` ${s.dim(model.trimEnd())}`, width))

  return out
}

/** The lines of a page `lines` long that `pageWindow` shows, from `start` up to `end`. */
export function pageWindowLines(lines: number, top: number, room: number): { start: number; end: number } {
  const end = Math.min(lines, room - 1 + top)
  const start = end - (room - (top > 0 ? 1 : 0) - (lines - end > 0 ? 1 : 0))

  return { start, end }
}

/** Where a page's "↑" and "↓" lines start. */
const MORE_AT = 2

/** "↓ 3 more lines", with words dropped from its end until it ends a cell short of the panel's edge. */
function moreLines(arrow: string, n: number, width: number, s: Style): string {
  const words = [arrow, String(n), 'more', `line${n === 1 ? '' : 's'}`]
  const fits = (count: number) => cellWidth(words.slice(0, count).join(' ')) <= width - MORE_AT - 1
  const count = [4, 3, 2].find(fits) ?? 1

  return s.dim(`${' '.repeat(MORE_AT)}${words.slice(0, count).join(' ')}`)
}

/**
 * `room` lines of the page, `top` presses past its first screen. Each press shows one more line at the bottom, so the
 * first press also hides the line the "↑" line takes, and the press before the end leaves "↓ 1 more line".
 */
export function pageWindow(body: string[], top: number, room: number, width: number, s: Style): string[] {
  const { start, end } = pageWindowLines(body.length, top, room)
  const below = body.length - end

  return [
    ...(top > 0 ? [moreLines('↑', start, width, s)] : []),
    ...body.slice(start, end),
    ...(below > 0 ? [moreLines('↓', below, width, s)] : []),
  ]
}

/**
 * Where a list of `lines` lines starts with its selected row at rest, and how many ↑ presses above that show the row's
 * first line. A row taller than `room` rests on its end, where its buttons are.
 */
export function rowRest(lines: number, selectedAt: number[], room: number): { start: number; above: number } {
  if (lines <= room) return { start: 0, above: 0 }
  const [first = 0, last = 0] = selectedAt
  const top = Math.min(Math.max(0, first - 1), lines - room)
  const start = last > top + room - 2 ? Math.min(Math.max(first, last - room + 2), lines - room) : top

  return { start, above: start - top }
}

/** `room` lines of the list from `start`, with a line at each end it goes on past. */
export function scrolled(body: string[], start: number, room: number, width: number, s: Style): string[] {
  const end = start + room
  const clip = body.slice(start, end)
  if (start > 0) clip[0] = moreLines('↑', start, width, s)
  if (end < body.length) clip[clip.length - 1] = moreLines('↓', body.length - end, width, s)

  return clip
}

/** The Status's key hints: j and k while a target has a press, and ←→ while the selected one has more than one. */
function statusHints(view: SessionView, ui: PanelUi): string[] {
  const targets = stepsKeyRows(view, id => ui.statusUnfolded.includes(id), true)
  const selected = stepsSelected(targets, ui.statusSelection)
  if (selected === null) return []
  const isPicking = selected.keys.length > 1

  return ['j k select', ...(isPicking ? ['←→ pick'] : []), '↵ press']
}
