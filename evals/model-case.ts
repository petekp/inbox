import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { buildPrompt, systemText } from '../core/domain/ledger-prompt'
import { screenText } from '../core/domain/inbox-text'
import { transcriptCatchUpPrompt } from '../core/domain/catch-up-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { recordItem } from '../core/runtime/record-tool'
import type { Exchange, Ledger } from '../types'
import { HOSTS, type Agent } from './model-agents'
import type { Check } from './model-checks'

export const NOW = 100

export type Case = {
  name: string
  about: string
  ledger: Partial<Ledger>
  recordQuestion?: { at: number; ask: string; options: string[]; rec?: string }
  exchange: Partial<Omit<Exchange, 'screen'>>
  /** What the inbox shows, built with `screenText` for each agent's host. Closed when left out. */
  screen?: { isOpen: boolean; tab?: string; isPage?: boolean }
  /** A conversation to catch the ledger up on, in place of the exchange's per-reply update. */
  catchUp?: string
  checks: Check[]
  min?: Partial<Record<Agent, number>>
}

function startingLedger(agent: Agent, c: Case): Ledger {
  const before = upgradeLedger({ ...EMPTY, ...c.ledger } as Ledger)
  if (c.recordQuestion === undefined) return before

  const { at, ...question } = c.recordQuestion
  if (!Number.isFinite(at) || at > NOW || (c.exchange.turn ?? before.turn) !== before.turn)
    throw new Error(`${c.name}: record the question on the reply's turn before grading`)

  const { ledger, result } = recordItem(HOSTS[agent], before, { ...question, kind: 'question' }, at, TOOL_FIELDS)
  const added = ledger.items.find(i => !before.items.some(old => old.id === i.id))
  if (added?.kind !== 'question' || added.from !== 'record' || added.turn !== before.turn)
    throw new Error(`${c.name}: the record tool did not add the question. ${result}`)

  return ledger
}

/** The ledger and exchange a case starts from, and the system text and prompt the model reads. */
export function inputs(agent: Agent, c: Case) {
  const ledger = startingLedger(agent, c)
  const ex: Exchange = {
    person: null,
    trigger: null,
    activity: [],
    reply: '',
    turn: ledger.turn,
    press: null,
    tasks: [],
    screen: screenText(
      HOSTS[agent],
      c.screen?.isOpen ?? false,
      c.screen?.tab === undefined ? null : { label: c.screen.tab, isPage: c.screen.isPage ?? false },
    ),
    ...c.exchange,
  }
  const host = HOSTS[agent]
  const prompt =
    c.catchUp === undefined ? buildPrompt(ledger, ex) : transcriptCatchUpPrompt(ledger, ex.screen, c.catchUp)

  return { ledger, ex, prompt, system: systemText(host) }
}
