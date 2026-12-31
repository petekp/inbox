import type { Failure } from './failure'
import type { OmpRun } from './look-omp'
import { STARTS_WITH_MARK, badText, glyphCut, hasRawEscape } from './rules-text'
import type { OmpDraw } from './look-omp'
import { rowKeyPlan } from '../core/view/action-plan'
import type { RowView } from '../core/view/rows'
import { cellWidth } from '../core/domain/text'
import { collapsedOf } from '../core/view/ui-controller-selection'

const PLAN_WIDTH = 80

/** How many letters of a row's title tell which line draws it, few enough for the first line of a narrow panel. */
const TITLE_START = 16

/** A row's planned labels as the panel draws them, all options only once "All N options" was pressed, as `plannedLabels` in `omp/tests/panel-harness.ts` lists them. */
function drawnPlan(row: RowView, isAllShown: boolean): string[] {
  const { options, results, keys, more } = rowKeyPlan(row, isAllShown)
  return [
    ...options.map(o => o.action.label),
    ...[...results, ...keys, ...more].flatMap(k =>
      k.slot === 'allOptions' ? [] : [k.slot === 'retry' ? k.label : k.action.label],
    ),
  ]
}

const SGR = new RegExp(`${String.fromCodePoint(0x1b)}\\[[0-9;]*m`, 'g')

/** Why a line is too wide: an escape from the input, or the panel's own measure undercounting it. */
function widthCause(line: string, panel: number): string {
  if (hasRawEscape(line)) return ', with an escape from the input'
  const counted = cellWidth(line.replace(SGR, ''))
  return counted <= panel ? `, where cellWidth counts ${counted}` : ''
}

/**
 * The combining marks the open reply field's draft holds with no letter before them, at its start or after a space, as
 * when the key that opened the field took the letter they followed. The field draws them as typed, as omp's own editor
 * does, so a line of the draft that starts with one cut nothing.
 */
function loneMarks(d: OmpDraw): string[] {
  return [...draftOf(d).matchAll(/(?:^|\s)(\p{M}+)/gu)].flatMap(m => (m[1] ? [m[1]] : []))
}

const draftOf = (d: OmpDraw): string => (d.ui?.typing ? (d.ui.drafts[d.ui.typing]?.text ?? '') : '')

/** omp's TUI module that measures a line before it cuts one. Its source fails this project's strict type check, so tsc does not follow it. */
const PI_TUI_UTILS: string = '../omp/node_modules/@oh-my-pi/pi-tui/src/utils'
const { visibleWidth } = (await import(PI_TUI_UTILS)) as { visibleWidth: (line: string) => number }

/** The selected open row's planned labels, missing from the drawn text in plan order, as `omp/tests/panel.spec.ts` checks a row. */
function planBreak(d: OmpDraw): string | null {
  const { view, ui } = d
  if (!view || !ui || ui.isHelpShown || ui.typing !== null || ui.tab === 'prs' || ui.tab === 'overview') return null
  const id = ui.selection[ui.tab]?.id
  const rows = ui.tab === 'needsYou' ? [...view.needsYou.questions, ...view.needsYou.tasks] : view.findings.rows
  const row = rows.find(r => r.id === id && r.state.is !== 'settled')
  if (
    !row ||
    collapsedOf(ui, view).includes(row.id) ||
    row.id in ui.sentReplies ||
    Object.values(ui.pressesOut).some(o => o.rowId === row.id)
  )
    return null
  const from = d.lines.findIndex(l => l.includes('❯'))
  if (from < 0) return `The selected row ${row.id} has no cursor`
  const drawn = d.lines.slice(from).join('\n')
  let at = 0
  for (const label of drawnPlan(row, ui.optionsShown.includes(row.id))) {
    const found = drawn.indexOf(label, at)
    if (found < 0) return `${row.id} draws no "${label}" after its earlier buttons`
    at = found + label.length
  }

  return null
}

/** The Asks and Finds counts the tab line draws, against the view's counts. */
function countBreak(d: OmpDraw): string | null {
  const tabs = d.lines.find(l => l.includes('[2] Asks'))
  if (!d.view) return null
  if (!tabs) return 'Missing Asks tab'
  for (const [name, count] of [
    ['Asks', d.view.needsYou.count],
    ['Finds', d.view.findings.count],
  ] as const) {
    const label = tabs.match(new RegExp(`\\] ${name}(?: (\\d+))?`))
    if (!label) return `Missing ${name} tab`
    const drawn = Number(label[1] ?? 0)
    if (drawn !== count) return `the tab line draws ${name} ${drawn}, and the view counts ${count}`
  }

  return null
}

const LOOK = 'omp'

/**
 * The `press-shows` rule: a key shows what it did in its own draw. When the draw after the work it started settled
 * differs from the draw before it, its own draw must differ too.
 */
function pressShowsFailures(run: OmpRun): Failure[] {
  return run.keys.flatMap(k => {
    const [before, own, settled] = [run.draws[k.before], run.draws[k.own], run.draws[k.settled]]
    if (!before || !own || !settled) return []
    const isSame = (a: OmpDraw, b: OmpDraw) => a.styled.join('\n') === b.styled.join('\n')
    if (isSame(before, settled) || !isSame(before, own)) return []
    const line = settled.styled.findIndex((l, i) => l !== before.styled[i])
    return [
      {
        look: LOOK,
        rule: 'press-shows',
        at: own.at,
        after: own.after,
        detail: `the key "${k.key}" changed nothing in its own draw, and the draw after its work settled changed line ${line}`,
        seen: settled.lines.join('\n'),
      },
    ]
  })
}

const listOf = (d: OmpDraw): RowView[] => {
  if (!d.view) return []
  if (d.ui?.tab === 'findings') return d.view.findings.rows

  return d.ui?.tab === 'needsYou' ? [...d.view.needsYou.questions, ...d.view.needsYou.tasks] : []
}

/** What a row says of its press, which a send that arrives or is refused changes. */
const wordsOf = (r: RowView): string =>
  JSON.stringify([r.state.is, r.state.is === 'settled' && [r.state.label, r.state.delivery], r.feedback])

/** The line that draws the start of `title`, or null when no line does or several do. */
function lineOf(d: OmpDraw, title: string): number | null {
  const start = [...title].slice(0, TITLE_START).join('').trim()
  const at = d.lines.flatMap((l, i) => (start !== '' && l.includes(start) ? [i] : []))
  return at.length === 1 ? (at[0] ?? null) : null
}

/**
 * The `moves-in-use` rule, as in Herdr: while the person keeps using the list, a draw that time alone brought moves no
 * open row. A draw where a row says something new of its press is left out, as when its message arrives.
 */
function movesInUseFailures(run: OmpRun): Failure[] {
  return run.draws.flatMap((d, i): Failure[] => {
    const before = run.draws[i - 1]
    if (!run.browsed.has(i) || !before || d.ui?.tab !== before.ui?.tab) return []
    const was = new Map(listOf(before).map(r => [r.id, wordsOf(r)]))
    const rows = listOf(d)
    if (rows.some(r => was.get(r.id) !== wordsOf(r))) return []
    return rows.flatMap((r): Failure[] => {
      const [from, to] = [lineOf(before, r.title), lineOf(d, r.title)]
      if (r.state.is !== 'open' || from === null || to === null || from === to) return []
      return [
        {
          look: LOOK,
          rule: 'moves-in-use',
          at: d.at,
          after: d.after,
          detail: `${r.id} moved from line ${from} to line ${to} while the person used the list`,
          seen: [...before.lines, '--- then', ...d.lines].join('\n'),
        },
      ]
    })
  })
}

/** Every resting rule the omp panel broke in a run. Width is measured as omp's TUI measures a line before it cuts one. */
export function ompFailures(run: OmpRun, input: string): Failure[] {
  if (run.error)
    return [
      {
        look: LOOK,
        rule: 'no-throw',
        at: run.error.at,
        after: run.error.after,
        detail: run.error.message.split('\n')[0] ?? '',
        seen: run.error.message,
      },
    ]
  const out: Failure[] = [...pressShowsFailures(run), ...movesInUseFailures(run)]
  if (!run.draws.some(d => d.view && d.ui)) {
    const last = run.draws.at(-1)
    out.push({
      look: LOOK,
      rule: 'drawn',
      at: last?.at ?? 0,
      after: last?.after ?? -1,
      detail: 'The panel never drew a session',
      seen: last?.lines,
    })
  }
  for (const d of run.draws) {
    const at = { look: LOOK, at: d.at, after: d.after }
    for (const [i, line] of d.lines.entries()) {
      const width = visibleWidth(line)
      if (width > run.width)
        out.push({
          ...at,
          rule: 'width',
          detail: `line ${i} is ${width} columns wide in a ${run.width}-column panel${widthCause(line, run.width)}`,
          seen: d.lines.join('\n'),
        })
      if (hasRawEscape(line))
        out.push({
          ...at,
          rule: 'raw-escape',
          detail: `line ${i} holds an escape from the input`,
          seen: JSON.stringify(line),
        })
      const cut = glyphCut(line.trim())
      const isTyped =
        cut === STARTS_WITH_MARK &&
        draftOf(d).includes(line.trim()) &&
        loneMarks(d).some(m => line.trim().startsWith(m))
      if (cut && !isTyped)
        out.push({ ...at, rule: 'glyph-cut', detail: `line ${i}: ${cut}`, seen: JSON.stringify(line) })
      const bad = badText(line, input)
      if (bad) out.push({ ...at, rule: 'bad-text', detail: `line ${i} draws "${bad}"`, seen: line })
    }
    if (run.width >= PLAN_WIDTH) {
      const plan = planBreak(d)
      if (plan) out.push({ ...at, rule: 'plan-order', detail: plan, seen: d.lines.join('\n') })
      const count = countBreak(d)
      if (count) out.push({ ...at, rule: 'counts', detail: count, seen: d.lines.join('\n') })
    }
  }

  return out
}
