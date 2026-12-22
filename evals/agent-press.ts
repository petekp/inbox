import { messages } from '../core/domain/press-messages'
import type { Case } from './agent-checks'
import { sha256 } from './eval-receipts'

type FindingPressHow = Exclude<Parameters<typeof messages.finding>[1], 'typed'>

/** A press on one of the case's findings. The case's prompt is the message that press sends. */
type FindingPress = { finding: string; how: FindingPressHow }

/** A case as its file gives it: a `prompt`, or a `press` whose message becomes the prompt. */
export type CaseFile = Omit<Case, 'prompt'> & { prompt?: string; press?: FindingPress }

/** SHA-256 of the model-visible inputs of an agent case, excluding grading-only fields (`checks`/`about`). */
export const caseInputSha = ({ prompt, ledger, toolLedger, files, bin, prViews, delegate, below, history }: Case) =>
  sha256(JSON.stringify({ prompt, ledger, toolLedger, files, bin, prViews, delegate, below, history }))

/** The case with its prompt, built from the press text the inbox sends, so an edit to that text reaches the case. */
export function withPrompt(c: CaseFile): Case {
  if (c.press === undefined) {
    if (c.prompt === undefined) throw new Error(`${c.name}: a case needs a prompt or a press`)
    return { ...c, prompt: c.prompt }
  }
  if (c.prompt !== undefined) throw new Error(`${c.name}: a case with a press takes its prompt from the press`)
  const { finding: id, how } = c.press
  const finding = c.ledger?.findings?.find(f => f.id === id)
  if (finding === undefined) throw new Error(`${c.name}: its press names ${id}, which its ledger has no finding for`)

  return { ...c, prompt: messages.finding(finding, how) }
}
