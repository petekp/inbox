import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { screenText } from '../core/domain/inbox-text'
import { parseRef } from '../core/domain/pr-refs'
import type { StatusAnswer } from '../core/domain/status'
import type { StatusPr } from '../core/domain/status-prs'
import { emptySession } from '../core/view/session-files'
import type { StatusExchange, StatusRecord } from '../core/runtime/status-records'
import { statusPage } from '../core/view/status-page'
import type { StatusPage } from '../core/view/status-page'
import type { CallKind, Exchange, HostTask, Ledger, Place, PrView, Session } from '../types'
import { factsAfter, factsForPage } from './status-facts'
import { piecesForPage } from './status-rule-helpers'
import type { Facts, FactsChange } from './status-facts'
import { pageText } from './status-page-text'
import { withEvent } from './status-replay-events'
import type { HostEvent } from './status-replay-events'
import { runIntegratedCatchUp, runIntegratedReply, runStatusViaHost } from './status-replay-host'
import { HOSTS } from './model-agents'
import type { Agent } from './model-agents'

/** Per-attempt / per-call delivery outcome. Operational failures are excluded from semantic tallies. */
export type CallOutcome = 'delivered' | 'malformed' | 'timeout' | 'overLimit' | 'infraError'

/** The Status call a step runs, and what it reads. */
export type StepCall =
  /** `answer` stands in for the model's, for a code path no model writes on cue, such as an answer with stray prose. */
  | { kind: 'reply'; person: string | null; activity: string[]; reply: string; tasks?: HostTask[]; answer?: string }
  /** A call during a turn that started `turnStartedAt` minutes into the replay. */
  | { kind: 'mid-turn'; person: string | null; activity: string[]; turnStartedAt: number; tasks?: HostTask[] }
  | { kind: 'catch-up'; conversation: string }
  /** A recorded call's exchange and task list, read as they were. */
  | { kind: 'recorded'; read: StatusExchange; tasks: HostTask[] }

export type Step = {
  label: string
  /** Minutes since the replay started. Each step is later than the one before. */
  at: number
  /** The step's exact time, in place of `at`, for a step from a call record. */
  time?: number
  /** Host events, run at `at` before the call. */
  events?: HostEvent[]
  /** Host events, run at `at` after the Status call reads the session and before its answer applies. */
  eventsDuringCall?: HostEvent[]
  call?: StepCall
  facts?: FactsChange
  /** The judge reads the page after this step. */
  checkpoint?: boolean
  /** The rule or judge check ids of the failure this step was written to reproduce. */
  targets?: string[]
  /**
   * Targets this step is expected to fail until a change is built, each with what it waits on: a rule's or a judge
   * check's id. Its failures here are listed apart, and its target test is left out. A rule's failures still count in
   * its spread over the whole run, unlike a rule's own `until`, which takes it out everywhere.
   */
  until?: Record<string, string>
}

/** An open PR as a fetch reads it: what the Status call is told of it, and whether it is a draft, which the page reads. */
export type OpenPr = StatusPr & { isDraft?: true }

export type Replay = {
  name: string
  about: string
  /** Each reply runs the ledger call, then the Status call, as the product does. Else the steps open and close asks. */
  hasLedgerCalls: boolean
  /** A short case: it runs 5 times per model, and each model's runs are judged apart. Else 3 runs, judged together. */
  isShort?: true
  /** `prs` are the session's open PRs, as the host's fetch read them. */
  start: { ledger: Partial<Ledger>; facts: Facts; place?: Place; prs?: readonly OpenPr[] }
  steps: Step[]
}

/**
 * `costUsd` is what the call cost in US dollars, and `thinkingTokens` the output tokens it spent thinking, as the claude
 * CLI reports them. Codex and agy report neither.
 */
export type CallAnswer = {
  text: string | null
  model?: string | null
  outputTokens?: number | null
  thinkingTokens?: number | null
  costUsd?: number | null
  /** Elapsed time of the final attempt itself (excluding transport retry backoff). */
  callMs?: number
  outcome?: CallOutcome
  error?: string | null
}

/** One model call with `system` as its system text. `kind` says which of the inbox model's calls it is. */
export type ModelCall = (prompt: string, system: string, kind: CallKind) => Promise<CallAnswer>

export type ReplayDeps = {
  agent: Agent
  ask: ModelCall
  clock?: () => number
  /** Optional prompt hasher (passed as SHA-256 from Node runners; omitted in `node:`-free tests). */
  hash?: (text: string) => string
  /** The Status call's system text in place of the agent's host's, as for a copy without one of the goal's rules. */
  system?: string
}

/** What one model call of a step did. */
export type CallLog = {
  kind: 'ledger' | 'status'
  answers: (string | null)[]
  /** The host limit each attempt exceeded, in answer order, on a retried Status call. */
  attemptLimits?: (string | null)[]
  /** The Status answer passed to the host after parsing and filtering any retry. */
  appliedStatus?: StatusAnswer | null
  model: string | null
  ms: number
  outputTokens: number | null
  /** The output tokens the call spent thinking, re-asks included. Null when the model reports none, as Codex and agy do. */
  thinkingTokens: number | null
  /** What the call cost in US dollars, re-asks included. Null when the model reports no cost, as Codex and agy do. */
  costUsd: number | null
  /** Why the host dropped the last attempt, or null when it was within its limits. */
  overLimit: string | null
  /** Classified outcome of the final attempt (omitted on legacy receipts). */
  outcome?: CallOutcome
  /** Transport, auth, budget, or cut-reply error when the call failed before producing a reply. */
  error?: string | null
  /** SHA-256 of the prompt sent on the final attempt (omitted in `node:`-free tests and legacy receipts). */
  promptSha?: string
}

export type StepResult = {
  index: number
  label: string
  now: number
  session: Session
  page: StatusPage
  text: string
  facts: Facts
  calls: CallLog[]
  /** The Status call wrote nothing at this step. */
  isStatusFailed: boolean
  /** Whether any call in this step failed operationally (`timeout`, `overLimit`, or `infraError`). */
  isOperationalFailure?: boolean
  /** When the goal the step's Status call read was set, or null when it read none or the step ran no call. */
  readSetAt: number | null
}

/** When every replay starts. A fixed time, so a replay's prompts are the same from run to run. */
const REPLAY_START = Date.UTC(2026, 9, 1, 9, 0)

export const minutes = (m: number) => REPLAY_START + m * 60_000

function exchangeOf(call: Extract<StepCall, { kind: 'reply' }>, agent: Agent, turn: number): Exchange {
  return {
    person: call.person,
    trigger: null,
    activity: call.activity,
    reply: call.reply,
    turn,
    press: null,
    screen: screenText(HOSTS[agent], false, null),
    tasks: call.tasks ?? [],
  }
}

/** The session a replay starts from. */
export function startSession(replay: Pick<Replay, 'start'>): Session {
  const base = emptySession()
  const prs = replay.start.prs ?? []
  const linked = prs.length === 0 ? {} : { prs: prs.map(pr => pr.ref) }

  return {
    ...base,
    ledger: upgradeLedger({ ...EMPTY, ...linked, ...replay.start.ledger } as Ledger),
    prViews: { ...base.prViews, views: openPrViewsOf(prs) },
    place: replay.start.place ?? null,
  }
}

/** The views a fetch leaves for open PRs. A PR with no title has no view, since no fetch has read it. */
export const openPrViewsOf = (prs: readonly OpenPr[]): Record<string, PrView> =>
  Object.fromEntries(
    prs.flatMap(({ ref, title, isDraft = false }): [string, PrView][] => {
      if (title === null) return []
      const { repo, number } = parseRef(ref)
      const view: PrView = {
        ref,
        number: Number(number),
        title,
        url: `https://github.com/${repo}/pull/${number}`,
        isDraft,
        state: 'OPEN',
        base: 'main',
        mergeable: 'MERGEABLE',
        reviewDecision: 'REVIEW_REQUIRED',
        checks: [],
        threads: [],
        isYours: true,
        wasSeenOpen: true,
        error: null,
      }
      return [[ref, view]]
    }),
  )

/**
 * Runs one step: its host events, then its calls through production lifecycle functions (`runUpdates` for integrated
 * replays, `askAndWriteStatus` for standalone Status calls), then the page as it would draw at the step's time.
 */
async function runStep(
  replay: Replay,
  deps: ReplayDeps,
  s: Session,
  step: Step,
  index: number,
  facts: Facts,
): Promise<{ result: StepResult; facts: Facts }> {
  const now = step.time ?? minutes(step.at)
  let session = (step.events ?? []).reduce((x, e) => withEvent(x, e, now), s)
  const during = (x: Session) => (step.eventsDuringCall ?? []).reduce((y, e) => withEvent(y, e, now), x)
  let calls: CallLog[] = []
  let isStatusFailed = false
  let readSetAt: number | null = null
  const call = step.call
  if (call?.kind === 'reply') {
    if (replay.hasLedgerCalls) {
      const r = await runIntegratedReply(deps, session, call, now, during)
      ;({ session, calls, isFailed: isStatusFailed, readSetAt } = r)
    } else {
      if (call.person !== null) session = { ...session, ledger: { ...session.ledger, turn: session.ledger.turn + 1 } }
      const ex = exchangeOf(call, deps.agent, session.ledger.turn)
      session = {
        ...session,
        presence: { ...session.presence, isTurnRunning: false, turnStartedAt: null, lastReplyAt: now },
      }
      const fixed = call.answer
      const statusDeps =
        fixed === undefined ? deps : { ...deps, ask: async () => ({ text: fixed, model: 'fixed answer' }) }
      const r = await runStatusViaHost(statusDeps, session, { kind: 'reply', exchange: ex }, ex.tasks, now, during)
      ;({ session, isFailed: isStatusFailed, readSetAt } = r)
      if (r.log) calls = [r.log]
    }
  } else if (call?.kind === 'mid-turn') {
    session = {
      ...session,
      presence: { ...session.presence, isTurnRunning: true, turnStartedAt: minutes(call.turnStartedAt) },
    }
    const turn = { person: call.person, trigger: null, activity: call.activity }
    const r = await runStatusViaHost(deps, session, { kind: 'mid-turn', turn }, call.tasks ?? [], now, during)
    ;({ session, isFailed: isStatusFailed, readSetAt } = r)
    if (r.log) calls = [r.log]
  } else if (call?.kind === 'catch-up') {
    if (replay.hasLedgerCalls) {
      const r = await runIntegratedCatchUp(deps, session, call.conversation, now, during)
      ;({ session, calls, isFailed: isStatusFailed, readSetAt } = r)
    } else {
      session = {
        ...session,
        presence: { ...session.presence, isTurnRunning: false, turnStartedAt: null, lastReplyAt: now },
      }
      const r = await runStatusViaHost(
        deps,
        session,
        { kind: 'catch-up', conversation: call.conversation },
        [],
        now,
        during,
      )
      ;({ session, isFailed: isStatusFailed, readSetAt } = r)
      if (r.log) calls = [r.log]
    }
  } else if (call?.kind === 'recorded') {
    const isTurnRunning = call.read.kind === 'mid-turn'
    session = { ...session, presence: { ...session.presence, isTurnRunning, lastReplyAt: isTurnRunning ? null : now } }
    const r = await runStatusViaHost(deps, session, call.read, call.tasks, now, during)
    ;({ session, isFailed: isStatusFailed, readSetAt } = r)
    if (r.log) calls = [r.log]
  }
  const page = statusPage(session, now)
  const overview = session.ledger.overview
  const after = factsForPage(factsAfter(facts, step.facts), overview?.goal?.text ?? null)
  const isOperationalFailure = calls.some(
    c => c.outcome === 'timeout' || c.outcome === 'overLimit' || c.outcome === 'infraError',
  )
  const result = {
    index,
    label: step.label,
    now,
    session,
    page,
    text: pageText(page),
    calls,
    isStatusFailed,
    ...(isOperationalFailure ? { isOperationalFailure: true } : {}),
    readSetAt,
  }

  return { result: { ...result, facts: piecesForPage(after, overview ?? null) }, facts: after }
}

/** Runs every step of `replay` in order, each on the session the step before left. */
export async function runReplay(replay: Replay, deps: ReplayDeps): Promise<StepResult[]> {
  const results: StepResult[] = []
  let session = startSession(replay)
  let facts: Facts = { ...replay.start.facts, changed: [] }
  for (const [index, step] of replay.steps.entries()) {
    const r = await runStep(replay, deps, session, step, index, facts)
    results.push(r.result)
    session = r.result.session
    facts = r.facts
  }

  return results
}

/**
 * A one-step replay that starts from a call record: the Status and asks the call read, and the exchange it read, at
 * the time it ran. Its facts are the author's, since a record holds only what the call saw.
 */
export function replayFromRecord(
  record: Pick<StatusRecord, 'input' | 'exchange'>,
  name: string,
  facts: { before: Facts; after: FactsChange },
): Replay {
  const { input, exchange } = record

  return {
    name,
    about: `Starts from a recorded ${exchange.kind} call.`,
    hasLedgerCalls: false,
    start: {
      ledger: {
        overview: input.last,
        items: [...input.asks],
        findings: [...(input.findings ?? [])],
        closedFindings: [...(input.closedFindings ?? [])],
      },
      facts: facts.before,
      prs: input.prs ?? [],
    },
    steps: [
      {
        label: 'the recorded call',
        at: (input.now - REPLAY_START) / 60_000,
        time: input.now,
        call: { kind: 'recorded', read: exchange, tasks: [...input.tasks] },
        facts: facts.after,
      },
    ],
  }
}
