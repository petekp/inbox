import { randomBytes, randomInt } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runtimeRoot } from '../tools/paths'
import { addDevice, hashOf, isAccessKind, listDevices, removeDevice, type AccessKind, type Device } from './devices'
import {
  hasPrivateFolder,
  isMissing,
  makePrivateFolder,
  privateNames,
  readPrivate,
  UnreadablePathError,
} from './private-files'
import { atomicWrite } from './receipt-store'

type SavedCode = { id: string; kind: AccessKind; hash: string; endsAt: number }

export type Trade =
  { state: 'done'; key: string } | { state: 'wrong'; triesLeft: number } | { state: 'ended' } | { state: 'full' }

/** How long a code of each kind can be traded for a key. */
export const CODE_LIFETIME_MS: Record<AccessKind, number> = { open: 2 * 60_000, pair: 5 * 60_000 }
export const PAIR_CODE = /^[0-9]{8}$/
export const MAX_WRONG_TRIES = 5
export const MAX_DEVICES = 32
const CODE_ID = /^[a-f0-9]{32}$/
const CODE_FILE = /^([a-f0-9]{32})\.json$/

const folderOf = (root: string) => resolve(root, 'access-codes')
const fileOf = (root: string, id: string) => resolve(folderOf(root), `${id}.json`)

async function readCode(root: string, id: string): Promise<SavedCode | null> {
  const file = fileOf(root, id)
  const saved = (await readPrivate(file)) as Partial<Record<keyof SavedCode, unknown>> | null
  if (saved === null) return null
  const { kind, hash, endsAt } = saved
  if (!isAccessKind(kind) || typeof hash !== 'string' || typeof endsAt !== 'number') throw new UnreadablePathError(file)
  return { id, kind, hash, endsAt }
}

async function codesOf(kind: AccessKind, root: string): Promise<SavedCode[]> {
  const ids = (await privateNames(folderOf(root))).flatMap(name => CODE_FILE.exec(name)?.[1] ?? [])
  const codes = await Promise.all(ids.map(id => readCode(root, id).catch(() => null)))
  return codes.filter(code => code !== null).filter(code => code.kind === kind)
}

/** Deletes a code. False when it was already gone. */
async function deleteCode(id: string, root = runtimeRoot): Promise<boolean> {
  try {
    await unlink(fileOf(root, id))
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

/** Makes a code that one device can trade for a key, and saves its hash. It ends the earlier codes of its kind. */
export async function makeCode(
  kind: AccessKind,
  root = runtimeRoot,
  now = Date.now(),
): Promise<{ id: string; code: string }> {
  const id = randomBytes(16).toString('hex')
  const code = kind === 'pair' ? String(randomInt(10 ** 8)).padStart(8, '0') : randomBytes(32).toString('hex')
  await makePrivateFolder(folderOf(root))
  for (const earlier of await codesOf(kind, root)) await deleteCode(earlier.id, root)
  await atomicWrite(
    fileOf(root, id),
    JSON.stringify({ kind, hash: hashOf(code), endsAt: now + CODE_LIFETIME_MS[kind] }),
  )
  return { id, code }
}

/** Whether a code of this id waits in this folder. Any other text than an id is answered without touching a file. */
export async function isCodeKnown(id: string, root = runtimeRoot): Promise<boolean> {
  if (!CODE_ID.test(id)) return false
  try {
    return (await hasPrivateFolder(folderOf(root))) && (await readCode(root, id)) !== null
  } catch {
    return false
  }
}

/** Ends the code `id`. Returns the device that had traded it, or null when none had. */
export async function endCode(id: string, root = runtimeRoot): Promise<Device | null> {
  if (await deleteCode(id, root)) return null
  return (await listDevices(root)).devices.find(device => device.code === id) ?? null
}

const wrongTries = new Map<string, number>()
let lastTrade: Promise<unknown> = Promise.resolve()

/**
 * Trades `code` for a new device's key. Trades run one after another, so wrong tries sent at once are each counted, and
 * one code cannot give two keys.
 */
export function tradeCode(
  kind: AccessKind,
  code: string,
  name: string,
  root = runtimeRoot,
  now = Date.now(),
): Promise<Trade> {
  const trade = lastTrade.then(() => tradeNow(kind, code, name, root, now))
  lastTrade = trade.catch(() => undefined)
  return trade
}

async function tradeNow(kind: AccessKind, code: string, name: string, root: string, now: number): Promise<Trade> {
  const waiting = (await codesOf(kind, root)).filter(saved => now < saved.endsAt)
  const hash = hashOf(code)
  const match = waiting.find(saved => saved.hash === hash)
  if (match === undefined) return kind === 'pair' ? countWrongTry(waiting, root) : { state: 'ended' }

  const { devices, damaged } = await listDevices(root)
  const opened = devices.filter(device => device.kind === 'open')
  const isFull = kind === 'pair' && devices.length - opened.length + damaged.length >= MAX_DEVICES
  if (isFull) return { state: 'full' }

  const key = randomBytes(32).toString('hex')
  const device: Device = { hash: hashOf(key), name, kind, madeAt: now, code: match.id }
  await addDevice(device, root)
  const isUsedUp = await deleteCode(match.id, root).catch(async error => {
    await removeDevice(device.hash, root)
    throw error
  })
  if (!isUsedUp) {
    await removeDevice(device.hash, root)
    return { state: 'ended' }
  }
  wrongTries.delete(match.id)
  if (kind === 'open') for (const old of [...opened, device].slice(0, -MAX_DEVICES)) await removeDevice(old.hash, root)
  return { state: 'done', key }
}

async function countWrongTry(waiting: SavedCode[], root: string): Promise<Trade> {
  let triesLeft = 0
  for (const { id } of waiting) {
    const tries = (wrongTries.get(id) ?? 0) + 1
    wrongTries.set(id, tries)
    if (tries < MAX_WRONG_TRIES) triesLeft = Math.max(triesLeft, MAX_WRONG_TRIES - tries)
    else {
      await deleteCode(id, root)
      wrongTries.delete(id)
    }
  }
  return triesLeft === 0 ? { state: 'ended' } : { state: 'wrong', triesLeft }
}
