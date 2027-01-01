import type { PaneStatusCtx, StatusTarget } from './pane-context'
import type { KeyAction } from './pane-keys'
import { desktopPad, desktopPads } from './pane-sizes'
import type { StatusRowLine } from './pane-status-row'
import { paneStatusPart } from './pane-status-part'
import type { PaneStatusPr } from './pane-status-pr'
import { exactly } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { stepNameTint } from './pane-title-tint'
import type { TerminalSpan } from './terminal-text'
import type { StatusRow } from '../../core/view/status-page'
import { statusRowPads } from '../../core/view/status-gaps'
import { prParts } from '../../core/view/pr-line-parts'
import { looseAskKeys } from '../../core/view/steps-keys'
import type { LooseAskRow, StepRow } from '../../core/view/steps-left'
import type { StepsFold } from '../../core/view/steps-other'

type Pad = ReturnType<typeof desktopPads>
/**
 * One line of the list. `spacing` is the row whose place in the shared gaps desktop gives it. The terminal draws whole
 * lines instead: one above a line that `isUnderStep`, when the step over it draws more than its name. A line that
 * `startsSection` draws the space above it, in both looks.
 */
type ListLine = {
  spacing: StatusRow
  isUnderStep?: boolean
  startsSection?: true
  draw: (pad: Pad, isFirst: boolean, rowAbovePad: number) => Drawn
}

/** A row of more than one line, so two steps, or two asks, sit further apart than the lines inside one. */
const tallSpacing = (id: string): StatusRow => ({
  kind: 'subject',
  id,
  depth: 0,
  mark: '',
  tone: null,
  isRunning: false,
  name: '',
  text: ' ',
  stall: null,
  merged: null,
  was: null,
  hasChildren: false,
  standsFor: null,
  ask: null,
})
const foldSpacing: StatusRow = { kind: 'work-fold', id: 'more-open-work', depth: 0, text: '', rows: [] }
const partSpacing = (id: string): StatusRow => ({ kind: 'part', id, depth: 0, text: null, description: null })

/**
 * The Status page's list: the steps, the fold of finished steps, what else needs the person, the finished work they
 * lack, then the other work.
 */
export function paneStatusSteps(
  ctx: PaneStatusCtx,
  {
    statusRowLine,
    statusRow,
    statusMark,
    foldLine,
    seenTops,
    prFns,
    keysRow,
    statusKeys,
    isUnfolded,
    markInset,
  }: {
    statusRowLine: StatusRowLine
    statusRow: (r: StatusRow, pad: Pad) => Drawn
    statusMark: (r: Pick<StepRow, 'id' | 'mark' | 'tone' | 'isRunning'>) => JSX.Element | null
    foldLine: (fold: Pick<StepsFold, 'id' | 'text'>, pad: Pad) => Drawn
    seenTops: (id: string, padY: number) => Drawn['tops']
    prFns: PaneStatusPr
    keysRow: (id: string, keys: KeyAction[], width: number) => Drawn[]
    statusKeys: (t: StatusTarget) => KeyAction[]
    isUnfolded: (id: string) => boolean
    markInset: number
  },
) {
  const { look, Box, view, statusKeyRow, statusStepName, statusPageText, statusTextWidth, statusTree } = ctx
  const { statusPartLine, sectionGap } = paneStatusPart(ctx, markInset)
  const tintOf = stepNameTint(ctx)
  const mutedText = (key: string, text: string | null) =>
    text === null ? [] : [statusPageText(key, [{ text, isMuted: true }], 0)]
  const ownerSpan = ({ owner }: StepRow): TerminalSpan | null => {
    if (owner === null) return null
    if (owner.tone === 'needsYou') return { text: owner.text, isNeedsYou: true }

    return owner.tone === 'tasks' ? { text: owner.text, isTasks: true } : { text: owner.text, isMuted: true }
  }
  const stepLine = (s: StepRow, pad: Pad): Drawn => {
    const key = `status-${s.id}`
    const tint = tintOf(s)
    const { number, lines } = prParts(s.text, s.prs)
    const name = { text: s.name, ...(tint ? { color: tint } : {}) }
    const line = statusRowLine({
      key,
      mark: statusMark(s),
      content: [
        prFns.numbered(`${key}-head`, number, statusTextWidth(0), width =>
          statusStepName(`${key}-name`, name, ownerSpan(s), width),
        ),
        ...prFns.prPartLines(key, lines, 0),
      ],
      isSelected: prFns.hasSelectedPr(s.prs),
      tree: s.rows.length > 0 ? statusTree(`${key}-tree`, 'down', 0, pad.padY, pad.padBelow) : null,
      ...pad,
    })

    return { ...line, tops: seenTops(s.id, pad.padY) }
  }
  const looseAskLine = (a: LooseAskRow, pad: Pad): Drawn => {
    const key = `status-${a.id}`

    return statusRowLine({
      key,
      mark: statusMark({ ...a, isRunning: false }),
      content: [
        statusPageText(`${key}-name`, [{ text: a.name }], 0),
        ...mutedText(`${key}-text`, a.text),
        ...keysRow(a.id, statusKeys({ id: a.id, keys: looseAskKeys(a) }), statusTextWidth(0)),
      ],
      isSelected: look === 'terminal' && statusKeyRow?.id === a.id,
      ...pad,
    })
  }
  const rowLines = (rows: StatusRow[]): ListLine[] => rows.map(r => ({ spacing: r, draw: pad => statusRow(r, pad) }))
  const foldLines = (fold: StepsFold): ListLine[] => [
    { spacing: foldSpacing, draw: pad => foldLine(fold, pad) },
    ...(isUnfolded(fold.id) ? rowLines(fold.rows) : []),
  ]
  const partLine = (id: string, text: string | null): ListLine => ({
    spacing: partSpacing(id),
    draw: (_pad, isFirst, rowAbovePad) => statusPartLine(id, text, isFirst, rowAbovePad),
  })
  const listLines = (): ListLine[] => {
    const { steps, done, needsYou, notIn, other, otherPrs } = view.steps

    return [
      ...steps.flatMap((s, n) => [
        { spacing: tallSpacing(s.id), isUnderStep: n > 0, draw: (pad: Pad) => stepLine(s, pad) },
        ...rowLines(s.rows),
      ]),
      ...(done ? foldLines(done).map((l, n) => ({ ...l, isUnderStep: n === 0 && steps.length > 0 })) : []),
      ...(needsYou
        ? [
            partLine('needs-you', needsYou.text),
            ...needsYou.asks.map(a => ({ spacing: tallSpacing(a.id), draw: (pad: Pad) => looseAskLine(a, pad) })),
            ...rowLines(needsYou.rows),
          ]
        : []),
      ...(notIn ? [partLine('not-in', notIn.text), ...rowLines(notIn.rows)] : []),
      ...(other
        ? [partLine('other-work', other.text), ...rowLines(other.rows), ...other.folds.flatMap(foldLines)]
        : []),
      ...(otherPrs
        ? [
            {
              spacing: tallSpacing('other-prs'),
              startsSection: true as const,
              draw: (pad: Pad) => prFns.otherPrsLine(otherPrs, pad),
            },
          ]
        : []),
    ]
  }

  /** The list's lines, each padded by half the gap beside it, and the padding above the first, as desktop writes it. */
  return (): { lines: Drawn[]; padAbove: number } => {
    const shown = listLines()
    const pads = statusRowPads(shown.map(l => l.spacing))
    const lines: Drawn[] = []
    let isAboveTall = false
    for (const [n, l] of shown.entries()) {
      const pad = pads[n]
      if (!pad) continue
      const rowAbovePad = pads[n - 1]?.below ?? 0
      const line = l.draw(desktopPads(pad), n === 0, rowAbovePad)
      const hasBlankAbove = look === 'terminal' && l.isUnderStep && isAboveTall
      if (hasBlankAbove) lines.push({ el: <Box key={`gap-${n}`} height={1} />, lines: exactly(1) })
      if (l.startsSection && n > 0) lines.push(sectionGap(`section-${n}`, rowAbovePad, pad.above))
      lines.push(line)
      isAboveTall = l.spacing.depth > 0 || line.lines === null || line.lines.most > 1
    }

    return { lines, padAbove: desktopPad(pads[0]?.above ?? 0) }
  }
}
