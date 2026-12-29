import { screenText } from '../core/domain/inbox-text'
import { parseStatus } from '../core/domain/status'
import type { StatusAnswer } from '../core/domain/status'
import { askOverConversation, exclusiveKeys, orderedKeys, runUpdates } from '../core/runtime/session-host'
import type { Ask, UpdateHost } from '../core/runtime/session-host'
import { endTurn, notePrompt, startTurn, turnEnded } from '../core/runtime/session-turns'
import { askAndWriteStatus } from '../core/runtime/status-records'
import type { StatusExchange } from '../core/runtime/status-records'
import type { HostTask, RecordedCallKind, Session } from '../types'
import { HOSTS, limitMs } from './model-agents'
import type { CallAnswer, CallLog, CallOutcome, ReplayDeps, StepCall } from './status-replay'

async function timed(
  deps: ReplayDeps,
  kind: RecordedCallKind,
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

function combineStatusLogs(logs: readonly CallLog[], appliedStatus: StatusAnswer | null): CallLog | null {
  const lastLog = logs[logs.length - 1]
  if (!lastLog) return null
  const outcome: CallOutcome =
    appliedStatus === null && lastLog.outcome === 'delivered' ? 'malformed' : (lastLog.outcome ?? 'delivered')
  return {
    ...lastLog,
    outcome,
    answers: logs.flatMap(l => l.answers),
    ...(logs.length > 1 ? { attemptLimits: logs.map(l => l.overLimit) } : {}),
    appliedStatus,
    ms: logs.reduce((n, l) => n + l.ms, 0),
    thinkingTokens: logs.some(l => l.thinkingTokens !== null)
      ? logs.reduce((n, l) => n + (l.thinkingTokens ?? 0), 0)
      : null,
    costUsd: logs.some(l => l.costUsd !== null) ? logs.reduce((n, l) => n + (l.costUsd ?? 0), 0) : null,
  }
}

function statusOutcomeOf(
  session: Session,
  now: number,
  hadFailureBefore: boolean,
): { appliedStatus: StatusAnswer | null; isFailed: boolean } {
  if (session.overviewFailure !== null && session.overviewFailure.at === now)
    return { appliedStatus: null, isFailed: true }
  const saved = session.lastAnswers.status
  if (saved && saved.at === now && saved.isParsed) {
    return { appliedStatus: parseStatus(saved.text), isFailed: false }
  }
  return { appliedStatus: null, isFailed: hadFailureBefore && session.overviewFailure !== null }
}

/**
 * Runs a single Status call through production `askAndWriteStatus()`, applying `during` between the call's read and
 * its write (just as concurrent host events arrive while a model call is in flight). A replay has no conversation to
 * catch up over, so a reply's answer clears a saved failure, as `runUpdates` has it for a host that cannot catch up.
 */
export async function runStatusViaHost(
  deps: ReplayDeps,
  s: Session,
  read: StatusExchange,
  tasks: HostTask[],
  now: number,
  during: (s: Session) => Session,
  opts?: { appliedAfter?: number },
): Promise<{ session: Session; log: CallLog | null; isFailed: boolean; readSetAt: number | null }> {
  let current = s
  let duringApplied = false
  const statusLogs: CallLog[] = []
  const names = HOSTS[deps.agent]
  const readSetAt = s.ledger.overview?.goal?.setAt ?? null
  const hadFailureBefore = s.overviewFailure !== null

  const ask: Ask = async (prompt, system, kind, report) => {
    if (kind.call === 'away') return null
    const effectiveSystem = kind.call === 'status' && deps.system !== undefined ? deps.system : system
    const r = await timed(deps, kind, prompt, effectiveSystem)
    statusLogs.push(r.log)
    report?.({ model: r.model ?? null, ...(r.error ? { error: r.error } : {}) })
    return r.text
  }

  const excl = exclusiveKeys()
  const ord = orderedKeys()
  const host: UpdateHost<Session> = {
    names,
    now: () => now,
    read: async () => current,
    update: async change => {
      if (statusLogs.length > 0 && !duringApplied) {
        current = during(current)
        duringApplied = true
      }
      current = await change(current)
      return current
    },
    exclusive: fn => excl.run('replay', fn),
    inOrder: fn => ord.run('replay', fn),
    ask,
    delegate: async () => null,
  }

  const appliedAfter = opts?.appliedAfter ?? s.presence.turnsApplied
  await askAndWriteStatus(
    host,
    { s, at: now },
    { exchange: read, ask, isCatchUpImpossible: read.kind === 'reply' },
    tasks,
    appliedAfter,
  )

  const { appliedStatus, isFailed } = statusOutcomeOf(current, now, hadFailureBefore)
  const log = combineStatusLogs(statusLogs, appliedStatus)
  return {
    session: current,
    log,
    isFailed: statusLogs.length > 0 && isFailed,
    readSetAt: statusLogs.length > 0 ? readSetAt : null,
  }
}

/**
 * Runs an integrated reply step (`hasLedgerCalls: true`) through production `notePrompt`/`startTurn` -> `endTurn` ->
 * `turnEnded` -> `runUpdates()`, so ledger updates, `ledger.turn`, expiration, `askAndWriteStatus()`, and freshness
 * follow the exact production lifecycle.
 */
export async function runIntegratedReply(
  deps: ReplayDeps,
  s: Session,
  call: Extract<StepCall, { kind: 'reply' }>,
  now: number,
  during: (s: Session) => Session,
): Promise<{ session: Session; calls: CallLog[]; isFailed: boolean; readSetAt: number | null }> {
  const names = HOSTS[deps.agent]
  const started = call.person === null ? startTurn(s) : notePrompt(names, s, call.person, false, null, true, now).state
  const withActivity: Session = {
    ...started,
    hostTasks: call.tasks ?? started.hostTasks,
    turn: { ...started.turn, activity: [...call.activity] },
  }
  let current = turnEnded(endTurn(names, withActivity, call.reply, false, now), now)
  const ledgerLogs: CallLog[] = []
  const statusLogs: CallLog[] = []
  let duringApplied = false
  let readSetAt: number | null = null
  const hadFailureBefore = current.overviewFailure !== null

  const ask: Ask = async (prompt, system, kind, report) => {
    if (kind.call === 'away') return null
    if (kind.call === 'status') {
      if (statusLogs.length === 0) readSetAt = current.ledger.overview?.goal?.setAt ?? null
      const statusDeps =
        call.answer === undefined
          ? deps
          : { ...deps, ask: async () => ({ text: call.answer ?? null, model: 'fixed answer' }) }
      const effectiveSystem = deps.system !== undefined ? deps.system : system
      const r = await timed(statusDeps, kind, prompt, effectiveSystem)
      statusLogs.push(r.log)
      report?.({ model: r.model ?? null, ...(r.error ? { error: r.error } : {}) })
      return r.text
    }
    const r = await timed(deps, kind, prompt, system)
    ledgerLogs.push(r.log)
    report?.({ model: r.model ?? null, ...(r.error ? { error: r.error } : {}) })
    return r.text
  }

  const excl = exclusiveKeys()
  const ord = orderedKeys()
  const host: UpdateHost<Session> = {
    names,
    now: () => now,
    read: async () => current,
    update: async change => {
      if (statusLogs.length > 0 && !duringApplied) {
        current = during(current)
        duringApplied = true
      }
      current = await change(current)
      return current
    },
    exclusive: fn => excl.run('replay', fn),
    inOrder: fn => ord.run('replay', fn),
    ask,
    delegate: async () => null,
  }

  await runUpdates(host)

  // Mark malformed ledger reply when runUpdates recorded an unparseable answer.
  const ledgerLog = ledgerLogs[0]
  if (
    ledgerLog &&
    ledgerLog.outcome === 'delivered' &&
    current.lastAnswers.ledger?.at === now &&
    !current.lastAnswers.ledger.isParsed
  ) {
    ledgerLog.outcome = 'malformed'
  }
  const { appliedStatus, isFailed } = statusOutcomeOf(current, now, hadFailureBefore)
  const statusLog = combineStatusLogs(statusLogs, appliedStatus)
  const calls: CallLog[] = [...ledgerLogs, ...(statusLog ? [statusLog] : [])]
  return {
    session: current,
    calls,
    isFailed: statusLogs.length > 0 && isFailed,
    readSetAt: statusLogs.length > 0 ? readSetAt : null,
  }
}

/**
 * Runs an integrated catch-up step (`hasLedgerCalls: true`, `kind: 'catch-up'`) through production `runUpdates()` +
 * `askOverConversation()`, applying both ledger catch-up (`appliedCatchUp`) and Status catch-up (`askAndWriteStatus`).
 */
export async function runIntegratedCatchUp(
  deps: ReplayDeps,
  s: Session,
  conversation: string,
  now: number,
  during: (s: Session) => Session,
): Promise<{ session: Session; calls: CallLog[]; isFailed: boolean; readSetAt: number | null }> {
  const names = HOSTS[deps.agent]
  let current: Session = {
    ...turnEnded(s, now),
    presence: { ...turnEnded(s, now).presence, ledgerState: 'behind' },
  }
  const ledgerLogs: CallLog[] = []
  const statusLogs: CallLog[] = []
  let duringApplied = false
  let readSetAt: number | null = null
  const hadFailureBefore = current.overviewFailure !== null

  const ask: Ask = async (prompt, system, kind, report) => {
    if (kind.call === 'away') return null
    if (kind.call === 'status') {
      if (statusLogs.length === 0) readSetAt = current.ledger.overview?.goal?.setAt ?? null
      const effectiveSystem = deps.system !== undefined ? deps.system : system
      const r = await timed(deps, kind, prompt, effectiveSystem)
      statusLogs.push(r.log)
      report?.({ model: r.model ?? null, ...(r.error ? { error: r.error } : {}) })
      return r.text
    }
    const r = await timed(deps, kind, prompt, system)
    ledgerLogs.push(r.log)
    report?.({ model: r.model ?? null, ...(r.error ? { error: r.error } : {}) })
    return r.text
  }

  const excl = exclusiveKeys()
  const ord = orderedKeys()
  const host: UpdateHost<Session> = {
    names,
    now: () => now,
    read: async () => current,
    update: async change => {
      if (statusLogs.length > 0 && !duringApplied) {
        current = during(current)
        duringApplied = true
      }
      current = await change(current)
      return current
    },
    exclusive: fn => excl.run('replay', fn),
    inOrder: fn => ord.run('replay', fn),
    ask,
    delegate: async () => null,
    catchUp: x => askOverConversation({ ask, now: () => now }, names, x, screenText(names, false, null), conversation),
  }

  await runUpdates(host)

  const ledgerLog = ledgerLogs[0]
  if (
    ledgerLog &&
    ledgerLog.outcome === 'delivered' &&
    current.lastAnswers.ledger?.at === now &&
    !current.lastAnswers.ledger.isParsed
  ) {
    ledgerLog.outcome = 'malformed'
  }
  const { appliedStatus, isFailed } = statusOutcomeOf(current, now, hadFailureBefore)
  const statusLog = combineStatusLogs(statusLogs, appliedStatus)
  const calls: CallLog[] = [...ledgerLogs, ...(statusLog ? [statusLog] : [])]
  return {
    session: current,
    calls,
    isFailed: statusLogs.length > 0 && isFailed,
    readSetAt: statusLogs.length > 0 ? readSetAt : null,
  }
}
