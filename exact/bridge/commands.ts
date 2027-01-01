import { REMOTE_PRESS_EXPIRY_MS, withRemoteExpiry, type Precondition } from '../../core/domain/preconditions'
import { checksTaken, takesRemoteResume } from '../../core/remote/remote-actions'
import { missingAsNull } from '../../core/view/session-files'
import { orderedKeys } from '../../core/runtime/session-host'
import { drawnPreconditions } from '../../core/view/press-preconditions'
import { isScopeId } from '../view-limits'
import {
  applyLocalScopedPress,
  bridgeLocalProvider,
  localCatalogId,
  reconcileLocalPressReceipt,
} from './local-sessions'
import { applyPressText, commandProblem, readPressRequest, type PressRequest } from './press-request'
import { resolveScopedAction } from './scoped-targets'
import { pressedOn } from './page-visits'
import { publishPutAway, resolvePutAway } from './project-list'
import { forgetResumeFailure, publishResumeAll, resolveResumeAll } from './resume-all'
import { notePressedElsewhere } from './federation'
import { noteSessionPress } from './sessions-read'
import { pressRowId } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
import { submissionId, legacySubmissionId } from '../submission-id'
import { publishInboxFile, notifyInbox } from './publication'
import { agentClock } from './remote-clock'
import { selectedBinding } from './catalog'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pressFileText } from '../../core/remote/herdr-press-write'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { acknowledgedReceipt, commandReceiptState } from './receipt-outcome'
import type { RowPress } from '../../core/domain/presses'
import { NO_HOLDS } from '../../core/view/timing'
import { runtimeRoot } from '../tools/paths'
import { appHome, demoEndpoint } from './core'
import type { HostBinding } from './binding'
import { currentView } from './view'
import {
  atomicWrite,
  commandIssuedAt,
  isFinalState,
  pendingReceipt,
  PRUNE_INTERVAL_MS,
  pruneExpiredReceipts,
  publicReceipt,
  storedReceipt,
  RECEIPT_LIFETIME_MS,
  withReceiptLock,
  saveOutcome,
  type PreparedReceipt,
  type Receipt,
  type RefusedReceipt,
  type SavedReceipt,
} from './receipt-store'
import { notTakingPressesReason } from '../../core/view/press-reading'

export { pruneExpiredReceipts }

const publications = orderedKeys()
const reading = new Map<string, Promise<Receipt>>()
let lastPruneAt = 0

async function ensureLegacyWritable(binding: HostBinding, shownSince: number): Promise<void> {
  const pinned = await currentView(shownSince, null, true)
  const samePinnedSession =
    pinned !== null &&
    pinned.binding.source !== 'codex' &&
    binding.source !== 'codex' &&
    pinned.binding.source === binding.source &&
    pinned.binding.socket === binding.socket &&
    pinned.binding.appHome === binding.appHome &&
    pinned.binding.session === binding.session &&
    pinned.binding.terminal === binding.terminal &&
    pinned.binding.machine === binding.machine &&
    pinned.binding.machineId === binding.machineId
  if (!samePinnedSession) throw new Error('This session is read-only.')
}

async function publish(request: PressRequest): Promise<Receipt> {
  const { session, operation } = request
  const id =
    operation && session ? await submissionId(session, operation) : await legacySubmissionId(request.key, request.text)
  return withReceiptLock(id, () => publishLocked(id, request))
}

async function publishLocked(id: string, request: PressRequest): Promise<Receipt> {
  const receipts = join(runtimeRoot, 'receipts')
  await mkdir(receipts, { recursive: true, mode: 0o700 })
  if (Date.now() - lastPruneAt >= PRUNE_INTERVAL_MS) {
    lastPruneAt = Date.now()
    void pruneExpiredReceipts(receipts)
  }
  const path = join(receipts, `${id}.json`)
  const raw = await readFile(path, 'utf8').catch(missingAsNull)
  if (raw !== null) {
    const previous = JSON.parse(raw) as SavedReceipt
    if (previous.key !== request.key || previous.text !== request.text) throw new Error('The request identity changed.')
    if (request.recover) return storedReceipt(path, previous)
    if (
      'protocol' in previous &&
      previous.protocol === 2 &&
      previous.command &&
      previous.binding &&
      previous.sent &&
      (previous.state === 'unconfirmed' || previous.state === 'submitted')
    ) {
      const current = await currentView(0, previous.binding, true)
      if (
        process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2' &&
        current?.envelope.remoteProtocol === 2 &&
        current.canPublish &&
        !current.envelope.receipts?.[previous.sent.pressId] &&
        (commandIssuedAt(previous) ?? 0) > (current.envelope.remoteHistoryAfter ?? 0) &&
        current.snapshot.serverNow - (commandIssuedAt(previous) ?? 0) < RECEIPT_LIFETIME_MS
      ) {
        await publishInboxFile(previous.binding, previous.sent.pressId, previous.command)
        void notifyInbox(previous.binding, previous.sent.pressId).catch(() => undefined)
      }
    }
    const retryLegacyFailure = !request.operation && ['refused', 'stale', 'failed'].includes(previous.state)
    if (!retryLegacyFailure) return storedReceipt(path, previous)
  }
  const refuse = async (state: 'refused' | 'stale', error: string): Promise<Receipt> => {
    const receipt: RefusedReceipt = { ok: false, id, key: request.key, text: request.text, state, error }
    await atomicWrite(path, JSON.stringify(receipt))
    return publicReceipt(receipt)
  }
  if (request.recover) return refuse('refused', 'This reply was not sent. It is kept as a draft.')
  if (process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2' && !request.operation)
    return refuse('refused', 'Update Inbox before sending this reply.')
  const resumeAll = resolveResumeAll(request.key, request.session)
  if (resumeAll) return publishResumeAll(id, path, request, resumeAll, submitPress)
  const putAway = resolvePutAway(request.key, request.session)
  if (putAway) return publishPutAway(id, path, request, putAway)

  let publicationBinding: HostBinding
  let now: number
  let fileId: string
  let prepared: PreparedReceipt
  let when: Precondition[] = []
  let expectedDigest: string | undefined
  let resumedSession: string | null = null
  try {
    const localSummary =
      request.session !== undefined && !isScopeId(request.session)
        ? await bridgeLocalProvider.findByCatalogId(request.session)
        : undefined
    const target = request.session === undefined ? undefined : resolveScopedAction(request.key, request.session)
    const isScopedOrLocal =
      target !== undefined ||
      localSummary !== undefined ||
      (request.session !== undefined && isScopeId(request.session))

    let current: NonNullable<Awaited<ReturnType<typeof currentView>>>
    let press: RowPress | PrPress
    let isRemote = false

    if (isScopedOrLocal) {
      if (!target) return refuse('stale', 'This changed before your press. Refresh and try again.')
      if (target.readOnly) return refuse('refused', 'This session is read-only.')
      const runsOnDevice = target.localEffects !== undefined || target.sessionButton !== undefined
      if (runsOnDevice) return refuse('refused', 'This action runs on the viewing device.')
      const resolved = applyPressText(target.press, request.text)
      if ('refused' in resolved) return refuse('refused', resolved.refused)
      press = resolved.press
      isRemote = target.isRemote
      expectedDigest = target.expectedDigest
      when = [
        ...(target.rowVersion ? [{ kind: 'row-version' as const, row: target.rowId, version: target.rowVersion }] : []),
        ...(target.checks ?? []),
      ]
      if (press.action === 'resume') resumedSession = target.sessionKey

      if (target.catalogId === localCatalogId(target.sessionKey)) {
        const applied = await applyLocalScopedPress({
          id,
          beforePublish: receipt => atomicWrite(path, JSON.stringify(receipt)),
          requestKey: request.key,
          requestText: request.text,
          sessionKey: target.sessionKey,
          rowId: target.rowId,
          rowVersion: target.rowVersion,
          drawnAt: target.drawnAt,
          checks: target.checks,
          press,
        })
        if ('refused' in applied) return refuse('refused', applied.refused)
        if (resumedSession) forgetResumeFailure(resumedSession)
        return atomicWrite(path, JSON.stringify(applied.saved)).then(
          () => publicReceipt(applied.saved),
          () => ({
            ok: false,
            id,
            state: 'unconfirmed' as const,
            error: 'Delivery is not confirmed. Your reply is kept.',
          }),
        )
      }

      const binding = await selectedBinding(target.catalogId)
      const fetched = await currentView(request.shownSince, binding, true, request.viewer ?? '')
      if (!fetched) return refuse('stale', 'This changed before your press. Refresh and try again.')
      const useTargetProto = process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2' && fetched.envelope.remoteProtocol === 2
      if (!useTargetProto) await ensureLegacyWritable(binding, request.shownSince)
      const actualDigest = fetched.versions.get(pressRowId(press))
      if (!actualDigest || (target.expectedDigest && target.expectedDigest !== actualDigest))
        return refuse('stale', 'This changed before your press. Refresh and try again.')
      current = fetched
    } else {
      const binding = request.session ? await selectedBinding(request.session) : null
      const fetched = await currentView(request.shownSince, binding, true, request.viewer ?? '')
      if (binding && !(process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2' && fetched?.envelope.remoteProtocol === 2)) {
        await ensureLegacyWritable(binding, request.shownSince)
      }
      if (fetched && !fetched.canPublish)
        return refuse('refused', 'Replies are paused until this host’s clock can be read.')
      const allowed = fetched?.allowed.get(request.key)
      if (!fetched || !allowed || allowed.disabled)
        return refuse('stale', 'This changed before your press. Refresh and try again.')
      if (allowed.localEffects) return refuse('refused', 'This action runs on the viewing device.')
      const resolved = applyPressText(allowed.press, request.text)
      if ('refused' in resolved) return refuse('refused', resolved.refused)
      press = resolved.press
      current = fetched
      when = drawnPreconditions(current.view, press)
      if (press.action === 'resume' && binding && binding.source !== 'codex')
        resumedSession = sessionKeyOf('herdr', binding.machine ?? 'local', binding.session)
    }

    const useProtocol = process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2' && current.envelope.remoteProtocol === 2
    if (process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2' && !useProtocol)
      return refuse('refused', 'Update this session’s Inbox before replying.')
    if (!current.canPublish) return refuse('refused', 'Replies are paused until this host’s clock can be read.')
    if (
      press.action === 'resume' &&
      !(useProtocol && takesRemoteResume(current.session, current.envelope.remoteActions))
    )
      return refuse('refused', 'This session does not support remote Resume.')
    if (current.envelope.isNotTakingPresses) return refuse('refused', notTakingPressesReason(current.envelope.agent))

    publicationBinding = current.binding
    const clock = await agentClock(current.binding, true)
    if (!clock.reliable || !clock.privateFiles)
      return refuse('refused', 'Replies are paused until this host’s clock can be read.')
    now = clock.now
    fileId = `${now.toString(36)}-${id}`
    when = [...checksTaken(current.envelope.remoteActions, when)]
    if (isRemote) when = withRemoteExpiry(when, now)
    const cancelled = when.filter(c => c.kind === 'held-press')
    prepared = {
      ...(useProtocol && {
        protocol: 2 as const,
        command: JSON.stringify({
          format: 2,
          kind: 'command',
          id: fileId,
          session: current.envelope.sessionId,
          issuedAt: now,
          expiresAt: now + REMOTE_PRESS_EXPIRY_MS,
          expected: expectedDigest ?? current.versions.get(pressRowId(press)),
          press,
          ...(cancelled.length > 0 && { when: cancelled }),
        }),
      }),
      binding: current.binding,
      id,
      key: request.key,
      text: request.text,
      ok: false,
      state: 'unconfirmed',
      session: current.envelope.sessionId,
      terminal: current.envelope.terminal,
      press,
      submittedAt: Date.now(),
      sent: { pressId: fileId, rowId: pressRowId(press) },
      error: 'Delivery is not confirmed. Refresh before trying another answer.',
    }
    const problem = prepared.command ? commandProblem(prepared.command, press) : null
    if (problem) return refuse('refused', problem)
  } catch (error) {
    return refuse('refused', error instanceof Error ? error.message : 'This action could not be sent.')
  }
  await atomicWrite(path, JSON.stringify(prepared))
  try {
    await publishInboxFile(
      publicationBinding,
      fileId,
      prepared.command ??
        pressFileText(
          fileId,
          now,
          prepared.press,
          { ...NO_HOLDS, shownSince: Math.min(request.shownSince, now) },
          null,
          when,
        ),
    )
  } catch {
    return publicReceipt(prepared)
  } finally {
    notePressedElsewhere(publicationBinding)
  }
  const latest = await readFile(path, 'utf8')
    .then(raw => JSON.parse(raw) as SavedReceipt)
    .catch(() => null)
  if (latest && latest.state !== 'unconfirmed') return publicReceipt(latest)
  const submitted: PreparedReceipt = {
    ...prepared,
    ok: true,
    state: 'submitted',
    error: '',
  }
  await atomicWrite(path, JSON.stringify(submitted))
  if (resumedSession) forgetResumeFailure(resumedSession)
  void notifyInbox(publicationBinding, fileId).catch(error =>
    console.warn('The prototype could not notify its agent:', error instanceof Error ? error.message : String(error)),
  )
  return publicReceipt(submitted)
}

export function submitPress(input: unknown): Promise<Receipt> {
  const request = readPressRequest(input)
  const session = request.session
  if (session) pressedOn(session, Date.now())
  const target = session ? resolveScopedAction(request.key, session) : undefined
  const publishNoted = () => publish(request).finally(noteSessionPress)
  if (target) return publications.run(target.catalogId, publishNoted)
  if (session && isScopeId(session) && !resolveResumeAll(request.key, session)) return publishNoted()
  return publications.run(session ?? '', publishNoted)
}

function reconcileReceipt(id: string): Promise<Receipt> {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid receipt.')
  return withReceiptLock(id, () => reconcileReceiptLocked(id))
}

async function reconcileReceiptLocked(id: string): Promise<Receipt> {
  const path = join(runtimeRoot, 'receipts', `${id}.json`)
  const receipt = JSON.parse(await readFile(path, 'utf8')) as SavedReceipt
  if (isFinalState(receipt.state) || !('sent' in receipt) || !receipt.sent) return storedReceipt(path, receipt)
  if (receipt.localSessionKey) {
    const res = await reconcileLocalPressReceipt(receipt)
    if (!res.done) return pendingReceipt(receipt)
    return saveOutcome(path, receipt, res.updated)
  }
  const binding =
    receipt.binding ??
    (typeof receipt.terminal === 'string'
      ? { ...demoEndpoint, appHome, session: receipt.session, terminal: receipt.terminal }
      : null)
  if (!binding) throw new Error('This receipt has no saved host identity.')
  const current = await currentView(0, binding, true)

  if (!current || current.envelope.sessionId !== receipt.session || current.envelope.terminal !== receipt.terminal)
    return {
      ...publicReceipt(receipt),
      ok: false,
      state: 'unconfirmed',
      error: 'The agent session changed. Your reply is kept.',
    }
  // A read from before the host ran the press can have ended after it.
  const saveEnd = (completed: PreparedReceipt) => {
    if (isFinalState(completed.state)) notePressedElsewhere(binding)
    return saveOutcome(path, receipt, completed)
  }
  if (receipt.protocol === 2) {
    const outcome = current.envelope.receipts?.[receipt.sent.pressId]
    if (!outcome) {
      const outsideHistory = (commandIssuedAt(receipt) ?? Infinity) <= (current.envelope.remoteHistoryAfter ?? 0)
      const issuedAt = commandIssuedAt(receipt)
      const expired =
        current.canPublish && issuedAt !== null && current.snapshot.serverNow - issuedAt >= RECEIPT_LIFETIME_MS
      if (!outsideHistory && !expired) return pendingReceipt(receipt)
      const ended = {
        ...receipt,
        ok: false,
        state: 'expired',
        error: 'Delivery can no longer be checked. Your reply is kept.',
      }
      await atomicWrite(path, JSON.stringify(ended))
      return publicReceipt(ended)
    }
    const issuedAt = commandIssuedAt(receipt)
    const state = commandReceiptState(outcome, issuedAt === null ? 0 : current.snapshot.serverNow - issuedAt)
    const completed: PreparedReceipt = {
      ...receipt,
      ok: state === 'confirmed' || state === 'submitted',
      state,
      error: outcome.error ?? (state === 'unconfirmed' ? 'Delivery is not confirmed. Your reply is kept.' : ''),
    }
    return saveEnd(completed)
  }
  const acknowledgement = current.envelope.lastPress
  if (acknowledgement?.id !== receipt.sent.pressId) return pendingReceipt(receipt)
  const completed = acknowledgedReceipt(receipt, acknowledgement, current.view.lastActions[receipt.sent.rowId])
  if (!completed) return pendingReceipt(receipt)
  return saveEnd(completed)
}

export function readReceipt(id: string): Promise<Receipt> {
  const existing = reading.get(id)
  if (existing) return existing
  const result = reconcileReceipt(id).finally(() => reading.delete(id))
  reading.set(id, result)
  return result
}
