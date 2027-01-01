import {
  CHILD_GAP_PT,
  HEAD_GAP_PT,
  INSIDE_GAP_PT,
  ITEM_GAP_PT,
  LIST_GAP_PT,
  SECTION_GAP_PT,
} from '../../core/view/layout'
import { CHOICE_FIELD } from '../../core/view/choice-reply'
import { deliveryLabel } from '../../core/view/rows'
import { statusRowPads } from '../../core/view/status-gaps'
import { isPrLinePress, statusKeyPlan, toggleFold } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import { WAS_PREFIX } from '../../core/view/status-page'
import type { StatusRow } from '../../core/view/status-page'
import { mergedLine, nameLevelOf, textLevelOf } from '../../core/view/status-page-parts'
import type { PrLine } from '../../core/view/pr-line'
import { prParts } from '../../core/view/pr-line-parts'
import type { PrPart } from '../../core/view/pr-line-parts'
import { pressRowId } from '../../core/view/pr-press'
import { looseAskKeys } from '../../core/view/steps-keys'
import type { LooseAskRow, StepRow, StepsPage } from '../../core/view/steps-left'
import type { OtherPrs, StepsFold } from '../../core/view/steps-other'
import { isNoteOpen } from '../../core/view/steps-note'
import { leastNameRoom } from '../../core/view/steps-owner'
import { systemTextPt } from '../../core/view/text-width'
import { seenByLine } from '../../core/view/steps-rows'
import { CONTINUE_LABEL, CONTINUED_LABEL } from '../../core/view/steps-summary'
import type { Tab } from '../../types'
import type { Result } from '../app.contract'
import type { ChoiceKeys } from './choice-keys'
import { prLineKeyOf } from './pr-line-keys'
import type { PrLineKey } from './pr-line-keys'
import { toneColor } from './row-view'

type Inbox = Result<'loadInbox'>
type Line = Inbox['statusRows'][number]
type IsUnfolded = (id: string) => boolean
type PrKeys = ReadonlyMap<string, PrLineKey>
type StepsProjection = Pick<Inbox, 'statusSummary' | 'statusStop' | 'statusSince' | 'statusRows'>

/** What Status holds for a page with no steps of its own, such as a scope's. */
export const NO_STEPS: Omit<StepsProjection, 'statusRows'> & Pick<Inbox, 'statusResult'> = {
  statusResult: [],
  statusSummary: '',
  statusStop: { key: '', label: '', sentLabel: '', isSent: false, disabled: true, note: '', isFailure: false },
  statusSince: {
    title: '',
    isOpen: false,
    fold: '',
    isEmpty: false,
    sentences: [],
    later: '',
    decidedLabel: '',
    replyHint: '',
    decided: [],
  },
}

/** The client's name for each row tab, as its address and `Place.tab` hold it. */
const CLIENT_TABS: Record<Tab, string> = { needsYou: 'asks', findings: 'findings', prs: 'prs' }

function targetOf(press: StatusKey['press']): string {
  if ('foldId' in press) return press.foldId
  if (isPrLinePress(press)) return pressRowId(press)

  return 'id' in press ? press.id : ''
}

export const statusAction = ({ press, label, emphasis }: StatusKey): Inbox['statusActions'][number] => ({
  key: '',
  action: press.action,
  tab: press.action === 'show-row' ? CLIENT_TABS[press.tab] : '',
  target: targetOf(press),
  text: 'text' in press ? press.text : '',
  label,
  emphasis,
  disabled: !['show-row', 'toggle-fold'].includes(press.action),
})

export const line = (id: string, title: string, values: Partial<Line> = {}): Line => ({
  seen: [],
  id,
  title,
  detail: '',
  depth: 0,
  mark: '',
  kind: 'text',
  color: toneColor(),
  bold: false,
  running: false,
  was: '',
  merged: '',
  stall: '',
  stallColor: '',
  level: 'muted',
  isMutedName: false,
  owner: '',
  ownerColor: toneColor(),
  nameRoom: 0,
  changedAt: 0,
  padTop: LIST_GAP_PT / 2,
  padBottom: LIST_GAP_PT / 2,
  spaceAbove: 0,
  hasChildren: false,
  branch: '',
  jointBeside: '',
  foldOpen: false,
  actions: [],
  numbers: [],
  failure: '',
  ask: '',
  ...values,
})

/** A line of the list, beside the shared row whose gaps it takes, and the lines of its PRs when it has several. */
type Placed = { spacing: StatusRow; line: Line; prs?: Line[] }

/** `key` as a press on its PR's row, which `keys` holds the key of. */
function prAction(key: StatusKey, keys: PrKeys): Line['actions'][number] {
  const press = isPrLinePress(key.press) ? prLineKeyOf(keys, key.press) : null

  return {
    ...statusAction(key),
    action: 'press',
    key: press?.key ?? '',
    disabled: press === null || key.isOut === true,
  }
}

function numberOf({ number, title, open, opening }: PrLine, keys: PrKeys): Line['numbers'][number] {
  const press = open && isPrLinePress(open.press) ? open.press : null
  const { key = '', version = '', pendingText = '' } = (press && prLineKeyOf(keys, press)) ?? {}

  return { text: number, title, row: press ? pressRowId(press) : '', key, version, pendingText, opening: opening ?? '' }
}

const partActions = (part: PrPart, keys: PrKeys) => (part.button ? [prAction(part.button.key, keys)] : [])

/**
 * A step's or other work's line with its PRs. One PR's number ends the name's line, and where it stands leads the text
 * under it. Each of several is a line of its own under the text.
 */
function withPrs({ spacing, line: l }: Placed, prs: readonly PrLine[], keys: PrKeys): Placed {
  const { number, lines } = prParts(l.detail === '' ? null : l.detail, prs)
  const own = lines.filter(part => part.number === null)

  return {
    spacing,
    line: {
      ...l,
      failure: own.find(part => part.tone === 'error')?.text ?? '',
      detail: own.find(part => part.tone !== 'error')?.text ?? '',
      actions: [...l.actions, ...own.flatMap(part => partActions(part, keys))],
      numbers: number ? [numberOf(number, keys)] : [],
    },
    prs: lines.flatMap(part =>
      part.number === null
        ? []
        : line(part.id, part.text ?? '', {
            kind: 'pr',
            depth: l.depth,
            isMutedName: true,
            color: toneColor(part.tone === 'error' ? 'error' : undefined),
            jointBeside: l.hasChildren ? `rails:,${l.depth},` : '',
            actions: partActions(part, keys),
            numbers: [numberOf(part.number, keys)],
          }),
    ),
  }
}

const FOLD_SPACING: StatusRow = { kind: 'work-fold', id: 'more-open-work', depth: 0, text: '', rows: [] }

function rowLine(r: StatusRow): Line {
  const actions = statusKeyPlan(r).map(statusAction)
  if (r.kind === 'subject')
    return line(r.id, r.name, {
      kind: r.kind,
      depth: r.depth,
      mark: r.mark,
      color: toneColor(r.tone),
      isMutedName: nameLevelOf(r, 'plain') === 'muted',
      detail: r.text ?? '',
      stall: r.stall?.text ?? '',
      level: textLevelOf(r),
      running: r.isRunning,
      was: r.was ? WAS_PREFIX + r.was : '',
      merged: r.merged ? mergedLine(r.merged, () => true) : '',
      hasChildren: r.hasChildren,
      actions,
    })
  if (r.kind === 'ask' || r.kind === 'link')
    return line(r.id, r.text, {
      kind: r.kind,
      depth: r.depth,
      isMutedName: r.kind === 'link',
      stall: r.kind === 'link' ? (r.state?.text ?? '') : '',
      stallColor: r.kind === 'link' && r.state?.tone === 'error' ? toneColor('error') : '',
      detail: r.kind === 'ask' ? (r.from ?? '') : '',
      mark: r.mark,
      color: toneColor(r.tone),
      branch: r.branch ?? '',
      actions,
    })
  if (r.kind === 'child')
    return line(r.id, r.name, {
      kind: r.kind,
      depth: r.depth,
      mark: r.mark,
      color: toneColor(r.tone),
      isMutedName: nameLevelOf(r, 'muted') === 'muted',
      detail: r.text ?? '',
      level: textLevelOf(r),
      running: r.isRunning,
      branch: r.branch ?? '',
    })

  return line(r.id, r.text ?? '', {
    kind: r.kind,
    depth: r.depth,
    bold: r.kind === 'part',
    isMutedName: r.kind !== 'part',
    actions,
  })
}

/** A step as a shared row. It always has text, so two steps sit further apart than the lines inside one. */
const stepAsRow = (s: StepRow): StatusRow => ({
  kind: 'subject',
  id: s.id,
  depth: 0,
  mark: s.mark,
  tone: s.tone,
  isRunning: s.isRunning,
  name: s.name,
  text: s.text ?? ' ',
  stall: null,
  merged: null,
  was: null,
  hasChildren: s.rows.length > 0,
  standsFor: null,
  ask: null,
  prs: s.prs,
})

const looseAskAsRow = ({ id, mark, tone, name, ask }: LooseAskRow): StatusRow => ({
  kind: 'ask',
  id,
  depth: 0,
  mark,
  tone,
  text: name,
  ask,
  branch: null,
})

function placedRows(page: StepsPage, isUnfolded: IsUnfolded, keys: PrKeys): Placed[] {
  const placed = (row: StatusRow, values: Partial<Line> = {}): Placed => {
    const drawn = { spacing: row, line: { ...rowLine(row), ...values } }

    return row.kind === 'subject' && row.prs?.length ? withPrs(drawn, row.prs, keys) : drawn
  }
  const rowsOf = (rows: readonly StatusRow[]) => rows.map(r => placed(r))
  const foldOf = ({ id, text, rows }: StepsFold): Placed[] => [
    {
      spacing: FOLD_SPACING,
      line: line(id, text, {
        kind: 'work-fold',
        isMutedName: true,
        foldOpen: isUnfolded(id),
        actions: [statusAction(toggleFold(id, text))],
      }),
    },
    ...(isUnfolded(id) ? rowsOf(rows) : []),
  ]
  const partDepth = page.headingsAt === 'text' ? 1 : 0
  const partOf = (id: string, text: string | null): Placed =>
    placed({ kind: 'part', id, text, description: null, depth: 0 }, { depth: partDepth })
  const { steps, done, needsYou, notIn, other } = page

  return [
    ...steps.flatMap(s => [
      placed(stepAsRow(s), {
        kind: 'step',
        detail: s.text ?? '',
        owner: s.owner?.text ?? '',
        ownerColor: toneColor(s.owner?.tone ?? undefined),
        nameRoom: leastNameRoom(s.name, systemTextPt),
        changedAt: s.changedAwayAt ?? 0,
      }),
      ...rowsOf(s.rows),
    ]),
    ...(done ? foldOf(done) : []),
    ...(needsYou
      ? [
          partOf('needs-you', needsYou.text),
          ...needsYou.asks.map(a =>
            placed(looseAskAsRow(a), {
              kind: 'loose-ask',
              detail: a.text ?? '',
              actions: looseAskKeys(a).map(statusAction),
            }),
          ),
          ...rowsOf(needsYou.rows),
        ]
      : []),
    ...(notIn ? [partOf('not-in', notIn.text), ...rowsOf(notIn.rows)] : []),
    ...(other ? [partOf('other-work', other.text), ...rowsOf(other.rows), ...other.folds.flatMap(foldOf)] : []),
  ]
}

function otherPrsLine({ text, prs }: OtherPrs, padAbove: number, keys: PrKeys): Line {
  const numbers = prs.map(pr => numberOf(pr, keys))
  const l = line('other-prs', text, { isMutedName: true, numbers, nameRoom: systemTextPt(text) })

  return { ...l, spaceAbove: Math.max(0, SECTION_GAP_PT - padAbove - l.padTop) }
}

function stepLines(page: StepsPage, isUnfolded: IsUnfolded, keys: PrKeys): Line[] {
  const placed = placedRows(page, isUnfolded, keys)
  const seen = seenByLine(page)
  const pads = statusRowPads(placed.map(p => p.spacing)).map(({ above, below }, n, all) =>
    placed[n]?.spacing.kind === 'part'
      ? { above: 0, below: Math.max(0, HEAD_GAP_PT - (all[n + 1]?.above ?? 0)) }
      : { above, below },
  )

  const lines = placed.flatMap(({ spacing, line: l, prs = [] }, n) => {
    const pad = pads[n]
    if (pad === undefined) return []
    const isSectionStart = n === 0 || spacing.kind === 'part'
    const isUnderNote = n === 0 && page.note !== null
    const gapAbove = isUnderNote ? ITEM_GAP_PT : SECTION_GAP_PT
    const spaceAbove = isSectionStart ? Math.max(0, gapAbove - (pads[n - 1]?.below ?? 0) - pad.above) : 0

    const own = {
      ...l,
      seen: seen.get(l.id) ?? [],
      padTop: pad.above,
      padBottom: prs.length > 0 ? 0 : pad.below,
      spaceAbove,
    }

    return [
      own,
      ...prs.map((pr, i) => ({
        ...pr,
        padTop: prs[i - 1]?.actions.length ? CHILD_GAP_PT : INSIDE_GAP_PT,
        padBottom: i === prs.length - 1 ? pad.below : 0,
      })),
    ]
  })
  const padAbove = lines.length === 0 ? SECTION_GAP_PT : (pads.at(-1)?.below ?? 0)

  return page.otherPrs ? [...lines, otherPrsLine(page.otherPrs, padAbove, keys)] : lines
}

/**
 * What Status shows under the goal's bar. `resume` is the press that tells the agent to continue, or null when its host
 * takes none. `choiceKeys` holds the presses of each choice the agent made alone, for a host that takes them, and
 * `prKeys` the keys of the presses on a PR's line.
 */
export function projectSteps(
  page: StepsPage,
  isUnfolded: IsUnfolded,
  resume: { key: string; disabled: boolean } | null,
  choiceKeys: ReadonlyMap<string, ChoiceKeys> = new Map(),
  prKeys: PrKeys = new Map(),
): StepsProjection {
  const { summary, stop, note } = page
  const canContinue = stop?.canContinue === true && resume !== null
  const failure = stop?.failure ? `Not sent: ${stop.failure}` : null
  const unconfirmed = stop?.isUnconfirmed ? deliveryLabel('unconfirmed', CONTINUE_LABEL) : null

  return {
    statusSummary: summary ?? '',
    statusStop: {
      key: canContinue ? resume.key : '',
      label: canContinue ? CONTINUE_LABEL : '',
      sentLabel: canContinue ? `✓ ${CONTINUED_LABEL}` : '',
      isSent: stop?.isContinueSent ?? false,
      disabled: !canContinue || resume.disabled,
      note: failure ?? unconfirmed ?? '',
      isFailure: failure !== null,
    },
    statusSince: note
      ? {
          title: note.title,
          isOpen: isNoteOpen(note, isUnfolded),
          fold: note.foldId,
          isEmpty: note.isEmpty,
          sentences: note.sentences.map(({ id, mark, tone, text }) => ({ id, mark, color: toneColor(tone), text })),
          later: note.later ?? '',
          decidedLabel: note.decidedTitle ?? '',
          replyHint: CHOICE_FIELD.placeholder,
          decided: note.decided.map(({ id, text, why, reply }) => {
            const { key, takeBackKey } = choiceKeys.get(id) ?? { key: '', takeBackKey: '' }

            return {
              id,
              text,
              why: why ?? '',
              key,
              takeBackKey,
              label: key === '' ? '' : (reply.key?.label ?? ''),
              command: key === '' ? '' : reply.key?.press.action === 'undo' ? 'undo' : 'reply',
              disabled: key === '',
              note: reply.result?.text ?? '',
              isFailure: reply.result?.tone === 'error',
            }
          }),
        }
      : NO_STEPS.statusSince,
    statusRows: stepLines(page, isUnfolded, prKeys),
  }
}
