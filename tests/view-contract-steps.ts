import type { LooseAskRow, StepRow, StepsPage } from '../core/view/steps-left'
import type { StepsFold } from '../core/view/steps-other'
import type { NoteChoice, NoteSentence, StepsNote } from '../core/view/steps-note'
import { isNoteOpen } from '../core/view/steps-note'
import { stepsFolds } from '../core/view/steps-rows'
import { WAS_PREFIX } from '../core/view/status-page'
import type { StatusRow } from '../core/view/status-page'
import { unfoldedRows } from '../core/view/status-folds'
import { BUTTON, KEY, named, NESTED, notText, prTexts, statusRowTexts, STYLE, text, textsOf } from './view-contract'
import type { Drawn, Expected, FieldName, Rules } from './view-contract'

type Goal = NonNullable<StepsPage['goal']>
type Part = { text: string | null }

const PAGE: Rules<StepsPage> = {
  headingsAt: STYLE,
  goal: NESTED,
  summary: text(p => [p.summary]),
  stop: text(p => [p.stop?.failure ?? null]),
  note: NESTED,
  steps: NESTED,
  done: NESTED,
  needsYou: NESTED,
  notIn: NESTED,
  other: NESTED,
  otherPrs: text(p => (p.otherPrs ? [p.otherPrs.text, ...prTexts(p.otherPrs.prs)] : [])),
}

const GOAL: Rules<Goal> = {
  text: text(g => [g.text]),
  isMet: STYLE,
  was: text(g => [g.was && `${WAS_PREFIX}${g.was}`]),
  bar: notText('It draws as segments, and its label is what a screen reader says for them.'),
}

const NOTE: Rules<StepsNote> = {
  id: KEY,
  title: text(n => [n.title]),
  isOpenAtFirst: STYLE,
  foldId: KEY,
  isEmpty: STYLE,
  sentences: NESTED,
  later: NESTED,
  decidedTitle: NESTED,
  decided: NESTED,
  awaySince: notText('The steps draw their own marks for what changed.'),
  endsAt: notText('The note leaves then.'),
}

type OpenedLines = Pick<StepsNote, 'decidedTitle' | 'later'>

const OPENED: Rules<OpenedLines> = { decidedTitle: text(n => [n.decidedTitle]), later: text(n => [n.later]) }

const SENTENCE: Rules<NoteSentence> = {
  id: KEY,
  mark: STYLE,
  tone: STYLE,
  text: text(x => [x.text]),
}

const CHOICE: Rules<NoteChoice> = {
  id: KEY,
  text: text(c => [c.text]),
  why: text(c => [c.why]),
  reply: text(c => [c.reply.key?.label ?? null, c.reply.result?.text ?? null]),
}

const STEP: Rules<StepRow> = {
  id: KEY,
  mark: STYLE,
  tone: STYLE,
  isRunning: STYLE,
  name: text(s => [s.name]),
  owner: notText('It is a few words that repeat down the page, so the test of the steps checks it on each one.'),
  text: text(s => [s.text]),
  prs: text(s => prTexts(s.prs)),
  changedAwayAt: STYLE,
  rows: NESTED,
}

const ASK: Rules<LooseAskRow> = {
  id: KEY,
  mark: STYLE,
  tone: STYLE,
  name: text(a => [a.name]),
  text: text(a => [a.text]),
  ask: BUTTON,
}

const FOLD: Rules<StepsFold> = { id: KEY, text: text(f => [f.text]), rows: NESTED }

const PART: Rules<Part> = { text: text(p => [p.text]) }

export function stepsTexts(page: StepsPage, d: Drawn, isUnfolded: (id: string) => boolean): Expected[] {
  const rowsOf = (rows: StatusRow[]) => unfoldedRows(rows, isUnfolded).flatMap(r => statusRowTexts(r, d))
  const { goal, note, needsYou, notIn, other } = page
  const isNoteShown = note !== null && isNoteOpen(note, isUnfolded)

  return [
    ...textsOf('steps page', PAGE, page, d),
    ...(goal ? textsOf('steps goal', GOAL, goal, d) : []),
    ...(note ? textsOf('steps note', NOTE, note, d) : []),
    ...(isNoteShown
      ? [
          ...note.sentences.flatMap(x => textsOf('steps note sentence', SENTENCE, x, d)),
          ...textsOf('steps note opened', OPENED, { decidedTitle: note.decidedTitle, later: note.later }, d),
          ...note.decided.flatMap(c => textsOf('steps note choice', CHOICE, c, d)),
        ]
      : []),
    ...page.steps.flatMap(s => [...textsOf('steps step', STEP, s, d), ...rowsOf(s.rows)]),
    ...(needsYou ? textsOf('steps part', PART, needsYou, d) : []),
    ...(needsYou?.asks ?? []).flatMap(a => textsOf('steps ask', ASK, a, d)),
    ...rowsOf(needsYou?.rows ?? []),
    ...(notIn ? [...textsOf('steps part', PART, notIn, d), ...rowsOf(notIn.rows)] : []),
    ...(other ? [...textsOf('steps part', PART, other, d), ...rowsOf(other.rows)] : []),
    ...stepsFolds(page).flatMap(f => [
      ...textsOf('steps fold', FOLD, f, d),
      ...(isUnfolded(f.id) ? rowsOf(f.rows) : []),
    ]),
  ]
}

export function openStepsFoldIds(page: StepsPage): string[] {
  const { note } = page

  return [...stepsFolds(page).map(f => f.id), ...(note && !note.isOpenAtFirst && !note.isEmpty ? [note.foldId] : [])]
}

export const stepsTextFields = (): FieldName[] => [
  ...named('steps page', PAGE),
  ...named('steps goal', GOAL),
  ...named('steps note', NOTE),
  ...named('steps note sentence', SENTENCE),
  ...named('steps note opened', OPENED),
  ...named('steps note choice', CHOICE),
  ...named('steps step', STEP),
  ...named('steps ask', ASK),
  ...named('steps fold', FOLD),
  ...named('steps part', PART),
]
