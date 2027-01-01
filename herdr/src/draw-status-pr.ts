import type { Effect } from '../../core/view/press-reducer'
import { isPrKeyPress } from '../../core/view/held-cancel'
import type { CancelPress } from '../../core/view/held-cancel'
import type { PrLine, PrLinePress } from '../../core/view/pr-line'
import { prParts } from '../../core/view/pr-line-parts'
import type { PrPart } from '../../core/view/pr-line-parts'
import { prPressEffect } from '../../core/view/pr-press'
import type { DrawnPr } from '../../core/view/pr-views'
import type { StatusKey } from '../../core/view/status-keys'
import type { OtherPrs } from '../../core/view/steps-other'
import { button } from './blocks'
import type { Block, Button, StatusLine } from './blocks'
import { CHILD_GAP, INSIDE_GAP } from './paint-theme'
import type { PrNumber } from './pr-number'

/** What a PR press on the Status page opens or refreshes first. */
export type PrEffectsOf = (press: PrLinePress | CancelPress) => Effect[]

export const prEffectsOf =
  (drawn: readonly DrawnPr[]): PrEffectsOf =>
  press => {
    const pr = 'ref' in press ? drawn.find(d => d.pr.ref === press.ref)?.pr : undefined
    const effect = prPressEffect(pr ?? null, press)

    return effect ? [effect] : []
  }

function prButton(
  id: string,
  { press, label, outLabel, emphasis, kind, isOut }: StatusKey,
  effectsOf: PrEffectsOf,
): Button {
  const does = isPrKeyPress(press) ? ({ is: 'press', press, effects: effectsOf(press), kind } as const) : undefined

  return { ...button(id, label, emphasis, does), ...(outLabel ? { outLabel } : {}), isOut: isOut === true }
}

const numberOf = ({ id, number, title, opening, open }: PrLine, effectsOf: PrEffectsOf): PrNumber => ({
  text: number,
  title,
  opening,
  open: open && prButton(`${id} open`, open, effectsOf),
})

const keyOf = ({ button: b }: PrPart, effectsOf: PrEffectsOf): Button[] =>
  b ? [prButton(`${b.prId} key`, b.key, effectsOf)] : []

/**
 * A step's or other work's line, `b`, with its PRs. One PR's number ends the name's line, and where it stands leads
 * `text` under it. Each of several is a line of its own under the text.
 */
export function withPrs(
  b: StatusLine,
  text: StatusLine['under'][number] | null,
  prs: readonly PrLine[],
  effectsOf: PrEffectsOf,
): Block[] {
  const { number, lines } = prParts(text?.text ?? null, prs)
  const own = lines.filter(l => l.number === null)
  const ofPrs = lines.flatMap(l => (l.number === null ? [] : [{ ...l, number: l.number }]))
  const under = own.flatMap(l =>
    l.text === null
      ? []
      : [
          {
            text: l.text,
            level: text?.level ?? ('muted' as const),
            ...(l.tone === 'error' ? { isError: true as const } : {}),
          },
        ],
  )
  const trunk = (b.tree ?? []).flatMap(s => (s.is === 'last' ? [] : [{ depth: s.depth, is: 'past' as const }]))

  return [
    {
      ...b,
      under: [...under, ...b.under],
      buttons: [...b.buttons, ...own.flatMap(l => keyOf(l, effectsOf))],
      ...(number ? { numbers: [numberOf(number, effectsOf)] } : {}),
    },
    ...ofPrs.map((l, n): Block => ({
      kind: 'status',
      id: l.id,
      depth: b.depth,
      mark: null,
      name: l.text ?? '',
      isBold: false,
      nameLevel: 'muted',
      ...(l.tone === 'error' ? { nameTone: 'error' as const } : {}),
      stall: null,
      under: [],
      buttons: keyOf(l, effectsOf),
      numbers: [numberOf(l.number, effectsOf)],
      isUnderName: true,
      gapAbove: ofPrs[n - 1]?.button ? CHILD_GAP : INSIDE_GAP,
      ...(trunk.length > 0 ? { tree: trunk } : {}),
    })),
  ]
}

/** The open PRs that no step or work on the page has, on one line. */
export const otherPrsBlocks = ({ text, prs }: OtherPrs, effectsOf: PrEffectsOf): Block[] => [
  { kind: 'gap', id: 'gap other-prs' },
  {
    kind: 'status',
    id: 'other-prs',
    depth: 0,
    mark: null,
    name: text,
    isBold: false,
    nameLevel: 'muted',
    stall: null,
    under: [],
    buttons: [],
    numbers: prs.map(pr => numberOf(pr, effectsOf)),
  },
]
