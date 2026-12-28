import { prNeedsYou, readiness } from '../domain/prs'
import { MAX_OPTIONS } from '../domain/field-limits'
import type {
  LocalPressOutcome,
  SessionKey,
  SessionRole,
  SessionState,
  SessionSummary,
  SummaryAsk,
  SummaryDelegate,
  SummaryFinding,
  SummaryPr,
  SummaryRowFeedback,
} from '../domain/session-tree'
import { lostTurn } from '../domain/presence'
import { resumeOf, stopText } from '../view/banners'
import { takesRemoteResume } from './remote-commands'
import { withDialogRow, type OpenDialog } from '../view/dialog-row'
import { feedbackText, feedbackTone, isAgain, outAction, pressOutAction } from '../view/feedback'
import { threadSentIn } from '../view/pr-rows'
import type { RowView } from '../view/rows'
import type { SessionView } from '../view/session-view'
import { heldWorkOf } from '../view/status-goal-page'
import { needsNothing } from '../view/steps-known'
import { isDelegateSettled } from '../domain/status-children'
import type { Session } from '../../types'

type SummaryInput = {
  sessionKey: SessionKey
  sessionId: string
  provider: string
  client: string
  host: string
  name: string
  project: string | null
  agent: string
  role?: SessionRole
  explicitParentKey?: SessionKey | null
  nativeParentKey?: SessionKey | null
  state?: SessionState
  writtenAt: number
  pid?: number | null
  session: Session
  view: SessionView
  openDialog?: OpenDialog | null
  canFocus?: boolean
  remoteActions?: readonly string[]
  unreachableSince?: number | null
  unreachableWhy?: string | null
  pressOutcomes?: Readonly<Record<string, LocalPressOutcome>>
}

function cutSummaryText(text: string, max = 140): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
}

function holdsUpSubjectsOf(s: Session, itemId: string): string[] {
  return heldWorkOf(s.ledger.overview, itemId).map(w => w.name)
}

function toSummaryRowFeedback(row: RowView, s: Session): SummaryRowFeedback | null {
  const last = s.lastActions[row.id]
  const f = row.feedback
  const explained = isAgain(last, 'explain', pressOutAction(last, f) === 'explain')
  if (!f) return explained ? { text: '', explained: true } : null
  const isExplaining = outAction(last, f) === 'explain'
  return {
    text: cutSummaryText(feedbackText(f, 'herdr', row.otherMachine?.name ?? null), 100),
    tone: feedbackTone(f),
    ...(isExplaining ? { isExplaining: true } : {}),
    ...(explained ? { explained: true } : {}),
  }
}

/** Longer than an agent's own note can be, since an answer copied from a host's dialog has no limit on its note. */
const MAX_OPTION_NOTE = 400

/** The notes of `options` that have one, or null when none does. */
function toOptionDescriptions(
  options: readonly string[],
  descriptions: Readonly<Record<string, string>>,
): Record<string, string> | null {
  const noted = options.flatMap(option => {
    const note = Object.hasOwn(descriptions, option) ? descriptions[option] : undefined
    return note ? [[option, cutSummaryText(note, MAX_OPTION_NOTE)] as const] : []
  })
  return noted.length > 0 ? Object.fromEntries(noted) : null
}

function toSummaryAsk(s: Session, row: RowView, view: SessionView, openDialog: OpenDialog | null): SummaryAsk {
  const item = row.item
  const isDialog = row.type === 'dialog'
  const underAsk = item?.context ?? item?.instructions ?? (isDialog ? row.contextLine : null)
  const isPermission = isDialog && (openDialog?.kind === 'permission' || row.id.startsWith('dialog:permission:'))
  const kind: SummaryAsk['kind'] = isPermission
    ? 'permission'
    : isDialog
      ? 'dialog'
      : row.type === 'task'
        ? 'task'
        : 'question'
  const desktopOnly =
    kind === 'task' &&
    (item?.options.length ?? 0) === 0 &&
    (item?.helps.length ?? 0) > 0 &&
    item!.helps.every(h => h.kind === 'open' || h.kind === 'terminal')
  const feedback = toSummaryRowFeedback(row, s)
  const options = (item?.options ?? []).slice(0, MAX_OPTIONS)
  const optionDescriptions = toOptionDescriptions(options, item?.optionDescriptions ?? {})

  return {
    id: row.id,
    kind,
    title: cutSummaryText(row.title, 160),
    context: underAsk ? cutSummaryText(underAsk, 160) : null,
    options,
    ...(optionDescriptions ? { optionDescriptions } : {}),
    rec: item?.rec ?? null,
    recReason: item?.recReason ? cutSummaryText(item.recReason, 120) : null,
    isDesignChoice: item?.kind === 'question' && item.isDesignChoice === true && item.options.length >= 2,
    desktopOnly,
    at: isDialog ? (row.at ?? 0) : (row.at ?? s.presence.lastReplyAt ?? 0),
    holdsUp: holdsUpSubjectsOf(s, row.id),
    actions: row.actions.map(a => a.label).slice(0, 6),
    rowVersion: view.drawnVersions.rows[row.id] ?? null,
    ...(feedback ? { feedback } : {}),
  }
}

function toSummaryFinding(row: RowView, view: SessionView, s: Session): SummaryFinding | null {
  if (!row.finding) return null
  const feedback = toSummaryRowFeedback(row, s)
  return {
    id: row.id,
    kind: row.finding.kind,
    title: cutSummaryText(row.title, 140),
    detail: row.detail ? cutSummaryText(row.detail, 140) : null,
    path: row.finding.path,
    at: row.at ?? row.finding.at,
    rowVersion: view.drawnVersions.rows[row.id] ?? null,
    ...(feedback ? { feedback } : {}),
  }
}

function toSummaryPr(s: Session, view: SessionView, agent: string, d: SessionView['prs']['drawn'][number]): SummaryPr {
  const isSent = threadSentIn(view.lastActions)
  const status = readiness(d.pr, isSent, agent)
  const hasDanger = status.status === 'blocked'
  const tone: SummaryPr['tone'] = hasDanger ? 'error' : status.status === 'waiting' ? 'warning' : 'notice'
  return {
    ref: d.pr.ref,
    number: d.pr.number,
    title: cutSummaryText(d.pr.title, 120),
    status: cutSummaryText(status.text, 120),
    tone,
    isBranchOwner: s.prViews.branchRef === d.pr.ref || view.prs.branchRef === d.pr.ref,
    updatedAt: d.pr.fetchedAt ?? 0,
    actions: [],
    headSha: d.pr.headSha ?? null,
    ...(d.pr.url ? { url: d.pr.url } : {}),
    needsYou: prNeedsYou(d.pr, isSent),
  }
}

function latestOutcomes(
  outcomes: Readonly<Record<string, LocalPressOutcome>> | undefined,
  max = 16,
): Record<string, LocalPressOutcome> | undefined {
  if (!outcomes) return undefined
  const entries = Object.entries(outcomes)
  if (entries.length === 0) return undefined
  if (entries.length <= max) return Object.fromEntries(entries)
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, max))
}
const MAX_SUMMARY_DELEGATES = 12

const delegatesOf = (s: Session) => (s.ledger.overview?.children ?? []).filter(c => c.kind === 'delegate')

/** The session's helpers, up to `MAX_SUMMARY_DELEGATES`. Past that many, finished ones go first and blocked ones last. */
function toSummaryDelegates(s: Session, now: number): SummaryDelegate[] {
  const all = delegatesOf(s).map((c): SummaryDelegate => ({
    name: c.name,
    status: c.endedAt !== null ? 'finished' : (c.delegateState ?? 'working'),
    summary: c.summary ? cutSummaryText(c.summary, 100) : null,
    ref: c.ref,
    ...(isDelegateSettled(c, now) ? { isSettled: true as const } : {}),
  }))
  const inStatus = (is: (status: SummaryDelegate['status']) => boolean) => all.filter(d => is(d.status))
  const byNeed = [
    ...inStatus(s => s === 'blocked'),
    ...inStatus(s => s !== 'blocked' && s !== 'finished'),
    ...inStatus(s => s === 'finished'),
  ]
  const kept = new Set(byNeed.slice(0, MAX_SUMMARY_DELEGATES))
  return all.filter(d => kept.has(d))
}

/** `view` with a row for `openDialog` when it draws none, as a summary lists it. */
function withOpenDialog(view: SessionView, openDialog: OpenDialog | null, agent: string): SessionView {
  const hasDialogRow = view.needsYou.questions.some(r => r.type === 'dialog')
  return openDialog && !hasDialogRow ? withDialogRow(view, openDialog, agent) : view
}

const openAskRows = (view: SessionView): RowView[] =>
  [...view.needsYou.questions, ...view.needsYou.tasks].filter(r => r.state.is === 'open')

/** What stopped session `s`, as a summary lists it: the stop its host reported, or a turn whose process ended. */
function summaryStop(s: Session): { at: number; title: string; reason: string; kind?: SummaryAsk['stopKind'] } | null {
  if (s.stop)
    return { at: s.stop.at, title: `Stopped: ${stopText(s.stop)}`, reason: stopText(s.stop), kind: s.stop.kind }
  const lost = lostTurn(s.presence)

  return lost && { at: lost.at, title: 'Stopped before it finished', reason: 'stopped before it finished' }
}

/**
 * How many asks a summary of session `s` lists: its stop, its open questions and tasks, and an open dialog `view`
 * draws no row for. A session list counts asks this way, so a Fleet's count matches the Fleet once opened.
 */
export function summaryAskCount(s: Session, view: SessionView, openDialog: OpenDialog | null, agent: string): number {
  return (summaryStop(s) ? 1 : 0) + openAskRows(withOpenDialog(view, openDialog, agent)).length
}

/**
 * Extracts a compact `SessionSummary` (~750 B typical) from a `Session` + `SessionView`.
 * Surfacing stops in `asks` as Tier-1 `stop` items guarantees waiting/stopped work never reads empty.
 */
export function sessionSummaryOf(input: SummaryInput): SessionSummary {
  const { session: s } = input
  const view = withOpenDialog(input.view, input.openDialog ?? null, input.agent)
  const asks: SummaryAsk[] = []
  const stop = summaryStop(s)
  if (stop) {
    const resume = resumeOf(stop, s.lastActions, s.presence.turnsStarted, s.sent)
    const canResume = takesRemoteResume(s, input.remoteActions) && !resume.isSent
    asks.push({
      id: 'session',
      kind: 'stop',
      title: stop.title,
      context: null,
      options: [],
      rec: null,
      recReason: null,
      isDesignChoice: false,
      desktopOnly: false,
      at: stop.at,
      holdsUp: [],
      actions: canResume ? ['Resume'] : [],
      rowVersion: view.drawnVersions.rows.session ?? null,
      ...(stop.kind === undefined ? {} : { stopKind: stop.kind }),
      lastResume:
        resume.pressedAt !== null
          ? {
              at: resume.pressedAt,
              failure: resume.failure,
              ...(resume.isUnconfirmed ? { isUnconfirmed: true as const } : {}),
            }
          : null,
    })
  }
  for (const r of openAskRows(view)) asks.push(toSummaryAsk(s, r, view, input.openDialog ?? null))

  const findings = view.findings.rows
    .filter(r => r.state.is === 'open')
    .map(r => toSummaryFinding(r, view, s))
    .filter((f): f is SummaryFinding => f !== null)

  const prs = view.prs.drawn.filter(d => d.state.is === 'open').map(d => toSummaryPr(s, view, input.agent, d))

  const delegates = toSummaryDelegates(s, input.writtenAt)
  const inferredRole: SessionRole =
    input.role ?? (delegates.length > 0 ? 'coordinator' : input.nativeParentKey ? 'delegate' : 'standalone')

  const state: SessionState =
    input.state ?? (stop ? 'stopped' : asks.length > 0 ? 'waiting' : s.presence.isTurnRunning ? 'running' : 'idle')

  const head = view.statusPage.head
    ? {
        title: cutSummaryText(view.statusPage.head.title, 100),
        description: view.statusPage.head.description ? cutSummaryText(view.statusPage.head.description, 140) : null,
      }
    : null

  const pressOutcomes = latestOutcomes(input.pressOutcomes, 16)
  const isReachable = state !== 'unreachable' && !input.unreachableSince
  const unsettled = delegatesOf(s).filter(c => !isDelegateSettled(c, input.writtenAt))
  const isEveryUnsettledListed = delegates.filter(d => !d.isSettled).length === unsettled.length
  const isNothingNeeded =
    isReachable && isEveryUnsettledListed && asks.length === 0 && needsNothing(s, view, 'coordinator-page')

  return {
    format: 1,
    sessionKey: input.sessionKey,
    sessionId: input.sessionId,
    provider: input.provider,
    client: input.client,
    host: input.host,
    name: cutSummaryText(input.name, 80),
    project: input.project,
    agent: input.agent,
    role: inferredRole,
    explicitParentKey: input.explicitParentKey ?? null,
    nativeParentKey: input.nativeParentKey ?? null,
    state,
    writtenAt: input.writtenAt,
    pid: input.pid ?? null,
    goal: s.ledger.overview?.goal?.text ? cutSummaryText(s.ledger.overview.goal.text, 120) : null,
    head,
    isTurnRunning: s.presence.isTurnRunning,
    isStopped: stop !== null,
    stopReason: stop?.reason ?? null,
    counts: {
      needsYou: asks.length,
      findings: findings.length,
      prs: prs.length,
    },
    asks,
    findings,
    prs,
    delegates,
    ...(isNothingNeeded ? { needsNothing: true as const } : {}),
    ...(input.role === 'coordinator' ? { hasCoordinatorLabel: true as const } : {}),
    unreachableSince: input.unreachableSince ?? null,
    unreachableWhy: input.unreachableWhy ?? null,
    capabilities: {
      canFocus: input.canFocus ?? false,
      remoteActions: input.remoteActions ?? [],
    },
    ...(pressOutcomes ? { pressOutcomes } : {}),
  }
}
