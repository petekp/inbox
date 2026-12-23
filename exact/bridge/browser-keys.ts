import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runtimeRoot } from '../tools/paths'
import { atomicWrite } from './receipt-store'

/** How long the code `startOpening` makes can be traded for a key. */
export const OPENING_LIFETIME_MS = 2 * 60_000
const MAX_KEYS = 32

type BrowserKey = { hash: string; madeAt: number }

const openingFile = (root: string) => resolve(root, 'browser-opening.json')
const keysFile = (root: string) => resolve(root, 'browser-keys.json')
const hashOf = (value: string) => createHash('sha256').update(value).digest('hex')
const randomValue = () => randomBytes(32).toString('hex')
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

/** The JSON in `file`, or null when there is no file. Throws when another account could read or change it. */
async function readPrivate(file: string): Promise<unknown> {
  const info = await lstat(file).catch(error => {
    if (isMissing(error)) return null
    throw error
  })
  if (info === null) return null
  if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)
    throw new Error(`${file} must be a file only you can read.`)
  return JSON.parse(await readFile(file, 'utf8'))
}

async function readKeys(root: string): Promise<BrowserKey[]> {
  const saved = await readPrivate(keysFile(root))
  if (saved === null) return []
  if (!Array.isArray(saved) || !saved.every(key => isHash(key?.hash) && typeof key.madeAt === 'number'))
    throw new Error('The saved browser keys could not be read.')
  return saved
}

/** Makes the code one browser can trade for a key, and saves its hash. It replaces an earlier code no browser used. */
export async function startOpening(root = runtimeRoot, now = Date.now()): Promise<string> {
  const code = randomValue()
  await mkdir(root, { recursive: true, mode: 0o700 })
  await atomicWrite(openingFile(root), JSON.stringify({ hash: hashOf(code), expiresAt: now + OPENING_LIFETIME_MS }))
  return code
}

/** Whether the code `startOpening` made last still waits for a browser. */
export async function isOpeningPending(root = runtimeRoot): Promise<boolean> {
  return (await readPrivate(openingFile(root))) !== null
}

export async function cancelOpening(root = runtimeRoot): Promise<void> {
  await unlink(openingFile(root)).catch(error => {
    if (!isMissing(error)) throw error
  })
}

let lastTrade: Promise<unknown> = Promise.resolve()

/**
 * Trades `code` for a new browser key and saves the key's hash. Null when the code is wrong, used or expired. Trades
 * run one after another, since two deletes of one file at once can both report success.
 */
export function finishOpening(code: string, root = runtimeRoot, now = Date.now()): Promise<string | null> {
  const trade = lastTrade.then(() => tradeCode(code, root, now))
  lastTrade = trade.catch(() => undefined)
  return trade
}

async function tradeCode(code: string, root: string, now: number): Promise<string | null> {
  const opening = (await readPrivate(openingFile(root))) as { hash?: unknown; expiresAt?: unknown } | null
  const isValid = opening?.hash === hashOf(code) && typeof opening.expiresAt === 'number' && now < opening.expiresAt
  if (!isValid) return null
  const keys = await readKeys(root)
  await unlink(openingFile(root))
  const key = randomValue()
  await atomicWrite(keysFile(root), JSON.stringify([...keys, { hash: hashOf(key), madeAt: now }].slice(-MAX_KEYS)))
  return key
}

/** Whether `key` is one `finishOpening` gave a browser. Read from the file each time, so a removed key stops at once. */
export async function isBrowserKey(key: string, root = runtimeRoot): Promise<boolean> {
  const hash = hashOf(key)
  return (await readKeys(root)).some(saved => saved.hash === hash)
}
