import { REMOTE_PR_ACTIONS, isRemotePrPress } from './remote-press'
import { withDrawnPrData } from './herdr-pr-data'
import { isPrPress, pressRowId } from '../view/pr-press'
import type { PrPress } from '../view/pr-press'
import { isPrRowId } from '../domain/presses'
import { sliceHead } from '../domain/text'
import {
  blockRemoteDeferred,
  confirmRemoteDelivery,
  recoverStrandedCommands,
  remoteCommandState,
  withLegacy,
  withoutLegacy,
  withRecord,
} from '../runtime/remote-command-state'
import type { CommandLog, CommandStore } from '../runtime/remote-command-state'
import type { RemoteCommandRecord, Session } from '../../types'
import type { RowPress } from '../domain/presses'
import type { PressHost, PressOutcome } from '../runtime/host-press'
import { startPress } from '../runtime/host-press'
import { pressOn } from '../runtime/session-presses'
import { resumableStop } from '../view/banners'
import { isHeldSend } from '../view/pressed'
import { isCancelOfHeld } from '../view/press-preconditions'
import { NO_HOLDS } from '../view/timing'
import { drawnPreconditions, drawnVersions, missingCheck, rowUnchanged } from '../view/press-preconditions'
import { canonical, PRESS_LIFETIME_MS, refusal, rowFieldReader, rowFields, rowVersion } from '../domain/preconditions'
import type { Precondition } from '../domain/preconditions'

export type RemoteCommand = {
  format: 2
  kind: 'command'
  id: string
  session: string
  issuedAt: number
  expiresAt?: number
  expected: string
  press: RowPress | PrPress
}

const LIFETIME_MS = PRESS_LIFETIME_MS
const MAX_COMMANDS = 128
const MAX_COMMAND_BYTES = 128_000
const PER_COMMAND_OUTCOME_BYTES = 512
const OUTCOME_RESERVE_BYTES = 4096

class StaleCommandError extends Error {}

const remoteFields = (s: Session, id: string, read = (key: string) => rowFields(s, key)): unknown[] =>
  id === 'session'
    ? [s.stop, s.presence.turnsStarted, s.presence.isTurnRunning, s.lastActions.session ?? null]
    : isPrRowId(id)
      ? [
          s.prViews,
          s.ledger.prs,
          s.ledger.prOrder,
          Object.fromEntries(Object.entries(s.lastActions).filter(([key]) => isPrRowId(key))),
        ]
      : read(id)

async function digestText(text: string): Promise<string> {
  const subtle = crypto.subtle
  if (!('digest' in subtle) || typeof subtle.digest !== 'function')
    throw new Error('This host cannot hash remote commands.')
  const bytes: unknown = await subtle.digest('SHA-256', new TextEncoder().encode(text))
  if (!(bytes instanceof ArrayBuffer)) throw new Error('The host returned an invalid command hash.')
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

const ROW_DIGEST_PREFIX = 'row-sha256-v2:'

async function digestRow(fields: unknown[]): Promise<string> {
  return ROW_DIGEST_PREFIX + (await digestText(canonical(fields)))
}

/** A companion's row version: a SHA-256 of the same `rowFields` a look's `rowVersion` hashes. */
export async function remoteRowDigest(s: Session, id: string): Promise<string> {
  return digestRow(remoteFields(s, id))
}

export async function remoteRowDigests(s: Session, ids: ReadonlySet<string>): Promise<Map<string, string>> {
  const read = rowFieldReader(s, ids)
  const versions = Array.from(ids, async id => [id, await digestRow(remoteFields(s, id, read))] as const)
  return new Map(await Promise.all(versions))
}

export const isRemoteRowDigest = (value: string): boolean =>
  value.startsWith(ROW_DIGEST_PREFIX) && /^[a-f0-9]{64}$/.test(value.slice(ROW_DIGEST_PREFIX.length))

/**
 * Whether the row a command presses is still as its look read it, or the command cancels its held message. The published file holds only the PR data
 * `withDrawnPrData` keeps, so a PR row also matches on that. It matches on the whole data for a look that read all of it.
 */
async function matchesRow(s: Session, command: RemoteCommand): Promise<boolean> {
  if (isCancelOfHeld(s, command.press)) return true
  const id = pressRowId(command.press)
  const matches = async (held: Session) =>
    command.expected ===
      (id === 'session' || isPrRowId(id) ? canonical(remoteFields(held, id)) : rowVersion(held, id)) ||
    command.expected === (await remoteRowDigest(held, id))

  return (await matches(s)) || (isPrRowId(id) && (await matches(withDrawnPrData(s))))
}

/**
 * What a command's press checks when it applies, besides `expected`: a row press, that its row is still the one in `s`,
 * the session `expected` matched, and Merge, that the PR's head is, or why it must not run when `s` holds no head.
 */
function headCheck(s: Session, press: RowPress | PrPress): { when: Precondition[] } | { missing: string } {
  if (!isPrPress(press)) return { when: rowUnchanged(s, press) }
  const when = drawnPreconditions({ drawnVersions: drawnVersions(s, [], Object.values(s.prViews.views)) }, press)
  const missing = missingCheck(press, when)

  return missing === null ? { when } : { missing }
}

/**
 * Throws unless the saved session holds the write a command's press numbered `seq`, or a later one, and its floor
 * reaches the command's time. A later saved write was made on top of this one, so it holds this one too.
 */
async function requireDurableWrite<S extends Session>(
  host: Pick<PressHost<S>, 'readDurable'>,
  seq: number,
  issuedAt: number,
): Promise<void> {
  if (!host.readDurable) throw new Error('This host cannot confirm saved commands.')
  const durable = await host.readDurable()
  if ((durable.commandWrite?.seq ?? 0) < seq || (durable.remoteCommandFloor ?? 0) < issuedAt)
    throw new Error('The command could not be confirmed saved. Nothing was sent.')
}

const rejected = (error: string): PressOutcome => ({
  copy: null,
  error,
  note: null,
  isUnconfirmed: true,
  isRowFailed: false,
  wakesAfterSettle: false,
})

export const LEGACY_REMOTE_ACTIONS: readonly RowPress['action'][] = [
  'type',
  'answer',
  'done',
  'address',
  'undo',
  'dismiss',
  'discuss',
  'explain',
  'issue',
  'discard',
]
export const REMOTE_ACTIONS: readonly (RowPress | PrPress)['action'][] = [
  ...LEGACY_REMOTE_ACTIONS,
  ...REMOTE_PR_ACTIONS,
  'compare',
  'step',
  'remove-goal',
  'restore-goal',
  'resume',
]

/** What a host lists beside its remote actions once its Resume also continues past a turn whose process ended. */
const RESUME_LOST_TURN = 'resume-lost-turn'

/** The remote actions of a host whose Resume continues past an API error and past a turn whose process ended. */
export const RESUMING_REMOTE_ACTIONS: readonly string[] = [...REMOTE_ACTIONS, RESUME_LOST_TURN]

/** Whether a host that lists `remoteActions` takes Resume for what stopped `s`. A lost turn needs a newer host. */
export function takesRemoteResume(
  s: Pick<Session, 'stop' | 'presence'>,
  remoteActions: readonly string[] = [],
): boolean {
  return resumableStop(s) !== null && remoteActions.includes(s.stop === null ? RESUME_LOST_TURN : 'resume')
}

function supportsRemotePress(p: RowPress | PrPress, host: Pick<PressHost<Session>, 'supportsResume'>): boolean {
  if (p.action === 'resume') return host.supportsResume === true
  return isPrPress(p) ? isRemotePrPress(p) : REMOTE_ACTIONS.includes(p.action)
}

function isAgentStep<S extends Session>(s: S, p: RowPress | PrPress, now: number, host: PressHost<S>): boolean {
  if (p.action !== 'step') return true
  const planned = pressOn(s, p, now, { settleWindowMs: host.settleWindowMs, holds: NO_HOLDS }, host)
  if ('stale' in planned) return false
  const isMessageHeld = Object.values(planned.lasts).some(isHeldSend)
  const hasLocalEffect = planned.effects.some(effect => effect.kind !== 'send')

  return !hasLocalEffect && (isMessageHeld || planned.effects.length > 0)
}

/**
 * Why a press from another device or inbox must not run on `s`, or null when it may. Such a press makes only the actions
 * in `REMOTE_ACTIONS`, Resume only on a host that supports it, and a step only when the step sends the agent a message,
 * so it never opens a page or file on this machine.
 */
export function remotePressProblem<S extends Session>(
  s: S,
  p: RowPress | PrPress,
  now: number,
  host: PressHost<S>,
): string | null {
  return supportsRemotePress(p, host) && isAgentStep(s, p, now, host) ? null : 'This remote action is not supported.'
}

function isUnresolved(c: RemoteCommandRecord): boolean {
  return (
    c.state === 'accepted' ||
    c.state === 'attempting' ||
    (c.state === 'uncertain' && !c.delivered) ||
    (c.state === 'applied' && !c.delivered && (c.pendingDelivery === true || c.deliveryId !== null))
  )
}

function issuedAt(id: string, c: RemoteCommandRecord): number {
  const at = c.issuedAt ?? Number.parseInt(id.split('-')[0]!, 36)
  if (!Number.isSafeInteger(at) || at < 0) throw new Error('The saved command time is invalid.')
  return at
}

function fits(commands: Record<string, RemoteCommandRecord>): boolean {
  const count = Object.keys(commands).length
  return (
    count <= MAX_COMMANDS &&
    new TextEncoder().encode(JSON.stringify(commands)).byteLength + count * PER_COMMAND_OUTCOME_BYTES <=
      MAX_COMMAND_BYTES
  )
}

/** A command started: done with its outcome, or saved with a message the host holds until the agent's turn ends. */
export type StartedCommand = { is: 'done'; outcome: PressOutcome } | { is: 'waiting'; finish(): Promise<PressOutcome> }

const done = (outcome: PressOutcome): StartedCommand => ({ is: 'done', outcome })

/**
 * Writes a command's final state to the log once its press has an outcome. An error or an unconfirmed message first
 * saves its row's held message or Done as Not sent, so nothing sends it later.
 */
async function settled<S extends Session>(
  host: PressHost<S>,
  store: CommandStore,
  command: RemoteCommand,
  outcome: PressOutcome,
): Promise<PressOutcome> {
  if (outcome.note !== 'stale' && (outcome.error || outcome.isUnconfirmed))
    await host
      .update(s =>
        blockRemoteDeferred(s, command.id, pressRowId(command.press), 'This action could not be confirmed saved.'),
      )
      .catch(() => undefined)
  const s = await host.read()
  await store.update(log => {
    const c = log.commands[command.id]
    if (!c) return log
    const state =
      outcome.note === 'stale' ? 'stale' : outcome.isUnconfirmed ? 'uncertain' : outcome.error ? 'failed' : 'applied'
    return remoteCommandState(
      withRecord(log, command.id, { ...c, state, error: outcome.error && sliceHead(outcome.error, 256), runner: null }),
      s,
    )
  })
  return outcome
}

/** Records that the host ran nothing of the command in state `from`, and why, which its viewer reads. */
async function refused(
  store: CommandStore,
  id: string,
  from: 'accepted' | 'attempting',
  why: string,
): Promise<StartedCommand> {
  await store.update(log => {
    const c = log.commands[id]
    return c?.state === from
      ? withRecord(log, id, { ...c, state: 'refused', error: sliceHead(why, 256), runner: null })
      : log
  })
  return done({ ...rejected(why), isUnconfirmed: false })
}

/**
 * Starts a command a remote viewer sent. The command log admits it in one change, which refuses an id it has with
 * another action, a command outside its history and a row that changed. A command it has already admitted returns
 * the outcome it kept. An admitted command is marked `attempting` with this process as its runner, and its press runs
 * with each session write stamped and read back, so nothing is sent unless the write was saved. A press whose message
 * the host holds until the agent's turn ends returns `waiting`, so the press files after it do not wait for that turn.
 */
export async function startRemoteCommand<S extends Session>(
  host: PressHost<S>,
  command: RemoteCommand,
  sessionId: string,
): Promise<StartedCommand> {
  if (
    !Number.isSafeInteger(command.issuedAt) ||
    command.issuedAt < 0 ||
    !/^[a-z0-9]{1,12}-[a-zA-Z0-9_-]{16,100}$/.test(command.id)
  )
    return done(rejected('The command identity or time is invalid.'))
  const store = host.commands
  if (!host.readDurable || !store || command.session !== sessionId)
    return done(rejected('This command belongs to another session or cannot be saved.'))
  await recoverStrandedCommands(host)
  const now = await host.now()
  const time = Number.parseInt(command.id.split('-')[0]!, 36)
  const validTime =
    time === command.issuedAt && command.issuedAt <= now + 30_000 && now - command.issuedAt < LIFETIME_MS
  const rawPayload = JSON.stringify([command.session, command.issuedAt, command.expected, command.press])
  const fields = Object.fromEntries(Object.entries(command.press).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  const canonical = JSON.stringify([command.session, command.issuedAt, command.expected, fields])
  const payload = `sha256-v1:${await digestText(canonical)}`
  let admitted = false
  let conflict: string | null = null
  const s = await host.read()
  const claimed = await store.update(async saved => {
    admitted = false
    conflict = null
    const log = remoteCommandState(withLegacy(saved, s), s)
    const existing = log.commands[command.id]
    if (existing) {
      const same = existing.payload === payload || existing.payload === rawPayload
      if (!same) conflict = 'This command identity already names a different action.'
      if (same && existing.state === 'accepted' && !validTime)
        return withRecord(log, command.id, {
          ...existing,
          state: 'expired',
          error: 'This request expired before execution.',
        })
      admitted = same && existing.state === 'accepted'
      return log
    }
    let floor = log.floor
    if (!Number.isSafeInteger(floor) || floor < 0) throw new Error('The saved command cutoff is invalid.')
    const kept = { ...log.commands }
    const drop = (id: string) => {
      const record = kept[id]!
      if (record.state !== 'refused' && record.state !== 'expired') {
        const at = issuedAt(id, record)
        const retiredAt = record.timeWasValid === false ? Math.min(Math.floor(record.acceptedAt), at) : at
        floor = Math.max(floor, retiredAt)
      }
      delete kept[id]
    }
    for (const [id, c] of Object.entries(kept)) {
      if ((!isUnresolved(c) || c.state === 'uncertain') && now - c.acceptedAt >= LIFETIME_MS) drop(id)
    }
    const expired = !validTime || command.issuedAt <= floor
    const supported = remotePressProblem(s, command.press, now, host) === null
    const stale = !expired && supported && !(await matchesRow(s, command))
    const record: RemoteCommandRecord = {
      payload,
      timeWasValid: validTime,
      issuedAt: command.issuedAt,
      acceptedAt: now,
      state: expired ? 'expired' : !supported ? 'refused' : stale ? 'stale' : 'accepted',
      error: expired
        ? 'This request is outside retained history. Delivery cannot be confirmed.'
        : !supported
          ? 'This remote action is not supported.'
          : stale
            ? 'This item changed before the action.'
            : null,
      row: pressRowId(command.press),
      deliveryId: null,
      delivered: false,
    }
    const evictable = Object.entries(kept)
      .filter(([, c]) => !isUnresolved(c))
      .sort((a, b) => issuedAt(a[0], a[1]) - issuedAt(b[0], b[1]))
    while (!fits({ ...kept, [command.id]: record }) && evictable.length) drop(evictable.shift()![0])
    if (command.issuedAt <= floor) {
      record.state = 'expired'
      record.error = 'This request is outside retained history. Delivery cannot be confirmed.'
    } else if (!fits({ ...kept, [command.id]: record }) && record.state !== 'expired') {
      record.state = 'refused'
      record.error = 'Too many actions are awaiting confirmation. Your reply is kept.'
    }
    if (record.state === 'refused' || record.state === 'expired') {
      if (new TextEncoder().encode(JSON.stringify(record)).byteLength > OUTCOME_RESERVE_BYTES)
        throw new Error('The refusal cannot fit the reserved receipt slot.')
    }
    admitted = record.state === 'accepted'
    return { ...log, floor, commands: { ...kept, [command.id]: record } }
  })
  if (conflict) return done(rejected(conflict))
  const record = (claimed as CommandLog).commands[command.id]
  if (!record) return done(rejected('The command was not accepted.'))
  if (!admitted)
    return done({
      ...rejected(record.error ?? 'This command was already accepted; its outcome is retained.'),
      note: record.state === 'stale' ? 'stale' : null,
    })
  const head = headCheck(s, command.press)
  if ('missing' in head) return refused(store, command.id, 'accepted', head.missing)
  let executing = false
  await store.update(log => {
    const c = log.commands[command.id]
    executing = c?.state === 'accepted'
    return c && executing ? withRecord(log, command.id, { ...c, state: 'attempting', runner: store.runner }) : log
  })
  if (!executing) return done(rejected('This command is already running or has an uncertain outcome.'))
  let isStarted = false
  let becameStale = false
  const stamped: PressHost<S> = {
    ...host,
    update: async change => {
      let seq = 0
      const changed = await host.update(async s => {
        if (!isStarted && !(await matchesRow(s, command))) {
          becameStale = true
          throw new StaleCommandError('This item changed before the action.')
        }
        const next = withoutLegacy(await change(s))
        seq = (s.commandWrite?.seq ?? 0) + 1
        return {
          ...next,
          heldRows: s.heldRows,
          shownSince: s.shownSince,
          commandWrite: { id: command.id, seq },
          remoteCommandFloor: Math.max(next.remoteCommandFloor ?? 0, command.issuedAt),
        }
      })
      await requireDurableWrite(host, seq, command.issuedAt)
      for (const send of changed.sent)
        if (send.phase === 'attempting' && send.deliveryId && send.commandIds?.includes(command.id))
          await confirmRemoteDelivery({ readDurable: host.readDurable, commands: store }, changed, send.deliveryId)
      isStarted = true
      return changed
    },
  }
  const staleOutcome = (message: string): PressOutcome => ({
    copy: null,
    error: message,
    note: 'stale',
    isUnconfirmed: false,
    isRowFailed: false,
    wakesAfterSettle: false,
  })
  const failed = (error: unknown): PressOutcome =>
    error instanceof StaleCommandError
      ? staleOutcome(error.message)
      : rejected(error instanceof Error ? error.message : 'Command outcome is uncertain.')
  const deadline = Math.min(command.issuedAt + LIFETIME_MS, command.expiresAt ?? Infinity)
  const expires = { kind: 'expires-at' as const, at: deadline }
  const holds = { ...NO_HOLDS, shownSince: now }
  const started = await startPress(stamped, command.press, false, holds, command.id, [...head.when, expires]).catch(
    (error: unknown) => failed(error),
  )
  if (becameStale)
    return done(await settled(host, store, command, staleOutcome('This item changed before the action.')))
  if (!('finish' in started)) return done(await settled(host, store, command, started))
  if (started.effects === null) {
    const moved = refusal(await host.read(), head.when, now)
    if (moved !== null) return done(await settled(host, store, command, staleOutcome(moved)))
    const outcome = await started.finish()
    const isExplained = outcome.note === 'stale' || outcome.error !== null
    return isExplained
      ? done(await settled(host, store, command, outcome))
      : refused(store, command.id, 'attempting', started.unread ?? 'Nothing was sent. Press again.')
  }
  const finish = async () => settled(host, store, command, await started.finish().catch(failed))
  const isHeldUntilRun = host.isDeliveryHeldUntilRun === true && started.effects.some(e => e.kind === 'send')

  return isHeldUntilRun ? { is: 'waiting', finish } : done(await finish())
}
