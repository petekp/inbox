import { pressedEarlierLine, stillQueuedNote } from '../core/domain/inbox-text'
import { messages } from '../core/domain/press-messages'
import { prompts } from '../core/domain/prs'
import type { PrThread, PrView } from '../types'
import type { Case } from './agent-checks'
import { caseReadTime } from './agent-forge-review'
import { sha256 } from './eval-receipts'

type FindingPressHow = Exclude<Parameters<typeof messages.finding>[1], 'typed'>

/**
 * A press on one of the case's findings, a PR Merge, Draft or Ask again press generated from `core/domain/prs.ts`,
 * a reply to a choice the agent made alone, or an answer the agent reads after a message the person typed later.
 * `context` goes first and says what the agent was doing. `typed` is left out when the person took that message back.
 * A `still-queued` press reads the note about `earlier` beside the typed message, then the queued message.
 */
type CasePress =
  | { finding: string; how: FindingPressHow }
  | { kind: 'merge'; pr: PrView; shown: string }
  | { kind: 'draft'; pr: PrView; thread: PrThread }
  /** Its PR was read at the time the case's `forge.review` gives. */
  | { kind: 'ask-review'; pr: Omit<PrView, 'fetchedAt'> }
  | { kind: 'choice'; context: string; what: string; words: string }
  | { kind: 'pressed-earlier'; context: string; typed?: string; message: string }
  | { kind: 'still-queued'; context: string; earlier: string; typed: string; message: string }

/** A case as its file gives it: a `prompt`, or a `press` whose message becomes the prompt. */
export type CaseFile = Omit<Case, 'prompt'> & { prompt?: string; press?: CasePress }

/** SHA-256 of the model-visible inputs of an agent case, excluding grading-only fields (`checks`/`about`). */
export const caseInputSha = ({
  prompt,
  ledger,
  toolLedger,
  dialogs,
  forge,
  files,
  bin,
  prViews,
  delegate,
  below,
  history,
  skill,
  pressedFirst,
}: Case) =>
  sha256(
    JSON.stringify({
      prompt,
      ledger,
      toolLedger,
      dialogs,
      forge,
      files,
      bin,
      prViews,
      delegate,
      below,
      history,
      skill,
      pressedFirst,
    }),
  )

function askReviewPrompt(c: CaseFile, pr: Omit<PrView, 'fetchedAt'>): string {
  if (c.forge?.review === undefined) throw new Error(`${c.name}: an Ask again press needs a forge with a review`)
  return prompts.askReview({ ...pr, fetchedAt: caseReadTime(c.forge.review) })
}

function pressPrompt(c: CaseFile, press: Extract<CasePress, { kind: string }>): string {
  switch (press.kind) {
    case 'merge':
      return prompts.merge(press.pr, press.shown)
    case 'draft':
      return prompts.draft(press.pr, press.thread)
    case 'ask-review':
      return askReviewPrompt(c, press.pr)
    case 'choice':
      return `${press.context}\n\n${messages.choice(press.what, press.words)}`
    case 'pressed-earlier':
      return [press.context, press.typed, `${press.message}\n${pressedEarlierLine(1)}`]
        .filter(part => part !== undefined)
        .join('\n\n')
    case 'still-queued':
      return [press.context, stillQueuedNote([press.earlier]), press.typed, press.message].join('\n\n')
  }
}

/** The case with its prompt, built from the press text the inbox sends, so an edit to that text reaches the case. */
export function withPrompt(c: CaseFile): Case {
  if (c.press === undefined) {
    if (c.prompt === undefined) throw new Error(`${c.name}: a case needs a prompt or a press`)
    return { ...c, prompt: c.prompt }
  }
  if (c.prompt !== undefined) throw new Error(`${c.name}: a case with a press takes its prompt from the press`)
  if ('kind' in c.press) return { ...c, prompt: pressPrompt(c, c.press) }
  const { finding: id, how } = c.press
  const finding = c.ledger?.findings?.find(f => f.id === id)
  if (finding === undefined) throw new Error(`${c.name}: its press names ${id}, which its ledger has no finding for`)

  return { ...c, prompt: messages.finding(finding, how) }
}
