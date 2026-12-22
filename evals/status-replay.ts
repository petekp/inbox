import { childStarted, childWorked, delegatesSettled } from '../core/domain/children'
import type { HerdrAgent } from '../core/remote/herdr'
import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { applyExchangeUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { buildPrompt, systemText } from '../core/domain/ledger-prompt'
import { hostStatusSystem } from '../core/domain/status-prompt'
import { statusRetry } from '../core/domain/status-retry'
import { isActiveReply, withChangeNoted } from '../core/domain/status-freshness'
import { screenText } from '../core/domain/inbox-text'
import type { StatusCallInput } from '../core/domain/status-prompt'
import { askStatus } from '../core/domain/status'
import type { StatusAnswer } from '../core/domain/status'
import { childEnded, lookEnded, lookStarted } from '../core/domain/status-children'
import { emptySession } from '../core/view/session-files'
import { appliedStatus, failedStatus, isStatusCallCurrent } from '../core/runtime/session-status'
import { statusCallPrompt } from '../core/runtime/status-records'
import type { StatusExchange, StatusRecord } from '../core/runtime/status-records'
import { statusPage } from '../core/view/status-page'
import { goalPressed } from '../core/domain/goal-press'
import { GOAL_KEYS_ID } from '../core/view/status-keys'
import type { RowPress } from '../core/domain/presses'
import type { StatusPage } from '../core/view/status-page'
import type { CallKind, ChildKind, Exchange, HostTask, Item, Ledger, Place, Session } from '../types'
import { factsAfter, factsForPage } from './status-facts'
import { piecesForPage } from './status-rule-helpers'
import type { Facts, FactsChange } from './status-facts'
import { pageText } from './status-page-text'
import { HOSTS, limitMs } from './model-agents'
import type { Agent } from './model-agents'

/** Per-attempt / per-call delivery outcome. Operational failures are excluded from semantic tallies. */
type CallOutcome = 'delivered' | 'malformed' | 'timeout' | 'overLimit' | 'infraError'

/** Something a host reports between calls, which the replay runs through the host's own reducers. */
type HostEvent =
  | { child: 'start'; ref: string; kind: ChildKind; name: string }
  | { child: 'act'; ref: string }
  | { child: 'end'; ref: string }
  /** The delegate with `ref` finishes: Herdr shows it done, and every other running delegate still working. */
  | { child: 'finish'; ref: string }
  /** Herdr shows the delegate with `ref` working, with `focus` as its session's focus. */
  | { child: 'focus'; ref: string; focus: string }
  /** The person shows the Status tab for this many seconds. */
  | { look: number }
  /** An ask opens or closes, in a replay that runs no ledger call. */
  | { askOpens: { id: string; ask: string; kind?: Item['kind']; options?: string[] } }
  | { askCloses: string }
  /** The person presses Remove goal, or types a goal, through the host's own press. */
  | { press: 'remove-goal' }
  | { press: 'type'; text: string }

/** The Status call a step runs, and what it reads. */
type StepCall =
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

export type Replay = {
  name: string
  about: string
  /** Each reply runs the ledger call, then the Status call, as the product does. Else the steps open and close asks. */
  hasLedgerCalls: boolean
  /** A short case: it runs 5 times per model, and each model's runs are judged apart. Else 3 runs, judged together. */
  isShort?: true
  start: { ledger: Partial<Ledger>; facts: Facts; place?: Place }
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

type ReplayDeps = {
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

function itemOf(e: Extract<HostEvent, { askOpens: unknown }>['askOpens'], turn: number, at: number): Item {
  return {
    id: e.id,
    kind: e.kind ?? 'question',
    label: null,
    ask: e.ask,
    options: e.options ?? [],
    rec: null,
    helps: [],
    turn,
    at,
    from: 'record',
  }
}

/** What Herdr shows at `now`: every running delegate working, but the one with `ref` as `shown` says. */
function herdrShows(o: Ledger['overview'], ref: string, shown: HerdrAgent, now: number): Ledger['overview'] {
  const running = (o?.children ?? []).filter(c => c.kind === 'delegate' && c.endedAt === null)
  const agent = (r: string): HerdrAgent => (r === ref ? shown : { status: 'working', focus: null })

  return delegatesSettled(o, new Map(running.map(c => [c.ref.replace(/^herdr:/, ''), agent(c.ref)])), now)
}

function withEvent(s: Session, e: HostEvent, now: number): Session {
  const o = s.ledger.overview
  const withStatus = (overview: Ledger['overview']) => ({ ...s, ledger: { ...s.ledger, overview } })
  if ('child' in e) {
    if (e.child === 'start') return withStatus(childStarted(o, e, now))
    if (e.child === 'finish') return withStatus(herdrShows(o, e.ref, { status: 'done', focus: null }, now))
    if (e.child === 'focus') return withStatus(herdrShows(o, e.ref, { status: 'working', focus: e.focus }, now))
    return withStatus(e.child === 'act' ? childWorked(o, e.ref, now) : childEnded(o, e.ref, now))
  }
  if ('look' in e) return withStatus(lookEnded(lookStarted(o, now), now + e.look * 1000, 'all'))
  if ('press' in e) {
    const press: RowPress =
      e.press === 'type' ? { action: 'type', id: GOAL_KEYS_ID, text: e.text } : { action: e.press, id: GOAL_KEYS_ID }
    const r = goalPressed(s.ledger, press, kind => ({ kind, action: GOAL_KEYS_ID, text: e.press, at: now }), now)
    // A Remove goal press with no goal set finds nothing, as in the product; the step's rules report the miss.
    return 'stale' in r ? s : { ...s, ledger: r.ledger }
  }
  if ('askOpens' in e)
    return { ...s, ledger: { ...s.ledger, items: [...s.ledger.items, itemOf(e.askOpens, s.ledger.turn, now)] } }

  return { ...s, ledger: { ...s.ledger, items: s.ledger.items.filter(i => i.id !== e.askCloses) } }
}

async function timed(
  deps: ReplayDeps,
  kind: CallKind,
  prompt: string,
  system: string,
): Promise<CallAnswer & { log: CallLog }> {
  const clock = deps.clock ?? Date.now
  const started = clock()
  const answer = await deps.ask(prompt, system, kind)
  const ms = answer.callMs ?? clock() - started
  const limit = limitMs(deps.agent, kind.reads)
  const tokens = answer.outputTokens ?? null
  const overLimit = ms > limit ? `took ${Math.round(ms / 1000)} s, past the host's ${limit / 1000} s` : null
  const text = overLimit === null ? answer.text : null
  const outcome: CallOutcome =
    answer.outcome === 'infraError'
      ? 'infraError'
      : overLimit !== null
        ? answer.text === null
          ? 'timeout'
          : 'overLimit'
        : (answer.outcome ?? (text === null ? 'infraError' : 'delivered'))
  const log: CallLog = {
    kind: kind.call,
    answers: [answer.text],
    model: answer.model ?? null,
    ms,
    outputTokens: tokens,
    thinkingTokens: answer.thinkingTokens ?? null,
    costUsd: answer.costUsd ?? null,
    overLimit,
    outcome,
    ...(answer.error ? { error: answer.error } : {}),
    ...(deps.hash ? { promptSha: deps.hash(prompt) } : {}),
  }

  return { ...answer, text, log }
}

/**
 * Runs the Status call on `read`, and applies its answer or saves that it wrote nothing, as a host does. `during` is
 * what changed the session while the call ran: the answer applies to the session it left.
 */
async function statusCall(
  deps: ReplayDeps,
  s: Session,
  read: StatusExchange,
  tasks: HostTask[],
  now: number,
  during: (s: Session) => Session,
): Promise<{ session: Session; log: CallLog; isFailed: boolean; readSetAt: number | null }> {
  const input: StatusCallInput = { last: s.ledger.overview, asks: s.ledger.items, tasks, now }
  const names = HOSTS[deps.agent]
  const prompt = statusCallPrompt(input, read)
  const logs: CallLog[] = []
  const { answer, last } = await askStatus(
    async retry => {
      const kind = { call: 'status', reads: read.kind, isRetry: logs.length > 0 } as const
      const answer = await timed(deps, kind, retry ?? prompt, deps.system ?? hostStatusSystem(names))
      logs.push(answer.log)
      return answer
    },
    statusRetry(input, prompt, read.kind),
  )
  const lastLog = logs[logs.length - 1]!
  const outcome: CallOutcome =
    answer === null && lastLog.outcome === 'delivered' ? 'malformed' : (lastLog.outcome ?? 'delivered')
  const log = {
    ...lastLog,
    outcome,
    answers: logs.flatMap(l => l.answers),
    ...(logs.length > 1 ? { attemptLimits: logs.map(l => l.overLimit) } : {}),
    appliedStatus: answer,
    ms: logs.reduce((n, l) => n + l.ms, 0),
    thinkingTokens: logs.some(l => l.thinkingTokens !== null)
      ? logs.reduce((n, l) => n + (l.thinkingTokens ?? 0), 0)
      : null,
    costUsd: logs.some(l => l.costUsd !== null) ? logs.reduce((n, l) => n + (l.costUsd ?? 0), 0) : null,
  }
  const turns = s.presence.turnsApplied
  const current = during(s)
  const readSetAt = input.last?.goal?.setAt ?? null
  const readRemovedAt = input.last?.goalRemoved?.removedAt ?? null
  const isCatchUp = read.kind === 'catch-up'
  let session =
    answer === null
      ? failedStatus(current, last.text, turns, now, isCatchUp)
      : appliedStatus(current, answer, turns, now, readSetAt, isCatchUp, input.now, readRemovedAt)
  if (answer !== null && isStatusCallCurrent(current, turns)) {
    const overview = withChangeNoted(current.ledger.overview, session.ledger.overview, isActiveReply(read), now)
    session = { ...session, ledger: { ...session.ledger, overview } }
  }

  return { session, log, isFailed: answer === null, readSetAt }
}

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

  return {
    ...base,
    ledger: upgradeLedger({ ...EMPTY, ...replay.start.ledger } as Ledger),
    place: replay.start.place ?? null,
  }
}

/**
 * Runs one step: its host events, then its calls, then the page as it would draw at the step's time. A reply's ledger
 * call that gives no usable answer skips the Status call, as in the product. Its result holds the facts the page's
 * rows pick, and the next step starts from the facts before that pick.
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
  const calls: CallLog[] = []
  let isStatusFailed = false
  let readSetAt: number | null = null
  const call = step.call
  if (call?.kind === 'reply') {
    if (call.person !== null) session = { ...session, ledger: { ...session.ledger, turn: session.ledger.turn + 1 } }
    const ex = exchangeOf(call, deps.agent, session.ledger.turn)
    let isLedgerApplied = true
    if (replay.hasLedgerCalls) {
      const host = HOSTS[deps.agent]
      const kind = { call: 'ledger', reads: 'reply', isRetry: false } as const
      const ledgerAnswer = await timed(deps, kind, buildPrompt(session.ledger, ex), systemText(host))
      const parsed = ledgerAnswer.text === null ? null : parseReply(ledgerAnswer.text, ex)
      if (parsed === null && ledgerAnswer.log.outcome === 'delivered') ledgerAnswer.log.outcome = 'malformed'
      calls.push(ledgerAnswer.log)
      isLedgerApplied = parsed !== null
      if (parsed !== null) session = { ...session, ledger: applyExchangeUpdate(session.ledger, parsed, ex, now, now) }
    }
    session = {
      ...session,
      presence: { ...session.presence, isTurnRunning: false, turnStartedAt: null, lastReplyAt: now },
    }
    if (isLedgerApplied) {
      const fixed = call.answer
      const statusDeps =
        fixed === undefined ? deps : { ...deps, ask: async () => ({ text: fixed, model: 'fixed answer' }) }
      const r = await statusCall(statusDeps, session, { kind: 'reply', exchange: ex }, ex.tasks, now, during)
      ;({ session, isFailed: isStatusFailed, readSetAt } = r)
      calls.push(r.log)
    }
  } else if (call?.kind === 'mid-turn') {
    session = {
      ...session,
      presence: { ...session.presence, isTurnRunning: true, turnStartedAt: minutes(call.turnStartedAt) },
    }
    const turn = { person: call.person, trigger: null, activity: call.activity }
    const r = await statusCall(deps, session, { kind: 'mid-turn', turn }, call.tasks ?? [], now, during)
    ;({ session, isFailed: isStatusFailed, readSetAt } = r)
    calls.push(r.log)
  } else if (call?.kind === 'catch-up') {
    session = {
      ...session,
      presence: { ...session.presence, isTurnRunning: false, turnStartedAt: null, lastReplyAt: now },
    }
    const r = await statusCall(deps, session, { kind: 'catch-up', conversation: call.conversation }, [], now, during)
    ;({ session, isFailed: isStatusFailed, readSetAt } = r)
    calls.push(r.log)
  } else if (call?.kind === 'recorded') {
    const isTurnRunning = call.read.kind === 'mid-turn'
    session = { ...session, presence: { ...session.presence, isTurnRunning, lastReplyAt: isTurnRunning ? null : now } }
    const r = await statusCall(deps, session, call.read, call.tasks, now, during)
    ;({ session, isFailed: isStatusFailed, readSetAt } = r)
    calls.push(r.log)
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
    start: { ledger: { overview: input.last, items: [...input.asks] }, facts: facts.before },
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
