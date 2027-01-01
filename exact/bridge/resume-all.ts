import { createHash } from 'node:crypto'
import { REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import type { SessionKey } from '../../core/domain/session-tree'
import {
  resumeAllHeading,
  resumeAllPress,
  resumesOut,
  showsResumeResult,
  stopResumeLine,
  type LookResume,
  type ResumeAllPress,
} from '../../core/view/scoped-resume'
import type { ScopedAskRow } from '../../core/view/scoped-view'
import type { ListInput } from '../../core/view/timing'
import type { Result } from '../app.contract'
import { atomicWrite, publicReceipt, type Receipt, type SavedReceipt } from './receipt-store'
import { NO_VIEWER_FILE } from './device-effects'
import { listInputsOn } from './page-visits'
import { toneColor } from './row-view'
import type { ScopedActionTarget } from './scoped-targets'

type Group = Result<'loadInbox'>['askGroups'][number]
type Row = Group['rows'][number]

/**
 * Why the bridge could not send a session's Resume, the time of the stop it was sent for, and the time of the last
 * Resume its host had recorded then.
 */
type SendFailure = { reason: string; stopAt: number; lastResumeAt: number | null }

/**
 * What the bridge knows of a scope's Resume all: its last press, the sessions it is still sending to, when it sent each
 * Resume its host has yet to record, the sessions whose send it could not confirm, and why any send failed.
 */
type ScopeResume = {
  press: ResumeAllPress | null
  sending: Set<SessionKey>
  sentAt: Map<SessionKey, number>
  unconfirmed: Set<SessionKey>
  failures: Map<SessionKey, SendFailure>
}

/** The Resume all a projection offered, by its button's key: the press it records and each session's own Resume. */
type Offer = { scopeId: string; press: ResumeAllPress; resumes: ScopedActionTarget[] }

const scopes = new Map<string, ScopeResume>()
const offers = new Map<string, Offer>()

const FAILED_STATES = new Set<Receipt['state']>(['refused', 'stale', 'failed', 'cancelled', 'expired'])

function scopeOf(scopeId: string): ScopeResume {
  const known = scopes.get(scopeId)
  if (known) return known
  const made: ScopeResume = {
    press: null,
    sending: new Set(),
    sentAt: new Map(),
    unconfirmed: new Set(),
    failures: new Map(),
  }
  scopes.set(scopeId, made)
  return made
}

/**
 * A Resume sent to another machine stays out until its host records it or its press file expires unread. `isLive` says
 * whether the last summaries show the session still running.
 */
const lookOf = (s: ScopeResume, now: number, isLive: (key: SessionKey) => boolean): LookResume => ({
  isOut: key => s.sending.has(key) || now - (s.sentAt.get(key) ?? -Infinity) < REMOTE_PRESS_EXPIRY_MS,
  failure: key => s.failures.get(key)?.reason ?? null,
  isUnconfirmed: key => s.unconfirmed.has(key),
  isLive,
})

const resumeOf = (actions: ReadonlyMap<string, ScopedActionTarget>, key: SessionKey): ScopedActionTarget | undefined =>
  [...actions.values()].find(t => t.sessionKey === key && t.press.action === 'resume')

/**
 * Whether the scope's last Resume all press has a result to show on the device with `listInput`. The press is dropped
 * once no device on the page shows it.
 */
export function isResumeResultDue(scopeId: string, now: number, listInput: ListInput | null): boolean {
  const s = scopes.get(scopeId)
  if (!s?.press) return false
  const { press } = s
  if (showsResumeResult(press, now, listInput)) return true
  if (listInputsOn(scopeId).some(other => showsResumeResult(press, now, other))) return false
  s.press = null
  s.sentAt.clear()
  return false
}

/** The stop rows' own Resume buttons, shown out while Resume all's Resume to their session is. */
export function withResumesOut<B extends { key: string; out: boolean; disabled: boolean }>(
  scopeId: string,
  rows: readonly ScopedAskRow[],
  row: ScopedAskRow,
  buttons: readonly B[],
  actions: ReadonlyMap<string, ScopedActionTarget>,
  now: number,
  isLive: (key: SessionKey) => boolean,
): B[] {
  const s = scopes.get(scopeId)
  const isOut = s ? resumesOut(rows, s.press, lookOf(s, now, isLive)).has(row.sessionKey) : false
  return buttons.map(b =>
    isOut && actions.get(b.key)?.press.action === 'resume' ? { ...b, out: true, disabled: true } : b,
  )
}

/** The heading's Resume all and result for the API error group, offering its press under the button's key. */
export function resumeAllGroupFields(
  scopeId: string,
  rows: readonly ScopedAskRow[],
  actions: ReadonlyMap<string, ScopedActionTarget>,
  now: number,
  isLive: (key: SessionKey) => boolean,
  listInput: ListInput | null,
): Pick<Group, 'actions' | 'result'> {
  const s = scopeOf(scopeId)
  const pressable = rows.map(r =>
    r.ask.actions.includes('Resume') && !resumeOf(actions, r.sessionKey)
      ? { ...r, ask: { ...r.ask, actions: r.ask.actions.filter(a => a !== 'Resume') } }
      : r,
  )
  const heading = resumeAllHeading(pressable, s.press, lookOf(s, now, isLive), now, listInput)
  if (heading.isResultShown && s.press && s.press.resultShownAt === null) s.press = { ...s.press, resultShownAt: now }
  if (!heading.isResultShown) for (const [key, offer] of offers) if (offer.scopeId === scopeId) offers.delete(key)
  const button = heading.button
  const resumes = button && !button.isOut ? button.sessionKeys.flatMap(k => resumeOf(actions, k) ?? []) : []
  const key =
    button && !button.isOut
      ? createHash('sha256')
          .update(['resume-all', scopeId, ...button.sessionKeys, ...resumes.map(t => t.key)].join('\0'))
          .digest('hex')
      : ''
  if (button && key) offers.set(key, { scopeId, press: resumeAllPress(pressable, button.sessionKeys), resumes })
  return {
    actions: button
      ? [
          {
            key,
            label: button.label,
            emphasis: 'normal',
            primary: false,
            out: button.isOut,
            disabled: button.isOut,
            input: false,
            opensFile: false,
            ...NO_VIEWER_FILE,
            reason: '',
            command: 'press',
            icon: '',
            hotkey: '',
            pendingText: button.labels[1] ?? button.label,
          },
        ]
      : [],
    result: (heading.result ?? []).map(part => ({ text: part.text, color: toneColor(part.tone) })),
  }
}

/**
 * A stop row's line: why the bridge could not send Resume all's Resume for this stop, else what its host recorded of
 * its last Resume. A failure for an earlier stop, or one older than a Resume its host recorded since, as from another
 * look, no longer applies, so it is dropped.
 */
export function stopFeedbackOf(scopeId: string, row: ScopedAskRow): Pick<Row, 'feedback' | 'feedbackTone'> | null {
  const failures = scopes.get(scopeId)?.failures
  const failure = failures?.get(row.sessionKey)
  const isCurrent =
    failure !== undefined && failure.stopAt === row.ask.at && failure.lastResumeAt === (row.ask.lastResume?.at ?? null)
  if (failure && !isCurrent) failures?.delete(row.sessionKey)
  const line = isCurrent ? { text: `Not sent: ${failure.reason}`, tone: 'error' } : stopResumeLine(row)
  return line ? { feedback: line.text, feedbackTone: line.tone === 'error' ? 'error' : '' } : null
}

/** Forgets why Resume all could not send `sessionKey` its Resume, once the session's own Resume is sent. */
export function forgetResumeFailure(sessionKey: SessionKey): void {
  for (const s of scopes.values()) s.failures.delete(sessionKey)
}

export function resolveResumeAll(key: string, scopeId: string | undefined): Offer | undefined {
  const offer = offers.get(key)
  return offer && offer.scopeId === scopeId ? offer : undefined
}

type PressRequest = { key: string; text: string; session?: string; operation?: string }

/**
 * Sends each session's own Resume through `publishOne`, one after another, and saves
 * one receipt for the whole press. The heading reports how each session went, so the receipt confirms the press ran.
 */
export async function publishResumeAll<R extends PressRequest>(
  id: string,
  path: string,
  request: R,
  offer: Offer,
  publishOne: (request: R) => Promise<Receipt>,
): Promise<Receipt> {
  const prepared: SavedReceipt = {
    ok: false,
    id,
    state: 'unconfirmed',
    error: 'Inbox couldn’t confirm which sessions resumed.',
    key: request.key,
    text: request.text,
    session: offer.scopeId,
    submittedAt: Date.now(),
    press: { action: 'resume', id: 'session' },
  }
  await atomicWrite(path, JSON.stringify(prepared))
  const s = scopeOf(offer.scopeId)
  s.press = offer.press
  s.failures.clear()
  s.sentAt.clear()
  s.unconfirmed.clear()
  for (const t of offer.resumes) s.sending.add(t.sessionKey)
  for (const [key, known] of offers) if (known === offer) offers.delete(key)
  const pressedOf = new Map(offer.press.sessions.map(r => [r.sessionKey, r]))
  const fail = (key: SessionKey, reason: string) => {
    const pressed = pressedOf.get(key)
    if (pressed) s.failures.set(key, { reason, stopAt: pressed.stopAt, lastResumeAt: pressed.lastResumeAt })
  }
  for (const target of offer.resumes) {
    const operation = createHash('sha256')
      .update(`${request.operation ?? request.key}:${target.key}`)
      .digest('hex')
      .slice(0, 32)
    try {
      const receipt = await publishOne({ ...request, key: target.key, text: '', operation })
      if (FAILED_STATES.has(receipt.state)) fail(target.sessionKey, receipt.error || 'This action could not be sent.')
      else if (receipt.state === 'unconfirmed') s.unconfirmed.add(target.sessionKey)
      else s.sentAt.set(target.sessionKey, Date.now())
    } catch (error) {
      fail(target.sessionKey, error instanceof Error ? error.message : 'This action could not be sent.')
    } finally {
      s.sending.delete(target.sessionKey)
    }
  }
  const saved: SavedReceipt = { ...prepared, ok: true, state: 'confirmed', error: '' }
  await atomicWrite(path, JSON.stringify(saved))
  return publicReceipt(saved)
}
