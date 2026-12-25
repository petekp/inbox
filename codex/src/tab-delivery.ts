import type { PendingMessage } from '../../core/view/mcp-tab'
import { holdsOf } from '../../core/view/ui-controller-reply'
import type { PressReply } from './server'
import { callTool, READ_TIMEOUT_MS, request } from './tab-host'
import { tabState } from './tab-state'

const MAX_HANDLED = 200
const MESSAGE_TIMEOUT_MS = 15_000
const STORAGE_KEY = 'inbox.handledDeliveries'

type DeliveryOutcome = { state: 'accepted'; queuedId: null } | { state: 'rejected' | 'unconfirmed'; reason: string }

const handled = new Set<string>()
const pendingReports = new Map<string, DeliveryOutcome>()
const inFlightReports = new Set<string>()
let chain: Promise<void> = Promise.resolve()
let isHydrated = false

function readStored(): string[] {
  try {
    const raw = window.sessionStorage?.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x !== '') : []
  } catch {
    return []
  }
}

function writeStored(ids: Iterable<string>): void {
  try {
    window.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify([...ids]))
  } catch {
    return
  }
}

function hydrate(): void {
  if (isHydrated) return
  isHydrated = true
  for (const id of readStored()) handled.add(id)
}

function remember(id: string): void {
  hydrate()
  handled.add(id)
  while (handled.size > MAX_HANDLED) {
    const oldest = handled.values().next().value
    if (oldest === undefined) break
    handled.delete(oldest)
  }
  writeStored(handled)
}

function errorText(err: unknown): string {
  if (typeof err === 'object' && err !== null && typeof (err as { message?: unknown }).message === 'string')
    return (err as { message: string }).message

  return err instanceof Error ? err.message : String(err)
}

function hasMessageCapability(): boolean {
  const cap = tabState.hostCapabilities
  return typeof cap === 'object' && cap !== null && 'message' in cap && Boolean(cap.message)
}

function isValidMessage(value: unknown): value is PendingMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as PendingMessage).deliveryId === 'string' &&
    (value as PendingMessage).deliveryId !== '' &&
    typeof (value as PendingMessage).text === 'string' &&
    (value as PendingMessage).text !== ''
  )
}

/** Clears remembered delivery IDs, pending outcome retries, and retires any blocked send chain. */
export function clearDelivered(clearStorage = false): void {
  handled.clear()
  pendingReports.clear()
  inFlightReports.clear()
  chain = Promise.resolve()
  isHydrated = false
  if (clearStorage) {
    try {
      window.sessionStorage?.removeItem(STORAGE_KEY)
    } catch {
      return
    }
  }
}

async function reportOutcome(
  deliveryId: string,
  outcome: DeliveryOutcome,
  generation: number,
  expectedThread: string,
  onReply: (reply: PressReply, generation: number, thread: string | null) => void,
): Promise<void> {
  if (tabState.isDisposed || generation !== tabState.viewGeneration || tabState.thread !== expectedThread) return
  if (inFlightReports.has(deliveryId)) return
  inFlightReports.add(deliveryId)
  try {
    const reply = await callTool<PressReply>(
      'inbox_delivery',
      {
        deliveryId,
        outcome,
        demo: tabState.isDemo,
        tab: tabState.ui.tab,
        ...holdsOf(tabState.ui, Date.now()),
      },
      READ_TIMEOUT_MS,
    )
    pendingReports.delete(deliveryId)
    if (
      !tabState.isDisposed &&
      generation === tabState.viewGeneration &&
      tabState.thread === expectedThread &&
      reply?.view
    )
      onReply(reply, generation, expectedThread)
  } catch {
    // Keep the outcome so a later poll retries `inbox_delivery` without re-sending `ui/message`.
    if (generation === tabState.viewGeneration && tabState.thread === expectedThread)
      pendingReports.set(deliveryId, outcome)
  } finally {
    inFlightReports.delete(deliveryId)
  }
}

/**
 * Sends outbound messages queued by a host server via SEP-1865 `ui/message` and reports each outcome to
 * `inbox_delivery`. Sends run sequentially in FIFO order, deduplicate by `deliveryId` across reloads when
 * `sessionStorage` is available, bound each `ui/message`, and retry failed `inbox_delivery` reports without re-sending.
 */
export function drainPendingMessages(
  messages: readonly PendingMessage[] | undefined,
  onReply: (reply: PressReply, generation: number, thread: string | null) => void,
  thread: string | null = tabState.thread,
): void {
  if (tabState.isDisposed) return
  const expectedThread = thread && thread !== '' ? thread : null
  if (!expectedThread || tabState.thread !== expectedThread) return
  const hasMessages = Boolean(messages && messages.length > 0)
  if (!hasMessages && pendingReports.size === 0) return
  const canSend = hasMessageCapability()
  if (!canSend && !tabState.isConnected) return
  hydrate()
  const generation = tabState.viewGeneration
  const toSend: PendingMessage[] = []
  const toReport: { deliveryId: string; outcome: DeliveryOutcome }[] = []
  const queuedReportIds = new Set<string>()

  for (const [deliveryId, outcome] of pendingReports) {
    toReport.push({ deliveryId, outcome })
    queuedReportIds.add(deliveryId)
  }

  for (const m of messages ?? []) {
    if (!isValidMessage(m) || queuedReportIds.has(m.deliveryId)) continue
    if (handled.has(m.deliveryId)) continue
    remember(m.deliveryId)
    if (!canSend) {
      toReport.push({
        deliveryId: m.deliveryId,
        outcome: { state: 'rejected', reason: 'This host does not support sending messages from the inbox pane.' },
      })
      continue
    }
    toSend.push(m)
  }

  if (toSend.length === 0 && toReport.length === 0) return

  for (const r of toReport) {
    if (tabState.isDisposed || generation !== tabState.viewGeneration || tabState.thread !== expectedThread) return
    void reportOutcome(r.deliveryId, r.outcome, generation, expectedThread, onReply)
  }
  if (toSend.length === 0) return

  chain = chain.then(async () => {
    for (const msg of toSend) {
      if (tabState.isDisposed || generation !== tabState.viewGeneration || tabState.thread !== expectedThread) return
      let outcome: DeliveryOutcome
      let isTimedOut = false
      try {
        const res = (await request(
          'ui/message',
          { role: 'user', content: [{ type: 'text', text: msg.text }] },
          MESSAGE_TIMEOUT_MS,
        )) as { isError?: boolean; content?: { text?: string }[] } | undefined
        if (res?.isError)
          outcome = { state: 'rejected', reason: res.content?.[0]?.text || 'The host refused the message.' }
        else outcome = { state: 'accepted', queuedId: null }
      } catch (err) {
        const msgText = errorText(err)
        isTimedOut = /^The inbox did not answer in \d+ s$/.test(msgText)
        outcome = { state: isTimedOut ? 'unconfirmed' : 'rejected', reason: msgText }
      }
      if (tabState.isDisposed || generation !== tabState.viewGeneration || tabState.thread !== expectedThread) return
      pendingReports.set(msg.deliveryId, outcome)
      void reportOutcome(msg.deliveryId, outcome, generation, expectedThread, onReply)
    }
  })
}
