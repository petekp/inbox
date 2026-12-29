import { absenceOf } from '../core/domain/presence'
import { tellAway } from '../core/runtime/away-calls'
import type { AwaySentence, CallKind, Session } from '../types'
import { awayFailures, NOW } from './away-cases'
import type { AwayCase } from './away-cases'

type Ask = (prompt: string, system: string, kind: CallKind) => Promise<string | null>

type Played = {
  /** What the person would read: the answer's sentences that the code kept. */
  shown: AwaySentence[]
  failed: string[]
}

/** The case's one call, made and applied by the code the hosts run, with `ask` as the model. */
export async function playAway(c: AwayCase, ask: Ask): Promise<Played> {
  let s: Session = c.session
  const calls: string[] = []
  await tellAway<Session>({
    now: () => NOW,
    read: async () => s,
    update: async change => (s = await change(s)),
    inOrder: fn => fn(),
    ask: (prompt, system, kind) => {
      calls.push(prompt)
      return ask(prompt, system, kind)
    },
  })
  if (calls.length !== 1) throw new Error(`${c.name}: ${calls.length} calls ran, not 1`)
  const note = absenceOf(s, NOW)?.note
  const shown = (note?.held ?? note?.answer)?.sentences ?? []
  const isAnswered = note?.call?.outcome === 'answered'

  return {
    shown,
    failed: [
      ...(isAnswered ? [] : ['the code could keep no sentence of the answer']),
      ...awayFailures(shown, c.checks),
    ],
  }
}
